// surface.js -> window.SURF: surface detail for the game's flat-coloured materials.
//  - Textures: tileable albedo + normal + height sets baked offline with Material Maker (RodZill4/material-maker, MIT) from the
//    node graphs in tools/materials/*.ptex (tools/materials/bake.sh writes web/tex/).
//  - Terrain shading: techniques ported from Terrain3D (TokisanGames/Terrain3D, MIT, src/shaders/*.glsl at commit ea9067b,
//    Copyright (c) 2023-2026 Cory Petkovsek, Roope Palmroos, and Contributors): texture blending by a control map with height
//    blending, the slope auto-shader, detiling (random rotation and shift per texture cell), dual scaling and macro variation.
// Nothing in the world is rebuilt: the existing Lambert materials get extra shader code through onBeforeCompile. The game
// announces its materials with ENG.emit('material', mat, kind, info) (see docs/libs/surface.md for the kinds).
// If the textures do not load, every material stays exactly as it was.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  var SURF = window.SURF = ENG.register('surface', { ready: false, kinds: {}, stats: { patched: 0, ctlMs: 0, ctlMaps: 0 } });
  if (!ENG.enabled('surface')) { ENG.setStatus('surface', 'off'); return; }
  var T3 = window.THREE, LOW = ENG.tier === 'low', TEX = {}, META = null, MACRO = null, queue = [];
  var NAMES = ['asphalt', 'pavers', 'stone', 'plaster', 'rooftiles', 'grass', 'soil', 'rock', 'gravel', 'concrete'];
  // shared uniforms (the same objects go into every patched shader): sun direction in world space, detail fade distances
  var U = { sSun: { value: null }, sCam: { value: null }, sFade: { value: null }, sGround: { value: null } };

  // ---- loading (before the world is built) ----
  function loadImg(src) {
    return new Promise(function (res, rej) { var im = new Image(); im.onload = function () { res(im); }; im.onerror = function () { rej(new Error('texture failed: ' + src)); }; im.src = src; });
  }
  function makeTex(im) {
    var src = im;
    if (LOW && im.width > 256) { var c = document.createElement('canvas'); c.width = c.height = 256; c.getContext('2d').drawImage(im, 0, 0, 256, 256); src = c; }            // phones: half size on the GPU
    var t = new T3.Texture(src); t.wrapS = t.wrapT = T3.RepeatWrapping; t.anisotropy = LOW ? 2 : 8; t.needsUpdate = true; return t;
  }
  async function load() {
    T3 = window.THREE; if (!T3) throw new Error('no THREE');
    U.sSun.value = new T3.Vector3(0.4, 0.8, 0.3).normalize(); U.sCam.value = new T3.Vector3(); U.sFade.value = new T3.Vector4(LOW ? 14 : 45, LOW ? 40 : 140, 25, 95);
    U.sGround.value = new T3.Vector4(3.0, LOW ? 4.0 : 6.0, 1.0, 1.0);            // auto-shader slope, height blend sharpness, normal strength, macro strength
    META = (await ENG.load('tex/surface.json')).maps;
    var jobs = [];
    NAMES.forEach(function (n) {
      if (!META[n]) return;
      jobs.push(loadImg('tex/' + n + '_a.jpg').then(function (im) { TEX[n + 'A'] = makeTex(im); }));
      if (!LOW) jobs.push(loadImg('tex/' + n + '_n.jpg').then(function (im) { TEX[n + 'N'] = makeTex(im); }));
    });
    await Promise.all(jobs);
    // macro variation noise (Terrain3D macro_variation.glsl): two seamless noise fields at different sizes in red and green
    if (window.NOISE && window.NOISE.ok) MACRO = window.NOISE.texture(LOW ? 64 : 128, [{ seed: 401, freq: 3, octaves: 3 }, { seed: 77, freq: 7, octaves: 2 }]);
    else { MACRO = new T3.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, T3.RGBAFormat); MACRO.needsUpdate = true; }
    MACRO.wrapS = MACRO.wrapT = T3.RepeatWrapping;
    SURF.ready = true; SURF.tex = TEX; SURF.meta = META;
    queue.splice(0).forEach(function (q) { patch(q[0], q[1], q[2]); q[0].needsUpdate = true; });
  }
  ENG.before(function () { return ENG.start('surface', load); });

  // ---- GLSL ----
  var V_PARS = 'varying vec3 vSurfP;\nvarying vec3 vSurfN;\n';
  var V_MAIN = '#include <worldpos_vertex>\n{ vec4 sp = vec4(transformed, 1.0); vec3 sn = objectNormal;\n#ifdef USE_INSTANCING\n sp = instanceMatrix * sp; sn = mat3(instanceMatrix) * sn;\n#endif\n sp = modelMatrix * sp; vSurfP = sp.xyz; vSurfN = normalize(mat3(modelMatrix) * sn); }\n';
  var F_PARS = [
    'varying vec3 vSurfP;', 'varying vec3 vSurfN;', 'uniform vec3 sSun;', 'uniform vec3 sCam;', 'uniform vec4 sFade;',            // sCam: three.js r128 does not set cameraPosition for Lambert materials
    'vec3 sLin(vec3 c) { return pow(c, vec3(2.2)); }',
    'vec3 sTN(vec4 n) { vec2 xy = n.xy * 2.0 - 1.0; return vec3(xy, sqrt(max(1.0 - dot(xy, xy), 0.0))); }',
    // albedo as a detail multiplier around 1.0: (albedo / mean albedo) ^ contrast
    'vec3 sMod(vec3 a, vec3 mean, float c) { return pow(max(sLin(a) / mean, vec3(0.03)), vec3(c)); }',
    'vec3 sMod(vec3 a, vec3 mean, float c, float lo) { return pow(max(sLin(a) / mean, vec3(lo)), vec3(c)); }',            // lo: how dark joints may get
    'vec3 sBend(vec3 N, vec3 T, vec3 B, vec3 tn, float k) { T = normalize(T - N * dot(N, T)); B = normalize(B - N * dot(N, B)); return normalize(T * tn.x * k + B * tn.y * k + N * tn.z); }',
    // Terrain3D main.glsl random() and rotate_vec2()
    'float sRand(vec2 xy) { return fract(sin(dot(xy, vec2(12.9898, 78.233))) * 43758.5453); }',
    'vec2 sRot(vec2 v, vec2 cs) { return vec2(cs.x * v.x + cs.y * v.y, cs.x * v.y - cs.y * v.x); }',
    // the sun's share of the light follows the bent normal; the vertex lighting of Lambert only knows the geometric normal
    'float sLitK(vec3 N, vec3 Np) { return clamp((max(dot(Np, sSun), 0.0) + 0.04) / (max(dot(N, sSun), 0.0) + 0.04), 0.0, 2.2); }',
    ''].join('\n');
  // detiling (high tier): two lattices of texture cells, the second turned 45 degrees and a little larger; every cell turns and
  // shifts the texture by its own random amount (Terrain3D accumulate_material: uv_center, id_detile, rotate_vec2), and the two
  // are blended by the distance to their cell borders and by height, so neither lattice's seams show.
  var F_DETILE = [
    'void sTap(sampler2D ta, sampler2D tn, vec2 uv, float seed, out vec3 a, out vec4 n, out float w) {',
    '  vec2 c = floor(uv + 0.5); float r = sRand(c + seed); vec2 cs = vec2(cos(r * 6.2832), sin(r * 6.2832));',
    '  vec2 tuv = sRot(uv - c, cs) + c + vec2(r, fract(r * 7.13));',
    '  a = texture2D(ta, tuv).rgb; n = texture2D(tn, tuv); vec2 nxy = n.xy * 2.0 - 1.0; n.xy = sRot(nxy, vec2(cs.x, -cs.y)) * 0.5 + 0.5;',
    '  vec2 e = abs(uv - c); w = 0.5 - max(e.x, e.y);', '}',
    'void sDetile(sampler2D ta, sampler2D tn, vec2 uv, out vec3 a, out vec4 n) {',
    '  vec3 a0, a1; vec4 n0, n1; float w0, w1;',
    '  sTap(ta, tn, uv, 0.0, a0, n0, w0);',
    '  vec2 cs45 = vec2(0.7071, 0.7071); vec2 uvb = sRot(uv, cs45) * 1.13 + 0.37;',
    '  sTap(ta, tn, uvb, 17.0, a1, n1, w1); vec2 nb = sRot(n1.xy * 2.0 - 1.0, vec2(cs45.x, -cs45.y)); n1.xy = nb * 0.5 + 0.5;',
    '  w0 = pow(w0 * 2.0 + n0.b * 0.35 + 0.01, 6.0); w1 = pow(w1 * 2.0 + n1.b * 0.35 + 0.01, 6.0); float s = 1.0 / (w0 + w1);',
    '  a = (a0 * w0 + a1 * w1) * s; n = (n0 * w0 + n1 * w1) * s;', '}', ''].join('\n');

  function vec3s(m, k) { var v = META[m].mean; return 'vec3(' + v.map(function (x) { return Math.max(0.004, x * (k || 1)).toFixed(4); }).join(', ') + ')'; }

  // ---- kinds: what each material gets ----
  // A plain surface: one texture set, a projection, a contrast for the albedo and a strength for the normal.
  // proj: 'top' (world x / north, for flat ground), 'uvwall' (the wall UVs, 4 m by 3 m per unit), 'box' (facing-based pick)
  var PLAIN = {
    'road:asphalt': { m: 'asphalt', s: 3.2, c: 0.45, n: 0.8, proj: 'top', cav: 0.25 },
    'road:walk': { m: 'pavers', s: 1.7, c: 0.45, lo: 0.5, n: 0.8, proj: 'top', cav: 0.3 },
    'road:path': { m: 'gravel', s: 1.6, c: 0.6, n: 0.9, proj: 'top', cav: 0.3 },
    'road:pav': { m: 'concrete', s: 2.5, c: 0.5, n: 0.6, proj: 'top', cav: 0.2 },
    'kit': { m: 'concrete', s: 2.0, c: 0.35, n: 0.5, proj: 'box', cav: 0.0 }
  };
  function plainCode(o) {
    var uv = o.proj === 'top' ? 'vec2(vSurfP.x, -vSurfP.z)' : o.proj === 'uvwall' ? 'vUv * vec2(4.0, 3.0)' : 'sbUV';
    var s = [
      '{ float sk = 1.0 - smoothstep(sFade.x, sFade.y, distance(vSurfP, sCam));',
      '  if (sk > 0.001) { vec3 N = normalize(vSurfN);',
      o.proj === 'box' ? '    vec3 an = abs(N); vec2 sbUV = an.y > max(an.x, an.z) ? vec2(vSurfP.x, -vSurfP.z) : an.x > an.z ? vec2(-vSurfP.z * sign(N.x), vSurfP.y) : vec2(vSurfP.x * sign(N.z), vSurfP.y);\n    vec3 T = an.y > max(an.x, an.z) ? vec3(1.0, 0.0, 0.0) : an.x > an.z ? vec3(0.0, 0.0, -sign(N.x)) : vec3(sign(N.z), 0.0, 0.0); vec3 B = an.y > max(an.x, an.z) ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 1.0, 0.0);'
        : o.proj === 'top' ? '    vec3 T = vec3(1.0, 0.0, 0.0), B = vec3(0.0, 0.0, -1.0);' : '    vec3 T = normalize(vec3(-N.z, 0.0, N.x)), B = vec3(0.0, 1.0, 0.0);',
      '    vec2 suv = ' + uv + ' / ' + o.s.toFixed(2) + ';',
      '    vec3 sa = texture2D(sA_' + o.m + ', suv).rgb; float sm = sk * sMask;',
      '    diffuseColor.rgb *= mix(vec3(1.0), sMod(sa, ' + vec3s(o.m) + ', ' + o.c.toFixed(2) + ', ' + (o.lo || 0.03).toFixed(2) + '), sm);'];
    if (TEX[o.m + 'N']) s.push(
      '    vec4 sn = texture2D(sN_' + o.m + ', suv); vec3 Np = sBend(N, T, B, sTN(sn), ' + o.n.toFixed(2) + ' * sm);',
      '    sLit = mix(1.0, sLitK(N, Np), sm); sAO = 1.0 - ' + o.cav.toFixed(2) + ' * sm * clamp(1.0 - sn.b * 1.6, 0.0, 1.0);');
    s.push('  } }');
    return s.join('\n');
  }
  // walls: plaster, or Jerusalem stone courses on the cream-coloured buildings, under the window facade (masked by the facade texture)
  function wallCode() {
    var hasN = !!TEX.stoneN;
    return [
      '{ float sk = 1.0 - smoothstep(sFade.x, sFade.y * 1.4, distance(vSurfP, sCam));',
      '  if (sk > 0.001) { vec3 N = normalize(vSurfN); vec3 T = normalize(vec3(-N.z, 0.0, N.x)), B = vec3(0.0, 1.0, 0.0);',
      '    float stone = step(0.085, vColor.g - vColor.b); float sm = sk * sMask; vec3 sa; vec4 sn = vec4(0.5, 0.5, 1.0, 0.6); vec3 Np = N;',
      '    if (stone > 0.5) { vec2 suv = vUv * vec2(4.0, 3.0) / vec2(3.3, 2.8); sa = texture2D(sA_stone, suv).rgb;',
      '      diffuseColor.rgb *= mix(vec3(1.0), sMod(sa, ' + vec3s('stone') + ', 0.5, 0.6), sm);',
      hasN ? '      sn = texture2D(sN_stone, suv); Np = sBend(N, T, B, sTN(sn), 0.9 * sm); sAO = 1.0 - 0.3 * sm * clamp(1.0 - sn.b * 1.8, 0.0, 1.0); }' : '    }',
      '    else { vec2 suv = vUv * vec2(4.0, 3.0) / 2.2; sa = texture2D(sA_plaster, suv).rgb;',
      '      diffuseColor.rgb *= mix(vec3(1.0), sMod(sa, ' + vec3s('plaster') + ', 0.45), sm);',
      TEX.plasterN ? '      sn = texture2D(sN_plaster, suv); Np = sBend(N, T, B, sTN(sn), 0.7 * sm); }' : '    }',
      '    sLit = mix(1.0, sLitK(N, Np), sm);',
      '  } }'].join('\n');
  }
  // roofs and the limestone skirt under houses (one mesh, vertex colours): tiles on red slopes, concrete on flat roofs, stone on walls
  function roofCode() {
    return [
      '{ float sk = 1.0 - smoothstep(sFade.x, sFade.y * 1.6, distance(vSurfP, sCam));',
      '  if (sk > 0.001) { vec3 N = normalize(vSurfN); if (!gl_FrontFacing) N = -N; vec3 T, B; vec2 suv; vec3 sa; vec4 sn = vec4(0.5, 0.5, 1.0, 0.6); float sm = sk;',
      '    if (abs(N.y) < 0.3) { T = normalize(vec3(-N.z, 0.0, N.x)); B = vec3(0.0, 1.0, 0.0); suv = vec2(dot(vSurfP, T), vSurfP.y) / vec2(3.3, 2.8);',
      '      sa = texture2D(sA_stone, suv).rgb; diffuseColor.rgb *= mix(vec3(1.0), sMod(sa, ' + vec3s('stone') + ', 0.5, 0.6), sm);' + (TEX.stoneN ? ' sn = texture2D(sN_stone, suv);' : '') + ' }',
      '    else if (N.y > 0.985 || vColor.r < vColor.g * 1.6) { T = vec3(1.0, 0.0, 0.0); B = vec3(0.0, 0.0, -1.0); suv = vec2(vSurfP.x, -vSurfP.z) / 2.5;',
      '      sa = texture2D(sA_concrete, suv).rgb; diffuseColor.rgb *= mix(vec3(1.0), sMod(sa, ' + vec3s('concrete') + ', 0.6), sm);' + (TEX.concreteN ? ' sn = texture2D(sN_concrete, suv);' : '') + ' }',
      '    else { vec2 d = normalize(N.xz); vec2 ac = vec2(-d.y, d.x); float sl = length(N.xz);',
      '      T = vec3(ac.x, 0.0, ac.y); B = vec3(-N.y * d.x, sl, -N.y * d.y);',
      '      suv = vec2(dot(vSurfP.xz, ac), -dot(vSurfP.xz, d) / max(N.y, 0.3)) / vec2(2.2, 1.9);',
      '      sa = texture2D(sA_rooftiles, suv).rgb; diffuseColor.rgb *= mix(vec3(1.0), sMod(sa, ' + vec3s('rooftiles') + ', 0.75, 0.3), sm);' + (TEX.rooftilesN ? ' sn = texture2D(sN_rooftiles, suv);' : '') + ' }',
      '    vec3 Np = sBend(N, T, B, sTN(sn), sm); sLit = mix(1.0, sLitK(N, Np), sm); sAO = 1.0 - 0.4 * sm * clamp(1.0 - sn.b * 1.6, 0.0, 1.0);',
      '  } }'].join('\n');
  }

  // ---- terrain (Terrain3D techniques) ----
  // Layers: control map red = lawn, green = soil (bare ground, farm, garden beds), blue = pavers (driveways, paths, parking),
  // alpha = gravel (forest floor, scrub); rock comes from the slope (auto-shader) and takes over soil and gravel.
  var LAYER = { grass: { s: 2.6, c: 0.75, det: true }, soil: { s: 4.2, c: 0.7, det: true, far: 3.2 }, pavers: { s: 1.7, c: 0.5, lo: 0.5 }, gravel: { s: 1.8, c: 0.7 }, rock: { s: 7.0, c: 0.8, farS: 1.0 } };
  function terrainPars() {
    var s = ['uniform sampler2D sMacro;', 'uniform vec4 sGround;'];            // sGround: auto-shader slope, height blend sharpness, normal strength, macro strength
    if (!LOW) s.push(F_DETILE);
    return s.join('\n');
  }
  function layerCode(name, wexpr, far) {
    var L = LAYER[name], hasN = !!TEX[name + 'N'] && !far, scale = (far ? L.s * (L.farS || L.far || 3) : L.s).toFixed(2), s = [];
    s.push('  if (' + wexpr + ' > 0.003) { vec2 luv = wp / ' + scale + '; vec3 a; vec4 n = vec4(0.5, 0.5, 1.0, 0.5);');
    if (hasN && L.det && !LOW) s.push('    sDetile(sA_' + name + ', sN_' + name + ', luv, a, n);');
    else { s.push('    a = texture2D(sA_' + name + ', luv).rgb;'); if (hasN) s.push('    n = texture2D(sN_' + name + ', luv);'); }
    if (L.far && !far && !LOW) s.push('    a = mix(a, texture2D(sA_' + name + ', wp / ' + (L.s * L.far).toFixed(2) + ').rgb, sFar);');            // Terrain3D dual scaling: the same texture at a larger scale far away
    // Terrain3D height blending: weight = (blend + height) ^ sharpness, times the blend
    s.push('    float hw = ' + wexpr + ' * pow(' + wexpr + ' + n.b, sGround.y); acc += sMod(a, ' + vec3s(name) + ', ' + L.c.toFixed(2) + ', ' + (L.lo || 0.03).toFixed(2) + ') * hw; nacc += n * hw; wsum += hw;' + (name === 'rock' ? ' rockA += sLin(a) * hw;' : '') + ' }');
    return s.join('\n');
  }
  function terrainCode(painted, far) {
    var s = [
      '{ float sDist = distance(vSurfP, sCam); float sk = 1.0 - smoothstep(sFade.x * 1.3, sFade.y * 1.5, sDist);',
      '  float sFar = smoothstep(sFade.z, sFade.w, sDist);',
      '  vec2 wp = vec2(vSurfP.x, -vSurfP.z); vec3 N = normalize(vSurfN);'];
    if (painted) s.push('  vec4 ctl = texture2D(sCtl, vUv);');
    else s.push(            // far chunks: the same classes from the vertex colour the game gives each terrain cell
      '  vec3 vc = vColor; float gr = smoothstep(1.06, 1.25, vc.g / max(vc.r, 0.01)); float grey = 1.0 - smoothstep(0.05, 0.12, max(vc.r, max(vc.g, vc.b)) - min(vc.r, min(vc.g, vc.b)));',
      '  float wet = step(vc.r + 0.05, vc.b); vec4 ctl = vec4(gr, (1.0 - gr) * (1.0 - grey), (1.0 - gr) * grey * 0.5, 0.0) * (1.0 - wet);');
    s.push(
      // Terrain3D auto_shader.glsl: auto_blend = clamp(auto_slope * 2 * (normal.y - 1) + 1, 0, 1); the overlay (rock) is 1 - that
      '  float rk = 1.0 - clamp(sGround.x * 2.0 * (N.y - 1.0) + 1.0, 0.0, 1.0); float wRock = rk * (ctl.g + ctl.a); ctl.g *= 1.0 - rk; ctl.a *= 1.0 - rk;',
      '  vec3 acc = vec3(0.0); vec4 nacc = vec4(0.0); float wsum = 0.0; vec3 rockA = vec3(0.0);',
      '  if (sk > 0.001) {');
    if (far) s.push(layerCode('grass', 'ctl.r', true), layerCode('soil', '(ctl.g + ctl.b)', true), layerCode('rock', 'wRock', true));
    else s.push(layerCode('grass', 'ctl.r'), layerCode('soil', 'ctl.g'), layerCode('pavers', 'ctl.b'), layerCode('gravel', 'ctl.a'), layerCode('rock', 'wRock'));
    s.push(
      '  }',
      '  if (wsum > 0.0) { float iw = 1.0 / wsum; vec3 md = acc * iw; diffuseColor.rgb *= mix(vec3(1.0), md, sk);',
      far ? '' : '    float rs = wRock / max(ctl.r + ctl.g + ctl.b + ctl.a + wRock, 0.001); diffuseColor.rgb = mix(diffuseColor.rgb, rockA * iw * 1.05, clamp(rs * 0.6, 0.0, 0.6) * sk);',            // far chunks: rock only as detail, so they keep the painted chunks\' brightness
      far ? '' : '    vec4 nn = nacc * iw; vec3 Np = sBend(N, vec3(1.0, 0.0, 0.0), vec3(0.0, 0.0, -1.0), sTN(nn), sGround.z * sk); sLit = mix(1.0, sLitK(N, Np), sk); sAO = 1.0 - 0.3 * sk * clamp(1.0 - nn.b * 1.6, 0.0, 1.0);',
      '  }',
      // Terrain3D macro_variation.glsl: two noise lookups tint the ground, less on steep slopes
      '  vec4 mac = texture2D(sMacro, wp / 700.0); vec3 macv = mix(vec3(1.0, 0.9, 0.78), vec3(1.0), mac.r) * mix(vec3(0.86, 0.97, 0.84), vec3(1.0), mac.g);',
      '  diffuseColor.rgb *= mix(vec3(1.0), macv, clamp(N.y + 0.333, 0.0, 1.0) * sGround.w);',
      '}');
    return s.join('\n');
  }

  // ---- control map: what the painted ground texture shows, as layer weights (red lawn, green soil, blue pavers, alpha gravel) ----
  // Made on the graphics card from the painted texture itself: reading the canvas back to memory stopped the game for a tenth of a second at every new chunk
  var CTLN = LOW ? 64 : 128, ctl3 = null, ctlLive = [];
  var CTL_FS = ['uniform sampler2D map; varying vec2 vUv;', 'void main() {', '  vec3 c = texture2D(map, vUv).rgb; float r = c.r, g = c.g, b = c.b, mx = max(r, max(g, b)), mn = min(r, min(g, b)), sat = (mx - mn) / max(mx, 0.004), lum = r * 0.3 + g * 0.59 + b * 0.11; vec4 o = vec4(0.0);',
    '  if (b > g + 0.039 && b > r) {}',                                                    // water, pools, tennis courts: no layer
    '  else if (g > r * 1.07 && g > b * 1.15) o.r = 1.0;',                                 // lawn, parks, pitches
    '  else if (r > g * 1.6) {}',                                                          // running track, painted courts
    '  else if (r > g * 1.25 && r > 0.549 && b > g * 0.75) o.b = 1.0;',                    // red pavers (driveways, terraces)
    '  else if (sat < 0.12 || (sat < 0.2 && lum > 0.72)) o.b = 1.0;',                      // grey and pale paving, parking
    '  else if (lum < 0.5 && g >= r * 0.93) o.a = 1.0;',                                   // forest floor, scrub
    '  else o.g = 1.0;',                                                                   // bare ground, farm, garden beds
    '  gl_FragColor = o;', '}'].join('\n');
  function controlDraw(q) { var R = ENG.boot.renderer, was = R.getRenderTarget(); ctl3.mat.uniforms.map.value = q.tex; R.setRenderTarget(q.rt); R.render(ctl3.scene, ctl3.cam); R.setRenderTarget(was); ctl3.mat.uniforms.map.value = null; }
  function controlMap(tex) {
    var t0 = performance.now();
    if (!ctl3) {
      ctl3 = { scene: new T3.Scene(), cam: new T3.OrthographicCamera(-1, 1, 1, -1, 0, 1), mat: new T3.ShaderMaterial({ uniforms: { map: { value: null } }, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: CTL_FS, blending: T3.NoBlending, depthTest: false, depthWrite: false }) };
      var m = new T3.Mesh(new T3.PlaneGeometry(2, 2), ctl3.mat); m.frustumCulled = false; ctl3.scene.add(m);
      ENG.boot.renderer.domElement.addEventListener('webglcontextrestored', function () { setTimeout(function () { ctlLive.forEach(controlDraw); }, 0); });            // the painted canvases are still there, these maps are not
    }
    var q = { tex: tex, rt: new T3.WebGLRenderTarget(CTLN, CTLN, { magFilter: T3.LinearFilter, minFilter: T3.LinearFilter, generateMipmaps: false, depthBuffer: false, stencilBuffer: false }) };
    controlDraw(q); ctlLive.push(q); SURF.stats.ctlMs += performance.now() - t0; SURF.stats.ctlMaps++;
    return q;
  }

  // ---- patching a material ----
  function samplerList(code) {
    var out = [], re = /s([AN])_([a-z]+)/g, m, seen = {};
    while ((m = re.exec(code))) { var k = m[0]; if (seen[k]) continue; seen[k] = 1; out.push([k, TEX[m[2] + m[1]]]); }
    return out;
  }
  function patch(mat, kind, info) {
    var painted = kind === 'ground', far = kind === 'groundFar', ground = painted || far, code, pars = F_PARS;
    if (ground) {
      if (LOW && far) return false;            // phones: far ground stays as it is
      code = terrainCode(painted, far); pars += terrainPars();
    } else if (PLAIN[kind]) { if (LOW && kind === 'kit') return false; code = plainCode(PLAIN[kind]); }
    else if (kind === 'wall') code = wallCode();
    else if (kind === 'roof') code = roofCode();
    else return false;
    var samp = samplerList(code), miss = samp.filter(function (q) { return !q[1]; });
    if (miss.length) { console.warn('[surface] missing textures for', kind, miss.map(function (q) { return q[0]; })); return false; }
    var decl = samp.map(function (q) { return 'uniform sampler2D ' + q[0] + ';'; }).join('\n') + '\n';
    var ctl = painted && info && info.tex && info.tex.image ? controlMap(info.tex) : null;
    if (painted && !ctl) return false;
    var key = 'surf-' + kind + '-' + ENG.tier;
    mat.onBeforeCompile = function (sh) {
      sh.uniforms.sSun = U.sSun; sh.uniforms.sCam = U.sCam; sh.uniforms.sFade = U.sFade;
      samp.forEach(function (q) { sh.uniforms[q[0]] = { value: q[1] }; });
      if (ground) { sh.uniforms.sMacro = { value: MACRO }; sh.uniforms.sGround = U.sGround; }
      if (ctl) sh.uniforms.sCtl = { value: ctl.rt.texture };
      sh.vertexShader = V_PARS + sh.vertexShader.replace('#include <worldpos_vertex>', V_MAIN);
      sh.fragmentShader = pars + decl + (ctl ? 'uniform sampler2D sCtl;\n' : '') + sh.fragmentShader
        .replace('#include <map_fragment>', '#include <map_fragment>\n  float sMask = 1.0;\n#ifdef USE_MAP\n  sMask = ' + (kind === 'wall' ? 'smoothstep(0.62, 0.8, min(texelColor.r, min(texelColor.g, texelColor.b)))' : '1.0') + ';\n#endif\n')
        .replace('#include <color_fragment>', '#include <color_fragment>\n  float sLit = 1.0, sAO = 1.0;\n' + code + '\n')
        .replace('#include <aomap_fragment>', '  reflectedLight.directDiffuse *= sLit * mix(1.0, sAO, 0.5); reflectedLight.indirectDiffuse *= sAO;\n#include <aomap_fragment>');
    };
    mat.customProgramCacheKey = function () { return key; };
    if (ctl) mat.addEventListener('dispose', function () { ctl.rt.dispose(); var i = ctlLive.indexOf(ctl); if (i >= 0) ctlLive.splice(i, 1); });
    mat.userData.surf = kind; SURF.stats.patched++; SURF.kinds[kind] = (SURF.kinds[kind] || 0) + 1;
    return true;
  }

  // the game announces its materials: ENG.emit('material', mat, kind, info)
  ENG.on('material', function (mat, kind, info) {
    if (!mat || !kind) return;
    if (!SURF.ready) { if (ENG.status.surface === 'loading') queue.push([mat, kind, info]); return; }
    if (patch(mat, kind, info) && mat.version > 0) mat.needsUpdate = true;
  });

  // ---- per frame: sun direction for the bent normals ----
  var sunDir = null;
  ENG.on('frame', function () {
    var b = ENG.boot; if (!SURF.ready || !b || !b.sun) return;
    if (!sunDir) sunDir = new T3.Vector3();
    sunDir.copy(b.sun.position).sub(b.sun.target.position).normalize(); U.sSun.value.copy(sunDir);
    U.sCam.value.copy(b.camera.position);
  });

  // texture samples per pixel, for the notes (see docs/libs/surface.md)
  SURF.samples = LOW ? { road: 1, wall: 1, roof: 1, kit: 0, groundNear: '2 + up to 5 (typically 3 to 4)', groundFar: 0 }
    : { road: 2, wall: 2, roof: 2, kit: 2, groundNear: '3 + 4 per detiled layer (lawn, soil) + 1 soil far scale + 2 per plain layer: 8 to 10 typical, 18 at most', groundFar: '1 + 1 per layer present: 2 to 4' };
})();
