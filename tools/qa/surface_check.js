// Surface detail QA (js/surface.js): before/after screenshot pairs of the same views, with the module off (?off=surface) and on.
//   node tools/qa/surface_check.js [ky|am] [d|m] [port] [out folder] [views] [hours]
//   d = desktop (tier high), m = phone emulation (isMobile, hasTouch: tier low). views: comma list (default all), hours: comma list (default 12,18.6,22)
// Views (found from the world data, the same in both runs): street (residential street close up), wall (a house wall and its roof),
// sidewalk, lawn (a park), hills (open ground far from houses), slope (the steepest open ground), far (overview).
// Prints the module status, patched material kinds, shader or console errors, and writes <out>/<town>_<dev>_<view>_<hour>_<off|on>.png
const { chromium, devices } = require('playwright');
const [town = 'ky', dev = 'd', port = '8776', out = '.', viewArg = '', hourArg = ''] = process.argv.slice(2);
const HOURS = hourArg ? hourArg.split(',').map(Number) : [12, 18.6, 22];
const fs = require('fs'); fs.mkdirSync(out, { recursive: true });

async function run(mode) {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = dev === 'm' ? await b.newContext({ ...devices['Pixel 7'], viewport: { width: 915, height: 412 } }) : await b.newContext({ viewport: { width: 960, height: 540 } });
  const p = await ctx.newPage(), errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { const t = m.text(); if (m.type() === 'error' || /shader|THREE\.WebGLProgram|surface/i.test(t)) errs.push(m.type() + ': ' + t.slice(0, 400)); });
  const t0 = Date.now();
  await p.goto(`http://localhost:${port}/index.html?town=${town}${mode === 'off' ? '&off=surface' : ''}`);
  await p.waitForFunction(() => window.__game, null, { timeout: 240000 });
  const loadS = (Date.now() - t0) / 1000;
  await p.evaluate(() => document.getElementById('go').click()); await p.waitForTimeout(2000);
  await p.evaluate(() => { document.querySelectorAll('.hud,#toast,#hint,#mini,#touch,#tc,#map').forEach(e => e.style.display = 'none'); __game.quietNow && __game.quietNow(); if (__game.player.g) __game.player.g.visible = false; });
  // choose the views from the world data (deterministic)
  const views = await p.evaluate(() => {
    const g = __game, W = g.W, H = g.H, V = {}, dist2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const near = (x, y, R) => W.buildings.some(b => b.c && Math.hypot(b.c[0] - x, b.c[1] - y) < R) || W.roads.some(r => r.pts.some(q => Math.hypot(q[0] - x, q[1] - y) < R * 0.6));
    const rs = W.roads.filter(r => r.kind === 'residential' && r.pts.length >= 2 && !r.pav).sort((a, b) => b.pts.length - a.pts.length);
    const r = rs[Math.min(3, rs.length - 1)], k = Math.floor(r.pts.length / 2), a = r.pts[k - 1] || r.pts[0], c = r.pts[k], l = dist2(a, c) || 1, dx = (c[0] - a[0]) / l, dy = (c[1] - a[1]) / l;
    V.street = { x: c[0], y: c[1], yaw: Math.atan2(dy, dx), pitch: 0.22, dist: 7 };
    const off = r.width / 2 + 1.6; V.sidewalk = { x: c[0] - dy * off, y: c[1] + dx * off, yaw: Math.atan2(dy, dx) + 0.3, pitch: 0.55, dist: 4 };
    const hs = W.buildings.filter(b => b.kind === 'house' && b.roof === 'tile' && b.poly && b.poly.length >= 4).sort((p, q) => (q.area || 0) - (p.area || 0));
    const hb = hs[Math.min(5, hs.length - 1)] || W.buildings[0], P = hb.poly; let e = 0, bl = 0;
    for (let i = 0; i < P.length; i++) { const L = dist2(P[i], P[(i + 1) % P.length]); if (L > bl) { bl = L; e = i; } }
    const pa = P[e], pb = P[(e + 1) % P.length], mx = (pa[0] + pb[0]) / 2, my = (pa[1] + pb[1]) / 2; let nx = (pb[1] - pa[1]) / bl, ny = -(pb[0] - pa[0]) / bl;
    if (Math.hypot(mx + nx - hb.c[0], my + ny - hb.c[1]) < Math.hypot(mx - hb.c[0], my - hb.c[1])) { nx = -nx; ny = -ny; }
    V.wall = { x: mx + nx * 9, y: my + ny * 9, yaw: Math.atan2(-ny, -nx), pitch: 0.05, dist: 3.5 };
    const parks = W.areas.filter(a => a.kind === 'park' && a.poly.length > 3).map(a => { let x = 0, y = 0; for (const q of a.poly) { x += q[0]; y += q[1]; } return { x: x / a.poly.length, y: y / a.poly.length, n: a.poly.length }; }).sort((p, q) => q.n - p.n);
    if (parks.length) V.lawn = { x: parks[0].x, y: parks[0].y, yaw: 0.6, pitch: 0.4, dist: 6 };
    const T = W.terrain, x0 = T.x0, y0 = T.y0, x1 = T.x0 + T.nx * 6, y1 = T.y0 + T.ny * 6; let best = null, bs = -1, open = null, os = -1;
    for (let y = y0 + 60; y < y1 - 60; y += 23) for (let x = x0 + 60; x < x1 - 60; x += 23) {
      const s = Math.hypot(H(x + 3, y) - H(x - 3, y), H(x, y + 3) - H(x, y - 3)) / 6; if (near(x, y, 45)) continue;
      if (s > bs) { bs = s; best = { x, y, yaw: Math.atan2(H(x, y + 3) - H(x, y - 3), H(x + 3, y) - H(x - 3, y)) + Math.PI, s }; }
      const dc = Math.hypot(x - (x0 + x1) / 2, y - (y0 + y1) / 2); if (s < 0.25 && dc < 900 && !near(x, y, 70) && -dc > os) { os = -dc; open = { x, y, yaw: 1.1, pitch: 0.3, dist: 9 }; }
    }
    if (best) V.slope = { x: best.x, y: best.y, yaw: best.yaw, pitch: 0.35, dist: 10, grad: +best.s.toFixed(2) };
    if (open) V.hills = open;
    V.far = { x: g.player.x, y: g.player.y, yaw: 0.8, pitch: 0.5, dist: 140 };
    return V;
  });
  const want = viewArg ? viewArg.split(',') : Object.keys(views);
  const info = await p.evaluate(() => ({ status: ENG.status.surface, kinds: window.SURF && SURF.kinds, stats: window.SURF && SURF.stats, tier: ENG.tier }));
  console.log(`[${mode}] ${town}/${dev} load ${loadS.toFixed(1)} s, status ${info.status}, tier ${info.tier}`, JSON.stringify(info.kinds || {}), JSON.stringify(info.stats || {}));
  for (const v of want) {
    if (!views[v]) { console.log('no view', v); continue; }
    for (const h of HOURS) {
      await p.evaluate(([s, h]) => { const g = __game, P = g.player; g.hour = h; P.x = s.x; P.y = s.y; P.z = g.H(P.x, P.y) + 0.14; g.cam.yaw = s.yaw; g.cam.pitch = s.pitch; g.cam.dist = s.dist; g.cam.free = 99999; }, [views[v], h]);
      await p.waitForTimeout(v === 'far' ? 5000 : 3500);
      await p.screenshot({ path: `${out}/${town}_${dev}_${v}_${String(h).replace('.', '')}_${mode}.png` });
    }
  }
  const after = await p.evaluate(() => ({ stats: window.SURF && SURF.stats, kinds: window.SURF && SURF.kinds }));
  console.log(`[${mode}] after views:`, JSON.stringify(after));
  if (errs.length) console.log(`[${mode}] ERRORS:\n  ` + errs.join('\n  ')); else console.log(`[${mode}] no console errors`);
  await b.close();
  return views;
}
(async () => { const v = await run('off'); console.log('views', JSON.stringify(v)); await run('on'); })().catch(e => { console.error(e); process.exit(1); });
