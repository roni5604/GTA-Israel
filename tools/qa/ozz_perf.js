// ozz_perf.js: cost of character animation, three's mixer against the ozz path, in the real game with its real people.
//   node tools/qa/ozz_perf.js            runs the game twice (ozz, then ?off=anim) and prints both columns
// Site: QA_URL (default http://localhost:8766). Software rendering: frame rate means nothing here, so everything is
// CPU time measured with performance.now() around the mixer updates.
//   1. startup: the time loadModels waits for the animation data, bytes downloaded for it
//   2. bench: mixer.update(1/60) for every person, many rounds in one go (everybody sampled every frame)
//   3. cross-fade bench: the same while everybody fades between two clips
//   4. in game: time inside mixer.update per rendered frame while the game runs (ozz: with the distance throttle)
//   5. memory per character: JS heap (and the WebAssembly heap for ozz) for 200 extra mixers that played 6 clips each
const { chromium } = require('playwright');
const URL = process.env.QA_URL || 'http://localhost:8766';
async function run(query) {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
  const p = await b.newPage({ viewport: { width: 960, height: 540 } });
  const errs = [], net = {}; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('response', async r => { const u = r.url(); if (/ual1\.glb|ual1\.ozzpack|lib\/ozz\//.test(u)) { try { net[u.split('/').pop()] = (await r.body()).length; } catch (_) {} } });
  await p.addInitScript(() => { window.__t0 = performance.now(); });
  await p.goto(URL + '/index.html' + query); await p.waitForFunction(() => window.__game, null, { timeout: 240000 });
  const boot = await p.evaluate(() => ({ ready: performance.now() - window.__t0, res: performance.getEntriesByType('resource').filter(e => /ual1\.glb|ual1\.ozzpack|lib\/ozz\//.test(e.name)).map(e => ({ n: e.name.split('/').pop(), start: Math.round(e.startTime), ms: Math.round(e.duration) })), loadMs: window.OZZANIM && OZZANIM.loadMs || 0 }));
  await p.evaluate(() => document.getElementById('go').click()); await p.waitForTimeout(3000);
  const R = await p.evaluate(async () => {
    const g = __game, O = window.OZZANIM, ozz = !!(O && O.used), out = { ozz, status: ENG.status.anim };
    const people = g.npcs.map(n => n.g.userData).concat([g.player.g.userData]).filter(u => u.mixer && u.kind === 'q');
    out.people = people.length;
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    // ---- 4. in game: wrap every mixer's update and let the game run
    let acc = 0, calls = 0; const proto = Object.getPrototypeOf(people[0].mixer).update;
    for (const u of people) u.mixer.update = function (dt) { const t = performance.now(); const r = proto.call(this, dt); acc += performance.now() - t; calls++; return r; };
    const s0 = ozz ? Object.assign({}, O.stats) : null; let frames = 0, stop = false; const raf = () => { frames++; if (!stop) requestAnimationFrame(raf); }; requestAnimationFrame(raf);
    await sleep(12000); stop = true;
    out.game = { frames, msPerFrame: acc / frames, updatesPerFrame: calls / frames, usPerUpdate: acc * 1000 / calls };
    if (ozz) out.game.samplesPerFrame = (O.stats.samples - s0.samples) / frames, out.game.skippedPerFrame = (O.stats.skipped - s0.skipped) / frames;
    for (const u of people) delete u.mixer.update;
    // ---- 2. bench: everybody, every frame, the clip each one is playing now
    if (ozz) O.throttle = false;
    const bench = rounds => { let best = 1e9; for (let rep = 0; rep < 5; rep++) { const t = performance.now(); for (let r = 0; r < rounds; r++) for (let i = 0; i < people.length; i++) people[i].mixer.update(1 / 60); best = Math.min(best, (performance.now() - t) * 1000 / (rounds * people.length)); } return best; };
    bench(20); out.bench = { usPerCharacter: bench(60) }; out.bench.msFor230 = out.bench.usPerCharacter * 230 / 1000;
    // ---- 3. the same while everybody cross-fades (the fade is restarted before every round so that it never ends)
    const S = people[0].set, fade = () => { for (const u of people) { const a = u.mixer.clipAction(u.clips[S.walk]), c = u.mixer.clipAction(u.clips[S.idle]); a.reset(); a.setLoop(THREE.LoopRepeat, Infinity); a.enabled = true; a.setEffectiveWeight(1); c.reset(); c.enabled = true; c.setEffectiveWeight(1); c.play(); a.crossFadeFrom(c, 1e6, false); a.play(); u.mixer.update(1); } };
    fade(); let best = 1e9; for (let rep = 0; rep < 5; rep++) { const t = performance.now(); for (let r = 0; r < 40; r++) for (let i = 0; i < people.length; i++) people[i].mixer.update(1 / 60); best = Math.min(best, (performance.now() - t) * 1000 / (40 * people.length)); }
    out.fade = { usPerCharacter: best };
    for (const u of people) { u.cur = ''; }      // animHuman starts its clip again
    // ---- the throttle alone (ozz): everybody 60 m away, in front of the camera
    if (ozz) { O.throttle = true; const lod = O.lod; O.lod = [0, 0, 1e9, 1 / 20]; const beh = O.behind; O.behind = 0; out.throttled = { usPerCharacter: bench(60), interval: '1/20 s at 60 updates a second' }; O.lod = lod; O.behind = beh; }
    // ---- 5. memory: 200 more characters' worth of mixers, each has played 6 clips (as a character has after a while in the game)
    const N = 200, names = [S.idle, S.walk, S.jog, S.sprint, S.die, S.hit], roots = [], keep = [];
    for (let i = 0; i < N; i++) roots.push(THREE.SkeletonUtils.clone(g.MODELS[i % 2].scene));
    const heap = () => { gc(); gc(); return performance.memory.usedJSHeapSize; };
    const h0 = heap(), w0 = ozz ? O.heapUsed() : 0;
    for (let i = 0; i < N; i++) { const m = ozz ? O.makeMixer(roots[i]) : new THREE.AnimationMixer(roots[i]); let prev = null;
      for (const n of names) { const a = m.clipAction(g.MODELS[0].clips[n]); a.reset(); a.play(); if (prev) a.crossFadeFrom(prev, 0.16, false); m.update(0.05); prev = a; }
      keep.push(m); }
    const h1 = heap(), w1 = ozz ? O.heapUsed() : 0;
    out.memory = { jsBytesPerCharacter: Math.round((h1 - h0) / N), wasmBytesPerCharacter: Math.round((w1 - w0) / N) };
    out.memory.total = out.memory.jsBytesPerCharacter + out.memory.wasmBytesPerCharacter;
    if (ozz) { for (const m of keep) m.dispose(); out.memory.wasmAfterDispose = O.heapUsed() - w0; out.simd = !!(O.simd); }
    window.__keep = keep.length;
    return out;
  });
  await b.close();
  return { boot, net, R, errs };
}
(async () => {
  const a = await run(''), t = await run('?off=anim');
  const f = (v, d) => v == null ? '-' : (+v).toFixed(d == null ? 2 : d), row = (label, x, y) => console.log(label.padEnd(58) + String(x).padStart(14) + String(y).padStart(14));
  const sum = o => Object.values(o).reduce((s, v) => s + v, 0);
  row('', 'ozz', "three's mixer");
  row('module status', a.R.status, t.R.status); row('people with a q model', a.R.people, t.R.people);
  row('animation data downloaded (bytes)', sum(a.net), sum(t.net)); console.log('   ozz: ' + JSON.stringify(a.net) + '   three: ' + JSON.stringify(t.net));
  row('time to load it (ms, slowest request / module)', f(Math.max(a.boot.loadMs, ...a.boot.res.map(r => r.ms)), 0), f(Math.max(0, ...t.boot.res.map(r => r.ms)), 0));
  row('page start until the world is built (ms)', f(a.boot.ready, 0), f(t.boot.ready, 0));
  row('bench: update of one character (us)', f(a.R.bench.usPerCharacter), f(t.R.bench.usPerCharacter));
  row('bench: 230 characters, every frame (ms per frame)', f(a.R.bench.msFor230, 3), f(t.R.bench.msFor230, 3));
  row('bench: one character in a cross-fade (us)', f(a.R.fade.usPerCharacter), f(t.R.fade.usPerCharacter));
  row('bench: one character, throttled to 20 samples/s (us)', f(a.R.throttled.usPerCharacter), '-');
  row('in game: mixer updates per frame', f(a.R.game.updatesPerFrame, 1), f(t.R.game.updatesPerFrame, 1));
  row('in game: of these sampled / skipped by the throttle', f(a.R.game.samplesPerFrame, 1) + ' / ' + f(a.R.game.skippedPerFrame, 1), '-');
  row('in game: time in mixer updates per frame (ms)', f(a.R.game.msPerFrame, 3), f(t.R.game.msPerFrame, 3));
  row('in game: time per update (us)', f(a.R.game.usPerUpdate), f(t.R.game.usPerUpdate));
  row('memory per character, JS heap (bytes)', a.R.memory.jsBytesPerCharacter, t.R.memory.jsBytesPerCharacter);
  row('memory per character, WebAssembly heap (bytes)', a.R.memory.wasmBytesPerCharacter, 0);
  row('memory per character, total (bytes)', a.R.memory.total, t.R.memory.total);
  console.log('ERRS', JSON.stringify(a.errs.concat(t.errs)));
})();
