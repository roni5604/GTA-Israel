// Parked cars near the player must all be real cars (with collision): no slot within range may still show its far model.
// Checked at the home spawn and at several other places; then the player is dropped into every car within 30 m and must be pushed out.
// Usage: node tools/qa/parked_ghosts.js [url]
const { chromium } = require('playwright');
(async () => {
  const url = process.argv[2] || 'http://localhost:8766';
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 640, height: 360 } }); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(url + '/?tier=low&off=post,fx,surface'); await p.waitForFunction(() => window.__game && !document.getElementById('go').disabled, null, { timeout: 180000 });
  await p.evaluate(() => document.getElementById('go').click()); await p.waitForTimeout(5000);
  const check = () => p.evaluate(() => { const g = __game, P = g.player; let near = 0, ghosts = 0, hidden = 0; for (const s of g.PSLOTS) { if (Math.hypot(s.x - P.x, s.y - P.y) > 40) continue; near++; if (s.hid) hidden++; else if (!s.car && !s.taken) ghosts++; } return { near, ghosts, hidden, cars: g.cars.filter(c => Math.hypot(c.x - P.x, c.y - P.y) < 40).length }; });
  let fails = 0; const places = await p.evaluate(() => { const g = __game, P = g.player, out = [[P.x, P.y]]; const S = g.PSLOTS; for (let k = 1; k <= 5; k++) { const s = S[Math.floor(S.length * k / 6)]; out.push([s.x + 3, s.y + 3]); } return out; });
  for (const [x, y] of places) { await p.evaluate(([x, y]) => { const g = __game, P = g.player; P.x = x; P.y = y; P.z = g.H(x, y) + 0.14; P.pk = null; }, [x, y]); await p.waitForTimeout(6000);
    const r = await check(); if (r.ghosts) fails++; console.log((r.ghosts ? 'FAIL' : 'PASS') + ' slots within 40 m ' + JSON.stringify(r));
    const ins = await p.evaluate(async () => { const g = __game, P = g.player, bad = []; let n = 0; for (const c of g.cars.filter(c => !c.ai && Math.hypot(c.x - P.x, c.y - P.y) < 30).slice(0, 8)) { n++; P.x = c.x; P.y = c.y; P.z = g.H(c.x, c.y) + 0.14; P.vz = 0; P.pk = null; await new Promise(r => setTimeout(r, 1200)); const o = g.carObb(c), dx = P.x - o.cx, dy = P.y - o.cy, inb = Math.abs(dx * o.ux + dy * o.uy) < o.hl && Math.abs(-dx * o.uy + dy * o.ux) < o.hw, top = g.carBoxes(c).reduce((m, q) => Math.max(m, q.base + q.h), 0); if (inb && P.z < c.g.position.y + 0.25) bad.push(c.type); } return { n, bad }; });
    if (ins.bad.length) fails++; console.log((ins.bad.length ? 'FAIL' : 'PASS') + ' dropped into ' + ins.n + ' parked cars, left inside: ' + JSON.stringify(ins.bad)); }
  console.log('failed', fails, 'page errors', errs.length, errs.slice(0, 2)); await b.close();
})();
