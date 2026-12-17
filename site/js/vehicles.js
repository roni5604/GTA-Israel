/* vehicles.js - procedural fleet of FICTIONAL vehicles for the Alfei Menashe game.
   three.js r128, classic script, no build step. Contract: docs/vehicles_interface.md (defines window.VEH).
   Frame: +X forward, +Y up, -Z = left/driver side, 1 unit = 1 m, wheels touch y = 0.

   How it is built
   - Every body is made from side profiles (XY polygons) extruded along Z with rounded bevels, sliced with
     axis-aligned clips into nose / tail / sill / door panels so the doors match the body cut lines exactly.
   - The greenhouse is a polyline (windshield -> roof -> rear window) turned into ribbons (glass + pillars + roof)
     plus side windows cut from the same outline, leaned inward (tumblehome).
   - All static parts of one material are merged into one non-indexed BufferGeometry with vertex colours.
     Paint vertices are flagged, so a template (per type + lod) is re-coloured cheaply per body colour.
   - Draw calls (high, car): body, glass, lights, plates, steering wheel, wheels (1 InstancedMesh for all wheels),
     2 x (door panel + door glass)  = 10, +1 headlight beam cone only while headlights are on.
   - Lights: one mesh per vehicle whose geometry shares position/normal/colour buffers with the template and owns
     a tiny 'glow' attribute; a shared Phong material adds colour*glow as emission (one shader for all vehicles).
   - Fleet extension (v2): the first ten types are unchanged; the further types are spec variants with optional
     'extra(c)' hooks (liveries, light bars, truck bodies), custom templates (tractor, golf cart) and more bike
     styles. Additions to the API: v.setSiren(on, t), VEH.farTint(key), VEH.material, VEH.tintColor(hex),
     and the TYPES fields siren / open / headroom / doorSide / wheelRF / noLean. */
(function () {
  'use strict';
  const T = THREE, PI = Math.PI;

  // ------------------------------------------------------------------ small helpers
  const lin = h => new T.Color(h).convertSRGBToLinear();        // hex picked in sRGB -> linear vertex colour
  const P = (m = 1) => ({ paint: m });                          // colour token: body paint times m
  const M = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
    new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz)), new T.Vector3(sx, sy, sz));
  const C = { // shared trim colours
    black: 0x141517, trim: 0x232427, rubber: 0x1b1b1c, chrome: 0xc9cdd2, steel: 0x8d9297, int: 0x2b2c30, intL: 0x3a3b40,
    floor: 0x202124, liner: 0x0d0d0e, tyre: 0x1d1d1f, rim: 0xb9bdc2, rimD: 0x3a3d42, hub: 0x7d8288, disc: 0x55585c,
    plate: 0xf3c316, white: 0xf2f2ef, head: 0xe6edf5, tail: 0x9a0d0d, rev: 0xeeeeee, amber: 0xe08a16, sign: 0xf6dd6a
  };
  let QH = true;                                                // quality of the template being built (true = high)
  const LID = { NONE: 0, HEAD: 1, TAIL: 2, REV: 3, BRAKE: 4, SIGN: 5, SA: 6, SB: 7, BEACON: 8 };   // SA/SB: alternating siren groups

  // Non-indexed copy of a geometry with only position/normal (+uv if keepUV).
  function prep(g, keep) {
    g = g.index ? g.toNonIndexed() : g.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    for (const k in g.attributes) if (k !== 'position' && k !== 'normal' && k !== keep) g.deleteAttribute(k);
    return g;
  }

  // Smooth normals of a non-indexed geometry: average face normals of coincident vertices within 'deg'.
  function smooth(g, deg) {
    const p = g.attributes.position.array, nv = p.length / 3, nt = nv / 3, c = Math.cos(deg * PI / 180);
    const fn = new Float32Array(nt * 3);
    for (let t = 0; t < nt; t++) {
      const i = t * 9, ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2],
        bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2];
      let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx; const l = Math.hypot(x, y, z) || 1;
      fn[t * 3] = x / l; fn[t * 3 + 1] = y / l; fn[t * 3 + 2] = z / l;
    }
    const map = new Map(), keys = new Array(nv);
    for (let v = 0; v < nv; v++) {
      const k = Math.round(p[v * 3] * 1e4) + ',' + Math.round(p[v * 3 + 1] * 1e4) + ',' + Math.round(p[v * 3 + 2] * 1e4);
      keys[v] = k; let a = map.get(k); if (!a) map.set(k, a = []); a.push((v / 3) | 0);
    }
    const out = new Float32Array(nv * 3);
    for (let v = 0; v < nv; v++) {
      const t = (v / 3) | 0; let x = 0, y = 0, z = 0;
      for (const u of map.get(keys[v])) {
        if (fn[t * 3] * fn[u * 3] + fn[t * 3 + 1] * fn[u * 3 + 1] + fn[t * 3 + 2] * fn[u * 3 + 2] >= c) { x += fn[u * 3]; y += fn[u * 3 + 1]; z += fn[u * 3 + 2]; }
      }
      const l = Math.hypot(x, y, z) || 1; out[v * 3] = x / l; out[v * 3 + 1] = y / l; out[v * 3 + 2] = z / l;
    }
    g.setAttribute('normal', new T.BufferAttribute(out, 3));
    return g;
  }

  // Collects pieces (geometry + colour token + light id) and merges them into one geometry.
  class Parts {
    constructor() { this.list = []; }
    add(geo, col, m, lid) { if (!geo) return this; const g = prep(geo, col === 'uv' ? 'uv' : col === 'keep' ? 'color' : null); if (m) g.applyMatrix4(m); this.list.push({ g, col, lid: lid || 0 }); return this; }
    get empty() { return !this.list.length; }
    merge() {
      let n = 0; for (const it of this.list) n += it.g.attributes.position.count;
      const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3),
        pm = new Float32Array(n), lid = new Uint8Array(n), uv = this.list.some(i => i.col === 'uv') ? new Float32Array(n * 2) : null;
      let o = 0;
      for (const it of this.list) {
        const g = it.g, c = g.attributes.position.count;
        pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3);
        if (uv && g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
        let r = 1, gg = 1, b = 1, pmul = 0;
        if (it.col && it.col.paint) pmul = it.col.paint; else if (typeof it.col === 'number') { const cc = lin(it.col); r = cc.r; gg = cc.g; b = cc.b; }
        if (it.col === 'keep') { col.set(g.attributes.color.array, o * 3); for (let i = o; i < o + c; i++) lid[i] = it.lid; o += c; continue; }
        for (let i = o; i < o + c; i++) { col[i * 3] = r; col[i * 3 + 1] = gg; col[i * 3 + 2] = b; pm[i] = pmul; lid[i] = it.lid; }
        o += c;
      }
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('normal', new T.BufferAttribute(nor, 3));
      g.setAttribute('color', new T.BufferAttribute(col, 3)); if (uv) g.setAttribute('uv', new T.BufferAttribute(uv, 2));
      g.userData.pm = pm; g.userData.lid = lid; g.computeBoundingSphere();
      return g;
    }
  }
  // Recolour a merged template: shares position/normal buffers, owns a new colour buffer.
  function painted(tpl, hex) {
    const g = new T.BufferGeometry(), pm = tpl.userData.pm, src = tpl.attributes.color.array, out = new Float32Array(src.length), c = lin(hex);
    for (let i = 0; i < pm.length; i++) {
      const m = pm[i];
      if (m) { out[i * 3] = Math.min(1, c.r * m); out[i * 3 + 1] = Math.min(1, c.g * m); out[i * 3 + 2] = Math.min(1, c.b * m); }
      else { out[i * 3] = src[i * 3]; out[i * 3 + 1] = src[i * 3 + 1]; out[i * 3 + 2] = src[i * 3 + 2]; }
    }
    g.setAttribute('position', tpl.attributes.position); g.setAttribute('normal', tpl.attributes.normal);
    g.setAttribute('color', new T.BufferAttribute(out, 3)); g.boundingSphere = tpl.boundingSphere;
    return g;
  }

  // ------------------------------------------------------------------ 2D polygon tools (arrays of [x,y])
  function dedupe(a) {
    const o = [];
    for (const p of a) { const q = o[o.length - 1]; if (!q || Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) > 1e-4) o.push(p); }
    while (o.length > 2 && Math.abs(o[0][0] - o[o.length - 1][0]) + Math.abs(o[0][1] - o[o.length - 1][1]) < 1e-4) o.pop();
    return o;
  }
  // Round corners: pts [[x,y,r]] -> polyline; corners with r get a quadratic fillet of 'segs' segments.
  function fillet(pts, segs, closed) {
    const out = [], n = pts.length;
    for (let i = 0; i < n; i++) {
      const p = pts[i], r = p[2] || 0, end = !closed && (i === 0 || i === n - 1);
      if (!r || segs < 1 || end) { out.push([p[0], p[1]]); continue; }
      const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
      const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
      const rr = Math.min(r, la * 0.48, lb * 0.48);
      const A = [p[0] + (a[0] - p[0]) / la * rr, p[1] + (a[1] - p[1]) / la * rr], B = [p[0] + (b[0] - p[0]) / lb * rr, p[1] + (b[1] - p[1]) / lb * rr];
      for (let k = 0; k <= segs; k++) {
        const t = k / segs, u = 1 - t;
        out.push([u * u * A[0] + 2 * u * t * p[0] + t * t * B[0], u * u * A[1] + 2 * u * t * p[1] + t * t * B[1]]);
      }
    }
    return dedupe(out);
  }
  // Sutherland-Hodgman clip against an axis-aligned half plane (ax 0=x,1=y; keep >= v if ge else <= v).
  function clipHalf(poly, ax, v, ge) {
    const out = [], n = poly.length; if (!n) return out;
    const inside = p => ge ? p[ax] >= v : p[ax] <= v;
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n], ia = inside(a), ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) { const t = (v - a[ax]) / (b[ax] - a[ax]); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    return out;
  }
  function clip(poly, x0, x1, y0, y1) {
    let p = poly;
    if (x0 != null) p = clipHalf(p, 0, x0, true); if (x1 != null) p = clipHalf(p, 0, x1, false);
    if (y0 != null) p = clipHalf(p, 1, y0, true); if (y1 != null) p = clipHalf(p, 1, y1, false);
    return dedupe(p);
  }
  // Extent of a polygon along a horizontal line y (front = max x) or vertical line x (top = max y).
  function hit(poly, ax, v) {
    const o = 1 - ax, r = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if ((a[ax] - v) * (b[ax] - v) <= 0 && a[ax] !== b[ax]) r.push(a[o] + (b[o] - a[o]) * (v - a[ax]) / (b[ax] - a[ax]));
    }
    return r;
  }
  const xFront = (p, y) => Math.max(...hit(p, 1, y)), xRear = (p, y) => Math.min(...hit(p, 1, y)), yTop = (p, x) => Math.max(...hit(p, 0, x));
  // Mount on a front (+1) or rear (-1) face of profile p at height y over height h: position x and Z-rotation.
  function face(p, y, h, dir) {
    const f = dir > 0 ? xFront : xRear, xb = f(p, y - h / 2), xt = f(p, y + h / 2), tx = xt - xb, ty = h;
    const n = dir > 0 ? [ty, -tx] : [-ty, tx];
    return { x: f(p, y), rz: Math.atan2(n[1], n[0]) };
  }

  // ------------------------------------------------------------------ 3D primitives
  // Extrude polygon (XY) along Z, centred, total depth 'd', rounded bevel b (keeps the outline exact).
  function ext(pts, d, b, segs) {
    pts = dedupe(pts); if (pts.length < 3) return null;
    segs = QH ? Math.min(segs || 0, 2) : 0;                     // low lod: no bevels at all
    b = Math.min(b || 0, d * 0.45); const on = b > 0.0005 && segs > 0;
    const g = new T.ExtrudeGeometry(new T.Shape(pts.map(p => new T.Vector2(p[0], p[1]))), {
      depth: on ? d - 2 * b : d, bevelEnabled: on, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: segs, curveSegments: 1, steps: 1
    });
    g.translate(0, 0, on ? -(d - 2 * b) / 2 : -d / 2);
    return smooth(prep(g), 50);
  }
  const rrect = (w, h, r, n = 2) => fillet([[-w / 2, -h / 2, r], [w / 2, -h / 2, r], [w / 2, h / 2, r], [-w / 2, h / 2, r]], n, true);
  // Rounded box: w (x) * h (y) * d (z), corner radius r in XY, edge bevel e along Z (plain box on low lod).
  const rbox = (w, h, d, r, e, segs = 1) => QH ? ext(rrect(w, h, Math.min(r, w / 2 * 0.95, h / 2 * 0.95)), d, e == null ? Math.min(r, d / 3) : e, segs) : new T.BoxGeometry(w, h, d);
  // Lamp-style box facing +X: dx deep, outline h * w (Y * Z) with rounded corners r, flat face.
  const rboxX = (dx, h, w, r = 0.02) => QH ? ext(rrect(w, h, Math.min(r, w / 2 * 0.95, h / 2 * 0.95), 2), dx, 0, 0).rotateY(PI / 2) : new T.BoxGeometry(dx, h, w);
  const box = (w, h, d) => new T.BoxGeometry(w, h, d);
  const cylX = (r, len, seg, r2) => new T.CylinderGeometry(r2 == null ? r : r2, r, len, seg).rotateZ(-PI / 2); // axis +X (r2 at +X)
  const cylZ = (r, len, seg) => new T.CylinderGeometry(r, r, len, seg).rotateX(PI / 2);
  // Cylinder (tube) between two points.
  function tube(a, b, r, seg = 8) {
    const A = new T.Vector3(...a), B = new T.Vector3(...b), d = B.clone().sub(A), l = d.length();
    const g = new T.CylinderGeometry(r, r, l, seg, 1);
    g.applyMatrix4(new T.Matrix4().compose(A.add(B).multiplyScalar(0.5), new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize()), new T.Vector3(1, 1, 1)));
    return g;
  }
  // Strip along an XY polyline, spanning z in span(y)->[z0,z1]. t>0: solid of thickness t towards the left normal
  // (-dy,dx) of the travel direction (into the car for front->rear greenhouse lines); t=0: single surface.
  function ribbon(pts, span, t) {
    const n = pts.length, N = [], D = [], pos = [];
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, n - 1)]; let dx = b[0] - a[0], dy = b[1] - a[1]; const l = Math.hypot(dx, dy) || 1;
      dx /= l; dy /= l; D.push([dx, dy]); N.push([-dy, dx]);
    }
    const quad = (a, b, c, d, h) => {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (nx * h[0] + ny * h[1] + nz * h[2] >= 0) pos.push(...a, ...b, ...c, ...a, ...c, ...d); else pos.push(...a, ...c, ...b, ...a, ...d, ...c);
    };
    const O = (i, z) => [pts[i][0], pts[i][1], z], I = (i, z) => [pts[i][0] + N[i][0] * t, pts[i][1] + N[i][1] * t, z];
    for (let i = 0; i < n - 1; i++) {
      const [a0, a1] = span(pts[i][1]), [b0, b1] = span(pts[i + 1][1]);
      const ho = [-(N[i][0] + N[i + 1][0]), -(N[i][1] + N[i + 1][1]), 0];
      quad(O(i, a0), O(i, a1), O(i + 1, b1), O(i + 1, b0), ho);
      if (t > 0) {
        quad(I(i, a0), I(i, a1), I(i + 1, b1), I(i + 1, b0), [-ho[0], -ho[1], 0]);
        quad(O(i, a0), O(i + 1, b0), I(i + 1, b0), I(i, a0), [0, 0, -1]);
        quad(O(i, a1), O(i + 1, b1), I(i + 1, b1), I(i, a1), [0, 0, 1]);
      }
    }
    if (t > 0) for (const [i, s] of [[0, -1], [n - 1, 1]]) { const [z0, z1] = span(pts[i][1]); quad(O(i, z0), O(i, z1), I(i, z1), I(i, z0), [D[i][0] * s, D[i][1] * s, 0]); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    return smooth(g, 40);
  }
  // Reverse the winding (and normals) of a geometry so its other side becomes the front face.
  function flipW(g) {
    g = prep(g); const p = g.attributes.position.array, n = g.attributes.normal.array;
    for (let i = 0; i < p.length; i += 9) for (let k = 0; k < 3; k++) { const a = p[i + 3 + k]; p[i + 3 + k] = p[i + 6 + k]; p[i + 6 + k] = a; }
    for (let i = 0; i < n.length; i++) n[i] = -n[i];
    return g;
  }
  // Flat polygon in the XY plane (single surface; used for glass with a double-sided material).
  const flat = pts => { pts = dedupe(pts); return pts.length < 3 ? null : new T.ShapeGeometry(new T.Shape(pts.map(p => new T.Vector2(p[0], p[1])))); };

  // ------------------------------------------------------------------ shared texture atlas (plates + signs)
  const PLATES = ['12-345-67', '345-81-902', '58-217-34', '71-604-28'], MPL = ['584', '21'];
  let ATLAS = null; const AW = 1024;
  function atlas() {
    if (ATLAS) return ATLAS;
    const cv = document.createElement('canvas'); cv.width = AW; cv.height = 512; const x = cv.getContext('2d');
    const plate = (px, py, w, h, lines) => { // Israeli style: yellow, black frame, blue IL strip on the left
      x.fillStyle = '#111'; x.fillRect(px, py, w, h); x.fillStyle = '#f5c518'; x.fillRect(px + 3, py + 3, w - 6, h - 6);
      x.fillStyle = '#1f4fbf'; x.fillRect(px + 3, py + 3, h * 0.42, h - 6);
      x.fillStyle = '#fff'; x.font = 'bold ' + (h * 0.2 | 0) + 'px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText('IL', px + 3 + h * 0.21, py + h * 0.75);
      x.fillStyle = '#111'; const tw = w - h * 0.42 - 10;
      lines.forEach((s, i) => { x.font = 'bold ' + (h * (lines.length > 1 ? 0.4 : 0.72) | 0) + 'px sans-serif';
        x.fillText(s, px + h * 0.42 + 6 + tw / 2, py + h * (lines.length > 1 ? 0.3 + i * 0.42 : 0.53), tw); });
    };
    PLATES.forEach((s, i) => plate(0, i * 72, 320, 68, [s]));
    plate(336, 0, 120, 100, MPL);
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = '#141414'; x.font = 'bold 70px sans-serif'; x.fillText('מונית', 128, 348);           // taxi roof sign text
    x.fillStyle = '#1d3f86'; x.font = 'bold 74px sans-serif'; x.fillText('הובלות השרון', 256, 446, 500); // fictional movers (truck box)
    x.fillStyle = '#c8281e'; x.fillRect(16, 492, 480, 10);
    // made-up service lettering (right half): [x, y, w, h] rectangles are listed in UVR below
    const word = (s, r, col, bg, f) => { x.font = 'bold ' + (f || (r[3] * 0.78 | 0)) + 'px sans-serif';
      if (bg) { x.fillStyle = bg; x.fillRect(r[0], r[1], r[2], r[3]); x.globalCompositeOperation = 'destination-out'; }   // board: letters punched out
      x.fillStyle = col; x.fillText(s, r[0] + r[2] / 2, r[1] + r[3] / 2 + 3, r[2] - 14); x.globalCompositeOperation = 'source-over'; };
    word('משטרה', UVR.police, '#1d3f86'); word('ביטחון', UVR.security, '#1d3f86'); word('אמבולנס', UVR.ambulance, '#c8201a');
    word('כיבוי אש', UVR.fire, '#f6d860'); word('קו 5', UVR.route, '#000', '#0b0b0c'); word('5', UVR.routeN, '#000', '#0b0b0c');
    word('הסעות', UVR.shuttle, '#1d3f86'); word('גרר', UVR.tow, '#b3241c'); word('משלוחים', UVR.deliver, '#c8201a'); word('מועצה מקומית', UVR.council, '#2c6e3f');
    const tex = new T.CanvasTexture(cv); tex.encoding = T.sRGBEncoding; tex.anisotropy = 4;
    return ATLAS = tex;
  }
  // UV rectangles in canvas pixels: [x, y, w, h]
  const UVR = { plate: i => [0, i * 72, 320, 68], moto: [336, 0, 120, 100], taxi: [8, 300, 240, 96], movers: [0, 396, 512, 112],
    police: [516, 4, 248, 72], security: [772, 4, 248, 72], ambulance: [516, 80, 320, 72], fire: [516, 156, 320, 72], route: [516, 232, 212, 76], routeN: [840, 232, 76, 76],
    shuttle: [516, 312, 248, 72], tow: [772, 312, 160, 72], deliver: [516, 388, 320, 60], council: [516, 452, 500, 56] };
  function decal(w, h, r) { // plane facing +Z with uvs mapped to atlas rect r
    const g = new T.PlaneGeometry(w, h), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (r[0] + uv.getX(i) * r[2]) / AW, 1 - (r[1] + (1 - uv.getY(i)) * r[3]) / 512);
    return g;
  }

  // ------------------------------------------------------------------ materials (shared, lazy)
  let MAT = null;
  function mats() {
    if (MAT) return MAT;
    const lights = new T.MeshPhongMaterial({ vertexColors: true, shininess: 90, specular: 0x555555 });
    lights.onBeforeCompile = s => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float glow;\nvarying float vGlow;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vGlow;')
        .replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive + vColor.rgb * vGlow;');
    };
    lights.customProgramCacheKey = () => 'veh-lights';
    MAT = {
      op: new T.MeshPhongMaterial({ vertexColors: true, shininess: 42, specular: 0x2c2c2c }),
      glass: new T.MeshPhongMaterial({ color: lin(0x14202b), transparent: true, opacity: 0.58, shininess: 120, specular: 0x8a8a8a, depthWrite: false, side: T.DoubleSide }),
      lights,
      decal: new T.MeshLambertMaterial({ map: atlas(), alphaTest: 0.5 }),
      cone: new T.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: true }),
      far: new T.MeshLambertMaterial({ vertexColors: true })
    };
    return MAT;
  }

  // ------------------------------------------------------------------ vehicle specs (all fictional)
  // prof: body side profile [x,y,fillet] from front-bottom over the top to rear-bottom (bottom edge at 'clear',
  //       wheel arches are cut automatically). doors: [xFront, xRear] ranges, the first one opens (hinge at front).
  // green: greenhouse outline front base -> roof -> rear base. win: side sections [x0, x1, 'g'|'p'|'b', doorIndex].
  const SPEC = {
    mini: {
      name: 'מיני', L: 3.6, W: 1.66, R: 0.29, xf: 1.2, xr: -1.17, tw: 0.19, clear: 0.15, sill: 0.33, belt: 0.93, bev: 0.07, gIn: 0.1, lean: 0.17,
      prof: [[1.68, 0.15, 0.05], [1.8, 0.3, 0.1], [1.8, 0.56, 0.15], [1.65, 0.8, 0.22], [1.05, 0.9, 0.4], [0.62, 0.93, 0.05], [-1.36, 0.97, 0.05], [-1.62, 0.99, 0.12],
        [-1.79, 0.92, 0.12], [-1.8, 0.35, 0.12], [-1.68, 0.15, 0.05]],
      doors: [[0.6, -0.5]],
      green: [[0.98, 0.9], [0.12, 1.47, 0.32], [-1.3, 1.5, 0.28], [-1.7, 0.99]],
      win: [[1.0, 0.6, 'p'], [0.595, -0.48, 'g', 0], [-0.48, -0.56, 'b'], [-0.56, -1.3, 'g'], [-1.3, -1.8, 'p']],
      hip: { x: -0.12, y: 0.52 }, seatZ: 0.34, rear: -0.95,
      head: { y: 0.68, h: 0.17, w: 0.24, z: 0.58, round: true }, grille: { y: 0.5, h: 0.13, w: 0.6 }, tail: { y: 0.82, h: 0.2, w: 0.14, z: 0.68 },
      plateF: 0.33, plateR: 0.55, bumperCol: 0x2c2d30,
      colors: [0xd23a2e, 0xf2f2ef, 0x7fb9d6, 0xe8c547, 0x3b3f45, 0x9fc06b]
    },
    sedan: {
      name: 'סדאן', L: 4.66, W: 1.8, R: 0.32, xf: 1.4, xr: -1.32, tw: 0.21, clear: 0.17, sill: 0.34, belt: 0.92, bev: 0.06, gIn: 0.1, lean: 0.16,
      prof: [[2.18, 0.17, 0.05], [2.33, 0.3, 0.1], [2.35, 0.52, 0.12], [2.24, 0.72, 0.14], [1.35, 0.86, 0.5], [0.78, 0.92, 0.04], [-1.3, 0.975, 0.04],
        [-1.72, 1.0, 0.2], [-2.27, 0.985, 0.1], [-2.34, 0.62, 0.14], [-2.3, 0.3, 0.08], [-2.15, 0.17, 0.05]],
      doors: [[0.74, -0.33], [-0.33, -1.3]],
      green: [[0.92, 0.9], [0.08, 1.4, 0.3], [-0.85, 1.44, 0.34], [-1.66, 0.995]],
      win: [[0.96, 0.72, 'p'], [0.715, -0.3, 'g', 0], [-0.3, -0.37, 'b'], [-0.37, -1.02, 'g', 1], [-1.02, -1.75, 'p']],
      hip: { x: -0.05, y: 0.5 }, seatZ: 0.37, rear: -0.95,
      head: { y: 0.665, h: 0.12, w: 0.4, z: 0.6 }, grille: { y: 0.6, h: 0.15, w: 0.62 }, tail: { y: 0.84, h: 0.13, w: 0.44, z: 0.6 },
      plateF: 0.4, plateR: 0.6, chromeBelt: true,
      colors: [0xe9e9e6, 0xb9bcc0, 0x6c7178, 0x1d1f22, 0x23395d, 0x8e1c1c]
    },
    suv: {
      name: 'רכב פנאי', L: 4.72, W: 1.88, R: 0.36, xf: 1.44, xr: -1.36, tw: 0.23, clear: 0.22, sill: 0.46, belt: 1.06, bev: 0.07, gIn: 0.11, lean: 0.14,
      prof: [[2.22, 0.24, 0.05], [2.36, 0.42, 0.1], [2.36, 0.7, 0.14], [2.22, 0.9, 0.16], [1.3, 1.0, 0.5], [0.85, 1.06, 0.04], [-1.9, 1.1, 0.06],
        [-2.3, 1.08, 0.14], [-2.36, 0.62, 0.12], [-2.3, 0.32, 0.08], [-2.15, 0.22, 0.05]],
      doors: [[0.84, -0.26], [-0.26, -1.2]],
      green: [[1.02, 1.04], [0.2, 1.62, 0.32], [-2.0, 1.7, 0.3], [-2.3, 1.1]],
      win: [[1.04, 0.82, 'p'], [0.815, -0.23, 'g', 0], [-0.23, -0.3, 'b'], [-0.3, -1.16, 'g', 1], [-1.16, -1.26, 'b'], [-1.26, -1.86, 'g'], [-1.86, -2.4, 'p']],
      hip: { x: 0.06, y: 0.7 }, seatZ: 0.39, rear: -0.85,
      head: { y: 0.84, h: 0.12, w: 0.44, z: 0.62 }, grille: { y: 0.74, h: 0.24, w: 0.72 }, tail: { y: 1.0, h: 0.13, w: 0.36, z: 0.68 },
      plateF: 0.5, plateR: 0.72, sillCol: 0x2b2c2f, flares: 0x2b2c2f, rails: true, bumperCol: 0x2b2c2f,
      colors: [0xf1f1ee, 0x2a2d31, 0x9aa0a6, 0x2f4a3a, 0x5a4636, 0x1f3352]
    },
    pickup: {
      name: 'טנדר', L: 5.25, W: 1.86, R: 0.38, xf: 1.66, xr: -1.46, tw: 0.24, clear: 0.26, sill: 0.5, belt: 1.08, bev: 0.06, gIn: 0.1, lean: 0.13,
      prof: [[2.48, 0.28, 0.05], [2.62, 0.46, 0.08], [2.62, 0.82, 0.1], [2.5, 1.0, 0.12], [1.5, 1.05, 0.4], [0.95, 1.08, 0.04], [-2.56, 1.1, 0.03],
        [-2.62, 1.05, 0.03], [-2.62, 0.4, 0.06], [-2.5, 0.26, 0.05]],
      doors: [[0.94, -0.06], [-0.06, -0.86]],
      green: [[1.12, 1.06], [0.3, 1.7, 0.26], [-0.84, 1.74, 0.12], [-0.9, 1.1]],
      win: [[1.14, 0.92, 'p'], [0.915, -0.03, 'g', 0], [-0.03, -0.1, 'b'], [-0.1, -0.76, 'g', 1], [-0.76, -0.95, 'p']],
      hip: { x: 0.22, y: 0.74 }, seatZ: 0.38, rear: -0.55,
      head: { y: 0.88, h: 0.15, w: 0.36, z: 0.64 }, grille: { y: 0.78, h: 0.34, w: 0.82 }, tail: { y: 0.82, h: 0.34, w: 0.1, z: 0.84 },
      plateF: 0.5, plateR: 0.5, bed: { x0: -0.9, floor: 0.72 }, flares: 0x2b2c2f, bumperCol: 0x9ca1a7, bumperChrome: true,
      colors: [0xf3f3f0, 0x9ea3a8, 0x2b2e33, 0xb3342a, 0x3e5368]
    },
    van: {
      name: 'מיניבוס', L: 5.1, W: 1.96, R: 0.34, xf: 1.92, xr: -1.3, tw: 0.22, clear: 0.2, sill: 0.48, belt: 1.12, bev: 0.08, gIn: 0.09, lean: 0.08,
      prof: [[2.42, 0.22, 0.05], [2.55, 0.38, 0.1], [2.56, 0.66, 0.12], [2.42, 0.96, 0.18], [1.82, 1.1, 0.2], [1.5, 1.12, 0.04], [-2.45, 1.14, 0.06],
        [-2.55, 1.0, 0.1], [-2.55, 0.34, 0.08], [-2.42, 0.2, 0.05]],
      doors: [[1.46, 0.66], [0.66, -0.3]],
      green: [[2.02, 1.07], [1.2, 1.98, 0.36], [-2.42, 2.0, 0.18], [-2.53, 1.14]],
      win: [[2.04, 1.48, 'p'], [1.455, 0.69, 'g', 0], [0.69, 0.6, 'b'], [0.6, -0.4, 'g', 1], [-0.4, -0.5, 'b'], [-0.5, -1.5, 'g'], [-1.5, -1.6, 'b'], [-1.6, -2.3, 'g'], [-2.3, -2.6, 'p']],
      hip: { x: 0.98, y: 0.86 }, seatZ: 0.42, rear: -0.0, rows: [-0.9, -1.8],
      head: { y: 0.84, h: 0.15, w: 0.42, z: 0.66 }, grille: { y: 0.66, h: 0.2, w: 0.8 }, tail: { y: 0.9, h: 0.42, w: 0.12, z: 0.86 },
      plateF: 0.44, plateR: 0.62, bumperCol: 0x2c2d30, slideDoor: true,
      colors: [0xf4f4f1, 0xd9d9d4, 0xa7acb1, 0x3b5f8a]
    },
    truck: {
      name: 'משאית', L: 6.3, W: 2.06, R: 0.42, xf: 2.12, xr: -1.4, tw: 0.24, clear: 0.42, sill: 0.82, belt: 1.5, bev: 0.08, gIn: 0.08, lean: 0.07,
      prof: [[3.05, 0.42, 0.05], [3.15, 0.56, 0.06], [3.15, 1.36, 0.1], [3.06, 1.5, 0.1], [1.66, 1.5, 0.05], [1.6, 0.95, 0.04], [-3.1, 0.95, 0.03],
        [-3.15, 0.85, 0.03], [-3.15, 0.5, 0.04], [-3.05, 0.42, 0.04]],
      doors: [[2.92, 1.72]],
      green: [[3.1, 1.48], [2.96, 2.48, 0.22], [1.7, 2.5, 0.12], [1.64, 1.5]],
      win: [[3.12, 2.93, 'p'], [2.915, 1.74, 'g', 0], [1.74, 1.6, 'p']],
      hip: { x: 2.3, y: 1.3 }, seatZ: 0.45,
      head: { y: 0.82, h: 0.17, w: 0.34, z: 0.72 }, grille: { y: 1.12, h: 0.34, w: 1.2 }, tail: { y: 0.66, h: 0.16, w: 0.3, z: 0.75 },
      plateF: 0.58, plateR: 0.62, box: { x0: 1.5, x1: -3.15, y0: 1.0, y1: 3.1, w: 2.2 }, bumperCol: 0x4a4d52, duals: true, rimCol: 0xd9dbde,
      colors: [0xf4f4f1, 0x2f5fa8, 0xc8372d, 0x2e6b45]
    },
    taxi: { base: 'sedan', name: 'מונית', taxi: true, colors: [0xf2f2ee, 0xf2e6a8, 0xf0d24a] },
    jeep: {
      name: "ג'יפ שטח", L: 4.25, W: 1.88, R: 0.41, xf: 1.32, xr: -1.22, tw: 0.27, clear: 0.34, sill: 0.62, belt: 1.15, bev: 0.035, gIn: 0.07, lean: 0.03,
      prof: [[1.98, 0.36, 0.03], [2.04, 0.5, 0.04], [2.04, 1.02, 0.05], [1.98, 1.1, 0.06], [0.82, 1.13, 0.04], [0.7, 1.15, 0.03], [-2.04, 1.16, 0.04],
        [-2.08, 1.08, 0.04], [-2.08, 0.5, 0.04], [-2.0, 0.34, 0.03]],
      doors: [[0.62, -0.38]],
      green: [[0.78, 1.13], [0.56, 1.84, 0.08], [-2.0, 1.86, 0.1], [-2.06, 1.16]],
      win: [[0.8, 0.64, 'p'], [0.615, -0.36, 'g', 0], [-0.36, -0.46, 'p'], [-0.46, -1.65, 'g'], [-1.65, -2.1, 'p']],
      hip: { x: -0.16, y: 0.8 }, seatZ: 0.4, rear: -1.05,
      head: { y: 0.92, h: 0.2, w: 0.2, z: 0.62, round: true }, grille: { y: 0.84, h: 0.32, w: 0.86 }, tail: { y: 0.82, h: 0.24, w: 0.1, z: 0.84 },
      plateF: 0.5, plateR: 0.64, flares: 0x1f2022, sillCol: 0x1f2022, bumperCol: 0x1f2022, spare: true, bullbar: true, rack: true, rimCol: 0x3a3d42, pillarCol: 0x1f2022,
      colors: [0x4b5a3a, 0xd9cba6, 0x1e2124, 0xb7392d, 0xe8e8e4, 0x2f5a7a]
    },
    sport: {
      name: 'אופנוע ספורט', bike: 'sport', L: 2.08, W: 0.74, R: 0.3, xf: 0.71, xr: -0.71, tw: 0.17, rake: 0.42, fork: 0.74,
      hip: { x: -0.36, y: 0.86 }, colors: [0xc4282d, 0x1e5bb8, 0x1c1c1e, 0xf1f1ef, 0x3fae49, 0xf28a1a]
    },
    scooter: {
      name: 'קטנוע', bike: 'scooter', L: 1.86, W: 0.7, R: 0.22, xf: 0.66, xr: -0.62, tw: 0.12, rake: 0.44, fork: 0.62,
      hip: { x: -0.3, y: 0.8 }, colors: [0xe7e7e3, 0x1c1d20, 0xc9302c, 0x8fc3d9, 0xe9d36a, 0x6f7377]
    }
  };
  // ================================================================== fleet extension (v2): more fictional types
  // 'nu' specs: 2-segment roof fillets on low lod, seat base clamped to the floor, visual seat follows the headroom rule.
  // extra(c): type-specific parts; c = { S, hi, B, GL, LT, DC, door(side), strip(), word(), roofAt(x), fx(y), rx(y), ... }.
  // Cab-over truck chassis: F = front x (L / 2), cab = cab length, chassis rail runs to the rear.
  const truckSpec = (F, cab, o) => Object.assign({
    nu: true, L: F * 2, W: 2.06, R: 0.42, xf: F - 1.03, tw: 0.24, clear: 0.42, sill: 0.82, belt: 1.5, bev: 0.08, gIn: 0.08, lean: 0.07,
    prof: [[F - 0.1, 0.42, 0.05], [F, 0.56, 0.06], [F, 1.36, 0.1], [F - 0.09, 1.5, 0.1], [F - cab + 0.06, 1.5, 0.05], [F - cab, 0.95, 0.04], [-F + 0.05, 0.95, 0.03],
      [-F, 0.85, 0.03], [-F, 0.5, 0.04], [-F + 0.1, 0.42, 0.04]],
    doors: cab > 2 ? [[F - 0.23, F - 1.43], [F - 1.43, F - cab + 0.1]] : [[F - 0.23, F - 1.43]],
    green: [[F - 0.05, 1.48], [F - 0.19, 2.48, 0.22], [F - cab + 0.1, 2.5, 0.12], [F - cab + 0.04, 1.5]],
    win: cab > 2 ? [[F - 0.03, F - 0.22, 'p'], [F - 0.235, F - 1.4, 'g', 0], [F - 1.4, F - 1.48, 'b'], [F - 1.48, F - cab + 0.24, 'g', 1], [F - cab + 0.24, F - cab, 'p']]
      : [[F - 0.03, F - 0.22, 'p'], [F - 0.235, F - 1.41, 'g', 0], [F - 1.41, F - cab, 'p']],
    hip: { x: F - 0.85, y: 1.3 }, seatZ: 0.45,
    head: { y: 0.82, h: 0.17, w: 0.34, z: 0.72 }, grille: { y: 1.12, h: 0.34, w: 1.2 }, tail: { y: 0.66, h: 0.16, w: 0.3, z: 0.75 },
    plateF: 0.58, plateR: 0.62, bumperCol: 0x4a4d52, duals: true, rimCol: 0xd9dbde
  }, o);
  Object.assign(SPEC, {
    // ---------------------------------------------------------------- private cars
    hatch: {
      name: "האצ'בק", nu: true, L: 4.3, W: 1.79, R: 0.31, xf: 1.33, xr: -1.3, tw: 0.2, clear: 0.16, sill: 0.34, belt: 0.95, bev: 0.07, gIn: 0.1, lean: 0.16,
      prof: [[2.0, 0.16, 0.05], [2.14, 0.3, 0.1], [2.15, 0.54, 0.14], [2.02, 0.76, 0.18], [1.2, 0.9, 0.45], [0.74, 0.95, 0.04], [-1.55, 1.0, 0.05], [-1.98, 1.02, 0.14],
        [-2.13, 0.9, 0.14], [-2.15, 0.4, 0.12], [-2.02, 0.16, 0.05]],
      doors: [[0.72, -0.45], [-0.45, -1.25]],
      green: [[0.92, 0.93], [0.1, 1.47, 0.3], [-1.5, 1.5, 0.3], [-2.0, 1.03]],
      win: [[0.96, 0.7, 'p'], [0.695, -0.42, 'g', 0], [-0.42, -0.49, 'b'], [-0.49, -1.22, 'g', 1], [-1.22, -1.3, 'b'], [-1.3, -1.72, 'g'], [-1.72, -2.1, 'p']],
      hip: { x: -0.3, y: 0.5 }, seatZ: 0.37, rear: -1.08,
      head: { y: 0.7, h: 0.13, w: 0.42, z: 0.6 }, grille: { y: 0.5, h: 0.16, w: 0.72 }, tail: { y: 0.9, h: 0.2, w: 0.3, z: 0.66 },
      plateF: 0.34, plateR: 0.6, spoiler: 'roof', bumperCol: 0x2c2d30,
      colors: [0x3b6ea5, 0xe9e9e6, 0x8d9297, 0xb3342a, 0x1d1f22, 0x4e6b56]
    },
    coupe: {
      name: 'קופה ספורט', nu: true, L: 4.36, W: 1.84, R: 0.33, xf: 1.38, xr: -1.27, tw: 0.24, clear: 0.13, sill: 0.3, belt: 0.86, bev: 0.07, gIn: 0.12, lean: 0.2,
      prof: [[2.02, 0.13, 0.05], [2.17, 0.24, 0.1], [2.18, 0.44, 0.14], [2.02, 0.62, 0.2], [1.2, 0.78, 0.5], [0.72, 0.86, 0.04], [-1.2, 0.92, 0.05], [-1.75, 0.96, 0.2],
        [-2.12, 0.93, 0.12], [-2.18, 0.6, 0.14], [-2.13, 0.28, 0.1], [-1.98, 0.13, 0.05]],
      doors: [[0.68, -0.6]],
      green: [[0.86, 0.84], [-0.12, 1.36, 0.3], [-0.72, 1.38, 0.4], [-1.6, 0.955]],
      win: [[0.9, 0.66, 'p'], [0.655, -0.58, 'g', 0], [-0.58, -0.65, 'b'], [-0.65, -1.2, 'g'], [-1.2, -1.7, 'p']],
      hip: { x: -0.44, y: 0.4 }, seatZ: 0.38,
      head: { y: 0.55, h: 0.09, w: 0.42, z: 0.62 }, grille: { y: 0.36, h: 0.13, w: 0.9 }, tail: { y: 0.8, h: 0.09, w: 0.5, z: 0.6 },
      plateF: 0.24, plateR: 0.5, spoiler: 'wing', twinExhaust: true, rimCol: 0x3a3d42, bumperCol: 0x1f2022,
      colors: [0xc4282d, 0xf2c230, 0x1c1c1e, 0x2463b0, 0xe9e9e6, 0xe2661c]
    },
    wagon: {
      name: 'סטיישן', nu: true, L: 4.76, W: 1.82, R: 0.32, xf: 1.42, xr: -1.36, tw: 0.21, clear: 0.17, sill: 0.34, belt: 0.93, bev: 0.06, gIn: 0.1, lean: 0.15,
      prof: [[2.2, 0.17, 0.05], [2.36, 0.3, 0.1], [2.38, 0.52, 0.12], [2.26, 0.73, 0.14], [1.36, 0.87, 0.5], [0.8, 0.93, 0.04], [-1.9, 0.99, 0.05], [-2.3, 1.0, 0.12],
        [-2.38, 0.88, 0.1], [-2.38, 0.4, 0.1], [-2.24, 0.17, 0.05]],
      doors: [[0.76, -0.42], [-0.42, -1.3]],
      green: [[0.96, 0.91], [0.12, 1.46, 0.3], [-2.0, 1.5, 0.22], [-2.33, 1.0]],
      win: [[1.0, 0.74, 'p'], [0.735, -0.39, 'g', 0], [-0.39, -0.46, 'b'], [-0.46, -1.28, 'g', 1], [-1.28, -1.36, 'b'], [-1.36, -2.06, 'g'], [-2.06, -2.4, 'p']],
      hip: { x: -0.28, y: 0.5 }, seatZ: 0.37, rear: -1.1,
      head: { y: 0.67, h: 0.12, w: 0.4, z: 0.61 }, grille: { y: 0.56, h: 0.18, w: 0.7 }, tail: { y: 0.8, h: 0.2, w: 0.22, z: 0.7 },
      plateF: 0.38, plateR: 0.6, rails: true, chromeBelt: true,
      colors: [0xb9bcc0, 0x23395d, 0xe9e9e6, 0x5a4636, 0x2f4a3a, 0x6c7178]
    },
    crossover: {
      name: 'קרוסאובר', nu: true, L: 4.2, W: 1.8, R: 0.34, xf: 1.3, xr: -1.28, tw: 0.22, clear: 0.2, sill: 0.42, belt: 1.02, bev: 0.07, gIn: 0.1, lean: 0.15,
      prof: [[1.96, 0.22, 0.05], [2.1, 0.38, 0.1], [2.1, 0.66, 0.14], [1.96, 0.88, 0.18], [1.2, 0.98, 0.45], [0.76, 1.02, 0.04], [-1.6, 1.07, 0.05], [-1.98, 1.08, 0.14],
        [-2.1, 0.94, 0.12], [-2.1, 0.4, 0.1], [-1.96, 0.2, 0.05]],
      doors: [[0.74, -0.4], [-0.4, -1.2]],
      green: [[0.94, 1.0], [0.12, 1.57, 0.3], [-1.45, 1.6, 0.3], [-1.98, 1.08]],
      win: [[0.98, 0.72, 'p'], [0.715, -0.37, 'g', 0], [-0.37, -0.44, 'b'], [-0.44, -1.18, 'g', 1], [-1.18, -1.26, 'b'], [-1.26, -1.68, 'g'], [-1.68, -2.1, 'p']],
      hip: { x: -0.26, y: 0.62 }, seatZ: 0.37, rear: -1.02,
      head: { y: 0.82, h: 0.09, w: 0.46, z: 0.6 }, grille: { y: 0.62, h: 0.22, w: 0.8 }, tail: { y: 0.98, h: 0.12, w: 0.4, z: 0.64 },
      plateF: 0.44, plateR: 0.7, sillCol: 0x2b2c2f, flares: 0x2b2c2f, bumperCol: 0x2b2c2f, roofCol: 0x1b1c1e, pillarCol: 0x1b1c1e, spoiler: 'roof', rails: true,
      colors: [0xd9662b, 0xf1f1ee, 0x2f7f86, 0xb3342a, 0x8d9297, 0xc7c24a]
    },
    minivan: {
      name: 'מיניוואן', nu: true, L: 4.86, W: 1.9, R: 0.33, xf: 1.55, xr: -1.4, tw: 0.22, clear: 0.19, sill: 0.42, belt: 1.05, bev: 0.08, gIn: 0.09, lean: 0.11,
      prof: [[2.28, 0.19, 0.05], [2.42, 0.34, 0.1], [2.42, 0.6, 0.14], [2.25, 0.84, 0.2], [1.6, 1.0, 0.3], [1.2, 1.04, 0.04], [-2.25, 1.08, 0.06], [-2.42, 0.98, 0.12],
        [-2.42, 0.38, 0.1], [-2.28, 0.19, 0.05]],
      doors: [[1.05, 0.0], [0.0, -1.15]],
      green: [[1.72, 0.98], [0.55, 1.66, 0.4], [-2.2, 1.72, 0.25], [-2.4, 1.06]],
      win: [[1.75, 1.5, 'p'], [1.5, 1.09, 'g'], [1.09, 1.025, 'b'], [1.025, 0.03, 'g', 0], [0.03, -0.05, 'b'], [-0.05, -1.1, 'g', 1], [-1.1, -1.18, 'b'], [-1.18, -2.1, 'g'], [-2.1, -2.45, 'p']],
      hip: { x: 0.08, y: 0.7 }, seatZ: 0.4, rear: -0.85, rows: [-1.75],
      head: { y: 0.76, h: 0.13, w: 0.46, z: 0.64 }, grille: { y: 0.56, h: 0.16, w: 0.8 }, tail: { y: 0.8, h: 0.32, w: 0.11, z: 0.84 },
      plateF: 0.36, plateR: 0.62, slideDoor: true, chromeBelt: true,
      colors: [0xb9bcc0, 0xf1f1ee, 0x23395d, 0x6a1f2b, 0xb8ad98, 0x1d1f22]
    },
    cabrio: {
      name: 'קבריולט', nu: true, open: true, L: 4.2, W: 1.8, R: 0.32, xf: 1.32, xr: -1.22, tw: 0.22, clear: 0.15, sill: 0.32, belt: 0.9, bev: 0.07, gIn: 0.1, lean: 0.14,
      prof: [[1.96, 0.15, 0.05], [2.1, 0.28, 0.1], [2.1, 0.5, 0.14], [1.96, 0.7, 0.18], [1.15, 0.82, 0.45], [0.74, 0.9, 0.04], [-1.2, 0.93, 0.05], [-1.7, 0.96, 0.2],
        [-2.06, 0.92, 0.12], [-2.1, 0.6, 0.14], [-2.06, 0.28, 0.1], [-1.94, 0.15, 0.05]],
      doors: [[0.7, -0.45]],
      green: [[0.92, 0.88], [0.44, 1.28]],
      win: [],
      hip: { x: -0.22, y: 0.5 }, seatZ: 0.37,
      head: { y: 0.62, h: 0.12, w: 0.34, z: 0.62 }, grille: { y: 0.42, h: 0.14, w: 0.7 }, tail: { y: 0.8, h: 0.1, w: 0.4, z: 0.62 },
      plateF: 0.27, plateR: 0.52, chromeBelt: true, intCol: 0x7a5a40, intColL: 0x94735a, H: 1.32,
      extra(c) {
        const { B, hi } = c;
        B.add(rbox(0.62, 0.07, c.W - 0.26, 0.03), 0x1b1c1e, M(-0.82, c.top(-0.82) + 0.03, 0));                    // folded soft top
        for (const s of [-1, 1]) {                                                                                // roll hoops behind the seats
          const z = s * 0.37, y = c.top(-0.52);
          B.add(tube([-0.5, y - 0.02, z - 0.15], [-0.52, y + 0.24, z - 0.1], 0.022, 6), C.chrome); B.add(tube([-0.5, y - 0.02, z + 0.15], [-0.52, y + 0.24, z + 0.1], 0.022, 6), C.chrome);
          B.add(tube([-0.52, y + 0.24, z - 0.1], [-0.52, y + 0.24, z + 0.1], 0.022, 6), C.chrome);
          if (hi) B.add(box(0.03, 0.2, 0.18), 0x1b1c1e, M(-0.51, y + 0.11, z));
        }
      },
      farBox: [[0.0, -0.4, 0.9, 1.18, 1.2, 0x2b2c30]],
      colors: [0xc4282d, 0xf2f2ef, 0xf2c230, 0x7fb9d6, 0x1f4d3a, 0xb9bcc0]
    },
    luxury: {
      name: 'מכונית מנהלים', nu: true, L: 5.16, W: 1.9, R: 0.34, xf: 1.62, xr: -1.5, tw: 0.23, clear: 0.17, sill: 0.34, belt: 0.95, bev: 0.06, gIn: 0.1, lean: 0.15,
      prof: [[2.42, 0.17, 0.05], [2.57, 0.3, 0.1], [2.58, 0.6, 0.1], [2.5, 0.8, 0.12], [1.5, 0.9, 0.5], [0.94, 0.95, 0.04], [-1.45, 1.0, 0.04], [-1.9, 1.02, 0.2],
        [-2.5, 1.0, 0.1], [-2.58, 0.66, 0.14], [-2.53, 0.3, 0.08], [-2.38, 0.17, 0.05]],
      doors: [[0.9, -0.36], [-0.36, -1.45]],
      green: [[1.1, 0.93], [0.24, 1.46, 0.3], [-1.05, 1.5, 0.34], [-1.85, 1.015]],
      win: [[1.14, 0.88, 'p'], [0.875, -0.33, 'g', 0], [-0.33, -0.4, 'b'], [-0.4, -1.12, 'g', 1], [-1.12, -1.2, 'b'], [-1.2, -1.48, 'g'], [-1.48, -1.95, 'p']],
      hip: { x: -0.2, y: 0.5 }, seatZ: 0.39, rear: -1.2,
      head: { y: 0.7, h: 0.11, w: 0.44, z: 0.68 }, grille: { y: 0.6, h: 0.32, w: 0.72 }, tail: { y: 0.86, h: 0.09, w: 0.56, z: 0.6 },
      plateF: 0.3, plateR: 0.62, chromeBelt: true, tailBar: true, twinExhaust: true, intCol: 0x8a6f4f, intColL: 0xa58a68, rub: 0.5, rubCol: 0xc9cdd2,
      colors: [0x15161a, 0x3a3d42, 0xeeeeea, 0x18233d, 0x4a1420, 0xb9bcc0]
    },
    electric: {
      name: 'רכב חשמלי', nu: true, L: 4.5, W: 1.86, R: 0.34, xf: 1.45, xr: -1.4, tw: 0.22, clear: 0.16, sill: 0.36, belt: 0.98, bev: 0.09, gIn: 0.11, lean: 0.18,
      prof: [[2.1, 0.16, 0.06], [2.24, 0.3, 0.14], [2.22, 0.56, 0.2], [2.0, 0.78, 0.25], [1.35, 0.92, 0.4], [0.9, 0.98, 0.05], [-1.55, 1.03, 0.05], [-2.0, 1.07, 0.2],
        [-2.22, 0.98, 0.14], [-2.25, 0.5, 0.14], [-2.12, 0.16, 0.06]],
      doors: [[0.84, -0.3], [-0.3, -1.3]],
      green: [[1.22, 0.93], [0.14, 1.49, 0.45], [-1.0, 1.52, 0.5], [-1.98, 1.07]],
      win: [[1.26, 0.96, 'g'], [0.96, 0.82, 'b'], [0.815, -0.27, 'g', 0], [-0.27, -0.33, 'b'], [-0.33, -1.2, 'g', 1], [-1.2, -1.27, 'b'], [-1.27, -1.76, 'g'], [-1.76, -2.05, 'p']],
      hip: { x: -0.28, y: 0.52 }, seatZ: 0.38, rear: -1.1,
      head: { y: 0.72, h: 0.07, w: 0.4, z: 0.66 }, grille: { y: 0.5, h: 0.1, w: 0.6 }, tail: { y: 0.98, h: 0.07, w: 0.34, z: 0.7 },
      plateF: 0.36, plateR: 0.62, noGrille: true, headBar: true, tailBar: true, noExhaust: true, roofCol: 0x16181b, wheel: 'cap', rimCol: 0x8d9297, capCol: 0x25272a,
      intCol: 0xd8d4cc, intColL: 0xbfbab0,
      colors: [0xf2f2ef, 0x2f6fd0, 0xb5252b, 0x3a3d42, 0x9fb7ad, 0x15161a]
    },
    oldcar: {
      name: 'מכונית ישנה', nu: true, L: 4.3, W: 1.66, R: 0.3, xf: 1.3, xr: -1.25, tw: 0.18, clear: 0.2, sill: 0.36, belt: 0.9, bev: 0.03, gIn: 0.07, lean: 0.1,
      prof: [[2.02, 0.2, 0.03], [2.12, 0.3, 0.03], [2.14, 0.74, 0.04], [2.08, 0.82, 0.05], [0.95, 0.87, 0.04], [0.8, 0.9, 0.03], [-1.2, 0.92, 0.03], [-1.35, 0.9, 0.04],
        [-2.1, 0.88, 0.05], [-2.15, 0.78, 0.04], [-2.13, 0.3, 0.03], [-2.02, 0.2, 0.03]],
      doors: [[0.74, -0.24], [-0.24, -1.12]],
      green: [[0.88, 0.88], [0.4, 1.42, 0.08], [-0.95, 1.44, 0.1], [-1.36, 0.9]],
      win: [[0.92, 0.72, 'p'], [0.715, -0.21, 'g', 0], [-0.21, -0.28, 'b'], [-0.28, -0.98, 'g', 1], [-0.98, -1.4, 'p']],
      hip: { x: 0.0, y: 0.5 }, seatZ: 0.34, rear: -0.82,
      head: { y: 0.64, h: 0.15, w: 0.28, z: 0.6 }, grille: { y: 0.64, h: 0.15, w: 0.82 }, tail: { y: 0.68, h: 0.14, w: 0.4, z: 0.58 },
      plateF: 0.4, plateR: 0.48, bumperCol: 0xc9cdd2, bumperChrome: true, chromeBelt: true, wheel: 'cap', rimCol: 0xc9cdd2, rub: 0.58, antenna: 0.3, intCol: 0x5a3d2e, intColL: 0x6f4f3c,
      colors: [0xcdbb94, 0xeeeeea, 0x8fb0c8, 0xc9a23a, 0x6b4a32, 0x9c2b22, 0x9db59a]
    },
    kei: {
      name: 'מיני עירונית', nu: true, L: 3.1, W: 1.5, R: 0.26, xf: 1.05, xr: -1.0, tw: 0.16, clear: 0.15, sill: 0.36, belt: 0.96, bev: 0.07, gIn: 0.06, lean: 0.06,
      prof: [[1.42, 0.15, 0.04], [1.54, 0.28, 0.08], [1.55, 0.62, 0.1], [1.45, 0.86, 0.14], [1.2, 0.94, 0.1], [1.05, 0.96, 0.03], [-1.48, 0.98, 0.05], [-1.55, 0.9, 0.06],
        [-1.55, 0.32, 0.08], [-1.44, 0.15, 0.04]],
      doors: [[0.86, -0.06], [-0.06, -0.85]],
      green: [[1.2, 0.94], [0.8, 1.6, 0.18], [-1.44, 1.68, 0.12], [-1.53, 0.98]],
      win: [[1.22, 0.88, 'p'], [0.855, -0.03, 'g', 0], [-0.03, -0.1, 'b'], [-0.1, -0.8, 'g', 1], [-0.8, -0.88, 'b'], [-0.88, -1.32, 'g'], [-1.32, -1.56, 'p']],
      hip: { x: 0.3, y: 0.62 }, seatZ: 0.31, rear: -0.55,
      head: { y: 0.68, h: 0.18, w: 0.2, z: 0.52, round: true }, grille: { y: 0.42, h: 0.1, w: 0.6 }, tail: { y: 0.76, h: 0.3, w: 0.09, z: 0.67 },
      plateF: 0.3, plateR: 0.5, roofCol: 0xf2f2ef, bumperCol: 0xe8e8e4, wheel: 'cap', rimCol: 0xe6e6e2,
      colors: [0x9fd6c2, 0xe7a6b4, 0xeadfb8, 0x8fc3e6, 0xf0d24a, 0xb9a6d9, 0x6f7377]
    },
    muscle: {
      name: 'מכונית שרירים', nu: true, L: 4.86, W: 1.92, R: 0.35, xf: 1.55, xr: -1.3, tw: 0.27, clear: 0.17, sill: 0.33, belt: 0.92, bev: 0.05, gIn: 0.13, lean: 0.17,
      prof: [[2.3, 0.17, 0.04], [2.4, 0.28, 0.06], [2.43, 0.62, 0.08], [2.36, 0.78, 0.1], [1.0, 0.9, 0.3], [0.5, 0.93, 0.04], [-1.3, 0.98, 0.05], [-1.9, 1.0, 0.12],
        [-2.38, 0.96, 0.08], [-2.43, 0.7, 0.1], [-2.4, 0.3, 0.06], [-2.28, 0.17, 0.04]],
      doors: [[0.44, -0.8]],
      green: [[0.62, 0.92], [-0.3, 1.38, 0.25], [-0.95, 1.4, 0.35], [-1.78, 0.995]],
      win: [[0.66, 0.42, 'p'], [0.415, -0.78, 'g', 0], [-0.78, -0.85, 'b'], [-0.85, -1.32, 'g'], [-1.32, -1.85, 'p']],
      hip: { x: -0.62, y: 0.42 }, seatZ: 0.4,
      head: { y: 0.61, h: 0.15, w: 0.15, z: 0.74, round: true }, grille: { y: 0.61, h: 0.17, w: 1.16 }, tail: { y: 0.82, h: 0.1, w: 0.5, z: 0.62 },
      plateF: 0.3, plateR: 0.5, spoiler: 'wing', scoop: 1.45, stripes: 0x15161a, twinExhaust: true, rimCol: 0x3a3d42, bumperCol: 0x9ca1a7, bumperChrome: true, tailBar: true,
      colors: [0xe2661c, 0x1d3d8a, 0x2d5e3a, 0xc4282d, 0xf2c230, 0xeeeeea, 0x5a2d82]
    },
    // ---------------------------------------------------------------- work and service
    delivery: {
      name: 'מסחרית', nu: true, L: 4.4, W: 1.8, R: 0.31, xf: 1.5, xr: -1.25, tw: 0.2, clear: 0.19, sill: 0.42, belt: 1.02, bev: 0.07, gIn: 0.08, lean: 0.05,
      prof: [[2.06, 0.19, 0.05], [2.2, 0.34, 0.1], [2.2, 0.62, 0.12], [2.08, 0.86, 0.16], [1.55, 0.98, 0.2], [1.25, 1.02, 0.04], [-2.12, 1.04, 0.05], [-2.2, 0.94, 0.08],
        [-2.2, 0.34, 0.08], [-2.08, 0.18, 0.05]],
      doors: [[1.12, 0.14]],
      green: [[1.62, 0.98], [0.9, 1.76, 0.3], [-2.1, 1.82, 0.15], [-2.19, 1.04]],
      win: [[1.65, 1.14, 'p'], [1.115, 0.17, 'g', 0], [0.17, -2.25, 'p']],
      hip: { x: 0.52, y: 0.74 }, seatZ: 0.38, rearPanel: true, farSolid: true, noThird: true,
      head: { y: 0.76, h: 0.15, w: 0.36, z: 0.62 }, grille: { y: 0.54, h: 0.16, w: 0.7 }, tail: { y: 0.82, h: 0.34, w: 0.1, z: 0.78 },
      plateF: 0.36, plateR: 0.56, bumperCol: 0x2c2d30, slideDoor: true, rub: 0.62, H: 2.0,
      extra(c) {
        const { B, hi, S } = c, x0 = 0.7, x1 = -2.0, y0 = c.roofAt(x0), y1 = c.roofAt(x1), zr = 0.62, alu = 0xb9bdc2;
        vanRear(c, 1.08, 1.7, [1.25, 1.6]);
        B.add(box(0.06, 0.9, c.W - 0.3), S.intCol || C.int, M(0.1, 1.25, 0));                                     // cargo bulkhead behind the seats
        for (const s of [-1, 1]) B.add(tube([x0, y0 + 0.1, s * zr], [x1, y1 + 0.1, s * zr], 0.018, 5), C.black);   // roof rack rails
        for (let i = 0; i < 4; i++) { const x = x0 - 0.1 - i * 0.82, y = c.roofAt(x); B.add(box(0.04, 0.03, zr * 2 + 0.06), C.black, M(x, y + 0.1, 0)); for (const s of [-1, 1]) B.add(box(0.04, 0.1, 0.03), C.black, M(x, y + 0.05, s * zr)); }
        const ly = (y0 + y1) / 2 + 0.15, a = Math.atan2(y0 - y1, x0 - x1);                                         // ladder lying on the rack + a pipe
        for (const z of [-0.5, -0.14]) B.add(box(2.3, 0.05, 0.025), alu, M(-0.7, ly, z, 0, 0, a));
        for (let i = 0; i < (hi ? 8 : 4); i++) B.add(box(0.03, 0.03, 0.36), alu, M(-0.7 + (i - (hi ? 3.5 : 1.5)) * (hi ? 0.29 : 0.58), ly + (i - (hi ? 3.5 : 1.5)) * (hi ? 0.29 : 0.58) * Math.tan(a), -0.32));
        B.add(cylX(0.05, 2.5, hi ? 8 : 5), 0xd9662b, M(-0.62, ly + 0.03, 0.34, 0, 0, a));
      },
      farBox: [[0.7, -2.0, 1.86, 1.96, 1.3, C.black]],
      colors: [0xf4f4f1, 0xf1f1ee, 0xb9bcc0, 0x2f5fa8, 0xb3342a, 0xe8c547]
    },
    bus: {
      name: 'אוטובוס', nu: true, L: 10.5, W: 2.5, R: 0.48, xf: 2.85, xr: -2.6, tw: 0.28, clear: 0.3, sill: 0.4, belt: 1.2, bev: 0.1, gIn: 0.03, lean: 0.012,
      prof: [[5.1, 0.3, 0.06], [5.24, 0.44, 0.1], [5.25, 1.0, 0.1], [5.24, 1.2, 0.03], [-5.23, 1.2, 0.03], [-5.25, 1.0, 0.1], [-5.25, 0.5, 0.1], [-5.1, 0.32, 0.06]],
      doors: [[4.95, 3.9]], doorSides: [1],                         // the only opening door is the front RIGHT (passenger) door
      green: [[5.23, 1.18], [5.1, 2.95, 0.25], [-5.12, 2.97, 0.2], [-5.23, 1.2]],
      win: [[5.25, 4.97, 'p'], [4.945, 3.93, 'g', 0], [3.93, 3.8, 'b'], [3.8, 2.4, 'g'], [2.4, 2.3, 'b'], [2.3, 0.9, 'g'], [0.9, 0.8, 'b'], [0.8, -0.6, 'g'], [-0.6, -0.7, 'b'],
        [-0.7, -2.1, 'g'], [-2.1, -2.2, 'b'], [-2.2, -3.6, 'g'], [-3.6, -3.7, 'b'], [-3.7, -4.6, 'g'], [-4.6, -5.3, 'p']],
      winTop: 2.42, bandCol: 0xf2f2ef, roofCol: 0xf2f2ef, pillarCol: 0xf2f2ef, rearPanel: true, noThird: true, mirror: 'bus', upright: true, oneSeat: true,
      hip: { x: 4.38, y: 1.0 }, seatZ: 0.8,
      head: { y: 0.72, h: 0.16, w: 0.4, z: 0.95 }, grille: { y: 0.98, h: 0.1, w: 1.3 }, tail: { y: 0.86, h: 0.4, w: 0.13, z: 1.1 },
      plateF: 0.5, plateR: 0.6, bumperCol: 0x2c2d30, duals: true, wheel: 'cap', rimCol: 0xe4e6e8, noExhaust: true, H: 3.2,
      doorPt: { x: 4.42, z: 1.8 },                                  // boarding point: outside the front right door
      extra(c) {
        const { B, LT, DC, hw, hi, S } = c, ry = c.roofAt(0), wh = 0xf2f2ef, dkg = 0x1c2630, by = 2.64, bx = c.gfx(by);
        B.add(box(0.12, 0.5, 1.5), C.black, M(bx + 0.01, by, 0));                                                // route board over the windshield
        LT.add(box(0.02, 0.37, 1.04), 0xffa41c, M(bx + 0.07, by, 0), LID.SIGN);
        DC.add(decal(1.1, 0.395, UVR.route), 'uv', M(bx + 0.084, by, 0, 0, PI / 2, 0));
        for (const s of [-1, 1]) {
          if (hi) B.add(box(0.015, 0.62, 0.03), C.black, M(c.gfx(1.56) + 0.012, 1.56, s * 0.5, s * 0.45, 0, 0));    // wipers
          B.add(tube([c.gfx(2.3) - 0.02, 2.3, s * (hw - 0.06)], [5.44, 2.22, s * (hw + 0.2)], 0.022, 5), C.black); B.add(box(0.07, 0.42, 0.2), C.black, M(5.44, 2.0, s * (hw + 0.22)));   // hanging mirrors
          if (hi) B.add(tube([3.7, 2.52, s * 0.42], [-4.5, 2.52, s * 0.42], 0.02, 4), 0xe8c547);                   // hand rails
        }
        B.add(rbox(2.8, 0.2, 1.7, 0.08, 0.06), wh, M(-1.4, ry + 0.08, 0)); B.add(rbox(0.9, 0.07, 0.9, 0.03), 0xdadcde, M(2.6, ry + 0.02, 0));   // air conditioner, roof hatch
        B.add(box(0.02, 0.8, 1.9), dkg, M(c.grx(2.0) - 0.008, 2.0, 0));                                             // rear window
        B.add(box(0.02, 0.44, 1.7), 0x2a2c2f, M(c.rx(0.9) - 0.008, 0.86, 0));                                       // engine cover
        if (hi) for (let i = 0; i < 4; i++) B.add(box(0.02, 0.02, 1.5), 0x15161a, M(c.rx(0.9) - 0.014, 0.72 + i * 0.09, 0));
        LT.add(box(0.02, 0.26, 0.26), 0xffa41c, M(c.grx(2.66) - 0.01, 2.66, 0.75), LID.SIGN);
        DC.add(decal(0.28, 0.28, UVR.routeN), 'uv', M(c.grx(2.66) - 0.024, 2.66, 0.75, 0, -PI / 2, 0));
        // front door: glazed lower panel that moves with the door; middle door on the right side (static)
        const dp = c.door(1), mid = (4.95 + 3.9) / 2, dh = S.belt - S.sill;
        dp.add(box(0.9, dh - 0.16, 0.012), dkg, M(mid, S.sill + dh / 2 + 0.02, hw + 0.002)); dp.add(box(0.03, dh, 0.016), C.black, M(mid, S.sill + dh / 2, hw + 0.004));
        B.add(box(1.26, dh - 0.16, 0.012), dkg, M(-1.4, S.sill + dh / 2 + 0.02, hw + 0.002));
        for (const x of [-0.72, -1.4, -2.08]) B.add(box(0.035, S.winTop - S.sill, 0.02), C.black, M(x, (S.winTop + S.sill) / 2, hw + 0.002));
        // passenger seat backs above the window line (pairs with an aisle), partition behind the driver
        for (let x = 3.1; x > -4.5; x -= hi ? 0.84 : 1.68) for (const s of [-1, 1]) { if (s > 0 && x < -0.4 && x > -2.4) continue; B.add(box(0.1, 0.56, 0.86), 0x2f5d8a, M(x, S.belt + 0.3, s * 0.72)); }
        B.add(box(0.04, 0.9, 0.9), 0x3a3b40, M(3.86, S.belt + 0.45, -0.75));
      },
      farBox: [[0.0, -2.8, 2.97, 3.2, 1.7, 0xf2f2ef]],
      colors: [0x2f9e5b, 0x1f8a4c, 0x3aa86a, 0x2a8f6f]
    },
    minibus16: {
      name: 'מיניבוס הסעות', nu: true, L: 6.3, W: 2.05, R: 0.36, xf: 2.05, xr: -1.75, tw: 0.22, clear: 0.24, sill: 0.52, belt: 1.18, bev: 0.08, gIn: 0.06, lean: 0.045,
      prof: [[3.0, 0.24, 0.05], [3.14, 0.4, 0.1], [3.15, 0.72, 0.12], [3.02, 1.0, 0.16], [2.5, 1.14, 0.2], [2.2, 1.17, 0.04], [-3.05, 1.2, 0.06], [-3.15, 1.08, 0.1],
        [-3.15, 0.4, 0.08], [-3.02, 0.24, 0.05]],
      doors: [[2.05, 1.2]],
      green: [[2.62, 1.12], [1.95, 2.5, 0.4], [-3.0, 2.58, 0.2], [-3.13, 1.2]],
      win: [[2.65, 2.07, 'p'], [2.045, 1.23, 'g', 0], [1.23, 1.13, 'b'], [1.13, 0.1, 'g'], [0.1, 0.0, 'b'], [0.0, -0.95, 'g'], [-0.95, -1.05, 'b'], [-1.05, -2.0, 'g'], [-2.0, -2.1, 'b'],
        [-2.1, -2.85, 'g'], [-2.85, -3.2, 'p']],
      winTop: 2.08, hip: { x: 1.5, y: 0.98 }, seatZ: 0.46, rows: [0.5, -0.55, -1.6, -2.65],
      head: { y: 0.86, h: 0.16, w: 0.42, z: 0.72 }, grille: { y: 0.66, h: 0.2, w: 0.86 }, tail: { y: 0.86, h: 0.36, w: 0.12, z: 0.9 },
      plateF: 0.44, plateR: 0.64, bumperCol: 0x2c2d30, rimCol: 0xd9dbde, H: 2.7,
      extra(c) {
        const { B, LT, hw, hi, S } = c;
        c.strip(c.fx(0.78) - 0.2, c.rx(0.78) + 0.16, 0.8, 0.07, 0x1b1c1e);
        c.word(UVR.shuttle, -0.6, 0.98, 0.78, 0.226);
        for (const x of [1.12, 0.12]) B.add(box(0.025, S.winTop - S.sill - 0.04, 0.012), C.black, M(x, (S.winTop + S.sill) / 2, hw + 0.002));       // passenger door outline (right)
        B.add(box(0.94, 0.03, 0.016), C.black, M(0.62, S.sill + 0.03, hw + 0.004));
        for (const s of [-1, 1]) { LT.add(box(0.05, 0.05, 0.12), C.amber, M(c.roofX[0] - 0.02, c.roofAt(c.roofX[0] - 0.02) + 0.02, s * 0.6), LID.SIGN); LT.add(box(0.05, 0.05, 0.12), 0xc81e1e, M(c.roofX[1] + 0.06, c.roofAt(c.roofX[1] + 0.06) + 0.02, s * 0.6), LID.TAIL); }
        B.add(rbox(0.8, 0.07, 0.8, 0.03), 0xdadcde, M(-0.8, c.roofAt(-0.8) + 0.02, 0));
      },
      colors: [0xf0c419, 0xf4f4f1, 0xe9e9e6]
    },
    garbage: truckSpec(3.6, 1.55, {
      name: 'משאית זבל', W: 2.3, R: 0.46, xr: -1.95, siren: 'amber', box: { kind: 'garbage', y1: 3.2 }, rimCol: 0xe4e6e8, wseg: 14,
      extra(c) {
        const { B, LT, DC, hi, S } = c, F = S.L / 2, x0 = F - 1.68, x1 = -F + 0.86, bw = 2.34, y0 = 1.0, y1 = 3.0, wh = 0xf2f2ef, stl = 0x54585d, cx = (x0 + x1) / 2, fs = hi ? 3 : 1;
        B.add(rbox(x0 - x1, y1 - y0, bw, 0.14, 0.07, 1), wh, M(cx, (y0 + y1) / 2, 0));                                 // compactor body
        for (const s of [-1, 1]) {
          if (hi) for (let x = x0 - 0.5; x > x1 + 0.3; x -= 0.95) B.add(box(0.07, y1 - y0 - 0.34, 0.05), 0xd3d6d9, M(x, (y0 + y1) / 2, s * (bw / 2 + 0.012)));
          B.add(box(x0 - x1 - 0.16, 0.34, 0.014), P(), M(cx, y0 + 0.42, s * (bw / 2 + 0.003)));                       // paint band
          if (hi) B.add(tube([x1 + 0.12, 2.62, s * (bw / 2 + 0.06)], [x1 - 0.5, 1.5, s * (bw / 2 + 0.06)], 0.045, 5), C.chrome);   // tailgate rams
          B.add(box(0.03, 0.42, 0.26), C.black, M(S.xr - S.R - 0.14, 0.4, s * (S.W / 2 - 0.2)));                      // mud flaps
          if (hi) B.add(box(S.xf - S.xr - 1.3, 0.06, 0.04), stl, M((S.xf + S.xr) / 2, 0.62, s * (S.W / 2 - 0.02)));   // side guards
          LT.add(box(0.03, 0.14, 0.2), C.tail, M(x1 - 0.868, 1.2, s * 1.0), LID.BRAKE);
          DC.add(decal(2.2, 0.246, UVR.council), 'uv', M(cx, y0 + 1.35, s * (bw / 2 + 0.006), 0, s < 0 ? PI : 0, 0));
        }
        B.add(ext(fillet([[x1 + 0.03, y1 + 0.06, 0.05], [x1 - 0.5, y1 - 0.1, 0.25], [x1 - 0.86, 1.9, 0.2], [x1 - 0.86, 0.86, 0.1], [x1 - 0.4, 0.64, 0.1], [x1 + 0.03, 0.96, 0.03]], fs, true), bw + 0.06, 0.06, hi ? 2 : 0), P(0.9));   // tailgate / hopper
        B.add(box(0.03, 0.8, bw - 0.5), C.liner, M(x1 - 0.862, 1.5, 0));                                              // hopper opening
        B.add(box(0.14, 0.1, bw - 0.1), stl, M(x1 - 0.86, 0.84, 0)); B.add(box(0.06, 0.5, 0.9), stl, M(x1 - 0.9, 1.0, 0));   // loading edge, bin lifter
        B.add(tube([x0 + 0.08, 1.0, 0.8], [x0 + 0.08, 3.05, 0.8], 0.05, 6), stl);                                      // exhaust stack
        B.add(box(0.12, 0.12, S.W - 0.2), C.trim, M(-F + 0.1, 0.52, 0));
        beacon(c, F - 0.8, c.roofAt(F - 0.8), -0.6); beacon(c, F - 0.8, c.roofAt(F - 0.8), 0.6); beacon(c, x1 - 0.3, y1, 0);
      },
      farBox: [[1.92, -2.74, 1.0, 3.0, 2.34, 0xf2f2ef], [-2.74, -3.6, 0.8, 3.0, 2.4, P(0.9)]],
      colors: [0x2e8b4a, 0x3a9a55, 0x1f7a5a, 0xf4f4f1]
    }),
    tow: truckSpec(3.1, 1.55, {
      name: 'גרר', R: 0.4, xr: -1.5, siren: 'amber', box: { kind: 'tow', y1: 2.68 },
      extra(c) {
        const { B, LT, DC, hi, S } = c, F = S.L / 2, stl = 0x54585d, dk = 0x1f2022, xb = F - 1.62;
        B.add(box(xb + F - 0.04, 0.12, 2.1), stl, M((xb - F + 0.04) / 2, 1.01, 0));                                   // deck
        for (const s of [-1, 1]) {
          B.add(rbox(2.5, 0.5, 0.38, 0.05), P(), M(xb - 1.3, 1.32, s * 0.86));                                        // tool lockers
                    DC.add(decal(0.6, 0.27, UVR.tow), 'uv', M(xb - 1.3, 1.3, s * 1.057, 0, s < 0 ? PI : 0, 0));
          B.add(tube([xb - 0.5, 1.5, s * 0.4], [-F + 0.7, 2.3, s * 0.12], 0.06, 6), P(0.9));                           // boom
          B.add(tube([-F + 1.5, 1.07, s * 0.6], [-F + 1.25, 2.05, s * 0.22], 0.045, 5), dk);                           // boom struts
          B.add(box(0.07, 1.43, 0.07), dk, M(xb, 1.785, s * 0.9));                                                     // headache rack
          B.add(box(0.03, 0.4, 0.24), C.black, M(S.xr - S.R - 0.12, 0.38, s * (S.W / 2 - 0.16)));
          LT.add(box(0.04, 0.1, 0.16), C.tail, M(-F - 0.0, 1.14, s * 0.9), LID.BRAKE);
        }
        B.add(box(0.07, 0.07, 1.87), dk, M(xb, 2.5, 0)); B.add(box(0.05, 0.05, 1.8), dk, M(xb, 1.8, 0));
        B.add(cylZ(0.15, 0.6, hi ? 8 : 6), stl, M(xb - 0.5, 1.5, 0));                                                 // winch
        B.add(rbox(0.2, 0.16, 0.36, 0.04), P(0.9), M(-F + 0.7, 2.3, 0));
        B.add(tube([-F + 0.68, 2.3, 0], [-F + 0.68, 1.62, 0], 0.012, 4), dk); B.add(rbox(0.07, 0.16, 0.05, 0.02), stl, M(-F + 0.68, 1.55, 0));   // cable + hook
        B.add(box(1.5, 0.1, 0.14), dk, M(-F + 0.7, 0.56, 0)); B.add(box(0.14, 0.1, 1.8), dk, M(-F + 0.02, 0.5, 0));     // wheel lift
        lightBar(c, F - 0.85, c.roofAt(F - 0.85), 1.2, 'amber');
      },
      farBox: [[1.48, -3.06, 0.95, 1.12, 2.1, 0x54585d], [1.3, -1.2, 1.07, 1.57, 2.1, P()], [0.6, -2.4, 1.6, 2.3, 0.5, P(0.9)]],
      colors: [0xe8b317, 0xf4f4f1, 0xc8372d, 0x2f5fa8]
    }),
    firetruck: truckSpec(3.8, 1.55, {
      name: 'כבאית', W: 2.3, R: 0.46, xr: -2.2, siren: 'rr', box: { kind: 'fire', y1: 3.05 }, bumperCol: 0xc9cdd2, bumperChrome: true, rimCol: 0xe4e6e8, wseg: 14,
      extra(c) {
        const { B, LT, DC, hi, S } = c, F = S.L / 2, x0 = F - 1.66, x1 = -F + 0.02, bw = 2.34, y0 = 1.0, y1 = 2.72, cx = (x0 + x1) / 2, alu = 0xc9cdd2, dk = 0x1f2022;
        B.add(rbox(x0 - x1, y1 - y0, bw, 0.07, 0.05, 1), P(), M(cx, (y0 + y1) / 2, 0));                                 // body with the crew compartment
        const bays = [[x0 - 1.22, x0 - 2.5, 1.12], [x0 - 2.6, S.xr + 0.72, 1.12], [S.xr + 0.62, S.xr - 0.62, 1.62], [S.xr - 0.72, x1 + 0.1, 1.12]];
        for (const s of [-1, 1]) {
          B.add(box(0.8, 0.62, 0.016), 0x1c2630, M(x0 - 0.6, 1.92, s * (bw / 2 + 0.004)));                              // crew window + door outline
          if (hi) for (const x of [x0 - 0.12, x0 - 1.08]) B.add(box(0.02, 1.34, 0.012), dk, M(x, 1.78, s * (bw / 2 + 0.003)));
          for (const [a, b, yb] of bays) { B.add(box(a - b, 2.3 - yb, 0.016), alu, M((a + b) / 2, (2.3 + yb) / 2, s * (bw / 2 + 0.004)));         // roller shutters
            if (hi) B.add(box(a - b - 0.04, 0.02, 0.02), 0x9a9ea3, M((a + b) / 2, (2.3 + yb) / 2, s * (bw / 2 + 0.006))); }
          B.add(box(x0 - x1 - 0.1, 0.09, 0.014), 0xf2f2ef, M(cx, 1.06, s * (bw / 2 + 0.006)));
          DC.add(decal(1.5, 0.34, UVR.fire), 'uv', M(cx - 0.3, 2.52, s * (bw / 2 + 0.008), 0, s < 0 ? PI : 0, 0));
          B.add(box(x0 - x1 - 0.5, 0.06, 0.03), alu, M(cx, 2.98, s * 0.28));                                            // ladder rails
          if (hi) B.add(cylX(0.07, 3.0, 6), dk, M(cx - 0.6, 2.8, s * 0.95));                                            // suction hoses
          B.add(box(0.03, 0.42, 0.26), C.black, M(S.xr - S.R - 0.14, 0.4, s * (S.W / 2 - 0.2)));
          LT.add(box(0.03, 0.1, 0.12), 0xd01c1c, M(x1 - 0.012, 2.55, s * 1.0), s < 0 ? LID.SB : LID.SA);
          LT.add(box(0.04, 0.07, 0.14), 0xd01c1c, M(c.fx(1.36) + 0.012, 1.38, s * 0.86), s < 0 ? LID.SB : LID.SA);     // front strobes
          LT.add(box(0.03, 0.14, 0.2), C.tail, M(x1 - 0.012, 1.3, s * 1.0), LID.BRAKE);
        }
        c.strip(c.fx(1.08) - 0.1, x0 + 0.14, 1.06, 0.09, 0xf2f2ef);
        for (let i = 0, n = hi ? 8 : 4; i < n; i++) B.add(box(0.035, 0.035, 0.56), alu, M(x1 + 0.45 + i * (x0 - x1 - 0.9) / (n - 1), 2.98, 0));     // rungs
        for (const x of [x0 - 0.5, x1 + 0.5]) B.add(box(0.06, 0.24, 0.7), dk, M(x, 2.84, 0));                           // ladder gantry
        B.add(box(0.03, 1.1, 1.5), dk, M(x1 - 0.008, 1.75, 0));                                                         // pump panel
        if (hi) for (const z of [-0.45, 0, 0.45]) B.add(box(0.06, 0.16, 0.16), C.chrome, M(x1 - 0.04, 1.45, z));
        B.add(box(0.3, 0.06, bw - 0.1), alu, M(x1 - 0.14, 0.72, 0));                                                    // rear step
        B.add(cylZ(0.3, 0.7, hi ? 8 : 6), 0x7a1612, M(x0 - 0.5, y1 + 0.02, 0));                                         // hose reel
        lightBar(c, F - 0.75, c.roofAt(F - 0.75), 1.5, 'rr');
      },
      farBox: [[2.14, -3.78, 1.0, 2.72, 2.34, P()], [1.9, -3.5, 2.9, 3.02, 0.6, 0xc9cdd2]],
      colors: [0xc8281e, 0xb5201a, 0xd9342a]
    }),
    tractor: {
      name: 'טרקטור', tpl: tractorTemplate, farFn: tractorFar, L: 3.36, W: 1.8, H: 2.46, R: 0.62, Rf: 0.36, tw: 0.38, twF: 0.2, ztF: 0.62, xf: 1.02, xr: -0.86, wheel: 'tractor',
      rimCol: 0xe8c547, hip: { x: -0.74, y: 1.12 }, seatZ: 0, noMirror: true, siren: 'amber', doorPt: { x: -0.3, z: -1.45 },
      colors: [0x2e7d3a, 0xc8281e, 0x2f5fa8, 0xd9662b]
    },
    police: {
      base: 'sedan', name: 'ניידת משטרה', siren: 'rb', H: 1.6,
      extra(c) {
        const x = -0.38;
        lightBar(c, x, c.roofAt(x) - 0.01, 1.12, 'rb');
        c.strip(c.fx(0.775) - 0.16, c.rx(0.775) + 0.16, 0.775, 0.09, 0x1d4fa8); c.strip(c.fx(0.7) - 0.18, c.rx(0.7) + 0.18, 0.705, 0.022, 0x7db8ea);
        c.word(UVR.police, -0.69, 0.585, 0.55, 0.16);
      },
      farBox: [[-0.24, -0.52, 1.43, 1.57, 1.1, 0x1c50d8], [2.1, -2.1, 0.73, 0.82, 1.82, 0x1d4fa8]],
      colors: [0xf4f4f1]
    },
    ambulance: {
      name: 'אמבולנס', nu: true, siren: 'rr', L: 5.5, W: 2.0, R: 0.35, xf: 1.95, xr: -1.45, tw: 0.22, clear: 0.22, sill: 0.5, belt: 1.15, bev: 0.08, gIn: 0.03, lean: 0,
      prof: [[2.6, 0.22, 0.05], [2.74, 0.38, 0.1], [2.75, 0.68, 0.12], [2.62, 0.98, 0.18], [2.05, 1.12, 0.2], [1.72, 1.15, 0.04], [-2.65, 1.17, 0.06], [-2.75, 1.05, 0.1],
        [-2.75, 0.36, 0.08], [-2.62, 0.22, 0.05]],
      doors: [[1.68, 0.82]],
      green: [[2.2, 1.1], [1.5, 2.3, 0.35], [-2.66, 2.36, 0.12], [-2.74, 1.17]],
      win: [[2.22, 1.7, 'p'], [1.675, 0.85, 'g', 0], [0.85, -0.5, 'p'], [-0.5, -1.5, 'g'], [-1.5, -2.8, 'p']],
      winTop: 1.86, hip: { x: 1.2, y: 0.92 }, seatZ: 0.44, rearPanel: true, farSolid: true, noThird: true,
      head: { y: 0.86, h: 0.15, w: 0.42, z: 0.68 }, grille: { y: 0.66, h: 0.2, w: 0.8 }, tail: { y: 0.84, h: 0.38, w: 0.12, z: 0.88 },
      plateF: 0.44, plateR: 0.62, bumperCol: 0x2c2d30, H: 2.56,
      extra(c) {
        const { B, LT, hw, hi, S } = c, red = 0xc8201a, zp = hw - S.gIn + 0.021, xr = c.roofX[1];
        c.strip(c.fx(0.98) - 0.2, c.rx(0.98) + 0.14, 0.98, 0.15, red); c.strip(c.fx(0.86) - 0.22, c.rx(0.86) + 0.14, 0.875, 0.03, 0xf0a41c);
        c.word(UVR.ambulance, -0.95, 2.06, 1.42, 0.32, zp);
        vanRear(c, 1.22, 2.2, [1.5, 1.9]);
        B.add(box(0.06, 1.0, c.W - 0.3), C.int, M(0.75, 1.6, 0));
        for (const x of [0.8, -0.3]) B.add(box(0.02, 0.6, 0.012), 0x9a9ea3, M(x, 0.84, hw + 0.002));                    // side door outline (right)
        lightBar(c, 1.2, c.roofAt(1.2) - 0.01, 1.5, 'rr');
        for (const s of [-1, 1]) { LT.add(box(0.14, 0.08, 0.2), 0xd01c1c, M(xr + 0.12, c.roofAt(xr + 0.12) + 0.03, s * 0.7), s < 0 ? LID.SB : LID.SA); LT.add(box(0.1, 0.07, 0.16), 0x1c50d8, M(-0.6, c.roofAt(-0.6) + 0.025, s * 0.78), s < 0 ? LID.SA : LID.SB); }
        B.add(box(0.26, 0.05, c.W - 0.2), 0x9a9ea3, M(c.rx(0.4) - 0.1, 0.42, 0));                                        // rear step
      },
      farBox: [[2.5, -2.7, 0.9, 1.06, 2.02, 0xc8201a], [1.35, 1.05, 2.32, 2.46, 1.5, 0xd01c1c]],
      colors: [0xf4f4f1]
    },
    security: {
      base: 'pickup', name: 'רכב ביטחון', siren: 'amber', H: 1.9,
      extra(c) {
        const { B, hi } = c, x = -0.3;
        lightBar(c, x, c.roofAt(x) - 0.01, 1.0, 'amber');
        c.strip(c.fx(0.94) - 0.16, c.rx(0.94) + 0.14, 0.945, 0.07, 0x1d4fa8); if (hi) c.strip(c.fx(0.88) - 0.18, c.rx(0.88) + 0.14, 0.89, 0.028, 0xf0c419);
        c.word(UVR.security, -0.46, 0.72, 0.58, 0.17);
        B.add(box(0.5, 0.42, c.W - 0.26), 0x2b2c2f, M(-1.22, 0.94, 0));                                                // equipment box in the bed
              },
      farBox: [[-0.16, -0.44, 1.72, 1.86, 1.0, 0xf09a10], [2.4, -2.5, 0.9, 0.98, 1.88, 0x1d4fa8]],
      colors: [0xf4f4f1, 0xe9e9e6]
    },
    golfcart: {
      name: 'רכב גולף', tpl: golfTemplate, farFn: golfFar, L: 2.6, W: 1.2, H: 1.88, R: 0.22, tw: 0.18, xf: 0.82, xr: -0.82, clear: 0.25, wheel: 'cap', rimCol: 0xe6e6e2,
      hip: { x: -0.4, y: 0.74 }, seatZ: 0.27, noMirror: true, headroom: 1.08, doorPt: { x: -0.2, z: -1.15 },
      colors: [0xf2f2ef, 0x2e7d3a, 0x23395d, 0xb3342a, 0xeadfb8]
    },
    // ---------------------------------------------------------------- two-wheelers and the quad
    bicycle: {
      name: 'אופניים', bike: 'bicycle', farFn: farBike, L: 1.72, W: 0.46, H: 1.02, R: 0.34, tw: 0.035, ri: 0.305, wheel: 'wire', rimCol: 0x2a2b2e, xf: 0.52, xr: -0.5, rake: 0.3, fork: 0.39,
      hip: { x: -0.23, y: 0.96 }, barW: 0.42, barY: 0.2, far: [[-0.02, 0.6, 0, 0.75, 0.05, 0.04, P()], [-0.12, 0.55, 0, 0.05, 0.6, 0.04, P()], [-0.23, 0.96, 0, 0.28, 0.04, 0.12, C.black]],
      colors: [0xc4282d, 0x1e5bb8, 0x1c1c1e, 0xf1f1ef, 0x3fae49, 0xf28a1a, 0x12a3a8]
    },
    ebike: {
      name: 'אופניים חשמליים', bike: 'ebike', farFn: farBike, L: 1.76, W: 0.68, H: 1.14, R: 0.27, tw: 0.1, ri: 0.2, wheel: 'wire', disc: true, rimCol: 0x1f2022, spokeCol: 0x2a2b2e, hubR: 0.04,
      xf: 0.6, xr: -0.56, rake: 0.36, fork: 0.5, hip: { x: -0.3, y: 0.85 }, barY: 0.34,
      far: [[0.2, 0.55, 0, 0.6, 0.14, 0.09, P()], [-0.5, 0.82, 0, 0.9, 0.08, 0.18, C.black], [-0.17, 0.58, 0, 0.07, 0.5, 0.06, P()]],
      colors: [0x1c1d20, 0xf1f1ef, 0x5b6b4a, 0xf28a1a, 0x7fb9d6, 0xc4282d, 0x8d9297]
    },
    moped: {
      name: 'קטנוע משלוחים', bike: 'moped', farFn: farBike, L: 2.0, W: 0.74, H: 1.42, R: 0.24, tw: 0.13, xf: 0.68, xr: -0.62, rake: 0.44, fork: 0.64, hip: { x: -0.32, y: 0.8 }, barY: 0.26,
      far: [[0.46, 0.68, 0, 0.14, 0.7, 0.46, P()], [-0.5, 0.52, 0, 0.9, 0.4, 0.4, P()], [0.1, 0.28, 0, 0.6, 0.1, 0.4, P(0.92)], [-0.9, 1.04, 0, 0.46, 0.46, 0.46, 0xf2f2ef], [-0.4, 0.78, 0, 0.5, 0.08, 0.34, C.black],
        [0.6, 0.72, 0, 0.03, 0.1, 0.18, C.head], [-0.97, 0.62, 0, 0.03, 0.07, 0.18, C.tail]],
      colors: [0xc8281e, 0xf2f2ef, 0x1c1d20, 0x2f5fa8, 0xe8c547, 0x2e8b4a]
    },
    chopper: {
      name: "אופנוע צ'ופר", bike: 'chopper', farFn: farBike, L: 2.44, W: 0.88, H: 1.3, R: 0.33, tw: 0.13, ri: 0.26, wheel: 'wire', disc: true, rimCol: 0xc9cdd2, hubR: 0.045, rearScale: [0.94, 0.94, 1.45],
      xf: 0.92, xr: -0.78, rake: 0.62, fork: 0.92, hip: { x: -0.46, y: 0.69 }, barY: 0.22,
      far: [[0.02, 0.9, 0, 0.5, 0.16, 0.28, P()], [-0.02, 0.5, 0, 0.6, 0.46, 0.3, 0x3b3e43], [-0.5, 0.7, 0, 0.56, 0.1, 0.28, C.black], [-0.78, 0.68, 0, 0.5, 0.05, 0.26, P()], [-0.4, 0.36, 0.22, 1.2, 0.07, 0.07, 0xc9cdd2],
        [0.58, 0.98, 0, 0.04, 0.14, 0.14, C.head], [-1.15, 0.36, 0, 0.03, 0.06, 0.12, C.tail]],
      colors: [0x15161a, 0x5a1420, 0x18233d, 0xd9662b, 0x1f4d3a, 0xb9bcc0]
    },
    dirtbike: {
      name: 'אופנוע שטח', bike: 'dirtbike', farFn: farBike, L: 2.16, W: 0.82, H: 1.3, R: 0.35, tw: 0.1, ri: 0.27, wheel: 'wire', disc: true, rimCol: 0x1f2022, hubR: 0.04, rearScale: [0.92, 0.92, 1.25],
      xf: 0.75, xr: -0.7, rake: 0.46, fork: 0.9, hip: { x: -0.2, y: 0.93 }, barY: 0.12,
      far: [[0.2, 0.88, 0, 0.44, 0.36, 0.32, P()], [-0.3, 0.94, 0, 0.9, 0.1, 0.2, C.black], [-0.7, 0.96, 0, 0.6, 0.06, 0.2, P()], [0.02, 0.5, 0, 0.4, 0.4, 0.24, 0x3b3e43], [0.56, 0.92, 0, 0.6, 0.04, 0.16, P()],
        [0.5, 1.07, 0, 0.04, 0.1, 0.12, C.head], [-1.0, 1.0, 0, 0.03, 0.04, 0.1, C.tail]],
      colors: [0x1e5bb8, 0xc4282d, 0xf2c230, 0x3fae49, 0xf28a1a, 0xf1f1ef]
    },
    quad: {
      name: 'טרקטורון', bike: 'quad', quad: true, farFn: farBike, L: 2.06, W: 1.14, H: 1.2, R: 0.29, tw: 0.24, xf: 0.62, xr: -0.6, rake: 0.35, fork: 0.68, hip: { x: -0.3, y: 0.88 }, rimCol: 0x2a2b2e, barW: 0.72, barY: 0.18,
      far: [[0.55, 0.72, 0, 0.86, 0.3, 0.42, P()], [-0.1, 0.52, 0, 1.3, 0.4, 0.36, 0x2a2b2e], [-0.4, 0.86, 0, 0.6, 0.12, 0.34, C.black], [-0.75, 0.7, 0, 0.5, 0.18, 0.46, P(0.92)], [0.62, 0.66, 0, 0.6, 0.06, 1.1, P()], [-0.6, 0.66, 0, 0.6, 0.06, 1.1, P()],
        [0.97, 0.66, 0, 0.03, 0.08, 0.4, C.head], [-1.0, 0.72, 0, 0.03, 0.05, 0.3, C.tail]],
      colors: [0xc4282d, 0xf2c230, 0x2f6b3a, 0x1e5bb8, 0x1c1d20, 0x5b6b4a]
    }
  });
  // taxi = sedan with its own name/colours/roof sign and a light interior
  for (const k in SPEC) if (SPEC[k].base) SPEC[k] = Object.assign({}, SPEC[SPEC[k].base], SPEC[k]);
  // Headroom rule: a seated 1.8 m driver's head (0.24 m sphere) tops out 0.92 m above the hip point, so closed cars keep
  // the roof inner surface (roof skin + headliner) at least 0.97 m above TYPES.seat.y, also around the head sphere.
  // The first ten types keep their geometry (only TYPES.seat.y drops below the cushion); the 'nu' types also lower
  // the visual seat so both match.
  const ROOF_IN = 0.058;
  for (const k in SPEC) {
    const S = SPEC[k]; if (S.bike || S.open || S.tpl || !S.green) continue;
    let eff = 99, top = 99;
    for (const n of [3, S.nu ? 2 : 1]) {                           // roof line as built on the high and the low lod
      const gp = fillet(S.green, n, false), poly = gp.concat([[gp[gp.length - 1][0], 0], [gp[0][0], 0]]);
      for (let i = -6; i <= 6; i++) { const dx = i * 0.02, yi = yTop(poly, S.hip.x + dx) - ROOF_IN; eff = Math.min(eff, yi - Math.sqrt(0.0144 - dx * dx) + 0.12); if (!i) top = Math.min(top, yi); }
    }
    S.seatY = Math.min(S.hip.y, Math.floor((eff - 0.97) * 100) / 100);
    if (S.nu) S.hip = { x: S.hip.x, y: S.seatY };
    S.headroom = Math.round((top - S.seatY) * 1000) / 1000;
  }

  // ------------------------------------------------------------------ body profile with wheel arches
  const archR = S => S.R + (S.flares ? 0.07 : 0.05);
  function arc(cx, cy, r, a0, a1, n) { const o = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; o.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } return o; }
  function archPts(S, x, n, extra = 0) {
    const r = archR(S) + extra, a0 = Math.asin(Math.max(-1, Math.min(1, (S.clear - S.R) / r)));
    return arc(x, S.R, r, PI - a0, a0, n);
  }
  function bodyPoly(S, hi, extra) {
    const pts = S.prof.slice(), n = hi ? 8 : 4;
    for (const x of [S.xr, S.xf]) for (const p of archPts(S, x, n, extra)) pts.push([p[0], p[1], 0]);
    return fillet(pts, hi ? 3 : 1, true);
  }

  // ------------------------------------------------------------------ wheels (instanced, axle along Z, outer face +Z)
  function wheelGeo(S, hi, bike) {
    const R = S.R, tw = S.tw, st = S.wheel, ri = S.ri || R * (bike ? 0.8 : st === 'tractor' ? 0.5 : 0.64), seg = hi ? S.wseg || (st === 'wire' ? 22 : 16) : 10, W = new Parts(), V = (x, y) => new T.Vector2(x, y);
    let prof;                                                  // tyre cross-section (radius, axial), outer side last
    if (bike) prof = [V(ri, -tw * 0.3)].concat(arc(R - tw * 0.45, 0, tw * 0.45, -PI / 2, PI / 2, hi ? 4 : 2).map(p => V(p[0], p[1] * 1.1)), [V(ri, tw * 0.3)]);
    else if (hi) prof = [V(ri, -tw / 2 + 0.012), V(R - 0.035, -tw / 2), V(R, -tw / 2 + 0.035), V(R, tw / 2 - 0.035), V(R - 0.035, tw / 2), V(ri, tw / 2 - 0.012)];
    else prof = [V(ri, -tw / 2), V(R, -tw / 2 + 0.02), V(R, tw / 2 - 0.02), V(ri, tw / 2)];
    W.add(new T.LatheGeometry(prof.reverse(), seg).rotateX(PI / 2), C.tyre);
    const rc = S.rimCol || (bike ? 0x2a2b2e : C.rim), face = bike ? tw * 0.3 : tw / 2 - 0.03;
    if (st === 'wire') { // thin spoked wheel (bicycles, enduro, cruiser): see-through and symmetric
      const ns = hi ? 12 : 6, l = ri - 0.015, hz = Math.max(0.028, tw * 0.4);
      if (hi) {
        const brl = new T.CylinderGeometry(ri, ri, face * 2, 14, 1, true).rotateX(PI / 2); W.add(brl, rc); W.add(flipW(brl), rc);
        for (const s of [1, -1]) W.add(new T.RingGeometry(ri - 0.022, ri, seg, 1), rc, M(0, 0, s * face, 0, s > 0 ? 0 : PI, 0));
      }
      for (let i = 0; i < ns; i++) { const a = i / ns * PI * 2 + 0.2; W.add(box(l, hi ? 0.009 : 0.016, hi ? 0.009 : 0.016), S.spokeCol || C.steel, M(Math.cos(a) * l / 2, Math.sin(a) * l / 2, (i % 2 ? 1 : -1) * hz * 0.3, 0, 0, a)); }
      W.add(cylZ(S.hubR || 0.03, hz * 2, 8), S.hubCol || C.hub);
      if (S.disc && hi) for (const s of [1, -1]) W.add(new T.RingGeometry(R * 0.2, R * 0.42, 12, 1), C.steel, M(0, 0, -hz * 0.9, 0, s > 0 ? PI : 0, 0));
      return W.merge();
    }
    if (st === 'tractor') { // deep-dish farm wheel with tread lugs
      const dz = tw * 0.16, l = tw / 2 - 0.012 - dz, n = hi ? 14 : 8;
      W.add(flipW(new T.CylinderGeometry(ri, ri, l, n, 1, true).rotateX(PI / 2)), rc, M(0, 0, dz + l / 2));
      W.add(new T.CircleGeometry(ri, n), rc, M(0, 0, dz)); W.add(new T.CircleGeometry(ri, n), C.rimD, M(0, 0, -tw / 2 + 0.012, 0, PI, 0));
      W.add(cylZ(R * 0.17, 0.07, 8), C.hub, M(0, 0, dz + 0.035));
      if (hi) for (let i = 0; i < 16; i++) { const a = i / 16 * PI * 2, s = i % 2 ? 1 : -1;
        W.add(box(0.075, 0.05, tw * 0.56), C.tyre, M(Math.cos(a) * (R - 0.012), Math.sin(a) * (R - 0.012), s * tw * 0.2, 0, 0, a + PI / 2).multiply(M(0, 0, 0, 0, s * 0.5, 0))); }
      return W.merge();
    }
    if (hi) {
      W.add(new T.CylinderGeometry(ri, ri, face * 2, 12, 1, true).rotateX(PI / 2), C.rimD);              // barrel
      W.add(new T.RingGeometry(ri - (bike ? 0.025 : 0.035), ri, seg, 1), rc, M(0, 0, face));            // rim lip
      W.add(new T.CircleGeometry(ri - 0.01, 12), C.liner, M(0, 0, face - 0.035));                       // dark wheel inside
      if (st === 'cap') { W.add(new T.CircleGeometry(ri - 0.03, 14), rc, M(0, 0, face - 0.014)); W.add(new T.RingGeometry(ri * 0.5, ri * 0.68, 14, 1), S.capCol || C.rimD, M(0, 0, face - 0.013)); }
      const ns = st === 'cap' ? 0 : bike ? 3 : S.spokes || (S.rimCol === 0x3a3d42 ? 6 : 5), l = ri - 0.06;
      for (let i = 0; i < ns; i++) {
        const a = i / ns * PI * 2;
        if (bike) W.add(box(l, 0.03, 0.02), rc, M(Math.cos(a) * (0.03 + l / 2), Math.sin(a) * (0.03 + l / 2), face - 0.01, 0, 0, a));
        else W.add(box(l, 0.055, 0.02), rc, M(Math.cos(a) * (0.05 + l / 2), Math.sin(a) * (0.05 + l / 2), face - 0.012, 0, 0, a));
      }
      W.add(new T.CylinderGeometry(bike ? 0.035 : 0.065, bike ? 0.045 : 0.075, 0.04, 8, 1, true).rotateX(PI / 2), C.hub, M(0, 0, face));
      W.add(new T.CircleGeometry(bike ? 0.035 : 0.065, 8), C.hub, M(0, 0, face + 0.02));
      if (bike) W.add(new T.RingGeometry(R * 0.3, R * 0.55, 12, 1), C.steel, M(0, 0, -tw * 0.25, 0, PI, 0));   // brake disc
    } else {
      W.add(new T.CircleGeometry(ri, seg), rc, M(0, 0, face));
      W.add(new T.CircleGeometry(ri, seg), rc, M(0, 0, -face, 0, PI, 0));
    }
    return W.merge();
  }

  // ------------------------------------------------------------------ car template (per type + lod)
  function seat(B, x, y, z, w, hi, col, fl) { // (x,y) = hip point; fl = lowest allowed y of the seat base
    B.add(rbox(0.5, 0.13, w, 0.05, 0), col, M(x + 0.06, y - 0.08, z));
    B.add(rbox(0.13, 0.64, w * 0.95, 0.05, 0), col, M(x - 0.21, y + 0.22, z, 0, 0, 0.22));
    if (hi) B.add(rbox(0.09, 0.17, w * 0.55, 0.04, 0), col, M(x - 0.3, y + 0.62, z, 0, 0, 0.16));
    if (fl == null) B.add(box(0.36, 0.18, w * 0.6), C.black, M(x + 0.04, y - 0.23, z));
    else { const b = Math.max(fl, y - 0.32); if (y - 0.14 - b > 0.02) B.add(box(0.36, y - 0.14 - b, w * 0.6), C.black, M(x + 0.04, (y - 0.14 + b) / 2, z)); }
  }

  function carTemplate(S, hi) {
    const fs = hi ? 3 : S.nu ? 2 : 1, bs = hi ? 2 : 0, gap = 0.008, W = S.W, hw = W / 2;
    const prof = bodyPoly(S, hi), profIn = S.nu ? bodyPoly(S, hi, 0.06) : prof;     // door trims stay clear of the wheel arches
    const B = new Parts(), GL = new Parts(), LT = new Parts(), DC = new Parts(), ST = new Parts(), CONE = [];
    const DOOR = (S.doorSides || [-1, 1]).map(s => ({ op: new Parts(), gl: new Parts(), side: s }));     // opening front doors (bus: right side only)
    const D = S.doors, xa = D[0][0], xb = D[D.length - 1][1], SD = [-1, 1];
    const tgt = (di, s) => di === 0 ? (DOOR.find(d => d.side === s) || null) : null;           // openable front doors get their own parts
    const intC = S.taxi ? 0x6b5f50 : S.intCol || C.int, intL = S.taxi ? 0x8a7d6a : S.intColL || C.intL;

    // --- body shell: nose, tail (or pickup bed / truck chassis), sill, floor, wheel-house liners
    B.add(ext(clip(prof, xa + gap), W, S.bev, bs), P());
    if (S.bed) {
      const fy = S.bed.floor, x0 = S.bed.x0, xm = xRear(prof, 0.8);
      B.add(ext(clip(prof, null, xb - gap, null, fy), W, S.bev, bs), P());                         // under-bed body
      B.add(ext(clip(prof, x0, xb - gap), W, S.bev, bs), P());                                     // cab back wall
      for (const s of SD) B.add(ext(clip(prof, xm + 0.06, x0, fy - 0.02), 0.07, 0.025, bs), P(), M(0, 0, s * (hw - 0.035)));
      B.add(ext(clip(prof, null, xm + 0.07, fy - 0.02), W - 0.12, 0.025, bs), P(0.97));          // tailgate
      B.add(box(x0 - xm - 0.1, 0.02, W - 0.12), C.trim, M((x0 + xm) / 2, fy + 0.01, 0));          // bed floor + ribs
      for (let z = -0.6; z <= 0.61; z += 0.3) B.add(box(x0 - xm - 0.12, 0.025, 0.04), C.black, M((x0 + xm) / 2, fy + 0.03, z));
      for (const s of SD) B.add(box(x0 - xm - 0.08, 0.03, 0.08), C.black, M((x0 + xm) / 2, yTop(prof, x0 - 0.5) + 0.012, s * (hw - 0.04)));
      B.add(box(0.03, 0.05, 0.3), C.black, M(xm - 0.005, 0.98, 0));                                // tailgate handle
    } else B.add(ext(clip(prof, null, xb - gap), W, S.bev, bs), P());
    B.add(ext(clip(prof, xb - gap, xa + gap, null, S.sill), W, 0.03, bs), S.sillCol || P(0.92));
    B.add(box(xa - xb, 0.04, W - 0.16), C.floor, M((xa + xb) / 2, S.sill - 0.04, 0));
    if (S.nu) B.add(box(xa - xb - 0.02, 0.012, W - 0.2), C.floor, M((xa + xb) / 2, S.sill + 0.004, 0));                 // dark cabin floor on top of the sill
    for (const x of [S.xf, S.xr]) { const a = archPts(S, x, hi ? 8 : 5, 0.01); a.push([x, S.clear - 0.05]); B.add(ext(a, W - 0.34, 0, 0), C.liner); }
    if (S.flares) for (const x of [S.xf, S.xr]) for (const s of SD)
      B.add(ribbon(archPts(S, x, hi ? 10 : 6, -0.005), () => s < 0 ? [-hw - 0.035, -hw + 0.06] : [hw - 0.06, hw + 0.035], 0.075), S.flares);

    // --- doors (outer panel + inner trim) and static rear doors
    D.forEach(([f, r], di) => {
      const outer = clip(prof, r + gap, f - gap, S.sill + gap), inner = clip(S.nu ? profIn : prof, r + gap + 0.04, f - gap - 0.04, S.sill + 0.05, S.belt - 0.03);
      for (const s of SD) {
        const t = tgt(di, s), op = t ? t.op : B;
        op.add(ext(outer, 0.055, 0.02, hi ? 2 : 1), P(), M(0, 0, s * (hw - 0.0275)));
        op.add(ext(inner, 0.04, 0.012, 1), intC, M(0, 0, s * (hw - 0.075)));
        if (hi) op.add(box(f - r - 0.25, 0.04, 0.06), intL, M((f + r) / 2 - 0.02, S.belt - 0.2, s * (hw - 0.11)));   // armrest
        const by = yTop(prof, (f + r) / 2);
        op.add(box(f - r - 0.03, 0.022, 0.03), S.chromeBelt ? C.chrome : C.rubber, M((f + r) / 2, by + 0.006, s * (hw - S.gIn + 0.005)));
        const hx = di === 0 && D.length === 1 ? r + 0.22 : r + 0.18;
        op.add(rbox(0.14, 0.032, 0.025, 0.012), S.chromeBelt ? C.chrome : P(0.85), M(hx, S.belt - 0.08, s * (hw + 0.006)));
        if (S.slideDoor && di === 1 && s > 0) op.add(box(f - r, 0.025, 0.02), C.black, M((f + r) / 2, S.belt - 0.03, hw + 0.004)); // sliding door rail
      }
    });
    // dark backing behind every door cut line so the gaps read as shadow lines, not see-through slits
    for (const x of [xa].concat(D.map(d => d[1]))) for (const s of SD)
      B.add(box(0.05, S.belt - S.sill - 0.02, 0.06), C.liner, M(x, (S.belt + S.sill) / 2, s * (hw - 0.115)));
    // mirrors on the front doors
    if (S.mirror !== 'bus') for (const s of SD) {
      const t = (tgt(0, s) || { op: B }).op, mx = xa - 0.17, my = S.belt + (S.box ? 0.25 : 0.08), mz = s * (hw + (S.box ? 0.14 : 0.075)), big = S.box ? 1.6 : 1;
      t.add(rbox(0.12, 0.11 * big, 0.2, 0.04), S.box ? C.black : P(), M(mx, my, mz));
      t.add(box(0.01, 0.08 * big, 0.16), 0x6f7a85, M(mx - 0.062, my, mz));
      t.add(box(0.08, 0.035, S.box ? 0.16 : 0.09), C.black, M(mx + 0.02, my - 0.03 * big, s * (hw + 0.02)));
    }

    // --- greenhouse: windshield/roof/rear window ribbons, pillars, side windows
    const gp = fillet(S.green, fs, false), hwB = hw - S.gIn, tl = Math.tan(S.lean), base = Math.min(S.green[0][1], S.green[S.green.length - 1][1]);
    const hwAt = y => hwB - Math.max(0, y - base) * tl;
    const runs = []; let cur = null;                                           // split polyline into glass / roof runs
    for (let i = 0; i < gp.length - 1; i++) {
      const a = gp[i], b = gp[i + 1], glass = Math.abs(b[1] - a[1]) > 0.42 * Math.abs(b[0] - a[0]);
      if (!cur || cur.glass !== glass) { cur = { glass, pts: [a] }; runs.push(cur); }
      cur.pts.push(b);
    }
    const pc = S.pillarCol || P();
    for (const r of runs) {
      if (r.glass && !(S.rearPanel && runs.length > 1 && r === runs[runs.length - 1])) {
        GL.add(ribbon(r.pts, y => [-hwAt(y) + 0.05, hwAt(y) - 0.05], 0));
        for (const s of SD) B.add(ribbon(r.pts, y => s < 0 ? [-hwAt(y), -hwAt(y) + 0.075] : [hwAt(y) - 0.075, hwAt(y)], 0.035), pc);
      } else B.add(ribbon(r.pts, y => [-hwAt(y), hwAt(y)], 0.04), r.glass ? pc : S.taxi ? P() : (S.roofCol || P()));
    }
    // headliner (inside roof) so the cabin looks finished through the glass
    if (hi) { const rr = runs.find(r => !r.glass); if (rr) B.add(ribbon(rr.pts.map(p => [p[0], p[1] - 0.045]), y => [-hwAt(y) + 0.06, hwAt(y) - 0.06], 0.01), intL); }
    const Sg = gp.concat([]);                                                   // closed greenhouse outline
    for (const [x0, x1, kind, di] of S.win) {
      let poly = clip(Sg, x1, x0), band = null; if (poly.length < 3) continue;
      if (S.winTop && kind === 'g') { band = clip(poly, null, null, S.winTop); poly = clip(poly, null, null, null, S.winTop); }   // glass up to winTop, solid band above
      for (const s of SD) {
        const t = di == null ? null : tgt(di, s), piv = (z, d) => M(0, base, z).multiply(M(0, 0, 0, -s * S.lean)).multiply(M(0, -base, d));
        if (kind === 'g') { if (t && !hi) t.op.add(s < 0 ? flipW(flat(poly)) : flat(poly), 0x1c2630, piv(s * (hwB - 0.004), 0)); // low: opaque door glass (saves 2 draw calls)
          else (t ? t.gl : GL).add(flat(poly), null, piv(s * (hwB - 0.004), 0)); }
        else (t ? t.op : B).add(ext(poly, 0.03, 0.01, 1), kind === 'b' ? C.black : pc, piv(s * (hwB + 0.004), 0));
        if (band && band.length > 2) (t ? t.op : B).add(ext(band, 0.03, 0, 0), S.bandCol || pc, piv(s * (hwB + 0.004), 0));
      }
    }
    // rear window base trim and a third brake light
    const rb = S.green[S.green.length - 1], rt = gp[gp.length - 3] || rb;
    if (!S.box && !S.bed && !S.open && !S.noThird) LT.add(rbox(0.04, 0.03, 0.34, 0.01), C.tail, M(rt[0] + 0.02, rt[1] - 0.06, 0, 0, 0, 0), LID.BRAKE);
    if (S.open) { const tp = gp[gp.length - 1]; B.add(rbox(0.06, 0.04, hwAt(tp[1]) * 2, 0.015), pc, M(tp[0] - 0.005, tp[1] - 0.005, 0)); }          // windshield header of an open car

    // --- interior: seats, dash, steering column, console
    const h = S.hip, sw = S.box ? 0.5 : 0.5;
    for (const s of S.oneSeat ? [-1] : SD) seat(B, h.x, h.y, s * S.seatZ, sw, hi, intC, S.nu ? S.clear + 0.03 : null);
    if (S.rear != null && hi) {
      const rx = S.rear, bw = S.nu ? W - 0.37 : W - 0.3; B.add(rbox(0.5, 0.14, bw, 0.05, 0), intC, M(rx + 0.06, h.y - 0.08, 0));      // nu: bench stays inside the wheel houses
      B.add(rbox(0.13, 0.6, bw, 0.05, 0), intC, M(rx - 0.22, h.y + 0.22, 0, 0, 0, 0.2));
      if (h.y - S.sill > 0.02) B.add(box(0.4, h.y - S.sill, bw - 0.04), C.black, M(rx + 0.04, (h.y + S.sill) / 2 - 0.12, 0));
    }
    if (S.rows && hi) for (const rx of S.rows) {
      const yy = Math.max(h.y, S.belt + 0.08); B.add(rbox(0.5, 0.14, W - 0.3, 0.05, 0), intC, M(rx + 0.06, yy - 0.08, 0));
      B.add(rbox(0.13, 0.6, W - 0.3, 0.05, 0), intC, M(rx - 0.22, yy + 0.22, 0, 0, 0, 0.2));
    }
    if (!S.bed && !S.box && !S.open && hi) { // dark cargo floor seen through the rear side windows
      const xt = xb - 0.03, xe = Math.max(xRear(prof, S.belt - 0.05) + 0.12, S.green[S.green.length - 1][0] + 0.12); if (xt - xe > 0.2) B.add(box(xt - xe, 0.012, W - 0.2), C.floor, M((xt + xe) / 2, yTop(prof, (xt + xe) / 2) + 0.004, 0));
    }
    const dx = xa + 0.02, dy = S.belt - 0.02;                                  // dashboard profile behind the firewall
    B.add(ext([[dx + 0.02, dy - 0.32], [dx + 0.02, dy + 0.03], [dx - 0.16, dy + 0.06], [dx - 0.34, dy + 0.04], [dx - 0.42, dy - 0.1], [dx - 0.3, dy - 0.32]], W - 0.16, hi ? 0.03 : 0, 1), C.trim);
    if (hi) {
      B.add(rbox(0.16, 0.1, 0.36, 0.04), C.black, M(dx - 0.3, dy + 0.06, -S.seatZ));                           // instrument hood
      B.add(box(0.012, 0.05, 0.28), 0x5d7fa0, M(dx - 0.385, dy - 0.02, -S.seatZ, 0, 0, 0.3));                   // gauges
      B.add(box(0.012, 0.12, 0.2), 0x2c3a48, M(dx - 0.42, dy - 0.1, 0, 0, 0, 0.3));                              // centre screen
      if (!S.box) B.add(rbox(0.6, 0.18, 0.2, 0.05), C.trim, M(h.x + 0.22, h.y - 0.08, 0));                       // console
    }
    // steering wheel (own mesh, rotated by setSteer about its column = local X)
    const up = S.box || S.upright, sc = { x: h.x + (up ? 0.42 : 0.47), y: h.y + (up ? 0.34 : 0.36), z: -S.seatZ, tilt: up ? 0.55 : 0.42 };
    ST.add(new T.TorusGeometry(0.175, 0.022, hi ? 5 : 3, hi ? 16 : 8).rotateY(PI / 2), C.black);
    ST.add(cylX(0.055, 0.06, hi ? 10 : 6), C.trim);
    for (const a of [PI / 2 + 0.1, -PI / 2 - 0.1, PI]) ST.add(box(0.025, 0.16, 0.04).translate(0, 0.08, 0), C.trim, M(0, 0, 0, a, 0, 0));
    B.add(tube([sc.x + 0.02, sc.y - 0.01, sc.z], [sc.x + 0.32, sc.y - 0.16, sc.z], 0.03, 6), C.black);

    // --- front: lamps, grille, bumper lip, plate
    const F = S.head, G = S.grille, X0 = xFront(prof, F.y);
    for (const s of SD) {
      const m = face(prof, F.y, F.h, 1), z = s * F.z;
      if (F.round) {
        B.add(cylX(F.w / 2 + 0.025, 0.06, hi ? 10 : 6), C.chrome, M(m.x - 0.02, F.y, z, 0, 0, m.rz));
        LT.add(new T.SphereGeometry(F.w / 2, hi ? 10 : 6, hi ? 4 : 2, 0, PI * 2, 0, PI / 2).rotateZ(-PI / 2).scale(0.35, 1, 1), C.head, M(m.x + 0.005, F.y, z, 0, 0, m.rz), LID.HEAD);
      } else {
        B.add(rboxX(0.06, F.h + 0.035, F.w + 0.035, 0.04), C.black, M(m.x - 0.018, F.y, z, 0, 0, m.rz));
        LT.add(rboxX(0.06, F.h, F.w * 0.62, 0.035), C.head, M(m.x - 0.008, F.y, z + s * F.w * 0.18, 0, 0, m.rz), LID.HEAD);
        LT.add(rboxX(0.05, F.h * 0.5, F.w * 0.34, 0.02), C.amber, M(m.x - 0.012, F.y - F.h * 0.12, z - s * F.w * 0.32, 0, 0, m.rz));
        LT.add(box(0.03, 0.018, F.w * 0.9), C.head, M(m.x - 0.0, F.y - F.h / 2 - 0.004, z, 0, 0, m.rz), LID.HEAD);   // light strip
      }
      CONE.push([X0, F.y, z]);
    }
    const gm = face(prof, G.y, G.h, 1);
    if (!S.noGrille) B.add(rboxX(0.06, G.h, G.w, 0.04), C.black, M(gm.x - 0.015, G.y, 0, 0, 0, gm.rz));
    const nb = S.noGrille ? 0 : Math.max(2, Math.round(G.h / 0.06));
    for (let i = 0; i < nb; i++) B.add(box(0.02, 0.012, G.w - 0.06), S.bumperChrome || S.chromeBelt ? C.chrome : 0x3a3c40, M(gm.x + 0.012, G.y - G.h / 2 + (i + 0.5) * G.h / nb, 0, 0, 0, gm.rz));
    const lipY = S.clear + 0.1, lm = face(prof, lipY, 0.1, 1), bc = S.bumperCol || C.trim;
    B.add(rbox(0.14, 0.1, W - 0.12, 0.04, 0.03), bc, M(lm.x - 0.04, lipY, 0));
    B.add(rbox(0.14, 0.1, W - 0.16, 0.04, 0.03), bc, M(xRear(prof, lipY) + 0.04, lipY, 0));
    B.add(rboxX(0.04, 0.07, 0.5, 0.03), C.black, M(lm.x + 0.025, lipY + 0.02, 0));                      // lower intake
    // --- rear: tail lamps (red + reverse), plate, exhaust
    const R = S.tail;
    for (const s of SD) {
      const m = face(prof, R.y, R.h, -1), z = s * R.z;
      B.add(rboxX(0.05, R.h + 0.03, R.w + 0.03, 0.03), C.black, M(m.x + 0.015, R.y, z, 0, 0, m.rz - PI));
      LT.add(rboxX(0.05, R.h, R.w, 0.03), C.tail, M(m.x + 0.006, R.y, z, 0, 0, m.rz - PI), LID.TAIL);
      const rv = R.h > R.w ? [R.h * 0.25, R.w * 0.8, 0, -R.h * 0.3] : [R.h * 0.7, R.w * 0.22, -s * R.w * 0.32, 0];
      LT.add(box(0.03, rv[0], rv[1]), C.rev, M(m.x - 0.004, R.y + rv[3], z + rv[2], 0, 0, m.rz - PI), LID.REV);
    }
    if (!S.box && !S.noExhaust) for (const ez of S.twinExhaust ? [0.5, -0.5] : [0.5]) B.add(cylX(S.twinExhaust ? 0.045 : 0.032, 0.14, 8), C.steel, M(xRear(prof, S.clear + 0.05) - 0.02, S.clear + 0.04, ez));
    const pf = face(prof, S.plateF, 0.11, 1), pr = face(prof, S.plateR, 0.11, -1);
    const plates = [[pf.x + 0.008, S.plateF, pf.rz], [pr.x - 0.008, S.plateR, pr.rz]];

    // --- type extras
    if (S.taxi) { // roof sign: glowing box with the text on front and back
      const rr = runs.find(r => !r.glass), rx = rr ? (rr.pts[0][0] + rr.pts[rr.pts.length - 1][0]) / 2 : 0, ry = rr ? yTop([[rx - 1, 0], ...rr.pts], rx) : S.green[1][1];
      B.add(box(0.2, 0.04, 0.5), C.black, M(rx, ry + 0.02, 0));
      LT.add(rbox(0.16, 0.16, 0.62, 0.04, 0.02), C.sign, M(rx, ry + 0.12, 0), LID.SIGN);
      if (hi) for (const d of [1, -1]) DC.add(decal(0.5, 0.2, UVR.taxi), 'uv', M(rx + d * 0.083, ry + 0.12, 0, 0, d * PI / 2, 0));
    }
    if (S.rails || S.rack) {
      const rr = runs.find(r => !r.glass), x0 = rr.pts[0][0] - 0.1, x1 = rr.pts[rr.pts.length - 1][0] + 0.1, ry = Math.max(...rr.pts.map(p => p[1]));
      for (const s of SD) {
        B.add(rbox(x0 - x1, 0.035, 0.04, 0.015), S.rack ? C.black : 0x9ca1a7, M((x0 + x1) / 2, ry + 0.07, s * (hwAt(ry) - 0.1)));
        for (const x of [x0 - 0.1, x1 + 0.1]) B.add(box(0.06, 0.07, 0.04), C.black, M(x, ry + 0.035, s * (hwAt(ry) - 0.1)));
      }
      if (S.rack) for (let x = x1 + 0.3; x < x0 - 0.2; x += 0.45) B.add(box(0.04, 0.03, (hwAt(ry) - 0.1) * 2), C.black, M(x, ry + 0.09, 0));
    }
    if (S.spare) { // spare wheel on the tailgate (merged into the body)
      const sg = wheelGeo(S, hi, false), xr = xRear(prof, 0.95);
      B.add(sg, 'keep', M(xr - S.tw / 2 - 0.01, 0.98, 0, 0, PI / 2, 0));
      B.add(cylZ(S.R * 0.66, 0.02, 10), C.black, M(xr - S.tw - 0.012, 0.98, 0, 0, PI / 2, 0));
    }
    if (S.bullbar) {
      const bx = X0 + 0.1;
      for (const s of SD) { B.add(tube([bx, 0.42, s * 0.42], [bx, 0.98, s * 0.42], 0.03, 8), C.black); B.add(tube([bx, 0.98, s * 0.42], [bx - 0.12, 0.98, s * 0.42], 0.03, 6), C.black); }
      B.add(tube([bx, 0.95, -0.42], [bx, 0.95, 0.42], 0.03, 8), C.black); B.add(tube([bx, 0.6, -0.42], [bx, 0.6, 0.42], 0.03, 8), C.black);
      for (const s of SD) B.add(box(xa - xb, 0.04, 0.16), C.black, M((xa + xb) / 2, S.clear + 0.08, s * (hw + 0.05)));  // side steps
    }
    if (S.box && !S.box.kind) { // cargo box on the chassis
      const b = S.box, L = b.x0 - b.x1, H = b.y1 - b.y0, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
      B.add(rbox(L, H, b.w, 0.06, 0.05, hi ? 2 : 1), C.white, M(cx, cy, 0));
      for (const sx of [b.x0 - 0.02, b.x1 + 0.02]) for (const s of SD) B.add(box(0.06, H + 0.02, 0.06), 0xb8bcc0, M(sx, cy, s * (b.w / 2 - 0.01)));
      for (const yy of [b.y0 + 0.03, b.y1 - 0.03]) B.add(box(L + 0.02, 0.06, b.w + 0.02), 0xb8bcc0, M(cx, yy, 0));
      B.add(box(0.02, H - 0.1, 0.012), C.trim, M(b.x1 - 0.005, cy, 0));                                 // rear door split
      for (const s of SD) B.add(box(0.03, H - 0.3, 0.025), 0x9a9ea3, M(b.x1 - 0.02, cy, s * 0.4));       // lock bars
      if (hi) for (const s of SD) DC.add(decal(3.0, 0.66, UVR.movers), 'uv', M(cx + 0.1, cy + 0.25, s * (b.w / 2 + 0.006), 0, s < 0 ? PI : 0, 0));
      for (const s of SD) B.add(box(0.03, 0.4, 0.24), C.black, M(S.xr - S.R - 0.12, 0.38, s * (hw - 0.16)));  // mud flaps
      B.add(box(0.12, 0.12, W - 0.2), C.trim, M(b.x1 + 0.08, 0.5, 0));                                          // rear under-run bar
      for (const s of SD) B.add(rbox(0.5, 0.26, 0.18, 0.06), C.steel, M(0.6, 0.62, s * (hw - 0.2)));            // tank / battery box
    }
    // fleet extension: generic styling flags and per-type hooks (see styleExtras and the 'extra' functions in SPEC)
    const gpoly = gp.concat([[gp[gp.length - 1][0], 0], [gp[0][0], 0]]), roofRun = runs.find(r => !r.glass);
    const ctx = { S, hi, B, GL, LT, DC, prof, hw, W, hwAt, xa, xb, gp, X0,
      roofAt: x => yTop(gpoly, x), fx: y => xFront(prof, y), rx: y => xRear(prof, y), gfx: y => xFront(gpoly, y), grx: y => xRear(gpoly, y), top: x => yTop(prof, x),
      roofX: roofRun ? [roofRun.pts[0][0], roofRun.pts[roofRun.pts.length - 1][0]] : [0, 0], roofPts: roofRun ? roofRun.pts : null,
      door: s => (tgt(0, s) || { op: B }).op,
      strip(x0, x1, y, hh, col) { // coloured band along both sides (x0 > x1), split so that the part on an opening door moves with it
        for (const s of SD) { const dr = tgt(0, s), f = D[0][0], r = D[0][1];
          const seg = (a, b, pp) => { if (a - b > 0.02) pp.add(box(a - b, hh, 0.008), col, M((a + b) / 2, y, s * (hw + 0.001))); };
          if (!dr) seg(x0, x1, B); else { seg(x0, Math.max(x1, f + 0.004), B); seg(Math.min(x0, f - 0.014), Math.max(x1, r + 0.014), dr.op); seg(Math.min(x0, r - 0.004), x1, B); } } },
      word(r, x, y, w, hh, z) { for (const s of SD) DC.add(decal(w, hh, r), 'uv', M(x, y, s * (z == null ? hw + 0.006 : z), 0, s < 0 ? PI : 0, 0)); } };
    styleExtras(ctx); if (S.extra) S.extra(ctx);
    // plates (decals on high, boxes on low)
    if (!S.noPlates) plates.forEach(([x, y, rz], i) => {
      if (hi) { const pg = decal(0.52, 0.112, UVR.plate(0)); pg.userData.plateIdx = i; DC.add(pg, 'uv', M(x, y, 0, 0, i ? -PI / 2 : PI / 2, 0).multiply(M(0, 0, 0, 0, 0, 0))); }
      else { B.add(box(0.012, 0.11, 0.52), C.plate, M(x, y, 0, 0, 0, rz)); B.add(box(0.013, 0.1, 0.05), 0x1f4fbf, M(x, y, i ? 0.23 : -0.23, 0, 0, rz)); }
    });

    return { B, GL, LT, DC, ST, DOOR, CONE, sc, xa, hw, prof };
  }

  // ------------------------------------------------------------------ bike template
  function bikeTemplate(S, hi) {
    if (BIKE[S.bike]) return BIKE[S.bike](S, hi);                       // fleet extension styles
    const B = new Parts(), GL = new Parts(), LT = new Parts(), DC = new Parts(), ST = new Parts(), CONE = [];
    const bs = hi ? 2 : 0, fs = hi ? 3 : 1, sp = S.bike === 'sport';
    const head = [S.xf - Math.sin(S.rake) * S.fork, S.R + Math.cos(S.rake) * S.fork];   // steering head (top of fork)
    const metal = 0x3b3e43, alu = 0xa9adb2;
    const prof = (pts, d, b, col, m) => B.add(ext(fillet(pts, fs, true), d, b, bs), col, m);
    if (sp) {
      // twin-spar frame, swingarm, engine, fairing, tank, seat, tail, exhaust
      for (const s of [-1, 1]) {
        B.add(ext(fillet([[head[0] + 0.02, head[1] + 0.03, 0.03], [head[0] - 0.04, head[1] - 0.12, 0.03], [-0.1, 0.44, 0.05], [-0.2, 0.54, 0.05], [-0.12, 0.7, 0.04]], fs, true), 0.05, 0.015, 1), alu, M(0, 0, s * 0.13));
        B.add(tube([-0.16, 0.48, s * 0.11], [S.xr, S.R, s * 0.1], 0.032, 8), alu);
      }
      B.add(rbox(0.44, 0.3, 0.3, 0.06), metal, M(0.02, 0.44, 0));                                    // engine block
      B.add(rbox(0.2, 0.22, 0.32, 0.05), 0x2a2c30, M(0.14, 0.64, 0, 0, 0, -0.35));                   // cylinder head
      B.add(rbox(0.05, 0.26, 0.38, 0.02), 0x1b1c1e, M(0.3, 0.66, 0, 0, 0, -0.25));                   // radiator
      B.add(cylZ(0.1, 0.05, 12), alu, M(0.02, 0.4, 0.17));                                           // clutch cover
      prof([[0.88, 0.82, 0.03], [0.74, 0.98, 0.1], [0.52, 1.08, 0.05], [0.38, 1.02, 0.03], [0.4, 0.76, 0.04], [0.62, 0.66, 0.06]], 0.42, 0.09, P());       // upper fairing
      prof([[0.47, 0.9, 0.04], [0.33, 0.4, 0.08], [0.08, 0.27, 0.08], [-0.06, 0.34, 0.04], [0.1, 0.56, 0.1], [0.24, 0.88, 0.03]], 0.42, 0.08, P(0.95));   // lower fairing // side panels
      prof([[0.3, 0.38, 0.03], [0.06, 0.26, 0.04], [-0.06, 0.3, 0.03], [0.2, 0.44, 0.03]], 0.4, 0.03, C.black);                                         // belly pan
      prof([[0.44, 0.98, 0.05], [0.14, 1.07, 0.12], [-0.16, 0.97, 0.08], [-0.2, 0.84, 0.03], [0.38, 0.82, 0.05]], 0.4, 0.11, P(0.9));        // tank
      prof([[-0.14, 0.91, 0.04], [-0.54, 0.89, 0.05], [-0.56, 0.85, 0.02], [-0.18, 0.83, 0.02]], 0.28, 0.04, C.black);                       // seat
      prof([[-0.5, 0.88, 0.04], [-0.96, 0.95, 0.05], [-0.99, 0.91, 0.03], [-0.62, 0.76, 0.05], [-0.25, 0.7, 0.04], [-0.2, 0.84, 0.02]], 0.24, 0.07, P());  // tail
      B.add(tube([-0.62, 0.66, 0], [-0.9, 0.6, 0], 0.022, 6), C.black);                                                                         // plate hanger
      B.add(rbox(0.3, 0.06, 0.16, 0.03), C.black, M(-0.82, 0.68, 0, 0, 0, 0.15));
      B.add(tube([-0.1, 0.3, 0.12], [-0.42, 0.44, 0.18], 0.035, 8), C.steel);
      B.add(cylX(0.075, 0.4, hi ? 12 : 8, 0.06), 0x9aa0a6, M(-0.6, 0.52, 0.19, 0, 0, 0.32));                                                 // exhaust can
      B.add(cylX(0.06, 0.02, hi ? 12 : 8), 0x222326, M(-0.8, 0.585, 0.19, 0, 0, 0.32));
      GL.add(ext(fillet([[0.7, 1.0, 0.03], [0.5, 1.2, 0.04], [0.44, 1.18, 0.03], [0.52, 1.07, 0.02]], fs, true), 0.3, 0.02, 1));             // screen
      for (const s of [-1, 1]) LT.add(rboxX(0.05, 0.06, 0.1, 0.025), C.head, M(0.84, 0.86, s * 0.07, 0, s * 0.35, -0.55), LID.HEAD);
      LT.add(rboxX(0.04, 0.04, 0.14, 0.015), C.tail, M(-0.975, 0.945, 0, 0, 0, 2.7), LID.TAIL);
      for (const s of [-1, 1]) { B.add(tube([0.56, 1.02, s * 0.2], [0.54, 1.05, s * 0.29], 0.008, 4), C.black); B.add(rbox(0.06, 0.05, 0.11, 0.02), C.black, M(0.54, 1.06, s * 0.31)); }
      CONE.push([0.88, 0.86, 0]);
      for (const s of [-1, 1]) B.add(box(0.07, 0.016, 0.05), metal, M(-0.3, 0.42, s * 0.2));        // foot pegs
    } else {
      // scooter: leg shield, floorboard, rear body over the engine, seat
      prof([[0.52, 0.46, 0.04], [0.6, 0.64, 0.1], [0.53, 0.9, 0.12], [0.42, 1.02, 0.04], [0.3, 0.98, 0.04], [0.33, 0.62, 0.08], [0.36, 0.3, 0.04]], 0.44, 0.07, P());
      prof([[0.38, 0.33, 0.03], [0.36, 0.22, 0.03], [-0.16, 0.22, 0.03], [-0.18, 0.33, 0.03]], 0.38, 0.04, P(0.92));          // floor
      B.add(box(0.46, 0.012, 0.3), C.trim, M(0.1, 0.334, 0));                                                                  // floor mat
      prof([[-0.12, 0.3, 0.05], [-0.13, 0.52, 0.1], [-0.3, 0.74, 0.08], [-0.86, 0.78, 0.12], [-0.94, 0.62, 0.08], [-0.7, 0.46, 0.1], [-0.4, 0.3, 0.06]], 0.42, 0.12, P());
      prof([[-0.22, 0.81, 0.04], [-0.8, 0.85, 0.06], [-0.84, 0.77, 0.03], [-0.26, 0.73, 0.03]], 0.32, 0.06, C.black);         // seat
      B.add(rbox(0.5, 0.2, 0.12, 0.06), metal, M(S.xr + 0.2, S.R + 0.04, -0.12));                      // CVT casing
      B.add(cylX(0.045, 0.32, hi ? 10 : 6), C.steel, M(S.xr + 0.05, S.R - 0.02, 0.15));                // exhaust
      LT.add(rboxX(0.05, 0.1, 0.18, 0.04), C.head, M(0.575, 0.76, 0, 0, 0, -0.25), LID.HEAD);
      LT.add(rboxX(0.05, 0.06, 0.18, 0.02), C.tail, M(-0.93, 0.7, 0, 0, 0, PI - 0.5), LID.TAIL);
      for (const s of [-1, 1]) LT.add(box(0.05, 0.035, 0.05), C.amber, M(0.5, 0.92, s * 0.2));
      CONE.push([0.6, 0.76, 0]);
      B.add(rbox(0.16, 0.08, 0.22, 0.03), 0x262729, M(-0.9, 0.58, 0, 0, 0, 0.3));                      // rear fender
    }
    // plate (rear, square moto plate)
    const pl = sp ? [-0.94, 0.58, 0.2] : [-0.97, 0.52, 0.2];
    if (hi) DC.add(decal(0.17, 0.14, UVR.moto), 'uv', M(pl[0], pl[1], 0, 0, -PI / 2, 0).multiply(M(0, 0, 0, -0.2, 0, 0)));
    else B.add(box(0.012, 0.14, 0.17), C.plate, M(pl[0], pl[1], 0));
    // steering assembly (local frame: origin at the steering head, +Y up the steering axis)
    const fl = S.fork;
    for (const s of [-1, 1]) if (sp || s < 0) ST.add(tube([0, 0.02, s * 0.1], [0, -fl, s * 0.1], sp ? 0.028 : 0.025, 8), sp ? 0xc8a84a : 0x2a2b2e);
    if (sp) {
      ST.add(rbox(0.08, 0.04, 0.28, 0.02), alu, M(0, 0.0, 0));
      for (const s of [-1, 1]) { ST.add(tube([0, 0.0, s * 0.1], [-0.05, -0.02, s * 0.32], 0.015, 6), C.black); ST.add(tube([-0.05, -0.02, s * 0.32], [-0.06, -0.025, s * 0.38], 0.02, 6), C.black); }
      ST.add(rbox(0.36, 0.06, 0.16, 0.03), P(), M(0.04, -fl + S.R + 0.06, 0, 0, 0, -S.rake));            // fender
    } else {
      ST.add(tube([0, 0.0, 0], [0, 0.22, 0], 0.025, 6), C.black);
      ST.add(rbox(0.18, 0.1, 0.34, 0.045), P(), M(-0.02, 0.25, 0, 0, 0, -S.rake));                        // handlebar cowl
      for (const s of [-1, 1]) {
        ST.add(tube([-0.02, 0.25, s * 0.15], [-0.05, 0.25, s * 0.34], 0.016, 6), C.black);
        ST.add(tube([-0.03, 0.29, s * 0.14], [-0.04, 0.42, s * 0.22], 0.007, 4), C.black);
        ST.add(rbox(0.04, 0.06, 0.1, 0.02), C.black, M(-0.04, 0.44, s * 0.23));
      }
      ST.add(rbox(0.3, 0.05, 0.13, 0.025), P(), M(0.03, -fl + S.R + 0.05, 0, 0, 0, -S.rake));
    }
    return { B, GL, LT, DC, ST, CONE, head, prof: null };
  }

  // ------------------------------------------------------------------ fleet extension: shared helpers
  // Roof light bar: black base + two lens halves. 'rb' red/blue, 'rr' red/red (groups SA/SB), 'amber' (BEACON).
  function lightBar(c, x, y, w, kind) {
    const col = kind === 'rb' ? [0xd01c1c, 0x1c50d8] : kind === 'amber' ? [0xf09a10, 0xf09a10] : [0xd01c1c, 0xd01c1c], id = kind === 'amber' ? [LID.BEACON, LID.BEACON] : [LID.SA, LID.SB];
    c.B.add(box(0.3, 0.035, w + 0.04), C.black, M(x, y + 0.045, 0));
    for (const s of [-1, 1]) {
      c.LT.add(rbox(0.25, 0.1, w / 2 - 0.07, 0.04, 0), col[s < 0 ? 0 : 1], M(x, y + 0.11, s * (w / 4 + 0.035)), id[s < 0 ? 0 : 1]);
      c.B.add(box(0.06, 0.05, 0.05), C.black, M(x, y + 0.012, s * (w / 2 - 0.12)));
    }
    c.B.add(box(0.22, 0.09, 0.14), 0xd9dcdf, M(x, y + 0.105, 0));
  }
  function beacon(c, x, y, z, id, col) { // small round roof beacon
    c.B.add(box(0.13, 0.03, 0.13), C.black, M(x, y + 0.015, z));
    c.LT.add(new T.CylinderGeometry(0.05, 0.062, 0.1, QH ? 8 : 5), col || 0xf09a10, M(x, y + 0.08, z), id || LID.BEACON);
  }
  function steerWheel(ST, hi, r) {
    r = r || 0.175;
    ST.add(new T.TorusGeometry(r, 0.022, hi ? 5 : 3, hi ? 16 : 8).rotateY(PI / 2), C.black); ST.add(cylX(0.055, 0.06, hi ? 10 : 6), C.trim);
    for (const a of [PI / 2 + 0.1, -PI / 2 - 0.1, PI]) ST.add(box(0.025, r - 0.015, 0.04).translate(0, (r - 0.015) / 2, 0), C.trim, M(0, 0, 0, a, 0, 0));
  }
  // Styling flags shared by the car specs: spoiler, bonnet scoop, stripes, light bars, rub strip.
  function styleExtras(c) {
    const { S, B, LT, hi, hw, W } = c;
    if (S.spoiler === 'wing') {
      const x = c.rx(S.belt - 0.04) + 0.22, y = c.top(x);
      B.add(rbox(0.26, 0.035, W - 0.16, 0.014), P(), M(x - 0.03, y + 0.16, 0, 0, 0, -0.1));
      for (const s of [-1, 1]) B.add(box(0.08, 0.16, 0.035), P(0.9), M(x, y + 0.075, s * (hw - 0.36)));
    }
    if (S.spoiler === 'lip') { const x = c.rx(S.belt - 0.04) + 0.1, y = c.top(x); B.add(rbox(0.2, 0.05, W - 0.14, 0.02), P(), M(x, y + 0.012, 0, 0, 0, -0.3)); }
    if (S.spoiler === 'roof') { const x = c.roofX[1], y = c.roofAt(x + 0.03); B.add(rbox(0.28, 0.035, c.hwAt(y) * 2 - 0.02, 0.014), S.roofCol || P(), M(x - 0.09, y - 0.004, 0, 0, 0, 0.1)); }
    if (S.scoop) {
      const x = S.scoop, y = c.top(x), a = Math.atan2(c.top(x + 0.2) - c.top(x - 0.2), 0.4);
      B.add(rbox(0.56, 0.1, 0.44, 0.04), P(), M(x, y + 0.025, 0, 0, 0, a)); B.add(box(0.02, 0.05, 0.36), C.black, M(x + 0.275, y + 0.035 + a * 0.275, 0));
    }
    if (S.stripes) {
      const line = (a, b) => { const pts = [], n = Math.max(2, Math.ceil((a - b) / 0.12)); for (let i = 0; i <= n; i++) { const x = a + (b - a) * i / n; pts.push([x, c.top(x) + 0.005]); } return pts; };
      const g = S.green, list = [line(c.fx(S.head.y + 0.12) - 0.07, g[0][0] + 0.04), line(g[g.length - 1][0] - 0.04, c.rx(S.belt - 0.06) + 0.12)];
      if (c.roofPts) list.push(c.roofPts.map(p => [p[0], p[1] + 0.005]));
      for (const pts of list) for (const s of [-1, 1]) B.add(ribbon(pts, () => s < 0 ? [-0.31, -0.07] : [0.07, 0.31], 0), S.stripes);
    }
    if (S.tailBar) LT.add(box(0.03, 0.03, S.tail.z * 2 - S.tail.w), C.tail, M(c.rx(S.tail.y) - 0.004, S.tail.y, 0), LID.TAIL);
    if (S.headBar) LT.add(box(0.03, 0.022, S.head.z * 2 - S.head.w * 0.9), C.head, M(c.fx(S.head.y) + 0.002, S.head.y, 0), LID.HEAD);
    if (S.rub) c.strip(c.fx(S.rub) - 0.14, c.rx(S.rub) + 0.14, S.rub, 0.04, S.rubCol || C.black);
    if (S.antenna && hi) B.add(tube([S.antenna, c.roofAt(S.antenna) - 0.01, 0], [S.antenna - 0.22, c.roofAt(S.antenna) + 0.3, 0], 0.006, 4), C.black);
  }
  // Rear doors of a panel van / ambulance on an opaque rear panel: centre split, two dark windows, handle.
  function vanRear(c, y0, y1, win) {
    const { B, hi } = c, ym = (y0 + y1) / 2, rz = Math.atan2(c.grx(y0) - c.grx(y1), y1 - y0), hwm = c.hwAt(ym);
    B.add(box(0.012, y1 - y0, 0.016), C.black, M(c.grx(ym) - 0.006, ym, 0, 0, 0, rz));
    if (win) { const wy = (win[0] + win[1]) / 2; for (const s of [-1, 1]) B.add(box(0.012, win[1] - win[0], hwm - 0.24), 0x1c2630, M(c.grx(wy) - 0.008, wy, s * (hwm / 2 + 0.02), 0, 0, rz)); }
    if (hi) for (const s of [-1, 1]) B.add(box(0.03, 0.16, 0.03), C.black, M(c.grx(y0 + 0.25) - 0.016, y0 + 0.25, s * 0.07));
  }

  // ------------------------------------------------------------------ farm tractor (custom template, kind 'car', no doors)
  function tractorTemplate(S, hi) {
    const B = new Parts(), GL = new Parts(), LT = new Parts(), DC = new Parts(), ST = new Parts(), CONE = [];
    const bs = hi ? 2 : 0, fs = hi ? 3 : 1, hw = S.W / 2, R = S.R, Rf = S.Rf, h = S.hip, iron = 0x3b3e43, dk = 0x1f2022;
    const zt = hw - 0.035 - S.tw / 2, ztF = S.ztF, c = { B, LT };
    const pf = (pts, d, b, col, m) => B.add(ext(fillet(pts, fs, true), d, b, bs), col, m);
    // bonnet with grille and lamps, dash tower
    pf([[1.5, 0.76, 0.04], [1.54, 1.2, 0.12], [0.3, 1.3, 0.08], [0.1, 1.22, 0.05], [0.1, 0.76, 0.03]], 0.52, 0.07, P());
    B.add(rboxX(0.04, 0.34, 0.32, 0.04), C.black, M(1.528, 0.97, 0));
    if (hi) for (let i = 0; i < 4; i++) B.add(box(0.02, 0.014, 0.28), 0x5d6065, M(1.552, 0.85 + i * 0.08, 0));
    for (const s of [-1, 1]) {
      B.add(rboxX(0.07, 0.14, 0.12, 0.04), C.black, M(1.44, 1.08, s * 0.3));
      LT.add(new T.SphereGeometry(0.052, hi ? 10 : 6, hi ? 4 : 2, 0, PI * 2, 0, PI / 2).rotateZ(-PI / 2).scale(0.4, 1, 1), C.head, M(1.475, 1.08, s * 0.3), LID.HEAD); CONE.push([1.5, 1.08, s * 0.3]);
    }
    pf([[0.12, 0.8, 0.04], [0.12, 1.3, 0.06], [-0.04, 1.36, 0.05], [-0.16, 1.2, 0.05], [-0.16, 0.8, 0.03]], 0.46, 0.05, dk);
    B.add(box(0.012, 0.07, 0.22), 0x5d7fa0, M(-0.1, 1.31, 0, 0, 0, -0.9));                              // gauges
    // engine, gearbox, axles, front weights
    B.add(rbox(1.5, 0.36, 0.36, 0.06), iron, M(0.72, 0.66, 0));
    B.add(rbox(1.05, 0.46, 0.46, 0.08), iron, M(-0.52, 0.62, 0));
    B.add(cylZ(0.1, zt * 2, 8), iron, M(S.xr, R, 0));
    B.add(box(0.12, 0.1, ztF * 2), dk, M(S.xf, Rf + 0.03, 0)); B.add(rbox(0.3, 0.26, 0.24, 0.05), iron, M(S.xf, Rf + 0.2, 0));
    B.add(rbox(0.16, 0.26, 0.6, 0.04), dk, M(1.62, 0.64, 0));
    B.add(tube([1.0, 1.26, 0.19], [1.0, 2.02, 0.19], 0.03, 6), dk); B.add(tube([1.0, 1.3, 0.19], [1.0, 1.62, 0.19], 0.055, 8), 0x2c2d30);   // exhaust stack
    // rear mudguards with lamps, operator platform, steps
    const z0 = zt - S.tw / 2 - 0.12, z1 = zt + S.tw / 2 + 0.03;
    for (const s of [-1, 1]) {
      B.add(ribbon(arc(S.xr, R, R + 0.07, PI * 0.97, PI * 0.18, hi ? 8 : 4), () => s < 0 ? [-z1, -z0] : [z0, z1], 0.035), P());
      B.add(ext(arc(S.xr, R, R + 0.07, PI * 0.97, PI * 0.18, hi ? 8 : 4).concat([[S.xr + 0.3, 0.86], [S.xr - 0.45, 0.86]]), 0.03, 0, 0), P(0.9), M(0, 0, s * z0));     // inner wall
      LT.add(box(0.03, 0.1, 0.14), C.tail, M(S.xr - R - 0.075, R + 0.16, s * (zt + 0.02)), LID.TAIL);
      LT.add(box(0.03, 0.05, 0.08), C.amber, M(S.xr - R - 0.075, R + 0.28, s * (zt + 0.02)));
      B.add(box(0.3, 0.03, 0.22), dk, M(-0.05, 0.5, s * 0.42)); B.add(box(0.03, 0.34, 0.03), dk, M(-0.05, 0.66, s * 0.5));
    }
    B.add(box(0.95, 0.04, z0 * 2), dk, M(-0.52, 0.86, 0));
    // seat, roll bar with a beacon, hitch
    B.add(rbox(0.44, 0.1, 0.46, 0.04, 0), C.black, M(h.x + 0.03, h.y - 0.07, 0)); B.add(rbox(0.1, 0.38, 0.44, 0.04, 0), C.black, M(h.x - 0.21, h.y + 0.14, 0, 0, 0, 0.14));
    B.add(box(0.2, h.y - 0.98, 0.2), dk, M(h.x, (h.y + 0.74) / 2, 0));
    for (const s of [-1, 1]) B.add(tube([-1.2, 0.84, s * 0.4], [-1.24, 2.3, s * 0.4], 0.035, 6), C.black);
    B.add(tube([-1.24, 2.3, -0.42], [-1.24, 2.3, 0.42], 0.035, 6), C.black);
    beacon(c, -1.24, 2.33, -0.3);
    for (const s of [-1, 1]) B.add(tube([-1.15, 0.52, s * 0.3], [-1.62, 0.4, s * 0.38], 0.028, 6), iron);
    B.add(tube([-1.05, 0.86, 0], [-1.6, 0.62, 0], 0.024, 6), iron); B.add(box(0.5, 0.05, 0.1), dk, M(-1.36, 0.36, 0));
    if (hi) DC.add(decal(0.4, 0.086, UVR.plate(0)), 'uv', M(-1.29, 1.06, 0, 0, -PI / 2, 0)); else B.add(box(0.012, 0.086, 0.4), C.plate, M(-1.29, 1.06, 0));
    B.add(box(0.02, 0.11, 0.44), dk, M(-1.275, 1.06, 0));
    // steering wheel on an upright column
    const sc = { x: h.x + 0.52, y: h.y + 0.36, z: 0, tilt: 0.95 };
    steerWheel(ST, hi, 0.19);
    B.add(tube([sc.x, sc.y, 0], [sc.x + 0.16, sc.y - 0.22, 0], 0.028, 6), C.black);
    return { B, GL, LT, DC, ST, DOOR: [], CONE, sc, xa: 0, hw, prof: null };
  }
  function tractorFar(F, S) {
    const zt = S.W / 2 - 0.035 - S.tw / 2;
    for (const s of [-1, 1]) { F.add(cylZ(S.R, S.tw, 10), C.tyre, M(S.xr, S.R, s * zt)); F.add(cylZ(S.Rf, S.twF, 8), C.tyre, M(S.xf, S.Rf, s * S.ztF)); F.add(box(0.9, 0.06, S.tw + 0.1), P(), M(S.xr, S.R * 2 + 0.08, s * zt)); F.add(box(0.07, 1.46, 0.07), C.black, M(-1.22, 1.57, s * 0.4)); }
    F.add(box(1.42, 0.5, 0.52), P(), M(0.8, 1.02, 0)); F.add(box(2.6, 0.4, 0.4), 0x3b3e43, M(0.2, 0.64, 0));
    F.add(box(0.5, 0.5, 0.46), C.black, M(S.hip.x - 0.05, S.hip.y + 0.1, 0)); F.add(box(0.07, 0.07, 0.86), C.black, M(-1.24, 2.3, 0));
    F.add(box(0.04, 0.1, 0.5), C.head, M(1.52, 1.08, 0)); F.add(box(0.04, 0.1, S.W - 0.2), C.tail, M(S.xr - S.R - 0.08, S.R + 0.16, 0));
  }

  // ------------------------------------------------------------------ golf cart (custom template, kind 'car', open sides, no doors)
  function golfTemplate(S, hi) {
    const B = new Parts(), GL = new Parts(), LT = new Parts(), DC = new Parts(), ST = new Parts(), CONE = [];
    const bs = hi ? 2 : 0, fs = hi ? 3 : 1, W = S.W, hw = W / 2, h = S.hip, dk = 0x1f2022, cream = 0xe6dcc6, roofC = 0xf2f2ef;
    const pf = (pts, d, b, col, m) => B.add(ext(fillet(pts, fs, true), d, b, bs), col, m), an = hi ? 8 : 4;
    // front cowl, floor, seat base + rear body (wheel arches cut into the profiles), wheel-house liners
    pf([[1.2, 0.3, 0.05], [1.27, 0.5, 0.12], [1.1, 0.76, 0.16], [0.58, 0.8, 0.05], [0.53, 0.25, 0]].concat(archPts(S, S.xf, an).map(p => [p[0], p[1], 0])), W, 0.08, P());
    B.add(box(0.74, 0.07, W - 0.04), dk, M(0.2, 0.285, 0)); B.add(box(0.66, 0.012, W - 0.2), 0x2c2d30, M(0.2, 0.326, 0));
    pf([[-0.14, 0.25, 0.03], [-0.14, 0.62, 0.06], [-0.74, 0.64, 0.04], [-0.8, 0.74, 0.05], [-1.2, 0.7, 0.1], [-1.27, 0.34, 0.08], [-1.2, 0.25, 0.03]].concat(archPts(S, S.xr, an).map(p => [p[0], p[1], 0])), W, 0.07, P());
    for (const x of [S.xf, S.xr]) { const a = archPts(S, x, an, 0.01); a.push([x, S.clear - 0.04]); B.add(ext(a, W - 0.34, 0, 0), C.liner); }
    B.add(box(0.36, 0.02, W - 0.24), dk, M(-1.0, 0.725, 0));                                         // bag well
    // bench, hip rails, bag hoop
    B.add(rbox(0.5, 0.11, W - 0.14, 0.045, 0), cream, M(h.x + 0.02, h.y - 0.07, 0)); B.add(rbox(0.11, 0.4, W - 0.14, 0.045, 0), cream, M(h.x - 0.3, h.y + 0.2, 0, 0, 0, 0.16));
    for (const s of [-1, 1]) {
      B.add(tube([h.x - 0.2, 0.64, s * (hw - 0.04)], [h.x - 0.16, 0.9, s * (hw - 0.04)], 0.014, 5), C.black); B.add(tube([h.x - 0.16, 0.9, s * (hw - 0.04)], [h.x + 0.14, 0.86, s * (hw - 0.04)], 0.014, 5), C.black);
      // roof posts
      B.add(tube([0.67, 0.78, s * (hw - 0.05)], [0.53, 1.82, s * (hw - 0.05)], 0.02, 6), C.black); B.add(tube([-0.88, 0.72, s * (hw - 0.05)], [-0.92, 1.82, s * (hw - 0.05)], 0.02, 6), C.black);
      LT.add(rboxX(0.05, 0.075, 0.15, 0.03), C.head, M(1.255, 0.56, s * 0.36, 0, 0, 0.25), LID.HEAD); CONE.push([1.27, 0.56, s * 0.36]);
      LT.add(box(0.03, 0.07, 0.1), C.tail, M(-1.262, 0.56, s * 0.42), LID.TAIL);
    }
    B.add(rbox(1.96, 0.05, W + 0.06, 0.02, 0.02), roofC, M(-0.14, 1.845, 0));
    GL.add(ribbon([[0.675, 0.82], [0.535, 1.8]], () => [-hw + 0.07, hw - 0.07], 0));
    B.add(rbox(0.07, 0.09, W - 0.1, 0.03), C.black, M(1.275, 0.33, 0)); B.add(rbox(0.07, 0.09, W - 0.1, 0.03), C.black, M(-1.28, 0.33, 0));
    // dash and steering wheel
    B.add(rbox(0.18, 0.16, W - 0.16, 0.04), dk, M(0.52, 0.8, 0));
    const sc = { x: h.x + 0.52, y: h.y + 0.32, z: -S.seatZ, tilt: 0.72 };
    steerWheel(ST, hi, 0.16); B.add(tube([sc.x, sc.y, sc.z], [sc.x + 0.3, sc.y - 0.24, sc.z], 0.024, 6), C.black);
    return { B, GL, LT, DC, ST, DOOR: [], CONE, sc, xa: 0, hw, prof: null };
  }
  function golfFar(F, S) {
    const W = S.W;
    for (const x of [S.xf, S.xr]) F.add(cylZ(S.R, W - 0.06, 8), C.tyre, M(x, S.R, 0));
    F.add(box(0.72, 0.52, W), P(), M(0.9, 0.52, 0)); F.add(box(1.12, 0.44, W), P(), M(-0.7, 0.47, 0)); F.add(box(0.74, 0.08, W), 0x1f2022, M(0.2, 0.29, 0));
    F.add(box(0.6, 0.46, W - 0.14), 0xe6dcc6, M(S.hip.x - 0.1, S.hip.y + 0.1, 0)); F.add(box(1.96, 0.05, W + 0.06), 0xf2f2ef, M(-0.14, 1.845, 0));
    for (const s of [-1, 1]) for (const x of [0.6, -0.9]) F.add(box(0.05, 1.06, 0.05), C.black, M(x, 1.3, s * (W / 2 - 0.05)));
    F.add(box(0.04, 0.08, W - 0.3), C.head, M(1.27, 0.56, 0)); F.add(box(0.04, 0.08, W - 0.2), C.tail, M(-1.27, 0.56, 0));
  }
  // ------------------------------------------------------------------ fleet extension: more two-wheelers and the quad
  // Each style returns the same parts as bikeTemplate. k.tb = frame tube in body coordinates, k.st = tube given in body
  // coordinates but added to the steering assembly (frame: origin at the steering head, +Y up the steering axis).
  function mk(S, hi) {
    const k = { B: new Parts(), GL: new Parts(), LT: new Parts(), DC: new Parts(), ST: new Parts(), CONE: [], prof: null,
      head: [S.xf - Math.sin(S.rake) * S.fork, S.R + Math.cos(S.rake) * S.fork] };
    const cr = Math.cos(S.rake), sr = Math.sin(S.rake), n = hi ? 8 : 5;
    k.loc = (x, y) => { const dx = x - k.head[0], dy = y - k.head[1]; return [cr * dx + sr * dy, -sr * dx + cr * dy]; };
    k.pf = (pts, d, b, col, m) => k.B.add(ext(fillet(pts, hi ? 3 : 1, true), d, b, hi ? 2 : 0), col, m);
    k.tb = (a, b, r, col, seg) => k.B.add(tube(a, b, r, seg || n), col);
    k.st = (a, b, r, col, seg) => k.ST.add(tube([...k.loc(a[0], a[1]), a[2]], [...k.loc(b[0], b[1]), b[2]], r, seg || n), col);
    k.sm = (x, y, z, rz) => { const l = k.loc(x, y); return M(l[0], l[1], z || 0, 0, 0, (rz || 0) - S.rake); };      // level placement in the steering frame
    k.up = d => [k.head[0] - sr * d, k.head[1] + cr * d];                                                          // point on the steering axis
    k.plate = (x, y) => { k.B.add(box(0.014, 0.16, 0.19), C.black, M(x + 0.008, y, 0)); if (hi) k.DC.add(decal(0.17, 0.14, UVR.moto), 'uv', M(x, y, 0, 0, -PI / 2, 0)); else k.B.add(box(0.012, 0.14, 0.17), C.plate, M(x, y, 0)); };
    return k;
  }
  const BIKE = {
    bicycle(S, hi) {
      const k = mk(S, hi), { B, LT, ST } = k, hd = k.head, bb = [-0.03, 0.28], ax = [S.xr, S.R], sc = [-0.21, 0.83], ht = k.up(0.15);
      k.tb([sc[0] + 0.02, sc[1] - 0.02, 0], [ht[0] - 0.01, ht[1] - 0.03, 0], 0.017, P());                     // top tube
      k.tb([bb[0], bb[1], 0], [hd[0] - 0.005, hd[1] + 0.02, 0], 0.021, P());                                   // down tube
      k.tb([bb[0], bb[1], 0], [sc[0] - 0.012, sc[1] + 0.05, 0], 0.018, P());                                   // seat tube
      k.tb([hd[0], hd[1] - 0.015, 0], [ht[0], ht[1], 0], 0.025, P());                                          // head tube
      for (const s of [-1, 1]) { k.tb([bb[0], bb[1], s * 0.03], [ax[0], ax[1], s * 0.058], 0.011, P(), 5); k.tb([sc[0], sc[1] - 0.03, s * 0.02], [ax[0], ax[1], s * 0.058], 0.01, P(), 5); }
      k.tb([sc[0] - 0.012, sc[1] + 0.05, 0], [sc[0] - 0.036, sc[1] + 0.125, 0], 0.012, C.steel, 5);            // seat post
      k.pf([[-0.09, 0.965, 0.02], [-0.37, 0.985, 0.03], [-0.385, 0.955, 0.02], [-0.11, 0.94, 0.015]], 0.13, 0.035, C.black);
      B.add(cylZ(0.09, 0.006, hi ? 14 : 8), C.steel, M(bb[0], bb[1], 0.052)); B.add(cylZ(0.042, 0.022, 8), C.steel, M(ax[0], ax[1], 0.042));
      k.tb([bb[0], bb[1], -0.08], [bb[0], bb[1], 0.08], 0.018, C.steel, 6);
      for (const s of [-1, 1]) { const e = [bb[0] + s * 0.125, bb[1] - s * 0.11]; k.tb([bb[0], bb[1], s * 0.075], [e[0], e[1], s * 0.075], 0.011, C.steel, 5); B.add(box(0.09, 0.02, 0.08), C.black, M(e[0], e[1], s * 0.125)); }
      if (hi) {
        k.tb([bb[0], bb[1] + 0.088, 0.052], [ax[0], ax[1] + 0.04, 0.045], 0.005, C.black, 4); k.tb([bb[0], bb[1] - 0.088, 0.052], [ax[0] + 0.02, ax[1] - 0.075, 0.045], 0.005, C.black, 4);
        B.add(box(0.03, 0.1, 0.02), C.black, M(ax[0] + 0.02, ax[1] - 0.06, 0.05));                              // derailleur
        B.add(cylX(0.034, 0.18, 8), 0xe9e9e4, M(0.155, 0.545, 0, 0, 0, 0.81));                                  // bottle
      }
      LT.add(rboxX(0.04, 0.045, 0.045, 0.015), C.head, M(ht[0] + 0.045, ht[1] - 0.02, 0), LID.HEAD); k.CONE.push([ht[0] + 0.06, ht[1] - 0.02, 0]);
      LT.add(box(0.02, 0.04, 0.035), C.tail, M(sc[0] - 0.045, sc[1] + 0.07, 0), LID.TAIL);
      // fork, stem and drop bar
      for (const s of [-1, 1]) k.st([hd[0], hd[1], s * 0.05], [S.xf, S.R, s * 0.05], 0.012, P(), 5);
      ST.add(box(0.04, 0.03, 0.12), P(), M(0, -0.005, 0));
      const s0 = k.up(0.2), bc = [s0[0] + 0.1, s0[1] + 0.015];
      k.st([ht[0], ht[1], 0], [s0[0], s0[1], 0], 0.015, C.black, 5); k.st([s0[0], s0[1], 0], [bc[0], bc[1], 0], 0.014, C.black, 5);
      k.st([bc[0], bc[1], -0.2], [bc[0], bc[1], 0.2], 0.012, C.black, 6);
      for (const s of [-1, 1]) {
        k.st([bc[0], bc[1], s * 0.2], [bc[0] + 0.085, bc[1] - 0.01, s * 0.2], 0.012, C.black, 5); k.st([bc[0] + 0.085, bc[1] - 0.01, s * 0.2], [bc[0] + 0.095, bc[1] - 0.1, s * 0.2], 0.012, C.black, 5);
        k.st([bc[0] + 0.095, bc[1] - 0.1, s * 0.2], [bc[0] + 0.02, bc[1] - 0.135, s * 0.2], 0.012, C.black, 5);
        ST.add(box(0.03, 0.07, 0.028), 0x3a3b40, k.sm(bc[0] + 0.1, bc[1] + 0.02, s * 0.2, 0.3));
      }
      return k;
    },
    ebike(S, hi) {
      const k = mk(S, hi), { B, LT, ST } = k, hd = k.head, ax = [S.xr, S.R], bb = [-0.02, 0.3], blk = 0x1b1c1e;
      k.pf([[hd[0] + 0.03, hd[1] + 0.1, 0.03], [hd[0] + 0.045, hd[1] - 0.06, 0.03], [0.08, 0.26, 0.05], [-0.1, 0.24, 0.04], [-0.12, 0.36, 0.04], [hd[0] - 0.07, hd[1] + 0.08, 0.04]], 0.085, 0.025, P());   // main beam
      k.pf([[0.31, 0.775, 0.02], [0.04, 0.47, 0.02], [-0.03, 0.53, 0.02], [0.24, 0.835, 0.02]], 0.1, 0.02, blk);     // battery on the beam
      k.tb([-0.08, 0.34, 0], [-0.27, 0.81, 0], 0.028, P());                                                          // seat mast
      for (const s of [-1, 1]) {
        k.tb([-0.06, 0.3, s * 0.06], [ax[0], ax[1], s * 0.09], 0.016, P(), 5); k.tb([-0.24, 0.72, s * 0.04], [ax[0], ax[1], s * 0.09], 0.014, P(), 5);
        k.tb([-0.9, 0.775, s * 0.07], [ax[0], ax[1], s * 0.095], 0.009, blk, 4); k.tb([-0.5, 0.775, s * 0.07], [-0.92, 0.775, s * 0.07], 0.011, blk, 5);      // rack
        const e = [bb[0] + s * 0.11, bb[1] - s * 0.09]; k.tb([bb[0], bb[1], s * 0.08], [e[0], e[1], s * 0.08], 0.011, C.steel, 5); B.add(box(0.09, 0.02, 0.08), C.black, M(e[0], e[1], s * 0.13));
      }
      B.add(box(0.42, 0.018, 0.16), blk, M(-0.71, 0.79, 0));                                                        // rack deck
      if (hi) B.add(rbox(0.36, 0.05, 0.15, 0.02), 0x2c2d30, M(-0.72, 0.825, 0));                                    // passenger pad
      k.pf([[-0.08, 0.875, 0.03], [-0.5, 0.885, 0.04], [-0.52, 0.8, 0.03], [-0.1, 0.79, 0.03]], 0.2, 0.045, C.black); // saddle bench
      B.add(ribbon(arc(ax[0], ax[1], S.R + 0.035, PI * 0.12, PI * 0.97, hi ? 8 : 4), () => [-0.07, 0.07], 0.012), blk);   // rear mudguard
      B.add(cylZ(0.09, 0.11, hi ? 12 : 8), 0x2a2b2e, M(ax[0], ax[1], 0));                                           // hub motor
      B.add(cylZ(0.075, 0.006, hi ? 12 : 8), C.steel, M(bb[0], bb[1], 0.055)); k.tb([bb[0], bb[1], -0.085], [bb[0], bb[1], 0.085], 0.02, C.steel, 6);
      B.add(tube([-0.3, 0.3, -0.07], [-0.42, 0.04, -0.16], 0.01, 4), blk);                                           // kickstand
      B.add(cylX(0.055, 0.07, hi ? 10 : 6), blk, M(hd[0] + 0.09, hd[1] + 0.02, 0));
      LT.add(new T.SphereGeometry(0.048, hi ? 10 : 6, hi ? 4 : 2, 0, PI * 2, 0, PI / 2).rotateZ(-PI / 2).scale(0.4, 1, 1), C.head, M(hd[0] + 0.125, hd[1] + 0.02, 0), LID.HEAD); k.CONE.push([hd[0] + 0.14, hd[1] + 0.02, 0]);
      LT.add(box(0.025, 0.04, 0.1), C.tail, M(-0.935, 0.775, 0), LID.TAIL);
      // fat fork, riser bar, front mudguard
      for (const s of [-1, 1]) { k.st([hd[0], hd[1], s * 0.078], [S.xf, S.R, s * 0.078], 0.024, 0x2a2b2e); const g = k.loc(S.xf, S.R); ST.add(tube([g[0], g[1] + 0.2, s * 0.078], [g[0], g[1], s * 0.078], 0.03, hi ? 8 : 5), P(0.9)); }
      ST.add(box(0.06, 0.035, 0.2), blk, M(0, 0, 0));
      const t0 = k.up(0.27); k.st([hd[0], hd[1], 0], [t0[0], t0[1], 0], 0.018, blk, 6);
      for (const s of [-1, 1]) { k.st([t0[0], t0[1], 0], [t0[0] - 0.05, t0[1] + 0.05, s * 0.3], 0.013, blk, 5); k.st([t0[0] - 0.05, t0[1] + 0.05, s * 0.24], [t0[0] - 0.055, t0[1] + 0.052, s * 0.33], 0.019, C.black, 6); }
      ST.add(box(0.03, 0.05, 0.08), 0x2c3a48, k.sm(t0[0] - 0.01, t0[1] + 0.05, 0, 0.5));
      ST.add(rbox(0.36, 0.02, 0.12, 0.01), blk, k.sm(S.xf - 0.03, S.R * 2 + 0.045, 0, 0.1));
      return k;
    },
    moped(S, hi) {
      const k = mk(S, hi), { B, GL, LT, DC, ST } = k, metal = 0x3b3e43, fl = S.fork;
      k.pf([[0.5, 0.42, 0.04], [0.6, 0.7, 0.08], [0.56, 0.98, 0.06], [0.44, 1.04, 0.04], [0.34, 0.98, 0.04], [0.36, 0.6, 0.06], [0.38, 0.3, 0.04]], 0.5, 0.06, P());            // leg shield
      k.pf([[0.4, 0.34, 0.03], [0.38, 0.22, 0.03], [-0.2, 0.22, 0.03], [-0.22, 0.34, 0.03]], 0.42, 0.04, P(0.92)); B.add(box(0.5, 0.012, 0.34), C.trim, M(0.1, 0.345, 0));
      k.pf([[-0.14, 0.3, 0.05], [-0.14, 0.62, 0.06], [-0.26, 0.72, 0.06], [-0.92, 0.7, 0.08], [-0.98, 0.56, 0.06], [-0.74, 0.42, 0.08], [-0.42, 0.3, 0.06]], 0.44, 0.08, P());  // boxy rear body
      k.pf([[-0.16, 0.8, 0.04], [-0.62, 0.82, 0.05], [-0.66, 0.74, 0.03], [-0.2, 0.72, 0.03]], 0.36, 0.05, C.black);
      for (const s of [-1, 1]) { k.tb([-0.6, 0.72, s * 0.16], [-1.1, 0.8, s * 0.16], 0.014, C.black, 5); LT.add(box(0.05, 0.035, 0.05), C.amber, M(0.5, 0.9, s * 0.25)); }
      B.add(box(0.44, 0.02, 0.4), C.black, M(-0.9, 0.81, 0));
      B.add(rbox(0.46, 0.4, 0.46, 0.05, 0.03), 0xf2f2ef, M(-0.9, 1.02, 0)); B.add(rbox(0.49, 0.07, 0.49, 0.03, 0.02), 0xc8281e, M(-0.9, 1.245, 0));          // delivery box + lid
      for (const s of [-1, 1]) DC.add(decal(0.4, 0.075, UVR.deliver), 'uv', M(-0.9, 1.03, s * 0.235, 0, s < 0 ? PI : 0, 0));
      DC.add(decal(0.4, 0.075, UVR.deliver), 'uv', M(-1.135, 1.03, 0, 0, -PI / 2, 0));
      GL.add(ext(fillet([[0.53, 1.0, 0.02], [0.43, 1.4, 0.04], [0.39, 1.39, 0.02], [0.45, 1.0, 0.02]], hi ? 3 : 1, true), 0.42, 0.02, 1));                   // windscreen
      B.add(rbox(0.5, 0.2, 0.13, 0.06), metal, M(S.xr + 0.2, S.R + 0.04, -0.13)); B.add(cylX(0.045, 0.34, hi ? 10 : 6), C.steel, M(S.xr + 0.05, S.R - 0.02, 0.16));
      LT.add(rboxX(0.05, 0.12, 0.2, 0.04), C.head, M(0.585, 0.72, 0, 0, 0, -0.2), LID.HEAD); k.CONE.push([0.6, 0.72, 0]);
      LT.add(rboxX(0.05, 0.07, 0.2, 0.02), C.tail, M(-0.965, 0.62, 0, 0, 0, PI - 0.3), LID.TAIL);
      B.add(rbox(0.16, 0.08, 0.22, 0.03), 0x262729, M(-0.92, 0.5, 0, 0, 0, 0.3));
      k.plate(-1.0, 0.44);
      for (const s of [-1, 1]) ST.add(tube([0, 0.02, s * 0.09], [0, -fl, s * 0.09], 0.024, hi ? 8 : 5), 0x2a2b2e);
      ST.add(tube([0, 0, 0], [0, 0.24, 0], 0.025, 6), C.black);
      ST.add(rbox(0.2, 0.12, 0.4, 0.04), P(), M(-0.02, 0.28, 0, 0, 0, -S.rake));
      for (const s of [-1, 1]) {
        ST.add(tube([-0.02, 0.28, s * 0.18], [-0.05, 0.28, s * 0.36], 0.016, 6), C.black);
        ST.add(tube([-0.03, 0.32, s * 0.16], [-0.04, 0.46, s * 0.25], 0.007, 4), C.black); ST.add(rbox(0.04, 0.07, 0.11, 0.02), C.black, M(-0.04, 0.48, s * 0.26));
      }
      ST.add(rbox(0.32, 0.05, 0.15, 0.025), P(), M(0.03, -fl + S.R + 0.05, 0, 0, 0, -S.rake));
      return k;
    },
    chopper(S, hi) {
      const k = mk(S, hi), { B, LT, ST } = k, hd = k.head, ax = [S.xr, S.R * 0.94], ch = C.chrome, blk = 0x18191b, iron = 0x3b3e43;
      // cradle frame
      for (const s of [-1, 1]) {
        k.tb([hd[0] - 0.02, hd[1] - 0.12, s * 0.03], [0.27, 0.3, s * 0.1], 0.02, blk); k.tb([0.27, 0.3, s * 0.1], [-0.36, 0.27, s * 0.1], 0.02, blk);
        k.tb([-0.36, 0.27, s * 0.1], [ax[0], ax[1], s * 0.13], 0.02, blk); k.tb([-0.42, 0.64, s * 0.08], [ax[0], ax[1], s * 0.13], 0.018, blk);
        B.add(box(0.11, 0.02, 0.1), iron, M(0.44, 0.3, s * 0.25)); k.tb([0.27, 0.3, s * 0.1], [0.44, 0.3, s * 0.2], 0.012, blk, 5);                // forward pegs
        k.tb([-0.86, 0.62, s * 0.12], [-1.05, 1.1, s * 0.12], 0.012, ch, 5);                                                                           // sissy bar
      }
      k.tb([hd[0] - 0.02, hd[1] - 0.02, 0], [-0.3, 0.74, 0], 0.025, blk); k.tb([-0.3, 0.74, 0], [-0.42, 0.62, 0], 0.025, blk);
      k.tb([-1.05, 1.1, -0.12], [-1.05, 1.1, 0.12], 0.012, ch, 5); B.add(rbox(0.05, 0.18, 0.2, 0.02), C.black, M(-0.97, 0.94, 0, 0, 0, 0.38));
      // V-twin
      B.add(cylZ(0.17, 0.3, hi ? 12 : 8), iron, M(0.0, 0.42, 0)); B.add(rbox(0.36, 0.2, 0.26, 0.05), iron, M(-0.27, 0.4, 0));
      for (const a of [0.42, -0.42]) {
        const sx = Math.sin(a), cy = Math.cos(a);
        B.add(rbox(0.15, 0.28, 0.2, 0.03), 0x2a2c30, M(sx * 0.27, 0.42 + cy * 0.27, 0, 0, 0, -a)); B.add(rbox(0.17, 0.06, 0.22, 0.025), ch, M(sx * 0.43, 0.42 + cy * 0.43, 0, 0, 0, -a));
        if (hi) for (const d of [0.2, 0.27, 0.34]) B.add(box(0.165, 0.012, 0.215), 0x8d9297, M(sx * d, 0.42 + cy * d, 0, 0, 0, -a));                  // cooling fins
      }
      B.add(cylZ(0.085, 0.05, hi ? 12 : 8), ch, M(0.0, 0.72, 0.14)); B.add(cylZ(0.13, 0.04, hi ? 12 : 8), ch, M(-0.02, 0.42, -0.17)); B.add(rbox(0.3, 0.14, 0.04, 0.05), ch, M(-0.22, 0.41, -0.17));
      // tank, seat, rear fender
      k.pf([[0.3, 0.97, 0.05], [0.1, 1.03, 0.1], [-0.2, 0.92, 0.08], [-0.26, 0.82, 0.04], [0.26, 0.84, 0.05]], 0.3, 0.12, P());
      k.pf([[-0.22, 0.78, 0.03], [-0.52, 0.69, 0.05], [-0.76, 0.76, 0.04], [-0.78, 0.7, 0.03], [-0.52, 0.62, 0.04], [-0.24, 0.7, 0.03]], 0.3, 0.05, C.black);
      B.add(ribbon(arc(ax[0], ax[1], ax[1] + 0.05, PI * 0.28, PI * 1.02, hi ? 8 : 4), () => [-0.14, 0.14], 0.02), P());
      // twin exhausts on the right
      k.tb([0.14, 0.56, 0.14], [0.2, 0.3, 0.2], 0.03, ch); k.tb([0.2, 0.3, 0.2], [-1.0, 0.3, 0.23], 0.036, ch);
      k.tb([-0.1, 0.56, 0.14], [-0.22, 0.43, 0.22], 0.03, ch); k.tb([-0.22, 0.43, 0.22], [-1.0, 0.45, 0.24], 0.036, ch);
      // lamps, plate
      B.add(cylX(0.085, 0.13, hi ? 10 : 6), ch, M(hd[0] + 0.13, hd[1] - 0.1, 0));
      LT.add(new T.SphereGeometry(0.075, hi ? 10 : 6, hi ? 4 : 2, 0, PI * 2, 0, PI / 2).rotateZ(-PI / 2).scale(0.4, 1, 1), C.head, M(hd[0] + 0.195, hd[1] - 0.1, 0), LID.HEAD); k.CONE.push([hd[0] + 0.21, hd[1] - 0.1, 0]);
      LT.add(rboxX(0.04, 0.05, 0.1, 0.02), C.tail, M(ax[0] - ax[1] - 0.06, ax[1] + 0.04, 0, 0, 0, PI), LID.TAIL);
      for (const s of [-1, 1]) LT.add(box(0.04, 0.035, 0.04), C.amber, M(ax[0] - ax[1] - 0.03, ax[1] + 0.12, s * 0.17));
      k.plate(ax[0] - ax[1] - 0.075, ax[1] - 0.1);
      // long chrome fork, pull-back bars, front fender
      for (const s of [-1, 1]) {
        k.st([hd[0], hd[1], s * 0.11], [S.xf, S.R, s * 0.11], 0.024, ch);
        ST.add(tube([0, 0, s * 0.08], [-0.02, 0.2, s * 0.14], 0.014, 6), ch); ST.add(tube([-0.02, 0.2, s * 0.14], [-0.2, 0.26, s * 0.36], 0.014, 6), ch);
        ST.add(tube([-0.19, 0.257, s * 0.3], [-0.23, 0.27, s * 0.42], 0.02, 6), C.black);
        if (hi) { ST.add(tube([-0.1, 0.23, s * 0.24], [-0.12, 0.36, s * 0.3], 0.006, 4), ch); ST.add(rbox(0.03, 0.06, 0.1, 0.02), ch, M(-0.12, 0.38, s * 0.31)); }
      }
      ST.add(rbox(0.09, 0.03, 0.3, 0.012), ch, M(0, 0, 0)); ST.add(rbox(0.09, 0.03, 0.3, 0.012), ch, M(0, -0.17, 0));
      ST.add(rbox(0.34, 0.025, 0.13, 0.012), P(), k.sm(S.xf - 0.04, S.R * 2 + 0.03, 0, 0.12));
      return k;
    },
    dirtbike(S, hi) {
      const k = mk(S, hi), { B, LT, ST } = k, hd = k.head, ax = [S.xr, S.R * 0.92], blk = 0x18191b, alu = 0xa9adb2, iron = 0x3b3e43, wh = 0xf2f2ef;
      k.tb([hd[0] - 0.03, hd[1] - 0.06, 0], [-0.12, 0.9, 0], 0.026, blk);
      for (const s of [-1, 1]) {
        k.tb([hd[0] - 0.01, hd[1] - 0.16, s * 0.03], [0.22, 0.38, s * 0.09], 0.018, blk, 5); k.tb([0.22, 0.38, s * 0.09], [-0.16, 0.34, s * 0.09], 0.018, blk, 5); k.tb([-0.16, 0.34, s * 0.09], [-0.2, 0.64, s * 0.09], 0.018, blk, 5);
        k.tb([-0.14, 0.88, s * 0.08], [-0.78, 0.93, s * 0.08], 0.014, blk, 5); k.tb([-0.2, 0.6, s * 0.08], [-0.7, 0.9, s * 0.08], 0.012, blk, 5);
        k.tb([-0.18, 0.46, s * 0.1], [ax[0], ax[1], s * 0.1], 0.026, alu);
        B.add(box(0.08, 0.016, 0.08), iron, M(-0.12, 0.36, s * 0.17));
        B.add(ext(fillet([[-0.26, 0.86, 0.03], [-0.62, 0.86, 0.04], [-0.56, 0.64, 0.05], [-0.3, 0.68, 0.04]], hi ? 3 : 1, true), 0.02, 0.006, 1), wh, M(0, 0, s * 0.13));   // side number plates
      }
      B.add(rbox(0.34, 0.26, 0.24, 0.05), iron, M(0.02, 0.48, 0)); B.add(rbox(0.16, 0.26, 0.18, 0.03), 0x2a2c30, M(0.1, 0.72, 0, 0, 0, -0.2)); B.add(cylZ(0.09, 0.04, hi ? 10 : 6), alu, M(0.0, 0.46, 0.13));
      k.pf([[0.28, 0.42, 0.02], [0.2, 0.3, 0.03], [-0.14, 0.28, 0.02], [-0.15, 0.31, 0.01], [0.18, 0.34, 0.02]], 0.2, 0.02, alu);                    // skid plate
      k.tb([-0.2, 0.84, 0], [-0.28, 0.5, 0], 0.035, 0xe8c547);                                                                                     // shock spring
      k.pf([[0.36, 1.04, 0.04], [0.14, 1.06, 0.06], [0.0, 0.94, 0.04], [0.08, 0.66, 0.05], [0.34, 0.72, 0.06], [0.46, 0.88, 0.05]], 0.34, 0.09, P());           // tank + shrouds
      k.pf([[0.12, 1.02, 0.04], [-0.25, 0.95, 0.06], [-0.74, 0.99, 0.04], [-0.76, 0.94, 0.03], [-0.3, 0.87, 0.05], [0.08, 0.9, 0.04]], 0.2, 0.05, C.black);  // long flat seat
      k.pf([[-0.34, 0.93, 0.03], [-1.0, 1.04, 0.04], [-1.02, 1.0, 0.02], [-0.72, 0.88, 0.05], [-0.36, 0.85, 0.03]], 0.2, 0.05, P());                         // rear fender
      k.tb([0.12, 0.8, 0.1], [-0.24, 0.82, 0.15], 0.028, C.steel, 6); B.add(cylX(0.055, 0.44, hi ? 10 : 6), alu, M(-0.5, 0.855, 0.16, 0, 0, -0.14));          // high exhaust
      B.add(rbox(0.05, 0.25, 0.22, 0.03), wh, M(hd[0] + 0.1, hd[1] - 0.07, 0, 0, 0, -0.25));                                                        // headlight mask
      LT.add(rboxX(0.04, 0.1, 0.12, 0.03), C.head, M(hd[0] + 0.125, hd[1] - 0.09, 0, 0, 0, -0.25), LID.HEAD); k.CONE.push([hd[0] + 0.14, hd[1] - 0.09, 0]);
      LT.add(box(0.03, 0.03, 0.1), C.tail, M(-1.005, 1.0, 0), LID.TAIL);
      k.plate(-0.95, 0.88);
      // long-travel fork, high fender, wide bars with hand guards
      const mid = [hd[0] + (S.xf - hd[0]) * 0.55, hd[1] + (S.R - hd[1]) * 0.55];
      for (const s of [-1, 1]) {
        k.st([hd[0], hd[1] + 0.02, s * 0.1], [mid[0], mid[1], s * 0.1], 0.03, 0xc8a84a); k.st([mid[0], mid[1], s * 0.1], [S.xf, S.R, s * 0.1], 0.023, blk);
        ST.add(tube([0, 0, s * 0.06], [-0.02, 0.11, s * 0.06], 0.014, 5), blk); ST.add(tube([-0.02, 0.11, s * 0.28], [-0.025, 0.112, s * 0.4], 0.019, 6), C.black);
        ST.add(rbox(0.1, 0.07, 0.11, 0.02), P(), M(0.035, 0.11, s * 0.34));
      }
      ST.add(rbox(0.1, 0.035, 0.28, 0.015), blk, M(0, 0, 0)); ST.add(rbox(0.1, 0.035, 0.28, 0.015), blk, M(0, -0.2, 0));
      ST.add(tube([-0.02, 0.11, -0.38], [-0.02, 0.11, 0.38], 0.014, 6), blk); ST.add(rbox(0.05, 0.05, 0.2, 0.02), P(), M(-0.02, 0.14, 0));
      ST.add(rbox(0.54, 0.03, 0.17, 0.012), P(), k.sm(hd[0] + 0.2, hd[1] - 0.25, 0, 0.14));
      return k;
    },
    quad(S, hi) {
      const k = mk(S, hi), { B, LT, ST } = k, blk = 0x18191b, iron = 0x3b3e43, zt = S.W / 2 - 0.035 - S.tw / 2, n = hi ? 7 : 4;
      B.add(rbox(1.3, 0.12, 0.3, 0.04), blk, M(0.0, 0.32, 0)); B.add(rbox(0.46, 0.34, 0.34, 0.06), iron, M(-0.02, 0.52, 0));
      B.add(cylZ(0.035, zt * 2, 6), iron, M(S.xr, S.R, 0)); B.add(rbox(0.2, 0.2, 0.2, 0.04), iron, M(S.xr, S.R, 0));
      k.pf([[0.98, 0.56, 0.04], [0.96, 0.7, 0.06], [0.5, 0.86, 0.1], [0.14, 0.9, 0.05], [0.16, 0.66, 0.05], [0.5, 0.56, 0.06]], 0.42, 0.08, P());                   // nose
      k.pf([[0.16, 0.9, 0.04], [-0.1, 0.95, 0.06], [-0.18, 0.86, 0.04], [0.12, 0.72, 0.04]], 0.36, 0.1, P(0.95));                                              // tank cover
      k.pf([[-0.1, 0.93, 0.04], [-0.68, 0.89, 0.06], [-0.72, 0.8, 0.03], [-0.14, 0.76, 0.03]], 0.34, 0.07, C.black);                                           // seat
      k.pf([[-0.5, 0.8, 0.03], [-0.98, 0.78, 0.05], [-1.0, 0.64, 0.04], [-0.5, 0.6, 0.03]], 0.46, 0.06, P(0.92));                                              // rear body
      for (const s of [-1, 1]) {
        for (const [x, a0, a1] of [[S.xf, 0.1, 0.9], [S.xr, 0.08, 0.9]]) B.add(ribbon(arc(x, S.R, S.R + 0.09, PI * a1, PI * a0, n), () => s < 0 ? [-zt - 0.15, -zt + 0.22] : [zt - 0.22, zt + 0.15], 0.03), P());   // mudguards
        k.tb([S.xf - 0.12, 0.34, s * 0.12], [S.xf, S.R, s * (zt - 0.1)], 0.018, blk, 5); k.tb([S.xf + 0.12, 0.34, s * 0.12], [S.xf, S.R, s * (zt - 0.1)], 0.018, blk, 5);
        k.tb([S.xf, 0.64, s * 0.15], [S.xf, S.R + 0.03, s * (zt - 0.14)], 0.028, 0xc8281e, 6);
        B.add(box(0.5, 0.26, 0.02), blk, M(-0.05, 0.6, s * 0.19)); B.add(box(0.58, 0.03, 0.2), blk, M(-0.02, 0.34, s * 0.3));
        k.tb([0.44, 0.93, s * 0.3], [0.92, 0.9, s * 0.3], 0.014, blk, 5); k.tb([-0.6, 0.875, s * 0.3], [-1.03, 0.86, s * 0.3], 0.014, blk, 5);                    // racks
        k.tb([1.0, 0.44, s * 0.2], [0.9, 0.6, s * 0.2], 0.02, blk, 5);
        LT.add(rboxX(0.05, 0.08, 0.13, 0.03), C.head, M(0.962, 0.655, s * 0.12, 0, 0, -0.25), LID.HEAD); k.CONE.push([0.98, 0.66, s * 0.12]);
      }
      for (const x of [0.46, 0.68, 0.9]) k.tb([x, 0.93 - (x - 0.44) * 0.06, -0.3], [x, 0.93 - (x - 0.44) * 0.06, 0.3], 0.012, blk, 5);
      for (const x of [-0.62, -0.82, -1.02]) k.tb([x, 0.875 + (x + 0.6) * 0.035, -0.3], [x, 0.875 + (x + 0.6) * 0.035, 0.3], 0.012, blk, 5);
      k.tb([1.0, 0.44, -0.32], [1.0, 0.44, 0.32], 0.022, blk, 6);
      LT.add(rboxX(0.04, 0.05, 0.3, 0.02), C.tail, M(-1.0, 0.72, 0, 0, 0, PI), LID.TAIL);
      k.plate(-1.012, 0.6);
      ST.add(tube([0, -0.12, 0], [0, 0.16, 0], 0.022, 6), blk); ST.add(tube([-0.02, 0.18, -0.34], [-0.02, 0.18, 0.34], 0.015, 6), blk);
      for (const s of [-1, 1]) ST.add(tube([-0.02, 0.18, s * 0.26], [-0.025, 0.18, s * 0.38], 0.02, 6), C.black);
      ST.add(rbox(0.14, 0.1, 0.2, 0.03), P(), M(0.02, 0.2, 0, 0, 0, -S.rake));
      return k;
    }
  };
  // far mesh of the extension bikes: wheels, fork, bar and a few boxes [x, y, z, w, h, d, colour]
  function farBike(F, S) {
    const hd = [S.xf - Math.sin(S.rake) * S.fork, S.R + Math.cos(S.rake) * S.fork], zs = S.quad ? [-1, 1].map(s => s * (S.W / 2 - 0.035 - S.tw / 2)) : [0];
    for (const [x, k] of [[S.xr, S.rearScale ? S.rearScale[0] : 1], [S.xf, 1]]) for (const z of zs) {
      if (S.wheel === 'wire') { for (const s of [0, PI]) F.add(new T.RingGeometry(S.R * k * 0.82, S.R * k, 10, 1), C.tyre, M(x, S.R * k, z, 0, s, 0)); }
      else F.add(cylZ(S.R * k, S.tw, 8), C.tyre, M(x, S.R * k, z));
    }
    if (!S.quad) F.add(tube([hd[0], hd[1], 0], [S.xf, S.R, 0], 0.03, 4), C.black);
    F.add(box(0.05, 0.04, S.barW || S.W * 0.9), C.black, M(hd[0] - 0.05, hd[1] + (S.barY == null ? 0.1 : S.barY), 0));
    for (const b of S.far) F.add(box(b[3], b[4], b[5]), b[6], M(b[0], b[1], b[2]));
  }

  // ------------------------------------------------------------------ far LOD (one merged mesh, < 600 triangles)
  function farTemplate(S) {
    const F = new Parts(), hw = S.W / 2;
    if (S.farFn) { S.farFn(F, S); return F.merge(); }
    if (S.bike) {
      const head = [S.xf - Math.sin(S.rake) * S.fork, S.R + Math.cos(S.rake) * S.fork];
      for (const x of [S.xr, S.xf]) F.add(cylZ(S.R, S.tw, 8), C.tyre, M(x, S.R, 0));
      F.add(box(S.L * 0.62, 0.3, S.W * 0.5), P(), M(-0.1, S.bike === 'sport' ? 0.86 : 0.6, 0));
      F.add(box(0.4, 0.3, 0.3), 0x3b3e43, M(0, 0.45, 0));
      F.add(tube([head[0], head[1], 0], [S.xf, S.R, 0], 0.04, 4), C.black);
      F.add(box(0.06, 0.04, S.W * 0.9), C.black, M(head[0] - 0.05, head[1] + 0.02, 0));
      const sp = S.bike === 'sport'; F.add(box(0.04, 0.08, 0.16), C.head, M(sp ? 0.84 : 0.58, sp ? 0.86 : 0.76, 0)); F.add(box(0.04, 0.06, 0.14), C.tail, M(sp ? -0.97 : -0.93, sp ? 0.94 : 0.7, 0));
      return F.merge();
    }
    const prof = bodyPoly(S, false);
    F.add(ext(fillet(S.prof.concat(archPts(S, S.xr, 3).concat(archPts(S, S.xf, 3)).map(p => [p[0], p[1], 0])), 0, true), S.W, 0, 0), P());
    const gp = S.green.map(p => [p[0], p[1]]);
    F.add(ext(gp, S.W - S.gIn * 2 - 0.08, 0, 0), S.farSolid ? S.pillarCol || P() : 0x1c2630);
    const rr = gp.slice(1, -1), ry = Math.max(...rr.map(p => p[1]));
    if (rr.length) F.add(box(Math.abs(rr[0][0] - rr[rr.length - 1][0]) + 0.05, S.winTop ? ry - S.winTop : 0.05, S.W - S.gIn * 2 - 0.04), S.roofCol || P(), M((rr[0][0] + rr[rr.length - 1][0]) / 2, S.winTop ? (ry + S.winTop) / 2 : ry - 0.02, 0));
    for (const x of [S.xf, S.xr]) F.add(cylZ(S.R, S.W - 0.06, 8), C.tyre, M(x, S.R, 0));
    const X0 = xFront(prof, S.head.y), X1 = xRear(prof, S.tail.y);
    for (const s of [-1, 1]) { F.add(box(0.03, S.head.h, S.head.w), C.head, M(X0, S.head.y, s * S.head.z)); F.add(box(0.03, S.tail.h, S.tail.w), C.tail, M(X1, S.tail.y, s * S.tail.z)); }
    if (S.box && !S.box.kind) { const b = S.box; F.add(box(b.x0 - b.x1, b.y1 - b.y0, b.w), C.white, M((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, 0)); }
    if (S.farBox) for (const b of S.farBox) F.add(box(b[0] - b[1], b[3] - b[2], b[4]), b[5], M((b[0] + b[1]) / 2, (b[2] + b[3]) / 2, b[6] || 0));   // [x0, x1, y0, y1, w, colour, z]
    if (S.taxi) F.add(box(0.16, 0.16, 0.6), C.sign, M(-0.4, 1.52, 0));
    return F.merge();
  }

  // ------------------------------------------------------------------ caches and assembly
  const TPL = {}, COL = {};
  function template(key, hi) {
    const ck = key + (hi ? ':h' : ':l'); if (TPL[ck]) return TPL[ck];
    const S = SPEC[key]; QH = hi; const t = S.bike ? bikeTemplate(S, hi) : S.tpl ? S.tpl(S, hi) : carTemplate(S, hi);
    const out = {
      body: t.B.merge(), glass: t.GL.empty ? null : t.GL.merge(), lights: t.LT.merge(), decal: t.DC.empty ? null : t.DC.merge(),
      steer: t.ST.merge(), wheel: wheelGeo(S, hi, !!S.bike && !S.quad), sc: t.sc, head: t.head, xa: t.xa, hw: t.hw,
      doors: t.DOOR ? t.DOOR.map(d => ({ op: d.op.merge(), gl: d.gl.empty ? null : d.gl.merge(), side: d.side })) : [], cone: coneGeo(t.CONE, !!S.bike)
    };
    // translate door geometry into its hinge frame (hinge at the door front edge, on the outer skin)
    if (!S.bike) out.doors.forEach((d, i) => {
      const z = d.side * t.hw; d.pivot = [t.xa - 0.008, 0, z];
      for (const g of [d.op, d.gl]) if (g) { g.translate(-d.pivot[0], 0, -z); g.computeBoundingSphere(); }
    });
    out.wheel.boundingSphere = new T.Sphere(new T.Vector3(0, S.R, 0), S.L / 2 + 0.5);   // instanced: cover all wheels
    return TPL[ck] = out;
  }
  function coneGeo(list, bike) { // additive light beams, bright at the lamp and fading out
    const P2 = new Parts(), len = bike ? 7 : 9, r = bike ? 2.2 : 2.4;
    for (const [x, y, z] of list) {
      const g = new T.ConeGeometry(r, len, 12, 4, true).rotateZ(PI / 2).translate(len / 2, 0, 0);
      g.applyMatrix4(M(x + 0.05, y, z, 0, 0, -0.07)); P2.add(g, 0xffffff);
    }
    const g = P2.merge(), p = g.attributes.position.array, c = g.attributes.color.array;
    for (let i = 0; i < c.length / 3; i++) {
      const lx = list.reduce((m, q) => Math.min(m, Math.abs(p[i * 3] - q[0])), 99), f = Math.pow(Math.max(0, 1 - lx / len), 2) * 0.008;
      c[i * 3] = f; c[i * 3 + 1] = f * 0.95; c[i * 3 + 2] = f * 0.8;
    }
    return g;
  }
  function colored(key, hex, hi) {
    const ck = key + ':' + hex + (hi ? ':h' : ':l'); if (COL[ck]) return COL[ck];
    const t = template(key, hi), S = SPEC[key];
    const fk = key + ':far'; if (!TPL[fk]) { QH = false; TPL[fk] = farTemplate(S); }
    // pick one of the made-up plate numbers per colour
    let decalG = t.decal;
    if (decalG && hi) {
      const idx = Math.abs(((hex * 2654435761) >>> 0) % PLATES.length);
      decalG = t.decal.clone(); const uv = decalG.attributes.uv.array, r0 = UVR.plate(0), r1 = UVR.plate(idx), dv = (r1[1] - r0[1]) / 512;
      if (dv) for (let i = 1; i < uv.length; i += 2) if (uv[i] >= 1 - (r0[3] + 1) / 512 && uv[i - 1] <= r0[2] / AW + 1e-6) uv[i] -= dv;
    }
    return COL[ck] = { body: painted(t.body, hex), steer: painted(t.steer, hex), doors: t.doors.map(d => painted(d.op, hex)), far: painted(TPL[fk], hex), decal: decalG };
  }

  const FLIP = new T.Matrix4().makeRotationY(PI), _m = new T.Matrix4(), _d = new T.Matrix4();
  function build(key, colorHex, lod) {
    const S = SPEC[key]; if (!S) throw new Error('VEH: unknown type ' + key);
    const hi = lod !== 'low', mt = mats(), t = template(key, hi), col = colorHex == null ? S.colors[0] : colorHex, c = colored(key, col, hi);
    const g = new T.Group(), body = new T.Group(); g.add(body); g.name = 'veh:' + key;
    const mesh = (geo, mat, parent) => { const m = new T.Mesh(geo, mat); (parent || body).add(m); return m; };
    mesh(c.body, mt.op);
    if (t.glass) mesh(t.glass, mt.glass).renderOrder = 1;
    if (c.decal) mesh(c.decal, mt.decal);
    // lights: per-vehicle glow attribute, shared position/normal/colour
    const lg = new T.BufferGeometry(), lid = t.lights.userData.lid, glow = new Float32Array(lid.length);
    for (const k of ['position', 'normal', 'color']) lg.setAttribute(k, t.lights.attributes[k]);
    lg.setAttribute('glow', new T.BufferAttribute(glow, 1)); lg.boundingSphere = t.lights.boundingSphere;
    mesh(lg, mt.lights);
    const cone = mesh(t.cone, mt.cone); cone.visible = false; cone.renderOrder = 2;

    const v = { g, body, wheels: [], doors: [], steering: null, key, type: TYPES[key], color: col, lod: hi ? 'high' : 'low' };
    const slots = [];
    const zt = S.bike && !S.quad ? 0 : S.W / 2 - 0.035 - S.tw / 2;
    if (S.quad) { // four wheels (front pair steers on its own pivots) + a handlebar that turns with them
      const base = new T.Object3D(); base.position.set(t.head[0], t.head[1], 0); base.rotation.z = S.rake; g.add(base);
      const hb = new T.Object3D(); base.add(hb); hb.add(new T.Mesh(c.steer, mt.op)); v.steering = hb; v._bikeBase = base; v._hb = hb;
      for (const [x, front] of [[S.xr, false], [S.xf, true]]) for (const s of [-1, 1]) {
        let par = g, steer = null; if (front) { steer = new T.Object3D(); steer.position.set(x, S.R, s * zt); g.add(steer); par = steer; }
        const spin = new T.Object3D(); if (!front) spin.position.set(x, S.R, s * zt); par.add(spin);
        v.wheels.push({ spin, steer, front }); slots.push([spin, s < 0, 0]);
      }
    } else if (S.bike) {
      const base = new T.Object3D(); base.position.set(t.head[0], t.head[1], 0); base.rotation.z = S.rake; g.add(base);
      const steer = new T.Object3D(); base.add(steer);
      steer.add(new T.Mesh(c.steer, mt.op));
      const fs = new T.Object3D(); fs.position.set(0, -S.fork, 0); steer.add(fs);
      const rs = new T.Object3D(); rs.position.set(S.xr, S.R, 0); g.add(rs);
      v.wheels.push({ spin: rs, steer: null, front: false }, { spin: fs, steer, front: true });
      slots.push([rs, false, 0, S.rearScale || null], [fs, false, 0, S.frontScale || null]);
      v.steering = steer; v._bikeBase = base;
    } else {
      for (const [x, front] of [[S.xf, true], [S.xr, false]]) for (const s of [-1, 1]) {
        let par = g, steer = null; const k = front && S.Rf ? S.Rf / S.R : 1, wy = S.R * k, wz = s * (front && S.ztF != null ? S.ztF : zt);   // k: smaller front wheels (tractor)
        if (front) { steer = new T.Object3D(); steer.position.set(x, wy, wz); g.add(steer); par = steer; }
        const spin = new T.Object3D(); if (!front) spin.position.set(x, wy, wz); par.add(spin);
        v.wheels.push({ spin, steer, front }); slots.push([spin, s < 0, 0, k !== 1 ? [k, k, S.twF ? S.twF / S.tw : k] : null, k !== 1 ? 1 / k - 1 : 0]);
        if (!front && S.duals) slots.push([spin, s < 0, S.tw + 0.02]);
      }
      // steering wheel: column group oriented so local +X points from the wheel to the driver
      const col0 = new T.Object3D(); col0.position.set(t.sc.x, t.sc.y, t.sc.z); col0.rotation.z = PI - t.sc.tilt; body.add(col0);
      const sw = new T.Mesh(c.steer, mt.op); col0.add(sw); v.steering = sw;
      t.doors.forEach((d, i) => {
        const pivot = new T.Object3D(); pivot.position.set(...d.pivot); body.add(pivot);
        pivot.add(new T.Mesh(c.doors[i], mt.op)); if (d.gl) { const gm = new T.Mesh(d.gl, mt.glass); gm.renderOrder = 1; pivot.add(gm); }
        v.doors.push({ pivot, side: d.side, front: true, max: d.side * (S.box ? 1.25 : 1.1) });
      });
    }
    // all wheels in one InstancedMesh; instance matrices follow the spin/steer objects. They are refreshed in
    // updateMatrixWorld, which renderer.render() runs before culling/upload, so there is no frame of lag.
    const wm = new T.InstancedMesh(t.wheel, mt.op, slots.length); wm.instanceMatrix.setUsage(T.DynamicDrawUsage); g.add(wm);
    const upd = () => {
      for (let i = 0; i < slots.length; i++) {
        const [o, flip, dz, sc, rr] = slots[i]; o.updateMatrix(); _m.copy(o.matrix);
        for (let p = o.parent; p && p !== g; p = p.parent) { p.updateMatrix(); _m.premultiply(p.matrix); }
        if (rr) _m.multiply(_d.makeRotationZ(o.rotation.z * rr));                            // smaller wheel rolls faster
        if (flip) _m.multiply(FLIP); if (dz) _m.multiply(_d.makeTranslation(0, 0, -dz)); if (sc) _m.multiply(_d.makeScale(sc[0], sc[1], sc[2]));
        wm.setMatrixAt(i, _m);
      }
      wm.instanceMatrix.needsUpdate = true;
    };
    upd(); wm.updateMatrixWorld = function (f) { T.Mesh.prototype.updateMatrixWorld.call(this, f); if (this.visible) upd(); };
    const far = new T.Mesh(c.far, mt.far); far.visible = false; g.add(far);
    v.far = far; v._wm = wm;

    let lightState = [false, false, false], sir = 0;
    const apply = () => {
      const head = lightState[0], brake = lightState[1], reverse = lightState[2];
      const val = [0, head ? 1.7 : 0, brake ? 2.4 : head ? 0.9 : 0, reverse ? 1.6 : 0, brake ? 2.4 : 0, head ? 1.1 : 0.25, sir & 1 ? 2.8 : 0, sir & 2 ? 2.8 : 0, sir & 4 ? 2.6 : 0];
      for (let i = 0; i < lid.length; i++) glow[i] = val[lid[i]];
      lg.attributes.glow.needsUpdate = true;
    };
    v.setLights = (head, brake, reverse) => {
      head = !!head; brake = !!brake; reverse = !!reverse;
      if (head === lightState[0] && brake === lightState[1] && reverse === lightState[2] && v._lit) return; v._lit = true;
      lightState = [head, brake, reverse];
      apply(); cone.visible = head && !v._isFar;
    };
    // Siren / beacon lights. t = time in seconds (defaults to the clock). Group A flashes three times, then group B
    // (police: red then blue); amber beacons blink at 2 Hz. Safe to call on every vehicle: no-op without such lights.
    v.hasSiren = !!S.siren; v.siren = false;
    v.setSiren = (on, t) => {
      let m = 0; v.siren = !!on && !!S.siren;
      if (v.siren) { const k = Math.floor((t == null ? performance.now() / 1000 : t) * 12) % 12; m = (k < 6 && k % 2 === 0 ? 1 : 0) | (k >= 6 && k % 2 === 0 ? 2 : 0) | (k % 6 < 3 ? 4 : 0); }
      if (m !== sir) { sir = m; apply(); }
    };
    v.setSteer = s => {
      s = Math.max(-1, Math.min(1, s || 0));
      for (const w of v.wheels) if (w.steer) w.steer.rotation.y = s * (S.bike ? 0.45 : 0.6);
      if (!S.bike && v.steering) v.steering.rotation.x = s * 2.4;
      if (v._hb) v._hb.rotation.y = s * 0.45;
    };
    v.setFar = f => {
      f = !!f; v._isFar = f; body.visible = !f; wm.visible = !f; far.visible = f; if (v._bikeBase) v._bikeBase.visible = !f;
      cone.visible = !f && lightState[0];
    };
    v.dispose = () => { if (g.parent) g.parent.remove(g); lg.dispose(); wm.dispose && wm.dispose(); };
    v.setLights(false, false, false);
    return v;
  }

  // ------------------------------------------------------------------ public table
  const TYPES = {}, r3 = x => Math.round(x * 1000) / 1000;
  for (const k in SPEC) {
    const S = SPEC[k], bike = !!S.bike;
    const H = S.H ? S.H : bike ? (k === 'sport' ? 1.2 : 1.24) : S.box ? S.box.y1 : Math.max(...S.green.map(p => p[1])) + (S.taxi ? 0.2 : S.rails || S.rack ? 0.1 : 0);
    TYPES[k] = {
      key: k, name: S.name, kind: bike ? 'bike' : 'car', L: S.L, W: r3(bike || S.noMirror ? S.W : S.W + 0.2) /* incl. mirrors */, H: r3(H),
      wheelR: S.R, wheelbase: r3(S.xf - S.xr),
      seat: { x: r3(S.hip.x), y: S.seatY != null ? S.seatY : S.hip.y, z: bike ? 0 : -S.seatZ },      // seat.y respects the headroom rule (see headroom())
      door: S.doorPt ? S.doorPt : bike ? { x: r3(S.hip.x + 0.1), z: S.quad ? r3(-(S.W / 2 + 0.45)) : -0.75 } : { x: r3(S.hip.x + 0.15), z: r3(-(S.W / 2 + 0.55)) },
      colors: S.colors.slice(),
      bodyW: S.W, track: bike && !S.quad ? 0 : r3(S.W - 0.07 - S.tw), axleX: [S.xf, S.xr],   // extra fields (additive)
      siren: S.siren || null,                  // 'rb' red/blue, 'rr' red/red, 'amber' beacon: lights driven by v.setSiren(on, t)
      open: !!(S.open || S.tpl || bike),       // no roof over the driver (convertible, tractor, golf cart has a canopy but open sides, bikes)
      headroom: S.headroom == null ? null : S.headroom,   // roof inner surface above the head centre minus seat.y (closed cars)
      doorSide: S.doorSides ? S.doorSides[0] : bike || (S.tpl && !S.doorSides) ? 0 : -1,   // side of the driver's entry door (bus: +1 = right); 0 = no door
      wheelCount: S.quad ? 4 : bike ? 2 : S.duals ? 6 : 4
    };
    if (S.Rf) TYPES[k].wheelRF = S.Rf;         // front wheel radius when it differs from wheelR (tractor); spin is corrected inside
    if (S.quad) TYPES[k].noLean = true;        // ridden like a bike but must not lean in corners
  }

  // ------------------------------------------------------------------ far mesh for GPU instancing
  // VEH.farTint(key): cached geometry of the far mesh (same shape, origin and axes as a built vehicle, wheels included)
  // whose body-paint vertices are pure white, so an InstancedMesh instance colour supplies the paint. Use it with
  // VEH.material: it tints only the paint vertices (attribute 'paint' = paint shade, 0 on tyres/glass/lamps); with a
  // plain vertex-colour material the instance colour would also tint the other parts. Instance colours are linear:
  // mesh.setColorAt(i, VEH.tintColor(hex)).
  const FT = {}; let TINT = null;
  function farTint(key) {
    if (FT[key]) return FT[key];
    const S = SPEC[key]; if (!S) throw new Error('VEH: unknown type ' + key);
    const fk = key + ':far'; if (!TPL[fk]) { QH = false; TPL[fk] = farTemplate(S); }
    const tpl = TPL[fk], pm = tpl.userData.pm, src = tpl.attributes.color.array, col = new Float32Array(src.length), pa = new Float32Array(pm.length);
    for (let i = 0; i < pm.length; i++) {
      if (pm[i]) { col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = 1; pa[i] = pm[i]; }
      else { col[i * 3] = src[i * 3]; col[i * 3 + 1] = src[i * 3 + 1]; col[i * 3 + 2] = src[i * 3 + 2]; }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', tpl.attributes.position); g.setAttribute('normal', tpl.attributes.normal);
    g.setAttribute('color', new T.BufferAttribute(col, 3)); g.setAttribute('paint', new T.BufferAttribute(pa, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return FT[key] = g;
  }
  function tintMat() {
    if (TINT) return TINT;
    TINT = new T.MeshLambertMaterial({ vertexColors: true });
    TINT.onBeforeCompile = s => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float paint;')
        .replace('#include <color_vertex>', '#include <color_vertex>\n#ifdef USE_INSTANCING_COLOR\n\tvColor.xyz = color.xyz * mix(vec3(1.0), min(instanceColor.xyz * paint, vec3(1.0)), step(0.001, paint));\n#endif');
    };
    TINT.customProgramCacheKey = () => 'veh-fartint';
    return TINT;
  }
  window.VEH = { TYPES, build, farTint, tintColor: lin, get material() { return tintMat(); }, version: 2 };
})();
