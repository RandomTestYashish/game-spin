// Spin on screen: the court with its net, the two players, the shot buttons,
// the HUD, the screens and the input. The rules are in js/spin.js.

import { W, H, K, ctx, PAL, rect, rrect, disc, text, textWidth as textW, serif, serifW, trap, clamp, easeOut } from './gfx.js';
import { proj, drawBall, drawShadow } from './scene.js';
import { ui, pill, ghost, iconBtn, panel, roundBtn } from './ui.js';
import { SpinGame, SHOTS, SIDES, SIDE_X, NET_Y, NET_H, HIT_Y, LAND_Y, RIVAL_Y, EARLY, LATE, ANSWER, tennis } from './spin.js';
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
let pressed = []; // when each of the three buttons was last pressed
let soonAt = -9; // when a tap last came too soon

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
  else if (type === 'choose') {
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
  g.update(dt);
}

// ---------------------------------------------------------------- input
// Three buttons and nothing else: first they are the shots, then where to hit.
// They act on the press, not the release. Any tap moves on from a card.

function barLayout() {
  const h = H >= 440 ? 38 : 26;
  const w = Math.min(W - 12, 270);
  const bw = Math.floor((w - 10) / 3);
  return { x: Math.round((W - bw * 3 - 10) / 2), y: H - h - 7, bw, h };
}

function buttonAt(p) {
  const b = barLayout();
  if (p.y < b.y - 8) return -1;
  const i = Math.floor((p.x - b.x + 2.5) / (b.bw + 5));
  return i >= 0 && i < 3 ? i : -1;
}

function press(i) {
  if (g.goOn()) return host.audio.sfx('confirm');
  if (hold > 0 || i < 0) return;
  pressed[i] = host.S.time;
  if (!g.shot) g.choose(SHOTS[i]);
  else if (!g.hit(SIDES[i]) && g.phase === 'in' && !g.pending) soonAt = host.S.time;
}

export function spinPointerDown(p) {
  if (!spinLive()) return false;
  press(buttonAt(p));
  return true;
}

export function spinKey(k) {
  if (!spinLive()) return false;
  const i = { 1: 0, 2: 1, 3: 2, arrowleft: 0, arrowdown: 1, arrowright: 2 }[k];
  if (i === undefined) return false;
  press(i);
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
  } else if (back && g.shot && g.phase === 'in') {
    // Shot chosen: the racket goes to where that swing starts.
    const s = SWING[(shot = g.shot)];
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

// A solid flat ring on the grass.
function groundRing(x, y, r, c, thick = 2) {
  const n = Math.ceil(r * 7);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    rect(x + Math.cos(a) * r - thick / 2, y + Math.sin(a) * r * 0.42 - thick / 2, thick, thick, c);
  }
}

// Step 2 only: a spot for each side to hit to, and the ring the ball is coming to.
function drawAids() {
  if (g.phase !== 'in' || g.struck || !g.shot) return;
  SIDES.forEach((side, i) => {
    const m = proj(SIDE_X[side], LAND_Y - 6);
    const open = g.sideIs(side) === 'open';
    const c = open ? PAL.yellow : PAL.white;
    ctx.globalAlpha = open ? 0.9 : 0.4;
    groundRing(m.x, m.y, 15, c);
    text(['<', '|', '>'][i], m.x, m.y - 3, c, { align: 'center', shadow: PAL.ink });
    ctx.globalAlpha = 1;
  });
  const c = proj(g.flight.x1, HIT_Y);
  const now = Math.abs(g.due) <= g.cleanWindow();
  groundRing(c.x, c.y, 13, PAL.ink, 4);
  groundRing(c.x, c.y, 13, now ? '#ffffff' : SHOT_COL[g.shot], now ? 3 : 2);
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
  const r = Math.max(4, 5.6 * p.s);
  drawShadow(p.x, p.y, r, Math.max(1, r * 0.4), 0.4);
  const y = p.y - b.z * p.s - r;
  drawBall(p.x, y, r);
  // While it waits: how high it is, down to its shadow.
  if (g.choosing) {
    for (let q = y + r + 2; q < p.y - 1; q += 4) rect(p.x - 0.5, q, 1, 2, PAL.white);
    if (f.kind === 'fast') for (const [dx, n] of [[-5, 12], [0, 18], [5, 12]]) rect(p.x + dx, y - r - 3 - n, 1, n, col);
    if (Math.floor(host.S.time * 3) % 2) for (const dx of [-1, 1]) text(dx < 0 ? '>' : '<', p.x + dx * (r + 8), y - 3, PAL.white, { align: 'center', shadow: PAL.ink });
  }
}

export function drawSpin(vis) {
  if (!g || vis <= 0) return;
  const time = host.S.time;
  ctx.globalAlpha = 1;
  if (g.choosing) {
    // Everything but the ball steps back while there is a choice to make.
    ctx.globalAlpha = 0.35;
    rect(0, 0, W, H, '#06120c');
    ctx.globalAlpha = 1;
  }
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
  const label = done ? 'GOAL DONE +150' : 'GOAL: ' + goal.text;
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

// The three buttons. Lit when they want an answer, dim when there is nothing to do.
function drawBar() {
  const L = barLayout();
  const time = host.S.time;
  const live = g.phase === 'in' && !g.struck && !g.pending && !g.waiting;
  const aiming = !!g.shot && g.phase !== 'ready';
  const tall = L.h > 30;
  const guide = g.game === 1 && g.returns < 6;
  if (!live) ctx.globalAlpha = 0.45;
  for (let i = 0; i < 3; i++) {
    const x = L.x + i * (L.bw + 5);
    const down = time - (pressed[i] ?? -9) < 0.14;
    const y = L.y + (down ? 2 : 0);
    const shot = SHOTS[i];
    const is = g.sideIs(SIDES[i]);
    const best = live && guide && (aiming ? is === 'open' : ANSWER[g.flight.kind] === shot);
    const c = aiming ? (is === 'open' ? PAL.yellow : PAL.cream) : SHOT_COL[shot];
    const name = (aiming ? SIDES[i] : shot).toUpperCase();
    const sub = aiming ? { open: 'OPEN', good: 'OK', rival: 'RIVAL HERE' }[is] : 'FOR ' + { flat: 'HIGH', slice: 'FAST', loop: 'LOW' }[shot];
    const on = down || (best && Math.floor(time * 3) % 2 === 0);
    rrect(x - 2, L.y - 1, L.bw + 4, L.h + 5, 7, PAL.ink);
    rrect(x - 1, y - 1, L.bw + 2, L.h + 2, 6, c);
    rrect(x, y, L.bw, L.h, 5, on ? c : PAL.panel);
    const ink = on ? PAL.ink : PAL.cream;
    const big = tall && textW(name, 2, 0) <= L.bw - 6 ? 2 : 1;
    text(name, x + L.bw / 2, y + (tall ? (big === 2 ? 5 : 9) : 4), ink, { align: 'center', scale: big, sp: big === 2 ? 0 : 1 });
    text(sub, x + L.bw / 2, y + L.h - 12, on ? PAL.ink : c, { align: 'center', sp: 0 });
  }
  ctx.globalAlpha = 1;
}

function pillText(msg, y, face, ink, scale = 1) {
  const w = textW(msg, scale, 1) + 16;
  const h = 7 * scale + 8;
  rrect(W / 2 - w / 2 - 1, y - 1, w + 2, h + 2, 5, PAL.ink);
  rrect(W / 2 - w / 2, y, w, h, 4, face);
  text(msg, W / 2, y + 4, ink, { align: 'center', scale, sp: 1 });
}

// Step 2's timing bar: the ball runs along it; tap while it is in the gold.
function drawTiming() {
  const L = barLayout();
  const w = Math.min(200, W - 24);
  const x = Math.round(W / 2 - w / 2);
  const y = L.y - 15;
  const span = [1.3, -LATE];
  const at = (due) => x + 3 + (w - 6) * clamp((span[0] - due) / (span[0] - span[1]), 0, 1);
  const cw = g.cleanWindow();
  const now = Math.abs(g.due) <= cw;
  rrect(x - 1, y - 1, w + 2, 12, 5, PAL.cream);
  rrect(x, y, w, 10, 4, PAL.panel);
  rect(at(EARLY), y + 2, at(-LATE) - at(EARLY), 6, '#7a5a2a');
  rect(at(cw), y + 1, at(-cw) - at(cw), 8, now ? '#ffffff' : PAL.yellow);
  const bx = at(g.due);
  disc(bx, y + 4.5, 6, PAL.ink);
  disc(bx, y + 4.5, 5, '#d8f04a');
}

// What to do now, always in the same place: over the far court.
function drawStep() {
  if (g.phase === 'out' && g.last && !g.last.fail) {
    const r = g.last;
    const word = r.clean ? 'CLEAN HIT' : r.timing === 'early' ? 'A BIT EARLY' : 'A BIT LATE';
    pillText(word + ' +' + r.gain, barLayout().y - 22, r.clean ? PAL.yellow : PAL.cream, PAL.ink);
    return;
  }
  if (g.phase !== 'in' || g.struck || g.pending) return;
  // Clear of the spots to hit to, and never over the waiting ball.
  const b = proj(g.ball.x, g.ball.y, g.ball.z);
  const top = Math.round(proj(100, 78).y) - 10;
  const y = g.choosing ? Math.min(top, Math.round(b.y) - 58) : top;
  if (!g.shot) {
    if (g.choosing) step(y, g.flight.kind.toUpperCase() + ' BALL', '1. PICK A SHOT', BALL_COL[g.flight.kind]);
    return;
  }
  const now = Math.abs(g.due) <= g.cleanWindow();
  const soon = host.S.time - soonAt < 0.5;
  if (now) step(y, 'TAP NOW!', '2. LEFT, MIDDLE OR RIGHT', PAL.white);
  else step(y, soon ? 'WAIT...' : g.due < 0 ? 'HURRY!' : 'GET READY', '2. TAP WHEN THE BALL IS IN THE GOLD', PAL.yellow);
  drawTiming();
}

function step(y, title, line, col) {
  const w = Math.max(textW(title, 2, 1), textW(line, 1, 0)) + 20;
  rrect(W / 2 - w / 2 - 1, y - 1, w + 2, 36, 6, col);
  rrect(W / 2 - w / 2, y, w, 34, 5, PAL.panel);
  text(title, W / 2, y + 5, col, { align: 'center', scale: 2, sp: 1 });
  text(line, W / 2, y + 23, PAL.cream, { align: 'center', sp: 0 });
}

function notice(title, lines, col) {
  const y = Math.round(proj(100, NET_Y).y) - 30;
  const w = Math.max(...lines.map((s) => textW(s, 1, 0)), textW(title, 2, 1)) + 20;
  const h = 40 + lines.length * 11;
  rrect(W / 2 - w / 2 - 1, y - 1, w + 2, h + 2, 6, col);
  rrect(W / 2 - w / 2, y, w, h, 5, PAL.panel);
  text(title, W / 2, y + 7, col, { align: 'center', scale: 2, sp: 1 });
  lines.forEach((s, i) => text(s, W / 2, y + 26 + i * 11, PAL.cream, { align: 'center', sp: 0 }));
  if (Math.floor(host.S.time * 2.5) % 3) text('TAP TO CONTINUE', W / 2, y + h - 12, col, { align: 'center', sp: 1 });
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
    if (g.phase === 'ready' && g.waiting) {
      notice('GAME ' + g.game, g.game === 1 ? ['1. THE BALL STOPS: PICK A SHOT', '2. IT COMES TO YOU: TAP A SIDE', 'HIT IT AWAY FROM THE RIVAL'] : ['THE RIVAL IS QUICKER NOW'], PAL.yellow);
    } else if (g.phase === 'point' && g.result && g.pt > 0.15) {
      const r = g.result;
      notice(r.title, [r.why, r.won ? 'POINT TO YOU +100' : 'POINT TO THE RIVAL'], r.won ? PAL.yellow : '#ff8f7a');
    } else if (hold > 0) pillText('READY?', Math.round(proj(100, NET_Y).y) + 20, PAL.yellow, PAL.ink, 2);
    else drawStep();
    host.S.primary = () => press(g.shot ? 1 : -1);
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
