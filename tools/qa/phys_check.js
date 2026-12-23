// phys_check.js: the Jolt physics module (web/js/phys.js) in the real game.
// Usage: node tools/qa/phys_check.js [base url] [output folder] [query, e.g. "?town=am" or "?tier=low"]
// Scenarios: a car into a lamp post, a car into a loose object (dumpster / bin), a car into a person (ragdoll),
// PHYS.impulse next to loose objects with PHYS.debris boxes, a bullet, going indoors. Every scenario prints numbers and PASS / FAIL.
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8773/index.html', OUT = process.argv[3] || '.', QS = process.argv[4] || '';
const fails = [], ONLY = (process.env.ONLY || '').split(',').filter(Boolean), want = k => !ONLY.length || ONLY.includes(k);
const check = (name, ok, info) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? '  ' + JSON.stringify(info) : '')); if (!ok) fails.push(name); };
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 900, height: 560 } }); const errs = [];
  p.on('pageerror', e => { errs.push(e.message); console.log('PAGEERR', e.message, (e.stack || '').split('\n').slice(0, 4).join(' | ')); });
  p.on('console', m => { if (m.type() === 'error') { errs.push(m.text()); console.log('CONSOLE', m.text().slice(0, 300)); } });
  await p.goto(BASE + QS); await p.waitForFunction(() => window.__game, null, { timeout: 240000 });
  await p.evaluate(() => document.getElementById('go').click());
  await p.waitForFunction(() => window.PHYS && PHYS.ready, null, { timeout: 90000 });
  // helpers inside the page
  await p.evaluate(() => {
    const g = __game; window.QA = {
      // a straight free run of `run` metres that ends at (x, y): returns the start and heading, or null
      // skipObs: the target obstacle; it is ignored and the run is checked up to it (nothing else may stand in the way)
      approach(x, y, run, skipObs) {
        const was = skipObs ? skipObs.dead : null; if (skipObs) skipObs.dead = true; let res = null;
        for (let a = 0; a < 6.28 && !res; a += 0.26) { const sx = x - Math.cos(a) * run, sy = y - Math.sin(a) * run; let ok = !g.inBuilding(sx, sy);
          for (let d = 0; d < run - (skipObs ? 0 : 1.6) && ok; d += 0.8) { const qx = sx + Math.cos(a) * d, qy = sy + Math.sin(a) * d; ok = g.spotFree(qx, qy, 1.25, g.myCar) && Math.abs(g.H(qx, qy) - g.H(x, y)) < 1.5; }
          if (ok) res = { x: sx, y: sy, a }; }
        if (skipObs) skipObs.dead = was; return res; },
      drive(s, v) { const c = g.myCar, P = g.player; g.quietNow(); if (c.type !== 'sedan' && g.HANDLING.sedan) g.setVehicle(c, 'sedan', 0xb53a3a); c.x = s.x; c.y = s.y; c.heading = s.a; c.mv = s.a; c.v = v; c.steer = 0; P.car = c; P.jack = null; P.x = c.x; P.y = c.y; g.wanted = 0; },
      stop() { const c = g.myCar; c.v = 0; },
      cam(x, y, yaw, dist, pitch) { g.cam.yaw = yaw; g.cam.free = 9999; g.cam.dist = dist || 9; g.cam.pitch = pitch == null ? 0.45 : pitch; },
      thing(th) { if (!th) return null; const f = th.pose.p, q = th.pose.q; return { state: th.state, x: +f.x.toFixed(2), y: +(-f.z).toFixed(2), h: +f.y.toFixed(2), ground: +g.H(f.x, -f.z).toFixed(2), q: [q.x, q.y, q.z, q.w].map(v => +v.toFixed(3)), awake: th.body ? th.body.IsActive() : false,
        moved: +Math.hypot(f.x - th.home.p.x, f.z - th.home.p.z, f.y - th.home.p.y).toFixed(2), tilt: +(2 * Math.acos(Math.min(1, Math.abs(q.w * th.home.q.w + q.x * th.home.q.x + q.y * th.home.q.y + q.z * th.home.q.z))) * 57.3).toFixed(0),
        m0: th.parts[0].im ? Array.from(th.parts[0].im.M.slice(th.parts[0].i * 16 + 12, th.parts[0].i * 16 + 15)).map(v => +v.toFixed(2)) : null }; },
      obs(o) { return o ? { cx: +o.cx.toFixed(2), cy: +o.cy.toFixed(2), hl: +o.hl.toFixed(2), hw: +o.hw.toFixed(2), h: +o.h.toFixed(2), base: +o.base.toFixed(2), dead: o.dead, listed: (g.obsCell(o.cx, o.cy) || []).indexOf(o) >= 0 } : null; },
      all() { const out = []; for (const L of g.OBST.values()) for (const o of L) if (out.indexOf(o) < 0) out.push(o); return out; },
      near(list, x, y) { let b = null, bd = 1e9; for (const o of list) { const d = Math.hypot(o.cx - x, o.cy - y); if (d < bd) { bd = d; b = o; } } return b; }
    };
    // candidates once: obstacles by kind
    const seen = new Set(); QA.lamps = []; QA.signs = []; QA.loose = {};
    for (const L of g.OBST.values()) for (const o of L) { if (seen.has(o)) continue; seen.add(o); if (o.prop) (o.prop.kind === 'lamp' ? QA.lamps : QA.signs).push(o); if (o.loose) (QA.loose[o.loose.cls] || (QA.loose[o.loose.cls] = [])).push(o); }
  });
  const wait = ms => p.waitForTimeout(ms);
  // poll until fn() says done. Software rendering runs at a few frames a second and the game clamps a frame to 0.05 s,
  // so game time runs slower than real time: the limit is max polls AND at least 20 s of game time (counted in physics steps)
  const settle = async (fn, max) => { let last = null; const s0 = await p.evaluate(() => PHYS.stats().steps);
    for (let i = 0; i < max * 4; i++) { await wait(1500); last = await p.evaluate(fn); if (last && last.done) break; if (i >= max && (await p.evaluate(() => PHYS.stats().steps)) - s0 > 60 * 20) break; } return last; };
  const pick = (kind, cls, run) => p.evaluate(([kind, cls, run]) => { const g = __game, P = g.player, list = kind === 'lamp' ? QA.lamps : QA.loose[cls] || [];
    const s = list.map(o => [Math.hypot(o.cx - P.x, o.cy - P.y), o]).sort((a, b) => a[0] - b[0]);
    for (const [d, o] of s.slice(0, 400)) { if (o.dead) continue; const a = QA.approach(o.cx, o.cy, run, o); if (a) { QA.o = o; QA.s = a; return { d: +d.toFixed(0), x: o.cx, y: o.cy }; } } return null; }, [kind, cls, run]);

  // ---------- 1. lamp post ----------
  let t = want('lamp') ? await pick('lamp', null, 16) : null; if (want('lamp')) check('lamp: found one with a free approach', !!t, t);
  if (t) {
    await p.evaluate(() => { QA.drive(QA.s, 17); QA.cam(0, 0, QA.s.a + 0.9, 13, 0.35); });
    await p.keyboard.down('KeyW');
    let hit = null; for (let i = 0; i < 40 && !hit; i++) { await wait(400); hit = await p.evaluate(() => QA.o.dead ? { v: +__game.myCar.v.toFixed(1), th: QA.thing(QA.o.prop._ph), falls: __game.FALLS.length } : null); }
    await p.keyboard.up('KeyW');
    check('lamp: knocked down by the car as a rigid body', !!hit && !!hit.th && hit.falls === 0, hit);
    await wait(2500); await p.screenshot({ path: OUT + '/phys_lamp_1.png' });
    await p.evaluate(() => QA.stop());
    const r = await settle(() => { const th = QA.o.prop._ph, t = QA.thing(th); t.done = !t.awake; return t; }, 24);
    await p.screenshot({ path: OUT + '/phys_lamp_2.png' });
    check('lamp: tumbled (tilt above 45 degrees) and came to rest', r && r.done && r.tilt > 45, r);
    check('lamp: rests on the ground, not under it and not in the sky', r && r.h > r.ground - 0.35 && r.h < r.ground + 3, r && { h: r.h, ground: r.ground });
    check('lamp: its pool instance follows the body', r && r.m0 && Math.hypot(r.m0[0] - r.x, r.m0[2] + r.y) < 8, r && r.m0);
  }
  // ---------- 2. loose objects: a heavy one and a light one ----------
  for (const cls of ['dumpster', 'bin'].filter(want)) {
    t = await pick('loose', cls, 15); check(cls + ': found one with a free approach', !!t, t); if (!t) continue;
    const before = await p.evaluate(() => QA.obs(QA.o));
    if (process.env.DEBUG) console.log('  around', JSON.stringify(await p.evaluate(() => QA.all().filter(o => Math.hypot(o.cx - QA.o.cx, o.cy - QA.o.cy) < 4).map(o => ({ cx: +o.cx.toFixed(1), cy: +o.cy.toFixed(1), hl: o.hl, hw: o.hw, h: o.h, loose: o.loose && o.loose.cls, prop: o.prop && o.prop.kind, dead: o.dead })))), JSON.stringify(await p.evaluate(() => QA.s)));
    // too slow for a heavy object: it must stay a solid obstacle
    if (cls === 'dumpster') {
      await p.evaluate(() => { const s = Object.assign({}, QA.s); s.x += Math.cos(s.a) * 9; s.y += Math.sin(s.a) * 9; QA.drive(s, 3); });
      await p.keyboard.down('KeyW'); await wait(2500); await p.keyboard.up('KeyW');
      const slow = await p.evaluate(() => ({ o: QA.obs(QA.o), live: !!(QA.o.loose._th && QA.o.loose._th.state), v: +__game.myCar.v.toFixed(1) }));
      check('dumpster: a slow car does not move it', !slow.live && slow.o.cx === before.cx, slow);
    }
    await p.evaluate(() => { QA.drive(QA.s, 16); QA.cam(0, 0, QA.s.a + 0.9, 12, 0.35); });
    await p.keyboard.down('KeyW');
    let hit = null; for (let i = 0; i < 40 && !hit; i++) { await wait(400); hit = await p.evaluate(() => QA.o.loose._th && QA.o.loose._th.state ? { v: +__game.myCar.v.toFixed(1), th: QA.thing(QA.o.loose._th) } : null);
      if (process.env.DEBUG) console.log('  car', JSON.stringify(await p.evaluate(() => { const c = __game.myCar; return { x: +c.x.toFixed(2), y: +c.y.toFixed(2), v: +c.v.toFixed(1) }; }))); }
    await p.keyboard.up('KeyW');
    check(cls + ': knocked loose by the car', !!hit, hit);
    await wait(1800); await p.screenshot({ path: OUT + '/phys_' + cls + '_1.png' });
    await p.evaluate(() => QA.stop());
    const r = await settle(() => { const th = QA.o.loose._th, t = QA.thing(th); t.done = th.state === 2; t.o = QA.obs(QA.o); return t; }, 50);
    await p.screenshot({ path: OUT + '/phys_' + cls + '_2.png' });
    check(cls + ': moved and came to rest', r && r.done && r.moved > 0.5, r);
    check(cls + ': on the ground', r && r.h > r.ground - 0.4 && r.h < r.ground + 1.6, r && { h: r.h, ground: r.ground });
    check(cls + ': its collision box moved with it and is solid again', r && r.o && !r.o.dead && r.o.listed && Math.hypot(r.o.cx - r.x, r.o.cy - r.y) < 2 && Math.hypot(r.o.cx - before.cx, r.o.cy - before.cy) > 0.4, r && { now: r.o, before });
  }
  // ---------- 2b. wheelie bins in front of houses (no collision box of their own: found by position) ----------
  if (want('wheelie')) {
    const t = await p.evaluate(() => { const g = __game, P = g.player, L = g.LOOSE.filter(e => e.cls === 'wheelie' && !e.o && e.x != null && !(e._th && e._th.state)).map(e => [Math.hypot(e.x - P.x, e.y - P.y), e]).sort((a, b) => a[0] - b[0]);
      for (const [d, e] of L.slice(0, 300)) { const a = QA.approach(e.x, e.y, 16); if (a) { QA.w = e; QA.s = a; QA.wRow = g.LOOSE.filter(q => q.cls === 'wheelie' && q.x != null && Math.hypot(q.x - e.x, q.y - e.y) < 1.6); return { d: +d.toFixed(0), x: +e.x.toFixed(1), y: +e.y.toFixed(1), row: QA.wRow.length }; } } return null; });
    check('wheelie: found a wheelie bin with a free approach', !!t, t);
    if (t) {
      await p.evaluate(() => { QA.drive(QA.s, 14); QA.cam(0, 0, QA.s.a + 0.9, 11, 0.35); });
      await p.keyboard.down('KeyW');
      let hit = null; for (let i = 0; i < 40 && !hit; i++) { await wait(400); hit = await p.evaluate(() => { const c = __game.myCar; if (Math.abs(c.v) < 4 && !(QA.w._th && QA.w._th.state)) { QA.drive(QA.s, 14); } return QA.w._th && QA.w._th.state ? { v: +c.v.toFixed(1), woken: QA.wRow.filter(q => q._th && q._th.state).length } : null; }); }
      await p.keyboard.up('KeyW');
      check('wheelie: the car sent the bins flying', !!hit, hit);
      await wait(1500); await p.screenshot({ path: OUT + '/phys_wheelie_1.png' });
      await p.evaluate(() => QA.stop());
      const r = await settle(() => { const th = QA.wRow.map(q => q._th).filter(Boolean).map(t => QA.thing(t)); return { done: th.every(t => t.state !== 1), th: th.map(t => ({ moved: t.moved, up: +(t.h - t.ground).toFixed(2), tilt: t.tilt, state: t.state })) }; }, 40);
      await p.screenshot({ path: OUT + '/phys_wheelie_2.png' });
      check('wheelie: bins moved, came to rest on the ground', r && r.done && r.th.some(t => t.moved > 1) && r.th.every(t => t.up > -0.4 && t.up < 1.6), r);
    }
  }
  // ---------- 3. a person hit at speed ----------
  if (want('person')) {
    const s = await p.evaluate(() => { const g = __game, P = g.player; let best = null;
      for (let k = 0; k < 400 && !best; k++) { const r = g.W.roads[(k * 37) % g.W.roads.length]; if (!r.drivable || r.pts.length < 2) continue; const a = r.pts[0], b = r.pts[1], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 5) continue;
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), ex = a[0] + Math.cos(ang) * 4, ey = a[1] + Math.sin(ang) * 4; if (Math.hypot(ex - P.x, ey - P.y) > 600) continue; const ap = QA.approach(ex, ey, 20); if (ap) best = { ap, ex, ey }; }
      if (!best) return null; const n = g.npcs.find(n => n.g.userData.kind === 'q' && !n.friend && !n.police && !n.misNpc && n.state !== 'dead'); if (!n) return { noNpc: true };
      QA.s = best.ap; QA.n = n; QA.drive(best.ap, 15); n.x = best.ex; n.y = best.ey; n.state = 'idle'; n.timer = 99; n.path = null; n.at = null; n.g.visible = true; n.hp = 100; n.hitCd = 0; QA.n0 = { x: n.x, y: n.y };
      QA.cam(0, 0, best.ap.a + 1.0, 12, 0.3); return { kind: n.g.userData.kind, x: +n.x.toFixed(1), y: +n.y.toFixed(1) }; });
    check('person: a road stretch and a "q" character found', !!s && !s.noNpc, s);
    if (s && !s.noNpc) {
      await p.keyboard.down('KeyW');
      let hit = null, maxUp = 0, maxSp = 0;
      for (let i = 0; i < 60 && !hit; i++) { await wait(300); hit = await p.evaluate(() => { const n = QA.n, c = __game.myCar;
          // the person stands 8 m in front of the car; a car that got stuck (another car, a wall) starts the run again
          if (!n.rag && n.state !== 'dead' && n.state !== 'stun') { n.state = 'idle'; n.timer = 99; n.path = null; if (Math.abs(c.v) < 4 || !QA.placed) { QA.drive(QA.s, 15); n.x = c.x + Math.cos(c.heading) * 8; n.y = c.y + Math.sin(c.heading) * 8; QA.placed = true; } QA.n0 = { x: n.x, y: n.y }; } return n.rag ? { st: n.rag.st, state: n.state, hp: +n.hp.toFixed(0) } : (n.state === 'dead' || n.state === 'stun') ? { st: -1, state: n.state } : null; });
        if (process.env.DEBUG) console.log('  car', JSON.stringify(await p.evaluate(() => { const c = __game.myCar, n = QA.n; return { cx: +c.x.toFixed(1), cy: +c.y.toFixed(1), v: +c.v.toFixed(1), h: +c.heading.toFixed(2), nx: +n.x.toFixed(1), ny: +n.y.toFixed(1), st: n.state, cd: n.hitCd, z: n.zoff, vis: n.g.visible, pcar: __game.player.car === c }; }))); }
      await p.keyboard.up('KeyW');
      const noRag = await p.evaluate(() => PHYS.cfg.maxRagdolls === 0);
      if (noRag) check('person: low tier, no ragdolls: the game\'s own arc is used', !!hit && hit.st === -1, hit);
      else check('person: thrown as a ragdoll', !!hit && hit.st >= 0, hit);
      let shots = 0, last = null, bad = 0;
      for (let i = 0; i < 40; i++) { await wait(700);
        last = await p.evaluate(() => { const n = QA.n, g = __game, r = n.rag, u = n.g.userData, o = { state: n.state, st: r ? r.st : null, x: +n.x.toFixed(2), y: +n.y.toFixed(2), zoff: n.zoff, moved: +Math.hypot(n.x - QA.n0.x, n.y - QA.n0.y).toFixed(2) };
          const V = new g.THREE.Vector3(); let lo = 1e9, hi = -1e9, fin = true; n.g.updateMatrixWorld(true); u.inner.traverse(b => { if (b.isBone) { b.getWorldPosition(V); if (!isFinite(V.x + V.y + V.z)) fin = false; const d = V.y - g.H(V.x, -V.z); lo = Math.min(lo, d); hi = Math.max(hi, d); } });
          o.boneLow = +lo.toFixed(2); o.boneHigh = +hi.toFixed(2); o.finite = fin; if (r && r.st === 1) { let m = 0; for (const b of r.inst.bodies) { const v = b.GetLinearVelocity(); m = Math.max(m, Math.hypot(v.GetX(), v.GetY(), v.GetZ())); } o.speed = +m.toFixed(1); } return o; });
        if (!last.finite || last.boneLow < -0.6 || last.boneHigh > 12 || (last.speed || 0) > 45) bad++;
        maxUp = Math.max(maxUp, last.boneHigh); maxSp = Math.max(maxSp, last.speed || 0);
        if (shots < 3 && last.st === 1) { await p.screenshot({ path: OUT + '/phys_person_' + (++shots) + '.png' }); }
        if (last.st !== 1 && last.st !== 0 && i > 2) break; }
      await p.evaluate(() => QA.stop());
      await p.screenshot({ path: OUT + '/phys_person_rest.png' });
      check('person: never exploded, never under the ground (worst bone height, top speed)', bad === 0, { maxUp, maxSp, last });
      check('person: body moved with the ragdoll and the game state is consistent', last && last.moved > 1 && last.finite && (last.state === 'dead' && !noRag ? last.st === 3 && last.zoff === 0 && last.boneHigh < 1.2 : true), last);
      if (last && last.state === 'stun') { const up = await settle(() => { const n = QA.n; return { done: n.state !== 'stun' && !n.rag, state: n.state, rag: !!n.rag, zoff: n.zoff }; }, 14); check('person: stunned one got up and the ragdoll let go', up && up.done && up.zoff === 0, up); await p.screenshot({ path: OUT + '/phys_person_up.png' }); }
    }
  }
  // ---------- 4. PHYS.impulse and PHYS.debris ----------
  if (want('impulse')) {
    const s = await p.evaluate(() => { const g = __game, P = g.player; P.car = null; g.myCar.v = 0;
      // the place with the most light loose objects within 5 m of one of them
      const L = (QA.loose.bin || []).concat(QA.loose.bollard || []).filter(o => !o.dead && Math.hypot(o.cx - P.x, o.cy - P.y) < 900); let best = null, bn = 0;
      const every = [...QA.all()].filter(q => q.loose && !q.dead);
      for (const o of L.slice(0, 300)) { let n = 0; for (const q of every) if ( Math.hypot(q.cx - o.cx, q.cy - o.cy) < 5) n++; if (n > bn && g.spotFree(o.cx + 2.5, o.cy, 0.5)) { bn = n; best = o; } }
      if (!best) return null; QA.c = best; P.x = best.cx + 2.5; P.y = best.cy; P.z = g.H(P.x, P.y) + 0.14; QA.cam(0, 0, Math.PI, 8, 0.5); return { n: bn, x: best.cx, y: best.cy }; });
    check('impulse: a spot with loose objects', !!s, s);
    if (s) {
      await p.waitForFunction(() => PHYS._.streamReady(), null, { timeout: 60000 }); await wait(1500);
      const r0 = await p.evaluate(() => { const g = __game, T = g.THREE, c = QA.c, h = g.H(c.cx, c.cy); QA.deb = [];
        for (let k = 0; k < 8; k++) { const m = new T.Mesh(new T.BoxGeometry(0.3, 0.2, 0.4), new T.MeshLambertMaterial({ color: 0xcc5500 })); const d = PHYS.debris(m, { shape: 'box', size: [0.15, 0.1, 0.2], mass: 4, x: c.cx + 0.6 + (k % 4) * 0.4, y: c.cy + 1 + (k >> 2) * 0.5, z: h + 1 + k * 0.25, vx: 0, vy: 0, vz: 1, spin: [1, 2, 0], ttl: 40 }); if (d) QA.deb.push(d); }
        const ball = new T.Mesh(new T.SphereGeometry(0.2, 10, 8), new T.MeshLambertMaterial({ color: 0x2255cc })); const d2 = PHYS.debris(ball, { shape: 'sphere', size: 0.2, mass: 2, x: c.cx + 1, y: c.cy - 1, z: h + 2, ttl: 40 }); if (d2) QA.deb.push(d2);
        const ray = PHYS.raycast(c.cx + 1.5, c.cy + 3, h + 30, 0, 0, -1, 60);
        return { debris: QA.deb.length, ray: ray && { what: ray.what, z: +ray.z.toFixed(2), ground: +h.toFixed(2), nz: +ray.nz.toFixed(2) }, stats: PHYS.stats() }; });
      check('debris: nine bodies made, ray cast hits the ground', r0.debris === 9 && r0.ray && Math.abs(r0.ray.z - r0.ray.ground) < 1.2 && r0.ray.nz > 0.7, r0);
      await wait(6000);
      const r1 = await p.evaluate(() => { const g = __game, c = QA.c; QA.p0 = QA.deb.map(d => d.obj.position.clone());
        const rest = QA.deb.map(d => +(d.obj.position.y - g.H(d.obj.position.x, -d.obj.position.z)).toFixed(2)); const n = PHYS.impulse(c.cx + 0.8, c.cy + 0.3, g.H(c.cx, c.cy) + 0.2, 6, 500); return { rest, pushed: n, stats: PHYS.stats(), live: PHYS._.LIVE.map(th => th.kind + ':' + (th.e ? th.e.cls : '') + ':' + th.state) }; });
      if (process.env.DEBUG) console.log('  after impulse', JSON.stringify(r1));
      check('debris: fell and lies on the ground before the blast', r1.rest.every(h => h > -0.1 && h < 1.2), r1.rest);
      check('impulse: pushed bodies', r1.pushed >= 5, { pushed: r1.pushed, dynamic: r1.stats.dynamic });
      await wait(2500); await p.screenshot({ path: OUT + '/phys_blast_1.png' });
      await p.evaluate(() => { QA.mv = QA.deb.map((d, k) => d.alive ? +d.obj.position.distanceTo(QA.p0[k]).toFixed(1) : 0); });            // now: bodies that lie around are taken away after a while
      const r2 = await settle(() => { const g = __game; const mv = QA.mv || QA.deb.map((d, k) => d.alive ? +d.obj.position.distanceTo(QA.p0[k]).toFixed(1) : null).filter(v => v !== null); const hs = QA.deb.filter(d => d.alive).map(d => +(d.obj.position.y - g.H(d.obj.position.x, -d.obj.position.z)).toFixed(2));
        const live = PHYS._.LIVE.map(th => QA.thing(th)), away = PHYS._.AWAY.map(th => QA.thing(th)); const awake = PHYS.stats().awake + QA.deb.filter(d => d.alive && d.body.IsActive()).length;
        return { done: awake === 0, mv, hs, live: live.length, away: away.map(a => ({ moved: a.moved, up: +(a.h - a.ground).toFixed(2), state: a.state })), stats: PHYS.stats() }; }, 60);
      await p.screenshot({ path: OUT + '/phys_blast_2.png' });
      check('impulse: debris flew (more than 1 m) and everything came to rest', r2 && r2.done && r2.mv.filter(m => m > 1).length >= 5, r2 && { mv: r2.mv, done: r2.done });
      check('impulse: loose objects were woken and moved', r2 && r2.away.filter(a => a.moved > 0.3).length >= 1, r2 && r2.away);
      check('impulse: nothing under the ground or in the sky', r2 && r2.hs.every(h => h > -0.15 && h < 3) && r2.away.every(a => a.up > -0.5 && a.up < 3), r2 && { hs: r2.hs });
      // a bullet on debris
      await p.evaluate(() => { const g = __game, P = g.player, T = g.THREE; if (QA.deb.some(d => d.alive)) return; const m = new T.Mesh(new T.SphereGeometry(0.2, 10, 8), new T.MeshLambertMaterial({ color: 0x2255cc })), d = PHYS.debris(m, { shape: 'sphere', size: 0.2, mass: 2, x: P.x + 3, y: P.y, z: g.H(P.x + 3, P.y) + 0.5, ttl: 40 }); if (d) QA.deb.push(d); }); await wait(1500);
      const r3 = await p.evaluate(() => { const g = __game, P = g.player, near = d => Math.hypot(d.obj.position.x - P.x, -d.obj.position.z - P.y), d = QA.deb.filter(d => d.alive && near(d) < PHYS.cfg.rDyn - 2).sort((a, b) => near(a) - near(b))[0]; if (!d) return null; const q = d.obj.position, x = q.x - 3, y = -q.z, z = q.y; d.body.GetID();
        ENG.emit('shot', { who: g.player, w: g.WEAPONS[0], x, y, z, dx: 1, dy: 0, ex: q.x + 2, ey: -q.z, ez: q.y, hit: 'none', first: true }); QA.shotD = d; QA.shot0 = q.clone(); return { active: d.body.IsActive() }; });
      await wait(3000);
      const r4 = await p.evaluate(() => QA.shotD && QA.shotD.alive ? +QA.shotD.obj.position.distanceTo(QA.shot0).toFixed(2) : -1);
      check('shot: a bullet pushes a body on its way', r3 && r3.active && r4 > 0.05, { r3, moved: r4 });
    }
  }
  // ---------- 5. the game's 'explosion' event (a grenade: power 1) next to loose objects, with wreck-like debris ----------
  if (want('explosion')) {
    const s = await p.evaluate(() => { const g = __game, P = g.player; P.car = null; g.myCar.v = 0;
      const L = QA.all().filter(o => o.loose && !o.dead && !(o.loose._th && o.loose._th.state) && Math.hypot(o.cx - P.x, o.cy - P.y) < 900); let best = null, bn = 0;
      for (const o of L.slice(0, 400)) { if (QA.c && Math.hypot(o.cx - QA.c.cx, o.cy - QA.c.cy) < 25) continue; let n = 0; for (const q of L) if (Math.hypot(q.cx - o.cx, q.cy - o.cy) < 4) n++; if (n > bn && g.spotFree(o.cx + 6, o.cy, 0.5)) { bn = n; best = o; } }
      if (!best) return null; QA.e = best; P.x = best.cx + 6; P.y = best.cy; P.z = g.H(P.x, P.y) + 0.14; QA.cam(0, 0, Math.PI, 10, 0.45);
      QA.eObs = L.filter(q => Math.hypot(q.cx - best.cx, q.cy - best.cy) < 4); return { n: bn, x: +best.cx.toFixed(1), y: +best.cy.toFixed(1), cls: QA.eObs.map(o => o.loose.cls) }; });
    check('explosion: a spot with loose objects', !!s, s);
    if (s) {
      await p.waitForFunction(() => PHYS._.streamReady(), null, { timeout: 60000 }); await wait(1500);
      const r0 = await p.evaluate(() => { const g = __game, T = g.THREE, c = QA.e, h = g.H(c.cx, c.cy), x = c.cx + 0.5, y = c.cy + 0.5;
        ENG.emit('explosion', { x, y, z: h + 0.5, r: 6, power: 1, by: null });
        QA.ed = []; for (let i = 0; i < 6; i++) { const a = i * 1.05, sp = 4 + i, m = new T.Mesh(new T.BoxGeometry(0.6, 0.12, 0.4), new T.MeshLambertMaterial({ color: 0x222222 }));
          const d = PHYS.debris(m, { shape: 'box', size: [0.3, 0.06, 0.2], mass: 6, x: x + Math.cos(a), y: y + Math.sin(a), z: h + 1, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: 6, spin: [3, -4, 5], ttl: 40, friction: 0.7, restitution: 0.25 }); if (d) QA.ed.push(d); }
        return { woken: QA.eObs.filter(o => o.loose._th && o.loose._th.state === 1).length, debris: QA.ed.length, stats: PHYS.stats() }; });
      check('explosion: woke the loose objects around it and made debris', r0.woken >= Math.min(2, s.n) && r0.debris === 6, r0);
      await wait(2000); await p.screenshot({ path: OUT + '/phys_explosion_1.png' });
      const r1 = await settle(() => { const g = __game; const th = QA.eObs.map(o => o.loose._th).filter(Boolean).map(t => QA.thing(t));
        const dh = QA.ed.filter(d => d.alive).map(d => +(d.obj.position.y - g.H(d.obj.position.x, -d.obj.position.z)).toFixed(2));
        return { done: th.every(t => t.state !== 1) && QA.ed.every(d => !d.alive || !d.body.IsActive()), things: th.map(t => ({ moved: t.moved, up: +(t.h - t.ground).toFixed(2), state: t.state })), dh, stats: PHYS.stats() }; }, 60);
      await p.screenshot({ path: OUT + '/phys_explosion_2.png' });
      check('explosion: loose objects flew and came to rest on the ground', r1 && r1.done && r1.things.filter(t => t.moved > 0.5).length >= 1 && r1.things.every(t => t.up > -0.5 && t.up < 2.5), r1 && { done: r1.done, things: r1.things });
      check('explosion: debris on the ground, nothing under it or in the sky', r1 && r1.dh.every(h => h > -0.15 && h < 3), r1 && r1.dh);
    }
  }
  // ---------- 6. step time and the end state ----------
  const fin = await p.evaluate(() => { const g = __game; ENG.emit('inside', true); const a = PHYS.stats(); ENG.emit('inside', false); return { afterInside: a, FALLS: g.FALLS.length, npcRag: g.npcs.filter(n => n.rag).map(n => [n.state, n.rag.st]), status: ENG.status.phys }; });
  check('indoors: the physics world is emptied', fin.afterInside.statics === 0 && fin.afterInside.dynamic === 0 && fin.afterInside.kinematic === 0 && fin.afterInside.ragdolls === 0, fin.afterInside);
  check('end: module still ready, nothing fell through the terrain', fin.status === 'ready' && fin.afterInside.fellThrough === 0, { status: fin.status, fell: fin.afterInside.fellThrough, stepMsAvg: fin.afterInside.stepMsAvg, stepMsMax: fin.afterInside.stepMsMax });
  check('end: no page errors', errs.length === 0, errs.slice(0, 3));
  console.log(fails.length ? 'FAILED: ' + fails.join('; ') : 'ALL PASSED');
  await b.close(); process.exit(fails.length ? 1 : 0);
})();
