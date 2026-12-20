// meshopt_rt.js -> window.MOPT: meshoptimizer (zeux/meshoptimizer, MIT, vendored in lib/meshopt/) in the running game.
// 1. Models: the shipped glTF files are packed by tools/optimize_models.mjs (gltfpack, EXT_meshopt_compression). The decoder is
//    loaded before the world is built and given to every GLTFLoader the game creates (ENG.h.gltfLoader).
// 2. Geometry built in code (instance pools of trees, fences, parked cars, street furniture): vertices are welded into indexed
//    geometry and ordered for the vertex cache and vertex fetch; pools that are drawn in large numbers and have no far model get
//    one from the simplifier (attribute aware: normals, colours, UVs and the car paint mask steer the collapses).
//    All of it runs after the first frame, a few milliseconds per frame, so start-up time does not change.
// The decoder is needed by the shipped models, so it loads even with ?off=meshopt; the switch only turns the geometry work off.
// If the decoder cannot load (no WebAssembly), the models fail to load and the game starts with its simple box figures.
// Notes for the owner: docs/libs/meshopt.md. Contract: docs/libs_interface.md.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  var q = new URLSearchParams(location.search), now = function () { return performance.now(); };
  var S = { decoder: 'loading', models: 0, restTracks: 0, pools: 0, welded: 0, lods: 0, skipped: 0, vertsIn: 0, vertsOut: 0, trisIn: 0, lodTrisIn: 0, lodTrisOut: 0, ms: 0, maxSliceMs: 0, slices: 0, done: false };
  var MOPT = ENG.register('meshopt', { ready: false, decoder: null, simplifier: null, encoder: null, stats: S });
  window.MOPT = MOPT;
  // tuning (can be overridden for tests: ?moptlod=0 switches the automatic far models off, ?moptsw=metres moves their switch distance)
  var CFG = MOPT.cfg = {
    lod: q.get('moptlod') !== '0',
    sw: +q.get('moptsw') || 105,            // metres (before the phone range scale) where a generated far model takes over
    swShadow: 125,            // pools that cast shadows switch later, beyond the reach of the shadow map
    lodRatio: 0.5,            // triangle budget of a far model, as a share of the full model
    lodError: 0.03,            // largest allowed simplification error, as a share of the model size
    lodKeep: 0.72,            // a far model must drop to this share of the triangles, or it is not worth a second draw call
    lodMinTris: 24,            // smaller models are left alone
    lodGain: 2500,            // estimated triangles saved per frame that justify the extra draw call of a far model
    budgetStart: 6, budgetHigh: 2, budgetLow: 1            // milliseconds of work per frame: on the start screen, in play on desktop, in play on phones
  };

  // ---------- 1. models: decoder for EXT_meshopt_compression ----------
  var decoderP = ENG.loadModule(ENG.base + 'meshopt/meshopt_decoder.mjs').then(function (m) {
    var d = m.MeshoptDecoder; if (!d || !d.supported) throw new Error('WebAssembly is not available');
    return d.ready.then(function () { MOPT.decoder = d; S.decoder = 'ready'; ENG.h.gltfLoader = hookLoader; return d; });
  });
  decoderP.catch(function (e) {
    S.decoder = 'failed'; console.warn('[meshopt] decoder not available: the packed models cannot load, the game uses its simple figures.', e && e.message || e);
    // every shipped model is packed: fail each load at once and cleanly (three.js would fetch the file, then throw from several promises)
    ENG.h.gltfLoader = function (L) { L.load = function (url, onLoad, onProgress, onError) { setTimeout(function () { if (onError) onError(new Error('meshopt decoder not available: ' + url)); }, 0); }; };
  });
  ENG.before(function () { return decoderP.catch(function () {}); });            // the world build loads the character models: wait for the decoder
  function hookLoader(L) {
    L.setMeshoptDecoder(MOPT.decoder);
    var load = L.load;
    L.load = function (url, onLoad, onProgress, onError) {
      return load.call(L, url, function (g) { try { S.models++; completeClips(g); } catch (e) { console.warn('[meshopt] rest tracks of ' + url + ' not restored', e); } onLoad(g); }, onProgress, onError);
    };
  }
  // The animation library is played on other skeletons. The packer dropped every track that only repeats the library's own rest pose
  // (two thirds of them) and listed them in asset.extras.restTracks; here each clip gets them back as one-key tracks, so a clip still
  // sets every bone exactly as the unpacked file did.
  var PROP = { translation: 'position', rotation: 'quaternion', scale: 'scale' };
  function completeClips(g) {
    var rt = g.asset && g.asset.extras && g.asset.extras.restTracks, T3 = window.THREE; if (!rt || !g.animations || !g.scene) return;
    var rest = [];
    for (var path in PROP) (rt[path] || []).forEach(function (nm) {
      var o = g.scene.getObjectByName(T3.PropertyBinding.sanitizeNodeName(nm)); if (!o) return; var v = o[PROP[path]];
      rest.push({ name: o.name + '.' + PROP[path], quat: path === 'rotation', v: path === 'rotation' ? [v.x, v.y, v.z, v.w] : [v.x, v.y, v.z] });
    });
    g.animations.forEach(function (clip) {
      var have = {}, i; for (i = 0; i < clip.tracks.length; i++) have[clip.tracks[i].name] = 1;
      for (i = 0; i < rest.length; i++) { var r = rest[i]; if (have[r.name]) continue; clip.tracks.push(r.quat ? new T3.QuaternionKeyframeTrack(r.name, [0], r.v) : new T3.VectorKeyframeTrack(r.name, [0], r.v)); S.restTracks++; }
    });
  }

  // ---------- 2. geometry tools ----------
  // Can this geometry be rebuilt without anyone noticing? Plain attributes only, no groups, no morph targets, no per-vertex side data.
  function plain(geo) {
    if (!geo || !geo.isBufferGeometry || !geo.attributes.position) return false;
    for (var k in geo.attributes) { var a = geo.attributes[k]; if (!a || a.isInterleavedBufferAttribute || a.isInstancedBufferAttribute || !a.array) return false; }
    if (geo.groups && geo.groups.length) return false; for (var m in geo.morphAttributes) return false;
    if (geo.drawRange && (geo.drawRange.start !== 0 || geo.drawRange.count !== Infinity)) return false;
    for (var u in geo.userData) return false;
    return true;
  }
  // identical vertices (every attribute equal, bit for bit) -> one vertex. Returns { remap, unique } (meshopt_generateVertexRemap is not in the JS build)
  function weldRemap(geo) {
    var names = Object.keys(geo.attributes), n = geo.attributes.position.count, stride = 0, i, j, k;
    for (k = 0; k < names.length; k++) stride += geo.attributes[names[k]].itemSize;
    var f = new Float32Array(n * stride), w = new Uint32Array(f.buffer), off = 0;
    for (k = 0; k < names.length; k++) { var a = geo.attributes[names[k]], s = a.itemSize, src = a.array; for (i = 0; i < n; i++) for (j = 0; j < s; j++) f[i * stride + off + j] = src[i * s + j] + 0; off += s; }            // + 0 turns -0 into 0
    var size = 1; while (size < n * 2) size <<= 1; var table = new Int32Array(size).fill(-1), mask = size - 1, remap = new Uint32Array(n), unique = 0, first = new Uint32Array(n);
    for (i = 0; i < n; i++) {
      var h = 2166136261, o = i * stride; for (j = 0; j < stride; j++) { h ^= w[o + j]; h = Math.imul(h, 16777619); } h = (h ^ (h >>> 15)) & mask;
      for (;;) { var t = table[h]; if (t < 0) { table[h] = unique; first[unique] = i; remap[i] = unique++; break; } var p = first[t] * stride; for (j = 0; j < stride; j++) if (w[p + j] !== w[o + j]) break; if (j === stride) { remap[i] = t; break; } h = (h + 1) & mask; }
    }
    return { remap: remap, unique: unique, first: first };
  }
  // new geometry with the vertices `pick` (old vertex number of every new vertex) and the index buffer `idx`
  function rebuild(geo, pick, count, idx) {
    var T3 = window.THREE, out = new T3.BufferGeometry(), k, i, j;
    for (k in geo.attributes) { var a = geo.attributes[k], s = a.itemSize, src = a.array, dst = new src.constructor(count * s); for (i = 0; i < count; i++) { var o = pick[i] * s; for (j = 0; j < s; j++) dst[i * s + j] = src[o + j]; } var na = new T3.BufferAttribute(dst, s, a.normalized); na.usage = a.usage; out.setAttribute(k, na); }
    out.setIndex(new T3.BufferAttribute(count < 65536 ? new Uint16Array(idx) : idx, 1)); out.name = geo.name;
    if (geo.boundingSphere) out.boundingSphere = geo.boundingSphere.clone(); else out.computeBoundingSphere(); if (geo.boundingBox) out.boundingBox = geo.boundingBox.clone();
    return out;
  }
  // triangle order for the post-transform vertex cache, vertex order for fetch (meshopt_optimizeVertexCache + meshopt_optimizeVertexFetchRemap)
  function reorder(idx, pick, count) {
    var E = MOPT.encoder; if (!E || !E.supported) return { pick: pick, count: count };
    var r = E.reorderMesh(idx, true, false), remap = r[0], np = new Uint32Array(r[1]); for (var v = 0; v < count; v++) if (remap[v] !== 0xffffffff) np[remap[v]] = pick[v];
    return { pick: np, count: r[1] };
  }
  // welded, indexed, cache-friendly copy of a geometry (null when it cannot be done safely or gains nothing)
  function weld(geo) {
    if (!plain(geo)) return null;
    var n = geo.attributes.position.count, w = weldRemap(geo), src = geo.index ? geo.index.array : null, len = src ? src.length : n, idx = new Uint32Array(len), i;
    if (len % 3 || !len) return null;
    for (i = 0; i < len; i++) idx[i] = w.remap[src ? src[i] : i];
    var r = reorder(idx, w.first.subarray(0, w.unique), w.unique);
    return rebuild(geo, r.pick, r.count, idx);
  }
  // Far model: fewer triangles, same look from a distance. opts: ratio, error (share of the model size), lockBorder (for meshes that must
  // keep meeting their neighbours along open edges). Expects a welded geometry (see weld). Returns null when the simplifier finds too little.
  var WEIGHT = { normal: 0.5, color: 1, uv: 1, paint: 1 };
  function lod(geo, opts) {
    var Z = MOPT.simplifier; if (!Z || !Z.supported || !plain(geo) || !geo.index) return null; opts = opts || {};
    var P = geo.attributes.position, n = P.count, tris = geo.index.count / 3, i, j, k;
    if (!(P.array instanceof Float32Array)) return null;
    var names = [], stride = 0, weights = []; for (k in geo.attributes) { if (k === 'position') continue; var a = geo.attributes[k]; names.push(k); for (j = 0; j < a.itemSize; j++) weights.push(WEIGHT[k] == null ? 0.5 : WEIGHT[k]); stride += a.itemSize; }
    if (stride > 32) return null;
    var A = new Float32Array(n * stride), off = 0; for (k = 0; k < names.length; k++) { var at = geo.attributes[names[k]], s = at.itemSize; for (i = 0; i < n; i++) for (j = 0; j < s; j++) A[i * stride + off + j] = at.array[i * s + j]; off += s; }
    var target = Math.max(3, Math.floor(tris * (opts.ratio || CFG.lodRatio)) * 3), flags = opts.lockBorder ? ['LockBorder'] : [];
    var res = stride ? Z.simplifyWithAttributes(new Uint32Array(geo.index.array), P.array, 3, A, stride, weights, null, target, opts.error || CFG.lodError, flags) : Z.simplify(new Uint32Array(geo.index.array), P.array, 3, target, opts.error || CFG.lodError, flags);
    var idx = res[0]; if (!idx.length || idx.length / 3 > tris * (opts.keep || CFG.lodKeep)) return null;
    // keep only the vertices the far model still uses
    var map = new Int32Array(n).fill(-1), pick = [], out = new Uint32Array(idx.length); for (i = 0; i < idx.length; i++) { var v = idx[i]; if (map[v] < 0) { map[v] = pick.length; pick.push(v); } out[i] = map[v]; }
    var r = reorder(out, Uint32Array.from(pick), pick.length), g = rebuild(geo, r.pick, r.count, out); g.userData.moptError = res[1]; return g;
  }
  MOPT.weld = weld; MOPT.lod = lod; MOPT.plain = plain;

  // ---------- 3. the instance pools of the game ----------
  var G = null, done = new WeakMap(), lodOf = new WeakMap(), queue = [], seen = 0, scanT = 0, PG = 48;
  var triCount = function (g) { return (g.index ? g.index.count : g.attributes.position.count) / 3; };
  function welded(geo) {            // weld once per geometry object, however many pools share it
    if (!geo) return null; var c = done.get(geo); if (c !== undefined) return c;
    var v0 = geo.attributes.position ? geo.attributes.position.count : 0, w = weld(geo);
    if (w && w.attributes.position.count >= v0 && geo.index) { w.dispose(); w = null; }            // already as compact as it gets: keep the original
    if (w) { S.welded++; S.vertsIn += v0; S.vertsOut += w.attributes.position.count; S.trisIn += triCount(w); done.set(w, w); } else S.skipped++;
    done.set(geo, w); return w;
  }
  function swap(p, key, mesh, geo) { var old = p[key]; p[key] = geo; if (p[mesh]) p[mesh].geometry = geo; if (old && old !== geo) old.dispose(); }
  // how many instances of a pool are on screen at a time, roughly: its instances are spread over the cells it occupies
  function visibleShare(p, r) { var area = Math.max(1, p.cells.size) * PG * PG; return Math.min(1, Math.PI * r * r / area); }
  function processPool(p) {
    var w = welded(p.geo); if (w && w !== p.geo) swap(p, 'geo', 'near', w);
    if (p.geo1) { var w1 = welded(p.geo1); if (w1 && w1 !== p.geo1) swap(p, 'geo1', 'far', w1); }
    else if (CFG.lod && MOPT.simplifier && p.geo.index && plain(p.geo)) {
      var tris = triCount(p.geo), rng = G.RNG || 1, sw = (p.shadow ? CFG.swShadow : CFG.sw) * rng; if (tris < CFG.lodMinTris || p.range < sw * 1.35) { S.pools++; return; }
      var l = lodOf.get(p.geo); if (l === undefined) { l = lod(p.geo) || null; lodOf.set(p.geo, l); }
      if (l) {            // worth a second draw call? instances beyond the switch distance times the triangles each one saves
        var far = p.n * visibleShare(p, p.range) * (1 - (sw * sw) / (p.range * p.range)), gain = far * (tris - triCount(l));
        if (gain >= CFG.lodGain) { p.geo1 = l; p.sw = sw; p.range += PG * 0.7; p.dirty = true; p.moptLod = true; S.lods++; S.lodTrisIn += tris; S.lodTrisOut += triCount(l); }            // + 0.7 cell: pools with a far model stop exactly at their range, the others one step later
      }
    }
    S.pools++;
  }
  function scan() {            // pools are also created while the game runs (a first parked car of a type, lamp glows)
    var P = G.POOLS; for (; seen < P.length; seen++) queue.push(P[seen]);
    queue.sort(function (a, b) { return b.n * b.geo.attributes.position.count - a.n * a.geo.attributes.position.count; });
  }
  function slice(budget) {
    var t0 = now(), t = t0; while (queue.length && t - t0 < budget) { try { processPool(queue.shift()); } catch (e) { S.skipped++; if (ENG.debug) console.warn('[meshopt] pool skipped', e); } t = now(); }
    if (t > t0) { S.ms += t - t0; S.slices++; if (t - t0 > S.maxSliceMs) S.maxSliceMs = t - t0; }
    if (!queue.length && !S.done) { S.done = true; if (ENG.debug) console.info('[meshopt] pools done', JSON.stringify(S)); }
  }
  MOPT.flush = function () { if (G) { scan(); slice(1e9); } return S; };            // for tests: finish everything now

  function startGeometry(game) {
    G = game;
    // the simplifier and the cache optimiser are WebAssembly too: fetched after the world is built, never in the way of the first frame
    var mods = [ENG.loadModule(ENG.base + 'meshopt/meshopt_encoder.js').then(function (m) { return m.MeshoptEncoder.ready.then(function () { MOPT.encoder = m.MeshoptEncoder; }); }),
      ENG.loadModule(ENG.base + 'meshopt/meshopt_simplifier.js').then(function (m) { return m.MeshoptSimplifier.ready.then(function () { MOPT.simplifier = m.MeshoptSimplifier; }); })];
    Promise.all(mods.map(function (m) { return m.catch(function (e) { console.warn('[meshopt] part of the geometry tools did not load', e && e.message || e); }); })).then(function () {
      var frames = 0;
      ENG.on('frame', function (dt) {
        if (++frames < 3) return;            // the first frames belong to the game
        // (the start screen is read from the page: ENG.game.started is a copy of the flag taken at init, always false)
        scanT -= dt; if (scanT <= 0) { scanT = 2; if (seen < G.POOLS.length) { S.done = false; scan(); } }
        if (queue.length) slice(!document.body.classList.contains('started') ? CFG.budgetStart : ENG.tier === 'low' ? CFG.budgetLow : CFG.budgetHigh);
      });
    });
  }
  if (ENG.enabled('meshopt')) ENG.on('init', startGeometry);
  ENG.start('meshopt', function () { return decoderP.then(function () { MOPT.ready = true; }); });
})();
