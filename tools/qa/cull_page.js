// Runs inside the game page (cull_check.js loads it; it can also be pasted into the browser's console: await cullCheck()).
// At several places and directions: no pool that is skipped may have even one instance inside the view (or inside the shadowed square), and the
// picture with the skipping may differ from the one without it no more than the same picture drawn twice does. Also reports what the skipping saves.
window.cullCheck = async function (places = 10, dirs = 4) {
  const g = __game, R = g.renderer, S = g.scene, cam = g.camera, P = g.player, W = 480, H = 270, rt = new THREE.WebGLRenderTarget(W, H), F = THREE.Frustum.prototype, cull = F.intersectsObject;
  const all = function (o) { return o.cullBoxes ? true : cull.call(this, o); }, wait = ms => new Promise(r => setTimeout(r, ms)), med = a => a.sort((x, y) => x - y)[a.length >> 1];
  const keep = { x: P.x, y: P.y, p: cam.position.clone(), q: cam.quaternion.clone() }, out = { views: 0, different: 0, worst: 0, noise: 0, skipped: 0, missed: 0, drawsAll: 0, draws: 0, msAll: 0, ms: 0 };
  const shot = () => { const old = R.getRenderTarget(), ar = R.info.autoReset; R.info.autoReset = false; R.info.reset(); R.setRenderTarget(rt); R.clear(); const t = performance.now(); R.render(S, cam); const ms = performance.now() - t, px = new Uint8Array(W * H * 4); R.readRenderTargetPixels(rt, 0, 0, W, H, px); R.setRenderTarget(old); const n = R.info.render.calls; R.info.autoReset = ar; return { px, ms, n }; };
  const M4 = new THREE.Matrix4(), sp = new THREE.Sphere(), fr = new THREE.Frustum();
  const exact = f => S.traverseVisible(m => { if (!m.cullBoxes || !m.count || cull.call(f, m)) return; out.skipped++; const ge = m.geometry; if (!ge.boundingSphere) ge.computeBoundingSphere(); for (let i = 0; i < m.count; i++) { m.getMatrixAt(i, M4); if (f.intersectsSphere(sp.copy(ge.boundingSphere).applyMatrix4(M4))) { out.missed++; return; } } });
  const nodes = g.DRIVE.nodes || g.DRIVE, L = Array.isArray(nodes) ? nodes : [...nodes.values()];
  for (let i = 0; i < places; i++) {
    const n = L[Math.floor((i + 0.5) / places * L.length)]; P.x = n.x; P.y = n.y; await wait(700);            // the running game fills the pools around the new place
    const h = g.H(n.x, n.y);
    for (let d = 0; d < dirs; d++) {
      const a = d / dirs * 6.283 + i; cam.position.set(n.x, h + 2.4 + (d % 2) * 12, -n.y); cam.lookAt(n.x + Math.cos(a) * 30, h + 1, -(n.y + Math.sin(a) * 30)); cam.updateMatrixWorld();
      g.sun.target.position.set(n.x + Math.cos(a) * 40, h, -(n.y + Math.sin(a) * 40)); g.sun.position.copy(g.sun.target.position).add(new THREE.Vector3(160, 210, 120)); g.sun.updateMatrixWorld(); g.sun.target.updateMatrixWorld();
      const A = [], B = []; let a0, a1, b1; for (let k = 0; k < 5; k++) { F.intersectsObject = all; a0 = shot(); a1 = shot(); A.push(a1.ms); F.intersectsObject = cull; b1 = shot(); B.push(b1.ms); }
      exact(fr.setFromProjectionMatrix(M4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse))); exact(g.sun.shadow.getFrustum());
      const diff = (u, v) => { let n = 0; for (let k = 0; k < u.length; k++) if (Math.abs(u[k] - v[k]) > 2) n++; return n; }, bad = diff(a1.px, b1.px); out.noise = Math.max(out.noise, diff(a0.px, a1.px)); out.views++;            // noise: the same picture drawn twice
      if (bad) out.different++; out.worst = Math.max(out.worst, bad); out.drawsAll += a1.n; out.draws += b1.n; out.msAll += med(A); out.ms += med(B);
    }
  }
  for (const k of ['drawsAll', 'draws', 'msAll', 'ms']) out[k] = +(out[k] / out.views).toFixed(2);
  P.x = keep.x; P.y = keep.y; cam.position.copy(keep.p); cam.quaternion.copy(keep.q); rt.dispose(); return out;
};
