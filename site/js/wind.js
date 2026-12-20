// wind.js -> window.WIND: wind in the trees, driven by FastNoise Lite (js/noise.js).
// Trees and bushes get their own copy of the kit material whose vertex shader bends each instance with the wind:
// a slow lean, a sway and a small leaf flutter, all scaled by height above the trunk base so the base never moves.
// Gust strength travels over the town as a seamless noise tile sampled in the vertex shader (where the GPU allows it),
// and the overall strength and direction drift slowly with NOISE fields. No extra draw calls, no CPU work per tree.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  var WIND = window.WIND = ENG.register('wind', { ready: false, strength: 0.6, dirX: 0.92, dirY: 0.38, scale: 1 });
  if (!ENG.enabled('wind')) { ENG.setStatus('wind', 'off'); return; }
  ENG.on('boot', function (B) {
    var THREE = B.THREE, NOISE = window.NOISE;
    if (!NOISE || !NOISE.ok) { ENG.setStatus('wind', 'failed: noise module missing'); return; }
    var useTex = B.renderer.capabilities.maxVertexTextures > 0;
    var U = { t: { value: 0 }, w: { value: new THREE.Vector3(0.92, -0.38, 0.6) }, map: { value: useTex ? NOISE.texture(64, [{ seed: 61, type: 'simplex', freq: 3, octaves: 2 }]) : null } };
    var strN = NOISE.make({ seed: 8101, type: 'simplex', freq: 1 }), dirN = NOISE.make({ seed: 8102, type: 'simplex', freq: 1 });
    var HEAD = 'uniform float uWindT;\nuniform vec3 uWind;\n' + (useTex ? 'uniform sampler2D uWindMap;\n' : '');
    var BODY = [
      '#ifdef USE_INSTANCING',
      '{',
      '  vec3 wBase = instanceMatrix[3].xyz;',
      '  float wS2 = dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz);',
      '  float wH = transformed.y * length(instanceMatrix[1].xyz);',
      '  float wK = smoothstep(0.5, 7.5, wH); wK *= 0.45 + 0.55 * wK;',
      '  float wG = uWind.z;',
      useTex ? '  wG *= 0.3 + 1.4 * texture2D(uWindMap, wBase.xz * 0.004 - uWind.xy * (uWindT * 0.03)).r;' : '',
      '  float wP = wBase.x * 0.37 + wBase.z * 0.29;',
      '  float wSw = 0.35 + sin(uWindT * 1.1 + wP) * 0.55 + sin(uWindT * 2.3 + wP * 1.7) * 0.25;',
      '  float wF = sin(uWindT * 4.7 + transformed.x * 2.1 + transformed.z * 1.7 + transformed.y * 1.3 + wP);',
      '  vec2 wO = uWind.xy * (wSw * wG * wK * 0.24) + vec2(wF, -wF) * (0.02 * wK * wG);',
      '  transformed += (vec3(wO.x, -0.12 * dot(wO, wO), wO.y) * mat3(instanceMatrix)) / wS2;',
      '}',
      '#endif'
    ].join('\n');
    // the game asks for the tree material once, while it builds the tree pools
    ENG.h.treeMaterial = function (base) {
      var m = base.clone(); m.name = 'treeWind';
      m.onBeforeCompile = function (sh) {
        sh.uniforms.uWindT = U.t; sh.uniforms.uWind = U.w; if (useTex) sh.uniforms.uWindMap = U.map;
        sh.vertexShader = HEAD + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + BODY);
      };
      WIND.material = m; return m;
    };
    ENG.on('frame', function (dt) {
      var t = U.t.value += Math.min(dt, 0.1);
      // overall strength: calm spells and windy spells a minute or two long; direction wanders around east-north-east
      var s = 0.55 + 0.4 * strN.GetNoise(t * 0.011, 3.7) + 0.15 * strN.GetNoise(t * 0.07, 11.3), a = 0.39 + 0.7 * dirN.GetNoise(t * 0.006, 1.9);
      WIND.strength = s = Math.max(0.08, s) * WIND.scale; WIND.dirX = Math.cos(a); WIND.dirY = Math.sin(a);
      U.w.value.set(WIND.dirX, -WIND.dirY, s);            // game (x east, y north) -> three.js (x, -y)
    });
    WIND.ready = true; ENG.setStatus('wind', 'ready');
  });
})();
