/* kit_house.js - yards, fences, gates and house parts for the Kochav Yair - Tzur Yigal town.
   three.js r128, classic script, no build step. Contract: docs/kits_interface.md, "Kit 1" (defines window.KITH).

   Conventions
   - Metres, Y up, pieces stand on y = 0, the street side ("front") is +Z, long pieces run along +X from x = 0.
   - Every piece is ONE non-indexed BufferGeometry with position / normal / color (vertex colours, linear RGB,
     meant for MeshLambertMaterial({ vertexColors: true }) with renderer.outputEncoding = sRGBEncoding).
     No textures, no materials. Thin parts (rails, slats, bars) are emitted with both windings, so a plain
     FrontSide material shows them from both sides.
   - Deterministic: same arguments (including seed) -> same geometry. Geometries are cached by argument key and
     must be treated as read-only by the caller. Integer seeds cycle through the variants (seed % n).
   - Look: taken from two photos of a real street in the town: red clay tile roofs, white and cream plaster,
     white roller shutters, white picket fences on low rough pale-limestone retaining walls, grey service
     cabinets set into the wall, dark wood lattice screens, pavers in mixed red, grey and ochre.

   Fences
   - KITH.fence(style, length, seed) is built bay by bay (a bay is at most 3 m; its post or pilaster stands at
     the START of the bay, inside x = 0 .. length) and every profile is pinned at the bay ends, so
     KITH.fence(style, 3, seed) tiles seamlessly when repeated end to end. KITH.fencePost(style, seed) is the
     matching post to close the open end of a run (null for styles without posts).
   - Budget: 12 triangles per metre (hedge 6) for every length from 3 m up: a 3 m panel is at most 36 triangles
     (hedge 18), a 10 m run at most 120 (hedge 60). Pieces shorter than 3 m carry a fixed overhead.
   - The big pale surfaces (plaster, pickets, slats) are neutral and light so an instance colour that MULTIPLIES
     the vertex colours can tint them; KITH.TINTS lists suggested tints per style.
   - 'picket' and 'picketStone' draw their two sides separately and single-sided (fine pickets towards +Z, wide
     boards or one scalloped panel towards -Z); back-face culling keeps the street side see-through.

   Gates
   - KITH.gate(style, kind, width, seed): posts inside x = 0 .. width, at most 150 triangles. Pedestrian gates:
     seed % 3 picks plain / arch / tile-roofed lintel (per style, see GS). Car gates: even seeds slide (leaf runs
     behind the posts on a ground track with a motor box), odd seeds have two leaves.
   - KITH.gateOpen(...) is the same gate with the leaf swung about 80 degrees into the yard (-Z), or slid away
     behind the fence on the +X side; KITH.gateInfo(...) gives the clear span between the posts.

   Wall-mounted parts have their back at z = 0 and face +Z. Origins: door bottom centre; window centre; garage
   door bottom centre; balcony at the wall, floor level; awning centre of its mounting line (it hangs below y = 0);
   ac bottom centre against the wall; downpipe wall foot. solarPanel and roofWindow lie flat in the XZ plane
   (normal +Y) and are meant to be rotated onto the roof slope. gardenLight and postLamp carry
   geometry.userData.head = { x, y, z } for a glow sprite. */
(function () {
  'use strict';
  const T = THREE, PI = Math.PI, TAU = PI * 2;
  const sin = Math.sin, cos = Math.cos, abs = Math.abs, min = Math.min, max = Math.max, round = Math.round,
    floor = Math.floor, ceil = Math.ceil, sqrt = Math.sqrt, hypot = Math.hypot;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, t) => a + (b - a) * t;

  // ------------------------------------------------------------------ colours (linear rgb triples)
  const _lin = new Map();
  function K(hex, m) {                                           // hex picked in sRGB -> linear [r,g,b], times m
    let c = _lin.get(hex);
    if (!c) { const t = new T.Color(hex).convertSRGBToLinear(); c = [t.r, t.g, t.b]; _lin.set(hex, c); }
    return m === undefined ? c : [c[0] * m, c[1] * m, c[2] * m];
  }
  const mul = (c, m) => [c[0] * m, c[1] * m, c[2] * m];
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

  // ------------------------------------------------------------------ seeded random
  function hash(s) { s = String(s); let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }
  function RNG(seed) {
    let a = hash(seed) | 0;
    const f = function () { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    f.r = (lo, hi) => lo + (hi - lo) * f();
    f.i = n => floor(f() * n);
    f.pick = arr => arr[floor(f() * arr.length)];
    f.j = amt => (f() * 2 - 1) * amt;
    return f;
  }
  // variant index from a seed: integers cycle 0..n-1 (so seeds 0,1,2.. show every variant), anything else is hashed
  function vi(seed, n) { const s = Number(seed); return Number.isFinite(s) ? ((floor(s) % n) + n) % n : hash(seed) % n; }
  const sd = seed => seed === undefined || seed === null ? 0 : seed;

  // ------------------------------------------------------------------ vector bits
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const nrm = a => { const l = hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const xp = (m, p) => { const e = m.elements; return [e[0] * p[0] + e[4] * p[1] + e[8] * p[2] + e[12], e[1] * p[0] + e[5] * p[1] + e[9] * p[2] + e[13], e[2] * p[0] + e[6] * p[1] + e[10] * p[2] + e[14]]; };
  const xd = (m, p) => { const e = m.elements; return nrm([e[0] * p[0] + e[4] * p[1] + e[8] * p[2], e[1] * p[0] + e[5] * p[1] + e[9] * p[2], e[2] * p[0] + e[6] * p[1] + e[10] * p[2]]); };
  const MX = (x, y, z, rx, ry, rz, sx, sy, sz) => new T.Matrix4().compose(new T.Vector3(x || 0, y || 0, z || 0),
    new T.Quaternion().setFromEuler(new T.Euler(rx || 0, ry || 0, rz || 0, 'YXZ')), new T.Vector3(sx === undefined ? 1 : sx, sy === undefined ? (sx === undefined ? 1 : sx) : sy, sz === undefined ? (sx === undefined ? 1 : sx) : sz));

  // ------------------------------------------------------------------ geometry builder
  // Collects triangles (already non-indexed) with per-vertex colour; flat normals unless given.
  class Geo {
    constructor() { this.p = []; this.n = []; this.c = []; this.m = null; this.st = []; this.neg = false; this.ud = null; }
    push(m) { this.st.push(this.m); this.m = this.m ? this.m.clone().multiply(m) : m; this.neg = this.m.determinant() < 0; return this; }
    pop() { this.m = this.st.pop() || null; this.neg = !!this.m && this.m.determinant() < 0; return this; }
    get tris() { return this.p.length / 9; }
    tri(a, b, c, col, nr) {
      const m = this.m;
      if (m) { a = xp(m, a); b = xp(m, b); c = xp(m, c); if (nr) nr = [xd(m, nr[0]), xd(m, nr[1]), xd(m, nr[2])]; }
      let c0 = col, c1 = col, c2 = col;
      if (typeof col[0] !== 'number') { c0 = col[0]; c1 = col[1]; c2 = col[2]; }
      if (this.neg) { let t = b; b = c; c = t; t = c1; c1 = c2; c2 = t; if (nr) nr = [nr[0], nr[2], nr[1]]; }
      let n0, n1, n2;
      if (nr) { n0 = nr[0]; n1 = nr[1]; n2 = nr[2]; }
      else {
        const f = cross(sub(b, a), sub(c, a)), l = hypot(f[0], f[1], f[2]);
        if (l < 1e-12) return this;
        n0 = n1 = n2 = [f[0] / l, f[1] / l, f[2] / l];
      }
      this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      this.n.push(n0[0], n0[1], n0[2], n1[0], n1[1], n1[2], n2[0], n2[1], n2[2]);
      this.c.push(c0[0], c0[1], c0[2], c1[0], c1[1], c1[2], c2[0], c2[1], c2[2]);
      return this;
    }
    // a,b,c,d counter-clockwise seen from the front. col: one colour or four.
    quad(a, b, c, d, col, nr) {
      const multi = typeof col[0] !== 'number';
      this.tri(a, b, c, multi ? [col[0], col[1], col[2]] : col, nr && [nr[0], nr[1], nr[2]]);
      this.tri(a, c, d, multi ? [col[0], col[2], col[3]] : col, nr && [nr[0], nr[2], nr[3]]);
      return this;
    }
    quad2(a, b, c, d, col) {                                     // both sides
      const multi = typeof col[0] !== 'number';
      return this.quad(a, b, c, d, col).quad(d, c, b, a, multi ? [col[3], col[2], col[1], col[0]] : col);
    }
    tri2(a, b, c, col) { const multi = typeof col[0] !== 'number'; return this.tri(a, b, c, col).tri(c, b, a, multi ? [col[2], col[1], col[0]] : col); }
    // Convex polygon in the plane z = const, pts [[x,y]..]; dir +1 faces +Z, -1 faces -Z, 0 both. Winding is fixed here.
    zp(pts, z, dir, col) {
      if (!dir) { this.zp(pts, z, 1, col); return this.zp(pts, z, -1, col); }
      let ar = 0; const n = pts.length;
      for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; ar += p[0] * q[1] - q[0] * p[1]; }
      const rev = (ar > 0) !== (dir > 0), multi = typeof col[0] !== 'number';
      for (let i = 1; i < n - 1; i++) {
        const ib = rev ? i + 1 : i, ic = rev ? i : i + 1;
        this.tri([pts[0][0], pts[0][1], z], [pts[ib][0], pts[ib][1], z], [pts[ic][0], pts[ic][1], z], multi ? [col[0], col[ib], col[ic]] : col);
      }
      return this;
    }
    // Axis-aligned rectangle in the plane z; cb / ct = colour at the bottom / top edge.
    zq(xa, xb, ya, yb, z, dir, cb, ct) { ct = ct || cb; return this.zp([[xa, ya], [xb, ya], [xb, yb], [xa, yb]], z, dir, [cb, cb, ct, ct]); }
    // Rectangle in the plane x = const (dir +1 faces +X, -1 faces -X, 0 both), z from za to zb.
    xq(x, za, zb, ya, yb, dir, cb, ct) {
      ct = ct || cb;
      if (dir >= 0) this.quad([x, ya, zb], [x, ya, za], [x, yb, za], [x, yb, zb], [cb, cb, ct, ct]);
      if (dir <= 0) this.quad([x, ya, za], [x, ya, zb], [x, yb, zb], [x, yb, za], [cb, cb, ct, ct]);
      return this;
    }
    // Horizontal rectangle at height y (dir +1 faces up, -1 down, 0 both).
    yq(xa, xb, y, za, zb, dir, col) {
      if (dir >= 0) this.quad([xa, y, zb], [xb, y, zb], [xb, y, za], [xa, y, za], col);
      if (dir <= 0) this.quad([xa, y, za], [xb, y, za], [xb, y, zb], [xa, y, zb], col);
      return this;
    }
    // Box; faces: f(+z) b(-z) r(+x) l(-x) t(top) d(bottom). o.ao darkens the bottom edge of the side faces,
    // o.top / o.bot override the colour of the top / bottom face.
    box(x0, y0, z0, x1, y1, z1, col, faces, o) {
      faces = faces || 'fbrlt'; o = o || {};
      const ct = col, cb = o.ao === undefined ? col : mul(col, o.ao), sc = [cb, cb, ct, ct];
      for (let i = 0; i < faces.length; i++) {
        const f = faces[i];
        if (f === 'f') this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], sc);
        else if (f === 'b') this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], sc);
        else if (f === 'r') this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], sc);
        else if (f === 'l') this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], sc);
        else if (f === 't') this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], o.top || col);
        else if (f === 'd') this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], o.bot || mul(col, 0.7));
      }
      return this;
    }
    // Prism with n sides between two points (bars, legs, pipes). caps: 1 = at a, 2 = at b, 3 = both.
    // n = 4 gives a square section whose faces are axis aligned for axis aligned rods (r = half width).
    rod(a, b, r, n, col, caps, smooth, r2) {
      const d = nrm(sub(b, a)), up = abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], u = nrm(cross(up, d)), v = cross(d, u);
      const off = n === 4 ? PI / 4 : 0, k4 = n === 4 ? Math.SQRT2 : 1, ra = r * k4, rb = (r2 === undefined ? r : r2) * k4;
      const A = [], B = [], N = [];
      for (let k = 0; k < n; k++) {
        const an = off + k * TAU / n, cx = cos(an), sx = sin(an), dir = [u[0] * cx + v[0] * sx, u[1] * cx + v[1] * sx, u[2] * cx + v[2] * sx];
        A.push([a[0] + dir[0] * ra, a[1] + dir[1] * ra, a[2] + dir[2] * ra]); B.push([b[0] + dir[0] * rb, b[1] + dir[1] * rb, b[2] + dir[2] * rb]); N.push(dir);
      }
      const multi = typeof col[0] !== 'number', ca = multi ? col[0] : col, cb = multi ? col[1] : col;
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n;
        this.quad(A[k], A[j], B[j], B[k], [ca, ca, cb, cb], smooth ? [N[k], N[j], N[j], N[k]] : undefined);
      }
      if (caps & 1) for (let k = 1; k < n - 1; k++) this.tri(A[0], A[k + 1], A[k], ca);
      if (caps & 2) for (let k = 1; k < n - 1; k++) this.tri(B[0], B[k], B[k + 1], cb);
      return this;
    }
    // Surface of revolution about the Y axis. prof: [[r, y, colour?]..] from bottom to top.
    // o: n (sides), col, smooth, top / bot (cap colours), a0 (start angle), sx / sz (ellipse).
    lathe(prof, o) {
      const n = o.n || 8, a0 = o.a0 || 0, sx = o.sx || 1, sz = o.sz || 1, m = prof.length, rings = [], nrs = [];
      for (let i = 0; i < m; i++) {
        const p = prof[i], q0 = prof[max(0, i - 1)], q1 = prof[min(m - 1, i + 1)];
        let nr = q1[1] - q0[1], ny = -(q1[0] - q0[0]); const l = hypot(nr, ny) || 1; nr /= l; ny /= l;
        const ring = [], nn = [];
        for (let k = 0; k < n; k++) { const a = a0 + k * TAU / n; ring.push([p[0] * cos(a) * sx, p[1], p[0] * sin(a) * sz]); nn.push(nrm([nr * cos(a) / sx, ny, nr * sin(a) / sz])); }
        rings.push(ring); nrs.push(nn);
      }
      for (let i = 0; i < m - 1; i++) {
        const c0 = prof[i][2] || o.col, c1 = prof[i + 1][2] || o.col;
        for (let k = 0; k < n; k++) {
          const j = (k + 1) % n;
          if (prof[i][0] < 1e-6) this.tri(rings[i][k], rings[i + 1][k], rings[i + 1][j], [c0, c1, c1], o.smooth ? [nrs[i][k], nrs[i + 1][k], nrs[i + 1][j]] : undefined);
          else if (prof[i + 1][0] < 1e-6) this.tri(rings[i][j], rings[i][k], rings[i + 1][k], [c0, c0, c1], o.smooth ? [nrs[i][j], nrs[i][k], nrs[i + 1][k]] : undefined);
          else this.quad(rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j], [c0, c0, c1, c1], o.smooth ? [nrs[i][j], nrs[i][k], nrs[i + 1][k], nrs[i + 1][j]] : undefined);
        }
      }
      if (o.top) { const R = rings[m - 1]; for (let k = 1; k < n - 1; k++) this.tri(R[0], R[k + 1], R[k], o.top); }
      if (o.bot) { const R = rings[0]; for (let k = 1; k < n - 1; k++) this.tri(R[0], R[k], R[k + 1], o.bot); }
      return this;
    }
    // Low-poly blob: icosahedron with a pole on +Y. o: rng, jit (0..0.4), col(dir, y01) -> colour,
    // drop 0 = closed (20 tris), 1 = no bottom fan (15), 2 = dome with a zigzag skirt (10), flat (faceted normals).
    ico(cx, cy, cz, rx, ry, rz, o) {
      const P = [], C = [], N = [], r = o.rng, jit = o.jit || 0, rot = o.rot || 0, cr = cos(rot), sr = sin(rot);
      for (let i = 0; i < 12; i++) {
        const d0 = ICO.v[i], d = [d0[0] * cr - d0[2] * sr, d0[1], d0[0] * sr + d0[2] * cr], s = 1 + (r && jit ? r.j(jit) : 0);
        const q = [cx + d[0] * rx * s, cy + d[1] * ry * s, cz + d[2] * rz * s]; P.push(o.warp ? o.warp(q, d) : q); N.push(nrm([d[0] / rx, d[1] / ry, d[2] / rz]));
        C.push(o.col(d, d[1] * 0.5 + 0.5, i));
      }
      const f0 = 0, f1 = o.drop === 2 ? 10 : o.drop === 1 ? 15 : 20;
      for (let i = f0; i < f1; i++) { const f = ICO.f[i]; this.tri(P[f[0]], P[f[1]], P[f[2]], [C[f[0]], C[f[1]], C[f[2]]], o.flat ? undefined : [N[f[0]], N[f[1]], N[f[2]]]); }
      return this;
    }
    // Smooth dome / ball made of rings (lat in degrees from the top ring down), n sides, optional jitter.
    ball(cx, cy, cz, rx, ry, rz, o) {
      const n = o.n || 7, lats = o.lats || [50, 5, -40], r = o.rng, jit = o.jit || 0, rings = [], cols = [], nors = [];
      const top = [cx, cy + ry * (1 + (r && jit ? r.j(jit * 0.5) : 0)), cz], ctop = o.col([0, 1, 0], 1);
      for (let i = 0; i < lats.length; i++) {
        const la = lats[i] * PI / 180, ring = [], cc = [], nn = [];
        for (let k = 0; k < n; k++) {
          const a = (k + (i & 1) * 0.5) * TAU / n + (o.rot || 0), d = [cos(la) * cos(a), sin(la), cos(la) * sin(a)], s = 1 + (r && jit ? r.j(jit) : 0);
          const pt = [cx + d[0] * rx * s, cy + d[1] * ry * s, cz + d[2] * rz * s]; ring.push(o.warp ? o.warp(pt, d) : pt); nn.push(nrm([d[0] / rx, d[1] / ry, d[2] / rz])); cc.push(o.col(d, d[1] * 0.5 + 0.5));
        }
        rings.push(ring); cols.push(cc); nors.push(nn);
      }
      const R0 = rings[0], F = o.flat;
      for (let k = 0; k < n; k++) { const j = (k + 1) % n; this.tri(top, R0[j], R0[k], [ctop, cols[0][j], cols[0][k]], F ? undefined : [[0, 1, 0], nors[0][j], nors[0][k]]); }
      for (let i = 0; i < rings.length - 1; i++) {
        const A = rings[i], B = rings[i + 1], ca = cols[i], cb = cols[i + 1], na = nors[i], nb = nors[i + 1], odd = i & 1;
        for (let k = 0; k < n; k++) {
          const j = (k + 1) % n;
          if (!odd) { this.tri(A[k], A[j], B[k], [ca[k], ca[j], cb[k]], F ? undefined : [na[k], na[j], nb[k]]); this.tri(B[k], A[j], B[j], [cb[k], ca[j], cb[j]], F ? undefined : [nb[k], na[j], nb[j]]); }
          else { this.tri(A[k], A[j], B[j], [ca[k], ca[j], cb[j]], F ? undefined : [na[k], na[j], nb[j]]); this.tri(A[k], B[j], B[k], [ca[k], cb[j], cb[k]], F ? undefined : [na[k], nb[j], nb[k]]); }
        }
      }
      if (o.closed) { const B = rings[rings.length - 1], cb = cols[rings.length - 1], bot = [cx, cy - ry, cz]; for (let k = 0; k < n; k++) { const j = (k + 1) % n; this.tri(bot, B[k], B[j], [cb[k], cb[k], cb[j]]); } }
      return this;
    }
    geo() {
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(new Float32Array(this.p), 3));
      g.setAttribute('normal', new T.BufferAttribute(new Float32Array(this.n), 3));
      g.setAttribute('color', new T.BufferAttribute(new Float32Array(this.c), 3));
      g.computeBoundingBox(); g.computeBoundingSphere();
      if (this.ud) Object.assign(g.userData, this.ud);
      return g;
    }
  }
  const ICO = (() => {
    const v = [[0, 1, 0]], y = 1 / sqrt(5), r = 2 / sqrt(5), f = [];
    for (let k = 0; k < 5; k++) v.push([r * cos(k * TAU / 5), y, r * sin(k * TAU / 5)]);
    for (let k = 0; k < 5; k++) v.push([r * cos((k + 0.5) * TAU / 5), -y, r * sin((k + 0.5) * TAU / 5)]);
    v.push([0, -1, 0]);
    for (let k = 0; k < 5; k++) f.push([0, 1 + (k + 1) % 5, 1 + k]);
    for (let k = 0; k < 5; k++) f.push([1 + k, 1 + (k + 1) % 5, 6 + k]);
    for (let k = 0; k < 5; k++) f.push([6 + k, 1 + (k + 1) % 5, 6 + (k + 1) % 5]);
    for (let k = 0; k < 5; k++) f.push([11, 6 + k, 6 + (k + 1) % 5]);
    return { v, f };
  })();

  // ------------------------------------------------------------------ cache
  const CACHE = new Map();
  function memo(name, args, fn) {
    const key = name + '|' + args.join('|');
    let g = CACHE.get(key);
    if (!g) { const b = new Geo(); fn(b); g = b.geo(); g.name = name + '(' + args.join(',') + ')'; CACHE.set(key, g); }
    return g;
  }

  // ------------------------------------------------------------------ shared palette
  const COL = {
    plaster: 0xf4f1e8, cream: 0xe9dfc6, grime: 0xd6cfbe, coping: 0xe7dec8, black: 0x26282b, iron: 0x33363a,
    white: 0xf5f5f1, galv: 0xa3aaae, galvD: 0x7f878c, steel: 0x8f969b, anth: 0x41464c,
    woodD: 0x3f2c1f, woodDD: 0x2e2018, wood: 0x9a6a40, slat: 0xd9c4a2, tile: 0xb9553c, tileD: 0x9c4331, tileL: 0xcf6c4d,
    glassA: 0x7fa2bd, glassB: 0x2b3f52, glassC: 0x1b2a38, conc: 0xb9b5aa, soil: 0x5a4332, rubber: 0x1d1d1f
  };
  // rough pale limestone (retaining walls) and warmer dressed Jerusalem stone (courses)
  const RUBBLE = [0xe6dcc6, 0xdacfb6, 0xcfc4ab, 0xebe4d3, 0xd9caa9, 0xc9bea8, 0xdfd5c0, 0xd3c6ab, 0xc4b79c];
  const ASHLAR = [0xe6d7b2, 0xdccca6, 0xebdfc0, 0xd5c39b, 0xdfcfab, 0xcfbd98, 0xe2d2b0];
  const stoneCol = (r, pal) => mul(K(r.pick(pal)), 0.86 + r() * 0.2);
  const HEDGE = { lo: 0x2f5424, mid: 0x47742f, hi: 0x6c9a3f, tip: 0x8db24c };
  const WOODS = [0xdcc7a4, 0xd2bb96, 0xe3d0b0, 0xcbb38d, 0xd8c19c];        // pale, tintable slat tones
  const BOUG = [[0xc2247c, 0xe4479f, 0x961560], [0xe9722a, 0xf7a043, 0xc4551c], [0xb0308f, 0xd85cb4, 0x7f1f6a]];

  // ================================================================== masonry, hedge and infill generators
  // Dressed stone: straight courses, staggered joints, one quad per block with a soft shadow at its bed joint.
  function ashlar(g, x0, x1, y0, y1, z, dir, r, rows, n, pal) {
    const L = x1 - x0, ch = (y1 - y0) / rows;
    for (let j = 0; j < rows; j++) {
      const ya = y0 + j * ch, yb = ya + ch, off = ((j & 1) ? -0.26 : 0.13) + r.j(0.08), xs = [x0];
      for (let i = 1; i < n; i++) xs.push(x0 + L * (i + off) / n);
      xs.push(x1);
      for (let i = 0; i < n; i++) { const c = stoneCol(r, pal || ASHLAR); g.zq(xs[i], xs[i + 1], ya, yb, z, dir, mul(c, 0.8), mul(c, 1.04)); }
    }
  }
  // Rough limestone: irregular stones with slanted joints, some columns one tall stone, some two stacked. 'tris'
  // is the triangle allowance of the face (2 per stone). Each stone has its own tone and a darker foot.
  function rubble(g, x0, x1, y0, y1, z, dir, r, tris) {
    tris = max(2, tris - (tris & 1));
    let nb = floor(tris / 4), nw = (tris % 4) / 2;
    if (tris === 4) { nb = 0; nw = 2; } else if (nb >= 2 && nw === 0) { nb--; nw = 2; }
    const kinds = []; for (let i = 0; i < nb; i++) kinds.push(1); for (let i = 0; i < nw; i++) kinds.splice(r.i(kinds.length + 1), 0, 0);
    const n = kinds.length, wt = kinds.map(k => (k ? 1.3 : 1) * r.r(0.82, 1.18)), sum = wt.reduce((a, b) => a + b, 0), L = x1 - x0, H = y1 - y0, xb = [x0], xt = [x0];
    let acc = 0;
    for (let i = 0; i < n - 1; i++) { acc += wt[i]; const c = x0 + L * acc / sum, sl = min(0.16, L / n * 0.2); xb.push(c + r.j(sl)); xt.push(c + r.j(sl)); }
    xb.push(x1); xt.push(x1);
    const stone = (P, c) => { const k = r.r(0.86, 1.12); g.zp(P, z, dir, P.map(p => mul(c, k * (0.72 + 0.32 * (p[1] - y0) / H + r.j(0.03))))); };
    for (let i = 0; i < n; i++) {
      const A = [xb[i], y0], B = [xb[i + 1], y0], C = [xt[i + 1], y1], D = [xt[i], y1];
      if (kinds[i]) {
        const tl = r.r(0.38, 0.62), tr = r.r(0.38, 0.62), E = [lerp(A[0], D[0], tl), y0 + H * tl], F = [lerp(B[0], C[0], tr), y0 + H * tr];
        stone([A, B, F, E], stoneCol(r, RUBBLE)); stone([E, F, C, D], stoneCol(r, RUBBLE));
      } else stone([A, B, C, D], stoneCol(r, RUBBLE));
    }
  }
  // Clipped hedge: trapezoid section with soft normals, n segments between x0 and x1. The two end sections are
  // pinned (no jitter), so bays and tiled panels join without a step; the stations between them wobble.
  function hedgeBody(g, x0, x1, y0, y1, wb, wt, r, n, caps) {
    const L = x1 - x0, lo = K(HEDGE.lo), mid = K(HEDGE.mid), hi = K(HEDGE.hi), tip = K(HEDGE.tip), st = [];
    for (let i = 0; i <= n; i++) {
      const pin = i === 0 || i === n, x = x0 + L * i / n + (pin ? 0 : r.j(L / n * 0.18));
      const top = y1 + (pin ? 0 : r.j(0.1)), b = wb * (pin ? 1 : 1 + r.j(0.1)), t = wt * (pin ? 1 : 1 + r.j(0.16));
      const cl = pin ? mix(mid, hi, 0.55) : mix(mid, r() < 0.3 ? tip : hi, r.r(0.25, 0.95)), cr = pin ? mix(mid, hi, 0.55) : mix(mid, r() < 0.3 ? tip : hi, r.r(0.25, 0.95));
      st.push({ p: [[x, y0, -b], [x, top, -t], [x, top + (pin ? 0 : r.j(0.03)), t], [x, y0, b]], c: [mul(lo, pin ? 1 : r.r(0.85, 1.15)), cl, cr, mul(lo, pin ? 1 : r.r(0.85, 1.15))] });
    }
    const N = [nrm([0, 0.12, -1]), nrm([0, 0.8, -0.6]), nrm([0, 0.8, 0.6]), nrm([0, 0.12, 1])];
    for (let i = 0; i < n; i++) {
      const A = st[i], B = st[i + 1];
      for (let k = 0; k < 3; k++) g.quad(A.p[k], A.p[k + 1], B.p[k + 1], B.p[k], [A.c[k], A.c[k + 1], B.c[k + 1], B.c[k]], [N[k], N[k + 1], N[k + 1], N[k]]);
    }
    if (caps & 1) { const A = st[0]; g.quad(A.p[3], A.p[2], A.p[1], A.p[0], [A.c[3], A.c[2], A.c[1], A.c[0]]); }
    if (caps & 2) { const A = st[n]; g.quad(A.p[0], A.p[1], A.p[2], A.p[3], A.c); }
  }
  // Pickets: n boards between a and b whose tops follow a scallop that dips mid bay. dir 0 = two-sided plates,
  // +1 / -1 = visible from the street / from the yard only (see picket fences below for why).
  function pickets(g, a, b, y0, y1, n, wf, z, dir, r, amp, col) {
    const p = (b - a) / n, top = u => y1 - amp * sin(PI * clamp(u, 0, 1));
    for (let i = 0; i < n; i++) {
      const xc = a + (i + 0.5) * p, xl = xc - p * wf / 2, xr = xc + p * wf / 2, c = mul(col, 0.93 + r() * 0.07);
      g.zp([[xl, y0], [xr, y0], [xr, top((xr - a) / (b - a))], [xl, top((xl - a) / (b - a))]], z, dir, [mul(c, 0.8), mul(c, 0.8), c, c]);
    }
  }
  // Tapered spear bars (one triangle per side each) standing between y0 and y1.
  function spears(g, a, b, y0, y1, n, w, z, col, arch) {
    const p = (b - a) / n;
    for (let i = 0; i < n; i++) { const xc = a + (i + 0.5) * p, u = (i + 0.5) / n; g.zp([[xc - w / 2, y0], [xc + w / 2, y0], [xc, y1 + (arch ? arch * sin(PI * u) : 0)]], z, 0, col); }
  }
  // Diagonal wires / laths between y0 and y1, clipped to [x0, x1]; lines start every 'p' metres on a global grid
  // (so tiled panels line up), run 'span' metres sideways while climbing, and taper (one triangle per side).
  function diag(g, x0, x1, y0, y1, p, span, w, z, dir, col) {
    const H = y1 - y0, len = hypot(span, H), px = -H / len * w / 2, py = span / len * w / 2;
    for (let s = -1; s <= 1; s += 2) {                           // s = 1: '/', s = -1: '\'
      for (let k = ceil((x0 - span) / p + 1e-6); k * p < x1 - 1e-6; k++) {
        const xs = k * p; let ta = max(0, (x0 - xs) / span), tb = min(1, (x1 - xs) / span);
        if (tb - ta < 0.04) continue;
        // '/' goes (xs, y0) -> (xs + span, y1); '\' goes (xs, y1) -> (xs + span, y0); the wide end alternates
        const pt = t => [xs + span * t, s > 0 ? y0 + H * t : y1 - H * t], sy = s > 0 ? 1 : -1;
        const A = pt(ta), B = pt(tb), wk = 1 - ta * 0.6;
        g.zp([[A[0] + px * wk, A[1] + py * wk * sy], [A[0] - px * wk, A[1] - py * wk * sy], B], z, dir, col);
      }
    }
  }
  // Bougainvillea cascading over a wall top between a and b (wall top yT, half thickness t): a lumpy garland
  // lying on the coping whose ragged lower edge hangs down the street side. ns = number of sections (3 or 4).
  function bougainMass(g, a, b, yT, t, r, pal, ns) {
    const hi = K(pal[1]), mid = K(pal[0]), dk = K(pal[2]), leaf = K(0x3f7a34), m0 = r.r(0.06, 0.2) * (b - a), m1 = r.r(0.06, 0.2) * (b - a), xa = a + m0, xb = b - m1, st = [];
    for (let i = 0; i < ns; i++) {
      const x = lerp(xa + 0.28, xb - 0.28, i / (ns - 1)) + r.j(0.12), s = r.r(0.75, 1.25), drop = r.r(0.22, 0.78), green = r() < 0.3;
      st.push({
        p: [[x + r.j(0.06), yT + 0.04 + 0.1 * s, -t - 0.06], [x + r.j(0.1), yT + 0.2 + 0.2 * s, t * 0.4 + r.j(0.05)], [x + r.j(0.1), yT + 0.02 + 0.14 * s, t + 0.2 + 0.12 * s], [x + r.j(0.14), yT - drop, t + 0.07]],
        c: [green ? mix(leaf, mid, 0.25) : mix(dk, mid, r()), mix(mid, hi, r.r(0.45, 1)), mix(mid, hi, r.r(0.1, 0.8)), r() < 0.25 ? mix(leaf, dk, 0.4) : mix(dk, mid, r.r(0.1, 0.7))]
      });
    }
    const N = [nrm([0, 0.5, -1]), nrm([0, 1, 0.1]), nrm([0, 0.55, 0.85]), nrm([0, -0.15, 1])];
    for (let i = 0; i < ns - 1; i++) { const A = st[i], B = st[i + 1]; for (let k = 0; k < 3; k++) g.quad(A.p[k], A.p[k + 1], B.p[k + 1], B.p[k], [A.c[k], A.c[k + 1], B.c[k + 1], B.c[k]], [N[k], N[k + 1], N[k + 1], N[k]]); }
    const ea = [xa, yT + 0.05, t * 0.5], eb = [xb, yT + 0.05, t * 0.5], A = st[0], B = st[ns - 1], ce = mix(mid, leaf, 0.3), ne = nrm([-1, 0.6, 0.3]), nf = nrm([1, 0.6, 0.3]);
    for (let k = 0; k < 3; k++) { g.tri(ea, A.p[k + 1], A.p[k], [ce, A.c[k + 1], A.c[k]], [ne, N[k + 1], N[k]]); g.tri(eb, B.p[k], B.p[k + 1], [ce, B.c[k], B.c[k + 1]], [nf, N[k], N[k + 1]]); }
  }

  // ================================================================== fences
  // h = collision height, t = thickness, solid = height of the opaque part (what blocks sight and bullets),
  // tint = the main surface is pale and takes an instance tint well.
  const FENCES = {
    stone: { h: 1.5, t: 0.3, solid: 0.9, tint: false },
    plaster: { h: 1.3, t: 0.2, solid: 1.3, tint: true },
    stoneHigh: { h: 1.7, t: 0.3, solid: 1.7, tint: false },
    slats: { h: 1.6, t: 0.1, solid: 1.6, tint: true },
    bars: { h: 1.4, t: 0.15, solid: 0.3, tint: false },
    hedge: { h: 1.3, t: 0.6, solid: 1.3, tint: false },
    hedgeWall: { h: 1.5, t: 0.55, solid: 1.5, tint: false },
    mesh: { h: 2.2, t: 0.08, solid: 0, tint: false },
    picket: { h: 0.9, t: 0.06, solid: 0.9, tint: true },
    bougain: { h: 1.3, t: 0.2, solid: 1.3, tint: true },
    picketStone: { h: 1.5, t: 0.3, solid: 1.5, tint: true },
    lattice: { h: 1.8, t: 0.3, solid: 1.8, tint: false }
  };
  // Suggested instance tints (multiply). 0xffffff keeps the baked colour.
  const TINTS = {
    plaster: [0xffffff, 0xf6ecd4, 0xf1dfc0, 0xe9e2d6, 0xf3d9c4, 0xe6e9dc],
    bougain: [0xffffff, 0xf6ecd4, 0xf1dfc0],
    picket: [0xffffff, 0xf2f2f2, 0xeef3ea],
    picketStone: [0xffffff, 0xf4f1e8],
    slats: [0xffffff, 0xb98d5e, 0x8f6a48, 0x6d5140, 0x9a9da0, 0xd8d8d2]
  };
  const BAY = 3;
  const bays = L => max(1, round(L / BAY));                       // bay length 2.25 .. 3.75 m (up to 4.5 for one bay)

  const FB = {
    // low wall of Jerusalem stone courses with a black tube railing
    stone(g, L, nb, r, seed, bud) {
      const t = 0.15, h = 0.9, bl = L / nb, n = max(1, min(round(bl / 1.4), floor(((bud - 14) / nb - 4) / 8))), bk = K(COL.black);
      for (let i = 0; i < nb; i++) {
        const a = i * bl, b = a + bl;
        ashlar(g, a, b, 0, h, t, 1, r, 2, n); ashlar(g, a, b, 0, h, -t, -1, r, 2, n);
        g.zq(a, a + 0.05, h, 1.48, 0, 0, bk);
      }
      g.yq(0, L, h, -t, t, 1, K(COL.coping, 1.05));
      g.xq(0, -t, t, 0, h, -1, K(ASHLAR[1], 0.8), K(ASHLAR[1])); g.xq(L, -t, t, 0, h, 1, K(ASHLAR[1], 0.8), K(ASHLAR[1]));
      g.zq(0, L, 1.455, 1.5, 0, 0, bk); g.zq(0, L, 1.17, 1.205, 0, 0, bk);
    },
    // white plastered wall with a stone coping, a stone plinth course and a pilaster at the start of each bay
    plaster(g, L, nb, r) {
      const t = 0.1, h = 1.3, bl = L / nb, W = K(COL.plaster), st = K(COL.coping);
      for (let i = 0; i < nb; i++) {
        const a = i * bl, b = a + bl, k = 0.96 + r() * 0.04;
        g.zq(a, b, 0.16, h - 0.07, t, 1, mul(W, k * 0.86), mul(W, k)); g.zq(a, b, 0.16, h - 0.07, -t, -1, mul(W, k * 0.86), mul(W, k));
        g.box(a, 0, -t - 0.035, a + 0.3, h, t + 0.035, mul(W, 0.98), 'fbrl', { ao: 0.84 });
        const c = [a + 0.15, h + 0.13, 0], q = [[a - 0.01, h, t + 0.05], [a + 0.31, h, t + 0.05], [a + 0.31, h, -t - 0.05], [a - 0.01, h, -t - 0.05]];
        q[0][0] = a; q[3][0] = a;
        for (let s = 0; s < 4; s++) g.tri(q[s], q[(s + 1) % 4], c, mul(st, 0.96 + 0.03 * s));
      }
      g.zq(0, L, 0, 0.16, t, 1, mul(st, 0.74), mul(st, 0.92)); g.zq(0, L, 0, 0.16, -t, -1, mul(st, 0.74), mul(st, 0.92));
      g.box(0, h - 0.07, -t - 0.04, L, h, t + 0.04, st, 'fbt', { top: mul(st, 1.04) });
      g.xq(0, -t, t, 0, h, -1, mul(W, 0.85), W); g.xq(L, -t, t, 0, h, 1, mul(W, 0.85), W);
    },
    // full height wall of stone courses
    stoneHigh(g, L, nb, r, seed, bud) {
      const t = 0.15, h = 1.7, bl = L / nb, n = max(1, min(round(bl / 1.4), floor((bud - 10) / nb / 12)));
      for (let i = 0; i < nb; i++) { const a = i * bl, b = a + bl; ashlar(g, a, b, 0, h - 0.08, t, 1, r, 3, n); ashlar(g, a, b, 0, h - 0.08, -t, -1, r, 3, n); }
      g.box(0, h - 0.08, -t - 0.03, L, h, t + 0.03, K(COL.coping), 'fbt', { top: K(COL.coping, 1.05) });
      g.xq(0, -t, t, 0, h, -1, K(ASHLAR[3], 0.8), K(ASHLAR[3])); g.xq(L, -t, t, 0, h, 1, K(ASHLAR[3], 0.8), K(ASHLAR[3]));
    },
    // horizontal wood-look slats on dark flat posts (pale: meant to be tinted)
    slats(g, L, nb, r) {
      const h = 1.6, bl = L / nb, n = 8, sh = 0.158, gap = (h - 0.07 - n * sh) / (n - 1), pc = K(COL.black, 1.1);
      for (let i = 0; i < nb; i++) g.zq(i * bl, i * bl + 0.09, 0, h + 0.04, -0.03, 0, pc);
      for (let k = 0; k < n; k++) {
        const y = 0.07 + k * (sh + gap), c = K(WOODS[(k * 3 + vi(hash('s' + k), 5)) % 5]), m = 0.94 + ((k * 7) % 5) * 0.015;
        g.zp([[0, y], [L, y], [L, y + sh], [0, y + sh]], 0.02, 0, [mul(c, m * 0.84), mul(c, m * 0.84), mul(c, m), mul(c, m)]);
      }
    },
    // black spear-top bars standing in a low concrete kerb
    bars(g, L, nb, r, seed, bud) {
      const kh = 0.3, kt = 0.075, bl = L / nb, bk = K(COL.black), n = max(2, min(floor(bl / 0.32), floor(((bud - 14) / nb - 4) / 2)));
      g.box(0, 0, -kt, L, kh, kt, K(0xcbc5b6), 'fbtrl', { ao: 0.8, top: K(0xd8d3c6) });
      g.zq(0, L, 1.2, 1.245, 0, 0, bk);
      for (let i = 0; i < nb; i++) { const a = i * bl; g.zq(a, a + 0.055, kh, 1.4, 0, 0, bk); spears(g, a + 0.055, a + bl, kh, 1.4, n, 0.05, 0, bk); }
    },
    // clipped hedge
    hedge(g, L, nb, r, seed, bud) {
      const bl = L / nb, n = max(1, min(round(bl / 1.5), floor((bud - 4) / nb / 6)));
      for (let i = 0; i < nb; i++) hedgeBody(g, i * bl, i * bl + bl, 0, 1.3, 0.3, 0.2, r, n, (i === 0 ? 1 : 0) | (i === nb - 1 ? 2 : 0));
    },
    // low rough stone wall with a hedge growing over it
    hedgeWall(g, L, nb, r, seed, bud) {
      const t = 0.15, h = 0.6, bl = L / nb, av = (bud - 8) / nb, hn = max(1, min(round(bl / 1.5), floor((av - 4) / 6))), n = 2 * max(1, min(round(bl / 0.75), floor((av - 6 * hn) / 4)));
      for (let i = 0; i < nb; i++) {
        const a = i * bl, b = a + bl;
        rubble(g, a, b, 0, h, t, 1, r, n); rubble(g, a, b, 0, h, -t, -1, r, n);
        hedgeBody(g, a, b, h - 0.04, 1.5, 0.275, 0.19, r, hn, (i === 0 ? 1 : 0) | (i === nb - 1 ? 2 : 0));
      }
      g.xq(0, -t, t, 0, h, -1, K(RUBBLE[2], 0.8), K(RUBBLE[2])); g.xq(L, -t, t, 0, h, 1, K(RUBBLE[2], 0.8), K(RUBBLE[2]));
    },
    // galvanised chain-link on round posts with a top tube
    mesh(g, L, nb, r) {
      const h = 2.2, bl = L / nb, gv = K(COL.galv), gd = K(COL.galvD), p = L / max(1, round(L / 0.6));
      for (let i = 0; i < nb; i++) g.rod([i * bl + 0.04, 0, 0], [i * bl + 0.04, h + 0.03, 0], 0.035, 3, [gd, gv]);
      g.zq(0, L, h - 0.06, h - 0.015, 0, 0, gv);
      diag(g, 0, L, 0.06, h - 0.06, p, 1.07, 0.034, 0, 0, K(0x969ea3));
    },
    // White picket fence with scalloped tops. Pickets cost 2 triangles per side, so the two sides are drawn
    // separately and single-sided: fine pickets towards the street (+Z), wide boards towards the yard. Back-face
    // culling hides each set from the other side, so both sides keep real see-through gaps.
    picket(g, L, nb, r, seed, bud) {
      const bl = L / nb, m = max(1, round(bl / 0.6)), n = max(3, min(floor(bl / 0.23), floor((bud / nb - 2 * m) / 2))), wh = K(COL.white);
      for (let i = 0; i < nb; i++) { pickets(g, i * bl, i * bl + bl, 0.03, 0.9, n, 0.7, 0.012, 1, r, 0.1, wh); pickets(g, i * bl, i * bl + bl, 0.03, 0.9, m, 0.9, -0.012, -1, r, 0.1, mul(wh, 0.97)); }
    },
    // plaster wall with bougainvillea spilling over the top
    bougain(g, L, nb, r, seed) {
      const t = 0.1, h = 1.3, bl = L / nb, W = K(COL.plaster), st = K(COL.coping), pal = BOUG[vi(seed, 3)];
      g.zq(0, L, 0, h, t, 1, mul(W, 0.84), W); g.zq(0, L, 0, h, -t, -1, mul(W, 0.84), W);
      g.yq(0, L, h, -t, t, 1, st);
      g.xq(0, -t, t, 0, h, -1, mul(W, 0.85), W); g.xq(L, -t, t, 0, h, 1, mul(W, 0.85), W);
      for (let i = 0; i < nb; i++) bougainMass(g, i * bl, i * bl + bl, h, t, r, r() < 0.85 ? pal : r.pick(BOUG), bl >= 2.45 ? 4 : 3);
    },
    // The fence of the reference photo: white pickets on a low retaining wall of rough pale limestone.
    // Real pickets face the street; the yard side is one scalloped white panel (culled when seen from the street).
    picketStone(g, L, nb, r, seed, bud) {
      const t = 0.15, h = 0.6, H = 1.5, bl = L / nb, n = max(3, min(floor(bl / 0.333 + 0.01), floor(((bud - 6) / nb - 5 - 2 * round(bl)) / 2))), wh = K(COL.white);
      for (let i = 0; i < nb; i++) {
        const a = i * bl, b = a + bl;
        rubble(g, a, b, 0, h, t, 1, r, 2 * round(bl)); rubble(g, a, b, 0, h, -t, -1, r, 2);
        pickets(g, a, b, h, H, n, 0.74, 0.06, 1, r, 0.11, wh);
        g.zp([[a, h], [b, h], [b, H], [(a + b) / 2, H - 0.11], [a, H]], 0.04, -1, [mul(wh, 0.8), mul(wh, 0.8), wh, wh, wh]);
      }
      g.yq(0, L, h, -t, t, 1, K(RUBBLE[3], 1.02));
      g.xq(0, -t, t, 0, h, -1, K(RUBBLE[2], 0.8), K(RUBBLE[2])); g.xq(L, -t, t, 0, h, 1, K(RUBBLE[2], 0.8), K(RUBBLE[2]));
    },
    // dark wood lattice screen on a low rough stone wall
    lattice(g, L, nb, r) {
      const t = 0.15, h = 0.6, H = 1.8, bl = L / nb, wd = K(COL.woodD), wdd = K(COL.woodDD), wl = K(0x5a3f2b), nz = bl >= 2.9 ? 3 : bl >= 2.2 ? 2 : 1;
      for (let i = 0; i < nb; i++) {
        const a = i * bl, b = a + bl, w = bl / nz, y0 = h, y1 = H - 0.08;
        rubble(g, a, b, 0, h, t, 1, r, 2 * round(bl)); rubble(g, a, b, 0, h, -t, -1, r, 2);
        for (let s = -1; s <= 1; s += 2) {
          const z = s * 0.02;
          for (let k = 0; k < nz; k++) {
            const xa = a + k * w, xb = xa + w, xm = xa + w / 2;
            g.zp([[xa, y0], [xb, y0], [xm, y1]], z, s, [mul(wd, 0.8), mul(wd, 0.8), mul(wd, 1.25)]);
            if (k < nz - 1) g.zp([[xm, y1], [xm + w, y1], [xb, y0]], z, s, [mul(wd, 1.05), mul(wd, 1.05), mul(wdd, 0.9)]);
          }
          g.zp([[a, y0], [a + w / 2, y1], [a, y1]], z, s, [mul(wdd, 0.9), mul(wd, 1.05), mul(wd, 1.05)]); g.zp([[b, y0], [b, y1], [b - w / 2, y1]], z, s, [mul(wdd, 0.9), mul(wd, 1.05), mul(wd, 1.05)]);
        }
        g.zq(a, a + 0.1, h, H, 0.035, 1, mul(wl, 0.9), wl); g.zq(a, a + 0.1, h, H, -0.035, -1, mul(wl, 0.9), wl);
      }
      g.zq(0, L, H - 0.08, H, 0.036, 1, wl); g.zq(0, L, H - 0.08, H, -0.036, -1, wl);
      g.yq(0, L, h, -t, t, 1, K(RUBBLE[3], 1.02));
      g.xq(0, -t, t, 0, h, -1, K(RUBBLE[2], 0.8), K(RUBBLE[2])); g.xq(L, -t, t, 0, h, 1, K(RUBBLE[2], 0.8), K(RUBBLE[2]));
    }
  };
  function fence(style, length, seed) {
    if (!FB[style]) style = 'plaster';
    seed = sd(seed);
    const L = round(clamp(+length || BAY, 0.5, 60) * 100) / 100;
    return memo('fence', [style, L, seed], g => FB[style](g, L, bays(L), RNG('f:' + style + ':' + seed), seed, floor((style === 'hedge' ? 6 : 12) * L + 1e-6)));
  }
  // Optional closing post for the open end of a run (fence posts stand at the START of each bay only).
  // Same frame as a fence: the post occupies x = 0 .. its width. Returns null for styles without posts.
  function fencePost(style, seed) {
    seed = sd(seed);
    if (!/^(stone|plaster|slats|bars|mesh|lattice)$/.test(style)) return null;
    return memo('fencePost', [style, seed], g => {
      const bk = K(COL.black), W = K(COL.plaster), st = K(COL.coping), wl = K(0x5a3f2b);
      if (style === 'stone') g.zq(0, 0.05, 0.9, 1.5, 0, 0, bk);
      else if (style === 'bars') g.zq(0, 0.055, 0.3, 1.4, 0, 0, bk);
      else if (style === 'slats') g.zq(0, 0.09, 0, 1.64, -0.03, 0, K(COL.black, 1.1));
      else if (style === 'mesh') g.rod([0.04, 0, 0], [0.04, 2.23, 0], 0.035, 3, [K(COL.galvD), K(COL.galv)]);
      else if (style === 'lattice') { g.zq(0, 0.1, 0.6, 1.8, 0.035, 1, mul(wl, 0.9), wl); g.zq(0, 0.1, 0.6, 1.8, -0.035, -1, mul(wl, 0.9), wl); }
      else {
        g.box(0, 0, -0.135, 0.3, 1.3, 0.135, mul(W, 0.98), 'fbrl', { ao: 0.84 });
        const c = [0.15, 1.43, 0], q = [[0, 1.3, 0.15], [0.31, 1.3, 0.15], [0.31, 1.3, -0.15], [0, 1.3, -0.15]];
        for (let s = 0; s < 4; s++) g.tri(q[s], q[(s + 1) % 4], c, mul(st, 0.96 + 0.03 * s));
      }
    });
  }

  // ================================================================== gates
  // post: kind of gate post, ph: post height, leaf: infill, lh: leaf height, tops: pedestrian variants by seed % 3
  const GS = {
    stone: { post: 'stone', ph: 1.62, leaf: 'bars', lh: 1.45, tops: ['none', 'arch', 'roof'] },
    plaster: { post: 'plaster', ph: 1.5, leaf: 'wood', lh: 1.38, tops: ['none', 'roof', 'arch'] },
    stoneHigh: { post: 'stone', ph: 1.9, leaf: 'steel', lh: 1.72, tops: ['none', 'roof', 'none'] },
    slats: { post: 'steel', ph: 1.66, leaf: 'slats', lh: 1.6, tops: ['none', 'portal', 'none'] },
    bars: { post: 'steel', ph: 1.46, leaf: 'bars', lh: 1.4, tops: ['none', 'arch', 'none'] },
    hedge: { post: 'steel', ph: 1.36, leaf: 'bars', lh: 1.3, tops: ['arch', 'none', 'arch'], metal: 0x24473a },
    hedgeWall: { post: 'stone', ph: 1.55, leaf: 'bars', lh: 1.38, tops: ['none', 'arch', 'roof'] },
    mesh: { post: 'galv', ph: 2.25, leaf: 'mesh', lh: 2.14, tops: ['none', 'none', 'none'] },
    picket: { post: 'white', ph: 1.08, leaf: 'picket', lh: 0.95, tops: ['none', 'arch', 'none'] },
    bougain: { post: 'plaster', ph: 1.5, leaf: 'wood', lh: 1.38, tops: ['arch', 'none', 'roof'], paint: [0x2f8f98, 0x2d6a8f, 0x3d7a4a] },
    picketStone: { post: 'stone', ph: 1.62, leaf: 'picket', lh: 1.45, tops: ['none', 'roof', 'arch'] },
    lattice: { post: 'stone', ph: 1.9, leaf: 'lattice', lh: 1.78, tops: ['none', 'roof', 'none'] }
  };
  const POSTW = { stone: [0.26, 0.36, 0.18], plaster: [0.24, 0.32, 0.16], steel: [0.08, 0.1, 0.05], galv: [0.07, 0.08, 0.04], white: [0.1, 0.11, 0.055] };  // ped width, car width, half depth

  function gatePost(g, x0, x1, kind, h, d, r, metal) {
    if (kind === 'stone') {
      const rows = clamp(round(h / 0.52), 2, 3), cp = K(COL.coping);
      ashlar(g, x0, x1, 0, h, d, 1, r, rows, 1); ashlar(g, x0, x1, 0, h, -d, -1, r, rows, 1);
      for (let j = 0; j < 2; j++) { const ya = h * j / 2, yb = h * (j + 1) / 2, c1 = stoneCol(r, ASHLAR), c2 = stoneCol(r, ASHLAR); g.xq(x0, -d, d, ya, yb, -1, mul(c1, 0.8), c1); g.xq(x1, -d, d, ya, yb, 1, mul(c2, 0.8), c2); }
      g.box(x0, h, -d - 0.03, x1, h + 0.08, d + 0.03, cp, 'fbrlt', { top: mul(cp, 1.05) });
    } else if (kind === 'plaster') {
      const W = K(COL.plaster), cp = K(COL.coping);
      g.box(x0, 0, -d, x1, h, d, W, 'fbrl', { ao: 0.82 });
      g.box(x0, h, -d - 0.03, x1, h + 0.07, d + 0.03, cp, 'fbrlt', { top: mul(cp, 1.05) });
    } else if (kind === 'white') {
      const W = K(COL.white), xm = (x0 + x1) / 2;
      g.box(x0, 0, -d, x1, h, d, W, 'fbrl', { ao: 0.82 });
      const q = [[x0, h, d], [x1, h, d], [x1, h, -d], [x0, h, -d]];
      for (let s = 0; s < 4; s++) g.tri(q[s], q[(s + 1) % 4], [xm, h + 0.09, 0], mul(W, 0.95 + 0.02 * s));
    } else {
      const c = kind === 'galv' ? K(COL.galv) : K(metal || COL.black, 1.15);
      g.box(x0, 0, -d, x1, h, d, c, 'fbrlt', { ao: 0.85 });
    }
  }
  // Leaves are flat, built in the plane z = 0 between xa and xb; o: {arch, col, maxN, r}.
  const LEAF = {
    bars(g, xa, xb, y0, y1, o) {
      const c = o.col, fw = 0.045, yr = y1 - 0.13;
      g.zq(xa, xa + fw, y0, yr + fw, 0, 0, c); g.zq(xb - fw, xb, y0, yr + fw, 0, 0, c);
      g.zq(xa + fw, xb - fw, y0, y0 + fw, 0, 0, c); g.zq(xa + fw, xb - fw, yr, yr + fw, 0, 0, c);
      spears(g, xa + fw, xb - fw, y0 + fw, y1, clamp(round((xb - xa - 2 * fw) / 0.125), 2, max(2, floor((o.budget - 26) / 2))), 0.04, 0, c, o.arch);
      g.box(xb - fw - 0.1, (y0 + yr) / 2 - 0.06, -0.025, xb - fw, (y0 + yr) / 2 + 0.06, 0.025, mul(c, 1.6), 'fbltd');
    },
    wood(g, xa, xb, y0, y1, o) {
      const n = clamp(round((xb - xa) / 0.17), 3, max(3, floor((o.budget - 18) / 4))), p = (xb - xa) / n, pal = o.paint, top = u => y1 - (o.arch ? o.arch * (1 - sin(PI * u)) : 0);
      for (let i = 0; i < n; i++) {
        const xl = xa + i * p, xr = xl + p, c = pal ? mul(K(pal), 0.86 + o.r() * 0.28) : mul(K(o.r.pick([0x8a5a36, 0x7d5130, 0x96663e, 0x86552f])), 0.9 + o.r() * 0.2);
        g.zp([[xl, y0], [xr, y0], [xr, top((xr - xa) / (xb - xa))], [xl, top((xl - xa) / (xb - xa))]], 0, 0, [mul(c, 0.78), mul(c, 0.78), c, c]);
      }
      const ir = K(COL.black, 1.2);
      g.zq(xa, xb, y0 + 0.2, y0 + 0.26, 0.014, 1, ir); g.zq(xa, xb, y1 - 0.4, y1 - 0.34, 0.014, 1, ir);
      g.zq(xa, xb, y0 + 0.2, y0 + 0.3, -0.014, -1, mul(K(0x6a4a30), 0.8)); g.zq(xa, xb, y1 - 0.44, y1 - 0.34, -0.014, -1, mul(K(0x6a4a30), 0.8));
      g.box(xb - 0.13, y0 + 0.82, 0, xb - 0.05, y0 + 0.98, 0.045, K(0xb9a36a), 'frltd');
    },
    steel(g, xa, xb, y0, y1, o) {
      const c = K(COL.anth), nb = 4, bh = (y1 - y0) / nb, fw = 0.06;
      for (let k = 0; k < nb; k++) g.zq(xa + fw, xb - fw, y0 + k * bh, y0 + (k + 1) * bh, 0, 0, mul(c, 0.8), mul(c, 1.18));
      g.zq(xa, xa + fw, y0, y1, 0.012, 1, mul(c, 0.7)); g.zq(xb - fw, xb, y0, y1, 0.012, 1, mul(c, 0.7));
      g.zq(xa, xa + fw, y0, y1, -0.012, -1, mul(c, 0.7)); g.zq(xb - fw, xb, y0, y1, -0.012, -1, mul(c, 0.7));
      g.box(xb - fw - 0.05, y0 + 0.75, 0, xb - fw - 0.02, y0 + 1.2, 0.05, K(0xc3c7ca), 'frltd');
    },
    slats(g, xa, xb, y0, y1, o) {
      const n = 8, gap = 0.04, sh = (y1 - y0 - gap * (n - 1)) / n, pc = K(COL.black, 1.1), fw = 0.06;
      g.zq(xa, xa + fw, y0 - 0.02, y1 + 0.02, -0.02, 0, pc); g.zq(xb - fw, xb, y0 - 0.02, y1 + 0.02, -0.02, 0, pc);
      for (let k = 0; k < n; k++) { const y = y0 + k * (sh + gap), c = mul(K(WOODS[(k * 3 + vi(hash('s' + k), 5)) % 5]), 0.94 + ((k * 7) % 5) * 0.015); g.zq(xa, xb, y, y + sh, 0.012, 0, mul(c, 0.84), c); }
      g.box(xb - 0.16, y0 + 0.8, 0.012, xb - 0.08, y0 + 0.98, 0.05, K(0x55595e), 'frltd');
    },
    mesh(g, xa, xb, y0, y1, o) {
      const c = K(COL.galv), fw = 0.045, w = xb - xa;
      g.zq(xa, xa + fw, y0, y1, 0, 0, c); g.zq(xb - fw, xb, y0, y1, 0, 0, c); g.zq(xa + fw, xb - fw, y0, y0 + fw, 0, 0, c); g.zq(xa + fw, xb - fw, y1 - fw, y1, 0, 0, c);
      if (w > 1.6) g.zq(xa + fw, xb - fw, (y0 + y1) / 2 - 0.02, (y0 + y1) / 2 + 0.02, 0, 0, c);
      diag(g, xa + fw, xb - fw, y0 + fw, y1 - fw, max(0.55, (w + 1) / max(1, (o.budget - 20) / 4 - 1.5)), 1.0, 0.03, 0, 0, K(0x969ea3));
    },
    picket(g, xa, xb, y0, y1, o) {
      const W = K(COL.white), n = clamp(round((xb - xa) / 0.21), 3, max(3, floor((o.budget - 18) / 4))), p = (xb - xa) / n, top = u => y1 - 0.14 * (o.arch ? (1 - sin(PI * u)) : sin(PI * u) * 0.6);
      for (let i = 0; i < n; i++) {
        const xc = xa + (i + 0.5) * p, xl = xc - p * 0.36, xr = xc + p * 0.36, c = mul(W, 0.93 + o.r() * 0.07);
        g.zp([[xl, y0], [xr, y0], [xr, top((xr - xa) / (xb - xa))], [xl, top((xl - xa) / (xb - xa))]], 0, 0, [mul(c, 0.82), mul(c, 0.82), c, c]);
      }
      g.zq(xa, xb, y0 + 0.14, y0 + 0.23, -0.016, 0, mul(W, 0.9)); g.zq(xa, xb, y1 - 0.42, y1 - 0.33, -0.016, 0, mul(W, 0.9));
      g.box(xb - 0.12, y1 - 0.42, 0, xb - 0.05, y1 - 0.3, 0.04, K(COL.black, 1.4), 'frltd');
    },
    lattice(g, xa, xb, y0, y1, o) {
      const wd = K(COL.woodD), wdd = K(COL.woodDD, 0.9), wl = K(0x5f432e), fw = 0.08;
      g.zq(xa, xb, y0, y1, 0.012, 1, wdd, mul(wdd, 1.2)); g.zq(xa, xb, y0, y1, -0.012, -1, wdd, mul(wdd, 1.2));
      for (let s = -1; s <= 1; s += 2) {
        const z = s * 0.03;
        g.zq(xa, xa + fw, y0, y1, z, s, wl); g.zq(xb - fw, xb, y0, y1, z, s, wl); g.zq(xa + fw, xb - fw, y0, y0 + fw, z, s, wl); g.zq(xa + fw, xb - fw, y1 - fw, y1, z, s, wl);
        diag(g, xa + fw, xb - fw, y0 + fw, y1 - fw, max(0.3, (xb - xa - 2 * fw + 0.9) / max(1, (o.budget - 30) / 4 - 1.5)), 0.9, 0.055, s * 0.024, s, mul(wd, 1.5));
      }
      g.box(xb - 0.2, y0 + 0.85, 0.03, xb - 0.11, y0 + 1.0, 0.07, K(COL.black, 1.3), 'frltd');
    }
  };
  // Opening between the posts: { x0, x1 (clear span), h (leaf height), postW, postD, top (clear height or 0) }.
  function gateInfo(style, kind, width, seed) {
    const S = GS[style] || GS.plaster, car = kind === 'car', W = round(clamp(+width || (car ? 3.4 : 1.1), 0.8, 8) * 100) / 100;
    const pw = POSTW[S.post][car ? 1 : 0], top = car ? 'none' : S.tops[vi(sd(seed), 3)];
    return { x0: pw, x1: W - pw, w: W, h: S.lh, postW: pw, postD: POSTW[S.post][2] * 2, top, clear: top === 'none' ? 0 : 2.0, slide: car && vi(sd(seed), 2) === 0 };
  }
  function buildGate(g, style, kind, W, seed, open) {
    const S = GS[style] || GS.plaster, car = kind === 'car', r = RNG('g:' + style + kind + seed), I = gateInfo(style, kind, W, seed);
    const pw = I.postW, pd = POSTW[S.post][2], top = I.top, metal = S.metal || COL.black, slim = S.post === 'steel' || S.post === 'galv' || S.post === 'white';
    let ph = S.ph;
    if (top === 'roof') ph = 2.08; else if (top === 'portal') ph = 2.16; else if (top === 'arch' && slim) ph = 1.92;
    gatePost(g, 0, pw, S.post, ph, pd, r, metal); gatePost(g, W - pw, W, S.post, ph, pd, r, metal);
    // what spans the pedestrian gate
    if (top === 'arch') {
      const c = S.post === 'white' ? K(COL.white) : S.post === 'plaster' || S.post === 'stone' ? K(metal, 1.1) : K(metal, 1.15);
      const th = S.post === 'white' ? 0.075 : 0.05, xa = pw / 2, xb = W - pw / 2, cx = (xa + xb) / 2, rx = min((xb - xa) / 2, W / 2 - th), ry = slim ? 0.34 : 0.5, n = 6, yb = ph + (slim ? -0.02 : 0.08);
      for (let k = 0; k < n; k++) {
        const a0 = PI - k * PI / n, a1 = PI - (k + 1) * PI / n;
        g.zp([[cx + rx * cos(a0), yb + ry * sin(a0)], [cx + rx * cos(a1), yb + ry * sin(a1)], [cx + (rx + th) * cos(a1), yb + (ry + th) * sin(a1)], [cx + (rx + th) * cos(a0), yb + (ry + th) * sin(a0)]], 0, 0, c);
      }
      if (S.post === 'white') g.zq(xa, xb, ph - 0.12, ph - 0.05, 0, 0, c);
    } else if (top === 'roof') {
      const bw = K(0x6a4a30), yr = ph + 0.36, ye = ph + 0.04, ze = 0.46, tl = K(COL.tile), tld = K(COL.tileD), tll = K(COL.tileL), gb = S.post === 'plaster' ? K(COL.plaster) : K(COL.coping);
      g.box(pw * 0.5, ph - 0.16, -0.08, W - pw * 0.5, ph + 0.04, 0.08, bw, 'fbd', { bot: mul(bw, 0.6) });
      for (let s = -1; s <= 1; s += 2) {
        const zm = s * ze * 0.5, ym = (yr + ye) / 2;
        const A = [0, ye, s * ze], B = [W, ye, s * ze], C = [W, ym, zm], D = [0, ym, zm], E = [W, yr, 0], F = [0, yr, 0];
        if (s > 0) { g.quad(A, B, C, D, [tld, tld, tll, tll]); g.quad(D, C, E, F, [tld, tld, tl, tl]); g.quad(B, A, F, E, mul(bw, 0.55)); }
        else { g.quad(B, A, D, C, [tld, tld, tll, tll]); g.quad(C, D, F, E, [tld, tld, tl, tl]); g.quad(A, B, E, F, mul(bw, 0.55)); }
      }
      g.tri([0, ye, ze], [0, yr, 0], [0, ye, -ze], gb); g.tri([W, ye, -ze], [W, yr, 0], [W, ye, ze], gb);
    } else if (top === 'portal') {
      const c = K(metal, 1.15);
      g.box(0, ph, -0.28, W, ph + 0.07, 0.34, c, 'fbrltd', { top: mul(c, 1.3), bot: mul(c, 0.7) });
      g.zq(pw + 0.1, pw + 0.42, ph - 0.3, ph - 0.06, 0.02, 0, K(0xe9e6dc));
    }
    const y0 = 0.07, y1 = S.lh, o = { r, col: K(metal, 1.1), paint: S.paint ? S.paint[vi(seed, 3)] : 0, arch: 0 }, left = 150 - g.tris;
    if (!car) {
      if (top === 'none' && S.leaf !== 'slats' && S.leaf !== 'steel' && S.leaf !== 'mesh' && S.leaf !== 'lattice') o.arch = r() < 0.6 ? 0.14 : 0;
      const xa = pw + 0.015, xb = W - pw - 0.015; o.budget = left;
      g.push(open ? MX(xa, 0, 0, 0, 80 * PI / 180) : MX(xa, 0, 0)); LEAF[S.leaf](g, 0, xb - xa, y0, y1, o); g.pop();
    } else if (I.slide) {
      // one long leaf running behind the posts on a ground track, with its motor by the right post
      const zs = -(pd + 0.06), xa = pw * 0.35, xb = W - pw * 0.35, lw = xb - xa; o.budget = left - 12;
      g.push(MX(open ? xa + (W - 2 * pw - 0.05) : xa, 0, zs)); LEAF[S.leaf](g, 0, lw, y0, y1, o); g.pop();
      g.yq(0, W, 0.012, zs - 0.035, zs + 0.035, 1, K(0x6d7074));
      g.box(W - pw - 0.34, 0, zs - 0.36, W - pw - 0.06, 0.34, zs - 0.1, K(0x9aa0a4), 'fbrlt', { ao: 0.8, top: K(0xd9b52a) });
    } else {
      const xa = pw + 0.015, xb = W - pw - 0.015, xm = W / 2; o.budget = floor(left / 2);
      g.push(open ? MX(xa, 0, 0, 0, 86 * PI / 180) : MX(xa, 0, 0)); LEAF[S.leaf](g, 0, xm - 0.012 - xa, y0, y1, o); g.pop();
      g.push(open ? MX(xb, 0, 0, 0, -86 * PI / 180) : MX(xb, 0, 0)); g.push(new T.Matrix4().makeScale(-1, 1, 1)); LEAF[S.leaf](g, 0, xb - xm - 0.012, y0, y1, o); g.pop(); g.pop();
    }
  }
  function gate(style, kind, width, seed) {
    if (!GS[style]) style = 'plaster'; kind = kind === 'car' ? 'car' : 'ped'; seed = sd(seed);
    const W = gateInfo(style, kind, width, seed).w;
    return memo('gate', [style, kind, W, seed], g => buildGate(g, style, kind, W, seed, false));
  }
  // Same gate, leaf swung about 80 degrees into the yard (-Z) or, for a sliding car gate, slid away behind the
  // fence on the +X side. Posts, lintel, track and motor stay where they are.
  function gateOpen(style, kind, width, seed) {
    if (!GS[style]) style = 'plaster'; kind = kind === 'car' ? 'car' : 'ped'; seed = sd(seed);
    const W = gateInfo(style, kind, width, seed).w;
    return memo('gateOpen', [style, kind, W, seed], g => buildGate(g, style, kind, W, seed, true));
  }

  // ================================================================== house parts (wall mounted: back at z = 0, face +Z)
  const glassQ = (g, xa, xb, ya, yb, z) => g.zp([[xa, ya], [xb, ya], [xb, yb], [xa, yb]], z, 1, [K(COL.glassB), K(COL.glassC), K(COL.glassB), K(COL.glassA)]);
  const isOdd4 = seed => { const s = Number(seed); return Number.isFinite(s) ? (floor(s / 4) & 1) === 1 : ((hash(seed) >> 5) & 1) === 1; };

  // Front door with frame and step. seed % 4: wood, white panelled, grey steel, dark planks; seeds 4..7 add a glass strip.
  function door(seed) {
    seed = sd(seed);
    return memo('door', [seed], g => {
      const v = vi(seed, 4), glass = isOdd4(seed), y0 = 0.08, y1 = 2.15, fw = 0.07, lx = 0.43, ly = y1 - fw, z = 0.035;
      const fc = K(v >= 2 ? 0x3c4046 : 0xefece4), stp = K(0xd2c9b4);
      g.box(-0.64, 0, 0, 0.64, y0, 0.15, stp, 'frlt', { ao: 0.82, top: mul(stp, 1.05) });
      g.box(-0.5, y0, 0, -lx, ly, 0.07, fc, 'frl'); g.box(lx, y0, 0, 0.5, ly, 0.07, fc, 'frl'); g.box(-0.5, ly, 0, 0.5, y1, 0.07, fc, 'frltd', { bot: mul(fc, 0.7) });
      if (v === 0) {
        const c = K(0x8f5f3a), n = 5, bh = (ly - y0) / n;
        for (let k = 0; k < n; k++) g.zq(-lx, lx, y0 + k * bh, y0 + (k + 1) * bh, z, 1, mul(c, 0.72 + (k % 2) * 0.06), mul(c, 1.1));
        g.box(0.27, 0.85, z, 0.31, 1.45, 0.1, K(0xc9cdd0), 'frltd');
      } else if (v === 1) {
        const c = K(0xf3f1ea);
        g.zq(-lx, lx, y0, ly, z, 1, mul(c, 0.9), c);
        g.zq(-0.31, 0.31, 0.32, 1.0, z + 0.012, 1, mul(c, 0.97), mul(c, 0.72)); g.zq(-0.31, 0.31, 1.14, 1.92, z + 0.012, 1, mul(c, 0.97), mul(c, 0.72));
        g.box(0.33, 1.02, z, 0.39, 1.1, 0.1, K(0xc8a856), 'frltd');
      } else if (v === 2) {
        const c = K(0x6d757d);
        g.zq(-lx, lx, y0, ly, z, 1, mul(c, 0.8), mul(c, 1.08));
        for (const y of [0.62, 1.12, 1.62]) g.zq(-lx, lx, y, y + 0.03, z + 0.012, 1, mul(c, 0.5));
        g.box(0.26, 0.8, z, 0.3, 1.5, 0.1, K(0xd0d4d7), 'frltd');
      } else {
        const c = K(0x4d3a2c), n = 4, bw = 2 * lx / n;
        for (let k = 0; k < n; k++) g.zq(-lx + k * bw, -lx + (k + 1) * bw, y0, ly, z, 1, mul(c, 0.75 + (k % 2) * 0.12), mul(c, 1.0 + (k % 2) * 0.12));
        g.box(0.31, 1.0, z, 0.38, 1.08, 0.1, K(0x9a9da0), 'frltd');
      }
      if (glass) { g.zq(-0.33, -0.13, 0.5, 1.9, z + 0.018, 1, K(0x1a1c1e)); glassQ(g, -0.31, -0.15, 0.52, 1.88, z + 0.03); }
      else if (v === 1) { g.zq(-0.16, 0.16, 1.6, 1.84, z + 0.024, 1, K(COL.glassB), K(COL.glassA)); }
    });
  }

  // Window, origin at its centre. seed % 4: plain sliding window, roller shutter half down, shutter closed
  // (the white shutters of the reference photo), security bars.
  function win(w, h, seed) {
    w = round(clamp(+w || 1.2, 0.4, 4) * 100) / 100; h = round(clamp(+h || 1.1, 0.4, 2.6) * 100) / 100; seed = sd(seed);
    return memo('window', [w, h, seed], g => {
      const v = vi(seed, 4), r = RNG('w' + seed), x0 = -w / 2, x1 = w / 2, y0 = -h / 2, y1 = h / 2, fw = 0.05, fz = 0.055, W = K(COL.white), sill = K(0xdcd6c6);
      glassQ(g, x0 + fw, x1 - fw, y0 + fw, y1 - fw, 0.02);
      g.box(x0, y0, 0, x0 + fw, y1, fz, W, 'frl'); g.box(x1 - fw, y0, 0, x1, y1, fz, W, 'frl');
      g.box(x0 + fw, y1 - fw, 0, x1 - fw, y1, fz, W, 'fd', { bot: mul(W, 0.7) }); g.box(x0 + fw, y0, 0, x1 - fw, y0 + fw, fz, W, 'ft');
      g.yq(x0, x1, y1, 0, fz, 1, W);
      if (w >= 0.9) g.zq(-0.028, 0.028, y0 + fw, y1 - fw, 0.045, 1, W);
      if (h >= 1.7) g.zq(x0 + fw, x1 - fw, y0 + h * 0.32, y0 + h * 0.32 + 0.045, 0.045, 1, W);
      g.box(x0 - 0.06, y0 - 0.055, 0, x1 + 0.06, y0, 0.115, sill, 'frltd', { top: mul(sill, 1.06) });
      if (v === 1 || v === 2) {
        const sw = K(0xf1f0eb), cover = v === 1 ? r.r(0.35, 0.55) : r.r(0.86, 1), ya = y1 - fw - (h - 2 * fw) * cover, nb = clamp(round((y1 - fw - ya) / 0.13), 2, v === 1 ? 5 : 8), bh = (y1 - fw - ya) / nb;
        g.box(x0 - 0.03, y1, 0, x1 + 0.03, y1 + 0.2, 0.115, sw, 'frltd', { ao: 0.9, top: mul(sw, 1.04) });
        for (let k = 0; k < nb; k++) g.zq(x0 + fw * 0.6, x1 - fw * 0.6, ya + k * bh, ya + (k + 1) * bh, 0.048, 1, mul(sw, 0.78), mul(sw, 1.02));
        g.zq(x0 + fw * 0.6, x1 - fw * 0.6, ya - 0.035, ya, 0.05, 1, mul(sw, 0.7));
      } else if (v === 3) {
        const bc = r() < 0.5 ? K(COL.white, 0.95) : K(COL.black, 1.2), nv = clamp(round(w / 0.17), 3, 12), p = w / nv, z = 0.115;
        for (let k = 0; k < nv; k++) { const x = x0 + (k + 0.5) * p; g.zq(x - 0.012, x + 0.012, y0 + 0.02, y1 - 0.02, z, 1, bc); }
        for (const y of [y0 + 0.05, 0, y1 - 0.08]) g.zq(x0 - 0.02, x1 + 0.02, y, y + 0.03, z, 1, bc);
        g.xq(x0 - 0.02, 0, z, y1 - 0.08, y1 - 0.05, -1, bc); g.xq(x1 + 0.02, 0, z, y1 - 0.08, y1 - 0.05, 1, bc);
      }
    });
  }

  // Garage door 2.2 m high. seed % 4: white, anthracite, wood look, white with a row of small windows.
  function garageDoor(w, seed) {
    w = round(clamp(+w || 2.6, 1.8, 6) * 100) / 100; seed = sd(seed);
    return memo('garageDoor', [w, seed], g => {
      const v = vi(seed, 4), H = 2.2, fw = 0.08, x0 = -w / 2, x1 = w / 2, c = K([0xf1efe8, 0x50565d, 0xa5784c, 0xf1efe8][v]), fc = K(v === 1 ? 0x3c4046 : 0xe9e6dc), n = 5, bh = (H - fw) / n;
      g.box(x0, 0, 0, x0 + fw, H, 0.08, fc, 'frl'); g.box(x1 - fw, 0, 0, x1, H, 0.08, fc, 'frl'); g.box(x0 + fw, H - fw, 0, x1 - fw, H, 0.08, fc, 'fd', { bot: mul(fc, 0.7) }); g.yq(x0, x1, H, 0, 0.08, 1, fc);
      for (let k = 0; k < n; k++) g.zq(x0 + fw, x1 - fw, k * bh, (k + 1) * bh, 0.035, 1, mul(c, 0.74), mul(c, 1.05));
      if (v === 3) { const m = max(2, round(w / 0.7)), p = (w - 2 * fw) / m; for (let k = 0; k < m; k++) glassQ(g, x0 + fw + k * p + 0.09, x0 + fw + (k + 1) * p - 0.09, 3 * bh + 0.09, 4 * bh - 0.09, 0.047); }
      g.box(-0.09, 0.62, 0.035, 0.09, 0.66, 0.07, K(0x6f7377), 'frltd');
    });
  }

  // Balcony: slab projecting 1.2 m plus railing. Origin at the wall, floor level. seed % 4: glass-look panels,
  // white bars, rounded front with white bars on a stone-clad base (reference photo), plastered parapet with a rail.
  function balcony(w, seed) {
    w = round(clamp(+w || 3, 1.2, 8) * 100) / 100; seed = sd(seed);
    return memo('balcony', [w, seed], g => {
      const v = vi(seed, 4), r = RNG('b' + seed), D = 1.2, x0 = -w / 2, x1 = w / 2, rh = 1.05, P = K(COL.plaster), fl = K(0xc9bfab);
      if (v !== 2) g.box(x0, -0.16, 0, x1, 0, D, P, 'frltd', { top: fl, bot: mul(P, 0.55) });
      if (v === 0) {
        const st = K(0xb9bfc4), ga = K(0x86b4bf), gb = K(0xc9e3e6), nf = max(1, ceil(w / 1.5)), z = D - 0.03;
        for (let i = 0; i <= nf; i++) { const x = clamp(x0 + w * i / nf, x0 + 0.03, x1 - 0.03); g.rod([x, 0, z], [x, rh - 0.04, z], 0.022, 4, st); }
        for (let i = 0; i < nf; i++) { const k = 0.9 + r() * 0.2; g.zq(x0 + w * i / nf + 0.04, x0 + w * (i + 1) / nf - 0.04, 0.07, rh - 0.09, z, 0, mul(ga, k), mul(gb, k)); }
        g.xq(x0 + 0.03, 0.03, z - 0.04, 0.07, rh - 0.09, 0, ga, gb); g.xq(x1 - 0.03, 0.03, z - 0.04, 0.07, rh - 0.09, 0, ga, gb);
        g.box(x0, rh - 0.04, D - 0.06, x1, rh, D, st, 'fbtd'); g.box(x0, rh - 0.04, 0, x0 + 0.06, rh, D - 0.06, st, 'rltd'); g.box(x1 - 0.06, rh - 0.04, 0, x1, rh, D - 0.06, st, 'rltd');
      } else if (v === 1) {
        const c = K(COL.white), z = D - 0.03, per = w + 2 * D, n = min(33, round(per / 0.13)), nf = round(n * w / per), ns = floor((n - nf) / 2);
        g.box(x0, rh - 0.04, D - 0.06, x1, rh, D, c, 'fbtd'); g.box(x0, rh - 0.04, 0, x0 + 0.06, rh, D - 0.06, c, 'rltd'); g.box(x1 - 0.06, rh - 0.04, 0, x1, rh, D - 0.06, c, 'rltd');
        g.zq(x0, x1, 0.08, 0.115, z, 0, c); g.xq(x0 + 0.03, 0, D, 0.08, 0.115, 0, c); g.xq(x1 - 0.03, 0, D, 0.08, 0.115, 0, c);
        g.rod([x0 + 0.03, 0, z], [x0 + 0.03, rh - 0.04, z], 0.024, 4, c); g.rod([x1 - 0.03, 0, z], [x1 - 0.03, rh - 0.04, z], 0.024, 4, c);
        for (let i = 0; i < nf; i++) { const x = x0 + (i + 0.5) * w / nf; g.zq(x - 0.011, x + 0.011, 0.115, rh - 0.04, z, 0, c); }
        for (let i = 0; i < ns; i++) { const zz = (i + 0.5) * (D - 0.06) / ns; g.xq(x0 + 0.03, zz - 0.011, zz + 0.011, 0.115, rh - 0.04, 0, c); g.xq(x1 - 0.03, zz - 0.011, zz + 0.011, 0.115, rh - 0.04, 0, c); }
      } else if (v === 2) {
        const N = 6, pts = [], c = K(COL.white), bh = 0.5;
        for (let k = 0; k <= N; k++) { const a = PI * k / N; pts.push([-w / 2 * cos(a), D * sin(a)]); }
        for (let k = 1; k < N; k++) { g.tri([pts[0][0], 0, pts[0][1]], [pts[k][0], 0, pts[k][1]], [pts[k + 1][0], 0, pts[k + 1][1]], fl); g.tri([pts[0][0], -bh, pts[0][1]], [pts[k + 1][0], -bh, pts[k + 1][1]], [pts[k][0], -bh, pts[k][1]], K(COL.plaster, 0.5)); }
        for (let k = 0; k < N; k++) {
          const a = pts[k], b = pts[k + 1];
          for (let j = 0; j < 2; j++) { const ya = -bh + j * bh / 2, yb = ya + bh / 2, s = stoneCol(r, RUBBLE); g.quad([a[0], ya, a[1]], [b[0], ya, b[1]], [b[0], yb, b[1]], [a[0], yb, a[1]], [mul(s, 0.8), mul(s, 0.8), s, s]); }
          const ia = [a[0] * 0.97, rh - 0.02, a[1] * 0.97], ib = [b[0] * 0.97, rh - 0.02, b[1] * 0.97];
          g.rod(ia, ib, 0.022, 4, c);
          const tx = b[0] - a[0], tz = b[1] - a[1], tl = hypot(tx, tz), ux = tx / tl * 0.011, uz = tz / tl * 0.011;
          for (let m = 0; m < 4; m++) { const t = (m + 0.5) / 4, qx = lerp(ia[0], ib[0], t), qz = lerp(ia[2], ib[2], t); g.quad2([qx - ux, 0, qz - uz], [qx + ux, 0, qz + uz], [qx + ux, rh - 0.02, qz + uz], [qx - ux, rh - 0.02, qz - uz], c); }
        }
      } else {
        const st = K(COL.coping), bk = K(COL.black, 1.2), ph = 0.72, t = 0.12;
        g.box(x0, 0, D - t, x1, ph, D, P, 'fb', { ao: 0.85 }); g.box(x0, 0, 0, x0 + t, ph, D, P, 'rl', { ao: 0.85 }); g.box(x1 - t, 0, 0, x1, ph, D, P, 'rl', { ao: 0.85 });
        g.box(x0 - 0.02, ph, D - t - 0.02, x1 + 0.02, ph + 0.05, D + 0.02, st, 'fbt'); g.box(x0 - 0.02, ph, 0, x0 + t + 0.02, ph + 0.05, D - t - 0.02, st, 'rlt'); g.box(x1 - t - 0.02, ph, 0, x1 + 0.02, ph + 0.05, D - t - 0.02, st, 'rlt');
        g.zq(x0 + 0.03, x1 - 0.03, rh - 0.035, rh, D - t / 2, 0, bk); g.xq(x0 + t / 2, 0, D - t / 2, rh - 0.035, rh, 0, bk); g.xq(x1 - t / 2, 0, D - t / 2, rh - 0.035, rh, 0, bk);
        const np = max(2, round(w / 1.3));
        for (let i = 0; i <= np; i++) { const x = lerp(x0 + 0.05, x1 - 0.05, i / np); g.zq(x - 0.015, x + 0.015, ph + 0.05, rh - 0.035, D - t / 2, 0, bk); }
      }
    });
  }

  // Striped fabric awning. Origin: centre of the mounting line on the wall; it slopes down and out (+Z) by 1.25 m.
  function awning(w, seed) {
    w = round(clamp(+w || 2.4, 0.8, 8) * 100) / 100; seed = sd(seed);
    return memo('awning', [w, seed], g => {
      const pal = [[0x2f7a4a, 0xf3efe2], [0xb8342c, 0xf3efe2], [0x2c5f9e, 0xf3efe2], [0xd99a3a, 0xf6ecd0], [0xb9583c, 0xc46a4a], [0x4b5257, 0xe9e6dc]][vi(seed, 6)];
      const n = clamp(round(w / 0.32), 4, 14), p = w / n, D = 1.25, dr = 0.5, x0 = -w / 2, bar = K(0xd9dcde);
      for (let i = 0; i < n; i++) {
        const xa = x0 + i * p, xb = xa + p, c = K(pal[i & 1]), xm = (xa + xb) / 2;
        g.quad([xa, 0, 0.03], [xa, -dr, D], [xb, -dr, D], [xb, 0, 0.03], [mul(c, 1.05), mul(c, 0.92), mul(c, 0.92), mul(c, 1.05)]);
        g.quad([xb, 0, 0.03], [xb, -dr, D], [xa, -dr, D], [xa, 0, 0.03], mul(c, 0.55));
        g.zq(xa, xb, -dr - 0.13, -dr, D, 0, mul(c, 0.9)); g.zp([[xa, -dr - 0.13], [xb, -dr - 0.13], [xm, -dr - 0.21]], D, 0, mul(c, 0.9));
      }
      g.rod([x0, -dr, D - 0.02], [-x0, -dr, D - 0.02], 0.022, 3, bar);
      for (const s of [-1, 1]) g.rod([s * (w / 2 - 0.06), -0.62, 0.02], [s * (w / 2 - 0.06), -dr - 0.02, D - 0.04], 0.018, 3, bar);
    });
  }

  // Wooden pergola, origin at the centre of its footprint. seed % 4: natural, dark stain, white, natural with a reed mat.
  function pergola(w, d, h, seed) {
    w = round(clamp(+w || 4, 1.5, 9) * 100) / 100; d = round(clamp(+d || 3, 1.5, 7) * 100) / 100; h = round(clamp(+h || 2.4, 2, 3.4) * 100) / 100; seed = sd(seed);
    return memo('pergola', [w, d, h, seed], g => {
      const v = vi(seed, 4), c = K([0x9e7148, 0x5b3e2b, 0xf0eee8, 0xa87a4e][v]), cd = mul(c, 0.8), x = w / 2 - 0.12, z = d / 2 - 0.12, n = clamp(round(w / 0.55), 4, 11);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.rod([sx * x, 0, sz * z], [sx * x, h - 0.2, sz * z], 0.06, 4, [cd, c]);
      for (const sz of [-1, 1]) g.box(-w / 2 - 0.12, h - 0.2, sz * z - 0.045, w / 2 + 0.12, h - 0.02, sz * z + 0.045, c, 'fbtdrl', { bot: mul(c, 0.6) });
      for (let i = 0; i < n; i++) { const xr = lerp(-w / 2 + 0.05, w / 2 - 0.05, i / (n - 1)); g.box(xr - 0.03, h - 0.02, -d / 2 - 0.28, xr + 0.03, h + 0.11, d / 2 + 0.28, mul(c, 0.94 + (i % 3) * 0.04), 'rltdf', { bot: mul(c, 0.6) }); }
      if (v === 3) { const rc = K(0xd8c48e); g.yq(-w / 2, w / 2, h + 0.125, -d / 2 - 0.15, d / 2 + 0.15, 1, [mul(rc, 0.9), rc, mul(rc, 0.9), rc]); g.yq(-w / 2, w / 2, h + 0.115, -d / 2 - 0.15, d / 2 + 0.15, -1, mul(rc, 0.6)); }
    });
  }

  // Car shelter: white tensile fabric over an arched steel frame on four posts. Origin at the centre of the
  // footprint, w along X (the long side, default 5.2), d along Z (the arched span, default 3).
  function carport(w, d, seed) {
    w = round(clamp(+w || 5.2, 3, 8) * 100) / 100; d = round(clamp(+d || 3, 2.4, 6.5) * 100) / 100; seed = sd(seed);
    return memo('carport', [w, d, seed], g => {
      const v = vi(seed, 4), fab = K([0xf4f2ec, 0xece2cc, 0xe4e6e6, 0xf4f2ec][v]), st = K(v === 3 ? 0x4a4f55 : 0xdfe2e4), he = 2.0, hr = 2.42, N = 6, x = w / 2, z = d / 2;
      const prof = []; for (let k = 0; k <= N; k++) { const a = PI * k / N; prof.push([-z * cos(a) * 1.04, he + (hr - he) * sin(a)]); }
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.rod([sx * (x - 0.05), 0, sz * (z - 0.05)], [sx * (x - 0.05), he, sz * (z - 0.05)], 0.04, 4, [mul(st, 0.85), st]);
      for (const sz of [-1, 1]) g.rod([-x, he - 0.02, sz * (z - 0.05)], [x, he - 0.02, sz * (z - 0.05)], 0.035, 4, st);
      for (let k = 0; k < N; k++) {
        const a = prof[k], b = prof[k + 1], sh = 0.7 + 0.1 * sin(PI * (k + 0.5) / N), c = mul(fab, sh * (k & 1 ? 0.92 : 1));
        g.quad([-x - 0.12, a[1] + 0.03, a[0]], [-x - 0.12, b[1] + 0.03, b[0]], [x + 0.12, b[1] + 0.03, b[0]], [x + 0.12, a[1] + 0.03, a[0]], c);
        g.quad([x + 0.12, a[1] + 0.02, a[0]], [x + 0.12, b[1] + 0.02, b[0]], [-x - 0.12, b[1] + 0.02, b[0]], [-x - 0.12, a[1] + 0.02, a[0]], mul(fab, 0.5));
        for (const xx of [-x + 0.02, x - 0.02]) g.quad2([xx, a[1] - 0.05, a[0]], [xx, b[1] - 0.05, b[0]], [xx, b[1] + 0.02, b[0]], [xx, a[1] + 0.02, a[0]], st);
      }
    });
  }

  // ================================================================== roof items (origin = where they sit)
  // Israeli "dud shemesh": white tank on an angle-iron frame behind a tilted collector. seed % 3: two collectors,
  // one collector, two collectors with the tank standing upright.
  function solarHeater(seed) {
    seed = sd(seed);
    return memo('solarHeater', [seed], g => {
      const v = vi(seed, 3), wP = v === 1 ? 1.05 : 1.9, al = K(0xb4babf), fr = K(0x8b9196), wt = K(0xf4f4f0), ga = K(0x35506e), gb = K(0x16222f), gc = K(0x5f86a6);
      const zb = -0.18, yt = 0.86, zf = 0.55, yf = 0.12, sl = hypot(zf - zb, yt - yf), ang = Math.atan2(yt - yf, zf - zb);
      g.push(MX(0, yf, zf, ang, 0, 0));                           // panel frame: local -Z runs up the slope
      g.box(-wP / 2, -0.04, -sl, wP / 2, 0.04, 0, al, 'fbrlt', { top: mul(al, 0.9) });
      const np = v === 1 ? 1 : 2, pw = wP / np;
      for (let i = 0; i < np; i++) { const xa = -wP / 2 + i * pw + 0.04, xb = xa + pw - 0.08; g.quad([xa, 0.046, -0.04], [xb, 0.046, -0.04], [xb, 0.046, -sl + 0.04], [xa, 0.046, -sl + 0.04], [gb, gb, ga, gc]); }
      g.pop();
      for (const sx of [-1, 1]) {
        const x = sx * (wP / 2 - 0.08);
        g.zq(x - 0.02, x + 0.02, 0, yt + 0.05, zb - 0.16, 0, fr); g.xq(x, zb - 0.16, zf, 0.02, 0.06, 0, fr);
        g.quad2([x, 0.06, zf - 0.05], [x, yt - 0.02, zb - 0.14], [x, yt + 0.04, zb - 0.14], [x, 0.12, zf - 0.05], fr);
      }
      if (v === 2) { g.push(MX(wP / 2 - 0.42, 0.05, zb - 0.42)); g.lathe([[0.27, 0, mul(wt, 0.85)], [0.27, 1.2, wt], [0.2, 1.3, wt]], { n: 8, smooth: true, top: wt }); g.pop(); }
      else { g.push(MX(-0.62, yt + 0.33, zb - 0.2, 0, 0, -PI / 2)); g.lathe([[0.2, 0, mul(wt, 0.9)], [0.26, 0.05, wt], [0.26, 1.19, wt], [0.2, 1.24, mul(wt, 0.9)]], { n: 8, smooth: true, top: mul(wt, 0.9), bot: mul(wt, 0.9) }); g.pop(); }
      g.rod([wP / 2 - 0.2, yt, zb], [wP / 2 - 0.2, yt + (v === 2 ? 0.2 : 0.3), zb - 0.2], 0.022, 3, K(0x9b6a4a));
    });
  }
  // Flat collector panel lying in the XZ plane (rotate it onto the roof slope), as on the roof in the photo.
  function solarPanel(seed) {
    seed = sd(seed);
    return memo('solarPanel', [seed], g => {
      const v = vi(seed, 2), wP = v ? 2.0 : 1.0, L = 2.0, al = K(0xc4c9cd);
      g.box(-wP / 2, 0, -L / 2, wP / 2, 0.08, L / 2, al, 'fbrlt');
      for (let i = 0; i < (v ? 2 : 1); i++) { const xa = -wP / 2 + i * 1.0 + 0.045, xb = xa + 0.91; g.quad([xa, 0.086, L / 2 - 0.045], [xb, 0.086, L / 2 - 0.045], [xb, 0.086, -L / 2 + 0.045], [xa, 0.086, -L / 2 + 0.045], [K(0x8fb2cc), K(0x35506e), K(0x9fc0d8), K(0xc9dde9)]); }
    });
  }
  // seed % 3: white plastered stack with a tiled cap, brick stack with a concrete cap, steel flue with a hat.
  function chimney(seed) {
    seed = sd(seed);
    return memo('chimney', [seed], g => {
      const v = vi(seed, 3);
      if (v === 2) {
        const st = K(0x8c9297);
        g.lathe([[0.11, 0, mul(st, 0.8)], [0.11, 1.0, st]], { n: 6, smooth: true }); g.lathe([[0.2, 1.08, mul(st, 0.8)], [0.02, 1.22, st]], { n: 6, smooth: true, bot: mul(st, 0.6) });
        g.lathe([[0.17, 0, K(0x6d7276)], [0.13, 0.1, K(0x6d7276)]], { n: 6 });
      } else {
        const c = K(v === 0 ? COL.plaster : 0xa8523a), cap = K(v === 0 ? COL.tile : 0xbdb8ac), s = 0.26, h = 1.05;
        g.box(-s, 0, -s, s, h, s, c, 'fbrl', { ao: 0.8 });
        if (v === 1) for (const y of [0.3, 0.62]) { g.zq(-s, s, y, y + 0.025, s + 0.004, 1, mul(c, 0.7)); g.zq(-s, s, y, y + 0.025, -s - 0.004, -1, mul(c, 0.7)); }
        g.box(-s - 0.05, h, -s - 0.05, s + 0.05, h + 0.07, s + 0.05, K(0xd5cfc0), 'fbrltd');
        if (v === 0) { const q = [[-s - 0.04, h + 0.22, s + 0.04], [s + 0.04, h + 0.22, s + 0.04], [s + 0.04, h + 0.22, -s - 0.04], [-s - 0.04, h + 0.22, -s - 0.04]]; for (let k = 0; k < 4; k++) { g.tri(q[k], q[(k + 1) % 4], [0, h + 0.4, 0], mul(cap, 0.9 + 0.06 * k)); } g.box(-s + 0.04, h + 0.07, -s + 0.04, s - 0.04, h + 0.22, s - 0.04, K(0x2a2622), 'fbrl'); g.quad(q[0], q[3], q[2], q[1], mul(cap, 0.5)); }
        else { g.box(-0.13, h + 0.07, -0.13, 0.13, h + 0.3, 0.13, K(0xb9583c), 'fbrl'); g.yq(-0.13, 0.13, h + 0.3, -0.13, 0.13, 1, K(0x241f1c)); }
      }
    });
  }
  function satDish() {
    return memo('satDish', [], g => {
      const gr = K(0xc4c8ca), dk = K(0x8f9498), R = 0.36, n = 8;
      g.rod([0, 0, 0], [0, 0.5, 0], 0.02, 3, dk); g.rod([0, 0.5, 0], [0, 0.56, 0.1], 0.02, 3, dk);
      g.push(MX(0, 0.62, 0.14, -0.9, 0.5, 0));                     // dish axis: local +Z, tilted up and turned aside
      for (let k = 0; k < n; k++) {
        const a0 = k * TAU / n, a1 = (k + 1) * TAU / n, A = [R * cos(a0), R * sin(a0) * 1.08, 0.07], B = [R * cos(a1), R * sin(a1) * 1.08, 0.07];
        g.tri([0, 0, 0], A, B, [mul(gr, 0.8), gr, gr]); g.tri([0, 0, -0.012], B, A, mul(dk, 0.9));
      }
      g.rod([0, -R * 0.95, 0.06], [0, -0.05, 0.4], 0.012, 3, dk); g.box(-0.03, -0.09, 0.38, 0.03, -0.01, 0.46, K(0x4a4e52), 'fbrltd');
      g.pop();
    });
  }
  // Outdoor air-conditioner unit, back against the wall (z = 0), bottom at y = 0, 0.8 x 0.3 x 0.6.
  function ac() {
    return memo('ac', [], g => {
      const c = K(0xe9e8e2), dk = K(0x3f4448), z = 0.3;
      g.box(-0.4, 0.04, 0, 0.4, 0.6, z, c, 'frltd', { ao: 0.85, top: mul(c, 1.04) });
      for (const x of [-0.3, 0.3]) g.box(x - 0.025, 0, 0, x + 0.025, 0.04, z + 0.03, K(0x8f9498), 'frlt');
      const cx = -0.1, cy = 0.32, R = 0.23, n = 8;
      for (let k = 0; k < n; k++) { const a0 = k * TAU / n, a1 = (k + 1) * TAU / n; g.tri([cx, cy, z + 0.008], [cx + R * cos(a0), cy + R * sin(a0), z + 0.008], [cx + R * cos(a1), cy + R * sin(a1), z + 0.008], [mul(dk, 1.7), mul(dk, 0.8), mul(dk, 0.8)]); }
      g.zq(0.2, 0.36, 0.1, 0.54, z + 0.008, 1, mul(c, 0.7), mul(c, 0.86));
      g.rod([0.4, 0.2, 0.1], [0.47, 0.2, 0.1], 0.02, 3, K(0xd9d6cc)); g.rod([0.47, 0.2, 0.1], [0.47, 0.2, 0], 0.02, 3, K(0xd9d6cc));
    });
  }
  // Skylight lying in the XZ plane (rotate it onto the roof slope): 0.78 x 1.18 m.
  function roofWindow() {
    return memo('roofWindow', [], g => {
      const f = K(0x5d5650);
      g.box(-0.39, 0, -0.59, 0.39, 0.07, 0.59, f, 'fbrlt');
      g.quad([-0.32, 0.076, 0.52], [0.32, 0.076, 0.52], [0.32, 0.076, -0.52], [-0.32, 0.076, -0.52], [K(0x6f93ad), K(0x2b3f52), K(0x86a9c2), K(0xb9d2e2)]);
      g.box(-0.45, 0, 0.59, 0.45, 0.025, 0.72, K(0x77716a), 'frlt');
    });
  }
  // Rain downpipe on a wall, origin at the wall foot. seed % 3: terracotta (as in the photo), white, grey.
  function downpipe(h, seed) {
    h = round(clamp(+h || 5.6, 1.5, 12) * 10) / 10; seed = sd(seed);
    return memo('downpipe', [h, seed], g => {
      const c = K([0xa8523f, 0xeeece6, 0x8d9499][vi(seed, 3)]), z = 0.07;
      g.rod([0, 0.22, z], [0, h - 0.25, z], 0.04, 4, [mul(c, 0.85), c]);
      g.rod([0, h - 0.25, z], [0, h, z + 0.22], 0.04, 4, c); g.rod([0, 0.22, z], [0, 0.06, z + 0.16], 0.04, 4, mul(c, 0.85), 2);
      for (const y of [h * 0.3, h * 0.66]) g.box(-0.06, y, 0, 0.06, y + 0.04, z + 0.045, mul(c, 0.8), 'frlt');
    });
  }

  // ================================================================== yard items
  const leafCol = (lo, hi, r, tip) => (d, t) => mix(K(lo), r && tip && r() < 0.25 ? K(tip) : K(hi), clamp(t * 1.15 - 0.1 + (r ? r.j(0.12) : 0), 0, 1));
  const FLOWERS = [0xd8342c, 0xf2c230, 0xf4f1ea, 0xe86aa0, 0x8a5fc4, 0xf08a2c, 0xd94a7a];
  // small flowering clump: a cap of blossom on a green skirt (15 triangles)
  function tuft(g, x, y, z, rr, h, fc, gc, r) {
    const a0 = r() * 3, top = [x + r.j(rr * 0.2), y + h, z + r.j(rr * 0.2)], A = [], B = [], ca = [], cb = [];
    for (let k = 0; k < 5; k++) { const a = a0 + k * TAU / 5, s = 1 + r.j(0.18); A.push([x + cos(a) * rr * s, y + h * r.r(0.5, 0.68), z + sin(a) * rr * s]); B.push([x + cos(a) * rr * 0.78, y, z + sin(a) * rr * 0.78]); ca.push(mul(fc, r.r(0.72, 1))); cb.push(mul(gc, r.r(0.75, 1.1))); }
    for (let k = 0; k < 5; k++) { const j = (k + 1) % 5; g.tri(top, A[j], A[k], [mul(fc, 1.05), ca[j], ca[k]]); g.quad(A[k], A[j], B[j], B[k], [mix(ca[k], cb[k], 0.55), mix(ca[j], cb[j], 0.55), cb[j], cb[k]]); }
  }

  // Letter box on a post with a newspaper tube. seed % 5: dark green, anthracite, red, steel grey, white.
  function mailbox(seed) {
    seed = sd(seed);
    return memo('mailbox', [seed], g => {
      const c = K([0x2f5d3a, 0x3c4046, 0xb5302a, 0xa6abb0, 0xeeece6][vi(seed, 5)]), pc = K(0x4a4e52), y = 1.0;
      g.rod([0, 0, 0], [0, y, 0], 0.03, 4, [mul(pc, 0.8), pc]);
      g.box(-0.17, y, -0.11, 0.17, y + 0.24, 0.11, c, 'fbrld', { ao: 0.85 });
      g.quad([-0.19, y + 0.24, 0.13], [0.19, y + 0.24, 0.13], [0.19, y + 0.33, 0], [-0.19, y + 0.33, 0], mul(c, 1.12)); g.quad([0.19, y + 0.24, -0.13], [-0.19, y + 0.24, -0.13], [-0.19, y + 0.33, 0], [0.19, y + 0.33, 0], mul(c, 1.05));
      g.tri([-0.19, y + 0.24, -0.13], [-0.19, y + 0.24, 0.13], [-0.19, y + 0.33, 0], mul(c, 0.9)); g.tri([0.19, y + 0.24, 0.13], [0.19, y + 0.24, -0.13], [0.19, y + 0.33, 0], mul(c, 0.9));
      g.zq(-0.12, 0.12, y + 0.17, y + 0.195, 0.116, 1, K(0x111214)); g.zq(-0.07, 0.07, y + 0.05, y + 0.11, 0.116, 1, K(0xf0eee6));
      g.push(MX(0, y - 0.07, -0.11, PI / 2, 0, 0)); g.lathe([[0.055, 0, mul(c, 0.8)], [0.055, 0.3, mul(c, 0.95)]], { n: 6, smooth: true }); g.pop();
    });
  }
  // 240 l wheelie bin, lid hinge at the back (-Z). color: 'green', 'orange', 'blue', 'brown'.
  function bin(color) {
    const hex = { green: 0x2f7d3e, orange: 0xe8791e, blue: 0x2a63b4, brown: 0x6f4b32 }[color] || 0x2f7d3e;
    return memo('bin', [color || 'green'], g => {
      const c = K(hex), cd = mul(c, 0.72), y0 = 0.07, y1 = 0.92, a = [0.23, 0.27], b = [0.29, 0.36];
      const lo = [[-a[0], y0, a[1]], [a[0], y0, a[1]], [a[0], y0, -a[1]], [-a[0], y0, -a[1]]], hi = [[-b[0], y1, b[1]], [b[0], y1, b[1]], [b[0], y1, -b[1]], [-b[0], y1, -b[1]]];
      for (let k = 0; k < 4; k++) { const j = (k + 1) % 4; g.quad(lo[k], lo[j], hi[j], hi[k], [cd, cd, c, c]); }
      g.box(-0.31, y1 - 0.07, -0.38, 0.31, y1, 0.38, mul(c, 1.05), 'fbrl');
      g.quad([-0.32, y1, 0.4], [0.32, y1, 0.4], [0.32, y1 + 0.07, -0.36], [-0.32, y1 + 0.07, -0.36], mul(c, 1.16));
      g.zq(-0.32, 0.32, y1, y1 + 0.07, -0.36, -1, mul(c, 0.9)); g.tri([0.32, y1, 0.4], [0.32, y1, -0.36], [0.32, y1 + 0.07, -0.36], mul(c, 0.9)); g.tri([-0.32, y1, 0.4], [-0.32, y1 + 0.07, -0.36], [-0.32, y1, -0.36], mul(c, 0.9));
      g.zq(-0.32, 0.32, y1 - 0.03, y1 + 0.0, 0.4, 1, mul(c, 1.1));
      g.box(-0.24, y1 - 0.02, -0.46, 0.24, y1 + 0.04, -0.4, K(0x1f2022), 'btdrl');
      for (const sx of [-1, 1]) { g.push(MX(sx * 0.27, 0.1, -0.3, 0, 0, sx * PI / 2)); g.lathe([[0.1, -0.03, K(COL.rubber)], [0.1, 0.03, K(COL.rubber)]], { n: 6, top: K(0x3a3b3d), bot: K(0x2a2b2d) }); g.pop(); }
      g.zq(-0.1, 0.1, 0.5, 0.68, lerp(a[1], b[1], 0.62) + 0.012, 1, K(0xf0eee6, 0.92));
    });
  }
  // Low garden bollard light; geometry.userData.head = where the game may put a glow.
  function gardenLight() {
    return memo('gardenLight', [], g => {
      const dk = K(0x34383c), lamp = K(0xfff0c2);
      g.rod([0, 0, 0], [0, 0.42, 0], 0.04, 4, [mul(dk, 0.8), dk]);
      g.rod([0, 0.42, 0], [0, 0.56, 0], 0.045, 4, lamp);
      g.box(-0.07, 0.56, -0.07, 0.07, 0.6, 0.07, dk, 'fbrltd');
      g.ud = { head: { x: 0, y: 0.49, z: 0 } };
    });
  }
  // Dark green post-top lamp, as beside the house in the photo. userData.head = lantern centre.
  function postLamp() {
    return memo('postLamp', [], g => {
      const gn = K(0x2c5745), lamp = K(0xf6efd6);
      g.lathe([[0.075, 0, mul(gn, 0.75)], [0.07, 0.5, gn], [0.042, 0.56, gn], [0.036, 2.95, gn]], { n: 6, smooth: true });
      g.lathe([[0.1, 2.95, mul(lamp, 0.8)], [0.2, 3.3, lamp]], { n: 4, a0: PI / 4, bot: mul(gn, 0.8) });
      g.lathe([[0.25, 3.3, mul(gn, 0.9)], [0.24, 3.36, gn], [0.04, 3.46, gn]], { n: 4, a0: PI / 4, bot: mul(gn, 0.6) });
      g.ud = { head: { x: 0, y: 3.14, z: 0 } };
    });
  }
  // Potted plant. seed % 4: terracotta pot with a round shrub, square concrete planter with flowers,
  // tall dark pot with a spiky plant, glazed blue pot with a small bougainvillea.
  function planter(seed) {
    seed = sd(seed);
    return memo('planter', [seed], g => {
      const v = vi(seed, 4), r = RNG('p' + seed), soil = K(COL.soil);
      if (v === 0 || v === 3) {
        const c = K(v === 0 ? 0xb8623e : 0x2f6c9a);
        g.lathe([[0.17, 0, mul(c, 0.7)], [0.27, 0.36, c], [0.29, 0.42, mul(c, 1.1)]], { n: 8, smooth: true, top: soil });
        if (v === 0) g.ball(0, 0.72, 0, 0.36, 0.34, 0.36, { n: 6, lats: [48, 0, -42], rng: r, jit: 0.07, col: leafCol(0x356a2c, 0x74a544, r, 0x93b955) });
        else { const p = BOUG[vi(seed >> 2, 3)]; g.ico(0, 0.78, 0, 0.42, 0.36, 0.4, { rng: r, jit: 0.22, drop: 1, col: (d, t) => mix(K(0x3f7a34), r() < 0.5 ? K(p[1]) : K(p[0]), clamp(t * 1.5 - 0.15, 0, 1)) }); }
      } else if (v === 1) {
        const c = K(0xc9c5ba), fc = K(r.pick(FLOWERS));
        g.box(-0.42, 0, -0.2, 0.42, 0.4, 0.2, c, 'fbrl', { ao: 0.78 }); g.yq(-0.38, 0.38, 0.37, -0.16, 0.16, 1, soil);
        g.box(-0.42, 0.36, -0.2, 0.42, 0.4, 0.2, mul(c, 1.05), 't');
        for (let i = 0; i < 3; i++) tuft(g, -0.26 + i * 0.26 + r.j(0.03), 0.37, r.j(0.03), 0.16, r.r(0.24, 0.32), fc, K(0x3f7a34), r);
      } else {
        const c = K(0x45494d), bl = K(0x5f8f5a), bd = K(0x3d6a45);
        g.lathe([[0.16, 0, mul(c, 0.75)], [0.25, 0.62, c]], { n: 6, smooth: true, top: soil });
        for (let k = 0; k < 9; k++) { const a = k * TAU / 9 + r.j(0.2), tl = r.r(0.4, 0.62), lean = k < 3 ? 0.12 : r.r(0.3, 0.75), w = 0.055; const tx = cos(a) * tl * lean, tz = sin(a) * tl * lean, px = -sin(a) * w, pz = cos(a) * w; g.tri2([px, 0.6, pz], [-px, 0.6, -pz], [tx, 0.6 + tl * (1 - lean * 0.55), tz], [bd, bd, bl]); }
      }
    });
  }
  // Garden shrubs. kind: 'round' (clipped ball), 'box' (clipped block), 'lavender', 'rose', 'bougain'.
  function bush(kind, seed) {
    seed = sd(seed); if (!/^(round|box|lavender|rose|bougain)$/.test(kind)) kind = 'round';
    return memo('bush', [kind, seed], g => {
      const r = RNG('bush' + kind + seed);
      if (kind === 'round') {
        const R = r.r(0.55, 0.8), ry = R * r.r(0.85, 1.0);
        g.ball(0, ry * 0.86, 0, R, ry, R, { n: 7, lats: [52, 12, -32], rng: r, jit: 0.045, rot: r() * 3, col: leafCol(0x2f5a26, 0x6d9c40, r, 0x8cb54e) });
        g.rod([0, 0, 0], [0, ry * 0.5, 0], 0.045, 3, K(0x5a4632));
      } else if (kind === 'box') {
        hedgeBody(g, -r.r(0.5, 0.7), r.r(0.5, 0.7), 0, r.r(0.65, 0.85), 0.36, 0.3, r, 2, 3);
      } else if (kind === 'lavender') {
        g.ico(0, 0.1, 0, 0.42, 0.3, 0.42, { rng: r, jit: 0.15, drop: 2, col: (d, t) => mix(K(0x5f7a5a), K(0x93a889), t) });
        for (let k = 0; k < 11; k++) { const a = k * TAU / 11 + r.j(0.25), rr = k < 3 ? 0.08 : r.r(0.2, 0.36), h = r.r(0.45, 0.66), bx = cos(a) * rr, bz = sin(a) * rr, w = 0.05; const pc = K(r() < 0.5 ? 0x9a78dc : 0x7d5cc4); g.tri2([bx - sin(a) * w, 0.2, bz + cos(a) * w], [bx + sin(a) * w, 0.2, bz - cos(a) * w], [bx * 1.5, h, bz * 1.5], [mix(K(0x7b8f70), pc, 0.45), mix(K(0x7b8f70), pc, 0.45), pc]); }
      } else if (kind === 'rose') {
        const fc = K([0xc9252b, 0xe8638f, 0xf4efe6, 0xf0c53a][vi(seed, 4)]), col = leafCol(0x2c5226, 0x4f8236, r, 0x6b9a40), L = [50, 10, -35];
        const B = [[-0.14, 0.02, 0.44, 0.52, 0.4], [0.26, -0.05, 0.34, 0.42, 0.33]];
        B.forEach((b, i) => g.ball(b[0], b[3] * 0.574, b[1], b[2], b[3], b[4], { n: 5, lats: L, rng: r, jit: 0.13, rot: i * 1.1 + r(), col }));
        for (let k = 0; k < 8; k++) {
          const b = B[k & 1], a = k * TAU / 8 + r.j(0.3), el = r.r(0.1, 1.15), d = [cos(a) * cos(el), sin(el), sin(a) * cos(el)], cx = b[0] + d[0] * b[2] * 0.95, cy = b[3] * 0.574 + d[1] * b[3] * 0.95, cz = b[1] + d[2] * b[4] * 0.95, s = 0.075;
          const u = nrm(cross([0, 1, 0.01], d)), w = cross(d, u), tip = [cx + d[0] * s, cy + d[1] * s, cz + d[2] * s];
          const p = [0, 1, 2].map(i => { const an = i * TAU / 3; return [cx + (u[0] * cos(an) + w[0] * sin(an)) * s, cy + (u[1] * cos(an) + w[1] * sin(an)) * s, cz + (u[2] * cos(an) + w[2] * sin(an)) * s]; });
          for (let i = 0; i < 3; i++) g.tri(p[i], p[(i + 1) % 3], tip, [mul(fc, 0.8), mul(fc, 0.8), fc]);
        }
      } else {
        const p = BOUG[vi(seed, 3)], col = (d, t) => mix(K(0x3a7030), r() < 0.55 ? K(p[1]) : K(p[0]), clamp(t * 1.7 - 0.3 + r.j(0.15), 0, 1)), L = [50, 10, -35];
        [[0, 0, 0.78, 0.95, 0.64], [0.62, 0.12, 0.5, 0.66, 0.46], [-0.58, -0.08, 0.46, 0.56, 0.42]].forEach((b, i) => g.ball(b[0], b[3] * 0.574, b[1], b[2], b[3], b[4], { n: 6, lats: L, rng: r, jit: 0.14, rot: i * 0.9 + r(), col }));
      }
    });
  }
  // Flower bed from x = 0 to len, 0.7 m wide, centred on z: a kerbed soil strip with two rows of flowering tufts.
  function flowerBed(len, seed) {
    len = round(clamp(+len || 3, 0.6, 12) * 100) / 100; seed = sd(seed);
    return memo('flowerBed', [len, seed], g => {
      const r = RNG('fb' + seed), soil = K(COL.soil), kb = K(0xd5ccb6), W = 0.35, n = clamp(round(len / 0.36), 2, 12), c0 = r.i(7), cols = [FLOWERS[c0], FLOWERS[(c0 + 2) % 7], FLOWERS[(c0 + 4) % 7]];
      g.box(0, 0, -W, len, 0.09, W, kb, 'fbrl', { ao: 0.8 }); g.yq(0, len, 0.09, -W, W, 1, mul(kb, 1.05));
      g.quad([0.07, 0.095, W - 0.07], [len - 0.07, 0.095, W - 0.07], [len - 0.07, 0.13, 0], [0.07, 0.13, 0], [mul(soil, 0.85), mul(soil, 0.85), soil, soil]);
      g.quad([0.07, 0.13, 0], [len - 0.07, 0.13, 0], [len - 0.07, 0.095, -W + 0.07], [0.07, 0.095, -W + 0.07], [soil, soil, mul(soil, 0.85), mul(soil, 0.85)]);
      for (let i = 0; i < n; i++) {
        const x = clamp((i + 0.5 + r.j(0.18)) * len / n, 0.2, len - 0.2), z = (i & 1 ? -0.1 : 0.1) + r.j(0.05), big = r() < 0.4;
        tuft(g, x, 0.1, z, big ? r.r(0.22, 0.27) : r.r(0.17, 0.21), big ? r.r(0.38, 0.5) : r.r(0.24, 0.32), K(cols[i % 3]), K(r() < 0.5 ? 0x3f7a34 : 0x4f8a3a), r);
      }
    });
  }
  // Garden tap on a short post with a coiled hose hanging from it.
  function hose() {
    return memo('hose', [], g => {
      const pc = K(0x8d9297), hc = K(0x3f9440), hd = K(0x2e7532), br = K(0xc2a04a), n = 8, R = 0.2, y = 0.62, z = 0.075;
      g.rod([0, 0, 0], [0, 0.95, 0], 0.035, 4, [mul(pc, 0.8), pc], 2);
      g.rod([0, 0.86, 0.03], [0, 0.86, 0.14], 0.022, 3, br); g.box(-0.05, 0.9, 0.06, 0.05, 0.92, 0.1, K(0xc0392b), 'fbrltd'); g.rod([-0.07, y + R * 0.95, 0.04], [0.07, y + R * 0.95, 0.12], 0.015, 3, pc);
      for (let k = 0; k < n; k++) { const a0 = k * TAU / n, a1 = (k + 1) * TAU / n; g.rod([R * cos(a0), y + R * sin(a0), z + (k & 1) * 0.02], [R * cos(a1), y + R * sin(a1), z + ((k + 1) & 1) * 0.02], 0.034, 3, k & 1 ? hc : hd); }
      g.rod([R * 0.6, y - R * 0.8, z], [0.3, 0.03, 0.2], 0.022, 3, hc); g.rod([0.3, 0.03, 0.2], [0.62, 0.03, 0.05], 0.022, 3, hd); g.rod([0.62, 0.03, 0.05], [0.72, 0.04, 0.03], 0.028, 3, K(0xe0b030), 2);
    });
  }
  // Round 3 m trampoline with a padded rim and net poles.
  function trampoline() {
    return memo('trampoline', [], g => {
      const n = 12, R = 1.5, Ri = 1.24, y = 0.76, mat = K(0x1c1d20), pad = K(0x2f6fc4), st = K(0xaab0b5), ring = (rr, yy, k) => [rr * cos(k * TAU / n), yy, rr * sin(k * TAU / n)];
      for (let k = 1; k < n - 1; k++) g.tri(ring(Ri, y, 0), ring(Ri, y, k + 1), ring(Ri, y, k), [mat, mul(mat, 1.5), mul(mat, 1.5)]);
      for (let k = 0; k < n; k++) {
        const c = mul(pad, k & 1 ? 1 : 0.86);
        g.quad(ring(Ri, y, k), ring(Ri, y, k + 1), ring(R, y + 0.02, k + 1), ring(R, y + 0.02, k), c); g.quad(ring(R, y + 0.02, k), ring(R, y + 0.02, k + 1), ring(R, y - 0.07, k + 1), ring(R, y - 0.07, k), mul(c, 0.75));
        g.quad2(ring(R, 2.42, k), ring(R, 2.42, k + 1), ring(R, 2.5, k + 1), ring(R, 2.5, k), K(0x23262a));
      }
      for (let k = 0; k < 6; k++) { const a = ring(R - 0.04, y - 0.05, k * 2), b = ring(R + 0.05, 0, k * 2); g.rod(b, a, 0.03, 3, st); g.rod(ring(R, y, k * 2 + 1), ring(R, 2.46, k * 2 + 1), 0.03, 3, [pad, mul(pad, 0.8)]); }
    });
  }
  // Garden table with four chairs and a parasol. seed % 4 picks the parasol colour and the furniture style.
  function gardenTable(seed) {
    seed = sd(seed);
    return memo('gardenTable', [seed], g => {
      const v = vi(seed, 4), uc = K([0xf0e7d0, 0xc23a2e, 0x2f6fb0, 0x3d8a55][v]), fc = K(v & 1 ? 0x9c7148 : 0xf2f1ec), st = K(0xc8ccd0), n = 8, tr = 0.55, R = 1.35, yu = 2.05;
      const ring = (rr, yy, k) => [rr * cos(k * TAU / n + PI / 8), yy, rr * sin(k * TAU / n + PI / 8)];
      for (let k = 1; k < n - 1; k++) g.tri(ring(tr, 0.74, 0), ring(tr, 0.74, k + 1), ring(tr, 0.74, k), fc);
      for (let k = 0; k < n; k++) g.quad(ring(tr, 0.74, k), ring(tr, 0.74, k + 1), ring(tr, 0.69, k + 1), ring(tr, 0.69, k), mul(fc, 0.8));
      g.rod([0, 0, 0], [0, 0.69, 0], 0.05, 4, mul(fc, 0.7)); g.box(-0.3, 0, -0.05, 0.3, 0.05, 0.05, mul(fc, 0.7), 'fbt'); g.box(-0.05, 0, -0.3, 0.05, 0.05, 0.3, mul(fc, 0.7), 'rlt');
      g.rod([0, 0.74, 0], [0, yu + 0.38, 0], 0.022, 3, st);
      for (let k = 0; k < n; k++) { const c = mul(uc, k & 1 ? 1 : 0.9); g.tri([0, yu + 0.36, 0], ring(R, yu, k + 1), ring(R, yu, k), c); g.tri([0, yu + 0.33, 0], ring(R, yu - 0.005, k), ring(R, yu - 0.005, k + 1), mul(uc, 0.55)); }
      for (let i = 0; i < 4; i++) {
        g.push(MX(cos(i * PI / 2 + 0.2) * 0.95, 0, sin(i * PI / 2 + 0.2) * 0.95, 0, PI / 2 - i * PI / 2 - 0.2));           // chair back (+Z local) points away from the table
        g.box(-0.21, 0.4, -0.2, 0.21, 0.44, 0.2, fc, 'fbrlt'); g.quad2([-0.2, 0.44, 0.19], [0.2, 0.44, 0.19], [0.2, 0.86, 0.26], [-0.2, 0.86, 0.26], mul(fc, 0.95));
        g.xq(-0.2, -0.18, 0.2, 0, 0.4, 0, mul(fc, 0.8)); g.xq(0.2, -0.18, 0.2, 0, 0.4, 0, mul(fc, 0.8));
        g.pop();
      }
    });
  }
  // Charcoal "mangal": a steel trough on legs with glowing coals and skewers.
  function bbq() {
    return memo('bbq', [], g => {
      const st = K(0x2e3033), lg = K(0x8d9297), y0 = 0.72, y1 = 0.88, a = 0.33, b = 0.17;
      g.box(-a, y0, -b, a, y1, b, st, 'fbrld', { ao: 0.8 });
      g.quad([-a + 0.02, y1 - 0.03, b - 0.02], [a - 0.02, y1 - 0.03, b - 0.02], [a - 0.02, y1 - 0.03, -b + 0.02], [-a + 0.02, y1 - 0.03, -b + 0.02], [K(0x3a3632), K(0xe2571e), K(0x57504a), K(0xf08a2a)]);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.rod([sx * (a + 0.06), 0, sz * (b + 0.05)], [sx * (a - 0.03), y0, sz * (b - 0.03)], 0.014, 3, lg);
      for (let k = 0; k < 4; k++) { const x = -0.21 + k * 0.14; g.quad2([x - 0.012, y1 + 0.012, -b - 0.12], [x + 0.012, y1 + 0.012, -b - 0.12], [x + 0.012, y1 + 0.012, b + 0.03], [x - 0.012, y1 + 0.012, b + 0.03], K(0xc9cdd0)); g.box(x - 0.03, y1 + 0.012, -0.11, x + 0.03, y1 + 0.05, 0.1, K(k & 1 ? 0x8a4a2a : 0x9c5a30), 'fbrlt'); }
      g.box(a, y0 + 0.08, -0.12, a + 0.2, y0 + 0.1, 0.12, K(0x9a7148), 'frtdb');
    });
  }
  // A-frame garden swing set with two seats.
  function swingSet() {
    return memo('swingSet', [], g => {
      const fc = K(0x2f8050), h = 2.1, w = 1.5, sp = 0.85, ch = K(0x9aa0a4);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.rod([sx * (w + 0.12), 0, sz * sp], [sx * w, h, 0], 0.035, 3, [mul(fc, 0.8), fc]);
      g.rod([-w - 0.05, h, 0], [w + 0.05, h, 0], 0.038, 4, fc, 3);
      [[-0.65, 0xf2c230], [0.65, 0x2f6fc4]].forEach((s, i) => {
        const x = s[0], sw = i ? 0.22 : -0.1, ys = 0.5, zs = sin(sw) * (h - ys), yy = h - cos(sw) * (h - ys);
        for (const dx of [-0.2, 0.2]) g.quad2([x + dx - 0.012, yy, zs], [x + dx + 0.012, yy, zs], [x + dx + 0.012, h, 0], [x + dx - 0.012, h, 0], ch);
        g.box(x - 0.24, yy - 0.03, zs - 0.09, x + 0.24, yy + 0.01, zs + 0.09, K(s[1]), 'fbrltd');
      });
    });
  }
  // Inflatable paddling pool with water and a rubber duck.
  function kidsPool() {
    return memo('kidsPool', [], g => {
      const R = 0.95, b1 = K(0x2f8fd8), b2 = K(0x6cc0f0), wh = K(0xf2f6f8), wa = K(0x8fdcec), n = 12, yw = 0.24;
      g.lathe([[R, 0, mul(b1, 0.8)], [R + 0.07, 0.1, b1], [R, 0.19, mul(b1, 0.9)], [R + 0.06, 0.28, b2], [R - 0.02, 0.37, wh], [R - 0.13, 0.33, b2], [R - 0.15, yw, b1]], { n, smooth: true });
      for (let k = 1; k < n - 1; k++) g.tri([(R - 0.15), yw, 0], [(R - 0.15) * cos((k + 1) * TAU / n), yw, (R - 0.15) * sin((k + 1) * TAU / n)], [(R - 0.15) * cos(k * TAU / n), yw, (R - 0.15) * sin(k * TAU / n)], [wa, mul(wa, 0.85), mul(wa, 1.05)]);
      g.ico(0.3, yw + 0.06, 0.15, 0.1, 0.08, 0.13, { drop: 1, col: () => K(0xf6cf2e) }); g.ico(0.3, yw + 0.16, 0.25, 0.06, 0.06, 0.06, { drop: 1, flat: true, col: (d) => d[2] > 0.5 ? K(0xf08a1c) : K(0xf6cf2e) });
    });
  }
  // Stack of firewood between two stakes.
  function woodPile() {
    return memo('woodPile', [], g => {
      const r = RNG('wood'), bark = [0x6b4a32, 0x5a3f2b, 0x77543a], cut = [0xd9b88a, 0xcfa878, 0xe2c59a], rr = 0.125, L = 0.5;
      let i = 0;
      for (let row = 0; row < 3; row++) for (let k = 0; k < 3 - row; k++) {
        const x = (k - (2 - row) / 2) * rr * 2.02 + r.j(0.008), y = rr * 0.9 + row * rr * 1.74, zo = r.j(0.04), b = K(bark[i % 3]), c = K(cut[(i * 2) % 3]); i++;
        const P = a => [x + rr * cos(a), y + rr * sin(a) * 0.95];
        for (let s = 0; s < 6; s++) {
          const a0 = s * PI / 3 + 0.3 * i, a1 = a0 + PI / 3, A = P(a0), B = P(a1);
          g.quad([A[0], A[1], L / 2 + zo], [A[0], A[1], -L / 2 + zo], [B[0], B[1], -L / 2 + zo], [B[0], B[1], L / 2 + zo], mul(b, 0.85 + (s % 3) * 0.1));
          g.tri([x, y, L / 2 + zo], [A[0], A[1], L / 2 + zo], [B[0], B[1], L / 2 + zo], [mul(c, 0.8), c, c]);
          if (s > 0 && s < 5) g.tri([P(0.3 * i)[0], P(0.3 * i)[1], -L / 2 + zo], [B[0], B[1], -L / 2 + zo], [A[0], A[1], -L / 2 + zo], mul(c, 0.9));
        }
      }
      for (const sx of [-1, 1]) g.rod([sx * 0.42, 0, 0], [sx * 0.42, 0.75, 0], 0.025, 3, K(0x4f3a2a));
    });
  }
  // Parked bicycle leaning on its stand. The optional seed picks the frame colour.
  function bike(seed) {
    seed = sd(seed);
    return memo('bike', [seed], g => {
      const fc = K([0xc0392b, 0x2a6fb8, 0x2f8a55, 0xe8a020, 0x30343a, 0xe86aa0][vi(seed, 6)]), ty = K(0x1c1c1e), st = K(0xb9bdc2), wr = 0.33, n = 8;
      g.push(MX(0, 0, 0, 0.14, 0, 0));
      for (const wx of [-0.52, 0.52]) for (let k = 0; k < n; k++) {
        const a0 = k * TAU / n, a1 = (k + 1) * TAU / n;
        g.zp([[wx + (wr - 0.045) * cos(a0), wr + (wr - 0.045) * sin(a0)], [wx + wr * cos(a0), wr + wr * sin(a0)], [wx + wr * cos(a1), wr + wr * sin(a1)], [wx + (wr - 0.045) * cos(a1), wr + (wr - 0.045) * sin(a1)]], 0, 0, ty);
      }
      const Rr = [-0.52, 0.33, 0], BB = [-0.08, 0.3, 0], S = [-0.2, 0.84, 0], H = [0.36, 0.88, 0], Hb = [0.39, 0.72, 0], F = [0.52, 0.33, 0];
      for (const e of [[Rr, BB], [BB, S], [S, H], [BB, Hb], [Rr, S]]) g.rod(e[0], e[1], 0.018, 3, fc);
      g.rod([0.345, 0.98, 0], F, 0.016, 3, st); g.rod([0.345, 0.98, -0.23], [0.345, 0.98, 0.23], 0.015, 3, K(0x2a2c2f));
      g.rod(S, [-0.23, 0.94, 0], 0.014, 3, st); g.box(-0.36, 0.94, -0.055, -0.12, 0.98, 0.055, K(0x202124), 'fbrlt');
      g.rod([-0.2, 0.3, -0.02], [-0.28, 0.0, -0.22], 0.012, 3, st);
      g.pop();
    });
  }
  // Wooden dog kennel with a pitched roof, a name board and a bowl.
  function doghouse() {
    return memo('doghouse', [], g => {
      const wc = K(0xc79a62), rc = K(0xa8402f), a = 0.38, d = 0.5, h = 0.55, yr = 0.86;
      g.box(-a, 0, -d, a, h, d, wc, 'brl', { ao: 0.8 });
      g.zp([[-a, 0], [a, 0], [a, h], [0, yr - 0.04], [-a, h]], d, 1, [mul(wc, 0.82), mul(wc, 0.82), wc, wc, wc]); g.zp([[-a, h], [a, h], [0, yr - 0.04]], -d, -1, mul(wc, 0.9));
      g.zp([[-0.16, 0], [0.16, 0], [0.16, 0.3], [0.09, 0.4], [-0.09, 0.4], [-0.16, 0.3]], d + 0.012, 1, K(0x1d1714));
      for (const s of [-1, 1]) {
        const A = [s * (a + 0.09), h - 0.07, d + 0.08], B = [s * (a + 0.09), h - 0.07, -d - 0.08], C = [0, yr, -d - 0.08], D = [0, yr, d + 0.08];
        if (s > 0) { g.quad(A, B, C, D, [mul(rc, 0.85), mul(rc, 0.85), rc, rc]); g.quad(D, C, B, A, mul(rc, 0.5)); } else { g.quad(B, A, D, C, [mul(rc, 0.85), mul(rc, 0.85), rc, rc]); g.quad(C, D, A, B, mul(rc, 0.5)); }
      }
      g.zq(-0.13, 0.13, 0.46, 0.54, d + 0.012, 1, K(0xf1ead6));
      g.push(MX(0.62, 0, 0.42)); g.lathe([[0.13, 0, K(0x2a63b4, 0.8)], [0.1, 0.07, K(0x2a63b4)]], { n: 6, smooth: true, top: K(0x8a5a36) }); g.pop();
    });
  }
  // Row of n grey steel service cabinets (electricity, phone, water meters) on a concrete plinth, from x = 0
  // to n metres, 0.4 deep, 1.1 high, each with double doors, a label plate and a lock, as set into the wall in the photo.
  function utilityCabinet(n, seed) {
    n = clamp(round(+n || 3), 1, 8); seed = sd(seed);
    return memo('utilityCabinet', [n, seed], g => {
      const r = RNG('uc' + seed), base = K([0x5f646a, 0x70777c, 0x596258, 0x8b9094][vi(seed, 4)]), D = 0.2, H = 1.1, pl = K(COL.conc);
      g.box(-0.03, 0, -D - 0.02, n + 0.03, 0.09, D + 0.03, pl, 'frl', { ao: 0.8 });
      g.yq(0, n, H, -D, D, 1, mul(base, 1.25)); g.zq(0, n, 0.09, H, -D, -1, mul(base, 0.8));
      g.xq(0, -D, D, 0.09, H, -1, mul(base, 0.75), base); g.xq(n, -D, D, 0.09, H, 1, mul(base, 0.75), base);
      for (let i = 0; i < n; i++) {
        const k = 0.92 + r() * 0.16, c = mul(base, k), x = i, z = D + 0.012;
        g.zq(x, x + 1, 0.09, H, D, 1, mul(c, 0.78), mul(c, 1.08));
        g.zq(x + 0.494, x + 0.506, 0.13, H - 0.04, z, 1, mul(c, 0.45));
        g.zq(x + 0.4, x + 0.6, H - 0.33, H - 0.21, z, 1, K(r() < 0.3 ? 0xe8c63a : 0xe9e9e4));
        g.zq(x + 0.53, x + 0.56, 0.56, 0.66, z + 0.004, 1, K(0x1a1b1d));
        if (r() < 0.5) g.zq(x + 0.84, x + 0.94, H - 0.17, H - 0.07, z, 1, K(0x3f9a55));
        else g.zq(x + 0.1, x + 0.34, 0.2, 0.26, z, 1, mul(c, 0.5));
      }
    });
  }

  // ================================================================== flat ground pieces
  // Only the top face (y = 0.03) is emitted: the 3 cm edge is not worth triangles. At most 2 triangles per 0.5 m2.
  const PY = 0.03;
  function hq(g, pts, cols) {                                    // quad on the ground from [x, z] corners, facing up
    let ar = 0; for (let i = 0; i < 4; i++) { const p = pts[i], q = pts[(i + 1) % 4]; ar += p[0] * q[1] - q[0] * p[1]; }
    const o = ar > 0 ? [3, 2, 1, 0] : [0, 1, 2, 3], P = o.map(i => [pts[i][0], PY, pts[i][1]]), U = [0, 1, 0];
    g.quad(P[0], P[1], P[2], P[3], typeof cols[0] === 'number' ? cols : o.map(i => cols[i]), [U, U, U, U]);
  }
  // Ground faces the sky and takes the full sun, so paving colours are kept a notch darker than wall colours.
  const PAVERS = [0x9a5446, 0xa26052, 0x8e4a3e, 0xa5685a, 0x96503f, 0x86817c, 0x8f8780, 0x7b7672, 0xb58f58, 0xbd9a62, 0xa9834f];   // 5 reds, 3 greys, 3 ochres
  const PAVE = {
    // Interlocking pavers: 45 degree chevron bands (herringbone seen from afar). Colours run along a band for a
    // few stones and then change, which gives the streaky red / grey / ochre mix of the photo.
    pavers(g, w, len, r, cells) {
      const nz = clamp(round(w / 0.72), 1, cells), nx = max(1, floor(cells / nz)), bw = len / nx, cw = w / nz, amp = min(bw * 0.5, cw * 0.5);
      const X = (j, k) => j === 0 ? 0 : j === nx ? len : j * bw + ((k & 1) ? amp : -amp), Z = k => -w / 2 + k * cw, prev = [];
      for (let j = 0; j < nx; j++) {
        let run = r.i(PAVERS.length);
        for (let k = 0; k < nz; k++) {
          if (r() < 0.45) run = r() < 0.4 && j > 0 ? prev[k] : r() < 0.5 ? r.i(5) : r.i(PAVERS.length);
          prev[k] = run;
          const c = mul(K(PAVERS[run]), 0.74 * (0.92 + r() * 0.16)), v = () => 0.96 + r() * 0.08;
          hq(g, [[X(j, k), Z(k)], [X(j + 1, k), Z(k)], [X(j + 1, k + 1), Z(k + 1)], [X(j, k + 1), Z(k + 1)]], [mul(c, v()), mul(c, v()), mul(c, v()), mul(c, v())]);
        }
      }
    },
    // pale stone slabs in staggered rows
    path(g, w, len, r, cells) {
      const nz = clamp(round(w / 0.75), 1, cells), n = max(1, floor(cells / nz)), rw = w / nz, pal = [0xdcd3bf, 0xd2c8b2, 0xe4dccb, 0xcbc0aa, 0xd8ccb4, 0xc6bca9];
      for (let k = 0; k < nz; k++) {
        const xs = [0], off = (k & 1 ? 0.5 : 0) + r.j(0.12);
        for (let i = 1; i < n; i++) xs.push(clamp((i - off + 0.25) * len / n, 0.05, len - 0.05));
        xs.push(len);
        for (let i = 0; i < n; i++) { const c = mul(K(r.pick(pal)), 0.7 * (0.88 + r() * 0.2)), za = -w / 2 + k * rw, zb = za + rw; hq(g, [[xs[i], za], [xs[i + 1], za], [xs[i + 1], zb], [xs[i], zb]], [mul(c, 0.93), c, mul(c, 1.05), mul(c, 0.97)]); }
      }
    },
    // cast concrete in bays
    concrete(g, w, len, r, cells) {
      const nx = clamp(round(len / 2.4), 1, cells), nz = w > 3.4 && cells >= nx * 2 ? 2 : 1, c0 = K(0xbdb9ad, 0.68);
      for (let j = 0; j < nx; j++) for (let k = 0; k < nz; k++) { const c = mul(c0, 0.9 + r() * 0.18), xa = j * len / nx, xb = xa + len / nx, za = -w / 2 + k * w / nz, zb = za + w / nz; hq(g, [[xa, za], [xb, za], [xb, zb], [xa, zb]], [mul(c, 0.9), mul(c, 1.02), mul(c, 0.94), mul(c, 1.06)]); }
    },
    // timber deck boards running along x
    deck(g, w, len, r, cells) {
      const np = clamp(round(w / 0.145), 1, cells), seg = clamp(floor(cells / np), 1, len > 3 ? 2 : 1), pw = w / np, pal = [0xa9774a, 0x9c6b41, 0xb48352, 0x946238, 0xa67347];
      for (let k = 0; k < np; k++) {
        const za = -w / 2 + k * pw, zb = za + pw, cut = seg === 2 ? len * r.r(0.3, 0.7) : len, xs = seg === 2 ? [0, cut, len] : [0, len];
        for (let i = 0; i < xs.length - 1; i++) { const c = mul(K(r.pick(pal)), 0.8 * (0.86 + r() * 0.24)); hq(g, [[xs[i], za], [xs[i + 1], za], [xs[i + 1], zb], [xs[i], zb]], [mul(c, 0.8), mul(c, 0.86), c, mul(c, 1.04)]); }
      }
    }
  };
  function paving(w, len, kind, seed) {
    w = round(clamp(+w || 3, 0.4, 40) * 100) / 100; len = round(clamp(+len || 5, 0.5, 80) * 100) / 100; seed = sd(seed);
    if (!PAVE[kind]) kind = 'pavers';
    return memo('paving', [w, len, kind, seed], g => PAVE[kind](g, w, len, RNG('pv' + kind + seed), max(1, floor(2 * w * len))));
  }

  // ================================================================== public interface
  const STYLES = Object.keys(FENCES);
  function list() {
    const L = [];
    for (const s of STYLES) L.push({ name: 'fence', args: [s, 3, 1] }, { name: 'fence', args: [s, 10, 1] });
    for (const s of STYLES) for (let v = 0; v < 3; v++) L.push({ name: 'gate', args: [s, 'ped', 1.2, v] });
    for (const s of STYLES) for (let v = 0; v < 2; v++) L.push({ name: 'gate', args: [s, 'car', 3.4, v] });
    for (const s of STYLES) L.push({ name: 'gateOpen', args: [s, 'ped', 1.2, 0] }, { name: 'gateOpen', args: [s, 'car', 3.4, 0] }, { name: 'gateOpen', args: [s, 'car', 3.4, 1] });
    for (const s of ['stone', 'plaster', 'slats', 'bars', 'mesh', 'lattice']) L.push({ name: 'fencePost', args: [s, 0] });
    for (let v = 0; v < 8; v++) L.push({ name: 'door', args: [v] });
    for (let v = 0; v < 4; v++) L.push({ name: 'window', args: [1.2, 1.1, v] });
    L.push({ name: 'window', args: [0.6, 0.6, 0] }, { name: 'window', args: [1.8, 2.1, 1] }, { name: 'window', args: [2.4, 1.3, 2] });
    for (let v = 0; v < 4; v++) L.push({ name: 'garageDoor', args: [2.6, v] });
    for (let v = 0; v < 4; v++) L.push({ name: 'balcony', args: [3, v] });
    for (let v = 0; v < 6; v++) L.push({ name: 'awning', args: [2.4, v] });
    for (let v = 0; v < 4; v++) L.push({ name: 'pergola', args: [4, 3, 2.4, v] });
    for (let v = 0; v < 4; v++) L.push({ name: 'carport', args: [5.2, 3, v] });
    for (let v = 0; v < 3; v++) L.push({ name: 'solarHeater', args: [v] });
    for (let v = 0; v < 2; v++) L.push({ name: 'solarPanel', args: [v] });
    for (let v = 0; v < 3; v++) L.push({ name: 'chimney', args: [v] });
    L.push({ name: 'satDish', args: [] }, { name: 'ac', args: [] }, { name: 'roofWindow', args: [] });
    for (let v = 0; v < 3; v++) L.push({ name: 'downpipe', args: [5.6, v] });
    for (let v = 0; v < 5; v++) L.push({ name: 'mailbox', args: [v] });
    for (const c of ['green', 'orange', 'blue', 'brown']) L.push({ name: 'bin', args: [c] });
    L.push({ name: 'gardenLight', args: [] }, { name: 'postLamp', args: [] });
    for (let v = 0; v < 4; v++) L.push({ name: 'planter', args: [v] });
    for (const k of ['round', 'box', 'lavender', 'rose', 'bougain']) L.push({ name: 'bush', args: [k, 0] }, { name: 'bush', args: [k, 1] });
    L.push({ name: 'flowerBed', args: [3, 0] }, { name: 'flowerBed', args: [5, 1] }, { name: 'hose', args: [] }, { name: 'trampoline', args: [] });
    for (let v = 0; v < 4; v++) L.push({ name: 'gardenTable', args: [v] });
    L.push({ name: 'bbq', args: [] }, { name: 'swingSet', args: [] }, { name: 'kidsPool', args: [] }, { name: 'woodPile', args: [] }, { name: 'bike', args: [] }, { name: 'bike', args: [1] }, { name: 'doghouse', args: [] });
    L.push({ name: 'utilityCabinet', args: [3, 0] }, { name: 'utilityCabinet', args: [4, 1] });
    for (const k of ['path', 'pavers', 'concrete', 'deck']) L.push({ name: 'paving', args: [k === 'path' ? 1.2 : 3, 6, k, 0] });
    return L;
  }
  const tris = geo => geo ? geo.attributes.position.count / 3 : 0;

  window.KITH = {
    version: 1,
    FENCES, TINTS, STYLES, BAY,
    fence, fencePost, gate, gateOpen, gateInfo,
    door, window: win, garageDoor, balcony, awning, pergola, carport,
    solarHeater, solarPanel, chimney, satDish, ac, roofWindow, downpipe,
    mailbox, bin, gardenLight, postLamp, planter, bush, flowerBed, hose, trampoline, gardenTable, bbq, swingSet, kidsPool,
    woodPile, bike, doghouse, utilityCabinet,
    paving, list, tris
  };
})();
