/* landmarks.js - businesses, branded signs and public places for the Kochav Yair - Tzur Yigal town.
   three.js r128, classic script, no build step. Contract: docs/kits_interface.md, "Kit 3" (defines window.LANDMARKS).
   Frame: metres, +Y up, front (street side) = +Z, origin at the centre of the footprint on the ground.

   How it is built
   - Every landmark is assembled by a Kit: four geometry builders (opaque, lit, glass, signs) that share one
     transform stack, plus the collision boxes. A finished kit becomes a cached template; every call returns a new
     THREE.Group whose meshes share the template geometries and the atlas texture.
   - Draw calls per group (max 6): 'op' (vertex colours, shared Lambert), 'lit' (vertex colours + a per-vertex 'glow'
     colour that is added as emission times the night factor: windows, lamps, lit soffits), 'glass' (shared transparent
     Phong), 'signs' (planes mapped to ONE canvas atlas per landmark, emissive map = the atlas), plus moving parts
     (barrier arms, pool water, flags) where a landmark has them.
   - Signs: real business NAMES as plain text in the brand's well-known colour scheme, with lettering, stripes and
     simple shapes painted on a canvas here. No logo artwork is reproduced anywhere.
   - userData of every group: obstacles [{x, z, hl, hw, ang, h}], door {x, z} | null, size {w, d, h}, setNight(k).
     Obstacle boxes are in the group's local frame: centre (x, z), half length hl along the axis (cos ang, sin ang)
     in the XZ plane, half width hw across it, height h from the ground (the same convention as the game's addObs).
   - Lettering uses the font stack "Heebo", "Rubik", "Arial Hebrew", Arial: call LANDMARKS.ready() (a promise) before
     building if the page loads one of the web fonts, otherwise the canvas falls back to the system font. */
(function () {
  'use strict';
  const T = THREE, PI = Math.PI, HEB = /[\u0590-\u05FF]/;
  const FONT = '"Heebo","Rubik","Arial Hebrew",Arial,sans-serif';
  const FONT_ROUND = '"Varela Round","Arial Rounded MT Bold","Heebo","Rubik","Arial Hebrew",Arial,sans-serif';
  const FONT_SERIF = '"Frank Ruhl Libre","David Libre","David","Times New Roman",serif';
  const SIGN_DAY = 0.24, SIGN_NIGHT = 0.96;          // emissive intensity of sign faces by day / at night

  // ------------------------------------------------------------------ small helpers
  const _lin = new Map();
  const lin = h => { let c = _lin.get(h); if (!c) _lin.set(h, c = new T.Color(h).convertSRGBToLinear()); return c; };
  const css = h => typeof h === 'string' ? h : '#' + ('000000' + (h >>> 0).toString(16)).slice(-6);
  const num = s => typeof s === 'number' ? s : parseInt(String(s).replace('#', ''), 16);
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const pow2 = v => { let p = 1; while (p < v) p *= 2; return p; };
  // brightness: k < 1 darkens, k > 1 mixes toward white
  function shade(h, k) {
    h = num(h); let r = h >> 16 & 255, g = h >> 8 & 255, b = h & 255;
    if (k <= 1) { r *= k; g *= k; b *= k; } else { const t = k - 1; r += (255 - r) * t; g += (255 - g) * t; b += (255 - b) * t; }
    return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
  }
  function rng(seed) { let a = (seed >>> 0) || 1; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const hash = s => { s = String(s); let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

  const C = { // shared palette (sRGB hex)
    asph: 0x3f4044, asphL: 0x55565a, conc: 0xb4b1a8, concL: 0xcdcac0, pave: 0xcfc6b2, paveD: 0xb8ad96, kerb: 0xa9a59b,
    white: 0xf4f2ec, offw: 0xe9e3d6, grey: 0x9a9da1, greyL: 0xc4c7ca, steel: 0x8b9197, steelD: 0x4b4f55, dark: 0x26282c, black: 0x141517,
    alu: 0xb9bec4, wood: 0xa2703f, woodD: 0x70492a, woodL: 0xc79a62, stone: 0xdccda6, stoneD: 0xc2b189, stoneL: 0xe9dfc2,
    red: 0xc8102e, yellow: 0xf5c400, blue: 0x1d5fb4, sky: 0x4aa3df, green: 0x3f8f3c, leaf: 0x4f9c42, leafD: 0x2f6f31, leafL: 0x79b84c,
    soil: 0x6b5338, rubber: 0x232325, tile: 0xb4502c, tileD: 0x8f3d22, water: 0x2aa7d8, gold: 0xd6a735, orange: 0xf08a1c
  };
  const WARM = 0xffd9a0;                              // colour of shop interior light

  // ------------------------------------------------------------------ geometry builder
  // Non-indexed triangles with flat (or given) normals, linear vertex colours, optional glow colour or sign uvs.
  class Geo {
    constructor(kind) { this.kind = kind; this.p = []; this.n = []; this.c = []; this.g = []; this.u = []; this.M = null; this.st = []; this.gm = null; }
    get tris() { return this.p.length / 9; }
    push(x, y, z, ry, rx, rz) {
      const m = new T.Matrix4().compose(new T.Vector3(x || 0, y || 0, z || 0), new T.Quaternion().setFromEuler(new T.Euler(rx || 0, ry || 0, rz || 0, 'YXZ')), new T.Vector3(1, 1, 1));
      if (this.M) m.premultiply(this.M); this.st.push(this.M); this.M = m; return this;
    }
    pop() { this.M = this.st.pop(); return this; }
    // glow(0) off, glow('self', k) = own colour * k (lit by lamps at night), glow(hex, k) = fixed emission colour
    glow(a, k) {
      if (!a) this.gm = null; else if (a === 'self') this.gm = { s: k == null ? 1 : k };
      else { const c = lin(a); k = k == null ? 1 : k; this.gm = { r: c.r * k, g: c.g * k, b: c.b * k }; }
      return this;
    }
    _v(P, nx, ny, nz, c, uv) {
      let x = P[0], y = P[1], z = P[2];
      if (this.M) {
        const e = this.M.elements, X = e[0] * x + e[4] * y + e[8] * z + e[12], Y = e[1] * x + e[5] * y + e[9] * z + e[13], Z = e[2] * x + e[6] * y + e[10] * z + e[14],
          A = e[0] * nx + e[4] * ny + e[8] * nz, B = e[1] * nx + e[5] * ny + e[9] * nz, D = e[2] * nx + e[6] * ny + e[10] * nz;
        x = X; y = Y; z = Z; nx = A; ny = B; nz = D;
      }
      this.p.push(x, y, z); this.n.push(nx, ny, nz);
      if (this.kind === 'sign') { this.u.push(uv); return; }
      if (this.kind === 'glass') return;
      this.c.push(c.r, c.g, c.b);
      if (this.kind === 'lit') { const g = this.gm; if (!g) this.g.push(0, 0, 0); else if (g.s != null) this.g.push(c.r * g.s, c.g * g.s, c.b * g.s); else this.g.push(g.r, g.g, g.b); }
    }
    tri(a, b, c, ca, cb, cc, ua, ub, uc) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      if (typeof ca === 'number') ca = lin(ca); cb = cb == null ? ca : typeof cb === 'number' ? lin(cb) : cb; cc = cc == null ? ca : typeof cc === 'number' ? lin(cc) : cc;
      this._v(a, nx, ny, nz, ca, ua); this._v(b, nx, ny, nz, cb, ub); this._v(c, nx, ny, nz, cc, uc); return this;
    }
    // a, b, c, d counter-clockwise seen from outside; col2 (optional) colours c and d (gradient from the a-b edge)
    quad(a, b, c, d, col, col2) { if (col2 == null) col2 = col; this.tri(a, b, c, col, col, col2); this.tri(a, c, d, col, col2, col2); return this; }
    // sign quad: rect = atlas tile, st = [s0, t0, s1, t1] part of the tile (default all)
    squad(a, b, c, d, rect, st) {
      st = st || [0, 0, 1, 1]; const A = [rect, st[0], st[1]], B = [rect, st[2], st[1]], Cc = [rect, st[2], st[3]], D = [rect, st[0], st[3]];
      this.tri(a, b, c, null, null, null, A, B, Cc); this.tri(a, c, d, null, null, null, A, Cc, D); return this;
    }
    // Box: x, z = centre, y = bottom. o: { no: faces to skip out of 'tbfklr' (top, bottom, front +z, back -z, left -x, right +x),
    //   top: colour of the top face, ry: rotation about its own vertical axis, col2: colour at the top of the side faces }
    box(x, y, z, w, h, d, col, o) {
      if (o && o.ry) { const q = Object.assign({}, o); q.ry = 0; this.push(x, 0, z, o.ry); this.box(0, y, 0, w, h, d, col, q); return this.pop(); }
      const x0 = x - w / 2, x1 = x + w / 2, y0 = y, y1 = y + h, z0 = z - d / 2, z1 = z + d / 2;
      const no = o && o.no != null ? o.no : (y <= 0.001 ? 'b' : ''), ct = o && o.top != null ? o.top : (o && o.col2 != null ? o.col2 : col), c2 = o && o.col2 != null ? o.col2 : col;
      if (no.indexOf('f') < 0) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], col, c2);
      if (no.indexOf('k') < 0) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], col, c2);
      if (no.indexOf('r') < 0) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], col, c2);
      if (no.indexOf('l') < 0) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], col, c2);
      if (no.indexOf('t') < 0) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], ct);
      if (no.indexOf('b') < 0) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], col);
      return this;
    }
    // Vertical cylinder / cone / prism. o: { r2: top radius, cap: 0 none, 1 top (default), 2 both, flat: faceted normals, a0: start angle, top: cap colour }
    cyl(x, y, z, r, h, n, col, o) {
      o = o || {}; const r2 = o.r2 == null ? r : o.r2, cap = o.cap == null ? 1 : o.cap, a0 = o.a0 || 0, cl = typeof col === 'number' ? lin(col) : col;
      const c2 = o.col2 != null ? lin(o.col2) : cl, sl = (r - r2) / (h || 1);
      for (let i = 0; i < n; i++) {
        const a = a0 + i / n * 2 * PI, b = a0 + (i + 1) / n * 2 * PI, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
        const p0 = [x + r * ca, y, z + r * sa], p1 = [x + r * cb, y, z + r * sb], t0 = [x + r2 * ca, y + h, z + r2 * sa], t1 = [x + r2 * cb, y + h, z + r2 * sb];
        if (o.flat) { if (r2 > 0) this.quad(p1, p0, t0, t1, cl, c2); else this.tri(p1, p0, t0, cl, cl, c2); }
        else {
          const k = 1 / Math.hypot(1, sl), na = [ca * k, sl * k, sa * k], nb = [cb * k, sl * k, sb * k];
          this._v(p1, nb[0], nb[1], nb[2], cl); this._v(p0, na[0], na[1], na[2], cl); this._v(t0, na[0], na[1], na[2], c2);
          if (r2 > 0) { this._v(p1, nb[0], nb[1], nb[2], cl); this._v(t0, na[0], na[1], na[2], c2); this._v(t1, nb[0], nb[1], nb[2], c2); }
        }
        if (cap && r2 > 0) this.tri([x, y + h, z], t1, t0, o.top != null ? o.top : c2);
        if (cap === 2) this.tri([x, y, z], p0, p1, cl);
      }
      return this;
    }
    // Flat convex polygon facing up (points counter-clockwise seen from above: [x, z])
    poly(pts, y, col) { for (let i = 1; i < pts.length - 1; i++) this.tri([pts[0][0], y, pts[0][1]], [pts[i + 1][0], y, pts[i + 1][1]], [pts[i][0], y, pts[i][1]], col); return this; }
    // Low-poly foliage blob (icosahedron, 20 triangles; lo = 1: dome, 15; lo = 2: octahedron, 8): darker below, lighter on top
    blob(x, y, z, sx, sy, sz, col, col2, rnd, lo) {
      const V = lo === 2 ? OCT_V : lo ? DOME_V : ICO_V, F = lo === 2 ? OCT_F : lo ? DOME_F : ICO_F, a = lin(col), b = lin(col2 == null ? shade(col, 1.25) : col2), pts = [], cs = [];
      for (let i = 0; i < V.length; i++) {
        const j = rnd ? 0.9 + rnd() * 0.2 : 1, v = V[i];
        pts.push([x + v[0] * sx * j, y + v[1] * sy * j, z + v[2] * sz * j]); const t = clamp(v[1] * 0.6 + 0.5, 0, 1); cs.push(new T.Color(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t));
      }
      for (const f of F) this.tri(pts[f[0]], pts[f[1]], pts[f[2]], cs[f[0]], cs[f[1]], cs[f[2]]);
      return this;
    }
    build(atlas) {
      if (!this.p.length) return null;
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(new Float32Array(this.p), 3)); g.setAttribute('normal', new T.BufferAttribute(new Float32Array(this.n), 3));
      if (this.kind === 'sign') {
        const uv = new Float32Array(this.u.length * 2), W = atlas.W, H = atlas.H;
        for (let i = 0; i < this.u.length; i++) { const u = this.u[i], r = u[0]; uv[i * 2] = (r.x + u[1] * r.w) / W; uv[i * 2 + 1] = 1 - (r.y + (1 - u[2]) * r.h) / H; }
        g.setAttribute('uv', new T.BufferAttribute(uv, 2));
      } else if (this.kind !== 'glass') {
        g.setAttribute('color', new T.BufferAttribute(new Float32Array(this.c), 3));
        if (this.kind === 'lit') g.setAttribute('glow', new T.BufferAttribute(new Float32Array(this.g), 3));
      }
      g.computeBoundingSphere(); g.computeBoundingBox();
      return g;
    }
  }
  const ICO_V = [], ICO_F = [], DOME_V = [], DOME_F = [], OCT_V = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]],
    OCT_F = [[2, 4, 0], [2, 0, 5], [2, 5, 1], [2, 1, 4], [3, 0, 4], [3, 5, 0], [3, 1, 5], [3, 4, 1]];
  (function () {
    for (let i = 0; i < 5; i++) { const a = i / 5 * 2 * PI; DOME_V.push([Math.cos(a), -0.75, Math.sin(a)]); }
    for (let i = 0; i < 5; i++) { const a = (i + 0.5) / 5 * 2 * PI; DOME_V.push([0.8 * Math.cos(a), 0.15, 0.8 * Math.sin(a)]); }
    DOME_V.push([0, 0.85, 0]);
    for (let i = 0; i < 5; i++) { const j = (i + 1) % 5; DOME_F.push([i, 5 + i, j], [j, 5 + i, 5 + j], [5 + i, 10, 5 + j]); }
    const g = new T.IcosahedronGeometry(1, 0), p = g.attributes.position, idx = g.index, key = new Map();
    const n = idx ? idx.count : p.count, tri = [];
    for (let i = 0; i < n; i++) {
      const j = idx ? idx.getX(i) : i, k = [p.getX(j), p.getY(j), p.getZ(j)].map(v => Math.round(v * 1e4)).join(',');
      if (!key.has(k)) { key.set(k, ICO_V.length); ICO_V.push([p.getX(j), p.getY(j), p.getZ(j)]); }
      tri.push(key.get(k)); if (tri.length === 3) { ICO_F.push(tri.slice()); tri.length = 0; }
    }
  })();

  // ------------------------------------------------------------------ brand style table
  // Names as plain text in each brand's well-known colours. shape = how the board is painted (see SHAPES below).
  // Extra fields (all optional): accent2, subFg, stripes [[from, to, colour] fractions of the height], weight, ls (letter
  // spacing in em), icon (generic pictogram for the game's own shops), kind (business type: storefront extras), trim (awning colour).
  const BRANDS = {
    paz: { text: 'פז', sub: '', bg: '#FFD200', fg: '#0B3FA8', accent: '#E2231A', accent2: '#0B3FA8', font: FONT, shape: 'band', kind: 'fuel', stripes: [[0.795, 0.915, '#0B3FA8'], [0.94, 0.985, '#E2231A']], trim: '#0B3FA8' },
    yellow: { text: 'yellow', sub: '', bg: '#FFD200', fg: '#141414', accent: '#141414', font: FONT_ROUND, shape: 'plain', kind: 'market', trim: '#141414' },
    mcdonalds: { text: "McDonald's", sub: "מקדונלד'ס", bg: '#DA291C', fg: '#FFC72C', accent: '#FFC72C', subFg: '#FFFFFF', font: FONT, shape: 'under', kind: 'fastfood', trim: '#FFC72C' },
    aroma: { text: 'ארומה', sub: 'aroma espresso bar', bg: '#141414', fg: '#FFFFFF', accent: '#D00217', subFg: '#FFFFFF', font: FONT, shape: 'duo', kind: 'cafe', trim: '#D00217' },
    superpharm: { text: 'סופר-פארם', sub: '', bg: '#FFFFFF', fg: '#FFFFFF', accent: '#0A3D9C', accent2: '#E4002B', font: FONT, shape: 'pill', kind: 'pharmacy', trim: '#0A3D9C' },
    shufersal: { text: 'שופרסל', sub: '', bg: '#E30613', fg: '#FFFFFF', accent: '#FFFFFF', font: FONT, shape: 'under', kind: 'market', trim: '#E30613' },
    leumi: { text: 'בנק לאומי', sub: '', bg: '#FFFFFF', fg: '#0A3E8F', accent: '#00A3E0', font: FONT, shape: 'band', kind: 'bank', stripes: [[0.82, 0.93, '#00A3E0']], trim: '#0A3E8F' },
    tzomet: { text: 'צומת ספרים', sub: '', bg: '#D6001C', fg: '#FFFFFF', accent: '#FFFFFF', font: FONT, shape: 'frame', kind: 'books', trim: '#D6001C' },
    warehouse: { text: 'Warehouse', sub: '', bg: '#1B1B1D', fg: '#FFFFFF', accent: '#C9A45C', font: FONT, shape: 'plain', kind: 'fashion', ls: 0.06, weight: 700, trim: '#1B1B1D' },
    mikimiki: { text: 'מיקי מיקי', sub: 'יין ואלכוהול', bg: '#5A1426', fg: '#F4E4BF', accent: '#C9A24B', font: FONT, shape: 'plaque', kind: 'wine', trim: '#5A1426' },
    gourmet: { text: 'מעדני גורמה', sub: 'קצביה ומעדנייה', bg: '#2A2A2C', fg: '#F6ECDD', accent: '#C3272B', font: FONT, shape: 'plaque', kind: 'butcher', trim: '#C3272B' },
    one: { text: 'One', sub: '', bg: '#FFFFFF', fg: '#1B2A6B', accent: '#F28C00', accent2: '#1B2A6B', font: FONT, shape: 'band', kind: 'fuel', stripes: [[0.80, 0.90, '#F28C00'], [0.92, 0.985, '#1B2A6B']], trim: '#1B2A6B' },
    delek: { text: 'דלק', sub: '', bg: '#E2231A', fg: '#FFFFFF', accent: '#FFFFFF', accent2: '#9E1510', font: FONT, shape: 'band', kind: 'fuel', stripes: [[0.81, 0.90, '#FFFFFF'], [0.93, 0.985, '#9E1510']], trim: '#E2231A' },
    bonus: { text: 'סופר בונוס', sub: '', bg: '#FFDD00', fg: '#D7141A', accent: '#1D4FA1', font: FONT, shape: 'band', kind: 'market', stripes: [[0.83, 0.94, '#1D4FA1']], trim: '#D7141A' },
    post: { text: 'דואר ישראל', sub: '', bg: '#E4002B', fg: '#FFFFFF', accent: '#FFFFFF', font: FONT, shape: 'under', kind: 'post', trim: '#E4002B' },
    mangal: { text: 'מסעדת המנגל והטבון', sub: 'בשרים על האש', bg: '#2B1A12', fg: '#FFB238', accent: '#E4572E', subFg: '#F6E7CF', font: FONT, shape: 'plaque', kind: 'restaurant', trim: '#E4572E' },
    moatza: { text: 'מועצה מקומית', sub: 'כוכב יאיר - צור יגאל', bg: '#1F4E8C', fg: '#FFFFFF', accent: '#FFFFFF', font: FONT, shape: 'plaque', kind: 'office', trim: '#1F4E8C' },
    meuhedet: { text: 'מאוחדת', sub: 'שירותי בריאות', bg: '#FFFFFF', fg: '#1B3F94', accent: '#F47B20', subFg: '#F47B20', font: FONT, shape: 'band', kind: 'clinic', stripes: [[0.86, 0.95, '#F47B20']], trim: '#1B3F94' },
    guns: { text: 'נשק ומטווח', sub: '', bg: '#23281E', fg: '#F2C230', accent: '#F2C230', font: FONT, shape: 'icon', icon: 'target', kind: 'guns', trim: '#23281E' },
    garage: { text: 'מוסך', sub: 'מכונאות · חשמל · פחחות', bg: '#14408C', fg: '#FFD200', accent: '#FFFFFF', subFg: '#FFFFFF', font: FONT, shape: 'icon', icon: 'gear', kind: 'garage', trim: '#14408C' },
    kiosk: { text: 'קיוסק', sub: 'משקאות · גלידות · פיצוחים', bg: '#F28B1E', fg: '#FFFFFF', accent: '#1D5FBF', accent2: '#FFFFFF', subFg: '#FFF3D6', font: FONT, shape: 'stripes', kind: 'kiosk', trim: '#1D5FBF' },
    clothes: { text: 'אופנה', sub: '', bg: '#F6E8EC', fg: '#1B1B1D', accent: '#D4487A', font: FONT, shape: 'icon', icon: 'hanger', kind: 'fashion', trim: '#D4487A' },
    clinic: { text: 'מרפאה', sub: '', bg: '#FFFFFF', fg: '#0E6F6E', accent: '#1FA64A', font: FONT, shape: 'icon', icon: 'cross', kind: 'clinic', trim: '#0E6F6E' },
    pizza: { text: 'פיצה', sub: '', bg: '#C8102E', fg: '#FFFFFF', accent: '#FFD166', accent2: '#1E8E3E', font: FONT, shape: 'icon', icon: 'slice', kind: 'fastfood', stripes: [[0.86, 0.93, '#FFFFFF'], [0.93, 1, '#1E8E3E']], trim: '#1E8E3E' }
  };
  for (const k in BRANDS) BRANDS[k].key = k;
  function brand(s) {
    if (typeof s === 'string') return BRANDS[s] || { key: 'txt:' + s, text: s, sub: '', bg: '#FFFFFF', fg: '#1B1B1D', accent: '#C8102E', font: FONT, shape: 'plain', kind: 'shop' };
    if (s && s.key && BRANDS[s.key] === s) return s;
    const o = Object.assign({ text: '', sub: '', bg: '#FFFFFF', fg: '#1B1B1D', accent: '#C8102E', font: FONT, shape: 'plain', kind: 'shop' }, s);
    if (!o.key || BRANDS[o.key]) o.key = 'c:' + hash(JSON.stringify(s));
    return o;
  }
  // Natural width / height of a board for this text (used to size fascia logos and pylon panels)
  function aspect(s) { const n = Math.max(s.text.length, (s.sub || '').length * 0.55); return clamp(1.5 + n * 0.5 + (s.icon ? 0.9 : 0), 2.4, 7.5); }

  // ------------------------------------------------------------------ canvas lettering
  function setFont(ctx, px, st) { ctx.font = (st.italic ? 'italic ' : '') + (st.weight || 900) + ' ' + px + 'px ' + (st.family || FONT); if ('letterSpacing' in ctx) ctx.letterSpacing = st.ls ? (st.ls * px).toFixed(1) + 'px' : '0px'; }
  // Largest font size at which txt fits the box mw x mh (ink height); returns metrics for drawing.
  function fit(ctx, txt, mw, mh, st) {
    ctx.direction = HEB.test(txt) ? 'rtl' : 'ltr'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    setFont(ctx, 100, st); let m = ctx.measureText(txt);
    let asc = m.actualBoundingBoxAscent, desc = m.actualBoundingBoxDescent; if (!(asc + desc > 0)) { asc = 72; desc = 2; }
    const tw = Math.max(m.width, 1), px = Math.max(5, Math.floor(100 * Math.min(mw / tw, mh / (asc + desc))));
    setFont(ctx, px, st); m = ctx.measureText(txt);
    asc = m.actualBoundingBoxAscent; desc = m.actualBoundingBoxDescent; if (!(asc + desc > 0)) { asc = px * 0.72; desc = px * 0.02; }
    return { px, w: m.width, asc, desc, h: asc + desc, dx: ((m.actualBoundingBoxLeft || 0) - (m.actualBoundingBoxRight || 0)) / 2 };
  }
  // Draws txt centred on (cx, cy) as large as fits mw x mh. Hebrew is laid out right-to-left by the canvas.
  // st: { weight, family, italic, color, ls, stroke: colour, shadow: colour }. Returns the fit.
  function label(ctx, txt, cx, cy, mw, mh, st) {
    st = st || {}; txt = String(txt == null ? '' : txt); if (!txt) return { px: 0, w: 0, asc: 0, desc: 0, h: 0, dx: 0 };
    ctx.save();
    const f = fit(ctx, txt, mw, mh, st), x = cx + f.dx, y = cy + (f.asc - f.desc) / 2;
    if (st.shadow) { ctx.shadowColor = st.shadow; ctx.shadowBlur = f.px * 0.06; ctx.shadowOffsetY = f.px * 0.05; }
    if (st.stroke) { ctx.lineJoin = 'round'; ctx.lineWidth = f.px * 0.12; ctx.strokeStyle = st.stroke; ctx.strokeText(txt, x, y); }
    ctx.fillStyle = css(st.color || '#000'); ctx.fillText(txt, x, y);
    ctx.restore(); return f;
  }
  function rr(ctx, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  const stMain = s => ({ weight: s.weight || 900, family: s.font || FONT, italic: s.italic, color: s.fg, ls: s.ls, shadow: s.shadow, stroke: s.stroke });
  const stSub = s => ({ weight: s.subWeight || 700, family: s.subFont || s.font || FONT, color: s.subFg || s.fg, ls: s.subLs });
  // Like label, but breaks the text into two balanced lines when that lets the letters be clearly larger.
  function labelFit(ctx, txt, cx, cy, mw, mh, st) {
    txt = String(txt == null ? '' : txt); const f1 = fit(ctx, txt, mw, mh, st), words = txt.split(' ');
    if (words.length < 2 || f1.h > mh * 0.8) return label(ctx, txt, cx, cy, mw, mh, st);
    let bi = 1, bd = Infinity; for (let i = 1; i < words.length; i++) { const d = Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length); if (d < bd) { bd = d; bi = i; } }
    const a = words.slice(0, bi).join(' '), b = words.slice(bi).join(' '), lh = mh * 0.44, fa = fit(ctx, a, mw, lh, st), fb = fit(ctx, b, mw, lh, st), px = Math.min(fa.px, fb.px);
    if (px < f1.px * 1.3) return label(ctx, txt, cx, cy, mw, mh, st);
    const k = px / Math.max(fa.px, fb.px), hh = lh * (fa.px > fb.px ? px / fa.px : 1) ;
    const ra = label(ctx, a, cx, cy - mh * 0.27, mw, lh * (fa.px > px ? px / fa.px : 1), st), rb = label(ctx, b, cx, cy + mh * 0.27, mw, lh * (fb.px > px ? px / fb.px : 1), st);
    return { px, w: Math.max(ra.w, rb.w), h: mh, asc: ra.asc, desc: rb.desc, dx: 0 };
  }
  // Name and sub-line inside the rect: stacked, or side by side on very wide boards (Hebrew name on the right).
  function textBlock(ctx, x, y, w, h, s, fill) {
    const a = stMain(s), b = stSub(s); fill = fill || 0.64; if (!s.text) return { w: 0, h: 0 };
    if (!s.sub) return labelFit(ctx, s.text, x + w / 2, y + h / 2, w * 0.88, h * fill, a);
    if (w / h > 5.4) {
      const fa = fit(ctx, s.text, w * 0.6, h * fill, a), fb = fit(ctx, s.sub, w * 0.34, h * fill * 0.56, b), gap = h * 0.4, tot = fa.w + gap + fb.w, x0 = x + (w - tot) / 2;
      const right = HEB.test(s.text);
      label(ctx, s.text, right ? x0 + fb.w + gap + fa.w / 2 : x0 + fa.w / 2, y + h / 2, fa.w + 2, h * fill, a);
      label(ctx, s.sub, right ? x0 + fb.w / 2 : x0 + fa.w + gap + fb.w / 2, y + h / 2 + fa.h * 0.12, fb.w + 2, h * fill * 0.56, b);
      return fa;
    }
    const f = label(ctx, s.text, x + w / 2, y + h * 0.36, w * 0.88, h * 0.44, a);
    label(ctx, s.sub, x + w / 2, y + h * 0.795, w * 0.86, h * 0.225, b);
    return f;
  }
  // Generic pictograms for the game's own shops (never used for real brands).
  const ICONS = {
    cross(ctx, cx, cy, r, c) { ctx.fillStyle = c; rr(ctx, cx - r * 0.32, cy - r, r * 0.64, 2 * r, r * 0.1); ctx.fill(); rr(ctx, cx - r, cy - r * 0.32, 2 * r, r * 0.64, r * 0.1); ctx.fill(); },
    target(ctx, cx, cy, r, c) { ctx.strokeStyle = c; ctx.lineWidth = r * 0.16; for (const k of [0.9, 0.5]) { ctx.beginPath(); ctx.arc(cx, cy, r * k, 0, 2 * PI); ctx.stroke(); } ctx.fillStyle = c; ctx.beginPath(); ctx.arc(cx, cy, r * 0.14, 0, 2 * PI); ctx.fill(); ctx.fillRect(cx - r * 1.1, cy - r * 0.05, r * 0.5, r * 0.1); ctx.fillRect(cx + r * 0.6, cy - r * 0.05, r * 0.5, r * 0.1); ctx.fillRect(cx - r * 0.05, cy - r * 1.1, r * 0.1, r * 0.5); ctx.fillRect(cx - r * 0.05, cy + r * 0.6, r * 0.1, r * 0.5); },
    gear(ctx, cx, cy, r, c) { ctx.fillStyle = c; ctx.save(); ctx.translate(cx, cy); for (let i = 0; i < 8; i++) { ctx.rotate(PI / 4); ctx.fillRect(-r * 0.2, -r, r * 0.4, r * 0.5); } ctx.beginPath(); ctx.arc(0, 0, r * 0.74, 0, 2 * PI); ctx.arc(0, 0, r * 0.3, 0, 2 * PI, true); ctx.fill('evenodd'); ctx.restore(); },
    hanger(ctx, cx, cy, r, c) { ctx.strokeStyle = c; ctx.lineWidth = r * 0.16; ctx.lineJoin = ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(cx, cy - r * 0.25); ctx.lineTo(cx + r, cy + r * 0.45); ctx.lineTo(cx - r, cy + r * 0.45); ctx.closePath(); ctx.stroke(); ctx.beginPath(); ctx.arc(cx, cy - r * 0.58, r * 0.3, PI * 0.5, PI * 1.9, true); ctx.stroke(); },
    slice(ctx, cx, cy, r, c, s) { ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(cx, cy + r); ctx.lineTo(cx - r * 0.8, cy - r * 0.7); ctx.quadraticCurveTo(cx, cy - r * 1.1, cx + r * 0.8, cy - r * 0.7); ctx.closePath(); ctx.fill(); ctx.fillStyle = css(s.bg); for (const p of [[-0.25, -0.35], [0.28, -0.3], [0, 0.2]]) { ctx.beginPath(); ctx.arc(cx + p[0] * r, cy + p[1] * r, r * 0.15, 0, 2 * PI); ctx.fill(); } }
  };
  function stripes(ctx, x, y, w, h, s) { if (s.stripes) for (const t of s.stripes) { ctx.fillStyle = css(t[2]); ctx.fillRect(x, y + h * t[0], w, h * (t[1] - t[0])); } }
  const SHAPES = {
    plain(ctx, x, y, w, h, s) { textBlock(ctx, x, y, w, h, s, s.sub ? 0.64 : 0.6); },
    // name above brand stripes that run along the bottom edge
    band(ctx, x, y, w, h, s) { stripes(ctx, x, y, w, h, s); const top = s.stripes ? s.stripes[0][0] : 1; textBlock(ctx, x, y + h * 0.03, w, h * (top - 0.04), s, 0.74); },
    // name with a tapered underline stroke
    under(ctx, x, y, w, h, s) {
      if (!s.text) return; const wide = w / h > 5.4 && s.sub, f = textBlock(ctx, x, y, w, s.sub ? h : h * 0.9, s); if (wide) return;
      const cx = x + w / 2, yy = y + h * (s.sub ? 0.635 : 0.82), hw = Math.min(w * 0.42, Math.max(f.w * 0.5, w * 0.2)), t = h * 0.035;
      ctx.fillStyle = css(s.accent); ctx.beginPath(); ctx.moveTo(cx - hw, yy); ctx.quadraticCurveTo(cx, yy - t * 1.6, cx + hw, yy); ctx.quadraticCurveTo(cx, yy + t * 0.6, cx - hw, yy); ctx.fill();
    },
    // name inside a rounded lozenge of the accent colour, thin second-colour stroke below
    pill(ctx, x, y, w, h, s) {
      if (!s.text) return; const hasSub = !!s.sub, mh = h * (hasSub ? 0.5 : 0.62), f = fit(ctx, s.text, w * 0.76, mh * 0.6, stMain(s)), ph = Math.min(mh, f.h * 2.2), pw = Math.min(w * 0.94, f.w + ph * 1.0), px = x + (w - pw) / 2, py = y + (hasSub ? h * 0.4 : h * 0.47) - ph / 2;
      ctx.fillStyle = css(s.accent); rr(ctx, px, py, pw, ph, ph * 0.5); ctx.fill();
      label(ctx, s.text, x + w / 2, py + ph / 2, w * 0.76, mh * 0.6, stMain(s));
      if (s.accent2) { ctx.fillStyle = css(s.accent2); rr(ctx, px + pw * 0.14, py + ph + h * 0.05, pw * 0.72, h * 0.05, h * 0.025); ctx.fill(); }
      if (hasSub) label(ctx, s.sub, x + w / 2, y + h * 0.86, w * 0.8, h * 0.14, Object.assign(stSub(s), { color: s.subFg || s.accent }));
    },
    frame(ctx, x, y, w, h, s) { if (!s.text) return; const i = h * 0.09; ctx.strokeStyle = css(s.accent); ctx.lineWidth = Math.max(2, h * 0.022); rr(ctx, x + i, y + i, w - 2 * i, h - 2 * i, h * 0.05); ctx.stroke(); textBlock(ctx, x + i, y + i, w - 2 * i, h - 2 * i, s, 0.62); },
    // classic double border with corner dots
    plaque(ctx, x, y, w, h, s) {
      if (!s.text) return; const i = h * 0.075, j = h * 0.125; ctx.strokeStyle = css(s.accent); ctx.lineWidth = Math.max(2, h * 0.026); ctx.strokeRect(x + i, y + i, w - 2 * i, h - 2 * i);
      ctx.lineWidth = Math.max(1, h * 0.01); ctx.strokeRect(x + j, y + j, w - 2 * j, h - 2 * j); ctx.fillStyle = css(s.accent);
      for (const p of [[x + i, y + i], [x + w - i, y + i], [x + i, y + h - i], [x + w - i, y + h - i]]) { ctx.beginPath(); ctx.arc(p[0], p[1], h * 0.04, 0, 2 * PI); ctx.fill(); }
      textBlock(ctx, x + j, y + j, w - 2 * j, h - 2 * j, s, 0.6);
    },
    // name on the background, sub-line reversed out of an accent band along the bottom
    duo(ctx, x, y, w, h, s) {
      if (!s.sub || s._fascia || w / h > 5.4) { ctx.fillStyle = css(s.accent); ctx.fillRect(x, y + h * 0.88, w, h * 0.12); textBlock(ctx, x, y, w, h * 0.88, s, 0.62); return; }
      const bh = h * 0.3; ctx.fillStyle = css(s.accent); ctx.fillRect(x, y + h - bh, w, bh);
      labelFit(ctx, s.text, x + w / 2, y + (h - bh) / 2, w * 0.84, (h - bh) * 0.62, stMain(s)); label(ctx, s.sub, x + w / 2, y + h - bh / 2, w * 0.88, bh * 0.56, stSub(s));
    },
    // pictogram block on one side (generic shops)
    icon(ctx, x, y, w, h, s) {
      stripes(ctx, x, y, w, h, s); if (!s.text) return; const hh = s.stripes ? h * s.stripes[0][0] : h;
      if (w / hh < 2.3) { (ICONS[s.icon] || ICONS.cross)(ctx, x + w / 2, y + hh * 0.3, hh * 0.19, css(s.accent), s); textBlock(ctx, x, y + hh * 0.52, w, hh * 0.46, s, 0.7); return; }
      const r = hh * 0.27, right = HEB.test(s.text), bw = hh * 0.95, cx = right ? x + w - bw * 0.56 : x + bw * 0.56;
      (ICONS[s.icon] || ICONS.cross)(ctx, cx, y + hh / 2, r, css(s.accent), s);
      textBlock(ctx, right ? x + w * 0.02 : x + bw, y, w - bw - w * 0.02, hh, s, 0.6);
    },
    // awning-style stripes top and bottom
    stripes(ctx, x, y, w, h, s) {
      const bh = h * 0.13, n = Math.max(6, Math.round(w / (bh * 1.4)));
      for (let i = 0; i < n; i++) { ctx.fillStyle = css(i % 2 ? s.accent2 || '#FFFFFF' : s.accent); ctx.fillRect(x + w * i / n, y, w / n + 1, bh); ctx.fillRect(x + w * i / n, y + h - bh, w / n + 1, bh); }
      textBlock(ctx, x, y + bh, w, h - 2 * bh, s, 0.66);
    }
  };
  // Soft top-light / bottom-shade so flat colours look like a lit sign face
  function sheen(ctx, x, y, w, h) { const g = ctx.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, 'rgba(255,255,255,.10)'); g.addColorStop(0.45, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,.11)'); ctx.fillStyle = g; ctx.fillRect(x, y, w, h); }
  // Paints a brand board on (0, 0, W, H). o.frame: cabinet frame as a fraction of the short side (0 = full bleed).
  function paintSign(ctx, W, H, s, o) {
    o = o || {}; const fr = o.frame === 0 ? 0 : Math.max(2, Math.round(Math.min(W, H) * (o.frame || 0.035)));
    ctx.save(); ctx.fillStyle = css(s.edge || '#2B2D31'); ctx.fillRect(0, 0, W, H);
    const w = W - 2 * fr, h = H - 2 * fr; if (fr) { rr(ctx, fr, fr, w, h, Math.min(w, h) * 0.05); ctx.clip(); }
    ctx.fillStyle = css(s.bg); ctx.fillRect(fr, fr, w, h);
    (SHAPES[s.shape] || SHAPES.plain)(ctx, fr, fr, w, h, o.blank ? Object.assign({}, s, { text: '', sub: '' }) : s);
    sheen(ctx, fr, fr, w, h); ctx.restore();
  }

  // ------------------------------------------------------------------ canvas atlas (one per landmark)
  class Atlas {
    constructor(W, H) {
      this.W = W; this.H = H || 2048; this.cv = document.createElement('canvas'); this.cv.width = W; this.cv.height = this.H; this.ctx = this.cv.getContext('2d');
      this.free = [{ x: 0, y: 0, w: W, h: this.H }]; this.map = new Map(); this.maxY = 0; this.ctx.fillStyle = '#808080'; this.ctx.fillRect(0, 0, W, this.H);
    }
    // Reserves and paints a tile once per key; paint(ctx, w, h) draws in tile pixels. Returns the rect.
    tile(key, w, h, paint) {
      let r = this.map.get(key); if (r) return r;
      w = Math.max(4, Math.round(w)); h = Math.max(4, Math.round(h)); const P = 2, W = w + 2 * P, H = h + 2 * P;
      let bi = -1, bs = Infinity;
      for (let i = 0; i < this.free.length; i++) { const f = this.free[i]; if (f.w >= W && f.h >= H) { const sc = f.y * 8192 + Math.min(f.w - W, f.h - H); if (sc < bs) { bs = sc; bi = i; } } }
      if (bi < 0) { console.warn('LANDMARKS: sign atlas is full, tile dropped: ' + key); r = this.map.values().next().value || { x: 0, y: 0, w: 4, h: 4 }; this.map.set(key, r); return r; }
      const f = this.free[bi]; this.free.splice(bi, 1);
      if (f.w - W >= f.h - H) { this.free.push({ x: f.x + W, y: f.y, w: f.w - W, h: f.h }, { x: f.x, y: f.y + H, w: W, h: f.h - H }); }
      else { this.free.push({ x: f.x + W, y: f.y, w: f.w - W, h: H }, { x: f.x, y: f.y + H, w: f.w, h: f.h - H }); }
      r = { x: f.x + P, y: f.y + P, w, h }; this.map.set(key, r); this.maxY = Math.max(this.maxY, f.y + H);
      const c = this.ctx; c.save(); c.translate(r.x, r.y); c.beginPath(); c.rect(0, 0, w, h); c.clip(); paint(c, w, h); c.restore();
      // bleed the edge pixels into the gutter so mip-maps do not pick up neighbours
      c.drawImage(this.cv, r.x, r.y, w, 1, r.x, r.y - P, w, P); c.drawImage(this.cv, r.x, r.y + h - 1, w, 1, r.x, r.y + h, w, P);
      c.drawImage(this.cv, r.x, r.y - P, 1, H, r.x - P, r.y - P, P, H); c.drawImage(this.cv, r.x + w - 1, r.y - P, 1, H, r.x + w, r.y - P, P, H);
      return r;
    }
    finish() {
      const H = Math.max(64, pow2(this.maxY));
      if (H < this.H) { const cv = document.createElement('canvas'); cv.width = this.W; cv.height = H; cv.getContext('2d').drawImage(this.cv, 0, 0); this.cv = cv; this.H = H; }
      this.ctx = null; this.free = null;
      const t = new T.CanvasTexture(this.cv); t.encoding = T.sRGBEncoding; t.anisotropy = 4; this.tex = t; return t;
    }
  }

  // ------------------------------------------------------------------ materials
  let MAT = null;
  function mats() {
    if (MAT) return MAT;
    MAT = {
      op: new T.MeshLambertMaterial({ vertexColors: true }),
      opD: new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }),
      glass: new T.MeshPhongMaterial({ color: lin(0x17303f), transparent: true, opacity: 0.36, shininess: 110, specular: lin(0x9fb6c8), depthWrite: false }),
      water: new T.MeshPhongMaterial({ color: lin(0x2fb3e3), transparent: true, opacity: 0.74, shininess: 120, specular: lin(0xcfefff), depthWrite: false })
    };
    return MAT;
  }
  // Vertex-coloured Lambert whose 'glow' attribute (rgb) is added as emission, scaled by the night factor of its group
  // (plus a small constant, so interiors and soffits do not look dead by day).
  function litMat() {
    const m = new T.MeshLambertMaterial({ vertexColors: true }), u = { value: 0 }; m.userData.night = u;
    m.onBeforeCompile = s => {
      s.uniforms.uNight = u;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 glow;\nvarying vec3 vGlow;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vGlow;\nuniform float uNight;').replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive + vGlow * (0.16 + uNight);');
    };
    m.customProgramCacheKey = () => 'lmk-lit';
    return m;
  }
  const signMat = tex => new T.MeshLambertMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: SIGN_DAY });

  // ------------------------------------------------------------------ kit: one landmark under construction
  class Kit {
    constructor(name, atlasW) {
      this.name = name; this.op = new Geo('op'); this.lit = new Geo('lit'); this.gl = new Geo('glass'); this.sg = new Geo('sign'); this.all = [this.op, this.lit, this.gl, this.sg];
      this.atW = atlasW || 1024; this.at = null; this.obs = []; this.door = null; this.M = null; this.st = []; this.parts = {}; this.ud = {};
    }
    push(x, y, z, ry, rx, rz) { for (const g of this.all) g.push(x, y, z, ry, rx, rz); this.st.push(this.M); this.M = this.op.M; return this; }
    pop() { for (const g of this.all) g.pop(); this.M = this.st.pop(); return this; }
    tile(key, w, h, paint) { if (!this.at) this.at = new Atlas(this.atW); return this.at.tile(key, w, h, paint); }
    // local point -> landmark frame
    pt(x, z) { if (!this.M) return [x, z]; const e = this.M.elements; return [e[0] * x + e[8] * z + e[12], e[2] * x + e[10] * z + e[14]]; }
    // Collision box in the current frame: centre, half length along local X, half width along Z, height, angle of the length axis.
    ob(x, z, hl, hw, h, ang, extra) {
      const p = this.pt(x, z), e = this.M ? this.M.elements : null, a = (ang || 0) + (e ? Math.atan2(e[2], e[0]) : 0);
      const o = { x: +p[0].toFixed(3), z: +p[1].toFixed(3), hl, hw, ang: +a.toFixed(4), h }; if (extra) Object.assign(o, extra); this.obs.push(o); return o;
    }
    setDoor(x, z) { const p = this.pt(x, z); this.door = { x: +p[0].toFixed(3), z: +p[1].toFixed(3) }; }
    // Sign face: quad centred on (x, y, z) facing +Z of the current frame. o: { ry, rx, back: distance to a second face looking -Z, st }
    face(rect, x, y, z, w, h, o) {
      o = o || {}; const S = this.sg, rot = o.ry || o.rx; if (rot) { this.push(x, y, z, o.ry || 0, o.rx || 0); x = y = z = 0; }
      S.squad([x - w / 2, y - h / 2, z], [x + w / 2, y - h / 2, z], [x + w / 2, y + h / 2, z], [x - w / 2, y + h / 2, z], rect, o.st);
      if (o.back != null) S.squad([x + w / 2, y - h / 2, z - o.back], [x - w / 2, y - h / 2, z - o.back], [x - w / 2, y + h / 2, z - o.back], [x + w / 2, y + h / 2, z - o.back], o.rect2 || rect, o.st);
      if (rot) this.pop(); return this;
    }
    // Sign board: cabinet box (depth o.d) with the painted face in front (and behind with o.back). (x, y, z) = centre.
    // s = brand key / spec, or o.paint(ctx, w, h) with o.key for a custom face.
    board(s, x, y, z, w, h, o) {
      o = o || {}; const d = o.d == null ? 0.14 : o.d, ppm = o.ppm || 140, pw = Math.round(clamp(w * ppm, 24, this.atW - 8)), ph = Math.round(clamp(pw * h / w, 12, 1000));
      let r;
      if (o.paint) r = this.tile(o.key, pw, ph, o.paint); else { s = brand(s); r = this.tile('b:' + s.key + ':' + pw + 'x' + ph + (o.frame === 0 ? 'f' : ''), pw, ph, (c, a, b) => paintSign(c, a, b, s, { frame: o.frame })); }
      this.push(x, y, z, o.ry || 0, o.rx || 0);
      if (d > 0) (o.lit ? this.lit : this.op).box(0, -h / 2, 0, w, h, d, o.edge == null ? 0x2b2d31 : o.edge, { no: o.back ? 'fk' : 'f' });
      this.face(r, 0, 0, d / 2 + (d > 0 ? 0 : 0.012), w, h, o.back ? { back: d + (d > 0 ? 0 : 0.024) } : null);
      this.pop(); return r;
    }
    finish(size, extra) {
      const at = this.at; if (at) at.finish();
      const t = { name: this.name, op: this.op.build(), lit: this.lit.build(), glass: this.gl.build(), signs: at && this.sg.p.length ? this.sg.build(at) : null,
        tex: at ? at.tex : null, obs: this.obs, door: this.door, size, parts: this.parts, ud: this.ud };
      if (extra) Object.assign(t, extra);
      return t;
    }
  }
  const TPL = new Map(), LIVE = [];
  function mesh(g, geo, mat, name, shadow) { if (!geo) return null; const k = new T.Mesh(geo, mat); k.name = name; k.castShadow = k.receiveShadow = !!shadow; g.add(k); return k; }
  // New group from a (cached) template; geometries and the atlas are shared, the two night materials are per group.
  function assemble(t) {
    const g = new T.Group(), m = mats(), ud = g.userData; g.name = t.name;
    mesh(g, t.op, m.op, 'op', true);
    const lit = mesh(g, t.lit, t.lit ? litMat() : null, 'lit', true);
    const gl = mesh(g, t.glass, m.glass, 'glass', false); if (gl) gl.renderOrder = 2;
    const sg = mesh(g, t.signs, t.signs ? signMat(t.tex) : null, 'signs', false);
    ud.obstacles = t.obs.map(o => Object.assign({}, o)); ud.door = t.door ? { x: t.door.x, z: t.door.z } : null; ud.size = { w: t.size.w, d: t.size.d, h: t.size.h };
    ud.night = 0; ud.atlas = t.tex;
    ud.setNight = k => { k = clamp(+k || 0, 0, 1); ud.night = k; if (lit) lit.material.userData.night.value = k; if (sg) sg.material.emissiveIntensity = SIGN_DAY + (SIGN_NIGHT - SIGN_DAY) * k; };
    for (const k in t.ud) ud[k] = typeof t.ud[k] === 'object' && t.ud[k] ? JSON.parse(JSON.stringify(t.ud[k])) : t.ud[k];
    if (t.post) t.post(g, t, m);
    LIVE.push(g); return g;
  }
  function cached(key, build) { let t = TPL.get(key); if (!t) TPL.set(key, t = build()); return assemble(t); }

  // ------------------------------------------------------------------ public sign helpers
  const TEXC = new Map();
  function signTexture(s, pxW, pxH) {
    s = brand(s); pxW = Math.round(pxW || 512); pxH = Math.round(pxH || 128); const k = s.key + ':' + pxW + 'x' + pxH; let t = TEXC.get(k); if (t) return t;
    const cv = document.createElement('canvas'); cv.width = pxW; cv.height = pxH; paintSign(cv.getContext('2d'), pxW, pxH, s);
    t = new T.CanvasTexture(cv); t.encoding = T.sRGBEncoding; t.anisotropy = 4;
    if (pow2(pxW) !== pxW || pow2(pxH) !== pxH) { t.generateMipmaps = false; t.minFilter = T.LinearFilter; }
    TEXC.set(k, t); return t;
  }
  const UNIT = { W: 1, H: 1 }, FULL = { x: 0, y: 0, w: 1, h: 1 };
  // Sign board mesh: box 0.12 m deep, painted face on +Z, origin at its centre. opts: { depth, double: face on -Z too, px: texture height }
  function sign(s, w, h, opts) {
    s = brand(s); opts = opts || {}; w = w || 3; h = h || +(w / aspect(s)).toFixed(2); const d = opts.depth || 0.12;
    const key = 'sign:' + s.key + ':' + w + 'x' + h + ':' + d + (opts.double ? 'd' : '');
    let t = TPL.get(key);
    if (!t) {
      const ch = pow2(clamp(opts.px || h * 170, 64, 512)), cw = pow2(clamp(ch * w / h * 0.75, 64, 1024)), lw = ch * w / h;
      const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch; const ctx = cv.getContext('2d'); ctx.scale(cw / lw, 1); paintSign(ctx, lw, ch, s);
      const tex = new T.CanvasTexture(cv); tex.encoding = T.sRGBEncoding; tex.anisotropy = 4;
      const G = new Geo('sign'), x = w / 2, y = h / 2, z = d / 2, E = [0.004, 0.5, 0.004, 0.5];
      G.squad([-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z], FULL);
      G.squad([x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z], FULL, opts.double ? null : E);
      G.squad([x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z], FULL, E); G.squad([-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z], FULL, E);
      G.squad([-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z], FULL, E); G.squad([-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z], FULL, E);
      TPL.set(key, t = { geo: G.build(UNIT), tex });
    }
    const m = new T.Mesh(t.geo, signMat(t.tex)), ud = m.userData; m.name = 'sign:' + s.key;
    ud.obstacles = []; ud.door = null; ud.size = { w, d, h }; ud.night = 0;
    ud.setNight = k => { k = clamp(+k || 0, 0, 1); ud.night = k; m.material.emissiveIntensity = SIGN_DAY + (SIGN_NIGHT - SIGN_DAY) * k; };
    LIVE.push(m); return m;
  }

  // ------------------------------------------------------------------ props (drawn into a kit at a local position)
  function pTable(K, x, z, o) {
    o = o || {}; const O = K.op, s = o.s || 0.75, c = o.col == null ? C.woodL : o.col, h = o.h || 0.74;
    if (o.round) O.cyl(x, h - 0.04, z, s / 2, 0.04, 8, c, { cap: 2, flat: true }); else O.box(x, h - 0.04, z, s, 0.04, s, c);
    O.box(x, 0.03, z, 0.07, h - 0.07, 0.07, C.dark, { no: 'tb' }); O.box(x, 0, z, 0.4, 0.03, 0.4, C.dark);
    if (!o.noObs) K.ob(x, z, s / 2, s / 2, h, 0);
  }
  // Chair whose sitter looks along +Z of the chair (turn it with ry)
  function pChair(K, x, z, ry, col, legs) {
    K.push(x, 0, z, ry); const O = K.op, lc = legs == null ? C.dark : legs;
    O.box(0, 0.42, 0, 0.42, 0.04, 0.42, col, { no: '' }); O.box(0, 0.46, -0.19, 0.42, 0.4, 0.04, col, { no: 'b' });
    for (const a of [-0.18, 0.18]) for (const b of [-0.18, 0.18]) O.box(a, 0, b, 0.035, 0.42, 0.035, lc, { no: 'tb' });
    K.pop();
  }
  // Parasol: n-sided canopy in alternating colours on a pole
  function pUmbrella(K, x, z, r, h, c1, c2, n) {
    const O = K.op; n = n || 8; c2 = c2 == null ? c1 : c2; const yr = h - r * 0.34, a0 = n === 4 ? PI / 4 : 0;
    O.box(x, 0, z, 0.36, 0.07, 0.36, C.dark); O.box(x, 0.07, z, 0.05, h - 0.02, 0.05, C.alu, { no: 'tb' });
    for (let i = 0; i < n; i++) {
      const a = a0 + i / n * 2 * PI, b = a0 + (i + 1) / n * 2 * PI, p0 = [x + r * Math.cos(a), yr, z + r * Math.sin(a)], p1 = [x + r * Math.cos(b), yr, z + r * Math.sin(b)], top = [x, h, z], c = i % 2 ? c2 : c1;
      O.tri(p1, p0, top, c); O.tri(p0, p1, [x, h - 0.06, z], shade(c, 0.62));
      O.quad([p0[0], yr - 0.1, p0[2]], [p1[0], yr - 0.1, p1[2]], p1, p0, c);
    }
  }
  function shrub(G, x, y, z, r, rnd, kind) {
    const pal = kind === 'flower' ? [C.leafD, C.leaf] : [C.leafD, C.leafL];
    G.blob(x, y + r * 0.7, z, r, r * 0.8, r, pal[0], pal[1], rnd, r < 0.4);
  }
  // Planter box with shrubs (w along X)
  function pPlanter(K, x, z, w, d, h, col, rnd, o) {
    const O = K.op; o = o || {}; O.box(x, 0, z, w, h, d, col, { top: C.soil });
    const n = Math.max(1, Math.round(Math.max(w, d) / 0.7)), along = w >= d;
    for (let i = 0; i < n; i++) { const t = (i + 0.5) / n - 0.5, r = Math.min(w, d) * (0.52 + rnd() * 0.18); shrub(O, x + (along ? t * (w - 0.2) : 0), h - 0.08, z + (along ? 0 : t * (d - 0.2)), r * (o.big || 1), rnd); }
    if (o.flowers) for (let i = 0; i < n * 2; i++) { const sd = i % 2 ? 0.36 : -0.36; O.blob(x + (along ? (rnd() - 0.5) * w * 0.85 : sd * w), h + 0.05 + rnd() * 0.08, z + (along ? sd * d : (rnd() - 0.5) * d * 0.85), 0.07, 0.06, 0.07, o.flowers, shade(o.flowers, 1.3), null, 2); }
    if (!o.noObs) K.ob(x, z, w / 2, d / 2, h + 0.4, 0);
  }
  function pBin(K, x, z, col, ry) { const O = K.op; K.push(x, 0, z, ry || 0); O.box(0, 0, 0, 0.44, 0.82, 0.44, col); O.box(0, 0.82, 0, 0.5, 0.1, 0.5, shade(col, 0.6)); O.box(0, 0.62, 0.222, 0.26, 0.1, 0.01, C.black, { no: 'kb' }); K.pop(); K.ob(x, z, 0.25, 0.25, 0.92, 0); }
  function pBench(K, x, z, ry, w, col) {
    K.push(x, 0, z, ry || 0); const O = K.op; w = w || 1.6; col = col == null ? C.wood : col;
    O.box(0, 0.42, 0, w, 0.05, 0.42, col, { no: '' }); O.box(0, 0.6, -0.2, w, 0.3, 0.05, col, { no: '' });
    for (const a of [-w / 2 + 0.14, w / 2 - 0.14]) { O.box(a, 0, 0, 0.06, 0.42, 0.4, C.steelD, { no: 'tb' }); O.box(a, 0.47, -0.2, 0.06, 0.45, 0.05, C.steelD, { no: 'b' }); }
    K.ob(0, 0, w / 2, 0.25, 0.9, 0); K.pop();
  }
  // Post lamp with a lit head (glows at night)
  function pLamp(K, x, z, h, col) {
    const O = K.op, L = K.lit; O.cyl(x, 0, z, 0.05, h, 5, col == null ? C.steelD : col, { cap: 0, r2: 0.035 });
    L.glow(0xfff0c8, 1.6); L.box(x, h, z, 0.26, 0.16, 0.26, 0xfff6dc); L.glow(0); O.box(x, h + 0.16, z, 0.32, 0.04, 0.32, C.steelD);
  }
  function pBollard(K, x, z, col, h) { K.op.cyl(x, 0, z, 0.075, h || 0.9, 6, col == null ? C.yellow : col); }
  // Flag: white with two blue stripes and a six-point star made of two triangles; hoist at (x, y top, z), flying toward +X.
  // dbl: emit both windings (for single-sided materials).
  function pFlag(G, x, y, z, len, hgt, dbl, seed) {
    const n = 6, W = 0xf7f7f5, B = 0x1b4fb0, rows = [[0, 0.14, W], [0.14, 0.28, B], [0.28, 0.72, W], [0.72, 0.86, B], [0.86, 1, W]], ph = (seed || 0) * 1.7;
    const zz = t => Math.sin(t * 5.2 + ph) * 0.07 * len * (0.25 + t * 0.75) / 1.5, yy = t => -t * t * 0.07 * hgt;
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n, x0 = x + t0 * len, x1 = x + t1 * len;
      for (const r of rows) {
        const a = [x0, y - r[1] * hgt + yy(t0), z + zz(t0)], b = [x1, y - r[1] * hgt + yy(t1), z + zz(t1)], c = [x1, y - r[0] * hgt + yy(t1), z + zz(t1)], d = [x0, y - r[0] * hgt + yy(t0), z + zz(t0)];
        G.quad(a, b, c, d, r[2]); if (dbl) G.quad(b, a, d, c, r[2]);
      }
    }
    const cx = x + len * 0.5, cy = y - hgt * 0.5 + yy(0.5), cz = z + zz(0.5), R = hgt * 0.17, e = 0.012;
    for (const s of [1, -1]) for (const side of [1, -1]) {
      const pts = [0, 1, 2].map(k => { const a = s * PI / 2 + k * 2 * PI / 3; return [cx + R * Math.cos(a), cy + R * Math.sin(a), cz + side * e]; });
      if (side > 0) G.tri(pts[0], pts[1], pts[2], B); else if (dbl || true) G.tri(pts[0], pts[2], pts[1], B);
    }
  }
  function pFlagPole(K, x, z, h, seed) {
    const O = K.op; O.box(x, 0, z, 0.5, 0.18, 0.5, C.stoneD); O.cyl(x, 0.18, z, 0.055, h - 0.18, 6, C.greyL, { r2: 0.035, cap: 0 }); O.blob(x, h + 0.05, z, 0.08, 0.08, 0.08, C.gold, C.gold, null, 2);
    pFlag(O, x + 0.04, h - 0.08, z, h * 0.2, h * 0.14, true, seed); K.ob(x, z, 0.25, 0.25, h, 0);
  }

  // ------------------------------------------------------------------ building pieces
  // Wall in the plane z (facing +Z) with rectangular holes [[xa, xb, ya, yb], ...] sorted by x.
  function wallHoles(G, x0, x1, y0, y1, z, holes, col, col2) {
    let x = x0; const q = (a, b, c, d) => { if (b - a > 0.001 && d - c > 0.001) G.quad([a, c, z], [b, c, z], [b, d, z], [a, d, z], col, col2 == null ? col : col2); };
    for (const h of holes) { q(x, h[0], y0, y1); q(h[0], h[1], y0, h[2]); q(h[0], h[1], h[3], y1); x = h[1]; }
    q(x, x1, y0, y1);
  }
  const PAL = {
    market: [0xd8342b, 0xf2c230, 0x3f9a46, 0xf08a1c, 0x2f6fc0, 0xf4f1e8], pharmacy: [0xf4f4f1, 0x8fc4e8, 0xf2a7c0, 0x9fd9b6, 0x2f6fc0, 0xe4002b], books: [0xc0392b, 0x2e6da4, 0xe8b830, 0x3d8b52, 0x7b4a9c, 0xf1ece0, 0xe07a2c],
    wine: [0x5a1426, 0x2f4a2a, 0xc9a24b, 0x1b1b1d, 0x7a1f2b], kiosk: [0xe8452c, 0xf2c230, 0x2f9fd8, 0x48b04a, 0xf4f1e8, 0xe8409a], fashion: [0x1b1b1d, 0xf1ece0, 0xd4487a, 0x2e6da4, 0xc9a45c, 0x8a2f3a],
    butcher: [0xb8323a, 0xd96a6f, 0xf1d9d2, 0x8f2028], plain: [0xcfc8ba, 0x9aa7b4, 0xe9e3d6]
  };
  // Lit interior items seen through a shop window: shelves with products, counters, mannequins...
  function interior(K, xa, xb, yf, y1, zb, zf, kind, rnd, ac) {
    const L = K.lit, w = xb - xa; if (w < 0.5) return;
    const n = Math.max(1, Math.round(w / 1.35)), uw = w / n, pal = PAL[kind] || PAL.market, pick = () => pal[(rnd() * pal.length) | 0];
    L.glow('self', 0.95);
    for (let i = 0; i < n; i++) {
      const cx = xa + (i + 0.5) * uw, x0 = cx - uw / 2 + 0.07, x1 = cx + uw / 2 - 0.07, z = zb + 0.015;
      if (kind === 'cafe' || kind === 'fastfood' || kind === 'restaurant') {
        L.box(cx, yf, zb + Math.min(0.3, (zf - zb) * 0.4), uw + 0.02, 1.02, Math.min(0.3, (zf - zb) * 0.5), kind === 'cafe' ? 0x4a3323 : 0xe9e3d6, { top: kind === 'cafe' ? 0x2b2b2d : 0xb9bec4, no: 'kb' });
        L.quad([x0, 1.95, z], [x1, 1.95, z], [x1, Math.min(y1 - 0.12, 2.55), z], [x0, Math.min(y1 - 0.12, 2.55), z], 0x1d1d1f);
        L.glow(kind === 'cafe' ? 0xfff0d0 : 0xffffff, 1.25);
        for (let k = 0; k < 2; k++) { const a = x0 + 0.08 + k * (x1 - x0 - 0.1) / 2, b = a + (x1 - x0 - 0.26) / 2; L.quad([a, 2.02, z + 0.01], [b, 2.02, z + 0.01], [b, Math.min(y1 - 0.2, 2.48), z + 0.01], [a, Math.min(y1 - 0.2, 2.48), z + 0.01], kind === 'cafe' ? 0xe9dcc0 : pick()); }
        L.glow(0xffe2a8, 2.2); L.box(cx, y1 - 0.62, zb + (zf - zb) * 0.55, 0.16, 0.14, 0.16, 0xffe9bf, { no: '' }); L.glow('self', 0.95);
        if (i % 2 === 0) L.box(cx - uw * 0.2, yf + 1.02, zb + 0.22, 0.4, 0.34, 0.24, 0xb9bec4, { no: 'b' });
      } else if (kind === 'fashion') {
        const zc = zb + Math.min(0.5, (zf - zb) * 0.5), col = pick(), dark = 0xe8e4dc;
        L.box(cx, yf + 0.06, zc, 0.24, 0.78, 0.14, i % 2 ? col : 0x2b2e38, { no: 'b' }); L.box(cx, yf + 0.84, zc, 0.36, 0.56, 0.18, col, { no: 'b' }); L.box(cx, yf + 1.44, zc, 0.15, 0.2, 0.15, dark, { no: 'b' });
        L.box(cx, yf, zc, 0.5, 0.06, 0.34, 0xf4f1e8);
        for (let k = 0; k < 4; k++) { const a = x0 + (x1 - x0) * k / 4; L.quad([a + 0.02, 0.95, z], [a + (x1 - x0) / 4 - 0.02, 0.95, z], [a + (x1 - x0) / 4 - 0.02, 1.75, z], [a + 0.02, 1.75, z], pick()); }
      } else if (kind === 'bank' || kind === 'office' || kind === 'clinic' || kind === 'post') {
        L.quad([x0 - 0.07, 1.25, z], [x1 + 0.07, 1.25, z], [x1 + 0.07, 1.6, z], [x0 - 0.07, 1.6, z], ac);
        L.box(cx, yf, zb + Math.min(0.3, (zf - zb) * 0.45), uw * 0.72, 0.78, Math.min(0.3, (zf - zb) * 0.4), 0xd9d2c4, { top: 0xf4f1e8, no: 'kb' });
        if (i % 2) L.quad([cx - 0.3, 1.72, z], [cx + 0.3, 1.72, z], [cx + 0.3, 2.3, z], [cx - 0.3, 2.3, z], 0xf4f1e8);
      } else {                                              // shelves of products
        L.quad([x0, yf + 0.08, z], [x1, yf + 0.08, z], [x1, Math.min(y1 - 0.25, 2.2), z], [x0, Math.min(y1 - 0.25, 2.2), z], 0xf1ede4);
        const rows = Math.max(2, Math.min(4, Math.floor((Math.min(y1 - 0.25, 2.2) - yf - 0.1) / 0.44)));
        for (let r = 0; r < rows; r++) {
          const ya = yf + 0.16 + r * 0.46, yb = ya + 0.3; let a = x0 + 0.04;
          while (a < x1 - 0.1) { const b = Math.min(x1 - 0.04, a + 0.22 + rnd() * 0.3); L.quad([a, ya, z + 0.012], [b, ya, z + 0.012], [b, yb - rnd() * 0.06, z + 0.012], [a, yb - rnd() * 0.06, z + 0.012], pick()); a = b + 0.025; }
        }
        if (zf - zb > 0.45 && i % 2 === 0) { const zc = zb + (zf - zb) * 0.62; L.box(cx, yf, zc, uw * 0.6, 0.62, 0.3, 0xf1ede4, { no: 'b' }); L.box(cx - uw * 0.14, yf + 0.62, zc, uw * 0.22, 0.2, 0.22, pick(), { no: 'b' }); L.box(cx + uw * 0.14, yf + 0.62, zc, uw * 0.2, 0.28, 0.2, pick(), { no: 'b' }); }
      }
    }
    L.glow(0);
  }
  // Shop glazing in the plane z (facing +Z): glass, dark aluminium frame, riser, and a lit interior 'dep' behind the glass.
  // o: { kind, rnd, door: [xa, xb], frame, mull: mullion spacing, wall, accent, riser: colour, glowK, doorH }
  function glazing(K, x0, x1, y0, y1, z, dep, o) {
    o = o || {}; const L = K.lit, O = K.op, G = K.gl, fc = o.frame == null ? C.dark : o.frame, t = 0.07, zb = z - dep, rnd = o.rnd || rng(7), d = o.door || null;
    const wall = o.wall == null ? 0xd9d2c4 : o.wall, yf = 0.02, gk = o.glowK == null ? 0.8 : o.glowK, dh = Math.min(y1 - t, o.doorH || 2.25);
    L.glow(WARM, gk);
    L.quad([x0, yf, zb], [x1, yf, zb], [x1, y1, zb], [x0, y1, zb], shade(wall, 0.78), wall);
    L.quad([x0, yf, z], [x0, yf, zb], [x0, y1, zb], [x0, y1, z], shade(wall, 0.7), shade(wall, 0.9)); L.quad([x1, yf, zb], [x1, yf, z], [x1, y1, z], [x1, y1, zb], shade(wall, 0.7), shade(wall, 0.9));
    L.quad([x0, y1, zb], [x1, y1, zb], [x1, y1, z], [x0, y1, z], 0xf4f1e8);
    L.glow(WARM, gk * 0.5); L.quad([x0, yf, z], [x1, yf, z], [x1, yf, zb], [x0, yf, zb], o.floorCol == null ? 0xb4ab9b : o.floorCol);
    const spans = d ? [[x0, d[0]], [d[1], x1]] : [[x0, x1]];
    if (o.kind !== 'none') for (const s of spans) interior(K, s[0] + 0.05, s[1] - 0.05, Math.max(yf, y0 > 0.5 ? y0 - 0.1 : yf), y1, zb, z, o.kind || 'market', rnd, o.accent == null ? C.blue : o.accent);
    // glass and riser
    for (const s of spans) if (s[1] - s[0] > 0.05) {
      G.quad([s[0], y0, z], [s[1], y0, z], [s[1], y1, z], [s[0], y1, z]);
      if (y0 > 0.02 && !o.noRiser) O.box((s[0] + s[1]) / 2, 0, z - 0.02, s[1] - s[0], y0, 0.12, o.riser == null ? C.dark : o.riser, { no: 'kb' });
      O.box((s[0] + s[1]) / 2, y0, z, s[1] - s[0], t, 0.1, fc, { no: 'lrkb' });
      const n = Math.max(1, Math.round((s[1] - s[0]) / (o.mull || 1.5)));
      for (let i = 1; i < n; i++) O.box(s[0] + (s[1] - s[0]) * i / n, y0, z, 0.05, y1 - y0, 0.09, fc, { no: 'tbk' });
    }
    O.box((x0 + x1) / 2, y1 - t, z, x1 - x0, t, 0.1, fc, { no: 'lrk' });
    O.box(x0 + t / 2, 0, z, t, y1, 0.1, fc, { no: 'tbk' }); O.box(x1 - t / 2, 0, z, t, y1, 0.1, fc, { no: 'tbk' });
    if (d) {
      const dw = d[1] - d[0], dc = (d[0] + d[1]) / 2;
      G.quad([d[0], yf, z], [d[1], yf, z], [d[1], y1, z], [d[0], y1, z]);
      O.box(d[0], 0, z, t, y1, 0.11, fc, { no: 'tbk' }); O.box(d[1], 0, z, t, y1, 0.11, fc, { no: 'tbk' }); O.box(dc, dh, z, dw, t, 0.11, fc, { no: 'lrk' });
      O.box(dc, 0, z, dw, 0.05, 0.11, fc, { no: 'lrkb' });
      if (dw > 1.3) { O.box(dc, 0.05, z, 0.05, dh - 0.05, 0.1, fc, { no: 'tbk' }); for (const s of [-1, 1]) O.box(dc + s * 0.1, 0.95, z + 0.06, 0.03, 0.4, 0.03, C.alu, { no: 'k' }); }
      else O.box(d[1] - 0.16, 0.95, z + 0.06, 0.03, 0.4, 0.03, C.alu, { no: 'k' });
    }
  }
  // Fascia band in the plane z, x0..x1, y0..y1, painted in the brand style: plain / stripes run, with name tiles at o.at
  // (fractions of the length, default [0.5]). All quads share two atlas tiles. o: { at, logoW, ppm, back: z of a mirrored copy }
  function fascia(K, s, x0, x1, y0, y1, z, o) {
    o = o || {}; s = brand(s); const h = y1 - y0, W = x1 - x0, ph = Math.round(clamp(h * (o.ppm || 150), 40, 220)), S = K.sg;
    const blank = K.tile('fp:' + s.key + ':' + ph, 8, ph, (c, a, b) => paintSign(c, a, b, s, { frame: 0, blank: true }));
    const lw = Math.min(W, o.logoW || h * aspect(s) * 0.92); let pw = Math.round(lw / h * ph), pl = ph; if (pw > K.atW - 8) { pl = Math.floor(ph * (K.atW - 8) / pw); pw = K.atW - 8; }
    const logo = o.text === false ? null : K.tile('fl:' + s.key + ':' + pw + 'x' + pl, pw, pl, (c, a, b) => paintSign(c, a, b, Object.assign({}, s, { _fascia: 1 }), { frame: 0 }));
    const q = (a, b, r, st) => { if (b - a > 0.005) S.squad([a, y0, z], [b, y0, z], [b, y1, z], [a, y1, z], r, st); }, P = [0.3, 0, 0.7, 1];
    let x = x0;
    if (logo) for (const f of (o.at || [0.5]).slice().sort((a, b) => a - b)) { const a = clamp(x0 + W * f - lw / 2, x0, x1 - lw); q(x, a, blank, P); q(a, a + lw, logo); x = a + lw; }
    q(x, x1, blank, P);
  }
  // Sloped fabric awning with stripes along X and a hanging valance; fixed at (y, z0), projects to z0 + dep, drops by 'drop'.
  function pAwning(K, x0, x1, y, z0, dep, drop, c1, c2, n) {
    const O = K.op, W = x1 - x0; n = c2 == null ? 1 : n || Math.max(2, Math.round(W / 0.5)); const z1 = z0 + dep, yl = y - drop, vh = 0.18;
    for (let i = 0; i < n; i++) {
      const a = x0 + W * i / n, b = x0 + W * (i + 1) / n, c = i % 2 ? c2 : c1;
      O.quad([a, yl, z1], [b, yl, z1], [b, y, z0], [a, y, z0], c); O.quad([b, yl, z1], [a, yl, z1], [a, y, z0], [b, y, z0], shade(c, 0.6));
      O.quad([a, yl - vh, z1], [b, yl - vh, z1], [b, yl, z1], [a, yl, z1], shade(c, 0.9)); O.quad([b, yl - vh, z1], [a, yl - vh, z1], [a, yl, z1], [b, yl, z1], shade(c, 0.6));
    }
    O.tri([x0, yl, z1], [x0, y, z0], [x0, yl, z0], shade(c1, 0.85)); O.tri([x1, yl, z1], [x1, yl, z0], [x1, y, z0], shade(c1, 0.85));
  }
  // Painted faces that are not brand boards
  const PAINT = {
    // fuel price totem: brand head, prices in shekels, shop panel
    prices(s, shop, pr) {
      return (c, W, H) => {
        c.fillStyle = '#1b1d21'; c.fillRect(0, 0, W, H); const hh = H * 0.27;
        c.save(); c.translate(W * 0.04, W * 0.04); paintSign(c, W * 0.92, hh, s, { frame: 0 }); c.restore();
        const rows = pr || [['בנזין 95', '7.42'], ['בנזין 98', '9.36'], ['סולר', '8.15']], y0 = hh + W * 0.08, rh = (H * 0.8 - y0) / rows.length;
        rows.forEach((r, i) => {
          const y = y0 + i * rh; c.fillStyle = '#0c0d0f'; rr(c, W * 0.05, y, W * 0.9, rh * 0.9, W * 0.03); c.fill();
          label(c, r[0], W * 0.5, y + rh * 0.2, W * 0.76, rh * 0.2, { color: '#e8e8e8', weight: 700 });
          label(c, r[1], W * 0.56, y + rh * 0.6, W * 0.6, rh * 0.38, { color: i === 2 ? '#ffd23a' : '#ffffff', weight: 900, family: '"DSEG7 Classic","Heebo","Rubik",Arial,sans-serif' });
          label(c, '₪', W * 0.17, y + rh * 0.62, W * 0.14, rh * 0.22, { color: '#bdbdbd', weight: 700 });
        });
        const y = H * 0.8 + W * 0.02, bh = H - y - W * 0.05;
        c.save(); c.translate(W * 0.05, y); paintSign(c, W * 0.9, bh * 0.62, shop, { frame: 0 }); c.restore();
        c.fillStyle = css(s.fg === '#FFFFFF' ? s.bg : s.fg); c.fillRect(W * 0.05, y + bh * 0.66, W * 0.9, bh * 0.34); label(c, 'פתוח 24/7', W / 2, y + bh * 0.83, W * 0.8, bh * 0.2, { color: '#ffffff', weight: 800 });
      };
    },
    // fuel pump front: brand head, number, display, grade buttons
    pump(s, n) {
      return (c, W, H) => {
        c.fillStyle = '#eef0f2'; c.fillRect(0, 0, W, H); const hh = H * 0.2;
        paintSign(c, W, hh, s, { frame: 0 });
        c.fillStyle = css(s.accent2 || s.fg); c.fillRect(0, hh, W, H * 0.012);
        c.fillStyle = '#15171a'; rr(c, W * 0.1, H * 0.25, W * 0.8, H * 0.24, W * 0.03); c.fill();
        c.fillStyle = '#9fd6a4'; rr(c, W * 0.15, H * 0.275, W * 0.7, H * 0.075, 3); c.fill(); rr(c, W * 0.15, H * 0.365, W * 0.7, H * 0.055, 3); c.fill();
        label(c, '152.80', W * 0.52, H * 0.313, W * 0.5, H * 0.05, { color: '#10240f', weight: 900 }); label(c, '₪', W * 0.22, H * 0.313, W * 0.08, H * 0.04, { color: '#10240f', weight: 800 });
        label(c, '20.59', W * 0.52, H * 0.393, W * 0.4, H * 0.036, { color: '#10240f', weight: 800 }); label(c, 'ליטר', W * 0.25, H * 0.393, W * 0.14, H * 0.026, { color: '#10240f', weight: 700 });
        const g = [['95', '#1f9a48'], ['98', '#1d5fbf'], ['סולר', '#23252a']];
        g.forEach((b, i) => { const x = W * (0.1 + i * 0.28); c.fillStyle = b[1]; rr(c, x, H * 0.53, W * 0.24, H * 0.09, W * 0.02); c.fill(); label(c, b[0], x + W * 0.12, H * 0.575, W * 0.19, H * 0.05, { color: '#fff', weight: 900 }); });
        c.fillStyle = '#c9ccd1'; rr(c, W * 0.1, H * 0.66, W * 0.8, H * 0.12, W * 0.02); c.fill(); c.fillStyle = '#2a2d33'; c.fillRect(W * 0.18, H * 0.705, W * 0.34, H * 0.016);
        c.fillStyle = '#3c4047'; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c.fillRect(W * (0.62 + i * 0.075), H * (0.675 + j * 0.032), W * 0.055, H * 0.022);
        c.fillStyle = css(s.bg); c.beginPath(); c.arc(W * 0.5, H * 0.88, W * 0.16, 0, 2 * PI); c.fill(); label(c, String(n), W * 0.5, H * 0.88, W * 0.2, W * 0.19, { color: s.fg === '#FFFFFF' ? '#fff' : s.fg, weight: 900 });
      };
    },
    // text plate: lines = [[text, colour, relative height]...]
    plate(bg, lines, o) {
      o = o || {};
      return (c, W, H) => {
        c.fillStyle = css(o.edge || bg); c.fillRect(0, 0, W, H); const f = o.edge ? Math.max(2, Math.min(W, H) * 0.04) : 0; c.fillStyle = css(bg); rr(c, f, f, W - 2 * f, H - 2 * f, Math.min(W, H) * (o.round || 0.06)); c.fill();
        if (o.border) { c.strokeStyle = css(o.border); c.lineWidth = Math.max(2, Math.min(W, H) * 0.035); const i = Math.min(W, H) * 0.07; rr(c, i, i, W - 2 * i, H - 2 * i, Math.min(W, H) * 0.05); c.stroke(); }
        let tot = 0; for (const l of lines) tot += l[2] || 1; let y = H * 0.1; const av = H * 0.8;
        for (const l of lines) { const hh = av * (l[2] || 1) / tot; label(c, l[0], W / 2, y + hh / 2, W * 0.84, hh * 0.7, { color: l[1], weight: l[3] || 900, family: o.font }); y += hh; }
        if (o.sheen !== false) sheen(c, 0, 0, W, H);
      };
    },
    // menu board: brand head and a grid of meal tiles with prices
    menu(s, title, items) {
      return (c, W, H) => {
        c.fillStyle = '#1c1d20'; c.fillRect(0, 0, W, H); const hh = H * 0.17; c.fillStyle = css(s.bg); c.fillRect(0, 0, W, hh); label(c, title, W / 2, hh / 2, W * 0.8, hh * 0.56, { color: s.fg, weight: 900 });
        const cols = W > H * 1.2 ? 3 : 2, rows = 3, gw = W / cols, gh = (H - hh) / rows, pal = ['#e8a33a', '#c8502e', '#7db04a', '#e3c16f', '#b5462c', '#f0d9a8'];
        for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
          const x = i * gw + gw * 0.08, y = hh + j * gh + gh * 0.1, w = gw * 0.84, h = gh * 0.8, k = (i * 3 + j) % items.length;
          c.fillStyle = '#2b2d31'; rr(c, x, y, w, h, 5); c.fill();
          c.fillStyle = pal[k % pal.length]; c.beginPath(); c.ellipse(x + w * 0.26, y + h * 0.5, w * 0.17, h * 0.3, 0, 0, 2 * PI); c.fill(); c.fillStyle = pal[(k + 2) % pal.length]; c.fillRect(x + w * 0.1, y + h * 0.44, w * 0.32, h * 0.12);
          label(c, items[k][0], x + w * 0.7, y + h * 0.33, w * 0.5, h * 0.22, { color: '#ffffff', weight: 700 }); label(c, '₪' + items[k][1], x + w * 0.7, y + h * 0.7, w * 0.4, h * 0.26, { color: css(s.accent), weight: 900 });
        }
      };
    }
  };

  // ------------------------------------------------------------------ fuel station
  function pPump(K, x, z, s, n) {
    const L = K.lit, trim = num(s.trim || s.accent);
    K.push(x, 0.2, z);
    L.box(0, 0, 0, 1.02, 0.1, 0.54, C.steelD, { no: 'b' }); L.box(0, 0.1, 0, 0.92, 1.9, 0.46, 0xeef0f2, { no: 'bfk' }); L.box(0, 2.0, 0, 1.02, 0.07, 0.56, trim, { no: '' });
    const ra = K.tile('pump' + n, 160, 330, PAINT.pump(s, n)), rb = K.tile('pump' + (n + 1), 160, 330, PAINT.pump(s, n + 1));
    K.face(ra, 0, 1.05, 0.231, 0.92, 1.9, { back: 0.462, rect2: rb });
    for (const sx of [-1, 1]) for (const [dz, col] of [[-0.11, 0x1f9a48], [0.11, 0x23252a]]) { L.box(sx * 0.5, 0.78, dz, 0.07, 0.36, 0.1, C.black, { no: '' }); L.box(sx * 0.53, 1.02, dz, 0.1, 0.13, 0.12, col, { no: '' }); L.box(sx * 0.54, 0.45, dz, 0.03, 0.36, 0.03, C.black, { no: 'tb' }); }
    K.pop();
  }
  function gasStation(key, opts) {
    opts = opts || {}; const s = brand(key || 'paz'), sh = brand(opts.shopKey || 'yellow'), tr = opts.totemRy == null ? PI / 2 : opts.totemRy;
    return cached('gas:' + s.key + ':' + sh.key + ':' + tr + ':' + JSON.stringify(opts.prices || 0), () => {
      const K = new Kit('gasStation:' + s.key, 1024), O = K.op, L = K.lit, rnd = rng(hash(s.key) + 11), bg = num(s.bg), trim = num(s.trim || s.accent), sbg = num(sh.bg);
      K.tile('totem', 237, 700, PAINT.prices(s, sh, opts.prices)); for (let i = 1; i <= 8; i++) K.tile('pump' + i, 160, 330, PAINT.pump(s, i));   // tall tiles first: the atlas packs into 1024 x 1024
      // forecourt, lit concrete pad under the canopy, kerbs and planting
      O.box(0, 0, 0, 26, 0.03, 16, C.asph);
      L.glow('self', 0.55); L.box(0, 0.03, 3.0, 17.6, 0.012, 9.2, C.concL, { no: 'b' }); L.glow(0);
      O.box(0, 0.03, -7.85, 26, 0.14, 0.3, C.kerb, { no: 'b' });
      for (const sx of [-1, 1]) O.box(sx * 12.85, 0.03, -1.6, 0.3, 0.14, 12.2, C.kerb, { no: 'b' });
      O.box(9.3, 0.03, -7.25, 6.8, 0.1, 0.9, C.soil, { no: 'b' }); O.box(-10.5, 0.03, -7.25, 4.4, 0.1, 0.9, C.soil, { no: 'b' });
      for (let i = 0; i < 6; i++) shrub(O, 6.5 + i * 1.12, 0.1, -7.25, 0.42 + rnd() * 0.14, rnd);
      for (let i = 0; i < 4; i++) shrub(O, -12 + i * 1.05, 0.1, -7.25, 0.42 + rnd() * 0.14, rnd);
      O.box(0, 0.03, 7.6, 9.4, 0.14, 0.7, C.kerb, { no: 'b', top: C.soil });
      for (let i = 0; i < 8; i++) { const x = -4.1 + i * 1.17; O.blob(x, 0.38, 7.6, 0.46, 0.3, 0.32, C.leafD, C.leafL, rnd, true); if (i % 2) for (const dx of [0.42, 0.58, 0.72]) O.blob(x + dx, 0.24 + (dx * 7 % 1) * 0.08, 7.52 + (dx * 13 % 1) * 0.2, 0.09, 0.07, 0.09, 0xd8342b, 0xf2716a, null, 2); }
      for (const z of [-6.5, -4.0, -1.5]) O.box(-10.6, 0.03, z, 4.2, 0.006, 0.1, C.white, { no: 'b' });
      // canopy: deck, lit soffit with light panels, brand fascia on all four sides
      const cz = 3.0, cw = 17, cd = 8.6, cy = 4.9, ct = 0.95;
      O.box(0, cy + ct - 0.05, cz, cw - 0.04, 0.05, cd - 0.04, C.greyL, { no: 'b' });
      L.glow(0xfff8ea, 0.8); L.quad([-cw / 2, cy, cz - cd / 2], [cw / 2, cy, cz - cd / 2], [cw / 2, cy, cz + cd / 2], [-cw / 2, cy, cz + cd / 2], 0xf3f3ef);
      L.glow(0xffffff, 1.7); for (const x of [-6, -2, 2, 6]) for (const z of [0.9, 3.0, 5.1]) L.quad([x - 0.7, cy - 0.006, z - 0.2], [x + 0.7, cy - 0.006, z - 0.2], [x + 0.7, cy - 0.006, z + 0.2], [x - 0.7, cy - 0.006, z + 0.2], 0xffffff); L.glow(0);
      for (const [ry, hw, hd, at] of [[0, cw / 2, cd / 2, [0.2, 0.8]], [PI, cw / 2, cd / 2, [0.5]], [PI / 2, cd / 2, cw / 2, [0.5]], [-PI / 2, cd / 2, cw / 2, [0.5]]]) { K.push(0, 0, cz, ry); fascia(K, s, -hw, hw, cy, cy + ct, hd + 0.002, { at, ppm: 150 }); K.pop(); }
      // pump islands with columns, pumps, bins
      let n = 1;
      for (const zi of [0.8, 5.2]) {
        L.glow('self', 0.5); L.box(0, 0.03, zi, 12.0, 0.17, 1.25, C.concL, { no: 'b' });
        for (const sx of [-1, 1]) {
          L.box(sx * 5.76, 0.03, zi, 0.5, 0.176, 1.27, C.yellow, { no: 'b' });
          L.box(sx * 5.0, 0.2, zi, 0.42, cy - 0.2, 0.42, C.white, { no: 'tb' }); L.box(sx * 5.0, 0.2, zi, 0.5, 1.25, 0.5, trim, { no: 'b' });
          L.cyl(sx * 5.78, 0.2, zi, 0.07, 0.85, 6, C.steel); L.box(sx * 4.2, 0.2, zi, 0.42, 0.8, 0.42, 0x2c5a3a, { no: 'b', top: 0x1d1d1f });
          L.box(sx * 3.7, 0.2, zi, 0.3, 0.42, 0.3, 0x2f6fc0, { no: 'b', top: 0x9fd0ea });
          K.ob(sx * 5.0, zi, 0.25, 0.25, cy, 0);
        }
        L.glow(0);
        for (const x of [-2.2, 2.2]) { pPump(K, x, zi, s, n); n += 2; }
        K.ob(0, zi, 6.0, 0.63, 2.2, 0);
      }
      // convenience shop at the back
      const x0 = -8, x1 = 5, z0 = -7.7, z1 = -4.0, H = 3.75, yb = 2.9, cx = (x0 + x1) / 2, czs = (z0 + z1) / 2;
      O.quad([x1, 0, z0], [x0, 0, z0], [x0, H, z0], [x1, H, z0], C.offw);
      O.quad([x0, 0, z0], [x0, 0, z1], [x0, yb, z1], [x0, yb, z0], C.offw); O.quad([x0, yb, z0], [x0, yb, z1], [x0, H, z1], [x0, H, z0], sbg);
      O.quad([x1, 0, z1], [x1, 0, z0], [x1, yb, z0], [x1, yb, z1], C.offw); O.quad([x1, yb, z1], [x1, yb, z0], [x1, H, z0], [x1, H, z1], sbg);
      O.box(cx, H, czs, x1 - x0 + 0.3, 0.12, z1 - z0 + 0.3, C.greyL); O.box(cx - 3, H + 0.12, czs - 0.3, 1.5, 0.6, 1.1, C.greyL); O.box(cx + 2.5, H + 0.12, czs, 1.0, 0.45, 0.9, C.grey);
      wallHoles(O, x0, x1, 0, yb, z1, [[x0 + 0.5, x1 - 0.5, 0, 2.8]], C.offw);
      glazing(K, x0 + 0.5, x1 - 0.5, 0.45, 2.8, z1 - 0.02, 1.7, { kind: 'market', door: [cx - 0.9, cx + 0.9], rnd, glowK: 0.95, mull: 1.6 });
      O.box(cx, yb, z1 + 0.04, x1 - x0 + 0.12, H - yb, 0.1, 0x2b2d31, { no: 'k' }); fascia(K, sh, x0 - 0.03, x1 + 0.03, yb + 0.03, H - 0.03, z1 + 0.095, { at: [0.5] });
      O.box(cx, 0.03, z1 + 0.55, x1 - x0 + 0.8, 0.04, 1.1, C.pave, { no: 'b' });
      K.push(0, 0.07, 0);
      O.box(3.5, 0, z1 + 0.36, 1.5, 0.95, 0.62, C.white, { top: 0x2f6fc0, no: 'b' }); K.board(null, 3.5, 0.5, z1 + 0.675, 1.2, 0.5, { d: 0, key: 'ice', paint: PAINT.plate('#eaf4fb', [['קרח', '#1d5fbf']], { border: '#1d5fbf' }) });
      pBin(K, cx - 1.6, z1 + 0.4, 0x2c5a3a); pBollard(K, cx - 1.15, z1 + 0.95, C.yellow, 0.75); pBollard(K, cx + 1.15, z1 + 0.95, C.yellow, 0.75);
      O.box(-6.6, 0, z1 + 0.3, 1.1, 1.3, 0.45, 0x3a3d42, { no: 'b' }); for (let i = 0; i < 3; i++) O.cyl(-6.95 + i * 0.35, 0.05, z1 + 0.3, 0.13, 0.9, 6, i === 1 ? 0xd8342b : 0x2f6fc0);
      K.pop();
      K.ob(cx, czs, (x1 - x0) / 2, (z1 - z0) / 2 + 0.05, H, 0); K.ob(3.5, z1 + 0.36, 0.75, 0.31, 1.1, 0); K.ob(-6.6, z1 + 0.3, 0.55, 0.23, 1.45, 0); K.setDoor(cx, z1 + 1.3);
      // air and water point
      O.box(9.3, 0.03, -5.4, 2.4, 0.12, 1.2, C.pave, { no: 'b' }); O.box(9.0, 0.15, -5.4, 0.55, 1.25, 0.4, 0x1d5fb4, { no: 'b', top: C.steelD }); O.box(9.0, 0.95, -5.19, 0.3, 0.3, 0.03, C.black, { no: 'k' });
      O.cyl(9.0, 0.55, -5.14, 0.16, 0.06, 8, C.rubber, { cap: 2 }); O.box(9.95, 0.15, -5.4, 0.07, 2.1, 0.07, C.steelD, { no: 'b' });
      K.board(null, 9.95, 2.45, -5.4, 1.3, 0.5, { d: 0.06, back: true, key: 'air', paint: PAINT.plate('#1d5fbf', [['אוויר · מים', '#ffffff']], { edge: '#f4f4f4' }) });
      K.ob(9.3, -5.4, 0.9, 0.35, 1.4, 0);
      // price totem by the road
      K.push(-11.4, 0, 6.6, tr);
      O.box(0, 0.03, 0, 2.8, 0.14, 1.0, C.kerb, { no: 'b' }); O.box(0, 0.17, 0, 1.5, 0.6, 0.34, C.steelD, { no: 'b' }); O.box(0, 0.77, 0, 2.06, 6.0, 0.36, 0x1b1d21, { no: 'fk' }); O.box(0, 6.77, 0, 2.16, 0.1, 0.46, trim);
      K.face(K.tile('totem', 237, 700, PAINT.prices(s, sh, opts.prices)), 0, 3.77, 0.181, 2.0, 5.9, { back: 0.362 });
      K.ob(0, 0, 1.03, 0.2, 6.87, 0); K.pop();
      return K.finish({ w: 26, d: 16, h: 6.87 });
    });
  }

  // ------------------------------------------------------------------ fast-food restaurant with drive-through
  function arrowZ(O, x, z, len, col) { // flat arrow on the ground pointing to -Z
    const y = 0.046, w = 0.16, hw = 0.5, hl = 0.9;
    O.quad([x - w, y, z + len / 2], [x + w, y, z + len / 2], [x + w, y, z - len / 2 + hl], [x - w, y, z - len / 2 + hl], col); O.tri([x - hw, y, z - len / 2 + hl], [x + hw, y, z - len / 2 + hl], [x, y, z - len / 2], col);
  }
  function fastFood(key, opts) {
    opts = opts || {}; const s = brand(key || 'mcdonalds'), pr = opts.poleRy == null ? PI / 2 : opts.poleRy;
    return cached('ff:' + s.key + ':' + pr, () => {
      const K = new Kit('fastFood:' + s.key, 1024), O = K.op, L = K.lit, rnd = rng(hash(s.key) + 23), bg = num(s.bg), trim = num(s.trim || s.accent);
      const he = HEB.test(s.text) ? s : Object.assign({}, s, { key: s.key + ':he', text: s.sub || s.text, sub: '', fg: s.subFg || s.fg, shape: 'plain' });
      const WALL = 0xf1ebe0, BASE = 0x5a554e, WOOD = 0x6a442b;
      O.box(0, 0, 0, 16, 0.03, 11, C.pave);
      // drive-through lane on the right, with markings
      O.box(6.05, 0.03, 0, 3.9, 0.01, 11, C.asph, { no: 'b' }); O.box(4.28, 0.04, 0, 0.1, 0.005, 11, C.white, { no: 'b' }); O.box(7.82, 0.04, 0, 0.1, 0.005, 11, C.white, { no: 'b' });
      arrowZ(O, 6.05, 3.9, 2.2, C.white); arrowZ(O, 6.05, -3.6, 2.2, C.white);
      for (let i = 0; i < 5; i++) O.box(6.05, 0.04, 0.9 - i * 0.5, 2.6, 0.005, 0.22, C.yellow, { no: 'b' });
      O.box(3.9, 0.03, 3.45, 0.4, 0.13, 4.1, C.kerb, { no: 'b' });
      // building
      const x0 = -7.5, x1 = 3.5, z0 = -5.3, z1 = 1.2, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0, hw_ = 3.4, yp = 3.5, H = 4.4;
      const wall = (a, b, c, e) => { O.quad(a, b, [b[0], 0.5, b[2]], [a[0], 0.5, a[2]], BASE); O.quad([a[0], 0.5, a[2]], [b[0], 0.5, b[2]], [b[0], hw_, b[2]], [a[0], hw_, a[2]], WALL); };
      wall([x1, 0, z0], [x0, 0, z0]); wall([x0, 0, z0], [x0, 0, z1]);
      O.box(cx, hw_ - 0.02, cz, w + 0.3, 0.12, d + 0.3, trim, { no: '' });
      O.box(cx, yp, cz, w + 0.24, H - yp, d + 0.24, bg, { top: C.greyL, no: 'b' });
      O.box(cx - 2.2, H, cz - 0.6, 1.8, 0.7, 1.3, C.greyL); O.box(cx + 2.6, H, cz - 1.2, 1.1, 0.5, 1.0, C.grey); O.cyl(cx + 0.4, H, cz - 1.8, 0.22, 0.6, 8, C.steel);
      wallHoles(O, x0, x1, 0, hw_, z1, [[-7.0, -3.2, 0, 2.75], [-2.9, -1.1, 0, 2.75], [-0.8, 3.0, 0, 2.75]], WALL);
      glazing(K, -7.0, -3.2, 0.5, 2.75, z1 - 0.02, 1.6, { kind: 'fastfood', rnd, riser: BASE }); glazing(K, -0.8, 3.0, 0.5, 2.75, z1 - 0.02, 1.6, { kind: 'fastfood', rnd, riser: BASE });
      glazing(K, -2.9, -1.1, 0, 2.75, z1 - 0.02, 1.6, { kind: 'none', door: [-2.8, -1.2], floorCol: 0x8f3d22 });
      for (const sx of [-2.98, -1.02]) O.box(sx, 0, z1 + 0.3, 0.16, 3.1, 0.6, WOOD, { no: 'bk' }); O.box(-2, 2.94, z1 + 0.3, 2.12, 0.16, 0.6, WOOD, { no: 'k' });
      for (const [a, b] of [[x0 - 0.1, -3.06], [-0.94, x1 + 0.1]]) { O.box((a + b) / 2, 2.84, z1 + 0.55, b - a, 0.12, 1.1, trim, { no: 'k' }); L.glow(0xfff2d0, 1.5); for (let i = 0; i < 3; i++) { const x = a + (b - a) * (i + 0.5) / 3; L.quad([x - 0.3, 2.835, z1 + 0.4], [x + 0.3, 2.835, z1 + 0.4], [x + 0.3, 2.835, z1 + 0.7], [x - 0.3, 2.835, z1 + 0.7], 0xfff6dc); } L.glow(0); }
      fascia(K, s, x0 - 0.12, x1 + 0.12, yp, H, z1 + 0.13, { at: [0.5] });
      // right wall: pick-up window, Hebrew name on the parapet
      K.push(x1, 0, cz, PI / 2);
      O.quad([-d / 2, 0, 0], [d / 2, 0, 0], [d / 2, 0.5, 0], [-d / 2, 0.5, 0], BASE); wallHoles(O, -d / 2, d / 2, 0.5, hw_, 0, [[-0.85, 0.45, 1.0, 2.15]], WALL);
      glazing(K, -0.85, 0.45, 1.0, 2.15, -0.02, 0.9, { kind: 'none', glowK: 1.1, noRiser: true });
      O.box(-0.2, 2.25, 0.4, 1.9, 0.09, 0.8, trim, { no: 'k' }); O.box(-0.2, 0.93, 0.12, 1.4, 0.06, 0.24, C.alu, { no: 'k' });
      fascia(K, he, -d / 2 - 0.12, d / 2 + 0.12, yp, H, 0.13, { at: [0.5] });
      K.pop();
      O.box(x0 - 0.02, 0, -3.2, 0.06, 2.1, 1.0, C.steel, { no: 'rb' });
      K.ob(cx, cz, w / 2 + 0.12, d / 2 + 0.12, H, 0); K.setDoor(-2, z1 + 1.1);
      // pole sign, menu board, height bar
      O.cyl(3.9, 0.16, 4.0, 0.17, 6.85, 8, C.greyL, { cap: 0 }); K.board(s, 3.9, 8.1, 4.0, 3.0, 2.2, { ry: pr, back: true, d: 0.4, ppm: 150 });
      K.board(null, 3.9, 6.62, 4.0, 3.0, 0.62, { ry: pr, back: true, d: 0.3, key: 'drive', paint: PAINT.plate(s.accent, [['דרייב-אין', s.bg]], { edge: '#2b2d31' }) });
      K.ob(3.9, 4.0, 0.25, 0.25, 9.2, 0);
      K.push(3.95, 0.16, 2.2, 0.42);
      for (const sx of [-0.6, 0.6]) O.box(sx, 0, 0, 0.09, 0.75, 0.09, C.steelD, { no: 'tb' }); O.box(0, 2.3, 0, 1.8, 0.08, 0.5, bg, { no: '' });
      K.board(null, 0, 1.52, 0, 1.6, 1.55, { d: 0.16, lit: true, key: 'menu', paint: PAINT.menu(s, 'תפריט', [['ארוחה', 49], ['צ׳יפס', 16], ['שתייה', 12], ['קינוח', 14], ['סלט', 32], ['ילדים', 34]]) });
      K.ob(0, 0, 0.9, 0.2, 2.4, 0); K.pop();
      for (const x of [3.9, 7.9]) { O.box(x, 0.03, 5.15, 0.12, 3.1, 0.12, C.steelD, { no: 'b' }); K.ob(x, 5.15, 0.1, 0.1, 3.1, 0); }
      for (let i = 0; i < 8; i++) O.box(4.15 + i * 0.5, 2.9, 5.15, 0.5, 0.16, 0.1, i % 2 ? C.black : C.yellow, { no: 'lr' });
      K.board(null, 5.9, 2.62, 5.15, 1.5, 0.36, { d: 0.05, key: 'hgt', paint: PAINT.plate('#f5c400', [["גובה מרבי 2.8 מ'", '#141414']], { edge: '#141414' }) });
      // outdoor tables with parasols
      for (const [x, z, c1, c2] of [[0.4, 3.9, bg, trim], [2.5, 3.1, trim, bg]]) {
        pTable(K, x, z, { s: 0.85, col: C.white }); pUmbrella(K, x, z, 1.25, 2.45, c1, c2, 8);
        pChair(K, x - 0.68, z, PI / 2, bg); pChair(K, x + 0.68, z, -PI / 2, bg); pChair(K, x, z - 0.68, 0, trim); pChair(K, x, z + 0.68, PI, trim);
      }
      pBin(K, -0.55, 1.75, shade(bg, 0.8)); pBin(K, -3.35, 1.75, shade(bg, 0.8));
      // playground corner
      const px = -5.7, pz = 3.75;
      O.box(px, 0.03, pz, 4.0, 0.02, 3.1, 0x2f7fbf, { no: 'b' }); O.box(px + 0.9, 0.05, pz + 0.2, 1.6, 0.006, 1.6, 0x48b04a, { no: 'b' });
      const fc = [0xd8342b, 0xf2c230, 0x2f6fc0, 0x48b04a], post = (x, z, i) => O.box(x, 0.03, z, 0.09, 0.95, 0.09, fc[i % 4], { no: 'b' });
      let pi = 0; for (let i = 0; i <= 4; i++) { post(px - 2 + i, pz + 1.55, pi++); if (i < 4) post(px - 2 + i, pz - 1.55, pi++); }
      for (let i = 1; i < 3; i++) post(px - 2, pz - 1.55 + i * 1.03, pi++); post(px + 2, pz - 1.55, pi++); post(px + 2, pz + 0.6, pi++);
      for (const y of [0.45, 0.85]) { O.box(px, y, pz + 1.55, 4.0, 0.06, 0.05, C.white, { no: 'lr' }); O.box(px, y, pz - 1.55, 4.0, 0.06, 0.05, C.white, { no: 'lr' }); O.box(px - 2, y, pz, 0.05, 0.06, 3.1, C.white, { no: 'fk' }); O.box(px + 2, y, pz + 1.08, 0.05, 0.06, 0.95, C.white, { no: 'fk' }); }
      K.ob(px, pz + 1.55, 2, 0.06, 0.95, 0); K.ob(px, pz - 1.55, 2, 0.06, 0.95, 0); K.ob(px - 2, pz, 0.06, 1.55, 0.95, 0);
      const tx = px - 1.1, tz = pz - 0.3;
      for (const a of [-0.5, 0.5]) for (const b of [-0.5, 0.5]) O.box(tx + a, 0.05, tz + b, 0.1, 2.1, 0.1, 0x2f6fc0, { no: 'b' });
      O.box(tx, 1.0, tz, 1.1, 0.08, 1.1, 0xf2c230, { no: '' }); O.cyl(tx, 2.1, tz, 0.95, 0.6, 4, 0xd8342b, { r2: 0, a0: PI / 4, flat: true });
      O.box(tx, 1.08, tz - 0.52, 1.1, 0.6, 0.05, 0xd8342b, { no: 'b' }); O.box(tx - 0.52, 1.08, tz, 0.05, 0.6, 1.1, 0x48b04a, { no: 'b' });
      K.push(tx + 0.55, 1.04, tz, 0, 0, -0.5); O.box(1.05, 0, 0, 2.1, 0.05, 0.56, 0xf2c230, { no: '' }); for (const b of [-0.28, 0.28]) O.box(1.05, 0.05, b, 2.1, 0.14, 0.04, 0xd8342b, { no: 'b' }); K.pop();
      for (let i = 0; i < 3; i++) O.box(tx - 0.2 + i * 0.2, 0.05 + i * 0.3, tz + 0.62, 0.5, 0.05, 0.14, 0x2f6fc0, { no: '' });
      K.ob(tx, tz, 0.6, 0.6, 2.7, 0);
      O.cyl(px + 1.0, 0.05, pz + 0.75, 0.07, 0.4, 5, C.steelD); O.box(px + 1.0, 0.45, pz + 0.75, 0.75, 0.3, 0.24, 0x48b04a, { no: '' }); O.box(px + 1.32, 0.7, pz + 0.75, 0.24, 0.26, 0.22, 0x48b04a, { no: 'b' }); O.box(px + 1.2, 0.75, pz + 0.75, 0.05, 0.05, 0.5, C.yellow, { no: '' });
      pLamp(K, -0.3, 5.1, 3.4); pLamp(K, -7.6, 5.1, 3.4);
      return K.finish({ w: 16, d: 11, h: 9.2 });
    });
  }

  // ------------------------------------------------------------------ café pavilion with a terrace
  function cafe(key, opts) {
    opts = opts || {}; const s = brand(key || 'aroma');
    return cached('cafe:' + s.key, () => {
      const K = new Kit('cafe:' + s.key, 1024), O = K.op, L = K.lit, rnd = rng(hash(s.key) + 37), bg = num(s.bg), trim = num(s.trim || s.accent);
      const dark = shade(bg, 1) === 0xffffff || num(s.bg) > 0xc0c0c0 ? 0x2e2e31 : bg, WALL = 0x2e2e31, DK = 0.12;
      // timber deck: boards in two tones
      for (let i = 0; i < 10; i++) O.quad([-5 + i, DK, 4], [-4 + i, DK, 4], [-4 + i, DK, -4], [-5 + i, DK, -4], i % 2 ? 0xb58552 : 0xa87747);
      O.box(0, 0, 0, 10, DK, 8, 0x8a6238, { no: 'tb' });
      K.push(0, DK, 0);
      const x0 = -4.7, x1 = 1.3, z0 = -3.9, z1 = -0.7, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0, hw_ = 3.2, H = 4.15;
      O.quad([x1, 0, z0], [x0, 0, z0], [x0, hw_, z0], [x1, hw_, z0], WALL);
      for (let i = 0; i < 8; i++) { const a = z0 + d * i / 8, b = z0 + d * (i + 1) / 8; O.quad([x0, 0, a], [x0, 0, b], [x0, hw_, b], [x0, hw_, a], i % 2 ? C.wood : 0x8f6236); }
      O.box(cx, hw_, cz, w + 0.3, H - hw_, d + 0.3, dark, { top: C.dark, no: 'b' });
      glazing(K, x0 + 0.1, x1 - 0.1, 0, 2.9, z1 - 0.02, 1.7, { kind: 'cafe', door: [-2.6, -1.0], rnd, glowK: 0.95, wall: 0x6a4a33, floorCol: 0x8a6a4a, mull: 1.4 });
      O.quad([x0, 2.9, z1], [x1, 2.9, z1], [x1, hw_, z1], [x0, hw_, z1], WALL);
      fascia(K, s, x0 - 0.15, x1 + 0.15, hw_, H, z1 + 0.16, { at: [0.5] });
      // right side: service hatch with an awning
      K.push(x1, 0, cz, PI / 2);
      wallHoles(O, -d / 2, d / 2, 0, hw_, 0, [[-0.9, 0.9, 1.05, 2.3]], WALL); glazing(K, -0.9, 0.9, 1.05, 2.3, -0.02, 1.0, { kind: 'none', noRiser: true, glowK: 1.1, wall: 0x6a4a33 });
      O.box(0, 0.98, 0.14, 2.1, 0.07, 0.3, C.woodL, { no: 'k' }); pAwning(K, -1.15, 1.15, 2.72, 0.02, 0.95, 0.38, trim, null);
      fascia(K, s, -d / 2 - 0.15, d / 2 + 0.15, hw_, H, 0.16, { at: [0.5] });
      K.pop();
      K.ob(cx, cz, w / 2 + 0.15, d / 2 + 0.15, H + DK, 0); K.setDoor(-1.8, 0.2);
      // pergola over the front terrace
      const py = 2.62, pz0 = z1 + 0.15, pz1 = 2.5, fr = C.dark;
      for (const [x, z] of [[-4.8, pz1], [0, pz1], [4.8, pz1], [4.8, pz0 + 0.1]]) { O.box(x, 0, z, 0.11, py, 0.11, fr, { no: 'tb' }); K.ob(x, z, 0.08, 0.08, py, 0); }
      O.box(0, py, pz1, 9.72, 0.16, 0.11, fr, { no: '' }); O.box(4.8, py, (pz0 + pz1) / 2, 0.11, 0.16, pz1 - pz0, fr, { no: '' }); O.box(-4.8, py, (pz0 + pz1) / 2, 0.11, 0.16, pz1 - pz0, fr, { no: '' }); O.box(3.05, py, pz0 + 0.1, 3.5, 0.16, 0.11, fr, { no: '' });
      for (let i = 0; i < 12; i++) O.box(-4.4 + i * 0.8, py + 0.16, (pz0 + pz1) / 2, 0.09, 0.14, pz1 - pz0 + 0.3, i % 2 ? C.wood : C.woodL, { no: '' });
      L.glow(0xffe2a8, 2.2); for (const x of [-3.3, 0.3, 3.3]) { L.box(x, py - 0.55, 1.0, 0.2, 0.2, 0.2, 0xffe9bf, { no: '' }); } L.glow(0);
      for (const x of [-3.3, 0.3, 3.3]) O.box(x, py - 0.35, 1.0, 0.02, 0.35, 0.02, C.black, { no: 'tb' });
      // tables, chairs, parasols
      const seat = (x, z, n, um) => {
        pTable(K, x, z, { s: 0.75, col: C.woodL }); const cols = [trim, 0x2b2b2d];
        pChair(K, x - 0.62, z, PI / 2, cols[0]); pChair(K, x + 0.62, z, -PI / 2, cols[1]); if (n > 2) pChair(K, x, z - 0.62, 0, cols[1]); if (n > 3) pChair(K, x, z + 0.62, PI, cols[0]);
        if (um) pUmbrella(K, x, z, 1.3, 2.42, trim, null, 4);
      };
      seat(-3.5, 0.9, 3); seat(0.3, 0.9, 2); seat(3.3, 0.9, 3); seat(-3.6, 3.0, 4, true); seat(1.0, 3.0, 4, true); seat(3.5, 3.05, 2, false); seat(3.3, -2.5, 3, true);
      // planters round the terrace, menu easel
      const pc = 0x2b2b2d, fl = trim;
      pPlanter(K, -3.75, 3.78, 2.3, 0.42, 0.55, pc, rnd, { flowers: fl }); pPlanter(K, 2.05, 3.78, 5.7, 0.42, 0.55, pc, rnd, { flowers: fl });
      pPlanter(K, -4.78, 1.6, 0.42, 3.6, 0.55, pc, rnd); pPlanter(K, 4.78, -2.0, 0.42, 3.4, 0.55, pc, rnd); pPlanter(K, 4.78, 1.45, 0.42, 1.6, 0.55, pc, rnd, { flowers: fl });
      K.board(null, -0.45, 0.52, 3.55, 0.62, 0.95, { rx: -0.22, d: 0.04, key: 'easel', paint: PAINT.plate('#1f2421', [['קפה + מאפה', '#f4f1e8', 1], ['₪19', '#ffd166', 1.3], ['כל היום', '#f4f1e8', 0.7]], { edge: '#8a6238', sheen: false }) });
      O.box(-0.45, 0, 3.32, 0.6, 0.9, 0.03, 0x8a6238, { ry: 0, no: 'b' });
      K.pop();
      return K.finish({ w: 10, d: 8, h: +(H + DK).toFixed(2) });
    });
  }

  // ------------------------------------------------------------------ small business props
  // Cash machine body: screen (lit), keypad, card slot, head sign. Stands at (x, z) facing +Z; depth 0.45.
  function pATM(K, x, z, o) {
    o = o || {}; const O = K.op, L = K.lit, col = o.col == null ? 0x1d4f9c : o.col;
    K.push(x, 0, z, o.ry || 0);
    O.box(0, 0, 0, 0.95, 2.0, 0.45, 0xe4e6e9, { no: 'b' }); O.box(0, 0.95, 0.2, 0.8, 0.1, 0.22, C.steel, { no: 'k' });
    L.glow(0x9fd8ff, 1.5); L.quad([-0.28, 1.2, 0.23], [0.28, 1.2, 0.23], [0.28, 1.62, 0.23], [-0.28, 1.62, 0.23], 0x2f6fc0, 0x6fb4e8); L.glow(0);
    O.box(0, 1.16, 0.226, 0.66, 0.5, 0.012, C.dark, { no: 'kb' }); O.box(0.22, 1.02, 0.31, 0.2, 0.012, 0.012, C.black, { no: 'k' }); O.box(-0.12, 1.05, 0.24, 0.3, 0.015, 0.14, 0x3c4047, { no: 'kb' });
    K.board(null, 0, 1.83, 0.226, 0.87, 0.26, { d: 0, key: 'atm', paint: PAINT.plate(css(col), [['כספומט', '#ffffff']], {}) });
    O.box(0, 2.0, 0.08, 1.05, 0.06, 0.62, col, { no: '' });
    K.ob(0, 0, 0.48, 0.23, 2.0, 0); K.pop();
  }
  function pBarrel(O, x, z, r, h) { O.cyl(x, 0, z, r, h, 8, C.wood, { top: C.woodL }); for (const y of [0.12, h - 0.2]) O.cyl(x, y, z, r + 0.012, 0.06, 8, C.steelD, { cap: 0 }); }
  function pCrate(O, x, y, z, w, h, d, cols, rnd) { O.box(x, y, z, w, h, d, C.woodL, { top: C.woodD, no: 'b' }); const n = 3; for (let i = 0; i < n; i++) O.blob(x + (i - 1) * w * 0.3, y + h + 0.03, z + (rnd() - 0.5) * d * 0.3, w * 0.17, 0.09, d * 0.3, cols[i % cols.length], shade(cols[i % cols.length], 1.25), null, 2); }
  // Wall-mounted pharmacy / clinic cross made of plain boxes (two crossed crosses, readable from the front and from the side), on a bracket; lit green at night
  function pCross(K, x, y, z) {
    const L = K.lit; K.op.box(x, y - 0.03, z / 2, 0.05, 0.06, z, C.steelD, { no: 'k' });
    L.glow(0x39e07f, 1.5); L.box(x, y - 0.42, z + 0.42, 0.1, 0.84, 0.28, 0x1faa55, { no: '' }); L.box(x, y - 0.14, z + 0.42, 0.1, 0.28, 0.84, 0x1faa55, { no: '' });
    L.box(x, y - 0.42, z + 0.42, 0.28, 0.84, 0.1, 0x1faa55, { no: '' }); L.box(x, y - 0.14, z + 0.42, 0.84, 0.28, 0.1, 0x1faa55, { no: '' }); L.glow(0);
  }

  // ------------------------------------------------------------------ storefront to mount on a wall
  function storefront(key, width, height, seed) {
    const s = brand(key); width = width || 6; height = height || 4; seed = (seed | 0) >>> 0;
    return cached(['sf', s.key, width, height, seed].join(':'), () => {
      const K = new Kit('storefront:' + s.key, 1024), O = K.op, L = K.lit, rnd = rng(hash(s.key) + seed * 977 + 5), bg = num(s.bg), trim = num(s.trim || s.accent), kind = s.kind || 'shop', hw = width / 2;
      const hf = clamp(height * 0.27, 0.7, 1.25), yg = Math.min(height - hf - 0.12, 2.95), zg = 0.27, yf0 = yg + 0.1;
      const darkKinds = { cafe: 1, fashion: 1, wine: 1, butcher: 1, restaurant: 1, guns: 1 }, pil = kind === 'bank' || kind === 'office' ? C.stoneL : darkKinds[kind] ? 0x2e2e31 : C.offw;
      const x0 = -hw + 0.3, x1 = hw - 0.3;
      for (const sx of [-1, 1]) O.box(sx * (hw - 0.15), 0, 0.17, 0.3, yf0, 0.34, pil, { no: 'kb' });
      // door: centre, left or right by seed
      const dw = (kind === 'market' || kind === 'pharmacy') && width >= 6 ? 1.8 : 1.1, side = kind === 'garage' ? 2 : seed % 3;
      const dc = side === 0 ? 0 : (side === 1 ? -1 : 1) * (hw - 0.3 - dw / 2 - Math.min(0.8, width * 0.1));
      const ik = { fuel: 'market', shop: 'market', guns: 'wine', garage: 'none' }[kind] || kind;
      const inWall = { cafe: 0x6a4a33, wine: 0x4a3323, bank: 0xe9eef4, fashion: 0xece6dc, butcher: 0xf1ece4, restaurant: 0x5a3a28 }[kind];
      if (kind === 'garage') {                                   // roller shutter with a side door
        const rx1 = dc - dw / 2 - 0.25; O.box((x0 + rx1) / 2, 0, 0.14, rx1 - x0, yg, 0.2, C.steelD, { no: 'kb' });
        for (let i = 0; i < 9; i++) { const ya = 0.1 + i * (yg - 0.2) / 9, yb = ya + (yg - 0.2) / 9; O.quad([x0 + 0.1, ya, 0.245], [rx1 - 0.1, ya, 0.245], [rx1 - 0.1, yb, 0.245], [x0 + 0.1, yb, 0.245], i % 2 ? 0xb9bec4 : 0xa3a9b0); }
        glazing(K, rx1 + 0.1, x1, 0.42, yg, zg, zg - 0.05, { kind: 'bank', door: [dc - dw / 2, dc + dw / 2], rnd, accent: trim });
        for (let i = 0; i < 3; i++) O.cyl(x0 + 0.5, i * 0.24, 0.75, 0.33, 0.22, 8, C.rubber, { top: 0x3a3a3c }); O.cyl(x0 + 1.4, 0, 0.7, 0.29, 0.88, 8, 0x1d5fb4, { top: 0x2f6fc0 });
        K.ob(x0 + 0.95, 0.72, 0.8, 0.36, 0.9, 0);
      } else {
        glazing(K, x0, x1, 0.42, yg, zg, zg - 0.05, { kind: ik, door: [dc - dw / 2, dc + dw / 2], rnd, accent: trim, wall: inWall, riser: darkKinds[kind] ? 0x242528 : kind === 'bank' ? C.stoneD : 0x5a5d62, mull: kind === 'fashion' ? 2.2 : 1.5 });
        if (kind === 'guns') for (let x = x0 + 0.2; x < x1; x += 0.22) if (Math.abs(x - dc) > dw / 2 + 0.08) O.box(x, 0.45, zg + 0.07, 0.03, yg - 0.5, 0.03, C.black, { no: 'tbk' });
      }
      // fascia: dark cabinet with the brand band
      O.box(0, yf0, 0.2, width, hf, 0.4, 0x2b2d31, { no: 'k' }); fascia(K, s, -hw + 0.04, hw - 0.04, yf0 + 0.04, yf0 + hf - 0.04, 0.405, { at: [0.5], ppm: 160 });
      L.glow(0xfff2d0, 1.4); for (let i = 0, n = Math.max(2, Math.round(width / 1.6)); i < n; i++) { const x = -hw + width * (i + 0.5) / n; L.quad([x - 0.22, yf0 - 0.004, 0.3], [x + 0.22, yf0 - 0.004, 0.3], [x + 0.22, yf0 - 0.004, 0.38], [x - 0.22, yf0 - 0.004, 0.38], 0xfff6dc); } L.glow(0);
      // awning or canopy by business type
      const ya = yf0 - 0.02, aw = { cafe: 1, butcher: 2, kiosk: 2, wine: 1, restaurant: 1, books: 1, fastfood: 3, market: 3, pharmacy: 3, bank: 3, post: 3, clinic: 3, fuel: 3 }[kind] || (seed % 2 ? 1 : 0);
      if (aw === 1) pAwning(K, -hw + 0.1, hw - 0.1, ya, 0.4, 0.95, 0.34, num(s.bg) > 0xd0d0d0 ? trim : (kind === 'cafe' ? trim : bg), null);
      else if (aw === 2) pAwning(K, -hw + 0.1, hw - 0.1, ya, 0.4, 0.95, 0.34, trim, 0xf4f1e8);
      else if (aw === 3) { O.box(0, ya - 0.1, 0.85, width - 0.2, 0.08, 0.9, kind === 'bank' || kind === 'pharmacy' || kind === 'clinic' ? C.alu : trim, { no: 'k' }); for (const sx of [-1, 1]) O.box(sx * (hw - 0.5), ya - 0.02, 0.85, 0.03, 0.03, 0.9, C.steelD, { no: 'fk' }); }
      // extras in the free spans beside the door
      const spans = [[x0 + 0.15, dc - dw / 2 - 0.35], [dc + dw / 2 + 0.35, x1 - 0.15]].filter(a => a[1] - a[0] > 0.9).sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]));
      const slot = i => { if (!spans.length) return null; if (spans.length === 1 || i === 0) { const a = spans[0]; return spans.length === 1 && a[1] - a[0] > 2.6 ? a[0] + (a[1] - a[0]) * (i ? 0.75 : 0.25) : spans.length === 1 && i ? null : (a[0] + a[1]) / 2; } return (spans[1][0] + spans[1][1]) / 2; };
      const A = slot(0), B = slot(1), plate = (x, y, w, h, key, paint) => K.board(null, x, y, zg + 0.012, w, h, { d: 0, key, paint });
      const easel = (x, lines, bgc) => { K.board(null, x, 0.5, 1.02, 0.56, 0.92, { rx: -0.2, d: 0.03, key: 'easel', edge: 0x8a6238, paint: PAINT.plate(bgc || '#1f2421', lines, { edge: '#8a6238', sheen: false }) }); O.box(x, 0, 0.8, 0.54, 0.86, 0.03, 0x8a6238, { no: 'b' }); K.ob(x, 0.92, 0.3, 0.2, 0.95, 0); };
      const planter = x => pPlanter(K, x, 0.75, 0.6, 0.6, 0.6, darkKinds[kind] ? 0x2b2b2d : 0xb9b2a4, rnd, { big: 1.15, flowers: seed % 2 ? 0xe8409a : 0 });
      if (kind === 'cafe' || kind === 'restaurant') {
        for (const x of [A, B]) if (x != null) { pTable(K, x, 0.82, { s: 0.62, round: true, col: kind === 'cafe' ? C.woodL : C.white }); pChair(K, x - 0.56, 0.82, PI / 2, trim); pChair(K, x + 0.56, 0.82, -PI / 2, 0x2b2b2d); if (kind === 'cafe') pUmbrella(K, x, 0.82, 0.56, 2.25, trim, null, 8); }
      } else if (kind === 'pharmacy' || kind === 'clinic') {
        pCross(K, (side === 1 ? 1 : -1) * (hw - 0.5), yf0 + hf / 2, 0.42);
        if (A != null) (kind === 'pharmacy' ? easel(A, [['מבצע', '#e4002b', 1], ['1+1', '#0a3d9c', 1.4]], '#ffffff') : pBench(K, A, 0.75, 0, 1.4, C.woodL)); if (B != null) planter(B);
        if (kind === 'pharmacy' && A != null) plate(A, 1.75, 0.8, 0.5, 'p1', PAINT.plate('#e4002b', [['מבצעי החודש', '#ffffff']], {}));
      } else if (kind === 'bank') {
        if (A != null) pATM(K, A, 0.56); if (B != null) planter(B);
      } else if (kind === 'fastfood') {
        if (A != null) { O.box(A, 0, 0.62, 0.08, 0.6, 0.08, C.steelD, { no: 'tb' }); K.board(null, A, 1.25, 0.62, 0.95, 1.3, { d: 0.12, lit: true, key: 'menu', paint: PAINT.menu(s, 'תפריט', [['ארוחה', 49], ['מגש', 62], ['שתייה', 12], ['קינוח', 14], ['סלט', 32], ['ילדים', 34]]) }); K.ob(A, 0.62, 0.48, 0.1, 1.9, 0); }
        if (B != null) pBin(K, B, 0.7, shade(bg, 0.8));
      } else if (kind === 'books') {
        if (A != null) { O.box(A, 0, 0.8, 1.3, 0.62, 0.7, C.woodL, { no: 'b' }); for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) O.box(A - 0.5 + i * 0.2, 0.62, 0.62 + j * 0.34, 0.17, 0.05 + rnd() * 0.08, 0.26, PAL.books[(rnd() * PAL.books.length) | 0], { no: 'b' }); K.ob(A, 0.8, 0.65, 0.35, 0.75, 0); }
        if (B != null) { O.cyl(B, 0, 0.8, 0.05, 1.6, 5, C.steelD); O.box(B, 0, 0.8, 0.4, 0.04, 0.4, C.steelD); for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) { const a = k * PI / 2 + i * 0.4; O.box(B + Math.cos(a) * 0.17, 0.35 + i * 0.3, 0.8 + Math.sin(a) * 0.17, 0.2, 0.24, 0.03, PAL.books[(rnd() * PAL.books.length) | 0], { ry: -a + PI / 2, no: '' }); } K.ob(B, 0.8, 0.25, 0.25, 1.6, 0); }
      } else if (kind === 'wine') {
        if (A != null) { pBarrel(O, A - 0.36, 0.78, 0.31, 0.85); pBarrel(O, A + 0.36, 0.78, 0.31, 0.85); for (const dx of [-0.36, 0.3, 0.44]) O.cyl(A + dx, 0.85, 0.78 + (dx > 0.35 ? 0.1 : 0), 0.045, 0.3, 5, dx < 0 ? 0x2f4a2a : 0x4a1420, { r2: 0.02 }); K.ob(A, 0.78, 0.68, 0.32, 0.9, 0); }
        if (B != null) { pCrate(O, B, 0, 0.75, 0.7, 0.4, 0.5, [0x2f4a2a, 0x4a1420], rnd); pCrate(O, B + 0.05, 0.4, 0.75, 0.62, 0.34, 0.46, [0x4a1420, 0x2f4a2a], rnd); K.ob(B, 0.75, 0.36, 0.26, 0.8, 0); }
      } else if (kind === 'butcher') {
        if (A != null) easel(A, [['טרי כל יום', '#f4f1e8', 1], ['על האש', '#ffd166', 1.2]]); if (B != null) planter(B);
      } else if (kind === 'fashion') {
        if (A != null) { for (const dx of [-0.55, 0.55]) O.box(A + dx, 0, 0.85, 0.04, 1.45, 0.04, C.alu, { no: 'tb' }); O.box(A, 1.45, 0.85, 1.2, 0.035, 0.035, C.alu, { no: '' }); for (let i = 0; i < 7; i++) O.box(A - 0.45 + i * 0.15, 0.62 + rnd() * 0.12, 0.85, 0.06, 0.8, 0.42, PAL.fashion[(rnd() * PAL.fashion.length) | 0], { no: '' }); K.ob(A, 0.85, 0.62, 0.22, 1.5, 0); plate(A, 1.3, 0.9, 0.55, 'sale', PAINT.plate('#d4183a', [['SALE', '#ffffff', 1.3], ['עד 50%', '#ffe066', 1]], {})); }
        if (B != null) planter(B);
      } else if (kind === 'market' || kind === 'fuel' || kind === 'shop') {
        if (A != null) { pCrate(O, A - 0.42, 0, 0.72, 0.72, 0.5, 0.52, [0xf08a1c, 0xf2c230], rnd); pCrate(O, A + 0.42, 0, 0.72, 0.72, 0.5, 0.52, [0xd8342b, 0x4f9c42], rnd); pCrate(O, A, 0.5, 0.72, 0.72, 0.4, 0.5, [0x4f9c42, 0xf2c230, 0xd8342b], rnd); K.ob(A, 0.72, 0.8, 0.28, 1.0, 0); plate(A, 1.55, 0.9, 0.6, 'deal', PAINT.plate('#ffe500', [['מבצע!', '#d7141a', 1.2], ['3 ב-₪10', '#1b1b1d', 1]], {})); }
        if (B != null) { for (let i = 0; i < 3; i++) { const z = 0.55 + i * 0.26; O.box(B, 0.28, z, 0.5, 0.42, 0.24, 0xc4c7ca, { no: 't' }); O.box(B, 0.92, z - 0.1, 0.5, 0.04, 0.04, bg, { no: '' }); for (const dx of [-0.23, 0.23]) O.box(B + dx, 0.05, z - 0.1, 0.03, 0.9, 0.03, 0x9a9da1, { no: 'tb' }); } K.ob(B, 0.8, 0.28, 0.45, 1.0, 0); }
      } else if (kind === 'kiosk') {
        if (A != null) { O.box(A, 0, 0.75, 1.1, 0.85, 0.6, C.white, { top: 0x2f9fd8, no: 'b' }); plate(A, 1.5, 0.8, 0.5, 'ice', PAINT.plate('#2f9fd8', [['גלידות', '#ffffff']], {})); K.board(null, A, 0.45, 1.052, 0.9, 0.5, { d: 0, key: 'ice2', paint: PAINT.plate('#ffffff', [['ארטיקים', '#e8452c']], { border: '#2f9fd8' }) }); K.ob(A, 0.75, 0.55, 0.3, 0.9, 0); }
        if (B != null) { O.box(B, 0, 0.72, 0.7, 1.9, 0.6, 0xd8342b, { no: 'bf' }); L.glow(0xffffff, 1.2); L.quad([B - 0.3, 0.15, 0.94], [B + 0.3, 0.15, 0.94], [B + 0.3, 1.8, 0.94], [B - 0.3, 1.8, 0.94], 0xeef4f8); L.glow('self', 1); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) L.box(B - 0.22 + c * 0.146, 0.22 + r * 0.4, 0.98, 0.1, 0.24, 0.04, PAL.kiosk[(rnd() * 5) | 0], { no: 'kb' }); L.glow(0); K.gl.quad([B - 0.33, 0.1, 1.022], [B + 0.33, 0.1, 1.022], [B + 0.33, 1.85, 1.022], [B - 0.33, 1.85, 1.022]); O.box(B, 0, 1.0, 0.7, 0.1, 0.05, 0xd8342b, { no: 'kb' }); O.box(B, 1.85, 1.0, 0.7, 0.05, 0.05, 0xd8342b, { no: 'k' }); K.ob(B, 0.75, 0.35, 0.3, 1.9, 0); }
      } else if (kind === 'post') {
        if (A != null) { O.box(A, 0, 0.7, 0.5, 1.15, 0.42, 0xd8102e, { no: 'b' }); O.box(A, 1.15, 0.7, 0.56, 0.1, 0.48, 0xb00d26, { no: '' }); O.box(A, 0.86, 0.915, 0.3, 0.04, 0.012, C.black, { no: 'k' }); O.box(A, 0.55, 0.915, 0.32, 0.2, 0.01, C.white, { no: 'k' }); K.ob(A, 0.7, 0.26, 0.22, 1.25, 0); }
        if (B != null) pBench(K, B, 0.72, 0, 1.3, C.woodL);
      } else if (kind !== 'garage' && kind !== 'guns') { if (A != null) pBench(K, A, 0.72, 0, 1.4, C.woodL); if (B != null) planter(B); }
      K.setDoor(dc, 1.1);
      return K.finish({ w: width, d: 1.4, h: height });
    });
  }

  // ------------------------------------------------------------------ roadside pylon of a commercial centre
  function pylon(keys, height, opts) {
    keys = keys && keys.length ? keys.slice() : ['mcdonalds', 'aroma', 'superpharm', 'shufersal', 'leumi', 'tzomet']; height = height || 9; opts = opts || {};
    const title = opts.title === undefined ? 'מרכז מסחרי' : opts.title, specs = keys.map(brand);
    return cached('pylon:' + specs.map(s => s.key).join(',') + ':' + height + ':' + title, () => {
      const K = new Kit('pylon', 1024), O = K.op, L = K.lit, W = 3.0, pw = 2.44, D = 0.5, hh = title ? Math.min(1.15, height * 0.13) : 0, col = opts.color == null ? 0x1f3f77 : opts.color;
      O.box(0, 0, 0, W + 0.5, 0.3, D + 0.5, C.stoneD); O.box(0, 0.3, 0, W + 0.2, 0.12, D + 0.24, C.stoneL, { no: 'b' });
      for (const sx of [-1, 1]) O.box(sx * (W / 2 - 0.14), 0.42, 0, 0.28, height - 0.42 - hh * 0.4, D, 0x3a3d43, { no: 'b' });
      const top = height - hh - (title ? 0.12 : 0.1), bot = Math.min(2.0, height * 0.2), n = specs.length, gap = 0.07, ph = Math.min(1.3, (top - bot - gap * (n - 1)) / n);
      if (title) {
        O.box(0, height - hh, 0, W, hh, D + 0.06, col, { no: 'b' }); O.box(0, height, 0, W + 0.16, 0.08, D + 0.2, C.gold, { no: '' });
        K.board(null, 0, height - hh / 2, 0, W - 0.2, hh - 0.2, { d: D + 0.08, back: true, edge: col, key: 'title', paint: PAINT.plate(css(col), [[title, '#ffffff']], { border: '#d6a735', sheen: false }) });
      }
      specs.forEach((s, i) => { const y = top - ph / 2 - i * (ph + gap); K.board(s, 0, y, 0, pw, ph, { d: 0.4, back: true, ppm: 150 }); });
      const yb = top - n * (ph + gap); if (yb - 0.42 > 0.5) O.box(0, 0.42, 0, pw, Math.min(yb - 0.42, 0.5), D * 0.6, 0x3a3d43, { no: 'b' });
      L.glow(0xfff2d0, 1.6); for (const sz of [-1, 1]) L.box(0, 0.42, sz * (D / 2 + 0.3), 0.5, 0.12, 0.16, 0xfff6dc, { no: 'b' }); L.glow(0);
      K.ob(0, 0, W / 2 + 0.25, D / 2 + 0.25, height, 0);
      return K.finish({ w: W + 0.5, d: D + 0.5, h: +(height + 0.08).toFixed(2) });
    });
  }

  // ------------------------------------------------------------------ town entrance with guard booth and barriers
  function guardGate(text) {
    text = text || 'ברוכים הבאים לכוכב יאיר - צור יגאל';
    return cached('gate:' + text, () => {
      const K = new Kit('guardGate', 1024), O = K.op, L = K.lit, G = K.gl, rnd = rng(hash(text) + 3);
      const WEL = brand({ text, sub: '', bg: '#1F4E8C', fg: '#FFFFFF', accent: '#F5C400', shape: 'band', stripes: [[0.87, 0.95, '#F5C400']] }),
        BYE = brand({ text: 'דרך צלחה ולהתראות', sub: '', bg: '#1F4E8C', fg: '#FFFFFF', accent: '#F5C400', shape: 'band', stripes: [[0.87, 0.95, '#F5C400']] });
      const IX = 1.1, LW = 4.2, PX = IX + LW + 0.6;               // island half width, lane width, pier centre
      // centre island with painted noses
      O.box(0, 0, 0, IX * 2, 0.18, 9.4, C.kerb, { top: C.pave });
      for (const sz of [-1, 1]) for (let i = 0; i < 4; i++) O.box(-IX + 0.275 + i * 0.55, 0, sz * 4.76, 0.55, 0.2, 0.14, i % 2 ? C.black : C.yellow, { no: 'b' });
      // guard booth: plinth, window band with a lit inside, roof
      const bz = -0.5, bw = 1.6, bd = 2.2, y0 = 0.18, ys = 1.12, yt = 2.12;
      O.box(0, y0, bz, bw, ys - y0, bd, C.white, { no: 'tb' }); O.box(0, y0 + 0.5, bz, bw + 0.04, 0.16, bd + 0.04, C.blue, { no: 'tb' });
      O.box(0, yt, bz, bw, 0.26, bd, C.white, { no: 'b' }); O.box(0, yt + 0.26, bz, bw + 0.5, 0.09, bd + 0.6, C.steelD, { no: '' });
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) O.box(sx * (bw / 2 - 0.04), ys, bz + sz * (bd / 2 - 0.04), 0.08, yt - ys, 0.08, C.white, { no: 'tb' });
      L.glow(WARM, 1.0); L.box(0, ys - 0.02, bz, bw - 0.1, 0.02, bd - 0.1, 0xd9d2c4, { no: 'b' }); L.box(0, ys, bz - 0.4, 0.7, 0.42, 0.5, 0x3a3d43, { no: 'b' });
      L.glow(0xffffff, 1.6); L.quad([-0.5, yt - 0.005, bz - 0.7], [0.5, yt - 0.005, bz - 0.7], [0.5, yt - 0.005, bz + 0.7], [-0.5, yt - 0.005, bz + 0.7], 0xffffff); L.glow(0);
      const gx = bw / 2 - 0.01, gz0 = bz - bd / 2 + 0.01, gz1 = bz + bd / 2 - 0.01;
      G.quad([-gx, ys, gz1], [gx, ys, gz1], [gx, yt, gz1], [-gx, yt, gz1]); G.quad([gx, ys, gz0], [-gx, ys, gz0], [-gx, yt, gz0], [gx, yt, gz0]);
      G.quad([gx, ys, gz1], [gx, ys, gz0], [gx, yt, gz0], [gx, yt, gz1]); G.quad([-gx, ys, gz0], [-gx, ys, gz1], [-gx, yt, gz1], [-gx, yt, gz0]);
      O.box(0, y0, bz - bd / 2 - 0.012, 0.72, 1.85, 0.02, C.greyL, { no: 'fb' }); K.ob(0, bz, bw / 2, bd / 2, 2.5, 0);
      // canopy on stone piers with a tiled hip roof; welcome sign on the fascia
      const cy = 4.7, ct = 0.9, cz = -0.2, chw = PX + 0.75, chd = 2.6;
      for (const sx of [-1, 1]) {
        O.box(sx * PX, 0, cz, 1.0, 0.5, 1.4, C.stoneD); O.box(sx * PX, 0.5, cz, 0.86, 1.9, 1.26, C.stone, { no: 'tb' }); O.box(sx * PX, 2.4, cz, 0.86, cy - 2.4, 1.26, C.stoneL, { no: 'tb' }); O.box(sx * PX, 2.3, cz, 0.94, 0.12, 1.34, C.stoneD, { no: '' });
        K.ob(sx * PX, cz, 0.5, 0.7, cy, 0);
        L.glow(0xfff0c8, 1.7); L.box(sx * PX, 2.9, cz + 0.7, 0.24, 0.34, 0.14, 0xfff6dc, { no: 'k' }); L.glow(0); O.box(sx * PX, 3.24, cz + 0.7, 0.3, 0.05, 0.2, C.dark, { no: 'k' });
      }
      for (const z of [2.15, -2.45]) { O.box(0, 0.18, z, 0.2, cy - 0.18, 0.2, C.steelD, { no: 'tb' }); K.ob(0, z, 0.12, 0.12, cy, 0); }
      L.glow(0xfff8ea, 0.8); L.quad([-chw, cy, cz - chd], [chw, cy, cz - chd], [chw, cy, cz + chd], [-chw, cy, cz + chd], 0xf3f3ef);
      L.glow(0xffffff, 1.7); for (const x of [-3.2, 3.2]) for (const z of [-1.4, 1.0]) L.quad([x - 0.7, cy - 0.006, cz + z - 0.18], [x + 0.7, cy - 0.006, cz + z - 0.18], [x + 0.7, cy - 0.006, cz + z + 0.18], [x - 0.7, cy - 0.006, cz + z + 0.18], 0xffffff); L.glow(0);
      O.box(0, cy, cz, chw * 2 - 0.02, ct, chd * 2 - 0.02, 0x1f4e8c, { no: 'b' });
      K.push(0, 0, cz, 0); fascia(K, WEL, -chw, chw, cy, cy + ct, chd + 0.002, { logoW: chw * 2 - 1.2, ppm: 130 }); K.pop();
      K.push(0, 0, cz, PI); fascia(K, BYE, -chw, chw, cy, cy + ct, chd + 0.002, { logoW: 8, ppm: 130 }); K.pop();
      const ry = cy + ct, ex = chw + 0.35, ez = chd + 0.35, rx = chw - 2.4, rt = ry + 1.15;
      O.box(0, ry - 0.02, cz, ex * 2, 0.1, ez * 2, C.tileD, { no: '' });
      O.quad([-ex, ry + 0.08, cz + ez], [ex, ry + 0.08, cz + ez], [rx, rt, cz], [-rx, rt, cz], C.tile, shade(C.tile, 1.12)); O.quad([ex, ry + 0.08, cz - ez], [-ex, ry + 0.08, cz - ez], [-rx, rt, cz], [rx, rt, cz], C.tile, shade(C.tile, 1.12));
      O.tri([ex, ry + 0.08, cz + ez], [ex, ry + 0.08, cz - ez], [rx, rt, cz], shade(C.tile, 0.9)); O.tri([-ex, ry + 0.08, cz - ez], [-ex, ry + 0.08, cz + ez], [-rx, rt, cz], shade(C.tile, 0.9));
      // barriers: cabinets on the island, the two arms are separate meshes (userData.setOpen)
      const az = 3.2, ay = 1.08, ax = IX - 0.1;
      for (const sx of [-1, 1]) { O.box(sx * (IX - 0.38), 0.18, az, 0.42, 1.05, 0.42, 0xf2a900, { top: C.dark, no: 'b' }); O.box(sx * (IX - 0.38), 0.3, az + 0.212, 0.3, 0.5, 0.01, C.dark, { no: 'kb' }); K.ob(sx * (IX - 0.38), az, 0.22, 0.22, 1.25, 0); }
      const arm = dir => {
        const A = new Geo('op'), len = LW - 0.05; A.push(0, 0, 0, dir > 0 ? 0 : PI);
        for (let i = 0; i < 8; i++) A.box(len * (i + 0.5) / 8, -0.05, 0, len / 8, 0.1, 0.05, i % 2 ? 0xf4f4f1 : 0xd8102e, { no: i === 7 ? 'l' : 'lr' });
        A.box(-0.2, -0.07, 0, 0.4, 0.14, 0.08, C.dark, { no: '' }); A.box(len * 0.5, -0.36, 0, 0.03, 0.32, 0.03, C.steel, { no: 'tb' });
        A.push(len * 0.5, -0.02, 0.03, 0, PI / 2); A.cyl(0, 0, 0, 0.2, 0.02, 8, 0xd8102e, { cap: 1, a0: PI / 8, flat: true }); A.box(0, 0.021, 0, 0.26, 0.004, 0.07, C.white, { no: 'b' }); A.pop();
        A.push(len * 0.5, -0.02, -0.03, 0, -PI / 2); A.cyl(0, 0, 0, 0.2, 0.02, 8, 0xd8102e, { cap: 1, a0: PI / 8, flat: true }); A.box(0, 0.021, 0, 0.26, 0.004, 0.07, C.white, { no: 'b' }); A.pop();
        A.pop(); return A.build();
      };
      K.parts.arm0 = arm(1); K.parts.arm1 = arm(-1);
      K.ob(ax + LW / 2, az, LW / 2, 0.06, 1.2, 0, { arm: 0 }); K.ob(-ax - LW / 2, az, LW / 2, 0.06, 1.2, 0, { arm: 1 });
      K.ud.armPivot = [{ x: ax, y: ay, z: az }, { x: -ax, y: ay, z: az }];
      K.ud.lanes = [{ x: IX + LW / 2, dir: -1, arm: 0 }, { x: -IX - LW / 2, dir: 1, arm: 1 }];
      // yellow sliding steel gate, drawn open on both sides
      const sgz = -3.6, sgc = 0xf2b600;
      O.box(0, 0, sgz, 23, 0.025, 0.09, C.steelD);
      for (const sx of [-1, 1]) {
        const xa = PX + 0.55, xb = xa + 5.3, xc = (xa + xb) / 2;
        K.push(sx * xc, 0.08, sgz, 0);
        O.box(0, 0, 0, 5.3, 0.1, 0.07, sgc, { no: '' }); O.box(0, 1.9, 0, 5.3, 0.1, 0.07, sgc, { no: '' }); for (const e of [-2.61, 2.61]) O.box(e, 0.1, 0, 0.09, 1.8, 0.07, sgc, { no: 'tb' });
        for (let i = 1; i < 16; i++) O.box(-2.65 + i * 0.331, 0.1, 0, 0.035, 1.8, 0.035, sgc, { no: 'tb' });
        K.push(0, 1.0, 0, 0, 0, sx * 0.335); O.box(0, -0.03, 0, 5.4, 0.06, 0.05, sgc, { no: 'lr' }); K.pop();
        for (const e of [-2.2, 2.2]) O.box(e, -0.08, 0, 0.18, 0.1, 0.05, C.dark, { no: 'b' });
        K.ob(0, 0, 2.65, 0.08, 2.1, 0); K.pop();
        O.box(sx * (PX + 0.62), 0, sgz + 0.14, 0.14, 2.3, 0.14, C.steelD); O.box(sx * (PX + 0.62), 0, sgz - 0.14, 0.14, 2.3, 0.14, C.steelD);
        // stone garden wall with planting in front of each pier
        O.box(sx * (PX + 2.9), 0, 0.9, 4.8, 0.95, 0.45, C.stone); O.box(sx * (PX + 2.9), 0.95, 0.9, 4.95, 0.1, 0.58, C.stoneL, { no: '' });
        O.box(sx * (PX + 2.9), 0, 1.75, 4.8, 0.22, 1.2, C.stoneD, { top: C.soil });
        for (let i = 0; i < 5; i++) { shrub(O, sx * (PX + 0.95 + i * 0.97), 0.2, 1.75 + (rnd() - 0.5) * 0.3, 0.42 + rnd() * 0.12, rnd); if (i < 4) for (let k = 0; k < 2; k++) O.blob(sx * (PX + 1.4 + i * 0.97) + (rnd() - 0.5) * 0.3, 0.3, 2.05 + rnd() * 0.15, 0.08, 0.07, 0.08, k ? 0xe8409a : 0xf2c230, null, null, 2); }
        K.ob(sx * (PX + 2.9), 1.3, 2.4, 0.9, 1.05, 0);
        pFlagPole(K, sx * (PX + 4.2), 3.3, 8, sx > 0 ? 0 : 1);
      }
      // speed bumps, stop lines, stop sign
      for (const sx of [-1, 1]) for (const z of [5.3, -5.0]) for (let i = 0; i < 6; i++) O.box(sx * (IX + 0.35 + i * 0.7), 0, z, 0.7, 0.07, 0.42, i % 2 ? C.black : C.yellow, { no: 'b' });
      O.box(IX + LW / 2, 0, 3.95, LW - 0.2, 0.012, 0.3, C.white); O.box(-IX - LW / 2, 0, -2.2, LW - 0.2, 0.012, 0.3, C.white);
      O.box(PX - 0.25, 0, 3.6, 0.07, 2.0, 0.07, C.steel); K.board(null, PX - 0.25, 2.3, 3.64, 0.62, 0.62, { d: 0.03, key: 'stop', paint: PAINT.plate('#d8102e', [['עצור', '#ffffff']], { edge: '#ffffff', round: 0.3 }) });
      return K.finish({ w: 23, d: 10.6, h: 8.2 }, {
        post(g, t, m) {
          const ud = g.userData, arms = [0, 1].map(i => { const a = mesh(g, t.parts['arm' + i], m.op, 'arm' + i, true), p = ud.armPivot[i]; a.position.set(p.x, p.y, p.z); return a; });
          ud.arms = arms; ud.open = [0, 0];
          ud.setOpen = (side, k) => { const i = side === 1 || side === 'out' || side === 'left' || side === 'exit' ? 1 : 0; k = clamp(+k || 0, 0, 1); ud.open[i] = k; arms[i].rotation.z = (i ? -1 : 1) * k * 1.48; };
        }
      });
    });
  }

  // ------------------------------------------------------------------ big free-standing letters (welcome sculpture)
  // Glyph outlines are traced from the canvas text (marching squares), simplified and extruded.
  function traceText(text, tol) {
    const px = 150, pad = 12, cv = document.createElement('canvas'), c0 = cv.getContext('2d'), st = { weight: 900, family: FONT };
    setFont(c0, px, st); const tw = Math.ceil(c0.measureText(text).width) + pad * 2; cv.width = Math.min(4096, tw); cv.height = Math.round(px * 1.6);
    const c = cv.getContext('2d'); c.direction = HEB.test(text) ? 'rtl' : 'ltr'; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; setFont(c, px, st); c.fillStyle = '#fff'; c.fillText(text, cv.width / 2, Math.round(px * 1.12));
    const W = cv.width, H = cv.height, d = c.getImageData(0, 0, W, H).data, a = (x, y) => d[(y * W + x) * 4 + 3], TH = 128;
    const segs = [], at = new Map(), pts = new Map();
    const ep = (e, x, y) => {                                   // crossing point on cell edge e: 0 top, 1 right, 2 bottom, 3 left
      const k = e === 0 ? (y * W + x) * 2 : e === 2 ? ((y + 1) * W + x) * 2 : e === 3 ? (y * W + x) * 2 + 1 : (y * W + x + 1) * 2 + 1;
      if (!pts.has(k)) {
        let p;
        if (e === 0 || e === 2) { const yy = e === 0 ? y : y + 1, v0 = a(x, yy), v1 = a(x + 1, yy); p = [x + (TH - v0) / (v1 - v0), yy]; }
        else { const xx = e === 3 ? x : x + 1, v0 = a(xx, y), v1 = a(xx, y + 1); p = [xx, y + (TH - v0) / (v1 - v0)]; }
        pts.set(k, p);
      }
      return k;
    };
    const TAB = [[], [[3, 0]], [[0, 1]], [[3, 1]], [[1, 2]], [[3, 0], [1, 2]], [[0, 2]], [[3, 2]], [[2, 3]], [[0, 2]], [[0, 1], [2, 3]], [[1, 2]], [[3, 1]], [[0, 1]], [[3, 0]], []];
    for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
      const k = (a(x, y) >= TH ? 1 : 0) | (a(x + 1, y) >= TH ? 2 : 0) | (a(x + 1, y + 1) >= TH ? 4 : 0) | (a(x, y + 1) >= TH ? 8 : 0);
      for (const s of TAB[k]) { const p = ep(s[0], x, y), q = ep(s[1], x, y), i = segs.length; segs.push([p, q, false]); for (const e of [p, q]) { let l = at.get(e); if (!l) at.set(e, l = []); l.push(i); } }
    }
    const loops = [];
    for (let i = 0; i < segs.length; i++) {
      if (segs[i][2]) continue; const loop = []; let s = i, cur = segs[i][0];
      for (let guard = 0; guard < 1e6; guard++) {
        const sg = segs[s]; sg[2] = true; loop.push(pts.get(cur)); const nxt = sg[0] === cur ? sg[1] : sg[0], l = at.get(nxt); let ns = -1;
        for (const j of l) if (!segs[j][2]) { ns = j; break; }
        cur = nxt; if (ns < 0) break; s = ns;
      }
      if (loop.length > 5) loops.push(loop);
    }
    // Douglas-Peucker on closed loops
    const dp = (p, i0, i1, keep) => { let md = 0, mi = -1; const a0 = p[i0], b0 = p[i1], dx = b0[0] - a0[0], dy = b0[1] - a0[1], l = Math.hypot(dx, dy) || 1; for (let i = i0 + 1; i < i1; i++) { const dd = Math.abs((p[i][0] - a0[0]) * dy - (p[i][1] - a0[1]) * dx) / l; if (dd > md) { md = dd; mi = i; } } if (md > tol) { dp(p, i0, mi, keep); keep[mi] = 1; dp(p, mi, i1, keep); } };
    const area = p => { let s = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; s += p[i][0] * q[1] - q[0] * p[i][1]; } return s / 2; };
    const out = [];
    for (const lp of loops) {
      let far = 0, fd = 0; for (let i = 1; i < lp.length; i++) { const dd = Math.hypot(lp[i][0] - lp[0][0], lp[i][1] - lp[0][1]); if (dd > fd) { fd = dd; far = i; } }
      const keep = new Uint8Array(lp.length + 1); keep[0] = keep[far] = 1; dp(lp, 0, far, keep); const cl = lp.concat([lp[0]]); dp(cl, far, lp.length, keep);
      const sp = lp.filter((_, i) => keep[i]).map(p => [p[0], H - p[1]]);        // y up
      if (sp.length >= 3 && Math.abs(area(sp)) > 12) out.push(sp);
    }
    return { loops: out, area, px };
  }
  function townLetters(text, h, opts) {
    text = text || 'כוכב יאיר'; h = h || 1.8; opts = opts || {};
    const front = opts.color == null ? 0xf7f5ee : opts.color, side = opts.side == null ? 0x2a62b8 : opts.side, depth = opts.depth || Math.max(0.3, h * 0.24);
    return cached(['letters', text, h, front, side, depth].join(':'), () => {
      const K = new Kit('townLetters', 256), O = K.op, L = K.lit, rnd = rng(hash(text) + 9);
      let tr = null, groups = null, tris = 0;
      for (const tol of [0.9, 1.5, 2.4, 3.6, 5.5]) {
        tr = traceText(text, tol); const lp = tr.loops.map(p => ({ p, a: Math.abs(tr.area(p)), par: -1, dep: 0 })).sort((x, y) => y.a - x.a);
        const inside = (pt, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < (b[0] - a[0]) * (pt[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
        lp.forEach((l, i) => { for (let j = i - 1; j >= 0; j--) if (inside(l.p[0], lp[j].p)) { l.par = j; l.dep = lp[j].dep + 1; break; } });
        groups = []; lp.forEach((l, i) => { if (l.dep % 2 === 0) { l.holes = []; groups.push(l); } else if (lp[l.par].holes) lp[l.par].holes.push(l); });
        tris = 0; for (const g of groups) { let n = g.p.length; for (const hl of g.holes) n += hl.p.length; tris += n * 2 + (n - 2 + 2 * g.holes.length) * 2; }
        if (tris <= 5200) break;
      }
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const g of groups) for (const p of g.p) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
      if (!groups.length) { x0 = y0 = 0; x1 = y1 = 1; }
      const sc = h / (y1 - y0), W = (x1 - x0) * sc, PH = Math.max(0.45, h * 0.28), cxp = (x0 + x1) / 2, z1 = depth / 2, z0 = -depth / 2, sd = lin(side), sdD = lin(shade(side, 0.72)), fr = lin(front), bk = lin(shade(front, 0.82));
      const V = p => [(p[0] - cxp) * sc, PH + 0.04 + (p[1] - y0) * sc], ccw = (p, want) => (tr.area(p) > 0) === want ? p : p.slice().reverse();
      L.glow('self', 0.85);
      for (const g of groups) {
        const outer = ccw(g.p, true).map(V), holes = g.holes.map(hl => ccw(hl.p, false).map(V)), all = outer.concat(...holes);
        const faces = T.ShapeUtils.triangulateShape(outer.map(p => new T.Vector2(p[0], p[1])), holes.map(hh => hh.map(p => new T.Vector2(p[0], p[1]))));
        for (const f of faces) {
          let a = all[f[0]], b = all[f[1]], c = all[f[2]]; if (!a || !b || !c) continue;
          if ((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]) < 0) { const t = b; b = c; c = t; }
          L.tri([a[0], a[1], z1], [b[0], b[1], z1], [c[0], c[1], z1], fr); L.tri([a[0], a[1], z0], [c[0], c[1], z0], [b[0], b[1], z0], bk);
        }
        for (const lp of [outer].concat(holes)) for (let i = 0; i < lp.length; i++) { const p = lp[i], q = lp[(i + 1) % lp.length], up = q[0] - p[0] < 0; L.quad([p[0], p[1], z1], [p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], up ? sd : sdD); }
      }
      L.glow(0);
      // plinth, flower strip, uplights
      const pw = W + 1.2, pd = depth + 1.0;
      O.box(0, 0, 0, pw, PH - 0.08, pd, C.stone, { col2: C.stoneL }); O.box(0, PH - 0.08, 0, pw + 0.14, 0.12, pd + 0.14, C.stoneL, { no: '' });
      O.box(0, 0, pd / 2 + 0.4, pw, 0.16, 0.7, C.stoneD, { top: C.soil });
      const nf = Math.max(4, Math.round(pw / 0.55)), fc = [0xe8409a, 0xf2c230, 0xf4f1e8, 0xd8342b];
      for (let i = 0; i < nf; i++) { const x = -pw / 2 + pw * (i + 0.5) / nf; O.blob(x, 0.24, pd / 2 + 0.4 + (rnd() - 0.5) * 0.2, 0.2, 0.13, 0.2, C.leafD, C.leaf, rnd, true); O.blob(x + 0.08, 0.37, pd / 2 + 0.42, 0.08, 0.06, 0.08, fc[i % 4], null, null, 2); }
      L.glow(0xfff0c8, 1.8); for (let i = 0, n = Math.max(2, Math.round(W / 2.2)); i < n; i++) L.box(-W / 2 + W * (i + 0.5) / n, PH + 0.04, depth / 2 + 0.3, 0.22, 0.1, 0.14, 0xfff6dc, { no: 'b' }); L.glow(0);
      K.ob(0, 0, pw / 2, pd / 2, PH + h, 0); K.ob(0, pd / 2 + 0.4, pw / 2, 0.35, 0.3, 0);
      return K.finish({ w: +(pw + 0.14).toFixed(2), d: +(pd + 0.9).toFixed(2), h: +(PH + 0.04 + h).toFixed(2) });
    });
  }

  // ------------------------------------------------------------------ swimming pool
  function pSunbed(K, x, z, ry, col) {
    K.push(x, 0, z, ry); const O = K.op;                       // head toward -Z of the bed
    O.box(0, 0.24, 0.3, 0.62, 0.06, 1.3, C.white, { no: '' }); O.box(0, 0.3, 0.3, 0.54, 0.05, 1.22, col, { no: 'b' });
    for (const zz of [-0.2, 0.8]) O.box(0, 0, zz, 0.6, 0.24, 0.05, C.white, { no: 'tb' });
    K.push(0, 0.27, -0.35, 0, 0.62); O.box(0, 0, -0.3, 0.62, 0.05, 0.62, C.white, { no: '' }); O.box(0, 0.05, -0.3, 0.54, 0.05, 0.56, col, { no: 'b' }); K.pop();
    K.pop();
  }
  function pool(w, d) {
    w = w || 30; d = d || 20;
    return cached('pool:' + w + 'x' + d, () => {
      const K = new Kit('pool', 512), O = K.op, L = K.lit, G = K.gl, rnd = rng(w * 31 + d), DK = 0.3, hw = w / 2, hd = d / 2, DECK = 0xe6dcc6, COP = 0xf3ede0, BLU = 0x8fd6ee;
      const bw = clamp(w - 10, 6, 25), bd = clamp(d - 9, 4, 12.5), bx0 = -hw + 3, bx1 = bx0 + bw, bz0 = -hd + Math.min(5, (d - bd) * 0.56), bz1 = bz0 + bd, bcx = (bx0 + bx1) / 2, bcz = (bz0 + bz1) / 2, zf = hd - 0.45;
      // deck round the basin, full-width front step, coping
      O.box((-hw + bx0) / 2, 0, (zf - hd) / 2, bx0 + hw, DK, zf + hd, DECK); O.box((hw + bx1) / 2, 0, (zf - hd) / 2, hw - bx1, DK, zf + hd, DECK);
      O.box(bcx, 0, (bz1 + zf) / 2, bw, DK, zf - bz1, DECK, { no: 'lrb' }); O.box(bcx, 0, (-hd + bz0) / 2, bw, DK, bz0 + hd, DECK, { no: 'lrb' });
      O.box(0, 0, hd - 0.225, w, 0.15, 0.45, 0xd3c8b0);
      for (const [x, z, a, b] of [[bcx, bz0 - 0.15, bw + 0.6, 0.3], [bcx, bz1 + 0.15, bw + 0.6, 0.3], [bx0 - 0.15, bcz, 0.3, bd], [bx1 + 0.15, bcz, 0.3, bd]]) O.box(x, DK, z, a, 0.025, b, COP, { no: 'b' });
      // basin: tiled walls and floor with lane lines
      O.quad([bx0, 0.02, bz1], [bx1, 0.02, bz1], [bx1, 0.02, bz0], [bx0, 0.02, bz0], 0x86cfe9);
      O.quad([bx0, 0.02, bz0], [bx1, 0.02, bz0], [bx1, DK, bz0], [bx0, DK, bz0], BLU); O.quad([bx1, 0.02, bz1], [bx0, 0.02, bz1], [bx0, DK, bz1], [bx1, DK, bz1], BLU);
      O.quad([bx0, 0.02, bz1], [bx0, 0.02, bz0], [bx0, DK, bz0], [bx0, DK, bz1], BLU); O.quad([bx1, 0.02, bz0], [bx1, 0.02, bz1], [bx1, DK, bz1], [bx1, DK, bz0], BLU);
      const lanes = Math.max(2, Math.round(bd / 2.2)), lw = bd / lanes, wy = DK - 0.09;
      for (let i = 0; i < lanes; i++) { const z = bz0 + (i + 0.5) * lw; O.quad([bx0 + 1.2, 0.03, z + 0.14], [bx1 - 1.2, 0.03, z + 0.14], [bx1 - 1.2, 0.03, z - 0.14], [bx0 + 1.2, 0.03, z - 0.14], 0x1f5fa8); O.box(bx0 - 0.45, DK, z, 0.55, 0.45, 0.5, C.white, { top: 0x1f5fa8, no: 'b' }); }
      for (let i = 1; i < lanes; i++) { const z = bz0 + i * lw; for (let k = 0; k < 6; k++) O.box(bx0 + bw * (k + 0.5) / 6, wy - 0.02, z, bw / 6, 0.08, 0.08, [0xd8342b, 0xf4f1e8, 0x2f6fc0][k % 3], { no: 'lrb' }); }
      for (let i = 0; i < 3; i++) O.box(bx1 - 0.9, 0.02, bz1 - 0.35 - i * 0.32, 1.8, 0.06 + (2 - i) * 0.07, 0.32, 0xe4f3f8, { no: 'b' });
      for (const x of [bx0 + bw * 0.3, bx0 + bw * 0.7]) for (const dx of [-0.25, 0.25]) { O.box(x + dx, DK, bz0 - 0.3, 0.04, 0.8, 0.04, C.alu, { no: 'b' }); O.box(x + dx, DK + 0.76, bz0 - 0.02, 0.04, 0.04, 0.6, C.alu, { no: '' }); O.box(x + dx, 0.05, bz0 + 0.26, 0.04, DK + 0.73, 0.04, C.alu, { no: 'tb' }); }
      // water: its own mesh (userData.water)
      const Wg = new Geo('glass'), nx = 10, nz = 5;
      for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { const xa = bx0 + bw * i / nx, xb = bx0 + bw * (i + 1) / nx, za = bz0 + bd * j / nz, zb = bz0 + bd * (j + 1) / nz; Wg.quad([xa, wy, zb], [xb, wy, zb], [xb, wy, za], [xa, wy, za]); }
      K.ud.waterRect = { x: +bcx.toFixed(2), z: +bcz.toFixed(2), hl: bw / 2, hw: bd / 2, y: wy };
      // paddling pool (round, raised rim) when there is room
      const kx = (bx1 + hw) / 2, kz = bz1 - 2.2, kr = Math.min(2.1, (hw - bx1) / 2 - 0.9);
      if (kr > 1.1) {
        O.cyl(kx, DK, kz, kr + 0.22, 0.16, 12, COP, { cap: 0 }); for (let i = 0; i < 12; i++) { const a = i / 12 * 2 * PI, b = (i + 1) / 12 * 2 * PI; O.quad([kx + (kr + 0.22) * Math.cos(b), DK + 0.16, kz + (kr + 0.22) * Math.sin(b)], [kx + (kr + 0.22) * Math.cos(a), DK + 0.16, kz + (kr + 0.22) * Math.sin(a)], [kx + kr * Math.cos(a), DK + 0.16, kz + kr * Math.sin(a)], [kx + kr * Math.cos(b), DK + 0.16, kz + kr * Math.sin(b)], COP); Wg.tri([kx, DK + 0.1, kz], [kx + kr * Math.cos(b), DK + 0.1, kz + kr * Math.sin(b)], [kx + kr * Math.cos(a), DK + 0.1, kz + kr * Math.sin(a)]); }
        O.cyl(kx, DK, kz, kr, 0.02, 12, 0x9fdcf0, { flat: true }); O.cyl(kx, DK + 0.02, kz, 0.16, 0.5, 6, 0xf2c230, { r2: 0.1 }); O.blob(kx, DK + 0.62, kz, 0.3, 0.14, 0.3, 0xd8342b, 0xf2716a, null, true);
        K.ud.kidsPool = { x: +kx.toFixed(2), z: +kz.toFixed(2), r: kr };
      }
      K.parts.water = Wg.build();
      // fence: posts, rails, glass panels; gate gap in the front
      const fx = hw - 0.2, fzb = -hd + 0.2, fzf = zf - 0.2, gxc = Math.min(hw - 3, bx1 + 1.5), FH = 1.25;
      const run = (xa, za, xb, zb) => {
        const len = Math.hypot(xb - xa, zb - za), n = Math.max(1, Math.round(len / 2.6)), alongX = Math.abs(xb - xa) > Math.abs(zb - za);
        for (let i = 0; i <= n; i++) O.box(xa + (xb - xa) * i / n, DK, za + (zb - za) * i / n, 0.07, FH, 0.07, C.white, { no: 'b' });
        O.box((xa + xb) / 2, DK + FH - 0.06, (za + zb) / 2, alongX ? len : 0.05, 0.05, alongX ? 0.05 : len, C.white, { no: alongX ? 'lr' : 'fk' });
        const a = [xa, DK + 0.12, za], b = [xb, DK + 0.12, zb], c = [xb, DK + FH - 0.1, zb], e = [xa, DK + FH - 0.1, za]; G.quad(a, b, c, e); G.quad(b, a, e, c);
        K.ob((xa + xb) / 2, (za + zb) / 2, alongX ? len / 2 : 0.06, alongX ? 0.06 : len / 2, DK + FH, 0);
      };
      run(-fx, fzb, fx, fzb); run(-fx, fzb, -fx, fzf); run(fx, fzb, fx, fzf); run(-fx, fzf, gxc - 1.1, fzf); run(gxc + 1.1, fzf, fx, fzf);
      K.setDoor(gxc, hd + 0.6);
      const POOL = brand({ text: 'בריכת השחייה', sub: 'כוכב יאיר - צור יגאל', bg: '#1787C2', fg: '#FFFFFF', accent: '#FFD23A', shape: 'band', stripes: [[0.88, 0.96, '#FFD23A']] });
      for (const sx of [-1.1, 1.1]) O.box(gxc + sx, DK, fzf, 0.12, 2.75, 0.12, C.white, { no: 'b' }); K.board(POOL, gxc, DK + 2.4, fzf, 2.32, 0.72, { d: 0.1, back: true });
      // sunbeds and parasols: behind the pool and on the wide side
      const cols = [0x2f9fd8, 0xf2c230, 0xf4f1e8, 0xe8452c]; let ci = 0;
      K.push(0, DK, 0);
      const zb_ = (fzb + bz0) / 2 - 0.2;
      if (bz0 - fzb > 3) for (let x = bx0 + 0.8, i = 0; x < bx1 - 0.6; x += 1.0, i++) { if (i % 3 === 2) { pUmbrella(K, x - 0.25, zb_ + 0.2, 1.35, 2.4, 0xf4f1e8, cols[(ci >> 1) % 2 * 3], 8); x += 0.5; continue; } pSunbed(K, x, zb_, 0, cols[ci++ % 4]); }
      const xs = bx1 + 1.6;
      if (fx - bx1 > 3.2) for (let z = fzb + 1.4, i = 0; z < (kr > 1.1 ? kz - kr - 1.4 : fzf - 1.5); z += 1.0, i++) { if (i % 3 === 2) { pUmbrella(K, xs + 1.2, z - 0.25, 1.35, 2.4, 0x2f9fd8, 0xf4f1e8, 8); z += 0.5; continue; } pSunbed(K, xs + 1.1, z, -PI / 2, cols[ci++ % 4]); }
      // lifeguard chair facing the water
      const lx = bcx, lz = bz1 + 1.5;
      K.push(lx, 0, lz, PI);
      for (const a of [-0.45, 0.45]) for (const b of [-0.45, 0.45]) O.box(a, 0, b, 0.08, 1.75, 0.08, C.white, { no: 'b' });
      O.box(0, 1.7, 0, 1.1, 0.07, 1.1, C.woodL, { no: '' }); O.box(0, 1.77, -0.5, 1.0, 0.7, 0.06, C.white, { no: 'b' }); for (const a of [-0.5, 0.5]) O.box(a, 2.1, 0, 0.06, 0.06, 1.0, C.white, { no: '' });
      for (let i = 0; i < 4; i++) O.box(0, 0.35 + i * 0.36, -0.52, 0.9, 0.05, 0.08, C.woodL, { no: '' });
      for (const a of [-0.5, 0.5]) for (const b of [-0.5, 0.5]) O.box(a, 1.77, b, 0.05, 1.25, 0.05, C.white, { no: 'b' });
      O.cyl(0, 3.02, 0, 0.95, 0.4, 4, 0xd8342b, { r2: 0, a0: PI / 4, flat: true, col2: 0xf2c230 });
      O.cyl(0.62, 1.0, 0.3, 0.26, 0.09, 8, 0xf08a1c, { cap: 2, flat: true });
      K.pop(); K.ob(lx, lz, 0.6, 0.6, 3.4 + DK, 0);
      // shower, bins, lamps
      O.box(-fx + 1.0, 0, fzf - 1.0, 1.2, 0.03, 1.2, 0x9fb7c4); O.box(-fx + 1.0, 0, fzf - 1.45, 0.07, 2.2, 0.07, C.alu); O.box(-fx + 1.0, 2.14, fzf - 1.25, 0.07, 0.06, 0.4, C.alu, { no: '' }); O.box(-fx + 1.0, 2.06, fzf - 1.08, 0.16, 0.06, 0.16, C.alu, { no: '' });
      K.pop();
      for (const [x, z] of [[-fx + 0.5, fzb + 0.5], [fx - 0.5, fzb + 0.5], [-fx + 0.5, fzf - 0.5], [fx - 0.5, fzf - 0.5]]) { K.push(0, DK, 0); pLamp(K, x, z, 3.6, C.white); K.pop(); }
      return K.finish({ w, d, h: 3.9 }, { post(g, t, m) { const wm = mesh(g, t.parts.water, m.water, 'water', false); wm.renderOrder = 1; g.userData.water = wm; } });
    });
  }

  // ------------------------------------------------------------------ public places
  // Arch ring: centre (cx, cy), radii r0 < r1, between z0 (back) and z1 (front), angles a0..a1 (0 = +X, PI / 2 = up)
  function arch(G, cx, cy, r0, r1, z0, z1, a0, a1, n, colFn) {
    for (let i = 0; i < n; i++) {
      const a = a0 + (a1 - a0) * i / n, b = a0 + (a1 - a0) * (i + 1) / n, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), col = colFn(i);
      const A0 = [cx + r0 * ca, cy + r0 * sa], A1 = [cx + r1 * ca, cy + r1 * sa], B0 = [cx + r0 * cb, cy + r0 * sb], B1 = [cx + r1 * cb, cy + r1 * sb];
      G.quad([A0[0], A0[1], z1], [A1[0], A1[1], z1], [B1[0], B1[1], z1], [B0[0], B0[1], z1], col);
      G.quad([A0[0], A0[1], z0], [A0[0], A0[1], z1], [B0[0], B0[1], z1], [B0[0], B0[1], z0], shade(col, 0.8)); G.quad([A1[0], A1[1], z1], [A1[0], A1[1], z0], [B1[0], B1[1], z0], [B1[0], B1[1], z1], shade(col, 0.92));
    }
  }
  // Thin bar between two points of the plane z (for stars and lattices)
  function bar(G, x0, y0, x1, y1, z, t, d, col) { const l = Math.hypot(x1 - x0, y1 - y0); G.push((x0 + x1) / 2, (y0 + y1) / 2, z, 0, 0, Math.atan2(y1 - y0, x1 - x0)); G.box(0, -t / 2, 0, l, t, d, col, { no: 'lr' }); G.pop(); }
  function fan(G, cx, cy, r, z, a0, a1, n, colFn) { for (let i = 0; i < n; i++) { const a = a0 + (a1 - a0) * i / n, b = a0 + (a1 - a0) * (i + 1) / n; G.tri([cx, cy, z], [cx + r * Math.cos(a), cy + r * Math.sin(a), z], [cx + r * Math.cos(b), cy + r * Math.sin(b), z], colFn(i)); } }

  function synagogueFront(w, seed) {
    w = w || 8; seed = (seed | 0) >>> 0;
    return cached('syn:' + w + ':' + seed, () => {
      const K = new Kit('synagogueFront', 512), O = K.op, L = K.lit, hw = w / 2, HB = 6.2, zs = 0.3, zp = 0.52, GL = [0x2f6fc0, 0xe8b830, 0xb8323a, 0x2f9fd8, 0x3d8b52];
      const names = ['אוהל יצחק', 'היכל שלמה', 'שערי ציון', 'נר תמיד', 'אהבת ישראל'], nm = names[seed % names.length];
      O.box(0, 0, zs / 2, w, HB, zs, C.stone, { no: 'kb', col2: C.stoneL });
      for (const sx of [-1, 1]) { const a = 1.82, b = hw; O.box(sx * (a + b) / 2, 0, zs + 0.04, b - a, 0.7, 0.08, C.stoneD, { no: 'kb' }); }
      O.box(0, HB, zs / 2 + 0.06, w + 0.3, 0.16, zs + 0.2, C.stoneL, { no: 'k' });
      O.tri([-hw, HB + 0.16, zs], [hw, HB + 0.16, zs], [0, HB + 1.0, zs], C.stone, C.stone, C.stoneL); O.quad([hw, HB + 0.16, zs], [hw, HB + 0.16, 0], [0, HB + 1.0, 0], [0, HB + 1.0, zs], C.stoneD); O.quad([-hw, HB + 0.16, 0], [-hw, HB + 0.16, zs], [0, HB + 1.0, zs], [0, HB + 1.0, 0], C.stoneD);
      // steps, door leaves, stained-glass tympanum, arch
      O.box(0, 0, zs + 0.75, 4.6, 0.15, 1.5, C.stoneD); O.box(0, 0.15, zs + 0.55, 3.8, 0.15, 1.1, C.stoneL, { no: 'b' });
      const y0 = 0.3, ys = 2.75, R = 1.22;
      for (const sx of [-1, 1]) { O.box(sx * 0.6, y0, zs + 0.04, 1.16, ys - y0, 0.08, C.woodD, { no: 'kb' }); for (const yy of [0.55, 1.65]) O.box(sx * 0.6, yy, zs + 0.09, 0.8, 0.85, 0.03, C.wood, { no: 'kb' }); O.box(sx * 0.1, 1.35, zs + 0.11, 0.04, 0.34, 0.04, C.gold, { no: 'k' }); }
      L.glow(WARM, 1.1); fan(L, 0, ys, R, zs + 0.03, 0, PI, 7, i => GL[i % GL.length]); L.glow(0);
      for (let i = 1; i < 7; i++) { const a = i / 7 * PI; bar(O, 0, ys, R * Math.cos(a), ys + R * Math.sin(a), zs + 0.05, 0.04, 0.04, C.stoneD); }
      O.box(0, ys - 0.05, zs + 0.06, 2.5, 0.1, 0.1, C.stoneL, { no: 'k' });
      arch(O, 0, ys, R, R + 0.38, zs, zp, 0, PI, 9, i => i % 2 ? C.stoneL : C.stoneD);
      for (const sx of [-1, 1]) { O.box(sx * (R + 0.19), y0, (zs + zp) / 2, 0.38, ys - y0, zp - zs, C.stoneL, { no: 'kb' }); O.box(sx * (R + 0.19), ys - 0.16, (zs + zp) / 2 + 0.02, 0.48, 0.16, zp - zs + 0.06, C.stoneD, { no: 'k' }); O.box(sx * (R + 0.19), y0, (zs + zp) / 2 + 0.02, 0.48, 0.2, zp - zs + 0.06, C.stoneD, { no: 'k' }); }
      O.box(R + 0.0, 1.55, zp + 0.012, 0.05, 0.16, 0.025, C.gold, { ry: 0, no: 'k' });
      // name plaque
      K.board({ text: 'בית כנסת', sub: nm, bg: '#1F3F77', fg: '#F6E7C3', accent: '#C9A24B', shape: 'plaque' }, 0, 4.66, zs + 0.03, 2.7, 0.86, { d: 0.06, ppm: 170 });
      // symbol: round window with a star of David, or a menorah
      const sy = 5.68;
      if (seed % 2 === 0) {
        L.glow(WARM, 1.1); fan(L, 0, sy, 0.6, zs + 0.02, 0, 2 * PI, 12, i => i % 2 ? 0x2f6fc0 : 0x4f8fd8); L.glow(0);
        arch(O, 0, sy, 0.6, 0.76, zs, zs + 0.14, 0, 2 * PI, 12, i => i % 2 ? C.stoneL : C.stoneD);
        for (const s of [1, -1]) { const p = [0, 1, 2].map(k => { const a = s * PI / 2 + k * 2 * PI / 3; return [0.5 * Math.cos(a), sy + 0.5 * Math.sin(a)]; }); for (let k = 0; k < 3; k++) bar(O, p[k][0], p[k][1], p[(k + 1) % 3][0], p[(k + 1) % 3][1], zs + 0.07, 0.07, 0.06, C.gold); }
      } else {
        O.box(0, sy - 0.62, zs + 0.04, 0.5, 0.08, 0.08, C.gold, { no: 'k' }); O.box(0, sy - 0.54, zs + 0.04, 0.28, 0.07, 0.08, C.gold, { no: 'kb' }); O.box(0, sy - 0.5, zs + 0.04, 0.08, 0.98, 0.08, C.gold, { no: 'kb' });
        for (let i = 1; i <= 3; i++) { arch(O, 0, sy + 0.2, i * 0.2 - 0.035, i * 0.2 + 0.035, zs, zs + 0.08, PI, 2 * PI, 8, () => C.gold); for (const sx of [-1, 1]) O.box(sx * i * 0.2, sy + 0.2, zs + 0.04, 0.07, 0.28, 0.08, C.gold, { no: 'kb' }); }
        L.glow(0xffb040, 2.0); for (let i = -3; i <= 3; i++) L.box(i * 0.2, sy + 0.49, zs + 0.04, 0.07, 0.11, 0.07, 0xffc860, { no: 'kb' }); L.glow(0);
      }
      // side windows and lanterns
      if (w >= 6.4) for (const sx of [-1, 1]) {
        const x = sx * Math.min(hw - 1.0, (R + 0.38 + hw) / 2 + 0.1), wy0 = 1.7, wy1 = 3.5, r = 0.36;
        L.glow(WARM, 1.0); L.quad([x - r, wy0, zs + 0.02], [x + r, wy0, zs + 0.02], [x + r, wy1, zs + 0.02], [x - r, wy1, zs + 0.02], 0x2f6fc0, 0x6fb0e8); fan(L, x, wy1, r, zs + 0.02, 0, PI, 5, i => GL[(i + 1) % GL.length]); L.glow(0);
        arch(O, x, wy1, r, r + 0.12, zs, zs + 0.1, 0, PI, 5, () => C.stoneL); for (const e of [-1, 1]) O.box(x + e * (r + 0.06), wy0, zs + 0.05, 0.12, wy1 - wy0, 0.1, C.stoneL, { no: 'kb' }); O.box(x, wy0 - 0.1, zs + 0.07, 2 * r + 0.4, 0.1, 0.14, C.stoneD, { no: 'k' });
        bar(O, x, wy0, x, wy1 + r, zs + 0.04, 0.035, 0.03, C.stoneD); bar(O, x - r, (wy0 + wy1) / 2, x + r, (wy0 + wy1) / 2, zs + 0.04, 0.035, 0.03, C.stoneD);
      }
      for (const sx of [-1, 1]) { O.box(sx * 2.05, 2.5, zs + 0.1, 0.05, 0.05, 0.2, C.dark, { no: 'k' }); L.glow(0xfff0c8, 1.8); L.box(sx * 2.05, 2.12, zs + 0.2, 0.2, 0.34, 0.2, 0xfff6dc, { no: '' }); L.glow(0); O.box(sx * 2.05, 2.46, zs + 0.2, 0.26, 0.05, 0.26, C.dark, { no: '' }); }
      K.setDoor(0, 2.1);
      return K.finish({ w: +(w + 0.3).toFixed(2), d: 1.8, h: HB + 1.0 });
    });
  }

  function barLeaf(K, x0, x1, y0, y1, z, frame, cols, step) {
    const O = K.op, w = x1 - x0; O.box((x0 + x1) / 2, y0, z, w, 0.07, 0.05, frame, { no: '' }); O.box((x0 + x1) / 2, y1 - 0.07, z, w, 0.07, 0.05, frame, { no: '' });
    for (const x of [x0 + 0.035, x1 - 0.035]) O.box(x, y0 + 0.07, z, 0.07, y1 - y0 - 0.14, 0.05, frame, { no: 'tb' });
    const n = Math.max(2, Math.round(w / (step || 0.2))); for (let i = 1; i < n; i++) O.box(x0 + w * i / n, y0 + 0.07, z, 0.035, y1 - y0 - 0.14, 0.035, cols[i % cols.length], { no: 'tb' });
  }
  function schoolGate(text) {
    text = text || 'בית ספר יסודי';
    return cached('school:' + text, () => {
      const K = new Kit('schoolGate', 1024), O = K.op, KID = [0xd8342b, 0xf2c230, 0x2f6fc0, 0x48b04a], BL = 0x2f6fc0;
      const pencil = (x, body) => {
        O.cyl(x, 0, 0, 0.3, 0.3, 6, 0xf08a9a, { flat: true, cap: 0 }); O.cyl(x, 0.3, 0, 0.31, 0.2, 6, C.alu, { flat: true, cap: 0 }); O.cyl(x, 0.5, 0, 0.3, 3.4, 6, body, { flat: true, cap: 0 });
        O.cyl(x, 3.9, 0, 0.3, 0.55, 6, C.woodL, { flat: true, r2: 0.09, cap: 0 }); O.cyl(x, 4.45, 0, 0.09, 0.2, 6, C.dark, { flat: true, r2: 0 }); K.ob(x, 0, 0.3, 0.3, 4.65, 0);
      };
      pencil(-2.9, 0xf2c230); pencil(2.9, 0xd8342b);
      const SG = brand({ text, sub: '', bg: '#2F9FD8', fg: '#FFFFFF', accent: '#FFD23A', accent2: '#E8452C', shape: 'stripes' });
      K.board(SG, 0, 3.5, 0, 5.3, 0.82, { d: 0.16, back: true, ppm: 150 });
      barLeaf(K, -2.58, -0.02, 0.1, 2.0, 0, BL, KID); barLeaf(K, 0.02, 2.58, 0.1, 2.0, 0, BL, KID);
      K.ob(-1.3, 0, 1.3, 0.06, 2.0, 0, { leaf: 0 }); K.ob(1.3, 0, 1.3, 0.06, 2.0, 0, { leaf: 1 });
      // pedestrian gate and fence wings on a low wall
      O.box(4.6, 0, 0, 0.16, 2.3, 0.16, BL); barLeaf(K, 3.24, 4.5, 0.1, 2.0, 0, 0x48b04a, KID); K.ob(3.87, 0, 0.63, 0.06, 2.0, 0, { leaf: 2 }); K.ob(4.6, 0, 0.1, 0.1, 2.3, 0);
      for (const [a, b] of [[4.68, 6.2], [-6.2, -3.22]]) { O.box((a + b) / 2, 0, 0, b - a, 0.5, 0.3, C.offw, { top: C.stoneL }); barLeaf(K, a, b, 0.5, 2.0, 0, BL, KID); K.ob((a + b) / 2, 0, (b - a) / 2, 0.15, 2.0, 0); }
      O.box(-6.2, 0, 0, 0.16, 2.3, 0.16, BL); O.box(6.2, 0, 0, 0.16, 2.3, 0.16, BL);
      K.setDoor(3.87, 0.9);
      return K.finish({ w: 12.6, d: 0.8, h: 4.65 });
    });
  }

  function flagPole(h) {
    h = h || 8;
    return cached('flag:' + h, () => {
      const K = new Kit('flagPole', 64), O = K.op, F = new Geo('op');
      O.box(0, 0, 0, 0.6, 0.2, 0.6, C.stoneD); O.box(0, 0.2, 0, 0.36, 0.14, 0.36, C.stoneL, { no: 'b' }); O.cyl(0, 0.34, 0, 0.06, h - 0.34, 6, C.greyL, { r2: 0.035, cap: 0 }); O.blob(0, h + 0.06, 0, 0.09, 0.09, 0.09, C.gold, C.gold, null, 2);
      pFlag(F, 0, 0, 0, h * 0.2, h * 0.14, false, 0); K.parts.flag = F.build(); K.ob(0, 0, 0.3, 0.3, h, 0);
      return K.finish({ w: 0.6 + h * 0.2, d: 0.6, h: +(h + 0.15).toFixed(2) }, { post(g, t, m) { const f = mesh(g, t.parts.flag, m.opD, 'flag', true); f.position.set(0.04, h - 0.08, 0); g.userData.flag = f; } });
    });
  }

  function viewpoint(seed) {
    seed = (seed | 0) >>> 0;
    return cached('view:' + seed, () => {
      const K = new Kit('viewpoint', 512), O = K.op, L = K.lit, rnd = rng(seed * 131 + 7), sgn = seed % 2 ? -1 : 1, WD = seed % 3 === 1 ? 0x70492a : C.wood;
      O.box(0, 0, 0, 9, 0.2, 6.5, C.stoneD, { top: C.pave }); O.box(0, 0.2, 0, 8.2, 0.012, 5.7, C.stoneL, { no: 'b' }); O.box(0, 0, 3.55, 3.2, 0.1, 0.6, C.stoneD);
      K.push(0, 0.21, 0);
      // railing on the far side and the two ends
      const rail = (xa, za, xb, zb) => { const len = Math.hypot(xb - xa, zb - za), n = Math.max(1, Math.round(len / 1.5)), ax = Math.abs(xb - xa) > 0.1; for (let i = 0; i <= n; i++) O.box(xa + (xb - xa) * i / n, 0, za + (zb - za) * i / n, 0.07, 1.1, 0.07, C.steelD, { no: 'b' }); for (const y of [0.5, 1.05]) O.box((xa + xb) / 2, y, (za + zb) / 2, ax ? len : 0.05, 0.06, ax ? 0.05 : len, y > 1 ? WD : C.steelD, { no: ax ? 'lr' : 'fk' }); K.ob((xa + xb) / 2, (za + zb) / 2, ax ? len / 2 : 0.06, ax ? 0.06 : len / 2, 1.3, 0); };
      rail(-4.3, -3.05, 4.3, -3.05); rail(-4.3, -3.05, -4.3, 0.6); rail(4.3, -3.05, 4.3, 0.6);
      // pergola with benches
      const pw = 4.6, pd = 3.0, ph = 2.55, pz = -0.9;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) { O.box(sx * pw / 2, 0, pz + sz * pd / 2, 0.14, ph, 0.14, WD, { no: 'b' }); K.ob(sx * pw / 2, pz + sz * pd / 2, 0.1, 0.1, ph, 0); }
      for (const sz of [-1, 1]) O.box(0, ph, pz + sz * pd / 2, pw + 0.7, 0.16, 0.1, WD, { no: '' });
      for (let i = 0; i < 9; i++) O.box(-pw / 2 - 0.1 + i * (pw + 0.2) / 8, ph + 0.16, pz, 0.08, 0.12, pd + 0.8, i % 2 ? C.woodL : WD, { no: '' });
      pBench(K, -1.1, pz - 0.2, 0, 1.7, WD); pBench(K, 1.1, pz - 0.2, 0, 1.7, WD);
      // binocular post and info lectern
      const bx = sgn * 3.3;
      O.cyl(bx, 0, -2.4, 0.09, 1.25, 6, C.steel); O.box(bx, 0, -2.4, 0.4, 0.05, 0.4, C.steelD); O.box(bx, 1.25, -2.4, 0.32, 0.22, 0.2, 0x4d7ea8, { no: '' });
      for (const e of [-0.09, 0.09]) O.cyl(bx + e, 0, 0, 0, 0, 3, C.dark); K.push(bx, 1.36, -2.4, 0, PI / 2); for (const e of [-0.085, 0.085]) O.cyl(e, -0.36, 0, 0.065, 0.36, 6, 0x3d6a92, { cap: 2 }); K.pop(); K.ob(bx, -2.4, 0.2, 0.25, 1.5, 0);
      O.box(-bx, 0, -2.45, 0.1, 0.85, 0.1, C.steelD, { no: 'b' });
      K.board(null, -bx, 1.0, -2.4, 1.25, 0.7, { rx: -0.9, d: 0.05, key: 'info', paint(c, W, H) {
        c.fillStyle = '#e9f1f6'; c.fillRect(0, 0, W, H); c.fillStyle = '#bcd9ea'; c.fillRect(0, 0, W, H * 0.62);
        const hill = (y, col, f, ph) => { c.fillStyle = col; c.beginPath(); c.moveTo(0, H); for (let x = 0; x <= W; x += 6) c.lineTo(x, H * y - Math.sin(x / W * f + ph) * H * 0.07 - Math.sin(x / W * f * 2.3 + ph * 2) * H * 0.03); c.lineTo(W, H); c.fill(); };
        hill(0.5, '#a9c3a0', 7, 0.5); hill(0.62, '#86ad7c', 9, 2.1); hill(0.75, '#6a9860', 6, 4.0);
        c.fillStyle = '#1f4e8c'; c.fillRect(0, 0, W, H * 0.2); label(c, 'מצפור', W / 2, H * 0.1, W * 0.5, H * 0.12, { color: '#ffffff' });
        for (const p of [[0.2, 0.42, 'הרי שומרון'], [0.52, 0.36, 'כוכב יאיר'], [0.82, 0.44, 'השרון']]) { c.fillStyle = '#c8102e'; c.beginPath(); c.arc(W * p[0], H * p[1] + H * 0.08, H * 0.018, 0, 2 * PI); c.fill(); label(c, p[2], W * p[0], H * p[1], W * 0.24, H * 0.06, { color: '#1b1b1d', weight: 700 }); }
      } });
      K.ob(-bx, -2.4, 0.65, 0.3, 1.3, 0);
      pPlanter(K, -3.6, 2.6, 0.9, 0.9, 0.5, C.stoneD, rnd, { big: 1.2, flowers: 0xe8409a }); pPlanter(K, 3.6, 2.6, 0.9, 0.9, 0.5, C.stoneD, rnd, { big: 1.2, flowers: 0xf2c230 });
      pBin(K, sgn * 3.7, 0.9, 0x2c5a3a); pLamp(K, -4.1, 2.9, 3.2); pLamp(K, 4.1, 2.9, 3.2);
      K.pop(); K.setDoor(0, 4.2);
      return K.finish({ w: 9, d: 7.1, h: 3.2 });
    });
  }

  function memorial(seed) {
    seed = (seed | 0) >>> 0;
    return cached('mem:' + seed, () => {
      const K = new Kit('memorial', 512), O = K.op, L = K.lit, rnd = rng(seed * 71 + 13), v = seed % 3, R = 3.4, oct = [];
      for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * 2 * PI; oct.push([R * Math.cos(a), R * Math.sin(a)]); }
      O.cyl(0, 0, 0, R, 0.15, 8, C.stoneD, { a0: PI / 8, flat: true, top: C.pave }); O.cyl(0, 0.15, 0, R * 0.6, 0.12, 8, C.stoneL, { a0: PI / 8, flat: true, top: C.stoneL });
      const y0 = 0.27; let top = 4;
      if (v === 0) {                                             // three rising slabs
        [[-0.75, 2.3, 0.18], [0, 3.6, 0], [0.75, 2.9, -0.18]].forEach((s, i) => { K.push(s[0], y0, -0.5 + Math.abs(s[0]) * 0.3, s[2]); O.box(0, 0, 0, 0.6, s[1], 0.36, i === 1 ? C.stoneL : C.stone, { no: 'b', col2: C.stoneL }); O.quad([-0.3, s[1], 0.18], [0.3, s[1], 0.18], [0.3, s[1] + 0.25, -0.18], [-0.3, s[1] + 0.25, -0.18], C.stoneL); K.pop(); }); top = 3.9;
      } else if (v === 1) {                                      // obelisk on a stepped base
        O.box(0, y0, -0.5, 1.5, 0.3, 1.5, C.stoneD, { no: 'b' }); O.box(0, y0 + 0.3, -0.5, 1.1, 0.3, 1.1, C.stone, { no: 'b' });
        O.cyl(0, y0 + 0.6, -0.5, 0.52, 3.2, 4, C.stoneL, { r2: 0.3, a0: PI / 4, flat: true, cap: 0, col2: C.stoneL }); O.cyl(0, y0 + 3.8, -0.5, 0.3, 0.4, 4, C.stone, { r2: 0, a0: PI / 4, flat: true }); top = 4.5;
      } else {                                                   // rough standing stone
        const P = [[-0.9, 0, 0.35], [0.9, 0, 0.4], [1.0, 0, -0.45], [-0.8, 0, -0.4], [-0.55, 2.9, 0.2], [0.45, 3.3, 0.25], [0.6, 3.0, -0.3], [-0.5, 2.6, -0.25]].map(p => [p[0], y0 + p[1], p[2] - 0.5]);
        for (const f of [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) O.quad(P[f[0]], P[f[1]], P[f[2]], P[f[3]], C.stone, C.stoneL); O.quad(P[4], P[5], P[6], P[7], C.stoneL); top = 3.6;
      }
      // plaque, eternal flame, wreath
      K.board(null, 0, y0 + 0.62, v === 1 ? 0.32 : 0.36, 1.25, 0.7, { rx: -0.45, d: 0.06, edge: 0x1b1b1d, key: 'plq', paint: PAINT.plate('#1b1b1d', [['יזכור', '#d6a735', 1.4], ['לזכר בני היישוב', '#e9e3d6', 0.8]], { border: '#d6a735', sheen: false }) });
      O.cyl(1.9, y0, 0.9, 0.22, 0.75, 6, C.stoneD, { flat: true }); O.cyl(1.9, y0 + 0.75, 0.9, 0.2, 0.14, 6, C.dark, { r2: 0.36, flat: true, cap: 0 }); O.cyl(1.9, y0 + 0.86, 0.9, 0.34, 0.02, 6, C.black, { flat: true });
      L.glow(0xff9a30, 2.2); L.cyl(1.9, y0 + 0.88, 0.9, 0.2, 0.5, 5, 0xffb040, { r2: 0, flat: true, col2: 0xffe08a }); L.cyl(1.98, y0 + 0.88, 0.95, 0.12, 0.32, 4, 0xff7a20, { r2: 0, flat: true }); L.glow(0);
      K.push(-1.5, y0 + 0.02, 1.0, 0, -1.2); for (let i = 0; i < 8; i++) { const a = i / 8 * 2 * PI; O.blob(0.3 * Math.cos(a), 0.3 * Math.sin(a), 0, 0.13, 0.13, 0.08, C.leafD, C.leaf, null, 2); if (i % 2) O.blob(0.3 * Math.cos(a), 0.3 * Math.sin(a), 0.07, 0.05, 0.05, 0.04, i % 4 === 1 ? 0xd8342b : 0xf4f1e8, null, null, 2); } K.pop();
      // chain posts round the back, benches, flag
      for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * 2 * PI; if (Math.sin(a) > 0.5) continue; const x = (R - 0.25) * Math.cos(a), z = (R - 0.25) * Math.sin(a); O.cyl(x, 0.15, z, 0.07, 0.75, 5, C.dark); O.blob(x, 0.95, z, 0.09, 0.09, 0.09, C.dark, C.steelD, null, 2); }
      K.push(0, 0.15, 0); pBench(K, -2.2, 2.0, PI * 0.82, 1.5, C.woodD); pBench(K, 2.4, 2.1, -PI * 0.82, 1.5, C.woodD); K.pop();
      pFlagPole(K, -2.3, -1.6, 6.5, seed);
      K.ob(0, -0.5, 1.1, 0.7, top, 0); K.ob(1.9, 0.9, 0.3, 0.3, 1.4, 0); K.setDoor(0, R + 0.5);
      return K.finish({ w: 6.9, d: 6.9, h: 6.6 });
    });
  }

  function atm() {
    return cached('atm', () => {
      const K = new Kit('atm', 256), O = K.op;
      O.box(0, 0, -0.05, 1.5, 0.06, 1.2, C.concL); for (const sx of [-1, 1]) O.box(sx * 0.62, 0.06, -0.2, 0.06, 2.24, 0.75, 0x1d4f9c, { no: 'b' });
      O.box(0, 0.06, -0.55, 1.24, 2.24, 0.06, 0x1d4f9c, { no: 'b' }); O.box(0, 2.3, -0.1, 1.5, 0.08, 1.15, 0x163c78, { no: '' });
      K.push(0, 0.06, -0.3); pATM(K, 0, 0); K.pop(); K.obs.length = 0; K.ob(0, -0.2, 0.68, 0.42, 2.4, 0); K.setDoor(0, 0.9);
      return K.finish({ w: 1.5, d: 1.2, h: 2.38 });
    });
  }

  function billboard(spec, w, h) {
    const s = brand(spec || 'aroma'); w = w || 6; h = h || 3;
    return cached(['bb', s.key, w, h].join(':'), () => {
      const K = new Kit('billboard:' + s.key, 1024), O = K.op, L = K.lit, y0 = 3.2, D = 0.36;
      for (const sx of w > 4.5 ? [-w * 0.3, w * 0.3] : [0]) { O.box(sx, 0, 0, 0.5, 0.25, 0.7, C.conc); O.box(sx, 0.25, 0, 0.22, y0 + h * 0.5, 0.3, C.steelD, { no: 'b' }); K.ob(sx, 0, 0.25, 0.35, y0 + h, 0); }
      O.box(0, y0 - 0.12, 0, w + 0.2, 0.12, D + 0.5, C.steelD, { no: '' });
      K.board(s, 0, y0 + h / 2, 0, w, h, { d: D, back: true, ppm: Math.min(160, 1000 / w), edge: 0x33363b });
      O.box(0, y0 + h, 0, w + 0.12, 0.08, D + 0.08, 0x33363b, { no: 'b' });
      const n = Math.max(2, Math.round(w / 2));
      for (let i = 0; i < n; i++) for (const sz of [-1, 1]) { const x = -w / 2 + w * (i + 0.5) / n; O.box(x, y0 - 0.1, sz * (D / 2 + 0.38), 0.04, 0.04, 0.5, C.steelD, { no: 'fk' }); L.glow(0xfff0c8, 1.8); L.box(x, y0 - 0.1, sz * (D / 2 + 0.62), 0.3, 0.1, 0.14, 0xfff6dc, { no: '' }); L.glow(0); }
      return K.finish({ w: w + 0.2, d: D + 1.5, h: +(y0 + h + 0.08).toFixed(2) });
    });
  }

  function marketStall(seed) {
    seed = (seed | 0) >>> 0;
    return cached('stall:' + seed, () => {
      const K = new Kit('marketStall', 256), O = K.op, rnd = rng(seed * 53 + 3), v = seed % 4;
      const T_ = [['פירות וירקות', 0x3f9a46, [0xf08a1c, 0xd8342b, 0x4f9c42, 0xf2c230, 0x7b4a9c]], ['פרחים', 0xd4487a, [0xe8409a, 0xf2c230, 0xf4f1e8, 0xd8342b, 0x7b4a9c]], ['לחם ומאפים', 0xa2703f, [0xc79a62, 0xa2703f, 0xe3c16f, 0x8a5a30]], ['פיצוחים ותבלינים', 0xd8342b, [0x8a5a30, 0xe3c16f, 0xc8502e, 0x4f9c42, 0xf2c230]]][v];
      const ac = T_[1], pal = T_[2];
      for (const sx of [-1.3, 1.3]) for (const sz of [-0.85, 0.85]) O.box(sx, 0, sz, 0.07, sz > 0 ? 2.05 : 2.45, 0.07, C.steel, { no: 'b' });
      const O2 = K.op; for (let i = 0; i < 6; i++) { const a = -1.5 + i * 0.5, b = a + 0.5, c = i % 2 ? 0xf4f1e8 : ac; O2.quad([a, 2.05, 1.05], [b, 2.05, 1.05], [b, 2.5, -1.0], [a, 2.5, -1.0], c); O2.quad([b, 2.05, 1.05], [a, 2.05, 1.05], [a, 2.5, -1.0], [b, 2.5, -1.0], shade(c, 0.62)); O2.quad([a, 1.87, 1.05], [b, 1.87, 1.05], [b, 2.05, 1.05], [a, 2.05, 1.05], c); O2.quad([b, 1.87, 1.05], [a, 1.87, 1.05], [a, 2.05, 1.05], [b, 2.05, 1.05], shade(c, 0.62)); }
      O.box(0, 0, 0.15, 2.5, 0.78, 1.0, C.woodL, { top: C.wood }); O.box(0, 0.78, -0.2, 2.5, 0.3, 0.3, C.wood, { no: 'b' });
      for (let i = 0; i < 5; i++) for (let j = 0; j < 2; j++) {
        const x = -1.0 + i * 0.5, z = j ? -0.2 : 0.3, y = j ? 1.08 : 0.78, col = pal[(i + j * 2 + seed) % pal.length];
        O.box(x, y, z, 0.44, 0.12, j ? 0.28 : 0.5, C.woodD, { no: 'b' });
        if (v === 1) { for (let k = 0; k < 3; k++) O.blob(x - 0.13 + k * 0.13, y + 0.3, z + (rnd() - 0.5) * 0.12, 0.09, 0.09, 0.09, col, shade(col, 1.3), null, 2); O.blob(x, y + 0.17, z, 0.17, 0.08, 0.13, C.leafD, C.leaf, null, 2); }
        else if (v === 2) for (let k = 0; k < 2; k++) O.box(x - 0.1 + k * 0.2, y + 0.12, z, 0.16, 0.1, j ? 0.24 : 0.4, col, { no: 'b', top: shade(col, 1.2) });
        else O.blob(x, y + 0.14, z, 0.2, 0.1, j ? 0.13 : 0.22, col, shade(col, 1.25), rnd, true);
      }
      O.box(1.0, 0.78, 0.5, 0.3, 0.1, 0.3, C.steel, { no: 'b' }); O.box(1.0, 0.88, 0.5, 0.26, 0.02, 0.26, C.alu, { no: 'b' });
      K.board({ text: T_[0], sub: '', bg: css(ac), fg: '#FFFFFF', accent: '#FFFFFF', shape: 'frame' }, 0, 2.2, 1.09, 2.2, 0.46, { d: 0.04, ppm: 110 });
      K.ob(0, 0.1, 1.3, 0.75, 1.3, 0); K.setDoor(0, 1.6);
      return K.finish({ w: 3.0, d: 2.2, h: 2.6 });
    });
  }

  function fireStationFront(w) {
    w = w || 14;
    return cached('fire:' + w, () => {
      const K = new Kit('fireStationFront', 1024), O = K.op, L = K.lit, G = K.gl, hw = w / 2, DH = 4.0, PW = 0.6, dw = (w - 4 * PW) / 3, RED = 0xc4161c, z = 0.22;
      for (let i = 0; i < 4; i++) { const x = -hw + PW / 2 + i * (dw + PW); O.box(x, 0, 0.15, PW, DH + 0.25, 0.3, C.offw, { no: 'kb' }); O.box(x, 0, 0.19, PW + 0.04, 0.8, 0.38, 0x55514b, { no: 'kb' }); for (let k = 0; k < 3; k++) O.box(x, 0.84 + k * 0.5, 0.31, PW, 0.12, 0.012, k % 2 ? 0x1b1b1d : C.yellow, { no: 'kb' }); }
      O.box(0, DH, 0.17, w, 0.25, 0.34, C.offw, { no: 'kb' });
      for (let i = 0; i < 3; i++) {
        const x0 = -hw + PW + i * (dw + PW), x1 = x0 + dw, n = 10, wy0 = 2.05, wy1 = 2.65;
        for (let k = 0; k < n; k++) { const ya = DH * k / n, yb = DH * (k + 1) / n; if (ya >= wy0 - 0.01 && yb <= wy1 + 0.21) continue; O.quad([x0, ya, z], [x1, ya, z], [x1, yb, z], [x0, yb, z], k % 2 ? RED : shade(RED, 0.88)); }
        L.glow(WARM, 0.9); L.quad([x0, 2.0, z - 0.15], [x1, 2.0, z - 0.15], [x1, 2.8, z - 0.15], [x0, 2.8, z - 0.15], 0xb9b2a4); L.glow(0);
        const m = 4; for (let k = 0; k < m; k++) { const a = x0 + dw * k / m + 0.12, b = x0 + dw * (k + 1) / m - 0.12; G.quad([a, 2.08, z], [b, 2.08, z], [b, 2.72, z], [a, 2.72, z]); }
        O.quad([x0, 2.0, z + 0.004], [x1, 2.0, z + 0.004], [x1, 2.08, z + 0.004], [x0, 2.08, z + 0.004], RED); O.quad([x0, 2.72, z + 0.004], [x1, 2.72, z + 0.004], [x1, 2.8, z + 0.004], [x0, 2.8, z + 0.004], RED);
        for (let k = 0; k <= m; k++) { const a = x0 + dw * k / m; O.quad([a - 0.12, 2.08, z + 0.004], [a + 0.12, 2.08, z + 0.004], [a + 0.12, 2.72, z + 0.004], [a - 0.12, 2.72, z + 0.004], RED); }
        O.box((x0 + x1) / 2, 0, z + 0.02, dw, 0.14, 0.05, 0x55514b, { no: 'kb' });
        K.board(null, (x0 + x1) / 2, 3.4, z + 0.01, 0.7, 0.7, { d: 0, key: 'n' + (i + 1), paint: PAINT.plate('#c4161c', [[String(i + 1), '#ffffff']], { border: '#ffffff', round: 0.5, sheen: false }) });
        for (let k = 0; k < 5; k++) { const a = x0 + dw * k / 5; O.quad([a + 0.1, 0.012, 2.6], [a + 0.45, 0.012, 2.6], [a + 1.05, 0.012, 0.5], [a + 0.7, 0.012, 0.5], C.yellow); }
      }
      O.box(0, 0, 1.55, w - PW * 2, 0.01, 2.2, C.asphL);
      const FS = brand({ text: 'כיבוי אש', sub: 'תחנת כיבוי והצלה', bg: '#C4161C', fg: '#FFFFFF', accent: '#FFD23A', subFg: '#FFD23A', shape: 'band', stripes: [[0.86, 0.95, '#FFD23A']] });
      O.box(0, DH + 0.25, 0.2, w, 1.15, 0.4, 0x2b2d31, { no: 'k' }); fascia(K, FS, -hw + 0.05, hw - 0.05, DH + 0.3, DH + 1.35, 0.405, { at: [0.5], logoW: Math.min(w - 1, 7.5), ppm: 140 });
      for (const sx of [-1, 1]) { O.box(sx * (hw - 0.3), DH + 1.4, 0.25, 0.22, 0.1, 0.22, C.dark, { no: 'b' }); L.glow(0xff3020, 2.2); L.cyl(sx * (hw - 0.3), DH + 1.5, 0.25, 0.1, 0.2, 6, 0xe8452c, { flat: true }); L.glow(0); }
      O.box(-hw + PW / 2, 1.0, 0.36, 0.42, 0.55, 0.14, RED, { no: 'k' }); O.cyl(hw - PW / 2, 0, 0.62, 0.09, 0.8, 6, RED); O.box(hw - PW / 2, 0.52, 0.62, 0.34, 0.08, 0.1, RED, { no: '' });
      for (let i = 0; i < 4; i++) { const x = -hw + PW / 2 + i * (dw + PW); pBollard(K, x, 0.95, C.yellow, 0.9); K.ob(x, 0.95, 0.1, 0.1, 0.9, 0); }
      K.setDoor(0, 2.6);
      return K.finish({ w, d: 2.7, h: DH + 1.7 });
    });
  }

  function parcelLockers() {
    return cached('lockers', () => {
      const K = new Kit('parcelLockers', 512), O = K.op, L = K.lit, rnd = rng(77), W = 3.3, H = 2.0, D = 0.62, Y = 0xf2b600, GR = 0xd5d8dc;
      O.box(0, 0, 0, W + 0.3, 0.08, D + 0.5, C.concL); O.box(0, 0.08, 0, W, H, D, 0x3a3d43, { no: 'b' }); O.box(0, H + 0.08, 0.12, W + 0.3, 0.08, D + 0.5, Y, { no: '' });
      const cols = 6, zf = D / 2 + 0.006;
      for (let c = 0; c < cols; c++) {
        const x0 = -W / 2 + 0.06 + c * (W - 0.12) / cols, cw = (W - 0.12) / cols - 0.04;
        if (c === 2) { O.quad([x0, 0.14, zf], [x0 + cw, 0.14, zf], [x0 + cw, H, zf], [x0, H, zf], Y); L.glow(0x9fd8ff, 1.5); L.quad([x0 + 0.06, 1.15, zf + 0.004], [x0 + cw - 0.06, 1.15, zf + 0.004], [x0 + cw - 0.06, 1.5, zf + 0.004], [x0 + 0.06, 1.5, zf + 0.004], 0x2f6fc0, 0x6fb4e8); L.glow(0); O.box(x0 + cw / 2, 0.95, zf, cw - 0.16, 0.12, 0.012, C.dark, { no: 'kb' }); O.box(x0 + cw / 2, 0.75, zf, cw - 0.24, 0.02, 0.012, C.black, { no: 'kb' }); continue; }
        let y = 0.14; while (y < H - 0.1) { const hh = Math.min(H - y, [0.22, 0.3, 0.44][(rnd() * 3) | 0]); if (hh < 0.12) break; O.quad([x0, y, zf], [x0 + cw, y, zf], [x0 + cw, y + hh - 0.03, zf], [x0, y + hh - 0.03, zf], (c + ((y * 10) | 0)) % 5 === 0 ? Y : GR); O.box(x0 + cw - 0.06, y + hh / 2 - 0.04, zf, 0.02, 0.05, 0.012, C.dark, { no: 'kb' }); y += hh; }
      }
      K.board(null, 0, H + 0.42, 0.1, W - 0.4, 0.5, { d: 0.12, back: true, key: 'lk', paint: PAINT.plate('#f2b600', [['לוקרים לאיסוף חבילות', '#1b1b1d']], { edge: '#2b2d31' }) });
      K.ob(0, 0, W / 2, D / 2 + 0.05, H + 0.7, 0); K.setDoor(0, 1.1);
      return K.finish({ w: W + 0.3, d: D + 0.5, h: +(H + 0.75).toFixed(2) });
    });
  }

  function playSign(text) {
    text = text || 'גן שעשועים';
    return cached('play:' + text, () => {
      const K = new Kit('playSign', 512), O = K.op, cols = [0xd8342b, 0x2f6fc0];
      [-0.82, 0.82].forEach((x, i) => { O.cyl(x, 0, 0, 0.055, 2.5, 6, cols[i]); O.blob(x, 2.56, 0, 0.09, 0.09, 0.09, 0xf2c230, null, null, 2); K.ob(x, 0, 0.08, 0.08, 2.5, 0); });
      K.board(null, 0, 1.78, 0, 1.56, 1.05, { d: 0.06, back: true, edge: 0x48b04a, key: 'ps', paint(c, W, H) {
        c.fillStyle = '#48b04a'; c.fillRect(0, 0, W, H); c.fillStyle = '#fffdf2'; rr(c, W * 0.04, W * 0.04, W * 0.92, H - W * 0.08, W * 0.05); c.fill();
        c.fillStyle = '#ffd23a'; c.beginPath(); c.arc(W * 0.86, H * 0.2, H * 0.11, 0, 2 * PI); c.fill();
        labelFit(c, text, W * 0.46, H * 0.3, W * 0.66, H * 0.4, { color: '#2f6fc0', weight: 900 });
        c.fillStyle = '#e9f4e4'; c.fillRect(W * 0.04, H * 0.58, W * 0.92, H * 0.2);
        ['#d8342b', '#f08a1c', '#2f6fc0', '#7b4a9c'].forEach((k, i) => { const x = W * (0.2 + i * 0.2), y = H * 0.68, r = H * 0.075; c.fillStyle = k; c.beginPath(); c.arc(x, y, r, 0, 2 * PI); c.fill(); c.strokeStyle = '#fff'; c.lineWidth = r * 0.28; c.beginPath(); if (i % 2) { c.moveTo(x - r * 0.5, y); c.lineTo(x + r * 0.5, y); } else { c.arc(x, y, r * 0.45, 0, 2 * PI); } c.stroke(); });
        label(c, 'שמרו על הניקיון · לגילאי 3-12', W / 2, H * 0.87, W * 0.8, H * 0.07, { color: '#3a3d43', weight: 700 });
      } });
      return K.finish({ w: 1.75, d: 0.2, h: 2.65 });
    });
  }

  // ------------------------------------------------------------------ export
  const API = {
    version: 1, BRANDS, signTexture, sign, storefront, pylon, gasStation, fastFood, cafe, guardGate, townLetters,
    pool, synagogueFront, schoolGate, flagPole, viewpoint, memorial, atm, billboard, marketStall, fireStationFront, parcelLockers, playSign,
    // Additions to the contract:
    // setNightAll(k): calls setNight on every group / sign created so far (drop references with forget(obj) when you dispose one).
    setNightAll(k) { for (const o of LIVE) o.userData.setNight(k); },
    forget(o) { const i = LIVE.indexOf(o); if (i >= 0) LIVE.splice(i, 1); },
    // ready(): resolves when the web fonts of the sign font stack are loaded; build landmarks after it so the lettering uses them.
    ready() { const f = document.fonts; if (!f || !f.load) return Promise.resolve(); return Promise.all(['900 32px "Heebo"', '700 32px "Heebo"', '900 32px "Rubik"', '700 32px "Rubik"'].map(s => f.load(s, 'אבג abc').catch(() => null))).then(() => null); },
    paintSign(ctx, w, h, specOrKey, opts) { paintSign(ctx, w, h, brand(specOrKey), opts); },
    // list(): every piece with example arguments, for previews and QA
    list() {
      const L = [{ name: 'sign', args: ['paz', 3, 0.9] }];
      for (const k of ['aroma', 'superpharm', 'leumi', 'tzomet', 'mikimiki', 'gourmet', 'warehouse', 'mcdonalds', 'shufersal', 'yellow', 'post', 'meuhedet', 'kiosk', 'clothes', 'clinic', 'pizza', 'guns', 'garage', 'bonus', 'mangal', 'moatza']) L.push({ name: 'storefront', args: [k, 6, 4, L.length] });
      L.push({ name: 'storefront', args: ['shufersal', 12, 4.5, 0] }, { name: 'pylon', args: [['mcdonalds', 'aroma', 'superpharm', 'shufersal', 'leumi', 'tzomet', 'mikimiki', 'gourmet'], 10] },
        { name: 'gasStation', args: ['paz', { shopKey: 'yellow' }] }, { name: 'gasStation', args: ['delek', { shopKey: 'kiosk' }] }, { name: 'gasStation', args: ['one', { shopKey: 'kiosk' }] },
        { name: 'fastFood', args: ['mcdonalds'] }, { name: 'fastFood', args: ['pizza'] }, { name: 'cafe', args: ['aroma'] },
        { name: 'guardGate', args: ['ברוכים הבאים לכוכב יאיר - צור יגאל'] }, { name: 'townLetters', args: ['כוכב יאיר', 1.8] }, { name: 'townLetters', args: ['צור יגאל', 1.8] },
        { name: 'pool', args: [30, 20] }, { name: 'synagogueFront', args: [8, 0] }, { name: 'synagogueFront', args: [8, 1] }, { name: 'schoolGate', args: ['בית ספר יסודי'] }, { name: 'flagPole', args: [8] },
        { name: 'viewpoint', args: [0] }, { name: 'viewpoint', args: [1] }, { name: 'memorial', args: [0] }, { name: 'memorial', args: [1] }, { name: 'memorial', args: [2] }, { name: 'atm', args: [] },
        { name: 'billboard', args: ['aroma', 6, 3] }, { name: 'marketStall', args: [0] }, { name: 'marketStall', args: [1] }, { name: 'marketStall', args: [2] }, { name: 'marketStall', args: [3] },
        { name: 'fireStationFront', args: [14] }, { name: 'parcelLockers', args: [] }, { name: 'playSign', args: ['גן שעשועים'] });
      return L;
    }
  };
  window.LANDMARKS = API;
})();
