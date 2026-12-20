// meshoptimizer in the real game: packed models load and animate, the geometry work runs, and what it changes is measured.
//   node tools/qa/meshopt_check.js [site url, default http://localhost:8771/site/] [towns, default ky,am] [folder for screenshots]
// Steps (each prints PASS or FAIL):
//   1. models: every packed model against its source in assets/models, loaded by the game's own three.js loader with the decoder:
//      same node names, clip names, clip lengths, track names, and bone positions while the clips play (millimetres)
//   2. game: both towns start without console errors, people are the skinned models and their bones move, animals load
//   3. geometry: triangles, draw calls, vertices and geometry memory at three fixed viewpoints, with the geometry work off and on
//   4. lite characters (the phone set) load; a blocked decoder leaves a running game with simple figures
const { chromium } = require('playwright'), path = require('path'), fs = require('fs');
const URL0 = process.argv[2] || 'http://localhost:8771/site/', TOWNS = (process.argv[3] || 'ky,am').split(','), SHOTS = process.argv[4] || '';
const ASSETS = path.resolve(__dirname, '../../assets/models');
let failed = 0; const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) failed++; };
const MODELS = ['q/male.gltf', 'q/female.gltf', 'animals/horse.glb', 'animals/husky.glb', 'animals/shiba.glb', 'animals/pig.glb', 'character-male-a.glb', 'character-female-d.glb'];

async function open(b, query, opts) {
  opts = opts || {}; const ctx = await b.newContext(opts.mobile ? { viewport: { width: 800, height: 380 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 720 } }), p = await ctx.newPage(), errs = [], warns = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/GL Driver Message/.test(m.text())) errs.push(m.text().slice(0, 200)); if (m.type() === 'warning') warns.push(m.text().slice(0, 200)); });
  await p.route('**/__src/**', r => { const f = path.join(ASSETS, decodeURIComponent(r.request().url().split('/__src/')[1])); return fs.existsSync(f) ? r.fulfill({ path: f }) : r.abort(); });
  if (opts.block) await p.route(opts.block, r => r.abort());
  if (opts.storage) await p.addInitScript(s => { for (const k in s) localStorage.setItem(k, s[k]); }, opts.storage);
  await p.addInitScript(() => { let g; Object.defineProperty(window, '__game', { configurable: true, get() { return g; }, set(v) { g = v; window.__tInit = performance.now(); } }); });
  await p.goto(URL0 + 'index.html?' + query); await p.waitForFunction(() => window.__game, null, { timeout: 240000 });
  return { p, ctx, errs, warns };
}
// runs in the page: packed against source, through THREE.GLTFLoader
async function compareModels(list) {
  const mk = () => { const L = new THREE.GLTFLoader(); ENG.take('gltfLoader', L); return u => new Promise((res, rej) => L.load(u, res, undefined, rej)); }, ld = mk(), out = [];
  const names = sc => { const a = []; sc.traverse(o => { if (o.name) a.push(o.name + (o.isBone ? ':bone' : o.isSkinnedMesh ? ':skinned' : o.isMesh ? ':mesh' : '')); }); return a.sort().join('|'); };
  const libS = await ld('__src/q/ual1.glb'), libP = await ld('models/q/ual1.glb'), v = new THREE.Vector3(), w = new THREE.Vector3();
  for (const f of list) {
    const S = await ld('__src/' + f), P = await ld('models/' + f), q = f.startsWith('q/'), cs = q ? libS.animations : S.animations, cp = q ? libP.animations : P.animations, r = { file: f, clips: cs.length, fail: [] };
    if (names(S.scene) !== names(P.scene)) r.fail.push('node names or kinds differ');
    if (cs.map(c => c.name).join() !== cp.map(c => c.name).join()) r.fail.push('clip names differ');
    let dDur = 0, dPos = 0, tracks = 0; S.scene.updateMatrixWorld(true); const box = new THREE.Box3(); S.scene.traverse(o => { if (o.isBone) box.expandByPoint(o.getWorldPosition(v)); }); const size = box.getSize(new THREE.Vector3()).length() || 1;
    const bones = []; S.scene.traverse(o => { if (o.isBone) bones.push(o.name); });
    for (let i = 0; i < cs.length; i++) {
      const a = cs[i], b = cp[i]; if (!b) break; dDur = Math.max(dDur, Math.abs(a.duration - b.duration)); tracks += b.tracks.length;
      if (q && a.tracks.map(t => t.name).sort().join() !== b.tracks.map(t => t.name).sort().join()) r.fail.push('track names of ' + a.name + ' differ');
      const ms = new THREE.AnimationMixer(S.scene), mp = new THREE.AnimationMixer(P.scene); ms.clipAction(a).play(); mp.clipAction(b).play(); let t = 0;
      for (const step of [0, 0.31, 0.5, 0.17].map(k => k * a.duration)) { t += step; ms.setTime(t); mp.setTime(t); S.scene.updateMatrixWorld(true); P.scene.updateMatrixWorld(true);
        for (const nm of bones) { const o = P.scene.getObjectByName(nm); if (!o) { r.fail.push('bone missing ' + nm); break; } dPos = Math.max(dPos, S.scene.getObjectByName(nm).getWorldPosition(v).distanceTo(o.getWorldPosition(w))); } }
      ms.stopAllAction(); mp.stopAllAction(); ms.uncacheRoot(S.scene); mp.uncacheRoot(P.scene);
    }
    let vs = 0, vp = 0; S.scene.traverse(o => { if (o.isMesh) vs += o.geometry.attributes.position.count; }); P.scene.traverse(o => { if (o.isMesh) vp += o.geometry.attributes.position.count; });
    Object.assign(r, { bones: bones.length, tracks, durMs: dDur * 1000, boneErrPermille: dPos / size * 1000, boneErr: dPos, size, verts: vs + '>' + vp }); out.push(r);
  }
  return out;
}
const VIEWS = () => { const g = __game, B = g.W.buildings; let cx = 0, cy = 0, hi = -1e9, hx = 0, hy = 0; for (const q of B) { cx += q.c[0] / B.length; cy += q.c[1] / B.length; const h = g.H(q.c[0], q.c[1]); if (h > hi) { hi = h; hx = q.c[0]; hy = q.c[1]; } }
  return [{ name: 'start', x: g.player.x, y: g.player.y, yaw: 0.75 * Math.PI }, { name: 'centre', x: cx, y: cy, yaw: -0.25 * Math.PI }, { name: 'overview', x: hx, y: hy, yaw: Math.atan2(cy - hy, cx - hx), lift: 45 }]; };
const SETVIEW = v => { const g = __game; g.hour = 12; g.player.x = v.x; g.player.y = v.y; g.cam.yaw = v.yaw; g.cam.pitch = 0.2; g.cam.free = 9999; window.__lift = v.lift || 0;
  if (!window.__liftOn) { window.__liftOn = 1; ENG.on('frame', () => { if (window.__lift) { g.camera.position.y += window.__lift; g.camera.lookAt(g.player.x + Math.cos(g.cam.yaw) * 220, g.H(g.player.x, g.player.y) - 20, -(g.player.y + Math.sin(g.cam.yaw) * 220)); } }); } };
const NUMBERS = () => new Promise(res => requestAnimationFrame(() => requestAnimationFrame(() => {
  const g = __game, R = g.renderer, seen = new Set(), pm = new Set(); for (const q of g.POOLS) { if (q.near) pm.add(q.near); if (q.far) pm.add(q.far); }
  let bytes = 0, poolTris = 0, poolVerts = 0;
  g.scene.traverse(o => { if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return; const ge = o.geometry; for (const k in ge.attributes) { const a = ge.attributes[k]; if (!seen.has(a)) { seen.add(a); bytes += a.array.byteLength; } } if (ge.index && !seen.has(ge.index)) { seen.add(ge.index); bytes += ge.index.array.byteLength; }
    if (pm.has(o) && o.visible) { poolTris += (ge.index ? ge.index.count : ge.attributes.position.count) / 3 * o.count; poolVerts += ge.attributes.position.count * o.count; } });
  res({ calls: R.info.render.calls, tris: R.info.render.triangles, poolTris: Math.round(poolTris), poolVerts, geometries: R.info.memory.geometries, geoMB: +(bytes / 1e6).toFixed(1) }); })));

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  // ---- 1. models ----
  { const { p, ctx, errs } = await open(b, 'town=am&off=meshopt');
    const st = await p.evaluate(() => ({ dec: MOPT.stats.decoder, status: ENG.status.meshopt })); check(st.dec === 'ready' && st.status === 'off', 'with ?off=meshopt the decoder still loads (status ' + st.status + ', decoder ' + st.dec + ')');
    const rows = await p.evaluate(compareModels, MODELS);
    console.log('model                     clips tracks bones   verts       clip ms   bone error (mm at a 1.8 m body)');
    for (const r of rows) { const mm = r.boneErrPermille * 1.8; console.log(r.file.padEnd(26) + String(r.clips).padStart(5) + String(r.tracks).padStart(7) + String(r.bones).padStart(6) + r.verts.padStart(12) + r.durMs.toFixed(2).padStart(10) + mm.toFixed(3).padStart(10)); check(!r.fail.length && r.durMs < 1.1 && r.boneErrPermille < 1.5, r.file + (r.fail.length ? ': ' + r.fail.slice(0, 3).join('; ') : ': names, clips and animated bones match the source')); }
    check(!errs.length, 'no console errors while comparing models' + (errs.length ? ': ' + errs[0] : '')); await ctx.close(); }
  // ---- 2 + 3. the game, both towns, geometry work off and on ----
  for (const town of TOWNS) {
    const res = {};
    for (const mode of ['off', 'on']) {
      const { p, ctx, errs, warns } = await open(b, 'town=' + town + (mode === 'off' ? '&off=meshopt' : '')); const tInit = await p.evaluate(() => Math.round(window.__tInit));
      const views = await p.evaluate(VIEWS);            // taken before the walking test moves the player, so both modes see the same places
      await p.evaluate(() => document.getElementById('go').click()); await p.waitForTimeout(3000);
      if (mode === 'on') {
        const m = await p.evaluate(async () => { const g = __game, u = g.player.g.userData, n = g.npcs.find(q => q.g && q.g.userData.model && q.g.visible) || g.npcs[0], v = new THREE.Vector3(), hand = n.g.userData.hand, p0 = hand.getWorldPosition(v).clone();
          g.keys.KeyW = true; await new Promise(r => setTimeout(r, 2500)); const walking = u.cur; g.keys.KeyW = false; const p1 = hand.getWorldPosition(v).clone();
          return { high: g.HIGH, models: g.MODELS.length, kind: g.MODELS[0] && g.MODELS[0].kind, clips: g.MODELS[0] ? Object.keys(g.MODELS[0].clips).length : 0, tracks: g.MODELS[0] ? g.MODELS[0].clips.Walk_Loop.tracks.length : 0, walking, npcMoved: p0.distanceTo(p1), body: !!u.inner.getObjectByName('BODY'), hair: !!u.inner.getObjectByName('Head'), stats: MOPT.stats, status: ENG.status.meshopt }; });
        check(m.high && m.models === 2 && m.kind === 'q' && m.clips === 43 && m.tracks === 195, town + ': the packed bodies and the animation library loaded (' + m.models + ' bodies, ' + m.clips + ' clips, ' + m.tracks + ' tracks in Walk_Loop, ' + m.stats.restTracks + ' rest tracks restored)');
        check(m.body && m.hair && /Walk|Jog|Sprint/.test(m.walking) && m.npcMoved > 0.001, town + ': the player plays ' + m.walking + ' and a resident\'s hand moved ' + m.npcMoved.toFixed(3) + ' m');
        check(!warns.some(w => /animal model not loaded|characters failed/.test(w)), town + ': animal and character models loaded without warnings');
        const pre = await p.evaluate(() => ({ slices: MOPT.stats.slices, longest: MOPT.stats.maxSliceMs, ms: MOPT.stats.ms })), st = await p.evaluate(() => MOPT.flush()); check(st.done && st.pools > 0 && st.vertsOut < st.vertsIn, town + ': ' + st.pools + ' pools done, ' + st.welded + ' geometries welded (' + st.vertsIn + ' -> ' + st.vertsOut + ' vertices), ' + st.lods + ' far models (' + st.lodTrisIn + ' -> ' + st.lodTrisOut + ' triangles), ' + st.ms.toFixed(0) + ' ms of work in all; in play ' + pre.slices + ' slices, longest ' + pre.longest.toFixed(1) + ' ms, the rest forced by the test in one go');
      }
      const rows = [];
      for (const v of views) { await p.evaluate(SETVIEW, v); await p.waitForTimeout(7000); rows.push(Object.assign({ name: v.name }, await p.evaluate(NUMBERS))); if (SHOTS) await p.screenshot({ path: path.join(SHOTS, 'mopt_' + town + '_' + v.name + '_' + mode + '.png') }); }
      res[mode] = { tInit, rows }; check(!errs.length, town + ' (' + mode + '): no console errors' + (errs.length ? ': ' + errs[0] : '')); await ctx.close();
    }
    console.log('\n' + town + ': geometry work off -> on   (world ready after ' + res.off.tInit + ' ms -> ' + res.on.tInit + ' ms; software rendering, the timing is noisy)');
    console.log('view       draw calls      triangles/frame      pool triangles      pool vertices     geometry MB');
    res.off.rows.forEach((a, i) => { const c = res.on.rows[i], f = (x, y) => (x + ' -> ' + y).padStart(20); console.log(a.name.padEnd(9) + (a.calls + ' -> ' + c.calls).padStart(12) + f(a.tris, c.tris) + f(a.poolTris, c.poolTris) + f(a.poolVerts, c.poolVerts) + (a.geoMB + ' -> ' + c.geoMB).padStart(16)); });
    check(res.on.rows.every((c, i) => c.poolVerts <= res.off.rows[i].poolVerts && c.tris <= res.off.rows[i].tris * 1.02), town + ': fewer pool vertices and no more triangles at every viewpoint');
  }
  // ---- 4. lite characters, phone tier, blocked decoder ----
  { const { p, ctx, errs } = await open(b, 'town=am', { storage: { am_chars: 'lite' }, mobile: true });
    const m = await p.evaluate(() => ({ n: __game.MODELS.length, kind: __game.MODELS[0] && __game.MODELS[0].kind, hand: !!__game.player.g.userData.hand, clips: __game.MODELS[0] ? Object.keys(__game.MODELS[0].clips).length : 0, tier: ENG.tier }));
    check(m.n === 12 && m.kind === 'k' && m.hand && m.clips === 32, 'lite characters on the phone tier: ' + m.n + ' models, ' + m.clips + ' clips, hand bone found (tier ' + m.tier + ')');
    await p.evaluate(() => document.getElementById('go').click()); await p.waitForTimeout(3000); const st = await p.evaluate(() => MOPT.flush());
    check(st.done && !errs.length, 'phone tier: geometry work finishes (' + st.welded + ' welded, ' + st.lods + ' far models), no errors' + (errs.length ? ': ' + errs[0] : '')); if (SHOTS) await p.screenshot({ path: path.join(SHOTS, 'mopt_am_lite_phone.png') }); await ctx.close(); }
  { const { p, ctx, errs } = await open(b, 'town=am', { block: '**/meshopt_decoder.mjs' });
    const m = await p.evaluate(() => ({ n: __game.MODELS.length, status: ENG.status.meshopt, dec: MOPT.stats.decoder })); await p.evaluate(() => document.getElementById('go').click()); await p.waitForTimeout(2500);
    const alive = await p.evaluate(() => new Promise(r => { const t = __game.hour; setTimeout(() => r(__game.hour > t && document.body.classList.contains('started')), 1500); }));
    const errs2 = errs.filter(e => !/Failed to load resource/.test(e)); check(m.n === 0 && alive && /^failed/.test(m.status) && !errs2.length, 'decoder blocked: the game starts and runs with simple figures (status "' + m.status.slice(0, 40) + '", ' + errs2.length + ' errors besides the blocked request' + (errs2.length ? ': ' + errs2[0] : '') + ')'); if (SHOTS) await p.screenshot({ path: path.join(SHOTS, 'mopt_am_no_decoder.png') }); await ctx.close(); }
  console.log(failed ? '\n' + failed + ' CHECK(S) FAILED' : '\nALL CHECKS PASSED'); await b.close(); process.exit(failed ? 1 : 0);
})();
