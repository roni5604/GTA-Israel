// ozz_compare.js: is the ozz animation path the same motion as three's mixer?
// In the real game page it builds two clones of each "q" body. One is driven by THREE.AnimationMixer with the original
// clips of models/q/ual1.glb, the other by the ozz mixer (js/anim_ozz.js) with the converted pack. Both get exactly the
// same calls (the ones animHuman makes) and the same time steps; after every step all bones are compared.
//   node tools/qa/ozz_compare.js [--pack <alternative .ozzpack>] [--clips all|game] [--json]
// Site: QA_URL (default http://localhost:8766). Prints the largest differences: clocks and weights (must be zero),
// bone origins in world space, a point 10 cm away from every joint (what ozz's optimizer bounds), local rotations.
const { chromium } = require('playwright');
const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
const URL = process.env.QA_URL || 'http://localhost:8766', ALT = arg('--pack'), WHICH = arg('--clips') || 'all', JSON_OUT = process.argv.includes('--json');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 640, height: 360 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  if (ALT) await p.route('**/models/q/ual1.ozzpack', r => r.fulfill({ path: ALT, contentType: 'application/octet-stream' }));
  await p.goto(URL + '/index.html'); await p.waitForFunction(() => window.__game, null, { timeout: 240000 });
  const R = await p.evaluate(async (WHICH) => {
    const g = __game, O = window.OZZANIM;
    if (!O || !O.ready || !O.used) return { error: 'the ozz path is not active: ' + ENG.status.anim };
    const glb = await new Promise((res, rej) => new THREE.GLTFLoader().load('models/q/ual1.glb', res, undefined, rej));
    const ref = {}; for (const c of glb.animations) ref[c.name] = c;
    const used = new Set(Object.values(g.player.g.userData.set).filter(v => typeof v === 'string'));
    const names = O.clips.map(c => c.name).filter(n => WHICH === 'all' || used.has(n));
    O.throttle = false;
    let seed = 12345; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const out = { clips: names.length, steps: 0, tolerance: O.info.settings.tolerance, pack: O.bytes.pack, duration: 0, time: 0, weight: 0, cats: {}, perClip: {}, bonesCompared: 0, models: [] };
    const cat = k => out.cats[k] || (out.cats[k] = { steps: 0, pos: 0, pt: 0, rot: 0, lpos: 0, lscl: 0, posAt: '', ptAt: '', rotAt: '', sumPt: 0 });
    const va = new THREE.Vector3(), vb = new THREE.Vector3(), OFFS = [new THREE.Vector3(0.1, 0, 0), new THREE.Vector3(0, 0.1, 0), new THREE.Vector3(0, 0, 0.1)];
    for (let mi = 0; mi < g.MODELS.length; mi++) {
      const MD = g.MODELS[mi]; if (MD.kind !== 'q') continue;
      const ra = THREE.SkeletonUtils.clone(MD.scene), rb = THREE.SkeletonUtils.clone(MD.scene);
      const ma = new THREE.AnimationMixer(ra), mb = O.makeMixer(rb), acts = {};
      const pairs = mb._bones.map(bb => [ra.getObjectByName(bb.name), bb]); out.bonesCompared = pairs.length; out.models.push(mi);
      const act = n => acts[n] || (acts[n] = [ma.clipAction(ref[n]), mb.clipAction(O.clipIndex[n])]);
      let cur = null;
      // the calls of animHuman, on both mixers
      const play = (n, once, fade) => { const nx = act(n), pv = cur ? act(cur) : null;
        for (let k = 0; k < 2; k++) { const x = nx[k]; x.reset(); x.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity); x.clampWhenFinished = once; x.enabled = true; x.setEffectiveWeight(1); if (pv && pv[k] !== x) x.crossFadeFrom(pv[k], fade, false); x.play(); }
        cur = n; };
      const stopAll = () => { for (const m in acts) { acts[m][0].stop(); acts[m][1].stop(); } cur = null; };
      const step = (dt, ts, label) => {
        const c = act(cur); c[0].timeScale = ts; c[1].timeScale = ts; ma.update(dt); mb.update(dt);
        ra.updateMatrixWorld(true); rb.updateMatrixWorld(true);
        let blending = 0;
        for (const n in acts) { const [x, y] = acts[n]; out.time = Math.max(out.time, Math.abs(x.time - y.time)); out.weight = Math.max(out.weight, Math.abs(x.getEffectiveWeight() - y.getEffectiveWeight())); if (x.isScheduled() && x.enabled && x.getEffectiveWeight() > 0) blending++; }
        const C = cat(blending > 1 ? 'cross-fade' : label), per = out.perClip[cur] || (out.perClip[cur] = { pt: 0, rot: 0, steps: 0 }); C.steps++; out.steps++; per.steps++;
        let worst = 0;
        for (const [x, y] of pairs) {
          const ex = x.matrixWorld.elements, ey = y.matrixWorld.elements, dp = Math.hypot(ex[12] - ey[12], ex[13] - ey[13], ex[14] - ey[14]);
          if (dp > C.pos) { C.pos = dp; C.posAt = cur + ' ' + x.name; }
          for (const o of OFFS) { const d = va.copy(o).applyMatrix4(x.matrixWorld).distanceTo(vb.copy(o).applyMatrix4(y.matrixWorld)); if (d > worst) worst = d; if (d > C.pt) { C.pt = d; C.ptAt = cur + ' ' + x.name; } }
          const dot = Math.min(1, Math.abs(x.quaternion.dot(y.quaternion))), ang = 2 * Math.acos(dot) * 180 / Math.PI;
          if (ang > C.rot) { C.rot = ang; C.rotAt = cur + ' ' + x.name; } if (ang > per.rot && blending <= 1) per.rot = ang;
          C.lpos = Math.max(C.lpos, x.position.distanceTo(y.position)); C.lscl = Math.max(C.lscl, x.scale.distanceTo(y.scale));
        }
        C.sumPt += worst; (C.all || (C.all = [])).push(worst); if (blending <= 1 && worst > per.pt) per.pt = worst;
      };
      for (const n of names) out.duration = Math.max(out.duration, Math.abs(ref[n].duration - O.clipIndex[n].duration));
      // 1. every clip as a loop, 2.3 rounds at 60 steps a second, then at odd speeds and step sizes
      for (const n of names) {
        stopAll(); play(n, false, 0.16);
        const d = ref[n].duration; for (let t = 0; t < d * 2.3; t += 1 / 60) step(1 / 60, 1, 'loop');
        for (let i = 0; i < 60; i++) step(0.004 + rnd() * 0.05, 0.6 + rnd() * 1.6, 'loop');
      }
      // 2. every clip once, clamped at its end (deaths, punches, getting into a car), past the end
      for (const n of names) {
        stopAll(); play(n, true, 0.16);
        const d = ref[n].duration; for (let t = 0; t < d * 1.25; t += 1 / 60) step(1 / 60, 1, 'once');
      }
      // 3. the game's cross-fades: a random walk over the clips, loops and one-shots, restarts, 0.16 s and 0.1 s fades, changing speeds
      stopAll(); play(names[0], false, 0.16);
      for (let i = 0; i < 6000; i++) {
        if (rnd() < 0.035) { const n = names[(rnd() * names.length) | 0], once = rnd() < 0.4; if (n !== cur || rnd() < 0.5) play(n, once, rnd() < 0.2 ? 0.1 : 0.16); }
        step(rnd() < 0.8 ? 1 / 60 : 0.005 + rnd() * 0.06, rnd() < 0.7 ? 1 : 0.6 + rnd() * 1.6, 'steady between fades');
      }
      // 4. what is the cross-fade difference made of? Two of three's own poses (two clips at random times), blended here with
      //    weights (1 - t, t) the way ozz blends (weighted sum of the quaternions, normalised; three walks the same arc with
      //    slerp), against the ozz mixer with the same two layers
      stopAll();
      const r1 = THREE.SkeletonUtils.clone(MD.scene), r2 = THREE.SkeletonUtils.clone(MD.scene), r3 = THREE.SkeletonUtils.clone(MD.scene);
      const trio = mb._bones.map(bb => [r1.getObjectByName(bb.name), r2.getObjectByName(bb.name), r3.getObjectByName(bb.name), bb]), N = cat('two poses blended the ozz way (normalised lerp)'), qq = new THREE.Quaternion();
      for (let i = 0; i < 400; i++) {
        const nx = names[(rnd() * names.length) | 0]; let ny = names[(rnd() * names.length) | 0]; if (ny === nx) ny = names[(names.indexOf(nx) + 1) % names.length];
        const tx = rnd() * ref[nx].duration, ty = rnd() * ref[ny].duration, t = 0.05 + rnd() * 0.9;
        for (const [root, n, tm] of [[r1, nx, tx], [r2, ny, ty]]) { const m = new THREE.AnimationMixer(root), a = m.clipAction(ref[n]); a.play(); a.time = tm; m.update(0); }
        const ax = mb.clipAction(O.clipIndex[nx]), ay = mb.clipAction(O.clipIndex[ny]);
        ax.reset().play(); ax.time = tx; ax.setEffectiveWeight(1 - t); ay.reset().play(); ay.time = ty; ay.setEffectiveWeight(t); mb.update(0); ax.stop(); ay.stop();
        for (const [b1, b2, b3] of trio) {
          const s = b1.quaternion.dot(b2.quaternion) < 0 ? -t : t; qq.set(b1.quaternion.x * (1 - t) + b2.quaternion.x * s, b1.quaternion.y * (1 - t) + b2.quaternion.y * s, b1.quaternion.z * (1 - t) + b2.quaternion.z * s, b1.quaternion.w * (1 - t) + b2.quaternion.w * s).normalize();
          b3.quaternion.copy(qq); b3.position.lerpVectors(b1.position, b2.position, t); b3.scale.lerpVectors(b1.scale, b2.scale, t);
        }
        r3.updateMatrixWorld(true); rb.updateMatrixWorld(true); N.steps++; out.steps++; let worst = 0;
        for (const [, , x, y] of trio) {
          const ex = x.matrixWorld.elements, ey = y.matrixWorld.elements, dp = Math.hypot(ex[12] - ey[12], ex[13] - ey[13], ex[14] - ey[14]);
          if (dp > N.pos) { N.pos = dp; N.posAt = nx + '+' + ny + ' ' + x.name; }
          for (const o of OFFS) { const d = va.copy(o).applyMatrix4(x.matrixWorld).distanceTo(vb.copy(o).applyMatrix4(y.matrixWorld)); if (d > worst) worst = d; if (d > N.pt) { N.pt = d; N.ptAt = nx + '+' + ny + ' ' + x.name; } }
          const ang = 2 * Math.acos(Math.min(1, Math.abs(x.quaternion.dot(y.quaternion)))) * 180 / Math.PI; if (ang > N.rot) { N.rot = ang; N.rotAt = nx + '+' + ny + ' ' + x.name; }
          N.lpos = Math.max(N.lpos, x.position.distanceTo(y.position)); N.lscl = Math.max(N.lscl, x.scale.distanceTo(y.scale));
        }
        N.sumPt += worst; (N.all || (N.all = [])).push(worst);
      }
      if (mb.dispose) mb.dispose();
    }
    O.throttle = true;
    for (const k in out.cats) { const c = out.cats[k]; c.meanPt = c.sumPt / c.steps; c.all.sort((x, y) => x - y); c.p50 = c.all[(c.all.length * 0.5) | 0]; c.p99 = c.all[(c.all.length * 0.99) | 0]; delete c.all; }
    return out;
  }, WHICH);
  if (R.error) { console.log('FAIL', R.error); await b.close(); process.exit(1); }
  if (JSON_OUT) console.log(JSON.stringify(R));
  else {
    const mm = v => (v * 1000).toFixed(3) + ' mm';
    console.log(`ozz against three's mixer: ${R.clips} clips, models ${R.models.join(',')}, ${R.bonesCompared} bones, ${R.steps} compared steps, pack ${R.pack} B, optimizer tolerance ${R.tolerance * 1000} mm`);
    console.log(`clocks: clip duration differs by at most ${R.duration}, action time by ${R.time.toExponential(2)} s, action weight by ${R.weight.toExponential(2)}`);
    for (const k of Object.keys(R.cats)) { const c = R.cats[k];
      console.log(`${k} (${c.steps} steps):\n  bone origin, world: max ${mm(c.pos)} (${c.posAt})\n  point 10 cm from a joint, world: max ${mm(c.pt)} (${c.ptAt}), worst point per step: mean ${mm(c.meanPt)}, median ${mm(c.p50)}, 99% below ${mm(c.p99)}\n  local rotation: max ${c.rot.toFixed(3)} deg (${c.rotAt}); local position: max ${mm(c.lpos)}; local scale: max ${c.lscl.toExponential(2)}`); }
    const worst = Object.entries(R.perClip).sort((a, b) => b[1].pt - a[1].pt).slice(0, 5).map(([n, v]) => `${n} ${mm(v.pt)}`).join(', ');
    console.log('worst clips outside cross-fades (point 10 cm from a joint): ' + worst);
  }
  console.log('ERRS', JSON.stringify(errs));
  await b.close();
})();
