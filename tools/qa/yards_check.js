// yards_check.js: houses and gardens make sense (js/yards.js).
//   node tools/qa/yards_check.js [url] [--town ky|am]     (about half a minute for one town)
// Every garden is different and unlike its neighbours; pools keep off houses, roads, garden doors and other plots, on nearly level decks; the way from
// the gate to the door is free; garages stand clear and their drives reach the street; the player wades into a pool and walks out of it again.
const { chromium } = require('playwright');
const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; }, URL0 = /^http/.test(process.argv[2] || '') ? process.argv[2] : 'http://localhost:8766/index.html', TOWN = arg('--town') || 'ky';
(async () => {
  let bad = 0; const ok = (c, t) => { console.log((c ? 'PASS ' : 'FAIL ') + TOWN + ': ' + t); if (!c) bad++; }, errs = [];
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }), p = await b.newPage({ viewport: { width: 320, height: 180 } });
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' || /kit piece failed/.test(m.text())) errs.push(m.text().slice(0, 200)); });
  try {
    await p.goto(URL0 + '?town=' + TOWN); await p.waitForFunction(() => window.__game, null, { timeout: 60000 });
    const r = await p.evaluate(() => {
      const g = __game, C = g.CTX, L = g.LOTS.filter(t => t.road), o = { n: L.length, themes: new Set(L.map(t => t.theme)).size, dup: YARDS.dup, same: 0, pools: YARDS.pools.length, poolHouse: 0, poolRoad: 0, poolOther: 0, poolDoor: 0, poolBuried: 0, poolHigh: 0, blocked: [], garages: 0, garageRoad: 0, noTheme: L.filter(t => !t.theme).length, tree: 0 };
      const at = (t, lf, ls) => [t.ox + t.fx * lf + t.sx * ls, t.oy + t.fy * lf + t.sy * ls], M = new Map(), key = (x, y) => Math.floor(x / 30) + ',' + Math.floor(y / 30);
      for (const t of L) { const k = key(t.ox, t.oy); if (!M.has(k)) M.set(k, []); M.get(k).push(t); }
      for (const t of L) { let s = 0; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const u of M.get(key(t.ox + i * 30, t.oy + j * 30)) || []) if (u !== t && u.theme === t.theme && t.theme !== 'pool' && Math.hypot(u.ox - t.ox, u.oy - t.oy) < 25) s = 1; o.same += s; }
      for (const q of YARDS.pools) { const D = q.D; let h = 0, rd = 0, ot = 0, bur = 0, hi = -1e9; for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) { const u = D[0] + (D[2] - D[0]) * i / 8, v = D[1] + (D[3] - D[1]) * j / 8, x = q.x + q.c * u - q.s * v, y = q.y + q.s * u + q.c * v; if (C.inBuilding(x, y)) h = 1; if (g.roadInfo(x, y).d < 0.3) rd = 1; const w = C.inYard(x, y, -0.4); if (w && w.i !== q.t) ot = 1; if (g.H(x, y) > q.z - 0.075) bur = 1; hi = Math.max(hi, q.z - g.H(x, y)); }
        o.poolHouse += h; o.poolRoad += rd; o.poolOther += ot; o.poolBuried += bur; if (hi > 1.2) o.poolHigh++; const t = g.LOTS[q.t]; if (t.gdoor != null) { const w = at(t, -t.fh - 0.6, t.gdoor); if (YARDS.poolAt(w[0], w[1])) o.poolDoor++; } }
      for (const w of g.W.trees) if (YARDS.poolAt(w.x, w.y)) o.tree++;
      o.inWater = 0; { const S = new Set(); for (const A of g.OBST.values()) for (const q of A) if (!S.has(q)) { S.add(q); if (!q.dead && YARDS.poolAt(q.cx, q.cy)) o.inWater++; } }
      for (const t of L) { if (t.front < 1.2 || t.porch != null && t.porch < 2) continue; for (let lf = t.F + 0.3; lf > t.door.t + 0.75; lf -= 0.3) { const w = at(t, lf, t.ds); if (!g.spotFree(w[0], w[1], 0.34)) { o.blocked.push(t.i); break; } } }
      for (const t of L) if (t.garage) { o.garages++; const w = at(t, t.drive.from + 1, t.drive.tc); if (g.roadInfo(w[0], w[1]).d < 0.5 || t.drive.from + t.drive.len < t.F) o.garageRoad++; }
      o.inRoad = __propReport.inRoad.length; return o; });
    console.log(JSON.stringify(Object.assign({}, r, { blocked: r.blocked.length })));
    ok(r.noTheme === 0 && r.themes === 12, r.n + ' gardens, 12 kinds'); ok(r.dup === 0, 'no garden is repeated'); ok(r.same <= r.n * 0.01, 'neighbours differ (' + r.same + ' alike)');
    ok(r.pools >= 20 && r.pools < r.n * 0.25, r.pools + ' pools'); ok(!r.poolHouse && !r.poolRoad && !r.poolOther && !r.poolDoor, 'pools keep off houses, roads, garden doors and other plots'); ok(!r.poolBuried && !r.poolHigh, 'pool decks lie above the ground, not high over it'); ok(!r.tree && !r.inWater, 'nothing grows or stands in the water (' + r.inWater + ')');
    ok(r.blocked.length <= r.n * 0.03, 'the way from gate to door is free (' + r.blocked.length + ' blocked: ' + r.blocked.slice(0, 6) + ')'); ok(!r.garageRoad, r.garages + ' garages with a drive to the street'); ok(!r.inRoad, 'nothing stands in a road');
    // a swim: stand on the deck, walk through the water and out on the other side
    await p.evaluate(() => { document.getElementById('go').click(); __game.quietNow(); }); await p.waitForTimeout(500);
    const s = await p.evaluate(async () => { const g = __game, P = g.player, q = YARDS.pools.filter(q => q.sh.n === 'long' || q.sh.n === 'rect').find(q => { const u = q.D[0] + 0.5; return g.spotFree(q.x + q.c * u, q.y + q.s * u, 0.45); }) || YARDS.pools[0], u0 = q.D[0] + 0.5;
      P.x = q.x + q.c * u0; P.y = q.y + q.s * u0; P.z = q.z; g.cam.yaw = Math.atan2(q.s, q.c); const out = { deck: +(g.F0(P.x, P.y) - q.z).toFixed(2), low: 9, end: null, in: 0 }, T = performance.now(); g.keys.KeyW = true;
      await new Promise(r => { const f = () => { const d = P.z - q.z; out.low = Math.min(out.low, d); if (YARDS.poolAt(P.x, P.y)) out.in = 1; let u = (P.x - q.x) * q.c + (P.y - q.y) * q.s; if (d < -1.05 && u < 0) { u = q.sh.l - 1; P.x = q.x + q.c * u; P.y = q.y + q.s * u; }            // software rendering is slow: skip the middle
        if ((out.in && !YARDS.poolAt(P.x, P.y)) || performance.now() - T > 40000) { g.keys.KeyW = false; out.end = +(P.z - q.z).toFixed(2); out.u = +u.toFixed(2); out.t = Math.round(performance.now() - T); r(); } else requestAnimationFrame(f); }; f(); }); out.low = +out.low.toFixed(2); return out; });
    console.log(JSON.stringify(s)); ok(Math.abs(s.deck) < 0.05, 'the deck carries the player'); ok(s.in && s.low < -0.9 && s.low > -1.4, 'the water is chest-deep (' + s.low + ' m)'); ok(s.in && s.t < 39900 && s.end > -0.45, 'and one can walk out of it');
  } catch (e) { ok(false, e.message.split('\n')[0]); }
  ok(!errs.length, 'no page errors ' + errs.slice(0, 3).join(' | ')); await b.close(); process.exit(bad ? 1 : 0);
})();
