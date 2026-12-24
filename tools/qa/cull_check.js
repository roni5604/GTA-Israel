// Skipping what is out of view must never change the picture: node tools/qa/cull_check.js [url] [town] [places]
const { chromium } = require('playwright'), path = require('path'); const url = process.argv[2] || 'http://localhost:8766/index.html', town = process.argv[3] || 'ky', PLACES = +(process.argv[4] || 10);
(async () => {
  const b = await chromium.launch(process.env.GPU ? { headless: false } : { args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }), p = await b.newPage({ viewport: { width: 960, height: 540 } }); let bad = 0; const errs = [];
  p.on('pageerror', e => errs.push(e.message)); const ok = (c, n) => { if (!c) bad++; console.log((c ? 'PASS ' : 'FAIL ') + n); };
  await p.goto(url + '?town=' + town); await p.waitForFunction(() => window.__game, null, { timeout: 150000 }); await p.evaluate(() => document.getElementById('go').click()); await p.waitForTimeout(4000);
  await p.addScriptTag({ path: path.join(__dirname, 'cull_page.js') }); const r = await p.evaluate(n => cullCheck(n, 4), PLACES); console.log(JSON.stringify(r));
  ok(r.skipped > 0 && r.draws < r.drawsAll, 'pools out of view are skipped: ' + r.drawsAll + ' -> ' + r.draws + ' draws'); ok(r.missed === 0, 'no skipped pool has an instance in view (' + r.missed + ')');
  ok(r.worst <= Math.max(60, r.noise * 3), 'the picture stays the same: ' + r.worst + ' values differ, ' + r.noise + ' between two identical draws'); ok(!errs.length, 'no page errors ' + errs.slice(0, 2).join(' | ')); await b.close(); process.exit(bad ? 1 : 0);
})();
