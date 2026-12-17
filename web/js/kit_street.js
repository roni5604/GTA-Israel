/* kit_street.js - street furniture, playgrounds, road signs, road markings and trees for the town of
   Kochav Yair - Tzur Yigal. three.js r128, classic script, no build step. Contract: docs/kits_interface.md
   ("Rules for all kits" and "Kit 2"). Defines window.KITS.

   Conventions
   - Metres, Y up, every piece stands on y = 0, front is +Z, long pieces run along +X from x = 0.
   - Every piece is ONE non-indexed BufferGeometry with position / normal / color (linear vertex colours for
     MeshLambertMaterial({ vertexColors: true }) with renderer.outputEncoding = sRGBEncoding). No textures.
   - Single sided material (FrontSide) is assumed: thin things (palm fronds, sails, sign plates, nets) carry
     explicit back faces, so nothing in here needs DoubleSide.
   - Deterministic (seeded random only), cached by argument key, never mutated after return.
   - Trees: KITS.tree(species, variant, lod). Crowns are clusters of jittered icosahedron blobs. Triangles that
     are buried inside neighbouring blobs are dropped, and the shading is painted into the vertex colours:
     lighter towards the top and the outside, darker on undersides and in the creases between blobs (a cheap
     ambient occlusion), plus a slight tint per blob. Normals are bent towards the crown centre so a crown
     shades as one soft volume. lod 0 <= 320 triangles, lod 1 <= 48 triangles (checked in KITS.selfTest()).

   API (everything returns a cached BufferGeometry unless noted)
   - Discrete objects are centred on the origin in x and z. Pieces with a length argument run along +X from x = 0.
   - KITS.TREES = { species: { h, r, trunkR, kind, variants: [{ h, r }, { h, r }] } }, KITS.SPECIES = names,
     KITS.tree(species, variant 0|1, lod 0|1). Species: olive pine cypress datePalm fanPalm ficus jacaranda poinciana
     citrus carob eucalyptus oak pomegranate bougainTree cactus agave bushRound lawnTuft.
   - KITS.lamp(style) -> { geo, headX, headY, heads: [{ x, y, z }] }; style 'arm' | 'double' | 'park' | 'green'.
   - bench(seed) busShelter(seed) trashCan(seed) bollard() hydrant() dumpster(color) recyclingCage() bottleBank()
     electricBox() postBox() phonePole() bikeRack() planterBox(len, seed) roundaboutCentre(r, seed) speedBump(w) kerbRamp()
   - roadSign(kind): stop yield crosswalk roundabout noEntry speed30 speed50 bump parking school deadEnd
   - parkingBays(n, bayW, bayD, angleDeg) crosswalk(w, len) arrow(kind) disabledBay()
   - slide(seed) swings(seed) seesaw() climber(seed) springRider(seed) carousel() sandbox() picnicTable()
     drinkingFountain() outdoorGym(seed) basketHoop() footballGoal() dogAgility(kind) shadeSail(w, d, seed)
     rubberFloor(w, d, seed)
   - KITS.list() -> [{ name, args }], KITS.selfTest() -> [{ name, args, tris, budget, ok }]. */
(function () {
  'use strict';
  const T = THREE, PI = Math.PI, TAU = PI * 2, DEG = PI / 180;
  const min = Math.min, max = Math.max, abs = Math.abs, sin = Math.sin, cos = Math.cos, hypot = Math.hypot, sqrt = Math.sqrt;

  // ------------------------------------------------------------------ small helpers
  function rng(seed) {                                           // mulberry32
    let s = (seed | 0) + 0x9e3779b9 | 0;
    return function () { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h | 0; }
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const LC = new Map();
  function lin(hex) { let c = LC.get(hex); if (!c) { const k = new T.Color(hex).convertSRGBToLinear(); LC.set(hex, c = [k.r, k.g, k.b]); } return c; }
  const C = c => typeof c === 'number' ? lin(c) : c;                    // hex (sRGB) or linear [r,g,b] -> linear [r,g,b]
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const mulc = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const scl = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const nrm = a => { const l = hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const M = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
    new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz)), new T.Vector3(sx, sy, sz));
  // three-stop colour ramp { dk, md, lt } (linear), L in 0..1
  const ramp = (p, L) => L < 0.5 ? mix(p.dk, p.md, max(0, L) * 2) : mix(p.md, p.lt, min(1, L) * 2 - 1);
  const pal = (dk, md, lt) => ({ dk: lin(dk), md: lin(md), lt: lin(lt) });

  // ------------------------------------------------------------------ geometry builder
  // Emits raw triangles (counter-clockwise = front). Colours are hex or linear [r,g,b]. An optional matrix
  // stack (xf) places sub-assemblies.
  function G() { this.p = []; this.n = []; this.c = []; this.M = null; this.N = null; this.flip = false; }
  G.prototype.xf = function (m, fn) {
    const pm = this.M, pn = this.N, pf = this.flip;
    this.M = pm ? pm.clone().multiply(m) : m; this.N = new T.Matrix3().getNormalMatrix(this.M); this.flip = this.M.determinant() < 0;
    fn(this); this.M = pm; this.N = pn; this.flip = pf; return this;
  };
  G.prototype.tri = function (a, b, c, ca, cb, cc, na, nb, nc) {
    if (this.M) {
      const e = this.M.elements, f = p => [e[0] * p[0] + e[4] * p[1] + e[8] * p[2] + e[12], e[1] * p[0] + e[5] * p[1] + e[9] * p[2] + e[13], e[2] * p[0] + e[6] * p[1] + e[10] * p[2] + e[14]];
      a = f(a); b = f(b); c = f(c);
      if (na) { const q = this.N.elements, h = v => nrm([q[0] * v[0] + q[3] * v[1] + q[6] * v[2], q[1] * v[0] + q[4] * v[1] + q[7] * v[2], q[2] * v[0] + q[5] * v[1] + q[8] * v[2]]); na = h(na); nb = h(nb); nc = h(nc); }
      if (this.flip) { let t = b; b = c; c = t; t = cb; cb = cc; cc = t; t = nb; nb = nc; nc = t; }
    }
    if (!na) { na = nb = nc = nrm(cross(sub(b, a), sub(c, a))); }
    ca = C(ca); cb = cb === undefined ? ca : C(cb); cc = cc === undefined ? ca : C(cc);
    this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.n.push(na[0], na[1], na[2], nb[0], nb[1], nb[2], nc[0], nc[1], nc[2]);
    this.c.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
    return this;
  };
  // quad a,b,c,d counter-clockwise; colours: one, or four
  G.prototype.quad = function (a, b, c, d, c1, c2, c3, c4) {
    if (c2 === undefined) { c2 = c3 = c4 = c1; }
    return this.tri(a, b, c, c1, c2, c3).tri(a, c, d, c1, c3, c4);
  };
  // double faced quad / triangle (back face may get its own colour)
  G.prototype.quad2 = function (a, b, c, d, cf, cb) { this.quad(a, b, c, d, cf); return this.quad(d, c, b, a, cb === undefined ? cf : cb); };
  G.prototype.tri2 = function (a, b, c, cf, cb) { this.tri(a, b, c, cf); return this.tri(c, b, a, cb === undefined ? cf : cb); };
  // convex polygon fan (points counter-clockwise), opts: dbl
  G.prototype.fan = function (pts, col, dbl, colBack) {
    for (let i = 1; i < pts.length - 1; i++) { this.tri(pts[0], pts[i], pts[i + 1], col); if (dbl) this.tri(pts[i + 1], pts[i], pts[0], colBack === undefined ? col : colBack); }
    return this;
  };
  // axis aligned box by centre and size. o: skip = letters of faces to leave out (r +x, l -x, t +y, b -y, f +z, k -z),
  // top = colour of the top vertices (vertical gradient), tx / tz = taper of the top, ry = rotation about Y
  G.prototype.box = function (cx, cy, cz, sx, sy, sz, col, o) {
    o = o || {};
    if (o.ry) { const oo = Object.assign({}, o); oo.ry = 0; return this.xf(M(cx, cy, cz, 0, o.ry, 0), g => g.box(0, 0, 0, sx, sy, sz, col, oo)); }
    const skip = o.skip === undefined ? 'b' : o.skip, cb = C(col), ct = o.top !== undefined ? C(o.top) : cb, tx = o.tx === undefined ? 1 : o.tx, tz = o.tz === undefined ? 1 : o.tz;
    const hx = sx / 2, hy = sy / 2, hz = sz / 2, y0 = cy - hy, y1 = cy + hy;
    const A = [cx - hx, y0, cz - hz], B = [cx + hx, y0, cz - hz], Cc = [cx + hx, y0, cz + hz], D = [cx - hx, y0, cz + hz];
    const E = [cx - hx * tx, y1, cz - hz * tz], F = [cx + hx * tx, y1, cz - hz * tz], Gg = [cx + hx * tx, y1, cz + hz * tz], H = [cx - hx * tx, y1, cz + hz * tz];
    if (skip.indexOf('f') < 0) this.quad(D, Cc, Gg, H, cb, cb, ct, ct);
    if (skip.indexOf('k') < 0) this.quad(B, A, E, F, cb, cb, ct, ct);
    if (skip.indexOf('r') < 0) this.quad(Cc, B, F, Gg, cb, cb, ct, ct);
    if (skip.indexOf('l') < 0) this.quad(A, D, H, E, cb, cb, ct, ct);
    if (skip.indexOf('t') < 0) this.quad(H, Gg, F, E, o.topFace !== undefined ? C(o.topFace) : ct);
    if (skip.indexOf('b') < 0) this.quad(A, B, Cc, D, cb);
    return this;
  };
  // vertical (tapered) cylinder from y0 up by h. o: caps ('t', 'b', 'tb', ''), top = colour of top ring, ph = phase, flat = faceted
  G.prototype.cyl = function (cx, y0, cz, r0, r1, h, n, col, o) {
    o = o || {}; const caps = o.caps === undefined ? 't' : o.caps, cb = C(col), ct = o.top !== undefined ? C(o.top) : cb, ph = o.ph || 0;
    const sl = (r0 - r1) / h, bt = [], tp = [], nn = [];
    for (let k = 0; k < n; k++) {
      const a = ph + k / n * TAU, cs = cos(a), sn = sin(a);
      bt.push([cx + r0 * cs, y0, cz + r0 * sn]); tp.push([cx + r1 * cs, y0 + h, cz + r1 * sn]); nn.push(nrm([cs, sl, sn]));
    }
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      if (o.flat) { if (r1 > 0) this.quad(bt[j], bt[k], tp[k], tp[j], cb, cb, ct, ct); else this.tri(bt[j], bt[k], tp[k], cb, cb, ct); }
      else if (r1 > 0) { this.tri(bt[j], bt[k], tp[k], cb, cb, ct, nn[j], nn[k], nn[k]); this.tri(bt[j], tp[k], tp[j], cb, ct, ct, nn[j], nn[k], nn[j]); }
      else this.tri(bt[j], bt[k], [cx, y0 + h, cz], cb, cb, ct, nn[j], nn[k], nrm(add(nn[j], nn[k])));
    }
    if (caps.indexOf('t') >= 0 && r1 > 0) for (let k = 1; k < n - 1; k++) this.tri(tp[0], tp[k + 1], tp[k], o.capCol !== undefined ? o.capCol : ct);
    if (caps.indexOf('b') >= 0) for (let k = 1; k < n - 1; k++) this.tri(bt[0], bt[k], bt[k + 1], cb);
    return this;
  };
  // surface of revolution about Y. prof = [[r, y, col], ...] bottom to top. o: ph, caps, flat, jit (radial jitter with o.rnd)
  G.prototype.lathe = function (prof, n, o) {
    o = o || {}; const caps = o.caps || '', rings = [], m = prof.length;
    for (let i = 0; i < m; i++) {
      const ring = [], r = prof[i][0], y = prof[i][1], ph = (o.ph || 0) + (o.stagger ? i * PI / n : 0);
      for (let k = 0; k < n; k++) { const a = ph + k / n * TAU, rr = r * (o.jit ? 1 + (o.rnd() - 0.5) * 2 * o.jit : 1); ring.push([rr * cos(a), y, rr * sin(a)]); }
      rings.push(ring);
    }
    const nor = (i, k) => {                                      // smooth normal from neighbours
      const a = prof[max(0, i - 1)], b = prof[min(m - 1, i + 1)], dr = b[0] - a[0], dy = b[1] - a[1], p = rings[i][k], l = hypot(p[0], p[2]) || 1;
      return nrm([p[0] / l * dy, -dr, p[2] / l * dy]);
    };
    for (let i = 0; i < m - 1; i++) for (let k = 0; k < n; k++) {
      const j = (k + 1) % n, a = rings[i][j], b = rings[i][k], c = rings[i + 1][k], d = rings[i + 1][j], c0 = C(prof[i][2]), c1 = C(prof[i + 1][2]);
      if (o.flat) { if (prof[i][0] > 0) this.tri(a, b, c, c0, c0, c1); if (prof[i + 1][0] > 0) this.tri(a, c, d, c0, c1, c1); }
      else {
        if (prof[i][0] > 0) this.tri(a, b, c, c0, c0, c1, nor(i, j), nor(i, k), nor(i + 1, k));
        if (prof[i + 1][0] > 0) this.tri(a, c, d, c0, c1, c1, nor(i, j), nor(i + 1, k), nor(i + 1, j));
      }
    }
    if (caps.indexOf('t') >= 0) { const tp = rings[m - 1]; for (let k = 1; k < n - 1; k++) this.tri(tp[0], tp[k + 1], tp[k], prof[m - 1][2]); }
    if (caps.indexOf('b') >= 0) { const bt = rings[0]; for (let k = 1; k < n - 1; k++) this.tri(bt[0], bt[k], bt[k + 1], prof[0][2]); }
    return this;
  };
  // tube along a polyline. rad = radius per point (0 at the end = pointed tip), cols = colour or colour per point.
  // o: ph, gn (radial noise, needs o.rnd), capEnd, capStart, flat
  G.prototype.tube = function (pts, rad, n, cols, o) {
    o = o || {}; const m = pts.length, rings = [], nor = [];
    let u = null;
    for (let i = 0; i < m; i++) {
      const t = nrm(sub(pts[min(m - 1, i + 1)], pts[max(0, i - 1)]));
      if (!u) u = abs(t[0]) < 0.8 ? [1, 0, 0] : [0, 0, 1];
      u = nrm(sub(u, scl(t, dot(u, t)))); const v = cross(u, t), ring = [], rn = [];
      for (let k = 0; k < n; k++) {
        const a = (o.ph || 0) + k / n * TAU, cs = cos(a), sn = sin(a), d = [u[0] * cs + v[0] * sn, u[1] * cs + v[1] * sn, u[2] * cs + v[2] * sn];
        const r = rad[i] * (o.gn ? 1 + (o.rnd() - 0.5) * 2 * o.gn : 1);
        ring.push([pts[i][0] + d[0] * r, pts[i][1] + d[1] * r, pts[i][2] + d[2] * r]); rn.push(d);
      }
      rings.push(ring); nor.push(rn);
    }
    const col = i => Array.isArray(cols) && Array.isArray(cols[0]) ? cols[i] : C(cols);
    for (let i = 0; i < m - 1; i++) for (let k = 0; k < n; k++) {
      const j = (k + 1) % n, a = rings[i][j], b = rings[i][k], c = rings[i + 1][k], d = rings[i + 1][j], c0 = col(i), c1 = col(i + 1);
      if (o.flat) { this.tri(a, b, c, c0, c0, c1); if (rad[i + 1] > 0) this.tri(a, c, d, c0, c1, c1); }
      else { this.tri(a, b, c, c0, c0, c1, nor[i][j], nor[i][k], nor[i + 1][k]); if (rad[i + 1] > 0) this.tri(a, c, d, c0, c1, c1, nor[i][j], nor[i + 1][k], nor[i + 1][j]); }
    }
    if (o.capEnd) { const tp = rings[m - 1]; for (let k = 1; k < n - 1; k++) this.tri(tp[0], tp[k + 1], tp[k], col(m - 1)); }
    if (o.capStart) { const bt = rings[0]; for (let k = 1; k < n - 1; k++) this.tri(bt[0], bt[k], bt[k + 1], col(0)); }
    return this;
  };
  // any THREE geometry, optionally transformed, one colour (or gradient bottom to top with o.top)
  G.prototype.geo = function (geo, col, m, o) {
    const g = geo.index ? geo.toNonIndexed() : geo, p = g.attributes.position.array, nn = g.attributes.normal ? g.attributes.normal.array : null, c = C(col);
    const run = () => { for (let i = 0; i < p.length; i += 9) {
      const a = [p[i], p[i + 1], p[i + 2]], b = [p[i + 3], p[i + 4], p[i + 5]], d = [p[i + 6], p[i + 7], p[i + 8]];
      if (nn && !(o && o.flat)) this.tri(a, b, d, c, c, c, [nn[i], nn[i + 1], nn[i + 2]], [nn[i + 3], nn[i + 4], nn[i + 5]], [nn[i + 6], nn[i + 7], nn[i + 8]]); else this.tri(a, b, d, c);
    } };
    if (m) this.xf(m, run); else run();
    return this;
  };
  // flat rectangle facing up at height y (x0..x1, z0..z1)
  G.prototype.flat = function (x0, z0, x1, z1, y, col) { return this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], col); };
  // flat polygon facing up from [[x,z], ...] in any winding
  G.prototype.gpoly = function (pts, y, col) {
    let ar = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; ar += a[0] * b[1] - b[0] * a[1]; }
    const q = (ar > 0 ? pts.slice().reverse() : pts).map(p => [p[0], y, p[1]]);
    return this.fan(q, col);
  };
  // single faced triangle or quad wound so that its normal points along ref
  G.prototype.face = function (pts, cols, ref) {
    const n = cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]));
    if (!Array.isArray(cols) || !cols.some(c => Array.isArray(c) || c > 2)) cols = pts.map(() => cols);     // one colour (hex or linear rgb) or one per point
    if (dot(n, ref) < 0) { pts = pts.slice().reverse(); cols = cols.slice().reverse(); }
    this.tri(pts[0], pts[1], pts[2], cols[0], cols[1], cols[2]);
    if (pts.length > 3) this.tri(pts[0], pts[2], pts[3], cols[0], cols[2], cols[3]);
    return this;
  };
  // double faced leaf (3 or 4 points): the face that looks up gets cols, the other one cols * under
  G.prototype.leaf = function (pts, cols, under) {
    const n = cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])), cu = cols.map(c => mulc(C(c), under));
    this.face(pts, cols, n[1] >= 0 ? n : scl(n, -1));
    return this.face(pts, cu, n[1] >= 0 ? scl(n, -1) : n);
  };
  Object.defineProperty(G.prototype, 'tris', { get: function () { return this.p.length / 9; } });
  G.prototype.build = function (scale) {
    const g = new T.BufferGeometry(), p = new Float32Array(this.p);
    if (scale && scale !== 1) for (let i = 0; i < p.length; i++) p[i] *= scale;
    g.setAttribute('position', new T.BufferAttribute(p, 3));
    g.setAttribute('normal', new T.BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('color', new T.BufferAttribute(new Float32Array(this.c), 3));
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  };

  const CACHE = new Map();
  function cached(key, fn) { let v = CACHE.get(key); if (!v) CACHE.set(key, v = fn()); return v; }

  // shared colours (sRGB hex)
  const K = {
    steel: 0x8f969c, galv: 0xa9aeb2, dark: 0x2a2d31, black: 0x17181a, white: 0xf1f1ec, concrete: 0xb9b5aa, concD: 0x98948a,
    wood: 0x9a6b3f, woodD: 0x7a5230, woodL: 0xb98a55, red: 0xcc2a22, redD: 0x9d1f1a, yellow: 0xf2c21a, blue: 0x1e5fb4, signBlue: 0x1456a8,
    green: 0x2f7d3a, poleGreen: 0x2c5a3c, poleGreenD: 0x1f4330, orange: 0xee7d1a, rubber: 0x232325, glassT: 0xa9cbd6, lampPale: 0xfff3cf,
    soil: 0x6b5138, kerb: 0xc9c5ba, purple: 0x7b4fb0, cyan: 0x25a6c9, lime: 0x8cc63f, pink: 0xe0508f
  };

  // ================================================================== TREES
  const ICOV = [], ICOF = [];
  (function () {
    const g0 = new T.IcosahedronGeometry(1, 0), s = g0.index ? g0.toNonIndexed() : g0, p = s.attributes.position.array, map = new Map();
    for (let i = 0; i < p.length; i += 3) {
      const k = Math.round(p[i] * 1e3) + ',' + Math.round(p[i + 1] * 1e3) + ',' + Math.round(p[i + 2] * 1e3);
      let id = map.get(k); if (id === undefined) { id = ICOV.length; map.set(k, id); ICOV.push(nrm([p[i], p[i + 1], p[i + 2]])); }
      if (i % 9 === 0) ICOF.push([]); ICOF[ICOF.length - 1].push(id);
    }
  })();

  // second, cheaper blob shape: 12 triangle gem with a zigzag rim (for small and hanging clumps)
  const HEXV = [[0, 1, 0], [0, -1, 0]], HEXF = [];
  for (let k = 0; k < 6; k++) { const y = k % 2 ? 0.3 : -0.3, r = sqrt(1 - y * y), a = k / 6 * TAU; HEXV.push([r * cos(a), y, r * sin(a)]); }
  for (let k = 0; k < 6; k++) { const j = (k + 1) % 6; HEXF.push([2 + j, 2 + k, 0], [2 + k, 2 + j, 1]); }
  const SHAPES = [{ V: ICOV, F: ICOF }, { V: HEXV, F: HEXF }];

  // leaf palettes (dark, mid, light) and bark palettes
  const PAL = {
    olive: pal(0x445c3c, 0x7c9a68, 0xbfd0a4), pine: pal(0x21422a, 0x487a36, 0x92b658), cypress: pal(0x152b1c, 0x27492b, 0x47703c),
    datePalm: pal(0x34512f, 0x5a7f43, 0x93ad64), fanPalm: pal(0x2c4c2c, 0x4d7a3b, 0x8aac5a), ficus: pal(0x143a1c, 0x2b6a29, 0x6cae42),
    jacL: pal(0x3a6632, 0x5f9344, 0x94bf5e), jacB: pal(0x55389a, 0x8466d2, 0xbba4f0),
    poiL: pal(0x2a5a28, 0x4b8a35, 0x80b44b), poiB: pal(0xa31f12, 0xe4421a, 0xff8030),
    citrus: pal(0x194423, 0x2d6c2d, 0x5a9a3c), carob: pal(0x16321b, 0x2a5327, 0x4b7836), euc: pal(0x3f6349, 0x67906a, 0xa2c193),
    oak: pal(0x2e5220, 0x567e2d, 0x8fae42), pom: pal(0x3a6a28, 0x66993a, 0x9cc454), bouB: pal(0x86104f, 0xd0207a, 0xf561aa), bouL: pal(0x2a622a, 0x4c8c37, 0x7fb24a),
    cactus: pal(0x3a633a, 0x5c8f4e, 0x92bb6c), agave: pal(0x45695f, 0x729684, 0xaac6b3), bush: pal(0x275420, 0x47852c, 0x7fb843), tuft: pal(0x44742a, 0x6c9e3a, 0xa4ca5c),
    skirt: pal(0x5a4c36, 0x857354, 0xa99a78)
  };
  const bk = (dk, lt) => ({ dk: lin(dk), lt: lin(lt) });
  const BARK = {
    olive: bk(0x4a4037, 0x85786a), pine: bk(0x4f3d31, 0x93684a), cypress: bk(0x40342b, 0x6a5848), datePalm: bk(0x4f4033, 0x8a765c), fanPalm: bk(0x5a5048, 0x938879),
    ficus: bk(0x5e5a52, 0xa39d8f), jac: bk(0x4c4239, 0x7d6f60), poi: bk(0x57493d, 0x8b7b69), citrus: bk(0x4a3d30, 0x7a6a55), carob: bk(0x3d3128, 0x6a5746),
    euc: bk(0xa89c86, 0xe6e1d2), oak: bk(0x3b3028, 0x6b5a49), pom: bk(0x55473a, 0x8d7862), bou: bk(0x4d4034, 0x857360)
  };

  // a foliage blob: ellipsoid. k = palette index, t = brightness offset, fl = squash of the lower half (flat bottom),
  // bt = share of the second palette painted on the up-facing side (bloom), j = vertex jitter
  function blob(x, y, z, rx, ry, rz, o) { return Object.assign({ x, y, z, rx, ry: ry === undefined ? rx : ry, rz: rz === undefined ? rx : rz, k: 0, t: 0, fl: 1, bt: 0, j: 0.16, ord: 0, sh: 0 }, o || {}); }
  function blobVerts(b, rnd) {
    const yaw = rnd() * TAU, tilt = (rnd() - 0.5) * 0.9, cy = cos(yaw), sy = sin(yaw), ct = cos(tilt), st = sin(tilt);
    b.v = []; b.jt = []; b.S = SHAPES[b.sh]; b.hu = rnd() - 0.5;
    for (const v of b.S.V) {
      const y = v[1] * ct - v[2] * st, z = v[1] * st + v[2] * ct, x2 = v[0] * cy + z * sy, z2 = -v[0] * sy + z * cy, j = 1 + (rnd() - 0.5) * 2 * b.j;
      let ly = y * j; if (ly < 0) ly *= b.fl;
      b.v.push([b.x + x2 * j * b.rx, b.y + ly * b.ry, b.z + z2 * j * b.rz]); b.jt.push(b.j ? (j - 1) / b.j : 0);
    }
    b.pl = b.S.F.map(f => { const a = b.v[f[0]], n = nrm(cross(sub(b.v[f[1]], a), sub(b.v[f[2]], a))); return [n[0], n[1], n[2], dot(n, a)]; });
  }
  function inside(b, p, eps) { for (const q of b.pl) if (q[0] * p[0] + q[1] * p[1] + q[2] * p[2] > q[3] - eps) return false; return true; }
  // faces that are not buried inside the other blobs
  function visibleFaces(blobs) {
    const out = [], mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    for (let i = 0; i < blobs.length; i++) {
      const b = blobs[i], near = blobs.filter((o, j) => j !== i && abs(o.x - b.x) < (o.rx + b.rx) * 1.2 && abs(o.y - b.y) < (o.ry + b.ry) * 1.2 && abs(o.z - b.z) < (o.rz + b.rz) * 1.2);
      for (let f = 0; f < b.S.F.length; f++) {
        const A = b.v[b.S.F[f][0]], B = b.v[b.S.F[f][1]], Cc = b.v[b.S.F[f][2]];
        const pts = [A, B, Cc, mid(A, B), mid(B, Cc), mid(Cc, A), [(A[0] + B[0] + Cc[0]) / 3, (A[1] + B[1] + Cc[1]) / 3, (A[2] + B[2] + Cc[2]) / 3]];
        let hidden = near.length > 0;
        if (hidden) for (const p of pts) { let inn = false; for (const o of near) if (inside(o, p, 0.03)) { inn = true; break; } if (!inn) { hidden = false; break; } }
        if (!hidden) out.push([i, f]);
      }
    }
    return out;
  }
  // paints and emits a cluster of blobs. Drops the last blobs until the triangle budget fits.
  let DROPPED = 0;
  function crown(g, blobs, pals, o, rnd) {
    o = o || {};
    blobs.sort((a, b) => a.ord - b.ord);
    for (const b of blobs) blobVerts(b, rnd);
    let faces = visibleFaces(blobs); const budget = (o.budget || 320) - g.tris - (o.reserve || 0);
    DROPPED = 0;
    while (faces.length > budget && blobs.length > 1) { blobs.pop(); DROPPED++; faces = visibleFaces(blobs); }
    let Y0 = 1e9, Y1 = -1e9, cx = 0, cz = 0, w = 0;
    for (const b of blobs) { Y0 = min(Y0, b.y - b.ry * b.fl); Y1 = max(Y1, b.y + b.ry); const vol = b.rx * b.ry * b.rz; cx += b.x * vol; cz += b.z * vol; w += vol; }
    cx /= w; cz /= w; let R = 0.01; for (const b of blobs) R = max(R, hypot(b.x - cx, b.z - cz) + max(b.rx, b.rz));
    const cy = Y0 + (Y1 - Y0) * (o.cyf === undefined ? 0.35 : o.cyf), sun = nrm([0.55, 0, 0.83]);
    const grad = o.grad === undefined ? 0.4 : o.grad, ao = o.ao === undefined ? 0.34 : o.ao, soft = o.soft === undefined ? 0.5 : o.soft;
    for (const b of blobs) {
      b.col = []; b.nr = [];
      for (let i = 0; i < b.v.length; i++) {
        const p = b.v[i], d = nrm([(p[0] - b.x) / (b.rx * b.rx), (p[1] - b.y) / (b.ry * b.ry), (p[2] - b.z) / (b.rz * b.rz)]);
        const hgt = (p[1] - Y0) / (Y1 - Y0 || 1);
        let occ = 0;
        for (const q of blobs) if (q !== b) { let dy = (p[1] - q.y) / q.ry; if (dy < 0) dy /= q.fl; occ = max(occ, 1 - sstep(0.75, 1.4, hypot((p[0] - q.x) / q.rx, dy, (p[2] - q.z) / q.rz))); }
        const rad = hypot(p[0] - cx, p[2] - cz) / R;
        const L = 0.5 + grad * (hgt - 0.5) + 0.2 * d[1] - ao * occ + 0.06 * dot(d, sun) + 0.12 * (rad - 0.5) + b.jt[i] * 0.08 + b.t + (rnd() - 0.5) * 0.07;
        let col = ramp(pals[b.k], L);
        if (b.bt) col = mix(col, ramp(pals[b.bk || 1], L + 0.12), sstep(-0.25, 0.45, d[1] + (rnd() - 0.5) * 0.3) * b.bt);
        b.col.push([min(0.94, col[0] * (1 + 0.16 * b.hu)), min(0.94, col[1]), min(0.94, col[2] * (1 - 0.3 * b.hu))]);
        const nc = nrm([p[0] - cx, p[1] - cy, p[2] - cz]);
        b.nr.push(nrm([d[0] * (1 - soft) + nc[0] * soft, d[1] * (1 - soft) + nc[1] * soft, d[2] * (1 - soft) + nc[2] * soft]));
      }
    }
    const fc = o.facet === undefined ? 0.2 : o.facet;
    for (const fi of faces) {
      const b = blobs[fi[0]], F = b.S.F[fi[1]], q = b.pl[fi[1]], nn = F.map(k => nrm([b.nr[k][0] + q[0] * fc, b.nr[k][1] + q[1] * fc, b.nr[k][2] + q[2] * fc]));
      const sp = 1 + (rnd() - 0.5) * (o.spark === undefined ? 0.16 : o.spark);
      g.tri(b.v[F[0]], b.v[F[1]], b.v[F[2]], mulc(b.col[F[0]], sp), mulc(b.col[F[1]], sp), mulc(b.col[F[2]], sp), nn[0], nn[1], nn[2]);
    }
    return blobs;
  }
  // far lod: the blobs are replaced by one or two big ones that enclose them
  function crownLod(g, blobs, pals, groups, rnd, o) {
    o = o || {};
    const ext = a => { let lo = 1e9, hi = -1e9; for (const b of blobs) { lo = min(lo, b[a]); hi = max(hi, b[a]); } return hi - lo; };
    const ax = o.axis || (ext('x') >= ext('z') ? (ext('x') >= ext('y') * 1.2 ? 'x' : 'y') : (ext('z') >= ext('y') * 1.2 ? 'z' : 'y'));
    const s = blobs.slice().sort((a, b) => a[ax] - b[ax]), sets = groups > 1 && s.length > 1 ? [s.slice(0, s.length >> 1), s.slice(s.length >> 1)] : [s], big = [];
    for (const set of sets) {
      const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; let bt = 0, t = 0; const kc = {};
      for (const b of set) {
        lo[0] = min(lo[0], b.x - b.rx); hi[0] = max(hi[0], b.x + b.rx); lo[1] = min(lo[1], b.y - b.ry * b.fl); hi[1] = max(hi[1], b.y + b.ry); lo[2] = min(lo[2], b.z - b.rz); hi[2] = max(hi[2], b.z + b.rz);
        bt += b.bt; t += b.t; kc[b.k] = (kc[b.k] || 0) + b.rx * b.ry * b.rz;
      }
      let k = 0, kv = -1; for (const q in kc) if (kc[q] > kv) { kv = kc[q]; k = +q; }
      const ry = (hi[1] - lo[1]) / 2, fl = o.fl || 0.8, f = o.fit || 0.96;
      big.push(blob((lo[0] + hi[0]) / 2, lo[1] + ry * 2 * fl / (1 + fl), (lo[2] + hi[2]) / 2, (hi[0] - lo[0]) / 2 * f, ry * 2 / (1 + fl) * f, (hi[2] - lo[2]) / 2 * f, { k, bt: bt / set.length, fl, j: 0.1, t: t / set.length }));
    }
    return crown(g, big, pals, { budget: 48, grad: 0.5, ao: 0.15, facet: 0.15 }, rnd);
  }
  function foliage(g, lod, blobs, pals, rc, o) {
    o = o || {};
    if (lod) return crownLod(g, blobs, pals, o.groups === undefined ? 2 : o.groups, rc, o);
    return crown(g, blobs, pals, o, rc);
  }
  // blobs on a Fibonacci shell around c with radii R = [rx, ry, rz], from the top down to unit height ymin
  function shell(blobs, c, R, N, br, rnd, o) {
    o = o || {}; const ymin = o.ymin === undefined ? -1 : o.ymin, off = rnd() * TAU, jp = o.jp === undefined ? 0.14 : o.jp, jr = o.jr === undefined ? 0.2 : o.jr;
    for (let i = 0; i < N; i++) {
      const y = 1 - (i + 0.5) / N * (1 - ymin), r = sqrt(max(0, 1 - y * y)), a = off + i * 2.39996, s = br * (1 + (rnd() - 0.5) * 2 * jr);
      const k = o.kf ? o.kf(i, rnd) : (o.k || 0);
      blobs.push(blob(c[0] + (r * cos(a) + (rnd() - 0.5) * jp) * R[0], c[1] + (y + (rnd() - 0.5) * jp) * R[1], c[2] + (r * sin(a) + (rnd() - 0.5) * jp) * R[2], s, s * (o.sq || 0.85), s,
        { k, fl: o.fl || 1, t: (rnd() - 0.5) * (o.tv === undefined ? 0.16 : o.tv), bt: o.bt || 0, j: o.j === undefined ? 0.16 : o.j, ord: (o.ord || 0) + i, sh: o.sh || 0 }));
    }
  }
  // small fruit / flower dot: bipyramid with n sides (3 -> 6 triangles, 4 -> 8)
  function gem(g, p, s, ct, cb, tall, n) {
    n = n || 3; const a = [], ph = (p[0] * 7.1 + p[2] * 3.3 + p[1]) % TAU, h = s * (tall || 1.1);
    for (let k = 0; k < n; k++) a.push([p[0] + cos(ph + k * TAU / n) * s, p[1], p[2] + sin(ph + k * TAU / n) * s]);
    for (let k = 0; k < n; k++) { const j = (k + 1) % n; g.tri(a[j], a[k], [p[0], p[1] + h, p[2]], ct); g.tri(a[k], a[j], [p[0], p[1] - h, p[2]], cb); }
  }
  function fruits(g, blobs, n, size, ct, cb, rnd) {
    let tries = 0, done = 0;
    while (done < n && tries++ < n * 14) {
      const b = blobs[(rnd() * blobs.length) | 0], a = rnd() * TAU, e = -0.55 + rnd() * 1.25, ce = cos(e), d = [cos(a) * ce, sin(e), sin(a) * ce];
      const p = [b.x + d[0] * b.rx * 0.9, b.y + d[1] * b.ry * (d[1] < 0 ? b.fl : 1) * 0.9, b.z + d[2] * b.rz * 0.9];
      let ok = true;
      for (const q of blobs) if (q !== b) { let dy = (p[1] - q.y) / q.ry; if (dy < 0) dy /= q.fl; if (hypot((p[0] - q.x) / q.rx, dy, (p[2] - q.z) / q.rz) < 1.0) { ok = false; break; } }
      if (ok) { gem(g, p, size * (0.85 + rnd() * 0.3), ct, cb, 0.85, 4); done++; }
    }
  }
  // trunk and limbs. sk = { path, r0, r1, n, flare, gn, limbs: [{ a, m, b }], lr (limb radius), ln (limb sides) }
  function wood(g, lod, sk, bp, rc) {
    const P = sk.path, m = P.length;
    if (lod) { const top = sk.lodTop || P[m - 1]; g.tube([P[0], top], [sk.r0 * 1.15, max(sk.r1 * 0.8, 0.03)], 3, [bp.dk, mix(bp.dk, bp.lt, 0.7)]); return; }
    const rad = [], cols = [];
    for (let i = 0; i < m; i++) {
      const t = i / (m - 1); rad.push((sk.r0 + (sk.r1 - sk.r0) * t) * (i === 0 ? (sk.flare || 1.3) : 1));
      cols.push(sk.cols ? sk.cols[i] : mix(bp.dk, bp.lt, clamp(0.15 + 0.6 * t + (rc() - 0.5) * 0.2, 0, 1)));
    }
    g.tube(P, rad, sk.n || 5, cols, { gn: sk.gn || 0, rnd: rc, capEnd: sk.cap });
    for (const L of (sk.limbs || [])) {
      const pts = L.m ? [L.a, L.m, L.b] : [L.a, L.b], r = L.r || sk.lr || sk.r1 * 0.7;
      g.tube(pts, L.m ? [r, r * 0.62, 0] : [r, 0], sk.ln || 4, pts.map((q, i) => mix(bp.dk, bp.lt, 0.55 + 0.2 * i)), { ph: rc() * TAU });
    }
  }
  const pathAt = (P, t) => { const f = clamp(t, 0, 1) * (P.length - 1), i = min(P.length - 2, f | 0); return lerp3(P[i], P[i + 1], f - i); };

  const SP = {};
  SP.olive = function (v, lod, rs, rc) {
    const g = new G(), blobs = [], F = v ? [0.4, 1.3, -0.1] : [-0.15, 1.1, 0.1];
    const path = [[0, 0, 0], [F[0] * 0.1 + (v ? -0.14 : 0.16), F[1] * 0.5, F[2] - 0.08], F], nl = 3, limbs = [], a0 = v ? 0.3 : 1.1;
    for (let i = 0; i < nl; i++) {
      const a = a0 + i * TAU / nl + (rs() - 0.5) * 0.5, s = (v ? 1.7 : 1.5) * (0.8 + rs() * 0.4), E = [F[0] + cos(a) * s, F[1] + 1.5 + rs() * 0.4, F[2] + sin(a) * s];
      limbs.push({ a: F, m: [F[0] + cos(a) * s * 0.4, F[1] + 0.95, F[2] + sin(a) * s * 0.4], b: E });
    }
    wood(g, lod, { path, r0: 0.4, r1: 0.3, n: 6, flare: 1.4, gn: 0.24, limbs, lr: 0.2, lodTop: [F[0], F[1] + 1.2, F[2]] }, BARK.olive, rc);
    const c = [F[0] + (v ? 0.25 : -0.1), F[1] + 2.35, F[2]], Rx = v ? 2.05 : 1.85;
    blobs.push(blob(c[0], c[1] + 0.1, c[2], Rx * 1.12, 1.35, Rx * 1.05, { ord: -1, t: -0.1, fl: 0.6 }));
    shell(blobs, c, [Rx, v ? 0.95 : 1.1, Rx * 0.92], 13, 1.12, rs, { ymin: -0.5, sq: 0.8, fl: 0.7, j: 0.2, jr: 0.25, jp: 0.2 });
    foliage(g, lod, blobs, [PAL.olive], rc, { grad: 0.5 });
    return g;
  };
  SP.pine = function (v, lod, rs, rc) {
    const g = new G(), blobs = [];
    const path = v ? [[0, 0, 0], [-0.25, 2.3, 0.15], [-0.7, 4.8, 0.25], [-0.75, 7.0, 0.1], [-0.4, 8.4, 0]] : [[0, 0, 0], [0.3, 2.6, 0.1], [1.0, 5.4, 0.25], [1.55, 8.0, 0.15], [1.45, 9.9, 0]];
    const clouds = v ? [{ c: [-0.3, 8.9, 0], R: 2.7, n: 6 }, { c: [2.4, 7.7, 0.9], R: 1.9, n: 4, at: 0.7 }, { c: [-2.7, 7.3, -1.1], R: 1.8, n: 4, at: 0.66 }, { c: [0.5, 5.9, -2.3], R: 1.25, n: 3, at: 0.5, sh: 1 }]
      : [{ c: [1.4, 10.3, 0], R: 2.6, n: 6 }, { c: [-1.5, 8.6, 1.0], R: 1.9, n: 4, at: 0.66 }, { c: [3.9, 8.2, -0.8], R: 1.8, n: 4, at: 0.62 }, { c: [0.9, 6.5, -2.5], R: 1.3, n: 3, at: 0.5, sh: 1 }];
    const limbs = [];
    for (const cl of clouds) if (cl.at) { const a = pathAt(path, cl.at), b = [cl.c[0], cl.c[1] - 0.1, cl.c[2]]; limbs.push({ a, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 0.25, (a[2] + b[2]) / 2], b, r: 0.11 }); }
    wood(g, lod, { path, r0: 0.34, r1: 0.12, n: 5, flare: 1.3, gn: 0.1, limbs, ln: 3 }, BARK.pine, rc);
    clouds.forEach((cl, ci) => {
      const R = cl.R, a0 = rs() * TAU;
      blobs.push(blob(cl.c[0], cl.c[1] + R * 0.1, cl.c[2], R * 0.7, R * 0.62, R * 0.7, { fl: 0.6, ord: ci * 0.1, t: 0.04, sh: cl.sh || 0 }));
      for (let i = 1; i < cl.n; i++) {
        const a = a0 + i / (cl.n - 1) * TAU + (rs() - 0.5) * 0.4, d = R * (0.52 + rs() * 0.1), s = R * (0.46 + rs() * 0.12);
        blobs.push(blob(cl.c[0] + cos(a) * d, cl.c[1] - R * 0.08 + (rs() - 0.5) * R * 0.3, cl.c[2] + sin(a) * d, s, s * 0.9, s, { fl: 0.62, ord: i + ci * 0.1, t: (rs() - 0.5) * 0.18, j: 0.2, sh: cl.sh || 0 }));
      }
    });
    foliage(g, lod, blobs, [PAL.pine], rc, { axis: 'y', fl: 0.6, grad: 0.38 });
    return g;
  };
  SP.cypress = function (v, lod, rs, rc) {
    const g = new G(), p = PAL.cypress, H = v ? 8.6 : 11, W = v ? 1.02 : 0.9, n = lod ? 6 : 8, bend = v ? 0.25 : -0.12;
    const ts = lod ? [0.03, 0.24, 0.66, 1] : [0.03, 0.09, 0.2, 0.34, 0.5, 0.64, 0.77, 0.88, 0.955, 1];
    const shape = t => t < 0.2 ? 0.5 + 0.5 * sstep(0, 0.2, t) : t < 0.5 ? 1 - 0.12 * (t - 0.2) / 0.3 : 0.88 * Math.pow(max(0, 1 - (t - 0.5) / 0.5), 0.72);
    g.tube([[0, 0, 0], [0, H * 0.05, 0]], [0.16, 0.14], lod ? 3 : 4, [BARK.cypress.dk, BARK.cypress.lt]);
    const rings = [];
    ts.forEach((t, i) => {
      const ring = [], r = W * shape(t);
      for (let k = 0; k < n; k++) {
        const a = (k + (i % 2) * 0.5) / n * TAU + (rs() - 0.5) * 0.25, jt = t >= 1 ? 0 : (rs() - 0.5) * 2, rr = r * (1 + jt * (lod ? 0.08 : 0.17));
        const pos = [cos(a) * rr + bend * t * t, H * t + (t < 1 && i > 0 ? (rs() - 0.5) * H * 0.02 : 0), sin(a) * rr];
        const L = 0.3 + 0.5 * t + 0.2 * jt + (rc() - 0.5) * 0.1 + 0.06 * (cos(a) * 0.55 + sin(a) * 0.83);
        ring.push({ p: pos, c: ramp(p, L), n: nrm([cos(a), 0.3, sin(a)]) });
      }
      rings.push(ring);
    });
    for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < n; k++) {
      const j = (k + 1) % n, od = i % 2, A = rings[i][k], B = rings[i][j], U = rings[i + 1][k], V = rings[i + 1][j], tip = ts[i + 1] >= 1;
      if (tip) { g.tri(B.p, A.p, U.p, B.c, A.c, U.c, B.n, A.n, [0, 1, 0]); continue; }
      // staggered rings: every band is a row of alternating triangles
      if (!od) { g.tri(B.p, A.p, U.p, B.c, A.c, U.c, B.n, A.n, U.n); g.tri(B.p, U.p, V.p, B.c, U.c, V.c, B.n, U.n, V.n); }
      else { g.tri(B.p, A.p, V.p, B.c, A.c, V.c, B.n, A.n, V.n); g.tri(A.p, U.p, V.p, A.c, U.c, V.c, A.n, U.n, V.n); }
    }
    for (let k = 1; k < n - 1; k++) g.tri(rings[0][0].p, rings[0][k].p, rings[0][k + 1].p, p.dk);
    if (!lod) for (let i = 0; i < 16; i++) {                      // little flame tufts that break the outline
      const t = 0.12 + rs() * 0.74, a = rs() * TAU, r = W * shape(t) * 0.86, c = [cos(a) * r + bend * t * t, H * t, sin(a) * r], s = 0.3 + rs() * 0.16;
      const tp = [c[0] + cos(a) * s * 0.75, c[1] + s * 3.2, c[2] + sin(a) * s * 0.75], sd = [-sin(a) * s, 0, cos(a) * s], out = [cos(a) * s * 0.9, -s * 0.2, sin(a) * s * 0.9];
      const b1 = add(c, sd), b2 = sub(c, sd), b3 = add(c, out), L = 0.34 + 0.5 * t, cd = ramp(p, L - 0.12), cl = ramp(p, L + 0.3);
      g.face([b1, b3, tp], [cd, cd, cl], [cos(a) - sin(a), 0.3, sin(a) + cos(a)]); g.face([b3, b2, tp], [cd, cd, cl], [cos(a) + sin(a), 0.3, sin(a) - cos(a)]);
    }
    return g;
  };
  // palm frond: arching feather, tent shaped section, double faced. lod 1: a kite
  function frond(g, base, az, el, len, hw, lod, fp, rc, droop) {
    const dh = [cos(az), 0, sin(az)], sd = [-sin(az), 0, cos(az)], ts = lod ? [0, 0.5, 1] : [0, 0.3, 0.66, 1], P = [];
    const dr = droop === undefined ? 0.42 + 0.2 * (1 - sin(el)) : droop;
    for (const t of ts) P.push([base[0] + dh[0] * len * t * cos(el), base[1] + len * (sin(el) * t - dr * t * t), base[2] + dh[2] * len * t * cos(el)]);
    const L0 = 0.3 + rc() * 0.22, col = t => ramp(fp, L0 + 0.5 * t), under = 0.5;
    if (lod) {
      const w = hw * 1.15, m = P[1], l = [m[0] + sd[0] * w, m[1] - w * 0.3, m[2] + sd[2] * w], r = [m[0] - sd[0] * w, m[1] - w * 0.3, m[2] - sd[2] * w];
      g.leaf([P[0], l, P[2]], [col(0), col(0.5), col(1)], under); g.leaf([P[0], P[2], r], [col(0), col(1), col(0.5)], under); return;
    }
    // closed section: two roof faces (the leaflets) and a dark underside, so a frond is visible from every side
    const ws = [hw * 0.22, hw, hw * 0.9, 0], E = [], up = [0, 1, 0];
    for (let i = 0; i < 4; i++) { const w = ws[i], q = P[i], sag = w * 0.6; E.push([[q[0] + sd[0] * w, q[1] - sag, q[2] + sd[2] * w], [q[0] - sd[0] * w, q[1] - sag, q[2] - sd[2] * w]]); }
    for (let i = 0; i < 3; i++) {
      const c0 = col(ts[i]), c1 = col(ts[i + 1]), e0 = mulc(c0, 0.8), e1 = mulc(c1, 0.8), u0 = mulc(c0, under), u1 = mulc(c1, under);
      const nl = nrm(add(scl(sd, 0.6), up)), nr = nrm(add(scl(sd, -0.6), up)), dn = [0, -1, 0];
      if (i < 2) { g.face([P[i], E[i][0], E[i + 1][0], P[i + 1]], [c0, e0, e1, c1], nl); g.face([P[i], P[i + 1], E[i + 1][1], E[i][1]], [c0, c1, e1, e0], nr); g.face([E[i][0], E[i][1], E[i + 1][1], E[i + 1][0]], [u0, u0, u1, u1], dn); }
      else { g.face([P[i], E[i][0], P[i + 1]], [c0, e0, c1], nl); g.face([P[i], P[i + 1], E[i][1]], [c0, c1, e0], nr); g.face([E[i][0], E[i][1], P[i + 1]], [u0, u0, u1], dn); }
    }
  }
  SP.datePalm = function (v, lod, rs, rc) {
    const g = new G(), bp = BARK.datePalm, H = v ? 3.9 : 6.7, tr = v ? 0.43 : 0.31, lean = v ? [0.2, -0.12] : [0.55, 0.2], top = [lean[0], H, lean[1]];
    if (lod) g.tube([[0, 0, 0], [top[0], H + 0.5, top[2]]], [tr * 1.15, tr * 1.1], 3, [bp.dk, bp.lt]);
    else {
      const pts = [], rad = [], cols = [], n = 3;
      for (let i = 0; i <= n; i++) { const t = i / n; pts.push([lean[0] * t * t, H * t, lean[1] * t * t]); rad.push(tr * (i === 0 ? 1.3 : 1 - 0.06 * t)); cols.push(mix(bp.dk, bp.lt, i % 2 ? 0.85 : 0.25)); }
      pts.push([top[0], H + 0.5, top[2]]); rad.push(tr * 1.6); cols.push(lin(0xa06c38));
      pts.push([top[0], H + 1.05, top[2]]); rad.push(tr * 0.8); cols.push(lin(0x6c7d38));
      g.tube(pts, rad, 5, cols, { gn: 0.08, rnd: rc });
    }
    const base = [top[0], H + (lod ? 0.5 : 0.85), top[2]], nf = lod ? 9 : 17;
    for (let i = 0; i < nf; i++) {
      const t = i / (nf - 1), a = i * 2.39996 + (rs() - 0.5) * 0.3, el = 1.3 - 1.95 * Math.pow(t, 0.8), len = (v ? 3.1 : 3.5) * (0.85 + rs() * 0.25) * (1 - 0.1 * t);
      frond(g, base, a, el, len, v ? 0.5 : 0.46, lod, PAL.datePalm, rc);
    }
    if (!lod) for (let i = 0; i < 2 && g.tris <= 312; i++) { const a = 1 + i * 2.6; gem(g, [base[0] + cos(a) * tr * 1.8, base[1] - 0.8, base[2] + sin(a) * tr * 1.8], 0.15, 0xd9862a, 0xa8601c, 1.6, 4); }
    return g;
  };
  SP.fanPalm = function (v, lod, rs, rc) {
    const g = new G(), bp = BARK.fanPalm, fp = PAL.fanPalm, H = v ? 9.6 : 13.2, tr = v ? 0.24 : 0.22, R = v ? 1.75 : 1.6;
    const sway = t => [(v ? -0.9 : 0.7) * t * t + sin(t * 3.2) * 0.25, H * t, (v ? 0.3 : -0.2) * t + sin(t * 2.4) * 0.12], top = sway(1);
    if (lod) g.tube([[0, 0, 0], top], [tr * 1.3, tr * 0.8], 3, [bp.dk, bp.lt]);
    else {
      const pts = [], rad = [], cols = [], n = 4;
      for (let i = 0; i <= n; i++) { const t = i / n; pts.push(sway(t)); rad.push(tr * (i === 0 ? 1.55 : 1.05 - 0.25 * t)); cols.push(mix(bp.dk, bp.lt, 0.25 + 0.6 * t + (i % 2) * 0.12)); }
      g.tube(pts, rad, 5, cols);
    }
    const hc = [top[0], H + R * 0.35, top[2]], sk = PAL.skirt;
    g.xf(M(top[0], 0, top[2]), q => q.lathe(lod ? [[tr * 0.9, H - R * 1.5, sk.dk], [R * 0.38, H - R * 0.5, sk.md], [R * 0.3, H + R * 0.1, sk.lt]] : [[tr * 0.9, H - R * 1.5, sk.dk], [R * 0.3, H - R * 0.9, sk.md], [R * 0.4, H - R * 0.3, sk.md], [R * 0.3, H + R * 0.1, sk.lt]], lod ? 4 : 6, { flat: true, jit: 0.2, rnd: rc, stagger: true }));
    if (lod) { const b = blob(hc[0], hc[1] + R * 0.1, hc[2], R * 0.95, R * 0.8, R * 0.95, { fl: 0.6, j: 0.12 }); crown(g, [b], [fp], { budget: 48, grad: 0.5 }, rc); return g; }
    crown(g, [blob(hc[0], hc[1], hc[2], R * 0.42, R * 0.42, R * 0.42, { t: -0.2 })], [fp], { budget: 400 }, rc);
    const N = v ? 22 : 21;
    for (let i = 0; i < N; i++) {
      const y = 0.95 - (i + 0.5) / N * 1.5, r = sqrt(1 - y * y), a = i * 2.39996 + rs() * 0.4, d = [r * cos(a), y, r * sin(a)];
      const s = nrm(cross(d, [0.01, 1, 0])), q = cross(s, d), len = R * (0.85 + rs() * 0.3), b = add(hc, scl(d, R * 0.22)), pts = [];
      for (let k = -2; k <= 2; k++) {
        const an = k * 0.36, dd = add(scl(d, cos(an)), scl(s, sin(an))), l = len * (k === 0 ? 1 : abs(k) === 1 ? 0.84 + rs() * 0.12 : 0.6);
        const sagv = len * (0.1 + 0.2 * abs(k) / 2 + 0.3 * max(0, 0.3 - y));
        pts.push([b[0] + dd[0] * l + q[0] * (k === 0 ? 0.1 * len : 0), b[1] + dd[1] * l - sagv + q[1] * (k === 0 ? 0.1 * len : 0), b[2] + dd[2] * l + q[2] * (k === 0 ? 0.1 * len : 0)]);
      }
      const L0 = 0.28 + 0.3 * (y + 0.55) / 1.5 + rc() * 0.14, cb = ramp(fp, L0 - 0.1);
      for (let k = 0; k < 4; k++) g.leaf([b, pts[k], pts[k + 1]], [cb, ramp(fp, L0 + (k === 1 ? 0.25 : 0.42)), ramp(fp, L0 + (k === 2 ? 0.25 : 0.42))], 0.55);
    }
    return g;
  };
  SP.ficus = function (v, lod, rs, rc) {
    const g = new G(), blobs = [];
    if (v) {                                                     // clipped street ficus: clean trunk, neat dense head
      wood(g, lod, { path: [[0, 0, 0], [0.05, 1.5, 0.03], [0, 3.0, 0]], r0: 0.26, r1: 0.2, n: 6, flare: 1.35, gn: 0.08, lodTop: [0, 3.6, 0] }, BARK.ficus, rc);
      blobs.push(blob(0, 4.75, 0, 2.2, 1.75, 2.2, { ord: -1, t: -0.1, j: 0.05 }));
      shell(blobs, [0, 4.75, 0], [1.75, 1.3, 1.75], 16, 1.15, rs, { ymin: -0.8, jr: 0.1, jp: 0.07, j: 0.1, sq: 0.9, tv: 0.14 });
      foliage(g, lod, blobs, [PAL.ficus], rc, { groups: 1, fl: 0.9 });
    } else {
      const F = [0.1, 2.3, 0], limbs = [];
      for (let i = 0; i < 3; i++) { const a = 0.6 + i * TAU / 3; limbs.push({ a: F, b: [F[0] + cos(a) * 1.7, F[1] + 1.9, F[2] + sin(a) * 1.7], r: 0.24 }); }
      wood(g, lod, { path: [[0, 0, 0], [0.08, 1.1, -0.05], F], r0: 0.44, r1: 0.36, n: 6, flare: 1.5, gn: 0.12, limbs, lodTop: [0, 4, 0] }, BARK.ficus, rc);
      blobs.push(blob(0.1, 5.6, 0, 3.9, 2.6, 3.9, { ord: -1, t: -0.12, fl: 0.7, j: 0.08 }));
      shell(blobs, [0.1, 5.6, 0], [3.5, 2.1, 3.5], 21, 1.55, rs, { ymin: -0.6, jr: 0.2, sq: 0.84, fl: 0.8, j: 0.2 });
      foliage(g, lod, blobs, [PAL.ficus], rc, {});
    }
    return g;
  };
  // tree with visible limbs and a cluster of foliage at every limb end
  function limbTree(g, lod, rs, rc, o) {
    const F = o.F, path = [[0, 0, 0], [F[0] * 0.4 + (rs() - 0.5) * o.wob, F[1] * 0.5, F[2] * 0.4 + (rs() - 0.5) * o.wob], F], limbs = [], a0 = rs() * TAU;
    for (let i = 0; i < o.nl; i++) {
      const a = a0 + (i + (rs() - 0.5) * 0.4) / o.nl * TAU, s = o.spread * (0.8 + rs() * 0.4), rise = o.rise * (0.8 + rs() * 0.4);
      limbs.push({ a: F, m: [F[0] + cos(a) * s * 0.45, F[1] + rise * o.bow, F[2] + sin(a) * s * 0.45], b: [F[0] + cos(a) * s, F[1] + rise, F[2] + sin(a) * s], az: a });
    }
    if (o.leader) limbs.push({ a: F, m: [F[0] + 0.15, F[1] + o.leader * 0.5, F[2] - 0.1], b: [F[0], F[1] + o.leader, F[2]], az: 0 });
    wood(g, lod, { path, r0: o.r0, r1: o.r1, n: o.n || 5, flare: o.flare || 1.35, gn: o.gn || 0.1, limbs, lr: o.lr, ln: o.ln, lodTop: [F[0], F[1] + o.rise * 0.6, F[2]] }, o.bark, rc);
    return limbs;
  }
  SP.jacaranda = function (v, lod, rs, rc) {
    const g = new G(), blobs = [], F = v ? [-0.3, 2.3, 0.15] : [0.25, 2.9, -0.1];
    const limbs = limbTree(g, lod, rs, rc, { F, wob: 0.25, nl: v ? 5 : 4, spread: v ? 2.5 : 2.1, rise: v ? 2.5 : 3.0, bow: 0.62, leader: v ? 3.3 : 4.0, r0: 0.3, r1: 0.22, lr: 0.13, ln: 3, bark: BARK.jac });
    limbs.forEach((L, i) => {
      const green = (i === 1 || (v && i === 3)), k = green ? 0 : 1, c = [L.b[0], L.b[1] + 0.25, L.b[2]], last = i === limbs.length - 1, s = last ? 1.45 : 1.2 + rs() * 0.25;
      blobs.push(blob(c[0], c[1], c[2], s, s * 0.82, s, { k, fl: 0.7, j: 0.24, ord: 0, t: (rs() - 0.5) * 0.2 }));
      const a = L.az + (rs() - 0.5) * 1.2 + (last ? rs() * TAU : 0), d = 1.0 + rs() * 0.3, s2 = 0.85 + rs() * 0.25;
      blobs.push(blob(c[0] + cos(a) * d, c[1] - 0.45 - rs() * 0.3, c[2] + sin(a) * d, s2, s2 * 0.85, s2, { k: green || rs() < 0.25 ? 0 : 1, fl: 0.75, j: 0.24, ord: 1, t: (rs() - 0.5) * 0.24 }));
    });
    foliage(g, lod, blobs, [PAL.jacL, PAL.jacB], rc, { grad: 0.36, ao: 0.26 });
    return g;
  };
  SP.poinciana = function (v, lod, rs, rc) {
    const g = new G(), blobs = [], F = v ? [0.3, 1.7, 0.2] : [-0.2, 2.1, 0];
    const limbs = limbTree(g, lod, rs, rc, { F, wob: 0.3, nl: 5, spread: v ? 2.7 : 3.0, rise: v ? 2.3 : 2.6, bow: 0.75, r0: 0.34, r1: 0.26, lr: 0.16, gn: 0.14, bark: BARK.poi });
    const top = F[1] + (v ? 2.9 : 3.3);
    blobs.push(blob(F[0], top - 0.05, F[2], 2.2, 0.8, 2.2, { fl: 0.45, bt: 1, ord: -1 }));
    limbs.forEach((L, li) => {
      for (let i = 0; i < 2; i++) { const a = L.az + (i ? 0.55 : -0.5) + (rs() - 0.5) * 0.3, d = i ? 0.1 : 0.95, s = 1.35 + rs() * 0.4; blobs.push(blob(L.b[0] + cos(a) * d, top - 0.25 + (rs() - 0.5) * 0.4 - (i ? 0 : 0.22), L.b[2] + sin(a) * d, s, s * 0.45, s, { fl: 0.5, bt: (li + i) % 4 === 3 ? 0.35 : 0.95, ord: i, t: (rs() - 0.5) * 0.14, j: 0.2 })); }
    });
    foliage(g, lod, blobs, [PAL.poiL, PAL.poiB], rc, { groups: 1, fl: 0.5, grad: 0.3, ao: 0.22, cyf: 0 });
    return g;
  };
  SP.citrus = function (v, lod, rs, rc) {
    const g = new G(), blobs = [], cy = v ? 2.25 : 2.05, R = v ? 1.2 : 1.35;
    wood(g, lod, { path: [[0, 0, 0], [0.04, 0.6, -0.03], [0, 1.3, 0]], r0: 0.11, r1: 0.085, n: 5, flare: 1.4, lodTop: [0, 1.6, 0] }, BARK.citrus, rc);
    blobs.push(blob(0, cy, 0, R * 0.9, R * (v ? 0.95 : 0.8), R * 0.9, { ord: -1, t: -0.1 }));
    shell(blobs, [0, cy, 0], [R * 0.62, R * (v ? 0.72 : 0.55), R * 0.62], 10, R * 0.5, rs, { ymin: -0.75, sq: 0.9, j: 0.14 });
    const used = foliage(g, lod, blobs, [PAL.citrus], rc, { reserve: 13 * 8, groups: 1, fl: 0.9 });
    if (!lod) fruits(g, used, 13, 0.095, v ? 0xffb52e : 0xff8a1c, v ? 0xe08a14 : 0xd9600e, rs);
    return g;
  };
  SP.carob = function (v, lod, rs, rc) {
    const g = new G(), blobs = [], F = [v ? 0.3 : -0.2, 1.5, 0.1];
    wood(g, lod, { path: [[0, 0, 0], [F[0] * 0.6, 0.8, -0.08], F], r0: 0.45, r1: 0.36, n: 6, flare: 1.5, gn: 0.2, lodTop: [F[0], 2.6, F[2]],
      limbs: [0, 1, 2].map(i => ({ a: F, b: [F[0] + cos(i * 2.1 + 0.4) * 1.9, F[1] + 1.2, F[2] + sin(i * 2.1 + 0.4) * 1.9], r: 0.24 })) }, BARK.carob, rc);
    const Rx = v ? 3.1 : 2.8, cy = v ? 3.2 : 3.45;
    blobs.push(blob(F[0], cy + 0.2, 0, Rx * 1.12, 2.0, Rx * 1.1, { ord: -1, t: -0.12, fl: 0.75 }));
    shell(blobs, [F[0], cy, 0], [Rx, v ? 1.45 : 1.7, Rx * 0.94], 17, 1.6, rs, { ymin: -0.72, jr: 0.24, sq: 0.8, fl: 0.75, j: 0.2 });
    foliage(g, lod, blobs, [PAL.carob], rc, { grad: 0.44 });
    return g;
  };
  SP.eucalyptus = function (v, lod, rs, rc) {
    const g = new G(), bp = BARK.euc, blobs = [], H = v ? 10.0 : 12.2, lean = v ? -0.9 : 0.7;
    const path = [0, 0.3, 0.62, 1].map(t => [lean * t * t + sin(t * 4) * 0.22, H * t, sin(t * 2.6) * 0.3]), limbs = [], nl = v ? 4 : 5, a0 = rs() * TAU;
    for (let i = 0; i < nl; i++) {
      const t = 0.5 + 0.46 * i / (nl - 1), a = a0 + i * 2.2 + (rs() - 0.5) * 0.5, s = (2.5 - i * 0.22) * (0.85 + rs() * 0.3), st = pathAt(path, t), rise = 2.3 + rs() * 0.9;
      limbs.push({ a: st, m: [st[0] + cos(a) * s * 0.5, st[1] + rise * 0.7, st[2] + sin(a) * s * 0.5], b: [st[0] + cos(a) * s, st[1] + rise, st[2] + sin(a) * s], r: 0.15, az: a });
    }
    const tp = path[3]; limbs.push({ a: tp, m: [tp[0] + 0.2, tp[1] + 1.3, tp[2]], b: [tp[0] - 0.1, tp[1] + 2.5, tp[2] + 0.2], r: 0.14, az: 1 });
    wood(g, lod, { path, r0: 0.42, r1: 0.17, n: 5, flare: 1.35, gn: 0.06, limbs, ln: 3, cols: path.map((q, i) => mix(bp.dk, bp.lt, i % 2 ? 0.95 : 0.45)) }, bp, rc);
    limbs.forEach((L, li) => {
      const last = li === limbs.length - 1, s = last ? 1.45 : 1.15 + rs() * 0.3;
      blobs.push(blob(L.b[0], L.b[1] + (last ? 0.3 : 0), L.b[2], s, s * 1.25, s, { ord: 0, t: (rs() - 0.5) * 0.2 + 0.04, j: 0.22 }));
      for (let i = 0; i < (last ? 2 : 1); i++) {
        const a = L.az + (rs() - 0.5) * 1.6 + i * 2.5, d = s * (0.5 + rs() * 0.2), s2 = s * (0.6 + rs() * 0.12);
        blobs.push(blob(L.b[0] + cos(a) * d, L.b[1] - s * (0.85 + rs() * 0.3), L.b[2] + sin(a) * d, s2, s2 * (1.6 + rs() * 0.4), s2, { sh: 1, ord: 1 + i, t: (rs() - 0.5) * 0.24 - 0.05, j: 0.2 }));
      }
    });
    foliage(g, lod, blobs, [PAL.euc], rc, { axis: 'y', grad: 0.32, ao: 0.3 });
    return g;
  };
  SP.oak = function (v, lod, rs, rc) {
    const g = new G(), blobs = [], F = v ? [0.3, 2.2, -0.15] : [-0.15, 2.6, 0.1];
    const limbs = limbTree(g, lod, rs, rc, { F, wob: 0.3, nl: 4, spread: v ? 2.7 : 2.3, rise: v ? 2.0 : 2.5, bow: 0.6, r0: 0.44, r1: 0.34, n: 6, lr: 0.22, gn: 0.16, flare: 1.45, bark: BARK.oak });
    const top = [F[0], F[1] + (v ? 4.0 : 4.5), F[2]];
    blobs.push(blob(F[0], top[1] - 1.3, F[2], v ? 3.1 : 2.8, 1.9, v ? 3.0 : 2.7, { ord: -1, t: -0.1, fl: 0.6 }));
    shell(blobs, top, [1.7, 0.9, 1.7], 4, 1.8, rs, { ymin: 0, sq: 0.8, j: 0.2 });
    for (const L of limbs) shell(blobs, [L.b[0], L.b[1] + 0.75, L.b[2]], [1.2, 0.7, 1.2], 3, 1.65, rs, { ymin: -0.3, sq: 0.78, fl: 0.7, j: 0.2, jr: 0.25 });
    foliage(g, lod, blobs, [PAL.oak], rc, { grad: 0.42 });
    return g;
  };
  SP.pomegranate = function (v, lod, rs, rc) {
    const g = new G(), blobs = [], bp = BARK.pom, ns = v ? 2 : 3;
    if (lod) g.tube([[0, 0, 0], [0, 1.5, 0]], [0.12, 0.06], 3, [bp.dk, bp.lt]);
    else for (let i = 0; i < ns; i++) { const a = 0.5 + i * TAU / ns, e = [cos(a) * 0.5, 1.5, sin(a) * 0.5]; g.tube([[cos(a) * 0.1, 0, sin(a) * 0.1], [cos(a) * 0.34, 0.75, sin(a) * 0.34 + 0.05], e], [0.075, 0.055, 0.035], 4, [bp.dk, bp.lt, bp.lt]); }
    const cy = v ? 2.0 : 1.9, R = v ? 1.15 : 1.3;
    blobs.push(blob(0, cy, 0, R * 0.85, R * 0.72, R * 0.85, { ord: -1, t: -0.1 }));
    shell(blobs, [0, cy, 0], [R * 0.66, R * (v ? 0.7 : 0.52), R * 0.66], 9, R * 0.46, rs, { ymin: -0.6, sq: 0.85, j: 0.22, jr: 0.28, jp: 0.2 });
    const used = foliage(g, lod, blobs, [PAL.pom], rc, { reserve: 11 * 8, groups: 1 });
    if (!lod) fruits(g, used, 11, 0.1, 0xe2352a, 0xa81a18, rs);
    return g;
  };
  SP.bougainTree = function (v, lod, rs, rc) {
    const g = new G(), blobs = [], bp = BARK.bou, top = v ? [0.2, 1.9, 0.1] : [-0.1, 1.7, 0];
    if (lod) g.tube([[0, 0, 0], top], [0.1, 0.06], 3, [bp.dk, bp.lt]);
    else { g.tube([[0, 0, 0], [0.12, 0.6, -0.08], [-0.1, 1.2, 0.08], top], [0.1, 0.075, 0.065, 0.05], 4, [bp.dk, bp.lt, bp.dk, bp.lt]); g.tube([[0.08, 0, 0.05], [-0.12, 0.6, 0.1], [0.1, 1.2, -0.06], top], [0.07, 0.055, 0.05, 0.04], 3, [bp.dk, bp.lt, bp.dk, bp.lt]); }
    const cy = top[1] + 0.8, R = v ? 1.25 : 1.4;
    blobs.push(blob(top[0], cy, top[2], R * 0.82, R * 0.6, R * 0.82, { ord: -1, k: 0, t: -0.1 }));
    shell(blobs, [top[0], cy + 0.05, top[2]], [R * 0.68, R * 0.46, R * 0.68], 9, R * 0.4, rs, { ymin: -0.35, sq: 0.82, j: 0.22, jr: 0.3, jp: 0.25, kf: (i) => (i === 3 || i === 6 ? 1 : 0) });
    const nc = v ? 6 : 5;                                        // cascades hanging over the rim
    for (let i = 0; i < nc; i++) { const a = rs() * 0.5 + i * TAU / nc, d = R * (0.78 + rs() * 0.12), s = R * (0.3 + rs() * 0.08); blobs.push(blob(top[0] + cos(a) * d, cy - R * (0.3 + rs() * 0.2), top[2] + sin(a) * d, s, s * (1.3 + rs() * 0.35), s, { ord: 20 + i, j: 0.18, t: (rs() - 0.5) * 0.24, k: 0 })); }
    foliage(g, lod, blobs, [PAL.bouB, PAL.bouL], rc, { groups: 1, grad: 0.36, ao: 0.3 });
    return g;
  };
  SP.cactus = function (v, lod, rs, rc) {
    const g = new G(), p = PAL.cactus, pads = [];
    const addPad = (at, az, u, w, h, depth) => {
      const s = [cos(az), 0, sin(az)], n = nrm(cross(s, u)), c = add(at, scl(u, h * 0.92)); pads.push({ c, s, u, n, w, h, depth });
      if (depth >= (v ? 3 : 3)) return;
      const kids = depth === 0 ? 2 : (rs() < 0.62 ? 2 : 1);
      for (let i = 0; i < kids; i++) {
        const th = (kids === 1 ? 90 + (rs() - 0.5) * 70 : (i ? 128 : 52) + (rs() - 0.5) * 26) * DEG, k = 0.78 + rs() * 0.14;
        const at2 = add(c, add(scl(s, w * cos(th) * 0.86), scl(u, h * sin(th) * 0.86))), lean2 = (th - PI / 2) * -0.75;
        let u2 = nrm(add(scl(u, cos(lean2)), scl(s, sin(lean2)))); u2 = nrm([u2[0] + (rs() - 0.5) * 0.3, max(0.35, u2[1]), u2[2] + (rs() - 0.5) * 0.3]);
        if (pads.length < (lod ? 5 : (v ? 16 : 15))) addPad(at2, az + (rs() - 0.5) * 1.6, u2, w * k, h * k, depth + 1);
      }
    };
    const roots = v ? 4 : 3;
    for (let i = 0; i < roots; i++) { const a = i * TAU / roots + rs() * 0.6, d = 0.2 + rs() * 0.22; addPad([cos(a) * d, -0.06, sin(a) * d], a + PI / 2 + (rs() - 0.5) * 0.8, nrm([cos(a) * 0.32, 1, sin(a) * 0.32]), 0.33 + rs() * 0.06, 0.4 + rs() * 0.06, 0); }
    for (const q of pads) {
      const rim = [], rc2 = [], th = q.w * 0.3, nk = lod ? 4 : 6;
      const L = 0.36 + 0.14 * q.depth + (rc() - 0.5) * 0.14;
      for (let k = 0; k < nk; k++) { const a = (k + 0.5) / nk * TAU; rim.push(add(q.c, add(scl(q.s, q.w * cos(a)), scl(q.u, q.h * sin(a))))); rc2.push(ramp(p, L - 0.12 + 0.2 * sin(a))); }
      if (lod) { g.fan(rim, ramp(p, L + 0.1), true, ramp(p, L - 0.05)); continue; }
      const f = add(q.c, scl(q.n, th)), b = sub(q.c, scl(q.n, th)), cc = ramp(p, L + 0.24);
      for (let k = 0; k < nk; k++) { const j = (k + 1) % nk; g.face([f, rim[k], rim[j]], [cc, rc2[k], rc2[j]], q.n); g.face([b, rim[j], rim[k]], [cc, rc2[j], rc2[k]], scl(q.n, -1)); }
    }
    if (!lod) {
      let nf = 0;
      for (let i = pads.length - 1; i >= 0 && nf < 12 && g.tris <= 320 - 6; i--) { const q = pads[i]; if (q.depth < 2) continue; for (let k = 0; k < 2 && nf < 12 && g.tris <= 320 - 6; k++) { const a = (55 + k * 70 + rs() * 20) * DEG; gem(g, add(q.c, add(scl(q.s, q.w * cos(a) * 1.02), scl(q.u, q.h * sin(a) * 1.04))), 0.055, v ? 0xf2c53a : 0xe0456a, v ? 0xd68a1e : 0xa32848, 1.5); nf++; } }
    }
    return g;
  };
  SP.agave = function (v, lod, rs, rc) {
    const g = new G(), p = PAL.agave, N = lod ? 9 : (v ? 20 : 24), Lm = v ? 1.1 : 1.3, edge = lin(0xe3d98c), tipc = lin(0x4a3a2a);
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1), az = i * 2.39996 + (rs() - 0.5) * 0.3, el = 1.42 - 1.1 * Math.pow(t, 0.8), len = Lm * (0.74 + 0.34 * t) * (0.9 + rs() * 0.2), bend = 0.15 + 0.5 * t * rs();
      const D = e => [cos(az) * cos(e), sin(e), sin(az) * cos(e)], s = [-sin(az), 0, cos(az)];
      const p0 = [cos(az) * 0.05, 0.03, sin(az) * 0.05], p1 = add(p0, scl(D(el), len * 0.55)), p2 = add(p1, scl(D(el - bend), len * 0.45));
      const up = nrm(cross(s, D(el))), w0 = 0.085 * Lm, w1 = 0.115 * Lm, Lc = 0.3 + 0.45 * (1 - t) + (rc() - 0.5) * 0.14;
      const c0 = ramp(p, Lc - 0.2), c1 = ramp(p, Lc + 0.1), ct = mix(ramp(p, Lc + 0.2), tipc, 0.5), under = ramp(p, Lc - 0.3);
      const l0 = add(p0, scl(s, w0)), r0 = sub(p0, scl(s, w0)), l1 = add(p1, scl(s, w1)), r1 = sub(p1, scl(s, w1));
      if (lod) { const k1 = sub(p1, scl(up, w1 * 0.8)); g.face([l0, l1, p2], [c0, c1, ct], up); g.face([l1, r1, p2], [c1, c1, ct], up); g.face([r1, r0, p2], [c1, c0, ct], up); if (g.tris + 2 * (N - i - 1) * 1.5 < 44) g.face([l0, r0, k1], under, scl(up, -1)); continue; }
      const k0 = sub(p0, scl(up, w0 * 0.9)), k1 = sub(p1, scl(up, w1 * 0.75));
      if (v) {                                                   // variegated: yellow margins, centre line vertices
        const m0 = sub(p0, scl(up, 0.01)), m1 = sub(p1, scl(up, 0.02));
        g.face([l0, m0, m1, l1], [edge, c0, c1, edge], up); g.face([m0, r0, r1, m1], [c0, edge, edge, c1], up); g.face([l1, m1, p2], [edge, c1, ct], up); g.face([m1, r1, p2], [c1, edge, ct], up);
      } else { g.face([l0, r0, r1, l1], [c0, c0, c1, c1], up); g.face([l1, r1, p2], [c1, c1, ct], up); }
      const dl = nrm(sub(scl(s, 1), up)), dr = nrm(sub(scl(s, -1), up));
      g.face([l0, k0, k1, l1], [under, under, c0, c0], dl); g.face([k0, r0, r1, k1], [under, under, c0, c0], dr); g.face([l1, k1, p2], [c0, c0, ct], dl); g.face([k1, r1, p2], [c0, c0, ct], dr);
    }
    return g;
  };
  SP.bushRound = function (v, lod, rs, rc) {
    const g = new G(), blobs = [];
    if (v) { blobs.push(blob(0, 0.55, 0, 1.0, 0.62, 0.85, { ord: -1, fl: 0.85, t: -0.08 })); shell(blobs, [0, 0.55, 0], [0.7, 0.36, 0.58], 8, 0.5, rs, { ymin: -0.25, sq: 0.8, j: 0.16, jr: 0.25 }); }
    else { blobs.push(blob(0, 0.72, 0, 0.8, 0.74, 0.8, { ord: -1, fl: 0.92, t: -0.08, j: 0.08 })); shell(blobs, [0, 0.74, 0], [0.5, 0.48, 0.5], 8, 0.42, rs, { ymin: -0.5, sq: 0.95, j: 0.1, jr: 0.1, jp: 0.08 }); }
    foliage(g, lod, blobs, [PAL.bush], rc, { groups: 1, fl: 0.9, budget: 200 });
    return g;
  };
  SP.lawnTuft = function (v, lod, rs, rc) {
    const g = new G(), p = PAL.tuft, N = lod ? 3 : (v ? 7 : 9);
    for (let i = 0; i < N; i++) {
      const a = i * 2.39996 + rs(), el = 1.45 - 0.7 * i / N, h = (0.2 + rs() * 0.12) * (v ? 0.85 : 1), w = lod ? 0.05 : 0.028, d = [cos(a) * cos(el), sin(el), sin(a) * cos(el)], s = [-sin(a) * w, 0, cos(a) * w];
      const b = [cos(a) * 0.03, 0, sin(a) * 0.03], tp = add(b, scl(d, h)), L = 0.3 + rc() * 0.3;
      g.leaf([add(b, s), sub(b, s), tp], [ramp(p, L - 0.2), ramp(p, L - 0.2), ramp(p, L + 0.45)], 0.8);
    }
    if (v && !lod) for (let i = 0; i < 3; i++) { const a = i * 2.1 + 0.4; gem(g, [cos(a) * 0.09, 0.2 + i * 0.035, sin(a) * 0.09], 0.028, i === 1 ? 0xffffff : 0xf6d63a, i === 1 ? 0xe6e2d0 : 0xd9a81e, 0.8); }
    return g;
  };

  // Natural size in metres: h = height, r = crown radius (largest horizontal reach), trunkR = radius to collide with.
  // h and r cover both variants; variants[v] is the measured size of each variant. kind: 'tree' (walk under the crown),
  // 'palm', 'column' (foliage down to the ground), 'shrub', 'ground'.
  const TREES = {
    olive: { h: 5.3, r: 3.9, trunkR: 0.38, kind: 'tree', variants: [{ h: 5.3, r: 3.1 }, { h: 5.3, r: 3.9 }] },
    pine: { h: 12, r: 5.6, trunkR: 0.32, kind: 'tree', variants: [{ h: 12, r: 5.6 }, { h: 10.7, r: 4.8 }] },
    cypress: { h: 11, r: 1.3, trunkR: 0.5, kind: 'column', variants: [{ h: 11, r: 1.1 }, { h: 8.6, r: 1.3 }] },
    datePalm: { h: 9.6, r: 3.9, trunkR: 0.36, kind: 'palm', variants: [{ h: 9.6, r: 3.9 }, { h: 6.4, r: 3.2 }] },
    fanPalm: { h: 15.5, r: 3.2, trunkR: 0.26, kind: 'palm', variants: [{ h: 15.5, r: 2.7 }, { h: 12.1, r: 3.2 }] },
    ficus: { h: 9.1, r: 5.7, trunkR: 0.44, kind: 'tree', variants: [{ h: 9.1, r: 5.7 }, { h: 6.9, r: 3 }] },
    jacaranda: { h: 8.2, r: 5.1, trunkR: 0.3, kind: 'tree', variants: [{ h: 8.2, r: 4.8 }, { h: 6.8, r: 5.1 }] },
    poinciana: { h: 5.5, r: 5.8, trunkR: 0.32, kind: 'tree', variants: [{ h: 5.5, r: 5.5 }, { h: 4.8, r: 5.8 }] },
    citrus: { h: 3.6, r: 1.7, trunkR: 0.12, kind: 'tree', variants: [{ h: 3.3, r: 1.7 }, { h: 3.6, r: 1.3 }] },
    carob: { h: 6.1, r: 5.2, trunkR: 0.46, kind: 'tree', variants: [{ h: 6.1, r: 4.7 }, { h: 5.6, r: 5.2 }] },
    eucalyptus: { h: 16.7, r: 4.5, trunkR: 0.42, kind: 'tree', variants: [{ h: 16.7, r: 4.1 }, { h: 14.6, r: 4.5 }] },
    oak: { h: 9.2, r: 5.7, trunkR: 0.44, kind: 'tree', variants: [{ h: 9.2, r: 5.1 }, { h: 8.3, r: 5.7 }] },
    pomegranate: { h: 3.1, r: 1.5, trunkR: 0.15, kind: 'shrub', variants: [{ h: 3, r: 1.5 }, { h: 3.1, r: 1.5 }] },
    bougainTree: { h: 3.8, r: 1.9, trunkR: 0.1, kind: 'shrub', variants: [{ h: 3.6, r: 1.9 }, { h: 3.8, r: 1.7 }] },
    cactus: { h: 1.7, r: 1.4, trunkR: 0.8, kind: 'shrub', variants: [{ h: 1.7, r: 1.4 }, { h: 1.6, r: 1.4 }] },
    agave: { h: 1.0, r: 1.5, trunkR: 0.6, kind: 'shrub', variants: [{ h: 1.0, r: 1.5 }, { h: 0.9, r: 1.2 }] },
    bushRound: { h: 1.4, r: 1.2, trunkR: 0.75, kind: 'shrub', variants: [{ h: 1.4, r: 0.9 }, { h: 1.2, r: 1.2 }] },
    lawnTuft: { h: 0.3, r: 0.2, trunkR: 0, kind: 'ground', variants: [{ h: 0.3, r: 0.2 }, { h: 0.3, r: 0.2 }] }
  };
  const SPECIES = Object.keys(TREES), TSCALE = { cactus: 0.76, poinciana: 0.92 }, SITS = { bushRound: 1, agave: 1, cactus: 1 };
  // KITS.tree(species, variant 0|1, lod 0|1) -> geometry with the trunk base at the origin, natural size
  function tree(species, variant, lod) {
    const v = variant ? 1 : 0, l = lod ? 1 : 0;
    return cached('tree|' + species + '|' + v + '|' + l, () => {
      if (!SP[species]) throw new Error('KITS.tree: unknown species "' + species + '"');
      const h = hashStr(species), g = SP[species](v, l, rng(h + v * 7919), rng(h * 3 + v * 131 + l * 17));
      if (SITS[species]) { let y0 = 1e9; for (let i = 1; i < g.p.length; i += 3) y0 = min(y0, g.p[i]); for (let i = 1; i < g.p.length; i += 3) g.p[i] -= y0 + 0.03; }   // sit on the ground
      return g.build(TSCALE[species] || 1);
    });
  }

  // ================================================================== STREET FURNITURE
  // Discrete objects are centred on the origin (x, z) and stand on y = 0 with their front towards +Z.
  // Pieces with a length argument run along +X from x = 0 and are centred on z = 0.
  const piece = (key, fn) => cached(key, () => { const g = new G(); const extra = fn(g); const geo = g.build(); if (extra) Object.assign(geo.userData, extra); return geo; });
  const vr = (seed, n) => (((seed | 0) % n) + n) % n;
  const RX = (x, y, z, fn, g) => g.xf(M(x, y, z, 0, 0, -PI / 2), fn);          // local +Y becomes +X
  const RZ = (x, y, z, fn, g) => g.xf(M(x, y, z, PI / 2, 0, 0), fn);           // local +Y becomes +Z

  // lamp(style) -> { geo, headX, headY, heads: [{ x, y, z }] }. Styles: 'arm' (7 m road lamp, arm towards +X),
  // 'double' (two arms, heads at +-headX), 'park' (3.4 m green post with a square dark lantern), 'green' (5 m thin green pole, short arm)
  function lamp(style) {
    style = style || 'arm';
    return cached('lamp|' + style, () => {
      const g = new G(), heads = [];
      if (style === 'park') {
        const gc = K.poleGreen, gd = K.poleGreenD;
        g.cyl(0, 0, 0, 0.12, 0.1, 0.1, 8, gd);
        g.cyl(0, 0.1, 0, 0.078, 0.07, 0.85, 8, gd, { top: gc });
        g.cyl(0, 0.95, 0, 0.05, 0.043, 2.05, 6, gc, { caps: '' });
        g.cyl(0, 3.0, 0, 0.043, 0.11, 0.09, 6, gd, { caps: '' });
        g.box(0, 3.12, 0, 0.38, 0.06, 0.38, 0x1c2a22, { skip: '' });
        g.box(0, 3.27, 0, 0.3, 0.24, 0.3, K.lampPale, { skip: 'tb' });
        for (let i = 0; i < 4; i++) g.box((i & 1 ? 1 : -1) * 0.165, 3.27, (i & 2 ? 1 : -1) * 0.165, 0.04, 0.24, 0.04, 0x1c2a22, { skip: 'tb' });
        g.box(0, 3.43, 0, 0.44, 0.08, 0.44, 0x1c2a22, { skip: '', tx: 0.78, tz: 0.78 });
        heads.push({ x: 0, y: 3.27, z: 0 });
      } else if (style === 'green') {
        const gc = K.poleGreen, gd = K.poleGreenD;
        g.cyl(0, 0, 0, 0.13, 0.1, 0.08, 8, gd);
        g.cyl(0, 0.08, 0, 0.07, 0.062, 0.9, 6, gd, { top: gc, caps: '' });
        g.cyl(0, 0.98, 0, 0.055, 0.04, 3.9, 6, gc, { caps: '' });
        g.tube([[0, 4.82, 0], [0.1, 4.98, 0], [0.42, 5.04, 0], [0.7, 5.04, 0]], [0.04, 0.034, 0.03, 0.03], 4, gc);
        g.box(0.92, 5.04, 0, 0.5, 0.09, 0.22, gd, { skip: 'b', tx: 0.8, tz: 0.7 });
        g.box(0.93, 4.985, 0, 0.4, 0.02, 0.16, K.lampPale, { skip: 't' });
        heads.push({ x: 0.93, y: 4.98, z: 0 });
      } else {
        const dbl = style === 'double';
        g.box(0, 0.09, 0, 0.4, 0.18, 0.4, K.concrete);
        g.cyl(0, 0.18, 0, 0.105, 0.09, 1.0, 6, 0x8a9095, { caps: '' });
        g.cyl(0, 1.18, 0, 0.085, 0.055, 5.5, 6, K.galv, { caps: dbl ? 't' : '' });
        for (const s of dbl ? [1, -1] : [1]) {
          g.tube([[0, 6.66, 0], [0.12 * s, 6.96, 0], [0.55 * s, 7.12, 0], [1.5 * s, 7.15, 0]], [0.052, 0.046, 0.04, 0.04], 5, K.galv);
          g.xf(M(1.95 * s, 7.14, 0, 0, s > 0 ? 0 : PI, 0), q => { q.box(0, 0, 0, 0.9, 0.1, 0.3, 0x55595e, { skip: 'b', tx: 0.86, tz: 0.7 }); q.box(0.04, -0.06, 0, 0.62, 0.025, 0.22, K.lampPale, { skip: 't' }); });
          heads.push({ x: 1.99 * s, y: 7.07, z: 0 });
        }
      }
      return { geo: g.build(), headX: heads[0].x, headY: heads[0].y, heads };
    });
  }

  function slats(g, x0, x1, y, z0, z1, n, th, col, colB, skip) {      // n wooden slats along X, spread from z0 to z1
    const w = (z1 - z0) / n;
    for (let i = 0; i < n; i++) g.box((x0 + x1) / 2, y, z0 + (i + 0.5) * w, x1 - x0, th, w * 0.82, i % 2 && colB !== undefined ? colB : col, { skip: skip || '' });
  }
  function bench(seed) {
    const v = vr(seed, 3);
    return piece('bench|' + v, g => {
      const L = 1.8, wd = [K.wood, 0x8a5a35, 0xa9a59a][v], wd2 = [K.woodL, 0x9a6a40, 0xb6b2a6][v], fr = [0x1f3a2a, K.dark, K.concD][v];
      if (v === 2) {                                             // concrete bench with wooden seat
        for (const s of [-1, 1]) g.box(s * 0.68, 0.21, 0, 0.16, 0.42, 0.46, K.concrete, { tz: 0.82 });
        g.box(0, 0.45, 0, L, 0.07, 0.5, K.concD, { skip: '' }); slats(g, -L / 2 + 0.04, L / 2 - 0.04, 0.505, -0.22, 0.22, 3, 0.04, K.wood, K.woodL);
        return;
      }
      for (const s of [-1, 1]) {
        const x = s * (L / 2 - 0.2);
        g.box(x, 0.21, 0.17, 0.05, 0.42, 0.05, fr); g.box(x, 0.21, -0.2, 0.05, 0.42, 0.05, fr);
        g.box(x, 0.4, -0.015, 0.05, 0.045, 0.42, fr, { skip: '' });
        g.xf(M(x, 0.42, -0.2, -0.22, 0, 0), q => q.box(0, 0.24, 0, 0.05, 0.5, 0.045, fr, { skip: 'b' }));
        if (v === 0) g.box(x, 0.6, 0.0, 0.05, 0.035, 0.44, fr, { skip: '' });            // arm rest
      }
      slats(g, -L / 2, L / 2, 0.445, -0.16, 0.24, 4, 0.04, wd, wd2, 'b');
      g.xf(M(0, 0.42, -0.2, -0.22, 0, 0), q => { for (let i = 0; i < 3; i++) q.box(0, 0.16 + i * 0.13, 0.04, L, 0.1, 0.035, i % 2 ? wd2 : wd, { skip: '' }); });
    });
  }
  function busShelter(seed) {
    const v = vr(seed, 3);
    return piece('busShelter|' + v, g => {
      const W = 3.6, D = 1.5, H = 2.45, fr = [0x3d4348, 0x1f5a3a, 0x24508a][v], gl = K.glassT, gl2 = 0x8fb7c6;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.box(sx * (W / 2 - 0.05), H / 2, sz < 0 ? -D / 2 + 0.05 : D / 2 - 0.35, 0.08, H, 0.08, fr, { skip: 'tb' });
      g.box(0, H + 0.05, 0.08, W + 0.3, 0.1, D + 0.5, fr, { skip: '', topFace: 0xd9dcdc });                    // roof
      g.box(0, H - 0.06, D / 2 + 0.3, W + 0.3, 0.14, 0.04, v === 1 ? 0xe8e4d2 : K.yellow, { skip: 'k' });       // front fascia strip
      for (let i = 0; i < 3; i++) { const x0 = -W / 2 + 0.1 + i * (W - 0.2) / 3, x1 = x0 + (W - 0.2) / 3 - 0.04; g.quad2([x0, 0.25, -D / 2 + 0.05], [x1, 0.25, -D / 2 + 0.05], [x1, H - 0.2, -D / 2 + 0.05], [x0, H - 0.2, -D / 2 + 0.05], i === 1 ? gl2 : gl); }
      g.box(0, 0.2, -D / 2 + 0.05, W - 0.1, 0.05, 0.05, fr, { skip: '' }); g.box(0, H - 0.17, -D / 2 + 0.05, W - 0.1, 0.05, 0.05, fr, { skip: '' });
      for (const sx of [-1, 1]) { const x = sx * (W / 2 - 0.05), z1 = v === 2 && sx > 0 ? -D / 2 + 0.6 : D / 2 - 0.4; g.quad2([x, 0.25, z1], [x, 0.25, -D / 2 + 0.1], [x, H - 0.2, -D / 2 + 0.1], [x, H - 0.2, z1], gl); }
      for (const sx of [-1, 1]) g.box(sx * 1.0, 0.22, -0.3, 0.06, 0.44, 0.3, fr);                                  // bench
      slats(g, -1.35, 1.35, 0.47, -0.5, -0.12, 2, 0.04, K.wood, K.woodL);
      g.box(0.0, 0.85, -D / 2 + 0.12, 2.7, 0.14, 0.03, K.wood, { skip: 'k' });
      const px = W / 2 + 0.55;                                                                                    // yellow stop flag
      g.cyl(px, 0, D / 2 - 0.3, 0.035, 0.035, 2.7, 5, K.galv);
      g.box(px - 0.24, 2.45, D / 2 - 0.3, 0.42, 0.42, 0.03, K.yellow, { skip: '' });
      g.box(px - 0.24, 2.5, D / 2 - 0.28, 0.26, 0.12, 0.012, K.black, { skip: 'k' }); g.box(px - 0.24, 2.34, D / 2 - 0.28, 0.3, 0.05, 0.012, K.black, { skip: 'k' });
    });
  }
  function trashCan(seed) {
    const v = vr(seed, 3);
    return piece('trashCan|' + v, g => {
      if (v === 0) {                                             // green municipal bin hanging on a post, with a hood
        g.cyl(-0.26, 0, 0, 0.03, 0.03, 1.05, 5, K.dark);
        g.lathe([[0.17, 0.3, 0x1f5a30], [0.215, 0.82, 0x2f7d3a], [0.225, 0.86, 0x2f7d3a]], 8, { caps: 'b' });
        g.cyl(0, 0.86, 0, 0.2, 0.2, 0.01, 8, 0x101312);
        g.lathe([[0.235, 0.98, 0x256a30], [0.2, 1.06, 0x2f7d3a], [0, 1.1, 0x3b8f46]], 8); g.cyl(0, 0.94, 0, 0.235, 0.235, 0.04, 8, 0x256a30, { caps: '' });
        for (let i = 0; i < 3; i++) { const a = i * TAU / 3 + 0.5; g.box(cos(a) * 0.215, 0.9, sin(a) * 0.215, 0.03, 0.1, 0.03, K.dark, { skip: 'tb' }); }
        g.box(-0.24, 0.6, 0, 0.06, 0.05, 0.1, K.dark, { skip: '' });
      } else if (v === 1) {                                      // concrete tub with pebble finish and a steel liner
        g.lathe([[0.27, 0, 0x9c978a], [0.33, 0.1, 0xb5b0a2], [0.34, 0.66, 0xc4bfb0], [0.3, 0.72, 0xa9a598]], 8, { flat: true });
        g.lathe([[0.3, 0.72, 0xa9a598], [0.25, 0.72, 0x8a8f93], [0.25, 0.62, 0x2a2c2e]], 8); g.cyl(0, 0.6, 0, 0.25, 0.25, 0.02, 8, 0x1b1c1d);
      } else {                                                   // slatted steel bin with an orange top ring
        g.lathe([[0.23, 0.06, 0x3a3f44], [0.25, 0.85, 0x4a5056]], 10, { flat: true, caps: 'b' });
        for (let i = 0; i < 10; i += 2) { const a = (i + 0.5) / 10 * TAU; g.xf(M(cos(a) * 0.243, 0.45, sin(a) * 0.243, 0, -a + PI / 2, 0), q => q.quad([-0.045, -0.34, 0], [0.045, -0.34, 0], [0.045, 0.36, 0], [-0.045, 0.36, 0], 0x74797e)); }
        g.lathe([[0.25, 0.85, K.orange], [0.275, 0.9, K.orange], [0.2, 0.93, 0xc9630f], [0.2, 0.86, 0x151617]], 10); g.cyl(0, 0.84, 0, 0.2, 0.2, 0.02, 10, 0x151617);
        for (let i = 0; i < 3; i++) { const a = i * TAU / 3; g.box(cos(a) * 0.19, 0.03, sin(a) * 0.19, 0.05, 0.06, 0.05, K.dark); }
      }
    });
  }
  function bollard() {
    return piece('bollard', g => {
      g.lathe([[0.1, 0, 0x2b2f33], [0.085, 0.06, 0x33383d], [0.075, 0.62, 0x3a4046], [0.075, 0.62, K.white], [0.075, 0.74, K.white], [0.075, 0.74, 0x3a4046], [0.075, 0.84, 0x3a4046], [0.055, 0.9, 0x4a5056], [0, 0.92, 0x565c63]], 7);
    });
  }
  function hydrant() {
    return piece('hydrant', g => {
      const r = 0xc9261e, rd = 0x9a1b16;
      g.cyl(0, 0, 0, 0.13, 0.13, 0.05, 8, rd);
      g.lathe([[0.075, 0.05, rd], [0.075, 0.62, r], [0.11, 0.66, r], [0.11, 0.7, r], [0.08, 0.78, r], [0, 0.82, 0xd9362c]], 8);
      for (const s of [-1, 1]) g.xf(M(0, 0.52, 0, 0, s > 0 ? 0.5 : PI - 0.5, 0.35), q => RX(0.05, 0, 0, w => { w.cyl(0, 0, 0, 0.05, 0.05, 0.14, 6, r, { caps: '' }); w.cyl(0, 0.14, 0, 0.068, 0.068, 0.05, 6, K.galv); }, q));
      g.box(0, 0.86, 0, 0.07, 0.08, 0.07, K.galv);
    });
  }
  const DUMP = { green: [0x2a6b35, 0x1f5229], blue: [0x1f5fae, 0x184a88], orange: [0xe8791c, 0xb95c12], brown: [0x7a4f2e, 0x5c3b22], grey: [0x6d7277, 0x51565a], purple: [0x7b3fa0, 0x5f2f7d] };
  function dumpster(color) {
    const cc = DUMP[color] ? color : 'green';
    return piece('dumpster|' + cc, g => {
      const c = DUMP[cc][0], d = DUMP[cc][1], W = 1.36, D = 1.05;
      g.box(0, 0.72, 0, W * 0.86, 0.94, D * 0.82, d, { top: c, tx: 1 / 0.86, tz: 1 / 0.82, skip: '' });
      g.box(0, 1.22, 0, W + 0.06, 0.07, D + 0.06, d, { skip: '' });                         // rim
      g.xf(M(0, 1.255, -D / 2, 0.06, 0, 0), q => q.box(0, 0.09, D / 2 + 0.02, W + 0.08, 0.18, D + 0.1, c, { skip: 'b', tx: 0.9, tz: 0.72, top: d }));   // domed lid
      g.box(0, 1.3, D / 2 + 0.06, 0.5, 0.04, 0.05, K.dark, { skip: '' });                    // lid handle
      for (const s of [-1, 1]) RX(s * (W / 2 + 0.02) - 0.04, 1.0, 0, q => q.cyl(0, 0, 0, 0.04, 0.04, 0.08, 5, K.dark, { caps: 'tb' }), g);   // lifting trunnions
      for (let i = 0; i < 3; i++) g.box((i - 1) * 0.42, 0.72, D * 0.41 + 0.035, 0.05, 0.8, 0.03, d, { skip: 'kb', tz: 1, tx: 1 });   // front ribs
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        g.box(sx * 0.48, 0.2, sz * 0.36, 0.05, 0.12, 0.05, K.dark, { skip: 'tb' });
        RX(sx * 0.48 - 0.03, 0.09, sz * 0.36, q => q.cyl(0, 0, 0, 0.09, 0.09, 0.06, 5, K.rubber, { caps: sx > 0 ? 't' : 'b' }), g);
      }
    });
  }
  function recyclingCage() {
    return piece('recyclingCage', g => {
      const W = 1.5, D = 1.1, H = 1.75, fr = 0x6c7378, wire = 0x8d959b, hw = W / 2, hd = D / 2;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.box(sx * hw, H / 2, sz * hd, 0.05, H, 0.05, fr, { skip: 'tb' });
      // bottles inside: a pale heap that fills two thirds of the cage
      g.box(0, 0.62, 0, W - 0.08, 1.12, D - 0.08, 0x9fd0c9, { top: 0xd6efe9, skip: 'b', tx: 0.97, tz: 0.97 });
      for (let i = 0; i < 3; i++) g.box(-0.42 + i * 0.42, 1.2 + (i % 2) * 0.05, (i % 3 - 1) * 0.25, 0.22, 0.1, 0.24, [0xe9f5f2, 0x8cc7e0, 0xbfe6c2, 0xf2f2f2, 0x9ad4c0][i], { skip: 'b', ry: i * 0.7 });
      const bar = (a, b, n) => { const t = 0.012; if (n === 'x') g.quad2([a[0], a[1] - t, a[2]], [b[0], a[1] - t, a[2]], [b[0], a[1] + t, a[2]], [a[0], a[1] + t, a[2]], wire); else if (n === 'z') g.quad2([a[0], a[1] - t, a[2]], [a[0], a[1] - t, b[2]], [a[0], a[1] + t, b[2]], [a[0], a[1] + t, a[2]], wire); else if (n === 'yx') g.quad2([a[0] - t, a[1], a[2]], [a[0] + t, a[1], a[2]], [a[0] + t, b[1], a[2]], [a[0] - t, b[1], a[2]], wire); else g.quad2([a[0], a[1], a[2] - t], [a[0], a[1], a[2] + t], [a[0], b[1], a[2] + t], [a[0], b[1], a[2] - t], wire); };
      for (const sz of [-1, 1]) { for (let i = 1; i <= 3; i++) bar([-hw, i * H / 4 - 0.06, sz * hd], [hw, 0, sz * hd], 'x'); for (let i = 1; i <= 3; i++) bar([-hw + i * W / 4, 0.05, sz * hd], [0, H - 0.1, 0], 'yx'); }
      for (const sx of [-1, 1]) { for (let i = 1; i <= 3; i++) bar([sx * hw, i * H / 4 - 0.06, -hd], [0, 0, hd], 'z'); bar([sx * hw, 0.05, 0], [0, H - 0.1, 0], 'yz'); }
      g.box(0, H + 0.05, 0, W + 0.12, 0.14, D + 0.12, K.orange, { skip: '', tx: 0.94, tz: 0.9, top: 0xf59a3a });           // orange lid
      g.box(0, H - 0.2, hd + 0.02, 0.7, 0.36, 0.03, K.orange, { skip: 'k' });                                             // sign plate with two feed holes
      for (const s of [-1, 1]) g.xf(M(s * 0.17, H - 0.2, hd + 0.04), q => q.fan([0, 1, 2, 3, 4, 5, 6, 7].map(k => [cos(k / 8 * TAU) * 0.1, sin(k / 8 * TAU) * 0.1, 0]), 0x1a1a1a));
    });
  }
  function bottleBank() {
    return piece('bottleBank', g => {
      const c = 0x7b3fa0, d = 0x5a2c78, l = 0x9a5cc0;
      g.lathe([[0.62, 0, d], [0.72, 0.12, d], [0.76, 0.75, c], [0.66, 1.2, c], [0.42, 1.52, l], [0.14, 1.66, l], [0.1, 1.74, 0x55595e]], 9);
      g.cyl(0, 1.74, 0, 0.1, 0.1, 0.03, 9, 0x55595e);
      g.tube([[-0.07, 1.76, 0], [-0.07, 1.86, 0], [0.07, 1.86, 0], [0.07, 1.76, 0]], [0.016, 0.016, 0.016, 0.016], 3, K.galv);
      for (const a of [PI / 2 - 0.55, PI / 2 + 0.55, -PI / 2]) g.xf(M(cos(a) * 0.72, 1.02, sin(a) * 0.72, 0.36, -a + PI / 2, 0), q => { q.fan([0, 1, 2, 3, 4, 5, 6, 7].map(k => [cos(k / 8 * TAU) * 0.13, sin(k / 8 * TAU) * 0.13, 0.02]), 0x141414); q.fan([0, 1, 2, 3, 4, 5, 6, 7].map(k => [cos(k / 8 * TAU) * 0.17, sin(k / 8 * TAU) * 0.17, 0.012]), 0xd9d2e3); });
      g.xf(M(0, 0.5, 0.775, -0.03, 0, 0), q => q.quad([-0.2, -0.13, 0], [0.2, -0.13, 0], [0.2, 0.13, 0], [-0.2, 0.13, 0], 0xf1eef5));
    });
  }
  function electricBox() {
    return piece('electricBox', g => {
      const c = 0x6a7074, l = 0x858b8f, W = 1.1, D = 0.36, H = 1.25;
      g.box(0, 0.08, 0, W + 0.12, 0.16, D + 0.12, K.concrete);
      g.box(0, 0.16 + H / 2, 0, W, H, D, c, { top: l, skip: 'tb' });
      g.box(0, 0.16 + H + 0.03, 0.02, W + 0.08, 0.06, D + 0.1, 0x565b5f, { skip: '' });
      const z = D / 2 + 0.006;
      for (const s of [-1, 1]) { g.quad([s * 0.27 - 0.245, 0.24, z], [s * 0.27 + 0.245, 0.24, z], [s * 0.27 + 0.245, 0.16 + H - 0.08, z], [s * 0.27 - 0.245, 0.16 + H - 0.08, z], l, l, 0x90969a, 0x90969a); g.box(s * 0.07, 0.85, z + 0.01, 0.03, 0.12, 0.02, K.dark, { skip: 'k' }); }
      for (let i = 0; i < 3; i++) g.quad([-0.44, 0.34 + i * 0.05, z + 0.004], [-0.1, 0.34 + i * 0.05, z + 0.004], [-0.1, 0.36 + i * 0.05, z + 0.004], [-0.44, 0.36 + i * 0.05, z + 0.004], 0x3a3e41);
      g.tri([0.27 - 0.1, 1.02, z + 0.004], [0.27 + 0.1, 1.02, z + 0.004], [0.27, 1.2, z + 0.004], K.yellow);                    // warning sticker
      g.quad([0.26, 1.05, z + 0.008], [0.285, 1.05, z + 0.008], [0.285, 1.15, z + 0.008], [0.26, 1.15, z + 0.008], K.black);
    });
  }
  function postBox() {
    return piece('postBox', g => {
      const r = 0xc8201c, d = 0x9a1815;
      g.cyl(0, 0, 0, 0.16, 0.14, 0.04, 6, K.dark); g.cyl(0, 0.04, 0, 0.045, 0.045, 0.72, 5, K.dark, { caps: '' });
      g.box(0, 1.06, 0, 0.44, 0.6, 0.34, d, { top: r, skip: '' });
      g.box(0, 1.4, 0, 0.48, 0.09, 0.38, r, { skip: 'b', tx: 0.82, tz: 0.6 });
      const z = 0.176;
      g.quad([-0.15, 1.2, z], [0.15, 1.2, z], [0.15, 1.24, z], [-0.15, 1.24, z], 0x1a0b0a);                               // slot
      g.box(0, 1.265, z + 0.015, 0.36, 0.02, 0.05, d, { skip: 'k' });
      g.quad([-0.15, 0.9, z], [0.15, 0.9, z], [0.15, 1.12, z], [-0.15, 1.12, z], K.white);                                // info plate
      g.quad([-0.11, 1.0, z + 0.004], [0.11, 1.0, z + 0.004], [0.11, 1.03, z + 0.004], [-0.11, 1.03, z + 0.004], r); g.quad([-0.11, 0.94, z + 0.004], [0.05, 0.94, z + 0.004], [0.05, 0.96, z + 0.004], [-0.11, 0.96, z + 0.004], 0x55595e);
    });
  }
  function phonePole() {
    return piece('phonePole', g => {
      const w = 0x6a543f, wl = 0x8a7258;
      g.cyl(0, 0, 0, 0.15, 0.09, 8.6, 6, w, { top: wl });
      g.box(0, 7.9, 0.02, 1.9, 0.1, 0.1, w, { skip: '' }); g.box(0, 7.2, 0.02, 1.3, 0.09, 0.09, w, { skip: '' });
      for (const x of [-0.85, -0.4, 0.4, 0.85]) g.cyl(x, 7.95, 0.02, 0.04, 0.03, 0.14, 4, 0xd9d6cc);
      for (const x of [-0.55, 0.55]) g.cyl(x, 7.24, 0.02, 0.04, 0.03, 0.13, 4, 0xd9d6cc);
      for (const s of [-1, 1]) g.tube([[s * 0.6, 7.86, 0.05], [0, 7.3, 0.1]], [0.02, 0.02], 3, K.galv);
      g.box(0.02, 5.6, 0.16, 0.26, 0.36, 0.16, 0x7d8388, { skip: '' });                                                  // junction box
      g.box(0, 2.0, 0.1, 0.1, 0.16, 0.02, K.yellow, { skip: 'k' });                                                      // number tag
    });
  }
  function bikeRack() {
    return piece('bikeRack', g => {
      for (let i = 0; i < 4; i++) { const x = (i - 1.5) * 0.65; g.tube([[x, 0, -0.32], [x, 0.66, -0.32], [x, 0.82, -0.2], [x, 0.82, 0.2], [x, 0.66, 0.32], [x, 0, 0.32]], [0.026, 0.026, 0.026, 0.026, 0.026, 0.026], 4, K.galv); }
      for (const z of [-0.32, 0.32]) g.box(0, 0.015, z, 2.25, 0.03, 0.1, 0x7b8086);
    });
  }
  const FLOWER = [[0xd9304a, 0xf2637a], [0xf2c21a, 0xffe46a], [0x8a4fd0, 0xb88cf0], [0xf2b8cc, 0xffe3ec], [0xe8642a, 0xffa05a], [0xe0408f, 0xf58ac0]];
  function planterBox(len, seed) {
    len = clamp(+len || 2, 0.6, 12); const v = vr(seed, 4);
    return piece('planterBox|' + len.toFixed(2) + '|' + (seed | 0), g => {
      const rnd = rng((seed | 0) * 53 + 11), W = 0.7, H = [0.5, 0.45, 0.6, 0.42][v], body = [0xbdb8ab, 0x8d5f3a, 0xa5532f, 0xe9e5da][v], top = [0xcfcabd, 0xa9764a, 0xbf6a40, 0xf4f1e8][v];
      g.box(len / 2, H / 2, 0, len, H, W, body, { top, skip: 'tb', tx: v === 2 ? 1.04 : 1, tz: v === 2 ? 1.08 : 1 });
      const k = v === 2 ? 1.06 : 1, rim = 0.06;
      g.flat(len / 2 - len * (v === 2 ? 0.52 : 0.5), -W * k / 2, len / 2 + len * (v === 2 ? 0.52 : 0.5), W * k / 2, H, top);      // rim
      g.flat(rim, -W / 2 + rim, len - rim, W / 2 - rim, H + 0.004, K.soil);
      const n = clamp(Math.round(len / 0.6), 1, 8), fc = FLOWER[vr(seed >> 2, FLOWER.length)], fc2 = FLOWER[vr((seed >> 2) + 2, FLOWER.length)], blobs = [];
      for (let i = 0; i < n; i++) {
        const x = (i + 0.5) / n * len + (rnd() - 0.5) * 0.1, s = 0.2 + rnd() * 0.07, flower = i % 3 !== 1;
        blobs.push(blob(x, H + s * 0.55, (rnd() - 0.5) * 0.14, min(s * 1.3, len / n * 0.62), s * (flower ? 0.85 : 1.25), s * 1.15, { k: 0, bt: flower ? 1 : 0, bk: i % 2 ? 1 : 2, j: 0.2, fl: 0.8, t: (rnd() - 0.5) * 0.2 }));
      }
      crown(g, blobs, [PAL.bush, pal(mulHex(fc[0], 0.7), fc[0], fc[1]), pal(mulHex(fc2[0], 0.7), fc2[0], fc2[1])], { budget: 400, grad: 0.3, ao: 0.2 }, rnd);
    });
  }
  function mulHex(h, k) { const c = new T.Color(h); return (clamp(Math.round(c.r * k * 255), 0, 255) << 16) | (clamp(Math.round(c.g * k * 255), 0, 255) << 8) | clamp(Math.round(c.b * k * 255), 0, 255); }
  // roundabout island: kerb ring painted black / white, paved apron, lawn, a ring of flowers and a planted mound
  function roundaboutCentre(r, seed) {
    r = clamp(+r || 4, 1.5, 14);
    return piece('roundaboutCentre|' + r.toFixed(2) + '|' + (seed | 0), g => {
      const rnd = rng((seed | 0) * 97 + 5), n = 12, fc = FLOWER[vr(seed, FLOWER.length)], fc2 = FLOWER[vr(seed + 3, FLOWER.length)], kh = 0.17;
      const P = (rad, y, k) => { const a = k / n * TAU; return [cos(a) * rad, y, sin(a) * rad]; };
      const grass = lin(0x5d9440), grassD = lin(0x4f8739), pv = lin(0xb9a48e), pv2 = lin(0xa98f7c);
      const ra = r - 0.25, r1 = r - min(1.0, r * 0.22), r2 = r * 0.6, r3 = r * 0.42, h1 = kh + 0.05, h2 = kh + r * 0.05, h3 = kh + r * 0.085;
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n, kc = k % 2 ? 0x1c1c1e : 0xf0f0ec, f = lin((k >> 1) % 2 ? fc[0] : fc2[0]), fl = lin((k >> 1) % 2 ? fc[1] : fc2[1]);
        g.quad(P(r, 0, j), P(r, 0, k), P(ra, kh, k), P(ra, kh, j), kc);                                // kerb
        g.quad(P(ra, kh, j), P(ra, kh, k), P(r1, h1, k), P(r1, h1, j), k % 2 ? pv : pv2);               // apron
        g.quad(P(r1, h1, j), P(r1, h1, k), P(r2, h2, k), P(r2, h2, j), grass, grass, grassD, grassD);   // lawn
        g.quad(P(r2, h2, j), P(r2, h2, k), P(r3, h3, k), P(r3, h3, j), f, f, fl, fl);                    // flowers
        g.tri(P(r3, h3, j), P(r3, h3, k), [0, h3 + r * 0.03, 0], grassD, grassD, grass);
      }
      const blobs = [], nb = 4;
      for (let i = 0; i < nb; i++) { const a = i / nb * TAU + rnd(), d = r * (0.14 + rnd() * 0.12), s = clamp(r * 0.12, 0.3, 0.8) * (0.8 + rnd() * 0.4); blobs.push(blob(cos(a) * d, h3 + s * 0.5, sin(a) * d, s, s * 0.85, s, { fl: 0.7, t: (rnd() - 0.5) * 0.2 })); }
      crown(g, blobs, [PAL.bush], { budget: 400, grad: 0.3, ao: 0.2 }, rnd);
    });
  }
  // speed bump across the road: x from 0 to w, hump 1.5 m deep and 9 cm high with yellow / black ramps
  function speedBump(w) {
    w = clamp(+w || 6, 1, 14);
    return piece('speedBump|' + w.toFixed(2), g => {
      const n = clamp(Math.round(w / 0.5), 2, 16), dx = w / n, D = 0.75, T2 = 0.32, h = 0.09, top = 0x3b3c3e;
      for (let i = 0; i < n; i++) {
        const x0 = i * dx, x1 = x0 + dx, c = i % 2 ? 0x1d1d1f : K.yellow;
        g.quad([x0, 0.004, D], [x1, 0.004, D], [x1, h, T2], [x0, h, T2], c); g.quad([x1, 0.004, -D], [x0, 0.004, -D], [x0, h, -T2], [x1, h, -T2], c);
      }
      g.quad([0, h, T2], [w, h, T2], [w, h, -T2], [0, h, -T2], top);
      g.fan([[0, 0.004, D], [0, h, T2], [0, h, -T2], [0, 0.004, -D]], top); g.fan([[w, 0.004, -D], [w, h, -T2], [w, h, T2], [w, 0.004, D]], top);
    });
  }
  // dropped kerb for a crossing: 1.6 m wide, pavement level (0.15) at z = -0.6 down to the road at z = +0.6, yellow tactile strip
  function kerbRamp() {
    return piece('kerbRamp', g => {
      const W = 1.6, h = 0.15, c = 0xbdb9ae, cd = 0xa29e94;
      g.quad([-W / 2, 0.01, 0.6], [W / 2, 0.01, 0.6], [W / 2, h, -0.6], [-W / 2, h, -0.6], cd, cd, c, c);
      for (const s of [-1, 1]) {                                 // side flares
        const a = [s * W / 2, 0.01, 0.6], b = [s * W / 2, h, -0.6], o = [s * (W / 2 + 0.45), h, 0.6], o2 = [s * (W / 2 + 0.45), h, -0.6];
        g.face([a, o, b], [cd, c, c], [0, 1, 0]); g.face([o, o2, b], c, [0, 1, 0]);
        g.face([a, [s * (W / 2 + 0.45), 0, 0.6], o], K.kerb, [0, 0, 1]);
      }
      const y = t => 0.01 + (h - 0.01) * t + 0.006;
      g.quad([-W / 2 + 0.05, y(0.12), 0.6 - 1.2 * 0.12], [W / 2 - 0.05, y(0.12), 0.6 - 1.2 * 0.12], [W / 2 - 0.05, y(0.5), 0.6 - 1.2 * 0.5], [-W / 2 + 0.05, y(0.5), 0.6 - 1.2 * 0.5], 0xe9c53a);
    });
  }

  // ================================================================== ROAD SIGNS (Israeli shapes and colours, no text)
  // Pole of 2.4 m at the origin, plate centred at y = 2.05 and facing +Z. Layers of the face are 6 mm apart.
  const SIGN = { red: 0xd0211c, blue: 0x1557a8, white: 0xf4f4f0, black: 0x161616, back: 0x8f959a, yellow: 0xf5c518 };
  const SIGNS = ['stop', 'yield', 'crosswalk', 'roundabout', 'noEntry', 'speed30', 'speed50', 'bump', 'parking', 'school', 'deadEnd'];
  function roadSign(kind) {
    if (SIGNS.indexOf(kind) < 0) throw new Error('KITS.roadSign: unknown kind "' + kind + '"');
    return piece('roadSign|' + kind, g => {
      const S = SIGN, cy = 2.05, z0 = 0.045, dz = 0.006;
      g.cyl(0, 0, 0, 0.032, 0.032, 2.4, 5, K.galv);
      const ngon = (n, r, ph) => { const a = []; for (let k = 0; k < n; k++) a.push([cos(ph + k / n * TAU) * r, sin(ph + k / n * TAU) * r]); return a; };
      const ccw = pts => { let ar = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; ar += a[0] * b[1] - b[0] * a[1]; } return ar < 0 ? pts.slice().reverse() : pts; };
      const P = (pts, layer, col) => g.fan(ccw(pts).map(p => [p[0], cy + p[1], z0 + layer * dz]), col);
      const R = (x0, y0, x1, y1, layer, col) => P([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], layer, col);
      const back = pts => g.fan(ccw(pts).slice().reverse().map(p => [p[0], cy + p[1], z0 - 0.004]), S.back);
      const triUp = s => [[-0.5 * s, -0.29 * s], [0.5 * s, -0.29 * s], [0, 0.577 * s]], triDn = s => [[0.5 * s, 0.29 * s], [-0.5 * s, 0.29 * s], [0, -0.577 * s]];
      const sq = h => [[-h, -h], [h, -h], [h, h], [-h, h]];
      const warn = () => { const o = triUp(0.74); back(o); P(o, 0, S.red); P(triUp(0.5).map(p => [p[0], p[1] - 0.012]), 1, S.white); };
      const digit = (d, x, y, w, h, t) => {
        const seg = { a: [x, y + h - t, x + w, y + h], b: [x + w - t, y + h / 2, x + w, y + h], c: [x + w - t, y, x + w, y + h / 2], d: [x, y, x + w, y + t], e: [x, y, x + t, y + h / 2], f: [x, y + h / 2, x + t, y + h], g: [x, y + h / 2 - t / 2, x + w, y + h / 2 + t / 2] };
        for (const k of { 0: 'abcdef', 3: 'abcdg', 5: 'afgcd' }[d]) R(seg[k][0], seg[k][1], seg[k][2], seg[k][3], 2, S.black);
      };
      const person = (x, y, s, layer, col) => {                 // walking figure about 0.3 * s tall
        P(ngon(6, 0.035 * s, 0).map(p => [x + p[0] + 0.01 * s, y + 0.27 * s + p[1]]), layer, col);
        P([[x - 0.04 * s, y + 0.1 * s], [x + 0.03 * s, y + 0.1 * s], [x + 0.05 * s, y + 0.225 * s], [x - 0.02 * s, y + 0.225 * s]], layer, col);
        P([[x - 0.04 * s, y + 0.1 * s], [x - 0.01 * s, y + 0.1 * s], [x - 0.07 * s, y - 0.03 * s], [x - 0.1 * s, y - 0.03 * s]], layer, col);
        P([[x + 0.0 * s, y + 0.1 * s], [x + 0.03 * s, y + 0.1 * s], [x + 0.1 * s, y - 0.03 * s], [x + 0.07 * s, y - 0.03 * s]], layer, col);
        P([[x + 0.03 * s, y + 0.2 * s], [x + 0.05 * s, y + 0.225 * s], [x + 0.12 * s, y + 0.15 * s], [x + 0.1 * s, y + 0.125 * s]], layer, col);
      };
      if (kind === 'stop') {
        const o = ngon(8, 0.36, PI / 8); back(o); P(o, 0, S.white); P(ngon(8, 0.33, PI / 8), 1, S.red);
        R(-0.085, -0.15, 0.075, 0.0, 2, S.white);                                           // raised hand: palm, four fingers, thumb
        for (let i = 0; i < 4; i++) R(-0.085 + i * 0.042, 0.0, -0.085 + i * 0.042 + 0.034, [0.13, 0.17, 0.155, 0.11][i], 2, S.white);
        P([[0.075, -0.13], [0.15, -0.03], [0.125, -0.005], [0.075, -0.06]], 2, S.white);
      } else if (kind === 'yield') {
        const o = triDn(0.78); back(o); P(o, 0, S.red); P(triDn(0.48).map(p => [p[0], p[1] + 0.012]), 1, S.white);
      } else if (kind === 'noEntry') {
        const o = ngon(12, 0.32, 0); back(o); P(o, 0, S.red); R(-0.22, -0.05, 0.22, 0.05, 1, S.white);
      } else if (kind === 'speed30' || kind === 'speed50') {
        const o = ngon(12, 0.32, 0); back(o); P(o, 0, S.red); P(ngon(12, 0.245, 0), 1, S.white);
        digit(kind === 'speed30' ? 3 : 5, -0.17, -0.125, 0.14, 0.25, 0.042); digit(0, 0.03, -0.125, 0.14, 0.25, 0.042);
      } else if (kind === 'roundabout') {
        const o = ngon(12, 0.32, 0); back(o); P(o, 0, S.blue);
        for (let i = 0; i < 3; i++) {                            // three arrows chasing each other anticlockwise
          const a0 = i * TAU / 3 + 0.2, pt = (a, r) => [cos(a) * r, sin(a) * r];
          P([pt(a0, 0.15), pt(a0, 0.21), pt(a0 + 0.55, 0.21), pt(a0 + 0.55, 0.15)], 1, S.white); P([pt(a0 + 0.55, 0.15), pt(a0 + 0.55, 0.21), pt(a0 + 1.1, 0.21), pt(a0 + 1.1, 0.15)], 1, S.white);
          P([pt(a0 + 1.05, 0.105), pt(a0 + 1.05, 0.255), pt(a0 + 1.6, 0.18)], 1, S.white);
        }
      } else if (kind === 'crosswalk') {
        const o = sq(0.32); back(o); P(o, 0, S.blue); P(triUp(0.56).map(p => [p[0], p[1] - 0.04]), 1, S.white);
        person(-0.01, -0.1, 0.8, 2, S.black);
        for (let i = 0; i < 4; i++) R(-0.2 + i * 0.105, -0.185, -0.2 + i * 0.105 + 0.06, -0.15, 2, S.black);
      } else if (kind === 'parking') {
        const o = sq(0.32); back(o); P(o, 0, S.blue);
        R(-0.12, -0.21, -0.045, 0.21, 1, S.white); R(-0.045, 0.14, 0.1, 0.21, 1, S.white); R(-0.045, -0.02, 0.1, 0.05, 1, S.white); R(0.085, 0.05, 0.155, 0.14, 1, S.white);
        P([[0.1, 0.21], [0.1, 0.14], [0.155, 0.14]], 1, S.white); P([[0.1, 0.05], [0.1, -0.02], [0.155, 0.05]], 1, S.white);
      } else if (kind === 'deadEnd') {
        const o = sq(0.32); back(o); P(o, 0, S.blue); R(-0.05, -0.24, 0.05, 0.1, 1, S.white); R(-0.17, 0.1, 0.17, 0.2, 1, S.red);
        R(-0.185, 0.085, 0.185, 0.1, 1, S.white); R(-0.185, 0.2, 0.185, 0.215, 1, S.white); R(-0.185, 0.1, -0.17, 0.2, 1, S.white); R(0.17, 0.1, 0.185, 0.2, 1, S.white);
      } else if (kind === 'bump') {
        warn(); R(-0.2, -0.16, 0.2, -0.125, 2, S.black);
        P([[-0.13, -0.125], [0.13, -0.125], [0.065, -0.03], [-0.065, -0.03]], 2, S.black);
      } else if (kind === 'school') {
        warn(); person(-0.07, -0.12, 0.72, 2, S.black); person(0.085, -0.12, 0.56, 2, S.black);
      }
    });
  }

  // ================================================================== ROAD MARKINGS (flat, 0.015 m above the road)
  const MY = 0.015, MW = 0xeeeeea;
  // n bays along +X from x = 0, lines start at the kerb (z = 0) and run towards +Z. angleDeg: 90 (or 0) = straight
  // lines (perpendicular bays, or parallel bays when bayW is the bay length), 45 / 60 = slanted bays.
  function parkingBays(n, bayW, bayD, angleDeg) {
    n = clamp(n | 0, 1, 40); bayW = +bayW || 2.5; bayD = +bayD || 5; const a = (!angleDeg || angleDeg >= 90 ? 90 : max(30, +angleDeg)) * DEG;
    return piece('parkingBays|' + n + '|' + bayW.toFixed(2) + '|' + bayD.toFixed(2) + '|' + a.toFixed(3), g => {
      const lw = 0.1, o = lw / 2 / sin(a), dx = bayD * cos(a), dz = bayD * sin(a), pitch = bayW / sin(a);
      for (let i = 0; i <= n; i++) { const x = i * pitch; g.gpoly([[x - o, 0], [x + o, 0], [x + o + dx, dz], [x - o + dx, dz]], MY, MW); }
      if (!angleDeg) g.flat(-lw / 2, bayD - lw, n * pitch + lw / 2, bayD, MY, MW);                 // parallel bays: closed boxes along the kerb
      return { w: n * pitch + abs(dx), d: dz, pitch };
    });
  }
  // zebra crossing: people walk along +X from x = 0 to len (the road width), stripes are w long (along Z, centred)
  function crosswalk(w, len) {
    w = +w || 3; len = +len || 6;
    return piece('crosswalk|' + w.toFixed(2) + '|' + len.toFixed(2), g => {
      const n = max(1, Math.round(len)), p = len / n;
      for (let i = 0; i < n; i++) g.flat((i + 0.25) * p, -w / 2, (i + 0.75) * p, w / 2, MY, MW);
    });
  }
  // lane arrow, 4 m long, pointing along +X from x = 0; left is -Z. kinds: straight, left, right, straightLeft, straightRight
  const ARROWS = ['straight', 'left', 'right', 'straightLeft', 'straightRight'];
  function arrow(kind) {
    kind = ARROWS.indexOf(kind) < 0 ? 'straight' : kind;
    return piece('arrow|' + kind, g => {
      const turn = s => { g.gpoly([[1.5, -0.08 * s], [1.5, 0.08 * s], [2.05, 0.08 * s + 0.55 * s], [2.05, 0.4 * s]], MY, MW); g.gpoly([[1.95, 0.3 * s], [2.6, 0.75 * s], [1.85, 1.05 * s]], MY, MW); };
      if (kind === 'straight' || kind === 'straightLeft' || kind === 'straightRight') { g.flat(0, -0.08, 2.7, 0.08, MY, MW); g.gpoly([[2.7, -0.3], [4, 0], [2.7, 0.3]], MY, MW); }
      else g.flat(0, -0.08, 1.5, 0.08, MY, MW);
      if (kind === 'left' || kind === 'straightLeft') turn(-1);
      if (kind === 'right' || kind === 'straightRight') turn(1);
    });
  }
  // disabled parking bay 3.5 x 5 m: x from 0 to 3.5, kerb at z = 0, open towards +Z. Blue pad with a white wheelchair symbol
  function disabledBay() {
    return piece('disabledBay', g => {
      const W = 3.5, D = 5, lw = 0.1, blue = 0x1d5fb5, cx = 1.2, cz = 2.6;
      g.flat(0, 0, lw, D, MY, MW); g.flat(W - lw, 0, W, D, MY, MW); g.flat(lw, 0, W - lw, lw, MY, MW); g.flat(2.4 - lw / 2, lw, 2.4 + lw / 2, D, MY, MW);
      for (let i = 0; i < 5; i++) g.gpoly([[2.45, 0.5 + i * 0.95], [3.4, 0.2 + i * 0.95], [3.4, 0.4 + i * 0.95], [2.45, 0.7 + i * 0.95]], MY, MW);   // hatched access aisle
      g.flat(cx - 0.7, cz - 0.7, cx + 0.7, cz + 0.7, MY, blue);
      const q = pts => g.gpoly(pts.map(p => [cx + p[0], cz - p[1]]), MY + 0.004, MW);                      // symbol reads from the road side (+Z)
      const hd = []; for (let k = 0; k < 6; k++) hd.push([-0.1 + cos(k / 6 * TAU) * 0.085, 0.42 + sin(k / 6 * TAU) * 0.085]); q(hd);
      q([[-0.15, 0.3], [-0.05, 0.3], [-0.01, 0.0], [-0.11, 0.0]]); q([[-0.11, 0.0], [-0.11, 0.09], [0.22, 0.09], [0.22, 0.0]]); q([[0.13, 0.0], [0.22, 0.0], [0.32, -0.28], [0.23, -0.28]]);
      q([[-0.09, 0.2], [-0.09, 0.26], [0.14, 0.26], [0.14, 0.2]]);
      for (let k = 0; k < 6; k++) { const a0 = (155 + k * 40) * DEG, a1 = a0 + 40 * DEG, c = [-0.1, -0.12]; q([[c[0] + cos(a0) * 0.27, c[1] + sin(a0) * 0.27], [c[0] + cos(a1) * 0.27, c[1] + sin(a1) * 0.27], [c[0] + cos(a1) * 0.2, c[1] + sin(a1) * 0.2], [c[0] + cos(a0) * 0.2, c[1] + sin(a0) * 0.2]]); }
    });
  }

  // ================================================================== PLAYGROUND AND PARK
  const PC = { red: 0xd8352b, yellow: 0xf4c41c, blue: 0x1f6fc4, green: 0x3ea548, orange: 0xf07f1e, purple: 0x8248b8, steel: 0x9aa1a7, dark: 0x30343a };
  const PSETS = [[PC.yellow, PC.red, PC.blue], [PC.red, PC.blue, PC.yellow], [PC.blue, PC.yellow, PC.green], [PC.green, PC.orange, PC.purple]];
  const bar = (g, a, b, r, col, n) => g.tube([a, b], [r, r], n || 4, col);
  // slide bed with side walls along a profile in the XY plane
  function chute(g, prof, zc, w, wh, col, colD) {
    const z0 = zc - w / 2, z1 = zc + w / 2;
    for (let i = 0; i < prof.length - 1; i++) {
      const a = prof[i], b = prof[i + 1];
      g.quad2([a[0], a[1], z1], [b[0], b[1], z1], [b[0], b[1], z0], [a[0], a[1], z0], col, colD);
      g.quad2([a[0], a[1], z1], [b[0], b[1], z1], [b[0], b[1] + wh, z1], [a[0], a[1] + wh, z1], colD, col);
      g.quad2([b[0], b[1], z0], [a[0], a[1], z0], [a[0], a[1] + wh, z0], [b[0], b[1] + wh, z0], colD, col);
    }
  }
  function ladder(g, a, b, w, n, col, colR) {                    // from a to b (points on the centre line), rungs along Z
    for (const s of [-1, 1]) bar(g, [a[0], a[1], a[2] + s * w / 2], [b[0], b[1], b[2] + s * w / 2], 0.03, col);
    for (let i = 1; i <= n; i++) { const t = i / (n + 1), p = lerp3(a, b, t); bar(g, [p[0], p[1], p[2] - w / 2], [p[0], p[1], p[2] + w / 2], 0.022, colR, 3); }
  }
  // prism from a convex outline in the XY plane, between z0 and z1
  function prism(g, pts, z0, z1, col, colSide) {
    const n = pts.length; g.fan(pts.map(p => [p[0], p[1], z1]), col); g.fan(pts.slice().reverse().map(p => [p[0], p[1], z0]), col);
    for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; g.quad([a[0], a[1], z1], [a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], colSide === undefined ? col : colSide); }
  }
  function slide(seed) {
    const v = vr(seed, 4);
    return piece('slide|' + v, g => g.xf(M(-1.0, 0, 0), q => {
      const c = PSETS[v];
      q.box(0, 1.42, 0, 0.9, 0.06, 0.8, PC.steel, { skip: '' });
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) bar(q, [sx * 0.42, 0, sz * 0.38], [sx * 0.42, 2.15, sz * 0.38], 0.035, c[1]);
      for (const sz of [-1, 1]) { bar(q, [-0.42, 2.12, sz * 0.38], [0.42, 2.12, sz * 0.38], 0.03, c[1]); q.quad2([-0.38, 1.5, sz * 0.38], [0.38, 1.5, sz * 0.38], [0.38, 2.0, sz * 0.38], [-0.38, 2.0, sz * 0.38], c[2]); }
      ladder(q, [-1.15, 0, 0], [-0.45, 1.45, 0], 0.6, 4, c[1], PC.steel);
      chute(q, [[0.45, 1.45], [0.8, 1.37], [2.3, 0.42], [2.75, 0.3], [3.15, 0.3]], 0, 0.6, 0.16, c[0], mulHex(c[0], 0.78));
      bar(q, [2.7, 0, 0], [2.7, 0.3, 0], 0.035, PC.steel);
    }));
  }
  function swings(seed) {
    const v = vr(seed, 3);
    return piece('swings|' + v, g => {
      const c = PSETS[v], H = 2.3, hw = 1.65;
      g.tube([[-hw, H, 0], [hw, H, 0]], [0.05, 0.05], 5, c[1], { capEnd: true, capStart: true });
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) bar(g, [sx * hw, H, 0], [sx * (hw + 0.12), 0, sz * 0.95], 0.045, c[2]);
      const seat = (x, ang, kind) => g.xf(M(x, H, 0, ang, 0, 0), q => {
        const L = 1.82;
        if (kind === 2) {                                        // basket swing
          const ring = []; for (let k = 0; k < 8; k++) ring.push([cos(k / 8 * TAU) * 0.48, -L, sin(k / 8 * TAU) * 0.48]);
          q.fan(ring.slice().reverse(), c[0], true, mulHex(c[0], 0.7));
          q.tube(ring.concat([ring[0]]).map(p => [p[0], p[1] + 0.02, p[2]]), ring.concat([0]).map(() => 0.035), 3, PC.dark);
          for (const s of [-1, 1]) { bar(q, [s * 0.28, 0, 0], [s * 0.46, -L, 0.12], 0.012, PC.dark, 3); bar(q, [s * 0.28, 0, 0], [s * 0.46, -L, -0.12], 0.012, PC.dark, 3); }
          return;
        }
        for (const s of [-1, 1]) bar(q, [s * 0.23, 0, 0], [s * 0.23, -L, 0], 0.012, PC.steel, 3);
        if (kind === 1) { q.box(0, -L + 0.12, 0, 0.36, 0.3, 0.3, c[0], { skip: 't' }); q.box(0, -L + 0.0, 0, 0.3, 0.04, 0.24, mulHex(c[0], 0.7), { skip: 'b' }); }
        else q.box(0, -L, 0, 0.5, 0.04, 0.2, PC.dark, { skip: '' });
      });
      seat(-0.78, 0.22, 0); seat(0.78, -0.12, v);
    });
  }
  function seesaw() {
    return piece('seesaw', g => {
      g.box(0, 0.22, 0, 0.26, 0.44, 0.5, PC.blue, { tx: 0.6 });
      g.xf(M(0, 0.47, 0, 0, 0, 0.16), q => {
        q.box(0, 0, 0, 3.0, 0.07, 0.14, PC.red, { skip: '' });
        for (const s of [-1, 1]) {
          q.box(s * 1.32, 0.06, 0, 0.36, 0.05, 0.3, PC.yellow, { skip: 'b' });
          q.tube([[s * 1.02, 0.03, -0.1], [s * 1.02, 0.3, -0.13], [s * 1.02, 0.3, 0.13], [s * 1.02, 0.03, 0.1]], [0.016, 0.016, 0.016, 0.016], 3, PC.steel);
        }
      });
      g.xf(M(-1.42, 0, 0), q => q.cyl(0, 0, 0, 0.14, 0.14, 0.1, 6, K.rubber));
      g.xf(M(1.42, 0, 0), q => q.cyl(0, 0, 0, 0.14, 0.14, 0.1, 6, K.rubber));
    });
  }
  // play tower: roofed platform, slide to +X, ladder at -X, climbing wall at the back, fireman pole at the front
  function climber(seed) {
    const v = vr(seed, 4);
    return piece('climber|' + v, g => g.xf(M(-0.9, 0, 0), q => {
      const c = PSETS[v], ph = 1.45, hs = 0.62;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) bar(q, [sx * hs, 0, sz * hs], [sx * hs, 2.75, sz * hs], 0.045, c[2]);
      q.box(0, ph - 0.03, 0, hs * 2 + 0.1, 0.07, hs * 2 + 0.1, 0x8a6a48, { skip: '' });
      const e = hs + 0.28, top = [0, 3.55, 0], rc = [[-e, 2.72, -e], [e, 2.72, -e], [e, 2.72, e], [-e, 2.72, e]];          // pyramid roof
      for (let i = 0; i < 4; i++) { const a = rc[i], b = rc[(i + 1) % 4]; q.tri(b, a, top, i % 2 ? c[1] : mulHex(c[1], 0.86)); q.tri(a, b, top, mulHex(c[1], 0.55)); }
      q.quad2([-hs, ph + 0.08, -hs], [hs, ph + 0.08, -hs], [hs, ph + 0.75, -hs], [-hs, ph + 0.75, -hs], c[0]);            // back panel
      q.quad2([-hs, ph + 0.08, hs], [-0.12, ph + 0.08, hs], [-0.12, ph + 0.75, hs], [-hs, ph + 0.75, hs], c[0]);          // front panel (half, the pole is next to it)
      ladder(q, [-1.45, 0, 0], [-hs, ph, 0], 0.7, 3, c[2], PC.steel);
      chute(q, [[hs, ph], [hs + 0.3, ph - 0.06], [hs + 2.0, 0.36], [hs + 2.7, 0.3]], 0, 0.62, 0.17, c[0], mulHex(c[0], 0.78));
      bar(q, [hs + 2.3, 0, 0], [hs + 2.3, 0.3, 0], 0.035, PC.steel);
      q.xf(M(0, 0, -hs, 0.36, 0, 0), w => {                       // climbing wall leaning against the back
        w.box(0, ph * 0.52, -0.02, 1.1, ph * 1.08, 0.05, 0xb98a55, { skip: 'b' });
        for (let i = 0; i < 4; i++) gem(w, [-0.36 + (i % 3) * 0.36, 0.3 + i * 0.33, -0.07], 0.06, [PC.red, PC.yellow, PC.blue, PC.green, PC.orange][i], PC.dark, 0.8);
      });
      q.tube([[0.3, 0, hs + 0.42], [0.3, 2.35, hs + 0.42], [0.3, 2.5, hs + 0.2], [0.3, 2.5, hs]], [0.03, 0.03, 0.03, 0.03], 4, PC.steel);   // fireman pole
    }));
  }
  function springRider(seed) {
    const v = vr(seed, 3);
    return piece('springRider|' + v, g => {
      const body = [PC.red, PC.yellow, PC.blue][v], dk = mulHex(body, 0.72), acc = [PC.yellow, PC.orange, 0xffffff][v];
      g.box(0, 0.015, 0, 0.5, 0.03, 0.34, PC.dark);
      g.lathe([[0.1, 0.03, 0x24272b], [0.12, 0.09, 0x4a4f55], [0.075, 0.15, 0x24272b], [0.12, 0.21, 0x4a4f55], [0.075, 0.27, 0x24272b], [0.12, 0.33, 0x4a4f55], [0.08, 0.39, 0x24272b]], 5, { flat: true });
      const z = 0.045;
      if (v === 0) {                                             // horse
        prism(g, [[-0.42, 0.4], [0.3, 0.4], [0.4, 0.55], [0.34, 0.72], [-0.36, 0.72], [-0.47, 0.58]], -z, z, body, dk);
        prism(g, [[0.16, 0.68], [0.38, 0.6], [0.66, 0.92], [0.62, 1.03], [0.46, 1.08], [0.34, 1.0]], -z, z, body, dk);
        g.tri2([-0.44, 0.66, 0], [-0.62, 0.42, 0], [-0.4, 0.5, 0], acc); g.tri2([0.36, 1.0, 0], [0.42, 1.14, 0], [0.5, 1.05, 0], acc);
        for (const s of [-1, 1]) g.face([[0.5, 0.95, s * (z + 0.004)], [0.55, 0.95, s * (z + 0.004)], [0.55, 1.0, s * (z + 0.004)], [0.5, 1.0, s * (z + 0.004)]], K.black, [0, 0, s]);
      } else if (v === 1) {                                      // duck
        prism(g, [[-0.4, 0.42], [0.26, 0.4], [0.42, 0.56], [0.36, 0.74], [-0.3, 0.74], [-0.52, 0.66]], -z, z, body, dk);
        prism(g, [[0.2, 0.7], [0.42, 0.72], [0.52, 0.86], [0.48, 1.02], [0.32, 1.08], [0.18, 0.96]], -z, z, body, dk);
        prism(g, [[0.48, 0.84], [0.68, 0.86], [0.5, 0.95]], -z * 0.7, z * 0.7, acc, acc);
        for (const s of [-1, 1]) g.face([[0.36, 0.93, s * (z + 0.004)], [0.42, 0.93, s * (z + 0.004)], [0.42, 0.99, s * (z + 0.004)], [0.36, 0.99, s * (z + 0.004)]], K.black, [0, 0, s]);
      } else {                                                   // whale
        prism(g, [[-0.5, 0.52], [-0.1, 0.4], [0.4, 0.42], [0.6, 0.6], [0.48, 0.8], [0.0, 0.86], [-0.4, 0.74]], -z, z, body, dk);
        prism(g, [[-0.46, 0.56], [-0.74, 0.86], [-0.6, 0.6], [-0.74, 0.42]], -z * 0.7, z * 0.7, body, dk);
        for (const s of [-1, 1]) { g.face([[0.4, 0.64, s * (z + 0.004)], [0.46, 0.64, s * (z + 0.004)], [0.46, 0.7, s * (z + 0.004)], [0.4, 0.7, s * (z + 0.004)]], K.black, [0, 0, s]); g.face([[0.05, 0.45, s * (z + 0.004)], [0.55, 0.5, s * (z + 0.004)], [0.38, 0.56, s * (z + 0.004)]], acc, [0, 0, s]); }
      }
      g.box(-0.08, 0.75, 0, 0.42, 0.05, 0.26, acc, { skip: 'b' });                                      // seat
      bar(g, [0.24, 0.82, -0.2], [0.24, 0.82, 0.2], 0.02, PC.dark, 3); bar(g, [0.1, 0.44, -0.22], [0.1, 0.44, 0.22], 0.02, PC.dark, 3);
    });
  }
  function carousel() {
    return piece('carousel', g => {
      const n = 10, R = 1.15, cols = [PC.red, PC.yellow, PC.blue, PC.green, PC.orange];
      g.cyl(0, 0, 0, 0.3, 0.22, 0.28, 6, PC.dark, { caps: '' });
      for (let k = 0; k < n; k++) {
        const a0 = k / n * TAU, a1 = (k + 1) / n * TAU, p0 = [cos(a0) * R, 0, sin(a0) * R], p1 = [cos(a1) * R, 0, sin(a1) * R], c = cols[k % 5];
        g.tri([p1[0], 0.36, p1[2]], [p0[0], 0.36, p0[2]], [0, 0.36, 0], c);
        g.quad([p1[0], 0.28, p1[2]], [p0[0], 0.28, p0[2]], [p0[0], 0.36, p0[2]], [p1[0], 0.36, p1[2]], PC.steel);
        g.tri([p0[0], 0.28, p0[2]], [p1[0], 0.28, p1[2]], [0, 0.28, 0], PC.dark);
      }
      g.cyl(0, 0.36, 0, 0.07, 0.07, 0.62, 6, PC.steel);
      for (let k = 0; k < 5; k++) { const a = (k + 0.5) / 5 * TAU, c = cos(a), s = sin(a); g.tube([[c * 0.07, 0.93, s * 0.07], [c * 0.95, 0.93, s * 0.95], [c * 1.0, 0.36, s * 1.0]], [0.022, 0.022, 0.022], 3, cols[(k * 2) % 5]); }
    });
  }
  function sandbox() {
    return piece('sandbox', g => {
      const S = 1.6, w = 0x9a6b3f, wl = 0xb98a55, sand = 0xe6d2a0, sandD = 0xd4bd88;
      g.box(0, 0.13, S, S * 2 + 0.2, 0.26, 0.2, w, { top: wl }); g.box(0, 0.13, -S, S * 2 + 0.2, 0.26, 0.2, w, { top: wl });
      g.box(S, 0.13, 0, 0.2, 0.26, S * 2 - 0.2, w, { top: wl, skip: 'bfk' }); g.box(-S, 0.13, 0, 0.2, 0.26, S * 2 - 0.2, w, { top: wl, skip: 'bfk' });
      const c = [0.2, 0.2, -0.1], cr = [[-S, 0.14, S], [S, 0.14, S], [S, 0.14, -S], [-S, 0.14, -S]];
      for (let i = 0; i < 4; i++) g.tri(cr[i], cr[(i + 1) % 4], c, sandD, sandD, sand);
      for (let i = 0; i < 4; i++) { const sx = i & 1 ? 1 : -1, sz = i & 2 ? 1 : -1; g.face([[sx * (S + 0.1), 0.265, sz * (S + 0.1)], [sx * (S - 0.5), 0.265, sz * (S + 0.1)], [sx * (S + 0.1), 0.265, sz * (S - 0.5)]], wl, [0, 1, 0]); }
      g.lathe([[0.22, 0.14, sandD], [0, 0.42, sand]], 6, { flat: true, ph: 0.3 });
      g.xf(M(-0.7, 0.16, 0.5, 0.1, 0.4, 0.12), q => q.lathe([[0.09, 0, PC.red], [0.12, 0.2, PC.red]], 6, { caps: 'b' }));
      g.xf(M(-0.3, 0.18, 0.75, 0, 0.8, 0), q => { q.quad2([-0.06, 0, -0.08], [0.06, 0, -0.08], [0.06, 0.02, 0.08], [-0.06, 0.02, 0.08], PC.blue); q.quad2([-0.015, 0.02, 0.08], [0.015, 0.02, 0.08], [0.015, 0.06, 0.3], [-0.015, 0.06, 0.3], PC.yellow); });
    });
  }
  function picnicTable() {
    return piece('picnicTable', g => {
      const w = 0x9a6b3f, wl = 0xb5854f, wd = 0x7d5633, L = 1.8;
      slats(g, -L / 2, L / 2, 0.75, -0.36, 0.36, 3, 0.045, w, wl);
      for (const s of [-1, 1]) g.box(0, 0.44, s * 0.66, L, 0.045, 0.26, s > 0 ? wl : w, { skip: '' });
      for (const sx of [-1, 1]) {
        const x = sx * 0.62;
        for (const sz of [-1, 1]) g.tube([[x, 0, sz * 0.62], [x, 0.73, sz * 0.22]], [0.045, 0.045], 4, wd, { flat: true, ph: PI / 4 });
        g.box(x, 0.395, 0, 0.07, 0.05, 1.5, wd, { skip: '' });
      }
    });
  }
  function drinkingFountain() {
    return piece('drinkingFountain', g => {
      const st = 0xcfc5ad, stD = 0xb3a88f, steel = 0xb9bec2;
      g.box(0, 0.45, 0, 0.36, 0.9, 0.36, stD, { top: st, tx: 0.86, tz: 0.86 });
      g.box(0, 0.93, 0, 0.42, 0.06, 0.42, st, { skip: '' });
      g.lathe([[0.06, 0.96, steel], [0.16, 0.975, steel], [0.17, 1.02, 0xd5d9dc]], 8); g.lathe([[0.17, 1.02, 0xd5d9dc], [0.14, 1.0, 0x7d8387], [0, 0.985, 0x6d7377]], 8);
      g.tube([[0.11, 1.0, 0], [0.11, 1.1, 0], [0.04, 1.13, 0]], [0.016, 0.016, 0.012], 4, steel, { capEnd: true });
      g.box(0, 0.7, 0.16, 0.06, 0.06, 0.03, steel, { skip: 'k' });
      g.box(-0.32, 0.1, 0.02, 0.3, 0.2, 0.34, stD, { top: st });                                           // step for children
      g.xf(M(0.34, 0, 0.1), q => { q.lathe([[0.1, 0, steel], [0.15, 0.09, steel]], 6, { caps: '' }); q.cyl(0, 0.06, 0, 0.125, 0.125, 0.005, 6, 0x4f9fd0); });   // dog bowl
    });
  }
  function outdoorGym(seed) {
    const v = vr(seed, 3);
    return piece('outdoorGym|' + v, g => {
      const y = PC.yellow, b = 0x2a5fa8, d = PC.dark, r = 0.04;
      if (v === 0) {                                             // air walker
        g.box(0, 0.03, 0, 1.3, 0.06, 0.12, d); g.box(0, 0.03, 0, 0.12, 0.06, 0.9, d);
        g.cyl(0, 0.06, 0, 0.06, 0.06, 1.25, 6, y);
        g.tube([[0, 1.25, 0], [0.25, 1.42, 0]], [0.04, 0.04], 4, y);
        g.tube([[0.25, 1.42, -0.38], [0.25, 1.42, 0.38]], [0.03, 0.03], 4, d, { capEnd: true, capStart: true });
        bar(g, [0, 1.18, -0.3], [0, 1.18, 0.3], 0.03, d);
        for (const s of [-1, 1]) g.xf(M(0, 1.18, s * 0.26, 0, 0, s * 0.28), q => { bar(q, [0, 0, 0], [0, -0.98, 0], 0.03, b); q.box(0.04, -1.0, 0, 0.34, 0.04, 0.13, d, { skip: '' }); });
      } else if (v === 1) {                                      // pull-up bar and parallel bars
        for (const s of [-1, 1]) g.cyl(s * 0.65, 0, -0.5, 0.05, 0.05, 2.3, 6, b);
        bar(g, [-0.65, 2.2, -0.5], [0.65, 2.2, -0.5], 0.025, y);
        for (const s of [-1, 1]) { for (const x of [-0.6, 0.6]) g.cyl(x, 0, 0.3 + s * 0.27, 0.04, 0.04, 1.15, 5, b); g.tube([[-0.75, 1.15, 0.3 + s * 0.27], [0.75, 1.15, 0.3 + s * 0.27]], [0.03, 0.03], 4, y, { capEnd: true, capStart: true }); }
      } else {                                                   // seated chest press
        g.cyl(0, 0, -0.2, 0.06, 0.06, 1.7, 6, y);
        g.box(0, 0.48, 0.22, 0.42, 0.06, 0.4, b, { skip: '' }); g.cyl(0, 0, 0.3, 0.04, 0.04, 0.46, 5, d);
        g.xf(M(0, 0.5, -0.08, -0.2, 0, 0), q => q.box(0, 0.38, 0, 0.4, 0.7, 0.06, b, { skip: '' }));
        for (const s of [-1, 1]) g.tube([[s * 0.06, 1.6, -0.2], [s * 0.42, 1.55, -0.1], [s * 0.42, 0.95, 0.35], [s * 0.42, 0.95, 0.55]], [r * 0.8, r * 0.8, r * 0.8, r * 0.8], 4, s > 0 ? d : d, { capEnd: true });
        g.box(0, 1.72, -0.2, 0.16, 0.06, 0.16, d, { skip: 'b' });
      }
    });
  }
  // basketball hoop: pole at the origin, board and ring 1.2 m towards +Z, ring at 3.05 m
  function basketHoop() {
    return piece('basketHoop', g => {
      g.cyl(0, 0, 0, 0.09, 0.075, 3.0, 6, PC.dark);
      g.tube([[0, 2.9, 0], [0, 3.45, 0.45], [0, 3.45, 1.15]], [0.07, 0.06, 0.05], 4, PC.dark);
      g.box(0, 3.5, 1.2, 1.8, 1.05, 0.04, 0xf4f4f0, { skip: '' });
      const z = 1.225, L = (x0, y0, x1, y1, c) => g.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], c);
      L(-0.3, 3.1, 0.3, 3.14, PC.red); L(-0.3, 3.5, 0.3, 3.54, PC.red); L(-0.3, 3.14, -0.26, 3.5, PC.red); L(0.26, 3.14, 0.3, 3.5, PC.red);
      L(-0.9, 2.975, 0.9, 3.01, PC.dark); L(-0.9, 3.99, 0.9, 4.025, PC.dark);
      const cz = 1.22 + 0.15 + 0.23, ring = [], net = []; for (let k = 0; k <= 8; k++) { const a = k / 8 * TAU; ring.push([cos(a) * 0.23, 3.05, cz + sin(a) * 0.23]); net.push([cos(a) * 0.15, 2.66, cz + sin(a) * 0.15]); }
      g.tube(ring, ring.map(() => 0.014), 3, PC.orange); g.box(0, 3.04, 1.22 + 0.075, 0.1, 0.04, 0.15, PC.orange, { skip: 'k' });
      for (let k = 0; k < 8; k += 2) g.quad2(ring[k + 1], ring[k], net[k], net[k + 1], 0xf0f0ee);
    });
  }
  // small sided goal 3 x 2 m, mouth towards +Z, 1 m deep
  function footballGoal() {
    return piece('footballGoal', g => {
      const w = 0xf2f2ee, hw = 1.5, H = 2, D = 1.0, r = 0.04, nc = 0xdfe3e6;
      g.tube([[-hw, 0, 0], [-hw, H, 0], [hw, H, 0], [hw, 0, 0]], [r, r, r, r], 4, w);
      g.tube([[-hw, 0.03, 0], [-hw, 0.03, -D], [hw, 0.03, -D], [hw, 0.03, 0]], [0.025, 0.025, 0.025, 0.025], 3, w);
      for (const s of [-1, 1]) bar(g, [s * hw, H, 0], [s * hw, 0.03, -D], 0.022, w, 3);
      const strip = (a, b, t) => { const d = nrm(sub(b, a)), sd = nrm(cross(d, abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), o = scl(sd, t); g.quad2(sub(a, o), add(a, o), add(b, o), sub(b, o), nc); };
      for (let i = 1; i < 6; i++) { const x = -hw + i * 0.5; strip([x, H, 0], [x, 0.03, -D], 0.012); }
      for (let i = 1; i < 4; i++) { const t = i / 4; strip([-hw, H * (1 - t), -D * t], [hw, H * (1 - t), -D * t], 0.012); }
      for (const s of [-1, 1]) for (let i = 1; i < 3; i++) { const t = i / 3; strip([s * hw, H * (1 - t), 0], [s * hw, H * (1 - t), -D * t], 0.012); }
    });
  }
  // dog park obstacles: 'hoop' (tyre jump), 'ramp' (A frame), 'poles' (weave poles), 'tunnel', plus 'jump' (bar hurdle) and 'table' (pause table)
  const DOGKINDS = ['hoop', 'ramp', 'poles', 'tunnel', 'jump', 'table'];
  function dogAgility(kind) {
    if (DOGKINDS.indexOf(kind) < 0) throw new Error('KITS.dogAgility: unknown kind "' + kind + '"');
    return piece('dogAgility|' + kind, g => {
      const bl = 0x1f6fc4, yl = PC.yellow, wh = 0xf2f2ee, rd = PC.red;
      if (kind === 'hoop') {
        for (const s of [-1, 1]) { g.cyl(s * 0.62, 0, 0, 0.035, 0.035, 1.45, 5, bl); g.box(s * 0.62, 0.025, 0, 0.08, 0.05, 0.8, bl); }
        bar(g, [-0.62, 1.42, 0], [0.62, 1.42, 0], 0.03, bl);
        const ring = [], cols = []; for (let k = 0; k <= 10; k++) { const a = k / 10 * TAU; ring.push([cos(a) * 0.36, 0.78 + sin(a) * 0.36, 0]); cols.push(lin(k % 2 ? yl : bl)); }
        for (let k = 0; k < 10; k++) g.tube([ring[k], ring[k + 1]], [0.055, 0.055], 4, cols[k], { ph: PI / 4 });
        for (const p of [[-0.62, 1.2], [0.62, 1.2], [-0.62, 0.35], [0.62, 0.35]]) bar(g, [p[0], p[1], 0], [p[0] * 0.5, 0.78 + (p[1] - 0.78) * 0.52, 0], 0.01, PC.dark, 3);
      } else if (kind === 'ramp') {
        const L = 1.9, ang = 0.62, ax = cos(ang) * L, ay = sin(ang) * L;                                  // two boards meeting at the apex
        for (const s of [-1, 1]) g.xf(M(s * ax, 0.02, 0, 0, 0, s > 0 ? PI - ang : ang), w => {
          w.box(0.33, 0, 0, 0.66, 0.04, 0.9, yl, { skip: '' }); w.box(0.66 + (L - 0.66) / 2, 0, 0, L - 0.66, 0.04, 0.9, bl, { skip: '' });
          for (let i = 0; i < 4; i++) w.box(0.3 + i * 0.4, s > 0 ? -0.03 : 0.03, 0, 0.04, 0.02, 0.9, wh, { skip: s > 0 ? 't' : 'b' });
        });
        for (const z of [-0.4, 0.4]) bar(g, [-ax * 0.5, ay * 0.5, z], [ax * 0.5, ay * 0.5, z], 0.015, PC.dark, 3);
      } else if (kind === 'poles') {
        g.box(0, 0.015, 0, 3.2, 0.03, 0.08, PC.dark);
        for (let i = 0; i < 6; i++) { const x = -1.5 + i * 0.6; g.cyl(x, 0.03, 0, 0.025, 0.025, 0.5, 4, i % 2 ? rd : bl, { caps: '' }); g.cyl(x, 0.53, 0, 0.025, 0.025, 0.5, 4, wh); }
      } else if (kind === 'tunnel') {
        const n = 8, R = 0.32, rings = [], m = 5;
        for (let i = 0; i < m; i++) { const t = i / (m - 1), c = [-1.5 + 3 * t, R + 0.01, sin(t * PI) * 0.5], yaw = cos(t * PI) * 0.5 * PI / 3, ring = []; for (let k = 0; k < n; k++) { const a = k / n * TAU; ring.push([c[0] - sin(yaw) * cos(a) * R, c[1] + sin(a) * R, c[2] + cos(yaw) * cos(a) * R]); } rings.push(ring); }
        for (let i = 0; i < m - 1; i++) for (let k = 0; k < n; k++) { const j = (k + 1) % n, c = i % 2 ? yl : bl; g.face([rings[i][k], rings[i][j], rings[i + 1][j], rings[i + 1][k]], c, [0, sin((k + 0.5) / n * TAU), cos((k + 0.5) / n * TAU)]); g.face([rings[i][k], rings[i][j], rings[i + 1][j], rings[i + 1][k]], mulHex(c, 0.45), [0, -sin((k + 0.5) / n * TAU), -cos((k + 0.5) / n * TAU)]); }
        for (const x of [-0.8, 0.8]) for (const s of [-1, 1]) g.box(x, 0.09, 0.37 + s * 0.42, 0.34, 0.18, 0.24, 0x8a7550, { tx: 0.8, tz: 0.7 });
      } else if (kind === 'jump') {
        for (const s of [-1, 1]) { g.box(s * 0.7, 0.5, 0, 0.06, 1.0, 0.06, bl); g.box(s * 0.7, 0.02, 0, 0.1, 0.04, 0.6, bl); g.tri2([s * 0.7, 0.9, 0], [s * 0.7, 0.05, 0.28], [s * 0.7, 0.05, -0.28], yl); }
        for (let i = 0; i < 4; i++) for (const y of [0.35, 0.6]) RX(-0.66 + i * 0.33, y, 0, q => q.cyl(0, 0, 0, 0.022, 0.022, 0.33, 4, i % 2 ? wh : rd, { caps: '' }), g);
      } else {
        g.box(0, 0.42, 0, 0.95, 0.06, 0.95, yl, { skip: '', topFace: 0xe0b012 }); g.box(0, 0.385, 0, 0.99, 0.03, 0.99, bl, { skip: 't' });
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.box(sx * 0.4, 0.19, sz * 0.4, 0.06, 0.38, 0.06, bl, { skip: 'tb' });
      }
    });
  }
  // shade sail over a w x d area centred on the origin, on four leaning steel posts. Seeds 0 and 1 give one four
  // point (saddle shaped) sail, seeds 2 and 3 two overlapping triangles in two colours.
  const SAILS = [[0xead9ae], [0x2f78c8], [0xd9483a, 0xf0c53a], [0x2f8fb0, 0xe9e2c8], [0x4a9a58, 0xf0a030], [0xb8b3a6]];
  function shadeSail(w, d, seed) {
    w = clamp(+w || 8, 2, 30); d = clamp(+d || 8, 2, 30); const v = vr(seed, SAILS.length);
    return piece('shadeSail|' + w.toFixed(2) + '|' + d.toFixed(2) + '|' + v, g => {
      const hi = 4.4, lo = 3.1, cs = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]], hs = v % 2 ? [lo, hi, lo, hi] : [hi, lo, hi, lo], tops = [];
      for (let i = 0; i < 4; i++) {
        const c = cs[i], l = hypot(c[0], c[1]), ox = c[0] / l * 0.35, oz = c[1] / l * 0.35, H = hs[i] + 0.25, top = [c[0] + ox, H, c[1] + oz];
        g.tube([[c[0], 0, c[1]], top], [0.075, 0.06], 5, [lin(0x7f868c), lin(0xa9aeb2)], { capEnd: true });
        tops.push([c[0] + ox * 0.2, hs[i], c[1] + oz * 0.2]);
      }
      const sag = (u, t) => 1 - 0.14 * 4 * u * (1 - u) * (0.5 + 2 * abs(t - 0.5));      // edges are pulled inwards (catenary cut)
      const sail = (P, N, col) => {                              // P(u, v) -> point, N x N cells, double faced, underside darker
        for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const c = lin((i + j) % 2 ? col : mulHex(col, 0.95)); g.leaf([P(i / N, j / N), P(i / N, (j + 1) / N), P((i + 1) / N, (j + 1) / N), P((i + 1) / N, j / N)], [c, c, c, c], 0.5); }
      };
      const ctr = [0, (hi + lo) / 2 - 0.25, 0], pull = (p, k) => lerp3(p, ctr, k);
      if (SAILS[v].length === 1) {
        sail((u, t) => { const a = lerp3(tops[0], tops[1], u), b = lerp3(tops[3], tops[2], u), p = lerp3(a, b, t), e = max(4 * u * (1 - u) * (abs(t - 0.5) * 2) ** 2, 4 * t * (1 - t) * (abs(u - 0.5) * 2) ** 2); return pull(p, 0.13 * e); }, 4, SAILS[v][0]);
      } else {
        const tri = (A, B, Cc, col, dy) => {
          const cen = [(A[0] + B[0] + Cc[0]) / 3, (A[1] + B[1] + Cc[1]) / 3 + dy, (A[2] + B[2] + Cc[2]) / 3], N = 3;
          const P = (a, b) => { const c = 1 - a - b, p = [A[0] * a + B[0] * b + Cc[0] * c, A[1] * a + B[1] * b + Cc[1] * c + dy, A[2] * a + B[2] * b + Cc[2] * c], edge = min(a, b, c) < 0.01 && max(a, b, c) < 0.99; return edge ? lerp3(p, cen, 0.22 * (1 - max(a, b, c)) * 1.5) : p; };
          for (let i = 0; i < N; i++) for (let j = 0; j < N - i; j++) {
            const c1 = lin(col), c2 = lin(mulHex(col, 0.95));
            g.leaf([P(i / N, j / N), P(i / N, (j + 1) / N), P((i + 1) / N, j / N)], [c1, c1, c1], 0.5);
            if (j < N - i - 1) g.leaf([P((i + 1) / N, j / N), P(i / N, (j + 1) / N), P((i + 1) / N, (j + 1) / N)], [c2, c2, c2], 0.5);
          }
        };
        tri(tops[0], tops[2], tops[1], SAILS[v][0], 0); tri(tops[0], tops[3], tops[2], SAILS[v][1], -0.3);
      }
    });
  }
  // rubber safety floor centred on the origin, top at y = 0.03, wavy colour bands
  const FLOORS = [[0xb4543c, 0x4f9a55, 0xe2bd3c], [0x3f86c9, 0x4f9a55, 0xe8e2cf], [0x4f9a55, 0xb4543c, 0x3f86c9], [0x8a4a9a, 0xe2bd3c, 0x3f86c9], [0x7c8084, 0xb4543c, 0x7c8084]];
  function rubberFloor(w, d, seed) {
    w = clamp(+w || 8, 1, 60); d = clamp(+d || 8, 1, 60);
    return piece('rubberFloor|' + w.toFixed(2) + '|' + d.toFixed(2) + '|' + (seed | 0), g => {
      const rnd = rng((seed | 0) * 31 + 7), cols = FLOORS[vr(seed, FLOORS.length)], rows = clamp(Math.ceil(d / 1.4), 2, 9), nb = 4, y = 0.03, ph = rnd() * TAU, f = (1.2 + rnd() * 0.8) * TAU / d, amp = w * 0.07;
      const bx = [-w / 2, -w * (0.2 + rnd() * 0.08), w * (0.02 + rnd() * 0.08), w * (0.26 + rnd() * 0.06), w / 2], X = (k, z) => k === 0 || k === nb ? bx[k] : bx[k] + sin(z * f + ph + k * 1.3) * amp;
      for (let r = 0; r < rows; r++) {
        const z0 = -d / 2 + r * d / rows, z1 = z0 + d / rows;
        for (let k = 0; k < nb; k++) g.quad([X(k, z1), y, z1], [X(k + 1, z1), y, z1], [X(k + 1, z0), y, z0], [X(k, z0), y, z0], cols[[0, 1, 0, 2][k]]);
      }
      const e = mulHex(cols[0], 0.7), hw = w / 2, hd = d / 2;
      g.quad([-hw, 0, hd], [hw, 0, hd], [hw, y, hd], [-hw, y, hd], e); g.quad([hw, 0, -hd], [-hw, 0, -hd], [-hw, y, -hd], [hw, y, -hd], e);
      g.quad([hw, 0, hd], [hw, 0, -hd], [hw, y, -hd], [hw, y, hd], e); g.quad([-hw, 0, -hd], [-hw, 0, hd], [-hw, y, hd], [-hw, y, -hd], e);
    });
  }

  function list() {
    const out = [];
    for (const s of SPECIES) for (let v = 0; v < 2; v++) for (let l = 0; l < 2; l++) out.push({ name: 'tree', args: [s, v, l] });
    for (const s of ['arm', 'double', 'park', 'green']) out.push({ name: 'lamp', args: [s] });
    for (let i = 0; i < 3; i++) out.push({ name: 'bench', args: [i] }, { name: 'busShelter', args: [i] }, { name: 'trashCan', args: [i] });
    out.push({ name: 'bollard', args: [] }, { name: 'hydrant', args: [] });
    for (const c of Object.keys(DUMP)) out.push({ name: 'dumpster', args: [c] });
    out.push({ name: 'recyclingCage', args: [] }, { name: 'bottleBank', args: [] }, { name: 'electricBox', args: [] }, { name: 'postBox', args: [] }, { name: 'phonePole', args: [] }, { name: 'bikeRack', args: [] });
    for (let i = 0; i < 4; i++) out.push({ name: 'planterBox', args: [i === 3 ? 6 : 2.5, i] });
    out.push({ name: 'roundaboutCentre', args: [4, 0] }, { name: 'roundaboutCentre', args: [7, 1] }, { name: 'speedBump', args: [6] }, { name: 'kerbRamp', args: [] });
    for (const k of SIGNS) out.push({ name: 'roadSign', args: [k] });
    out.push({ name: 'parkingBays', args: [6, 2.5, 5, 90] }, { name: 'parkingBays', args: [5, 2.5, 5, 60] }, { name: 'parkingBays', args: [4, 6, 2.2, 0] }, { name: 'crosswalk', args: [3, 7] });
    for (const k of ARROWS) out.push({ name: 'arrow', args: [k] });
    out.push({ name: 'disabledBay', args: [] });
    for (let i = 0; i < 4; i++) out.push({ name: 'slide', args: [i] }, { name: 'climber', args: [i] });
    for (let i = 0; i < 3; i++) out.push({ name: 'swings', args: [i] }, { name: 'springRider', args: [i] }, { name: 'outdoorGym', args: [i] });
    out.push({ name: 'seesaw', args: [] }, { name: 'carousel', args: [] }, { name: 'sandbox', args: [] }, { name: 'picnicTable', args: [] }, { name: 'drinkingFountain', args: [] }, { name: 'basketHoop', args: [] }, { name: 'footballGoal', args: [] });
    for (const k of DOGKINDS) out.push({ name: 'dogAgility', args: [k] });
    for (let i = 0; i < SAILS.length; i++) out.push({ name: 'shadeSail', args: [i % 2 ? 10 : 8, i % 2 ? 7 : 8, i] });
    for (let i = 0; i < FLOORS.length; i++) out.push({ name: 'rubberFloor', args: [i % 2 ? 12 : 8, 8, i] });
    return out;
  }
  // Budget check used by the previews and by the game's QA: [{ name, args, tris, budget, ok }]
  function selfTest() {
    const out = [];
    for (const it of list()) {
      let g = api[it.name].apply(null, it.args); if (g.geo) g = g.geo;
      const tris = g.attributes.position.count / 3, budget = it.name === 'tree' ? (it.args[2] ? 48 : 320) : 200;
      let fin = !g.index && !!g.attributes.normal && !!g.attributes.color; const p = g.attributes.position.array; for (let i = 0; i < p.length && fin; i++) if (!isFinite(p[i])) fin = false;
      out.push({ name: it.name, args: it.args, tris, budget, ok: fin && tris > 0 && tris <= budget });
    }
    return out;
  }
  const api = window.KITS = { TREES, SPECIES, tree, lamp, bench, busShelter, trashCan, bollard, hydrant, dumpster, recyclingCage, bottleBank, electricBox, postBox, phonePole, bikeRack, planterBox, roundaboutCentre, speedBump, kerbRamp,
    roadSign, parkingBays, crosswalk, arrow, disabledBay, slide, swings, seesaw, climber, springRider, carousel, sandbox, picnicTable, drinkingFountain, outdoorGym,
    basketHoop, footballGoal, dogAgility, shadeSail, rubberFloor, SIGNS, ARROWS, DOG_KINDS: DOGKINDS, DUMPSTER_COLORS: Object.keys(DUMP), LAMP_STYLES: ['arm', 'double', 'park', 'green'], list, selfTest };
})();
