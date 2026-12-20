// fx.js -> window.FX: particle effects drawn by Effekseer (effekseer/Effekseer, MIT; the official WebGL runtime in lib/effekseer/).
// The effects themselves (fx/*.efk and fx/Texture/*.png) were made for this game: see tools/fx/ and docs/libs/effekseer.md.
//
//   FX.ready                         true once the runtime and the effect files are loaded
//   FX.play(name, x, y, z, o)        game coordinates (x east, y north, z height in metres). Returns a handle, or null if nothing was played.
//                                    o = { scale, dx, dy, dz (direction, for effects that have one), attach (an object with x, y and
//                                          optionally z and heading: the effect follows it), speed, dark (0..1, smoke: grey to black) }
//                                    handle = { alive, stop(), setPos(x, y, z), setDark(k) }
//   FX.stopAll()   FX.stats()   FX.draw(renderTarget)   FX.names   FX.hold = true freezes every effect (photos, tests)
//
// Every game effect is a recipe of one or two Effekseer files: <file>_glow (fire, flashes, sparks: drawn as authored) and
// <file>_lit (smoke, dust, blood, glass: multiplied by the light of the hour, because Effekseer effects are not lit by the scene).
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  function nop() { return null; }
  var FX = window.FX = ENG.register('fx', { ready: false, names: [], play: nop, stopAll: nop, draw: nop, stats: function () { return { ready: false }; } });

  var LOW = ENG.tier === 'low';
  var CFG = {
    maxFx: LOW ? 22 : 56,                 // effects tracked at once; beyond that the oldest short one is dropped
    cull: LOW ? 95 : 150,                 // metres from the camera
    instances: LOW ? 1400 : 4000, squares: LOW ? 2800 : 8000,
    indoorX: 4000                         // interiors are rooms far east of the map
  };
  // name -> parts. f: file, lo: has a cheaper twin for phones, lit: tinted by the hour, extra: skipped on the low tier.
  // dur: seconds the effect is tracked (its longest particle), dir: authored along +Z and turned by dx, dy, dz, loop: plays until stopped
  var RECIPES = {
    explosion: { dur: 4.4, big: 1, parts: [{ f: 'explosion_glow', lo: 1 }, { f: 'explosion_lit', lo: 1, lit: 1 }] },
    explosionSmall: { dur: 4.0, big: 1, parts: [{ f: 'explosion_small_glow', lo: 1 }, { f: 'explosion_small_lit', lo: 1, lit: 1 }] },
    fire: { loop: 1, parts: [{ f: 'fire_glow', lo: 1 }, { f: 'fire_lit', lo: 1, lit: 1 }] },
    smoke: { loop: 1, parts: [{ f: 'smoke_lit', lo: 1, lit: 1 }] },
    muzzle: { dur: 0.9, dir: 1, parts: [{ f: 'muzzle_glow' }, { f: 'muzzle_lit', lit: 1, extra: 1 }] },
    impactDust: { dur: 1.0, dir: 1, parts: [{ f: 'impact_dust_lit', lit: 1 }] },
    impactSparks: { dur: 0.7, dir: 1, parts: [{ f: 'impact_sparks_glow' }] },
    blood: { dur: 0.8, dir: 1, parts: [{ f: 'blood_lit', lit: 1 }] },
    dustPuff: { dur: 1.1, parts: [{ f: 'dust_puff_lit', lit: 1 }] },
    tireSmoke: { dur: 1.7, parts: [{ f: 'tire_smoke_lit', lit: 1 }] },
    glass: { dur: 1.0, parts: [{ f: 'glass_lit', lit: 1 }] },
    debrisDust: { dur: 2.0, parts: [{ f: 'debris_dust_lit', lo: 1, lit: 1 }] },
    tracer: { dur: 0.12, dir: 1, parts: [{ f: 'tracer_glow' }] }
  };

  var G = null, ctx = null, R = null, cam = null, THREE = null;
  var recs = [], M = new Float32Array(16), played = 0, dropped = 0, quiet = 0;
  var tUp = 0, tDraw = 0, mUp = 0, mDraw = 0, light = 1, lightB = 1, indoors = false, cx = 0, cy = 0;

  // ---------- one playing effect ----------
  function Rec() { this.alive = false; }
  Rec.prototype.stop = function () { if (!this.alive) return; this.alive = false; halt(this, !!this.rc.loop); var i = recs.indexOf(this); if (i >= 0) recs.splice(i, 1); };
  Rec.prototype.setPos = function (x, y, z) { this.x = x; this.y = y; if (z != null) this.z = z; if (this.hs) place(this); };
  Rec.prototype.setDark = function (k) { this.dark = k; if (this.hs) tint(this); };

  function halt(r, soft) {
    var hs = r.hs; if (!hs) return; r.hs = null;
    for (var i = 0; i < hs.length; i++) { try { if (soft) hs[i].stopRoot(); else hs[i].stop(); } catch (_) {} }
  }
  function place(r) {
    var hs = r.hs, s = r.scale, i;
    if (r.rc.dir) {
      // +Z of the effect along the direction (three.js axes: x, h, -y)
      var zx = r.dx, zy = r.dz, zz = -r.dy, l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
      var xx, xy, xz; if (Math.abs(zy) > 0.99) { xx = 0; xy = zz; xz = -zy; } else { xx = zz; xy = 0; xz = -zx; }      // up x Z (or X axis x Z when the direction is vertical)
      l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
      var yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx, sl = r.len || s;
      M[0] = xx * s; M[1] = xy * s; M[2] = xz * s; M[3] = 0; M[4] = yx * s; M[5] = yy * s; M[6] = yz * s; M[7] = 0;
      M[8] = zx * sl; M[9] = zy * sl; M[10] = zz * sl; M[11] = 0; M[12] = r.x; M[13] = r.z; M[14] = -r.y; M[15] = 1;
      for (i = 0; i < hs.length; i++) hs[i].setMatrix(M);
    } else for (i = 0; i < hs.length; i++) hs[i].setLocation(r.x, r.z, -r.y);
  }
  function tint(r) {
    var hs = r.hs, ps = r.ps, k = (r.x > CFG.indoorX ? 0.8 : light) * (1 - 0.82 * (r.dark || 0)) * 255, b = r.x > CFG.indoorX ? 1 : lightB;
    for (var i = 0; i < hs.length; i++) if (ps[i].lit) hs[i].setAllColor(Math.round(k), Math.round(k), Math.round(Math.min(255, k * b)), 255);
  }
  function begin(r) {
    var ps = r.ps, hs = [], s = r.scale;
    for (var i = 0; i < ps.length; i++) {
      var h = ctx.play(ps[i].e, r.x, r.z, -r.y); if (!h) continue;
      if (!r.rc.dir && s !== 1) h.setScale(s, s, s);
      if (r.speed !== 1) h.setSpeed(r.speed);
      hs.push(h);
    }
    r.hs = hs; r.lt = light; if (r.rc.dir) place(r); tint(r);
  }
  function started() { return document.body.classList.contains('started'); }
  function near(x, y) { var ax = x - cx, ay = y - cy; return ax * ax + ay * ay < CFG.cull * CFG.cull && (x > CFG.indoorX) === indoors; }

  function play(name, x, y, z, o) {
    var rc = RECIPES[name]; if (!ctx || !rc || !rc.ps || !(x === x && y === y)) return null;
    if (z == null) z = G.H(x, y);
    var show = near(x, y);
    if (!rc.loop) {
      if (!show) return null;
      if (recs.length >= CFG.maxFx && !makeRoom(rc.big)) { dropped++; return null; }
    }
    var r = new Rec(); r.alive = true; r.rc = rc; r.ps = rc.ps; r.x = x; r.y = y; r.z = z; r.t = 0; r.hs = null; r.len = 0;
    r.scale = o && o.scale || 1; r.speed = o && o.speed || 1; r.dark = o && o.dark || 0;
    r.dx = o && o.dx || 0; r.dy = o && o.dy || 0; r.dz = o && o.dz || 0; if (rc.dir && !r.dx && !r.dy && !r.dz) r.dz = 1;
    r.len = o && o.len || 0;
    var a = r.at = o && o.attach || null;
    if (a) { r.ox = x - a.x; r.oy = y - a.y; r.oz = z - (a.z != null ? a.z : G.H(a.x, a.y)); r.ah = a.heading; }
    r.dur = (rc.dur || 0) / r.speed;
    if (show) begin(r);
    recs.push(r); played++; quiet = 0; return r;
  }
  // the list is full: drop the oldest short effect (never a loop; a big effect only for another big one)
  function makeRoom(big) {
    for (var i = 0; i < recs.length; i++) { var r = recs[i]; if (r.rc.loop || (r.rc.big && !big)) continue; r.alive = false; halt(r, false); recs.splice(i, 1); return true; }
    return false;
  }
  function stopAll() { for (var i = 0; i < recs.length; i++) { recs[i].alive = false; recs[i].hs = null; } recs.length = 0; if (ctx) ctx.stopAll(); }

  // ---------- every frame ----------
  function update(dt) {
    if (!ctx) return;
    // window.__game copies its getters 'started' and 'night' as values (Object.assign), so they are read from the page instead:
    // the body gets the class 'started' with the game, and the game sets the walls' night glow to 0.9 x night every frame
    var run = started() && !G.paused() && !FX.hold;
    if (!recs.length) { if (quiet > 6) return; quiet += dt; }      // a few seconds after the last effect nothing is left to simulate
    var t0 = performance.now(), i, r, a;
    cx = cam.position.x; cy = -cam.position.z;
    var n = G.wallMat ? Math.min(1, G.wallMat.emissiveIntensity / 0.9) : 0, l = 1 - 0.74 * n; lightB = 1 + 0.16 * n; var relit = Math.abs(l - light) > 0.02; if (relit) light = l;
    if (run) for (i = recs.length - 1; i >= 0; i--) {
      r = recs[i]; a = r.at;
      if (a) {
        var ox = r.ox, oy = r.oy;
        if (r.ah != null && a.heading != null) { var da = a.heading - r.ah, c = Math.cos(da), s = Math.sin(da); ox = r.ox * c - r.oy * s; oy = r.ox * s + r.oy * c; }
        r.x = a.x + ox; r.y = a.y + oy; r.z = (a.z != null ? a.z : G.H(a.x, a.y)) + r.oz;
      }
      r.t += dt;
      if (r.rc.loop) {            // a loop far away or on the other side of a door is not simulated at all; it starts again when it is near
        var show = near(r.x, r.y);
        if (show && !r.hs) begin(r); else if (!show && r.hs) halt(r, false);
      } else if (r.t > r.dur) { r.alive = false; r.hs = null; recs.splice(i, 1); continue; }
      if (r.hs) { if (a) place(r); if (relit) tint(r); }
    }
    if (run) ctx.update(dt * 60);
    var ms = performance.now() - t0; tUp += (ms - tUp) * 0.05; if (ms > mUp) mUp = ms;
  }
  function draw(rt) {
    if (!ctx || (!recs.length && quiet > 6)) return;
    var t0 = performance.now();
    ctx.setProjectionMatrix(cam.projectionMatrix.elements); ctx.setCameraMatrix(cam.matrixWorldInverse.elements);
    ctx.draw();
    // Effekseer leaves its own GL state behind (fast mode): make three.js forget what it cached and bind the target again
    R.resetState(); R.setRenderTarget(rt || null);
    var ms = performance.now() - t0; tDraw += (ms - tDraw) * 0.05; if (ms > mDraw) mDraw = ms;
  }
  function stats() {
    var live = 0; for (var i = 0; i < recs.length; i++) if (recs[i].hs) live++;
    return { ready: FX.ready, effects: recs.length, shown: live, instances: ctx ? CFG.instances - ctx.getRestInstancesCount() : 0, played: played, dropped: dropped,
      updateMs: +tUp.toFixed(3), drawMs: +tDraw.toFixed(3), maxUpdateMs: +mUp.toFixed(3), maxDrawMs: +mDraw.toFixed(3), tier: ENG.tier };
  }

  // ---------- what the game does with them ----------
  function wire() {
    var H = G.H, P = G.player, rnd = Math.random;
    ENG.h.bleed = function (x, y, h, count) { play('blood', x, y, h, { dz: 1, dx: (rnd() - 0.5) * 0.6, dy: (rnd() - 0.5) * 0.6, scale: 0.75 + Math.min(10, count || 5) * 0.05 }); return true; };
    ENG.h.dust = function (x, y) { play('dustPuff', x, y, H(x, y), { scale: 0.7 }); return true; };
    ENG.h.glass = function (x, y, z) { play('glass', x, y, z); return true; };
    ENG.h.tracer = function (x0, y0, z0, x1, y1, z1) {
      var dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, l = Math.hypot(dx, dy, dz); if (l < 0.5) return true;
      play('tracer', x0, y0, z0, { dx: dx, dy: dy, dz: dz, scale: 0.035 + l * 0.0012, len: l }); return true;
    };
    ENG.on('shot', function (s) {
      var w = s.w || {}, l = Math.hypot(s.ex - s.x, s.ey - s.y) || 1, dz = (s.ez - s.z) / l;
      if (s.first !== false) play('muzzle', s.x + s.dx * 0.1, s.y + s.dy * 0.1, s.z, { dx: s.dx, dy: s.dy, dz: dz, scale: w.id === 'shotgun' ? 1.8 : w.id === 'sniper' ? 1.6 : w.long ? 1.35 : w.id === 'smg' ? 1.1 : 1 });
      if (s.hit === 'wall') {
        var bx = s.ex - s.dx * 0.9, by = s.ey - s.dy * 0.9;
        play('impactDust', bx, by, s.ez, { dx: -s.dx, dy: -s.dy, dz: 0.3, scale: s.first === false ? 0.8 : 1 });
        if (!LOW && rnd() < 0.3) play('impactSparks', bx, by, s.ez, { dx: -s.dx, dy: -s.dy, dz: 0.3, scale: 0.7 });
      }
    });
    ENG.on('carHit', function (c, imp, other, nx, ny) {
      if (!(imp > 4.5)) return;
      var hl = (c.L || 4) * 0.5, px = c.x - nx * hl, py = c.y - ny * hl, k = Math.min(2.2, 0.7 + imp * 0.06);
      play('impactSparks', px, py, H(px, py) + 0.6, { dx: nx * 0.5 - ny * (rnd() - 0.5), dy: ny * 0.5 + nx * (rnd() - 0.5), dz: 0.7, scale: k });
      if (imp > 9) play('debrisDust', px, py, H(px, py), { scale: Math.min(1.6, imp * 0.07) });            // a hard crash shakes dust and bits loose
      if (imp > 13 && !LOW) play('glass', px, py, H(px, py) + 1.0);
    });
    ENG.on('runOver', function (n, c, sp) {
      if (!(sp > 3)) return; var a = c.mv == null ? c.heading : c.mv, sg = c.v < 0 ? -1 : 1;
      play('blood', n.x, n.y, H(n.x, n.y) + 0.9, { dx: Math.cos(a) * sg, dy: Math.sin(a) * sg, dz: 0.6, scale: Math.min(2, 1 + sp * 0.05) });
    });
    ENG.on('explosion', function (e) {
      if (!e) return; var z = e.z != null ? e.z : H(e.x, e.y), p = e.power == null ? 1 : e.power;
      if (p >= 1.2) play('explosion', e.x, e.y, z, { scale: Math.min(1.6, 0.72 * p) });
      else play('explosionSmall', e.x, e.y, z, { scale: Math.max(0.7, Math.min(1.6, 0.55 + p * 0.75)) });
    });
    // hooks added for this module: 'drive' (car, sliding, boosting, dt) from updateDriving, 'land' (who, vz) when the player lands
    ENG.on('drive', function (c, slide, boosting, dt) {
      var v = Math.abs(c.v); c.fxT = (c.fxT || 0) - dt; if (c.fxT > 0 || c.bike && !c.off) return;
      var spin = boosting && v < 14, dirt = c.off && v > 5;
      if (!slide && !spin && !dirt) return;
      c.fxT = (dirt && !slide ? 0.1 : 0.065) * (LOW ? 2 : 1); c.fxS = !c.fxS;
      var ch = Math.cos(c.heading), sh = Math.sin(c.heading), back = (c.L || 4) * 0.34, side = (c.Wd || 1.8) * 0.42 * (c.fxS ? 1 : -1);
      var x = c.x - ch * back - sh * side, y = c.y - sh * back + ch * side;
      if (c.off) play('dustPuff', x, y, H(x, y), { scale: Math.min(2.4, 0.9 + v * 0.06) });
      else play('tireSmoke', x, y, H(x, y), { scale: slide ? Math.min(1.5, 0.7 + v * 0.03) : 0.8 });
    });
    ENG.on('land', function (who, vz) {
      if (who.x > CFG.indoorX) return;            // no dust from a room's floor
      if (vz < -9) play('debrisDust', who.x, who.y, H(who.x, who.y), { scale: Math.min(0.8, -vz * 0.05) });
      else play('dustPuff', who.x, who.y, H(who.x, who.y), { scale: Math.min(1.6, -vz * 0.14) });
    });
    ENG.on('inside', function (v) {            // short effects on the other side of the door end here; loops are handled in update()
      indoors = !!v;
      for (var i = recs.length - 1; i >= 0; i--) { var r = recs[i]; if (!r.rc.loop) { r.alive = false; halt(r, false); recs.splice(i, 1); } }
    });
    ENG.on('teleport', function () { cx = P.x; cy = P.y; });
    ENG.on('frame', update);
    ENG.on('afterScene', draw);
  }

  function loadEffect(file) {
    return new Promise(function (res) {
      var e = ctx.loadEffect('fx/' + file + '.efk', 1, function () { res(e); }, function (m, u) { console.warn('[fx] effect not loaded:', file, m || '', u || ''); res(null); });
    });
  }

  ENG.start('fx', function () {
    return new Promise(function (res) { if (ENG.game) res(ENG.game); else ENG.on('init', res); }).then(function (g) {
      G = g; R = g.renderer; cam = g.camera || ENG.boot.camera; THREE = window.THREE;
      if (!R.resetState) throw new Error('this three.js has no renderer.resetState');
      return ENG.loadScript(ENG.base + 'effekseer/effekseer.min.js');
    }).then(function () {
      return new Promise(function (res, rej) { window.effekseer.initRuntime(ENG.base + 'effekseer/effekseer.wasm', res, function () { rej(new Error('effekseer.wasm did not load')); }); });
    }).then(function () {
      var c = window.effekseer.createContext(); if (!c) throw new Error('no Effekseer context');
      // the runtime opens its own audio device when it starts. The game has its own sound, so it finds no AudioContext for that moment
      var A = window.AudioContext, A2 = window.webkitAudioContext;
      try { window.AudioContext = undefined; window.webkitAudioContext = undefined; c.init(R.getContext(), { instanceMaxCount: CFG.instances, squareMaxCount: CFG.squares }); }
      finally { window.AudioContext = A; window.webkitAudioContext = A2; }
      c.setRestorationOfStatesFlag(false);      // three.js state is restored once per frame in draw(), which is cheaper
      R.resetState();
      ctx = c;
      var jobs = [];
      Object.keys(RECIPES).forEach(function (name) {
        var rc = RECIPES[name], ps = [];
        // played (and so drawn) in a fixed order whatever order the files arrive in: lit parts (smoke, dust) first, glowing parts over them
        rc.parts.forEach(function (p, i) { if (LOW && p.extra) return; jobs.push(loadEffect(p.f + (LOW && p.lo ? '_lo' : '')).then(function (e) { if (e) ps.push({ e: e, lit: !!p.lit, k: (p.lit ? 0 : 10) + i }); })); });
        rc._ps = ps;
      });
      return Promise.all(jobs);
    }).then(function () {
      var names = []; Object.keys(RECIPES).forEach(function (name) { var rc = RECIPES[name]; if (rc._ps.length) { rc.ps = rc._ps.sort(function (a, b) { return a.k - b.k; }); names.push(name); } });
      if (!names.length) throw new Error('no effect file could be loaded');
      wire();
      FX.hold = false; FX.names = names; FX.play = play; FX.stopAll = stopAll; FX.draw = draw; FX.stats = stats; FX.recipes = RECIPES; FX.config = CFG; FX.context = ctx; FX.ready = true;
    });
  });
})();
