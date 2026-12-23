// jumping out of a moving vehicle, and police that only know what somebody saw. node tools/qa/bail_police.js [url] [bail|police|police2] [screenshot dir]
const { chromium } = require('playwright'); const url = process.argv[2] || 'http://localhost:8766/index.html', only = process.argv[3] || '', dir = process.argv[4];
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }), p = await b.newPage({ viewport: { width: dir ? 640 : 320, height: dir ? 360 : 180 } }); let bad = 0; const errs = [];
  const ok = (c, t) => { console.log((c ? 'PASS ' : 'FAIL ') + t); if (!c) bad++; }; p.on('pageerror', e => errs.push(e.stack.slice(0, 300)));
  await p.goto(url + '?town=ky&tier=low'); await p.waitForFunction(() => window.__game, null, { timeout: 50000 }); await p.evaluate(() => document.getElementById('go').click()); await p.waitForTimeout(1200);
  await p.evaluate(() => {
    const g = __game, P = g.player; let best = null; for (const r of g.W.roads) if (r.drivable) for (let k = 1; k < r.pts.length; k++) { const a = r.pts[k - 1], c = r.pts[k], l = Math.hypot(c[0] - a[0], c[1] - a[1]); if (!best || l > best.l) best = { l, a, c }; }
    window.S = best; S.h = Math.atan2(best.c[1] - best.a[1], best.c[0] - best.a[0]); g.cam.free = 1e9;
    window.frames = (n, f) => new Promise(res => { const out = []; let k = 0; const fn = ENG.on('frame', () => { out.push(f ? f() : 0); if (++k >= n) { ENG.off('frame', fn); res(out); } }); });
    window.empty = () => { for (const n of g.npcs) { n.state = 'home'; n.g.visible = false; n.path = null; n.plan = [[0, n.home]]; n.at = n.home; n.patrol = false; n.hp = 140; } for (const c of g.cars) if (c.type === 'police' && c.ai) c.g.visible = false; g.wanted = 0; g.HEAT.call = null; g.HEAT.sus = 0; g.HEAT.warnT = 0; P.hp = 100; };
    window.put = (n, d, look) => { const x = P.x + Math.cos(S.h) * d, y = P.y + Math.sin(S.h) * d, nd = g.nearestNode(g.WALK, x, y), at = { x, y, node: nd }; Object.assign(n, { x, y, at, plan: [[0, at]], state: 'idle', timer: 99, idleGo: false, path: null, hp: 100, heading: look === false ? S.h : S.h + Math.PI, loot: null, zoff: 0, vx: 0, vy: 0, vz: 0 }); n.g.visible = true; return n; };
    window.civil = k => g.npcs.filter(n => n.type === 'civil' && !n.friend && !n.police && !n.misNpc)[k];
  });
  if (!only || only === 'bail') {
    for (const [v, type] of [[14, 'sedan'], [26, 'sedan'], [12, 'scooter']]) {
      const r = await p.evaluate(async ([v, type]) => { const g = __game, P = g.player, c = g.myCar; empty(); g.setVehicle(c, type, 0x3366aa); c.x = S.a[0] + Math.cos(S.h) * 12; c.y = S.a[1] + Math.sin(S.h) * 12; c.heading = c.mv = S.h; c.v = v; c.auto = false; P.car = c; P.hp = 100; g.cam.yaw = S.h + 0.6; await frames(3); const x0 = P.x, y0 = P.y, cx = c.x, cy = c.y; g.use(); const st = !!P.tumble; window.__b = { x0, y0, cx, cy, st }; return st; }, [v, type]);
      if (dir && v === 14) for (let k = 0; k < 5; k++) { await p.evaluate(() => frames(5)); await p.screenshot({ path: dir + '/bail_' + k + '.png' }); }
      const e = await p.evaluate(async () => { const g = __game, P = g.player, c = g.myCar, B = __b; let n = 0; while (P.tumble && n++ < 30) await frames(5); await frames(8); return { far: Math.hypot(P.x - B.x0, P.y - B.y0), hp: P.hp, dead: P.dead, up: P.g.rotation.x === 0 && Math.abs(P.g.rotation.z) < 0.05, free: g.spotFree(P.x, P.y, 0.4), tum: !!P.tumble, car: Math.hypot(c.x - B.cx, c.y - B.cy), onFoot: !P.car, z: P.z - g.H(P.x, P.y) }; });
      console.log(type, v, JSON.stringify(e)); ok(r && e.onFoot && !e.tum && e.up && e.free, type + ' at ' + v + ' m/s: thrown out, rolls, stands up in a free spot'); ok(e.far > 3 && e.far < 25 && e.hp < 100 && e.hp > 30, 'rolled ' + e.far.toFixed(1) + ' m, health ' + e.hp.toFixed(0)); ok(e.car > e.far + 3, 'the vehicle rolled on ' + e.car.toFixed(0) + ' m');
    }
    const slow = await p.evaluate(async () => { const g = __game, P = g.player, c = g.myCar; g.setVehicle(c, 'sedan', 0x3366aa); c.coast = false; c.v = 2; P.car = c; g.use(); return !P.tumble && !!P.jack; }); ok(slow, 'slow vehicle: the normal exit'); await p.evaluate(async () => { for (let k = 0; k < 12 && __game.player.jack; k++) await frames(5); });
  }
  if (only !== 'bail') {
    await p.evaluate(() => { const g = __game, P = g.player; P.car = null; P.jack = null; P.x = (S.a[0] + S.c[0]) / 2; P.y = (S.a[1] + S.c[1]) / 2; P.z = g.H(P.x, P.y) + 0.14; g.quietNow(); });
    const run = (name, f) => p.evaluate(f).then(r => { console.log(name, JSON.stringify(r)); return r; });
    let r; if (only !== 'police2') {
    r = await run('nobody', async () => { empty(); __game.hurt(put(civil(0), 2), 500, 0, 0); await frames(30); return { w: __game.wanted, call: !!__game.HEAT.call }; }); ok(r.w === 0 && !r.call, 'a killing nobody saw: no stars');
    r = await run('back turned', async () => { empty(); put(civil(1), 25, false); __game.hurt(put(civil(0), 2), 500, 0, 0); await frames(3); return { w: __game.wanted, call: !!__game.HEAT.call }; }); ok(r.w === 0 && !r.call, 'a resident with the back turned 25 m away saw nothing');
    r = await run('witness', async () => { const g = __game; empty(); put(civil(1), 14); g.hurt(put(civil(0), 2), 500, 0, 0); const a = { w: g.wanted, call: !!g.HEAT.call }; g.HEAT.call && (g.HEAT.call.t = 0.1); await frames(6); a.w2 = g.wanted; for (let k = 0; k < 40 && !g.cops.some(c => c.g.visible && !c.patrol); k++) await frames(5); a.cops = g.cops.filter(c => c.g.visible).length; await frames(40); a.hp = g.player.hp; a.w3 = g.wanted; return a; }); ok(r.w === 0 && r.call && r.w2 === 1, 'a witness: no stars at first, one after the call'); ok(r.cops > 0 && r.hp === 100 && r.w3 <= 1, 'officers come to look and do not shoot');
    r = await run('silenced', async () => { const g = __game; empty(); const w = put(civil(1), 14); g.hurt(put(civil(0), 2), 500, 0, 0); w.state = 'dead'; await frames(4); return { w: g.wanted, call: !!g.HEAT.call }; }); ok(r.w === 0 && !r.call, 'no witness left: no call');
    r = await run('officer, small', async () => { const g = __game; empty(); put(g.cops[0], 10); g.crime(0.25); const a = g.wanted; g.crime(0.25); const b = g.wanted; g.HEAT.warnT = 0; g.crime(0.25); return { a, b, c: g.wanted }; }); ok(r.a === 1 && r.b === 1 && r.c > 1, 'an officer warns first and gives chase when it goes on');
    r = await run('officer, killing', async () => { const g = __game; empty(); put(g.cops[0], 10); g.hurt(put(civil(0), 2), 500, 0, 0); return g.wanted; }); ok(r === 2, 'a killing in front of an officer: chase at once');
    } if (only !== 'police') {
    r = await run('go on', async () => { const g = __game; empty(); for (let k = 0; k < 2; k++) { put(civil(3), 14); g.hurt(put(civil(k), 2), 500, 0, 0); if (g.HEAT.call) g.HEAT.call.t = 0.05; await frames(4); } return g.wanted; }); ok(r === 2, 'a second reported killing adds a star');
    r = await run('fade', async () => { const g = __game; empty(); g.wanted = 1; g.HEAT.lose = 25.8; await frames(12); return g.wanted; }); ok(r === 0, 'one star goes away by itself');
    r = await run('patrol', async () => { const g = __game; empty(); g.player.x = g.HOMEB.lot.door.x + g.HOMEB.lot.fx * 5; g.player.y = g.HOMEB.lot.door.y + g.HOMEB.lot.fy * 5; let T = 0; const tk = ENG.on('tick', dt => { T += dt; }); while (T < 60 && !g.cops.some(c => c.patrol)) await frames(10); ENG.off('tick', tk); return { n: g.cops.filter(c => c.patrol && c.g.visible).length, w: g.wanted }; }); ok(r.n > 0 && r.w === 0, 'an officer walks a beat while nothing is wrong'); }
  }
  ok(!errs.length, 'no page errors ' + errs.slice(0, 2).join(' | ')); await b.close(); process.exit(bad ? 1 : 0);
})();
