"""Tests for Spin (js/spin.js, js/spinview.js). About half a minute.

    python tests/spin_test.py [screenshot folder] [rules|phone|keys ...]
"""

import os
import sys
import time

import e2e
from playwright.sync_api import sync_playwright

check = e2e.check

# The rules on their own: one return at a time, graded.
RULES = r"""async () => {
  const { SpinGame, READS, GOALS, tennis } = await import('/js/spin.js');
  const out = {};
  // Plays one ball: pick a shot, then swing `due` seconds before it arrives.
  const one = (kind, shot, due, side = 'middle', game = 2) => {
    const g = new SpinGame(() => {}, () => 0.5, { game });
    g.goOn(); g.rivalHit(kind);
    let n = 0, tapped = false;
    while (g.phase === 'in' && n++ < 4000) {
      if (g.choosing) { if (!shot) break; g.choose(shot); }
      if (due !== null && !tapped && g.shot && g.due <= due) tapped = g.hit(side);
      g.update(1 / 240);
    }
    while (g.phase === 'out' && n++ < 8000) g.update(1 / 240);
    return { g, r: g.last, score: g.score, title: g.result && g.result.title };
  };
  out.grades = {};
  for (const [n, d] of [['early', 0.45], ['clean', 0.02], ['late', -0.33]]) out.grades[n] = one('high', 'flat', d).r.timing;
  out.cleanScore = one('high', 'flat', 0.02).score; out.lateScore = one('high', 'flat', -0.33).score;
  out.net = one('low', 'flat', 0.4).title; out.long = one('fast', 'loop', 0.4).title;
  out.badButClean = one('low', 'flat', 0.02).r.fail;
  out.tooLate = one('high', 'flat', null).title;
  const w = one('high', null, 0).g; const t0 = w.flight.t; for (let i = 0; i < 3000; i++) w.update(1 / 60);
  out.waits = w.choosing && w.flight.t === t0;
  const soon = new SpinGame(() => {}, () => 0.5); soon.goOn(); soon.rivalHit('high'); soon.choose('flat'); out.soon = soon.hit('left') === false && !soon.pending;
  const held = one('high', 'flat', null, 'left', 1).g; out.held = held.holding; held.hit('left'); held.update(1 / 60); out.heldClean = held.last.clean;
  const pt = new SpinGame(() => {}, () => 0.5); pt.goOn(); pt.rivalHit('low'); pt.miss('X', 'Y'); for (let i = 0; i < 1200; i++) pt.update(1 / 60);
  out.pointWaits = pt.phase === 'point'; pt.goOn(); out.pointGoes = pt.phase === 'ready';
  out.open = one('high', 'flat', 0.02, 'left').r.place; out.rival = one('high', 'flat', 0.02).r.place;
  out.openScore = one('high', 'flat', 0.02, 'left').score; out.rivalScore = out.cleanScore;
  out.same = JSON.stringify([1, 2, 3].map(() => one('fast', 'slice', 0.02, 'left').score));
  out.peaks = {}; out.times = {};
  for (const s of ['flat', 'slice', 'loop']) {
    const g = new SpinGame(() => {}, () => 0.5, { game: 2 }); g.goOn(); g.rivalHit({ flat: 'high', slice: 'fast', loop: 'low' }[s]); g.choose(s);
    while (g.phase === 'in') { if (g.due <= 0.02) g.hit('middle'); g.update(1 / 240); }
    let z = 0; out.times[s] = g.flight.T;
    while (g.phase === 'out') { g.update(1 / 240); z = Math.max(z, g.ball.z); }
    out.peaks[s] = Math.round(z);
  }
  const g = new SpinGame(() => {}, () => 0.5);
  g.track({ clean: true, shot: 'flat' }); g.breakRow(); out.rowBroken = g.goalN;
  g.track({ clean: true, shot: 'flat' }); const s0 = g.score; g.track({ clean: true, shot: 'flat' }); out.goalPays = g.score - s0;
  out.goals = GOALS.map((goal, i) => { const q = new SpinGame(() => {}, () => 0.5, { goalAt: i }); for (let k = 0; k < goal.n; k++) q.track({ clean: true, place: 'open', read: 'good', shot: ['flat', 'slice', 'loop'][k % 3] }); return !!q.goalNote; });
  out.tennis = [tennis(1, 0), tennis(2, 3), tennis(3, 3), tennis(4, 3)].join();
  // Whole games by three kinds of player.
  const rnd = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const bots = {
    sharp: (r) => ({ due: 0.03, read: 1, open: 1 }),
    casual: (r) => ({ due: (r() - 0.45) * 0.75, read: r() < 0.75, open: r() < 0.7 }),
    masher: (r) => ({ due: 0.59 - r() * 0.3, read: 0, open: 0 }),
  };
  out.bots = {};
  for (const name in bots) {
    let won = 0, score = 0, rallies = 0, hits = 0, secs = 0, stuck = 0; const N = 40;
    for (let k = 0; k < N; k++) {
      const r = rnd(77 + k * 131); const q = new SpinGame(() => {}, r); let plan = null, t = 0;
      while (q.phase !== 'over' && t < 900) {
        if (q.waiting) q.goOn();
        if (q.phase === 'in' && !q.struck) {
          if (!plan) plan = bots[name](r);
          const best = Object.keys(READS[q.flight.kind]).find((s) => READS[q.flight.kind][s] === 'good');
          if (q.choosing) q.choose(plan.read ? best : ['flat', 'slice', 'loop'][Math.floor(r() * 3)]);
          else if (q.shot && (q.holding || q.due <= plan.due) && !q.pending) q.hit(plan.open ? (q.rival.x > 100 ? 'left' : 'right') : ['left', 'middle', 'right'][Math.floor(r() * 3)]);
        } else plan = null;
        q.update(1 / 60); t += 1 / 60;
      }
      if (t >= 900) stuck++; won += q.won ? 1 : 0; score += q.score; rallies += q.rally; hits += q.returns; secs += t;
    }
    out.bots[name] = { won: won / N, score: Math.round(score / N), perReturn: Math.round(score / hits), perRally: +(hits / rallies).toFixed(1), secs: Math.round(secs / N), stuck };
  }
  return out;
}"""


def rules(browser, url):
    page = browser.new_context().new_page()
    page.add_init_script(e2e.RETURNING)
    page.goto(url)
    r = page.evaluate(RULES)
    check("spin: swings grade as early, clean and late", r["grades"] == {"early": "early", "clean": "clean", "late": "late"}, r["grades"])
    check("spin: clean timing scores more than late", r["cleanScore"] > r["lateScore"], [r["cleanScore"], r["lateScore"]])
    check("spin: the open court scores more than the rival's racket", r["open"] == "open" and r["rival"] == "rival" and r["openScore"] > r["rivalScore"], [r["openScore"], r["rivalScore"]])
    check("spin: the same return always scores the same", len(set(r["same"].strip("[]").split(","))) == 1, r["same"])
    check("spin: a wrong shot, mistimed, fails with its own reason", r["net"] == "INTO THE NET" and r["long"] == "LONG", [r["net"], r["long"]])
    check("spin: a wrong shot timed perfectly still goes over", r["badButClean"] is None)
    check("spin: the ball waits for a choice, however long", r["waits"])
    check("spin: a tap far too soon costs nothing", r["soon"])
    check("spin: the first balls wait at the perfect moment", r["held"] and r["heldClean"])
    check("spin: an ended point waits for a tap", r["pointWaits"] and r["pointGoes"])
    check("spin: never swinging loses the point as too late", r["tooLate"] == "TOO LATE", r["tooLate"])
    p, t = r["peaks"], r["times"]
    check("spin: the three shots fly differently", p["loop"] > p["slice"] + 20 and p["loop"] > p["flat"] + 20 and t["flat"] < t["slice"] < t["loop"], [p, t])
    check("spin: rows break, objectives pay and all can be finished", r["rowBroken"] == 0 and r["goalPays"] == 150 and all(r["goals"]), [r["rowBroken"], r["goalPays"], r["goals"]])
    check("spin: tennis scoring", r["tennis"] == "15,30,40,AD", r["tennis"])
    b = r["bots"]
    check("spin: skill decides games, and every game ends", b["sharp"]["won"] > 0.9 and b["masher"]["won"] < 0.2 and b["sharp"]["perReturn"] > b["casual"]["perReturn"] > b["masher"]["perReturn"] and not any(x["stuck"] for x in b.values()), b)


def phone(browser, url):
    ctx = browser.new_context(viewport={"width": 375, "height": 812}, has_touch=True, is_mobile=True, device_scale_factor=2)
    ctx.add_init_script(e2e.RETURNING)
    d = e2e.Driver(ctx.new_page())
    d.pg.goto(url)
    d.screen("title", 1.4)
    d.shot("spin-title")
    d.ev("__court.save.commit()")
    before = d.saved()
    d.tap("spin")
    d.screen("spin", 0.5)
    check("spin: one tap from the landing into play", d.ev("__court.S.game === null && !!__spin.spin.game"))
    d.shot("spin-ready")
    G = "__spin.spin.game"
    bar = [65, 187, 310]
    tap = lambda i: d.pg.touchscreen.tap(bar[i], 775)
    time.sleep(1.5)
    check("spin: the opening card waits for a tap", d.ev(f"{G}.phase==='ready' && {G}.waiting"))
    d.pg.touchscreen.tap(180, 300)
    seen = {}
    for i, (kind, shot, side) in enumerate([("high", "flat", 0), ("fast", "slice", 1), ("low", "loop", 2)]):
        d.wait(f"!{G}.waiting")
        d.ev(f"{G}.rivalHit('{kind}')")
        d.wait(f"{G}.choosing")
        time.sleep(0.4)
        d.shot(f"spin-choose-{kind}")
        tap(i)
        d.wait(f"{G}.shot && {G}.due < 0.7")
        d.shot(f"spin-aim-{shot}")
        d.wait(f"{G}.due < 0.1")
        d.shot(f"spin-now-{shot}")
        # The third ball is not held for the player, so make sure of the moment.
        d.ev(f"{G}.flight.t = {G}.flight.T - 0.12")
        tap(side)
        d.wait(f"{G}.phase==='out'", 3000)
        time.sleep(0.15)
        d.shot(f"spin-{shot}")
        seen[shot] = d.ev(f"[{G}.last.shot,{G}.last.side,{G}.last.fail]")
    check("spin: two taps play each shot to each side", seen == {"flat": ["flat", "left", None], "slice": ["slice", "middle", None], "loop": ["loop", "right", None]}, seen)
    d.ev(f"{G}.rivalHit('high')")
    d.wait(f"{G}.choosing")
    d.tap("pause")
    d.screen("spinpaused", 0.5)
    d.shot("spin-paused")
    d.tap("sound")
    d.wait("__court.S.overlayT>=1")
    d.tap("done")
    d.wait("__court.S.overlayT<=0")
    d.tap("resume")
    d.screen("spin", 1.2)
    check("spin: after a pause the ball is still waiting", d.ev(f"{G}.choosing"))
    d.ev(f"{G}.miss('INTO THE NET', 'LOW BALL: TRY LOOP NEXT TIME')")
    time.sleep(1.5)
    d.shot("spin-lost")
    check("spin: a lost point stays up until tapped", d.ev(f"{G}.phase") == "point")
    d.ev(f"{G}.you=3; {G}.them=0; {G}.over=false; {G}.endPoint(true,'WINNER!','THE RIVAL COULD NOT REACH IT')")
    time.sleep(0.9)
    d.pg.touchscreen.tap(180, 300)
    d.screen("spinover", 0.6, 8000)
    d.shot("spin-over")
    score = d.ev(f"{G}.score")
    d.tap("next")
    d.screen("spin", 0.3)
    check("spin: winning goes on to game 2 with the score kept", d.ev(f"{G}.game") == 2 and d.ev(f"{G}.score") == score, score)
    d.tap("pause")
    d.screen("spinpaused", 0.5)
    d.tap("home")
    d.screen("title", 0.8)
    after = d.saved()
    check("spin: the main game's save is untouched", (before or {}).get("progress") == (after or {}).get("progress") and (before or {}).get("leaderboard") == (after or {}).get("leaderboard"))
    check("spin: its best score is kept on this device", d.ev("Number(localStorage.getItem('the-court.spin'))") == score)
    # The main game straight after.
    d.ev("__court.beginRun(0)")
    d.screen("play", 0.3)
    check("spin: The Rally plays as before afterwards", d.ev("__court.S.game.blocks.length > 0 && __court.S.game.state === 'play'"))
    d.shot("spin-then-rally")
    check("no console errors (spin, phone)", not d.errors, d.errors[:3])
    ctx.close()


def keys(browser, url):
    for name, w, h in [("desktop", 1280, 800), ("landscape phone", 812, 375), ("small phone", 320, 480)]:
        ctx = browser.new_context(viewport={"width": w, "height": h})
        ctx.add_init_script(e2e.RETURNING)
        d = e2e.Driver(ctx.new_page())
        d.pg.goto(url)
        d.screen("title", 1.4)
        d.shot(f"spin-title-{w}")
        d.click("spin")
        d.screen("spin", 0.4)
        G = "__spin.spin.game"
        d.shot(f"spin-card-{w}")
        d.pg.keyboard.press("Space")
        d.ev(f"{G}.rivalHit('low')")
        d.wait(f"{G}.choosing")
        d.shot(f"spin-choose-{w}")
        d.pg.keyboard.press("3")
        d.wait(f"{G}.shot && {G}.due < 0.05")
        d.shot(f"spin-{w}")
        d.pg.keyboard.press("ArrowLeft")
        d.wait(f"{G}.phase==='out'", 3000)
        last = d.ev(f"[{G}.last.shot,{G}.last.side,{G}.last.clean]")
        check(f"spin: 3 picks a loop and Left hits it left ({name})", last == ["loop", "left", True], last)
        d.pg.keyboard.press("Escape")
        d.screen("spinpaused", 0.3)
        check(f"no console errors (spin, {name})", not d.errors, d.errors[:3])
        ctx.close()


if __name__ == "__main__":
    srv = e2e.serve()
    url = f"http://127.0.0.1:{srv.server_address[1]}/?debug=1&look=0"
    if e2e.SHOTS:
        e2e.SHOTS.mkdir(parents=True, exist_ok=True)
    # Name parts after the folder to run only those.
    parts = {"rules": rules, "phone": phone, "keys": keys}
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True)
        for part in [parts[n] for n in sys.argv[2:] or parts]:
            part(browser, url)
        failed = [r for r in e2e.results if not r[1]]
        print(f"\n{len(e2e.results) - len(failed)} passed, {len(failed)} failed", flush=True)
        os._exit(1 if failed else 0)  # closing Chrome can hang; ending the process takes it along
