// houses.js -> window.HOUSES: depth for the town's buildings.
//  - Walls: windows are not painted on. The wall shader traces the view ray into every opening: reveals, a frame, a roller
//    shutter, glass that mirrors the sky, curtains and a furnished room behind it (interior mapping), lit per room at night.
//    The sun ray is traced too, so the opening throws its own shadow on the frame. No extra geometry or draw calls.
//  - Roofs: a real overhang with fascia, soffit and gutter, ridge and hip tiles; flat roofs get a parapet with a coping.
//  - Near the player: sills, shutter boxes, porches, downpipes and air conditioners as instances (shared kit material).
// The window layout is decided here once (layout) and used by both the shader and the instances, so they always agree.
// Written for this game; nothing copied. QA: tools/qa/houses_check.js.
(function () {
  'use strict';
  var T3 = window.THREE, FL = 3.0;            // storey height in metres
  var U = { hCam: { value: new T3.Vector3() }, hSun: { value: new T3.Vector3(0.4, 0.8, 0.3) }, hHor: { value: new T3.Color(0.7, 0.8, 0.9) }, hZen: { value: new T3.Color(0.3, 0.5, 0.8) }, hDay: { value: 1 }, hSunC: { value: new T3.Color(1, 1, 1) } };
  function frac(x) { return x - Math.floor(x); }

  // ---- layout: what the openings of one wall look like. len = wall length, height = top of the last storey, all in metres ----
  // nc columns, half width hw, sill height, window height; door: position of the front door along the wall (-99 = none);
  // sp: a tall balcony or patio door as { s, floor }
  function style(b) {            // per building
    var h = 2166136261, id = String(b.id); for (var i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619); h >>>= 0;
    var k = b.kind, R = function (n) { return frac(Math.sin((h % 9973) * 12.9898 + n * 78.233) * 43758.5453); };
    if (k === 'greenhouse') return { none: true, seed: R(1), kind: 3 };
    if (k === 'industrial') return { bay: 5.2, hw: 1.5, sill: 1.75, wh: 0.75, seed: R(1), kind: 1, edge: 0.8 };
    if (k === 'shed') return { bay: 4.5, hw: 0.4, sill: 1.3, wh: 0.7, seed: R(1), kind: 1, edge: 0.7 };
    if (k !== 'house') return { bay: 3.3, hw: 1.05, sill: 0.95, wh: 1.4, seed: R(1), kind: 1, edge: 0.5 };
    return { bay: 3.3 + R(2) * 0.9, hw: [0.58, 0.7, 0.82, 0.95][(R(3) * 4) | 0], sill: R(4) < 0.25 ? 0.75 : 0.95, wh: R(4) < 0.25 ? 1.45 : 1.25, seed: R(1), kind: R(5) < 0.72 ? 0 : 2, edge: 0.55 };
  }
  function layout(st, len) {
    if (st.none) return { nc: 0, hw: 0.5, sill: 1, wh: 1 };
    var hw = st.hw; if (len < 2 * hw + 2 * st.edge) hw = len > 1.7 ? 0.36 : 0;            // a narrow wall gets a bathroom window, a very narrow one nothing
    return { nc: hw ? Math.max(1, Math.floor(len / st.bay)) : 0, hw: hw || 0.3, sill: hw === 0.36 ? 1.3 : st.sill, wh: hw === 0.36 ? 0.8 : st.wh };
  }
  // every ordinary window of a wall: the same rule the shader uses
  function windows(L, len, height, door, sp, fn) {
    if (!L.nc) return; var bw = len / L.nc, nf = Math.ceil(height / FL);
    for (var f = 0; f < nf; f++) { if (f * FL + L.sill + L.wh > height - 0.12) break;
      for (var c = 0; c < L.nc; c++) { var s = (c + 0.5) * bw; if (f === 0 && Math.abs(s - door) < L.hw + 0.95) continue; if (sp && sp.floor === f && Math.abs(s - sp.s) < L.hw + 1.1) continue; fn(s, f, f * FL + L.sill, L.hw, L.wh); } }
  }

  // ---- wall shader ----
  var V_PARS = 'attribute vec4 ha; attribute vec4 hb; attribute vec4 hc; varying vec4 vHA; varying vec4 vHB; varying vec4 vHC; varying vec3 vHP;\n';
  var V_MAIN = '#include <worldpos_vertex>\n vHA = ha; vHB = hb; vHC = hc; vHP = (modelMatrix * vec4(transformed, 1.0)).xyz;\n';
  var F_PARS = [
    'varying vec4 vHA; varying vec4 vHB; varying vec4 vHC; varying vec3 vHP;',
    'uniform vec3 hCam; uniform vec3 hSun; uniform vec3 hHor; uniform vec3 hZen; uniform vec3 hSunC; uniform float hDay;',
    'float hR(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }',
    'float hBx(float x, float a, float b, float p) { return clamp((x - a) / p + 0.5, 0.0, 1.0) * clamp((b - x) / p + 0.5, 0.0, 1.0); }',            // a band with edges softened over one pixel
    // the room behind a window: hit point of the ray in a box, shaded by plane. rnd: 4 random numbers of this room
    'vec3 hRoom(vec2 q, vec3 v, float hw, float y0, vec3 rnd, float lamp, out float curt) {',
    '  float rw = max(1.5, hw + 0.7), rd = 3.2 + rnd.y; vec3 iv = 1.0 / vec3(abs(v.x) < 1e-3 ? (v.x > 0.0 ? 1e-3 : -1e-3) : v.x, abs(v.y) < 1e-3 ? (v.y > 0.0 ? 1e-3 : -1e-3) : v.y, max(-v.z, 0.03));',
    '  float tx = ((v.x > 0.0 ? rw : -rw) - q.x) * iv.x, ty = ((v.y > 0.0 ? 2.65 : 0.05) - q.y) * iv.y, tz = rd * iv.z, t = min(tx, min(ty, tz));',
    '  vec3 p = vec3(q + v.xy * t, -v.z * t);',
    '  vec3 wall = mix(vec3(0.78, 0.72, 0.6), mix(vec3(0.55, 0.66, 0.72), vec3(0.8, 0.6, 0.48), rnd.y), rnd.x * 0.8), c;',
    '  if (t == tz) { c = wall;',
    '    float px = p.x + (rnd.z - 0.5) * 1.4; if (abs(px) < 0.42 && abs(p.y - 1.65) < 0.3) c = abs(px) < 0.37 && abs(p.y - 1.65) < 0.25 ? mix(vec3(0.16, 0.3, 0.42), vec3(0.75, 0.45, 0.2), smoothstep(1.4, 1.9, p.y + 0.15 * sin(px * 9.0))) : vec3(0.1);',            // a picture
    '    if (p.y < 0.85 && abs(p.x + 0.3 - rnd.x * 0.6) < 0.95) c = mix(vec3(0.24, 0.27, 0.34), vec3(0.45, 0.25, 0.18), rnd.z) * (p.y < 0.45 ? 0.75 : 1.0);',            // a sofa against the far wall
    '  } else if (t == ty) c = v.y > 0.0 ? vec3(0.86) : vec3(0.46, 0.33, 0.21) * (0.85 + 0.15 * step(0.5, fract(p.x * 3.0)));',
    '  else { c = wall * 0.82; if (p.y < 1.9 && abs(p.z - 1.9) < 0.5) c = vec3(0.34, 0.24, 0.16); }',            // side wall with a wardrobe
    '  float day = 0.42 * exp(-p.z * 0.42) + 0.05; float ld = distance(p, vec3(0.0, 2.3, rd * 0.5));',
    '  c *= day * hDay * (1.0 - lamp) + lamp * (0.35 + 0.9 / (0.6 + ld * ld * 0.55));',
    // curtains hang just behind the glass and are pulled to the sides by a different amount in every room
    '  float open = rnd.z < 0.25 ? 1.0 : 0.35 + 0.55 * rnd.x; vec2 qc = q + v.xy * iv.z * 0.12; curt = smoothstep(open - 0.02, open + 0.02, abs(qc.x) / hw);',
    '  float fold = 0.72 + 0.28 * sin(qc.x * 46.0 + sin(qc.y * 2.0)); vec3 cl = mix(vec3(0.86, 0.83, 0.76), mix(vec3(0.62, 0.34, 0.26), vec3(0.35, 0.47, 0.52), rnd.y), step(0.72, rnd.x));',
    '  c *= mix(vec3(1.0), vec3(1.25, 0.86, 0.5), lamp); cl *= mix(vec3(1.0), vec3(1.3, 0.92, 0.6), lamp);',
    '  return mix(c, cl * fold * (0.34 * hDay * (1.0 - lamp) + lamp * 0.75), curt);',
    '}', ''].join('\n');
  var F_MAIN = [
    '  float hLit = 1.0, hAO = 1.0, hEm = 0.0; vec3 hAdd = vec3(0.0);',
    '  if (vHC.w < 2.95) {',
    '    vec3 hT = normalize(vec3(vHC.z, 0.0, vHB.w)); vec3 hN = vec3(-hT.z, 0.0, hT.x);',
    '    float s = vHA.x, H = vHA.w, flat_ = step(vHA.z, 0.0), len = abs(vHA.z), fl = floor(vHA.y / 3.0), hy = vHA.y - fl * 3.0;',
    '    float px = max(fwidth(vHA.x), 1e-4), py = max(fwidth(vHA.y), 1e-4);',
    '    float hw = vHB.y, sill = floor(vHB.z) * 0.01, wh = fract(vHB.z) * 4.0, sI = floor(fract(vHC.w) * 100.0), seed = sI / 79.0, cI = 0.0, kd = floor(vHC.w + 0.001), door = vHC.x;',
    // plaster: darker where rain and dust splash up, shade under the eaves, a string course at every floor, a stone plinth
    '    hAO *= mix(0.78, 1.0, smoothstep(0.0, 0.8, vHA.y)) * mix(mix(0.62, 1.0, smoothstep(0.0, 0.75, H - vHA.y)), 1.0, flat_);',
    '    float cd = min(s, len - s); hAO *= mix(0.93, 1.0, smoothstep(0.0, 0.25, cd));',
    '    if (kd < 0.5 || kd > 1.5) { float pl = 1.0 - clamp((vHA.y - 0.42) / py + 0.5, 0.0, 1.0); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.7, 0.64, 0.52) * (0.8 + 0.25 * hR(vec2(floor(s / 0.55), sI))), pl * 0.85); hAO *= 1.0 - 0.45 * hBx(vHA.y, 0.38, 0.42, py) * step(py, 0.08); }',
    '    if (fl > 0.5) { diffuseColor.rgb *= 1.0 + 0.1 * hBx(hy, 0.0, 0.14, py); hAO *= 1.0 - 0.38 * hBx(hy + 0.0, -0.01, 0.025, py); }',
    '    hAO *= 1.0 - 0.32 * hBx(hy, 2.9, 3.0, py) * step(hy + fl * 3.0, H - 0.3);',
    // which opening is this pixel in?
    '    vec4 r = vec4(-1.0); float special = 0.0, spS = mod(vHC.y, 1000.0), spF = floor(vHC.y / 1000.0);',
    '    if (vHC.y > 0.0 && spF == fl && abs(s - spS) < 1.1) { r = vec4(spS, 0.95, 0.06, 2.25); special = 1.0; cI = 40.0; }',
    '    else if (vHB.x > 0.5) { float nc = floor(vHB.x + 0.5), bw = len / nc, cx; cI = min(floor(s / bw), nc - 1.0); cx = (cI + 0.5) * bw; if (fl * 3.0 + sill + wh <= H - 0.12 && !(fl < 0.5 && abs(cx - door) < hw + 0.95) && !(vHC.y > 0.0 && spF == fl && abs(cx - spS) < hw + 1.1)) r = vec4(cx, hw, sill, sill + wh); }',
    '    if (r.y > 0.0) {',
    '      vec2 p = vec2(s - r.x, hy); float d = max(abs(p.x) - r.y, max(r.z - p.y, p.y - r.w)), pm = max(px, py);',
    '      float cov = clamp(0.5 - d / pm, 0.0, 1.0);',
    '      if (kd < 0.5) { float tr = hBx(d, 0.0, 0.1, pm); diffuseColor.rgb = mix(diffuseColor.rgb, min(diffuseColor.rgb * 1.12 + 0.03, vec3(1.0)), tr); }',            // raised plaster surround
    '      hAO *= 1.0 - 0.28 * (1.0 - smoothstep(0.0, 0.22, d)) * step(0.0, d) * step(p.y, r.z);',            // streaks and shade below the sill
    '      if (cov > 0.0) {',
    '        vec3 vw = normalize(vHP - hCam), v = vec3(dot(vw, hT), vw.y, min(dot(vw, hN), -0.02)); vec3 l = vec3(dot(hSun, hT), hSun.y, dot(hSun, hN));',
    '        p = vec2(clamp(p.x, -r.y + 1e-3, r.y - 1e-3), clamp(p.y, r.z + 1e-3, r.w - 1e-3));',
    '        float dep = special > 0.5 ? 0.24 : 0.2; vec2 q = p + v.xy * (dep / -v.z); vec2 hk = vec2(cI + fl * 7.0, sI + floor(vHB.w * 1.9 + 2.013) * 101.0 + floor(vHC.z * 1.9 + 2.013) * 509.0); vec3 rnd = vec3(hR(hk), hR(hk + 11.0), hR(hk + 37.0));',
    '        vec3 col = vec3(0.0), nw = hN; float z = dep, em = 0.0, ao = 1.0; vec3 add = vec3(0.0); vec2 hp = q;',
    '        if (abs(q.x) > r.y || q.y < r.z || q.y > r.w) {',            // the ray meets the side of the opening first
    '          float tx = ((v.x > 0.0 ? r.y : -r.y) - p.x) / (abs(v.x) < 1e-4 ? (v.x > 0.0 ? 1e-4 : -1e-4) : v.x), ty = ((v.y > 0.0 ? r.w : r.z) - p.y) / (abs(v.y) < 1e-4 ? (v.y > 0.0 ? 1e-4 : -1e-4) : v.y), t = min(tx, ty);',
    '          nw = tx < ty ? -sign(v.x) * hT : vec3(0.0, -sign(v.y), 0.0); hp = p + v.xy * t; z = -v.z * t; col = vColor * 0.94; ao = (tx < ty ? 0.86 : v.y > 0.0 ? 0.55 : 1.05) * (1.0 - 0.25 * z / dep);',
    '        } else {',
    '          float fr = 0.055, mid = r.y > 0.45 ? hBx(q.x, -0.032, 0.032, pm) : 0.0; vec3 fc = kd > 1.5 || seed > 0.86 ? vec3(0.16, 0.15, 0.14) : vec3(0.88, 0.87, 0.84);',
    '          float inn = hBx(q.x, -r.y + fr, r.y - fr, pm) * hBx(q.y, r.z + fr, r.w - fr, pm) * (1.0 - mid);',
    '          if (r.w - r.z > 2.0) inn *= 1.0;',
    '          float sd = kd > 0.5 && kd < 1.5 ? 0.0 : rnd.x < 0.4 ? 0.1 : rnd.x < 0.62 ? 0.38 : rnd.x < 0.76 ? 0.62 : rnd.x < 0.84 ? 1.0 : 0.0; if (special > 0.5) sd *= 0.35;',
    '          float sy = r.w - sd * (r.w - r.z), sh = sd > 0.0 ? clamp((q.y - sy) / pm + 0.5, 0.0, 1.0) : 0.0;',
    '          float curt, lamp = step(rnd.y, 0.58) * clamp(1.0 - hDay, 0.0, 1.0); vec3 room = hRoom(q, v, r.y, r.z, rnd, lamp, curt);',
    // glass: Schlick mirror of the sky or of the street, and the sun when it lines up
    '          float cs = clamp(-v.z, 0.0, 1.0), F = 0.06 + 0.94 * pow(1.0 - cs, 4.0); vec3 rf = vec3(v.xy, -v.z); float wob = 0.012 * sin(q.x * 5.0 + seed * 9.0) + 0.01 * sin(q.y * 4.0);',
    '          float ry = rf.y + wob; vec3 sky = mix(hHor, hZen, smoothstep(0.0, 0.7, ry)); vec3 gnd = hHor * vec3(0.3, 0.29, 0.24); vec3 rc = mix(gnd, sky, smoothstep(-0.03, 0.05, ry)); rc *= ry > 0.0 && ry < 0.16 ? 0.62 + 0.38 * smoothstep(0.08, 0.16, ry + 0.02 * sin(rf.x * 23.0)) : 1.0;',            // a skyline of roofs and trees in the reflection
    '          float gl = pow(max(dot(rf, l), 0.0), 900.0) * 9.0; vec3 g = room * vec3(0.8, 0.88, 0.86) * (1.0 - F) + rc * max(F, 0.13) + hSunC * gl;',
    '          vec3 slat = vec3(0.86, 0.85, 0.81); float sf = fract((q.y - sy) / 0.062), sk = 1.0 - smoothstep(0.02, 0.05, pm); slat *= mix(0.86, 0.68 + 0.36 * sf, sk);',
    '          float solid = max(sh, 1.0 - inn); col = mix(fc, slat, sh) * solid; add = g * (1.0 - solid); em = 0.0;',
    '          ao = mix(0.8, 1.0, smoothstep(0.0, 0.14, min(r.w - q.y, r.y - abs(q.x))));',
    '        }',
    // does the sun reach this point of the opening?
    '        float lit = 0.0; if (l.z > 0.02) { vec2 e = hp + l.xy * (z / l.z); float o = max(abs(e.x) - r.y, max(r.z - e.y, e.y - r.w)); lit = 1.0 - smoothstep(-0.03, 0.02, o); lit *= clamp((max(dot(nw, hSun), 0.0) + 0.02) / (max(l.z, 0.0) + 0.02), 0.0, 2.5); }',
    '        diffuseColor.rgb = mix(diffuseColor.rgb, col, cov); hLit = mix(1.0, lit, cov); hAO = mix(hAO, ao, cov); hAdd = add * cov;',
    '      }',
    '    }',
    '  }',
    ''].join('\n');
  // Chains onto whatever js/surface.js does to the same material (now or later): the property keeps its hook, ours runs after it.
  function patch(mat) {
    var inner = Object.prototype.hasOwnProperty.call(mat, 'onBeforeCompile') ? mat.onBeforeCompile : null, key = mat.customProgramCacheKey;
    Object.defineProperty(mat, 'onBeforeCompile', { configurable: true, enumerable: false, get: function () { return run; }, set: function (f) { inner = f; } });
    Object.defineProperty(mat, 'customProgramCacheKey', { configurable: true, enumerable: false, get: function () { return function () { return 'house-' + (inner ? key.call(mat) : 'plain'); }; }, set: function (f) { key = f; } });
    function run(sh, r) {
      if (inner) inner.call(mat, sh, r);
      for (var k in U) sh.uniforms[k] = U[k];
      sh.vertexShader = V_PARS + sh.vertexShader.replace('#include <worldpos_vertex>', V_MAIN);
      sh.fragmentShader = F_PARS + sh.fragmentShader
        .replace('#include <alphamap_fragment>', F_MAIN + '#include <alphamap_fragment>')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = hAdd;\n')
        .replace('#include <aomap_fragment>', '  reflectedLight.directDiffuse *= hLit * mix(1.0, hAO, 0.45); reflectedLight.indirectDiffuse *= hAO;\n#include <aomap_fragment>');
    }
  }
  // the 12 numbers of a wall, constant over its four corners (ha.x and ha.y are set per corner)
  function wallAttr(w, height) {
    var L = w.L, st = w.st, dx = w.d[0] - w.a[0], dy = w.d[1] - w.a[1], l = Math.hypot(dx, dy) || 1;
    return { b: [L.nc, L.hw, Math.round(L.sill * 100) + L.wh / 4, -dy / l], c: [w.door == null ? -99 : w.door, w.sp ? w.sp.s + w.sp.floor * 1000 : -1, dx / l, (st.kind === 3 ? 3 : st.kind) + (Math.floor(st.seed * 78.99) + 0.5) / 100], len: l, height: height };
  }

  // ---- roofs ----
  // eaves: the outline pushed out by `d` with mitred corners (polygons run counter-clockwise)
  function offset(P, d) {
    var n = P.length, out = [];
    for (var i = 0; i < n; i++) {
      var p = P[(i + n - 1) % n], q = P[i], r = P[(i + 1) % n], ax = q[0] - p[0], ay = q[1] - p[1], bx = r[0] - q[0], by = r[1] - q[1], al = Math.hypot(ax, ay) || 1, bl = Math.hypot(bx, by) || 1;
      var nx = ay / al + by / bl, ny = -ax / al - bx / bl, nl = Math.hypot(nx, ny); if (nl < 0.2) { nx = ay / al; ny = -ax / al; nl = 1; } nx /= nl; ny /= nl;
      var c = nx * ay / al - ny * ax / al, k = d / Math.max(0.55, c); out.push([q[0] + nx * k, q[1] + ny * k]);
    }
    return out;
  }
  function convex(P, i) { var n = P.length, a = P[(i + n - 1) % n], b = P[i], c = P[(i + 1) % n]; return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]); }
  // out: { p, c, i } position, colour and index lists. ridge(q) -> the ridge point above an outline point, rz = ridge height, z1 = wall top
  function tileRoof(out, P, z1, rz, ridge, rc, wallc, low) {
    var n = P.length, E = offset(P, 0.55), ze = z1 - 0.1, zf = ze - 0.17;
    var quad = function (a, b, c, d, col) { var q = out.p.length / 3; [a, b, c, d].forEach(function (v) { out.p.push(v[0], v[2], -v[1]); out.c.push(col[0], col[1], col[2]); }); out.i.push(q, q + 1, q + 2, q, q + 2, q + 3); };
    var tri = function (a, b, c, col) { var q = out.p.length / 3; [a, b, c].forEach(function (v) { out.p.push(v[0], v[2], -v[1]); out.c.push(col[0], col[1], col[2]); }); out.i.push(q, q + 1, q + 2); };
    var at = function (p, z) { return [p[0], p[1], z]; }, FC = [0.93, 0.92, 0.89], SO = [0.8, 0.78, 0.73], cap = [rc[0] * 1.12, rc[1] * 1.08, rc[2] * 1.05];
    for (var i = 0; i < n; i++) {
      var j = (i + 1) % n, a = E[i], d = E[j], ra = ridge(P[i]), rd = ridge(P[j]);
      tri(at(a, ze), at(d, ze), at(rd, rz), rc); if (Math.hypot(ra[0] - rd[0], ra[1] - rd[1]) > 0.05) tri(at(a, ze), at(rd, rz), at(ra, rz), rc);
      quad(at(a, zf), at(d, zf), at(d, ze), at(a, ze), FC);            // fascia board
      quad(at(P[i], zf), at(P[j], zf), at(d, zf), at(a, zf), SO);            // soffit, seen from below
      if (!low) {            // gutter: a shallow channel hung on the fascia
        var gx = d[1] - a[1], gy = a[0] - d[0], gl = Math.hypot(gx, gy) || 1; gx *= 0.11 / gl; gy *= 0.11 / gl; var a2 = [a[0] + gx, a[1] + gy], d2 = [d[0] + gx, d[1] + gy];
        quad(at(a, ze - 0.12), at(d, ze - 0.12), at(d2, ze - 0.09), at(a2, ze - 0.09), FC); quad(at(a2, ze - 0.09), at(d2, ze - 0.09), at(d2, ze - 0.01), at(a2, ze - 0.01), FC);
      }
      var cv = convex(P, i); if (!low && cv > 0.35) rod(at(a, ze), at(ra, rz), cap);
    }
    // ridge: the span between the two outermost ridge points
    var A = null, B = null, best = 0; for (i = 0; i < n; i++) for (j = i + 1; j < n; j++) { var u = ridge(P[i]), v = ridge(P[j]), dd = Math.hypot(u[0] - v[0], u[1] - v[1]); if (dd > best) { best = dd; A = u; B = v; } }
    if (!low && best > 0.3) rod(at(A, rz), at(B, rz), cap);
    function rod(p, q, col) {            // half-round cap tiles along a hip or ridge: a low five-sided vault
      var dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1, sx = -dy / l, sy = dx / l, prof = [[-0.16, -0.05], [-0.1, 0.07], [0, 0.11], [0.1, 0.07], [0.16, -0.05]];
      for (var k = 0; k < 4; k++) { var a = prof[k], b = prof[k + 1]; quad([p[0] + sx * b[0], p[1] + sy * b[0], p[2] + b[1]], [q[0] + sx * b[0], q[1] + sy * b[0], q[2] + b[1]], [q[0] + sx * a[0], q[1] + sy * a[0], q[2] + a[1]], [p[0] + sx * a[0], p[1] + sy * a[0], p[2] + a[1]], [col[0] * (k === 0 || k === 3 ? 0.85 : 1), col[1] * (k === 0 || k === 3 ? 0.85 : 1), col[2] * (k === 0 || k === 3 ? 0.85 : 1)]); }
    }
  }
  // the inside and the coping of a parapet; the outside is the wall itself, carried up by the caller
  function parapet(out, P, z1, h, col) {
    var n = P.length, I = offset(P, -0.2), O = offset(P, 0.05), CO = [0.9, 0.87, 0.8], z2 = z1 + h;
    var quad = function (a, b, c, d, k) { var q = out.p.length / 3; [a, b, c, d].forEach(function (v) { out.p.push(v[0], v[2], -v[1]); out.c.push(k[0], k[1], k[2]); }); out.i.push(q, q + 1, q + 2, q, q + 2, q + 3); };
    for (var i = 0; i < n; i++) { var j = (i + 1) % n;
      quad([I[j][0], I[j][1], z1], [I[i][0], I[i][1], z1], [I[i][0], I[i][1], z2], [I[j][0], I[j][1], z2], col);
      quad([O[i][0], O[i][1], z2 + 0.06], [O[j][0], O[j][1], z2 + 0.06], [I[j][0], I[j][1], z2 + 0.06], [I[i][0], I[i][1], z2 + 0.06], CO);
      quad([O[i][0], O[i][1], z2 - 0.02], [O[j][0], O[j][1], z2 - 0.02], [O[j][0], O[j][1], z2 + 0.06], [O[i][0], O[i][1], z2 + 0.06], CO); }
  }

  // ---- instanced pieces (front is +z, wall at z = 0, made one metre half width so x scales to the window) ----
  function box(x0, y0, z0, x1, y1, z1, c) { var g = new T3.BoxGeometry(x1 - x0, y1 - y0, z1 - z0); g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); return [g, c]; }
  function sillGeo(merge) { return merge([box(-1.1, -0.07, -0.02, 1.1, 0, 0.13, [0.82, 0.78, 0.7])]); }
  function headGeo(merge) { return merge([box(-1.08, 0, 0, 1.08, 0.2, 0.1, [0.9, 0.89, 0.85]), box(-1.12, 0.2, 0, 1.12, 0.235, 0.14, [0.84, 0.82, 0.77])]); }
  function porchGeo(merge, v) {            // a small roof over the front door: 0 tiled on wooden posts, 1 plastered slab on two columns, 2 slab on brackets
    var L = [], w = 1.25, d = v === 2 ? 1.0 : 1.55, k;
    if (v === 0) { var wood = [0.3, 0.17, 0.09], tile = [0.43, 0.135, 0.075];
      L.push(box(-w + 0.03, 0, d - 0.16, -w + 0.15, 2.34, d - 0.04, wood), box(w - 0.15, 0, d - 0.16, w - 0.03, 2.34, d - 0.04, wood), box(-w, 2.34, d - 0.17, w, 2.48, d - 0.03, wood));
      for (k = -2; k <= 2; k++) { var b = new T3.BoxGeometry(0.07, 0.1, d + 0.25); L.push([b, wood, new T3.Matrix4().makeRotationX(0.27).setPosition(k * 0.56, 2.62, d / 2)]); }
      for (k = 0; k < 9; k++) { var c = new T3.CylinderGeometry(0.15, 0.15, d + 0.4, 6, 1, false); L.push([c, [tile[0] * (0.9 + (k % 3) * 0.08), tile[1] * (0.9 + (k % 3) * 0.08), tile[2]], new T3.Matrix4().makeRotationX(Math.PI / 2 + 0.27).multiply(new T3.Matrix4().makeScale(1, 1, 0.5)).setPosition(-w - 0.05 + k * (2 * w + 0.1) / 8, 2.7, d / 2 + 0.03)]); }
    } else { var pl = [0.94, 0.92, 0.87], st = [0.72, 0.66, 0.54];
      L.push(box(-w - 0.08, 2.42, 0, w + 0.08, 2.6, d + 0.08, pl), box(-w - 0.13, 2.6, 0, w + 0.13, 2.66, d + 0.13, [0.84, 0.8, 0.72]));
      if (v === 1) for (k = -1; k <= 1; k += 2) { L.push(box(k * (w - 0.13) - 0.13, 0, d - 0.26, k * (w - 0.13) + 0.13, 2.42, d, pl), box(k * (w - 0.13) - 0.17, 0, d - 0.3, k * (w - 0.13) + 0.17, 0.5, d + 0.04, st), box(k * (w - 0.13) - 0.17, 2.3, d - 0.3, k * (w - 0.13) + 0.17, 2.42, d + 0.04, [0.84, 0.8, 0.72])); }
      else for (k = -1; k <= 1; k += 2) L.push([new T3.BoxGeometry(0.07, 0.07, 1.05), [0.12, 0.12, 0.13], new T3.Matrix4().makeRotationX(-0.75).setPosition(k * (w - 0.2), 2.08, 0.38)]);
    }
    L.push(box(-0.11, 2.2, 0.02, 0.11, 2.36, 0.12, [0.15, 0.15, 0.16]));
    return merge(L);
  }

  // ---- per frame: camera, sun and sky colour for the glass ----
  if (window.ENG) window.ENG.on('frame', function () {
    var b = window.ENG.boot, g = window.ENG.game; if (!b || !b.sun || !g) return;
    U.hCam.value.copy(b.camera.position); U.hSun.value.copy(b.sun.position).sub(b.sun.target.position).normalize();
    var n = g.wallMat ? Math.min(1, g.wallMat.emissiveIntensity / 0.9) : 0; U.hDay.value = 1 - n;
    if (g.scene.fog) U.hHor.value.copy(g.scene.fog.color); U.hZen.value.copy(b.hemi.color).multiply(ZEN).multiplyScalar(0.12 + 0.6 * (1 - n)); U.hSunC.value.copy(b.sun.color).multiplyScalar(b.sun.intensity);
  });
  var ZEN = new T3.Color(0.42, 0.62, 0.95);
  window.HOUSES = { FL: FL, U: U, style: style, layout: layout, windows: windows, patch: patch, wallAttr: wallAttr, tileRoof: tileRoof, parapet: parapet, offset: offset, sillGeo: sillGeo, headGeo: headGeo, porchGeo: porchGeo };
})();
