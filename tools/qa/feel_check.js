// Small things a player feels at once: a file that fails to arrive is asked for again, a failed load can be retried, a very short tap on Space jumps,
// the hero can be seen when the game starts, and residents keep to the sidewalk between corners.
// Usage: node tools/qa/feel_check.js [url] [town]
const { chromium } = require('playwright'); const url = process.argv[2] || 'http://localhost:8766/index.html', town = process.argv[3] || 'ky';
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }); let bad = 0; const ok = (c, n) => { if (!c) bad++; console.log((c ? 'PASS ' : 'FAIL ') + n); };
  // the world file never arrives: the button offers another try
  { const p = await b.newPage(); await p.route('**/worlds/' + town + '.json', r => r.abort()); await p.goto(url + '?town=' + town); await p.waitForFunction(() => !document.getElementById('go').disabled, null, { timeout: 60000 });
    const t = await p.evaluate(() => document.getElementById('go').textContent + ' / ' + document.querySelector('#card p').innerText + (document.querySelector('#card p').offsetHeight ? '' : ' (hidden)')); await p.unroute('**/worlds/' + town + '.json'); await p.click('#go'); const up = await p.waitForFunction(() => window.__game, null, { timeout: 150000 }).then(() => true, () => false);
    ok(/לנסות שוב/.test(t) && !/hidden/.test(t) && up, 'a failed load says so and the button loads the game again: ' + t); await p.close(); }
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } }), cut = {}, errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.route(/worlds\/\w+\.json|_streets\.bin|people\.bin|surface\.json/, r => { const u = r.request().url(); if (cut[u]) return r.continue(); cut[u] = 1; return r.abort('connectionreset'); });            // every data file is lost once
  await p.goto(url + '?town=' + town); await p.waitForFunction(() => window.__game, null, { timeout: 150000 }); const st = await p.evaluate(() => ENG.status), failed = Object.keys(st).filter(k => /^failed/.test(st[k]));
  ok(Object.keys(cut).length >= 4 && !failed.length, Object.keys(cut).length + ' data files lost once and all modules still start ' + failed.join(' '));
  await p.evaluate(() => { document.getElementById('go').click(); __game.quietNow(); }); await p.waitForTimeout(1500);
  const seen = await p.evaluate(() => { const g = __game, P = g.player, c = g.camera.position, R = new THREE.Raycaster(); let n = 0; for (const h of [0.5, 0.9, 1.3, 1.6]) { const to = new THREE.Vector3(P.x, P.z + h, -P.y), d = to.clone().sub(c), L = d.length(); R.set(c, d.normalize()); R.near = 0.2; R.far = L - 0.6; const L2 = []; g.scene.traverseVisible(o => { if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && o.material && !o.material.transparent) L2.push(o); }); if (!R.intersectObjects(L2, false).length) n++; } return n; });
  ok(seen >= 3, 'the hero is in plain view at the start (' + seen + ' of 4 points)');
  await p.evaluate(() => { const g = __game, P = g.player; const n = g.nearestNode(g.DRIVE, 0, 0); P.x = n.x; P.y = n.y; }); await p.waitForTimeout(700); let jumps = 0;
  for (let i = 0; i < 10; i++) { await p.keyboard.press('Space'); const up = await p.waitForFunction(() => __game.player.vz > 1, null, { timeout: 1500, polling: 'raf' }).then(() => true, () => false); if (up) jumps++; await p.waitForFunction(() => __game.player.airT === 0 && __game.player.vz <= 0.01, null, { timeout: 8000 }).catch(() => {}); await p.waitForTimeout(150); }
  ok(jumps === 10, 'a tap shorter than a frame jumps: ' + jumps + ' of 10'); ok(await p.evaluate(() => !__game.keys || !__game.keys.Space), 'and Space is not left held down');
  // everybody walks to work: who is on the asphalt away from a corner?
  const walk = await p.evaluate(async () => { const g = __game; g.hour = 7.9; let on = 0, all = 0; for (let k = 0; k < 20; k++) { await new Promise(r => setTimeout(r, 700)); for (const n of g.npcs) { if (!n.path || !n.g.visible || n.state !== 'walk') continue; const a = n.path[n.pi - 1], b = n.path[n.pi]; if (!b || Math.min(Math.hypot(n.x - a.x, n.y - a.y), Math.hypot(n.x - b.x, n.y - b.y)) < 14) continue; all++; const q = g.roadInfo(n.x, n.y); if (q.r && q.d < -0.4) on++; } } return { on, all }; });
  ok(walk.all > 50 && walk.on / walk.all < 0.05, 'residents between corners walk beside the road: ' + walk.on + ' of ' + walk.all + ' sightings on the asphalt'); ok(!errs.length, 'no page errors ' + errs.slice(0, 2).join(' | '));
  await b.close(); process.exit(bad ? 1 : 0);
})();
