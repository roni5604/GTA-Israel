// wreck.js -> window.WRECK: vehicles that take damage, smoke, burn and blow up; explosions; hand grenades.
// This is game logic written for this game. It is the meeting point of the engine libraries: an explosion is one event
// ('explosion') that the effects module draws (Effekseer), the physics module turns into flying debris and a push on loose
// things (Jolt), and the terrain module turns into a crater (dig.js). Without those modules it still works, with simple visuals.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  var WRECK = window.WRECK = ENG.register('wreck', { ready: false });
  var G = null, THREE, burning = [], wrecks = [], nades = [], flashes = [], wreckMat = null, nadeGeo = null, nadeMat = null, boomBuf = null;
  var CFG = { smokeAt: 0.55, blackAt: 0.25, burnTime: 4.5, wreckTime: 150, carR: 9, nadeR: 7.5, fuse: 2.4 };
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };

  // ---- vehicle health ----
  function maxHp(c) { var m = (c.T && c.T.mass) || 1300; return c.bike ? 90 : clamp(m / 6, 170, 420); }
  function hood(c) { var f = c.bike ? 0.1 : c.L * 0.3, ch = Math.cos(c.heading), sh = Math.sin(c.heading), x = c.x + ch * f, y = c.y + sh * f; return { x: x, y: y, z: G.H(x, y) + (c.bike ? 0.7 : 1.05) }; }
  function fxPlay(name, p, o) { return window.FX && FX.ready && FX.play ? FX.play(name, p.x, p.y, p.z, o) : null; }
  function stopFx(c) { ['fxSmoke', 'fxFire'].forEach(function (k) { if (c[k]) { try { c[k].stop(); } catch (_) {} c[k] = null; } }); }
  function damage(c, d, src) {
    if (!c || c.dead || !(d > 0) || c.horse) return;
    if (c.hp == null) { c.hpMax = maxHp(c); c.hp = c.hpMax; }
    if (c.armored) d *= 0.35;
    c.hp -= d; var k = c.hp / c.hpMax, mine = G.player.car === c;
    if (k < CFG.smokeAt && !c.smoking) { c.smoking = 1; if (burning.indexOf(c) < 0) burning.push(c); }
    if (k < CFG.blackAt && c.smoking < 2) { c.smoking = 2; if (mine) G.toast('המנוע ניזוק קשה. עוד פגיעה והרכב יעלה באש'); }
    if (c.hp <= 0 && !(c.burn > 0)) {
      c.burn = CFG.burnTime * (src === 'chain' ? 0.35 + Math.random() * 0.5 : 1); c.smoking = 3; if (burning.indexOf(c) < 0) burning.push(c);
      if (c.ai) { c.ai = null; c.wasAi = true; }
      if (mine) { G.toast('הרכב עולה באש! צא ממנו מהר'); G.haptic([40, 30, 40]); }
    }
  }
  function tickCars(dt) {
    for (var i = burning.length - 1; i >= 0; i--) {
      var c = burning[i]; if (c.dead || G.cars.indexOf(c) < 0) { stopFx(c); burning.splice(i, 1); continue; }
      var near = Math.hypot(c.x - G.player.x, c.y - G.player.y) < 160, p = hood(c);
      // smoke and fire follow the hood. With the effects module they are attached emitters; without it, a few dust puffs
      var wantFire = c.burn > 0, wantSmoke = c.smoking >= 1 && near;
      if (wantSmoke && !c.fxSmoke) c.fxSmoke = fxPlay('smoke', p, { scale: c.smoking >= 2 ? 1.25 : 0.8, attach: c.fxAt = { x: p.x, y: p.y, z: p.z } });
      if (wantFire && near && !c.fxFire) c.fxFire = fxPlay('fire', p, { scale: c.bike ? 0.7 : 1.2, attach: c.fxAt || (c.fxAt = { x: p.x, y: p.y, z: p.z }) });
      if (c.fxAt) { c.fxAt.x = p.x; c.fxAt.y = p.y; c.fxAt.z = p.z; }
      if (c.fxSmoke && c.fxSmoke.setDark) { var dk = c.burn > 0 ? 0.85 : c.smoking >= 2 ? 0.6 : 0; if (c.fxDark !== dk) { c.fxDark = dk; c.fxSmoke.setDark(dk); } }
      if (!near && (c.fxSmoke || c.fxFire)) stopFx(c);
      if (near && !c.fxSmoke && Math.random() < dt * (c.smoking >= 2 ? 9 : 4)) G.dust(p.x, p.y);
      if (c.smoking >= 2 && Math.abs(c.v) > 9) c.v *= 1 - 0.6 * dt;            // a dying engine loses power
      if (c.burn > 0) {
        c.burn -= dt; c.v *= Math.max(0, 1 - 1.5 * dt);
        if (near && !c.fxFire) flash(p.x, p.y, p.z, 0.9, 0.25);
        if (c.burn <= 0) { explodeCar(c); burning.splice(i, 1); }
      }
    }
    for (var w = wrecks.length - 1; w >= 0; w--) {
      var k = wrecks[w]; k.wreckT -= dt;
      if (k.wreckT <= 0 && Math.hypot(k.x - G.player.x, k.y - G.player.y) > 90 && G.player.car !== k) { wrecks.splice(w, 1); revive(k); }
    }
  }
  function explodeCar(c) {
    var x = c.x, y = c.y, z = G.H(x, y) + 0.7, mine = G.player.car === c;
    stopFx(c); c.dead = true; c.v = 0; c.burn = 0; c.hp = 0; c.wreckT = CFG.wreckTime; c.doorTo = 0; wrecks.push(c);
    if (!wreckMat) wreckMat = new THREE.MeshLambertMaterial({ color: 0x17140f });
    c.g.traverse(function (m) { if (m.isMesh || m.isInstancedMesh) { m.material = wreckMat; m.castShadow = false; } else if (m.isSprite || m.isLight) m.visible = false; });
    if (c.m && c.m.setLights) try { c.m.setLights(false, false, false); } catch (_) {}
    if (mine) G.hitPlayer(4000, 0, 0);
    explode(x, y, z, c.bike ? 5 : CFG.carR, c.bike ? 0.7 : 1.4, c);
    // loose parts fly off as rigid bodies when the physics module is there
    if (window.PHYS && PHYS.ready && PHYS.debris && !c.bike) {
      var n = ENG.tier === 'low' ? 3 : 7;
      for (var i = 0; i < n; i++) {
        var a = Math.random() * 6.283, sp = 3 + Math.random() * 7, wheel = i < 2, geo = wheel ? new THREE.CylinderGeometry(0.32, 0.32, 0.22, 10) : new THREE.BoxGeometry(0.3 + Math.random() * 0.9, 0.06 + Math.random() * 0.12, 0.3 + Math.random() * 0.6), mesh = new THREE.Mesh(geo, wreckMat);
        if (wheel) geo.rotateX(Math.PI / 2);
        var gp = geo.parameters, size = wheel ? [0.32, 0.11] : [gp.width / 2, gp.height / 2, gp.depth / 2];
        PHYS.debris(mesh, { dispose: true, shape: wheel ? 'cylinder' : 'box', size: size, mass: wheel ? 14 : 6, x: x + Math.cos(a) * 1.2, y: y + Math.sin(a) * 1.2, z: z + 0.4 + Math.random() * 0.6, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: 5 + Math.random() * 7, spin: [Math.random() * 12 - 6, Math.random() * 12 - 6, Math.random() * 12 - 6], ttl: 40, friction: 0.7, restitution: 0.25 });
      }
    }
    ENG.emit('carWreck', c);
  }
  // a burnt-out car is replaced by a fresh one once nobody is around to see it
  function revive(c) {
    c.dead = false; c.hp = null; c.smoking = 0; c.burn = 0; c.fxAt = null;
    if (G.reviveCar) G.reviveCar(c); else G.setVehicle(c, c.type, c.col);
  }

  // ---- explosions ----
  function explode(x, y, z, r, power, by) {
    var P = G.player, pd = Math.hypot(P.x - x, P.y - y), n, d, f;
    boom(pd); G.addShake(clamp(1.4 * power * (1 - pd / 90), 0, 0.9)); if (pd < 60) G.haptic([70, 30, 120]);
    for (n = 0; n < G.npcs.length; n++) {
      var p = G.npcs[n]; if (!G.alive(p) || p.patient) continue; d = Math.hypot(p.x - x, p.y - y); if (d > r) continue;
      f = 1 - d / r; var dx = (p.x - x) / (d || 1), dy = (p.y - y) / (d || 1); G.hurt(p, 240 * f * f * power + 12, dx * (0.4 + f), dy * (0.4 + f));
      if (G.alive(p) && f > 0.25) { G.fling(p, dx * 6 * f, dy * 6 * f, 3 + 4 * f); G.stunNpc(p, 2 + 3 * f); }
    }
    var A = G.ANIMALS || []; for (n = 0; n < A.length; n++) { var a = A[n]; if (a.dead || !a.near) continue; d = Math.hypot(a.x - x, a.y - y); if (d < r) { f = 1 - d / r; G.hurtAnimal(a, 220 * f * power, (a.x - x) / (d || 1), (a.y - y) / (d || 1)); } }
    if (pd < r && !P.dead && by !== P.car) { f = 1 - pd / r; G.hitPlayer(190 * f * f * power, (P.x - x) / (pd || 1) * f * 1.5, (P.y - y) / (pd || 1) * f * 1.5); }
    for (n = 0; n < G.cars.length; n++) { var c = G.cars[n]; if (c === by || c.dead || !c.g.visible) continue; d = Math.hypot(c.x - x, c.y - y) - c.L * 0.35; if (d < r) damage(c, 170 * (1 - Math.max(0, d) / r) * power, 'chain'); }
    // lamps and signs nearby go down
    if (G.knockProp) for (var gx = -1; gx <= 1; gx++) for (var gy = -1; gy <= 1; gy++) { var L = G.obsCell(x + gx * G.OC, y + gy * G.OC); if (!L) continue; for (var q = 0; q < L.length; q++) { var o = L[q]; if (!o.prop || o.dead) continue; d = Math.hypot(o.cx - x, o.cy - y); if (d < r * 0.75) G.knockProp(o, o.cx - x, o.cy - y, 9 + 6 * power); } }
    G.alarm(x, y, 95, true); G.wanted = Math.min(5, G.wanted + 1.1);
    if (!(window.FX && FX.ready)) { flash(x, y, z, r * 0.55, 0.5); for (var s = 0; s < 8; s++) G.dust(x + (Math.random() - 0.5) * r * 0.7, y + (Math.random() - 0.5) * r * 0.7); }
    ENG.emit('explosion', { x: x, y: y, z: z, r: r, power: power, by: by || null });
  }
  // the simple built-in fireball, used when the effects module is not running
  function flash(x, y, z, r, life) {
    var f = null; for (var i = 0; i < flashes.length; i++) if (flashes[i].t <= 0) { f = flashes[i]; break; }
    if (!f) { if (flashes.length > 10) return; f = { m: new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffb43a, transparent: true, depthWrite: false, fog: false })) }; G.scene.add(f.m); flashes.push(f); }
    f.t = f.life = life; f.r = r; f.m.position.set(x, z, -y); f.m.visible = true; f.m.scale.setScalar(r * 0.3);
  }
  function tickFlashes(dt) { for (var i = 0; i < flashes.length; i++) { var f = flashes[i]; if (f.t <= 0) continue; f.t -= dt; var k = 1 - Math.max(0, f.t) / f.life; f.m.scale.setScalar(f.r * (0.3 + 0.9 * k)); f.m.material.opacity = 0.95 * (1 - k * k); f.m.material.color.setRGB(1, 0.75 - 0.45 * k, 0.25 - 0.2 * k); if (f.t <= 0) f.m.visible = false; } }
  // a deep thump: filtered noise with a falling tone, quieter with distance
  function boom(d) {
    try {
      var AC = G.audio && G.audio(); if (!AC || d > 400) return;
      if (!boomBuf) { var len = (AC.sampleRate * 1.6) | 0; boomBuf = AC.createBuffer(1, len, AC.sampleRate); var D = boomBuf.getChannelData(0); for (var i = 0; i < len; i++) D[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.2); }
      var t0 = AC.currentTime, s = AC.createBufferSource(), lp = AC.createBiquadFilter(), g = AC.createGain(), o = AC.createOscillator(), og = AC.createGain(), vol = clamp(1 - d / 400, 0.05, 1);
      s.buffer = boomBuf; lp.type = 'lowpass'; lp.frequency.setValueAtTime(1800, t0); lp.frequency.exponentialRampToValueAtTime(120, t0 + 1.2); g.gain.value = 0.9 * vol; s.connect(lp); lp.connect(g); g.connect(AC.destination); s.start(t0);
      o.type = 'sine'; o.frequency.setValueAtTime(95, t0); o.frequency.exponentialRampToValueAtTime(32, t0 + 0.7); og.gain.setValueAtTime(0.8 * vol, t0); og.gain.exponentialRampToValueAtTime(0.001, t0 + 0.9); o.connect(og); og.connect(AC.destination); o.start(t0); o.stop(t0 + 0.95);
    } catch (_) {}
  }

  // ---- bullets against vehicles: nearest vehicle box the ray crosses ----
  function rayCar(ox, oy, dx, dy, maxT) {
    var best = null, bt = maxT, cars = G.cars, pc = G.player.car;
    for (var i = 0; i < cars.length; i++) {
      var c = cars[i]; if (c === pc || !c.g.visible) continue; var rx = c.x - ox, ry = c.y - oy, al = rx * dx + ry * dy; if (al < -4 || al - 4 > bt || Math.abs(-rx * dy + ry * dx) > 4) continue;
      var b = G.carObb(c), lx = -(rx * b.ux + ry * b.uy), ly = -(-rx * b.uy + ry * b.ux), ldx = dx * b.ux + dy * b.uy, ldy = -dx * b.uy + dy * b.ux, t0 = 0, t1 = bt, ok = true;
      for (var a = 0; a < 2 && ok; a++) { var o = a ? ly : lx, dd = a ? ldy : ldx, h = a ? b.hw : b.hl; if (Math.abs(dd) < 1e-6) { if (Math.abs(o) > h) ok = false; } else { var ta = (-h - o) / dd, tb = (h - o) / dd; if (ta > tb) { var sw = ta; ta = tb; tb = sw; } if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; if (t0 > t1) ok = false; } }
      if (ok && t0 > 0.3 && t0 < bt) { bt = t0; best = c; }
    }
    return best ? { c: best, t: bt } : null;
  }

  // ---- hand grenades ----
  function throwGrenade(w) {
    var P = G.player; if (P.cool > 0) return true;
    if (!(P.ammo[w.id] > 0)) { G.toast('אין רימונים. קונים בחנות הנשק.'); P.cool = 0.5; return true; }
    P.ammo[w.id]--; P.cool = w.rate; G.startAct(P, 'swing', 0.5); G.haptic(14); if (G.renderSlots) G.renderSlots();
    var t = G.aimTgt, yaw = t ? Math.atan2(t.y - P.y, t.x - P.x) : G.cam.yaw, dist = t ? Math.hypot(t.x - P.x, t.y - P.y) : 0, g = 14;
    var sp = t ? clamp(Math.sqrt(dist * g / Math.sin(2 * 0.66)), 5, 19) : clamp(13 - G.cam.pitch * 6, 7, 17), up = t ? sp * Math.sin(0.66) : 6.5, hz = t ? sp * Math.cos(0.66) : sp;
    if (!P.car) P.heading = yaw;
    if (!nadeGeo) { nadeGeo = new THREE.SphereGeometry(0.075, 8, 6); nadeMat = new THREE.MeshLambertMaterial({ color: 0x3d4a2a }); }
    var m = new THREE.Mesh(nadeGeo, nadeMat); m.castShadow = true; G.scene.add(m);
    nades.push({ m: m, x: P.x + Math.cos(yaw) * 0.5, y: P.y + Math.sin(yaw) * 0.5, z: P.z + 1.5, vx: Math.cos(yaw) * hz, vy: Math.sin(yaw) * hz, vz: up, t: CFG.fuse });
    return true;
  }
  function tickNades(dt) {
    for (var i = nades.length - 1; i >= 0; i--) {
      var n = nades[i]; n.t -= dt; n.vz -= 14 * dt;
      var nx = n.x + n.vx * dt, ny = n.y + n.vy * dt;
      if (G.inBuilding(nx, ny) && n.z < 9) { n.vx *= -0.35; n.vy *= -0.35; nx = n.x; ny = n.y; }            // bounces off a wall
      n.x = nx; n.y = ny; n.z += n.vz * dt;
      var gz = G.H(n.x, n.y) + 0.1;
      if (n.z < gz) { n.z = gz; if (n.vz < -1.5) { n.vz *= -0.32; n.vx *= 0.55; n.vy *= 0.55; } else { n.vz = 0; var fr = Math.max(0, 1 - 4 * dt); n.vx *= fr; n.vy *= fr; } }
      n.m.position.set(n.x, n.z, -n.y); n.m.rotation.x += dt * 9;
      if (n.t <= 0) { G.scene.remove(n.m); nades.splice(i, 1); explode(n.x, n.y, n.z + 0.2, CFG.nadeR, 1, null); }
    }
  }

  ENG.on('init', function (game) {
    ENG.start('wreck', function () {
      G = game; THREE = G.THREE;
      ENG.h.rayCar = rayCar;
      ENG.items.grenade = throwGrenade;
      ENG.on('carShot', function (c, dmg) { damage(c, dmg * 0.55, 'shot'); });
      ENG.on('shot', function (s) { if (s.hit === 'player' && G.player.car && s.w) damage(G.player.car, s.w.dmg * (s.w.pellets ? 2 : 0.6), 'shot'); });
      ENG.on('carHit', function (c, imp, other) { if (imp > 7) { var d = (imp - 7) * (c.bike ? 1.2 : 3.4); damage(c, d, 'crash'); if (other) damage(other, d * 0.7, 'crash'); } });
      ENG.on('tick', function (dt) { tickCars(dt); tickNades(dt); });
      ENG.on('frame', function (dt) { tickFlashes(dt); });
      WRECK.ready = true;
    });
  });
  Object.assign(WRECK, { damage: damage, explode: explode, explodeCar: explodeCar, CFG: CFG, stats: function () { return { burning: burning.length, wrecks: wrecks.length, grenades: nades.length }; } });
})();
