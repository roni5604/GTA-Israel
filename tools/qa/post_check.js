// post_check.js: screenshots of the rendering module (web/js/post.js, POST) and a check for console, page and shader errors.
// usage: node tools/qa/post_check.js [outDir] [port]      (default out: post_shots, port: 8766)
// For each town (ky, am) on desktop: the start screen, noon, dusk 18:30, night 23:00, the sun low over the hills, rain by day and by night,
// an interior; every shot twice: "b" = the game as it looked before (sky, chain and tone mapping off), "a" = with POST.
// Then the phone path (isMobile + hasTouch, tier 'low'): noon, night and rain with POST.
// Prints POST.info() (mode, passes, render targets) and exits with code 1 if any error was seen.
const { chromium } = require('playwright');
const fs = require('fs');
const out = process.argv[2] || 'post_shots', port = process.argv[3] || '8766';
fs.mkdirSync(out, { recursive: true });
const OFF = { sky: false, hdr: false, tonemap: false }, ON = { sky: true, hdr: 'auto', tonemap: true };
const DESK = [
  { n: 'noon', hour: 12, pitch: 0.12, dist: 8 },
  { n: 'dusk', hour: 18.5, pitch: 0.05, dist: 8 },
  { n: 'night', hour: 23, pitch: 0.12, dist: 8 },
  { n: 'sunlow', hour: 17.9, yaw: Math.PI, pitch: 0.02, dist: 6, lookout: true },
  { n: 'rainday', hour: 13, pitch: 0.12, dist: 8, weather: 'rain' },
  { n: 'rainnight', hour: 22.5, pitch: 0.12, dist: 8, weather: 'rain' },
  { n: 'inside', hour: 12, inside: true }
];
const PHONE = [{ n: 'noon', hour: 12, pitch: 0.12, dist: 8 }, { n: 'night', hour: 23, pitch: 0.12, dist: 8 }, { n: 'rain', hour: 13, pitch: 0.12, dist: 8, weather: 'rain' }];
const errors = [];
async function run(browser, town, mobile) {
  const ctx = await browser.newContext(mobile ? { viewport: { width: 800, height: 380 }, hasTouch: true, isMobile: true } : { viewport: { width: 960, height: 540 } });
  const p = await ctx.newPage(), tag = town + (mobile ? '_m' : '');
  p.on('pageerror', e => errors.push(tag + ' page: ' + e.message));
  p.on('console', m => { const t = m.text(); if (m.type() === 'error' || /THREE\.WebGLProgram|shader error|\[post\].*(off|fail)/i.test(t)) errors.push(tag + ' console: ' + t.slice(0, 400)); });
  await p.goto(`http://localhost:${port}/index.html?town=${town}`);
  await p.waitForFunction(() => window.__game, null, { timeout: 240000 });
  await p.waitForTimeout(3000);
  if (!mobile) await p.screenshot({ path: `${out}/${tag}_start.png` });
  await p.evaluate(() => document.getElementById('go').click()); await p.waitForTimeout(2500);
  await p.evaluate(() => { document.querySelectorAll('.hud,#toast,#hint,#mini,#touch').forEach(e => e.style.display = 'none'); __game.quietNow && __game.quietNow(); });
  const home = await p.evaluate(() => ({ x: __game.player.x, y: __game.player.y }));
  const list = mobile ? PHONE.map(s => Object.assign({}, s, { set: ON, k: 'a' })) : [].concat(...DESK.map(s => [Object.assign({}, s, { set: OFF, k: 'b' }), Object.assign({}, s, { set: ON, k: 'a' })]));
  for (const s of list) {
    await p.evaluate(([s, home]) => {
      const g = __game, P = g.player; g.hour = s.hour;
      if (s.inside) { if (!g.inside) g.enterShop(g.SHOPS[0]); }
      else {
        if (g.inside && g.exitShop) g.exitShop();
        P.x = home.x; P.y = home.y;
        if (s.lookout) { const q = g.W.places.find(q => /מצפה/.test(q.name + q.en)) || g.W.places.find(q => /Giv'at|Nof/.test(q.name + q.en)); if (q) { P.x = q.x; P.y = q.y; } }
        P.z = g.H(P.x, P.y) + 0.14;
      }
      g.cam.yaw = s.yaw == null ? g.cam.yaw : s.yaw; g.cam.pitch = s.pitch == null ? 0.2 : s.pitch; g.cam.dist = s.dist || 8; g.cam.free = 99999;
      POST.setWeather(s.weather || 'clear', true); POST.set(s.set);
    }, [s, home]);
    await p.waitForTimeout(s.weather ? 4000 : 3000);
    await p.screenshot({ path: `${out}/${tag}_${s.n}_${s.k}.png` });
  }
  const info = await p.evaluate(() => { POST.set({ sky: true, hdr: 'auto', tonemap: true }); POST.setWeather('auto'); return POST.info(); });
  console.log(tag, JSON.stringify(info));
  await ctx.close();
}
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const town of ['ky', 'am']) await run(browser, town, false);
  await run(browser, 'ky', true);
  await browser.close();
  console.log(errors.length ? 'ERRORS\n' + errors.join('\n') : 'no errors');
  process.exit(errors.length ? 1 : 0);
})();
