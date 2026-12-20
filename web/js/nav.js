// nav.js -> window.NAV: navigation mesh and path finding for people, built on Recast Navigation
// (recastnavigation/recastnavigation, zlib) through recast-navigation-js (isaac-mason/recast-navigation-js, MIT), vendored in web/lib/recast/.
//
// What it does
//   * A tiled Detour navigation mesh is streamed around the player: tiles are built a few steps per frame inside a time budget,
//     dropped when the player walks away, and rebuilt when the terrain is edited or a knocked-down prop changes state.
//   * Every tile is built from the game's own collision data (terrain height field, building footprints, the OBST obstacle boxes,
//     yard fences with their gates), so the mesh agrees with what `collide` lets a person do.
//   * Queries: NAV.path, NAV.reachable, NAV.nearest, NAV.random, NAV.clear, NAV.stats.
//   * Steering: the takeover handlers 'steer' and 'steerAway' give people who chase, follow or flee a direction along a cached path.
// If the library fails to load the handlers are never installed and the game moves people in straight lines as before.
// Notes for the owner: docs/libs/recast.md
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  var NAV = window.NAV = ENG.register('nav', {
    ready: false, cfg: null,
    path: function () { return null; }, reachable: function () { return false; }, nearest: function () { return null; },
    random: function () { return null; }, clear: function () { return false; }, invalidate: function () {}, stats: function () { return { ready: false }; }
  });
  var now = function () { return performance.now(); };

  // ---------- parameters (see docs/libs/recast.md for the reasoning) ----------
  function config(tier) {
    var low = tier === 'low';
    return {
      cs: low ? 0.3 : 0.25,            // cell size (m): fences are 0.32 m thick and people 0.8 m wide, so 0.25 to 0.3 m keeps every real gap
      ch: 0.25,                        // cell height (m)
      tileCells: low ? 96 : 128,       // tile = 28.8 m (low) or 32 m (high)
      border: 4,                       // extra cells around a tile so that neighbouring tiles agree along their shared edge
      radius: 0.4,                     // people are circles of radius 0.4 in `collide(n, 0.4)`
      height: 2.0,                     // a standing person
      climb: 0.75,                     // height step between two neighbouring cells that still counts as walkable ground (steep slopes are walked in the game)
      gate: low ? 0.36 : 0.3,          // half width of the corridor opened through a pedestrian gate
      build: low ? 46 : 72,            // tiles closer than this to the player are built (m)
      keep: low ? 66 : 100,            // tiles farther than this are dropped (m)
      budget: low ? 3 : 2,             // CPU per frame for building, while there is something to build (ms)
      budgetIdle: 7,                   // the same on the start screen, before the game runs
      regionMin: 12, regionMerge: 400, // in cells
      edgeLen: 12, simplify: 1.1,      // contour: longest wall edge (m) and how far (in cells) the outline may stray from the cells
      vertsPerPoly: 6,
      detail: false,                   // no detail mesh: paths are 2D, heights come from the game's own H(x, y)
      replan: low ? 1.0 : 0.6,         // seconds between two path searches of one person (plus when the target moves or the person is blocked)
      fleeK: low ? 4 : 6,              // candidate points tried when someone looks for a place to run to
      fleeR: 26,                       // how far a fleeing person looks for such a place (m)
      plansPerFrame: low ? 2 : 4,      // path searches allowed in one frame; the rest keep their old path one more frame
      maxTiles: 128, maxPolys: 4096
    };
  }

  ENG.on('init', function (g) {
    ENG.start('nav', async function () {
      var R = await ENG.loadModule(ENG.base + 'recast/recast-navigation.mjs');
      await R.initWasm(new URL(ENG.base + 'recast/recast-navigation.wasm.wasm', document.baseURI).href);
      setup(R, g);
    });
  });

  function setup(R, g) {
    var C = NAV.cfg = config(ENG.tier), Raw = R.Raw, M = Raw.Module, RC = Raw.Recast;
    var q = new URLSearchParams(location.search);
    if (q.get('navcs')) C.cs = +q.get('navcs');            // test switches
    if (q.get('navbuild')) { C.build = +q.get('navbuild'); C.keep = C.build + 28; }
    if (q.has('navdetail')) C.detail = true;
    var H = g.H, cs = C.cs, ch = C.ch, TS = C.tileCells * cs, BW = C.tileCells + 2 * C.border, RAD = C.radius;
    var ox = Math.floor((g.XMIN - 6) / TS) * TS, oy = Math.floor((g.YMIN - 6) / TS) * TS;            // tile grid origin (game x, game y)
    var NTX = Math.ceil((g.XMAX + 6 - ox) / TS), NTY = Math.ceil((g.YMAX + 6 - oy) / TS);
    var wHeight = Math.ceil(C.height / ch), wClimb = Math.floor(C.climb / ch);
    // Recast is y-up: recast (x, y, z) = game (x, h, y). The mapping mirrors one axis, which no Recast or Detour step depends on.

    // ---------- the Detour mesh and its query object ----------
    var navMesh = new R.NavMesh();
    var prm = R.NavMeshParams.create({ orig: { x: ox, y: 0, z: oy }, tileWidth: TS, tileHeight: TS, maxTiles: C.maxTiles, maxPolys: C.maxPolys });
    if (!navMesh.initTiled(prm)) throw new Error('navmesh init failed');
    var query = new R.NavMeshQuery(navMesh, { maxNodes: 2048 }), Q = query.raw, FILT = query.defaultFilter.raw;
    var ctx = new R.RecastBuildContext(false);

    // ---------- static inputs, indexed by tile once ----------
    var tkey = function (tx, ty) { return ty * 4096 + tx; };
    var MARG = C.border * cs + RAD + cs;            // how far outside a tile its inputs can matter
    function indexBoxes(list, bbOf) {
      var idx = new Map();
      for (var k = 0; k < list.length; k++) {
        var bb = bbOf(list[k]); if (!bb) continue;
        var i0 = Math.max(0, Math.floor((bb[0] - MARG - ox) / TS)), i1 = Math.min(NTX - 1, Math.floor((bb[2] + MARG - ox) / TS));
        var j0 = Math.max(0, Math.floor((bb[1] - MARG - oy) / TS)), j1 = Math.min(NTY - 1, Math.floor((bb[3] + MARG - oy) / TS));
        for (var j = j0; j <= j1; j++) for (var i = i0; i <= i1; i++) { var key = tkey(i, j), L = idx.get(key); if (!L) idx.set(key, L = []); L.push(list[k]); }
      }
      return idx;
    }
    var polyBB = function (b) { if (b.bb) return b.bb; var P = b.poly, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (var i = 0; i < P.length; i++) { x0 = Math.min(x0, P[i][0]); x1 = Math.max(x1, P[i][0]); y0 = Math.min(y0, P[i][1]); y1 = Math.max(y1, P[i][1]); } return [x0, y0, x1, y1]; };
    var BIDX = indexBoxes(g.W.buildings, polyBB);
    // Pedestrian gates. The front fence of a yard has a gap of 1.1 m with a post on each side (1.0 m clear): a circle of radius 0.4 does fit,
    // but only 0.2 m of slack is left, less than one cell. So the gate is opened explicitly as a corridor through the fence line.
    var GATES = [];
    (g.LOTS || []).forEach(function (t) {
      if (t.road && !(t.front >= 1.2)) return;            // no gate: the fence runs in front of the door
      GATES.push({ x: t.ox + t.fx * t.F + t.sx * t.ds, y: t.oy + t.fy * t.F + t.sy * t.ds, fx: t.fx, fy: t.fy });
    });
    var GIDX = indexBoxes(GATES, function (a) { return [a.x - 1.5, a.y - 1.5, a.x + 1.5, a.y + 1.5]; });

    // ---------- buffers shared by all tile builds ----------
    var GS = Math.max(2, Math.min(4, (g.CELL || 6) / 2));            // terrain is bilinear over 4 or 6 m cells: triangles of half a cell follow it within centimetres
    var ext = BW * cs + 1, NV = Math.ceil(ext / GS) + 1, gs = ext / (NV - 1);
    var vertsA = new R.FloatArray(), trisA = new R.IntArray(), areasA = new R.UnsignedCharArray();
    vertsA.resize(NV * NV * 3); trisA.resize((NV - 1) * (NV - 1) * 6); areasA.resize((NV - 1) * (NV - 1) * 2);
    (function () { var t = trisA.getHeapView(), k = 0; for (var j = 0; j < NV - 1; j++) for (var i = 0; i < NV - 1; i++) { var a = j * NV + i, b = a + 1, c = a + NV, d = c + 1; t[k++] = a; t[k++] = c; t[k++] = b; t[k++] = b; t[k++] = c; t[k++] = d; } areasA.getHeapView().fill(RC.WALKABLE_AREA); })();
    var mask = new Uint8Array(BW * BW), seen = new Set();
    var NT = (NV - 1) * (NV - 1) * 2;

    // ---------- one tile: a list of small steps, so a frame never pays for a whole tile ----------
    var STEPS = ['terrain', 'heightfield', 'compact', 'mask', 'distance', 'regions', 'contours', 'polymesh', 'detour'];
    var stepMs = STEPS.map(function () { return { n: 0, sum: 0, max: 0 }; });
    var layoutOk = null;
    function tileDist(tx, ty, x, y) { var x0 = ox + tx * TS, y0 = oy + ty * TS, dx = Math.max(x0 - x, 0, x - x0 - TS), dy = Math.max(y0 - y, 0, y - y0 - TS); return Math.hypot(dx, dy); }

    function collectObstacles(x0, y0, x1, y1) {
      seen.clear(); var OC = g.OC || 8;
      for (var j = Math.floor((y0 - 1) / OC); j <= Math.floor((y1 + 1) / OC); j++) for (var i = Math.floor((x0 - 1) / OC); i <= Math.floor((x1 + 1) / OC); i++) {
        var L = g.obsCell(i * OC + 1, j * OC + 1); if (L) for (var k = 0; k < L.length; k++) seen.add(L[k]);
      }
      return seen;
    }
    // mask bits: 1 = building, 2 = obstacle box, 4 = outside the playable rectangle
    function rasterBox(o, bx0, by0) {
      var hl = o.hl, hw = o.hw, ux = o.ux, uy = o.uy, ex = Math.abs(ux) * hl + Math.abs(uy) * hw + RAD, ey = Math.abs(uy) * hl + Math.abs(ux) * hw + RAD;
      var i0 = Math.max(0, Math.ceil((o.cx - ex - bx0) / cs - 0.5)), i1 = Math.min(BW - 1, Math.floor((o.cx + ex - bx0) / cs - 0.5));
      var j0 = Math.max(0, Math.ceil((o.cy - ey - by0) / cs - 0.5)), j1 = Math.min(BW - 1, Math.floor((o.cy + ey - by0) / cs - 0.5)), r2 = RAD * RAD;
      for (var j = j0; j <= j1; j++) { var dy = by0 + (j + 0.5) * cs - o.cy, row = j * BW;
        for (var i = i0; i <= i1; i++) { var dx = bx0 + (i + 0.5) * cs - o.cx, ax = Math.abs(dx * ux + dy * uy) - hl, ay = Math.abs(-dx * uy + dy * ux) - hw;
          if (ax <= 0 ? ay < RAD : ay <= 0 ? ax < RAD : ax * ax + ay * ay < r2) mask[row + i] |= 2; } }
    }
    var xs = [];
    function rasterPoly(P, bx0, by0) {            // the footprint (scan lines) and a band of one radius around its outline
      var n = P.length, k, y0 = 1e9, y1 = -1e9;
      for (k = 0; k < n; k++) { if (P[k][1] < y0) y0 = P[k][1]; if (P[k][1] > y1) y1 = P[k][1]; }
      var j0 = Math.max(0, Math.ceil((y0 - by0) / cs - 0.5)), j1 = Math.min(BW - 1, Math.floor((y1 - by0) / cs - 0.5)), i, j;
      for (j = j0; j <= j1; j++) {
        var y = by0 + (j + 0.5) * cs; xs.length = 0;
        for (k = 0; k < n; k++) { var a = P[k], b = P[(k + 1) % n]; if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])); }
        xs.sort(function (p, q) { return p - q; });
        for (k = 0; k + 1 < xs.length; k += 2) { var ia = Math.max(0, Math.ceil((xs[k] - bx0) / cs - 0.5)), ib = Math.min(BW - 1, Math.floor((xs[k + 1] - bx0) / cs - 0.5)); for (i = ia; i <= ib; i++) mask[j * BW + i] |= 1; }
      }
      var r2 = RAD * RAD;
      for (k = 0; k < n; k++) {
        var p = P[k], e = P[(k + 1) % n], vx = e[0] - p[0], vy = e[1] - p[1], l2 = vx * vx + vy * vy || 1;
        var a0 = Math.max(0, Math.ceil((Math.min(p[0], e[0]) - RAD - bx0) / cs - 0.5)), a1 = Math.min(BW - 1, Math.floor((Math.max(p[0], e[0]) + RAD - bx0) / cs - 0.5));
        var b0 = Math.max(0, Math.ceil((Math.min(p[1], e[1]) - RAD - by0) / cs - 0.5)), b1 = Math.min(BW - 1, Math.floor((Math.max(p[1], e[1]) + RAD - by0) / cs - 0.5));
        for (j = b0; j <= b1; j++) { var py = by0 + (j + 0.5) * cs - p[1];
          for (i = a0; i <= a1; i++) { var px = bx0 + (i + 0.5) * cs - p[0], t = (px * vx + py * vy) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t; var qx = px - vx * t, qy = py - vy * t; if (qx * qx + qy * qy < r2) mask[j * BW + i] |= 1; } }
      }
    }
    function carveGate(a, bx0, by0) {            // forget the fence and the posts inside a short corridor through the gate
      var hl = 0.16 + RAD + 1.5 * cs, hw = C.gate, ex = Math.abs(a.fx) * hl + Math.abs(a.fy) * hw, ey = Math.abs(a.fy) * hl + Math.abs(a.fx) * hw;
      var i0 = Math.max(0, Math.ceil((a.x - ex - bx0) / cs - 0.5)), i1 = Math.min(BW - 1, Math.floor((a.x + ex - bx0) / cs - 0.5));
      var j0 = Math.max(0, Math.ceil((a.y - ey - by0) / cs - 0.5)), j1 = Math.min(BW - 1, Math.floor((a.y + ey - by0) / cs - 0.5));
      for (var j = j0; j <= j1; j++) { var dy = by0 + (j + 0.5) * cs - a.y;
        for (var i = i0; i <= i1; i++) { var dx = bx0 + (i + 0.5) * cs - a.x; if (Math.abs(dx * a.fx + dy * a.fy) <= hl && Math.abs(-dx * a.fy + dy * a.fx) <= hw) mask[j * BW + i] &= ~2; } }
    }
    function propSig(props) { var s = 0; for (var i = 0; i < props.length; i++) if (props[i].dead) s += i + 1; return s; }

    var stepFn = {
      terrain: function (J) {
        var v = vertsA.getHeapView(), k = 0, lo = 1e9, hi = -1e9, x0 = J.bx0 - 0.5, y0 = J.by0 - 0.5;
        for (var j = 0; j < NV; j++) for (var i = 0; i < NV; i++) { var x = x0 + i * gs, y = y0 + j * gs, h = H(x, y); v[k++] = x; v[k++] = h; v[k++] = y; if (h < lo) lo = h; if (h > hi) hi = h; }
        J.hmin = Math.floor((lo - 1) / ch) * ch; J.hmax = hi + 3;
      },
      heightfield: function (J) {
        J.hf = R.allocHeightfield();
        if (!R.createHeightfield(ctx, J.hf, BW, BW, [J.bx0, J.hmin, J.by0], [J.bx0 + BW * cs, J.hmax, J.by0 + BW * cs], cs, ch)) throw new Error('createHeightfield');
        if (!R.rasterizeTriangles(ctx, vertsA, NV * NV, trisA, areasA, NT, J.hf, wClimb)) throw new Error('rasterizeTriangles');
      },
      compact: function (J) {
        J.chf = R.allocCompactHeightfield();
        if (!R.buildCompactHeightfield(ctx, wHeight, wClimb, J.hf, J.chf)) throw new Error('buildCompactHeightfield');
        R.freeHeightfield(J.hf); J.hf = null;
      },
      mask: function (J) {
        // The agent radius is applied here, exactly (a cell is walkable when its centre is at least one radius away from every box and wall),
        // instead of Recast's voxel erosion: this is the same circle-against-box test the game's `collide` uses.
        var bx0 = J.bx0, by0 = J.by0, i, j, k;
        mask.fill(0);
        var seenO = collectObstacles(bx0 - RAD, by0 - RAD, bx0 + BW * cs + RAD, by0 + BW * cs + RAD), props = [];
        seenO.forEach(function (o) { if (o.prop) props.push(o); if (!o.dead) rasterBox(o, bx0, by0); });            // people are pushed out of every box, low ones too (collide(n, 0.4) passes no height)
        seen.clear(); J.props = props; J.sig = propSig(props);
        var G = GIDX.get(J.key); if (G) for (k = 0; k < G.length; k++) carveGate(G[k], bx0, by0);
        var B = BIDX.get(J.key); if (B) for (k = 0; k < B.length; k++) rasterPoly(B[k].poly, bx0, by0);
        for (j = 0; j < BW; j++) { var y = by0 + (j + 0.5) * cs, oy_ = y < g.YMIN || y > g.YMAX; for (i = 0; i < BW; i++) { var x = bx0 + (i + 0.5) * cs; if (oy_ || x < g.XMIN || x > g.XMAX) mask[j * BW + i] |= 4; } }
        // write the mask into the compact height field: blocked cells get the null area
        var chf = J.chf.raw, p = M.getPointer(chf), n = chf.spanCount, U32 = M.HEAPU32, U8 = M.HEAPU8;
        if (layoutOk === null) layoutOk = M.HEAP32[p >> 2] === chf.width && M.HEAP32[(p + 8) >> 2] === n && Math.abs(M.HEAPF32[(p + 52) >> 2] - chf.cs) < 1e-6 && U8[U32[(p + 72) >> 2]] === chf.get_areas(0);
        if (!layoutOk) throw new Error('unexpected rcCompactHeightfield layout');
        var cells = U32[(p + 60) >> 2] >> 2, areas = U32[(p + 72) >> 2], free = 0;
        if (n === BW * BW) { for (i = 0; i < n; i++) if (mask[i]) U8[areas + i] = 0; else free++; }            // one span per cell: the terrain is a single surface
        else for (i = 0; i < BW * BW; i++) { var c = U32[cells + i], s0 = c & 0xffffff, cnt = c >>> 24; for (k = 0; k < cnt; k++) if (mask[i]) U8[areas + s0 + k] = 0; else free++; }
        J.free = free;
      },
      distance: function (J) { if (J.free && !R.buildDistanceField(ctx, J.chf)) throw new Error('buildDistanceField'); },
      regions: function (J) { if (J.free && !R.buildRegions(ctx, J.chf, C.border, C.regionMin, C.regionMerge)) throw new Error('buildRegions'); },
      contours: function (J) {
        if (!J.free) return;
        J.cset = R.allocContourSet();
        if (!R.buildContours(ctx, J.chf, C.simplify, Math.round(C.edgeLen / cs), J.cset, R.Recast.RC_CONTOUR_TESS_WALL_EDGES)) throw new Error('buildContours');
      },
      polymesh: function (J) {
        if (!J.free) return;
        J.pm = R.allocPolyMesh();
        if (!R.buildPolyMesh(ctx, J.cset, C.vertsPerPoly, J.pm)) throw new Error('buildPolyMesh');
        if (C.detail) { J.dm = R.allocPolyMeshDetail(); if (!R.buildPolyMeshDetail(ctx, J.pm, J.chf, 6 * cs, ch, J.dm)) throw new Error('buildPolyMeshDetail'); }
        R.freeCompactHeightfield(J.chf); J.chf = null; R.freeContourSet(J.cset); J.cset = null;
      },
      detour: function (J) {
        var T = { tx: J.tx, ty: J.ty, key: J.key, ref: 0, data: null, polys: 0, bytes: 0, props: J.props, sig: J.sig, dirty: false, dbg: null, ms: 0 };
        var pm = J.pm, np = pm ? pm.raw.npolys : 0;
        if (np > 0) {
          var raw = pm.raw, i;
          for (i = 0; i < np; i++) { raw.set_areas(i, 0); raw.set_flags(i, 1); }
          var P = new R.NavMeshCreateParams();
          P.setPolyMeshCreateParams(pm); if (J.dm) P.setPolyMeshDetailCreateParams(J.dm);
          P.setWalkableHeight(C.height); P.setWalkableRadius(RAD); P.setWalkableClimb(C.climb); P.setCellSize(cs); P.setCellHeight(ch);
          P.setBuildBvTree(true); P.setTileX(J.tx); P.setTileY(J.ty);
          var res = R.createNavMeshData(P); P.destroy();
          if (res.success) { T.data = res.navMeshData; T.polys = np; T.bytes = res.navMeshData.size; if (NAV.debugOn) T.dbg = debugPolys(raw); }
        }
        // swap: the old tile (if any) serves queries until this very moment
        var old = tiles.get(J.key); if (old) dropTile(old);
        if (T.data) { var ad = navMesh.addTile(T.data, 0, 0); if (R.statusFailed(ad.status)) { T.data.destroy(); T.data = null; T.polys = T.bytes = 0; } else T.ref = ad.tileRef; }
        tiles.set(J.key, T); T.ms = J.ms; built.n++; built.sum += J.ms; if (J.ms > built.max) built.max = J.ms;
        if (NAV.debugOn) debugTile(T);
        meshVersion++;
      }
    };
    function freeJob(J) {
      if (J.hf) R.freeHeightfield(J.hf); if (J.chf) R.freeCompactHeightfield(J.chf); if (J.cset) R.freeContourSet(J.cset);
      if (J.pm) R.freePolyMesh(J.pm); if (J.dm) R.freePolyMeshDetail(J.dm); J.hf = J.chf = J.cset = J.pm = J.dm = null;
    }
    function dropTile(T) {
      if (T.ref) navMesh.removeTile(T.ref); if (T.data) T.data.destroy(); T.ref = 0; T.data = null;
      if (T.mesh) { g.scene.remove(T.mesh); T.mesh.geometry.dispose(); T.mesh = null; } if (T.fill) { g.scene.remove(T.fill); T.fill.geometry.dispose(); T.fill = null; }
    }

    // ---------- streaming: which tiles exist ----------
    var tiles = new Map(), queue = [], job = null, built = { n: 0, sum: 0, max: 0 }, meshVersion = 0, failed = 0;
    var lastPlan = { x: 1e9, y: 1e9, t: 0 }, frameMs = { sum: 0, n: 0, max: 0 }, dead = false;
    function planTiles(px, py) {
      lastPlan.x = px; lastPlan.y = py; queue.length = 0;
      var i0 = Math.max(0, Math.floor((px - C.build - ox) / TS)), i1 = Math.min(NTX - 1, Math.floor((px + C.build - ox) / TS));
      var j0 = Math.max(0, Math.floor((py - C.build - oy) / TS)), j1 = Math.min(NTY - 1, Math.floor((py + C.build - oy) / TS));
      for (var j = j0; j <= j1; j++) for (var i = i0; i <= i1; i++) {
        var d = tileDist(i, j, px, py); if (d > C.build) continue; var key = tkey(i, j), T = tiles.get(key);
        if (job && job.key === key) continue;
        if (!T) queue.push({ tx: i, ty: j, key: key, d: d }); else if (T.dirty) queue.push({ tx: i, ty: j, key: key, d: d + 1000 });
      }
      queue.sort(function (a, b) { return a.d - b.d; });
      tiles.forEach(function (T, key) { if (tileDist(T.tx, T.ty, px, py) > C.keep) { dropTile(T); tiles.delete(key); meshVersion++; } });
      if (job && tileDist(job.tx, job.ty, px, py) > C.keep) { freeJob(job); job = null; }
    }
    function startJob(e) {
      job = { tx: e.tx, ty: e.ty, key: e.key, step: 0, ms: 0, bx0: ox + e.tx * TS - C.border * cs, by0: oy + e.ty * TS - C.border * cs, hf: null, chf: null, cset: null, pm: null, dm: null, free: 0 };
      var T = tiles.get(e.key); if (T) T.dirty = false;
    }
    function stepJob() {
      var J = job, k = J.step, t0 = now();
      try { stepFn[STEPS[k]](J); } catch (err) { failed++; console.warn('[nav] tile', J.tx, J.ty, 'failed at', STEPS[k], err && err.message || err); freeJob(J); job = null; if (!tiles.has(J.key)) tiles.set(J.key, { tx: J.tx, ty: J.ty, key: J.key, ref: 0, data: null, polys: 0, bytes: 0, props: [], sig: 0, dirty: false, ms: 0 }); if (failed > 8) shutdown('tile builds keep failing: ' + (err && err.message || err)); return; }
      var ms = now() - t0, S = stepMs[k]; S.n++; S.sum += ms; if (ms > S.max) S.max = ms; J.ms += ms;
      if (++J.step >= STEPS.length) { freeJob(J); job = null; }
    }
    function shutdown(why) {            // give the game back its straight lines
      NAV.ready = false; dead = true; delete ENG.h.steer; delete ENG.h.steerAway; queue.length = 0; ENG.setStatus('nav', 'failed: ' + why);
    }
    function markDirty(x0, y0, x1, y1) {
      var n = 0; tiles.forEach(function (T) { var tx0 = ox + T.tx * TS - MARG, ty0 = oy + T.ty * TS - MARG; if (x1 >= tx0 && x0 <= tx0 + TS + 2 * MARG && y1 >= ty0 && y0 <= ty0 + TS + 2 * MARG) { T.dirty = true; n++; } });
      if (n) lastPlan.x = 1e9; return n;
    }
    NAV.invalidate = markDirty;
    ENG.on('terrainEdit', function (e) { if (e) markDirty(e.x0, e.y0, e.x1, e.y1); });
    ENG.on('teleport', function () { lastPlan.x = 1e9; });
    var sigT = 0, clock = 0;
    ENG.on('tick', function (dt) { clock += dt; });
    ENG.on('frame', function (dt) {
      if (dead) return;
      var P = g.player, t0 = now();
      if (P.x < 4000) {            // interiors are rooms far outside the map: keep the mesh of the street the player left
        if (Math.hypot(P.x - lastPlan.x, P.y - lastPlan.y) > 4 || (lastPlan.t -= dt) <= 0) { lastPlan.t = 1; planTiles(P.x, P.y); }
        if ((sigT -= dt) <= 0) { sigT = 0.7; var ch_ = false; tiles.forEach(function (T) { if (!T.dirty && T.props.length && propSig(T.props) !== T.sig) { T.dirty = true; ch_ = true; } }); if (ch_) planTiles(P.x, P.y); }            // a prop fell or stood up again
      }
      if (job || queue.length) {
        var budget = g.started ? C.budget : C.budgetIdle, first = true;
        while (job || queue.length) {
          if (!job) startJob(queue.shift());
          var S = stepMs[job.step], est = S.n ? S.sum / S.n : 0.5;
          if (!first && now() - t0 + est > budget) break;
          stepJob(); first = false;
          if (now() - t0 >= budget) break;
        }
        var ms = now() - t0; frameMs.sum += ms; frameMs.n++; if (ms > frameMs.max) frameMs.max = ms;
      }
      plansLeft = C.plansPerFrame;
      if (NAV.debugOn) debugFrame(dt);
    });

    // ---------- queries (raw Detour calls with reused output objects: no garbage besides the returned path) ----------
    var refO = new Raw.UnsignedIntRef(), ptO = new Raw.Vec3(), boolO = new Raw.BoolRef(), cntO = new Raw.IntRef(), hitO = new M.dtRaycastHit();
    var MAXP = 256, MAXS = 64, polysA = new R.UnsignedIntArray(), spA = new R.FloatArray(), spF = new R.UnsignedCharArray(), spR = new R.UnsignedIntArray();
    spA.resize(MAXS * 3); spF.resize(MAXS); spR.resize(MAXS);
    var P3 = [0, 0, 0], Q3 = [0, 0, 0], E3 = [0, 60, 0], qs = { n: 0, ms: 0, max: 0, fail: 0 };
    var PARTIAL = R.Detour.DT_PARTIAL_RESULT;
    var nr = { ref: 0, x: 0, y: 0 };
    function nearestRef(x, y, e) {            // the polygon nearest to (x, y) within e metres; fills nr
      P3[0] = x; P3[1] = H(x, y); P3[2] = y; E3[0] = e; E3[2] = e; refO.value = 0;
      var st = Q.findNearestPoly(P3, E3, FILT, refO, ptO, boolO);
      nr.ref = R.statusSucceed(st) ? refO.value : 0; if (nr.ref) { nr.x = ptO.x; nr.y = ptO.z; }
      return nr.ref;
    }
    // straight walk on the mesh from a to b without touching a wall
    function rayClear(aref, ax, ay, bx, by) {
      P3[0] = ax; P3[1] = H(ax, ay); P3[2] = ay; Q3[0] = bx; Q3[1] = H(bx, by); Q3[2] = by; hitO.maxPath = 0; hitO.t = 0;
      var st = Q.raycast(aref, P3, Q3, FILT, 0, hitO, 0);
      return !R.statusFailed(st) && hitO.t >= 1;
    }
    // path from a to b as [[x, y], ...] (the first point is a itself). out.partial is true when b could not be reached and the path ends at the
    // nearest reachable point; out.len is the length in metres. null when a or b is not on the mesh.
    function findPath(ax, ay, bx, by, ea, eb) {
      var t0 = now(); qs.n++;
      var sref = nearestRef(ax, ay, ea || 1.5); if (!sref) { qs.fail++; return null; }
      var sx = nr.x, sy = nr.y;
      var eref = nearestRef(bx, by, eb || 2.5); if (!eref) { qs.fail++; return null; }
      var ex = nr.x, ey = nr.y, off = Math.hypot(ex - bx, ey - by);
      P3[0] = sx; P3[1] = H(sx, sy); P3[2] = sy; Q3[0] = ex; Q3[1] = H(ex, ey); Q3[2] = ey;
      var st = Q.findPath(sref, eref, P3, Q3, FILT, polysA.raw, MAXP), np = polysA.raw.size;
      if (R.statusFailed(st) || np <= 0) { qs.fail++; return null; }
      var partial = (st & PARTIAL) !== 0 || polysA.raw.get(np - 1) !== eref;
      if (partial) { var st2 = Q.closestPointOnPoly(polysA.raw.get(np - 1), Q3, ptO, boolO); if (!R.statusFailed(st2)) { Q3[0] = ptO.x; Q3[1] = ptO.y; Q3[2] = ptO.z; } }
      cntO.value = 0;
      st = Q.findStraightPath(P3, Q3, polysA.raw, spA.raw, spF.raw, spR.raw, cntO, MAXS, 0);
      var n = cntO.value;
      if (R.statusFailed(st) || n < 1) { qs.fail++; return null; }
      var v = spA.getHeapView(), out = [[ax, ay]], len = 0, lx = ax, ly = ay;
      for (var i = 0; i < n; i++) { var x = v[i * 3], y = v[i * 3 + 2], d = Math.hypot(x - lx, y - ly); if (d < 0.05 && i < n - 1) continue; len += d; out.push([x, y]); lx = x; ly = y; }
      out.partial = partial; out.len = len; out.off = partial ? Math.hypot(lx - bx, ly - by) : off;
      var ms = now() - t0; qs.ms += ms; if (ms > qs.max) qs.max = ms;
      return out;
    }
    NAV.path = function (ax, ay, bx, by) { return findPath(ax, ay, bx, by); };
    NAV.reachable = function (ax, ay, bx, by) { var p = findPath(ax, ay, bx, by); return !!p && !p.partial && p.off < 1; };
    NAV.nearest = function (x, y, r) { return nearestRef(x, y, r || 3) ? [nr.x, nr.y] : null; };
    NAV.clear = function (ax, ay, bx, by) { var a = nearestRef(ax, ay, 1.5); return !!a && rayClear(a, nr.x, nr.y, bx, by); };
    // a random point that can be reached from (x, y) by walking, at most about r metres away
    NAV.random = function (x, y, r) {
      var a = nearestRef(x, y, 2.5); if (!a) return null;
      P3[0] = nr.x; P3[1] = H(nr.x, nr.y); P3[2] = nr.y; refO.value = 0;
      var st = Q.findRandomPointAroundCircle(a, P3, r || 20, FILT, refO, ptO);
      return R.statusSucceed(st) && refO.value ? [ptO.x, ptO.z] : null;
    };
    NAV.stats = function () {
      var polys = 0, bytes = 0, empty = 0, dirty = 0; tiles.forEach(function (T) { polys += T.polys; bytes += T.bytes; if (!T.ref) empty++; if (T.dirty) dirty++; });
      var steps = {}; STEPS.forEach(function (s, i) { var S = stepMs[i]; steps[s] = { avg: S.n ? +(S.sum / S.n).toFixed(3) : 0, max: +S.max.toFixed(3) }; });
      return { ready: NAV.ready, tier: ENG.tier, cs: cs, tile: TS, tiles: tiles.size, empty: empty, dirty: dirty, queued: queue.length + (job ? 1 : 0), polys: polys, tileBytes: bytes, wasmHeap: M.HEAPU8.length,
        built: built.n, tileMsAvg: built.n ? +(built.sum / built.n).toFixed(2) : 0, tileMsMax: +built.max.toFixed(2), steps: steps, frameMsAvg: frameMs.n ? +(frameMs.sum / frameMs.n).toFixed(2) : 0, frameMsMax: +frameMs.max.toFixed(2),
        queries: qs.n, queryMsAvg: qs.n ? +(qs.ms / qs.n).toFixed(4) : 0, queryMsMax: +qs.max.toFixed(3), queryFail: qs.fail, agents: agents.length, plans: plans, steerCalls: steerCalls, failed: failed };
    };
    NAV.tiles = tiles; NAV.raw = { R: R, navMesh: navMesh, query: query };

    // ---------- steering: a cached path per person ----------
    // 'steer' (n, tx, ty): unit direction toward the target along the mesh, or null when there is no mesh under the person (the game then walks straight).
    // 'steerAway' (n, fx, fy, short): unit direction for running away from a point; short = a few steps back (an armed person keeping the distance).
    // The returned object is reused: { x, y, turn } where turn says the direction differs from the straight line, so the person should face where it walks.
    var ST = new WeakMap(), agents = [], out = { x: 0, y: 0, turn: false }, plansLeft = C.plansPerFrame, plans = 0, steerCalls = 0, seedN = 0;
    function stateOf(n, kind) {            // kind: 0 toward a target, 1 running away, 2 stepping back
      var s = ST.get(n);
      if (!s) { s = { n: n, kind: -1, mode: 0, path: null, i: 0, tx: 0, ty: 0, next: 0, last: -9, px: 0, py: 0, pt: 0, blocked: 0, side: 0, sideT: 0, ver: -1, away: false, gx: 0, gy: 0, pickAt: 0, ph: (seedN++ * 0.137) % 1, live: false }; ST.set(n, s); }
      if (clock - s.last > 0.4 || s.kind !== kind) { s.kind = kind; s.mode = 0; s.path = null; s.next = 0; s.blocked = 0; s.sideT = 0; }            // not asked for a while, or asked for something else: start fresh
      if (clock - s.last > 0.12) { s.pt = clock; s.px = n.x; s.py = n.y; }            // progress is only judged over frames in which the person kept asking
      if (!s.live) { s.live = true; agents.push(s); }
      s.last = clock; s.away = kind > 0; return s;
    }
    // modes: 0 nothing planned, 1 straight line is clear on the mesh, 2 following a path, 3 no mesh here (straight line, the old way), 4 arrived at the end of a path that cannot get closer
    function plan(s, n, tx, ty) {
      s.tx = tx; s.ty = ty; s.ver = meshVersion; plans++; plansLeft--;
      var a = nearestRef(n.x, n.y, 1.5); if (!a) { s.mode = 3; s.path = null; s.next = clock + 0.5; return; }
      var ax = nr.x, ay = nr.y, b = nearestRef(tx, ty, 2.5);
      if (b && Math.hypot(nr.x - tx, nr.y - ty) < 0.6 && rayClear(a, ax, ay, tx, ty)) { s.mode = 1; s.path = null; s.next = clock + 0.3 + s.ph * 0.1; return; }
      var p = b ? findPath(n.x, n.y, tx, ty) : null;
      if (!p) {            // the target is off the mesh (too far, or on a roof): head for the mesh point nearest to it, if there is one within reach of the tiles
        var d = Math.hypot(tx - n.x, ty - n.y), k = Math.min(1, (C.build - 6) / (Math.hypot(tx - g.player.x, ty - g.player.y) || 1));
        var qx = g.player.x + (tx - g.player.x) * k, qy = g.player.y + (ty - g.player.y) * k;
        if (d > 3 && nearestRef(qx, qy, 6)) p = findPath(n.x, n.y, nr.x, nr.y, 1.5, 1);
        if (!p) { s.mode = 3; s.path = null; s.next = clock + 0.6; return; }
        p.partial = true; p.off = 99;
      }
      s.path = p; s.i = 1; s.mode = 2; s.next = clock + C.replan * (0.8 + s.ph * 0.4);
    }
    function follow(s, n, tx, ty) {
      var p = s.path, last = p.length - 1, c = p[Math.min(s.i, last)], dx = c[0] - n.x, dy = c[1] - n.y, d = Math.hypot(dx, dy);
      while (s.i < last && d < 0.45) { s.i++; c = p[s.i]; dx = c[0] - n.x; dy = c[1] - n.y; d = Math.hypot(dx, dy); }
      if (s.i >= last) {
        if (!p.partial || p.off < 2.5) { dx = tx - n.x; dy = ty - n.y; d = Math.hypot(dx, dy); }            // last leg: the live target
        else if (d < 0.45) { s.mode = 4; return 0; }
      }
      out.x = dx; out.y = dy; return d;
    }
    function separate(s, n) {            // a small push away from other steered people within arm's reach, so pursuers do not stand inside each other
      var px = 0, py = 0;
      for (var i = 0; i < agents.length; i++) { var o = agents[i]; if (o === s || clock - o.last > 0.2) continue; var dx = n.x - o.n.x, dy = n.y - o.n.y, d2 = dx * dx + dy * dy; if (d2 > 1.21 || d2 < 1e-6) continue; var d = Math.sqrt(d2), w = (1.1 - d) / 1.1; px += dx / d * w; py += dy / d * w; }
      if (px || py) { out.x += px * 0.9; out.y += py * 0.9; var l = Math.hypot(out.x, out.y) || 1; out.x /= l; out.y /= l; }
    }
    function progress(s, n) {            // nobody moves for half a second although they want to: blocked by something the mesh does not know (a car, a prop that fell)
      if (clock - s.pt < 0.5) return;
      var moved = Math.hypot(n.x - s.px, n.y - s.py); s.px = n.x; s.py = n.y; s.pt = clock;
      if (moved < 0.2) { s.blocked++; s.next = 0; if (s.blocked >= 2) { s.side = s.side > 0 ? -1 : 1; s.sideT = clock + 0.45; } } else s.blocked = 0;
    }
    function finish(s, n, d, tx, ty) {
      if (d < 1e-4) { out.x = 0; out.y = 0; out.turn = false; return out; }
      out.x /= d; out.y /= d;
      if (clock < s.sideT) { var ox_ = -out.y * s.side, oy_ = out.x * s.side; out.x = out.x * 0.35 + ox_; out.y = out.y * 0.35 + oy_; var l = Math.hypot(out.x, out.y); out.x /= l; out.y /= l; }            // side step out of a jam
      var sx = tx - n.x, sy = ty - n.y, sl = Math.hypot(sx, sy) || 1;
      out.turn = s.away || (out.x * sx + out.y * sy) / sl < 0.94;
      return out;
    }
    function steer(n, tx, ty) {
      if (n.x > 4000 || tx > 4000) return null;
      steerCalls++;
      var s = stateOf(n, 0);
      var moved = Math.hypot(tx - s.tx, ty - s.ty), dT = Math.hypot(tx - n.x, ty - n.y);
      if ((s.mode === 0 || clock >= s.next || moved > Math.max(0.8, dT * 0.12) || s.ver !== meshVersion && s.mode === 3) && (plansLeft > 0 || s.mode === 0)) plan(s, n, tx, ty);
      if (s.mode === 3 || s.mode === 0) return null;
      progress(s, n);
      var d;
      if (s.mode === 1) { out.x = tx - n.x; out.y = ty - n.y; d = dT; }
      else if (s.mode === 4) d = 0;
      else d = follow(s, n, tx, ty);
      if (d > 1e-4) { finish(s, n, d, tx, ty); if (dT < 7) separate(s, n); return out; }
      return finish(s, n, 0, tx, ty);
    }
    // where to run: a few random reachable points around the person are scored (far from the threat, not too far to walk, and the way there must not pass the threat)
    function pickRefuge(s, n, fx, fy) {
      var d0 = Math.hypot(n.x - fx, n.y - fy), best = null, bs = -1e9, k, i;
      var a = nearestRef(n.x, n.y, 1.5); if (!a) return null;
      var sx = nr.x, sy = nr.y;
      for (k = 0; k < C.fleeK; k++) {
        P3[0] = sx; P3[1] = H(sx, sy); P3[2] = sy; refO.value = 0;
        var st = Q.findRandomPointAroundCircle(a, P3, C.fleeR, FILT, refO, ptO); if (!R.statusSucceed(st) || !refO.value) continue;
        var cx = ptO.x, cy = ptO.z, dc = Math.hypot(cx - fx, cy - fy); if (dc < d0 + 2 && k < C.fleeK - 1 && best) continue;
        var p = findPath(n.x, n.y, cx, cy, 1.5, 1); if (!p || p.partial) continue;
        var near = 1e9; for (i = 1; i < p.length; i++) { var A = p[i - 1], B = p[i], vx = B[0] - A[0], vy = B[1] - A[1], t = ((fx - A[0]) * vx + (fy - A[1]) * vy) / (vx * vx + vy * vy || 1); t = t < 0 ? 0 : t > 1 ? 1 : t; near = Math.min(near, Math.hypot(A[0] + vx * t - fx, A[1] + vy * t - fy)); }
        var sc = dc - 0.35 * p.len - (near < Math.min(5, d0 * 0.7) ? 40 : 0);
        if (sc > bs) { bs = sc; best = p; }
      }
      return best;
    }
    var BACK = [0, 0.7, -0.7, 1.35, -1.35];
    function steerAway(n, fx, fy, short) {
      if (n.x > 4000 || fx > 4000) return null;
      steerCalls++;
      var s = stateOf(n, short ? 2 : 1), ax = n.x - fx, ay = n.y - fy, ad = Math.hypot(ax, ay) || 1; ax /= ad; ay /= ad;
      if (short) {            // a few steps back: the first direction (straight back, then to the sides) with 2.5 m of free ground
        if (s.mode === 3 && clock < s.next) return null;
        if (s.mode !== 5 || clock >= s.next) {
          var a = nearestRef(n.x, n.y, 1.5); if (!a) { s.mode = 3; s.next = clock + 0.5; return null; }
          var sx = nr.x, sy = nr.y, found = false;
          for (var k = 0; k < BACK.length && !found; k++) { var c = Math.cos(BACK[k]), si = Math.sin(BACK[k]), dx = ax * c - ay * si, dy = ax * si + ay * c; if (rayClear(a, sx, sy, sx + dx * 2.5, sy + dy * 2.5)) { s.gx = dx; s.gy = dy; found = true; } }
          if (!found) { s.gx = 0; s.gy = 0; }            // cornered: stand and shoot
          s.mode = 5; s.next = clock + 0.4;
        }
        out.x = s.gx; out.y = s.gy; out.turn = false; return out;
      }
      var p = s.mode === 2 ? s.path : null, goalBad = false;
      if (p) { var e = p[p.length - 1]; goalBad = Math.hypot(e[0] - n.x, e[1] - n.y) < 1.2 || Math.hypot(e[0] - fx, e[1] - fy) < Math.min(6, ad * 0.8); }            // arrived, or the threat is now at the refuge
      if (clock >= s.pickAt && (!p || clock >= s.next || goalBad) && plansLeft > 0) {
        plansLeft -= 2; plans++; s.ver = meshVersion; s.pickAt = clock + 0.7;
        p = pickRefuge(s, n, fx, fy);
        if (p) { s.path = p; s.i = 1; s.mode = 2; s.next = clock + 2.2 + s.ph; } else { s.mode = 3; s.path = null; }
      }
      if (!p) return null;            // no mesh here or nowhere to go: the game's straight line away
      progress(s, n);
      var last = p.length - 1, c2 = p[Math.min(s.i, last)], ddx = c2[0] - n.x, ddy = c2[1] - n.y, d = Math.hypot(ddx, ddy);
      while (s.i < last && d < 0.45) { s.i++; c2 = p[s.i]; ddx = c2[0] - n.x; ddy = c2[1] - n.y; d = Math.hypot(ddx, ddy); }
      if (d < 0.3) return null;            // at the refuge: press on away from the threat as before, until the next look around
      out.x = ddx; out.y = ddy;
      return finish(s, n, d, n.x + ddx, n.y + ddy);
    }
    ENG.h.steer = steer; ENG.h.steerAway = steerAway;
    NAV.steer = steer; NAV.steerAway = steerAway; NAV.agents = agents;
    var gcT = 0;
    ENG.on('tick', function (dt) { if ((gcT -= dt) > 0) return; gcT = 2; for (var i = agents.length - 1; i >= 0; i--) if (clock - agents[i].last > 3) { agents[i].live = false; agents[i].path = null; agents[i].mode = 0; agents.splice(i, 1); } });

    // ---------- debug overlay (?libdebug): the polygons of every tile and the active paths ----------
    NAV.debugOn = ENG.debug;
    var T3 = g.THREE, dbgMat = null, dbgFill = null, pathLine = null, dbgT = 0;
    function debugPolys(raw) {            // polygons of a tile as [[x, y, x, y, ...], ...] (game coordinates), read from the Recast poly mesh
      var nvp = raw.nvp, np = raw.npolys, bx = raw.get_bmin(0), bz = raw.get_bmin(2), c = raw.cs, outP = [];
      for (var i = 0; i < np; i++) { var pl = []; for (var j = 0; j < nvp; j++) { var v = raw.get_polys(i * 2 * nvp + j); if (v === 0xffff) break; pl.push(bx + raw.get_verts(v * 3) * c, bz + raw.get_verts(v * 3 + 2) * c); } outP.push(pl); }
      return outP;
    }
    function debugTile(T) {
      if (!T.dbg || !g.scene) return;
      if (!dbgMat) { dbgMat = new T3.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true }); dbgFill = new T3.MeshBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false, transparent: true, opacity: 0.3, side: T3.DoubleSide }); }
      var lp = [], lc = [], fp = [], fc = [], col = new T3.Color().setHSL(((T.tx * 7 + T.ty * 13) % 10) / 10, 0.9, 0.55);
      T.dbg.forEach(function (pl) { var n = pl.length / 2;
        for (var i = 0; i < n; i++) { var j = (i + 1) % n, x0 = pl[i * 2], y0 = pl[i * 2 + 1], x1 = pl[j * 2], y1 = pl[j * 2 + 1]; lp.push(x0, H(x0, y0) + 0.3, -y0, x1, H(x1, y1) + 0.3, -y1); lc.push(col.r, col.g, col.b, col.r, col.g, col.b); }
        for (i = 1; i < n - 1; i++) { fp.push(pl[0], H(pl[0], pl[1]) + 0.25, -pl[1], pl[i * 2], H(pl[i * 2], pl[i * 2 + 1]) + 0.25, -pl[i * 2 + 1], pl[i * 2 + 2], H(pl[i * 2 + 2], pl[i * 2 + 3]) + 0.25, -pl[i * 2 + 3]); for (var k = 0; k < 3; k++) fc.push(col.r, col.g, col.b); } });
      var gl = new T3.BufferGeometry(); gl.setAttribute('position', new T3.Float32BufferAttribute(lp, 3)); gl.setAttribute('color', new T3.Float32BufferAttribute(lc, 3));
      T.mesh = new T3.LineSegments(gl, dbgMat); T.mesh.renderOrder = 998; T.mesh.frustumCulled = false; g.scene.add(T.mesh);
      var gf = new T3.BufferGeometry(); gf.setAttribute('position', new T3.Float32BufferAttribute(fp, 3)); gf.setAttribute('color', new T3.Float32BufferAttribute(fc, 3));
      T.fill = new T3.Mesh(gf, dbgFill); T.fill.renderOrder = 997; T.fill.frustumCulled = false; g.scene.add(T.fill);
    }
    function debugFrame(dt) {
      if ((dbgT -= dt) > 0) return; dbgT = 0.15;
      if (!pathLine) { var gm = new T3.BufferGeometry(); gm.setAttribute('position', new T3.BufferAttribute(new Float32Array(6000), 3)); gm.setAttribute('color', new T3.BufferAttribute(new Float32Array(6000), 3)); pathLine = new T3.LineSegments(gm, new T3.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true })); pathLine.renderOrder = 999; pathLine.frustumCulled = false; g.scene.add(pathLine); }
      var P = pathLine.geometry.attributes.position, Cc = pathLine.geometry.attributes.color, k = 0;
      var seg = function (x0, y0, x1, y1, r, gg, b) { if (k >= 1998) return; P.setXYZ(k, x0, H(x0, y0) + 1.0, -y0); Cc.setXYZ(k++, r, gg, b); P.setXYZ(k, x1, H(x1, y1) + 1.0, -y1); Cc.setXYZ(k++, r, gg, b); };
      agents.forEach(function (s) { if (clock - s.last > 0.3) return; var n = s.n;
        if (s.mode === 1) seg(n.x, n.y, s.tx, s.ty, 1, 1, 1);
        else if (s.mode === 2 && s.path) { var lx = n.x, ly = n.y; for (var i = s.i; i < s.path.length; i++) { seg(lx, ly, s.path[i][0], s.path[i][1], s.away ? 0.2 : 1, s.away ? 1 : 0.1, s.away ? 1 : 0.1); lx = s.path[i][0]; ly = s.path[i][1]; } } });
      pathLine.geometry.setDrawRange(0, k); P.needsUpdate = true; Cc.needsUpdate = true;
    }
    NAV.debugPolys = function () { var o = []; tiles.forEach(function (T) { if (T.dbg) o.push({ tx: T.tx, ty: T.ty, x0: ox + T.tx * TS, y0: oy + T.ty * TS, size: TS, polys: T.dbg }); }); return o; };

    NAV.ready = true;
    console.info('[nav] Recast Navigation ready: cell ' + cs + ' m, tile ' + TS + ' m, build radius ' + C.build + ' m (' + ENG.tier + ')');
  }
})();
