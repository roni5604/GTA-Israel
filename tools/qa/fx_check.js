// FX (Effekseer) check in the real game: every effect is played in front of the camera at noon and at night and photographed
// mid-life, then the frame after the effects is photographed (it must look like the frame before them), WebGL errors are read
// and the CPU time of the effect update and draw is measured with a busy scene.
//   node tools/qa/fx_check.js [port=8774] [town=ky] [outdir=.] [effects: a,b,...] [noon|night]
// Screenshots: <outdir>/fx_<time>_<effect>_<n>.png, fx_before.png, fx_after.png. Prints a JSON summary; exit code 1 on errors.
const { chromium } = require('playwright');
const port = process.argv[2] || 8774, town = process.argv[3] || 'ky', out = (process.argv[4] || '.').replace(/\/$/, '');
const only = process.argv[5] ? process.argv[5].split(',') : null, times = process.argv[6] === 'noon' ? [0] : process.argv[6] === 'night' ? [1] : [0, 1];
// effect, distance in front of the player (or of the camera with cam: 1), height above the ground (or the line of sight), options, the ages (seconds of the effect's own time) to photograph.
// side: metres to the right of the line of sight (so that the player does not hide it); speed < 1 slows the effect down so that the
// slow software renderer can catch a flash that lasts a few frames (the ages are in the effect's own time all the same)
const SHOTS = [
  ['explosion', 18, 0, {}, [0.12, 0.5, 1.6, 3.2]],
  ['explosionSmall', 10, 0, { side: 2 }, [0.1, 0.45, 1.5]],
  ['fire', 9, 0.4, { side: 2 }, [1.5, 3]],
  ['smoke', 9, 0.8, { side: 2 }, [3, 6]],
  ['smoke', 9, 0.8, { side: 2, dark: 1 }, [4]],
  ['muzzle', 4, -0.4, { cam: 1, side: 0.8, across: 1, speed: 0.1 }, [0.01, 0.04]],
  ['impactDust', 5, -0.6, { cam: 1, side: 0.8, back: 1, speed: 0.4 }, [0.05, 0.3]],
  ['impactSparks', 5, -0.6, { cam: 1, side: 0.8, back: 1, speed: 0.25 }, [0.04, 0.15]],
  ['blood', 4, -0.5, { cam: 1, side: 0.8, across: 1, speed: 0.4 }, [0.05, 0.25]],
  ['dustPuff', 3, 0, { side: 1.2 }, [0.15, 0.5]],
  ['tireSmoke', 4, 0, { side: 1.5 }, [0.3, 0.9]],
  ['glass', 4, -0.3, { cam: 1, side: 0.8, speed: 0.4 }, [0.1, 0.4]],
  ['debrisDust', 6, 0, { side: 1.5 }, [0.2, 0.9]],
  ['tracer', 6, -0.8, { cam: 1, side: 0, across: 1, len: 30, speed: 0.25 }, [0.02]]
];

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 960, height: 540 } });
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { const t = m.text(); if ((m.type() === 'error' || /webgl|INVALID|fx\]/i.test(t)) && !/ReadPixels/.test(t)) errs.push(m.type() + ': ' + t); });
  await p.goto(`http://localhost:${port}/index.html?town=${town}`);
  await p.waitForFunction(() => window.__game, null, { timeout: 240000 });
  await p.waitForFunction(() => window.__game && !document.getElementById('go').disabled, null, { timeout: 240000 });
  await p.evaluate(() => document.getElementById('go').click());
  await p.waitForFunction(() => document.body.classList.contains('started'), null, { timeout: 30000 });
  await p.waitForFunction(() => window.FX && (FX.ready || /^(failed|off)/.test(ENG.status.fx)), null, { timeout: 120000 });
  const st = await p.evaluate(() => ({ status: ENG.status.fx, names: FX.names, tier: ENG.tier }));
  if (!st.names || !st.names.length) { console.log(JSON.stringify({ st, errs })); await b.close(); process.exit(1); }
  await p.evaluate(() => {
    document.querySelectorAll('.hud,#toast,#hint,#mini,#touch').forEach(e => e.style.display = 'none');
    const g = __game, P = g.player; if (g.quietNow) g.quietNow();
    // an open street: a road node with no car within 25 m, looking the way that is free of buildings and cars for the longest
    const free = (x0, y0, a) => { let l = 0; for (; l < 45; l += 1.5) { const x = x0 + Math.cos(a) * (l + 2), y = y0 + Math.sin(a) * (l + 2); if (g.inBuilding(x, y) || g.cars.some(c => Math.hypot(c.x - x, c.y - y) < 4)) break; } return l; };
    let best = null;
    const nodes = g.DRIVE.slice().sort((a, b) => Math.hypot(a.x - P.x, a.y - P.y) - Math.hypot(b.x - P.x, b.y - P.y)).slice(0, 400);
    for (const n of nodes) { if (g.cars.some(c => Math.hypot(c.x - n.x, c.y - n.y) < 25)) continue;
      for (let k = 0; k < 16; k++) { const a = k * Math.PI / 8, l = Math.min(free(n.x, n.y, a), free(n.x, n.y, a + Math.PI) * 4, 40) ; if (!best || l > best.l) best = { x: n.x, y: n.y, a, l }; }
      if (best && best.l >= 40) break; }
    P.x = best.x; P.y = best.y; window.__spot = best;
    P.z = g.H(P.x, P.y) + 0.14; g.cam.yaw = best.a; g.cam.pitch = 0.25; g.cam.dist = 6; g.cam.free = 99999;
    // gl.getError() after the effects are drawn: any error there is the effects' fault
    window.__glErr = []; const gl = g.renderer.getContext();
    ENG.on('afterScene', () => { const e = gl.getError(); if (e && window.__glErr.length < 20) window.__glErr.push(e); });
  });
  const shot = async (n) => p.screenshot({ path: `${out}/fx_${n}.png` });
  const play = (name, d, h, o) => p.evaluate(([name, d, h, o]) => {
    const g = __game, c = g.camera, v = new g.THREE.Vector3(); c.getWorldDirection(v);
    const fx = v.x, fy = -v.z, l = Math.hypot(fx, fy) || 1, ux = fx / l, uy = fy / l, sd = o.side || 0;
    // from the player, h above the ground; or (cam) from the camera along the view, h above the camera (nothing can stand in between)
    const P = g.player, bx = o.cam ? c.position.x : P.x, by = o.cam ? -c.position.z : P.y, x = bx + ux * d + uy * sd, y = by + uy * d - ux * sd;
    const z = o.cam ? c.position.y + v.y * d / l + h : g.H(x, y) + h;
    const q = { scale: o.scale, dark: o.dark, speed: o.speed };
    if (o.across) { q.dx = uy; q.dy = -ux; q.dz = 0.05; }            // across the view, to the right: muzzle, blood, tracer
    if (o.back) { q.dx = -ux; q.dy = -uy; q.dz = 0.3; }             // back toward the camera: a bullet hole on a wall facing us
    let px = x, py = y;
    if (o.len) { q.len = o.len; q.scale = 0.08; px = x - q.dx * o.len / 2; py = y - q.dy * o.len / 2; }
    FX.stopAll(); window.__h = FX.play(name, px, py, z, q);
    const s = new g.THREE.Vector3(x, z + (o.cam ? 0 : 0.6), -y).project(c);
    return window.__h ? { sx: (s.x + 1) / 2 * innerWidth, sy: (1 - s.y) / 2 * innerHeight } : null;
  }, [name, d, h, o]);
  const res = { status: st, shots: [], missing: [] };
  for (const night of times) {
    await p.evaluate(n => { __game.hour = n ? 23 : 12.5; }, night);
    await p.waitForTimeout(2500);
    if (!night) await shot('before');
    for (const [name, d, h, o, ages] of SHOTS) {
      if (only && only.indexOf(name) < 0) continue;
      const at = await play(name, d, h, o); if (!at) { res.missing.push(name); continue; }
      let k = 0;
      for (const age of ages) {
        await p.waitForFunction(a => !window.__h || !window.__h.alive || window.__h.t >= a, age / (o.speed || 1), { timeout: 60000 });
        const tag = `${night ? 'night' : 'noon'}_${name}${o.dark ? 'Dark' : ''}_${k++}`;
        await p.evaluate(() => { FX.hold = true; });             // the effects stand still while the two pictures are taken
        await shot(tag); res.shots.push(tag);
        // a close-up around the effect (the full frame is 960 x 540)
        const cw = d < 5 ? 240 : 360, ch = cw * 2 / 3, cx = Math.max(0, Math.min(960 - cw, at.sx - cw / 2)), cy = Math.max(0, Math.min(540 - ch, at.sy - ch * 0.6));
        await p.screenshot({ path: `${out}/fx_${tag}_zoom.png`, clip: { x: cx, y: cy, width: cw, height: ch } });
        await p.evaluate(() => { FX.hold = false; });
      }
    }
    await p.evaluate(() => FX.stopAll());
  }
  await p.evaluate(() => { __game.hour = 12.5; });
  await p.waitForTimeout(3000); await shot('after');
  // busy scene: 6 burning cars, 6 smoking ones, an explosion, gunfire impacts; then read the averaged times
  const busy = await p.evaluate(() => new Promise(res => {
    const g = __game, c = g.camera, v = new g.THREE.Vector3(); c.getWorldDirection(v);
    const x0 = c.position.x + v.x * 25, y0 = -c.position.z - v.z * 25; FX.stopAll();
    const s0 = FX.stats();
    for (let i = 0; i < 6; i++) { FX.play('fire', x0 + i * 4 - 10, y0, null, {}); FX.play('smoke', x0 + i * 4 - 10, y0 + 8, null, {}); }
    FX.play('explosion', x0, y0 - 6, null, {});
    let n = 0; const t0 = performance.now();
    const it = setInterval(() => { FX.play('impactDust', x0 + Math.random() * 10, y0 - 3, g.H(x0, y0) + 1, { dx: 0, dy: -1 }); FX.play('muzzle', x0, y0 - 12, g.H(x0, y0) + 1.4, { dx: 0, dy: 1 });
      if (++n > 40) { clearInterval(it); const s = FX.stats(); res({ stats: s, frames: g.renderer.info.render.frame, seconds: (performance.now() - t0) / 1000, before: s0 }); } }, 150);
  }));
  res.busy = busy;
  res.glErrors = await p.evaluate(() => window.__glErr);
  res.errors = errs;
  console.log(JSON.stringify(res, null, 1));
  await b.close();
  process.exit(errs.length || res.glErrors.length || res.missing.length ? 1 : 0);
})();
