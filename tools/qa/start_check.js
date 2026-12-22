// the start position: room on every side, and walking straight out of the garden gate reaches the street. node tools/qa/start_check.js [url] [town]
const { chromium } = require('playwright'); const url = process.argv[2] || 'http://localhost:8766/index.html';
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }), p = await b.newPage({ viewport: { width: 320, height: 180 } }); let bad = 0;
  for (const town of process.argv[3] ? [process.argv[3]] : ['ky', 'am']) {
    await p.goto(url + '?tier=low&town=' + town); await p.waitForFunction(() => window.__game, null, { timeout: 50000 }); await p.evaluate(() => document.getElementById('go').click()); await p.waitForTimeout(1500);
    const r = await p.evaluate(async () => { const g = __game, P = g.player; let near = 99; for (let k = 0; k < 16; k++) { let d = 0; while (d < 6 && g.spotFree(P.x + Math.cos(k * Math.PI / 8) * (d + 0.3), P.y + Math.sin(k * Math.PI / 8) * (d + 0.3), 0.45)) d += 0.3; near = Math.min(near, d); }
      const x0 = P.x, y0 = P.y; let max = 0; g.cam.free = 1e9; g.cam.yaw = P.heading; const ev = t => dispatchEvent(new KeyboardEvent(t, { code: 'KeyW', bubbles: true })); ev('keydown'); await new Promise(res => { let n = 0; const fn = ENG.on('frame', () => { g.cam.yaw = P.heading; max = Math.max(max, Math.hypot(P.x - x0, P.y - y0)); if (++n > 90) { ENG.off('frame', fn); res(); } }); }); ev('keyup'); return { near: +near.toFixed(1), walked: +max.toFixed(1) }; });
    const ok = r.near >= 0.8 && r.walked > 9; if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + town + ' ' + JSON.stringify(r));
  }
  await b.close(); process.exit(bad ? 1 : 0);
})();
