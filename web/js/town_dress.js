/* town_dress.js - street furniture and public spaces of the town, placed by rule from the world data.
   Contract: docs/town_modules.md. Defines window.TOWNDRESS(ctx); runs once for every town.
   Pieces come from the street kit (ctx.KITS); fences from the house kit through ctx.fenceLine.
   Everything repeated lives in instance pools (ctx.kitPool). Deterministic: positions depend only on the world.
   Sections: roundabouts, bus stops, playgrounds, dog parks, pitches, schools, road signs, speed bumps, lamps,
   bins and kerb furniture, parks, parking bays. window.__dress holds the counts per kind (for QA). */
window.TOWNDRESS = function (ctx) {
  'use strict';
  const K = ctx.KITS; if (!K || !K.lamp || !K.roadSign) return;            // without the street kit the game keeps its own simple props
  const { W, H, THREE: T3, roadInfo, roadNear, inBuilding, inYard, pointInPoly, hash32, seeded, faceRot, addObs, kitPool, clamp, toWorld } = ctx;
  const KH = ctx.KITH, PI = Math.PI, hyp = Math.hypot, abs = Math.abs, min = Math.min, max = Math.max, N = {};
  const cnt = (k, n) => { N[k] = (N[k] || 0) + (n == null ? 1 : n); };
  const section = (name, fn) => { try { fn(); return true; } catch (e) { console.error('town_dress: ' + name, e); return false; } };

  // ---------- small spatial indexes ----------
  function Grid(cell) {            // points: find(x, y, reach, test) returns the first entry in reach for which test holds
    const m = new Map();
    return { add(x, y, v) { const k = Math.floor(x / cell) * 65536 + Math.floor(y / cell); let L = m.get(k); if (!L) m.set(k, L = []); L.push(v); },
      find(x, y, r, test) { for (let i = Math.floor((x - r) / cell); i <= Math.floor((x + r) / cell); i++) for (let j = Math.floor((y - r) / cell); j <= Math.floor((y + r) / cell); j++) { const L = m.get(i * 65536 + j); if (L) for (const v of L) if (test(v)) return v; } return null; } };
  }
  function SegGrid(cell, pad) {            // line segments with a width: near(x, y) -> { d (distance to the edge), qx, qy, dx, dy, r } within about pad metres
    const m = new Map();
    return { add(a, b, w, r) { const s = { a, b, w, r }, p = w / 2 + pad; for (let i = Math.floor((min(a[0], b[0]) - p) / cell); i <= Math.floor((max(a[0], b[0]) + p) / cell); i++) for (let j = Math.floor((min(a[1], b[1]) - p) / cell); j <= Math.floor((max(a[1], b[1]) + p) / cell); j++) { const k = i * 65536 + j; let L = m.get(k); if (!L) m.set(k, L = []); L.push(s); } },
      near(x, y, skip) { const L = m.get(Math.floor(x / cell) * 65536 + Math.floor(y / cell)), best = { d: 99 }; if (L) for (const s of L) { if (s.r === skip) continue; const a = s.a, ex = s.b[0] - a[0], ey = s.b[1] - a[1], l = hyp(ex, ey) || 1, t = clamp(((x - a[0]) * ex + (y - a[1]) * ey) / (l * l), 0, 1), d = hyp(x - a[0] - ex * t, y - a[1] - ey * t) - s.w / 2; if (d < best.d) { best.d = d; best.qx = a[0] + ex * t; best.qy = a[1] + ey * t; best.dx = ex / l; best.dy = ey / l; best.r = s.r; } } return best; } };
  }
  const OCC = Grid(8), TREES = Grid(8), KEEP = Grid(8), LAMPS = Grid(32), SIGNS = Grid(16), SEATS = Grid(32), PATHS = SegGrid(16, 6), FENCES = SegGrid(16, 3);
  for (const t of W.trees) TREES.add(t.x, t.y, t);
  for (const t of ctx.LOTS || []) {            // gates and driveway mouths stay clear
    const L = (f, s) => [t.ox + t.fx * f + t.sx * s, t.oy + t.fy * f + t.sy * s];
    if (t.road !== false && t.ds != null) { const g = L(t.F + 0.9, t.ds); KEEP.add(g[0], g[1], [g[0], g[1], 1.25]); }
    if (t.drive) { const g = L(t.F + 0.9, t.drive.tc); KEEP.add(g[0], g[1], [g[0], g[1], 2.3]); }
  }
  for (const s of ctx.PSLOTS || []) KEEP.add(s.x, s.y, [s.x, s.y, 2.5]);            // parked cars
  for (const s of ctx.shops || []) KEEP.add(s.x, s.y, [s.x, s.y, 2.6]);            // shop doors
  const WALKS = W.roads.filter(r => !r.drivable && r.pts.length > 1);
  for (const r of WALKS) for (let i = 1; i < r.pts.length; i++) PATHS.add(r.pts[i - 1], r.pts[i], r.width, r);

  // ---------- polygons ----------
  const bbOf = P => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const p of P) { x0 = min(x0, p[0]); y0 = min(y0, p[1]); x1 = max(x1, p[0]); y1 = max(y1, p[1]); } return [x0, y0, x1, y1]; };
  const areaOf = P => { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; } return abs(s) / 2; };
  const AREAS = W.areas.filter(a => a.poly && a.poly.length > 2); for (const a of AREAS) { if (!a.bb) a.bb = bbOf(a.poly); }
  const inArea = (a, x, y) => x >= a.bb[0] && x <= a.bb[2] && y >= a.bb[1] && y <= a.bb[3] && pointInPoly(x, y, a.poly);
  const HARD = AREAS.filter(a => ({ playground: 1, pitch: 1, dog_park: 1, pool: 1, water: 1, parking: 1 })[a.kind]);            // park furniture stays out of these
  const WET = AREAS.filter(a => a.kind === 'pool' || a.kind === 'water').concat((W.roofs || []).filter(b => b.poly && b.poly.length > 2).map(b => ({ poly: b.poly, bb: bbOf(b.poly) })));
  function edgeDist(P, x, y) { let best = 1e9; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], ex = b[0] - a[0], ey = b[1] - a[1], t = clamp(((x - a[0]) * ex + (y - a[1]) * ey) / (ex * ex + ey * ey || 1), 0, 1); best = min(best, hyp(x - a[0] - ex * t, y - a[1] - ey * t)); } return best; }
  function frame(P) {            // the smallest box around a polygon: centre, long axis (ux, uy), half length a, half width b, at(u, v) -> game point
    let B = null;
    for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length], l = hyp(q[0] - p[0], q[1] - p[1]); if (l < 0.5) continue; const ux = (q[0] - p[0]) / l, uy = (q[1] - p[1]) / l; let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
      for (const c of P) { const u = c[0] * ux + c[1] * uy, v = -c[0] * uy + c[1] * ux; u0 = min(u0, u); u1 = max(u1, u); v0 = min(v0, v); v1 = max(v1, v); }
      const ar = (u1 - u0) * (v1 - v0); if (!B || ar < B.ar - 1e-6) B = { ar, ux, uy, u0, u1, v0, v1 }; }
    let ux = B.ux, uy = B.uy, a = (B.u1 - B.u0) / 2, b = (B.v1 - B.v0) / 2; const cu = (B.u0 + B.u1) / 2, cv = (B.v0 + B.v1) / 2, cx = cu * ux - cv * uy, cy = cu * uy + cv * ux;
    if (b > a) { const t = a; a = b; b = t; const tx = ux; ux = -uy; uy = tx; }
    return { cx, cy, ux, uy, a, b, ang: Math.atan2(uy, ux), at: (u, v) => [cx + ux * u - uy * v, cy + uy * u + ux * v] };
  }
  function simplify(P, tol) {            // drop vertices that barely change the outline (fence panels need edges of a sensible length)
    const Q = P.slice(); let again = true;
    while (again && Q.length > 4) { again = false; for (let i = 0; i < Q.length && Q.length > 4; i++) { const a = Q[(i + Q.length - 1) % Q.length], b = Q[i], c = Q[(i + 1) % Q.length], ex = c[0] - a[0], ey = c[1] - a[1], l = hyp(ex, ey) || 1; if (abs((b[0] - a[0]) * ey - (b[1] - a[1]) * ex) / l < tol) { Q.splice(i, 1); again = true; i--; } } }
    return Q;
  }
  const segCross = (a, b, c, d) => { const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1], den = rx * sy - ry * sx; if (abs(den) < 1e-9) return null; const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den, u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den; return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null; };
  const WBB = WALKS.map(r => bbOf(r.pts));
  function pathCrossings(a, b) {            // where footpaths cross the line a-b: [{ t (0..1 along a-b), w, r }]
    const out = [], x0 = min(a[0], b[0]), x1 = max(a[0], b[0]), y0 = min(a[1], b[1]), y1 = max(a[1], b[1]);
    WALKS.forEach((r, k) => { const B = WBB[k]; if (B[0] > x1 || B[2] < x0 || B[1] > y1 || B[3] < y0) return; for (let i = 1; i < r.pts.length; i++) { const t = segCross(a, b, r.pts[i - 1], r.pts[i]); if (t != null) out.push({ t, w: r.width, r }); } });
    return out;
  }

  // ---------- where things may stand ----------
  const wet = (x, y) => WET.some(a => inArea(a, x, y));
  const free = (x, y, r, tg) => !OCC.find(x, y, r + 6, v => hyp(v[0] - x, v[1] - y) < v[2] + r) && !KEEP.find(x, y, r + 3, v => hyp(v[0] - x, v[1] - y) < v[2] + r) && !TREES.find(x, y, tg || r + 0.6, t => hyp(t.x - x, t.y - y) < (tg || r + 0.6));
  // r: footprint radius, m: least distance to the edge of a drivable road (default r + 0.5), tg: least distance to a tree trunk (default r + 0.6)
  function ok(x, y, r, m, tg) {
    if (roadInfo(x, y).d < (m == null ? r + 0.5 : m) || inBuilding(x, y) || inYard(x, y, 0.2) || wet(x, y)) return false;
    if (r > 0.4 && (inBuilding(x + r, y) || inBuilding(x - r, y) || inBuilding(x, y + r) || inBuilding(x, y - r))) return false;
    return FENCES.near(x, y).d > r + 0.2 && free(x, y, r, tg);
  }

  // ---------- pieces ----------
  // name: [view range, casts a shadow, footprint radius, collision half length (local x), half width (local z), height, knock-down kind, its length]
  const PC = { roadSign: [130, 0, 0.12, 0.07, 0.07, 99, 'sign', 2.4], bench: [120, 1, 0.95, 0.9, 0.3, 0.55], busShelter: [220, 1, 2.3, 0], trashCan: [90, 0, 0.35, 0.26, 0.26, 0.95], bollard: [80, 0, 0.14, 0.1, 0.1, 0.9],
    hydrant: [90, 0, 0.3, 0.2, 0.2, 0.85], dumpster: [170, 1, 0.85, 0.72, 0.56, 1.35], recyclingCage: [170, 1, 0.9, 0.8, 0.6, 1.8], bottleBank: [170, 1, 0.9, 0.72, 0.72, 1.8], electricBox: [120, 0, 0.6, 0.6, 0.24, 1.45],
    postBox: [110, 0, 0.3, 0.24, 0.2, 1.4], bikeRack: [100, 0, 1.2, 1.1, 0.35, 0.8], planterBox: [120, 0, 1.3, 1.25, 0.36, 0.8], speedBump: [150, 0, 0, 0], slide: [150, 1, 2.2, 2.0, 0.4, 1.2], swings: [150, 1, 2.1, 0],
    seesaw: [130, 0, 1.6, 1.5, 0.25, 0.6], climber: [170, 1, 2.5, 2.2, 0.85, 1.4], springRider: [110, 0, 0.7, 0.5, 0.2, 0.8], carousel: [130, 0, 1.25, 0.95, 0.95, 0.5], sandbox: [130, 0, 1.9, 1.7, 1.7, 0.3],
    picnicTable: [130, 1, 1.2, 0.9, 0.78, 0.76], drinkingFountain: [100, 0, 0.5, 0.42, 0.22, 1.0], outdoorGym: [130, 0, 0.9, 0.6, 0.45, 1.4], basketHoop: [220, 1, 0.3, 0.12, 0.12, 99], footballGoal: [220, 0, 1.6, 0],
    dogAgility: [130, 0, 1.4, 0], shadeSail: [240, 1, 0, 0], rubberFloor: [200, 0, 0, 0], roundaboutCentre: [300, 0, 0, 0], tree: [200, 0, 0, 0] };
  const LOOSE = { trashCan: 'bin', bollard: 'bollard', hydrant: 'hydrant', postBox: 'postbox', bikeRack: 'rack', bench: 'bench', picnicTable: 'table', recyclingCage: 'cage', dumpster: 'dumpster' };            // loose object class of a piece
  const pool = (name, args, range, shadow) => kitPool('td:' + name + ':' + (args || []).join(','), () => { const g = K[name].apply(K, args || []); return g.geo || g; }, null, range == null ? PC[name][0] : range, { shadow: !!(shadow == null ? PC[name][1] : shadow) && !ctx.TOUCH });
  // one instance on the ground with its collision box. o: { obs: [hl, hw, h] or false, off: [lx, lz] (box centre in the piece's frame), sx, sy, sz, h, dh, n (count under this name), R }
  const ONROAD = { speedBump: 1, crosswalk: 1, arrow: 1, disabledBay: 1, parkingBays: 1, kerbRamp: 1, rubberFloor: 1 };
  function thing(name, args, x, y, rot, o) {
    o = o || {}; const d = PC[name], p = pool(name, args); if (!p) return -1;
    if (window.STREETS && window.STREETS.built && !ONROAD[name]) { const q = window.STREETS.aside(x, y); x = q[0]; y = q[1]; }            // rounded kerb corners
    const i = p.addAt(x, y, (o.h != null ? o.h : H(x, y)) + (o.dh || 0), rot, o.sx == null ? 1 : o.sx, o.sy == null ? (o.sx == null ? 1 : o.sx) : o.sy, o.sz == null ? (o.sx == null ? 1 : o.sx) : o.sz);
    const c = o.off ? toWorld(x, y, rot, o.off[0], o.off[1]) : [x, y], b = o.obs || (o.obs === false ? null : d[5] ? [d[3], d[4], d[5]] : null);
    const ob = b ? addObs(c[0], c[1], rot, b[0], b[1], b[2], d[6] ? { kind: d[6], len: d[7], parts: [{ im: p, i, y: 0, ry: rot }] } : null) : null;
    if (ob && LOOSE[name] && ctx.looseObj && !o.sx) ctx.looseObj(LOOSE[name], p, i, ob);            // a physics module may knock it loose (js/phys.js)
    const R = o.R != null ? o.R : d[2] * (o.sx || 1); if (R > 0) OCC.add(c[0], c[1], [c[0], c[1], R]);
    cnt(o.n || name); return i;
  }
  const _m = new T3.Matrix4(), _q = new T3.Quaternion(), _q2 = new T3.Quaternion(), _v = new T3.Vector3(), _s = new T3.Vector3(), UP = new T3.Vector3(0, 1, 0);
  // a flat piece laid on the slope: tilted to the plane through the ground at radius rad. Returns the height of its centre
  function lay(p, x, y, rot, rad, dh, sx, sy, sz) {
    const gx = (H(x + rad, y) - H(x - rad, y)) / (2 * rad), gy = (H(x, y + rad) - H(x, y - rad)) / (2 * rad), h = (H(x + rad, y) + H(x - rad, y) + H(x, y + rad) + H(x, y - rad) + 2 * H(x, y)) / 6 + (dh || 0);
    _q.setFromUnitVectors(UP, _v.set(-gx, 1, gy).normalize()); _q2.setFromAxisAngle(UP, rot || 0); _q.multiply(_q2); _m.compose(_v.set(x, h, -y), _q, _s.set(sx || 1, sy || 1, sz || 1)); if (p) p.add(_m); return h;
  }
  function lampAt(style, x, y, rot) {            // pole + glow spheres at its heads, knocked down together
    if (window.STREETS && window.STREETS.built) { const q = window.STREETS.aside(x, y); x = q[0]; y = q[1]; }
    const L = K.lamp(style), p = pool('lamp', [style], style === 'park' ? 170 : style === 'green' ? 240 : 320, 1); if (!p) return;
    const h = H(x, y), i = p.addAt(x, y, h, rot), parts = [{ im: p, i, y: 0, ry: rot }];
    for (const hd of L.heads) { const q = toWorld(x, y, rot, hd.x, hd.z), g = ctx.lampGlow(q[0], q[1], h + hd.y); parts.push({ im: g[0], i: g[1], y: hd.y }); }
    addObs(x, y, 0, 0.13, 0.13, 99, { kind: 'lamp', len: L.headY, parts }); OCC.add(x, y, [x, y, 0.35]); LAMPS.add(x, y, [x, y]); cnt('lamp_' + style);
  }
  const lampFar = (x, y, d) => !LAMPS.find(x, y, d, v => hyp(v[0] - x, v[1] - y) < d);
  function tree(species, x, y, s, gap) {            // an extra tree for the game to draw (and collide with)
    if (!K.TREES[species] || roadInfo(x, y).d < 1.6 || inBuilding(x, y) || inYard(x, y, 0.3) || wet(x, y) || PATHS.near(x, y).d < 0.9 || FENCES.near(x, y).d < 0.8) return false;
    if (TREES.find(x, y, gap || 4, t => hyp(t.x - x, t.y - y) < (gap || 4)) || OCC.find(x, y, 7, v => hyp(v[0] - x, v[1] - y) < v[2] + 0.7)) return false;
    const t = { species, x, y, s }; W.trees.push(t); TREES.add(x, y, t); cnt('tree'); return true;
  }

  // ---------- roads: arc lengths, kerb spots, junctions ----------
  const RL = new Map();
  const cum = r => { let c = RL.get(r); if (!c) { c = [0]; for (let i = 1; i < r.pts.length; i++) c.push(c[i - 1] + hyp(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][1] - r.pts[i - 1][1])); RL.set(r, c); } return c; };
  const rlen = r => { const c = cum(r); return c[c.length - 1]; };
  function at(r, s) {            // point and unit direction at arc length s: [x, y, dx, dy]
    const c = cum(r); s = clamp(s, 0, c[c.length - 1]); let i = 1; while (i < c.length - 1 && c[i] < s) i++;
    const a = r.pts[i - 1], b = r.pts[i], l = (c[i] - c[i - 1]) || 1, t = (s - c[i - 1]) / l; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (b[0] - a[0]) / l, (b[1] - a[1]) / l];
  }
  function arcOf(r, x, y) { const c = cum(r); let best = 1e9, s = 0; for (let i = 1; i < r.pts.length; i++) { const a = r.pts[i - 1], b = r.pts[i], ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey || 1, t = clamp(((x - a[0]) * ex + (y - a[1]) * ey) / l2, 0, 1), d = hyp(x - a[0] - ex * t, y - a[1] - ey * t); if (d < best) { best = d; s = c[i - 1] + t * Math.sqrt(l2); } } return s; }
  function spread(r, step, end) { const L = rlen(r) - 2 * end, out = []; if (L < step * 0.45) return out; const n = max(1, Math.round(L / step)); for (let i = 0; i < n; i++) out.push(end + (i + 0.5) * L / n); return out; }
  // a free spot on the kerb beside arc position s, on side sd (1 = right of the point order): tries the offsets from the road edge, then slides along the road
  function kerb(r, s, sd, offs, rad, slides, tg) {
    for (const sl of slides || [0, 3, -3, 6, -6]) { const q = at(r, s + sl); for (const o of offs) { const e = r.width / 2 + o, x = q[0] + q[3] * sd * e, y = q[1] - q[2] * sd * e; if (ok(x, y, rad, max(0.5, o - 0.15), tg)) return [x, y, q[2], q[3]]; } }
    return null;
  }
  const street = r => r.drivable && (r.kind === 'tertiary' || r.kind === 'residential');
  const rank = r => r.rb ? 6 : r.main ? 5 : r.kind === 'tertiary' ? 4 : r.kind === 'residential' ? (r.pav ? 2 : 3) : r.kind === 'service' ? 1 : 0;
  const NODES = new Map(), nk = p => p[0] + ',' + p[1], JN = Grid(32);
  for (const r of W.roads) { if (!r.drivable || r.pts.length < 2) continue; const n = r.pts.length, loop = nk(r.pts[0]) === nk(r.pts[n - 1]);
    r.pts.forEach((p, i) => { if (loop && i === n - 1) return; let nd = NODES.get(nk(p)); if (!nd) NODES.set(nk(p), nd = { x: p[0], y: p[1], arms: [] }); if (i > 0 || loop) nd.arms.push({ r, i: i || n - 1, d: -1 }); if (i < n - 1) nd.arms.push({ r, i, d: 1 }); }); }
  for (const nd of NODES.values()) { nd.st = nd.arms.filter(a => street(a.r)).length; if (nd.st >= 3) JN.add(nd.x, nd.y, [nd.x, nd.y]); }
  const T = W.terrain, border = (x, y, m) => x < T.x0 + m || y < T.y0 + m || x > T.x0 + (T.nx - 1) * T.cell - m || y > T.y0 + (T.ny - 1) * T.cell - m;
  // a sign for drivers moving along road r (dir 1 = point order) at arc position s: on their right-hand kerb, facing them
  function sign(kind, r, s, dir, slides) {
    const q = kerb(r, s, dir, [0.6, 0.95, 1.35], 0.12, slides || [0, -2 * dir, -4 * dir, 2 * dir]); if (!q) { cnt('sign_dropped'); return false; }
    if (SIGNS.find(q[0], q[1], 16, v => { const d = hyp(v[0] - q[0], v[1] - q[1]); return d < 1.6 || (v[2] === kind && d < 16); })) return false;
    thing('roadSign', [kind], q[0], q[1], faceRot(-q[2] * dir, -q[3] * dir), { n: 'sign_' + kind }); SIGNS.add(q[0], q[1], [q[0], q[1], kind]); return true;
  }

  // a mesh fence around a polygon with gaps: an entrance on edge ge (g0..g1 metres along it), and wherever a footpath or a mapped gate crosses the line
  function polyFence(P, style, ge, g0, g1) {
    for (let k = 0; k < P.length; k++) { const p = P[k], q = P[(k + 1) % P.length], l = hyp(q[0] - p[0], q[1] - p[1]); if (l < 0.6) continue; const gaps = k === ge ? [[g0, g1]] : [];
      for (const c of pathCrossings(p, q)) gaps.push([c.t * l - c.w / 2 - 0.5, c.t * l + c.w / 2 + 0.5]);
      for (const g of W.points) { if (g.kind !== 'gate') continue; const t = ((g.x - p[0]) * (q[0] - p[0]) + (g.y - p[1]) * (q[1] - p[1])) / l; if (t > 0 && t < l && hyp(g.x - p[0] - (q[0] - p[0]) * t / l, g.y - p[1] - (q[1] - p[1]) * t / l) < 3) gaps.push([t - 2, t + 2]); }
      ctx.fenceLine(p[0], p[1], q[0], q[1], style, gaps); FENCES.add(p, q, 0.2, null); cnt('fence_m', Math.round(l)); }
  }
  // the edge of a polygon that is closest to a street or footpath (where its entrance belongs): { k, l, mx, my, nx, ny (unit, into the polygon), d }
  function entryEdge(P, minLen, streetsOnly) {
    let best = null;
    for (let k = 0; k < P.length; k++) { const p = P[k], q = P[(k + 1) % P.length], l = hyp(q[0] - p[0], q[1] - p[1]); if (l < minLen) continue; const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2, rn = roadNear(mx, my);
      let d = rn.r && (!streetsOnly || street(rn.r)) ? max(0, rn.e) : 60; if (!streetsOnly) d = min(d, max(0, PATHS.near(mx, my).d) + 1); d -= min(l, 30) * 0.05;
      if (!best || d < best.d) { let nx = -(q[1] - p[1]) / l, ny = (q[0] - p[0]) / l; if (!pointInPoly(mx + nx * 0.7, my + ny * 0.7, P)) { nx = -nx; ny = -ny; } best = { k, l, mx, my, nx, ny, d, ex: (q[0] - p[0]) / l, ey: (q[1] - p[1]) / l }; } }
    return best;
  }
  // the free spot nearest to (x, y) that passes test(px, py): a spiral search with a fixed order
  const SPIRAL = []; for (let i = -16; i <= 16; i++) for (let j = -16; j <= 16; j++) SPIRAL.push([i * 0.7, j * 0.7, hyp(i, j) * 0.7]); SPIRAL.sort((p, q) => p[2] - q[2] || p[0] - q[0] || p[1] - q[1]);
  function seat(x, y, reach, test) { for (const o of SPIRAL) { if (o[2] > reach) break; if (test(x + o[0], y + o[1])) return [x + o[0], y + o[1]]; } return null; }
  const PAINT = [];            // ground paint jobs: { bb, fn(g, X, Y, k, poly) }
  const quad = (F, u0, v0, u1, v1) => [F.at(u0, v0), F.at(u1, v0), F.at(u1, v1), F.at(u0, v1)];

  // ================= roundabouts: a planted island sized to the ring, with a feature in the middle =================
  const FP = {}; section('roundabouts', () => {
    for (const r of W.roads) {
      const n = r.pts.length - 1; if (!r.rb || n < 5 || nk(r.pts[0]) !== nk(r.pts[n])) continue;
      let cx = 0, cy = 0, R = 0; for (let i = 0; i < n; i++) { cx += r.pts[i][0] / n; cy += r.pts[i][1] / n; } for (let i = 0; i < n; i++) R += hyp(r.pts[i][0] - cx, r.pts[i][1] - cy) / n;
      const rr = min(14, Math.floor((R - r.width / 2 - 0.3) * 2) / 2); if (rr < 2) continue;
      const sd = hash32('rb' + Math.round(cx) + ',' + Math.round(cy)), ST = window.STREETS && window.STREETS.built ? window.STREETS : null, h0 = ST ? 0 : lay(pool('roundaboutCentre', [rr, sd % 6]), cx, cy, (sd % 12) * PI / 6, rr, 0.1), top = ST ? ST.mound(cx, cy) : h0 + 0.17 + rr * 0.1, zAt = (x, y) => ST ? ST.mound(x, y) || H(x, y) : top - 0.12 - hyp(x - cx, y - cy) * 0.12;
      for (let k = 0; k < 3; k++) addObs(cx, cy, k * PI / 3, rr * 0.88, rr * 0.47, 0.5);
      OCC.add(cx, cy, [cx, cy, rr]); cnt('roundabout');
      const a0 = (sd >> 4) % 628 / 100, ring = (m, d, f) => { for (let k = 0; k < m; k++) f(cx + Math.cos(a0 + k * 2 * PI / m) * d, cy + Math.sin(a0 + k * 2 * PI / m) * d, k); };
      const plant = (sp, x, y, s) => { W.trees.push({ species: sp, x, y, s, z: ST ? zAt(x, y) - H(x, y) : 0 }); TREES.add(x, y, { x, y }); cnt('tree'); };
      const low = (sp, x, y, s) => { const FA = window.FLORA, p = FA && FA.ready && FA.has(sp) ? FP[sp] || (FP[sp] = ctx.makePool(FA.tree(sp, 1, 0), FA.material(), { geo1: FA.tree(sp, 1, 1), sw: 50, range: 260, shadow: !ctx.TOUCH, receive: true, depth: FA.depth })) : kitPool('td:low:' + sp, () => K.tree(sp, 0, 0), null, 220, { shadow: false }); if (p) p.addAt(x, y, zAt(x, y), (sd % 7) + x, s); };
      const boulder = (x, y, s) => { const p = kitPool('td:boulder', () => ctx.mergeParts([[new T3.IcosahedronGeometry(1, 1), [0.62, 0.57, 0.46], new T3.Matrix4().makeScale(1.25, 0.8, 1)], [new T3.IcosahedronGeometry(0.7, 0), [0.56, 0.52, 0.42], new T3.Matrix4().makeTranslation(0.95, -0.2, 0.35)]]), null, 240, { shadow: !ctx.TOUCH }); if (p) { p.addAt(x, y, top + 0.25 * s, a0, s); addObs(x, y, a0, 1.3 * s, 0.9 * s, 1.4 * s); } };
      const v = sd % 5, big = rr >= 9;
      if (v === 0) { plant('olive', cx, cy, 1.55); if (big) ring(3, rr * 0.34, (x, y) => low('agave', x, y, 1.1)); }            // an old olive
      else if (v === 1) ring(3, max(1.3, rr * 0.2), (x, y, k) => plant('datePalm', x, y, 1 + k * 0.12));            // three date palms
      else if (v === 2) { boulder(cx, cy, clamp(rr / 7, 0.8, 1.5)); ring(3, rr * 0.32, (x, y) => low('agave', x, y, 1.15)); }            // a boulder among agaves
      else if (v === 3) { ring(big ? 3 : 2, max(1.2, rr * 0.17), (x, y, k) => plant('fanPalm', x, y, 0.8 + k * 0.1)); ring(4, rr * 0.36, (x, y) => low('bougainTree', x, y, 0.8)); }            // palms over bougainvillea
      // beds of flowers and lavender round the mound
      const FLR = window.FLORA && window.FLORA.ready ? window.FLORA : null; if (ST && FLR && rr >= 2.5) {
        const bed = (sp, v, m, d, s) => { const k = sp + v, p = FP[k] || (FP[k] = ctx.makePool(FLR.tree(sp, v, 0), FLR.material(), { geo1: FLR.tree(sp, v, 1), sw: 40, range: 230, receive: true })); for (let i = 0; i < m; i++) { const a = a0 + (i + (i * 7 % 5) * 0.08) * 2 * PI / m, e = d + ((i * 13) % 7 - 3) * 0.09, x = cx + Math.cos(a) * e, y = cy + Math.sin(a) * e; p.addAt(x, y, zAt(x, y) - 0.02, i * 2.1, s * (0.85 + (i * 11 % 7) * 0.05)); } };
        const ri = rr - (rr > 3.5 ? 1.7 : 0.8); bed('flowers', sd % 2, Math.round(ri * 5.2), ri, 0.95); if (rr > 4) { bed('flowers', 1 - sd % 2, Math.round(ri * 4.2), ri - 0.85, 0.9); bed('lavender', 0, Math.round(ri * 3), ri - 1.8, 1.1); } }
      if (v < 4) continue;
      { ring(2, max(1.5, rr * 0.22), (x, y, k) => plant('olive', x, y, 1.25 + k * 0.2)); if (big) boulder(cx + Math.cos(a0 + 1.6) * rr * 0.3, cy + Math.sin(a0 + 1.6) * rr * 0.3, 0.7); }            // two olives
    }
  });

  // ================= bus stops: a shelter at the kerb, open side to the road =================
  if (section('bus stops', () => {
    for (const p of W.points) {
      if (p.kind !== 'bus_stop') continue; const q = roadNear(p.x, p.y); if (!q.r || q.e > 14) { cnt('stop_dropped'); continue; }
      const r = q.r, nx = q.nx, ny = q.ny, ax = q.dx, ay = q.dy, sd = hash32('bs' + Math.round(p.x) + ',' + Math.round(p.y)); let spot = null;
      const fits = (x, y, strict) => { const d = roadInfo(x, y).d; if (d < 1.15 || d > 3.2 || !free(x, y, 2.1) || wet(x, y)) return false;
        for (const u of [-1.9, 0, 1.9]) { const bx = x + ax * u + nx * 0.8, by = y + ay * u + ny * 0.8, fx = x + ax * u - nx * 1.1, fy = y + ay * u - ny * 1.1; if (inBuilding(bx, by) || inBuilding(fx, fy) || roadInfo(fx, fy).d < 0.15 || (strict && inYard(bx, by, -0.3))) return false; } return true; };
      for (const strict of [1, 0]) { for (const sh of [0, 3, -3, 6, -6, 9, -9, 12, -12]) { for (const e of [1.45, 1.75]) { const x = q.qx + ax * sh + nx * (r.width / 2 + e), y = q.qy + ay * sh + ny * (r.width / 2 + e); if (fits(x, y, strict)) { spot = [x, y]; break; } } if (spot) break; } if (spot) break; }
      if (!spot) { cnt('stop_dropped'); continue; }
      const x = spot[0], y = spot[1], rot = faceRot(-nx, -ny), L = (lx, lz) => toWorld(x, y, rot, lx, lz);
      thing('busShelter', [sd % 3], x, y, rot, { obs: false });
      let c = L(0, -0.7); addObs(c[0], c[1], rot, 1.8, 0.07, 2.5);            // glass back
      for (const sx of [-1.75, 1.75]) { c = L(sx, -0.3); addObs(c[0], c[1], rot + PI / 2, 0.4, 0.05, 2.5); }            // glass sides
      c = L(0, -0.31); addObs(c[0], c[1], rot, 1.35, 0.2, 0.5);            // bench
      c = L(2.35, 0.45); addObs(c[0], c[1], rot, 0.05, 0.05, 99);            // stop flag
      c = L(0, 0.35); ctx.spots.push({ x: c[0], y: c[1], label: 'bus_stop' });
      c = L(-2.55, -0.25); if (ok(c[0], c[1], 0.3, 0.6)) thing('trashCan', [0], c[0], c[1], rot);
      if (sd % 6 === 0) { c = L(-3.4, -0.3); if (ok(c[0], c[1], 0.3, 0.6)) thing('postBox', [], c[0], c[1], rot); }
    }
  })) ctx.done.stops = true;

  // ================= mapped benches, bins, fountains, post boxes =================
  if (section('points', () => {
    for (const p0 of W.points) {
      const R = { bench: 0.7, waste_basket: 0.3, drinking_water: 0.4, post_box: 0.3, recycling: 0.8 }[p0.kind]; if (!R) continue;
      // the mapped spot if it is free, else the nearest free one (a generated yard or a tree may be in the way)
      const s = seat(p0.x, p0.y, 6, (x, y) => ok(x, y, R, 0.5)) || (!inBuilding(p0.x, p0.y) && roadInfo(p0.x, p0.y).d > 0.5 ? [p0.x, p0.y] : null); if (!s) { cnt('point_dropped'); continue; }
      const x = s[0], y = s[1], q = roadNear(x, y), rot = q.r && q.e < 7 ? faceRot(-q.nx, -q.ny) : (hash32('pt' + p0.x + p0.y) % 628) / 100;
      if (p0.kind === 'bench') { thing('bench', [0], x, y, rot); ctx.spots.push({ x: x + Math.sin(rot) * 0.8, y: y - Math.cos(rot) * 0.8, label: 'bench' }); }
      else thing({ waste_basket: 'trashCan', drinking_water: 'drinkingFountain', post_box: 'postBox', recycling: 'recyclingCage' }[p0.kind], p0.kind === 'waste_basket' ? [0] : [], x, y, rot);
    }
  })) ctx.done.benches = true;

  // ================= playgrounds: rubber floor, shade sail, equipment laid out along the long axis =================
  section('playgrounds', () => {
    for (const ar of AREAS) {
      if (ar.kind !== 'playground') continue; const P = ar.poly, F = frame(P), A = areaOf(P), sd = hash32('pg' + Math.round(F.cx) + ',' + Math.round(F.cy));
      const inside = (x, y, r) => pointInPoly(x, y, P) && edgeDist(P, x, y) > r * 0.8 + 0.3, fit = r => (x, y) => inside(x, y, r) && ok(x, y, r) && PATHS.near(x, y).d > r * 0.6;
      // the floor: as big as the polygon allows around the box centre
      let fw = clamp(2 * F.a - 3, 4, 14), fd = clamp(2 * F.b - 3, 3.5, 9), fc = null;
      const floorFits = (x, y) => { for (const [u, v] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1], [0, 0]]) { const px = x + F.ux * u * fw / 2 - F.uy * v * fd / 2, py = y + F.uy * u * fw / 2 + F.ux * v * fd / 2; if (!pointInPoly(px, py, P) || inBuilding(px, py) || roadInfo(px, py).d < 0.7 || inYard(px, py, 0)) return false; } return true; };
      for (let k = 0; k < 9 && !fc; k++) { fc = seat(F.cx, F.cy, 5, floorFits); if (!fc) { fw *= 0.88; fd *= 0.88; } }
      if (fc && fw >= 3.5) { lay(pool('rubberFloor', [8, 8, sd % 5]), fc[0], fc[1], F.ang, max(fw, fd) / 2, 0.06, fw / 8, 1, fd / 8); cnt('rubberFloor'); } else fc = null;
      const c0 = fc || [F.cx, F.cy], L = (u, v) => [c0[0] + F.ux * u - F.uy * v, c0[1] + F.uy * u + F.ux * v], a = F.a - 1, b = F.b - 1;
      if (fc && A > 170 && fw >= 5.6 && fd >= 4.6) {            // shade sail over the floor, posts at its corners
        const sw = fw >= 9.6 ? 10 : fw >= 7.6 ? 8 : 6, sl = fd >= 7.6 ? 8 : fd >= 6.4 ? 7 : 5, p = pool('shadeSail', [sw, sl, sd % 6]);
        if (p) { lay(p, c0[0], c0[1], F.ang, max(sw, sl) / 2, 0); cnt('shadeSail'); for (const u of [-1, 1]) for (const v of [-1, 1]) { const q = L(u * (sw / 2 + 0.05), v * (sl / 2 + 0.05)); addObs(q[0], q[1], 0, 0.1, 0.1, 99); OCC.add(q[0], q[1], [q[0], q[1], 0.3]); } }
      }
      // equipment around the floor (u along the long axis, v across, metres from the floor centre); the nearest free spot inside the polygon is taken
      const U = (fc ? fw / 2 : 0) + 2.4, V = (fc ? fd / 2 : 0) + 1.5;
      const item = (name, args, u, v, ro, o) => { const R = PC[name][2], q = seat(...L(clamp(u, -a, a), clamp(v, -b, b)), 9, fit(R)); if (!q) { cnt('play_dropped'); return null; } const rot = ro === 'c' ? faceRot(c0[0] - q[0], c0[1] - q[1]) : F.ang + ro; thing(name, args, q[0], q[1], rot, o); return [q[0], q[1], rot]; };
      if (A > 130 && fc && fw >= 5.5) item('climber', [sd % 4], 0, 0, 0);
      const sw = item('swings', [sd % 3], -(U + 0.4), 0, F.b >= 3.6 ? PI / 2 : 0, { obs: false });
      if (sw) for (const s of [-1.75, 1.75]) { const c = toWorld(sw[0], sw[1], sw[2], s, 0); addObs(c[0], c[1], sw[2] + PI / 2, 0.9, 0.08, 2.3); }
      if (A < 130 || A > 260) item('slide', [(sd >> 3) % 4], U + 0.6, V * 0.5, 0);
      if (A > 200) item('carousel', [], U * 0.5, -(V + 1.2), 0);
      if (A > 150) item('seesaw', [], -U * 0.55, -(V + 0.4), 0);
      for (let k = 0, m = A > 320 ? 3 : A > 110 ? 2 : 1; k < m; k++) item('springRider', [(sd + k) % 2], -U * 0.35 + k * 1.9, V + 0.3, PI / 2);
      if (A > 380) item('sandbox', [], U + 1.4, -(V + 1.2), 0);
      const nb = A > 500 ? 4 : A > 220 ? 3 : A > 100 ? 2 : 1, BP = [[U * 0.45, V + 3.2], [-U * 0.45, -(V + 3.4)], [-(U + 3.8), V * 0.5], [U + 4.2, -V * 0.4]];
      for (let k = 0; k < nb; k++) { const q = item('bench', [1], BP[k][0], BP[k][1], 'c'); if (!q) continue; ctx.spots.push({ x: q[0] + Math.sin(q[2]) * 0.9, y: q[1] - Math.cos(q[2]) * 0.9, label: 'playground' }); if (k === 0) { const c = toWorld(q[0], q[1], q[2], 1.35, 0); if (fit(0.3)(c[0], c[1])) thing('trashCan', [1], c[0], c[1], q[2]); } }
      if (A > 240) item('drinkingFountain', [], U + 2.6, V + 2.2, 'c');
      if (A > 420) { const e = entryEdge(P, 3, false); if (e) { const q = seat(e.mx - e.nx * 1.3, e.my - e.ny * 1.3, 5, (x, y) => !pointInPoly(x, y, P) && ok(x, y, 1.1)); if (q) thing('bikeRack', [], q[0], q[1], Math.atan2(e.ey, e.ex)); } }
      cnt('playground');
    }
  });

  // ================= dog parks: mesh fence with a gate gap, agility course, benches, water =================
  section('dog parks', () => {
    const KINDS = ['ramp', 'hoop', 'tunnel', 'jump', 'poles', 'table'], OB = { ramp: [1.5, 0.45, 1.1], hoop: [0.66, 0.1, 1.4], tunnel: [1.6, 0.5, 0.65], jump: [0.75, 0.1, 0.6], poles: [1.6, 0.06, 1], table: [0.5, 0.5, 0.45] };
    for (const ar of AREAS) {
      if (ar.kind !== 'dog_park') continue; const P = simplify(ar.poly, 0.6), F = frame(P), A = areaOf(P), e = entryEdge(P, 3.5, false);
      polyFence(P, 'mesh', e ? e.k : -1, e ? e.l / 2 - 0.9 : 0, e ? e.l / 2 + 0.9 : 0);
      const fit = r => (x, y) => pointInPoly(x, y, P) && edgeDist(P, x, y) > r + 0.6 && ok(x, y, r) && (!e || hyp(x - e.mx, y - e.my) > r + 1.6), a = F.a - 2, b = F.b - 2, m = A > 420 ? 6 : A > 250 ? 5 : 4;
      for (let k = 0; k < m; k++) { const kind = KINDS[k], q = seat(...F.at(a * (-0.8 + 1.6 * (k + 0.5) / m), b * (k % 2 ? 0.45 : -0.45)), 7, fit(1.5)); if (q) thing('dogAgility', [kind], q[0], q[1], F.ang + (kind === 'hoop' || kind === 'jump' ? PI / 2 : 0), { obs: OB[kind], n: 'dogAgility' }); }
      for (const [u, v] of [[-0.45, 1], [0.45, 1]]) { const q = seat(...F.at(u * F.a, v * (F.b - 1.1)), 7, fit(0.6)); if (q) { const rot = faceRot(F.cx - q[0], F.cy - q[1]); thing('bench', [2], q[0], q[1], rot); ctx.spots.push({ x: q[0] + Math.sin(rot) * 0.9, y: q[1] - Math.cos(rot) * 0.9, label: 'dog_park' }); } }
      if (e) { const g = [e.mx + e.nx * 2.3, e.my + e.ny * 2.3], near = r => (x, y) => pointInPoly(x, y, P) && edgeDist(P, x, y) > r + 0.5 && ok(x, y, r);
        let q = seat(g[0] + e.ex * 2.4, g[1] + e.ey * 2.4, 5, near(0.5)); if (q) thing('drinkingFountain', [], q[0], q[1], faceRot(e.nx, e.ny));
        q = seat(g[0] - e.ex * 2.2, g[1] - e.ey * 2.2, 5, near(0.35)); if (q) thing('trashCan', [2], q[0], q[1], 0); }
      cnt('dog_park');
    }
  });

  // ================= sports pitches: goals or hoops by sport, mesh fence around the big ones, extra court lines =================
  section('pitches', () => {
    for (const ar of AREAS) {
      if (ar.kind !== 'pitch') continue; const P = ar.poly, F = frame(P), A = areaOf(P), sp = ar.sport || (A < 700 ? 'basketball' : 'football'), guessed = !ar.sport && sp === 'basketball';
      const stand = (x, y) => pointInPoly(x, y, P) && !inBuilding(x, y) && roadInfo(x, y).d > 0.8 && !inYard(x, y, 0) && free(x, y, 0.3);
      if (sp === 'skateboard' || sp === 'skate' || sp === 'bmx') { cnt('pitch_plain'); continue; }
      if (sp === 'basketball' || sp === 'multi') {
        const hoop = (u, v, fx, fy) => { const q = F.at(u, v); if (stand(q[0], q[1])) thing('basketHoop', [], q[0], q[1], faceRot(fx, fy)); };
        for (const s of A < 260 ? [1] : [1, -1]) hoop(s * (F.a - 0.6), 0, -F.ux * s, -F.uy * s);
        if (F.b >= 11) for (const s of [1, -1]) for (const t of [1, -1]) hoop(s * F.a * 0.5, t * (F.b - 0.6), F.uy * t, -F.ux * t);
      }
      if (sp === 'football' || sp === 'soccer' || sp === 'multi') {
        const g = clamp(F.b * 2 / 13, 1, 2.3), gz = min(g, 1.5);
        for (const s of [1, -1]) { const q = F.at(s * (F.a - 0.4 - gz), 0); if (stand(q[0], q[1])) thing('footballGoal', [], q[0], q[1], faceRot(-F.ux * s, -F.uy * s), { sx: g, sy: 1 + (g - 1) * 0.22, sz: gz, obs: [1.5 * g, 0.5 * gz, 2], off: [0, -0.5 * gz] }); }
      }
      if (A >= 380) { const Q = simplify(P, 0.6), e = entryEdge(Q, 4, false); polyFence(Q, 'mesh', e ? e.k : -1, e ? e.l / 2 - 1.3 : 0, e ? e.l / 2 + 1.3 : 0);
        for (const u of [-0.4, 0.4]) { const q = seat(...F.at(u * F.a, -(F.b - 1)), 4, (x, y) => stand(x, y) && edgeDist(P, x, y) > 0.8 && ok(x, y, 0.6)); if (q) thing('bench', [2], q[0], q[1], faceRot(F.cx - q[0], F.cy - q[1])); } }
      PAINT.push({ bb: ar.bb, fn(g, X, Y, k, poly) {
        const line = (p, q) => { g.beginPath(); g.moveTo(X(p[0]), Y(p[1])); g.lineTo(X(q[0]), Y(q[1])); g.stroke(); }, box = Q => { poly(Q); g.stroke(); };
        poly(P); g.clip(); g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = max(1.2, 0.22 * k);
        if (guessed) { poly(P); g.fillStyle = '#b9623c'; g.fill(); g.lineWidth = max(1.5, 0.5 * k); g.stroke(); g.lineWidth = max(1.2, 0.22 * k); g.beginPath(); g.arc(X((ar.bb[0] + ar.bb[2]) / 2), Y((ar.bb[1] + ar.bb[3]) / 2), min(ar.bb[2] - ar.bb[0], ar.bb[3] - ar.bb[1]) * 0.14 * k, 0, 7); g.stroke(); }
        line(F.at(0, -F.b), F.at(0, F.b));
        for (const s of [1, -1]) { if (sp === 'basketball' && A >= 260 || sp === 'basketball' && s > 0) { box(quad(F, s * F.a, -1.8, s * (F.a - min(5.8, F.a * 0.42)), 1.8)); g.fillStyle = 'rgba(40,70,120,.35)'; g.fill(); }
          else if (sp !== 'basketball') { const w = F.b * 0.58, d = min(F.a * 0.3, w * 0.8); box(quad(F, s * F.a, -w, s * (F.a - d), w)); box(quad(F, s * F.a, -w * 0.4, s * (F.a - d * 0.4), w * 0.4)); } }
      } });
      cnt('pitch_' + sp);
    }
  });

  // ================= schools: mesh fence around the grounds, gate gap on the street side, warning signs on the street =================
  section('schools', () => {
    for (const ar of AREAS) {
      if (ar.kind !== 'school') continue; const P = simplify(ar.poly, 0.8), A = areaOf(P), e = entryEdge(P, A > 3000 ? 8 : 4, true), gw = A > 3000 ? 2.6 : 1.3;
      polyFence(P, 'mesh', e ? e.k : -1, e ? e.l / 2 - gw : 0, e ? e.l / 2 + gw : 0); cnt('school');
      if (!e) continue;
      let q = seat(e.mx - e.nx * 1.2 + e.ex * (gw + 2.6), e.my - e.ny * 1.2 + e.ey * (gw + 2.6), 5, (x, y) => !pointInPoly(x, y, P) && ok(x, y, 1.1)); if (q) thing('bikeRack', [], q[0], q[1], Math.atan2(e.ey, e.ex));
      q = seat(e.mx - e.nx * 1.1 - e.ex * (gw + 1), e.my - e.ny * 1.1 - e.ey * (gw + 1), 4, (x, y) => !pointInPoly(x, y, P) && ok(x, y, 0.3)); if (q) thing('trashCan', [0], q[0], q[1], 0);
      const rn = roadNear(e.mx, e.my); if (!rn.r || !street(rn.r) || rn.e > 40) continue;
      const s = arcOf(rn.r, rn.qx, rn.qy), L = rlen(rn.r); for (const dir of rn.r.oneway ? [1] : [1, -1]) { const s1 = s - dir * 26; if (s1 > 4 && s1 < L - 4) sign('school', rn.r, s1, dir); }
    }
  });

  // ================= road signs =================
  section('signs', () => {
    // zebra crossings (the stripes are the game's): a sign for each direction just before the stripes
    for (const p of W.points) { if (p.kind !== 'crossing') continue; const q = roadInfo(p.x, p.y); if (!q.r || q.d > 1 || !street(q.r)) continue; const s = arcOf(q.r, p.x, p.y); JN.add(p.x, p.y, [p.x, p.y]);
      for (const dir of q.r.oneway ? [1] : [1, -1]) sign('crosswalk', q.r, s - dir * 2.1, dir, [0, -1.5 * dir, -3 * dir]); }
    for (const nd of NODES.values()) {
      const far = border(nd.x, nd.y, 30);
      // a tertiary road that leaves the map: the speed limit for traffic coming in
      if (nd.arms.length === 1 && far && nd.arms[0].r.kind === 'tertiary') { const a = nd.arms[0], r = a.r, L = rlen(r); if (!r.main && L > 45 && (a.d === 1 || !r.oneway)) sign('speed50', r, cum(r)[a.i] + a.d * 32, a.d); continue; }
      if (nd.arms.length < 3) continue; const ring = nd.arms.some(a => a.r.rb);
      for (const a of nd.arms) {
        const r = a.r, last = r.pts.length - 1; if (!street(r) || r.rb || (a.i !== 0 && a.i !== last) || nd.arms.some(b => b !== a && b.r === r)) continue;
        const others = nd.arms.filter(b => b.r !== r), top = max(...others.map(b => rank(b.r))), wd = max(...others.map(b => b.r.width)), L = rlen(r), s0 = cum(r)[a.i], canIn = a.d === -1 || !r.oneway, canOut = a.d === 1 || !r.oneway;
        const dirOf = b => { const c = cum(b.r)[b.i], q = at(b.r, c + b.d * min(7, rlen(b.r))), l = hyp(q[0] - nd.x, q[1] - nd.y) || 1; return [(q[0] - nd.x) / l, (q[1] - nd.y) / l]; }, da = dirOf(a);
        // the stem of a T: two other arms run on in one line and this one meets them from the side
        const stem = others.some(b => rank(b.r) >= rank(r) && others.some(c => { if (c === b || rank(c.r) < rank(r)) return false; const db = dirOf(b), dc = dirOf(c); return db[0] * dc[0] + db[1] * dc[1] < -0.7 && abs(da[0] * db[0] + da[1] * db[1]) < 0.8; }));
        if (canIn && L > 9) { const kind = ring ? 'yield' : top > rank(r) ? (top >= 4 ? 'stop' : 'yield') : (top === rank(r) && stem ? 'yield' : null);
          if (kind) sign(kind, r, s0 + a.d * (wd / 2 + 2.4), -a.d); if (ring && L > 36) sign('roundabout', r, s0 + a.d * 24, -a.d); }
        if (r.oneway && a.d === -1 && L > 15 && !far) sign('noEntry', r, s0 - 3.6, -1, [0, -2, 2]);            // the far end of a one-way street, seen by someone about to enter it the wrong way
        if (canOut && !r.main && others.some(b => b.r.main && !b.r.rb) && L > 24) sign('speed50', r, s0 + a.d * min(30, L - 6), a.d);            // leaving the main road into the town
      }
    }
    // dead ends: a sign where the last stretch leaves its junction
    for (const nd of NODES.values()) {
      if (nd.arms.length !== 1 || nd.arms[0].r.kind !== 'residential' || border(nd.x, nd.y, 30)) continue;
      let r = nd.arms[0].r, i = nd.arms[0].i, d = nd.arms[0].d, dist = 0, hops = 0;
      for (;;) { const j = i + d; if (j < 0 || j >= r.pts.length) break; dist += hyp(r.pts[j][0] - r.pts[i][0], r.pts[j][1] - r.pts[i][1]); i = j; const n2 = NODES.get(nk(r.pts[i]));
        if (n2.st >= 3) { if (dist >= 45) sign('deadEnd', r, cum(r)[i] - d * 9, -d); break; }
        if (i === 0 || i === r.pts.length - 1) { const nx = n2.arms.find(b => b.r !== r && street(b.r)); if (!nx || hops++ > 4) break; r = nx.r; i = nx.i; d = nx.d; } }
    }
  });

  // ================= speed bumps on residential streets, with their signs =================
  section('bumps', () => {
    for (const r of W.roads) {
      if (r.kind !== 'residential' || !r.drivable || r.rb) continue; const L = rlen(r); if (L < 110) continue; const n = clamp(Math.round(L / 170), 1, 3), R = seeded(hash32('bump' + r.id));
      for (let i = 0; i < n; i++) { const s0 = L * (i + 0.5) / n + (R() - 0.5) * 16; let s = -1;
        for (const sl of [0, 9, -9, 18, -18]) { const t = s0 + sl, q = at(r, t); if (t > 14 && t < L - 14 && !JN.find(q[0], q[1], 16, v => hyp(v[0] - q[0], v[1] - q[1]) < 16)) { s = t; break; } }
        if (s < 0) continue; const q = at(r, s), hw = r.width / 2;
        thing('speedBump', [6], q[0] - q[3] * hw, q[1] + q[2] * hw, Math.atan2(-q[2], q[3]), { h: H(q[0], q[1]) + (window.STREETS && window.STREETS.built ? 0.04 : 0.15), sx: r.width / 6, sy: 1, sz: 1, obs: false });
        JN.add(q[0], q[1], [q[0], q[1]]); for (const dir of r.oneway ? [1] : [1, -1]) sign('bump', r, s - dir * 11, dir);
      }
    }
  });

  // ================= street lamps =================
  if (section('lamps', () => {
    // the twin of a one-way carriageway on its left: the spot in the middle of the median, or null
    const median = (r, s) => { const q = at(r, s), nx = -q[3], ny = q[2], ex = q[0] + nx * (r.width / 2 + 0.3), ey = q[1] + ny * (r.width / 2 + 0.3), o = roadNear(ex, ey, r);
      if (!o.r || !o.r.oneway || o.r.rb || o.r.kind !== 'tertiary' || o.e < 0.9 || o.e > 15 || o.dx * q[2] + o.dy * q[3] > -0.6 || o.nx * nx + o.ny * ny > -0.7) return null;
      const m = r.width / 2 + (o.e + 0.3) / 2; return [q[0] + nx * m, q[1] + ny * m, nx, ny]; };
    for (const r of W.roads) {
      if (!street(r) || r.rb || r.pts.length < 2) continue; const tert = r.kind === 'tertiary', style = r.pav ? 'green' : 'arm', step = r.pav ? 27 : tert ? 34 : 31, gap = r.pav ? 10 : 12; let side = r.park ? -r.park : (hash32('lp' + r.id) & 1 ? 1 : -1), k = 0;
      for (const s of spread(r, step, 6)) {
        if (tert && r.oneway) { const m = median(r, s); if (m) { for (const sl of [0, 4, -4]) { const x = m[0] + m[3] * sl, y = m[1] - m[2] * sl; if (ok(x, y, 0.2, 0.5, 1.7) && lampFar(x, y, 25)) { lampAt('double', x, y, Math.atan2(m[3], m[2])); break; } } continue; } side = 1; }
        else if (tert) side = k++ & 1 ? 1 : -1;            // wide two-way roads: staggered on both sides
        for (const sd of [side, -side]) { const q = kerb(r, s, sd, [0.55, 0.9, 1.3], 0.13, null, 1.7); if (q && lampFar(q[0], q[1], gap)) { lampAt(style, q[0], q[1], Math.atan2(q[2] * sd, -q[3] * sd)); break; } if (sd === -side) cnt('lamp_dropped'); }
      }
    }
  })) ctx.done.lamps = true;

  // ================= dumpsters and recycling on the kerb of residential streets; hydrants and electric boxes =================
  if (section('bins', () => {
    for (const r of W.roads) {
      if (!street(r) || r.rb) continue; const R = seeded(hash32('bin' + r.id)), L = rlen(r), res = r.kind === 'residential';
      const put = (name, args, s, sd, off, rad) => { const q = kerb(r, s, sd, [off], rad, [0]); if (q) thing(name, args, q[0], q[1], faceRot(-q[3] * sd, q[2] * sd)); return !!q; };
      if (res) for (let s = 16 + R() * 34; s < L - 9; s += 62 + R() * 56) { const sd0 = R() < 0.5 ? 1 : -1, extra = R(), kind = R(); let hit = false;
        for (const sd of [sd0, -sd0]) { for (const sl of [0, 4, -4, 8, -8]) { if (!put('dumpster', ['green'], s + sl, sd, 1.05, 0.8)) continue; hit = true; let t = s + sl + 1.7;
            if (extra < 0.3) { if (put('dumpster', [kind < 0.5 ? 'orange' : 'green'], t, sd, 1.05, 0.8)) t += 1.75; }
            if (extra > 0.72) put('recyclingCage', [], t + 0.1, sd, 1.1, 0.85);
            break; } if (hit) break; }
        if (!hit) cnt('bin_dropped'); }
      for (let s = 22 + R() * 70; s < L - 12; s += 150 + R() * 80) { const sd = R() < 0.5 ? 1 : -1; if (!put('hydrant', [], s, sd, 0.5, 0.25)) put('hydrant', [], s + 3, -sd, 0.5, 0.25); }
      for (let s = 45 + R() * 90; s < L - 15; s += 190 + R() * 90) { const sd = R() < 0.5 ? 1 : -1; if (!put('electricBox', [], s, sd, 1.5, 0.6)) put('electricBox', [], s + 4, -sd, 1.5, 0.6); }
    }
  })) ctx.done.bins = true;

  // ================= parks and green areas =================
  section('parks', () => {
    const PARKS = AREAS.filter(a => a.kind === 'park' || a.kind === 'green'); for (const a of PARKS) { a.A = areaOf(a.poly); a.sd = hash32('pk' + Math.round(a.bb[0]) + ',' + Math.round(a.bb[1])); a.nb = 0; }
    const SHADE = ['ficus', 'jacaranda', 'poinciana', 'carob', 'oak', 'olive'], shade = a => SHADE[a.sd % SHADE.length];
    const parkAt = (x, y) => PARKS.find(a => (a.kind === 'park' || a.A < 5000) && inArea(a, x, y));
    const soft = (a, r) => (x, y) => inArea(a, x, y) && edgeDist(a.poly, x, y) > r * 0.6 && !HARD.some(h => inArea(h, x, y)) && ok(x, y, r) && PATHS.near(x, y).d > r * 0.5 + 0.3;
    const bench = (a, x, y, rot, v) => { thing('bench', [v || 0], x, y, rot); SEATS.add(x, y, [x, y]); a.nb++; if (a.nb % 3 === 1) ctx.spots.push({ x: x + Math.sin(rot) * 0.9, y: y - Math.cos(rot) * 0.9, label: 'bench' }); };
    // along the footpaths: park lamps, benches facing the path, a bin by some benches, a shade tree behind others
    for (const r of WALKS) {
      if (r.kind !== 'footway' && r.kind !== 'path') continue; let j = 0; const h0 = hash32('pf' + r.id) & 1;
      for (const s of spread(r, 11, 4)) {
        const q = at(r, s), a = parkAt(q[0], q[1]), sd = ((j >> 1) + h0) & 1 ? 1 : -1, off = r.width / 2, side = (o, sg) => [q[0] + q[3] * sg * (off + o), q[1] - q[2] * sg * (off + o)]; j++;
        if (!a) { if (r.kind === 'footway' && j % 3 === 0) { const p = side(0.7, sd); if (roadInfo(p[0], p[1]).d > 3.5 && ok(p[0], p[1], 0.2) && PATHS.near(p[0], p[1], r).d > 0.4 && lampFar(p[0], p[1], 20)) lampAt('park', p[0], p[1], 0); } continue; }
        if (j % 2 === 0) { const p = side(0.8, sd); if (soft(a, 0.2)(p[0], p[1]) && lampFar(p[0], p[1], 15)) lampAt('park', p[0], p[1], 0); }
        else if (j % 4 === 1) { const p = side(0.95, -sd), rot = faceRot(-q[3] * -sd, q[2] * -sd); if (soft(a, 0.7)(p[0], p[1]) && !SEATS.find(p[0], p[1], 20, v => hyp(v[0] - p[0], v[1] - p[1]) < 20)) { bench(a, p[0], p[1], rot, a.sd % 2);
            if (a.nb % 2 === 1) { const c = toWorld(p[0], p[1], rot, 1.4, 0); if (soft(a, 0.3)(c[0], c[1])) thing('trashCan', [a.sd % 3], c[0], c[1], rot); }
            else { const c = toWorld(p[0], p[1], rot, 0, -2.6); tree(shade(a), c[0], c[1], 0.85, 5); } } }
      }
    }
    for (const a of PARKS) {
      if (a.kind !== 'park' && a.A > 3000) continue; const P = a.poly, F = frame(P);
      // entrances: planters flank the footpaths that cross the boundary
      if (a.A >= 350) { const ent = [];
        for (let k = 0; k < P.length && ent.length < 3; k++) { const p = P[k], q = P[(k + 1) % P.length], l = hyp(q[0] - p[0], q[1] - p[1]); if (l < 3) continue; const ex = (q[0] - p[0]) / l, ey = (q[1] - p[1]) / l;
          for (const c of pathCrossings(p, q)) { const x = p[0] + ex * c.t * l, y = p[1] + ey * c.t * l; if (ent.length >= 3 || ent.some(v => hyp(v[0] - x, v[1] - y) < 9)) continue; let nx = -ey, ny = ex; if (!pointInPoly(x + nx, y + ny, P)) { nx = -nx; ny = -ny; } ent.push([x, y]);
            for (const sg of [1, -1]) { const ox = x + ex * sg * (c.w / 2 + 0.7) + nx * 1.1, oy = y + ey * sg * (c.w / 2 + 0.7) + ny * 1.1; if (soft(a, 1.1)(ox + ex * sg * 1.25, oy + ey * sg * 1.25)) thing('planterBox', [2.5, a.sd % 3], ox, oy, Math.atan2(ey * sg, ex * sg), { off: [1.25, 0] }); }
            if (a.A > 2500 && ent.length === 1) { const g = seat(x + ex * (c.w / 2 + 5) + nx * 1.4, y + ey * (c.w / 2 + 5) + ny * 1.4, 4, soft(a, 1.1)); if (g) thing('bikeRack', [], g[0], g[1], Math.atan2(ey, ex)); } } } }
      // a place to sit in the middle: scored by distance to the edge, close to (but off) a path
      const spots = need => { const st = clamp(Math.sqrt(a.A) / 9, 2, 6), c = [], f = soft(a, need);
        for (let x = a.bb[0] + st / 2; x < a.bb[2]; x += st) for (let y = a.bb[1] + st / 2; y < a.bb[3]; y += st) { if (!f(x, y)) continue; const e = edgeDist(P, x, y), pd = PATHS.near(x, y).d; if (e < need + 1 || pd < need + 0.6) continue; c.push([x, y, min(e, 12) - abs(min(pd, 6) - (need + 1.5)) * 0.5]); }
        return c.sort((p, q) => q[2] - p[2] || p[0] - q[0] || p[1] - q[1]); };
      const a0 = (a.sd >> 3) % 628 / 100, round = (x, y, m, d, f) => { for (let k = 0; k < m; k++) { const t = a0 + k * 2 * PI / m; f(x + Math.cos(t) * d, y + Math.sin(t) * d, k); } };
      let c1 = null;
      if (a.A >= 1500) { const c = spots(3.2)[0]; if (c) { c1 = c;            // picnic corner: a pergola over the first table, more tables beside it, shade trees around
          const pg = KH && KH.pergola ? kitPool('td:pergola:' + a.sd % 4, () => KH.pergola(5, 3.5, 2.6, a.sd % 4), null, 200, { shadow: !ctx.TOUCH }) : null;
          if (pg) { pg.addAt(c[0], c[1], max(H(c[0], c[1]), H(c[0] + F.ux * 2, c[1] + F.uy * 2), H(c[0] - F.ux * 2, c[1] - F.uy * 2)), F.ang); cnt('pergola'); for (const u of [-2.38, 2.38]) for (const v of [-1.63, 1.63]) { const q = toWorld(c[0], c[1], F.ang, u, v); addObs(q[0], q[1], F.ang, 0.09, 0.09, 99); } }
          thing('picnicTable', [], c[0], c[1], F.ang);
          for (const u of a.A > 3500 ? [-5, 5] : [5]) { const q = seat(c[0] + F.ux * u, c[1] + F.uy * u, 3, soft(a, 1.2)); if (q) thing('picnicTable', [], q[0], q[1], F.ang + (u > 0 ? 0.3 : -0.25)); }
          let q = seat(c[0] - F.uy * 3.2 + F.ux * 2.2, c[1] + F.ux * 3.2 + F.uy * 2.2, 3, soft(a, 0.35)); if (q) thing('trashCan', [a.sd % 3], q[0], q[1], 0);
          if (a.A > 3000) { q = seat(c[0] - F.uy * 3.2 - F.ux * 2.2, c[1] + F.ux * 3.2 - F.uy * 2.2, 3, soft(a, 0.5)); if (q) thing('drinkingFountain', [], q[0], q[1], F.ang); }
          round(c[0], c[1], 3, 6.3, (x, y) => tree(shade(a), x, y, 0.9, 4.5)); const lp = [c[0] + Math.cos(a0 + 1) * 4.4, c[1] + Math.sin(a0 + 1) * 4.4]; if (soft(a, 0.2)(lp[0], lp[1]) && lampFar(lp[0], lp[1], 10)) lampAt('park', lp[0], lp[1], 0); } }
      else if (a.A >= 500) { const c = spots(3)[0]; if (c) { c1 = c;            // sitting circle: three benches around a tree
          round(c[0], c[1], 3, 2.5, (x, y) => { if (soft(a, 0.5)(x, y)) bench(a, x, y, faceRot(c[0] - x, c[1] - y), 1); });
          if (!tree(shade(a), c[0], c[1], 0.9, 3.5)) thing('planterBox', [2.5, a.sd % 3], c[0] - Math.cos(a0) * 1.25, c[1] - Math.sin(a0) * 1.25, a0, { off: [1.25, 0] });
          const t = [c[0] + Math.cos(a0 + PI / 3) * 3, c[1] + Math.sin(a0 + PI / 3) * 3]; if (soft(a, 0.3)(t[0], t[1])) thing('trashCan', [a.sd % 3], t[0], t[1], 0);
          const lp = [c[0] + Math.cos(a0 + PI) * 3.2, c[1] + Math.sin(a0 + PI) * 3.2]; if (soft(a, 0.2)(lp[0], lp[1]) && lampFar(lp[0], lp[1], 10)) lampAt('park', lp[0], lp[1], 0); } }
      if (a.A >= 4000 && c1 && a.kind === 'park') { const c = spots(3.4).find(v => hyp(v[0] - c1[0], v[1] - c1[1]) > 18); if (c) {            // outdoor gym on a rubber pad
          lay(pool('rubberFloor', [8, 8, 4]), c[0], c[1], a0, 3, 0.06, 0.78, 1, 0.78); cnt('rubberFloor');
          round(c[0], c[1], 3, 1.9, (x, y, k) => { if (soft(a, 0.5)(x, y)) thing('outdoorGym', [k], x, y, faceRot(c[0] - x, c[1] - y)); });
          const q = seat(c[0] + Math.cos(a0 + 1) * 4.4, c[1] + Math.sin(a0 + 1) * 4.4, 2.5, soft(a, 0.7)); if (q) bench(a, q[0], q[1], faceRot(c[0] - q[0], c[1] - q[1]), 2); } }
      // nothing to sit on yet: a bench or two just inside the edge that faces the street, with a bin and a lamp
      if (!a.nb && a.A >= 60) { const e = entryEdge(P, 3, false); if (e && e.d < 14) { const m = a.A > 260 ? [-2.2, 2.2] : [0];
          m.forEach((u, k) => { const q = seat(e.mx + e.nx * 1.7 + e.ex * u, e.my + e.ny * 1.7 + e.ey * u, 4, soft(a, 0.7)); if (!q) return; const rot = faceRot(F.cx - q[0] || 1, F.cy - q[1]); bench(a, q[0], q[1], rot, a.sd % 2);
            if (k === 0) { const c = toWorld(q[0], q[1], rot, -1.4, 0); if (soft(a, 0.3)(c[0], c[1])) thing('trashCan', [a.sd % 3], c[0], c[1], rot); const lp = toWorld(q[0], q[1], rot, 1.5, -0.6); if (a.A > 150 && soft(a, 0.2)(lp[0], lp[1]) && lampFar(lp[0], lp[1], 12)) lampAt('park', lp[0], lp[1], 0); } }); } }
      cnt('park');
    }
    // bollards where a footpath meets a street: two posts keep cars out
    for (const r of WALKS) {
      if (r.kind !== 'footway' && r.kind !== 'path') continue; const L = rlen(r); if (L < 8) continue;
      for (const end of [0, 1]) { const e = at(r, end ? L : 0), q0 = roadInfo(e[0], e[1]); if (!q0.r || !street(q0.r) || q0.d > 0.6) continue;
        for (let t = 0.8; t < min(9, L / 2); t += 0.4) { const q = at(r, end ? L - t : t); if (roadInfo(q[0], q[1]).d < 1) continue;
          for (const sg of [1, -1]) { const x = q[0] + q[3] * sg * 0.62, y = q[1] - q[2] * sg * 0.62; if (ok(x, y, 0.12, 0.6)) thing('bollard', [], x, y, 0); } break; } }
    }
  });

  // ================= parking areas: empty bays get their lines too, one blue disabled bay per car park, a parking sign =================
  section('parking', () => {
    const LOTS = AREAS.filter(a => a.kind === 'parking'), bays = [], slot = (x, y) => (ctx.PSLOTS || []).some(s => s.kind === 'lot' && abs(s.x - x) < 0.6 && abs(s.y - y) < 0.6);
    for (const r of W.roads) {            // the same bay grid the game uses for the cars it parks along parking aisles
      if (!r.drivable || r.rb || r.kind !== 'service') continue; const mid = r.pts[(r.pts.length / 2) | 0]; if (r.svc !== 'parking_aisle' && !LOTS.some(a => inArea(a, mid[0], mid[1]))) continue;
      const p = ctx.densify(r.pts, 0.8);
      for (let k = 4; k < p.length - 4; k += 3) for (const sd of [1, -1]) { const a = p[k], b = p[k + 1], l = hyp(b[0] - a[0], b[1] - a[1]) || 1, dx = (b[0] - a[0]) / l, dy = (b[1] - a[1]) / l, x = a[0] + dy * sd * (r.width / 2 + 2.5), y = a[1] - dx * sd * (r.width / 2 + 2.5);
        if (inBuilding(x, y) || roadNear(x, y, r).e < 1.4 || inYard(x, y, 0.5)) continue; bays.push({ x, y, cx: dy * sd, cy: -dx * sd, lot: LOTS.find(a => inArea(a, x, y)) || null, aisle: true }); }
    }
    for (const ar of LOTS) {            // a car park without a mapped aisle: one row along its longest edge
      if (bays.some(b => b.lot === ar)) continue; const P = ar.poly; let best = null, bl = 0, cx = 0, cy = 0;
      for (let k = 0; k < P.length; k++) { const a = P[k], b = P[(k + 1) % P.length], l = hyp(b[0] - a[0], b[1] - a[1]); if (l > bl) { bl = l; best = [a, b]; } cx += a[0] / P.length; cy += a[1] / P.length; }
      const a = best[0], dx = (best[1][0] - a[0]) / bl, dy = (best[1][1] - a[1]) / bl; let nx = dy, ny = -dx; if ((cx - a[0]) * nx + (cy - a[1]) * ny < 0) { nx = -nx; ny = -ny; }
      for (let t = 2; t < bl - 2; t += 2.7) { const x = a[0] + dx * t + nx * 3, y = a[1] + dy * t + ny * 3; if (pointInPoly(x, y, P) && !inBuilding(x, y)) bays.push({ x, y, cx: -nx, cy: -ny, lot: ar }); }
    }
    cnt('bay', bays.length);
    // the disabled bay: the empty bay closest to a public building or shop (else to the middle of the car park)
    const PUB = W.buildings.filter(b => b.kind !== 'house' && b.c);
    for (const ar of LOTS) { const mine = bays.filter(b => b.lot === ar && !slot(b.x, b.y)); if (!mine.length) continue; const mx = (ar.bb[0] + ar.bb[2]) / 2, my = (ar.bb[1] + ar.bb[3]) / 2;
      let tgt = [mx, my], td = 70; for (const b of PUB) { const d = hyp(b.c[0] - mx, b.c[1] - my); if (d < td) { td = d; tgt = b.c; } }
      const b = mine.reduce((p, q) => hyp(q.x - tgt[0], q.y - tgt[1]) < hyp(p.x - tgt[0], p.y - tgt[1]) ? q : p); b.blue = true; cnt('disabledBay');
      const sx = b.x + b.cx * 3.1, sy = b.y + b.cy * 3.1; if (ok(sx, sy, 0.12, 0.6)) thing('roadSign', ['parking'], sx, sy, faceRot(-b.cx, -b.cy), { n: 'sign_parking' }); }
    const G = Grid(48); for (const b of bays) G.add(b.x, b.y, b);
    PAINT.push({ bb: [-1e9, -1e9, 1e9, 1e9], fn(g, X, Y, k, poly, box) {
      g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = max(1, 0.14 * k); const mx = (box.x0 + box.x1) / 2, my = (box.y0 + box.y1) / 2, R = (box.x1 - box.x0) / 2 + 6;
      G.find(mx, my, R, b => { if (abs(b.x - mx) > R || abs(b.y - my) > R) return false; const px = -b.cy, py = b.cx;            // (cx, cy): bay axis, (px, py): across it
        if (b.blue) { poly([[b.x - b.cx * 2.4 - px * 1.2, b.y - b.cy * 2.4 - py * 1.2], [b.x + b.cx * 2.4 - px * 1.2, b.y + b.cy * 2.4 - py * 1.2], [b.x + b.cx * 2.4 + px * 1.2, b.y + b.cy * 2.4 + py * 1.2], [b.x - b.cx * 2.4 + px * 1.2, b.y - b.cy * 2.4 + py * 1.2]]); g.fillStyle = '#2f62b8'; g.fill();
          g.fillStyle = '#f4f4f0'; g.beginPath(); g.arc(X(b.x + b.cx * 0.55), Y(b.y + b.cy * 0.55), 0.28 * k, 0, 7); g.fill(); g.save(); g.lineWidth = max(1.5, 0.2 * k); g.strokeStyle = '#f4f4f0'; g.beginPath(); g.arc(X(b.x - b.cx * 0.35), Y(b.y - b.cy * 0.35), 0.55 * k, 0, 7); g.stroke(); g.restore(); }
        for (const s of [-1.3, 1.3]) { g.beginPath(); g.moveTo(X(b.x - b.cx * 2.5 + px * s), Y(b.y - b.cy * 2.5 + py * s)); g.lineTo(X(b.x + b.cx * 2.5 + px * s), Y(b.y + b.cy * 2.5 + py * s)); g.stroke(); } return false; });
    } });
  });

  ctx.groundPaint.push((g, X, Y, k, box, poly) => { for (const j of PAINT) { if (j.bb[0] > box.x1 || j.bb[2] < box.x0 || j.bb[1] > box.y1 || j.bb[3] < box.y0) continue; g.save(); try { j.fn(g, X, Y, k, poly, box); } finally { g.restore(); } } });
  window.__dress = N; console.info('[dress]', JSON.stringify(N));
};
