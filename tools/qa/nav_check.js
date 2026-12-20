// nav_check.js: proves the navigation mesh (web/js/nav.js, Recast Navigation) in the real game, in both towns.
//
//   node tools/qa/nav_check.js [out folder] [towns, default "ky,am"] [instances per scenario, default 3]
//   QA_URL=http://localhost:8775 node tools/qa/nav_check.js /tmp/nav_out
//
// For every town the game is opened twice: with the module on, and with ?off=nav (people move in straight lines, as before).
// The first run looks for places for each scenario near the start point and saves them, the second run uses the same places:
//   house    a fighter on the far side of a building from the player
//   fence    a fighter on the other side of a fence or a hedge
//   yard     a fighter in the back yard of a fenced house, the player in the street in front of its gate
//   street   a fighter across a street (nothing in the way: both runs should take the same time)
//   flee     a frightened person standing at a house door with the player at the gate: how far does she get in 10 s
//   follow   a crew friend follows the player, who walks from the street through the gate and once around the house
//   crowd    five fighters start together: how close to each other do they end up standing
// The clock is fast-forwarded: frames run back to back without rendering, each one a normal game step of about 36 ms.
// Output: a table, nav_results.json, 2D plots of the mesh (nav_plot_*.png) and screenshots of the ?libdebug overlay (nav_overlay_*.png).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const BASE = process.env.QA_URL || 'http://localhost:8766';
const OUT = path.resolve(process.argv[2] || '.');
const TOWNS = (process.argv[3] || 'ky,am').split(',');
const PER = +(process.argv[4] || 3);
fs.mkdirSync(OUT, { recursive: true });

// ---------- code that runs inside the page ----------
function pageInit() {
  // a clock the test can fast-forward: virtual time = real time + an offset that grows by one step per frame while fast-forwarding
  const real = window.requestAnimationFrame.bind(window), ff = window.__ff = { on: false, step: 33.3, off: 0 };
  const ch = new MessageChannel(); let pending = null;
  ch.port1.onmessage = () => { const cb = pending; pending = null; if (cb) { ff.off += ff.step; cb(performance.now() + ff.off); } };
  window.requestAnimationFrame = cb => { if (ff.on) { pending = cb; ch.port2.postMessage(0); return 0; } return real(ts => cb(ts + ff.off)); };

  const QA = window.QA = { gt: 0, tick: null };
  QA.boot = () => { const g = window.__game; ENG.on('tick', dt => { QA.gt += dt; g.player.hp = 100; g.wanted = 0; if (QA.tick) QA.tick(dt); }); };
  // run the game fast until cond() is true or maxT game seconds have passed
  QA.run = (maxT, cond) => new Promise(res => {
    const t0 = QA.gt, prev = ENG.h.render; ENG.h.render = () => true; ff.on = true; let done = false;
    const fin = ok => { if (done) return; done = true; QA.tick = null; ff.on = false; if (prev) ENG.h.render = prev; else delete ENG.h.render; setTimeout(() => res({ t: +(QA.gt - t0).toFixed(2), ok }), 30); };
    QA.tick = () => { if (cond && cond(QA.gt - t0)) fin(true); else if (QA.gt - t0 >= maxT) fin(false); };
  });
  QA.navOn = () => !!(window.NAV && NAV.ready);
  QA.goto = async (x, y) => { const P = __game.player; P.x = x; P.y = y; if (P.car) P.car = null; await QA.run(1.5); if (QA.navOn()) await QA.run(25, () => { const s = NAV.stats(); return s.tiles > 0 && !s.queued; }); };
  QA.spare = k => { const g = __game, L = g.npcs.filter(n => !n.friend && !n.police && !n.misNpc && n.state === 'home' && !n.qa); return L.slice(0, k); };
  QA.put = (n, x, y, state) => { Object.assign(n, { x, y, state, timer: 999, cool: 1e9, path: null, at: null, hp: 100, vx: 0, vy: 0, vz: 0, zoff: 0, qa: true }); n.g.visible = true; };
  QA.park = n => { n.state = 'home'; n.g.visible = false; n.x = n.home.x; n.y = n.home.y; n.at = n.home; n.path = null; n.qa = false; n.timer = 0; };
  const L = (t, lf, ls) => [t.ox + t.fx * lf + t.sx * ls, t.oy + t.fy * lf + t.sy * ls];
  const onMesh = (q, r) => { const p = NAV.nearest(q[0], q[1], 2); return !!p && Math.hypot(p[0] - q[0], p[1] - q[1]) < (r || 0.35); };
  const straight = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  // ----- find places (module on) -----
  QA.findSites = async (per) => {
    const g = __game, P = g.player, sx = P.x, sy = P.y, S = { house: [], fence: [], yard: [], street: [], flee: [], follow: [], crowd: [] };
    const near = (x, y) => Math.hypot(x - sx, y - sy), R = 420;
    const lots = g.LOTS.filter(t => t.road && t.front >= 2.5 && near(t.ox, t.oy) < R).sort((a, b) => near(a.ox, a.oy) - near(b.ox, b.oy));
    for (const t of lots) {            // yard, flee and follow use the same kind of house
      if (S.yard.length >= per && S.flee.length >= per && S.follow.length >= per) break;
      const street = L(t, t.F + 3.2, t.ds), back = L(t, -(t.fh + t.back * 0.5), 0), door = [t.door.x + t.fx * 0.9, t.door.y + t.fy * 0.9], gateIn = L(t, t.F - 0.9, t.ds);
      await QA.goto(street[0], street[1]);
      if (!onMesh(street) || !onMesh(back, 0.6)) continue;
      const p = NAV.path(back[0], back[1], street[0], street[1]);
      if (S.yard.length < per && p && !p.partial && p.off < 0.5 && p.len > straight(back, street) * 1.25 && p.len < 90) S.yard.push({ id: t.b.id, player: street, npc: back, straight: +straight(back, street).toFixed(1), path: +p.len.toFixed(1) });
      if (S.flee.length < per && t.front >= 4 && onMesh(door, 0.6) && onMesh(gateIn, 0.6) && NAV.reachable(door[0], door[1], back[0], back[1])) S.flee.push({ id: t.b.id, player: gateIn, npc: door, d0: +straight(door, gateIn).toFixed(1) });
      if (S.follow.length < per) {            // street -> gate -> around the house -> gate -> street
        const m = 1.2, w = [street, gateIn, L(t, t.fh + m, -(t.sh + m)), L(t, -(t.fh + m), -(t.sh + m)), L(t, -(t.fh + m), t.sh + m), L(t, t.fh + m, t.sh + m), gateIn, street];
        let route = [], ok = true, len = 0;
        for (let k = 1; k < w.length && ok; k++) { const q = NAV.path(w[k - 1][0], w[k - 1][1], w[k][0], w[k][1]); if (!q || q.partial || q.off > 0.8) ok = false; else { len += q.len; route = route.concat(k > 1 ? q.slice(1) : q); } }
        if (ok && len < 160) S.follow.push({ id: t.b.id, route: route.map(q => [+q[0].toFixed(2), +q[1].toFixed(2)]), len: +len.toFixed(1) });
      }
    }
    // a building with no yard of its own
    const blds = g.W.buildings.filter(b => !b.lot && b.area > 60 && b.area < 1500 && b.obb && near(b.c[0], b.c[1]) < R).sort((a, b) => near(a.c[0], a.c[1]) - near(b.c[0], b.c[1]));
    for (const b of blds) {
      if (S.house.length >= per) break;
      const [ox, oy, ux, uy, hl, hw] = b.obb; let done = false;
      for (const [dx, dy, e] of [[ux, uy, hl], [-uy, ux, hw]]) {
        if (done) break; const a = [ox + dx * (e + 3), oy + dy * (e + 3)], c = [ox - dx * (e + 3), oy - dy * (e + 3)];
        await QA.goto(a[0], a[1]);
        if (!onMesh(a) || !onMesh(c) || g.clearLine(a[0], a[1], c[0], c[1])) continue;
        const p = NAV.path(c[0], c[1], a[0], a[1]); if (!p || p.partial || p.off > 0.5 || p.len > 110) continue;
        S.house.push({ id: b.id, player: a, npc: c, straight: +straight(a, c).toFixed(1), path: +p.len.toFixed(1) }); done = true;
      }
    }
    // a fence or a hedge: a long thin obstacle box
    const seen = new Set(), fences = [];
    for (const Lst of g.OBST.values()) for (const o of Lst) { if (seen.has(o)) continue; seen.add(o); if (!o.dead && o.hw <= 0.31 && o.hl >= 3.5 && o.h >= 0.9 && o.h < 10 && near(o.cx, o.cy) < 260) fences.push(o); }
    fences.sort((a, b) => near(a.cx, a.cy) - near(b.cx, b.cy));
    for (const o of fences) {
      if (S.fence.length >= per) break;
      if (S.fence.some(q => Math.hypot(q.player[0] - o.cx, q.player[1] - o.cy) < 25)) continue;
      const a = [o.cx - o.uy * 2.2, o.cy + o.ux * 2.2], c = [o.cx + o.uy * 2.2, o.cy - o.ux * 2.2];
      await QA.goto(a[0], a[1]);
      if (!onMesh(a) || !onMesh(c) || NAV.clear(c[0], c[1], a[0], a[1])) continue;
      const p = NAV.path(c[0], c[1], a[0], a[1]); if (!p || p.partial || p.off > 0.5 || p.len < 7 || p.len > 90) continue;
      S.fence.push({ player: a, npc: c, straight: 4.4, path: +p.len.toFixed(1), fenceLen: +(o.hl * 2).toFixed(1) });
    }
    // across a residential street, away from junctions
    const roads = g.W.roads.filter(r => r.drivable && r.kind === 'residential' && r.pts.length >= 2).map(r => { const k = (r.pts.length / 2) | 0, a = r.pts[Math.max(0, k - 1)], b = r.pts[k]; return { r, a, b, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; }).filter(q => near(q.m[0], q.m[1]) < R && straight(q.a, q.b) > 6).sort((p, q) => near(p.m[0], p.m[1]) - near(q.m[0], q.m[1]));
    for (const q of roads) {
      if (S.street.length >= per && S.crowd.length >= 1) break;
      const l = straight(q.a, q.b), nx = -(q.b[1] - q.a[1]) / l, ny = (q.b[0] - q.a[0]) / l, e = q.r.width / 2 + 2.2, a = [q.m[0] + nx * e, q.m[1] + ny * e], c = [q.m[0] - nx * e, q.m[1] - ny * e];
      await QA.goto(a[0], a[1]);
      if (!onMesh(a) || !onMesh(c) || !NAV.clear(c[0], c[1], a[0], a[1])) continue;
      if (S.street.length < per) S.street.push({ player: a, npc: c, straight: +straight(a, c).toFixed(1), path: +straight(a, c).toFixed(1) });
      if (S.crowd.length < 1) { const far = [q.m[0] + (q.b[0] - q.a[0]) / l * 16, q.m[1] + (q.b[1] - q.a[1]) / l * 16]; if (onMesh(far, 0.6) && NAV.clear(far[0], far[1], q.m[0], q.m[1])) S.crowd.push({ player: q.m, npc: far }); }
    }
    return S;
  };

  // ----- run the scenarios (module on or off) -----
  QA.chase = async (s) => {
    await QA.goto(s.player[0], s.player[1]);
    const g = __game, P = g.player, n = QA.spare(1)[0]; QA.put(n, s.npc[0], s.npc[1], 'fight');
    let best = 1e9, moved = 0, lx = n.x, ly = n.y;
    const r = await QA.run(45, () => { const d = Math.hypot(n.x - P.x, n.y - P.y); if (d < best) best = d; moved += Math.hypot(n.x - lx, n.y - ly); lx = n.x; ly = n.y; return d < 1.8; });
    QA.park(n); return { reached: r.ok, t: r.t, closest: +best.toFixed(1), walked: +moved.toFixed(1) };
  };
  QA.flee = async (s) => {
    await QA.goto(s.player[0], s.player[1]);
    const g = __game, P = g.player, n = QA.spare(1)[0]; QA.put(n, s.npc[0], s.npc[1], 'flee'); n.timer = 60;
    let moved = 0, lx = n.x, ly = n.y;
    await QA.run(10, () => { moved += Math.hypot(n.x - lx, n.y - ly); lx = n.x; ly = n.y; return false; });
    const d = Math.hypot(n.x - P.x, n.y - P.y); QA.park(n); return { d0: s.d0, dist: +d.toFixed(1), walked: +moved.toFixed(1) };
  };
  QA.follow = async (s) => {
    const g = __game, P = g.player, R = s.route; await QA.goto(R[0][0], R[0][1]);
    const f = g.npcs.find(n => n.friend); if (!f) return null;
    Object.assign(f, { state: 'wait', crew: true, slot: 0, angry: 0, hp: 160, x: R[0][0] - 1, y: R[0][1] - 1, away: false }); f.g.visible = true;
    let k = 1, sum = 0, cnt = 0, max = 0, farT = 0, jumps = 0, lx = f.x, ly = f.y; const V = 3.2;
    const r = await QA.run(s.len / V + 12, (t) => {
      const dt = 0.036;
      if (k < R.length) { let step = V * dt; while (k < R.length && step > 0) { const dx = R[k][0] - P.x, dy = R[k][1] - P.y, d = Math.hypot(dx, dy); if (d <= step) { P.x = R[k][0]; P.y = R[k][1]; step -= d; k++; } else { P.x += dx / d * step; P.y += dy / d * step; P.heading = Math.atan2(dy, dx); step = 0; } } }
      const d = Math.hypot(f.x - P.x, f.y - P.y); sum += d; cnt++; if (d > max) max = d; if (d > 8) farT += dt;
      if (Math.hypot(f.x - lx, f.y - ly) > 3) jumps++; lx = f.x; ly = f.y;
      return k >= R.length && t > s.len / V + 4;
    });
    const end = Math.hypot(f.x - P.x, f.y - P.y); f.crew = false; f.state = 'home';
    return { mean: +(sum / cnt).toFixed(1), max: +max.toFixed(1), farSec: +farT.toFixed(1), teleports: jumps, end: +end.toFixed(1), t: r.t };
  };
  QA.crowd = async (s) => {
    await QA.goto(s.player[0], s.player[1]);
    const g = __game, P = g.player, N = QA.spare(5); N.forEach((n, i) => QA.put(n, s.npc[0] + (i % 3) * 0.9 - 0.9, s.npc[1] + ((i / 3) | 0) * 0.9, 'fight'));
    const r = await QA.run(14, () => false);
    let minPair = 1e9, arrived = 0; for (let i = 0; i < N.length; i++) { if (Math.hypot(N[i].x - P.x, N[i].y - P.y) < 2.2) arrived++; for (let j = i + 1; j < N.length; j++) minPair = Math.min(minPair, Math.hypot(N[i].x - N[j].x, N[i].y - N[j].y)); }
    N.forEach(QA.park); return { arrived, minPair: +minPair.toFixed(2) };
  };

  // ----- pictures -----
  QA.plot = (cx, cy, span, extra) => {            // 2D plot: roads, mesh polygons per tile, buildings, obstacle boxes, gates, extra lines
    const g = __game, W = 1400, S = W / span, c = document.createElement('canvas'); c.width = c.height = W; const x = c.getContext('2d');
    const X = v => (v - cx + span / 2) * S, Y = v => W - (v - cy + span / 2) * S;
    x.fillStyle = '#20242b'; x.fillRect(0, 0, W, W);
    x.strokeStyle = '#343943'; x.lineCap = 'round'; for (const r of g.W.roads) { if (!r.drivable) continue; x.lineWidth = r.width * S; x.beginPath(); r.pts.forEach((q, i) => i ? x.lineTo(X(q[0]), Y(q[1])) : x.moveTo(X(q[0]), Y(q[1]))); x.stroke(); }
    if (window.NAV && NAV.debugPolys) for (const T of NAV.debugPolys()) { const hue = ((T.tx * 7 + T.ty * 13) % 10) * 36; x.fillStyle = 'hsla(' + hue + ',70%,55%,0.35)'; x.strokeStyle = 'hsla(' + hue + ',80%,70%,0.9)'; x.lineWidth = 1; for (const pl of T.polys) { x.beginPath(); for (let i = 0; i < pl.length; i += 2) i ? x.lineTo(X(pl[i]), Y(pl[i + 1])) : x.moveTo(X(pl[i]), Y(pl[i + 1])); x.closePath(); x.fill(); x.stroke(); } }
    x.fillStyle = '#8a8f99'; for (const b of g.W.buildings) { if (Math.abs(b.c[0] - cx) > span || Math.abs(b.c[1] - cy) > span) continue; x.beginPath(); b.poly.forEach((q, i) => i ? x.lineTo(X(q[0]), Y(q[1])) : x.moveTo(X(q[0]), Y(q[1]))); x.closePath(); x.fill(); }
    const seen = new Set(); for (const Lst of g.OBST.values()) for (const o of Lst) { if (seen.has(o)) continue; seen.add(o); if (Math.abs(o.cx - cx) > span / 2 + 3 || Math.abs(o.cy - cy) > span / 2 + 3) continue; x.fillStyle = o.dead ? '#555' : '#e04a3a'; x.beginPath(); [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => [o.cx + o.ux * o.hl * a - o.uy * o.hw * b, o.cy + o.uy * o.hl * a + o.ux * o.hw * b]).forEach((q, i) => i ? x.lineTo(X(q[0]), Y(q[1])) : x.moveTo(X(q[0]), Y(q[1]))); x.closePath(); x.fill(); }
    x.fillStyle = '#4af'; for (const t of g.LOTS) { if (t.road && !(t.front >= 1.2)) continue; const q = L(t, t.F, t.ds); x.beginPath(); x.arc(X(q[0]), Y(q[1]), Math.max(2, 0.25 * S), 0, 7); x.fill(); }
    for (const o of extra || []) { x.strokeStyle = o.col || '#fff'; x.lineWidth = o.w || 2.5; x.beginPath(); o.pts.forEach((q, i) => i ? x.lineTo(X(q[0]), Y(q[1])) : x.moveTo(X(q[0]), Y(q[1]))); x.stroke(); if (o.dot) { x.fillStyle = o.col; for (const q of [o.pts[0], o.pts[o.pts.length - 1]]) { x.beginPath(); x.arc(X(q[0]), Y(q[1]), 5, 0, 7); x.fill(); } } }
    return c.toDataURL('image/png');
  };
  QA.topView = (span) => {            // look straight down at the player with the overlay on (north is up)
    const g = __game, T3 = g.THREE, P = g.player, a = innerWidth / innerHeight, cam = new T3.OrthographicCamera(-span / 2 * a, span / 2 * a, span / 2, -span / 2, 1, 900);
    cam.position.set(P.x, g.H(P.x, P.y) + 300, -P.y); cam.up.set(0, 0, -1); cam.lookAt(P.x, 0, -P.y); cam.updateProjectionMatrix();
    const f = g.scene.fog; QA.fog = [f.near, f.far]; f.near = 1e5; f.far = 2e5; ENG.h.render = scene => { g.renderer.render(scene, cam); return true; };
    document.body.classList.add('qa-shot');
  };
  QA.normalView = () => { delete ENG.h.render; const f = __game.scene.fog; f.near = QA.fog[0]; f.far = QA.fog[1]; document.body.classList.remove('qa-shot'); };
}

// ---------- node side ----------
const med = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[(s.length - 1) >> 1] : null; };
async function open(browser, town, query, errs) {
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
  page.on('pageerror', e => errs.push(town + ' ' + query + ': ' + e.message + ' @ ' + String(e.stack || '').split('\n').slice(1, 3).join(' <- ').trim()));
  page.on('console', m => { if (m.type() === 'error' && !/GPU stall|Failed to load resource/.test(m.text())) errs.push(town + ' ' + query + ': CON ' + m.text().slice(0, 200)); });
  await page.addInitScript(pageInit);
  await page.addInitScript(() => { const st = document.createElement('style'); st.textContent = 'body.qa-shot > *:not(canvas){visibility:hidden!important}'; document.addEventListener('DOMContentLoaded', () => document.head.appendChild(st)); });
  await page.goto(BASE + '/index.html?town=' + town + query);
  await page.waitForFunction(() => window.__game, null, { timeout: 240000 });
  if (!/off=nav/.test(query)) await page.waitForFunction(() => window.NAV && NAV.ready, null, { timeout: 60000 });
  await page.evaluate(() => { document.getElementById('go').click(); QA.boot(); });
  await page.waitForTimeout(500);
  return page;
}
async function scenarios(page, S) {
  const R = {};
  for (const k of ['house', 'fence', 'yard', 'street']) { R[k] = []; for (const s of S[k]) R[k].push(await page.evaluate(s => QA.chase(s), s)); }
  R.flee = []; for (const s of S.flee) R.flee.push(await page.evaluate(s => QA.flee(s), s));
  R.follow = []; for (const s of S.follow) R.follow.push(await page.evaluate(s => QA.follow(s), s));
  R.crowd = []; for (const s of S.crowd) R.crowd.push(await page.evaluate(s => QA.crowd(s), s));
  return R;
}
const savePng = (file, url) => fs.writeFileSync(path.join(OUT, file), Buffer.from(url.split(',')[1], 'base64'));

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const errs = [], ALL = {};
  for (const town of TOWNS) {
    // --- module on: find the places, run, take pictures ---
    let t0 = Date.now(), page = await open(browser, town, '&libdebug', errs);
    const S = await page.evaluate(per => QA.findSites(per), PER);
    fs.writeFileSync(path.join(OUT, 'nav_sites_' + town + '.json'), JSON.stringify(S));
    console.log('[' + town + '] places:', Object.keys(S).map(k => k + ' ' + S[k].length).join(', '), '(' + ((Date.now() - t0) / 1000 | 0) + ' s)');
    const on = await scenarios(page, S);
    const stats = await page.evaluate(() => NAV.stats());
    // pictures: the yard scenario with its path, as a plot and through the in-game overlay
    const y = S.yard[0] || S.house[0];
    if (y) {
      await page.evaluate(s => QA.goto(s.player[0], s.player[1]), y);
      const plot = await page.evaluate(s => { const p = NAV.path(s.npc[0], s.npc[1], s.player[0], s.player[1]); return QA.plot((s.npc[0] + s.player[0]) / 2, (s.npc[1] + s.player[1]) / 2, 56, [{ pts: p || [s.npc, s.player], col: '#fff', w: 3, dot: true }]); }, y);
      savePng('nav_plot_' + town + '_yard.png', plot);
      savePng('nav_plot_' + town + '_wide.png', await page.evaluate(s => QA.plot(s.player[0], s.player[1], 150, []), y));
      // overlay screenshots: a fighter on its way out of the yard, seen from above and from the game camera
      await page.evaluate(async s => { const n = QA.spare(1)[0]; QA.put(n, s.npc[0], s.npc[1], 'fight'); window.__n = n; await QA.run(1.2); QA.topView(70); }, y);
      await page.waitForTimeout(2500); await page.screenshot({ path: path.join(OUT, 'nav_overlay_' + town + '_top.png') });
      await page.evaluate(() => { QA.normalView(); const g = __game; g.cam.yaw = Math.atan2(window.__n.y - g.player.y, window.__n.x - g.player.x); g.cam.pitch = 0.55; g.cam.free = 99999; });
      await page.waitForTimeout(3000); await page.screenshot({ path: path.join(OUT, 'nav_overlay_' + town + '_game.png') });
      await page.evaluate(() => QA.park(window.__n));
    }
    await page.close();
    // --- module off: the same places ---
    page = await open(browser, town, '&off=nav', errs);
    const off = await scenarios(page, S);
    await page.close();
    // --- phone settings: build numbers only ---
    page = await open(browser, town, '&tier=low', errs);
    await page.evaluate(() => QA.goto(__game.player.x, __game.player.y));
    const low = await page.evaluate(() => NAV.stats());
    await page.close();
    ALL[town] = { sites: S, on, off, stats, low };
    console.log('[' + town + '] done in ' + ((Date.now() - t0) / 1000 | 0) + ' s');
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, 'nav_results.json'), JSON.stringify(ALL, null, 1));

  // ---------- report ----------
  const rows = [];
  for (const town of TOWNS) {
    const A = ALL[town];
    for (const k of ['house', 'fence', 'yard', 'street']) {
      const a = A.on[k], b = A.off[k]; if (!a.length) { rows.push([town, k, '0 places', '', '', '']); continue; }
      const f = r => r.filter(q => q.reached).length + '/' + r.length, t = r => { const m = med(r.filter(q => q.reached).map(q => q.t)); return m == null ? '-' : m.toFixed(1) + ' s'; };
      rows.push([town, k + ' (path ' + med(A.sites[k].map(s => s.path)) + ' m, straight ' + med(A.sites[k].map(s => s.straight)) + ' m)', f(b), t(b), f(a), t(a)]);
    }
    if (A.on.flee.length) rows.push([town, 'flee: metres from the player after 10 s (start ' + med(A.sites.flee.map(s => s.d0)) + ' m)', '', A.off.flee.map(q => q.dist).join(' / '), '', A.on.flee.map(q => q.dist).join(' / ')]);
    if (A.on.follow.length) { const f = r => r.map(q => q ? 'mean ' + q.mean + ' max ' + q.max + ' far ' + q.farSec + ' s tp ' + q.teleports : '-').join(' ; '); rows.push([town, 'follow around the house (' + A.sites.follow.map(s => s.len).join(', ') + ' m)', '', f(A.off.follow), '', f(A.on.follow)]); }
    if (A.on.crowd.length) rows.push([town, 'crowd of 5: arrived, closest pair', '', A.off.crowd.map(q => q.arrived + ', ' + q.minPair + ' m').join(' ; '), '', A.on.crowd.map(q => q.arrived + ', ' + q.minPair + ' m').join(' ; ')]);
  }
  console.log('\n| town | scenario | reached, straight line | time | reached, nav | time |\n|---|---|---|---|---|---|');
  for (const r of rows) console.log('| ' + r.join(' | ') + ' |');
  for (const town of TOWNS) { const s = ALL[town].stats, l = ALL[town].low;
    console.log('\n[' + town + '] high: ' + s.tiles + ' tiles, ' + s.polys + ' polygons, ' + (s.tileBytes / 1024 | 0) + ' KB of tile data, ' + s.built + ' tiles built, ' + s.tileMsAvg + ' ms a tile (worst ' + s.tileMsMax + '), worst single step ' + Math.max(...Object.values(s.steps).map(q => q.max)) + ' ms, ' + s.queries + ' path searches of ' + (s.queryMsAvg * 1000 | 0) + ' us (worst ' + s.queryMsMax + ' ms), wasm heap ' + (s.wasmHeap >> 20) + ' MB');
    console.log('[' + town + '] low:  ' + l.tiles + ' tiles, ' + l.polys + ' polygons, ' + (l.tileBytes / 1024 | 0) + ' KB, ' + l.tileMsAvg + ' ms a tile (worst ' + l.tileMsMax + ')'); }
  console.log('\nERRS', JSON.stringify(errs.slice(0, 10)));
})();
