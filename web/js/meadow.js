// meadow.js -> window.MEADOW: what grows on the ground near the player: dry grass and thistles on the hills, green tufts and small flowers in the
// parks. Nothing is stored: every 8 m square makes its own plants from its position, and only squares near the player exist. ?off=meadow
(function () {
  'use strict';
  var ENG = window.ENG, T3 = window.THREE; if (!ENG || !T3) return;
  var MD = window.MEADOW = ENG.register('meadow', { ready: false }); if (!ENG.enabled('meadow') || !window.FLORA || !window.FLORA.ready) { ENG.setStatus('meadow', 'off'); return; }
  var LOW = ENG.tier === 'low', S = 8, R = LOW ? 26 : 52, PER = LOW ? 9 : 22, G, kind, T, cells = new Map(), pools = [], last = null, NONE = { parking: 1, pitch: 1, pool: 1, water: 1, track: 1, retail: 1, dog_park: 1, school: 1, cemetery: 1, playground: 1 }, LAWN = { park: 1, green: 1, garden: 1 }, FARM = { farm: 1, orchard: 1 };
  MD.build = function (game) {
    G = game; T = G.T; kind = new Uint8Array(T.nx * T.ny).fill(1);            // 1 dry ground, 2 lawn, 3 farm, 0 nothing
    for (var a of G.areas) { var c = NONE[a.kind] ? 0 : LAWN[a.kind] ? 2 : FARM[a.kind] ? 3 : a.kind === 'forest' || a.kind === 'scrub' ? 1 : -1; if (c < 0 || a.poly.length < 3) continue; var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (var p of a.poly) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
      for (var j = Math.max(0, Math.ceil((y0 - T.y0) / T.cell - 0.5)); j < T.ny && T.y0 + (j + 0.5) * T.cell <= y1; j++) for (var i = Math.max(0, Math.ceil((x0 - T.x0) / T.cell - 0.5)); i < T.nx && T.x0 + (i + 0.5) * T.cell <= x1; i++) if (G.pointInPoly(T.x0 + (i + 0.5) * T.cell, T.y0 + (j + 0.5) * T.cell, a.poly)) kind[j * T.nx + i] = c; }
    pools = ['drygrass', 'thistle', 'tuft', 'flowers'].map(function (sp) { var n = LOW ? 700 : 3200, m = new T3.InstancedMesh(window.FLORA.tree(sp, 0, 0), window.FLORA.material(), n); m.frustumCulled = false; m.receiveShadow = true; m.count = 0; m.cap = n; m.instanceColor = new T3.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3); G.scene.add(m); return m; }); MD.ready = true; ENG.setStatus('meadow', 'ready');
  };
  function cell(ci, cj) {
    var h = (Math.imul(ci, 73856093) ^ Math.imul(cj, 19349663)) >>> 0 || 1, r = function () { h ^= h << 13; h >>>= 0; h ^= h >>> 17; h ^= h << 5; h >>>= 0; return h / 4294967296; }, out = []; r(); r(); r(); var dens = 0.35 + r() * 0.9;
    for (var n = 0; n < PER; n++) {
      var x = (ci + r()) * S, y = (cj + r()) * S, u = r(), v = r(), a = r() * 6.283, w = r(), i = Math.floor((x - T.x0) / T.cell), j = Math.floor((y - T.y0) / T.cell); if (u > dens || i < 1 || j < 1 || i >= T.nx - 1 || j >= T.ny - 1) continue; var k = kind[j * T.nx + i]; if (!k || (k === 3 && w < 0.7) || G.surface(x, y) || G.inBuilding(x, y) || G.inYard(x, y, 0.4)) continue;
      var t = k === 2 ? (w < 0.965 ? 2 : 3) : w < 0.86 ? 0 : 1, s = t === 2 ? 0.55 + v * 0.4 : 0.6 + v * 0.75, c = 0.82 + r() * 0.3; out.push([t, x, G.H(x, y) - 0.03, y, a, s, c * (1 + (v - 0.5) * 0.14), c, c * (0.9 + v * 0.1)]);
    }
    return out;
  }
  var m4 = new T3.Matrix4();
  MD.tick = function (dt, px, py) {
    if (!MD.ready || (last && Math.hypot(px - last[0], py - last[1]) < 4)) return; last = [px, py]; var n = [0, 0, 0, 0], a = Math.floor((px - R) / S), b = Math.floor((px + R) / S), c = Math.floor((py - R) / S), d = Math.floor((py + R) / S);
    if (px < 4000) for (var i = a; i <= b; i++) for (var j = c; j <= d; j++) { if (Math.hypot((i + 0.5) * S - px, (j + 0.5) * S - py) > R) continue; var k = i * 4096 + j, L = cells.get(k); if (!L) cells.set(k, L = cell(i, j)); for (var q of L) { var p = pools[q[0]], o = n[q[0]]; if (o >= p.cap) continue; var cs = Math.cos(q[4]) * q[5], sn = Math.sin(q[4]) * q[5]; m4.set(cs, 0, sn, q[1], 0, q[5], 0, q[2], -sn, 0, cs, -q[3], 0, 0, 0, 1); p.setMatrixAt(o, m4); p.instanceColor.array.set([q[6], q[7], q[8]], o * 3); n[q[0]]++; } }
    pools.forEach(function (p, t) { p.count = n[t]; p.visible = n[t] > 0; p.instanceMatrix.needsUpdate = true; p.instanceColor.needsUpdate = true; }); if (cells.size > 1500) cells.clear();
  };
})();
