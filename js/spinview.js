// Spin on screen: the court with its net, the two players, the shot buttons,
// the HUD, the screens and the input. The rules are in js/spin.js.

import { W, H, K, ctx, PAL, rect, rrect, disc, text, textWidth as textW, serif, serifW, trap, clamp, easeOut } from './gfx.js';
import { proj, unprojX, drawBall, drawShadow } from './scene.js';
import { ui, pill, ghost, iconBtn, panel, roundBtn } from './ui.js';
import { SpinGame, SHOTS, NET_Y, NET_H, HIT_Y, LAND_Y, RIVAL_Y, REACH, OPEN_GAP, EARLY, ANSWER, tennis } from './spin.js';
import { WW } from './game.js';

export const SPIN_NAMES = ['spin', 'spinpaused', 'spinover'];
// One colour per shot, shared with the ball it answers.
export const SHOT_COL = { flat: PAL.yellow, slice: '#8fdcff', loop: '#ff9a4a' };
const BALL_COL = { high: SHOT_COL.flat, fast: SHOT_COL.slice, low: SHOT_COL.loop };
const TONE = { good: PAL.yellowHi, soft: PAL.cream, bad: '#ff8f7a' };
const STORE = 'the-court.spin'; // kept apart from the main game's save

let host = null;
let g = null;
let hold = 0; // a breath before play picks up again after a pause
let best = 0;
let newBest = false;
let steer = null; // the pointer steering the player
let pressed = {}; // shot -> when it was last pressed, for the button's dip

export const spin = { get game() { return g; }, get best() { return best; } };
export const spinLive = () => host && host.S.screen === 'spin' && !host.S.leaving && !host.S.overlay && !!g;

export function setupSpin(h) {
  host = h;
  try {
    best = Math.max(0, Math.floor(Number(localStorage.getItem(STORE))) || 0);
  } catch {
    /* storage blocked: the best is kept for this visit only */
  }
}

export function startSpin(carry) {
  const S = host.S;
  S.coach = null;
  S.run = null;
  S.mpGame = false;
  S.game = null; // a court still fading out behind the menus
  S.cheer = null;
  g = new SpinGame(onEvent, Math.random, carry || {});
  steer = null;
  hold = 0;
  newBest = false;
  host.go('spin');
}

export function pauseSpin() {
  if (spinLive() && g.phase !== 'over') host.go('spinpaused');
}

function onEvent(type, arg, info) {
  const { audio, haptics } = host;
  if (type === 'return') {
    audio.sfx('paddle', 0, { x: g.player.x });
    haptics.play(info.clean ? 'power' : 'paddle');
    if (info.clean) audio.sfx('drop');
  } else if (type === 'rival') audio.sfx('paddle', 0, info);
  else if (type === 'bounce') audio.sfx('wall', 'side', info);
  else if (type === 'serve') audio.sfx('serve');
  else if (type === 'arm') {
    audio.sfx('click');
    haptics.play('tap');
  } else if (type === 'land' && arg === 'open') host.crowdReact('clap');
  else if (type === 'goal') {
    audio.sfx('power');
    host.crowdCheer(1);
  } else if (type === 'point') host.crowdCheer(2);
  else if (type === 'lost') {
    audio.sfx('lost');
    haptics.play('lost');
    host.crowdReact('groan');
  } else if (type === 'over') {
    if (arg) audio.sfx('win');
    if (g.score > best) {
      best = g.score;
      newBest = true;
      try {
        localStorage.setItem(STORE, String(best));
      } catch {
        /* not kept */
      }
    }
    host.go('spinover');
  }
}

export function tickSpin(dt) {
  if (!spinLive()) return;
  if (hold > 0) return void (hold -= dt);
  const S = host.S;
  g.update(dt, (S.right ? 1 : 0) - (S.left ? 1 : 0));
}

// ---------------------------------------------------------------- input
// Shots are played on the press, not the release, and steering and tapping are
// followed separately so two thumbs work together.

function barLayout() {
  const h = H >= 440 ? 38 : 26;
  const w = Math.min(W - 12, 270);
  const bw = Math.floor((w - 10) / 3);
  return { x: Math.round((W - bw * 3 - 10) / 2), y: H - h - 7, bw, h };
}

function shotAt(p) {
  const b = barLayout();
  if (p.y < b.y - 5) return null;
  const i = Math.floor((p.x - b.x + 2.5) / (b.bw + 5));
  return SHOTS[i] || null;
}

function play(shot) {
  if (hold > 0) return;
  pressed[shot || g.armed || g.shot] = host.S.time;
  g.swing(shot);
}

export function spinPointerDown(p, id, mouse) {
  if (!spinLive()) return false;
  const shot = shotAt(p);
  if (shot) play(shot);
  else if (mouse) play(); // a click on the court plays the chosen shot
  else if (!steer) steer = { id, x: p.x, y: p.y, moved: 0, t: host.S.time };
  return true;
}

export function spinPointerMove(p, id, mouse) {
  if (!spinLive()) return false;
  if (mouse) {
    if (!shotAt(p)) g.movePlayerTo(unprojX(p.x, HIT_Y));
  } else if (steer && steer.id === id) {
    const dx = p.x - steer.x;
    steer.x = p.x;
    steer.moved += Math.abs(dx);
    if (steer.moved > 2) g.movePlayerTo(g.player.x + (dx / proj(0, HIT_Y).s) * 1.3);
  }
  return true;
}

export function spinPointerUp(id, cancelled) {
  if (!steer || steer.id !== id) return;
  const tap = !cancelled && steer.moved < 6 && host.S.time - steer.t < 0.3;
  steer = null;
  if (tap && spinLive()) play();
}

export function spinKey(k) {
  if (!spinLive()) return false;
  const i = ['1', '2', '3'].indexOf(k);
  if (i < 0) return false;
  play(SHOTS[i]);
  return true;
}

// ---------------------------------------------------------------- the court

const BACK = [
  '....hhhh....',
  '...hhhhhh...',
  '...wwwwww...',
  '...hhhhhh...',
  '....ssss....',
  '..tttttttt..',
  '.tttttttttt.',
  '.tttwwwwttt.',
  '.s.tttttt.s.',
  '.s.tttttt.s.',
  '...tttttt...',
  '...pppppp...',
  '...pppppp...',
];
const FRONT = [
  '....hhhh....',
  '...hhhhhh...',
  '...wwwwww...',
  '...sksskS...'.toLowerCase(),
  '....ssss....',
  ...BACK.slice(5),
];
const LEGS = [
  ['...pp..pp...', '...ss..ss...', '...ss..ss...', '..www..www..'],
  ['...pp...pp..', '..ss....ss..', '..ss.....ww.', '.www........'],
  ['..pp...pp...', '..ss....ss..', '.ww.....ss..', '........www.'],
];

function sprite(rows, legs, x, y, px, col) {
  const all = rows.concat(legs);
  const top = y - all.length * px;
  const left = x - 6 * px;
  const cell = (c, r, color, grow) => {
    ctx.fillStyle = color;
    const snap = (v) => Math.round(v * K) / K;
    const x0 = snap(left + c * px - grow);
    const y0 = snap(top + r * px - grow);
    ctx.fillRect(x0, y0, snap(left + (c + 1) * px + grow) - x0, snap(top + (r + 1) * px + grow) - y0);
  };
  // A dark outline first, then the colours.
  all.forEach((row, r) => [...row].forEach((ch, c) => ch !== '.' && cell(c, r, PAL.ink, 1)));
  all.forEach((row, r) => [...row].forEach((ch, c) => ch !== '.' && cell(c, r, col[ch], 0)));
}

// A pixel racket held at (hx, hy); a = 0 points up, positive leans to the right.
function heldRacket(hx, hy, a, px, frame) {
  const sin = Math.sin(a);
  const cos = Math.cos(a);
  const at = (along, across, c, grow = 0) => {
    const x = hx + (sin * along + cos * across) * px;
    const y = hy - (cos * along - sin * across) * px;
    ctx.fillStyle = c;
    ctx.fillRect(Math.round((x - px / 2 - grow) * K) / K, Math.round((y - px / 2 - grow) * K) / K, px + grow * 2, px + grow * 2);
  };
  for (const pass of [0, 1]) {
    const grow = pass ? 0 : 1;
    for (let i = 0; i < 4; i += 0.5) at(i, 0, pass ? '#c98a4e' : PAL.ink, grow);
    for (let i = -3.5; i <= 3.5; i += 0.5) {
      for (let j = -3; j <= 3; j += 0.5) {
        const q = (i * i) / 12.5 + (j * j) / 9;
        if (q > 1) continue;
        if (!pass) at(7.5 + i, j, PAL.ink, grow);
        else at(7.5 + i, j, q > 0.52 ? frame : '#dfe8d2');
      }
    }
  }
}

// Each shot's swing: racket angle and hand from the start to the end.
// FLAT drives across, SLICE chops down, LOOP brushes up.
const SWING = {
  flat: { a: [2.1, 0.35], x: [8, 10], y: [1, -2] },
  slice: { a: [-0.3, 2.5], x: [6, 9], y: [-5, 3] },
  loop: { a: [2.9, -0.5], x: [8, 5], y: [4, -7] },
};

function drawPlayer(q, wy, back, time) {
  const p = proj(q.x, wy);
  const px = back ? 1.9 : 1.6 * p.s;
  const run = Math.abs(q.vx) > 14;
  const legs = LEGS[run ? 1 + (Math.floor(time * 9) % 2) : 0];
  const bob = run ? Math.floor(time * 9) % 2 : Math.floor(time * 2.4) % 2;
  drawShadow(p.x, p.y, 7 * px, 2, 0.35);
  const col = back
    ? { h: '#5a3410', w: PAL.white, s: '#e8b088', t: PAL.yellow, p: '#24452f', k: PAL.ink }
    : { h: '#2a1f33', w: '#e0505a', s: '#d99a70', t: '#d8453f', p: '#f4f1de', k: PAL.ink };
  const y = p.y - bob;
  const side = q.side;
  const body = () => sprite(back ? BACK : FRONT, legs, p.x, y, px, col);
  let a = 0.75;
  let hx = 6;
  let hy = 0;
  let shot = null;
  if (q.swing) {
    const s = SWING[(shot = q.swing.shot)];
    const u = easeOut(clamp(q.swing.t / 0.26, 0, 1));
    const mix = (v) => v[0] + (v[1] - v[0]) * u;
    a = mix(s.a);
    hx = mix(s.x);
    hy = mix(s.y);
    if (back) {
      // The path the racket head has just swept, in the shot's colour.
      for (let i = 0; i < 14; i++) {
        const v = u * (i / 14);
        const m = (r) => r[0] + (r[1] - r[0]) * v;
        const ex = p.x + side * (m(s.x) + Math.sin(m(s.a)) * 9) * px;
        const ey = y - 9 * px + (m(s.y) - Math.cos(m(s.a)) * 9) * px;
        ctx.globalAlpha = clamp((0.45 - q.swing.t) * 3, 0, 1) * (0.2 + (0.8 * i) / 14);
        rect(ex - 2, ey - 2, 4, 4, SHOT_COL[shot]);
      }
      ctx.globalAlpha = 1;
    }
  } else if (back && g.armed) {
    // Readied: the racket goes to where that swing starts.
    const s = SWING[(shot = g.armed)];
    [a, hx, hy] = [s.a[0], s.x[0], s.y[0]];
  }
  const rk = () => heldRacket(p.x + side * hx * px, y - 9 * px + hy * px, side * a, px * 0.95, back ? (shot ? SHOT_COL[shot] : PAL.cream) : '#f4f1de');
  if (back) {
    rk(); // held out in front of the body, so behind it from here
    body();
  } else {
    body();
    rk();
  }
}

function drawNet() {
  const l = proj(-8, NET_Y);
  const r = proj(WW + 8, NET_Y);
  const h = NET_H * l.s;
  const w = r.x - l.x;
  ctx.globalAlpha = 0.28;
  rect(l.x, l.y, w, 3, '#0a1a0c');
  ctx.globalAlpha = 0.5;
  rect(l.x, l.y - h, w, h, '#162019');
  ctx.globalAlpha = 0.35;
  for (let x = l.x + 3; x < r.x; x += 4) rect(x, l.y - h, 1, h, '#c9d6c4');
  for (let y = l.y - h + 4; y < l.y; y += 4) rect(l.x, y, w, 1, '#c9d6c4');
  ctx.globalAlpha = 1;
  rect(l.x, l.y - h - 1, w, 2, PAL.white);
  for (const x of [l.x - 2, r.x]) rect(x, l.y - h - 3, 3, h + 4, PAL.ink);
}

// A flat ring on the grass, drawn as dots.
function groundRing(x, y, r, c, dots = 26) {
  for (let i = 0; i < dots; i++) {
    const a = (i / dots) * Math.PI * 2;
    rect(x + Math.cos(a) * r - 0.5, y + Math.sin(a) * r * 0.42 - 0.5, 2, 2, c);
  }
}

function drawAids() {
  if (g.phase !== 'in' || g.struck) return;
  // The open court: wherever the rival is not.
  const zone = (a, b) => {
    if (b - a < 6) return;
    const [t0, t1, b0, b1] = [proj(a, 18), proj(b, 18), proj(a, 88), proj(b, 88)];
    trap(Math.round(t0.y), t0.x, t1.x, Math.round(b0.y), b0.x, b1.x, PAL.yellow);
  };
  ctx.globalAlpha = 0.15;
  zone(3, g.rival.x - OPEN_GAP);
  zone(g.rival.x + OPEN_GAP, WW - 3);
  ctx.globalAlpha = 1;

  // Where to meet the ball: a ring that closes as it arrives.
  const f = g.flight;
  const c = proj(f.x1, HIT_Y);
  const due = g.due;
  const far = Math.abs(f.x1 - g.player.x) > REACH;
  const now = Math.abs(due) <= g.cleanWindow(ANSWER[f.kind]);
  const col = far ? '#ff6f5a' : now ? '#ffffff' : BALL_COL[f.kind];
  groundRing(c.x, c.y, 9, col, 18);
  groundRing(c.x, c.y, 9 + 30 * clamp(due / 1.1, 0, 1), col);
  if (now) disc(c.x, c.y, 3, col);
  if (far) {
    const d = Math.sign(f.x1 - g.player.x);
    const p = proj(g.player.x, HIT_Y);
    text(d > 0 ? '>>' : '<<', p.x + d * 24, p.y - 22, '#ff8f7a', { align: 'center', shadow: PAL.ink, scale: 2 });
  }

  // Where it would land.
  const aim = g.aim;
  if (aim == null) return;
  const out = aim < 3 || aim > WW - 3;
  const m = proj(clamp(aim, -8, WW + 8), LAND_Y);
  const ink = out ? '#ff6f5a' : Math.abs(aim - g.rival.x) >= OPEN_GAP ? PAL.yellowHi : PAL.white;
  const [mx, my] = [Math.round(m.x), Math.round(m.y)];
  for (const [dx, dy, w, h] of [[-8, 0, 5, 1], [4, 0, 5, 1], [0, -5, 1, 3], [0, 3, 1, 3]]) {
    rect(mx + dx, my + dy + 1, w, h, PAL.ink);
    rect(mx + dx, my + dy, w, h, ink);
  }
  if (out) text('OUT', mx, my - 14, ink, { align: 'center', shadow: PAL.ink });
}

function drawSpinBall() {
  const b = g.ball;
  if (!b || b.y < -40 || b.y > 275) return;
  const f = g.flight;
  const col = f.side === 'in' ? BALL_COL[f.kind] : SHOT_COL[f.kind];
  g.trail.forEach((t, i) => {
    const p = proj(t.x, t.y, t.z + 4);
    const n = i / g.trail.length;
    ctx.globalAlpha = 0.15 + 0.7 * n;
    const s = n > 0.6 ? 3 : 2;
    rect(p.x - s / 2, p.y - s / 2, s, s, col);
  });
  ctx.globalAlpha = 1;
  const p = proj(b.x, b.y);
  const r = Math.max(3, 4.4 * p.s);
  drawShadow(p.x, p.y, r, Math.max(1, r * 0.4), 0.4);
  const y = p.y - b.z * p.s - r;
  drawBall(p.x, y, r);
  // What is coming. Later games only say once it has crossed the net.
  if (g.phase === 'in' && !g.struck && (g.game < 3 || b.y > NET_Y)) {
    const label = f.kind.toUpperCase();
    const w = textW(label, 1, 1) + 8;
    const x = clamp(p.x + r + 5, 4, W - w - 4);
    rrect(x - 1, y - 7, w + 2, 13, 4, PAL.ink);
    rrect(x, y - 6, w, 11, 3, col);
    text(label, x + 4, y - 4, PAL.ink, { sp: 1 });
  }
}

export function drawSpin(vis) {
  if (!g || vis <= 0) return;
  const time = host.S.time;
  ctx.globalAlpha = 1;
  drawAids();
  drawPlayer(g.rival, RIVAL_Y, false, time);
  const nearSide = !g.ball || g.ball.y > NET_Y;
  if (!nearSide) drawSpinBall();
  drawNet();
  drawPlayer(g.player, HIT_Y + 6, true, time);
  if (nearSide) drawSpinBall();
  for (const f of g.floaters) {
    const p = proj(f.x, f.y, f.z);
    const w = textW(f.text, 1, 1);
    ctx.globalAlpha = Math.min(1, f.life / 0.3);
    text(f.text, clamp(p.x, w / 2 + 4, W - w / 2 - 4), p.y - 6, TONE[f.tone], { align: 'center', shadow: PAL.ink, sp: 1 });
    ctx.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------- HUD

function box(x, y, w, h) {
  rrect(x - 2, y - 2, w + 4, h + 5, 6, PAL.ink);
  rrect(x - 1, y - 1, w + 2, h + 2, 5, '#5f7a64');
  rrect(x, y, w, h, 4, '#0d1f16');
}

function drawSpinHUD() {
  box(5, 5, 52, 24);
  text('SCORE', 31, 8, PAL.white, { align: 'center', sp: 1 });
  text(String(g.score), 31, 19, PAL.yellow, { align: 'center', sp: 1 });
  const w = 136;
  const x = Math.round(clamp(W / 2 - w / 2, 65, W - 33 - w));
  box(x, 5, w, 24);
  const cx = x + w / 2;
  const a = tennis(g.you, g.them);
  const b = tennis(g.them, g.you);
  text('YOU', x + 8, 13, PAL.yellow, { sp: 1 });
  text('RIVAL', x + w - 8 - textW('RIVAL', 1, 1), 13, '#ff8f7a', { sp: 1 });
  serif(a, cx - 17 - serifW(a, 16) / 2, 11, 16, PAL.white);
  rect(cx - 2, 17, 4, 1, PAL.dim);
  serif(b, cx + 13 - serifW(b, 16) / 2, 11, 16, PAL.white);

  // The objective and how far along it is.
  const goal = g.goal;
  const done = !!g.goalNote;
  const label = done ? 'OBJECTIVE DONE +150' : goal.text;
  const pips = goal.n * 9;
  const gw = textW(label, 1, 0) + pips + 18;
  const gx = Math.round(W / 2 - gw / 2);
  rrect(gx - 1, 36, gw + 2, 17, 5, PAL.ink);
  rrect(gx, 37, gw, 15, 4, done ? PAL.yellow : PAL.panel);
  text(label, gx + 7, 41, done ? PAL.ink : PAL.cream, { sp: 0 });
  for (let i = 0; i < goal.n; i++) {
    const px = gx + gw - pips - 1 + i * 9;
    disc(px, 44, 3, done ? PAL.ink : i < g.goalN ? PAL.yellowLo : '#3f6b50');
    disc(px, 44, 2, i < g.goalN || done ? PAL.yellow : PAL.panel);
  }
}

// A shot's flight, in miniature.
function shotArt(shot, x, y, w, c) {
  for (let i = 0; i <= w; i += 2) {
    const u = i / w;
    const h = shot === 'flat' ? 2 + u * 2 : shot === 'loop' ? 10 * 4 * u * (1 - u) * 0.95 : 7 * Math.sin(Math.PI * Math.min(1, u * 1.5)) * (u < 0.67 ? 1 : 0);
    rect(x + i, y - h, 2, 1, c);
  }
  disc(x + w + 2, y - (shot === 'flat' ? 4 : 0), 1.5, c);
}

function drawBar() {
  const L = barLayout();
  const due = g.due;
  const live = g.phase === 'in' && !g.struck && !g.pending;
  const tall = L.h > 30;
  SHOTS.forEach((shot, i) => {
    const x = L.x + i * (L.bw + 5);
    const c = SHOT_COL[shot];
    const down = host.S.time - (pressed[shot] ?? -9) < 0.14;
    const on = down || g.armed === shot || (g.pending && g.pending.shot === shot);
    const y = L.y + (down ? 2 : 0);
    // The first few balls: the shot that answers this one glows.
    const tip = live && g.game === 1 && g.returns < 5 && ANSWER[g.flight.kind] === shot && Math.floor(host.S.time * 5) % 2;
    rrect(x - 2, L.y - 1, L.bw + 4, L.h + 5, 7, PAL.ink);
    rrect(x - 1, y - 1, L.bw + 2, L.h + 2, 6, tip ? '#ffffff' : c);
    rrect(x, y, L.bw, L.h, 5, on ? c : PAL.panel);
    const ink = on ? PAL.ink : PAL.cream;
    const name = shot.toUpperCase();
    const beats = 'FOR ' + { flat: 'HIGH', slice: 'FAST', loop: 'LOW' }[shot];
    if (tall) {
      shotArt(shot, x + L.bw - 28, y + 15, 20, on ? PAL.ink : c);
      text(name, x + 7, y + 8, ink, { sp: 1 });
      text(beats, x + 7, y + 24, on ? PAL.ink : c, { sp: 1 });
    } else {
      text(name, x + L.bw / 2, y + 4, ink, { align: 'center', sp: 1 });
      text(beats, x + L.bw / 2, y + 15, on ? PAL.ink : c, { align: 'center', sp: 0 });
    }
    if (!host.S.touch && tall) text(String(i + 1), x + L.bw - 9, y + 24, on ? PAL.ink : PAL.dim);
  });
  // The one cue: when to choose, and when to swing.
  if (!live) return;
  const now = due <= 0.16;
  const msg = now ? 'NOW!' : g.armed ? g.armed.toUpperCase() + ' READY - TAP AT THE RING' : 'SHOT CHOICE';
  const w = textW(msg, 1, 1) + 14;
  const y = L.y - 18;
  // Short screens have no room under the player's feet: stand the cue beside them.
  const px = proj(g.player.x, HIT_Y).x;
  const cx = tall ? W / 2 : px > W / 2 ? px - w / 2 - 26 : px + w / 2 + 26;
  rrect(cx - w / 2 - 1, y - 1, w + 2, 15, 5, PAL.ink);
  rrect(cx - w / 2, y, w, 13, 4, now ? PAL.yellow : due > EARLY ? PAL.panel : PAL.panelHi);
  text(msg, cx, y + 3, now ? PAL.ink : PAL.cream, { align: 'center', sp: 1 });
}

function notice(title, lines, col) {
  const y = Math.round(proj(100, NET_Y).y) - 8;
  const w = Math.max(...lines.map((s) => textW(s, 1, 0)), textW(title, 2, 1)) + 20;
  const h = 25 + lines.length * 11;
  rrect(W / 2 - w / 2 - 1, y - 1, w + 2, h + 2, 6, col);
  rrect(W / 2 - w / 2, y, w, h, 5, PAL.panel);
  text(title, W / 2, y + 7, col, { align: 'center', scale: 2, sp: 1 });
  lines.forEach((s, i) => text(s, W / 2, y + 26 + i * 11, PAL.cream, { align: 'center', sp: 0 }));
}

// ---------------------------------------------------------------- screens

export const SPIN_SCREENS = {
  spin(k) {
    if (!g) return;
    ctx.globalAlpha = k;
    drawSpinHUD();
    ctx.globalAlpha = 1;
    drawBar();
    iconBtn('pause', 'pause', W - 23, 7, pauseSpin);
    if (g.phase === 'ready' && g.rally === 1) {
      notice('GAME ' + g.game, g.game === 1 ? ['MOVE TO THE RING, PICK A SHOT,', 'TAP IT AS THE RING CLOSES'] : ['THE RIVAL IS QUICKER NOW'], PAL.yellow);
    } else if (g.phase === 'point' && g.result && g.pt > 0.15) {
      const r = g.result;
      notice(r.title, [r.why, r.won ? 'POINT TO YOU +100' : 'POINT TO THE RIVAL'], r.won ? PAL.yellow : '#ff8f7a');
    } else if (hold > 0) notice('READY', ['PLAY ON'], PAL.yellow);
    host.S.primary = () => play();
    host.S.back = pauseSpin;
  },

  spinpaused(k) {
    const w = 150;
    const h = 171;
    const x = Math.round((W - w) / 2);
    const y = Math.round((H - h) / 2);
    const resume = () => {
      hold = 0.9;
      host.go('spin');
    };
    panel(k, x, y, w, h, 'dark', () => {
      serif('PAUSED', W / 2 + 2, y + 15, 16, PAL.cream, { align: 'center', sp: 4 });
      rect(W / 2 - 12, y + 33, 24, 1, PAL.cream);
      pill('resume', 'RESUME', W / 2, y + 46, 104, 19, resume);
      ghost('restart', 'RESTART', W / 2, y + 76, 104, 15, () => startSpin());
      ghost('sound', 'SOUND', W / 2, y + 97, 104, 15, host.openSound);
      ghost('theme', 'THEME', W / 2, y + 118, 104, 15, host.openTheme);
      ghost('home', 'HOME', W / 2, y + 139, 104, 15, () => host.go('title'));
    });
    host.S.primary = resume;
    host.S.back = resume;
  },

  spinover(k) {
    if (!g) return;
    const w = 196;
    const h = 190;
    const x = Math.round((W - w) / 2);
    const y = Math.round((H - h) / 2) - 4;
    const home = () => host.go('title');
    const next = () => startSpin(g.won ? { game: g.game + 1, score: g.score, goalAt: g.goalAt + (g.goalNote ? 1 : 0), goals: g.goals, best: g.best, returns: g.returns, cleans: g.cleans } : null);
    panel(k, x, y, w, h, 'cream', () => {
      serif(g.won ? 'GAME WON' : 'GAME LOST', W / 2 + 1, y + 15, 22, PAL.ink, { align: 'center', sp: 1 });
      rect(W / 2 - 16, y + 41, 32, 1, PAL.ink);
      text('SCORE ' + g.score, W / 2, y + 50, PAL.ink, { align: 'center', scale: 2, sp: 1 });
      text(newBest ? 'NEW BEST!' : 'BEST ' + best, W / 2, y + 69, newBest ? '#b3541e' : '#7d7354', { align: 'center', sp: 1 });
      const rows = [['CLEAN RETURNS', g.cleans + ' OF ' + g.returns], ['LONGEST RALLY', String(g.best)], ['OBJECTIVES DONE', String(g.goals)]];
      rows.forEach(([a, b], i) => {
        const ry = y + 85 + i * 13;
        text(a, x + 22, ry, '#7d7354', { sp: 1 });
        text(b, x + w - 22 - textW(b, 1, 1), ry, PAL.ink, { sp: 1 });
      });
      roundBtn('home', 'home', 'HOME', W / 2 - 32, y + 146, home);
      roundBtn('next', g.won ? 'next' : 'replay', g.won ? 'NEXT GAME' : 'PLAY AGAIN', W / 2 + 32, y + 146, next);
    });
    host.S.primary = next;
    host.S.back = home;
  },
};
