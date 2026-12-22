// streets.js -> window.STREETS: streets, pavements, kerbs, roundabouts, paths, trails and the town fence, from worlds/<id>_streets.bin
// (made by tools/streets.py). The flat parts are cut along the ground triangles, so they lie exactly on the ground.
// The roadway is 11 cm lower than the pavement: STREETS.offset(x, y) is the height of the surface above the height field H,
// used by everything that stands, walks or drives. Kerbs, posts and fences are built in tiles near the player.
// Without this module (?off=streets, or an old browser) the game draws its simple road ribbons.
(function () {
  'use strict';
  var ENG = window.ENG, T3 = window.THREE; if (!ENG || !T3) return;
  var ST = window.STREETS = ENG.register('streets', { ready: false, rings: [] }); if (!ENG.enabled('streets')) { ENG.setStatus('streets', 'off'); return; }
  var LOW = ENG.tier === 'low', PI = Math.PI, max = Math.max, min = Math.min, hyp = Math.hypot, floor = Math.floor;
  var ROAD = 0.03, WALK = 0.14, OPEN = 0.07, SUB = 10, OFF = [OPEN, ROAD, WALK, 0.12, OPEN, ROAD], D = null, G = null, T, HM, idx = null, tiles = null, TILE = 96, chunks = new Map();

  ST.load = async function (id) {
    try {
      if (typeof DecompressionStream === 'undefined') throw new Error('no DecompressionStream');
      var r = await fetch('worlds/' + id + '_streets.bin'); if (!r.ok) throw new Error('streets file: ' + r.status);
      var b = await r.arrayBuffer(), n = new DataView(b).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n)));
      var body = await new Response(new Blob([new Uint8Array(b, 4 + n)]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer(); if (body.byteLength !== head.bytes) throw new Error('streets file is cut off');
      D = { head: head, body: body }; ST.rings = head.rings; ST.fences = head.fences; ST.ready = true; ENG.setStatus('streets', 'ready');
    } catch (e) { console.warn('[streets]', e.message); ENG.setStatus('streets', 'failed: ' + e.message); }
  };
  function sums(q) { var a = new Int32Array(D.body, q[0], q[1]), o = new Int32Array(a.length), s = 0; for (var i = 0; i < a.length; i++) o[i] = s += a[i]; return o; }
  function points(q) { var a = new Int32Array(D.body, q[0], q[1]), n = a.length / 2, o = new Float32Array(a.length), x = 0, y = 0; for (var i = 0; i < n; i++) { x += a[i]; y += a[n + i]; o[i * 2] = T.x0 + x / 100; o[i * 2 + 1] = T.y0 + y / 100; } return o; }
  // the height of the ground as it is drawn: two flat triangles per cell
  function HT(x, y) { var gx = max(0, min(T.nx - 1.001, (x - T.x0) / T.cell)), gy = max(0, min(T.ny - 1.001, (y - T.y0) / T.cell)), i = gx | 0, j = gy | 0, u = gx - i, v = gy - j, k = j * T.nx + i, a = HM[k], d = HM[k + T.nx + 1]; return u >= v ? a + (HM[k + 1] - a) * u + (d - HM[k + 1]) * v : a + (HM[k + T.nx] - a) * v + (d - HM[k + T.nx]) * u; }
  ST.HT = HT;

  // ---------------------------------------------------------------- surface heights: 0.5 m squares, only in cells that hold a street
  function stamp(V, I, code) {
    var C = T.cell, s = C / SUB;
    for (var t = 0; t < I.length; t += 3) {
      var ax = V[I[t] * 2], ay = V[I[t] * 2 + 1], bx = V[I[t + 1] * 2], by = V[I[t + 1] * 2 + 1], cx = V[I[t + 2] * 2], cy = V[I[t + 2] * 2 + 1], ci = floor(((ax + bx + cx) / 3 - T.x0) / C), cj = floor(((ay + by + cy) / 3 - T.y0) / C), k = cj * T.nx + ci;
      if (idx[k] < 0) { idx[k] = tiles.length; tiles.push(new Uint8Array(SUB * SUB)); }
      var X = T.x0 + ci * C, Y = T.y0 + cj * C, q = tiles[idx[k]], i0 = max(0, floor((min(ax, bx, cx) - X) / s - 0.5)), i1 = min(SUB - 1, Math.ceil((max(ax, bx, cx) - X) / s)), j0 = max(0, floor((min(ay, by, cy) - Y) / s - 0.5)), j1 = min(SUB - 1, Math.ceil((max(ay, by, cy) - Y) / s));
      for (var j = j0; j <= j1; j++) for (var i = i0; i <= i1; i++) { var x = X + (i + 0.5) * s, y = Y + (j + 0.5) * s; if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) >= -1e-3 && (cx - bx) * (y - by) - (cy - by) * (x - bx) >= -1e-3 && (ax - cx) * (y - cy) - (ay - cy) * (x - cx) >= -1e-3) q[j * SUB + i] = code; }
    }
  }
  function code(i, j) { if (i < 0 || j < 0) return 0; var ci = (i / SUB) | 0, cj = (j / SUB) | 0; if (ci >= T.nx || cj >= T.ny) return 0; var k = idx[cj * T.nx + ci]; return k < 0 ? 0 : tiles[k][(j - cj * SUB) * SUB + i - ci * SUB]; }
  ST.surface = function (x, y) { return idx ? code(floor((x - T.x0) / T.cell * SUB), floor((y - T.y0) / T.cell * SUB)) : 0; };            // 0 open ground, 1 roadway, 2 pavement, 3 path, 4 trail, 5 car park
  // the nearest place that is not on the roadway, with a little room to it: kerbs turn wider at corners than the road lines do
  ST.aside = function (x, y, room) {
    if (!idx) return [x, y]; var e = room || 0.35, on = function (a, b) { return ST.surface(a, b) === 1 || ST.surface(a + e, b) === 1 || ST.surface(a - e, b) === 1 || ST.surface(a, b + e) === 1 || ST.surface(a, b - e) === 1; }; if (ST.surface(x, y) !== 1) return [x, y];
    for (var r = 0.4; r < 5; r += 0.3) for (var k = 0; k < 16; k++) { var a = x + Math.cos(k * PI / 8) * r, b = y + Math.sin(k * PI / 8) * r; if (!on(a, b)) return [a, b]; } return [x, y];
  };
  ST.offset = function (x, y) {
    if (x > 4000) return 0.14; var gx = (x - T.x0) / T.cell * SUB - 0.5, gy = (y - T.y0) / T.cell * SUB - 0.5, i = floor(gx), j = floor(gy), u = gx - i, v = gy - j;
    var a = code(i, j), b = code(i + 1, j), c = code(i, j + 1), d = code(i + 1, j + 1); if (a === b && b === c && c === d) return OFF[a];
    return (OFF[a] * (1 - u) + OFF[b] * u) * (1 - v) + (OFF[c] * (1 - u) + OFF[d] * u) * v;
  };

  // ---------------------------------------------------------------- the flat parts
  function flat(name, lift, mat, order, range, uvs) {
    var L = D.head.layers[name]; if (!L.i[1]) return; var V = points(L.v), I = sums(L.i), n = V.length / 2, P = new Float32Array(n * 3), U = uvs ? new Float32Array(n * 2) : null;
    for (var k = 0; k < n; k++) { var x = V[k * 2], y = V[k * 2 + 1]; P[k * 3] = x; P[k * 3 + 1] = HT(x, y) + lift; P[k * 3 + 2] = -y; if (U) { U[k * 2] = x / uvs; U[k * 2 + 1] = y / uvs; } }
    var g = new T3.BufferGeometry(); g.setAttribute('position', new T3.BufferAttribute(P, 3)); if (U) g.setAttribute('uv', new T3.BufferAttribute(U, 2)); g.setIndex(new T3.BufferAttribute(new Uint32Array(I), 1)); g.computeVertexNormals();
    mat.polygonOffset = true; mat.polygonOffsetFactor = -order; mat.polygonOffsetUnits = -order * 2; var m = new T3.Mesh(g, mat); m.receiveShadow = true; ENG.emit('material', mat, 'road:' + ({ island: 'walk', path: 'walk', mark: 'line', tactile: 'line' }[name] || name)); G.splitStatic(m, 256, range || 0);
  }
  // small rectangular paving stones, light and dark, with joints: for paths and islands
  function stones(cols, joint, w, h) {
    var c = document.createElement('canvas'), S = 256, g = c.getContext('2d'), s = 9, r = function () { return (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }; c.width = c.height = S; g.fillStyle = joint; g.fillRect(0, 0, S, S);
    for (var j = 0; j * h < S; j++) for (var i = -1; i * w < S; i++) { g.fillStyle = cols[(r() * cols.length) | 0]; g.fillRect(i * w + (j % 2) * w / 2 + 1, j * h + 1, w - 2, h - 2); g.fillStyle = 'rgba(255,255,255,' + r() * 0.12 + ')'; g.fillRect(i * w + (j % 2) * w / 2 + 1, j * h + 1, w - 2, 2); }
    var t = new T3.CanvasTexture(c); t.wrapS = t.wrapT = T3.RepeatWrapping; t.encoding = T3.sRGBEncoding; t.anisotropy = LOW ? 2 : 8; return t;
  }
  // earth roads and trails: soft edges, wheel ruts
  function trails(roads) {
    var P = [], C = [], I = [], K = { path: [[-1.25, 0, 1], [-0.7, 0.8, 0.95], [0, 1, 1.06], [0.7, 0.8, 0.95], [1.25, 0, 1]], track: [[-1.3, 0, 1], [-0.86, 0.85, 0.98], [-0.5, 1, 0.82], [0, 0.62, 1.12], [0.5, 1, 0.82], [0.86, 0.85, 0.98], [1.3, 0, 1]], patrol: [[-1.35, 0, 1], [-1, 1, 1.02], [-0.5, 1, 0.9], [0, 1, 1.04], [0.5, 1, 0.9], [1, 1, 1.02], [1.35, 0, 1]] };
    for (var r of roads) {
      if (r.kind !== 'path' && r.kind !== 'track') continue; var S = K[r.patrol ? 'patrol' : r.kind], base = r.patrol === 2 ? [0.5, 0.45, 0.36] : r.patrol ? [0.5, 0.42, 0.3] : r.kind === 'track' ? [0.44, 0.35, 0.23] : [0.47, 0.39, 0.27], p = G.densify(r.pts, 2.2), n = p.length, m = S.length, o = P.length / 3;
      for (var k = 0; k < n; k++) {
        var a = p[max(0, k - 1)], b = p[min(n - 1, k + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = hyp(dx, dy) || 1, end = k === 0 || k === n - 1 ? 0.35 : 1; dx /= l; dy /= l;
        for (var j = 0; j < m; j++) { var w = S[j][0] * r.width / 2 * (0.94 + 0.12 * Math.sin(k * 1.7 + j * 2.1 + o)), x = p[k][0] - dy * w, y = p[k][1] + dx * w, v = S[j][2] * (0.95 + 0.1 * Math.sin(k * 0.9 + j)); P.push(x, HT(x, y) + 0.06, -y); C.push(base[0] * v, base[1] * v, base[2] * v, S[j][1] * end); if (k < n - 1 && j < m - 1) { var q = o + k * m + j; I.push(q, q + m, q + m + 1, q, q + m + 1, q + 1); } }
      }
    }
    if (!I.length) return; for (k = 0; k < I.length; k += 3) { var A = I[k] * 3, B = I[k + 1] * 3, E = I[k + 2] * 3; if ((P[B + 2] - P[A + 2]) * (P[E] - P[A]) - (P[B] - P[A]) * (P[E + 2] - P[A + 2]) < 0) { var s = I[k + 1]; I[k + 1] = I[k + 2]; I[k + 2] = s; } }
    var g = new T3.BufferGeometry(); g.setAttribute('position', new T3.Float32BufferAttribute(P, 3)); g.setAttribute('color', new T3.Float32BufferAttribute(C, 4)); g.setIndex(I); g.computeVertexNormals();
    var mt = new T3.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }), me = new T3.Mesh(g, mt); me.receiveShadow = true; me.renderOrder = -1; ENG.emit('material', mt, 'road:path'); G.splitStatic(me, 256, 900);
  }

  // ---------------------------------------------------------------- roundabouts: a paved rim, a low kerb, and a planted mound
  ST.ringAt = function (x, y) { for (var r of ST.rings) if (hyp(r[0] - x, r[1] - y) < r[2]) return r; return null; };
  ST.mound = function (x, y) { var r = ST.ringAt(x, y); if (!r) return null; var ri = r[2] - (r[2] > 3.5 ? 1.15 : 0.16), d = hyp(r[0] - x, r[1] - y); return HT(x, y) + 0.17 + (d < ri ? min(0.7, ri * 0.09) * (1 - d * d / (ri * ri)) + 0.04 : 0); };
  function mounds(gmat, pmat) {
    for (var r of ST.rings) {
      var cx = r[0], cy = r[1], R = r[2] - 0.12, ri = R > 3.4 ? R - 1.03 : R - 0.02, N = 48;
      var surf = function (rr, lift, mat, col, uv) { var P = [], C = [], U = [], I = []; rr.forEach(function (q, j) { for (var k = 0; k <= N; k++) { var a = k / N * 2 * PI, x = cx + Math.cos(a) * q, y = cy + Math.sin(a) * q, v = 0.9 + 0.2 * Math.abs(Math.sin(k * 12.9 + j * 78.2)); P.push(x, lift(x, y, q), -y); C.push(col[0] * v, col[1] * v, col[2] * v); U.push(uv ? q / uv : 0, uv ? a * r[2] / uv : 0); if (j && k < N) { var o = j * (N + 1) + k; I.push(o - N - 1, o, o + 1, o - N - 1, o + 1, o - N); } } }); var g = new T3.BufferGeometry(); g.setAttribute('position', new T3.Float32BufferAttribute(P, 3)); g.setAttribute('color', new T3.Float32BufferAttribute(C, 3)); g.setAttribute('uv', new T3.Float32BufferAttribute(U, 2)); g.setIndex(I); g.computeVertexNormals(); var m = new T3.Mesh(g, mat); m.receiveShadow = true; G.scene.add(m); G.STATICS.push({ m: m, x: cx, y: cy, r: R, range: 700 }); };
      if (ri < R - 0.5) { surf([ri - 0.05, (R + ri) / 2, R], function (x, y) { return HT(x, y) + 0.15; }, pmat, [1, 1, 1], 1.6); surf([ri - 0.16, ri - 0.15, ri, ri + 0.01], function (x, y, q) { return HT(x, y) + (q > ri || q < ri - 0.155 ? 0.1 : 0.27); }, ST.solid, [0.6, 0.59, 0.55]); }
      surf([0.01, ri * 0.25, ri * 0.5, ri * 0.75, ri - 0.1], function (x, y) { return ST.mound(x, y); }, gmat, [0.27, 0.46, 0.17]);
    }
  }

  // ---------------------------------------------------------------- tiles: kerbs, fences, manholes
  var KERBS = [], FENCE = [], KC = [[0.56, 0.55, 0.52], [0.72, 0.06, 0.05], [0.05, 0.2, 0.62], [0.72, 0.06, 0.05], [0.56, 0.55, 0.52], [0.5, 0.48, 0.44], [0.56, 0.55, 0.52], [0.05, 0.05, 0.05]], ALT = { 1: [0.83, 0.82, 0.78], 2: [0.83, 0.82, 0.78], 3: [0.85, 0.65, 0.06], 7: [0.83, 0.82, 0.78] };
  var key = function (x, y) { return (floor(x / TILE) + 500) * 1000 + floor(y / TILE) + 500; };
  var bin = function (M, x, y, v) { var k = key(x, y), L = M.get(k); if (!L) M.set(k, L = []); L.push(v); }, KB = new Map(), FB = new Map(), MB = new Map();
  function Mesh3() { this.p = []; this.n = []; this.c = []; this.u = []; }
  Mesh3.prototype.quad = function (a, b, c, d, n, col, uv) { this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]); for (var i = 0; i < 6; i++) { this.n.push(n[0], n[1], n[2]); this.c.push(col[0], col[1], col[2]); } if (uv) this.u.push(uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[1], uv[2], uv[3], uv[0], uv[3]); };
  Mesh3.prototype.post = function (x, y, h0, h1, w, col) { for (var k = 0; k < 4; k++) { var a = k * PI / 2 + PI / 4, b = a + PI / 2, r = w * 0.7071, A = [x + Math.cos(a) * r, y + Math.sin(a) * r], B = [x + Math.cos(b) * r, y + Math.sin(b) * r], m = (a + b) / 2; this.quad([A[0], h0, -A[1]], [B[0], h0, -B[1]], [B[0], h1, -B[1]], [A[0], h1, -A[1]], [Math.cos(m), 0, -Math.sin(m)], col); } var q = []; for (k = 0; k < 4; k++) q.push([x + Math.cos(k * PI / 2 + PI / 4) * w * 0.7071, h1, -(y + Math.sin(k * PI / 2 + PI / 4) * w * 0.7071)]); this.quad(q[0], q[1], q[2], q[3], [0, 1, 0], col); };
  // a bar from (x0, y0, h0) to (x1, y1, h1)
  Mesh3.prototype.bar = function (x0, y0, h0, x1, y1, h1, w, col) { var dx = x1 - x0, dy = y1 - y0, l = hyp(dx, dy) || 1, nx = -dy / l * w / 2, ny = dx / l * w / 2, s = w / 2, P = function (x, y, h, a, b) { return [x + nx * a, h + s * b, -(y + ny * a)]; }; this.quad(P(x0, y0, h0, -1, 1), P(x1, y1, h1, -1, 1), P(x1, y1, h1, 1, 1), P(x0, y0, h0, 1, 1), [0, 1, 0], col); this.quad(P(x0, y0, h0, -1, -1), P(x1, y1, h1, -1, -1), P(x1, y1, h1, -1, 1), P(x0, y0, h0, -1, 1), [-nx / s, 0, ny / s], col); this.quad(P(x1, y1, h1, 1, -1), P(x0, y0, h0, 1, -1), P(x0, y0, h0, 1, 1), P(x1, y1, h1, 1, 1), [nx / s, 0, -ny / s], col); };
  Mesh3.prototype.mesh = function (mat) { if (!this.p.length) return null; var g = new T3.BufferGeometry(), f = function (a, k) { return new T3.Float32BufferAttribute(a, k); }; g.setAttribute('position', f(this.p, 3)); g.setAttribute('normal', f(this.n, 3)); g.setAttribute('color', f(this.c, 3)); if (this.u.length) g.setAttribute('uv', f(this.u, 2)); var m = new T3.Mesh(g, mat); m.receiveShadow = true; m.matrixAutoUpdate = false; G.scene.add(m); return m; };

  function readKerbs() {
    var K = D.head.kerb, N = new Uint32Array(D.body, K.n[0], K.n[1]), P = points(K.p), t = new Uint8Array(D.body, K.t[0], K.t[1]), o = 0;
    for (var c of N) { for (var k = 0; k < c - 1; k++) { var i = o + k; if (LOW && t[i] === 5) continue; bin(KB, P[i * 2], P[i * 2 + 1], [i, k ? i - 1 : i, k < c - 2 ? i + 2 : i + 1, k]); } o += c; } ST._k = { P: P, t: t };
  }
  function kerbTile(M, L) {
    var P = ST._k.P, t = ST._k.t;
    var nrm = function (a, b, c) { var x = P[c * 2] - P[a * 2], y = P[c * 2 + 1] - P[a * 2 + 1], l = hyp(x, y) || 1; return [-y / l, x / l]; };
    for (var e of L) {
      var i = e[0], ty = t[i], ax = P[i * 2], ay = P[i * 2 + 1], bx = P[i * 2 + 2], by = P[i * 2 + 3], na = nrm(e[1], i, i + 1), nb = nrm(i, i + 1, e[2]), w = ty === 5 ? 0.09 : 0.15, top = ty === 4 ? 0.05 : ty === 5 ? 0.165 : 0.152, v = 0.86 + ((i * 7919) % 97) / 97 * 0.24, col = ALT[ty] && e[3] % 2 ? ALT[ty] : KC[ty], c = [col[0] * v, col[1] * v, col[2] * v];
      var ha = HT(ax, ay), hb = HT(bx, by), A = [ax, -ay], B = [bx, -by], A2 = [ax + na[0] * w, -(ay + na[1] * w)], B2 = [bx + nb[0] * w, -(by + nb[1] * w)], n = [-(na[0] + nb[0]) / 2, 0, (na[1] + nb[1]) / 2], b0 = ty === 5 ? 0.1 : 0.0;
      M.quad([B[0], hb + b0, B[1]], [A[0], ha + b0, A[1]], [A[0], ha + top, A[1]], [B[0], hb + top, B[1]], n, [c[0] * 0.86, c[1] * 0.86, c[2] * 0.86]);
      M.quad([A[0], ha + top, A[1]], [A2[0], ha + top, A2[1]], [B2[0], hb + top, B2[1]], [B[0], hb + top, B[1]], [0, 1, 0], c);
      if (ty === 5) M.quad([A2[0], ha - 0.05, A2[1]], [B2[0], hb - 0.05, B2[1]], [B2[0], hb + top, B2[1]], [A2[0], ha + top, A2[1]], [-n[0], 0, -n[2]], c);
    }
  }
  // chain-link mesh with barbed wire on top; v: 0 bottom .. 1 top
  function linkTexture() { var c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 128; c.height = 256; g.strokeStyle = 'rgba(196,202,204,1)'; g.lineWidth = 2.6; for (var k = -16; k < 32; k++) { g.beginPath(); g.moveTo(k * 16, 48); g.lineTo(k * 16 + 208, 256); g.moveTo(k * 16, 48); g.lineTo(k * 16 - 208, 256); g.stroke(); } g.lineWidth = 4; g.beginPath(); g.moveTo(0, 48); g.lineTo(128, 48); g.moveTo(0, 254); g.lineTo(128, 254); g.stroke(); g.lineWidth = 3.4; for (var y of [6, 20, 34]) { g.beginPath(); g.moveTo(0, y); g.lineTo(128, y); for (k = 0; k < 4; k++) { g.moveTo(12 + k * 32, y - 6); g.lineTo(20 + k * 32, y + 6); g.moveTo(20 + k * 32, y - 6); g.lineTo(12 + k * 32, y + 6); } g.stroke(); } var t = new T3.CanvasTexture(c); t.wrapS = T3.RepeatWrapping; t.encoding = T3.sRGBEncoding; t.anisotropy = LOW ? 2 : 8; return t; }
  function readFences() {
    for (var f of D.head.fences) { var p = G.densify(f.pts, f.kind === 'wall' ? 1.6 : 3); p.forEach(function (q, k) { if (k < p.length - 1) bin(FB, q[0], q[1], [f.kind, q, p[k + 1], k, k === 0 ? -1 : k === p.length - 2 ? 1 : 0]); }); }
    // a gate where a street passes the fence: yellow posts, a sliding leaf pushed open, a raised boom on the main streets
    for (f of D.head.fences) if (f.kind !== 'wall') for (var e of [0, f.pts.length - 1]) {
      var a = f.pts[e], b = f.pts[e ? e - 1 : 1], r = G.roadInfo(a[0], a[1]); if (!r.r || !r.r.drivable || r.d > 3.4) continue; var l = hyp(b[0] - a[0], b[1] - a[1]) || 1; bin(MB, a[0], a[1], ['gate', a, [(b[0] - a[0]) / l, (b[1] - a[1]) / l], r.r.kind === 'tertiary', r.r.width]);
    }
  }
  function fenceTile(M, W, L) {
    for (var e of L) {
      var a = e[1], b = e[2], ha = HT(a[0], a[1]), hb = HT(b[0], b[1]), l = hyp(b[0] - a[0], b[1] - a[1]) || 1, dx = (b[0] - a[0]) / l, dy = (b[1] - a[1]) / l, n = [-dy, 0, -dx];
      if (e[0] === 'wall') { var v = 0.48 + (e[3] * 37 % 11) / 11 * 0.07, c = [v, v * 0.98, v * 0.92], w = 0.13, H1 = max(ha, hb) + 6 + 0, g = 0.02; var Q = function (s, d, h) { var x = a[0] + dx * s - dy * d, y = a[1] + dy * s + dx * d; return [x, h, -y]; }; M.quad(Q(g, -w, ha - 0.4), Q(l - g, -w, hb - 0.4), Q(l - g, -w, H1), Q(g, -w, H1), [-n[0], 0, -n[2]], c); M.quad(Q(l - g, w, hb - 0.4), Q(g, w, ha - 0.4), Q(g, w, H1), Q(l - g, w, H1), n, c); M.quad(Q(g, -w, H1), Q(l - g, -w, H1), Q(l - g, w, H1), Q(g, w, H1), [0, 1, 0], c); M.quad(Q(0, w * 0.7, ha - 0.4), Q(0, -w * 0.7, ha - 0.4), Q(0, -w * 0.7, H1), Q(0, w * 0.7, H1), [-dx, 0, dy], [0.2, 0.2, 0.19]); continue; }
      var big = e[0] === 'barrier', h = big ? 3 : 2.35, u = e[3] * 1.5; W.quad([a[0], ha + 0.02, -a[1]], [b[0], hb + 0.02, -b[1]], [b[0], hb + h, -b[1]], [a[0], ha + h, -a[1]], n, [1, 1, 1], [u, 0, u + l / 2, 1]);
      M.post(a[0], a[1], ha - 0.2, ha + h * 0.985, big ? 0.09 : 0.07, big ? [0.36, 0.38, 0.38] : [0.42, 0.44, 0.43]); if (e[4] === 1) M.post(b[0], b[1], hb - 0.2, hb + h, 0.09, [0.42, 0.44, 0.43]); if (e[4] === -1 || e[3] % 8 === 0) M.bar(a[0], a[1], ha + h * 0.78, a[0] + dx * 1.5, a[1] + dy * 1.5, HT(a[0] + dx * 1.5, a[1] + dy * 1.5) + 0.05, 0.05, [0.42, 0.44, 0.43]);
    }
  }
  function extras(M, L) {
    var Y = [0.8, 0.56, 0.04], WH = [0.8, 0.8, 0.77], RD = [0.7, 0.06, 0.05];
    for (var e of L) {
      if (e[0] === 'gate') { var a = e[1], d = e[2], h = HT(a[0], a[1]), P = function (s, o) { return [a[0] + d[0] * s - d[1] * o, a[1] + d[1] * s + d[0] * o]; }; M.post(a[0], a[1], h - 0.2, h + 2.6, 0.24, Y);
        var p = P(0.4, 0.35), q = P(5, 0.35), hp = HT(p[0], p[1]), hq = HT(q[0], q[1]); for (var k of [0.25, 1.05, 1.9]) M.bar(p[0], p[1], hp + k, q[0], q[1], hq + k, 0.07, Y); for (k = 0; k <= 8; k++) { var s = P(0.4 + k * 0.575, 0.35), hs = hp + (hq - hp) * k / 8; M.post(s[0], s[1], hs + 0.2, hs + 1.92, 0.045, Y); }
        if (e[3]) { q = P(-0.5, -1.2); h = HT(q[0], q[1]); M.post(q[0], q[1], h, h + 1.05, 0.34, Y); for (k = 0; k < 6; k++) { var z = 0.95 + k * 0.72; M.bar(q[0] - d[0] * k * 0.16, q[1] - d[1] * k * 0.16, h + z, q[0] - d[0] * (k + 1) * 0.16, q[1] - d[1] * (k + 1) * 0.16, h + z + 0.72, 0.1, k % 2 ? RD : WH); } } continue; }
      // manhole cover: a dark iron disc in a concrete ring, flat on the road
      var N = 10, x = e[1], y = e[2]; for (k = 0; k < N; k++) { var A = k / N * 2 * PI, B = (k + 1) / N * 2 * PI, at = function (r, t) { var X = x + Math.cos(t) * r, Yy = y + Math.sin(t) * r; return [X, HT(X, Yy) + ROAD + 0.006, -Yy]; }; M.quad(at(0.01, A), at(0.3, A), at(0.3, B), at(0.01, B), [0, 1, 0], k % 2 ? [0.1, 0.1, 0.1] : [0.13, 0.13, 0.13]); M.quad(at(0.3, A), at(0.42, A), at(0.42, B), at(0.3, B), [0, 1, 0], [0.3, 0.3, 0.29]); }
    }
  }
  function tile(k) { var M = new Mesh3(), W = new Mesh3(), F = new Mesh3(); if (KB.has(k)) kerbTile(M, KB.get(k)); if (FB.has(k)) fenceTile(M, W, FB.get(k)); if (MB.has(k)) extras(F, MB.get(k)); return [M.mesh(ST.solid), W.mesh(ST.link), F.mesh(ST.flatMat)]; }
  var last = null; ST.tick = function (dt, px, py, force) {
    if (!ST.built || (!force && last && hyp(px - last[0], py - last[1]) < 5 && !last[2])) return; var R = LOW ? 110 : 210, made = 0, more = false, want = [];
    for (var i = floor((px - R) / TILE); i <= floor((px + R) / TILE); i++) for (var j = floor((py - R) / TILE); j <= floor((py + R) / TILE); j++) { var dx = max(i * TILE - px, 0, px - (i + 1) * TILE), dy = max(j * TILE - py, 0, py - (j + 1) * TILE), d = hyp(dx, dy), k = (i + 500) * 1000 + j + 500; if (d < R && !chunks.has(k) && (KB.has(k) || FB.has(k) || MB.has(k))) want.push([d, k, i, j]); }
    want.sort(function (a, b) { return a[0] - b[0]; }); for (var w of want) { if (!force && made >= 1 && w[0] > 1) { more = true; break; } chunks.set(w[1], { m: tile(w[1]), i: w[2], j: w[3] }); made++; }
    for (var e of chunks) { var q = e[1]; if (hyp(max(q.i * TILE - px, 0, px - (q.i + 1) * TILE), max(q.j * TILE - py, 0, py - (q.j + 1) * TILE)) > R + 60) { q.m.forEach(function (m) { if (m) { G.scene.remove(m); m.geometry.dispose(); } }); chunks.delete(e[0]); } }
    last = [px, py, more];
  };

  // game: { T, HM, scene, STATICS, densify, splitStatic, pavTex, roads }
  ST.build = function (game) {
    G = game; T = G.T; HM = G.HM; idx = new Int32Array(T.nx * T.ny).fill(-1); tiles = []; var L = D.head.layers, code_ = { lot: 5, path: 3, walk: 2, island: 2, asphalt: 1, pav: 1 };
    for (var k in code_) stamp(points(L[k].v), sums(L[k].i), code_[k]);
    var put = function (x, y, c) { var gi = floor((x - T.x0) / T.cell), gj = floor((y - T.y0) / T.cell), q = gj * T.nx + gi; if (gi < 0 || gj < 0 || gi >= T.nx || gj >= T.ny) return; if (idx[q] < 0) { idx[q] = tiles.length; tiles.push(new Uint8Array(SUB * SUB)); } var k = min(SUB - 1, floor((y - T.y0 - gj * T.cell) / T.cell * SUB)) * SUB + min(SUB - 1, floor((x - T.x0 - gi * T.cell) / T.cell * SUB)); if (c !== 4 || !tiles[idx[q]][k]) tiles[idx[q]][k] = c; };
    for (var t of G.roads) if (t.kind === 'path' || t.kind === 'track') { var tp = G.densify(t.pts, 0.5); for (k = 1; k < tp.length; k++) { var ex = tp[k][0] - tp[k - 1][0], ey = tp[k][1] - tp[k - 1][1], el = hyp(ex, ey) || 1; for (var w = -t.width / 2 - 0.1; w <= t.width / 2 + 0.1; w += 0.45) put(tp[k][0] - ey / el * w, tp[k][1] + ex / el * w, 4); } }
    for (var r of ST.rings) for (var x = r[0] - r[2]; x <= r[0] + r[2]; x += 0.5) for (var y = r[1] - r[2]; y <= r[1] + r[2]; y += 0.5) if (hyp(x - r[0], y - r[1]) < r[2]) put(x, y, 2);
    ST.solid = new T3.MeshLambertMaterial({ vertexColors: true, side: T3.DoubleSide }); ST.solid.name = 'kerbs'; ST.flatMat = new T3.MeshLambertMaterial({ vertexColors: true, side: T3.DoubleSide, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 }); ST.link = new T3.MeshLambertMaterial({ map: linkTexture(), transparent: true, alphaTest: 0.12, side: T3.DoubleSide, vertexColors: true });
    var lam = function (o) { return new T3.MeshLambertMaterial(o); }, park = stones(['#c9ae86', '#bfa27b', '#d2ba94', '#b99a74', '#c4a98a'], '#9a8467', 32, 16), red = stones(['#a35a48', '#97513f', '#ad6552', '#8f4c3e'], '#6f4a40', 32, 16);
    flat('asphalt', ROAD, lam({ color: 0x2b2d31 }), 3, 0); flat('pav', ROAD, lam({ color: 0xffffff, map: G.pavTex }), 3, 0, 2.4); flat('walk', WALK, lam({ color: 0xa9a59c }), 2, LOW ? 450 : 1000); flat('island', WALK, lam({ color: 0xffffff, map: red }), 2, 600, 1.6); flat('path', 0.12, lam({ color: 0xffffff, map: park }), 2, 900, 1.6);
    flat('mark', ROAD + 0.008, lam({ color: 0xe9e6dc }), 5, 420); flat('tactile', WALK + 0.008, lam({ color: 0xd9a916 }), 5, 160); trails(G.roads); var gm = lam({ vertexColors: true }); ENG.emit('material', gm, 'groundFar'); mounds(gm, lam({ color: 0xffffff, map: red }));
  };
  // second part, when the obstacle grid and the road index exist
  ST.finish = function (more) {
    Object.assign(G, more); readKerbs(); readFences();
    for (var f of D.head.fences) { var p = G.densify(f.pts, 6); for (var k = 1; k < p.length; k++) { var a = p[k - 1], b = p[k], l = hyp(b[0] - a[0], b[1] - a[1]); if (l > 0.3) G.addObs((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.atan2(b[1] - a[1], b[0] - a[0]), l / 2, f.kind === 'wall' ? 0.16 : 0.06, f.kind === 'wall' ? 6 : 2.3); } }
    for (var r of G.roads) { if (!r.drivable || r.pav || r.kind === 'service') continue; var q = G.densify(r.pts, 9); for (k = 3; k < q.length - 2; k += 5) { var c = q[k], d = q[k + 1], m = hyp(d[0] - c[0], d[1] - c[1]) || 1, o = ((k * 7) % 5 - 2) * 0.45; if (ST.surface(c[0], c[1]) === 1) bin(MB, c[0], c[1], ['hole', c[0] - (d[1] - c[1]) / m * o, c[1] + (d[0] - c[0]) / m * o]); } }
    ST.built = true;
  };
})();
