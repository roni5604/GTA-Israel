/* town_places.js - the real places and businesses of Kochav Yair - Tzur Yigal, placed with the landmarks kit.
   Contract: docs/town_modules.md. window.TOWNPLACES = { plan(ctx0), build(ctx), log }.
   Positions come from OpenStreetMap: place nodes (W.places), building footprints, parking areas and service roads.
   - A storefront is mounted on the wall of the real building that is nearest to the shop's node and looks at the car park;
     shops that share a wall share its length. Fronts stand at the ground of their own stretch of wall (a small paved
     plinth hides the gap on the downhill end).
   - Big flat groups (fuel stations, the gate, the pool) lie on a plane fitted to the ground under them (a tilt of at
     most a few percent, which nobody sees) or flat on the highest ground, with a concrete skirt below.
   - log: one line per placed thing { kind, name, x, y, rot, w, d } for QA. */
(function () {
  'use strict';
  const PI = Math.PI, hyp = Math.hypot, TP = { log: [], plan, build };
  const HIDE = {};            // ids of OSM buildings a kit landmark replaces: none (the only canopy footprint is in W.roofs, which the game never draws)
  function plan(c) { if (!c.KY) return; for (const b of c.W.buildings) if (HIDE[b.id]) b.skip = true; }

  function build(ctx) {
    if (!ctx.KY || !ctx.LANDMARKS) return;
    const W = ctx.W, H = ctx.H, T = ctx.THREE, L = ctx.LANDMARKS, clamp = ctx.clamp, tw = ctx.toWorld, log = TP.log;
    const BLD = new Map(), EC = new Map(); for (const b of W.buildings) if (b.kind !== 'house') BLD.set(b.id, b);
    const road = id => W.roads.find(r => r.id === id), place = (n, k) => ctx.place(n, k);
    const note = (kind, name, x, y, rot, g) => { const s = g && g.userData && g.userData.size; log.push({ kind, name, x: +x.toFixed(1), y: +y.toFixed(1), rot: +(rot || 0).toFixed(3), w: s ? s.w : 1, d: s ? s.d : 1 }); };
    const lin = hex => new T.Color(hex).convertSRGBToLinear();
    const label = (name, x, y) => ctx.labels.push([name, x, y]), spot = (x, y, label) => ctx.spots.push({ x, y, label });
    const shop = (type, name, x, y, brand) => ctx.shops.push({ type, name, x, y, brand });
    const KEEP = [];            // footprints of pads, plazas and fronts: [x, y, ux, uy, hl, hw] (no trees, no parked cars inside)
    const inKeep = (x, y, m) => KEEP.some(k => Math.abs((x - k[0]) * k[2] + (y - k[1]) * k[3]) < k[4] + (m || 0) && Math.abs(-(x - k[0]) * k[3] + (y - k[1]) * k[2]) < k[5] + (m || 0));
    const keepRect = (x, y, rot, lx0, lx1, lz0, lz1) => { const c = tw(x, y, rot, (lx0 + lx1) / 2, (lz0 + lz1) / 2); KEEP.push([c[0], c[1], Math.cos(rot), Math.sin(rot), (lx1 - lx0) / 2, (lz1 - lz0) / 2]); };

    // ---------- ground paint: one callback for all shapes ----------
    const paints = [];
    const paint = (pts, fn) => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const p of pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); } paints.push({ x0: x0 - 1, y0: y0 - 1, x1: x1 + 1, y1: y1 + 1, fn }); };
    const fill = (pts, col, edge) => paint(pts, (g, X, Y, k, poly) => { poly(pts); g.fillStyle = col; g.fill(); if (edge) { g.lineWidth = Math.max(1.5, 0.35 * k); g.strokeStyle = edge; g.stroke(); } });
    const rectPts = (x, y, rot, lx0, lx1, lz0, lz1) => [tw(x, y, rot, lx0, lz0), tw(x, y, rot, lx1, lz0), tw(x, y, rot, lx1, lz1), tw(x, y, rot, lx0, lz1)];
    ctx.groundPaint.push((g, X, Y, k, box, poly) => { for (const p of paints) if (p.x1 > box.x0 && p.x0 < box.x1 && p.y1 > box.y0 && p.y0 < box.y1) p.fn(g, X, Y, k, poly); });
    const ASPH = '#4b4c50', PAVE = '#cbbda4', PAVE2 = '#b78c6f', CONC = '#b9b5aa';

    // ---------- walls of a building ----------
    function edges(b) {
      let E = EC.get(b); if (E) return E; const P = b.poly, n = P.length; let A = 0;
      for (let k = 0; k < n; k++) { const a = P[k], c = P[(k + 1) % n]; A += a[0] * c[1] - c[0] * a[1]; }
      const sg = A > 0 ? 1 : -1;
      E = P.map((a, k) => { const c = P[(k + 1) % n], len = hyp(c[0] - a[0], c[1] - a[1]) || 1e-6, dx = (c[0] - a[0]) / len, dy = (c[1] - a[1]) / len; return { b, ax: a[0], ay: a[1], len, dx, dy, nx: dy * sg, ny: -dx * sg, mx: (a[0] + c[0]) / 2, my: (a[1] + c[1]) / 2 }; });
      EC.set(b, E); return E;
    }
    const along = (e, x, y) => (x - e.ax) * e.dx + (y - e.ay) * e.dy;
    // the wall nearest to a point; face = [x, y]: only walls that look toward that point
    function wallAt(b, px, py, face, min) {
      let best = null, bs = 1e9;
      for (const e of edges(b)) {
        if (e.len < (min || 4) || (face && (face[0] - e.mx) * e.nx + (face[1] - e.my) * e.ny <= 0)) continue;
        const t = clamp(along(e, px, py), 0, e.len), d = hyp(px - e.ax - e.dx * t, py - e.ay - e.dy * t); if (d < bs) { bs = d; best = e; }
      }
      return best;
    }
    // the wall that looks at the nearest street
    function streetWall(b, min) {
      let best = null, bs = 1e9;
      for (const e of edges(b)) {
        if (e.len < min || ctx.inBuilding(e.mx + e.nx * 3, e.my + e.ny * 3)) continue;
        const q = ctx.roadNear(e.mx + e.nx * 1.5, e.my + e.ny * 1.5); if (!q.r) continue;
        const vx = q.qx - e.mx, vy = q.qy - e.my, f = (vx * e.nx + vy * e.ny) / (hyp(vx, vy) || 1); if (f < 0.3) continue;
        const s = q.d + (1 - f) * 25 - Math.min(e.len, 14) * 0.4; if (s < bs) { bs = s; best = e; }
      }
      return best;
    }
    // ground along a wall front of width w: lo, hi, and the base height (k = 0 lowest .. 1 highest point)
    function baseH(x, y, e, w, k) {
      let lo = 1e9, hi = -1e9; for (let i = -3; i <= 3; i++) for (const o of [0.3, 1.3]) { const h = H(x + e.dx * w * i / 6 + e.nx * o, y + e.dy * w * i / 6 + e.ny * o); lo = Math.min(lo, h); hi = Math.max(hi, h); }
      return { lo, hi, h: lo + (hi - lo) * k + 0.12 };
    }
    // a paved plinth under a front whose downhill end would hang in the air (one instanced box for all of them)
    const plinthPool = ctx.kitPool('tp_plinth', () => ctx.mergeParts([[new T.BoxGeometry(1, 1, 1), [1, 1, 1], new T.Matrix4().makeTranslation(0, -0.5, 0.5)]]), null, 240, { shadow: false, receive: true });
    const C_PAVE = lin(0xc9bda6), C_CONC = lin(0xa9a59b), C_DARK = lin(0x3a3b3f);
    const plinth = (x, y, rot, w, d, top, depth, col) => { if (plinthPool) plinthPool.addAt(x, y, top, rot, w, depth, d, col || C_PAVE); };
    const dropSlots = (x, y, rot, lx0, lx1, lz0, lz1) => { const c = Math.cos(rot), s = Math.sin(rot), P = ctx.PSLOTS; for (let i = P.length - 1; i >= 0; i--) { const dx = P[i].x - x, dy = P[i].y - y, lx = dx * c + dy * s, lz = dx * s - dy * c; if (lx > lx0 && lx < lx1 && lz > lz0 && lz < lz1) P.splice(i, 1); } };
    // put a wall piece on wall e at distance t along it
    function mount(g, e, t, o) {
      o = o || {}; const sz = g.userData.size || { w: o.w || 2, d: 0.2 }, out = o.out == null ? 0.03 : o.out, x = e.ax + e.dx * t + e.nx * out, y = e.ay + e.dy * t + e.ny * out, rot = ctx.faceRot(e.nx, e.ny);
      const bh = baseH(x, y, e, sz.w, o.k == null ? 0.72 : o.k), h = o.h != null ? o.h : bh.h;
      ctx.placeGroup(g, x, y, rot, { h, range: o.range || 300 });
      if (o.h == null && !o.bare) { if (h - bh.lo > 0.16) plinth(x - e.nx * 0.2, y - e.ny * 0.2, rot, sz.w + 0.3, (o.pd || 2.2) + 0.2, h - 0.012, h - bh.lo + 0.45, o.pc); dropSlots(x, y, rot, -sz.w / 2 - 0.8, sz.w / 2 + 0.8, -1, 5.4); keepRect(x, y, rot, -sz.w / 2, sz.w / 2, 0, 3.2); }
      return { x, y, rot, h, e, w: sz.w };
    }
    const doorOf = (g, m, far) => { const d = g.userData.door || { x: 0, z: 1 }; return tw(m.x, m.y, m.rot, d.x, d.z + (far == null ? 0.9 : far)); };
    // storefronts on one wall, each at its OSM node, sharing the wall between them
    function fronts(e, items, o) {
      o = o || {}; for (const it of items) it.t = clamp(along(e, it.at[0], it.at[1]), 0, e.len); items.sort((p, q) => p.t - q.t);
      items.forEach((it, i) => {
        const lo = i ? (items[i - 1].t + it.t) / 2 : (o.from || 0.4), hi = i < items.length - 1 ? (it.t + items[i + 1].t) / 2 : e.len - (o.to || 0.4);
        const w = Math.floor(Math.min(it.w || 12, hi - lo - 0.3) * 2) / 2, c = clamp(it.t, lo + w / 2 + 0.15, hi - w / 2 - 0.15);
        const g = L.storefront(it.key, w, it.hgt || 4, it.seed || 0), m = mount(g, e, c), d = doorOf(g, m);
        it.m = m; it.door = d; note('storefront', it.name, m.x, m.y, m.rot, g);
        if (it.shop) shop(it.shop, it.name, d[0], d[1], typeof it.key === 'string' ? it.key : it.brand); else label(it.name, d[0], d[1]);
      });
      return items;
    }
    const wallSign = (e, t, spec, w, hgt, yTop, name) => { const g = L.sign(spec, w, hgt), b = e.b; mount(g, e, t, { out: 0.1, h: b.ground + (yTop == null ? b.height - 0.5 : yTop) - hgt / 2, w, range: 420 }); note('sign', name, e.ax + e.dx * t, e.ay + e.dy * t, 0, null); return g; };
    const paveWall = (e, d, from, to, col) => { const a = from == null ? 0 : from, b = to == null ? e.len : to, P = [[e.ax + e.dx * a, e.ay + e.dy * a], [e.ax + e.dx * b, e.ay + e.dy * b], [e.ax + e.dx * b + e.nx * d, e.ay + e.dy * b + e.ny * d], [e.ax + e.dx * a + e.nx * d, e.ay + e.dy * a + e.ny * d]]; fill(P, col || PAVE, PAVE2); };

    // ---------- flat pads ----------
    const skirtMats = new Map(), skirtMat = hex => { let m = skirtMats.get(hex); if (!m) skirtMats.set(hex, m = new T.MeshLambertMaterial({ color: hex })); return m; };
    // o.tilt: largest slope of the fitted plane (0 = level on the highest ground); o.keep(lx, lz): the points that must not be buried;
    // o.sx: stretch along local X; o.dh: height above the ground; o.skirt: colour of the base below (false = none)
    function pad(g, x, y, rot, o) {
      o = o || {}; const sz = g.userData.size, sx = o.sx || 1, hw = sz.w * sx / 2, hd = sz.d / 2, S = []; let a = 0, b = 0, c = 0, sxx = 0, szz = 0;
      for (let i = -5; i <= 5; i++) for (let j = -4; j <= 4; j++) { const lx = hw * i / 5, lz = hd * j / 4, q = tw(x, y, rot, lx, lz), h = H(q[0], q[1]); S.push([lx, lz, h]); c += h / 99; sxx += lx * lx; szz += lz * lz; a += lx * h; b += lz * h; }
      if (o.tilt) { a = clamp(a / sxx, -o.tilt, o.tilt); b = clamp(b / szz, -o.tilt, o.tilt); } else a = b = 0;
      let lift = -1e9, low = 0; for (const s of S) if (!o.keep || o.keep(s[0], s[1])) lift = Math.max(lift, s[2] - a * s[0] - b * s[1] - c);
      const h0 = c + lift + (o.dh == null ? 0.14 : o.dh); for (const s of S) low = Math.max(low, a * s[0] + b * s[1] + h0 - s[2]);
      ctx.placeGroup(g, x, y, rot, { h: h0, range: o.range || 520, noObs: o.noObs });
      if (sx !== 1) g.scale.x = sx;
      if (a || b) g.quaternion.multiply(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(-a, 1, -b).normalize()));
      if (low > 0.1 && o.skirt !== false) { const m = new T.Mesh(new T.BoxGeometry(sz.w + 0.04, low + 0.7, sz.d + 0.04), skirtMat(o.skirt || 0x9a968c)); m.position.y = -(low + 0.7) / 2 - 0.006; m.name = 'skirt'; m.receiveShadow = true; g.add(m); }
      g.updateMatrixWorld(true); keepRect(x, y, rot, -hw, hw, -hd, hd); dropSlots(x, y, rot, -hw - 1, hw + 1, -hd - 1, hd + 1);
      return { x, y, rot, h: h0, a, b, low };
    }

    // ---------- parking rows: nose-in bays beside a service road ----------
    const retail = W.areas.find(a => a.kind === 'retail' && ctx.pointInPoly(-770, 690, a.poly)), carFill = ctx.TOUCH ? 0.4 : 0.62;
    const slotNear = (x, y, r) => ctx.PSLOTS.some(s => Math.abs(s.x - x) < r && Math.abs(s.y - y) < r && hyp(s.x - x, s.y - y) < r);
    function bayRow(a, b, side, rw, o) {
      o = o || {}; const l = hyp(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / l, dy = (b[1] - a[1]) / l, nx = dy * side, ny = -dx * side, off = rw / 2 + 2.75, bays = [];
      for (let t = (o.from || 2) + 1.3; t < l - (o.to || 2) - 1.3; t += 2.6) {
        const x = a[0] + dx * t + nx * off, y = a[1] + dy * t + ny * off; let ok = !o.area || ctx.pointInPoly(x + nx * 2.2, y + ny * 2.2, o.area.poly);
        for (const f of [-2.3, 0, 2.3]) for (const s of [-1.1, 1.1]) { const qx = x + nx * f + dx * s, qy = y + ny * f + dy * s; if (ctx.inBuilding(qx, qy) || ctx.inYard(qx, qy, 0.3) || ctx.roadInfo(qx, qy).d < 0.25 || inKeep(qx, qy, 0.3)) ok = false; }
        if (ok && !slotNear(x, y, 2.3)) bays.push([x, y, t]);
      }
      if (!bays.length) return 0;
      const hd = Math.atan2(ny, nx), key = ctx.hash32('bay' + Math.round(a[0]) + ',' + Math.round(a[1]) + side), R = ctx.seeded(key);
      const t0 = bays[0][2] - 1.3, t1 = bays[bays.length - 1][2] + 1.3, e0 = rw / 2 - 0.1, e1 = off + 2.6, P = (t, f) => [a[0] + dx * t + nx * f, a[1] + dy * t + ny * f];
      fill([P(t0, e0), P(t1, e0), P(t1, e1), P(t0, e1)], ASPH);
      paint([P(t0, e0), P(t1, e1)], (g, X, Y, k) => { g.strokeStyle = 'rgba(255,255,255,.82)'; g.lineWidth = Math.max(1, 0.14 * k); g.beginPath(); for (const q of bays) for (const s of [-1.3, 1.3]) { const p0 = P(q[2] + s, off - 2.5), p1 = P(q[2] + s, off + 2.5); g.moveTo(X(p0[0]), Y(p0[1])); g.lineTo(X(p1[0]), Y(p1[1])); } g.stroke(); });
      bays.forEach((q, i) => { if (R() < carFill) ctx.PSLOTS.push({ x: q[0], y: q[1], h: hd + (R() < 0.25 ? PI : 0), kind: 'lot', seed: ctx.hash32(key + ':' + i) }); });
      note('parking', bays.length + ' bays', a[0] + dx * (t0 + t1) / 2 + nx * off, a[1] + dy * (t0 + t1) / 2 + ny * off, hd, null);
      return bays.length;
    }

    // ---------- fuel station: the lane a -> b runs through it at local z = zl; P is the lane point that gets local x = px ----------
    function fuel(key, shopKey, name, a, b, o) {
      const l = hyp(b[0] - a[0], b[1] - a[1]); let ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l; if (o.flip) { ux = -ux; uy = -uy; }
      const zx = uy, zy = -ux, P = o.P || [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], zl = o.zl, x = P[0] - ux * (o.px || 0) - zx * zl, y = P[1] - uy * (o.px || 0) - zy * zl, rot = Math.atan2(uy, ux);
      const g = L.gasStation(key, { shopKey });
      const m = pad(g, x, y, rot, { tilt: 0.05, dh: 0.17, keep: (lx, lz) => (Math.abs(lz - zl) < 2.4 || (Math.abs(lx) < 9 && lz > -2.5 && lz < 7.4)) && lz > (o.back == null ? -9 : o.back), skirt: 0x8f8b82 });
      fill(rectPts(x, y, rot, -14.2, 14.2, o.back == null ? -9 : o.back, 9.4), ASPH); fill(rectPts(x, y, rot, -8.8, 8.8, -1.6, 7.6), CONC);
      const d = g.userData.door, q = tw(x, y, rot, d.x, d.z - 0.35); shop('garage', name, q[0], q[1], key); note('gasStation', name, x, y, rot, g);
      return m;
    }

    // =====================================================================================================================
    // 1. The entrance commercial centre (Tzomet Sapir): Paz, strip A (Warehouse, Super-Pharm, Leumi, Aroma), the round wine
    //    shop, strip B (Maadanei Gourmet, Tzomet Sfarim, McDonald's), pylon, parking, paving
    // =====================================================================================================================
    const P = n => place(n), SA = BLD.get('311568249'), SB = BLD.get('702241840'), KIO = BLD.get('702241837'), lane = road('87028388');
    if (lane && P('פז')) {
      // the OSM service road passes between the "yellow" shop building and the pumps: the kit's own shop front lands on that building's wall
      const k = lane.pts.reduce((bi, q, i) => i < lane.pts.length - 1 && hyp(q[0] + 788.5, q[1] - 666.2) < hyp(lane.pts[bi][0] + 788.5, lane.pts[bi][1] - 666.2) ? i : bi, 0);
      fuel('paz', 'yellow', 'תחנת פז', lane.pts[k], lane.pts[k + 1], { flip: true, P: lane.pts[k], px: 6.6, zl: -1.37, back: -4.3 });
    }
    if (SB) {
      const e = wallAt(SB, -775.5, 702, [-792, 688], 20), mc = P("מקדונלד"), ts = P('צומת ספרים'), go = P('מעדני גורמה');
      const it = fronts(e, [{ key: 'gourmet', name: 'מעדני גורמה', at: [go.x, go.y], shop: 'kiosk', seed: 1 }, { key: 'tzomet', name: 'צומת ספרים', at: [ts.x, ts.y], seed: 0 }, { key: 'mcdonalds', name: "מקדונלד'ס", at: [mc.x, mc.y], shop: 'food', seed: 2, hgt: 4.4 }]);
      paveWall(e, 4.7); const M = it.find(q => q.key === 'mcdonalds'); spot(M.door[0] + e.nx, M.door[1] + e.ny, 'mcdonalds');
      const e2 = wallAt(SB, -754.9, 694.3, [-742, 684], 8); if (e2) { wallSign(e2, e2.len / 2, 'mcdonalds', 7, 1.9, SB.height - 0.9, "מקדונלד'ס"); paveWall(e2, 3); }
      const e3 = wallAt(SB, -767, 713, [-760, 725], 20); if (e3) wallSign(e3, e3.len * 0.5, 'tzomet', 6, 1.5, SB.height - 1.0, 'צומת ספרים');
      // pole sign at the corner of the strip, by the car park road
      const cx = e.ax + e.dx * (along(e, mc.x, mc.y) > e.len / 2 ? e.len + 2.2 : -2.2) + e.nx * 2.4, cy = e.ay + e.dy * (along(e, mc.x, mc.y) > e.len / 2 ? e.len + 2.2 : -2.2) + e.ny * 2.4;
      if (ctx.roadInfo(cx, cy).d > 1 && !ctx.inBuilding(cx, cy)) { const g = L.pylon(['mcdonalds'], 8, { title: null }); ctx.placeGroup(g, cx, cy, ctx.faceRot(e.nx, e.ny), { range: 420 }); note('pylon', "מקדונלד'ס", cx, cy, 0, g); keepRect(cx, cy, 0, -2, 2, -2, 2); }
    }
    if (KIO && P('מיקי מיקי')) {            // round building: a flat front on a dark backing slab, looking at the car park road
      const c = KIO.c, R = Math.max.apply(null, KIO.poly.map(q => hyp(q[0] - c[0], q[1] - c[1]))), nx = -0.82, ny = -0.572, w = 5, x = c[0] + nx * (R + 0.04), y = c[1] + ny * (R + 0.04), rot = ctx.faceRot(nx, ny);
      const g = L.storefront('mikimiki', w, 3.8, 1), e = { dx: -ny, dy: nx, nx, ny }, bh = baseH(x, y, e, w, 0.8);
      ctx.placeGroup(g, x, y, rot, { h: bh.h, range: 300 }); plinth(x - nx * 0.9, y - ny * 0.9, rot, w + 0.02, 0.9, bh.h + 3.8, 3.8 + bh.h - bh.lo + 0.4, C_DARK); plinth(x - nx * 0.6, y - ny * 0.6, rot, w + 0.4, 2.9, bh.h - 0.012, bh.h - bh.lo + 0.5);
      const d = tw(x, y, rot, g.userData.door.x, 2.1); shop('kiosk', 'מיקי מיקי', d[0], d[1], 'mikimiki'); note('storefront', 'מיקי מיקי', x, y, rot, g); keepRect(x, y, rot, -3, 3, -1, 3.4);
      const ring = []; for (let i = 0; i < 16; i++) ring.push([c[0] + Math.cos(i / 16 * 2 * PI) * (R + 2.6), c[1] + Math.sin(i / 16 * 2 * PI) * (R + 2.6)]); fill(ring, PAVE, PAVE2);
    }
    if (SA) {
      const e = wallAt(SA, -742.5, 660.3, [-770, 665], 20), wh = P('Warehouse'), sp = P('סופר-פארם'), le = P('בנק לאומי'), ar = P('ארומה'), south = along(e, ar.x, ar.y) > e.len / 2 ? e.len - 5 : 5;
      paveWall(e, 8.5);
      const it = fronts(e, [{ key: 'warehouse', name: 'Warehouse', at: [wh.x, wh.y], shop: 'clothes', seed: 0 }, { key: 'superpharm', name: 'סופר-פארם', at: [sp.x, sp.y], shop: 'clinic', seed: 0 }, { key: 'leumi', name: 'בנק לאומי', at: [le.x, le.y], w: 9, seed: 2 },
        { key: 'aroma', name: 'ארומה', at: [e.ax + e.dx * south, e.ay + e.dy * south], w: 8, seed: 1, shop: 'food' }]);
      const A = it.find(q => q.key === 'aroma'); spot(A.door[0] + e.nx * 1.5, A.door[1] + e.ny * 1.5, 'aroma'); const sq = it.find(q => q.key === 'superpharm'); spot(sq.door[0] + e.nx * 3, sq.door[1] + e.ny * 3, 'plaza');
      // the café pavilion with its terrace stands against the short end wall that looks at the entrance road
      const e1 = wallAt(SA, ar.x, ar.y, [-762, 618], 8);
      if (e1 && e1 !== e) {
        const g = L.cafe('aroma'), x = e1.mx + e1.nx * 4.06, y = e1.my + e1.ny * 4.06, rot = ctx.faceRot(e1.nx, e1.ny);
        fill(rectPts(x, y, rot, -8, 8, -4.2, 9), PAVE, PAVE2); pad(g, x, y, rot, { dh: 0.05, skirt: 0x6e5236, range: 420 }); note('cafe', 'ארומה', x, y, rot, g);
        const t = tw(x, y, rot, 1.5, 5.2); spot(t[0], t[1], 'aroma'); const t2 = tw(x, y, rot, -3, 5.6); spot(t2[0], t2[1], 'aroma');
      }
    }
    {            // pylon of the centre at its entrance from Sderot HaAretz
      const mr = road('701594638');
      if (mr && lane) {
        const s = lane.pts[0]; let k = 0, bd = 1e9; mr.pts.forEach((q, i) => { const d = hyp(q[0] - s[0], q[1] - s[1]); if (d < bd) { bd = d; k = i; } });
        const a = mr.pts[Math.max(0, k - 1)], l = hyp(s[0] - a[0], s[1] - a[1]) || 1, dx = (s[0] - a[0]) / l, dy = (s[1] - a[1]) / l; let nx = dy, ny = -dx; if ((lane.pts[1][0] - s[0]) * nx + (lane.pts[1][1] - s[1]) * ny < 0) { nx = -nx; ny = -ny; }
        const x = s[0] - dx * 9.5 + nx * (mr.width / 2 + 2.4), y = s[1] - dy * 9.5 + ny * (mr.width / 2 + 2.4);
        const g = L.pylon(['paz', 'mcdonalds', 'aroma', 'superpharm', 'leumi', 'tzomet', 'warehouse', 'mikimiki', 'gourmet'], 11, { title: 'צומת ספיר' });
        ctx.placeGroup(g, x, y, ctx.faceRot(dx, dy), { range: 520 }); note('pylon', 'צומת ספיר', x, y, ctx.faceRot(dx, dy), g); keepRect(x, y, 0, -2.5, 2.5, -2.5, 2.5); label('מרכז מסחרי צומת ספיר', x, y);
      }
    }
    {            // car park: bays along the loop road and behind strip B (OSM maps the roads here, not the bays)
      const lp = road('702241839'), bk = road('702241836'); let n = 0;
      if (lp && lp.pts.length > 5) { n += bayRow(lp.pts[3], lp.pts[4], 1, lp.width, { area: retail, from: 1, to: 3 }); n += bayRow(lp.pts[3], lp.pts[4], -1, lp.width, { area: retail, from: 3, to: 5 }); n += bayRow(lp.pts[4], lp.pts[5], -1, lp.width, { area: retail, from: 5, to: 3 }); }
      if (bk && bk.pts.length > 3) { n += bayRow(bk.pts[1], bk.pts[2], -1, bk.width, { area: retail, from: 2, to: 2 }); n += bayRow(bk.pts[1], bk.pts[2], 1, bk.width, { area: retail, from: 2, to: 2 }); n += bayRow(bk.pts[0], bk.pts[1], -1, bk.width, { area: retail, from: 8, to: 3 }); }
      TP.bays = n;
    }

    // =====================================================================================================================
    // 2. Shufersal: the big box south of the entrance road (its car park and aisles are in OSM, the game parks cars there)
    // =====================================================================================================================
    const SH = BLD.get('702243047');
    if (SH) {
      const p = P('שופרסל'), e = wallAt(SH, -855.5, 550.9, [-900, 570], 60);
      const it = fronts(e, [{ key: 'shufersal', name: 'שופרסל', at: [p.x, p.y], shop: 'kiosk', w: 14, hgt: 4.6, seed: 0 }])[0];
      const t = along(e, it.m.x, it.m.y); paveWall(e, 3.6, t - 22, t + 22); wallSign(e, t, 'shufersal', 13, 2.6, SH.height - 0.3, 'שופרסל');
      const en = wallAt(SH, -811.6, 595.1, [-800, 625], 25); if (en) wallSign(en, en.len / 2, 'shufersal', 13, 2.6, SH.height - 0.3, 'שופרסל');
      const tb = ctx.kitPool('tp_trolley', trolleyBay, null, 150), rot = ctx.faceRot(e.nx, e.ny);
      if (tb) for (const s of [-11.5, 11.5]) { const x = e.ax + e.dx * (t + s) + e.nx * 0.5, y = e.ay + e.dy * (t + s) + e.ny * 0.5, c = tw(x, y, rot, 0, 1.4); tb.addAt(x, y, Math.max(H(x, y), H(c[0], c[1])) + 0.14, rot); ctx.addObs(c[0], c[1], rot, 1.25, 1.4, 2.3); dropSlots(x, y, rot, -2, 2, -1, 5.4); note('trolleyBay', 'עגלות', x, y, rot, null); }
      spot(it.door[0] + e.nx * 2, it.door[1] + e.ny * 2, 'shufersal');
    }
    function trolleyBay() {            // open shelter with two rows of nested trolleys: 2.5 m wide, 2.8 m deep, front +Z
      const B = (w, h, d, col, x, y, z) => [new T.BoxGeometry(w, h, d), lin(col).toArray(), new T.Matrix4().makeTranslation(x, y + h / 2, z)], parts = [];
      for (const sx of [-1.2, 1.2]) for (const z of [0.15, 2.65]) parts.push(B(0.07, 2.2, 0.07, 0x8b9197, sx, 0, z));
      parts.push(B(2.6, 0.06, 2.9, 0xd9e6ee, 0, 2.2, 1.4), B(2.6, 0.26, 0.05, 0xe30613, 0, 1.94, 2.83));
      for (const sx of [-1.2, 0, 1.2]) parts.push(B(0.05, 0.05, 2.5, 0x8b9197, sx, 0.95, 1.4));
      for (const rx of [-0.6, 0.6]) for (let i = 0; i < 5; i++) { const z = 0.5 + i * 0.36; parts.push(B(0.5, 0.36, 0.3, 0xc4c7ca, rx, 0.55, z), B(0.54, 0.04, 0.04, 0xe30613, rx, 0.98, z - 0.17), B(0.44, 0.05, 0.3, 0x9a9da1, rx, 0.12, z)); }
      return ctx.mergeParts(parts);
    }

    // =====================================================================================================================
    // 3. The stations on Route 444 (One, Delek) and the grill restaurant
    // =====================================================================================================================
    { const r = road('1240156187'); if (r && r.pts.length > 9 && P('One')) fuel('one', 'kiosk', 'תחנת One', r.pts[8], r.pts[9], { zl: 3.0 }); }
    { const r = road('889029143'), p = place('דלק', 'fuel');            // the pump lane is the east leg of the inner loop (a shallow zigzag in OSM: the line below is its best straight fit)
      if (r && p && hyp(r.pts[7][0] + 828.4, r.pts[7][1] - 1953.1) < 3) fuel('delek', 'kiosk', 'תחנת דלק', [-828.85, 1967.5], [-828.85, 1941.5], { zl: 3.0 }); }
    { const p = P('המנגל');
      if (p) { const q = ctx.roadNear(p.x, p.y), nx = q.r ? q.nx : 1, ny = q.r ? q.ny : 0, g = L.cafe('mangal'), rot = ctx.faceRot(-nx, -ny);            // the terrace looks at the road
        fill(rectPts(p.x, p.y, rot, -7, 7, -5.5, 7.5), PAVE, PAVE2); pad(g, p.x, p.y, rot, { dh: 0.05, skirt: 0x6e5236, range: 420 });
        const d = tw(p.x, p.y, rot, g.userData.door.x, 4.9); shop('food', 'המנגל והטבון', d[0], d[1], 'mangal'); note('cafe', 'המנגל והטבון', p.x, p.y, rot, g); const t = tw(p.x, p.y, rot, 2.5, 5.4); spot(t[0], t[1], 'mangal'); } }

    // =====================================================================================================================
    // 4. The town entrance: guard gate across the two carriageways of Sderot HaAretz, town letters in the first roundabout
    // =====================================================================================================================
    {
      const E = road('701594649'), N = road('701594638');            // E: into the town (south carriageway), N: out of it
      if (E && N) {
        let acc = 0, p = null, e = null; for (let k = 0; k < E.pts.length - 1 && !p; k++) { const a = E.pts[k], b = E.pts[k + 1], l = hyp(b[0] - a[0], b[1] - a[1]); if (acc + l > 97) { const t = (97 - acc) / l; p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; e = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; } acc += l; }
        let q = null, qd = 1e9; for (let k = 0; k < N.pts.length - 1; k++) { const a = N.pts[k], b = N.pts[k + 1], l = hyp(b[0] - a[0], b[1] - a[1]), t = clamp(((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (l * l), 0, 1), x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t, d = hyp(x - p[0], y - p[1]); if (d < qd) { qd = d; q = [x, y]; } }
        // the kit is made for a two-lane road (lanes 6.4 m apart); the carriageways here are 13 m apart, so it is stretched sideways
        // until its piers stand outside both carriageways, and the lettering is replaced by signs that are not stretched
        const S = qd, Xx = (p[0] - q[0]) / S, Xy = (p[1] - q[1]) / S, Zx = Xy, Zy = -Xx, cx = (p[0] + q[0]) / 2, cy = (p[1] + q[1]) / 2, rot = Math.atan2(Xy, Xx), k = clamp((S / 2 + E.width / 2 + 0.1) / 5.47, 1, 2.2);
        const g = L.guardGate('ברוכים הבאים לכוכב יאיר - צור יגאל'), u = g.userData;
        pad(g, cx, cy, rot, { sx: k, tilt: 0.07, dh: 0.17, noObs: true, keep: lx => Math.abs(Math.abs(lx) - S / 2) < E.width / 2 + 0.3, skirt: 0x8f8b82, range: 520 });
        const c = Math.cos(rot), s = Math.sin(rot); for (const b of u.obstacles || []) if (b.arm == null && b.leaf == null) ctx.addObs(cx + b.x * k * c + b.z * s, cy + b.x * k * s - b.z * c, rot, b.hl * k, b.hw, b.h == null ? 99 : b.h);
        const sg = g.children.find(m => m.name === 'signs'); if (sg) sg.visible = false;
        const BLUE = { bg: '#1F4E8C', fg: '#FFFFFF', accent: '#F5C400', shape: 'band', stripes: [[0.87, 0.95, '#F5C400']], sub: '' };
        const child = (m, x, y, z, ry) => { m.position.set(x, y, z); m.rotation.y = ry || 0; m.scale.x = 1 / k; m.name = 'signs'; g.add(m); if (m.userData.setNight) ctx.night.push(n => m.userData.setNight(n)); };
        child(L.sign(Object.assign({ text: 'ברוכים הבאים לכוכב יאיר - צור יגאל' }, BLUE), 15, 0.84), 0, 5.15, 2.47); child(L.sign(Object.assign({ text: 'דרך צלחה ולהתראות' }, BLUE), 8.5, 0.84), 0, 5.15, -2.87, PI);
        child(L.sign({ text: 'עצור', bg: '#D8102E', fg: '#FFFFFF', accent: '#FFFFFF', shape: 'plain', sub: '' }, 0.62, 0.62), 5.65, 2.3, 3.66);
        g.updateMatrixWorld(true); u.setOpen(0, 1); u.setOpen(1, 1); note('guardGate', 'שער הכניסה', cx, cy, rot, g); TP.gate = { x: cx, y: cy, rot, k, S }; label('שער הכניסה ליישוב', cx, cy);
        // the arm of the lane the player drives up to dips and rises again; arms have no collision box, so nothing is ever blocked
        const ph = [0, 0], armed = [1, 1];
        ctx.tick.push((dt, px, py) => {
          const rx = px - cx, ry = py - cy; if (rx * rx + ry * ry > 8100) { if (!armed[0] || !armed[1]) armed[0] = armed[1] = 1; if (!ph[0] && !ph[1]) return; }
          const lx = rx * Xx + ry * Xy, lz = rx * Zx + ry * Zy;
          for (let i = 0; i < 2; i++) {
            const far = i ? 3.2 - lz : lz - 3.2, inLane = Math.abs(lx - (i ? -S / 2 : S / 2)) < 4.5;
            if (armed[i] && inLane && far > 14 && far < 40) { armed[i] = 0; ph[i] = 1e-4; } else if (!inLane || far < -8 || far > 60) armed[i] = 1;
            if (ph[i] > 0) { const t = ph[i] += dt; u.setOpen(i, t < 0.5 ? 1 - t * 1.6 : t < 0.9 ? 0.2 : t < 1.9 ? 0.2 + (t - 0.9) * 0.8 : 1); if (t >= 1.9) ph[i] = 0; }
          }
        });
      }
      const rb = W.roads.filter(r => r.rb).map(r => { let x = 0, y = 0; for (const q of r.pts) { x += q[0] / r.pts.length; y += q[1] / r.pts.length; } return { r, x, y, R: hyp(r.pts[0][0] - x, r.pts[0][1] - y) }; }).sort((a, b) => hyp(a.x + 610, a.y - 590) - hyp(b.x + 610, b.y - 590))[0];
      if (rb && hyp(rb.x + 610, rb.y - 590) < 30) {            // long gold letters on a stone base, read by drivers arriving from the west
        const g = L.townLetters('כוכב יאיר - צור יגאל', 1.25, { color: 0xd9a93a, side: 0x7d5f1c }), x = rb.x - Math.min(3, rb.R * 0.2), y = rb.y, rot = ctx.faceRot(-1, 0);
        ctx.placeGroup(g, x, y, rot, { h: Math.max(H(x, y - 6), H(x, y), H(x, y + 6)) + 0.3, range: 520 }); note('townLetters', 'כוכב יאיר - צור יגאל', x, y, rot, g); keepRect(x, y, rot, -g.userData.size.w / 2, g.userData.size.w / 2, -1.5, 1.5);
      }
    }

    // =====================================================================================================================
    // 5. Kochav Yair centre: council, post office, Super Bonus, bank, parcel lockers; community centre, pool, library
    // =====================================================================================================================
    const CB = BLD.get('701627157');
    if (CB) {
      const th = place('', 'townhall'), po = place('', 'post_office'), sb = P('סופר בונוס'), bk = W.places.find(q => q.k === 'bank' && !q.name), park = [771, 1154];
      if (th) { const e = wallAt(CB, th.x, th.y, park, 14), it = fronts(e, [{ key: 'moatza', name: 'מועצה מקומית כוכב יאיר - צור יגאל', at: [th.x, th.y], w: 11, hgt: 4.4, seed: 0 }])[0];
        for (const s of [-1, 1]) for (let i = 0; i < (s < 0 ? 2 : 1); i++) { const f = L.flagPole(8), m = mount(f, e, along(e, it.m.x, it.m.y) + s * (7 + i * 1.8), { out: 1.1, bare: true, k: 1 }); note('flagPole', 'מועצה', m.x, m.y, m.rot, f); }
        paveWall(e, 3.4); spot(it.door[0] + e.nx * 1.5, it.door[1] + e.ny * 1.5, 'council'); }
      if (po) { const e = wallAt(CB, po.x, po.y, park, 12), it = fronts(e, [{ key: 'post', name: 'דואר ישראל', at: [po.x, po.y], w: 7, seed: 1 }])[0];
        const lk = L.parcelLockers(), t = along(e, it.m.x, it.m.y), tl = t + (t > e.len / 2 ? -7.5 : 7.5), m = mount(lk, e, clamp(tl, 2.5, e.len - 2.5), { out: 0.45, bare: true, k: 1 }); note('parcelLockers', 'לוקרים', m.x, m.y, m.rot, lk); paveWall(e, 3.2); }
      if (sb && bk) { const e = wallAt(CB, (sb.x + bk.x) / 2, (sb.y + bk.y) / 2 + 6, [722, 1165], 20);
        const it = fronts(e, [{ key: 'bonus', name: 'סופר בונוס', at: [sb.x, sb.y], shop: 'kiosk', w: 12, hgt: 4.2, seed: 0 }, { key: { text: 'בנק', sub: 'סניף כוכב יאיר', bg: '#FFFFFF', fg: '#0A3E8F', accent: '#00A3E0', shape: 'band', kind: 'bank', stripes: [[0.82, 0.93, '#00A3E0']], trim: '#0A3E8F' }, name: 'בנק', at: [bk.x, bk.y], w: 8, seed: 2 }]);
        paveWall(e, 3.4); spot(it[0].door[0] + e.nx * 2, it[0].door[1] + e.ny * 2, 'centre'); }
    }
    const CC = BLD.get('701633638');
    if (CC) { const e = streetWall(CC, 8); if (e) { wallSign(e, e.len / 2, { text: 'מרכז קהילתי', sub: 'לב המקום - כוכב יאיר צור יגאל', bg: '#F4F1E8', fg: '#1F4E8C', accent: '#E8452C', shape: 'plain' }, Math.min(8, e.len - 1), 1.5, 4.6, 'מרכז קהילתי'); const f = L.flagPole(8), m = mount(f, e, e.len / 2 + Math.min(6, e.len / 2 - 0.5), { out: 1.2, bare: true, k: 1 }); note('flagPole', 'מרכז קהילתי', m.x, m.y, m.rot, f); label('מרכז קהילתי לב המקום', e.mx + e.nx * 2, e.my + e.ny * 2); } }
    {            // the country club's outdoor pool on its OSM footprint; the wave pool stays painted water with a name
      const a = W.areas.find(q => q.kind === 'pool' && q.poly.length === 4);
      if (a && L.pool) {
        const p = a.poly, l0 = hyp(p[1][0] - p[0][0], p[1][1] - p[0][1]), l1 = hyp(p[2][0] - p[1][0], p[2][1] - p[1][1]), i = l0 > l1 ? 0 : 1, A = p[i], Bq = p[i + 1], len = Math.max(l0, l1), wd = Math.min(l0, l1), dx = (Bq[0] - A[0]) / len, dy = (Bq[1] - A[1]) / len;
        const cx = (p[0][0] + p[1][0] + p[2][0] + p[3][0]) / 4, cy = (p[0][1] + p[1][1] + p[2][1] + p[3][1]) / 4, to = CC ? [CC.c[0] - cx, CC.c[1] - cy] : [0, 1]; let nx = dy, ny = -dx; if (nx * to[0] + ny * to[1] < 0) { nx = -nx; ny = -ny; }
        const w = Math.round(len) - 2, d = Math.round(wd) - 1, g = L.pool(w, d), rot = ctx.faceRot(nx, ny);
        pad(g, cx, cy, rot, { dh: 0.02, skirt: 0xcfc6b2, range: 420 }); fill(rectPts(cx, cy, rot, -w / 2 - 1.5, w / 2 + 1.5, -d / 2 - 1.5, d / 2 + 3), PAVE);
        const dr = tw(cx, cy, rot, g.userData.door ? g.userData.door.x : 0, d / 2 + 2); note('pool', 'בריכת הקאנטרי', cx, cy, rot, g); label('קאנטרי לב המקום', dr[0], dr[1]); spot(dr[0], dr[1], 'pool');
      }
      const wp = P('Wave pool'); if (wp) label('בריכת הגלים', wp.x, wp.y);
    }
    { const b = BLD.get('701627792'), e = b && streetWall(b, 5);
      if (e) { const w = Math.floor(Math.min(7, e.len - 0.6) * 2) / 2, g = L.storefront({ text: 'ספרייה ציבורית', sub: '', bg: '#2F5D8C', fg: '#FFFFFF', accent: '#F5C400', shape: 'plain', kind: 'books', trim: '#2F5D8C' }, w, 4, 0), m = mount(g, e, e.len / 2), d = doorOf(g, m); note('storefront', 'ספרייה', m.x, m.y, m.rot, g); label('ספרייה ציבורית', d[0], d[1]); spot(d[0] + e.nx, d[1] + e.ny, 'library'); } }

    // =====================================================================================================================
    // 6. Schools: a gate with the school's name on the edge of the school grounds, facing its street; a flag pole
    // =====================================================================================================================
    {
      const gates = [], grounds = W.areas.filter(a => a.kind === 'school');
      for (const [name, bid] of [['בית ספר קשת', '701627786'], ['בית ספר דקל', '701627787'], ['חטיבת ביניים אילן רמון', '1155215527'], ['בית ספר נוף צורים', '702251696']]) {
        const b = BLD.get(bid), ar = b && grounds.find(a => ctx.pointInPoly(b.c[0], b.c[1], a.poly)); if (!ar) continue;
        const E = edges(ar); let best = null, bs = 1e9;
        for (const e of E) {
          if (e.len < 16) continue;
          for (let t = 8; t <= e.len - 8; t += 2) {
            const x = e.ax + e.dx * t + e.nx * 1.0, y = e.ay + e.dy * t + e.ny * 1.0, q = ctx.roadNear(x, y); if (!q.r || q.e > 30 || q.e < 1.5) continue;
            let ok = (q.qx - x) * e.nx + (q.qy - y) * e.ny > 0; for (let s = -6.3; s <= 6.3 && ok; s += 2.1) for (const o of [-0.6, 0.6]) if (ctx.inBuilding(x + e.dx * s + e.nx * o, y + e.dy * s + e.ny * o) || ctx.roadInfo(x + e.dx * s + e.nx * o, y + e.dy * s + e.ny * o).d < 1 || ctx.inYard(x + e.dx * s, y + e.dy * s, 0.5)) ok = false;
            if (!ok || gates.some(k => hyp(k[0] - x, k[1] - y) < 26)) continue;
            const sc = hyp(b.c[0] - x, b.c[1] - y) + q.e * 0.8; if (sc < bs) { bs = sc; best = { e, t, x, y }; }
          }
        }
        if (!best) continue; const e = best.e, g = L.schoolGate(name), rot = ctx.faceRot(e.nx, e.ny), bh = baseH(best.x, best.y, e, 12.6, 0.6);
        ctx.placeGroup(g, best.x, best.y, rot, { h: bh.h, range: 300 }); gates.push([best.x, best.y]); note('schoolGate', name, best.x, best.y, rot, g); keepRect(best.x, best.y, rot, -6.5, 6.5, -1, 2.5);
        const fp = tw(best.x, best.y, rot, -7.6, -1.6), f = L.flagPole(8); if (!ctx.inBuilding(fp[0], fp[1])) { ctx.placeGroup(f, fp[0], fp[1], rot, { range: 260 }); note('flagPole', name, fp[0], fp[1], rot, f); }
        const d = tw(best.x, best.y, rot, 3.87, 1.6); label(name, d[0], d[1]);
      }
      TP.gates = gates;
    }

    // =====================================================================================================================
    // 7. Synagogues, 8. fire station, viewpoints, memorial, park signs
    // =====================================================================================================================
    { let n = 0; for (const b of W.buildings) { if (b.kind !== 'synagogue') continue; const e = streetWall(b, 6.5); if (!e) continue;
        const w = Math.floor(clamp(e.len - 0.8, 6, 9)), g = L.synagogueFront(w, n++), m = mount(g, e, e.len / 2, { k: 1, pd: 2.6, range: 340 }), d = doorOf(g, m, 1.2); note('synagogue', 'בית כנסת', m.x, m.y, m.rot, g); label('בית כנסת', d[0], d[1]); } }
    { const b = BLD.get('702243388'), p = place('', 'fire_station'), e = b && (wallAt(b, -512.6, 460.6, [-513, 440], 16) || streetWall(b, 15));
      if (e) { const g = L.fireStationFront(14), m = mount(g, e, e.len / 2, { k: 1, pd: 3.2, pc: C_CONC, range: 340 }), d = doorOf(g, m, 2); note('fireStation', 'תחנת כיבוי אש', m.x, m.y, m.rot, g); label('תחנת כיבוי אש', d[0], d[1]); fill(rectPts(m.x, m.y, m.rot, -8, 8, 0, 6), CONC); } }
    {
      const free = (x, y, r) => { for (let i = 0; i < 8; i++) { const qx = x + Math.cos(i * PI / 4) * r, qy = y + Math.sin(i * PI / 4) * r; if (ctx.inBuilding(qx, qy) || ctx.inYard(qx, qy, 0.5) || ctx.roadInfo(qx, qy).d < 1) return false; } return !ctx.inBuilding(x, y); };
      const settle = (x, y, r) => { if (free(x, y, r)) return [x, y]; for (let d = 3; d <= 24; d += 3) for (let i = 0; i < 8; i++) { const qx = x + Math.cos(i * PI / 4) * d, qy = y + Math.sin(i * PI / 4) * d; if (free(qx, qy, r)) return [qx, qy]; } return null; };
      const downhill = (x, y) => { const gx = H(x + 8, y) - H(x - 8, y), gy = H(x, y + 8) - H(x, y - 8), l = hyp(gx, gy); return l > 0.02 ? [-gx / l, -gy / l] : [0, -1]; };
      let n = 0;
      for (const p of W.places) {
        if (p.k !== 'viewpoint' && p.k !== 'picnic_site') continue; const q = settle(p.x, p.y, 5.5); if (!q) continue;
        const dn = downhill(q[0], q[1]), g = L.viewpoint(n++), rot = ctx.faceRot(-dn[0], -dn[1]), name = p.name || 'מצפה';            // the railing side (-Z) looks down the slope
        pad(g, q[0], q[1], rot, { dh: 0.02, skirt: 0xc2b189, range: 380 }); note('viewpoint', name, q[0], q[1], rot, g); label(name, q[0], q[1]); const s = tw(q[0], q[1], rot, 0, -1); spot(s[0], s[1], 'viewpoint');
      }
      const mem = place('', 'memorial'); if (mem) { const q = settle(mem.x, mem.y, 4.5); if (q) { const g = L.memorial(0), dn = downhill(q[0], q[1]), rot = ctx.faceRot(-dn[0], -dn[1]); pad(g, q[0], q[1], rot, { dh: 0.02, skirt: 0xc2b189, range: 380 }); note('memorial', mem.name, q[0], q[1], rot, g); label(mem.name || 'אנדרטה', q[0], q[1]); } }
      // name signs at the entrances of the named parks and forests (positions: research doc and OSM)
      const sign = (text, x, y) => { const q = settle(x, y, 1.6); if (!q) return; const r = ctx.roadNear(q[0], q[1]), g = L.playSign(text), rot = r.r ? ctx.faceRot(-r.nx, -r.ny) : 0; ctx.placeGroup(g, q[0], q[1], rot, { range: 120 }); note('playSign', text, q[0], q[1], rot, g); label(text, q[0], q[1]); };
      const forest = W.areas.find(a => a.kind === 'forest' && a.name); if (forest) sign(forest.name, 896.6, 797.6);
      sign('פארק שמיר', -360, 9);
      for (const a of W.areas) if (a.kind === 'dog_park') { let x = 0, y = 0, e = null, bd = 1e9; for (const ed of edges(a)) { const q = ctx.roadNear(ed.mx, ed.my); if (q.r && q.d < bd) { bd = q.d; e = ed; } } if (e) sign('גינת כלבים', e.mx + e.nx * 1.6, e.my + e.ny * 1.6); }
    }

    // =====================================================================================================================
    // 9. The fictional gun shop on a plain wall in the employment zone
    // =====================================================================================================================
    { const b = BLD.get('702243035'), e = b && streetWall(b, 10);
      if (e) { const g = L.storefront('guns', 7, 4, 0), m = mount(g, e, e.len * 0.5), d = doorOf(g, m); shop('gun', 'נשק ומטווח', d[0], d[1], 'guns'); note('storefront', 'נשק ומטווח', m.x, m.y, m.rot, g); } }

    // nothing of the game's grows or parks inside the pads and fronts
    W.trees = W.trees.filter(t => !inKeep(t.x, t.y, 0.6));
    for (let i = ctx.PSLOTS.length - 1; i >= 0; i--) if (ctx.PSLOTS[i].kind !== 'lot' && inKeep(ctx.PSLOTS[i].x, ctx.PSLOTS[i].y, 0.5)) ctx.PSLOTS.splice(i, 1);
    TP.keep = KEEP;
    console.info('[places]', log.length, 'placed,', ctx.shops.length, 'shops,', TP.bays || 0, 'parking bays');
  }
  window.TOWNPLACES = TP;
})();
