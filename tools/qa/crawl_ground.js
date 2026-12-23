// Crawling: the skin of the hero against the ground, on flat ground and on the steepest streets nearby. PASS/FAIL lines.
// Measures the vertices, not the bones: a hip bone 5 cm above the road still means a belly inside it.
// usage: [Q='&off=people'] [SHOTS=dir/] node crawl_ground.js [url] [town]
const { chromium } = require('playwright');
const URL = process.argv[2] || 'http://localhost:8766/index.html', TOWN = process.argv[3] || 'ky';
let bad = 0; const ok = (c, t) => { console.log((c ? 'PASS ' : 'FAIL ') + t); if (!c) bad++; };
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 1000, height: 560 } }), errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(URL + '?town=' + TOWN + '&weather=clear' + (process.env.Q || '')); await p.waitForFunction(() => window.__game, null, { timeout: 150000 });
  await p.evaluate(() => { document.getElementById('go').click(); __game.quietNow(); __game.hour = 12; }); await p.waitForTimeout(800);
  // a flat, an uphill and a downhill stretch of road
  const spots = await p.evaluate(() => { const g = __game, P = g.player, L = []; for (const n of g.DRIVE) { const d = Math.hypot(n.x - P.x, n.y - P.y); if (d > 900) continue; for (const e of n.e) { const l = Math.hypot(e.to.x - n.x, e.to.y - n.y); if (l < 14) continue; const ux = (e.to.x - n.x) / l, uy = (e.to.y - n.y) / l, x = n.x + ux * 4, y = n.y + uy * 4; L.push({ x, y, h: Math.atan2(uy, ux), s: (g.H(x + ux * 6, y + uy * 6) - g.H(x, y)) / 6 }); } } L.sort((a, b) => a.s - b.s); return { flat: L.reduce((a, b) => Math.abs(b.s) < Math.abs(a.s) ? b : a), up: L[L.length - 1], down: L[0] }; });
  for (const [name, s] of Object.entries(spots)) {
    await p.evaluate(s => { const g = __game, P = g.player; P.pk = null; P.x = s.x; P.y = s.y; P.z = g.H(s.x, s.y); P.vx = P.vy = P.vz = 0; P.heading = s.h; g.cam.yaw = s.h; g.cam.free = 99999; }, s);
    await p.waitForTimeout(400); if (await p.evaluate(() => __game.player.stance) !== 2) await p.keyboard.press('KeyZ'); await p.waitForTimeout(1200);
    const R = [];
    for (let i = 0; i < 10; i++) { if (i === 2) await p.keyboard.down('KeyW'); await p.waitForTimeout(170); R.push(await p.evaluate(() => {
      const g = __game, P = g.player, v = new THREE.Vector3(), o0 = new THREE.Vector3(), t = new THREE.Vector3(), M = new THREE.Matrix4(), o = { min: 9, body: 9, n: 0, under: 0, tn: 0, tu: 0, head: 9 }; P.g.updateMatrixWorld(true);
      P.g.traverse(m => { if (!m.isSkinnedMesh || !m.visible) return; let q = m.parent, vis = true; while (q) { if (!q.visible) vis = false; q = q.parent; } if (!vis) return; m.skeleton.update();
        const A = m.geometry.attributes, N = A.position.count, st = Math.max(1, Math.floor(N / 1500)); for (let i = 0; i < N; i += st) { o0.fromBufferAttribute(A.position, i).applyMatrix4(m.bindMatrix); v.set(0, 0, 0); let bi = 0, bw = -1, sum = 0;            // by hand: boneTransform of three r128 does not decode packed weights
          for (const c of ['X', 'Y', 'Z', 'W']) { const w = A.skinWeight['get' + c](i); if (!w) continue; const k = A.skinIndex['get' + c](i); v.addScaledVector(t.copy(o0).applyMatrix4(M.multiplyMatrices(m.skeleton.bones[k].matrixWorld, m.skeleton.boneInverses[k])), w); sum += w; if (w > bw) { bw = w; bi = k; } }
          v.divideScalar(sum); const h = v.y - g.floorAt(v.x, -v.z, P.z + 0.3); const bn = m.skeleton.bones[bi].name;
          o.n++; if (h < -0.03) o.under++; if (h < o.min) { o.min = h; o.at = bn; } if (/spine|pelvis/i.test(bn)) { o.tn++; if (h < -0.01) o.tu++; if (h < o.body) o.body = h; } if (/head/i.test(bn)) o.head = Math.min(o.head, h); } });
      return o; })); }
    if (process.env.SHOTS) { await p.evaluate(() => { const g = __game; window.__side = true; window.__f = window.__f || ENG.on('frame', () => { if (!window.__side) return; const P = g.player, c = g.camera, a = P.heading + 1.45; c.position.set(P.x + Math.cos(a) * 2.6, P.z + 0.6, -(P.y + Math.sin(a) * 2.6)); c.lookAt(P.x, P.z + 0.15, -P.y); c.updateMatrixWorld(true); }); }); await p.waitForTimeout(150); await p.screenshot({ path: process.env.SHOTS + 'crawl_' + name + '.png' }); await p.evaluate(() => window.__side = false); }
    await p.keyboard.up('KeyW');
    const min = Math.min(...R.map(r => r.min)), at = R.find(r => r.min === min).at, body = R.map(r => r.body), low = Math.min(...body), hi = Math.max(...body), un = Math.max(...R.map(r => r.under / r.n)), f = x => x.toFixed(2);
    console.log('     ' + name, 'slope', f(s.s), 'lowest skin', f(min), at, 'torso', f(low) + '..' + f(hi), 'head', f(Math.min(...R.map(r => r.head))), 'share under the road', f(un));
    ok(R.every(r => r.tn > 20) && low > -0.02, name + ': the torso is above the road'); ok(low < 0.2, name + ': and close to it'); ok(un < 0.04, name + ': no limb is buried');
  }
  ok(!errs.length, 'no page errors ' + errs.join(' | ')); console.log(bad ? 'failed ' + bad : 'all checks passed'); await b.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
