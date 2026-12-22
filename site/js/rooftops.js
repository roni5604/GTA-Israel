// rooftops.js -> window.ROOFTOPS(ctx): what stands on flat roofs in Israel: rows of solar panels, air-conditioning units, vents, a stair hut.
// Only on the larger flat roofs (apartment blocks, schools, shops, workshops); family houses keep their own water heaters. ?off=rooftops
(function () {
  'use strict';
  var ENG = window.ENG, T3 = window.THREE; if (!ENG || !T3 || !ENG.enabled('rooftops')) return; ENG.register('rooftops', {});
  window.ROOFTOPS = function (ctx) {
    var box = function (w, h, d, c, x, y, z, rx) { var m = new T3.Matrix4().makeTranslation(x || 0, y || 0, z || 0); if (rx) m.multiply(new T3.Matrix4().makeRotationX(rx)); return [new T3.BoxGeometry(w, h, d), c, m]; }, sh = { shadow: !ctx.TOUCH, receive: true };
    var pv = ctx.kitPool('roof:pv', function () { var L = [box(3.9, 0.05, 1.0, [0.05, 0.08, 0.16], 0, 0.42, 0, 0.32)]; for (var k = 0; k < 5; k++) L.push(box(0.035, 0.056, 1.01, [0.55, 0.57, 0.6], -1.95 + k * 0.975, 0.423, 0, 0.32)); [-1.6, 1.6].forEach(function (x) { L.push(box(0.05, 0.56, 0.05, [0.5, 0.52, 0.54], x, 0.28, -0.42), box(0.05, 0.26, 0.05, [0.5, 0.52, 0.54], x, 0.13, 0.42)); }); return ctx.mergeParts(L); }, null, 330, sh);
    var ac = ctx.kitPool('roof:ac', function () { var L = [box(1.5, 1.15, 0.95, [0.62, 0.62, 0.6], 0, 0.68, 0), box(1.56, 0.1, 1.0, [0.3, 0.3, 0.3], 0, 0.06, 0), box(0.86, 0.86, 0.03, [0.13, 0.13, 0.14], 0, 0.7, 0.485)]; L.push([new T3.CylinderGeometry(0.36, 0.36, 0.06, 14), [0.2, 0.2, 0.21], new T3.Matrix4().makeTranslation(0, 1.28, 0)]); return ctx.mergeParts(L); }, null, 260, sh);
    var vent = ctx.kitPool('roof:vent', function () { return ctx.mergeParts([[new T3.CylinderGeometry(0.16, 0.16, 0.7, 8), [0.6, 0.6, 0.58], new T3.Matrix4().makeTranslation(0, 0.35, 0)], [new T3.ConeGeometry(0.28, 0.2, 8), [0.5, 0.5, 0.49], new T3.Matrix4().makeTranslation(0, 0.8, 0)]]); }, null, 170, sh);
    var hut = ctx.kitPool('roof:hut', function () { return ctx.mergeParts([box(3.2, 2.4, 3.8, [0.68, 0.66, 0.6], 0, 1.2, 0), box(3.5, 0.14, 4.1, [0.55, 0.54, 0.51], 0, 2.45, 0), box(0.95, 2, 0.06, [0.28, 0.32, 0.36], 0.4, 1.02, 1.92)]); }, null, 420, sh);
    if (!pv || !ac) return; var n = 0, edge = function (P, x, y) { var m = 1e9; for (var i = 0; i < P.length; i++) { var a = P[i], b = P[(i + 1) % P.length], ex = b[0] - a[0], ey = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (y - a[1]) * ey) / (ex * ex + ey * ey || 1))); m = Math.min(m, Math.hypot(x - a[0] - ex * t, y - a[1] - ey * t)); } return m; };
    ctx.W.buildings.forEach(function (b) {
      if (b.roof === 'tile' || b.area < 230 || b.kind === 'shed' || b.kind === 'greenhouse' || b.kind === 'house' || !b.obb || b.skip) return; var R = ctx.seeded(ctx.hash32('rt' + b.id)), P = b.poly, o = b.obb, z = b.ground + b.height + 0.02, ang = Math.atan2(o[3], o[2]), used = [];
      var fit = function (x, y, r) { if (!ctx.pointInPoly(x, y, P) || edge(P, x, y) < r + 0.7) return false; for (var u of used) if (Math.hypot(u[0] - x, u[1] - y) < u[2] + r) return false; return true; }, at = function (u, v) { return [o[0] + o[2] * u - o[3] * v, o[1] + o[3] * u + o[2] * v]; };
      if (b.floors > 1 && b.kind !== 'industrial') for (var k = 0; k < 6; k++) { var q = at((R() - 0.5) * o[4] * 1.2, (R() - 0.5) * o[5] * 0.8); if (fit(q[0], q[1], 2.4)) { hut.addAt(q[0], q[1], z, ang); used.push([q[0], q[1], 2.9]); break; } }
      var na = Math.min(9, 1 + Math.floor(b.area / 170)); for (k = 0; k < na * 2 && na; k++) { q = at((R() - 0.5) * o[4] * 1.8, (R() - 0.5) * o[5] * 1.7); if (fit(q[0], q[1], 1)) { (R() < 0.62 ? ac : vent).addAt(q[0], q[1], z, ang + (R() < 0.5 ? 0 : Math.PI / 2)); used.push([q[0], q[1], 1.2]); na--; } }
      if (R() < (b.kind === 'industrial' ? 0.75 : 0.5)) {            // solar panels look south; the rows follow the building
        var a0 = ang; while (a0 > Math.PI / 4) a0 -= Math.PI / 2; while (a0 < -Math.PI / 4) a0 += Math.PI / 2; var c = Math.cos(a0), s = Math.sin(a0), D = Math.max(o[4], o[5]), cap = ctx.TOUCH ? 40 : 130;
        for (var v = -D; v < D && cap; v += 1.75) for (var u = -D; u < D && cap; u += 4.05) { var x = o[0] + c * u - s * v, y = o[1] + s * u + c * v; if (!fit(x, y, 0.4) || !fit(x + c * 1.95, y + s * 1.95, 0.3) || !fit(x - c * 1.95, y - s * 1.95, 0.3)) continue; pv.addAt(x, y, z, a0); cap--; n++; }
      }
    });
    console.info('[rooftops]', n, 'solar rows'); ENG.setStatus('rooftops', 'ready');
  };
})();
