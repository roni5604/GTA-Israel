// dig.js -> window.DIG: terrain that can be edited while playing (craters, digging and filling with the shovel, scorch marks).
//
// Where the idea comes from: Voxel Tools for Godot (Zylann/godot_voxel, MIT). That module cannot run in a browser game, and this
// game's world is a height field, not a voxel volume. What is rebuilt here is its way of working, with no code copied:
//   - a tool object that edits the world with shapes: sphere(x, y, r, depth, mode) with modes 'dig', 'fill', 'smooth', 'flatten'
//     (VoxelTool.do_sphere / smooth_sphere with MODE_REMOVE / MODE_ADD),
//   - edits live in sparse blocks on top of the generated world, only the blocks that were touched exist (how its streams save
//     only modified blocks): here a block is one 6 m terrain cell holding a 0.5 m grid of height offsets,
//   - only dirty blocks are re-meshed, grouped per chunk,
//   - everything else reads the edited world through the same query as before: the game's H(x, y) adds the offsets.
// The base terrain grid is 6 m per cell, far too coarse for a crater, which is why the fine blocks are needed.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  var DIG = window.DIG = ENG.register('dig', { ready: false });
  var RES = 0.5, MAXCELLS = 520, MAXOPS = 90, DMIN = -2.4, DMAX = 1.4;
  var G = null, T, CELL, N, N1, THREE, flag, cells = new Map(), chunkOf = new Map(), dirty = new Set(), ops = [], marks = [], replaying = false, saveT = 0;
  var CS = 32;            // cells per terrain chunk side, as in buildTerrain

  // ---- the height overlay the game's H() adds ----
  function at(k, fx, fy) {
    var c = cells.get(k); if (!c) return 0;
    var u = fx * N, v = fy * N, i = u | 0, j = v | 0; if (i >= N) i = N - 1; if (j >= N) j = N - 1;
    var a = u - i, b = v - j, d = c.d, o = j * N1 + i;
    return d[o] * (1 - a) * (1 - b) + d[o + 1] * a * (1 - b) + d[o + N1] * (1 - a) * b + d[o + N1 + 1] * a * b;
  }
  function cell(i, j, make) {
    if (i < 0 || j < 0 || i >= T.nx - 1 || j >= T.ny - 1) return null;
    var k = j * T.nx + i, c = cells.get(k);
    if (!c && make) {
      if (cells.size >= MAXCELLS) return null;
      c = { i: i, j: j, k: k, d: new Float32Array(N1 * N1), hidden: false }; cells.set(k, c); flag[k] = 1;
    }
    return c;
  }
  // fine sample (gx, gy): global index on the 0.5 m lattice. It belongs to up to four cells (shared borders are kept equal).
  function owners(gx, gy, make, out) {
    out.length = 0;
    var i = Math.floor(gx / N), j = Math.floor(gy / N), a = gx - i * N, b = gy - j * N;
    for (var dj = 0; dj <= (b === 0 ? 1 : 0); dj++) for (var di = 0; di <= (a === 0 ? 1 : 0); di++) {
      var c = cell(i - di, j - dj, make); if (c) out.push(c, (b + dj * N) * N1 + (a + di * N));
    }
    return out;
  }
  var _own = [];
  function getS(gx, gy) { var o = owners(gx, gy, false, _own); return o.length ? o[0].d[o[1]] : 0; }
  function setS(gx, gy, v) {
    var o = owners(gx, gy, true, _own), need = (gx % N === 0 ? 2 : 1) * (gy % N === 0 ? 2 : 1);
    if (!o.length) return false;
    for (var q = 0; q < o.length; q += 2) { o[q].d[o[q + 1]] = v; dirty.add(o[q]); }
    return o.length / 2 >= Math.min(need, 1);
  }
  // how much a point may be edited (0..1): never under roads, buildings or anything that stands on the ground
  function mask(x, y) {
    if (x > 4000) return 0;
    var q = G.roadInfo(x, y), m = q.d >= 99 ? 1 : Math.max(0, Math.min(1, (q.d - 0.5) / 1.3)); if (m <= 0) return 0;
    if (G.inBuilding(x, y) || G.inBuilding(x + 0.9, y) || G.inBuilding(x - 0.9, y) || G.inBuilding(x, y + 0.9) || G.inBuilding(x, y - 0.9)) return 0;
    var L = G.obsCell(x, y); if (L) for (var n = 0; n < L.length; n++) { var o = L[n]; if (!o.prop && G.inOBB(x, y, o, 0.35)) return 0; }
    return m;
  }

  // ---- the tool ----
  // mode: 'dig' (remove a bowl, raise a small rim), 'fill' (add a mound), 'smooth', 'flatten' (pull edits back toward the original ground)
  function sphere(x, y, r, depth, mode, quiet) {
    if (!G || !(r > 0)) return false;
    mode = mode || 'dig'; depth = depth == null ? r * 0.3 : depth;
    var R = mode === 'dig' ? r * 1.4 : r, g0x = Math.ceil((x - R - T.x0) / RES), g1x = Math.floor((x + R - T.x0) / RES), g0y = Math.ceil((y - R - T.y0) / RES), g1y = Math.floor((y + R - T.y0) / RES), changed = false, gx, gy;
    var tmp = (mode === 'smooth') ? [] : null;
    for (gy = g0y; gy <= g1y; gy++) for (gx = g0x; gx <= g1x; gx++) {
      var wx = T.x0 + gx * RES, wy = T.y0 + gy * RES, t = Math.hypot(wx - x, wy - y) / r; if (t * r > R) continue;
      var m = mask(wx, wy); if (m <= 0) continue;
      var cur = getS(gx, gy), nv = cur;
      if (mode === 'dig') {
        if (t < 1) { var f = 1 - t * t; nv = cur - depth * f * f * m; }
        if (t > 0.72) { var rt = (t - 0.72) / 0.68, rim = Math.sin(Math.min(1, rt) * Math.PI); nv += depth * 0.16 * rim * rim * m; }            // the thrown-up ring around a hole
      } else if (mode === 'fill') { if (t < 1) { var f2 = 1 - t * t; nv = cur + depth * f2 * f2 * m; } }
      else if (mode === 'flatten') { if (t < 1) nv = cur * (1 - (1 - t * t) * 0.8 * m); }
      else if (mode === 'smooth') { if (t < 1) { var avg = (getS(gx - 1, gy) + getS(gx + 1, gy) + getS(gx, gy - 1) + getS(gx, gy + 1) + cur) / 5; tmp.push(gx, gy, cur + (avg - cur) * (1 - t * t) * m); } continue; }
      nv = nv < DMIN ? DMIN : nv > DMAX ? DMAX : nv;
      if (Math.abs(nv - cur) > 1e-4 && setS(gx, gy, nv)) changed = true;
    }
    if (tmp) for (var q = 0; q < tmp.length; q += 3) if (setS(tmp[q], tmp[q + 1], tmp[q + 2])) changed = true;
    if (!changed) return false;
    remesh();
    if (!replaying) { ops.push([+x.toFixed(2), +y.toFixed(2), +r.toFixed(2), +depth.toFixed(2), mode]); if (ops.length > MAXOPS) ops.shift(); saveT = 2; }
    if (!quiet) ENG.emit('terrainEdit', { x0: x - R - RES, y0: y - R - RES, x1: x + R + RES, y1: y + R + RES });
    return true;
  }

  // ---- meshing: one patch mesh per terrain chunk that has edited cells; the coarse triangles of those cells are switched off ----
  function chunkFor(c) {
    var ci = Math.floor(c.i / CS) * CS, cj = Math.floor(c.j / CS) * CS, key = cj * 4096 + ci, ch = chunkOf.get(key);
    if (ch === undefined) {
      ch = null; var x0 = T.x0 + ci * CELL, y0 = T.y0 + cj * CELL;
      for (var n = 0; n < G.TCH.length; n++) { var t = G.TCH[n]; if (Math.abs(t.x0 - x0) < 0.01 && Math.abs(t.y0 - y0) < 0.01) { ch = { t: t, ci: ci, cj: cj, w: Math.min(CS, T.nx - 1 - ci) + 1, cells: new Set(), mesh: null }; break; } }
      chunkOf.set(key, ch);
    }
    return ch;
  }
  function hideCoarse(ch, c, hide) {
    var ix = ch.t.g.index, li = c.i - ch.ci, lj = c.j - ch.cj, w = ch.w, o = (lj * (w - 1) + li) * 6, a = lj * w + li, b = a + 1, cc = a + w, d = cc + 1, A = ix.array;
    if (hide) { for (var q = 0; q < 6; q++) A[o + q] = a; }
    else { A[o] = a; A[o + 1] = b; A[o + 2] = d; A[o + 3] = a; A[o + 4] = d; A[o + 5] = cc; }
    ix.needsUpdate = true; c.hidden = hide;
  }
  function remesh() {
    if (!dirty.size) return;
    var touched = new Set();
    dirty.forEach(function (c) { var ch = chunkFor(c); if (!ch) return; if (!c.hidden) hideCoarse(ch, c, true); ch.cells.add(c); touched.add(ch); });
    dirty.clear();
    touched.forEach(buildPatch);
  }
  function buildPatch(ch) {
    var n = ch.cells.size, nv = n * N1 * N1, pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), idx = new (nv > 65535 ? Uint32Array : Uint16Array)(n * N * N * 6);
    var src = ch.t.g.attributes, sc = src.color.array, w = ch.w, H = G.H, vo = 0, io = 0, e = RES * 0.5;
    ch.cells.forEach(function (c) {
      var li = c.i - ch.ci, lj = c.j - ch.cj, a = (lj * w + li) * 3, b = a + 3, cc = a + w * 3, d = cc + 3, base = vo, x0 = T.x0 + c.i * CELL, y0 = T.y0 + c.j * CELL;
      for (var j = 0; j <= N; j++) for (var i = 0; i <= N; i++) {
        var fx = i / N, fy = j / N, x = x0 + i * RES, y = y0 + j * RES, o = vo * 3, h = H(x, y);
        pos[o] = x; pos[o + 1] = h; pos[o + 2] = -y;
        var nx = H(x - e, y) - H(x + e, y), nz = H(x, y + e) - H(x, y - e), l = Math.hypot(nx, 2 * e, nz);
        nor[o] = nx / l; nor[o + 1] = 2 * e / l; nor[o + 2] = nz / l;
        for (var q = 0; q < 3; q++) col[o + q] = sc[a + q] * (1 - fx) * (1 - fy) + sc[b + q] * fx * (1 - fy) + sc[cc + q] * (1 - fx) * fy + sc[d + q] * fx * fy;
        // fresh earth where the ground was dug or piled
        var dv = c.d[j * N1 + i], k = Math.min(1, Math.abs(dv) * 1.6); if (k > 0) { col[o] += (0.42 - col[o]) * k * 0.7; col[o + 1] += (0.33 - col[o + 1]) * k * 0.7; col[o + 2] += (0.22 - col[o + 2]) * k * 0.7; }
        uv[vo * 2] = (li + fx) / CS; uv[vo * 2 + 1] = (lj + fy) / CS; vo++;
      }
      for (var jj = 0; jj < N; jj++) for (var ii = 0; ii < N; ii++) { var p = base + jj * N1 + ii, p1 = p + 1, p2 = p + N1, p3 = p2 + 1; idx[io++] = p; idx[io++] = p1; idx[io++] = p3; idx[io++] = p; idx[io++] = p3; idx[io++] = p2; }
    });
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeBoundingSphere();
    if (ch.mesh) { ch.mesh.geometry.dispose(); ch.mesh.geometry = g; }
    else { ch.mesh = new THREE.Mesh(g, ch.t.m.material); ch.mesh.receiveShadow = true; ch.mesh.matrixAutoUpdate = false; ch.mesh.name = 'digPatch'; G.scene.add(ch.mesh); }
  }
  // the patch always wears the chunk's current material (plain far colours, or the painted near texture) and hides with it
  function sync() {
    chunkOf.forEach(function (ch) {
      if (!ch || !ch.mesh) return; var m = ch.t.m;
      if (ch.mesh.material !== m.material) ch.mesh.material = m.material;
      ch.mesh.visible = m.visible && m.geometry === ch.t.g;
    });
  }

  // ---- scorch marks: a soft dark disc draped over the ground (also over roads, where the ground itself is never dug) ----
  var scorchTex = null, MARKS = 26;
  function scorch(x, y, r) {
    if (!G || x > 4000) return;
    if (!scorchTex) {
      var cv = document.createElement('canvas'); cv.width = cv.height = 128; var c2 = cv.getContext('2d'), gr = c2.createRadialGradient(64, 64, 4, 64, 64, 62);
      gr.addColorStop(0, 'rgba(8,7,6,0.92)'); gr.addColorStop(0.45, 'rgba(14,12,10,0.7)'); gr.addColorStop(0.8, 'rgba(20,17,14,0.28)'); gr.addColorStop(1, 'rgba(20,17,14,0)'); c2.fillStyle = gr; c2.fillRect(0, 0, 128, 128);
      var rng = ENG.rng(77); for (var s = 0; s < 90; s++) { var a = rng() * 6.283, d = 18 + rng() * 44; c2.fillStyle = 'rgba(10,9,8,' + (0.1 + rng() * 0.25) + ')'; c2.beginPath(); c2.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 1 + rng() * 4, 0, 7); c2.fill(); }
      scorchTex = new THREE.CanvasTexture(cv);
    }
    var mk = marks.length >= MARKS ? marks.shift() : null, S = 8, n1 = S + 1;
    if (!mk) {
      var g = new THREE.BufferGeometry(), uv = new Float32Array(n1 * n1 * 2), ix = [];
      for (var j = 0; j <= S; j++) for (var i = 0; i <= S; i++) { uv[(j * n1 + i) * 2] = i / S; uv[(j * n1 + i) * 2 + 1] = j / S; }
      for (var jj = 0; jj < S; jj++) for (var ii = 0; ii < S; ii++) { var p = jj * n1 + ii; ix.push(p, p + 1, p + n1 + 1, p, p + n1 + 1, p + n1); }
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n1 * n1 * 3), 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(ix);
      var mat = new THREE.MeshBasicMaterial({ map: scorchTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, opacity: 0.95 });
      mk = { m: new THREE.Mesh(g, mat) }; mk.m.matrixAutoUpdate = false; mk.m.renderOrder = 2; mk.m.name = 'scorch'; G.scene.add(mk.m);
    }
    mk.x = x; mk.y = y; mk.r = r; mk.t = 0; drape(mk); marks.push(mk);
  }
  function drape(mk) {
    var P = mk.m.geometry.attributes.position, A = P.array, S = 8, n1 = S + 1, k = 0;
    for (var j = 0; j <= S; j++) for (var i = 0; i <= S; i++) { var x = mk.x + (i / S * 2 - 1) * mk.r, y = mk.y + (j / S * 2 - 1) * mk.r; A[k++] = x; A[k++] = G.H(x, y) + 0.2; A[k++] = -y; }
    P.needsUpdate = true; mk.m.geometry.computeBoundingSphere();
  }

  // ---- public tools used by the game ----
  // a blast: a bowl with a rim where the ground allows it, and a scorch mark everywhere
  function crater(x, y, r, depth) {
    var ok = sphere(x, y, r, depth == null ? r * 0.26 : depth, 'dig');
    scorch(x, y, r * 1.9);
    for (var n = 0; n < marks.length; n++) if (Math.hypot(marks[n].x - x, marks[n].y - y) < marks[n].r + r * 1.5) drape(marks[n]);
    return ok;
  }
  // the shovel: dig in front of the player, or pile earth while crouching
  function useShovel() {
    var P = G.player; if (P.car || G.inside) return false;
    var fill = P.stance === 1, x = P.x + Math.cos(P.heading) * 1.25, y = P.y + Math.sin(P.heading) * 1.25;
    var ok = sphere(x, y, 1.15, fill ? 0.22 : 0.3, fill ? 'fill' : 'dig');
    if (ok) { G.dust(x, y); G.dust(x + 0.3, y - 0.2); G.haptic(10); } else if (cells.size >= MAXCELLS) G.toast('אי אפשר לחפור עוד. אפשר לאפס את השטח במסך ההגדרות'); else G.toast('כאן אי אפשר לחפור: כביש, בניין או חפץ בדרך');
    return ok;
  }
  function reset() {
    chunkOf.forEach(function (ch) { if (!ch) return; ch.cells.forEach(function (c) { hideCoarse(ch, c, false); }); if (ch.mesh) { G.scene.remove(ch.mesh); ch.mesh.geometry.dispose(); } });
    cells.forEach(function (c) { flag[c.k] = 0; }); cells.clear(); chunkOf.clear(); dirty.clear(); ops.length = 0;
    marks.forEach(function (mk) { G.scene.remove(mk.m); mk.m.geometry.dispose(); mk.m.material.dispose(); }); marks.length = 0;
    try { localStorage.removeItem(key()); } catch (_) {}
    ENG.emit('terrainEdit', { x0: T.x0, y0: T.y0, x1: T.x0 + T.nx * CELL, y1: T.y0 + T.ny * CELL });
  }
  function key() { return 'am_dig_' + G.TOWN.id; }
  function save() { try { localStorage.setItem(key(), JSON.stringify(ops)); } catch (_) {} }
  function load() {
    var L = null; try { L = JSON.parse(localStorage.getItem(key()) || 'null'); } catch (_) {}
    if (!Array.isArray(L)) return; replaying = true;
    for (var n = 0; n < L.length; n++) { var o = L[n]; if (Array.isArray(o) && o.length === 5 && isFinite(o[0] + o[1] + o[2] + o[3])) { sphere(o[0], o[1], o[2], o[3], o[4], true); ops.push(o); } }
    replaying = false;
  }

  // the overlay must exist before the world is built, because H() is used everywhere from the first line on
  ENG.on('boot', function (B) {
    if (!ENG.enabled('dig') || !B.setHeightOverlay) return;
    T = B.T; CELL = T.cell; THREE = B.THREE; N = Math.round(CELL / RES); N1 = N + 1; RES = CELL / N;
    flag = new Uint8Array(T.nx * T.ny); B.setHeightOverlay({ flag: flag, at: at });
  });
  ENG.on('init', function (game) {
    ENG.start('dig', function () {
      if (!flag) throw new Error('height overlay hook missing');
      G = game; load();
      ENG.on('frame', function (dt) { sync(); if (saveT > 0 && (saveT -= dt) <= 0) save(); for (var n = 0; n < marks.length; n++) { var mk = marks[n]; mk.t += dt; mk.m.visible = !G.inside; if (mk.t > 240) mk.m.material.opacity = Math.max(0.35, 0.95 - (mk.t - 240) / 600); } });
      ENG.on('explosion', function (e) { if (e.z != null && e.z - G.H(e.x, e.y) > 2.5) return; var r = Math.max(1.2, Math.min(4.2, (e.r || 6) * 0.42)); crater(e.x, e.y, r, r * 0.24 * Math.min(1.3, e.power || 1)); });
      ENG.items.shovel = function (w) { var P = G.player; if (P.cool > 0) return true; P.cool = w.rate; G.startAct(P, w.act || 'swing', w.rate * 0.9); useShovel(); return true; };
      DIG.ready = true;
    });
  });
  Object.assign(DIG, { sphere: sphere, crater: crater, scorch: scorch, useShovel: useShovel, reset: reset, mask: mask, stats: function () { return { cells: cells.size, ops: ops.length, marks: marks.length, chunks: Array.from(chunkOf.values()).filter(function (c) { return c && c.mesh; }).length }; }, RES: RES });
})();
