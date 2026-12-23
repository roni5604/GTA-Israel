// Cars and the player on foot: never inside a car (also between two cars), walking into a car from every side,
// mounting the bonnet, jumping to the roof, climbing to the roof from the side, stepping off, and a 2.2 m mesh fence.
// Usage: node tools/qa/car_climb.js [url] [screenshot folder]
const { chromium } = require('playwright');
(async () => {
  const url = process.argv[2] || 'http://localhost:8766', dir = process.argv[3];
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 960, height: 540 } }); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(url + '/?tier=low'); await p.waitForFunction(() => !document.getElementById('go').disabled, null, { timeout: 180000 });
  await p.evaluate(() => document.getElementById('go').click()); await p.waitForTimeout(4000);
  const ev = (f, a) => p.evaluate(f, a), wait = t => p.waitForTimeout(t * 4), shot = n => dir ? p.screenshot({ path: dir + '/car_' + n + '.png' }) : null, out = [];
  const line = (name, ok, info) => { out.push((ok ? 'PASS ' : 'FAIL ') + name + ' ' + JSON.stringify(info)); };
  await ev(() => { const g = __game; window.__in = () => { const P = g.player; let worst = 9; for (const c of g.cars) { if (!c.g.visible) continue; const o = g.carObb(c), dx = P.x - o.cx, dy = P.y - o.cy, lx = Math.abs(dx * o.ux + dy * o.uy) - o.hl, ly = Math.abs(-dx * o.uy + dy * o.ux) - o.hw; worst = Math.min(worst, Math.max(lx, ly)); } return +worst.toFixed(2); };            // distance from the player's centre to the nearest car body (negative = inside)
    window.__face = (x, y, h) => { const P = g.player; P.x = x; P.y = y; P.z = g.H(x, y) + 0.14; P.vz = 0; P.vx = P.vy = 0; P.heading = h; P.pk = null; g.cam.yaw = h; g.cam.free = 9999; }; });
  // until the climb or jump is over: the page may run in slow motion (software rendering), so wall-clock waits measure the middle of a climb
  const settled = () => ev(async () => { const P = __game.player, T = performance.now(); let z = P.z, same = 0, n = 0; while (performance.now() - T < 40000) { await new Promise(r => requestAnimationFrame(r)); n++; same = !P.pk && Math.abs(P.z - z) < 0.004 ? same + 1 : 0; z = P.z; if (n > 6 && same > 5) return; } });
  // 1. walk into the car from 8 sides
  let worst = 9;
  for (let k = 0; k < 8; k++) { await ev(k => { const g = __game, c = g.myCar, a = k * Math.PI / 4; __face(c.x + Math.cos(a) * 4.5, c.y + Math.sin(a) * 4.5, a + Math.PI); }, k); await p.keyboard.down('KeyW'); await wait(2600); const d = await ev(() => __in()); await p.keyboard.up('KeyW'); worst = Math.min(worst, d); }
  line('walk into the car from 8 sides, nearest distance to the body', worst > 0.3, { worst });
  // 2. between two cars that overlap, and dropped in the middle of a car
  const two = await ev(() => { const g = __game, c = g.myCar, o = g.carObb(c), c2 = g.makeCar(c.x - o.uy * 1.2, c.y + o.ux * 1.2, c.heading + 0.5, null, 'sedan', 0x224488); g.placeCar(c2); window.__c2 = c2; __face(c.x - o.uy * 0.6, c.y + o.ux * 0.6, 0); return true; });
  await wait(700); const d2 = await ev(() => __in()); await shot('two'); line('dropped where two cars overlap', d2 > 0.3, { d: d2 });
  await ev(() => { const c = __game.myCar; __face(c.x, c.y, 0); }); await wait(700); const d3 = await ev(() => __in()); line('dropped in the middle of a car', d3 > 0.3, { d: d3 });
  await ev(() => { const g = __game, c2 = window.__c2; c2.x += 400; c2.y += 400; g.placeCar(c2); c2.g.visible = false; });
  // 3. mount the bonnet from the front, then jump to the roof
  await ev(() => { const g = __game, c = g.myCar, o = g.carObb(c); __face(c.x + o.ux * (o.hl + 0.9), c.y + o.uy * (o.hl + 0.9), c.heading + Math.PI); }); await wait(600);
  await p.keyboard.press('Space', { delay: 120 }); await settled(); const m = await ev(() => { const g = __game, P = g.player; return { up: +(P.z - g.myCar.g.position.y).toFixed(2), d: __in() }; }); await shot('bonnet');
  line('mount the bonnet', m.up > 0.6 && m.up < 1.2 && m.d < 0, m);
  // a few steps, jump, and let go of W on landing: by what the player does and not by the clock, which runs differently on every machine
  await ev(() => { const P = __game.player; window.__x0 = [P.x, P.y]; }); await p.keyboard.down('KeyW'); await p.waitForFunction(() => Math.hypot(__game.player.x - __x0[0], __game.player.y - __x0[1]) > 0.25, null, { polling: 'raf', timeout: 20000 });
  await p.keyboard.press('Space'); await p.waitForFunction(() => __game.player.vz > 0 || __game.player.pk, null, { polling: 'raf', timeout: 5000 }).catch(() => {}); await p.waitForFunction(() => __game.player.airT === 0 && !__game.player.pk, null, { polling: 'raf', timeout: 20000 }).catch(() => {}); await p.keyboard.up('KeyW'); await settled();
  const r = await ev(() => { const g = __game, P = g.player; return { up: +(P.z - g.myCar.g.position.y).toFixed(2), d: __in(), H: g.VT(g.myCar.type).H }; }); await shot('roof');
  line('jump from the bonnet to the roof', r.up > r.H - 0.15 && r.d < 0, r);
  // 4. walk off the car: back on the ground and outside it
  await p.keyboard.down('KeyD'); await wait(2500); await p.keyboard.up('KeyD'); await wait(800);
  const off = await ev(() => { const g = __game, P = g.player; return { up: +(P.z - g.H(P.x, P.y)).toFixed(2), d: __in() }; }); line('walk off the roof to the ground', off.up < 0.3 && off.d > 0.3, off);
  // 5. climb to the roof from the side
  await ev(() => { const g = __game, c = g.myCar, o = g.carObb(c); __face(c.x - o.uy * (o.hw + 0.9), c.y + o.ux * (o.hw + 0.9), c.heading - Math.PI / 2); }); await wait(600);
  await p.keyboard.press('Space', { delay: 120 }); await settled(); const s = await ev(() => { const g = __game, P = g.player; return { up: +(P.z - g.myCar.g.position.y).toFixed(2), d: __in(), H: g.VT(g.myCar.type).H }; }); await shot('side');
  line('climb to the roof from the side', s.up > s.H - 0.15 && s.d < 0, s);
  // 6. the tallest fence (mesh, 2.2 m): climb over
  const f = await ev(() => { const g = __game, P = g.player; let best = null; for (const L of g.OBST.values()) for (const o of L) { if (o.dead || o.h < 2.1 || o.h > 2.3 || o.hl < 0.8 || o.hw > 0.3) continue; for (const sg of [1, -1]) { const nx = -o.uy * sg, ny = o.ux * sg, sx = o.cx + nx * (o.hw + 1), sy = o.cy + ny * (o.hw + 1), ex = o.cx - nx * (o.hw + 0.9), ey = o.cy - ny * (o.hw + 0.9), d = Math.hypot(o.cx - P.x, o.cy - P.y); if (Math.abs(g.F0(sx, sy) - o.base) < 0.06 && Math.abs(g.F0(ex, ey) - o.base) < 0.3 && g.spotFree(sx, sy, 0.5) && g.spotFree(ex, ey, 0.5) && (!best || d < best.d)) best = { o, d, sx, sy, nx, ny, h: Math.atan2(-ny, -nx) }; } } if (!best) return null; __face(best.sx, best.sy, best.h); window.__F = best; return { h: best.o.h }; });
  if (!f) line('2.2 m fence', true, { none: 'no such fence in this town' });
  else { await wait(600); await p.keyboard.press('Space', { delay: 120 }); await wait(200); await shot('fence'); await settled(); const e = await ev(() => { const g = __game, P = g.player, B = window.__F, o = B.o, side = (P.x - o.cx) * B.nx + (P.y - o.cy) * B.ny; return { crossed: side < 0, up: +(P.z - g.H(P.x, P.y)).toFixed(2) }; }); line('climb over a 2.2 m fence', e.crossed && e.up < 0.3, e); }
  console.log(out.join('\n')); console.log('page errors', errs.length, errs.slice(0, 3));
  await b.close();
})();
