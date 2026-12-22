// anim_ozz.js -> window.OZZANIM (module name 'anim'): skeletal animation of the high-quality characters with
// ozz-animation (https://github.com/guillaumeblanc/ozz-animation, MIT).
//
// What it does
//   - The animation library of the "q" characters is not loaded from models/q/ual1.glb (7.6 MB) any more but from
//     models/q/ual1.ozzpack: an ozz skeleton and one compressed ozz animation per clip, made offline by the ozz tools
//     (tools/ozz/build.sh, tools/ozz/convert.py).
//   - The ozz runtime runs in WebAssembly (lib/ozz/ozz_rt.wasm, glue code tools/ozz/ozz_glue.cc). Every character owns an
//     instance (its sampling contexts and local-transform buffers); skeleton and animations are shared.
//   - OzzMixer below stands in for THREE.AnimationMixer for these characters. It keeps the time, loop and cross-fade state
//     of its actions in JavaScript with the exact rules of three.js r128 (AnimationAction), asks ozz to sample and blend,
//     and writes position, quaternion and scale of every animated bone, as three's mixer does.
//   - People far from the camera, or behind it, are sampled less often (see OZZANIM.lod). Their clocks still run every frame.
//
// Hooks in the game (web/index.html): ENG.take('animClips', 'q') in loadModels and ENG.take('mixer', inner, M) in setModel.
// When this module is off (?off=anim), fails to load or is late, the game loads ual1.glb and uses three's mixer as before.
// Notes for the owner: docs/libs/ozz.md. QA: tools/qa/ozz_check.js, tools/qa/ozz_compare.js, tools/qa/ozz_perf.js.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  var PACK = 'models/q/ual1.ozzpack', RUNTIME = 'ozz/ozz_rt';
  var LOOP_ONCE = 2200, LOOP_REPEAT = 2201, LOOP_PINGPONG = 2202;      // THREE.LoopOnce, LoopRepeat, LoopPingPong
  var MAX_LAYERS = 4, FLOATS = 10;                                     // must match kMaxLayers and kFloatsPerJoint in ozz_glue.cc
  var fround = Math.fround;
  var RT = null;                // the Emscripten module of the ozz runtime
  var CAM = null;               // the game camera (for the distance of a character)
  var JOINTS = [];              // animated joints: { name, off } (off: float offset of the joint in an instance's output buffer)
  var NEXT_ID = 1;
  // an instance on the WebAssembly heap is freed when its mixer is garbage collected (a character that was removed or re-dressed)
  var REG = typeof FinalizationRegistry === 'function' ? new FinalizationRegistry(function (inst) { try { RT._ozz_destroy(inst); } catch (_) {} }) : null;

  var api = {
    ready: false,               // runtime and pack are loaded
    used: false,                // the game took its clips from the pack (false: the game runs on three's mixer)
    clips: [],                  // THREE.AnimationClip without tracks: { name, duration, ozz: index of the animation in the runtime }
    clipIndex: {},              // name -> clip
    joints: 0,                  // joints of the ozz skeleton
    info: null,                 // header of the pack (ozz version, conversion settings)
    bytes: { pack: 0 },
    loadMs: 0,
    // Update rate by distance: pairs of [distance in metres, seconds between two samples]. 0 = every frame.
    // Phones get shorter distances. A character behind the camera is sampled at most every `behind` seconds.
    lod: ENG.tier === 'low' ? [15, 0, 35, 1 / 24, 70, 1 / 15, 1e9, 1 / 10] : [25, 0, 50, 1 / 30, 90, 1 / 20, 1e9, 1 / 12],
    behind: 1 / 8,
    throttle: true,             // set false to sample everybody every frame
    // false: the bone quaternions are written directly, which is 8 times cheaper than quaternion.set(): that setter also
    // recomputes bone.rotation (Euler angles) for 65 bones. The game turns bones with rotateX/Y/Z, which work on the
    // quaternion and bring bone.rotation up to date themselves. Code that wants to READ or assign bone.rotation.x/y/z of
    // an animated bone right after the mixer update must set this to true (then it behaves exactly as three's mixer).
    syncEuler: false,
    stats: { updates: 0, samples: 0, skipped: 0, blends: 0, errors: 0 },
    // a mixer for a clone of a "q" model (also used by the QA scripts)
    makeMixer: function (root) { return new OzzMixer(root); },
    instances: function () { return RT ? RT._ozz_instance_count() : 0; },
    heapUsed: function () { return RT ? RT._ozz_heap_used() : 0; }
  };
  window.OZZANIM = ENG.register('anim', api);

  // ---------- action: the part of THREE.AnimationAction the game uses, with the same rules (three.js r128, AnimationAction.js) ----------
  function OzzAction(mixer, clip) {
    this._mixer = mixer; this._clip = clip; this._anim = clip.ozz; this._dur = clip.duration;
    this.loop = LOOP_REPEAT; this.repetitions = Infinity; this.clampWhenFinished = false;
    this.time = 0; this.timeScale = 1; this.weight = 1; this.enabled = true; this.paused = false;
    this._loopCount = -1; this._clipTime = 0; this._w = 0; this._listed = false; this._slot = -1;
    this._fade = false; this._f0 = 0; this._f1 = 0; this._w0 = 0; this._w1 = 0;
  }
  var A = OzzAction.prototype;
  A.play = function () { if (!this._listed) { this._listed = true; this._mixer._actions.push(this); } return this; };
  A.stop = function () { var m = this._mixer, i = m._actions.indexOf(this); if (i >= 0) m._actions.splice(i, 1); this._listed = false; m._release(this); return this.reset(); };
  A.reset = function () { this.paused = false; this.enabled = true; this.time = 0; this._loopCount = -1; this._fade = false; return this; };
  A.isRunning = function () { return this.enabled && !this.paused && this.timeScale !== 0 && this._listed; };
  A.isScheduled = function () { return this._listed; };
  A.setLoop = function (mode, repetitions) { this.loop = mode; this.repetitions = repetitions; return this; };
  A.setEffectiveWeight = function (w) { this.weight = w; this._w = this.enabled ? w : 0; this._fade = false; return this; };
  A.getEffectiveWeight = function () { return this._w; };
  A.setEffectiveTimeScale = function (ts) { this.timeScale = ts; return this; };
  A.getEffectiveTimeScale = function () { return this.paused ? 0 : this.timeScale; };
  A.fadeIn = function (d) { return this._schedule(d, 0, 1); };
  A.fadeOut = function (d) { return this._schedule(d, 1, 0); };
  A.crossFadeFrom = function (other, d) { other.fadeOut(d); return this.fadeIn(d); };      // time warping is not supported (the game does not use it)
  A.crossFadeTo = function (other, d) { return other.crossFadeFrom(this, d); };
  A.stopFading = function () { this._fade = false; return this; };
  A.getClip = function () { return this._clip; };
  A.getMixer = function () { return this._mixer; };
  A.getRoot = function () { return this._mixer._root; };
  // three keeps the fade in a two-key linear interpolant over Float32Arrays: same rounding here
  A._schedule = function (d, from, to) { var now = this._mixer.time; this._fade = true; this._f0 = fround(now); this._f1 = fround(now + d); this._w0 = from; this._w1 = to; return this; };
  A._updateWeight = function (time) {
    var w = 0;
    if (this.enabled) {
      w = this.weight;
      if (this._fade) {
        var f0 = this._f0, f1 = this._f1, v;
        if (time >= f1) v = this._w1; else if (time < f0) v = this._w0; else { var k = (time - f0) / (f1 - f0); v = fround(this._w0 * (1 - k) + this._w1 * k); }
        w *= v;
        if (time > f1) { this._fade = false; if (v === 0) this.enabled = false; }
      }
    }
    this._w = w; return w;
  };
  A._updateTime = function (dt) {
    var duration = this._dur, loop = this.loop, time = this.time + dt, loopCount = this._loopCount, pingPong = loop === LOOP_PINGPONG;
    if (dt === 0) { if (loopCount === -1) return time; return pingPong && (loopCount & 1) === 1 ? duration - time : time; }
    if (loop === LOOP_ONCE) {
      if (loopCount === -1) this._loopCount = 0;
      if (time >= duration) time = duration; else if (time < 0) time = 0; else { this.time = time; return time; }
      if (this.clampWhenFinished) this.paused = true; else this.enabled = false;
      this.time = time;
    } else {
      if (loopCount === -1 && dt >= 0) loopCount = 0;
      if (time >= duration || time < 0) {
        var loopDelta = Math.floor(time / duration); time -= duration * loopDelta; loopCount += Math.abs(loopDelta);
        if (this.repetitions - loopCount <= 0) { if (this.clampWhenFinished) this.paused = true; else this.enabled = false; time = dt > 0 ? duration : 0; this.time = time; }
        else { this._loopCount = loopCount; this.time = time; }
      } else { this._loopCount = loopCount; this.time = time; }
      if (pingPong && (loopCount & 1) === 1) return duration - time;
    }
    return time;
  };

  // ---------- mixer ----------
  function findBone(root, name) {      // same search order as THREE.PropertyBinding.findNode
    var kids = root.children;
    for (var i = 0; i < kids.length; i++) { var c = kids[i]; if (c.name === name) return c; var r = findBone(c, name); if (r) return r; }
    return null;
  }
  function OzzMixer(root, rt) {
    if (!api.ready) throw new Error('ozz runtime is not ready');
    var inst = RT._ozz_create(); if (!inst) throw new Error('ozz instance: out of memory');
    this._root = root; this.time = 0; this.timeScale = 1;
    this._inst = inst; this._par = RT._ozz_params(inst) >> 2; this._out = RT._ozz_output(inst) >> 2;
    this._actions = [];         // every action that was played, in play order
    this._cache = {};           // clip name -> action
    this._lay = [];             // actions with a weight in this update
    this._slots = [null, null, null, null];      // which action owns which sampling context of the instance
    this._bones = []; this._offs = [];
    for (var i = 0; i < JOINTS.length; i++) { var b = findBone(root, JOINTS[i].name); if (b) { this._bones.push(b); this._offs.push(JOINTS[i].off); } }
    // a body with its own bone lengths (js/people.js): the clips only turn its bones, and move one of them (the pelvis), scaled to the leg length
    this._rt = rt ? rt.scale : 0; this._mv = rt ? this._bones.findIndex(function (b) { return b.name === rt.bone; }) : -1;
    this._id = NEXT_ID++; this._acc = ((this._id * 0.618034) % 1) * 0.08; this._posed = false; this.every = 0;
    if (REG) REG.register(this, inst, this);
  }
  var M = OzzMixer.prototype;
  M.isOzz = true;
  M.clipAction = function (clip) {
    var name = typeof clip === 'string' ? clip : clip && clip.name, c = api.clipIndex[name]; if (!c) return null;
    return this._cache[name] || (this._cache[name] = new OzzAction(this, c));
  };
  M.existingAction = function (clip) { return this._cache[typeof clip === 'string' ? clip : clip && clip.name] || null; };
  M.stopAllAction = function () { for (var i = this._actions.length - 1; i >= 0; i--) this._actions[i].stop(); return this; };
  M.setTime = function (t) { this.time = 0; for (var i = 0; i < this._actions.length; i++) this._actions[i].time = 0; return this.update(t); };
  M.getRoot = function () { return this._root; };
  M.uncacheClip = M.uncacheRoot = M.uncacheAction = function () {};
  M.addEventListener = M.removeEventListener = function () {};      // 'loop' and 'finished' events are not sent (the game does not listen)
  M.dispose = function () { if (!this._inst) return; if (REG) REG.unregister(this); RT._ozz_destroy(this._inst); this._inst = 0; this._actions.length = 0; };
  M._release = function (a) { if (a._slot >= 0) { this._slots[a._slot] = null; a._slot = -1; } };
  // seconds between two samples for this character: by distance to the camera, longer behind it
  M._interval = function () {
    if (!api.throttle || !CAM) return 0;
    var o = this._root.parent || this._root, p = o.position, c = CAM.position, dx = p.x - c.x, dy = p.y - c.y, dz = p.z - c.z, d2 = dx * dx + dy * dy + dz * dz, L = api.lod, e = 0;
    for (var i = 0; i < L.length; i += 2) if (d2 < L[i] * L[i]) { e = L[i + 1]; break; }
    if (d2 > 64 && e < api.behind) { var m = CAM.matrixWorld.elements; if (dx * m[8] + dy * m[9] + dz * m[10] > 2) e = api.behind; }      // the camera looks down its -z axis
    return e;
  };
  M.update = function (dt) {
    if (!this._inst) return this;
    dt *= this.timeScale;
    var time = (this.time += dt), acts = this._actions, lay = this._lay, n = 0, sum = 0, i, k, a, w, o, S = api.stats;
    S.updates++;
    // 1. clocks and weights of all actions: every frame, exactly as THREE.AnimationAction._update
    for (i = 0; i < acts.length; i++) {
      a = acts[i]; w = 0;
      if (a.enabled) { a._clipTime = a._updateTime(a.paused ? 0 : dt * a.timeScale); w = a._updateWeight(time); } else a._w = 0;
      if (w > 0) { lay[n++] = a; sum += w; } else if (a._slot >= 0) this._release(a);
    }
    while (n > MAX_LAYERS) {      // more simultaneous fades than sampling contexts: drop the weakest
      for (k = 0, i = 1; i < n; i++) if (lay[i]._w < lay[k]._w) k = i;
      sum -= lay[k]._w; this._release(lay[k]); for (i = k; i < n - 1; i++) lay[i] = lay[i + 1]; n--;
    }
    if (n === 0) return this;
    var F = RT.HEAPF32, B = this._bones, O = this._offs, out = this._out, nb = B.length, b, p, q, s, sync = api.syncEuler, rt = this._rt, mv = this._mv;
    // 2. far characters are not sampled every frame. The bones are put back to the last sampled pose where the game
    //    rotated them by hand after the previous update (kicks, crawling, riding poses are applied on top every frame).
    var every = this.every = this._interval();
    if (every > 0 && this._posed) {
      this._acc += dt;
      if (this._acc < every) {
        S.skipped++;
        for (i = 0; i < nb; i++) {
          b = B[i]; o = out + O[i]; q = b.quaternion; p = b.position;
          if (q._x !== F[o + 3] || q._y !== F[o + 4] || q._z !== F[o + 5] || q._w !== F[o + 6]) { if (sync) q.set(F[o + 3], F[o + 4], F[o + 5], F[o + 6]); else { q._x = F[o + 3]; q._y = F[o + 4]; q._z = F[o + 5]; q._w = F[o + 6]; } }
          if (rt) { if (i === mv) { p.x = F[o] * rt; p.y = F[o + 1] * rt; p.z = F[o + 2] * rt; } }
          else if (p.x !== F[o] || p.y !== F[o + 1] || p.z !== F[o + 2]) { p.x = F[o]; p.y = F[o + 1]; p.z = F[o + 2]; }
        }
        return this;
      }
      this._acc = this._acc >= 2 * every ? 0 : this._acc - every;
    }
    // 3. sample every weighted action with ozz (SamplingJob), blend them when there is more than one (BlendingJob)
    var P = this._par, slots = this._slots;
    F[P] = sum < 0.999999 ? 1 - sum : 0;      // three fills a missing weight with the pose the model had before; ozz gets its rest pose
    for (k = 0; k < n; k++) {
      a = lay[k];
      if (a._slot < 0) { for (i = 0; i < MAX_LAYERS; i++) if (!slots[i]) { slots[i] = a; a._slot = i; break; } }
      o = P + 1 + k * 4; F[o] = a._slot; F[o + 1] = a._anim; F[o + 2] = a._dur > 0 ? a._clipTime / a._dur : 0; F[o + 3] = a._w;
    }
    if (RT._ozz_update(this._inst, n) < 0) { S.errors++; return this; }
    S.samples++; if (n > 1) S.blends++;
    this._posed = true;
    F = RT.HEAPF32;      // the heap may have grown during the call
    // 4. write the local transform of every animated bone, as THREE.PropertyMixer does (see syncEuler above)
    for (i = 0; i < nb; i++) {
      b = B[i]; o = out + O[i];
      p = b.position; if (!rt) { p.x = F[o]; p.y = F[o + 1]; p.z = F[o + 2]; } else if (i === mv) { p.x = F[o] * rt; p.y = F[o + 1] * rt; p.z = F[o + 2] * rt; }
      q = b.quaternion; if (sync) q.set(F[o + 3], F[o + 4], F[o + 5], F[o + 6]); else { q._x = F[o + 3]; q._y = F[o + 4]; q._z = F[o + 5]; q._w = F[o + 6]; }
      if (!rt) { s = b.scale; s.x = F[o + 7]; s.y = F[o + 8]; s.z = F[o + 9]; }
    }
    return this;
  };
  api.Mixer = OzzMixer;

  // ---------- loading ----------
  function parsePack(buf) {
    var dv = new DataView(buf);
    if (buf.byteLength < 16 || dv.getUint32(0, true) !== 0x4b505a4f) throw new Error('not an ozz pack');      // "OZPK"
    if (dv.getUint32(4, true) !== 1) throw new Error('ozz pack version ' + dv.getUint32(4, true));
    var head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 12, dv.getUint32(8, true))));
    var u8 = new Uint8Array(buf);
    function load(fn, e) { var p = RT._malloc(e.size); RT.HEAPU8.set(u8.subarray(e.offset, e.offset + e.size), p); var r = fn(p, e.size); RT._free(p); return r; }
    var joints = load(RT._ozz_load_skeleton, head.skeleton); if (joints <= 0) throw new Error('ozz skeleton rejected (runtime and pack versions differ?)');
    var byName = {}, i;
    for (i = 0; i < joints; i++) byName[RT.UTF8ToString(RT._ozz_joint_name(i))] = i;
    JOINTS = [];
    for (i = 0; i < head.animated.length; i++) {
      var j = byName[head.animated[i]]; if (j === undefined) throw new Error('joint ' + head.animated[i] + ' is not in the ozz skeleton');
      JOINTS.push({ name: head.animated[i].replace(/\s/g, '_').replace(/[\[\]\.:\/]/g, ''), off: j * FLOATS });      // names as THREE.GLTFLoader writes them
    }
    var clips = [], index = {};
    for (i = 0; i < head.clips.length; i++) {
      var c = head.clips[i], a = load(RT._ozz_load_animation, c); if (a < 0) throw new Error('ozz animation ' + c.name + ' rejected');
      // a real AnimationClip without tracks: should this module ever drop out later, three's mixer can still take it without failing
      var clip = new THREE.AnimationClip(c.name, RT._ozz_animation_duration(a), []); clip.ozz = a;
      clips.push(clip); index[c.name] = clip;
    }
    api.clips = clips; api.clipIndex = index; api.joints = joints; api.info = head; api.bytes.pack = buf.byteLength;
  }
  async function load() {
    var t0 = performance.now();
    if (!window.THREE || typeof WebAssembly !== 'object') throw new Error('three.js or WebAssembly missing');
    var pack = fetch(PACK).then(function (r) { if (!r.ok) throw new Error(PACK + ': HTTP ' + r.status); return r.arrayBuffer(); });
    pack.catch(function () {});      // reported below, after the runtime
    await ENG.loadScript(ENG.base + RUNTIME + '.js');
    RT = await window.OzzRuntime({ locateFile: function (f) { return ENG.base + 'ozz/' + f; } });
    parsePack(await pack);
    api.ready = true; api.loadMs = performance.now() - t0;
    // the game asks for the clips of the "q" characters: with these it does not download ual1.glb
    ENG.h.animClips = function (kind) { if (kind !== 'q' || !api.ready) return; api.used = true; return { animations: api.clips }; };
    // the game asks for a mixer for a new character: only for models whose clips came from the pack
    ENG.h.mixer = function (inner, model) {
      if (!api.ready || !model || model.kind !== 'q' || !model.clips) return;
      for (var k in model.clips) { if (!(model.clips[k] && model.clips[k].ozz >= 0)) return; break; }
      try { return new OzzMixer(inner, model.rt); } catch (e) { api.stats.errors++; console.warn('[anim] no ozz mixer:', e && e.message || e); }
    };
  }
  var lite = false; try { lite = localStorage.getItem('am_chars') === 'lite'; } catch (_) {}
  if (lite && ENG.enabled('anim')) { ENG.setStatus('anim', 'off'); return; }      // the lite characters keep three's mixer: nothing to load
  var started = ENG.start('anim', load);
  // the characters are built with the world, so the game waits for this (ENG.runBefore gives up after 15 s and goes on with ual1.glb)
  ENG.before(function (ctx) { CAM = ctx && ctx.camera || null; return started; });
})();
