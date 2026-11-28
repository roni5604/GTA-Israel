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
     a tiny 'glow' attribute; a shared Phong material adds colour*glow as emission (one shader for all vehicles). */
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
  const LID = { NONE: 0, HEAD: 1, TAIL: 2, REV: 3, BRAKE: 4, SIGN: 5 };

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
  let ATLAS = null;
  function atlas() {
    if (ATLAS) return ATLAS;
    const cv = document.createElement('canvas'); cv.width = cv.height = 512; const x = cv.getContext('2d');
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
    const tex = new T.CanvasTexture(cv); tex.encoding = T.sRGBEncoding; tex.anisotropy = 4;
    return ATLAS = tex;
  }
  // UV rectangles in canvas pixels: [x, y, w, h]
  const UVR = { plate: i => [0, i * 72, 320, 68], moto: [336, 0, 120, 100], taxi: [8, 300, 240, 96], movers: [0, 396, 512, 112] };
  function decal(w, h, r) { // plane facing +Z with uvs mapped to atlas rect r
    const g = new T.PlaneGeometry(w, h), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (r[0] + uv.getX(i) * r[2]) / 512, 1 - (r[1] + (1 - uv.getY(i)) * r[3]) / 512);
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
  // taxi = sedan with its own name/colours/roof sign and a light interior
  for (const k in SPEC) if (SPEC[k].base) SPEC[k] = Object.assign({}, SPEC[SPEC[k].base], SPEC[k]);

  // ------------------------------------------------------------------ body profile with wheel arches
  const archR = S => S.R + (S.flares ? 0.07 : 0.05);
  function arc(cx, cy, r, a0, a1, n) { const o = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; o.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } return o; }
  function archPts(S, x, n, extra = 0) {
    const r = archR(S) + extra, a0 = Math.asin(Math.max(-1, Math.min(1, (S.clear - S.R) / r)));
    return arc(x, S.R, r, PI - a0, a0, n);
  }
  function bodyPoly(S, hi) {
    const pts = S.prof.slice(), n = hi ? 8 : 4;
    for (const x of [S.xr, S.xf]) for (const p of archPts(S, x, n)) pts.push([p[0], p[1], 0]);
    return fillet(pts, hi ? 3 : 1, true);
  }

  // ------------------------------------------------------------------ wheels (instanced, axle along Z, outer face +Z)
  function wheelGeo(S, hi, bike) {
    const R = S.R, tw = S.tw, ri = R * (bike ? 0.8 : 0.64), seg = hi ? 16 : 10, W = new Parts(), V = (x, y) => new T.Vector2(x, y);
    let prof;                                                  // tyre cross-section (radius, axial), outer side last
    if (bike) prof = [V(ri, -tw * 0.3)].concat(arc(R - tw * 0.45, 0, tw * 0.45, -PI / 2, PI / 2, hi ? 4 : 2).map(p => V(p[0], p[1] * 1.1)), [V(ri, tw * 0.3)]);
    else if (hi) prof = [V(ri, -tw / 2 + 0.012), V(R - 0.035, -tw / 2), V(R, -tw / 2 + 0.035), V(R, tw / 2 - 0.035), V(R - 0.035, tw / 2), V(ri, tw / 2 - 0.012)];
    else prof = [V(ri, -tw / 2), V(R, -tw / 2 + 0.02), V(R, tw / 2 - 0.02), V(ri, tw / 2)];
    W.add(new T.LatheGeometry(prof.reverse(), seg).rotateX(PI / 2), C.tyre);
    const rc = S.rimCol || (bike ? 0x2a2b2e : C.rim), face = bike ? tw * 0.3 : tw / 2 - 0.03;
    if (hi) {
      W.add(new T.CylinderGeometry(ri, ri, face * 2, 12, 1, true).rotateX(PI / 2), C.rimD);              // barrel
      W.add(new T.RingGeometry(ri - (bike ? 0.025 : 0.035), ri, seg, 1), rc, M(0, 0, face));            // rim lip
      W.add(new T.CircleGeometry(ri - 0.01, 12), C.liner, M(0, 0, face - 0.035));                       // dark wheel inside
      const ns = bike ? 3 : (S.rimCol === 0x3a3d42 ? 6 : 5), l = ri - 0.06;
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
  function seat(B, x, y, z, w, hi, col) { // (x,y) = hip point
    B.add(rbox(0.5, 0.13, w, 0.05, 0), col, M(x + 0.06, y - 0.08, z));
    B.add(rbox(0.13, 0.64, w * 0.95, 0.05, 0), col, M(x - 0.21, y + 0.22, z, 0, 0, 0.22));
    if (hi) B.add(rbox(0.09, 0.17, w * 0.55, 0.04, 0), col, M(x - 0.3, y + 0.62, z, 0, 0, 0.16));
    B.add(box(0.36, 0.18, w * 0.6), C.black, M(x + 0.04, y - 0.23, z));
  }

  function carTemplate(S, hi) {
    const fs = hi ? 3 : 1, bs = hi ? 2 : 0, gap = 0.008, W = S.W, hw = W / 2;
    const prof = bodyPoly(S, hi);
    const B = new Parts(), GL = new Parts(), LT = new Parts(), DC = new Parts(), ST = new Parts(), CONE = [];
    const DOOR = [{ op: new Parts(), gl: new Parts() }, { op: new Parts(), gl: new Parts() }];
    const D = S.doors, xa = D[0][0], xb = D[D.length - 1][1], SD = [-1, 1];
    const tgt = (di, s) => di === 0 ? DOOR[s < 0 ? 0 : 1] : null;           // openable front doors get their own parts
    const intC = S.taxi ? 0x6b5f50 : C.int, intL = S.taxi ? 0x8a7d6a : C.intL;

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
    for (const x of [S.xf, S.xr]) { const a = archPts(S, x, hi ? 8 : 5, 0.01); a.push([x, S.clear - 0.05]); B.add(ext(a, W - 0.34, 0, 0), C.liner); }
    if (S.flares) for (const x of [S.xf, S.xr]) for (const s of SD)
      B.add(ribbon(archPts(S, x, hi ? 10 : 6, -0.005), () => s < 0 ? [-hw - 0.035, -hw + 0.06] : [hw - 0.06, hw + 0.035], 0.075), S.flares);

    // --- doors (outer panel + inner trim) and static rear doors
    D.forEach(([f, r], di) => {
      const outer = clip(prof, r + gap, f - gap, S.sill + gap), inner = clip(prof, r + gap + 0.04, f - gap - 0.04, S.sill + 0.05, S.belt - 0.03);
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
    for (const s of SD) {
      const t = tgt(0, s).op, mx = xa - 0.17, my = S.belt + (S.box ? 0.25 : 0.08), mz = s * (hw + (S.box ? 0.14 : 0.075)), big = S.box ? 1.6 : 1;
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
      if (r.glass) {
        GL.add(ribbon(r.pts, y => [-hwAt(y) + 0.05, hwAt(y) - 0.05], 0));
        for (const s of SD) B.add(ribbon(r.pts, y => s < 0 ? [-hwAt(y), -hwAt(y) + 0.075] : [hwAt(y) - 0.075, hwAt(y)], 0.035), pc);
      } else B.add(ribbon(r.pts, y => [-hwAt(y), hwAt(y)], 0.04), S.taxi ? P() : (S.roofCol || P()));
    }
    // headliner (inside roof) so the cabin looks finished through the glass
    if (hi) { const rr = runs.find(r => !r.glass); if (rr) B.add(ribbon(rr.pts.map(p => [p[0], p[1] - 0.045]), y => [-hwAt(y) + 0.06, hwAt(y) - 0.06], 0.01), intL); }
    const Sg = gp.concat([]);                                                   // closed greenhouse outline
    for (const [x0, x1, kind, di] of S.win) {
      const poly = clip(Sg, x1, x0); if (poly.length < 3) continue;
      for (const s of SD) {
        const t = di == null ? null : tgt(di, s), piv = (z, d) => M(0, base, z).multiply(M(0, 0, 0, -s * S.lean)).multiply(M(0, -base, d));
        if (kind === 'g') { if (t && !hi) t.op.add(s < 0 ? flipW(flat(poly)) : flat(poly), 0x1c2630, piv(s * (hwB - 0.004), 0)); // low: opaque door glass (saves 2 draw calls)
          else (t ? t.gl : GL).add(flat(poly), null, piv(s * (hwB - 0.004), 0)); }
        else (t ? t.op : B).add(ext(poly, 0.03, 0.01, 1), kind === 'b' ? C.black : pc, piv(s * (hwB + 0.004), 0));
      }
    }
    // rear window base trim and a third brake light
    const rb = S.green[S.green.length - 1], rt = gp[gp.length - 3] || rb;
    if (!S.box && !S.bed) LT.add(rbox(0.04, 0.03, 0.34, 0.01), C.tail, M(rt[0] + 0.02, rt[1] - 0.06, 0, 0, 0, 0), LID.BRAKE);

    // --- interior: seats, dash, steering column, console
    const h = S.hip, sw = S.box ? 0.5 : 0.5;
    for (const s of SD) seat(B, h.x, h.y, s * S.seatZ, sw, hi, intC);
    if (S.rear != null && hi) {
      const rx = S.rear; B.add(rbox(0.5, 0.14, W - 0.3, 0.05, 0), intC, M(rx + 0.06, h.y - 0.08, 0));
      B.add(rbox(0.13, 0.6, W - 0.3, 0.05, 0), intC, M(rx - 0.22, h.y + 0.22, 0, 0, 0, 0.2));
      B.add(box(0.4, h.y - S.sill, W - 0.34), C.black, M(rx + 0.04, (h.y + S.sill) / 2 - 0.12, 0));
    }
    if (S.rows && hi) for (const rx of S.rows) {
      const yy = Math.max(h.y, S.belt + 0.08); B.add(rbox(0.5, 0.14, W - 0.3, 0.05, 0), intC, M(rx + 0.06, yy - 0.08, 0));
      B.add(rbox(0.13, 0.6, W - 0.3, 0.05, 0), intC, M(rx - 0.22, yy + 0.22, 0, 0, 0, 0.2));
    }
    if (!S.bed && !S.box && hi) { // dark cargo floor seen through the rear side windows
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
    const sc = { x: h.x + (S.box ? 0.42 : 0.47), y: h.y + (S.box ? 0.34 : 0.36), z: -S.seatZ, tilt: S.box ? 0.55 : 0.42 };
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
    B.add(rboxX(0.06, G.h, G.w, 0.04), C.black, M(gm.x - 0.015, G.y, 0, 0, 0, gm.rz));
    const nb = Math.max(2, Math.round(G.h / 0.06));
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
    if (!S.box) B.add(cylX(0.032, 0.14, 8), C.steel, M(xRear(prof, S.clear + 0.05) - 0.02, S.clear + 0.04, 0.5));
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
    if (S.box) { // cargo box on the chassis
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
    // plates (decals on high, boxes on low)
    plates.forEach(([x, y, rz], i) => {
      if (hi) { const pg = decal(0.52, 0.112, UVR.plate(0)); pg.userData.plateIdx = i; DC.add(pg, 'uv', M(x, y, 0, 0, i ? -PI / 2 : PI / 2, 0).multiply(M(0, 0, 0, 0, 0, 0))); }
      else { B.add(box(0.012, 0.11, 0.52), C.plate, M(x, y, 0, 0, 0, rz)); B.add(box(0.013, 0.1, 0.05), 0x1f4fbf, M(x, y, i ? 0.23 : -0.23, 0, 0, rz)); }
    });

    return { B, GL, LT, DC, ST, DOOR, CONE, sc, xa, hw, prof };
  }

  // ------------------------------------------------------------------ bike template
  function bikeTemplate(S, hi) {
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

  // ------------------------------------------------------------------ far LOD (one merged mesh, < 600 triangles)
  function farTemplate(S) {
    const F = new Parts(), hw = S.W / 2;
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
    F.add(ext(gp, S.W - S.gIn * 2 - 0.08, 0, 0), 0x1c2630);
    const rr = gp.slice(1, -1), ry = Math.max(...rr.map(p => p[1]));
    F.add(box(Math.abs(rr[0][0] - rr[rr.length - 1][0]) + 0.05, 0.05, S.W - S.gIn * 2 - 0.04), S.taxi ? P() : P(), M((rr[0][0] + rr[rr.length - 1][0]) / 2, ry - 0.02, 0));
    for (const x of [S.xf, S.xr]) F.add(cylZ(S.R, S.W - 0.06, 8), C.tyre, M(x, S.R, 0));
    const X0 = xFront(prof, S.head.y), X1 = xRear(prof, S.tail.y);
    for (const s of [-1, 1]) { F.add(box(0.03, S.head.h, S.head.w), C.head, M(X0, S.head.y, s * S.head.z)); F.add(box(0.03, S.tail.h, S.tail.w), C.tail, M(X1, S.tail.y, s * S.tail.z)); }
    if (S.box) { const b = S.box; F.add(box(b.x0 - b.x1, b.y1 - b.y0, b.w), C.white, M((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, 0)); }
    if (S.taxi) F.add(box(0.16, 0.16, 0.6), C.sign, M(-0.4, 1.52, 0));
    return F.merge();
  }

  // ------------------------------------------------------------------ caches and assembly
  const TPL = {}, COL = {};
  function template(key, hi) {
    const ck = key + (hi ? ':h' : ':l'); if (TPL[ck]) return TPL[ck];
    const S = SPEC[key]; QH = hi; const t = S.bike ? bikeTemplate(S, hi) : carTemplate(S, hi);
    const out = {
      body: t.B.merge(), glass: t.GL.empty ? null : t.GL.merge(), lights: t.LT.merge(), decal: t.DC.empty ? null : t.DC.merge(),
      steer: t.ST.merge(), wheel: wheelGeo(S, hi, !!S.bike), sc: t.sc, head: t.head, xa: t.xa, hw: t.hw,
      doors: t.DOOR ? t.DOOR.map(d => ({ op: d.op.merge(), gl: d.gl.empty ? null : d.gl.merge() })) : [], cone: coneGeo(t.CONE, !!S.bike)
    };
    // translate door geometry into its hinge frame (hinge at the door front edge, on the outer skin)
    if (!S.bike) out.doors.forEach((d, i) => {
      const z = (i ? 1 : -1) * t.hw; d.pivot = [t.xa - 0.008, 0, z];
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
      if (dv) for (let i = 1; i < uv.length; i += 2) if (uv[i] >= 1 - (r0[3] + 1) / 512 && uv[i - 1] <= r0[2] / 512 + 1e-6) uv[i] -= dv;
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
    const zt = S.bike ? 0 : S.W / 2 - 0.035 - S.tw / 2;
    if (S.bike) {
      const base = new T.Object3D(); base.position.set(t.head[0], t.head[1], 0); base.rotation.z = S.rake; g.add(base);
      const steer = new T.Object3D(); base.add(steer);
      steer.add(new T.Mesh(c.steer, mt.op));
      const fs = new T.Object3D(); fs.position.set(0, -S.fork, 0); steer.add(fs);
      const rs = new T.Object3D(); rs.position.set(S.xr, S.R, 0); g.add(rs);
      v.wheels.push({ spin: rs, steer: null, front: false }, { spin: fs, steer, front: true });
      slots.push([rs, false, 0], [fs, false, 0]);
      v.steering = steer; v._bikeBase = base;
    } else {
      for (const [x, front] of [[S.xf, true], [S.xr, false]]) for (const s of [-1, 1]) {
        let par = g, steer = null;
        if (front) { steer = new T.Object3D(); steer.position.set(x, S.R, s * zt); g.add(steer); par = steer; }
        const spin = new T.Object3D(); if (!front) spin.position.set(x, S.R, s * zt); par.add(spin);
        v.wheels.push({ spin, steer, front }); slots.push([spin, s < 0, 0]);
        if (!front && S.duals) slots.push([spin, s < 0, S.tw + 0.02]);
      }
      // steering wheel: column group oriented so local +X points from the wheel to the driver
      const col0 = new T.Object3D(); col0.position.set(t.sc.x, t.sc.y, t.sc.z); col0.rotation.z = PI - t.sc.tilt; body.add(col0);
      const sw = new T.Mesh(c.steer, mt.op); col0.add(sw); v.steering = sw;
      t.doors.forEach((d, i) => {
        const pivot = new T.Object3D(); pivot.position.set(...d.pivot); body.add(pivot);
        pivot.add(new T.Mesh(c.doors[i], mt.op)); if (d.gl) { const gm = new T.Mesh(d.gl, mt.glass); gm.renderOrder = 1; pivot.add(gm); }
        v.doors.push({ pivot, side: i ? 1 : -1, front: true, max: (i ? 1 : -1) * (S.box ? 1.25 : 1.1) });
      });
    }
    // all wheels in one InstancedMesh; instance matrices follow the spin/steer objects. They are refreshed in
    // updateMatrixWorld, which renderer.render() runs before culling/upload, so there is no frame of lag.
    const wm = new T.InstancedMesh(t.wheel, mt.op, slots.length); wm.instanceMatrix.setUsage(T.DynamicDrawUsage); g.add(wm);
    const upd = () => {
      for (let i = 0; i < slots.length; i++) {
        const [o, flip, dz] = slots[i]; o.updateMatrix(); _m.copy(o.matrix);
        for (let p = o.parent; p && p !== g; p = p.parent) { p.updateMatrix(); _m.premultiply(p.matrix); }
        if (flip) _m.multiply(FLIP); if (dz) _m.multiply(_d.makeTranslation(0, 0, -dz));
        wm.setMatrixAt(i, _m);
      }
      wm.instanceMatrix.needsUpdate = true;
    };
    upd(); wm.updateMatrixWorld = function (f) { T.Mesh.prototype.updateMatrixWorld.call(this, f); if (this.visible) upd(); };
    const far = new T.Mesh(c.far, mt.far); far.visible = false; g.add(far);
    v.far = far; v._wm = wm;

    let lightState = [false, false, false];
    v.setLights = (head, brake, reverse) => {
      head = !!head; brake = !!brake; reverse = !!reverse;
      if (head === lightState[0] && brake === lightState[1] && reverse === lightState[2] && v._lit) return; v._lit = true;
      lightState = [head, brake, reverse];
      const val = [0, head ? 1.7 : 0, brake ? 2.4 : head ? 0.9 : 0, reverse ? 1.6 : 0, brake ? 2.4 : 0, head ? 1.1 : 0.25];
      for (let i = 0; i < lid.length; i++) glow[i] = val[lid[i]];
      lg.attributes.glow.needsUpdate = true; cone.visible = head && !v._isFar;
    };
    v.setSteer = s => {
      s = Math.max(-1, Math.min(1, s || 0));
      for (const w of v.wheels) if (w.steer) w.steer.rotation.y = s * (S.bike ? 0.45 : 0.6);
      if (!S.bike && v.steering) v.steering.rotation.x = s * 2.4;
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
    const H = bike ? (k === 'sport' ? 1.2 : 1.24) : S.box ? S.box.y1 : Math.max(...S.green.map(p => p[1])) + (S.taxi ? 0.2 : S.rails || S.rack ? 0.1 : 0);
    TYPES[k] = {
      key: k, name: S.name, kind: bike ? 'bike' : 'car', L: S.L, W: r3(bike ? S.W : S.W + 0.2) /* incl. mirrors */, H: r3(H),
      wheelR: S.R, wheelbase: r3(S.xf - S.xr),
      seat: { x: S.hip.x, y: S.hip.y, z: bike ? 0 : -S.seatZ },
      door: bike ? { x: r3(S.hip.x + 0.1), z: -0.75 } : { x: r3(S.hip.x + 0.15), z: r3(-(S.W / 2 + 0.55)) },
      colors: S.colors.slice(),
      bodyW: S.W, track: bike ? 0 : r3(S.W - 0.07 - S.tw), axleX: [S.xf, S.xr]   // extra fields (additive)
    };
  }

  window.VEH = { TYPES, build, version: 1 };
})();
