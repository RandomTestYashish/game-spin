// Spin: one tennis point at a time against a rival. No DOM access.
//
// The loop: the rival plays a HIGH, FAST or LOW ball; the player picks FLAT,
// SLICE or LOOP and swings as the ball reaches them. Three things decide the
// return, and nothing is left to chance:
//   timing     how close to the ball's arrival the swing was
//   the read   which shot was played to which ball
//   placement  where the player stood under the ball, against where the rival is
// Court coordinates are the main game's (js/game.js).

import { WW } from './game.js';

export const NET_Y = 112;
export const NET_H = 11;
export const HIT_Y = 200; // the line the ball is met on
export const RIVAL_Y = 14;
export const LAND_Y = 48; // where returns land
export const REACH = 32; // how far to either side the racket gets
export const SHOTS = ['flat', 'slice', 'loop'];

// Which shot answers which ball.
export const READS = {
  high: { flat: 'good', loop: 'ok', slice: 'bad' },
  fast: { slice: 'good', flat: 'ok', loop: 'bad' },
  low: { loop: 'good', slice: 'ok', flat: 'bad' },
};
export const ANSWER = { high: 'flat', fast: 'slice', low: 'loop' };

export const CLEAN = 0.12; // seconds either side of the perfect moment
const CLEAN_K = { good: 1.25, ok: 1, bad: 0.55 }; // the right shot is easier to time
export const EARLY = 0.42; // a tap before this only readies the shot
export const LATE = 0.22; // after this the ball has gone

export const POINTS = { clean: 50, loose: 20, read: 25, open: 50, good: 25, rival: 5, point: 100, goal: 150, game: 300 };
export const OPEN_GAP = 62; // this far from the rival is the open court
const GOOD_GAP = 34;

const OUT = {
  flat: { T: 0.66, loose: 0.86, peak: 10, peak2: 12, curve: 0 },
  slice: { T: 1.0, loose: 1.1, peak: 13, peak2: 4, curve: 16 },
  loop: { T: 1.3, loose: 1.35, peak: 54, peak2: 30, curve: 0 },
};
const IN = {
  high: { T: 1.8, peak: 46, peak2: 34 },
  fast: { T: 1.25, peak: 11, peak2: 14 },
  low: { T: 1.55, peak: 13, peak2: 6 },
};

// Rally objectives, one at a time. They carry over from rally to rally until
// done; "in a row" ones start again when the row is broken.
export const GOALS = [
  { text: '2 CLEAN RETURNS IN A ROW', n: 2, row: true, hit: (r) => r.clean },
  { text: 'HIT THE OPEN COURT TWICE', n: 2, hit: (r) => r.place === 'open' },
  { text: 'PLAY THE RIGHT SHOT 3 TIMES', n: 3, hit: (r) => r.read === 'good' },
  { text: 'USE ALL 3 SHOTS IN A RALLY', n: 3, rally: true, hit: (r, seen) => !seen.has(r.shot) },
  { text: '3 CLEAN RETURNS IN A ROW', n: 3, row: true, hit: (r) => r.clean },
  { text: 'MAKE 5 RETURNS IN A RALLY', n: 5, rally: true, hit: () => true },
];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Where a flight is at time t (it keeps going past its end).
export function flightAt(f, t) {
  const u = t / f.T;
  const y = f.y0 + (f.y1 - f.y0) * u;
  const x = f.x0 + (f.x1 - f.x0) * u + f.curve * Math.sin(Math.PI * clamp(u, 0, 1));
  let z;
  if (u < f.fb) {
    const s = u / f.fb;
    z = f.z0 * (1 - s) + 4 * f.peak * s * (1 - s);
  } else {
    const s = ((u - f.fb) / (1 - f.fb)) * 0.6; // met on the way down from the bounce
    z = 4 * f.peak2 * s * (1 - s);
  }
  return { x, y, z: Math.max(0, z) };
}

export class SpinGame {
  constructor(emit = () => {}, rng = Math.random, opts = {}) {
    this.emit = emit;
    this.rng = rng;
    this.game = opts.game || 1; // each game won brings a quicker rival
    this.score = opts.score || 0;
    this.goalAt = opts.goalAt || 0;
    this.goalN = 0;
    this.goalNote = null;
    this.goals = opts.goals || 0;
    this.t = 0;
    this.you = 0;
    this.them = 0;
    this.rally = 0;
    this.best = opts.best || 0;
    this.returns = opts.returns || 0;
    this.cleans = opts.cleans || 0;
    this.player = { x: WW / 2, vx: 0, swing: null, side: 1 };
    this.rival = { x: WW / 2, vx: 0, swing: null, side: 1, to: WW / 2, pace: 60 };
    this.ball = null;
    this.flight = null;
    this.trail = [];
    this.floaters = [];
    this.shot = 'flat'; // the last shot chosen (Space or a tap on the court plays it)
    this.last = null; // the last return, graded
    this.result = null; // how the last point ended
    this.over = false;
    this.nextRally(2.6);
  }

  // ---- the point

  nextRally(wait = 1.1) {
    this.rally++;
    this.hits = 0;
    this.seen = new Set();
    if (this.goal.rally) this.goalN = 0;
    this.phase = 'ready';
    this.wait = wait;
    this.pt = 0;
    this.flight = null;
    this.ball = null;
    this.trail = [];
    this.result = null;
    this.armed = null;
    this.pending = null;
    this.rival.to = WW / 2;
    this.rival.pace = 90;
  }

  get goal() {
    return GOALS[this.goalAt % GOALS.length];
  }

  // Seconds until the ball is on the racket (negative: it is late).
  get due() {
    return this.phase === 'in' ? this.flight.T - this.flight.t : Infinity;
  }

  cleanWindow(shot) {
    return CLEAN * CLEAN_K[READS[this.flight.kind][shot]];
  }

  // Where a return would land from where the player stands now; null: out of reach.
  get aim() {
    if (this.phase !== 'in' || this.struck) return null;
    const off = (this.flight.x1 - this.player.x) / REACH;
    return Math.abs(off) > 1 ? null : WW / 2 + off * 110;
  }

  serveIn() {
    // The first game opens with one of each ball, to meet them in turn.
    const intro = this.game === 1 ? ['high', 'low', 'fast'][this.rally - 1] : null;
    this.rivalHit(intro || this.pick());
    this.emit('serve');
  }

  pick() {
    return ['high', 'fast', 'low'][Math.floor(this.rng() * 3) % 3];
  }

  rivalHit(kind, slow = 1) {
    const k = IN[kind];
    const pace = Math.max(0.68, 1.06 - this.game * 0.06 - this.hits * 0.015) * slow;
    const spread = 34 + this.game * 8;
    const x1 = clamp(this.player.x + (this.rng() * 2 - 1) * spread, 30, WW - 30);
    this.setFlight({ side: 'in', kind, x0: this.rival.x, y0: RIVAL_Y, z0: 12, x1, y1: HIT_Y, by: 160, T: k.T * pace, peak: k.peak, peak2: k.peak2, curve: 0 });
    this.phase = 'in';
    this.struck = false;
    this.armed = null;
    this.pending = null;
    this.steered = false;
    this.rival.swing = { t: 0, shot: 'flat' };
    this.rival.to = WW / 2;
  }

  setFlight(f) {
    f.fb = (f.by - f.y0) / (f.y1 - f.y0);
    f.t = 0;
    this.flight = f;
    this.trail = [];
    this.ball = flightAt(f, 0);
  }

  // ---- the player

  movePlayerTo(x) {
    this.player.x = clamp(x, 8, WW - 8);
    this.steered = true;
  }

  // A tap on a shot. Well before the ball arrives it only readies the shot;
  // close to it, it is the swing.
  swing(shot = this.armed || this.shot) {
    this.shot = shot;
    if (this.phase !== 'in' || this.struck || this.pending) return false;
    const due = this.due;
    if (due > EARLY) {
      this.armed = shot;
      this.emit('arm', shot);
      return true;
    }
    this.startSwing(shot, due);
    return true;
  }

  startSwing(shot, due) {
    this.pending = { shot, due };
    this.player.side = this.flight.x1 >= this.player.x ? 1 : -1;
    this.player.swing = { shot, t: 0 };
    this.emit('swing', shot);
  }

  strike() {
    const { shot, due } = this.pending;
    const f = this.flight;
    this.pending = null;
    this.struck = true;
    const off = (this.ball.x - this.player.x) / REACH;
    if (Math.abs(off) > 1) return this.miss('OUT OF REACH', 'MOVE TO THE RING FIRST');
    const read = READS[f.kind][shot];
    const clean = Math.abs(due) <= CLEAN * CLEAN_K[read];
    const timing = clean ? 'clean' : due > 0 ? 'early' : 'late';
    // Early drags the ball left, late pushes it right.
    const x = WW / 2 + off * 110 + (clean ? 0 : due > 0 ? -14 : 14);
    const gap = Math.abs(clamp(x, 0, WW) - this.rival.x);
    let fail = null;
    if (!clean && read === 'bad') fail = shot === 'loop' ? 'long' : 'net';
    else if (x < 3 || x > WW - 3) fail = 'wide';
    const place = fail ? null : gap >= OPEN_GAP ? 'open' : gap >= GOOD_GAP ? 'good' : 'rival';
    const r = { shot, kind: f.kind, read, clean, timing, place, fail, x };
    this.last = r;

    const o = OUT[shot];
    const by = fail === 'long' ? -8 : LAND_Y;
    const y1 = fail === 'long' ? -50 : RIVAL_Y;
    const y0 = this.ball.y;
    const fb = (by - y0) / (y1 - y0);
    const T = clean ? o.T : o.loose;
    this.setFlight({
      side: 'out', kind: shot, x0: this.ball.x, y0, z0: Math.max(4, this.ball.z),
      x1: this.ball.x + (x - this.ball.x) / fb, y1, by, T,
      peak: fail === 'net' ? 1 : o.peak, peak2: o.peak2, curve: off >= 0 ? -o.curve : o.curve, land: false,
    });
    this.phase = 'out';
    this.emit('return', shot, r);

    const good = clean ? POINTS.clean : POINTS.loose;
    if (!fail) {
      this.returns++;
      this.hits++;
      this.best = Math.max(this.best, this.hits);
      if (clean) this.cleans++;
      const bonus = read === 'good' ? POINTS.read : 0;
      this.add(good + bonus, this.player.x, HIT_Y, `${timing.toUpperCase()} ${shot.toUpperCase()}`, clean ? 'good' : 'soft');
      this.chase(shot, clean);
      this.track(r);
    } else {
      this.float(timing === 'clean' ? 'CLEAN' : timing.toUpperCase(), this.player.x, HIT_Y, 'bad');
      this.breakRow();
    }
  }

  // Can the rival get there? They cover ground at a steady pace that drops as
  // the rally goes on, so moving them about is what wins points.
  chase(shot, clean) {
    const f = this.flight;
    const v = this.rival;
    const speed = (88 + this.game * 8) * Math.max(0.55, 1.3 - (this.hits - 1) * 0.13);
    const to = clamp(f.x1, 8, WW - 8);
    const need = Math.abs(to - v.x);
    const can = speed * f.T + 20;
    f.reached = need <= can;
    f.stretch = need / can;
    v.to = to;
    v.pace = f.reached ? Math.max(40, need / (f.T * 0.9)) : speed;
    // After a slice the rival is slow to get back to the middle.
    v.back = shot === 'slice' ? 34 : clean ? 58 : 80;
  }

  reply() {
    const f = this.flight;
    this.rival.pace = this.rival.back;
    let kind;
    if (f.stretch > 0.8) kind = 'high'; // at full stretch all they can do is float it back
    else if (this.rng() < 0.3) kind = this.pick();
    else kind = { flat: 'fast', slice: 'low', loop: this.hits % 2 ? 'low' : 'fast' }[f.kind];
    this.rivalHit(kind, f.kind === 'loop' ? 1.12 : 1); // a loop buys time
    this.emit('rival', kind, { x: this.rival.x });
  }

  miss(title, why) {
    this.last = { fail: 'miss' };
    this.breakRow();
    this.endPoint(false, title, why);
  }

  endPoint(won, title, why) {
    this.phase = 'point';
    this.pt = 0;
    if (won) this.you++;
    else this.them++;
    this.result = { won, title, why, gain: won ? POINTS.point : 0 };
    if (won) this.score += POINTS.point;
    const lead = this.you - this.them;
    if (Math.max(this.you, this.them) >= 4 && Math.abs(lead) >= 2) {
      this.over = true;
      this.won = lead > 0;
      if (this.won) this.score += POINTS.game;
    }
    this.emit(won ? 'point' : 'lost');
  }

  // ---- scoring

  add(n, x, y, label, tone) {
    this.score += n;
    this.float(label + ' +' + n, x, y, tone);
  }

  float(text, x, y, tone) {
    const far = y < NET_Y; // over the near player's head, but under the rival's feet
    this.floaters.push({ text, x, y: far ? y + 26 : y, z: far ? 0 : 44, life: 1.1, tone });
  }

  track(r) {
    if (this.goalNote) return; // the next objective starts once this one's note has gone
    const g = this.goal;
    if (g.hit(r, this.seen)) this.goalN++;
    else if (g.row) this.goalN = 0;
    this.seen.add(r.shot);
    if (this.goalN >= g.n) {
      this.goals++;
      this.score += POINTS.goal;
      this.goalNote = { t: 1.8 };
      this.emit('goal');
    }
  }

  breakRow() {
    if (this.goal.row && !this.goalNote) this.goalN = 0;
  }

  // ---- time

  update(dt, axis = 0) {
    this.t += dt;
    if (this.goalNote && (this.goalNote.t -= dt) <= 0) {
      this.goalNote = null;
      this.goalAt++;
      this.goalN = 0;
      this.seen = new Set();
    }
    for (const f of this.floaters) {
      f.life -= dt;
      f.z += 16 * dt;
    }
    this.floaters = this.floaters.filter((f) => f.life > 0);

    const p = this.player;
    const was = p.x;
    if (axis) this.movePlayerTo(p.x + axis * 190 * dt);
    // Left alone, the player drifts under the ball; steering takes over fully.
    else if (this.phase === 'in' && !this.steered && !this.struck) {
      const d = this.flight.x1 - p.x;
      if (Math.abs(d) > 6) p.x += Math.sign(d) * Math.min(Math.abs(d) - 6, 42 * dt);
    }
    p.vx = dt > 0 ? (p.x - was) / dt : 0;
    const v = this.rival;
    const step = clamp(v.to - v.x, -v.pace * dt, v.pace * dt);
    v.x += step;
    v.vx = dt > 0 ? step / dt : 0;
    for (const q of [p, v]) if (q.swing && (q.swing.t += dt) > 0.45) q.swing = null;

    this.pt += dt;
    if (this.phase === 'ready') {
      if (this.pt >= this.wait) this.serveIn();
      return;
    }
    this.moveBall(dt);
    if (this.phase === 'in') this.incoming();
    else if (this.phase === 'out') this.outgoing();
    else if (this.phase === 'point' && this.pt > 2.1) {
      if (this.over) {
        this.phase = 'over';
        this.emit('over', this.won);
      } else this.nextRally();
    }
  }

  moveBall(dt) {
    const f = this.flight;
    if (!f) return;
    if (f.stopped) {
      this.ball.z = Math.max(0, this.ball.z - 40 * dt);
      return;
    }
    const before = f.t / f.T;
    f.t += dt;
    this.ball = flightAt(f, f.t);
    this.trail.push({ ...this.ball });
    if (this.trail.length > 16) this.trail.shift();
    if (before < f.fb && f.t / f.T >= f.fb) this.emit('bounce', f.side, { x: this.ball.x });
    if (f.side === 'out' && this.last && this.last.fail === 'net' && this.ball.y <= NET_Y + 3) {
      this.ball.y = NET_Y + 3;
      this.ball.z = 6;
      f.stopped = true;
    }
  }

  incoming() {
    const due = this.due;
    if (this.pending) {
      if (due <= 0.05) this.strike();
      return;
    }
    // A shot readied but never timed still gets played, late.
    if (this.armed && due <= -0.16) return this.startSwing(this.armed, -0.17);
    if (due < -LATE) {
      const far = Math.abs(this.ball.x - this.player.x) > REACH;
      if (far) this.miss('OUT OF REACH', 'MOVE TO THE RING FIRST');
      else this.miss('NO SWING', 'TAP A SHOT AT THE RING');
    }
  }

  outgoing() {
    const f = this.flight;
    const r = this.last;
    const u = f.t / f.T;
    if (r.fail === 'net') {
      if (f.stopped) this.endPoint(false, 'INTO THE NET', `${r.shot.toUpperCase()} ON A ${r.kind.toUpperCase()} BALL, ${r.timing.toUpperCase()}`);
      return;
    }
    if (!f.land && u >= f.fb) {
      f.land = true;
      if (r.fail === 'long') return this.endPoint(false, 'LONG', `LOOP ON A FAST BALL, ${r.timing.toUpperCase()}`);
      if (r.fail === 'wide') return this.endPoint(false, 'WIDE', r.clean ? 'TOO FAR FROM THE BALL' : `${r.timing.toUpperCase()} SWING NEAR THE LINE`);
      const label = { open: 'OPEN COURT', good: 'GOOD PLACE', rival: 'AT THE RIVAL' }[r.place];
      this.add(POINTS[r.place], r.x, LAND_Y, label, r.place === 'open' ? 'good' : r.place === 'good' ? 'soft' : 'bad');
      this.emit('land', r.place, { x: r.x });
    }
    if (u < 1) return;
    if (f.reached) this.reply();
    else this.endPoint(true, 'WINNER!', `${r.clean ? 'CLEAN ' : ''}${r.shot.toUpperCase()}, RIVAL BEATEN`);
  }
}

// The tennis score of one side: 0, 15, 30, 40, AD.
export function tennis(a, b) {
  if (a >= 3 && b >= 3) return a > b ? 'AD' : '40';
  return ['0', '15', '30', '40'][Math.min(a, 3)];
}
