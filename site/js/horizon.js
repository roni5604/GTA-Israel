// horizon.js -> window.HORIZON: everything that is seen beyond the detailed world.
//  - the real land round the town: two height grids (Copernicus DEM) coloured with Sentinel-2 images, from the sea to the Samaria ridges
//  - under the town itself a coarse copy of the ground, so far hills stay visible after their detailed chunks are switched off
//  - far houses (plain boxes with their roof colour) and far trees (one point each), which take over where the detailed ones end
//  - water tanks and the high-voltage line, which stand on the skyline
// Data: web/worlds/<town>_far.json, _near.jpg, _far.jpg, _land.jpg (tools/build_town.py). Without them the game looks as it did before.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  var HZ = window.HORIZON = ENG.register('horizon', { ready: false, land: null, FOG: [420, 15000] });
  if (!ENG.enabled('horizon')) { ENG.setStatus('horizon', 'off'); return; }
  var D = null, IMG = {}, group = null, U = { uEye: { value: null }, uLit: { value: null }, uPx: { value: 1 } };

  function img(src) { return new Promise(function (res, rej) { var i = new Image(); i.onload = function () { res(i); }; i.onerror = function () { rej(new Error('no ' + src)); }; i.src = src; }); }
  ENG.before(function (B) {
    return ENG.start('horizon', async function () {
      var id = B.W.meta && B.W.meta.id; if (!id) throw new Error('world without far data');
      var r = await Promise.all([fetch('worlds/' + id + '_far.json').then(function (q) { if (!q.ok) throw new Error('far.json ' + q.status); return q.json(); }), img('worlds/' + id + '_near.jpg'), img('worlds/' + id + '_far.jpg'), img('worlds/' + id + '_land.jpg')]);
      D = r[0]; IMG = { near: r[1], far: r[2], land: r[3] };
      var c = document.createElement('canvas'); c.width = IMG.land.width; c.height = IMG.land.height; var g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(IMG.land, 0, 0);
      HZ.land = { img: IMG.land, w: c.width, h: c.height, px: g.getImageData(0, 0, c.width, c.height).data };            // colour of the ground, read by the terrain painter
      HZ.ready = true;
      B.camera.far = 42000; B.camera.updateProjectionMatrix(); B.scene.fog.near = HZ.FOG[0]; B.scene.fog.far = HZ.FOG[1];
    });
  });

  // colour of the land at a game position, sRGB 0..255
  HZ.color = function (x, y, T) {
    var L = HZ.land, W = (T.nx - 1) * T.cell, Hh = (T.ny - 1) * T.cell, i = Math.max(0, Math.min(L.w - 1, Math.floor((x - T.x0) / W * L.w))), j = Math.max(0, Math.min(L.h - 1, Math.floor((1 - (y - T.y0) / Hh) * L.h))), o = (j * L.w + i) * 4;
    return [L.px[o], L.px[o + 1], L.px[o + 2]];
  };

  function build(B) {
    var T3 = B.THREE, T = B.T, HM = B.HM, W = B.W, LOW = ENG.tier === 'low'; group = new T3.Group(); group.name = 'horizon';
    var tex = function (im) { var t = new T3.Texture(im); t.encoding = T3.sRGBEncoding; t.anisotropy = LOW ? 2 : 8; t.needsUpdate = true; return t; };
    var X0 = T.x0, Y0 = T.y0, X1 = T.x0 + (T.nx - 1) * T.cell, Y1 = T.y0 + (T.ny - 1) * T.cell;
    // scrub and stones: a tiling speckle over the satellite colours, which are blurred from close by
    var cv = document.createElement('canvas'), x2 = cv.getContext('2d'), sd = 7, rn = function () { return (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296; }; cv.width = cv.height = 256; x2.fillStyle = 'rgb(150,150,150)'; x2.fillRect(0, 0, 256, 256);
    for (var q0 = 0; q0 < 2600; q0++) { var big = q0 < 260, v0 = big ? 55 + rn() * 30 : 105 + rn() * 100, px = rn() * 256, py = rn() * 256, rr = big ? 1.5 + rn() * 3 : 0.5 + rn() * 1.3; x2.fillStyle = 'rgba(' + [v0, v0, v0, big ? 0.75 : 0.5].map(function (v, k) { return k < 3 ? v | 0 : v; }) + ')'; for (var ox = -256; ox <= 256; ox += 256) for (var oy = -256; oy <= 256; oy += 256) { if (px + ox < -6 || px + ox > 262 || py + oy < -6 || py + oy > 262) continue; x2.beginPath(); x2.arc(px + ox, py + oy, rr, 0, 7); x2.fill(); } }
    var spk = new T3.CanvasTexture(cv); spk.wrapS = spk.wrapT = T3.RepeatWrapping; spk.anisotropy = LOW ? 2 : 8;
    var detail = function (s) { s.uniforms.uSpk = { value: spk }; s.vertexShader = 'varying vec2 vWp;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vWp = position.xz;'); s.fragmentShader = 'uniform sampler2D uSpk; varying vec2 vWp;\n' + s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n  float land = step(diffuseColor.b, max(diffuseColor.r, diffuseColor.g)); diffuseColor.rgb *= mix(1.0, (0.35 + 1.1 * texture2D(uSpk, vWp / 170.0).g) * (0.5 + 0.85 * texture2D(uSpk, vWp / 23.0).g), land);'); };
    var add = function (pos, uv, idx, map, order) {
      var g = new T3.BufferGeometry(); g.setAttribute('position', new T3.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T3.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
      var mt = new T3.MeshLambertMaterial({ map: map, color: 0xe4e4e4 }), m = new T3.Mesh(g, mt); mt.onBeforeCompile = detail; mt.customProgramCacheKey = function () { return 'horizon'; }; m.matrixAutoUpdate = false; m.frustumCulled = false; m.renderOrder = order; group.add(m); return m;
    };
    // a ring: the height grid without the cells inside [hx0, hx1] x [hy0, hy1], which is on grid lines
    function ring(R, map, hx0, hy0, hx1, hy1, dip) {
      var n = R.n, c = R.cell, pos = [], uv = [], idx = [];
      for (var j = 0; j < n; j++) for (var i = 0; i < n; i++) { var x = R.x0 + i * c, y = R.y0 + j * c, r2 = (x * x + y * y) / 1.2742e7; pos.push(x, R.h_dm[j * n + i] / 10 - r2 - dip, -y); uv.push(i / (n - 1), j / (n - 1)); }            // r2: the curve of the earth
      for (j = 0; j < n - 1; j++) for (i = 0; i < n - 1; i++) { var mx = R.x0 + (i + 0.5) * c, my = R.y0 + (j + 0.5) * c; if (mx > hx0 && mx < hx1 && my > hy0 && my < hy1) continue; var k = j * n + i; idx.push(k, k + 1, k + n + 1, k, k + n + 1, k + n); }
      return add(pos, uv, idx, map, -5);
    }
    HZ.data = D; if (LOW) D.rings = D.rings.map(function (R) {            // phones: every second height, a quarter of the triangles
      var m = (R.n - 1) / 2 + 1, h = []; if (m % 1) return R; for (var j = 0; j < m; j++) for (var i = 0; i < m; i++) h.push(R.h_dm[j * 2 * R.n + i * 2]); return { x0: R.x0, y0: R.y0, cell: R.cell * 2, n: m, h_dm: h };
    });
    var N = D.rings[0], F = D.rings[1], NA = (N.n - 1) * N.cell, tn = tex(IMG.near), tf = tex(IMG.far);
    var sn = function (v, o, c, up) { return o + (up ? Math.ceil((v - o) / c - 1e-6) : Math.floor((v - o) / c + 1e-6)) * c; };
    var gx0 = sn(X0 - 40, N.x0, N.cell), gy0 = sn(Y0 - 40, N.y0, N.cell), gx1 = sn(X1 + 40, N.x0, N.cell, 1), gy1 = sn(Y1 + 40, N.y0, N.cell, 1);
    ring(N, tn, gx0, gy0, gx1, gy1, 0);
    ring(F, tf, sn(N.x0, F.x0, F.cell, 1) + F.cell, sn(N.y0, F.y0, F.cell, 1) + F.cell, sn(N.x0 + NA, F.x0, F.cell) - F.cell, sn(N.y0 + NA, F.y0, F.cell) - F.cell, 12);            // overlaps the near ring by a cell, a little lower
    // the seam between the detailed terrain and the near ring
    var hN = function (x, y) { var u = (x - N.x0) / N.cell, v = (y - N.y0) / N.cell, i = Math.min(N.n - 2, Math.max(0, Math.floor(u))), j = Math.min(N.n - 2, Math.max(0, Math.floor(v))), a = u - i, b = v - j, k = j * N.n + i, h = N.h_dm; return (h[k] * (1 - a) * (1 - b) + h[k + 1] * a * (1 - b) + h[k + N.n] * (1 - a) * b + h[k + N.n + 1] * a * b) / 10 - (x * x + y * y) / 1.2742e7; };
    var P = [], q, st = 20, per = function (x0, y0, x1, y1) { var L = [], nx = Math.ceil((X1 - X0) / st), ny = Math.ceil((Y1 - Y0) / st), i; for (i = 0; i < nx; i++) L.push([x0 + (x1 - x0) * i / nx, y0]); for (i = 0; i < ny; i++) L.push([x1, y0 + (y1 - y0) * i / ny]); for (i = 0; i < nx; i++) L.push([x1 - (x1 - x0) * i / nx, y1]); for (i = 0; i < ny; i++) L.push([x0, y1 - (y1 - y0) * i / ny]); L.push(L[0]); return L; };
    var A = per(X0, Y0, X1, Y1), O = per(gx0, gy0, gx1, gy1), pos = [], uv = [], idx = [];
    for (q = 0; q < A.length; q++) { for (var s = 0; s < 4; s++) { var f = s / 3, x = A[q][0] + (O[q][0] - A[q][0]) * f, y = A[q][1] + (O[q][1] - A[q][1]) * f; pos.push(x, (B.H(A[q][0], A[q][1]) - 0.3) * (1 - f) + hN(O[q][0], O[q][1]) * f, -y); uv.push((x - N.x0) / NA, (y - N.y0) / NA); if (q && s) { var k = q * 4 + s; idx.push(k - 5, k, k - 4, k - 5, k - 1, k); } } }
    add(pos, uv, idx, tn, -4).material.side = T3.DoubleSide;
    // coarse ground under the town: the lowest height of each block, so it never shows through the detailed terrain
    var ST = LOW ? 6 : 4, nx = Math.ceil((T.nx - 1) / ST) + 1, ny = Math.ceil((T.ny - 1) / ST) + 1, i, j; pos = []; uv = []; idx = [];
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) { var ci = Math.min(T.nx - 1, i * ST), cj = Math.min(T.ny - 1, j * ST), lo = 1e9; for (var b = Math.max(0, cj - ST); b <= Math.min(T.ny - 1, cj + ST); b += 2) for (var a = Math.max(0, ci - ST); a <= Math.min(T.nx - 1, ci + ST); a += 2) lo = Math.min(lo, HM[b * T.nx + a]); pos.push(T.x0 + ci * T.cell, Math.min(lo, HM[cj * T.nx + ci]) - 1.2, -(T.y0 + cj * T.cell)); uv.push(ci / (T.nx - 1), cj / (T.ny - 1)); if (i && j) { k = j * nx + i; idx.push(k - nx - 1, k - nx, k, k - nx - 1, k, k - 1); } }
    add(pos, uv, idx, tex(IMG.land), -3);
    B.scene.add(group);
    HZ.near = hN; neighbours(B, T3, LOW); farHouses(B, T3, LOW); farTrees(B, T3, LOW); tall(B, T3);
  }

  // ---- the towns and villages around: every real building outline as a box, with a hipped roof where the roofs are red ----
  function neighbours(B, T3, LOW) {
    var L = HZ.data && HZ.data.houses; if (!L || !L.length) return; var pos = [], col = [], nor = [], idx = [], W = [[0.8, 0.78, 0.72], [0.74, 0.7, 0.62], [0.83, 0.82, 0.79], [0.7, 0.66, 0.6]], TILE = [0.42, 0.15, 0.085], n = L.length / 7, lim = LOW ? 3000 : n;
    for (var k = 0; k < min2(n, lim); k++) {
      var o = k * 7, x = L[o] / 10, y = L[o + 1] / 10, a = L[o + 2] / 10, b = L[o + 3] / 10, t = L[o + 4] * Math.PI / 180, h = L[o + 5] / 10, red = L[o + 6], c = Math.cos(t), s = Math.sin(t), w = W[k * 7 % 4], C = [[-a, -b], [a, -b], [a, b], [-a, b]].map(function (q) { return [x + q[0] * c - q[1] * s, y + q[0] * s + q[1] * c]; }), hs = C.map(function (q) { return HZ.near(q[0], q[1]); }), lo = Math.min.apply(null, hs) - 1.5, g = (hs[0] + hs[1] + hs[2] + hs[3]) / 4 + h, v = 0.9 + (k * 13 % 20) / 100;
      for (var e = 0; e < 4; e++) { var p = C[e], q = C[(e + 1) % 4], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, nx = (q[1] - p[1]) / l, ny = -(q[0] - p[0]) / l, i = pos.length / 3; pos.push(p[0], lo, -p[1], q[0], lo, -q[1], q[0], g, -q[1], p[0], g, -p[1]); for (var z = 0; z < 4; z++) { nor.push(nx, 0, -ny); col.push(w[0] * v, w[1] * v, w[2] * v); } idx.push(i, i + 1, i + 2, i, i + 2, i + 3); }
      if (red) { var rl = Math.max(0, a - b), rz = g + Math.min(2.6, b * 0.5), R1 = [x - rl * c, y - rl * s], R2 = [x + rl * c, y + rl * s], F = [[C[0], C[1], R2, R1], [C[1], C[2], R2, R2], [C[2], C[3], R1, R2], [C[3], C[0], R1, R1]]; F.forEach(function (f, fi) { i = pos.length / 3; pos.push(f[0][0], g, -f[0][1], f[1][0], g, -f[1][1], f[2][0], rz, -f[2][1], f[3][0], rz, -f[3][1]); var mx = (f[0][0] + f[1][0]) / 2 - x, my = (f[0][1] + f[1][1]) / 2 - y, ml = Math.hypot(mx, my) || 1; for (var z = 0; z < 4; z++) { nor.push(mx / ml * 0.45, 0.89, -my / ml * 0.45); col.push(TILE[0] * v, TILE[1] * v, TILE[2] * v); } idx.push(i, i + 1, i + 2, i, i + 2, i + 3); }); }
      else { i = pos.length / 3; C.forEach(function (q) { pos.push(q[0], g, -q[1]); nor.push(0, 1, 0); col.push(0.64 * v, 0.63 * v, 0.59 * v); }); idx.push(i, i + 1, i + 2, i, i + 2, i + 3); }
    }
    var ge = new T3.BufferGeometry(); ge.setAttribute('position', new T3.Float32BufferAttribute(pos, 3)); ge.setAttribute('normal', new T3.Float32BufferAttribute(nor, 3)); ge.setAttribute('color', new T3.Float32BufferAttribute(col, 3)); ge.setIndex(idx); var m = new T3.Mesh(ge, new T3.MeshLambertMaterial({ vertexColors: true })); m.matrixAutoUpdate = false; m.frustumCulled = false; group.add(m); HZ.villages = m;
  }
  function min2(a, b) { return a < b ? a : b; }

  // ---- far houses: one mesh of boxes; a house folds away while its detailed model is drawn ----
  function farHouses(B, T3, LOW) {
    var pos = [], col = [], ctr = [], idx = [], near = (LOW ? 0.6 : 1) * 720, WALL = [0.8, 0.77, 0.7], TILE = [0.42, 0.15, 0.085], FLAT = [0.66, 0.65, 0.61];
    var vert = function (x, y, h, c, k, cx, cy) { pos.push(x, h, -y); col.push(c[0] * k, c[1] * k, c[2] * k); ctr.push(cx, -cy, 1); };
    B.W.buildings.forEach(function (b) {
      var P = b.poly, n = P.length, cx = b.c[0], cy = b.c[1], z0 = b.ground_min - 1, z1 = b.ground + b.height, tile = b.roof === 'tile', i, o; if (b.kind === 'shed' && b.area < 40) return;
      for (i = 0; i < n; i++) { var p = P[i], q = P[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, sh = 0.82 + 0.18 * ((q[1] - p[1]) / l); o = pos.length / 3; vert(p[0], p[1], z0, WALL, sh * 0.8, cx, cy); vert(q[0], q[1], z0, WALL, sh * 0.8, cx, cy); vert(q[0], q[1], z1, WALL, sh, cx, cy); vert(p[0], p[1], z1, WALL, sh, cx, cy); idx.push(o, o + 1, o + 2, o, o + 2, o + 3); }
      if (tile) { var u = b.obb, rh = Math.max(0, u[4] - u[5]), rz = z1 + Math.max(1.1, Math.min(2.6, u[5] * 0.5)); for (i = 0; i < n; i++) { p = P[i]; q = P[(i + 1) % n]; var t1 = Math.max(-rh, Math.min(rh, (p[0] - u[0]) * u[2] + (p[1] - u[1]) * u[3])), t2 = Math.max(-rh, Math.min(rh, (q[0] - u[0]) * u[2] + (q[1] - u[1]) * u[3])); sh = 0.85 + 0.3 * ((i * 37 + (b.area | 0)) % 10) / 10; o = pos.length / 3; vert(p[0], p[1], z1, TILE, sh, cx, cy); vert(q[0], q[1], z1, TILE, sh, cx, cy); vert(u[0] + u[2] * t2, u[1] + u[3] * t2, rz, TILE, sh, cx, cy); vert(u[0] + u[2] * t1, u[1] + u[3] * t1, rz, TILE, sh, cx, cy); idx.push(o, o + 1, o + 2, o, o + 2, o + 3); } }
      else { o = pos.length / 3; for (i = 0; i < n; i++) vert(P[i][0], P[i][1], z1, FLAT, 1, cx, cy); T3.ShapeUtils.triangulateShape(P.map(function (p) { return new T3.Vector2(p[0], p[1]); }), []).forEach(function (t) { idx.push(o + t[0], o + t[1], o + t[2]); }); }
    });
    var g = new T3.BufferGeometry(); g.setAttribute('position', new T3.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new T3.Float32BufferAttribute(col, 3)); g.setAttribute('ctr', new T3.Float32BufferAttribute(ctr, 3)); g.setIndex(idx); g.computeVertexNormals();
    var m = new T3.MeshLambertMaterial({ vertexColors: true }); m.onBeforeCompile = function (s) { s.uniforms.uEye = U.uEye; s.vertexShader = 'uniform vec3 uEye; attribute vec3 ctr;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  if (distance(ctr.xy, uEye.xz) < ' + near.toFixed(1) + ') transformed = vec3(ctr.x, -400.0, ctr.y);'); }; m.customProgramCacheKey = function () { return 'farhouse'; };
    var q = new T3.Mesh(g, m); q.frustumCulled = false; q.matrixAutoUpdate = false; group.add(q); HZ.houses = q;
  }

  // ---- far trees: one round point per tree, sized by distance ----
  function farTrees(B, T3, LOW) {
    var TD = (window.KITS && window.KITS.TREES) || {}, C = { olive: [0.27, 0.31, 0.2], pine: [0.13, 0.22, 0.09], cypress: [0.08, 0.15, 0.07], carob: [0.11, 0.18, 0.08], oak: [0.16, 0.22, 0.09], citrus: [0.12, 0.23, 0.07], ficus: [0.1, 0.2, 0.07], eucalyptus: [0.22, 0.27, 0.16], bushRound: [0.2, 0.2, 0.12], lentisk: [0.13, 0.19, 0.08], sira: [0.24, 0.21, 0.13], broom: [0.2, 0.23, 0.11], casuarina: [0.18, 0.22, 0.16], almond: [0.2, 0.25, 0.12], tipuana: [0.2, 0.27, 0.1] }, pos = [], col = [], i = 0;
    B.W.trees.forEach(function (t) {
      i++; if (LOW && i % 5 > 2) return; var wild = { lentisk: 1, sira: 1, broom: 1 }[t.species]; if (!wild && t.species !== 'bushRound' && window.FLORA && window.FLORA.SHRUB && t.species in window.FLORA.SHRUB) return; var d = wild ? { h: 1.2, r: 0.9 } : TD[t.species] || { h: 5.5, r: 2.5 }, c = C[t.species] || [0.14, 0.22, 0.09], v = 0.8 + ((t.x * 7 + t.y * 13) % 10 + 10) % 10 / 25, w = Math.min(d.r * 2, d.h) * t.s, h = d.h * t.s;
      pos.push(t.x, B.H(t.x, t.y) + Math.max(w * 0.5, h - w * 0.55), -t.y); col.push(c[0] * v, c[1] * v, c[2] * v, w);
    });
    var FT = (HZ.data && HZ.data.trees) || []; for (i = 0; i < FT.length; i += LOW ? 9 : 3) { var fx = FT[i] / 10, fy = FT[i + 1] / 10, fh = FT[i + 2] / 10, fw = Math.max(4, fh * 0.95), k = (i * 7 % 11) / 11; pos.push(fx, HZ.near(fx, fy) + Math.max(fw * 0.5, fh - fw * 0.55), -fy); col.push(0.12 + 0.08 * k, 0.2 + 0.06 * k, 0.09 + 0.05 * k, fw); }
    var g = new T3.BufferGeometry(); g.setAttribute('position', new T3.Float32BufferAttribute(pos, 3)); g.setAttribute('tc', new T3.Float32BufferAttribute(col, 4));
    var un = T3.UniformsUtils.clone(T3.UniformsLib.fog); un.uEye = U.uEye; un.uLit = U.uLit; un.uPx = U.uPx;
    var m = new T3.ShaderMaterial({ uniforms: un, fog: true,
      vertexShader: 'uniform vec3 uEye; uniform float uPx; attribute vec4 tc; varying vec3 vC;\n#include <fog_pars_vertex>\nvoid main() { vC = tc.rgb; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition; float d = max(-mvPosition.z, 1.0); gl_PointSize = clamp(tc.a * uPx / d, 1.0, 40.0); if (distance(position.xz, uEye.xz) < ' + ((LOW ? 0.6 : 1) * 410).toFixed(1) + ') gl_Position = vec4(2.0, 2.0, 2.0, 1.0);\n#include <fog_vertex>\n}',
      fragmentShader: 'uniform vec3 uLit; varying vec3 vC;\n#include <common>\n#include <fog_pars_fragment>\nvoid main() { vec2 q = gl_PointCoord * 2.0 - 1.0; if (dot(q, q) > 1.0) discard; gl_FragColor = vec4(vC * uLit * (1.05 - 0.45 * q.y), 1.0);\n#include <encodings_fragment>\n#include <fog_fragment>\n}' });
    var p = new T3.Points(g, m); p.frustumCulled = false; p.matrixAutoUpdate = false; group.add(p); HZ.trees = p;
  }

  // ---- water tanks and the power line ----
  function tall(B, T3) {
    var L = B.W.tall || [], pale = new T3.MeshLambertMaterial({ color: 0xd9d6cc }), steel = new T3.MeshLambertMaterial({ color: 0x8d9498 }), lm = new T3.LineBasicMaterial({ color: 0x3a3d40 }), G = B.CTX;
    L.forEach(function (q) {
      if (q.kind === 'tank') { var h = q.r > 7 ? 6.5 : 5, g = B.H(q.x, q.y), hit = B.W.buildings.some(function (b) { return Math.hypot(b.c[0] - q.x, b.c[1] - q.y) < q.r * 0.7; }); if (hit) return;
        var m = new T3.Mesh(new T3.CylinderGeometry(q.r, q.r, h + 2, 32), pale), top = new T3.Mesh(new T3.ConeGeometry(q.r + 0.2, 0.9, 32), pale); m.position.set(q.x, g + h / 2 - 1, -q.y); top.position.set(q.x, g + h + 0.45, -q.y); m.castShadow = true; group.add(m, top); if (G && G.addObs) G.addObs(q.x, q.y, 0, q.r * 0.86, q.r * 0.86, 99); return; }
      if (q.kind !== 'line') return; var prev = null, wires = [];
      q.pts.forEach(function (p, i) {
        var a = q.pts[Math.max(0, i - 1)], b = q.pts[Math.min(q.pts.length - 1, i + 1)], an = Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI / 2, h = B.H(p[0], p[1]), H0 = 27, pts = [], S = function (x0, y0, z0, x1, y1, z1) { pts.push([x0, y0, z0, x1, y1, z1]); };
        for (var e = 0; e < 4; e++) { var sx = e & 1 ? 1 : -1, sz = e & 2 ? 1 : -1; S(sx * 2.4, 0, sz * 2.4, sx * 0.5, H0, sz * 0.5); for (var k = 0; k < 6; k++) { var w0 = 2.4 - 1.9 * k / 6, w1 = 2.4 - 1.9 * (k + 1) / 6; if (e < 2) { S(-w0, H0 * k / 6, sx * w0, w1, H0 * (k + 1) / 6, sx * w1); S(sx * w0, H0 * k / 6, -w0, sx * w1, H0 * (k + 1) / 6, w1); } } }
        [17, 21.5, 26].forEach(function (y, k) { var w = k === 1 ? 6 : 4.6; S(-w, y, 0, w, y, 0); S(-w, y, 0, 0, y + 1.6, 0); S(w, y, 0, 0, y + 1.6, 0); });
        var im = new T3.InstancedMesh(new T3.BoxGeometry(1, 1, 1), steel, pts.length), o = new T3.Object3D(), z = new T3.Vector3(0, 0, 1); pts.forEach(function (s, k) { var v = new T3.Vector3(s[3] - s[0], s[4] - s[1], s[5] - s[2]), l = v.length(); o.position.set((s[0] + s[3]) / 2, (s[1] + s[4]) / 2, (s[2] + s[5]) / 2); o.quaternion.setFromUnitVectors(z, v.divideScalar(l)); o.scale.set(0.14, 0.14, l); o.updateMatrix(); im.setMatrixAt(k, o.matrix); });
        im.position.set(p[0], h, -p[1]); im.rotation.y = an; im.frustumCulled = false; group.add(im); if (G && G.addObs) G.addObs(p[0], p[1], 0, 2.5, 2.5, 99);
        var c = Math.cos(an), s = Math.sin(an), arms = []; [[17, 4.6], [21.5, 6], [26, 4.6]].forEach(function (v) { arms.push([p[0] + c * v[1], h + v[0] - 1.6, p[1] + s * v[1]], [p[0] - c * v[1], h + v[0] - 1.6, p[1] - s * v[1]]); });
        if (prev) for (k = 0; k < 6; k++) for (e = 0; e < 12; e++) { var f = e / 12, f2 = (e + 1) / 12, A = prev[k], Z = arms[k], sg = function (t) { return A[1] + (Z[1] - A[1]) * t - 7 * 4 * t * (1 - t); }; wires.push(A[0] + (Z[0] - A[0]) * f, sg(f), -(A[2] + (Z[2] - A[2]) * f), A[0] + (Z[0] - A[0]) * f2, sg(f2), -(A[2] + (Z[2] - A[2]) * f2)); }
        prev = arms;
      });
      if (wires.length) { var wg = new T3.BufferGeometry(); wg.setAttribute('position', new T3.Float32BufferAttribute(wires, 3)); var ln = new T3.LineSegments(wg, lm); ln.frustumCulled = false; group.add(ln); }
    });
  }

  ENG.on('init', function (g) {
    if (!HZ.ready) return; var B = ENG.boot; U.uEye.value = new B.THREE.Vector3(); U.uLit.value = new B.THREE.Color(1, 1, 1); B.CTX = g.CTX;
    try { build(B); } catch (e) { console.error('[horizon]', e); return; }
    var buf = new B.THREE.Vector2(), c = new B.THREE.Color();
    var frame = function () { group.visible = !g.inside; U.uEye.value.copy(B.camera.position); B.renderer.getDrawingBufferSize(buf); U.uPx.value = buf.y / 2 / Math.tan(B.camera.fov * Math.PI / 360); U.uLit.value.copy(B.hemi.color).multiplyScalar(B.hemi.intensity * 0.5).add(c.copy(B.sun.color).multiplyScalar(B.sun.intensity * 0.36)); };
    ENG.on('frame', frame); frame();
  });
})();
