// flora.js -> window.FLORA: the trees and shrubs of the town, with real leaves instead of solid crowns.
// A tree is a trunk with bent branches and a crown made of leaf cards: small textured quads that lie on the clumps of the crown.
// The leaf pictures (broad leaves, olive twigs, pine tufts, cypress sprays, palm fronds, bark...) are drawn here on a canvas.
// FLORA.tree(species, variant 0|1, lod 0|1) has the sizes of KITS.TREES, so trunks, shade and collisions stay the same.
// Everything is written for this game; no models or pictures are used. ?off=flora brings back the simple crowns.
(function () {
  'use strict';
  var ENG = window.ENG, T3 = window.THREE; if (!ENG || !T3) return;
  var FL = window.FLORA = ENG.register('flora', { ready: false }); if (!ENG.enabled('flora')) { ENG.setStatus('flora', 'off'); return; }
  var LOW = ENG.tier === 'low', PI = Math.PI, TAU = PI * 2, sin = Math.sin, cos = Math.cos, max = Math.max, min = Math.min, hyp = Math.hypot;
  var rng = function (s) { s = (s * 2654435761) >>> 0 || 1; return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };

  // ---------------------------------------------------------------- the picture sheet: 5 x 5 tiles
  var TS = LOW ? 128 : 256, N = 5, TILE = { broad: 0, small: 1, olive: 2, pine: 3, cypress: 4, euc: 5, frond: 6, fan: 7, feather: 8, bloom: 9, twig: 10, dead: 11, bark: 12, barkS: 13, barkP: 14, barkE: 15, blade: 16 };
  function sheet() {
    var c = document.createElement('canvas'); c.width = c.height = TS * N; var g = c.getContext('2d', { willReadFrequently: true }), K = TS / 256;
    var tile = function (name, fn) { var i = TILE[name], r = rng(100 + i * 37); g.save(); g.beginPath(); g.rect((i % N) * TS, (i / N | 0) * TS, TS, TS); g.clip(); g.translate((i % N) * TS, (i / N | 0) * TS); g.scale(K, K); fn(r); g.restore(); };
    var grey = function (v, t) { t = t || 0; return 'rgb(' + [v + t, v, v - Math.abs(t) * 1.2].map(function (q) { return max(0, min(255, q | 0)); }) + ')'; };
    // one leaf: from (x, y) along angle a, length l, width w
    var leaf = function (x, y, a, l, w, v, t, vein) { g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = grey(v, t); g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(l * 0.25, -w, l * 0.7, -w * 0.9, l, 0); g.bezierCurveTo(l * 0.7, w * 0.9, l * 0.25, w, 0, 0); g.fill(); if (vein) { g.fillStyle = grey(v * 0.8, t); g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(l * 0.25, w, l * 0.7, w * 0.9, l, 0); g.fill(); g.strokeStyle = grey(v * 1.15, t); g.lineWidth = 1.2; g.beginPath(); g.moveTo(0, 0); g.lineTo(l * 0.95, 0); g.stroke(); } g.restore(); };
    var twigs = function (r, n, len, each) { for (var k = 0; k < n; k++) { var a = k / n * TAU + r() * 0.7, x = 128 + cos(a) * 12, y = 128 + sin(a) * 12, L = len * (0.7 + 0.3 * r()), bend = (r() - 0.5) * 1.1; g.strokeStyle = 'rgb(92,80,62)'; g.lineWidth = 2.6; g.beginPath(); g.moveTo(128, 128); var P = []; for (var s = 0; s <= 8; s++) { var q = a + bend * s / 8; x = 128 + cos(q) * L * s / 8; y = 128 + sin(q) * L * s / 8; P.push([x, y, q]); g.lineTo(x, y); } g.stroke(); each(P, r); } };
    tile('broad', function (r) { for (var p = 0; p < 2; p++) twigs(r, 8, 92, function (P) { for (var s = 1; s < P.length; s++) for (var e = -1; e < 2; e += 2) leaf(P[s][0], P[s][1], P[s][2] + e * (0.7 + r() * 0.5), 30 + r() * 14, 10 + r() * 3, (p ? 150 : 95) + r() * 90, (r() - 0.4) * 22, 1); }); });
    tile('small', function (r) { for (var p = 0; p < 2; p++) twigs(r, 11, 100, function (P) { for (var s = 1; s < P.length; s++) for (var k = 0; k < 4; k++) leaf(P[s][0] + (r() - 0.5) * 12, P[s][1] + (r() - 0.5) * 12, P[s][2] + (r() - 0.5) * 3, 15 + r() * 9, 5.5 + r() * 2, (p ? 140 : 85) + r() * 100, (r() - 0.4) * 24); }); });
    tile('olive', function (r) { for (var p = 0; p < 2; p++) twigs(r, 10, 94, function (P) { for (var s = 1; s < P.length; s++) for (var e = -1; e < 2; e += 2) for (var k = 0; k < 2; k++) leaf(P[s][0], P[s][1], P[s][2] + e * (0.5 + r() * 0.7), 24 + r() * 12, 3.4 + r() * 1.2, r() < 0.3 ? 235 : 120 + r() * 90, (r() - 0.6) * 12); }); });
    tile('pine', function (r) { for (var p = 0; p < 26; p++) { var a = r() * TAU, d = Math.sqrt(r()) * 88, x = 128 + cos(a) * d, y = 128 + sin(a) * d, v = 90 + r() * 120; for (var k = 0; k < 34; k++) { var q = r() * TAU, l = 17 + r() * 19; g.strokeStyle = grey(v * (0.75 + r() * 0.45), (r() - 0.3) * 18); g.lineWidth = 1.7; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + cos(q) * l * 0.6, y + sin(q) * l * 0.6, x + cos(q + 0.15) * l, y + sin(q + 0.15) * l + 2); g.stroke(); } } });
    tile('cypress', function (r) { for (var p = 0; p < 120; p++) { var x = 128 + (r() - 0.5) * 170 * Math.sqrt(r()), y = 236 - r() * 190, l = 26 + r() * 30, a = -PI / 2 + (x - 128) / 170 + (r() - 0.5) * 0.6, v = 80 + r() * 130; for (var s = 0; s < 7; s++) for (var e = -1; e < 2; e++) leaf(x + cos(a) * l * s / 7, y + sin(a) * l * s / 7, a + e * 0.5, 10, 3.4, v * (0.8 + r() * 0.3), (r() - 0.3) * 16); } });
    tile('euc', function (r) { for (var p = 0; p < 130; p++) { var x = 40 + r() * 176, y = 14 + r() * 150, a = PI / 2 + (r() - 0.5) * 0.9; leaf(x, y, a, 44 + r() * 34, 5.5 + r() * 2.5, 100 + r() * 130, (r() - 0.6) * 18, 1); } });
    // palms: the tile runs along the frond, stem at the bottom (v = 0) and tip at the top
    tile('frond', function (r) { g.strokeStyle = 'rgb(168,160,110)'; g.lineWidth = 7; g.beginPath(); g.moveTo(128, 256); g.lineTo(128, 6); g.stroke(); for (var y = 236; y > 6; y -= 3.6) for (var e = -1; e < 2; e += 2) { var k = 1 - Math.abs(y - 130) / 175, l = 118 * max(0.24, k); leaf(128, y, e > 0 ? -0.62 + r() * 0.14 : PI + 0.62 - r() * 0.14, l * (0.9 + r() * 0.14), 3.3, 120 + r() * 110, (r() - 0.4) * 22); } });
    tile('fan', function (r) { g.strokeStyle = 'rgb(150,150,100)'; g.lineWidth = 6; g.beginPath(); g.moveTo(128, 256); g.lineTo(128, 140); g.stroke(); for (var k = 0; k <= 34; k++) { var a = -PI / 2 + (k / 34 - 0.5) * 4.3; leaf(128, 146, a, 108 + r() * 14 - Math.abs(k - 17) * 0.8, 7, 110 + (k % 2) * 45 + r() * 60, (r() - 0.4) * 18, 1); } });
    tile('feather', function (r) { for (var p = 0; p < 2; p++) twigs(r, 9, 112, function (P) { for (var s = 1; s < P.length; s++) for (var e = -1; e < 2; e += 2) { var a = P[s][2] + e * 1.05; for (var k = 0; k < 7; k++) for (var f = -1; f < 2; f += 2) leaf(P[s][0] + cos(a) * k * 5, P[s][1] + sin(a) * k * 5, a + f * 0.9, 8, 2.6, (p ? 150 : 100) + r() * 90, (r() - 0.4) * 20); } }); });
    tile('bloom', function (r) { for (var p = 0; p < 150; p++) { var a = r() * TAU, d = Math.sqrt(r()) * 104, x = 128 + cos(a) * d, y = 128 + sin(a) * d, v = 130 + r() * 120, z = 6 + r() * 7; for (var k = 0; k < 5; k++) { g.fillStyle = grey(v * (0.85 + r() * 0.2)); g.beginPath(); g.ellipse(x + cos(k * 1.257) * z * 0.6, y + sin(k * 1.257) * z * 0.6, z * 0.62, z * 0.45, k * 1.257, 0, TAU); g.fill(); } g.fillStyle = grey(250, 5); g.beginPath(); g.arc(x, y, z * 0.18, 0, TAU); g.fill(); } });
    tile('twig', function (r) { for (var p = 0; p < 26; p++) { var x = 128 + (r() - 0.5) * 60, a = -PI / 2 + (r() - 0.5) * 2, l = 110 + r() * 90; g.strokeStyle = 'rgb(120,104,80)'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(x, 250); g.lineTo(x + cos(a) * l, 250 + sin(a) * l); g.stroke(); for (var s = 0.25; s < 1; s += 0.05) leaf(x + cos(a) * l * s, 250 + sin(a) * l * s, a + (r() - 0.5) * 2.6, 9 + r() * 8, 3 + r() * 2, 100 + r() * 130, (r() - 0.3) * 24); } });
    tile('blade', function (r) { for (var k = 0; k < 90; k++) { var x = 20 + r() * 216, l = 90 + r() * 150, b = (r() - 0.5) * 90, v = 110 + r() * 130; g.strokeStyle = grey(v, 6); g.lineWidth = 2.2 + r() * 2.4; g.beginPath(); g.moveTo(x, 258); g.quadraticCurveTo(x + b * 0.2, 256 - l * 0.6, x + b, 256 - l); g.stroke(); if (r() < 0.35) leaf(x + b, 256 - l + 4, -PI / 2 + b / 120, 22, 4, v + 20, 10); } });
    tile('dead', function (r) { for (var k = 0; k < 70; k++) leaf(20 + r() * 216, r() * 40, PI / 2 + (r() - 0.5) * 0.3, 150 + r() * 70, 6, 110 + r() * 110, 16); });
    var bark = function (name, base, fn) { tile(name, function (r) { g.fillStyle = grey(base); g.fillRect(0, 0, 256, 256); fn(r); }); };
    bark('bark', 128, function (r) { for (var k = 0; k < 420; k++) { var x = r() * 256, y = r() * 256, v = 60 + r() * 150; g.strokeStyle = grey(v, 4); g.lineWidth = 2 + r() * 5; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + (r() - 0.5) * 14, y + 18, x + (r() - 0.5) * 10, y + 26 + r() * 40); g.stroke(); } });
    bark('barkS', 165, function (r) { for (var k = 0; k < 240; k++) { g.fillStyle = 'rgba(' + (r() < 0.5 ? '60,55,50,' : '240,236,225,') + (0.05 + r() * 0.13) + ')'; g.beginPath(); g.ellipse(r() * 256, r() * 256, 5 + r() * 24, 2 + r() * 6, (r() - 0.5) * 0.4, 0, TAU); g.fill(); } });
    bark('barkP', 130, function (r) { for (var y = 0; y < 256; y += 16) { g.fillStyle = grey(72 + r() * 24, 6); g.fillRect(0, y, 256, 4 + r() * 3); for (var x = (y / 16 % 2) * 16; x < 256; x += 32) { g.fillStyle = grey(120 + r() * 70, 8); g.beginPath(); g.moveTo(x, y + 15); g.lineTo(x + 16, y + 3); g.lineTo(x + 32, y + 15); g.fill(); } } });
    bark('barkE', 188, function (r) { for (var k = 0; k < 90; k++) { g.fillStyle = 'rgba(' + (r() < 0.6 ? '120,104,86,' : '250,246,236,') + (0.12 + r() * 0.25) + ')'; g.beginPath(); g.ellipse(r() * 256, r() * 256, 6 + r() * 12, 20 + r() * 50, (r() - 0.5) * 0.3, 0, TAU); g.fill(); } });
    // clear pixels get the mean colour of their tile, so small versions of the picture have no dark rim
    var d = g.getImageData(0, 0, TS * N, TS * N), px = d.data, W = TS * N;
    for (var i = 0; i < N * N; i++) { var ox = (i % N) * TS, oy = (i / N | 0) * TS, m = [0, 0, 0, 0], x, y, o; for (y = 0; y < TS; y++) for (x = 0; x < TS; x++) { o = ((oy + y) * W + ox + x) * 4; if (px[o + 3] > 128) { m[0] += px[o]; m[1] += px[o + 1]; m[2] += px[o + 2]; m[3]++; } } if (!m[3]) continue; for (y = 0; y < TS; y++) for (x = 0; x < TS; x++) { o = ((oy + y) * W + ox + x) * 4; if (px[o + 3] < 40) { px[o] = m[0] / m[3]; px[o + 1] = m[1] / m[3]; px[o + 2] = m[2] / m[3]; } } }
    var flip = new Uint8Array(px.length); for (y = 0; y < W; y++) flip.set(px.subarray(y * W * 4, (y + 1) * W * 4), (W - 1 - y) * W * 4);
    var t = new T3.DataTexture(flip, W, W, T3.RGBAFormat); t.encoding = T3.sRGBEncoding; t.magFilter = T3.LinearFilter; t.minFilter = T3.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = LOW ? 2 : 4; t.needsUpdate = true; return t;
  }

  // ---------------------------------------------------------------- geometry
  function B() { this.p = []; this.n = []; this.c = []; this.u = []; }
  B.prototype.quad = function (a, b, c, d, na, nb, nc, nd, ca, cb, cc, cd, tile, u0, v0, u1, v1) {            // a b c d: (u0 v0) (u1 v0) (u1 v1) (u0 v1)
    var tx = tile % N, ty = N - 1 - (tile / N | 0), e = 0.012, U = function (u, v) { return [(tx + e + u * (1 - 2 * e)) / N, (ty + e + v * (1 - 2 * e)) / N]; }, A = U(u0, v0), Bb = U(u1, v0), C = U(u1, v1), D = U(u0, v1);
    this.p.push.apply(this.p, a.concat(b, c, a, c, d)); this.n.push.apply(this.n, na.concat(nb, nc, na, nc, nd)); this.c.push.apply(this.c, ca.concat(cb, cc, ca, cc, cd)); this.u.push.apply(this.u, A.concat(Bb, C, A, C, D));
  };
  B.prototype.build = function () { var g = new T3.BufferGeometry(), f = function (a, k) { return new T3.Float32BufferAttribute(a, k); }; g.setAttribute('position', f(this.p, 3)); g.setAttribute('normal', f(this.n, 3)); g.setAttribute('color', f(this.c, 3)); g.setAttribute('uv', f(this.u, 2)); g.computeBoundingSphere(); return g; };
  var add = function (a, b, k) { k = k == null ? 1 : k; return [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]; }, nrm = function (a) { var l = hyp(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }, crs = function (a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; };
  var lin = function (h) { return [16, 8, 0].map(function (s) { return Math.pow(((h >> s) & 255) / 255, 2.2) * 2; }); }, mul = function (c, k) { return [c[0] * k, c[1] * k, c[2] * k]; }, mix = function (a, b, k) { return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; };

  // (colours are doubled: the pictures are grey, about half as bright as white)
  // a bent tube through points P with radii R
  function tube(g, P, R, sides, col, tile, vk) {
    var rings = [], L = 0; for (var i = 0; i < P.length; i++) { var d = nrm(add(P[min(P.length - 1, i + 1)], P[max(0, i - 1)], -1)), s = nrm(crs(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), t = crs(d, s), ring = []; if (i) L += hyp(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1], P[i][2] - P[i - 1][2]); for (var k = 0; k <= sides; k++) { var a = k / sides * TAU, n = add(mul(s, cos(a)), t, sin(a)); ring.push([add(P[i], n, R[i]), n]); } rings.push([ring, L]); }
    for (i = 0; i < rings.length - 1; i++) { var v0 = (rings[i][1] * vk) % 1, v1 = min(1, v0 + (rings[i + 1][1] - rings[i][1]) * vk), c0 = i ? col : mul(col, 0.62); for (k = 0; k < sides; k++) { var A = rings[i][0], C = rings[i + 1][0]; g.quad(A[k][0], A[k + 1][0], C[k + 1][0], C[k][0], A[k][1], A[k + 1][1], C[k + 1][1], C[k][1], c0, c0, col, col, tile, k / sides, v0, (k + 1) / sides, v1); } }
  }
  // the crown: clumps [x, y, z, rx, ry] covered with cards
  function crown(g, cl, o, r, lod) {
    var area = 0, top = -1e9, bot = 1e9, mid = [0, 0, 0]; cl.forEach(function (q) { area += q[3] * (q[3] + q[4]); top = max(top, q[1] + q[4]); bot = min(bot, q[1] - q[4]); mid = add(mid, q, 1 / cl.length); });
    var want = (lod ? (o.n1 || 34) * (LOW ? 1 : 1.3) : (o.n || 230) * (LOW ? 0.5 : 1)), size = o.size * (lod ? (o.k1 || 2) * (LOW ? 1.05 : 0.95) : LOW ? 1.3 : 1);
    cl.forEach(function (q) {
      var m = max(lod ? 2 : 6, Math.round(want * q[3] * (q[3] + q[4]) / area)), off = r() * 6;
      for (var i = 0; i < m; i++) {
        var y = 1 - 2 * (i + 0.5) / m, a = i * 2.39996 + off, w = Math.sqrt(1 - y * y), dir = [cos(a) * w, y, sin(a) * w], inner = i % 5 === 4 && !lod, k = inner ? 0.45 : 0.78 + r() * 0.24;
        if (y < -0.55 && r() < 0.5) continue;
        var c = [q[0] + dir[0] * q[3] * k, q[1] + dir[1] * q[4] * k, q[2] + dir[2] * q[3] * k], z = size * (0.78 + r() * 0.44) * (inner ? 1.25 : 1);
        var out = nrm([dir[0] / q[3], dir[1] / q[4], dir[2] / q[3]]), face = nrm(add(out, [r() - 0.5, r() - 0.5, r() - 0.5], lod ? 0.5 : o.loose == null ? 1.3 : o.loose)), up = o.up ? [0, 1, 0] : nrm([r() - 0.5, r() - 0.5, r() - 0.5]);
        if (o.up) face = nrm([face[0], face[1] * 0.25, face[2]]); if (o.flat) face = nrm([face[0] * 0.55, Math.abs(face[1]) + 0.45, face[2] * 0.55]);
        var s = nrm(crs(up, face)), t = crs(face, s); if (o.up === 2) { var an = (r() - 0.5) * 0.7, s2 = add(mul(s, cos(an)), t, sin(an)); t = add(mul(t, cos(an)), s, -sin(an)); s = s2; }
        var blossom = o.bloom && !inner && y > -0.2 && r() < o.bloom, hk = (c[1] - bot) / (top - bot || 1), v = (inner ? 0.48 : 0.74 + 0.3 * hk) * (0.82 + r() * 0.36) * (0.8 + 0.2 * y), base = blossom ? o.flower : mix(o.c0, o.c1, min(1, max(0, hk * 0.55 + r() * 0.6 + y * 0.15)));
        var cb = mul(base, v * 0.8), ct = mul(base, v * 1.12), N0 = nrm(add(add(out, nrm(add(c, mid, -1)), 0.8), [0, 0.7, 0])), h = z / 2, tl = TILE[blossom ? 'bloom' : o.tile], fl = r() < 0.5;
        g.quad(add(add(c, s, -h), t, -h), add(add(c, s, h), t, -h), add(add(c, s, h), t, h), add(add(c, s, -h), t, h), N0, N0, N0, N0, cb, cb, ct, ct, tl, fl ? 1 : 0, 0, fl ? 0 : 1, 1);
      }
    });
  }
  var lean = function (h, dx, dz, n, w, r) { var P = [], a = r() * 6; for (var i = 0; i <= n; i++) { var k = i / n; P.push([dx * k * k + sin(k * 3 + a) * w * k, h * k - (i ? 0 : 0.35), dz * k * k + cos(k * 2.6 + a) * w * k]); } return P; };
  // trunk, one branch to every clump, crown
  function plant(o, v, lod, r) {
    var g = new B(), th = o.trunk, sd = lod ? 4 : 7, bc = lin(o.bark || 0x8a7460), bt = TILE[o.barkT || 'bark'], ax = o.lean ? (r() - 0.5) * o.lean : 0, az = o.lean ? (r() - 0.5) * o.lean : 0, P = lean(th, ax, az, lod ? 2 : 5, lod ? 0 : o.wob || 0.08, r), tp = P[P.length - 1], n = P.length;
    var cl = o.crown(r).map(function (q) { return [q[0] + tp[0], q[1], q[2] + tp[2], q[3], q[4]]; });
    if (lod) { var cm = cl.reduce(function (a, q) { return max(a, q[1]); }, 0); P.push([tp[0], th + (cm - th) * 0.6, tp[2]]); n++; }
    var stems = o.stems || 1; for (var s = 0; s < (lod ? 1 : stems); s++) { var a = s / stems * TAU, d = stems > 1 ? o.r0 * 0.8 : 0; tube(g, P.map(function (p, i) { var k = 1 + i / n * (stems > 1 ? 2 : 0); return [p[0] + cos(a) * d * k, p[1], p[2] + sin(a) * d * k]; }), P.map(function (p, i) { return o.r0 * (i ? 1 : 1.45) * (1 - i / n * (o.taper || 0.35)) * (stems > 1 ? 0.7 : 1); }), sd, bc, bt, o.vk || 0.35); }
    if (!lod) cl.forEach(function (q, i) { if (o.noBranch || (LOW && i % 2)) return; var e = [q[0], q[1] - q[4] * 0.25, q[2]], l = hyp(e[0] - tp[0], e[1] - tp[1], e[2] - tp[2]); if (l < 0.5) return; var from = o.along ? P[min(n - 1, max(2, Math.round((n - 1) * (e[1] / th) * 0.86)))] : tp, m = [from[0] + (e[0] - from[0]) * 0.55, from[1] + (e[1] - from[1]) * (o.along ? 0.35 : 0.5) - 0.05, from[2] + (e[2] - from[2]) * 0.55]; m = add(m, [r() - 0.5, r() * 0.4, r() - 0.5], l * 0.12); var b0 = o.r0 * (o.br || 0.42); tube(g, [from, m, e], [b0, b0 * 0.62, b0 * 0.2], 5, bc, bt, 0.5); });
    crown(g, cl, o, r, lod); return g.build();
  }
  // clumps on a dome: n round the rim, one or more in the middle
  var dome = function (y, R, ry, n, c, cy, o) { o = o || {}; return function (r) { var L = [], a0 = r() * 6; for (var i = 0; i < n; i++) { var a = a0 + (i + (r() - 0.5) * 0.5) / n * TAU, d = R * (o.d || 0.62) * (0.85 + r() * 0.3), q = R * c * (0.85 + r() * 0.3); L.push([cos(a) * d, y + (r() - 0.5) * (o.jy || 0.5) * ry, sin(a) * d, q, q * cy]); } for (i = 0; i < (o.m || 1); i++) L.push([(r() - 0.5) * R * 0.5, y + ry * (o.top || 0.75), (r() - 0.5) * R * 0.5, R * c * 1.15, R * c * 1.15 * cy]); return L; }; };

  var SPEC = {
    olive: function (v) { return { trunk: v ? 1.5 : 1.7, r0: 0.32, wob: 0.28, bark: 0x857868, br: 0.5, vk: 0.5, tile: 'olive', size: 1.15, n: 250, c0: lin(0x4c5a40), c1: lin(0x98a582), crown: dome(v ? 2.9 : 3.2, v ? 3.5 : 2.9, 1.1, v ? 7 : 6, 0.42, 0.78, { m: 2 }) }; },
    pine: function (v) { return { trunk: v ? 7.4 : 8.6, r0: 0.27, wob: 0.35, lean: 2.4, taper: 0.55, bark: 0x7d6a5a, br: 0.36, along: 1, tile: 'pine', size: 1.75, n: 270, n1: 40, k1: 1.8, flat: 1, loose: 1, c0: lin(0x2c4a2a), c1: lin(0x6f8f48), crown: function (r) { var L = [], H = v ? 10.2 : 11.4, R = v ? 3.6 : 4.0, a = r() * 6; for (var i = 0; i < 9; i++) { var k = i / 8, d = R * (1 - k * 0.72) * (0.65 + r() * 0.35); a += 2.4 + r() * 0.4; var q = 1.75 - k * 0.35 + r() * 0.3; L.push([cos(a) * d, H * (0.56 + 0.38 * k), sin(a) * d, q, q * 0.48]); } L.push([0, H * 0.95, 0, 1.7, 0.95]); return L; } }; },
    cypress: function (v) { return { trunk: 1.4, r0: 0.16, noBranch: 1, bark: 0x6e5f50, tile: 'cypress', size: v ? 1.35 : 1.3, n: 210, n1: 30, k1: 1.7, up: 2, loose: 0.5, c0: lin(0x1f3524), c1: lin(0x456238), crown: function () { var L = [], H = v ? 8.6 : 11, R = v ? 1.15 : 0.98; for (var i = 0; i < 7; i++) { var k = i / 6; L.push([0, 1.1 + (H - 2.0) * k, 0, R * [0.72, 0.98, 1, 0.93, 0.78, 0.55, 0.26][i], H / 7.5]); } return L; } }; },
    ficus: function (v) { return v ? { trunk: 3.0, r0: 0.2, bark: 0xa09a90, barkT: 'barkS', tile: 'broad', size: 1.15, n: 200, c0: lin(0x1d4420), c1: lin(0x5f9440), crown: dome(4.7, 2.7, 1.2, 6, 0.55, 0.9, { d: 0.5 }) } : { trunk: 2.7, r0: 0.42, wob: 0.14, bark: 0x9a948a, barkT: 'barkS', br: 0.5, tile: 'broad', size: 1.5, n: 300, n1: 40, c0: lin(0x1a3f1d), c1: lin(0x568a3a), crown: dome(5.2, 5.0, 2.6, 8, 0.42, 0.85, { m: 3 }) }; },
    jacaranda: function (v) { return { trunk: 2.5, r0: 0.25, wob: 0.2, bark: 0x7d7264, br: 0.5, tile: 'feather', size: 1.5, n: 230, c0: lin(0x3a6530), c1: lin(0x86ad58), bloom: 0.34, flower: lin(0x9a84d8), crown: dome(v ? 4.7 : 5.6, v ? 4.5 : 4.2, 1.8, 7, 0.38, 0.62, { m: 2 }) }; },
    poinciana: function (v) { return { trunk: 2.2, r0: 0.28, wob: 0.2, bark: 0x857b70, barkT: 'barkS', br: 0.5, tile: 'feather', size: 1.5, n: 230, flat: 1, c0: lin(0x33602c), c1: lin(0x79a84c), bloom: 0.22, flower: lin(0xdc4a26), crown: dome(v ? 3.8 : 4.3, v ? 5.2 : 4.9, 0.9, 8, 0.36, 0.42, { m: 3 }) }; },
    citrus: function (v) { return { trunk: 0.9, r0: 0.1, bark: 0x7c6f5e, tile: 'broad', size: 0.62, n: 170, n1: 22, k1: 2.1, c0: lin(0x1c4a22), c1: lin(0x4f8a34), bloom: 0.05, flower: lin(0xf0922a), crown: dome(1.9, v ? 1.2 : 1.55, v ? 1.1 : 0.8, 5, 0.6, 0.95, { d: 0.5 }) }; },
    carob: function (v) { return { trunk: 1.6, r0: 0.34, stems: 2, wob: 0.22, bark: 0x6f6458, br: 0.5, tile: 'broad', size: 1.25, n: 300, n1: 40, c0: lin(0x1c3a1e), c1: lin(0x4b7434), crown: dome(v ? 3.0 : 3.4, v ? 4.6 : 4.1, 1.7, 8, 0.44, 0.72, { m: 3 }) }; },
    eucalyptus: function (v) { return { trunk: v ? 9 : 11, r0: 0.36, wob: 0.4, lean: 1.4, taper: 0.55, bark: 0xcbbfae, barkT: 'barkE', vk: 0.2, br: 0.34, along: 1, tile: 'euc', size: 2.1, n: 260, n1: 40, k1: 1.7, up: 1, c0: lin(0x4a6448), c1: lin(0x93a878), crown: function (r) { var L = [], H = v ? 14.6 : 16.7, a = r() * 6; for (var i = 0; i < 9; i++) { var k = i / 8, d = (v ? 3.0 : 2.7) * (1 - k * 0.7) * (0.6 + r() * 0.4); a += 2.4; var q = 1.75 - k * 0.3 + r() * 0.4; L.push([cos(a) * d, H * (0.46 + 0.42 * k), sin(a) * d, q, q * 1.05]); } return L; } }; },
    oak: function (v) { return { trunk: 2.6, r0: 0.38, wob: 0.24, bark: 0x6c6054, br: 0.5, tile: 'small', size: 1.45, n: 290, n1: 40, c0: lin(0x2b4a22), c1: lin(0x73944a), crown: dome(v ? 4.7 : 5.2, v ? 5.0 : 4.5, 2.5, 8, 0.42, 0.8, { m: 3 }) }; },
    pomegranate: function () { return { trunk: 0.8, r0: 0.11, stems: 3, bark: 0x80705e, tile: 'small', size: 0.72, n: 150, n1: 20, c0: lin(0x36602a), c1: lin(0x86a848), bloom: 0.07, flower: lin(0xc8371f), crown: dome(1.8, 1.35, 0.8, 5, 0.55, 0.95, { d: 0.5 }) }; },
    bougainTree: function (v) { return { trunk: 1.0, r0: 0.09, stems: 2, bark: 0x7a6a58, tile: 'small', size: 0.8, n: 170, n1: 22, c0: lin(0x2d5626), c1: lin(0x6c9440), bloom: 0.62, flower: lin(v ? 0xd23a92 : 0xb8307c), crown: dome(2.2, 1.7, 0.9, 6, 0.5, 0.85, { d: 0.55 }) }; },
    // more garden, street and wild trees
    almond: function (v) { return { trunk: 1.3, r0: 0.16, wob: 0.2, bark: 0x5f5248, br: 0.5, tile: 'small', size: 0.95, n: 170, n1: 24, c0: lin(0x3c5c2e), c1: lin(0x8fae5c), bloom: v ? 0.5 : 0.12, flower: lin(0xf3d3dc), crown: dome(2.9, 2.2, 1.3, 6, 0.46, 0.85, { m: 2 }) }; },
    fig: function (v) { return { trunk: 0.9, r0: 0.2, stems: 3, wob: 0.24, bark: 0xa8a196, barkT: 'barkS', br: 0.55, tile: 'broad', size: 1.5, n: 150, n1: 26, c0: lin(0x2f5a28), c1: lin(0x82aa4c), crown: dome(v ? 2.3 : 2.7, v ? 3.2 : 2.7, 1.1, 7, 0.42, 0.75, { m: 2 }) }; },
    mulberry: function (v) { return { trunk: 2.0, r0: 0.26, wob: 0.12, bark: 0x7a6a56, br: 0.5, tile: 'broad', size: 1.2, n: 230, n1: 34, c0: lin(0x2c6126), c1: lin(0x7fb84a), crown: dome(v ? 4.0 : 4.5, v ? 3.4 : 3.0, 1.6, 7, 0.46, 0.9, { m: 2 }) }; },
    bauhinia: function (v) { return { trunk: 1.8, r0: 0.18, wob: 0.2, bark: 0x7b6f62, br: 0.5, tile: 'broad', size: 0.95, n: 200, n1: 28, c0: lin(0x35602f), c1: lin(0x86ac5a), bloom: 0.36, flower: lin(v ? 0xe6a6cf : 0xc65a9e), crown: dome(3.9, 2.7, 1.4, 7, 0.44, 0.85, { m: 2 }) }; },
    redbud: function () { return { trunk: 1.2, r0: 0.14, stems: 2, wob: 0.22, bark: 0x5c4f47, br: 0.5, tile: 'small', size: 0.9, n: 180, n1: 24, c0: lin(0x3f6238), c1: lin(0x86a65e), bloom: 0.62, flower: lin(0xcf5c98), crown: dome(3.0, 2.1, 1.2, 6, 0.46, 0.85, { m: 2 }) }; },
    tipuana: function (v) { return { trunk: 3.0, r0: 0.36, wob: 0.26, bark: 0x5e5348, br: 0.5, tile: 'feather', size: 1.6, n: 270, n1: 40, flat: 1, c0: lin(0x3a6a2e), c1: lin(0x8fb84e), bloom: 0.12, flower: lin(0xeccb62), crown: dome(v ? 6.4 : 7.2, v ? 5.6 : 5.0, 1.8, 8, 0.38, 0.6, { m: 3 }) }; },
    melia: function (v) { return { trunk: 2.6, r0: 0.24, wob: 0.14, bark: 0x6d5f52, br: 0.5, tile: 'feather', size: 1.35, n: 220, n1: 32, c0: lin(0x2f5c2a), c1: lin(0x76a048), bloom: 0.08, flower: lin(0xc9b45e), crown: dome(v ? 5.2 : 5.9, 3.5, 1.7, 7, 0.42, 0.75, { m: 2 }) }; },
    grevillea: function (v) { return { trunk: v ? 8 : 9.5, r0: 0.26, lean: 0.5, taper: 0.6, bark: 0x6a5e52, br: 0.3, along: 1, tile: 'feather', size: 1.35, n: 230, n1: 34, k1: 1.8, c0: lin(0x43603c), c1: lin(0x8fa670), bloom: 0.09, flower: lin(0xe08a24), crown: function (r) { var L = [], H = v ? 12 : 14, a = r() * 6; for (var i = 0; i < 9; i++) { var k = i / 8, d = 1.7 * (1 - k * 0.8); a += 2.4; var q = 1.6 - k * 0.65 + r() * 0.25; L.push([cos(a) * d, H * (0.3 + 0.62 * k), sin(a) * d, q, q * 0.95]); } return L; } }; },
    casuarina: function (v) { return { trunk: v ? 9 : 11, r0: 0.24, lean: 0.7, taper: 0.6, bark: 0x6b6058, br: 0.28, along: 1, tile: 'pine', size: 1.5, n: 230, n1: 34, k1: 1.8, up: 1, loose: 1, c0: lin(0x3c4f3a), c1: lin(0x82947a), crown: function (r) { var L = [], H = v ? 13.5 : 16, a = r() * 6; for (var i = 0; i < 9; i++) { var k = i / 8, d = 1.5 * (1 - k * 0.75); a += 2.4; var q = 1.45 - k * 0.55 + r() * 0.3; L.push([cos(a) * d, H * (0.28 + 0.64 * k), sin(a) * d, q, q * 1.3]); } return L; } }; },
    acaciaBlue: function (v) { return { trunk: 0.9, r0: 0.14, stems: 3, wob: 0.3, bark: 0x7a6d60, br: 0.5, tile: 'olive', size: 1.1, n: 190, n1: 26, c0: lin(0x476044), c1: lin(0x93a97c), bloom: v ? 0.34 : 0.1, flower: lin(0xe3bd30), crown: dome(2.8, 2.7, 1.2, 7, 0.44, 0.8, { m: 2 }) }; },
    avocado: function (v) { return { trunk: 1.7, r0: 0.24, bark: 0x7d7062, br: 0.5, tile: 'broad', size: 1.3, n: 240, n1: 34, c0: lin(0x1b4420), c1: lin(0x4f8238), crown: dome(v ? 4.0 : 4.6, 2.9, 2.0, 7, 0.5, 1.0, { m: 3 }) }; },
    loquat: function () { return { trunk: 1.2, r0: 0.13, bark: 0x85786a, br: 0.5, tile: 'broad', size: 1.2, n: 130, n1: 22, c0: lin(0x27512a), c1: lin(0x6c9550), bloom: 0.06, flower: lin(0xeaa43a), crown: dome(2.7, 1.8, 1.0, 6, 0.5, 0.9, { d: 0.5 }) }; },
    plane: function (v) { return { trunk: 3.4, r0: 0.38, wob: 0.18, bark: 0xc2bba4, barkT: 'barkE', vk: 0.2, br: 0.45, tile: 'broad', size: 1.6, n: 300, n1: 42, c0: lin(0x37662c), c1: lin(0x92b85a), crown: dome(v ? 6.8 : 7.8, 4.1, 3.0, 8, 0.44, 0.95, { m: 3 }) }; },
    terebinth: function (v) { return { trunk: 1.8, r0: 0.3, stems: 2, wob: 0.22, bark: 0x665a4e, br: 0.5, tile: 'small', size: 1.15, n: 240, n1: 34, c0: lin(0x34522a), c1: lin(v ? 0x9a7a44 : 0x7f9a48), crown: dome(3.8, 3.3, 1.6, 7, 0.45, 0.8, { m: 2 }) }; },
    bottlebrush: function () { return { trunk: 1.1, r0: 0.12, stems: 2, wob: 0.22, bark: 0x6f6254, br: 0.5, tile: 'olive', size: 0.95, n: 170, n1: 24, c0: lin(0x3a5a34), c1: lin(0x83a062), bloom: 0.3, flower: lin(0xc62a2a), crown: dome(2.6, 1.9, 1.1, 6, 0.48, 1.0, { d: 0.55 }) }; },
    // shrubs: gardens, verges and the wild hillside
    oleander: function (v) { return { trunk: 0.3, r0: 0.05, stems: 3, noBranch: 1, bark: 0x7d705c, tile: 'olive', size: 0.85, n: 110, n1: 15, k1: 1.9, up: 1, c0: lin(0x32582e), c1: lin(0x7d9f56), bloom: 0.36, flower: lin(v ? 0xf2e9e4 : 0xdc6c98), crown: dome(1.25, 0.95, 0.7, 5, 0.62, 1.15, { d: 0.45 }) }; },
    rosemary: function () { return { trunk: 0.1, r0: 0.02, noBranch: 1, tile: 'twig', size: 0.6, n: 48, n1: 9, k1: 1.8, up: 1, loose: 0.6, c0: lin(0x3e5442), c1: lin(0x8a9f84), bloom: 0.1, flower: lin(0x9a9cc4), crown: dome(0.36, 0.55, 0.2, 4, 0.62, 0.75, { d: 0.42 }) }; },
    lantana: function (v) { return { trunk: 0.1, r0: 0.02, noBranch: 1, tile: 'small', size: 0.5, n: 72, n1: 11, k1: 1.9, c0: lin(0x2f5a28), c1: lin(0x78a04a), bloom: 0.4, flower: lin(v ? 0xe9b83a : 0xe2702e), crown: dome(0.42, 0.62, 0.22, 5, 0.58, 0.75, { d: 0.45 }) }; },
    hibiscus: function (v) { return { trunk: 0.25, r0: 0.04, stems: 2, noBranch: 1, bark: 0x7a6c5a, tile: 'broad', size: 0.7, n: 95, n1: 14, k1: 1.9, c0: lin(0x1f4e22), c1: lin(0x5d9640), bloom: 0.16, flower: lin(v ? 0xe88a3a : 0xd2243c), crown: dome(0.95, 0.75, 0.55, 5, 0.62, 1.05, { d: 0.42 }) }; },
    pittosporum: function (v) { return { trunk: 0.15, r0: 0.03, noBranch: 1, tile: 'small', size: 0.46, n: 110, n1: 14, k1: 2.1, c0: lin(0x2b5426), c1: lin(v ? 0x9ab458 : 0x6c9a42), crown: function () { return [[0, 0.58, 0, 0.6, 0.56]]; } }; },
    lentisk: function (v) { return { trunk: 0.2, r0: 0.05, noBranch: 1, bark: 0x6a5c4c, tile: 'small', size: 0.72, n: 105, n1: 15, k1: 1.9, c0: lin(0x24421f), c1: lin(v ? 0x74803e : 0x5c7c38), crown: dome(0.72, 1.05, 0.4, 5, 0.58, 0.85, { d: 0.5 }) }; },
    sira: function () { return { trunk: 0.04, r0: 0.01, noBranch: 1, tile: 'small', size: 0.34, n: 64, n1: 9, k1: 1.9, loose: 0.2, c0: lin(0x6f7050), c1: lin(0xb9b088), crown: dome(0.2, 0.5, 0.1, 5, 0.55, 0.6, { d: 0.5 }) }; },
    broom: function (v) { return { trunk: 0.1, r0: 0.03, noBranch: 1, tile: 'twig', size: 0.8, n: 60, n1: 10, k1: 1.8, up: 1, loose: 0.6, c0: lin(0x4a6136), c1: lin(0x8a9c54), bloom: v ? 0.45 : 0.12, flower: lin(0xe6c42e), crown: dome(0.62, 0.7, 0.3, 4, 0.6, 0.95, { d: 0.42 }) }; },
    cistus: function (v) { return { trunk: 0.06, r0: 0.02, noBranch: 1, tile: 'small', size: 0.42, n: 60, n1: 9, k1: 1.9, c0: lin(0x4c5f3c), c1: lin(0x94a272), bloom: 0.2, flower: lin(v ? 0xf0e8e4 : 0xd988b4), crown: dome(0.34, 0.5, 0.2, 4, 0.6, 0.8, { d: 0.42 }) }; },
    // low things: for roundabouts, beds and open ground (js/meadow.js)
    flowers: function (v) { return { trunk: 0.04, r0: 0.01, noBranch: 1, tile: 'small', size: 0.34, n: 46, n1: 10, k1: 1.8, c0: lin(0x2f5a26), c1: lin(0x6f9a44), bloom: 0.75, flower: lin(v ? 0xd9ac3a : 0xb8447f), crown: dome(0.18, 0.5, 0.1, 5, 0.5, 0.45, { d: 0.6 }) }; },
    lavender: function () { return { trunk: 0.04, r0: 0.01, noBranch: 1, tile: 'twig', size: 0.7, n: 30, n1: 8, k1: 1.7, up: 1, loose: 0.7, c0: lin(0x6a6f8a), c1: lin(0xa08fc8), crown: dome(0.3, 0.5, 0.12, 4, 0.6, 0.7, { d: 0.4 }) }; },
    bushRound: function (v) { return v ? { trunk: 0.15, r0: 0.03, noBranch: 1, bark: 0x75664f, tile: 'twig', size: 0.95, n: 44, n1: 9, k1: 1.7, up: 1, loose: 0.8, c0: lin(0x6b6644), c1: lin(0xa39a68), crown: dome(0.45, 1.05, 0.25, 4, 0.55, 0.65, { d: 0.45 }) } : { trunk: 0.2, r0: 0.04, noBranch: 1, bark: 0x6e6250, tile: 'small', size: 0.72, n: 90, n1: 14, k1: 1.8, c0: lin(0x33502a), c1: lin(0x7c9450), crown: dome(0.62, 0.78, 0.3, 4, 0.62, 0.95, { d: 0.42 }) }; }
  };
  function palm(sp, v, lod, r) {
    var date = sp === 'datePalm', g = new B(), h = date ? (v ? 4.4 : 7.4) : (v ? 10.8 : 14.1), r0 = date ? 0.3 : 0.2, P = lean(h, (r() - 0.5) * 0.9, (r() - 0.5) * 0.9, lod ? 2 : 6, 0.05, r), tp = P[P.length - 1], n = P.length;
    tube(g, P, P.map(function (p, i) { return r0 * (i ? 1 : 1.35) * (1 - i / n * 0.25) * (i === n - 1 && date ? 1.35 : 1); }), lod ? 5 : 9, lin(date ? 0x8c7860 : 0x93836e), TILE.barkP, 0.9);
    var c0 = lin(date ? 0x3f5c3a : 0x3c5f33), c1 = lin(date ? 0x86a070 : 0x7fa35a), i, k;
    if (date) {
      var m = lod ? 13 : LOW ? 20 : 34, sg = lod ? 2 : 5;
      for (i = 0; i < m; i++) { var a = i * 2.39996, e = 1.25 - 1.75 * i / m, L = (v ? 2.9 : 3.5) * (0.9 + r() * 0.2), d = [cos(a) * cos(e), sin(e), sin(a) * cos(e)], p = add(tp, [0, 0.1, 0]), side = [-sin(a), 0, cos(a)], w = 0.62, col = mix(c0, c1, 0.25 + 0.75 * max(0, e / 1.3) * r() + 0.2), prev = null;
        for (k = 0; k <= sg; k++) { var up = nrm(crs(d, side)); if (up[1] < 0) up = mul(up, -1); var ww = w * (k === sg ? 0.55 : 1), q = [add(add(p, side, -ww), up, 0.16 * ww), p, add(add(p, side, ww), up, 0.16 * ww), nrm(add(up, [0, 0.5, 0])), k / sg]; if (prev) { var ca = mul(col, 0.6 + 0.4 * prev[4]), cb = mul(col, 0.6 + 0.4 * q[4]); g.quad(prev[0], prev[1], q[1], q[0], prev[3], prev[3], q[3], q[3], ca, ca, cb, cb, TILE.frond, 0, prev[4], 0.5, q[4]); g.quad(prev[1], prev[2], q[2], q[1], prev[3], prev[3], q[3], q[3], ca, ca, cb, cb, TILE.frond, 0.5, prev[4], 1, q[4]); } prev = q; p = add(p, d, L / sg); d = nrm(add(d, [0, -1, 0], 1.5 / sg * (0.55 + 0.45 * cos(e)))); }
      }
    } else {
      // Washingtonia: a skirt of dead leaves under a round head of fans
      var sk = lod ? 5 : 9, dead = lin(0x9a8058); for (i = 0; i < sk; i++) { a = i / sk * TAU; var sR = 0.75, s1 = [cos(a), 0, sin(a)], s2 = [cos(a + TAU / sk), 0, sin(a + TAU / sk)], y1 = tp[1] - 0.1, y0 = tp[1] - (v ? 1.6 : 2.3); g.quad([tp[0] + s1[0] * 0.3, y0, tp[2] + s1[2] * 0.3], [tp[0] + s2[0] * 0.3, y0, tp[2] + s2[2] * 0.3], [tp[0] + s2[0] * sR, y1, tp[2] + s2[2] * sR], [tp[0] + s1[0] * sR, y1, tp[2] + s1[2] * sR], s1, s2, s2, s1, mul(dead, 0.6), mul(dead, 0.6), dead, dead, TILE.dead, 0, 0, 1, 1); }
      m = lod ? 12 : LOW ? 20 : 34;
      for (i = 0; i < m; i++) { a = i * 2.39996; e = 1.35 - 1.95 * i / m; L = (v ? 1.35 : 1.15) * (0.9 + r() * 0.2); d = nrm([cos(a) * cos(e), sin(e), sin(a) * cos(e)]); side = [-sin(a), 0, cos(a)]; w = 0.85 * (lod ? 1.25 : 1); p = add(tp, [0, 0.15, 0]); var d2 = nrm(add(d, [0, -0.55, 0])), mid = add(p, d, L), end = add(mid, d2, w * 1.35), nn = nrm(add(d, [0, 0.9, 0])); col = mul(mix(c0, c1, r() * 0.6 + max(0, e) * 0.35), 0.75 + r() * 0.35);
        g.quad(add(p, side, -w * 0.25), add(p, side, w * 0.25), add(mid, side, w), add(mid, side, -w), nn, nn, nn, nn, mul(col, 0.5), mul(col, 0.5), col, col, TILE.fan, 0, 0, 1, 0.5); g.quad(add(mid, side, -w), add(mid, side, w), add(end, side, w), add(end, side, -w), nn, nn, nn, nn, col, col, mul(col, 1.1), mul(col, 1.1), TILE.fan, 0, 0.5, 1, 1); }
    }
    return g.build();
  }
  // grass: a few crossed cards that stand on the ground
  function grass(sp, r) { var g = new B(), o = { drygrass: ['blade', 3, 0.95, 0.62, 0x8a7a48, 0xd6c48a], thistle: ['twig', 3, 0.7, 0.8, 0x6e6542, 0xb7a877], tuft: ['blade', 2, 0.8, 0.3, 0x35602a, 0x86ab4a], reed: ['blade', 5, 1.5, 3.1, 0x5c6a38, 0xa9b070] }[sp]; for (var i = 0; i < o[1]; i++) { var a = i / o[1] * PI + r() * 0.5, c = cos(a) * o[2] / 2, s = sin(a) * o[2] / 2, ox = (r() - 0.5) * 0.2, oz = (r() - 0.5) * 0.2, n = [0, 1, 0], c0 = mul(lin(o[4]), 0.7), c1 = lin(o[5]), fx = -s * 0.35, fz = c * 0.35; g.quad([ox - c, 0, oz - s], [ox + c, 0, oz + s], [ox + c + fx, o[3], oz + s + fz], [ox - c + fx, o[3], oz - s + fz], n, n, n, n, c0, c0, c1, c1, TILE[o[0]], 0, 0, 1, 1); } return g.build(); }
  var CACHE = {}, GRASS = { drygrass: 1, thistle: 1, tuft: 1, reed: 1 };
  // collision height of the shrubs, metres; the game also draws them only near the player
  FL.SHRUB = { bushRound: 1, oleander: 1.9, rosemary: 0.6, lantana: 0.7, hibiscus: 1.4, pittosporum: 1, lentisk: 1.1, sira: 0.4, broom: 0.9, cistus: 0.6, reed: 0 };
  // trunk radius of the trees that are not in KITS.TREES
  FL.TRUNK = { almond: 0.16, fig: 0.3, mulberry: 0.26, bauhinia: 0.18, redbud: 0.18, tipuana: 0.36, melia: 0.24, grevillea: 0.26, casuarina: 0.24, acaciaBlue: 0.24, avocado: 0.24, loquat: 0.14, plane: 0.38, terebinth: 0.36, bottlebrush: 0.18 };
  FL.has = function (sp) { return !!SPEC[sp] || sp === 'reed' || sp === 'datePalm' || sp === 'fanPalm'; };
  FL.tree = function (sp, v, lod) {
    v = v ? 1 : 0; lod = lod ? 1 : 0; var k = sp + v + lod; if (CACHE[k]) return CACHE[k]; var h = 0; for (var i = 0; i < sp.length; i++) h = (h * 31 + sp.charCodeAt(i)) >>> 0;
    var r = rng(h % 9973 + v * 77 + 5); return CACHE[k] = GRASS[sp] ? grass(sp, r) : SPEC[sp] ? plant(SPEC[sp](v), v, lod, r) : palm(sp, v, lod, r);
  };
  // bougainvillea that hangs over a wall of height h, 3 m long from x = 0
  FL.drape = function (v, h, lod) {
    var g = new B(), r = rng(91 + v), n = lod ? 22 : LOW ? 60 : 130, z0 = lod ? 0.62 : LOW ? 0.36 : 0.27, fl = lin([0xcf2f8e, 0xe07a2c, 0xb52a86, 0xe8e0da][v % 4]), a0 = lin(0x2d5626), a1 = lin(0x6c9440), ph = r() * 6;
    for (var i = 0; i < n; i++) {
      var x = r() * 3, full = 0.45 + 0.55 * sin(x * 2.1 + ph) * sin(x * 2.1 + ph), sd = r() < 0.5 ? 1 : -1, dn = Math.pow(r(), 1.4) * 0.95 * full, top = r() < 0.3, y = top ? h + 0.04 + r() * 0.2 * full : h + 0.08 - dn, z = top ? (r() - 0.5) * 0.24 : sd * (0.15 + 0.13 * r() * (1 - dn)), N0 = nrm([(r() - 0.5) * 0.6, top ? 1 : 0.45, top ? 0 : sd]), S0 = nrm(crs([r() - 0.5, 1, 0], N0)), U0 = crs(N0, S0), q = z0 * (0.8 + r() * 0.5) / 2, bl = r() < 0.6, c = bl ? mul(fl, 0.75 + r() * 0.45) : mix(a0, a1, r()), p = [x, y, z];
      if (hyp(S0[0], S0[1], S0[2]) < 0.5) continue;
      g.quad(add(add(p, S0, -q), U0, -q), add(add(p, S0, q), U0, -q), add(add(p, S0, q), U0, q), add(add(p, S0, -q), U0, q), N0, N0, N0, N0, mul(c, 0.8), mul(c, 0.8), c, c, bl ? TILE.bloom : TILE.small, 0, 0, 1, 1);
    }
    return g.build();
  };
  // a clipped hedge, 3 m long from x = 0 like the fence panels, from height y0 up to h: a dark core with leaves on its faces
  FL.hedge = function (v, h, lod, y0) { y0 = y0 || 0; var q = hedge(v, h - y0, lod); q.translate(1.5, y0, 0); return q; };
  var hedge = function (v, h, lod) {
    var g = new B(), r = rng(31 + v), L = 1.5, w = 0.26, c0 = lin(0x1f4a1e), c1 = lin(v % 2 ? 0x5a9238 : 0x4b8434), dk = mul(c0, LOW ? 1.6 : 0.9), top = h - 0.08, U = 0.5, b = TILE.barkS, F = [[[-L, 0, w], [L, 0, w], [L, top, w], [-L, top, w], [0, 0, 1]], [[L, 0, -w], [-L, 0, -w], [-L, top, -w], [L, top, -w], [0, 0, -1]], [[-L, top, w], [L, top, w], [L, top, -w], [-L, top, -w], [0, 1, 0]], [[L, 0, w], [L, 0, -w], [L, top, -w], [L, top, w], [1, 0, 0]], [[-L, 0, -w], [-L, 0, w], [-L, top, w], [-L, top, -w], [-1, 0, 0]]];
    F.forEach(function (f, i) {
      g.quad(f[0], f[1], f[2], f[3], f[4], f[4], f[4], f[4], dk, dk, mul(dk, 1.5), mul(dk, 1.5), b, 0, 0, U, U); var A = hyp(f[1][0] - f[0][0], f[1][2] - f[0][2]), H = hyp(f[3][1] - f[0][1], f[3][2] - f[0][2]), s = lod ? 0.9 : LOW ? 0.66 : 0.42, nx = max(1, Math.round(A / s * 1.45)), ny = max(1, Math.round(H / s * 1.35)); if (i > 2 && lod) return;
      for (var j = 0; j < ny; j++) for (var k = 0; k < nx; k++) { var u = (k + 0.5 + (r() - 0.5) * 0.7) / nx, t = (j + 0.5 + (r() - 0.5) * 0.6) / ny, c = [0, 1, 2].map(function (q) { return f[0][q] + (f[1][q] - f[0][q]) * u + (f[3][q] - f[0][q]) * t + f[4][q] * (0.02 + r() * 0.07); }), n = nrm(add(f[4], [r() - 0.5, r() - 0.2, r() - 0.5], 0.75)), sd = nrm(crs(nrm([r() - 0.5, 1, r() - 0.5]), n)); if (hyp(sd[0], sd[1], sd[2]) < 0.5) sd = [1, 0, 0]; var up = crs(n, sd), z = s * (0.8 + r() * 0.45) / 2, hk = i === 2 ? 1 : t, col = mul(mix(c0, c1, 0.2 + 0.8 * r()), 0.55 + 0.5 * hk), N0 = nrm(add(f[4], [0, 0.5, 0])); g.quad(add(add(c, sd, -z), up, -z), add(add(c, sd, z), up, -z), add(add(c, sd, z), up, z), add(add(c, sd, -z), up, z), N0, N0, N0, N0, mul(col, 0.85), mul(col, 0.85), col, col, TILE.small, 0, 0, 1, 1); }
    }); return g.build();
  };
  // the material: both sides of a leaf get the same light, some sun shines through, and leaves keep their size far away
  FL.material = function () {
    if (FL.mat) return FL.mat; FL.tex = sheet(); var m = new T3.MeshLambertMaterial({ map: FL.tex, vertexColors: true, alphaTest: 0.5, side: T3.DoubleSide });
    if (ENG.take) m = ENG.take('treeMaterial', m) || m; m.map = FL.tex; m.alphaTest = 0.5; m.side = T3.DoubleSide;
    var inner = m.onBeforeCompile; m.onBeforeCompile = function (s, q) { if (inner) inner.call(m, s, q);
      s.fragmentShader = s.fragmentShader.replace(/gl_FrontFacing/g, 'true').replace('#include <alphatest_fragment>', '#ifdef GL_OES_standard_derivatives\n#endif\n  { vec2 tq = vUv * ' + (TS * N).toFixed(1) + '; float ml = max(0.0, 0.5 * log2(max(dot(dFdx(tq), dFdx(tq)), dot(dFdy(tq), dFdy(tq))))); diffuseColor.a *= 1.0 + ml * 0.3; }\n#include <alphatest_fragment>'); };
    m.customProgramCacheKey = function () { return 'flora'; }; m.extensions = { derivatives: true }; m.name = 'flora';
    FL.depth = new T3.MeshDepthMaterial({ depthPacking: T3.RGBADepthPacking, map: FL.tex, alphaTest: 0.5, side: T3.DoubleSide }); FL.mat = m; return m;
  };
  FL.ready = true; ENG.setStatus('flora', 'ready');
})();
