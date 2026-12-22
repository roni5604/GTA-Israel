// Steps and entrances: the player walks up the steps of landmark fronts instead of sinking into them, low parts block or carry,
// and a friend's house has one door that does not fight with the kit door. Screenshots when a folder is given.
// Usage: node tools/qa/steps_doors.js [url] [screenshot folder]
const { chromium } = require('playwright');
(async () => {
  const url = process.argv[2] || 'http://localhost:8766', dir = process.argv[3];
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 960, height: 540 } }); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(url + '/?tier=low'); await p.waitForFunction(() => window.__game && !document.getElementById('go').disabled, null, { timeout: 180000 });
  await p.evaluate(() => document.getElementById('go').click()); await p.waitForTimeout(4000);
  const ev = (f, a) => p.evaluate(f, a), wait = t => p.waitForTimeout(t * 4), shot = n => dir ? p.screenshot({ path: dir + '/sd_' + n + '.png' }) : null;
  // 1. every placed model: how many have low parts, and a static audit of each low cell (stood on at its height or pushed out)
  const audit = await ev(() => { const g = __game; let groups = 0, withLow = 0, cells = 0, steps = 0; const fronts = [];
    for (const E of g.MESHCOL) { groups++; g.meshFloor(E.x, E.y, 0, 0); const G = E.grid; if (!G) continue; withLow++; let st = 0; for (let k = 0; k < G.F.length; k++) if (G.F[k] > 0) { cells++; if (G.F[k] <= 0.4) st++; } steps += st;
      // a front with steps: cells 0.1..0.35 high next to cells of twice that height
      let best = null; for (let j = 0; j < G.nz; j++) for (let i = 0; i < G.nx; i++) { const h = G.F[j * G.nx + i]; if (h > 0.25 && h <= 0.4) { const lx = (G.x0 + (i + 0.5) * 0.25) * E.sx, lz = (G.z0 + (j + 0.5) * 0.25) * E.sz; if (!best || lz > best.lz) best = { lx, lz, h }; } }
      if (best && st > 40) fronts.push({ x: E.x, y: E.y, c: E.c, s: E.s, base: E.base, lx: best.lx, lz: best.lz, h: best.h, d: Math.hypot(E.x - g.player.x, E.y - g.player.y) }); }
    fronts.sort((a, b) => a.d - b.d); return { groups, withLow, cells, steps, fronts: fronts.slice(0, 3), nFronts: fronts.length }; });
  console.log('models placed', audit.groups, 'with low parts', audit.withLow, 'cells', audit.cells, 'step cells', audit.steps, 'fronts with steps', audit.nFronts);
  // 2. walk up real steps: start 3 m in front of the top step, walk at it, the feet must never be below the surface under them (reached = how high they got)
  let n = 0; for (const f of audit.fronts) { n++;
    await ev(f => { const g = __game, P = g.player, w = (lx, lz) => [f.x + lx * f.c + lz * f.s, f.y + lx * f.s - lz * f.c], a = w(f.lx, f.lz + 3), t = w(f.lx, f.lz); P.x = a[0]; P.y = a[1]; P.z = g.H(P.x, P.y) + 0.14; P.vz = 0; P.pk = null; P.heading = Math.atan2(t[1] - a[1], t[0] - a[0]); g.cam.yaw = P.heading; g.cam.free = 9999; window.__f = f; }, f);
    await wait(400); let sunk = 0, top = 0; await p.keyboard.down('KeyW'); for (let k = 0; k < 10; k++) { await wait(120); const s = await ev(() => { const g = __game, P = g.player; return { z: P.z, fl: g.meshFloor(P.x, P.y, P.z + 0.45, g.H(P.x, P.y) + 0.14), base: window.__f.base }; }); if (s.z < s.fl - 0.07) sunk++; top = Math.max(top, s.z - s.base); if (k === 5) await shot('steps' + n); } await p.keyboard.up('KeyW');
    console.log((sunk <= 1 ? 'PASS' : 'FAIL')            /* one frame of lag while the feet rise onto a step is allowed */ + ' steps ' + n + ' ' + JSON.stringify({ stepHeight: f.h, reached: +top.toFixed(2), framesBelowSurface: sunk })); }
  if (!audit.fronts.length) console.log('FAIL no front with steps found');
  // 3. friends' doors: the coloured leaf sits in front of the kit door, not through it
  const fr = await ev(() => { const g = __game, out = []; for (const f of g.FRIENDS || []) { if (!f.b) continue; out.push({ name: f.name, lot: !!f.b.lot, dx: f.dx, dy: f.dy, ox: f.ox, oy: f.oy }); } return out; });
  console.log('friends', fr.length, 'with a kit door', fr.filter(f => f.lot).length);
  if (fr[0]) { await ev(f => { const g = __game, P = g.player; P.x = f.dx + f.ox * 1.2 + f.oy * 0.9; P.y = f.dy + f.oy * 1.2 - f.ox * 0.9; P.z = g.H(P.x, P.y) + 0.14; P.heading = Math.atan2(-f.oy, -f.ox); g.cam.yaw = P.heading; g.cam.free = 9999; g.cam.pitch = 0.15; g.cam.dist = 3; }, fr[0]); await wait(900); await shot('door1'); await ev(() => { __game.cam.yaw += 0.5; }); await wait(500); await shot('door2'); }
  console.log('page errors', errs.length, errs.slice(0, 3)); await b.close();
})();
