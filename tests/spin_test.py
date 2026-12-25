"""Tests for Spin (js/spin.js, js/spinview.js). About half a minute.

    python tests/spin_test.py [screenshot folder] [rules|phone|keys ...]
"""

import sys
import time

import e2e
from playwright.sync_api import sync_playwright

check = e2e.check

# The rules on their own: one return at a time, graded.
RULES = r"""async () => {
  const { SpinGame, READS, GOALS, tennis } = await import('/js/spin.js');
  const out = {};
  // Plays one ball of a kind: swing `due` seconds before it arrives, standing `off` (-1..1) under it.
  const one = (kind, shot, due, off = 0, setup) => {
    const ev = [];
    const g = new SpinGame((t, a) => ev.push(t), () => 0.5);
    g.phase = 'ready'; g.rivalHit(kind); g.player.x = g.flight.x1 - off * 32; g.steered = true;
    if (setup) setup(g);
    let n = 0, tapped = false;
    while (g.phase === 'in' && n++ < 2000) { if (shot && !tapped && g.due <= due) tapped = g.swing(shot); g.update(1 / 240); }
    while (g.phase === 'out' && n++ < 4000) g.update(1 / 240);
    return { g, r: g.last, ev, score: g.score, title: g.result && g.result.title };
  };
  out.grades = {};
  for (const [n, d] of [['early', 0.3], ['clean', 0.02], ['late', -0.17]]) out.grades[n] = one('high', 'flat', d).r.timing;
  out.cleanScore = one('high', 'flat', 0.02).score; out.lateScore = one('high', 'flat', -0.17).score;
  out.net = one('low', 'flat', 0.3).title; out.long = one('fast', 'loop', 0.3).title;
  out.badButClean = one('low', 'flat', 0.02).r.fail;
  out.wide = one('high', 'flat', 0.02, 0.97).title;
  out.noSwing = one('high', null, 0).title;
  out.reach = one('high', 'flat', 0.02, 0, (g) => { g.player.x = g.flight.x1 > 100 ? 20 : 180; }).title;
  out.armedLate = one('high', 'flat', 1.0).r.timing;
  out.open = one('high', 'flat', 0.02, 0.8).r.place; out.rival = one('high', 'flat', 0.02, 0).r.place;
  out.openScore = one('high', 'flat', 0.02, 0.8).score; out.rivalScore = out.cleanScore;
  out.same = JSON.stringify([1, 2, 3].map(() => one('fast', 'slice', 0.02, 0.5).score));
  // The flights differ: peak height and time over the net.
  out.peaks = {}; out.times = {};
  for (const s of ['flat', 'slice', 'loop']) {
    const kind = { flat: 'high', slice: 'fast', loop: 'low' }[s];
    const g = new SpinGame(() => {}, () => 0.5); g.rivalHit(kind); g.player.x = g.flight.x1;
    while (g.phase === 'in') { if (g.due <= 0.02) g.swing(s); g.update(1 / 240); }
    let z = 0; out.times[s] = g.flight.T;
    while (g.phase === 'out') { g.update(1 / 240); z = Math.max(z, g.ball.z); }
    out.peaks[s] = Math.round(z);
  }
  // Every objective can be finished, and rows break.
  const g = new SpinGame(() => {}, () => 0.5);
  g.track({ clean: true, shot: 'flat' }); g.breakRow(); out.rowBroken = g.goalN;
  g.track({ clean: true, shot: 'flat' }); const s0 = g.score; g.track({ clean: true, shot: 'flat' }); out.goalPays = g.score - s0;
  out.goals = GOALS.map((goal, i) => { const q = new SpinGame(() => {}, () => 0.5, { goalAt: i }); for (let k = 0; k < goal.n; k++) q.track({ clean: true, place: 'open', read: 'good', shot: ['flat', 'slice', 'loop'][k % 3] }); return !!q.goalNote; });
  out.tennis = [tennis(1, 0), tennis(2, 3), tennis(3, 3), tennis(4, 3)].join();
  // Whole games by three kinds of player.
  const rnd = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const bots = {
    sharp: (r) => ({ due: 0.03, read: 1, aim: 0.75 }),
    casual: (r) => ({ due: (r() - 0.45) * 0.4, read: r() < 0.7, aim: 0.45 }),
    masher: (r) => ({ due: 0.41 - r() * 0.3, read: r() < 0.33, aim: 0 }),
  };
  out.bots = {};
  for (const name in bots) {
    let won = 0, score = 0, rallies = 0, hits = 0, secs = 0, stuck = 0; const N = 40;
    for (let k = 0; k < N; k++) {
      const r = rnd(77 + k * 131); const q = new SpinGame(() => {}, r); let plan = null, t = 0;
      while (q.phase !== 'over' && t < 900) {
        if (q.phase === 'in' && !q.struck) {
          if (!plan) plan = bots[name](r);
          const f = q.flight, to = f.x1 + (q.rival.x > 100 ? 1 : -1) * plan.aim * 32, d = to - q.player.x;
          q.movePlayerTo(q.player.x + Math.sign(d) * Math.min(Math.abs(d), 2.5));
          const best = Object.keys(READS[f.kind]).find((s) => READS[f.kind][s] === 'good');
          if (q.due <= plan.due && !q.pending) q.swing(plan.read ? best : ['flat', 'slice', 'loop'][Math.floor(r() * 3)]);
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
    check("spin: wide, no swing and out of reach are told apart", [r["wide"], r["noSwing"], r["reach"]] == ["WIDE", "NO SWING", "OUT OF REACH"], [r["wide"], r["noSwing"], r["reach"]])
    check("spin: a shot chosen early and not timed is played late, not lost", r["armedLate"] == "late", r["armedLate"])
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
    cdp = ctx.new_cdp_session(d.pg)
    G = "__spin.spin.game"

    def touch(kind, *pts):
        cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": x, "y": y, "id": i} for x, y, i in pts]})

    bar = {"flat": 65, "slice": 187, "loop": 310}
    seen = {}
    d.ev("window.__log=[]; {const e=%s.emit; %s.emit=(t,a,i)=>{__log.push([t,a,i&&i.shot,i&&i.timing]); e(t,a,i)}}" % (G, G))
    for kind, shot in [("high", "flat"), ("fast", "slice"), ("low", "loop")]:
        d.ev(f"{G}.rivalHit('{kind}')")
        # One thumb holds and steers while the other taps the shot.
        x0 = d.ev(f"{G}.player.x")
        touch("touchStart", (120, 420, 1))
        for i in range(1, 7):
            touch("touchMove", (120 + i * 4, 420, 1))
        x1 = d.ev(f"{G}.player.x")
        d.ev(f"{G}.movePlayerTo({G}.flight.x1 - 8)")
        d.wait(f"{G}.due < 0.11")
        touch("touchStart", (144, 420, 1), (bar[shot], 775, 2))
        d.wait(f"{G}.phase==='out'", 3000)
        time.sleep(0.12)
        d.shot(f"spin-{shot}")
        seen[shot] = [x1 > x0, d.ev(f"{G}.last.shot"), d.ev(f"{G}.last.fail")]
        touch("touchEnd")
    check("spin: two thumbs steer and play each of the three shots", all(v == [True, k, None] for k, v in seen.items()), seen)
    # Choosing early: readied and shown, then played.
    d.ev(f"{G}.rivalHit('high')")
    d.pg.touchscreen.tap(bar["loop"], 775)
    d.wait(f"{G}.armed==='loop'")
    d.shot("spin-armed")
    # Pause holds the ball; resuming gives a breath first.
    d.tap("pause")
    d.screen("spinpaused", 0.5)
    d.shot("spin-paused")
    t0 = d.ev(f"{G}.flight.t")
    time.sleep(0.3)
    check("spin: pause holds the point", d.ev(f"{G}.flight.t") == t0)
    d.tap("sound")
    d.wait("__court.S.overlayT>=1")
    d.tap("done")
    d.wait("__court.S.overlayT<=0")
    d.tap("resume")
    d.screen("spin", 0.2)
    check("spin: resuming waits a moment", d.ev(f"{G}.flight.t") == t0)
    d.wait(f"{G}.phase==='out' || {G}.phase==='point'")
    check("spin: the readied shot was played", d.ev(f"{G}.last.shot") == "loop", d.ev(f"{G}.last"))
    d.ev(f"{G}.miss('INTO THE NET', 'FLAT ON A LOW BALL, EARLY')")
    time.sleep(0.4)
    d.shot("spin-lost")
    d.ev(f"{G}.you=3; {G}.them=0; {G}.over=false; {G}.endPoint(true,'WINNER!','CLEAN FLAT, RIVAL BEATEN')")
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
        d.ev(f"{G}.rivalHit('low')")
        x0 = d.ev(f"{G}.player.x")
        d.pg.keyboard.down("ArrowRight")
        time.sleep(0.15)
        d.pg.keyboard.up("ArrowRight")
        moved = d.ev(f"{G}.player.x") > x0
        d.ev(f"{G}.movePlayerTo({G}.flight.x1)")
        d.wait(f"{G}.due < 0.4")
        d.shot(f"spin-{w}")
        d.wait(f"{G}.due < 0.1")
        d.pg.keyboard.press("3")
        d.wait(f"{G}.phase==='out'", 3000)
        check(f"spin: arrow keys move and 3 plays a loop ({name})", moved and d.ev(f"{G}.last.shot") == "loop")
        d.pg.keyboard.press("Escape")
        d.screen("spinpaused", 0.3)
        check(f"no console errors (spin, {name})", not d.errors, d.errors[:3])
        ctx.close()


if __name__ == "__main__":
    srv = e2e.serve()
    url = f"http://127.0.0.1:{srv.server_address[1]}/?debug=1&look=0"
    if e2e.SHOTS:
        e2e.SHOTS.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True)
        try:
            # Name parts after the folder to run only those (rules, phone, keys).
            parts = {"rules": rules, "phone": phone, "keys": keys}
            for part in [parts[n] for n in sys.argv[2:] or parts]:
                part(browser, url)
        finally:
            browser.close()
            srv.shutdown()
    failed = [r for r in e2e.results if not r[1]]
    print(f"\n{len(e2e.results) - len(failed)} passed, {len(failed)} failed")
    sys.exit(1 if failed else 0)
