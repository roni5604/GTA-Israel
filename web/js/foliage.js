// foliage.js -> window.FOLIAGE: leaves for the low-polygon crowns, bushes and hedges.
// The tree kit draws a crown as a few smooth facets. This adds clumps of leaves in the fragment shader: light and dark leaf
// groups from two scales of 3D noise, and holes near the outline so the silhouette is ragged instead of a polygon.
// Bark, pots and walls keep their look: only leaf and blossom colours are treated. Written for this game; nothing copied.
(function () {
  'use strict';
  var U = { fCam: { value: null } }, LOW = window.ENG && window.ENG.tier === 'low';
  var V = '#include <project_vertex>\n { vec4 fp = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\n fp = instanceMatrix * fp;\n#endif\n vLeafP = (modelMatrix * fp).xyz; }\n';
  var F = [
    'varying vec3 vLeafP; uniform vec3 fCam;',
    'float lH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }',
    'float lN(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);',
    '  return mix(mix(mix(lH(i), lH(i + vec3(1, 0, 0)), f.x), mix(lH(i + vec3(0, 1, 0)), lH(i + vec3(1, 1, 0)), f.x), f.y), mix(mix(lH(i + vec3(0, 0, 1)), lH(i + vec3(1, 0, 1)), f.x), mix(lH(i + vec3(0, 1, 1)), lH(i + vec3(1, 1, 1)), f.x), f.y), f.z); }', ''].join('\n');
  var M = [
    '  { vec3 lc = vColor; float leaf = max(step(lc.r * 1.04, lc.g), max(step(lc.g * 1.15, lc.b), step(lc.g * 2.6, lc.r)));',
    '    if (leaf > 0.5) { vec3 V = fCam - vLeafP; float dl = length(V), px = max(length(fwidth(vLeafP)), 1e-4); vec3 q = vLeafP + vec3(0.0, 0.25 * sin(vLeafP.x * 3.0), 0.0);',
    '      float big = lN(q * 3.1), kf = 1.0 - smoothstep(0.035, 0.12, px), fine = kf > 0.0 ? lN(q * vec3(19.0, 15.0, 19.0) + big * 3.0) : 0.5; fine = mix(0.5, fine, kf);',
    '      float n = big * 0.45 + fine * 0.55; diffuseColor.rgb *= 0.4 + 1.2 * smoothstep(0.25, 0.75, n); diffuseColor.rgb += lc * vec3(0.35, 0.4, 0.05) * smoothstep(0.66, 0.9, fine) * kf;',
    LOW ? '' : '      vec3 Nf = normalize(cross(dFdx(vLeafP), dFdy(vLeafP))); float nd = abs(dot(Nf, V / dl)); float cut = (1.0 - smoothstep(0.1, 0.62, nd)) * 0.6 + 0.12; if (dl > 1.2 && mix(big, fine, 0.6) < cut * (0.45 + 0.55 * kf)) discard;',
    '    } }', ''].join('\n');
  function patch(mat) {
    var inner = Object.prototype.hasOwnProperty.call(mat, 'onBeforeCompile') ? mat.onBeforeCompile : null, k0 = (inner ? String(inner).length : 0) + '';
    mat.onBeforeCompile = function (sh, r) {
      if (inner) inner.call(mat, sh, r); sh.uniforms.fCam = U.fCam;
      sh.vertexShader = 'varying vec3 vLeafP;\n' + sh.vertexShader.replace('#include <project_vertex>', V);
      sh.fragmentShader = F + sh.fragmentShader.replace('#include <alphamap_fragment>', M + '#include <alphamap_fragment>');
    };
    mat.customProgramCacheKey = function () { return 'leaf-' + k0; }; mat.extensions = { derivatives: true }; return mat;
  }
  window.ENG.on('frame', function () { var b = window.ENG.boot; if (b && b.camera) U.fCam.value.copy(b.camera.position); });
  U.fCam.value = new window.THREE.Vector3(); window.FOLIAGE = { patch: patch };
})();
