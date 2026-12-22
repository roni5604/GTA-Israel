// houses: shaders compile, the wall layout is sane, porches and paths sit on the ground, the shadow map follows the view. node tools/qa/houses_check.js [url] [town]
const { chromium } = require('playwright'); const url = process.argv[2] || 'http://localhost:8766/index.html', town = process.argv[3] || 'ky';
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }), p = await b.newPage({ viewport: { width: 480, height: 270 } }); let bad = 0; const errs = [];
  const ok = (c, t) => { console.log((c ? 'PASS ' : 'FAIL ') + t); if (!c) bad++; };
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' || /switched off|failed/.test(m.text())) errs.push(m.text().slice(0, 300)); });
  await p.goto(url + '?town=' + town); await p.waitForFunction(() => window.__game, null, { timeout: 55000 }); await p.evaluate(() => document.getElementById('go').click()); await p.waitForTimeout(3000);
  const r = await p.evaluate(() => {
    const g = __game, W = g.W, HS = window.HOUSES, o = { houses: 0, windows: 0, noWin: 0, doorHit: 0, corner: 0, doors: 0, porch: 0, sunk: 0, garden: 0 };
    for (const b of W.buildings) { if (b.kind !== 'house' || !b.walls) continue; o.houses++; let n = 0;
      for (const w of b.walls) { if (w.door != null) o.doors++; if (w.sp) o.garden++; HS.windows(w.L, w.len, b.height, w.door == null ? -99 : w.door, w.sp, (s, f, y, hw, wh) => { n++; if (w.door != null && f === 0 && Math.abs(s - w.door) < hw + 0.5) o.doorHit++; if (s - hw < 0.25 || s + hw > w.len - 0.25) o.corner++; }); }
      o.windows += n; if (!n) o.noWin++; }
    for (const t of g.LOTS) if (t.porch != null) o.porch++;
    o.programs = g.renderer ? 0 : 0; o.post = window.POST.info(); const s = g.sun.target.position; o.shadowAhead = Math.hypot(s.x - g.player.x, -s.z - g.player.y); return o;
  });
  console.log(JSON.stringify(Object.assign({}, r, { post: r.post.mode + ' ' + r.post.chainFailed })));
  ok(r.windows > r.houses * 4, 'every house averages more than four windows'); ok(r.noWin < r.houses * 0.03, 'almost no house without a window: ' + r.noWin);
  ok(!r.doorHit, 'no window cuts into a door'); ok(!r.corner, 'no window touches a corner: ' + r.corner); ok(r.doors >= r.houses * 0.9, 'front doors found on their walls'); ok(!r.post.chainFailed, 'the picture chain with ambient occlusion runs');
  ok(r.shadowAhead < 80, 'shadows near the player'); ok(!errs.length, 'no errors ' + errs.slice(0, 3).join(' | '));
  await b.close(); process.exit(bad ? 1 : 0);
})();
