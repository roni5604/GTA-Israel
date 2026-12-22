// power.js -> window.POWER(ctx): electricity poles with their wires and the grey cabinets on the pavements (W.power, made by tools/planting.py).
// Mapped poles (kind 0) are wooden, estimated ones (kind 1) concrete. The high-voltage pylons are in js/horizon.js. ?off=power
(function () {
  'use strict';
  var ENG = window.ENG, T3 = window.THREE; if (!ENG || !T3 || !ENG.enabled('power')) return; ENG.register('power', {});
  window.POWER = function (ctx) {
    var W = ctx.W.power, H = ctx.H; if (!W) { ENG.setStatus('power', 'none'); return; }
    var P = W.poles.map(function (p) { var q = window.STREETS && window.STREETS.built ? window.STREETS.aside(p[0], p[1], 0.5) : p; return { x: q[0], y: q[1], kind: p[2], tf: p[3], vx: 0, vy: 0 }; }), ARM = 10.35, TOP = 10.62, OFF = [-1.05, 0, 1.05], sh = { shadow: !ctx.TOUCH, receive: true };
    // the cross-arm halves the angle between the wires
    W.wires.forEach(function (w) { var a = P[w[0]], b = P[w[1]], l = Math.hypot(b.x - a.x, b.y - a.y) || 1, dx = (b.x - a.x) / l, dy = (b.y - a.y) / l; [a, b].forEach(function (p) { var s = p.vx * dx + p.vy * dy < 0 ? -1 : 1; p.vx += dx * s; p.vy += dy * s; }); });
    var T = function (g, c, x, y, z, rx, rz) { var m = new T3.Matrix4().makeTranslation(x, y, z); if (rx) m.multiply(new T3.Matrix4().makeRotationX(rx)); if (rz) m.multiply(new T3.Matrix4().makeRotationZ(rz)); return [g, c, m]; };
    // local axes: the wires run along x, the cross-arm along z
    var make = function (kind, tf) {
      var wood = !kind, col = wood ? [0.3, 0.22, 0.15] : [0.6, 0.59, 0.56], steel = [0.45, 0.47, 0.48], glass = [0.32, 0.2, 0.14];
      var L = [T(new T3.CylinderGeometry(wood ? 0.11 : 0.12, wood ? 0.17 : 0.21, 11.6, 9), col, 0, 4.9, 0), T(new T3.BoxGeometry(0.1, 0.12, 2.5), wood ? [0.34, 0.26, 0.18] : steel, 0.14, ARM, 0), T(new T3.BoxGeometry(0.04, 0.05, 1.1), steel, 0.14, ARM - 0.36, 0.45, 0.72), T(new T3.BoxGeometry(0.04, 0.05, 1.1), steel, 0.14, ARM - 0.36, -0.45, -0.72)];
      OFF.forEach(function (z, k) { L.push(T(new T3.CylinderGeometry(0.05, 0.08, 0.2, 7), glass, 0.14, TOP - 0.1, z), T(new T3.CylinderGeometry(0.09, 0.09, 0.03, 7), glass, 0.14, TOP - 0.12, z)); });
      L.push(T(new T3.BoxGeometry(0.02, 0.3, 0.22), [0.8, 0.62, 0.08], -0.2, 2.1, 0));            // the yellow warning plate
      if (tf) { L.push(T(new T3.CylinderGeometry(0.36, 0.36, 0.95, 12), [0.5, 0.52, 0.51], 0.6, 7.7, 0), T(new T3.CylinderGeometry(0.39, 0.39, 0.06, 12), steel, 0.6, 8.2, 0), T(new T3.BoxGeometry(0.75, 0.08, 0.5), steel, 0.4, 7.18, 0), T(new T3.BoxGeometry(0.28, 0.75, 0.5), [0.56, 0.58, 0.55], 0.28, 3.3, 0)); [-0.16, 0, 0.16].forEach(function (z) { L.push(T(new T3.CylinderGeometry(0.03, 0.05, 0.26, 6), glass, 0.6, 8.35, z)); }); }
      return ctx.mergeParts(L);
    };
    var pools = {}, get = function (k, t) { var id = 'power:' + k + t; return pools[id] || (pools[id] = ctx.kitPool(id, function () { return make(k, t); }, null, 520, sh)); };
    P.forEach(function (p) { p.a = Math.atan2(p.vy, p.vx); p.z = H(p.x, p.y); var im = get(p.kind, p.tf); if (im) im.addAt(p.x, p.y, p.z, p.a); ctx.addObs(p.x, p.y, 0, 0.2, 0.2, 99); });
    // wires in tiles, so the far ones are not drawn; each span hangs in a parabola
    var tiles = new Map(), S = 400, mat = new T3.LineBasicMaterial({ color: 0x26282a }), add = function (a, b, off, z, sag) {
      var L = Math.hypot(b.x - a.x, b.y - a.y), n = ctx.TOUCH ? 5 : 9, s = Math.cos(a.a) * Math.cos(b.a) + Math.sin(a.a) * Math.sin(b.a) < 0 ? -1 : 1, end = function (p, o) { return [p.x - Math.sin(p.a) * o + Math.cos(p.a) * 0.14, p.y + Math.cos(p.a) * o + Math.sin(p.a) * 0.14, p.z + z]; }, A = end(a, off), B = end(b, off * s), key = Math.floor((a.x + b.x) / 2 / S) + ',' + Math.floor((a.y + b.y) / 2 / S), v = tiles.get(key), prev = null;
      if (!v) tiles.set(key, v = []);
      for (var k = 0; k <= n; k++) { var t = k / n, q = [A[0] + (B[0] - A[0]) * t, A[2] + (B[2] - A[2]) * t - L * sag * 4 * t * (1 - t), -(A[1] + (B[1] - A[1]) * t)]; if (prev) v.push(prev[0], prev[1], prev[2], q[0], q[1], q[2]); prev = q; }
    };
    W.wires.forEach(function (w) { var a = P[w[0]], b = P[w[1]]; OFF.forEach(function (o) { add(a, b, o, TOP, 0.016); }); if (a.kind && b.kind) add(a, b, 0.16, 8.6, 0.02); });
    var L = []; tiles.forEach(function (v, k) { var g = new T3.BufferGeometry(); g.setAttribute('position', new T3.Float32BufferAttribute(v, 3)); g.computeBoundingSphere(); var m = new T3.LineSegments(g, mat); m.matrixAutoUpdate = false; ctx.scene.add(m); L.push(m); });
    var FAR = ctx.TOUCH ? 380 : 650, tick = function (dt, px, py) { for (var i = 0; i < L.length; i++) { var s = L[i].geometry.boundingSphere; L[i].visible = px < 4000 && Math.hypot(s.center.x - px, -s.center.z - py) < FAR + s.radius; } }; ctx.tick.push(tick);
    // cabinets: never in front of a gate or a drive
    var cab = ctx.kitPool('power:cab', function () { var g = [0.6, 0.62, 0.58], d = [0.42, 0.44, 0.42]; return ctx.mergeParts([T(new T3.BoxGeometry(0.4, 1.15, 1.05), g, 0, 0.7, 0), T(new T3.BoxGeometry(0.46, 0.06, 1.13), d, 0, 1.3, 0), T(new T3.BoxGeometry(0.44, 0.16, 1.09), [0.5, 0.49, 0.46], 0, 0.06, 0), T(new T3.BoxGeometry(0.01, 1.0, 0.02), d, 0.202, 0.72, 0), T(new T3.BoxGeometry(0.012, 0.16, 0.16), [0.82, 0.64, 0.08], 0.202, 1.0, 0.26), T(new T3.BoxGeometry(0.03, 0.12, 0.03), [0.2, 0.2, 0.2], 0.21, 0.75, 0.07)]); }, null, 190, sh), n = 0;
    if (cab) W.cabinets.forEach(function (c) {
      for (var i = 0; i < ctx.LOTS.length; i++) { var t = ctx.LOTS[i], x = c[0] - t.ox, y = c[1] - t.oy; if (Math.abs(x) > 45 || Math.abs(y) > 45) continue; var lf = x * t.fx + y * t.fy, ls = x * t.sx + y * t.sy; if (lf > t.F - 1 && lf < t.F + 9 && (Math.abs(ls - t.ds) < 2 || (t.drive && Math.abs(ls - t.drive.tc) < 3))) return; }
      if (ctx.inYard(c[0], c[1], 0.2) || ctx.nearObs(c[0], c[1], 0.5)) return;
      cab.addAt(c[0], c[1], H(c[0], c[1]) + (window.STREETS && window.STREETS.built ? window.STREETS.offset(c[0], c[1]) : 0.14), c[2]); ctx.addObs(c[0], c[1], c[2], 0.22, 0.54, 1.3); n++;
    });
    console.info('[power]', P.length, 'poles (' + W.mapped + ' mapped),', W.wires.length, 'spans,', n, 'cabinets'); ENG.setStatus('power', 'ready');
  };
})();
