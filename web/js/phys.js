// phys.js -> window.PHYS: rigid body physics with Jolt Physics (jrouwe/JoltPhysics, MIT) through its official
// WebAssembly build (jrouwe/JoltPhysics.js, npm jolt-physics, vendored in web/lib/jolt/).
//
// The game keeps its own 2D collision and its arcade driving. This module adds a small physics world that follows the
// player and makes these things real rigid bodies:
//   - lamp posts and signs knocked down by a car            (takeover handler 'knockProp')
//   - loose street objects: bins, benches, dumpsters...     (takeover handler 'knockLoose', the LOOSE list of the game)
//   - people who are thrown or killed: ragdolls             (takeover handler 'fling')
//   - debris for explosions and wrecks                      (PHYS.debris, PHYS.impulse)
// Static world around the player: a height field cut from the terrain, boxes for obstacles, wall boxes for buildings.
// Kinematic bodies: nearby cars and people (pose copied from the game every step), so they push what is dynamic.
// Notes for the owner: docs/libs/jolt.md.   Coordinates: Jolt space is three.js space, (x, h, -y) of the game.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  var LOW = ENG.tier === 'low';

  // ---------- tuning: every number of the module in one place (PHYS.cfg) ----------
  var CFG = {
    hz: 60,                           // fixed step
    maxSteps: LOW ? 2 : 3,            // hard cap of steps per frame; time beyond that is dropped (slow motion, never a spiral)
    lift: 0.08,                       // the physics ground is this far above the height field (pavements are drawn at +0.07, roads at +0.14)
    terrain: LOW ? { n: 32, cell: 3, recenter: 10 } : { n: 64, cell: 2, recenter: 14 },      // samples per side, metres per sample, rebuild distance
    rDyn: LOW ? 30 : 44,              // dynamic bodies further than this from the player are frozen where they are
    rStatic: LOW ? 32 : 46,           // obstacles and buildings inside this radius get static bodies
    maxDyn: LOW ? 12 : 36,            // live dynamic bodies: knocked props + loose objects + debris
    maxDebris: LOW ? 8 : 28,
    maxRagdolls: LOW ? 0 : 4,         // ragdolls simulated at the same time (0: phones keep the old arc)
    maxCars: LOW ? 6 : 14, maxChars: LOW ? 4 : 10,
    maxStatics: LOW ? 900 : 2600,
    buildBudget: LOW ? 30 : 70,       // static bodies created per frame while the surroundings stream in
    looseRespawn: 150,                // seconds until a displaced loose object goes back to its place (when the player is far)
    fallMax: 16, fallRespawn: 45,     // replaced by the game's CFG.fall at start
    props: { lamp: { mass: 55, r: 0.08, fr: 0.5, re: 0.1 }, sign: { mass: 8, r: 0.04, fr: 0.5, re: 0.15 } },
    // loose object classes. mass (kg), vmin: speed (m/s) a 1300 kg car needs to knock it loose, slow: part of the car's speed it costs,
    // shape: 'box' or 'cyl' (upright cylinder), light: a bullet, a kick or walking into it (when it has no collision box) moves it
    classes: {
      bin:      { mass: 12,  vmin: 2,   slow: 0.02, shape: 'cyl', light: true },
      wheelie:  { mass: 16,  vmin: 2,   slow: 0.02, shape: 'box', light: true },
      garden:   { mass: 20,  vmin: 3,   slow: 0.04, shape: 'box', light: true },
      toy:      { mass: 7,   vmin: 2,   slow: 0.01, shape: 'box', light: true },
      bollard:  { mass: 22,  vmin: 6,   slow: 0.06, shape: 'cyl' },
      rack:     { mass: 40,  vmin: 8,   slow: 0.1,  shape: 'box' },
      postbox:  { mass: 45,  vmin: 8,   slow: 0.1,  shape: 'box' },
      hydrant:  { mass: 55,  vmin: 10,  slow: 0.12, shape: 'cyl' },
      bench:    { mass: 60,  vmin: 7,   slow: 0.1,  shape: 'box' },
      table:    { mass: 85,  vmin: 8,   slow: 0.14, shape: 'box' },
      cage:     { mass: 120, vmin: 7.5, slow: 0.18, shape: 'box' },
      dumpster: { mass: 140, vmin: 6.5, slow: 0.18, shape: 'box' }
    },
    rag: {
      life: 9,                        // a ragdoll that has not come to rest after this many seconds is frozen anyway
      restSpeed: 0.22, restTime: 0.7, // slower than this for this long: at rest
      blend: 0.4,                     // seconds of blending from the ragdoll pose back to animation (people who get up)
      linDamp: 0.08, angDamp: 0.45, friction: 0.75,
      spin: 0.25                      // tumble (rad/s per m/s of throw speed) given at the start
    },
    shot: 16, shotRag: 28,            // impulse (N s) of a bullet on a loose object or debris, and on a ragdoll
    maxDv: 12,                        // PHYS.impulse never changes a body's speed by more than this (m/s)
    blastNs: 900, blastMaxNs: 4000,   // 'explosion' event: impulse (N s) at the centre per unit of the event's power, and its cap
    blastReach: 1.25                  // ... and its radius as a part of the event's radius
  };

  var NOSTATS = { ready: false, bodies: 0, dynamic: 0, awake: 0, statics: 0, kinematic: 0, debris: 0, ragdolls: 0, things: 0, stepMs: 0, stepMsAvg: 0, stepMsMax: 0, steps: 0, fellThrough: 0 };
  var PHYS = window.PHYS = ENG.register('phys', {
    ready: false, cfg: CFG,
    stats: function () { return NOSTATS; },
    debris: function () { return null; },
    impulse: function () { return 0; },
    raycast: function () { return null; }
  });

  var J = null, jolt = null, sys = null, BI = null, G = null, T3 = null;
  var L_STATIC = 0, L_DYN = 1, L_CAR = 2, L_CHAR = 3, L_RAG = 4, NLAYERS = 5;
  var v1, v2, v3, r1, r2, q1, q2;                // Jolt temporaries
  var M1, M2, P1, P2, P3, Q1, Q2, Q3, S1, ONE;   // three.js temporaries
  var csS = null;                                // reused creation settings for static boxes
  var dead = false;                              // set when the module failed at run time and cleaned up after itself

  // ---------- registry: body user data -> what the body is (for ray casts and bullets) ----------
  var REG = [null], REGFREE = [];
  function reg(rec) { var i = REGFREE.length ? REGFREE.pop() : REG.length; REG[i] = rec; return i; }
  function unreg(i) { if (i > 0 && REG[i]) { REG[i] = null; REGFREE.push(i); } }

  // ---------- Jolt setup ----------
  function setup() {
    var st = new J.JoltSettings();
    st.mMaxBodies = 4096; st.mMaxBodyPairs = 8192; st.mMaxContactConstraints = 4096;
    var of = new J.ObjectLayerPairFilterTable(NLAYERS);
    of.EnableCollision(L_DYN, L_STATIC); of.EnableCollision(L_DYN, L_DYN); of.EnableCollision(L_DYN, L_CAR); of.EnableCollision(L_DYN, L_CHAR);
    of.EnableCollision(L_RAG, L_STATIC); of.EnableCollision(L_RAG, L_DYN); of.EnableCollision(L_RAG, L_CAR); of.EnableCollision(L_RAG, L_RAG);
    var bpS = new J.BroadPhaseLayer(0), bpM = new J.BroadPhaseLayer(1);
    var bp = new J.BroadPhaseLayerInterfaceTable(NLAYERS, 2);
    bp.MapObjectToBroadPhaseLayer(L_STATIC, bpS);
    for (var l = 1; l < NLAYERS; l++) bp.MapObjectToBroadPhaseLayer(l, bpM);
    st.mObjectLayerPairFilter = of; st.mBroadPhaseLayerInterface = bp;
    st.mObjectVsBroadPhaseLayerFilter = new J.ObjectVsBroadPhaseLayerFilterTable(bp, 2, of, NLAYERS);
    jolt = new J.JoltInterface(st); J.destroy(st);
    sys = jolt.GetPhysicsSystem(); BI = sys.GetBodyInterface();
    v1 = new J.Vec3(0, 0, 0); v2 = new J.Vec3(0, 0, 0); v3 = new J.Vec3(0, 0, 0);
    r1 = new J.RVec3(0, 0, 0); r2 = new J.RVec3(0, 0, 0); q1 = new J.Quat(0, 0, 0, 1); q2 = new J.Quat(0, 0, 0, 1);
    M1 = new T3.Matrix4(); M2 = new T3.Matrix4(); P1 = new T3.Vector3(); P2 = new T3.Vector3(); P3 = new T3.Vector3();
    Q1 = new T3.Quaternion(); Q2 = new T3.Quaternion(); Q3 = new T3.Quaternion(); S1 = new T3.Vector3(); ONE = new T3.Vector3(1, 1, 1);
    r1.Set(0, 0, 0); q1.Set(0, 0, 0, 1);
    csS = new J.BodyCreationSettings(); csS.mMotionType = J.EMotionType_Static; csS.mObjectLayer = L_STATIC; csS.mFriction = 0.7; csS.mRestitution = 0.1;
    // ray cast helpers
    RC.ray = new J.RRayCast(); RC.set = new J.RayCastSettings(); RC.col = new J.CastRayClosestHitCollisionCollector();
    RC.bp = new J.BroadPhaseLayerFilter(); RC.ol = new J.ObjectLayerFilter(); RC.bf = new J.BodyFilter(); RC.sf = new J.ShapeFilter();
    RC.lock = sys.GetBodyLockInterfaceNoLock();
  }
  var RC = {};

  // a box shape, shared between bodies of the same size (5 cm steps)
  var BOXES = new Map();
  function boxShape(hx, hy, hz) {
    hx = Math.max(0.03, Math.round(hx * 20) / 20); hy = Math.max(0.03, Math.round(hy * 20) / 20); hz = Math.max(0.03, Math.round(hz * 20) / 20);
    var k = hx * 1e6 + hy * 1e3 + hz, s = BOXES.get(k);
    if (!s) { v1.Set(hx, hy, hz); s = new J.BoxShape(v1, Math.min(0.05, Math.min(hx, hy, hz) * 0.5)); s.AddRef(); if (BOXES.size < 1500) BOXES.set(k, s); else s.temp = true; }
    return s;
  }
  function doneShape(s) { if (s.temp) { s.temp = false; s.Release(); } }      // an uncached shape is owned by its body alone
  // several sub shapes in one: [[shape, x, y, z, yaw]], returns a shape with one reference held by the caller
  function compound(list) {
    var cs = new J.StaticCompoundShapeSettings();
    for (var i = 0; i < list.length; i++) { var e = list[i], a = e[4] || 0; v1.Set(e[1], e[2], e[3]); q1.Set(0, Math.sin(a / 2), 0, Math.cos(a / 2)); cs.AddShapeShape(v1, q1, e[0], 0); }
    var res = cs.Create(), ok = res.IsValid(), sh = ok ? res.Get() : null;
    if (sh) sh.AddRef(); res.Clear(); J.destroy(cs);
    for (i = 0; i < list.length; i++) doneShape(list[i][0]);
    return sh;
  }
  function addStatic(shape, x, y, z, yaw, user) {
    r1.Set(x, y, z); q1.Set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
    csS.SetShape(shape); csS.mPosition = r1; csS.mRotation = q1; csS.mUserData = user;
    var b = BI.CreateBody(csS); if (!b || J.getPointer(b) === 0) return null;
    BI.AddBody(b.GetID(), J.EActivation_DontActivate); ST.statics++; return b;
  }
  function killBody(b) { var id = b.GetID(); if (BI.IsAdded(id)) BI.RemoveBody(id); BI.DestroyBody(id); }
  function killStatic(b) { killBody(b); ST.statics--; }

  // ---------- static world that follows the player ----------
  var ST = { statics: 0, steps: 0, fell: 0, ms: 0, avg: 0, max: 0, streamMs: 0 };
  var TER = { body: null, hs: null, x0: 0, yt: 0, cx: 1e9, cy: 1e9, n: 0, cell: 0, u: 0 };
  function floorH(x, y) { return G.F0 && window.STREETS && window.STREETS.built ? G.F0(x, y) : G.H(x, y) + CFG.lift; }            // streets lie lower than pavements (js/streets.js)
  function buildTerrain(px, py) {
    var n = CFG.terrain.n, c = CFG.terrain.cell, half = (n - 1) * c / 2, F = floorH;
    var X0 = Math.round((px - half) / c) * c, Yt = Math.round((py + half) / c) * c;      // samples sit on a fixed grid, so rebuilt fields agree where they overlap
    if (!TER.hs) { TER.hs = new J.HeightFieldShapeSettings(); TER.hs.mSampleCount = n; TER.hs.mBlockSize = 2; TER.hs.mBitsPerSample = 8; TER.hs.mHeightSamples.resize(n * n); TER.u = reg({ what: 'terrain', ref: null }); }
    var hs = TER.hs; hs.mOffset.Set(X0, 0, -Yt); hs.mScale.Set(c, 1, c);
    var a = new Float32Array(J.HEAPF32.buffer, J.getPointer(hs.mHeightSamples.data()), n * n), k = 0;
    for (var iz = 0; iz < n; iz++) { var y = Yt - iz * c; for (var ix = 0; ix < n; ix++) a[k++] = F(X0 + ix * c, y); }
    var res = hs.Create(); if (!res.IsValid()) { res.Clear(); hs.ClearCachedResult(); return false; }
    var shape = res.Get(), old = TER.body;
    csS.mFriction = 0.8; TER.body = addStatic(shape, 0, 0, 0, 0, TER.u); csS.mFriction = 0.7;
    res.Clear(); hs.ClearCachedResult();
    if (old) killStatic(old);
    TER.x0 = X0; TER.yt = Yt; TER.cx = X0 + half; TER.cy = Yt - half; TER.n = n; TER.cell = c;
    return !!TER.body;
  }
  function dropTerrain() { if (TER.body) { killStatic(TER.body); TER.body = null; } TER.cx = TER.cy = 1e9; }

  // obstacles (the game's OBST grid of oriented boxes): one static box each, streamed by grid cell
  var OB = { cells: new Map(), queue: [], cx: 1e9, cy: 1e9, audit: 0 };
  var okey = function (i, j) { return (i + 2048) * 4096 + (j + 2048); };
  function obsAdd(o) {
    if (o._ps || o.dead || ST.statics >= CFG.maxStatics) return false;
    var h = Math.min(o.h, 7), hy = (h + 0.44) / 2, sh = boxShape(o.hl, hy, o.hw);
    var u = reg({ what: 'obstacle', ref: o }), b = addStatic(sh, o.cx, o.base - 0.44 + hy, -o.cy, Math.atan2(o.uy, o.ux), u);
    doneShape(sh);
    if (!b) { unreg(u); return false; }
    o._ps = { b: b, u: u }; return true;
  }
  function obsDrop(o) { var s = o._ps; if (!s) return; o._ps = null; killStatic(s.b); unreg(s.u); }
  function obsCellLoad(key, ci, cj) {
    var L = G.OBST.get(key), mine = [], OC = G.OC, n = 0;
    if (L) for (var k = 0; k < L.length; k++) { var o = L[k]; if (Math.floor(o.cx / OC) !== ci || Math.floor(o.cy / OC) !== cj) continue; mine.push(o); if (obsAdd(o)) n++; }
    OB.cells.set(key, mine); return n;
  }
  function obsCellDrop(key) { var mine = OB.cells.get(key); if (!mine) return; for (var k = 0; k < mine.length; k++) obsDrop(mine[k]); OB.cells.delete(key); }
  function obsRefresh(px, py) {
    var OC = G.OC, R = CFG.rStatic, i0 = Math.floor((px - R) / OC), i1 = Math.floor((px + R) / OC), j0 = Math.floor((py - R) / OC), j1 = Math.floor((py + R) / OC);
    OB.cx = px; OB.cy = py; OB.queue.length = 0;
    OB.cells.forEach(function (_, key) { var i = Math.floor(key / 4096) - 2048, j = key % 4096 - 2048; if (Math.hypot((i + 0.5) * OC - px, (j + 0.5) * OC - py) > R + OC * 1.6) obsCellDrop(key); });
    for (var i = i0; i <= i1; i++) for (var j = j0; j <= j1; j++) {
      var d = Math.hypot((i + 0.5) * OC - px, (j + 0.5) * OC - py); if (d > R + OC * 0.71) continue;
      var key = okey(i, j); if (!OB.cells.has(key)) OB.queue.push([d, key, i, j]);
    }
    OB.queue.sort(function (a, b) { return b[0] - a[0]; });      // nearest last: pop() takes the nearest
  }
  function obsAudit() {      // obstacles the game switched off or on by itself (its own falling props), and ones moved into a loaded cell
    OB.cells.forEach(function (mine) { for (var k = 0; k < mine.length; k++) { var o = mine[k]; if (o.dead) { if (o._ps) obsDrop(o); } else if (!o._ps && !o._live) obsAdd(o); } });
  }
  // an obstacle changed (knocked, moved, stood up): bring its static body in line
  function obsSync(o) {
    obsDrop(o); if (o.dead) return;
    var OC = G.OC, key = okey(Math.floor(o.cx / OC), Math.floor(o.cy / OC)), mine = OB.cells.get(key);
    if (mine) { if (mine.indexOf(o) < 0) mine.push(o); obsAdd(o); }
  }
  function obsForget(o) { OB.cells.forEach(function (mine) { var k = mine.indexOf(o); if (k >= 0) mine.splice(k, 1); }); obsDrop(o); }

  // buildings: one body per building, a box along every wall (0.5 m thick, inside the wall line)
  var BL = { map: new Map(), queue: [], cx: 1e9, cy: 1e9 };
  function buildingAdd(b) {
    var P = b.poly, n = P.length, area2 = 0, cx = 0, cy = 0, k;
    if (!P || n < 3) return null;
    for (k = 0; k < n; k++) { var a = P[k], d = P[(k + 1) % n]; area2 += a[0] * d[1] - d[0] * a[1]; cx += a[0] / n; cy += a[1] / n; }
    var sg = area2 >= 0 ? 1 : -1, g0 = b.ground != null ? b.ground : G.H(cx, cy), y0 = (b.ground_min != null ? b.ground_min : g0) - 1, y1 = g0 + (b.height || 3), hh = (y1 - y0) / 2, list = [];
    for (k = 0; k < n; k++) {
      a = P[k]; d = P[(k + 1) % n]; var ex = d[0] - a[0], ey = d[1] - a[1], len = Math.hypot(ex, ey); if (len < 0.25) continue; ex /= len; ey /= len;
      var mx = (a[0] + d[0]) / 2 - ey * sg * 0.25, my = (a[1] + d[1]) / 2 + ex * sg * 0.25;      // 0.25 m inside the wall
      list.push([boxShape(len / 2, hh, 0.25), mx - cx, 0, -(my - cy), Math.atan2(ey, ex)]);
    }
    if (!list.length) return null;
    var sh = compound(list); if (!sh) return null;
    var u = reg({ what: 'building', ref: b }), body = addStatic(sh, cx, (y0 + y1) / 2, -cy, 0, u); sh.Release();
    if (!body) { unreg(u); return null; }
    return { b: body, u: u };
  }
  function buildingsRefresh(px, py) {
    var R = CFG.rStatic, BC = G.BC || 24, seen = new Set(), i, j;
    BL.cx = px; BL.cy = py; BL.queue.length = 0;
    for (i = Math.floor((px - R) / BC); i <= Math.floor((px + R) / BC); i++) for (j = Math.floor((py - R) / BC); j <= Math.floor((py + R) / BC); j++) {
      var L = G.BGRID.get(okey(i, j)); if (!L) continue;
      for (var k = 0; k < L.length; k++) { var b = L[k], bb = b.bb; if (seen.has(b)) continue; seen.add(b);
        var dx = Math.max(bb[0] - px, 0, px - bb[2]), dy = Math.max(bb[1] - py, 0, py - bb[3]);
        if (Math.hypot(dx, dy) < R) { if (!BL.map.has(b)) BL.queue.push(b); } else seen.delete(b); }
    }
    BL.map.forEach(function (rec, b) { if (!seen.has(b)) { var bb = b.bb, dx = Math.max(bb[0] - px, 0, px - bb[2]), dy = Math.max(bb[1] - py, 0, py - bb[3]); if (Math.hypot(dx, dy) > R + 12) { killStatic(rec.b); unreg(rec.u); BL.map.delete(b); } } });
  }
  function dropStatics() {
    OB.cells.forEach(function (_, key) { obsCellDrop(key); }); OB.queue.length = 0; OB.cx = OB.cy = 1e9;
    BL.map.forEach(function (rec) { killStatic(rec.b); unreg(rec.u); }); BL.map.clear(); BL.queue.length = 0; BL.cx = BL.cy = 1e9;
    dropTerrain();
  }
  // called every frame: rebuild what is needed, a few bodies at a time
  function stream(dt, px, py) {
    if (Math.hypot(px - TER.cx, py - TER.cy) > CFG.terrain.recenter) buildTerrain(px, py);
    if (Math.hypot(px - OB.cx, py - OB.cy) > 6) obsRefresh(px, py);
    if (Math.hypot(px - BL.cx, py - BL.cy) > 8) buildingsRefresh(px, py);
    var budget = CFG.buildBudget;
    while (budget > 0 && OB.queue.length) { var q = OB.queue.pop(); budget -= 1 + obsCellLoad(q[1], q[2], q[3]); }
    while (budget > 0 && BL.queue.length) { var b = BL.queue.pop(); if (BL.map.has(b) || ST.statics >= CFG.maxStatics) continue; var rec = buildingAdd(b); if (rec) BL.map.set(b, rec); budget -= 6; }
    OB.audit -= dt; if (OB.audit <= 0) { OB.audit = 1; obsAudit(); }
  }
  var streamReady = function () { return !!TER.body && !OB.queue.length && !BL.queue.length; };

  // ---------- kinematic bodies: cars and people near the player ----------
  var KIN = { cars: new Map(), chars: [], t: 0, stale: true, carShapes: new Map(), capsule: null, pu: 0 };
  function carShape(c) {
    var t = (G.VT && G.VT(c.type)) || {}, key = c.type + '|' + c.L + '|' + c.Wd, s = KIN.carShapes.get(key); if (s) return s;
    var L = c.L || 4.4, W = t.bodyW || c.Wd || 1.8, Hh = t.H || 1.5, list;
    if (c.bike) list = [[boxShape(L / 2 - 0.1, 0.45, 0.2), 0, 0.6, 0, 0]];
    else if (Hh > 1.95 || L / Hh < 2.4) list = [[boxShape(L / 2, Hh / 2 - 0.1, W / 2), 0, Hh / 2 + 0.1, 0, 0]];                              // vans, buses, trucks: one box
    else list = [[boxShape(L / 2, Hh * 0.31 - 0.1, W / 2), 0, Hh * 0.31 + 0.1, 0, 0], [boxShape(L * 0.27, Hh * 0.19, W / 2 - 0.08), -L * 0.08, Hh * 0.81, 0, 0]];      // body and cabin: people roll over the bonnet
    s = compound(list); if (s) KIN.carShapes.set(key, s); return s;
  }
  function carAdd(c) {
    var sh = carShape(c); if (!sh) return null;
    var g = c.g, p = g.position, q = g.quaternion; r1.Set(p.x, p.y, p.z); q1.Set(q.x, q.y, q.z, q.w);
    var cs = new J.BodyCreationSettings(sh, r1, q1, J.EMotionType_Kinematic, L_CAR), u = reg({ what: 'car', ref: c });
    cs.mFriction = 0.5; cs.mRestitution = 0.15; cs.mUserData = u;
    var b = BI.CreateBody(cs); J.destroy(cs); if (!b || J.getPointer(b) === 0) { unreg(u); return null; }
    BI.AddBody(b.GetID(), J.EActivation_Activate);
    return { b: b, u: u, type: c.type, g: g, x: p.x, z: p.z };
  }
  function carDrop(c) { var k = KIN.cars.get(c); if (!k) return; killBody(k.b); unreg(k.u); KIN.cars.delete(c); }
  function charSlot() {
    if (!KIN.capsule) { KIN.capsule = new J.CapsuleShape(0.55, 0.32); KIN.capsule.AddRef(); }
    r1.Set(0, -500, 0); q1.Set(0, 0, 0, 1);
    var cs = new J.BodyCreationSettings(KIN.capsule, r1, q1, J.EMotionType_Kinematic, L_CHAR), s = { b: null, who: null, on: false, u: reg({ what: 'person', ref: null }) };
    cs.mFriction = 0.3; cs.mUserData = s.u; s.b = BI.CreateBody(cs); J.destroy(cs);
    if (!s.b || J.getPointer(s.b) === 0) { unreg(s.u); return null; }
    return s;
  }
  // choose which cars and people have a body (a few times a second)
  function kinRefresh(px, py) {
    var R = CFG.rDyn, cars = G.cars, n = 0, c, k;
    KIN.cars.forEach(function (rec, c) { if (!c.g || c.g !== rec.g || c.type !== rec.type || !c.g.visible || Math.hypot(c.x - px, c.y - py) > R + 6 || cars.indexOf(c) < 0) carDrop(c); });
    for (k = 0; k < cars.length && KIN.cars.size < CFG.maxCars; k++) { c = cars[k]; if (KIN.cars.has(c) || !c.g || !c.g.visible || Math.hypot(c.x - px, c.y - py) > R) continue; var rec = carAdd(c); if (rec) KIN.cars.set(c, rec); }
    // people: the player on foot and the nearest ones
    var want = [], P = G.player, npcs = G.npcs;
    if (P && !P.car && !P.dead && !P.horse) want.push(P);
    var near = [];
    for (k = 0; k < npcs.length; k++) { var m = npcs[k]; if (!m.g.visible || m.state === 'dead' || m.state === 'stun' || m.state === 'home' || m.rag) continue; var d = Math.hypot(m.x - px, m.y - py); if (d < 22) near.push([d, m]); }
    near.sort(function (a, b) { return a[0] - b[0]; });
    for (k = 0; k < near.length && want.length < CFG.maxChars; k++) want.push(near[k][1]);
    for (k = 0; k < KIN.chars.length; k++) { var s = KIN.chars[k]; if (s.on && want.indexOf(s.who) < 0) { BI.RemoveBody(s.b.GetID()); s.on = false; s.who = null; } }
    for (k = 0; k < want.length; k++) {
      var w = want[k], has = false; for (n = 0; n < KIN.chars.length; n++) if (KIN.chars[n].who === w) { has = true; break; }
      if (has) continue;
      var slot = null; for (n = 0; n < KIN.chars.length; n++) if (!KIN.chars[n].on) { slot = KIN.chars[n]; break; }
      if (!slot) { slot = charSlot(); if (!slot) break; KIN.chars.push(slot); }
      slot.who = w; slot.on = true; slot.fresh = true; REG[slot.u].ref = w;
      charPose(w); BI.SetPositionAndRotation(slot.b.GetID(), r1, q1, J.EActivation_DontActivate); BI.AddBody(slot.b.GetID(), J.EActivation_Activate);
    }
  }
  function charPose(w) {      // -> r1, q1
    var P = G.player, feet = w === P ? P.z : floorH(w.x, w.y) + (w.zoff || 0);
    r1.Set(w.x, feet + 0.9, -w.y); q1.Set(0, 0, 0, 1);
  }
  // move the kinematic bodies to where the game has its cars and people now
  function kinMove(T) {
    var tele = KIN.stale; KIN.stale = false;
    KIN.cars.forEach(function (rec) {
      var p = rec.g.position, q = rec.g.quaternion, jump = tele || Math.abs(p.x - rec.x) + Math.abs(p.z - rec.z) > 4;
      r1.Set(p.x, p.y, p.z); q1.Set(q.x, q.y, q.z, q.w); rec.x = p.x; rec.z = p.z;
      if (jump) BI.SetPositionAndRotation(rec.b.GetID(), r1, q1, J.EActivation_DontActivate); else BI.MoveKinematic(rec.b.GetID(), r1, q1, T);
    });
    for (var k = 0; k < KIN.chars.length; k++) { var s = KIN.chars[k]; if (!s.on) continue; charPose(s.who); if (tele || s.fresh) { s.fresh = false; BI.SetPositionAndRotation(s.b.GetID(), r1, q1, J.EActivation_DontActivate); } else BI.MoveKinematic(s.b.GetID(), r1, q1, T); }
  }
  function dropKinematics() {
    KIN.cars.forEach(function (_, c) { carDrop(c); });
    for (var k = 0; k < KIN.chars.length; k++) { var s = KIN.chars[k]; if (s.on) { BI.RemoveBody(s.b.GetID()); s.on = false; s.who = null; } }
    KIN.stale = true;
  }

  // ---------- things: knocked props (lamps, signs) and loose street objects that become rigid bodies ----------
  // A thing has a home pose (where the game placed it), parts (pool instances or meshes) that follow its body,
  // and a state: 0 home (no body), 1 live (dynamic body), 2 away (displaced, no body: lying where it came to rest)
  var THINGS = [], LIVE = [], FALLEN = [];
  function restMatrix(part, out) {
    if (part.im) { var A = part.im.M, o = part.i * 16, e = out.elements; for (var k = 0; k < 16; k++) e[k] = A[o + k]; }
    else { part.m.updateMatrix(); out.copy(part.m.matrix); }
    return out;
  }
  function partBox(part) {
    var geo = part.im ? part.im.geo : part.m.geometry; if (!geo || part.sprite) return null;
    if (!geo.boundingBox) geo.computeBoundingBox();
    return geo.boundingBox;
  }
  function makeThing(kind, cls, o, parts, hx, hy, hz, yaw) {
    var th = { kind: kind, cls: cls, o: o, e: null, parts: [], state: 0, body: null, u: 0, shape: null, mass: cls.mass, t: 0, slow: 0, life: 0, seq: 0,
      home: { p: new T3.Vector3(hx, hy, hz), q: new T3.Quaternion().setFromAxisAngle(new T3.Vector3(0, 1, 0), yaw || 0) }, pose: { p: new T3.Vector3(), q: new T3.Quaternion() },
      lo: new T3.Vector3(1e9, 1e9, 1e9), hi: new T3.Vector3(-1e9, -1e9, -1e9), obs0: null };
    var inv = new T3.Matrix4().compose(th.home.p, th.home.q, ONE).invert();
    var boxes = [];
    for (var k = 0; k < parts.length; k++) {
      var sp = parts[k], part = { im: sp.im || null, i: sp.i, m: sp.m || null, sprite: !!sp.sprite, rest: new T3.Matrix4(), rel: new T3.Matrix4(), lo: null, hi: null };
      if (!part.im && !part.m) continue;
      restMatrix(part, part.rest); part.rel.multiplyMatrices(inv, part.rest);
      var bb = partBox(part);
      if (bb) {
        var lo = new T3.Vector3(1e9, 1e9, 1e9), hi = new T3.Vector3(-1e9, -1e9, -1e9);
        for (var c = 0; c < 8; c++) { P1.set(c & 1 ? bb.max.x : bb.min.x, c & 2 ? bb.max.y : bb.min.y, c & 4 ? bb.max.z : bb.min.z).applyMatrix4(part.rel); lo.min(P1); hi.max(P1); }
        part.lo = lo; part.hi = hi; th.lo.min(lo); th.hi.max(hi); boxes.push(part);
      }
      th.parts.push(part);
    }
    if (!boxes.length) return null;
    th.shape = kind === 'prop' ? propShape(th, boxes) : looseShape(th);
    if (!th.shape) return null;
    THINGS.push(th); return th;
  }
  // a pole with what sits on top of it (lamp heads and arms, a sign plate)
  function propShape(th, boxes) {
    var r = th.cls.r, top = Math.max(1, th.hi.y), list = [[boxShape(r, top / 2, r), 0, top / 2, 0, 0]];
    for (var k = 0; k < boxes.length; k++) {
      var p = boxes[k], ex = (p.hi.x - p.lo.x) / 2, ez = (p.hi.z - p.lo.z) / 2, sep = p.lo.y > top * 0.5;
      if (!sep && Math.max(ex, ez) < 0.25) continue;                               // a plain pole
      var y0 = sep ? p.lo.y : Math.max(p.lo.y, p.hi.y - (th.cls.r > 0.05 ? 0.25 : Math.min(0.9, (p.hi.y - p.lo.y) * 0.35))), hy = Math.max(0.04, (p.hi.y - y0) / 2);
      list.push([boxShape(Math.max(0.04, Math.min(ex, 2.2)), hy, Math.max(0.04, Math.min(ez, sep ? 1 : 0.6))), (p.lo.x + p.hi.x) / 2, y0 + hy, (p.lo.z + p.hi.z) / 2, 0]);
    }
    th.lo.x = Math.min(th.lo.x, -r); th.lo.z = Math.min(th.lo.z, -r); th.hi.x = Math.max(th.hi.x, r); th.hi.z = Math.max(th.hi.z, r); th.lo.y = Math.min(th.lo.y, 0);
    return compound(list);
  }
  function looseShape(th) {
    var ex = Math.max(0.05, (th.hi.x - th.lo.x) / 2 - 0.01), ey = Math.max(0.05, (th.hi.y - th.lo.y) / 2 - 0.01), ez = Math.max(0.05, (th.hi.z - th.lo.z) / 2 - 0.01), sh;
    if (th.cls.shape === 'cyl') { var rr = Math.max(ex, ez); sh = new J.CylinderShape(ey, rr, Math.min(0.04, rr * 0.4, ey * 0.4)); sh.temp = true; sh.AddRef(); }
    else sh = boxShape(ex, ey, ez);
    return compound([[sh, (th.lo.x + th.hi.x) / 2, (th.lo.y + th.hi.y) / 2, (th.lo.z + th.hi.z) / 2, 0]]);
  }
  function propThing(o) {
    var p = o.prop; if (p._ph !== undefined) return p._ph;
    var yaw = 0; for (var k = 0; k < p.parts.length; k++) if (p.parts[k].ry) { yaw = p.parts[k].ry; break; }
    var th = makeThing('prop', CFG.props[p.kind] || CFG.props.sign, o, p.parts, o.cx, o.base - 0.14, -o.cy, yaw);
    p._ph = th || null; return p._ph;
  }
  function looseThing(e) {
    if (e._th !== undefined) return e._th;
    var cls = CFG.classes[e.cls], th = null;
    if (cls && e.im && e.i >= 0) {
      var part = { im: e.im, i: e.i }; restMatrix(part, M1); M1.decompose(P2, Q2, S1);
      Q1.copy(Q2); var yaw = 2 * Math.atan2(Q1.y, Q1.w);
      th = makeThing('loose', cls, e.o || null, [part], P2.x, P2.y, P2.z, 0);
      if (th) { th.home.q.copy(Q2); th.e = e; remakeRel(th); if (th.o) { var o = th.o; th.obs0 = { cx: o.cx, cy: o.cy, ux: o.ux, uy: o.uy, hl: o.hl, hw: o.hw, h: o.h, base: o.base }; } }
    }
    e._th = th || null; return e._th;
  }
  function remakeRel(th) {      // the home rotation changed after makeThing: recompute what depends on it
    var inv = M2.compose(th.home.p, th.home.q, ONE).invert(); th.lo.set(1e9, 1e9, 1e9); th.hi.set(-1e9, -1e9, -1e9);
    for (var k = 0; k < th.parts.length; k++) { var part = th.parts[k]; part.rel.multiplyMatrices(inv, part.rest); var bb = partBox(part); if (!bb) continue;
      for (var c = 0; c < 8; c++) { P1.set(c & 1 ? bb.max.x : bb.min.x, c & 2 ? bb.max.y : bb.min.y, c & 4 ? bb.max.z : bb.min.z).applyMatrix4(part.rel); th.lo.min(P1); th.hi.max(P1); } }
    if (th.shape) th.shape.Release(); th.shape = looseShape(th);
  }
  // write the parts of a thing for a body pose
  function poseThing(th, p, q) {
    M1.compose(p, q, ONE);
    for (var k = 0; k < th.parts.length; k++) {
      var part = th.parts[k]; M2.multiplyMatrices(M1, part.rel);
      if (part.im) { part.im.setMatrixAt(part.i, M2); }
      else { M2.decompose(part.m.position, part.sprite ? Q3 : part.m.quaternion, S1); }
    }
  }
  function restThing(th) {      // back to the pose the game gave it
    for (var k = 0; k < th.parts.length; k++) { var part = th.parts[k]; if (part.im) part.im.setMatrixAt(part.i, part.rest); else part.rest.decompose(part.m.position, part.sprite ? Q3 : part.m.quaternion, S1); }
  }
  function dynCount() { return LIVE.length + DEB.length; }
  // make room for one more dynamic body: put the longest sleeping thing to rest, or drop the oldest debris
  function makeRoom() {
    if (dynCount() < CFG.maxDyn) return true;
    var best = null, k; for (k = 0; k < LIVE.length; k++) { var th = LIVE[k]; if (!th.body.IsActive() && (!best || th.seq < best.seq)) best = th; }
    if (best) { freezeThing(best); return true; }
    if (DEB.length) { debrisRemove(DEB[0]); return true; }
    best = null; for (k = 0; k < LIVE.length; k++) if (!best || LIVE[k].seq < best.seq) best = LIVE[k];
    if (best) { freezeThing(best); return true; }
    return false;
  }
  var SEQ = 0;
  // wake a thing into a dynamic body. Returns the thing, or null when it cannot be simulated now (too far, world not ready)
  function wakeThing(th) {
    if (!th || !PHYS.ready || !TER.body) return null;
    if (th.state === 1) { BI.ActivateBody(th.body.GetID()); th.slow = 0; return th; }
    var src = th.state === 2 ? th.pose : th.home, P = G.player;
    if (Math.hypot(src.p.x - P.x, -src.p.z - P.y) > CFG.rDyn || !inTerrain(src.p.x, -src.p.z) || !makeRoom()) return null;
    r1.Set(src.p.x, src.p.y, src.p.z); q1.Set(src.q.x, src.q.y, src.q.z, src.q.w);
    var cs = new J.BodyCreationSettings(th.shape, r1, q1, J.EMotionType_Dynamic, L_DYN), c = th.cls;
    cs.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia; cs.mMassPropertiesOverride.mMass = th.mass;
    cs.mFriction = c.fr || 0.55; cs.mRestitution = c.re || 0.12; cs.mLinearDamping = 0.05; cs.mAngularDamping = c.shape === 'cyl' ? 0.8 : 0.25; cs.mMaxLinearVelocity = 45;      // cylinders: in place of rolling resistance (a can on a slope would roll away forever)
    cs.mMotionQuality = J.EMotionQuality_LinearCast; th.u = reg({ what: th.kind, ref: th }); cs.mUserData = th.u;
    var b = BI.CreateBody(cs); J.destroy(cs); if (!b || J.getPointer(b) === 0) { unreg(th.u); th.u = 0; return null; }
    if (th.o) { th.o.dead = true; th.o._live = true; obsDrop(th.o); }
    BI.AddBody(b.GetID(), J.EActivation_Activate);
    th.body = b; th.pose.p.copy(src.p); th.pose.q.copy(src.q); th.state = 1; th.t = 0; th.life = 0; th.slow = 0; th.seq = ++SEQ; LIVE.push(th);
    if (th.kind === 'prop' && FALLEN.indexOf(th) < 0) {
      FALLEN.push(th);
      while (FALLEN.length + (G.FALLS ? G.FALLS.length : 0) > CFG.fallMax && FALLEN.length > 1) standThing(FALLEN[0]);      // the game's rule: only so many lie around
    }
    return th;
  }
  function inTerrain(x, y) { var m = 3; return TER.body && x > TER.x0 + m && x < TER.x0 + (TER.n - 1) * TER.cell - m && y < TER.yt - m && y > TER.yt - (TER.n - 1) * TER.cell + m; }
  function dropBody(th) {
    if (!th.body) return; killBody(th.body); th.body = null; unreg(th.u); th.u = 0;
    var k = LIVE.indexOf(th); if (k >= 0) LIVE.splice(k, 1);
  }
  // the 2D box the game should collide with for a pose: the shadow of the thing's box on the ground
  var FP = { cx: 0, cy: 0, ux: 1, uy: 0, hl: 0, hw: 0, bottom: 0, top: 0 };
  function footprint(th, p, q) {
    var ex = (th.hi.x - th.lo.x) / 2, ey = (th.hi.y - th.lo.y) / 2, ez = (th.hi.z - th.lo.z) / 2, E = [ex, ey, ez], ax = [], best = 0, bl = -1, k;
    P1.set((th.lo.x + th.hi.x) / 2, (th.lo.y + th.hi.y) / 2, (th.lo.z + th.hi.z) / 2).applyQuaternion(q).add(p);
    var ev = 0;
    for (k = 0; k < 3; k++) { P2.set(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0).applyQuaternion(q); ax.push([P2.x * E[k], -P2.z * E[k]]); ev += Math.abs(P2.y) * E[k]; var l = Math.hypot(ax[k][0], ax[k][1]); if (l > bl) { bl = l; best = k; } }
    var ux = bl > 1e-4 ? ax[best][0] / bl : 1, uy = bl > 1e-4 ? ax[best][1] / bl : 0, hl = 0, hw = 0;
    for (k = 0; k < 3; k++) { hl += Math.abs(ax[k][0] * ux + ax[k][1] * uy); hw += Math.abs(-ax[k][0] * uy + ax[k][1] * ux); }
    FP.cx = P1.x; FP.cy = -P1.z; FP.ux = ux; FP.uy = uy; FP.hl = hl; FP.hw = hw; FP.bottom = P1.y - ev; FP.top = P1.y + ev; return FP;
  }
  // move an obstacle of the game's grid (it is listed in every cell its box may touch)
  function obsCellsOf(o, fn) { var OC = G.OC, rb = Math.hypot(o.hl, o.hw) + 1.2; for (var i = Math.floor((o.cx - rb) / OC); i <= Math.floor((o.cx + rb) / OC); i++) for (var j = Math.floor((o.cy - rb) / OC); j <= Math.floor((o.cy + rb) / OC); j++) fn(okey(i, j)); }
  function obsMove(o, f) {
    var OBST = G.OBST; obsForget(o);
    obsCellsOf(o, function (k) { var L = OBST.get(k); if (L) { var i = L.indexOf(o); if (i >= 0) L.splice(i, 1); } });
    o.cx = f.cx; o.cy = f.cy; o.ux = f.ux; o.uy = f.uy; o.hl = f.hl; o.hw = f.hw; o.base = f.base; o.h = f.h;
    obsCellsOf(o, function (k) { var L = OBST.get(k); if (!L) OBST.set(k, L = []); L.push(o); });
  }
  // a live thing stops being simulated and stays where it is
  function freezeThing(th) {
    if (th.state !== 1) return;
    var p = th.pose.p, q = th.pose.q, f = footprint(th, p, q), g = floorH(f.cx, f.cy);
    if (f.bottom > g + 0.25 || f.bottom < g - 0.3) { p.y += g - f.bottom; f = footprint(th, p, q); poseThing(th, p, q); }      // frozen in the air (or under the ground): put it down
    dropBody(th); th.state = 2; th.t = 0;
    if (th.kind === 'loose') {
      if (th.e) looseMoved(th.e, f.cx, f.cy); noteAway(th);
      if (th.o) { var o = th.o; obsMove(o, { cx: f.cx, cy: f.cy, ux: f.ux, uy: f.uy, hl: Math.max(0.08, f.hl), hw: Math.max(0.08, f.hw), base: f.bottom, h: Math.max(0.1, f.top - f.bottom) }); o._live = false; o.dead = false; obsSync(o); }
    }
  }
  // back to its place, standing
  function standThing(th) {
    if (th.state === 1) dropBody(th);
    restThing(th); th.state = 0; th.t = 0;
    var k = FALLEN.indexOf(th); if (k >= 0) FALLEN.splice(k, 1);
    if (th.e) { M1.copy(th.parts[0].rest); looseMoved(th.e, M1.elements[12], -M1.elements[14]); }
    if (th.o) { var o = th.o; if (th.obs0) obsMove(o, th.obs0); o._live = false; o.dead = false; obsSync(o); }
  }
  // per frame: copy body poses to the parts, notice rest, freeze what left the simulated area
  var thingT = 0;
  function updateThings(dt) {
    var P = G.player, k, th;
    for (k = LIVE.length - 1; k >= 0; k--) {
      th = LIVE[k]; var b = th.body, act = b.IsActive(); th.life += dt;
      if (act) {
        var p = b.GetPosition(), x = p.GetX(), y = p.GetY(), z = p.GetZ(), q = b.GetRotation();
        if (!(y > -1e4 && y < 1e4) || !(x > -1e6 && x < 1e6)) { standThing(th); ST.fell++; continue; }      // not a number or gone: give up on it
        var gh = G.H(x, -z);
        if (y < gh - 1.5) { ST.fell++; r1.Set(x, gh + 0.6, z); q1.Set(q.GetX(), q.GetY(), q.GetZ(), q.GetW()); BI.SetPositionAndRotation(b.GetID(), r1, q1, J.EActivation_Activate); v1.Set(0, 0, 0); BI.SetLinearAndAngularVelocity(b.GetID(), v1, v1); y = gh + 0.6; }
        th.pose.p.set(x, y, z); th.pose.q.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
        poseThing(th, th.pose.p, th.pose.q);
        var v = b.GetLinearVelocity(), sp = Math.abs(v.GetX()) + Math.abs(v.GetY()) + Math.abs(v.GetZ());
        th.slow = sp < 0.12 ? th.slow + dt : 0;
        if (th.kind === 'loose' && (th.slow > 1.2 || th.life > 14)) { freezeThing(th); continue; }
      } else if (th.kind === 'loose') { freezeThing(th); continue; }
      if (Math.hypot(th.pose.p.x - P.x, -th.pose.p.z - P.y) > CFG.rDyn + 5 || !inTerrain(th.pose.p.x, -th.pose.p.z)) freezeThing(th);
    }
    thingT -= dt; if (thingT > 0) return; thingT = 0.5;
    // respawn rules: fallen props stand up after a while when the player is far (as in the game), loose objects go back much later
    for (k = FALLEN.length - 1; k >= 0; k--) { th = FALLEN[k]; th.t += 0.5; if (th.t > CFG.fallRespawn && Math.hypot(th.o.cx - P.x, th.o.cy - P.y) > 40) standThing(th); }
    for (k = AWAY.length - 1; k >= 0; k--) { th = AWAY[k]; if (th.state === 0) { AWAY.splice(k, 1); continue; } if (th.state !== 2) continue; th.t += 0.5; if (th.t > CFG.looseRespawn && Math.hypot(th.pose.p.x - P.x, -th.pose.p.z - P.y) > 70 && Math.hypot(th.home.p.x - P.x, -th.home.p.z - P.y) > 70) { standThing(th); AWAY.splice(k, 1); } }
  }
  var AWAY = [];      // displaced loose things (for the slow respawn)
  // push from a car: an impulse at bumper height, sized so that the hit point leaves at about the speed of an almost
  // inelastic hit with a car of mass M (a light bin leaves at the car's speed, a dumpster a bit slower)
  function carKick(th, dx, dy, v, M) {
    var b = th.body, m = th.mass, hgt = th.hi.y - th.lo.y, w = Math.max(th.hi.x - th.lo.x, th.hi.z - th.lo.z), cm = M || 1300;
    var cy = (th.lo.y + th.hi.y) / 2, hitY = Math.min(0.5, th.lo.y + hgt * 0.45), d = cy - hitY, I = m * (hgt * hgt + w * w) / 12, Jn = m * Math.min(v, 40) * 1.05 * cm / (cm + m) / (1 + m * d * d / I);
    var p = th.pose.p; P1.set(0, hitY, 0).applyQuaternion(th.pose.q);
    v1.Set(dx * Jn, Jn * 0.14, -dy * Jn); r1.Set(p.x + P1.x, p.y + P1.y, p.z + P1.z);
    BI.AddImpulse(b.GetID(), v1, r1);
    v1.Set((Math.random() - 0.5) * m * 0.4, (Math.random() - 0.5) * m * 0.3, (Math.random() - 0.5) * m * 0.4); BI.AddAngularImpulse(b.GetID(), v1);
  }
  // impulse (N s) on a thing at a world point (three.js space)
  function kickAt(th, ix, iy, iz, px, py, pz) { if (th.state !== 1) return; v1.Set(ix, iy, iz); r1.Set(px, py, pz); BI.AddImpulse(th.body.GetID(), v1, r1); th.slow = 0; }

  // the game's handler: a car tips a lamp post or a sign
  function onKnockProp(o, dx, dy, v) {
    if (dead || !o.prop || o.dead) return false;
    var th = wakeThing(propThing(o)); if (!th) return false;
    th.t = 0; carKick(th, dx, dy, v); return true;
  }
  // the game's handler: the front of a car touches a loose object. True: it was knocked loose (and the car lost some speed)
  function onKnockLoose(o, c, v) {
    if (dead || !o.loose || o.dead) return false;
    var cls = CFG.classes[o.loose.cls]; if (!cls) return false;
    var mass = (c.T && c.T.mass) || 1300, need = cls.vmin * Math.min(2.5, Math.max(0.6, Math.sqrt(1300 / mass)));
    if (v < need) return false;
    var th = wakeThing(looseThing(o.loose)); if (!th) return false;
    var mv = c.mv == null ? c.heading : c.mv, sg = Math.sign(c.v) || 1;
    carKick(th, Math.cos(mv) * sg, Math.sin(mv) * sg, v, mass); noteAway(th);
    c.v *= 1 - Math.min(0.5, cls.slow * 1300 / mass);
    if (G.addShake) G.addShake(Math.min(0.3, 0.04 + cls.mass * 0.0015)); if (G.sfx && cls.mass > 30) G.sfx('hit');
    return true;
  }
  function noteAway(th) { if (th.kind === 'loose' && AWAY.indexOf(th) < 0) AWAY.push(th); }

  // loose objects without a collision box of their own (wheelie bins in yards, toys): found by position
  var LG = new Map(), LC = 8;
  var lkey = function (x, y) { return okey(Math.floor(x / LC), Math.floor(y / LC)); };
  function looseIndex() {
    var L = G.LOOSE || [];
    for (var k = 0; k < L.length; k++) { var e = L[k]; if (!e.im || !CFG.classes[e.cls]) continue; var A = e.im.M, o = e.i * 16; e.x = A[o + 12]; e.y = -A[o + 14]; if (e.o) continue; var key = lkey(e.x, e.y), c = LG.get(key); if (!c) LG.set(key, c = []); c.push(e); }
  }
  function looseMoved(e, x, y) {
    if (!e.o) { var a = LG.get(lkey(e.x, e.y)), k = a ? a.indexOf(e) : -1; if (k >= 0) a.splice(k, 1); var key = lkey(x, y), c = LG.get(key); if (!c) LG.set(key, c = []); c.push(e); }
    e.x = x; e.y = y;
  }
  // cars and the player walking into such objects wake them (they have no box in the game's own collision)
  function looseTouch() {
    var P = G.player;
    KIN.cars.forEach(function (rec, c) {
      if (Math.abs(c.v) < 1.5) return; var sg = Math.sign(c.v), ch = Math.cos(c.heading), sh = Math.sin(c.heading), hl = c.L / 2 + 0.25, hw = (c.Wd || 1.8) / 2 + 0.2;
      var a = LG.get(lkey(c.x + ch * hl * sg, c.y + sh * hl * sg)); if (!a) return;
      for (var k = a.length - 1; k >= 0; k--) { var e = a[k], th = e._th; if (th && th.state === 1) continue; var dx = e.x - c.x, dy = e.y - c.y, lx = dx * ch + dy * sh, ly = -dx * sh + dy * ch;
        if (Math.abs(lx) > hl || Math.abs(ly) > hw || lx * sg < 0) continue; th = wakeThing(looseThing(e)); if (th) { carKick(th, ch * sg, sh * sg, Math.abs(c.v), c.T && c.T.mass); noteAway(th); } }
    });
    if (P && !P.car && !P.dead) {
      var a = LG.get(lkey(P.x, P.y)); if (!a) return;
      for (var k = a.length - 1; k >= 0; k--) { var e = a[k], cls = CFG.classes[e.cls]; if (!cls.light || (e._th && e._th.state === 1) || Math.hypot(e.x - P.x, e.y - P.y) > 0.62) continue;
        var th = wakeThing(looseThing(e)); if (th) { var d = Math.hypot(e.x - P.x, e.y - P.y) || 1; kickAt(th, (e.x - P.x) / d * th.mass * 1.2, th.mass * 0.3, -(e.y - P.y) / d * th.mass * 1.2, th.pose.p.x, th.pose.p.y + (th.hi.y - th.lo.y) * 0.7, th.pose.p.z); noteAway(th); } }
    }
  }

  // ---------- debris: bodies made by other code (explosions, wrecks). PHYS owns the object in the scene ----------
  var DEB = [];
  function debris(obj, o) {
    if (!PHYS.ready || dead || !obj || !o || !TER.body) return null;
    var P = G.player, x = +o.x || 0, y = +o.y || 0, z = +o.z || 0;
    if (Math.hypot(x - P.x, y - P.y) > CFG.rDyn || !inTerrain(x, y) || G.inside) return null;
    if (DEB.length >= CFG.maxDebris) debrisRemove(DEB[0]);
    if (!makeRoom()) return null;
    var sz = o.size, sh, own = true;
    if (o.shape === 'sphere') sh = new J.SphereShape(Math.max(0.02, +sz || 0.1));
    else if (o.shape === 'cylinder') { var cr = Math.max(0.02, sz[0]), chh = Math.max(0.02, sz[1]); sh = new J.CylinderShape(chh, cr, Math.min(0.04, cr * 0.4, chh * 0.4)); }
    else { sh = boxShape(sz[0], sz[1], sz[2]); own = false; }
    var q = o.quat; r1.Set(x, z, -y); if (q) q1.Set(q.x, q.y, q.z, q.w); else q1.Set(0, 0, 0, 1);
    var cs = new J.BodyCreationSettings(sh, r1, q1, J.EMotionType_Dynamic, L_DYN), d = { body: null, obj: obj, ttl: Math.min(40, o.ttl || 8), t: 0, u: 0, s0: obj.scale.x, alive: true, mass: Math.max(0.05, o.mass || 1), remove: null, dispose: !!o.dispose, slow: 0 };
    cs.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia; cs.mMassPropertiesOverride.mMass = d.mass;
    cs.mFriction = o.friction == null ? 0.6 : o.friction; cs.mRestitution = o.restitution == null ? 0.25 : o.restitution; cs.mLinearDamping = 0.03; cs.mAngularDamping = o.shape === 'box' || !o.shape ? 0.1 : 0.6; cs.mMaxLinearVelocity = 60;      // wheels and balls: some rolling resistance
    cs.mMotionQuality = J.EMotionQuality_LinearCast;
    v1.Set(+o.vx || 0, +o.vz || 0, -(+o.vy || 0)); cs.mLinearVelocity = v1;
    if (o.spin) { v1.Set(o.spin[0] || 0, o.spin[2] || 0, -(o.spin[1] || 0)); cs.mAngularVelocity = v1; }
    d.u = reg({ what: 'debris', ref: d }); cs.mUserData = d.u;
    var b = BI.CreateBody(cs); J.destroy(cs); if (own) { /* owned by the body now */ } else doneShape(sh);
    if (!b || J.getPointer(b) === 0) { unreg(d.u); return null; }
    BI.AddBody(b.GetID(), J.EActivation_Activate); d.body = b;
    obj.position.set(x, z, -y); if (q) obj.quaternion.copy(q); if (!obj.parent) G.scene.add(obj);
    d.remove = function () { debrisRemove(d); };
    DEB.push(d); return d;
  }
  function debrisRemove(d) {
    if (!d.alive) return; d.alive = false; var k = DEB.indexOf(d); if (k >= 0) DEB.splice(k, 1);
    if (d.body) { killBody(d.body); d.body = null; } unreg(d.u);
    if (d.obj.parent) d.obj.parent.remove(d.obj);
    if (d.dispose) d.obj.traverse(function (m) { if (m.geometry) m.geometry.dispose(); });      // o.dispose: the geometries were made for this piece alone
  }
  function updateDebris(dt) {
    var P = G.player;
    for (var k = DEB.length - 1; k >= 0; k--) {
      var d = DEB[k], b = d.body; d.t += dt;
      if (b.IsActive()) {
        var p = b.GetPosition(), x = p.GetX(), y = p.GetY(), z = p.GetZ(), q = b.GetRotation();
        if (!(y > -1e4 && y < 1e4) || y < G.H(x, -z) - 2 || Math.hypot(x - P.x, -z - P.y) > CFG.rDyn + 8) { if (!(y > G.H(x, -z) - 2)) ST.fell++; debrisRemove(d); continue; }
        d.obj.position.set(x, y, z); d.obj.quaternion.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
        // put it to sleep when it barely moves (Jolt's own sleep test is strict: a piece that rocks or creeps on a slope stays awake)
        var lv = b.GetLinearVelocity(), sp = Math.abs(lv.GetX()) + Math.abs(lv.GetY()) + Math.abs(lv.GetZ());
        d.slow = sp < 0.3 || (d.t > 12 && sp < 1.5) ? d.slow + dt : 0;
        if (d.slow > 0.8) { BI.DeactivateBody(b.GetID()); d.slow = 0; }
      }
      if (d.t > d.ttl) { debrisRemove(d); continue; }
      if (d.t > d.ttl - 0.4) d.obj.scale.setScalar(d.s0 * Math.max(0.02, (d.ttl - d.t) / 0.4));      // shrink away in the last moments
    }
  }

  // ---------- ragdolls for the Quaternius ("q") characters ----------
  // Eleven bodies. Each follows one bone: the body frame IS the bone frame (bone +Y runs along the limb), the body sits
  // at 'off' in that frame, and the joint to the parent part is at the head of the bone.
  var RDEF = [
    // name, bone, parent part, shape, mass
    ['pelvis', 'pelvis', -1, 'box', 13], ['chest', 'spine_02', 0, 'box', 21], ['head', 'Head', 1, 'ball', 5],
    ['uarm_l', 'upperarm_l', 1, 'limb', 2.3], ['larm_l', 'lowerarm_l', 3, 'limb', 1.8], ['uarm_r', 'upperarm_r', 1, 'limb', 2.3], ['larm_r', 'lowerarm_r', 5, 'limb', 1.8],
    ['thigh_l', 'thigh_l', 0, 'limb', 8], ['calf_l', 'calf_l', 7, 'limb', 4.6], ['thigh_r', 'thigh_r', 0, 'limb', 8], ['calf_r', 'calf_r', 9, 'limb', 4.6]
  ];
  var RLIMB = { upperarm: [0.052, 0, 'lowerarm'], lowerarm: [0.043, 0.09, 'hand'], thigh: [0.078, 0, 'calf'], calf: [0.056, 0.06, 'foot'] };      // radius, extra length (hand, heel), the bone at its far end
  var RAG = { tpl: new Map(), active: [], frozen: [], group: 10, made: 0 };
  var D2R = Math.PI / 180;
  function jv(v) { v1.Set(v.x, v.y, v.z); return v1; }
  function ragTemplate(u) {
    var mesh = u.inner && u.inner.getObjectByName('BODY'); if (!mesh || !mesh.skeleton) return null;
    var key = mesh.skeleton.boneInverses, t = RAG.tpl.get(key); if (t !== undefined) return t;
    t = null;
    try { t = makeTemplate(key); } catch (e) { console.warn('[phys] ragdoll template failed:', e && e.message || e); t = null; }
    RAG.tpl.set(key, t); return t;
  }
  function makeTemplate(key) {
    var src = null, MS = G.MODELS || [], k;
    for (k = 0; k < MS.length; k++) { var sm = MS[k].kind === 'q' && MS[k].scene.getObjectByName('BODY'); if (sm && sm.skeleton && sm.skeleton.boneInverses === key) src = sm.skeleton; }
    if (!src) return null;
    var bones = src.bones, idx = {}, bw = [];
    for (k = 0; k < bones.length; k++) idx[bones[k].name] = k;
    // rest pose in the space of the armature (Y up, the figure faces +Z): position and rotation of every bone
    function world(i) { if (bw[i]) return bw[i]; var b = bones[i], pi = b.parent && b.parent.isBone ? idx[b.parent.name] : -1, w = { p: b.position.clone(), q: b.quaternion.clone(), par: pi };
      if (pi >= 0) { var pw = world(pi); w.p.applyQuaternion(pw.q).add(pw.p); w.q.premultiply(pw.q); } bw[i] = w; return w; }
    for (k = 0; k < bones.length; k++) world(k);
    var T = { parts: [], settings: null, pool: [], bindQ: bones.map(function (b) { return b.quaternion.clone(); }), bindP: bones.map(function (b) { return b.position.clone(); }), reset: [], n: bones.length };
    var skel = new J.Skeleton(), set = new J.RagdollSettings(), X = new T3.Vector3(1, 0, 0), Z = new T3.Vector3(0, 0, 1);
    for (k = 0; k < RDEF.length; k++) {
      var d = RDEF[k], bi = idx[d[1]]; if (bi == null) return null;
      var W = bw[bi], part = { name: d[0], bi: bi, pp: d[2], off: new T3.Vector3(), pre: new T3.Quaternion(), link: new T3.Vector3(), mass: d[4], r: 0.1 }, len;
      if (d[3] === 'limb') {
        var def = RLIMB[d[1].replace(/_[lr]$/, '')], end = idx[def[2] + d[1].slice(-2)]; len = bones[end].position.length() + def[1];
        part.r = def[0]; part.off.set(0, len / 2, 0);
      } else if (d[3] === 'ball') { part.r = 0.105; part.off.set(0, 0.095, 0.012); }
      else if (d[0] === 'pelvis') { part.r = 0.1; part.off.set(0, 0.085, 0); }
      else { part.r = 0.1; part.off.set(0, 0.165, 0.01); }
      // chain of bones between the parent part's bone and this one: their rest rotations, and where this bone starts in the parent bone's frame
      if (part.pp >= 0) {
        var pb = T.parts[part.pp].bi, PW = bw[pb], chain = [], c = bw[bi].par;
        while (c !== pb && c >= 0) { chain.unshift(c); c = bw[c].par; }
        if (c !== pb) return null;
        for (var ci = 0; ci < chain.length; ci++) { part.pre.multiply(bones[chain[ci]].quaternion); if (T.reset.indexOf(chain[ci]) < 0) T.reset.push(chain[ci]); }
        part.link.copy(W.p).sub(PW.p).applyQuaternion(PW.q.clone().invert());
      }
      part.preInv = part.pre.clone().invert();
      T.parts.push(part);
      var name = new J.JPHString(d[0], d[0].length); skel.AddJoint(name, part.pp); J.destroy(name);
    }
    set.mSkeleton = skel; set.mParts.resize(RDEF.length);
    var C = CFG.rag;
    for (k = 0; k < RDEF.length; k++) {
      part = T.parts[k]; W = bw[part.bi]; var jp = set.mParts.at(k), pos = part.off.clone().applyQuaternion(W.q).add(W.p), dir = new T3.Vector3(0, 1, 0).applyQuaternion(W.q), nm = RDEF[k][0];
      jp.SetShape(part.shape = shapeOf(RDEF[k], part, bones, idx));
      r1.Set(pos.x, pos.y, pos.z); jp.mPosition = r1; q1.Set(W.q.x, W.q.y, W.q.z, W.q.w); jp.mRotation = q1;
      jp.mMotionType = J.EMotionType_Dynamic; jp.mObjectLayer = L_RAG;
      jp.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia; jp.mMassPropertiesOverride.mMass = part.mass;
      jp.mLinearDamping = C.linDamp; jp.mAngularDamping = C.angDamp; jp.mFriction = C.friction; jp.mRestitution = 0.05; jp.mMaxLinearVelocity = 40; jp.mMaxAngularVelocity = 25;
      jp.mMotionQuality = J.EMotionQuality_LinearCast;
      if (part.pp < 0) continue;
      var cst;
      if (/^(larm|calf)/.test(nm)) {      // elbow and knee: a hinge with one-sided limits
        var knee = nm[0] === 'c', axis = knee ? X.clone() : dir.clone().cross(Z).normalize(), nrm = dir.clone().sub(axis.clone().multiplyScalar(dir.dot(axis))).normalize();
        cst = new J.HingeConstraintSettings(); r1.Set(W.p.x, W.p.y, W.p.z); cst.mPoint1 = r1; cst.mPoint2 = r1;
        cst.mHingeAxis1 = jv(axis); cst.mHingeAxis2 = jv(axis); cst.mNormalAxis1 = jv(nrm); cst.mNormalAxis2 = jv(nrm);
        cst.mLimitsMin = -4 * D2R; cst.mLimitsMax = (knee ? 138 : 140) * D2R; cst.mMaxFrictionTorque = knee ? 2.5 : 1.2;
      } else {
        var tw = dir.clone(), tw1 = tw.clone(), lim;
        if (nm === 'chest') lim = [20, 22, 32, 6];                 // twist, side (around the normal axis), forward and back (around the plane axis), friction torque
        else if (nm === 'head') lim = [50, 30, 38, 2];
        else if (nm[0] === 'u') lim = [50, 80, 80, 1.5];
        else { lim = [22, 32, 55, 4]; tw1.applyAxisAngle(X, -30 * D2R); }      // hip: the neutral direction is 30 degrees forward, so the leg swings 85 forward and 25 back
        var plane = /^(uarm)/.test(nm) ? Z.clone().sub(tw.clone().multiplyScalar(Z.dot(tw))).normalize() : X.clone();
        cst = new J.SwingTwistConstraintSettings(); r1.Set(W.p.x, W.p.y, W.p.z); cst.mPosition1 = r1; cst.mPosition2 = r1;
        cst.mTwistAxis1 = jv(tw1); cst.mTwistAxis2 = jv(tw); cst.mPlaneAxis1 = jv(plane); cst.mPlaneAxis2 = jv(plane);
        cst.mTwistMinAngle = -lim[0] * D2R; cst.mTwistMaxAngle = lim[0] * D2R; cst.mNormalHalfConeAngle = lim[1] * D2R; cst.mPlaneHalfConeAngle = lim[2] * D2R; cst.mMaxFrictionTorque = lim[3];
      }
      jp.mToParent = cst;
    }
    set.Stabilize(); set.DisableParentChildCollisions(); set.CalculateBodyIndexToConstraintIndex();
    T.settings = set; T.keep = set.CreateRagdoll(1, 0, sys);      // never added to the world: it keeps the settings alive
    return T;
  }
  function shapeOf(d, part, bones, idx) {
    if (d[3] === 'limb') { var def = RLIMB[d[1].replace(/_[lr]$/, '')], end = idx[def[2] + d[1].slice(-2)], len = bones[end].position.length() + def[1]; return new J.CapsuleShape(Math.max(0.02, len / 2 - def[0]), def[0]); }
    if (d[3] === 'ball') return new J.SphereShape(0.105);
    if (d[0] === 'pelvis') { v1.Set(0.155, 0.12, 0.1); return new J.BoxShape(v1, 0.04); }
    v1.Set(0.165, 0.175, 0.105); return new J.BoxShape(v1, 0.04);
  }
  function ragInstance(T) {
    for (var k = 0; k < T.pool.length; k++) if (!T.pool[k].busy) return T.pool[k];
    if (RAG.made >= CFG.maxRagdolls + 2) return null;
    var rd = T.settings.CreateRagdoll(RAG.group++, 0, sys); if (!rd || J.getPointer(rd) === 0) return null;
    var inst = { rd: rd, busy: false, bodies: [], u: [], T: T };
    for (k = 0; k < T.parts.length; k++) { var b = RC.lock.TryGetBody(rd.GetBodyID(k)); inst.bodies.push(b); }
    T.pool.push(inst); RAG.made++; return inst;
  }
  // rotation of everything above the pelvis bone (the model group and the nodes between), without scale -> out
  function ancQuat(pelvis, g, out) { out.set(0, 0, 0, 1); for (var o = pelvis.parent; o; o = o.parent) { out.premultiply(o.quaternion); if (o === g) break; } return out; }
  var RQ = [], RP = [];
  for (var _i = 0; _i < 12; _i++) { RQ.push(null); RP.push(null); }
  // the handler of the game: a person is thrown. Taken when a ragdoll can be made; decided for good at the next tick
  function onFling(n, vx, vy, vz) {
    if (dead || !CFG.maxRagdolls || !n || !n.g) return false;
    var rec = n.rag;
    if (rec && rec.st === 1) { ragPush(rec, vx * 40, vz * 40, -vy * 40); return true; }      // thrown again while already a ragdoll: push it
    if (rec && rec.st === 0) { rec.vx = vx; rec.vy = vy; rec.vz = vz; return true; }
    var u = n.g.userData; if (!u || u.kind !== 'q' || !u.inner || !n.g.visible || G.inside) return false;
    var P = G.player; if (Math.hypot(n.x - P.x, n.y - P.y) > CFG.rDyn - 4 || !inTerrain(n.x, n.y)) return false;
    if (rec && rec.st === 3) ragRelease(rec, false);
    if (RAG.active.length >= CFG.maxRagdolls) return false;
    var T = ragTemplate(u); if (!T) return false;
    rec = { st: 0, n: n, T: T, vx: vx, vy: vy, vz: vz, inst: null, t: 0, slow: 0, bones: null, pelvis: null, save: null, snapQ: null, snapP: null, k: 0, yaw: 0, hit: false };
    n.rag = rec; n.vx = n.vy = n.vz = 0; n.zoff = Math.max(n.zoff || 0, 0.02);      // "in the air" for the game: no loot, no getting up, not run over again
    RAG.active.push(rec); return true;
  }
  function ragStart(rec) {
    var n = rec.n, g = n.g, u = g.userData, T = rec.T, mesh = u.inner.getObjectByName('BODY'), inst = mesh && mesh.skeleton.bones.length === T.n ? ragInstance(T) : null;
    if (!inst) return false;
    var bones = mesh.skeleton.bones, k, part, pelvis = bones[T.parts[0].bi];
    g.rotation.x = 0; g.rotation.z = 0;
    // the bones between the parts go to their rest rotation, so that the figure and the bodies agree from the first frame
    for (k = 0; k < T.reset.length; k++) { var rb = bones[T.reset[k]]; rb.quaternion.copy(T.bindQ[T.reset[k]]); rb.position.copy(T.bindP[T.reset[k]]); }
    g.updateMatrixWorld(true);
    ancQuat(pelvis, g, Q1);
    // forward kinematics without the model's scale, starting from where the pelvis is drawn
    for (k = 0; k < T.parts.length; k++) {
      part = T.parts[k]; var q = RQ[k] || (RQ[k] = new T3.Quaternion()), p = RP[k] || (RP[k] = new T3.Vector3()), bone = bones[part.bi];
      if (part.pp < 0) { q.copy(Q1).multiply(bone.quaternion); bone.getWorldPosition(p); }
      else { q.copy(RQ[part.pp]).multiply(part.pre).multiply(bone.quaternion); p.copy(part.link).applyQuaternion(RQ[part.pp]).add(RP[part.pp]); }
      q.normalize();
    }
    // lift the whole figure if a part starts under the ground
    var up = 0; for (k = 0; k < T.parts.length; k++) { part = T.parts[k]; P1.copy(part.off).applyQuaternion(RQ[k]).add(RP[k]); var low = floorH(P1.x, -P1.z) + part.r + 0.02 - P1.y; if (low > up) up = low; }
    up = Math.min(up, 0.6);
    // throw: the game's velocity for the whole body, plus a tumble around the hips
    var vx = rec.vx * 0.75, vy = Math.min(rec.vz * 0.75, 4), vz = -rec.vy * 0.75, sp = Math.hypot(vx, vz), wx = 0, wz = 0, C = CFG.rag;
    if (sp > 0.5) { var w = Math.min(6, sp * C.spin + 1); wx = vz / sp * w; wz = -vx / sp * w; }      // top goes with the throw
    var com = RP[0];
    inst.busy = true; rec.inst = inst;
    for (k = 0; k < T.parts.length; k++) {
      part = T.parts[k]; var b = inst.bodies[k], id = b.GetID(); P1.copy(part.off).applyQuaternion(RQ[k]).add(RP[k]);
      r1.Set(P1.x, P1.y + up, P1.z); q1.Set(RQ[k].x, RQ[k].y, RQ[k].z, RQ[k].w);
      BI.SetPositionAndRotation(id, r1, q1, J.EActivation_DontActivate);
      var rx = P1.x - com.x, ry = P1.y - com.y, rz = P1.z - com.z;
      v1.Set(vx + (-wz * ry), vy + (wz * rx - wx * rz), vz + (wx * ry)); v2.Set(wx, 0, wz);
      BI.SetLinearAndAngularVelocity(id, v1, v2);
      if (!inst.u[k]) inst.u[k] = reg({ what: 'ragdoll', ref: null, part: k });
      REG[inst.u[k]].ref = rec; BI.SetUserData(id, inst.u[k]);
    }
    inst.rd.ResetWarmStart(); inst.rd.AddToPhysicsSystem(J.EActivation_Activate);
    rec.bones = bones; rec.pelvis = pelvis; rec.st = 1; rec.t = 0; rec.slow = 0;
    rec.save = []; for (k = 0; k < bones.length; k++) rec.save.push(bones[k].quaternion.clone(), bones[k].position.clone());
    return true;
  }
  // impulse on every part of an active ragdoll (three.js space, N s for the whole body)
  function ragPush(rec, ix, iy, iz) { if (rec.st !== 1) return; var T = rec.T, tot = 74; for (var k = 0; k < T.parts.length; k++) { var f = T.parts[k].mass / tot; v1.Set(ix * f, iy * f, iz * f); BI.AddImpulse(rec.inst.bodies[k].GetID(), v1); } rec.slow = 0; }
  // bodies -> bones
  function ragDrive(rec) {
    var n = rec.n, g = n.g, T = rec.T, bones = rec.bones, inst = rec.inst, k, part, b, q;
    b = inst.bodies[0]; q = b.GetRotation(); Q2.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
    var p = b.GetPosition(); P2.set(p.GetX(), p.GetY(), p.GetZ()); P1.copy(T.parts[0].off).applyQuaternion(Q2); P2.sub(P1);      // where the pelvis bone starts
    if (!(P2.y > -1e4 && P2.y < 1e4)) return false;
    n.x = G.clamp ? G.clamp(P2.x, G.XMIN, G.XMAX) : P2.x; n.y = G.clamp ? G.clamp(-P2.z, G.YMIN, G.YMAX) : -P2.z;
    var gh = G.H(n.x, n.y);
    if (P2.y < gh - 1.2) { ST.fell++; return false; }
    g.position.set(n.x, floorH(n.x, n.y) + (window.STREETS && window.STREETS.built ? 0 : 0.06), -n.y);
    for (k = 0; k < T.reset.length; k++) { var rb = bones[T.reset[k]]; rb.quaternion.copy(T.bindQ[T.reset[k]]); rb.position.copy(T.bindP[T.reset[k]]); }
    var par = rec.pelvis.parent; par.updateWorldMatrix(true, false);
    rec.pelvis.position.copy(P2); par.worldToLocal(rec.pelvis.position);
    ancQuat(rec.pelvis, g, Q1); rec.pelvis.quaternion.copy(Q1).invert().multiply(Q2);
    RQ[0].copy(Q2);
    for (k = 1; k < T.parts.length; k++) {
      part = T.parts[k]; q = inst.bodies[k].GetRotation(); RQ[k].set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
      bones[part.bi].quaternion.copy(part.preInv).multiply(Q3.copy(RQ[part.pp]).invert()).multiply(RQ[k]);
    }
    rec.top = P2.y - gh;
    return true;
  }
  function ragSpeed(rec) { var m = 0, bs = rec.inst.bodies; for (var k = 0; k < bs.length; k += 2) { var v = bs[k].GetLinearVelocity(), s = Math.abs(v.GetX()) + Math.abs(v.GetY()) + Math.abs(v.GetZ()); if (s > m) m = s; } return m; }
  function ragBodiesOff(rec) { var inst = rec.inst; if (!inst) return; inst.rd.RemoveFromPhysicsSystem(); for (var k = 0; k < inst.u.length; k++) if (inst.u[k]) REG[inst.u[k]].ref = null; inst.busy = false; rec.inst = null; }
  // the simulation of this ragdoll ends. Dead: the pose stays. Stunned: blend to the game's animation, then hand back
  function ragEnd(rec) {
    var n = rec.n, k;
    if (rec.st === 1) {
      if (n.state === 'stun' && n.g.visible) {
        // the game plays its lying-down clip under the ragdoll: turn the model so that clip lies the way the ragdoll lies
        ragAlign(rec);
        ragDrive(rec);
        rec.snapQ = []; rec.snapP = rec.pelvis.position.clone(); for (k = 0; k < rec.bones.length; k++) rec.snapQ.push(rec.bones[k].quaternion.clone());
        ragBodiesOff(rec); rec.st = 2; rec.k = 0; return;
      }
      ragBodiesOff(rec);
    }
    if (n.state === 'dead' && n.g.visible && rec.st !== 0) {
      rec.st = 3; n.zoff = 0; n.fall = 1; RAG.frozen.push(rec);
      if (G.bloodPool) G.bloodPool(n.x, n.y);
      var a = RAG.active.indexOf(rec); if (a >= 0) RAG.active.splice(a, 1);
      return;
    }
    ragRelease(rec, true);
  }
  // give the person back to the game completely
  function ragRelease(rec, restore) {
    var n = rec.n, k;
    if (rec.inst) ragBodiesOff(rec);
    if (restore && rec.save && rec.bones) for (k = 0; k < rec.bones.length; k++) { rec.bones[k].quaternion.copy(rec.save[k * 2]); rec.bones[k].position.copy(rec.save[k * 2 + 1]); }
    k = RAG.active.indexOf(rec); if (k >= 0) RAG.active.splice(k, 1);
    k = RAG.frozen.indexOf(rec); if (k >= 0) RAG.frozen.splice(k, 1);
    if (n.rag === rec) { n.rag = null; n.zoff = 0; n.vx = n.vy = n.vz = 0; }
    rec.st = 4;
  }
  function ragAlign(rec) {
    var n = rec.n, g = n.g, T = rec.T, bones = rec.bones, head = bones[T.parts[2].bi], pelvis = rec.pelvis;
    // direction pelvis -> head of the animation pose (the mixer wrote it this frame), in the model group's frame
    g.updateMatrixWorld(true); pelvis.getWorldPosition(P1); head.getWorldPosition(P2); P2.sub(P1);
    var ax = P2.x, az = P2.z; if (Math.hypot(ax, az) < 0.25) return;
    var b0 = rec.inst.bodies[0].GetPosition(), x0 = b0.GetX(), z0 = b0.GetZ(), b2 = rec.inst.bodies[2].GetPosition(), rx = b2.GetX() - x0, rz = b2.GetZ() - z0;
    if (Math.hypot(rx, rz) < 0.25) return;
    // rotate the group about the vertical so that (ax, az) points along (rx, rz)
    var d = Math.atan2(ax, az) - Math.atan2(rx, rz); g.rotation.y -= d; n.heading = g.rotation.y;
  }
  function updateRagdolls(dt) {
    var P = G.player, k, rec, n;
    for (k = RAG.active.length - 1; k >= 0; k--) {
      rec = RAG.active[k]; n = rec.n; rec.t += dt;
      if (rec.st === 0) {      // decided now that the game has set the state: only the dead and the stunned become ragdolls
        var ok = (n.state === 'dead' || n.state === 'stun') && n.g.visible && streamReady();
        if (ok) ok = ragStart(rec);
        if (!ok) { var vx = rec.vx, vy = rec.vy, vz = rec.vz; ragRelease(rec, false); n.vx = vx; n.vy = vy; n.vz = vz; n.zoff = Math.max(n.zoff || 0, 0.02); }      // the game's own arc
        continue;
      }
      if (rec.st === 1) {
        if (!ragDrive(rec) || !n.g.visible || (n.state !== 'dead' && n.state !== 'stun')) { ragEnd(rec); continue; }
        n.zoff = 0.02; if (n.state === 'dead') n.fall = 1; else if (n.timer < 0.9) n.timer = 0.9;
        var sp = ragSpeed(rec); rec.slow = sp < CFG.rag.restSpeed ? rec.slow + dt : 0;
        var far = Math.hypot(n.x - P.x, n.y - P.y) > CFG.rDyn + 4 || !inTerrain(n.x, n.y);
        if (rec.slow > CFG.rag.restTime || !rec.inst.rd.IsActive() || rec.t > CFG.rag.life || far) ragEnd(rec);
        continue;
      }
      if (rec.st === 2) {      // blend from the ragdoll pose to the animation the game is playing
        if (n.state !== 'stun' || !n.g.visible) { ragRelease(rec, false); continue; }
        rec.k += dt / CFG.rag.blend; var e = rec.k >= 1 ? 1 : rec.k * rec.k * (3 - 2 * rec.k), bones = rec.bones;
        if (n.timer < 0.25) n.timer = 0.25;
        if (e < 1) { for (var i = 0; i < bones.length; i++) { Q1.copy(bones[i].quaternion); bones[i].quaternion.copy(rec.snapQ[i]).slerp(Q1, e); } P1.copy(rec.pelvis.position); rec.pelvis.position.copy(rec.snapP).lerp(P1, e); }
        else ragRelease(rec, false);
      }
    }
    for (k = RAG.frozen.length - 1; k >= 0; k--) { rec = RAG.frozen[k]; n = rec.n; if (n.state !== 'dead' || !n.g.visible || n.rag !== rec) ragRelease(rec, true); }
  }
  function dropRagdolls() { for (var k = RAG.active.length - 1; k >= 0; k--) { var rec = RAG.active[k]; if (rec.st === 0) { var n = rec.n; ragRelease(rec, false); n.vx = rec.vx; n.vy = rec.vy; n.vz = rec.vz; n.zoff = 0.02; } else ragEnd(rec); } }

  // ---------- forces from the rest of the game ----------
  // radial impulse. power: impulse in N s on a body at the centre, falling to zero at r; no body gains more than CFG.maxDv.
  // Wakes loose objects and knocks props over. Returns the number of bodies pushed
  function impulse(x, y, z, r, power) {
    if (!PHYS.ready || dead || !(r > 0) || !(power > 0) || G.inside) return 0;
    var n = 0, k, th, OC = G.OC, seen = [], i, j;
    // loose objects and props standing in reach
    for (i = Math.floor((x - r) / OC); i <= Math.floor((x + r) / OC); i++) for (j = Math.floor((y - r) / OC); j <= Math.floor((y + r) / OC); j++) {
      var L = G.OBST.get(okey(i, j)); if (L) for (k = 0; k < L.length; k++) { var o = L[k]; if (o.dead || (!o.loose && !o.prop) || seen.indexOf(o) >= 0) continue; var d = Math.hypot(o.cx - x, o.cy - y); if (d > r) continue; seen.push(o);
        th = o.loose ? looseThing(o.loose) : propThing(o); if (!th) continue; var f = power * (1 - d / r) / th.mass; if (f < (o.loose ? 1.2 : 2.5)) continue; if (wakeThing(th)) noteAway(th); }
      var a = LG.get(okey(i, j)); if (a) for (k = a.length - 1; k >= 0; k--) { var e = a[k]; if (Math.hypot(e.x - x, e.y - y) > r) continue; th = looseThing(e); if (th && th.state !== 1 && power * (1 - Math.hypot(e.x - x, e.y - y) / r) / th.mass > 1.2 && wakeThing(th)) noteAway(th); }
    }
    for (k = 0; k < LIVE.length; k++) { th = LIVE[k]; var c = th.pose; P1.set((th.lo.x + th.hi.x) / 2, (th.lo.y + th.hi.y) / 2, (th.lo.z + th.hi.z) / 2).applyQuaternion(c.q).add(c.p); if (blast(th.body, th.mass, P1.x, P1.y, P1.z, x, y, z, r, power)) { th.slow = 0; n++; } }
    for (k = 0; k < DEB.length; k++) { var db = DEB[k], dp = db.body.GetPosition(); if (blast(db.body, db.mass, dp.GetX(), dp.GetY(), dp.GetZ(), x, y, z, r, power)) n++; }
    for (k = 0; k < RAG.active.length; k++) { var rec = RAG.active[k]; if (rec.st !== 1) continue; var hit = false; for (i = 0; i < rec.inst.bodies.length; i++) { var rb = rec.inst.bodies[i], rp = rb.GetPosition(); if (blast(rb, 74, rp.GetX(), rp.GetY(), rp.GetZ(), x, y, z, r, power * rec.T.parts[i].mass / 74 * 74)) hit = true; } if (hit) { rec.slow = 0; n++; } }
    return n;
  }
  function blast(b, mass, bx, by, bz, x, y, z, r, power) {
    var dx = bx - x, dy = by - z, dz = bz + y, d = Math.hypot(dx, dy, dz); if (d > r) return false;
    var f = power * (1 - d / r), dv = Math.min(CFG.maxDv, f / mass); if (dv < 0.05) return false;
    if (d < 0.05) { dx = 0; dy = 1; dz = 0; d = 1; }
    dx /= d; dy = dy / d + 0.45; dz /= d; var l = Math.hypot(dx, dy, dz), id = b.GetID(), m = dv * (mass === 74 ? 1 : 1);
    BI.ActivateBody(id); v1.Set(dx / l * m, dy / l * m, dz / l * m); BI.AddLinearVelocity(id, v1);
    v1.Set((Math.random() - 0.5) * dv * 0.6, (Math.random() - 0.5) * dv * 0.6, (Math.random() - 0.5) * dv * 0.6); v2.Set(0, 0, 0); BI.AddLinearAndAngularVelocity(id, v2, v1);
    return true;
  }
  // ray cast in game coordinates (z is the height). Returns { x, y, z, nx, ny, nz, dist, what, ref } or null.
  // what: 'terrain' 'building' 'obstacle' 'prop' 'loose' 'debris' 'ragdoll' 'car' 'person'
  var HIT = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 1, dist: 0, what: '', ref: null, body: null, part: 0 };
  function raycast(x, y, z, dx, dy, dz, maxDist) {
    if (!PHYS.ready || dead) return null;
    var l = Math.hypot(dx, dy, dz) || 1, D = maxDist || 100; dx /= l; dy /= l; dz /= l;
    RC.ray.mOrigin.Set(x, z, -y); RC.ray.mDirection.Set(dx * D, dz * D, -dy * D); RC.col.Reset();
    sys.GetNarrowPhaseQuery().CastRay(RC.ray, RC.set, RC.col, RC.bp, RC.ol, RC.bf, RC.sf);
    if (!RC.col.HadHit()) return null;
    var h = RC.col.mHit, fr = h.mFraction, b = RC.lock.TryGetBody(h.mBodyID); if (!b || J.getPointer(b) === 0) return null;
    var hx = x + dx * D * fr, hy = y + dy * D * fr, hz = z + dz * D * fr;
    r1.Set(hx, hz, -hy); var nn = b.GetWorldSpaceSurfaceNormal(h.mSubShapeID2, r1), rec = REG[b.GetUserData()];
    HIT.x = hx; HIT.y = hy; HIT.z = hz; HIT.nx = nn.GetX(); HIT.ny = -nn.GetZ(); HIT.nz = nn.GetY(); HIT.dist = D * fr; HIT.what = rec ? rec.what : 'unknown'; HIT.ref = rec ? rec.ref : null; HIT.body = b; HIT.part = rec && rec.part || 0;
    return HIT;
  }
  // a bullet: what lies on its way gets a push (a light loose object wakes up first)
  function onShot(s) {
    if (dead || !s || G.inside || !TER.body) return;
    var P = G.player; if (Math.hypot(s.x - P.x, s.y - P.y) > CFG.rDyn) return;
    var ex = s.ex - s.x, ey = s.ey - s.y, ez = s.ez - s.z, len = Math.hypot(ex, ey, ez); if (len < 0.3) return;
    var h = raycast(s.x, s.y, s.z, ex, ey, ez, len + 0.4); if (!h) return;
    var dx = ex / len, dy = ey / len, dz = ez / len, th = null, J0 = CFG.shot;
    if (h.what === 'obstacle' && h.ref && h.ref.loose) { var cls = CFG.classes[h.ref.loose.cls]; if (cls && cls.light) { th = wakeThing(looseThing(h.ref.loose)); if (th) noteAway(th); } }
    else if (h.what === 'loose' || h.what === 'prop') th = h.ref;
    if (th && th.state === 1) { BI.ActivateBody(th.body.GetID()); kickAt(th, dx * J0, dz * J0 + J0 * 0.15, -dy * J0, h.x, h.z, -h.y); return; }
    if (h.what === 'debris' && h.ref && h.ref.body) { v1.Set(dx * J0, dz * J0, -dy * J0); r1.Set(h.x, h.z, -h.y); BI.AddImpulse(h.ref.body.GetID(), v1, r1); return; }
    if (h.what === 'ragdoll' && h.ref && h.ref.st === 1) { var R0 = CFG.shotRag; v1.Set(dx * R0, dz * R0, -dy * R0); r1.Set(h.x, h.z, -h.y); BI.AddImpulse(h.body.GetID(), v1, r1); h.ref.slow = 0; }
  }
  // a punch or a kick: light loose objects in front of the player fly
  function onMelee(x, y, fx, fy, range, dmg, knock) {
    if (dead || G.inside || !TER.body) return;
    var OC = G.OC, done = 0, i, j, k, r = (range || 1.7) + 0.3;
    for (i = Math.floor((x - r) / OC); i <= Math.floor((x + r) / OC) && !done; i++) for (j = Math.floor((y - r) / OC); j <= Math.floor((y + r) / OC) && !done; j++) {
      var L = G.OBST.get(okey(i, j)); if (!L) continue;
      for (k = 0; k < L.length; k++) { var o = L[k]; if (o.dead || !o.loose) continue; var cls = CFG.classes[o.loose.cls]; if (!cls || !cls.light) continue;
        var dx = o.cx - x, dy = o.cy - y, d = Math.hypot(dx, dy); if (d > r + Math.max(o.hl, o.hw) || (dx * fx + dy * fy) / (d || 1) < 0.2) continue;
        var th = wakeThing(looseThing(o.loose)); if (!th) continue; noteAway(th);
        var Jm = Math.min(110, 20 + (dmg || 10) * 0.9 + (knock || 0) * 16); kickAt(th, fx * Jm, Jm * 0.3, -fy * Jm, th.pose.p.x, th.pose.p.y + (th.hi.y - th.lo.y) * 0.6, th.pose.p.z); done = 1; break; }
    }
    // things that already lie around, and ragdolls on the ground
    for (k = 0; k < LIVE.length && !done; k++) { var t2 = LIVE[k], qx = t2.pose.p.x - x, qy = -t2.pose.p.z - y, qd = Math.hypot(qx, qy); if (qd < r + 0.5 && (qx * fx + qy * fy) / (qd || 1) > 0.2 && t2.mass < 70) { var J2 = Math.min(110, 20 + (dmg || 10) * 0.9 + (knock || 0) * 16); BI.ActivateBody(t2.body.GetID()); kickAt(t2, fx * J2, J2 * 0.25, -fy * J2, t2.pose.p.x, t2.pose.p.y + 0.2, t2.pose.p.z); done = 1; } }
  }
  // the game's 'explosion' event. Its power is a factor (1: a hand grenade, 1.4: a car); values above 20 are taken as N s.
  // The blast reaches a bit further for loose things than the game's damage radius, and is centred a little above the ground
  function onExplosion(e) {
    if (!e || !(e.x === e.x) || !(e.y === e.y)) return 0;
    var pw = e.power == null ? 1 : +e.power || 0, ns = pw > 20 ? pw : pw * CFG.blastNs, r = (e.r || 6) * CFG.blastReach;
    var z = e.z == null ? G.H(e.x, e.y) + 0.3 : Math.max(e.z, G.H(e.x, e.y) + 0.2);
    return impulse(e.x, e.y, z, r, Math.min(ns, CFG.blastMaxNs));
  }
  // a crash: what stands right next to the impact is shaken loose
  function onCarHit(c, imp, other, nx, ny) {
    if (dead || !c || imp < 6 || G.inside) return;
    var sg = Math.sign(c.v) || 1, fx = c.x + Math.cos(c.heading) * c.L / 2 * sg, fy = c.y + Math.sin(c.heading) * c.L / 2 * sg;
    impulse(fx, fy, G.H(fx, fy) + 0.4, 3.2, Math.min(400, imp * 22));
  }

  // ---------- the frame ----------
  var acc = 0, kinT = 0, looseT = 0, idleT = 0, wasInside = false;
  function tick(dt) {
    if (!PHYS.ready || dead) return;
    var t0 = performance.now(), P = G.player;
    if (G.inside || P.x > 3900) { if (!wasInside) { wasInside = true; clearWorld(); } return; }
    wasInside = false;
    stream(dt, P.x, P.y);
    kinT -= dt; if (kinT <= 0) { kinT = 0.3; kinRefresh(P.x, P.y); }
    looseT -= dt; if (looseT <= 0) { looseT = 0.05; looseTouch(); }
    ST.streamMs = performance.now() - t0;
    var h = 1 / CFG.hz, busy = LIVE.length + DEB.length + RAG.active.length > 0;
    if (busy) {
      acc += dt; var n = Math.min(CFG.maxSteps, Math.floor(acc / h + 1e-6)); acc -= n * h; if (acc > h) acc = h;      // time that does not fit in the cap is dropped
      if (n > 0) { kinMove(n * h); jolt.Step(n * h, n); ST.steps += n; }
      idleT = 0;
    } else { acc = 0; KIN.stale = true; }
    if (LIVE.length || FALLEN.length || AWAY.length) updateThings(dt);
    if (DEB.length) updateDebris(dt);
    if (RAG.active.length || RAG.frozen.length) updateRagdolls(dt);
    var ms = performance.now() - t0; ST.ms = ms; ST.avg += (ms - ST.avg) * 0.05; if (ms > ST.max) ST.max = ms;
  }
  // nothing is simulated any more (the player went indoors or far away): everything dynamic stays where it is, the world unloads
  function clearWorld() {
    dropRagdolls();
    for (var k = LIVE.length - 1; k >= 0; k--) freezeThing(LIVE[k]);
    while (DEB.length) debrisRemove(DEB[0]);
    dropKinematics(); dropStatics(); acc = 0;
  }
  function stats() {
    var awake = 0, k; for (k = 0; k < LIVE.length; k++) if (LIVE[k].body.IsActive()) awake++;
    return { ready: PHYS.ready, bodies: sys.GetNumBodies(), dynamic: LIVE.length + DEB.length, awake: awake, statics: ST.statics, kinematic: KIN.cars.size + KIN.chars.filter(function (s) { return s.on; }).length,
      debris: DEB.length, ragdolls: RAG.active.length, frozenRagdolls: RAG.frozen.length, things: THINGS.length, fallen: FALLEN.length, away: AWAY.length,
      stepMs: +ST.ms.toFixed(3), stepMsAvg: +ST.avg.toFixed(3), stepMsMax: +ST.max.toFixed(3), streamMs: +ST.streamMs.toFixed(3), steps: ST.steps, fellThrough: ST.fell,
      streaming: OB.queue.length + BL.queue.length, tier: ENG.tier, heapMB: +(J.HEAPU8.length / 1048576).toFixed(0) };
  }
  // the module failed while running: leave the game as it would be without it
  function fail(e) {
    if (dead) return; dead = true; PHYS.ready = false;
    console.error('[phys] failed, switching off:', e);
    try { for (var k = RAG.active.length - 1; k >= 0; k--) { var rec = RAG.active[k], n = rec.n; n.rag = null; n.zoff = 0; } RAG.active.length = 0;
      for (k = RAG.frozen.length - 1; k >= 0; k--) RAG.frozen[k].n.rag = null; RAG.frozen.length = 0;
      for (k = 0; k < THINGS.length; k++) { var th = THINGS[k]; if (th.state === 1 && th.o) { th.o._live = false; if (th.kind === 'loose') th.o.dead = false; } if (th.kind === 'prop' && th.state !== 0) { restThing(th); th.o.dead = false; } }
      while (DEB.length) { var d = DEB.pop(); d.alive = false; if (d.obj.parent) d.obj.parent.remove(d.obj); }
    } catch (_) {}
    delete ENG.h.knockProp; delete ENG.h.knockLoose; delete ENG.h.fling;
    PHYS.stats = function () { return NOSTATS; }; PHYS.debris = function () { return null; }; PHYS.impulse = function () { return 0; }; PHYS.raycast = function () { return null; };
    ENG.setStatus('phys', 'failed: ' + (e && e.message || e));
  }
  function guard(fn) { return function (a, b, c, d, e, f, g) { if (dead) return undefined; try { return fn(a, b, c, d, e, f, g); } catch (err) { fail(err); return undefined; } }; }

  async function boot(game) {
    G = game; T3 = G.THREE;
    var mod = await ENG.loadModule(ENG.base + 'jolt/jolt-physics.wasm.js');
    J = await mod.default();
    setup();
    if (G.CFG && G.CFG.fall) { CFG.fallMax = G.CFG.fall.max; CFG.fallRespawn = G.CFG.fall.respawn; }
    looseIndex();
    PHYS.stats = stats; PHYS.debris = guard(debris); PHYS.impulse = guard(impulse); PHYS.raycast = guard(raycast);
    PHYS.wake = guard(function (o) { var th = wakeThing(o && o.loose ? looseThing(o.loose) : o && o.prop ? propThing(o) : null); if (th) noteAway(th); return !!th; });      // wake the thing of an obstacle by hand (tests)
    PHYS._ = { J: J, LIVE: LIVE, DEB: DEB, RAG: RAG, THINGS: THINGS, FALLEN: FALLEN, AWAY: AWAY, KIN: KIN, TER: TER, OB: OB, BL: BL, ST: ST, REG: REG, looseThing: looseThing, propThing: propThing, ragTemplate: ragTemplate, clearWorld: clearWorld, streamReady: streamReady };
    ENG.h.knockProp = guard(onKnockProp); ENG.h.knockLoose = guard(onKnockLoose); ENG.h.fling = guard(onFling);
    ENG.on('tick', guard(tick));
    ENG.on('shot', guard(onShot)); ENG.on('melee', guard(onMelee)); ENG.on('carHit', guard(onCarHit));
    ENG.on('explosion', guard(onExplosion));
    ENG.on('terrainEdit', guard(function (e) {
      if (!TER.body) return;
      if (e && e.x1 != null) { var span = (TER.n - 1) * TER.cell, ax = Math.min(e.x0, e.x1), bx = Math.max(e.x0, e.x1), ay = Math.min(e.y0, e.y1), by = Math.max(e.y0, e.y1);
        if (bx < TER.x0 || ax > TER.x0 + span || by < TER.yt - span || ay > TER.yt) return; }      // outside the height field
      buildTerrain(TER.cx, TER.cy);
      for (var k = 0; k < LIVE.length; k++) BI.ActivateBody(LIVE[k].body.GetID());
      for (k = 0; k < DEB.length; k++) BI.ActivateBody(DEB[k].body.GetID());
    }));
    ENG.on('teleport', guard(function () { clearWorld(); }));
    ENG.on('inside', guard(function (v) { if (v) { wasInside = true; clearWorld(); } }));
    PHYS.ready = true;
  }
  // the library loads after the world is built and the first frames are out: the start of the game is not slowed down
  ENG.on('init', function (game) {
    var go = function () { ENG.start('phys', function () { return boot(game); }); };
    if (!ENG.enabled('phys')) { ENG.setStatus('phys', 'off'); return; }
    if (window.requestIdleCallback) window.requestIdleCallback(go, { timeout: 2500 }); else setTimeout(go, 400);
  });
})();
