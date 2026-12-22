// Every vehicle type against a player on foot: outline taken from the model, dropped in the middle (must end outside or on top),
// jump button at the front, at the back and at the side (must end on the part the outline says, or stay out when it is too high), feet on the real surface.
// Usage: node tools/qa/car_types.js [url] [types,comma,separated]
const { chromium } = require('playwright');
(async () => {
  const url = process.argv[2] || 'http://localhost:8766', only = process.argv[3] ? process.argv[3].split(',') : null;
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 640, height: 360 } }); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(url + '/?tier=low&off=post,fx,surface'); await p.waitForFunction(() => window.__game && !document.getElementById('go').disabled, null, { timeout: 180000 });
  await p.evaluate(() => document.getElementById('go').click()); await p.waitForTimeout(4000);
  const ev = (f, a) => p.evaluate(f, a), wait = t => p.waitForTimeout(t * 4);
  await ev(() => { const g = __game, c = g.myCar;
    window.__st = () => { const P = g.player, bx = g.carBoxes(c); let on = null, inside = false; for (const q of bx) { if (!g.inOBB(P.x, P.y, q, 0.05)) continue; const top = q.base + q.h; if (Math.abs(P.z - top) < 0.08 && (!on || q.h > on.h)) on = q; } for (const q of bx) if (g.inOBB(P.x, P.y, q, 0) && P.z < q.base + q.h - 0.08) inside = true;
      // the real surface under the feet, straight from the model
      const R = new g.THREE.Raycaster(new g.THREE.Vector3(P.x, c.g.position.y + 6, -P.y), new g.THREE.Vector3(0, -1, 0)); let surf = null; for (const h of R.intersectObject(c.g, true)) { let vis = true; for (let q = h.object; q; q = q.parent) if (!q.visible) vis = false; if (vis && h.object.isMesh && h.point.y < c.g.position.y + (g.VT(c.type).H || 1.5) + 0.35) { surf = h.point.y; break; } }
      return { up: +(P.z - c.g.position.y).toFixed(2), on: on ? on.h : null, inside, gap: surf == null ? null : +(P.z - surf).toFixed(2), pk: P.pk ? P.pk.kind : null }; };
    window.__face = (x, y, h) => { const P = g.player; P.x = x; P.y = y; P.z = g.H(x, y) + 0.14; P.vz = 0; P.vx = P.vy = 0; P.heading = h; P.pk = null; g.cam.yaw = h; g.cam.free = 9999; }; });
  // an open piece of road for the test car, so every side can be approached
  await ev(() => { const g = __game, c = g.myCar; let best = null; for (const n of g.DRIVE.nodes || g.DRIVE) { const d = Math.hypot(n.x - c.x, n.y - c.y); if (d < 20 || d > 400 || (best && d > best.d)) continue; let ok = true; for (let k = 0; k < 12; k++) if (!g.spotFree(n.x + Math.cos(k * Math.PI / 6) * 5, n.y + Math.sin(k * Math.PI / 6) * 5, 0.6, c)) ok = false; if (ok && !g.cars.some(o => o !== c && Math.hypot(o.x - n.x, o.y - n.y) < 25)) best = { n, d }; } if (best) { c.x = best.n.x; c.y = best.n.y; c.heading = 0.3; g.placeCar(c); } window.__moved = !!best; });
  const types = (await ev(() => Object.keys(__game.HANDLING))).filter(t => !only || only.includes(t)); let fails = 0;
  for (const t of types) {
    const prof = await ev(t => { const g = __game, c = g.myCar; g.setVehicle(c, t, 0x3366aa); g.placeCar(c); c.v = 0; return g.carBoxes(c).map(q => ({ x: +((q.cx - c.x) * q.ux + (q.cy - c.y) * q.uy).toFixed(2), hl: +q.hl.toFixed(2), h: q.h })); }, t);
    const bike = await ev(() => !!__game.myCar.bike), res = { type: t, outline: prof.map(q => q.h + 'm@' + q.x + '±' + q.hl).join(' ') }, bad = [];
    await ev(() => { const c = __game.myCar; __face(c.x, c.y, 0); }); await wait(500); const mid = await ev(() => __st()); if (mid.inside) bad.push('inside after drop'); res.drop = mid.inside ? 'INSIDE' : 'out';
    for (const [name, ax, az] of [['front', 1, 0], ['back', -1, 0], ['side', 0, 1]]) {
      const exp = await ev(([ax, az]) => { const g = __game, c = g.myCar, o = g.carObb(c), fx = ax * o.ux - az * o.uy, fy = ax * o.uy + az * o.ux, d = (ax ? o.hl : o.hw) + 0.9; __face(c.x + fx * d, c.y + fy * d, Math.atan2(-fy, -fx)); const tx = c.x + fx * (d - 0.9 - 0.35), ty = c.y + fy * (d - 0.9 - 0.35); let h = 0; for (const q of g.carBoxes(c)) if (g.inOBB(tx, ty, q, 0.25)) h = Math.max(h, q.h); return h; }, [ax, az]);
      await wait(500); await p.keyboard.press('Space'); await wait(exp > 1.35 ? 2300 : 1500); const s = await ev(() => __st());
      const want = exp > 0.55 && exp <= 2.1 ? exp : null;            // 0.55 m and lower is a plain jump, above about 2.1 m (2.35 on level ground) may be too high: either way the player must not be inside
      if (s.inside) bad.push(name + ' inside'); if (want != null && !bike && s.on !== want) bad.push(name + ' wanted ' + want + ' got ' + s.on + ' up ' + s.up); if (s.on != null && s.gap != null && Math.abs(s.gap) > 0.3) bad.push(name + ' feet ' + s.gap + ' from the surface');
      res[name] = (want == null ? 'no climb (' + exp + ')' : 'on ' + s.on) + (s.gap != null && s.on != null ? ' gap ' + s.gap : '');
    }
    if (bad.length) fails++; console.log((bad.length ? 'FAIL ' : 'PASS ') + JSON.stringify(res) + (bad.length ? ' :: ' + bad.join('; ') : ''));
  }
  console.log('types', types.length, 'failed', fails, 'page errors', errs.length, errs.slice(0, 3)); await b.close();
})();
