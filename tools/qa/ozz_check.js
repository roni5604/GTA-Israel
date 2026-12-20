// ozz_check.js: is the ozz-animation path (js/anim_ozz.js) really active in the game, and does the fallback still work?
//   node tools/qa/ozz_check.js [--shots <folder>] [--only ozz|off]
// Site: QA_URL (default http://localhost:8766).
// Run 1 (normal): module ready, clips taken from models/q/ual1.ozzpack, ual1.glb NOT downloaded, the player and the people
//   have ozz mixers, the mixers sample (stats), bones stay finite. Then the player walks, sprints, punches, kicks, crawls,
//   sits in a car and dies; every scene checks the clip that plays and (with --shots) takes a screenshot.
// Run 2 (?off=anim): module off, ual1.glb downloaded, every mixer is THREE.AnimationMixer, the player still animates.
// Prints PASS/FAIL per check and the numbers; exit code 1 when a check failed.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
const URL = process.env.QA_URL || 'http://localhost:8766', SHOTS = arg('--shots'), ONLY = arg('--only');
let failed = 0;
const check = (ok, what, detail) => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (detail !== undefined ? ': ' + detail : '')); };

async function open(query) {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 800, height: 450 } });
  const errs = [], got = {}; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('response', r => { const n = r.url().split('?')[0].split('/').pop(); if (/^(ual1\.glb|ual1\.ozzpack|ozz_rt\.js|ozz_rt\.wasm)$/.test(n)) got[n] = r.status(); });
  const t0 = Date.now();
  await p.goto(URL + '/index.html' + query); await p.waitForFunction(() => window.__game, null, { timeout: 240000 });
  const loadS = (Date.now() - t0) / 1000;
  await p.evaluate(() => document.getElementById('go').click()); await p.waitForTimeout(2500);
  await p.evaluate(() => { document.querySelectorAll('.hud,#toast,#hint,#mini').forEach(e => e.style.display = 'none'); const g = __game; g.quietNow(); g.hour = 12; });
  return { b, p, errs, got, loadS };
}
// state of the player's animation, the mixers of everybody, finite bones
const probe = p => p.evaluate(() => {
  const g = __game, u = g.player.g.userData, O = window.OZZANIM;
  const people = (g.npcs || []).filter(n => n.g && n.g.userData && n.g.userData.mixer);
  const q = people.filter(n => n.g.userData.kind === 'q');
  let finite = true; u.inner.traverse(o => { if (o.isBone && !(isFinite(o.quaternion.x + o.quaternion.y + o.quaternion.z + o.quaternion.w + o.position.x + o.position.y + o.position.z))) finite = false; });
  return {
    status: ENG.status.anim, ready: !!(O && O.ready), used: !!(O && O.used), kind: u.kind, cur: u.cur,
    playerOzz: !!(u.mixer && u.mixer.isOzz), playerThree: u.mixer instanceof THREE.AnimationMixer,
    people: people.length, q: q.length, qOzz: q.filter(n => n.g.userData.mixer.isOzz).length, qThree: q.filter(n => n.g.userData.mixer instanceof THREE.AnimationMixer).length,
    stats: O && O.stats ? Object.assign({}, O.stats) : null, instances: O && O.instances ? O.instances() : 0, heap: O && O.heapUsed ? O.heapUsed() : 0,
    pack: O && O.bytes ? O.bytes.pack : 0, clips: O && O.clips ? O.clips.length : 0, loadMs: O && O.loadMs || 0, finite
  };
});
const side = (p, dist, turn) => p.evaluate(([d, t]) => { const g = __game, P = g.player, h = P.car ? P.car.heading : P.heading; g.cam.yaw = h - Math.PI / 2 + t; g.cam.pitch = 0.08; g.cam.free = 99999; g.cam.dist = d; }, [dist, turn]);
async function shot(p, name) { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, 'ozz_' + name + '.png') }); }
async function scene(p, name, cb, want, waitMs) {
  await cb(); await p.waitForTimeout(waitMs || 900);
  const s = await probe(p);
  check(want.includes(s.cur) && s.finite, 'scene ' + name, 'clip ' + s.cur + (s.finite ? '' : ', NON-FINITE BONES'));
  await shot(p, name);
  return s;
}

async function runOzz() {
  console.log('--- run 1: ozz path');
  const { b, p, errs, got, loadS } = await open('');
  const s = await probe(p);
  check(s.status === 'ready' && s.ready, 'module anim is ready', s.status);
  check(s.used, 'the game took its "q" clips from the pack', s.clips + ' clips, ' + s.pack + ' B');
  check(!got['ual1.glb'] && got['ual1.ozzpack'] === 200 && got['ozz_rt.wasm'] === 200, 'downloads: ozzpack and wasm, no ual1.glb', JSON.stringify(got));
  check(s.kind !== 'q' || s.playerOzz, 'the player has an ozz mixer', 'kind ' + s.kind);
  check(s.q > 0 && s.qOzz === s.q, 'every "q" person has an ozz mixer', s.qOzz + ' of ' + s.q + ' (' + s.people + ' people with a mixer)');
  const s0 = s.stats; await p.waitForTimeout(2000); const s1 = (await probe(p)).stats;
  const d = k => s1[k] - s0[k];
  check(d('samples') > 0 && s1.errors === 0, 'mixers sample in the running game', `in 2 s: ${d('updates')} updates, ${d('samples')} sampled, ${d('skipped')} skipped by the distance throttle, ${d('blends')} blends, errors ${s1.errors}`);
  console.log(`     instances on the WebAssembly heap: ${s.instances}, heap in use ${(s.heap / 1048576).toFixed(2)} MB, module load ${Math.round(s.loadMs)} ms, page until world built ${loadS.toFixed(1)} s`);
  // the scenes (the player is moved to a quiet road next to the own car)
  await p.evaluate(() => { const g = __game, P = g.player, c = g.myCar, q = g.roadInfo(60, -40); c.x = q.qx; c.y = q.qy; c.heading = q.ang; c.headFix = undefined; c.seatN = 0; const ch = Math.cos(c.heading), sh = Math.sin(c.heading); P.x = c.x - sh * 2.6 + ch * 6; P.y = c.y + ch * 2.6 + sh * 6; P.heading = c.heading; });
  await side(p, 4, 0.3); await p.waitForTimeout(800);
  await scene(p, 'idle', async () => {}, ['Idle_Loop']);
  await scene(p, 'walk', async () => { await p.keyboard.down('KeyW'); }, ['Walk_Loop', 'Jog_Fwd_Loop'], 700);
  await side(p, 4, 0.3);
  await scene(p, 'sprint', async () => { await p.keyboard.down('ShiftLeft'); }, ['Sprint_Loop'], 1200);
  await p.keyboard.up('ShiftLeft'); await p.keyboard.up('KeyW'); await p.waitForTimeout(900);
  await side(p, 3.5, 0.6);
  await scene(p, 'punch', async () => { await p.keyboard.press('KeyF'); }, ['Punch_Jab', 'Punch_Cross'], 250);
  await p.waitForTimeout(900);
  await scene(p, 'kick', async () => { await p.keyboard.press('KeyG'); }, ['Idle_Loop', 'Jump_Loop', 'Crouch_Idle_Loop'], 300);      // kicks are Idle_Loop plus hand-made leg rotations
  await p.waitForTimeout(900);
  await scene(p, 'crawl', async () => { await p.keyboard.press('KeyZ'); await p.waitForTimeout(800); await p.keyboard.down('KeyW'); }, ['Idle_Loop'], 1200);      // prone = Idle_Loop plus the crawl pose
  await p.keyboard.up('KeyW'); await p.keyboard.press('KeyZ'); await p.waitForTimeout(800);
  // into the car
  await p.evaluate(() => { const g = __game, P = g.player, c = g.myCar, ch = Math.cos(c.heading), sh = Math.sin(c.heading); P.x = c.x - sh * 2.6; P.y = c.y + ch * 2.6; });
  await p.waitForTimeout(500); await p.keyboard.press('KeyE');
  try { await p.waitForFunction(() => !!__game.player.car, null, { timeout: 60000 }); } catch (_) {}
  await scene(p, 'car', async () => { await p.evaluate(() => { const g = __game, c = g.player.car || g.myCar; g.cam.yaw = c.heading - Math.PI / 2 + 0.25; g.cam.pitch = 0.1; g.cam.free = 99999; g.cam.dist = 3.4; }); }, ['Driving_Loop', 'Sitting_Idle_Loop'], 2000);
  await p.keyboard.press('KeyE'); try { await p.waitForFunction(() => !__game.player.car && !__game.player.jack, null, { timeout: 60000 }); } catch (_) {}
  await p.evaluate(() => { const g = __game, P = g.player, c = g.myCar, ch = Math.cos(c.heading), sh = Math.sin(c.heading); P.x = c.x + ch * 8 - sh * 1.5; P.y = c.y + sh * 8 + ch * 1.5; P.heading = c.heading + 1.2; });
  await p.waitForTimeout(800); await side(p, 3.5, 0.5);
  await scene(p, 'die', async () => { await p.evaluate(() => __game.hitPlayer(10000)); await p.waitForTimeout(300); await side(p, 3.5, 0.5); }, ['Death01'], 1500);
  // people in the street: the nearest "q" person, by the camera
  const street = await p.evaluate(() => {
    const g = __game, P = g.player; let best = null, bd = 1e9;
    for (const n of g.npcs || []) { if (!n.g || !n.g.userData || n.g.userData.kind !== 'q' || n.dead) continue; const d = Math.hypot(n.x - P.x, n.y - P.y); if (d < bd) { bd = d; best = n; } }
    if (!best) return null; const u = best.g.userData; return { cur: u.cur, ozz: !!u.mixer.isOzz, every: u.mixer.every, d: bd };
  });
  if (street) console.log(`     nearest person: ${street.d.toFixed(1)} m, clip ${street.cur}, ozz ${street.ozz}, sampled every ${street.every ? (1 / street.every).toFixed(0) + ' Hz' : 'frame'}`);
  check(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
  await b.close();
}

async function runOff() {
  console.log('--- run 2: ?off=anim (three\'s mixer, as before the module)');
  const { b, p, errs, got } = await open('?off=anim');
  const s = await probe(p);
  check(s.status === 'off' && !s.used, 'module anim is off', s.status);
  check(got['ual1.glb'] === 200 && !got['ual1.ozzpack'] && !got['ozz_rt.wasm'], 'downloads: ual1.glb, no ozz files', JSON.stringify(got));
  check(s.playerThree && s.q > 0 && s.qThree === s.q, 'the player and every "q" person have THREE.AnimationMixer', s.qThree + ' of ' + s.q);
  await p.keyboard.down('KeyW'); await p.waitForTimeout(900); const w = await probe(p); await p.keyboard.up('KeyW');
  check(['Walk_Loop', 'Jog_Fwd_Loop'].includes(w.cur) && w.finite, 'the player walks with three\'s mixer', w.cur);
  await shot(p, 'off_walk');
  check(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
  await b.close();
}

(async () => {
  if (ONLY !== 'off') await runOzz();
  if (ONLY !== 'ozz') await runOff();
  console.log(failed ? `${failed} check(s) FAILED` : 'all checks passed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
