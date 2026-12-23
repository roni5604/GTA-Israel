// post.js -> window.POST: rendering techniques ported from Wicked Engine (turanszkij/WickedEngine, MIT) to GLSL for three.js r128.
// Wicked Engine is a C++ DirectX/Vulkan engine and cannot run in a browser, so what lives here is its rendering knowledge:
//   - the post-processing chain (HDR scene target, bloom, light shafts, ACES tone mapping, sharpen, colour grading, dither, anti-aliasing),
//   - the sky (physically based atmosphere with look-up tables, sun disc, stars, a moon, a noise cloud layer lit like Wicked's clouds),
//   - weather (rain streaks, darker sky, denser fog, wet ground, rain sound).
// Every ported block names its source file. All of them come from
//   https://github.com/turanszkij/WickedEngine  commit 5fe5203574ef5c5647c0d87de6b4bcd5788633ad
//   Copyright (c) 2026 Turanszki Janos, MIT License (see THIRD_PARTY.md for the full text).
// Third-party code embedded in those Wicked files keeps its own notice next to the port.
// Notes for the owner: docs/libs/wicked.md. QA: tools/qa/post_check.js.
(function () {
  'use strict';
  var ENG = window.ENG; if (!ENG) return;
  var T = null, R = null, G = null, B = null;            // THREE, renderer, ENG.game, ENG.boot
  var q = new URLSearchParams(location.search), saved = {};
  try { saved = JSON.parse(localStorage.getItem('am_post') || '{}') || {}; } catch (_) {}

  // ---------- settings ----------
  // hdr: true | false | 'auto' (the full chain on the 'high' tier when the GPU can render to half-float targets)
  // msaa: 'auto' | 0 | 2 | 4 (samples of the HDR scene target, WebGL 2 only). fxaa: 'auto' (on when there is no MSAA) | true | false
  var S = {
    hdr: 'auto', sky: true, clouds: true, stars: 0.6, weatherAuto: true, rainSound: true,
    tonemap: true, exposure: 1.0, nightExposure: 1.05, indoorExposure: 1.2,
    ao: true, aoStrength: 1.0, aoRadius: 0.9,
    bloom: true, bloomThreshold: 0.85, bloomThresholdDay: 2.6, bloomStrength: 0.6, bloomNight: 0.6,
    shafts: true, shaftStrength: 0.12,
    msaa: 'auto', fxaa: 'auto', sharpen: 0.12, vignette: 0.22, contrast: 1.03, saturation: 1.08, brightness: 0.0, dither: true,
    wet: true, glow: 1.0, scale: 1.0
  };
  var k0; for (k0 in saved) if (k0 in S) S[k0] = saved[k0];
  (q.get('post') || '').split(',').forEach(function (kv) { var p = kv.split(':'); if (p.length === 2 && p[0] in S) S[p[0]] = parseVal(p[1]); });
  function parseVal(v) { return v === 'true' ? true : v === 'false' ? false : v === 'auto' ? 'auto' : isNaN(+v) ? v : +v; }

  var WX = { kind: 'clear', auto: true, clouds: 0.3, rain: 0, wet: 0, overcast: 0, wind: [0.8, 0.6], lightning: 0 };      // read by other modules: POST.weather
  var POST = ENG.register('post', {
    ready: false, settings: S, weather: WX, mode: 'off',
    set: function (o) { var k; for (k in o) if (k in S) { S[k] = o[k]; saved[k] = o[k]; } try { localStorage.setItem('am_post', JSON.stringify(saved)); } catch (_) {} dirty = true; return S; },
    setWeather: function (kind, instant) { setWeather(kind, instant); },
    info: function () { return info(); }
  });
  window.POST = POST;
  var dirty = true;

  // =====================================================================================================================
  // GLSL: tone mapping
  // =====================================================================================================================
  // Ported from WickedEngine/shaders/tonemapCS.hlsl (ACESFitted, RRTAndODTFit, the two matrices), Wicked Engine, MIT.
  // That file takes them from https://github.com/TheRealMJP/BakingLab/blob/master/BakingLab/ACES.hlsl (MIT, Stephen Hill's fit).
  // HLSL writes the matrices row by row and uses mul(M, v); GLSL mat3 is column by column, so the numbers are transposed here.
  var GL_ACES = [
    'const mat3 wiACESInputMat = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);',
    'const mat3 wiACESOutputMat = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);',
    'vec3 wiRRTAndODTFit(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }',
    'vec3 wiACESFitted(vec3 color) {',
    '  color = wiACESInputMat * color;',
    '  color = clamp(color, 0.0, 100.0);            // fix for half precision issue with very bright values',
    '  color = wiRRTAndODTFit(color);               // apply RRT and ODT',
    '  color = wiACESOutputMat * color;',
    '  return clamp(color, 0.0, 1.0);',
    '}'
  ].join('\n');
  // The game was authored without tone mapping (colours simply clip at 1). The ACES curve is darker in the mid tones, so a fixed
  // gain puts a mid grey back where it was: with exposure 1 the daytime picture keeps its brightness and only gains a soft shoulder and toe.
  var ACES_GAIN = 1.6;
  // The ACES toe also crushes the darkest tones (a linear 0.01 comes out six times darker), which turns the game's dark cars and shadows black.
  // Below a luminance of about 0.35 the curve is blended back toward the untouched colour. This is the one change made to Wicked's curve.
  var GL_TONEMAP = GL_ACES + [
    '',
    'vec3 gameTonemap(vec3 c) {',
    '  vec3 a = wiACESFitted(c * ' + ACES_GAIN.toFixed(2) + ');',
    '  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));',
    '  return mix(clamp(c, 0.0, 1.0), a, smoothstep(0.0, 0.35, l));',
    '}'
  ].join('\n');

  // =====================================================================================================================
  // Atmosphere: constants and CPU side (look-up tables that never change, and a few sky probes for the fog and light colours)
  // =====================================================================================================================
  // Ported from WickedEngine/shaders/skyAtmosphere.hlsli, skyAtmosphere_transmittanceLutCS.hlsl,
  // skyAtmosphere_multiScatteredLuminanceLutCS.hlsl and ShaderInterop_Weather.h (AtmosphereParameters::init), Wicked Engine, MIT.
  // Wicked's implementation follows Sebastien Hillaire, "A Scalable and Production Ready Sky and Atmosphere Rendering Technique"
  // and his source https://github.com/sebh/UnrealEngineSkyAtmosphere (MIT). The transmittance table uses the parameterisation of
  // Eric Bruneton's precomputed atmospheric scattering (BSD 3-clause). Units are kilometres, z is up in the table code.
  var AT = { bottom: 6360, top: 6460, rayExp: -1 / 8, mieExp: -1 / 1.2, rayS: [0.005802, 0.013558, 0.033100], mieS: 0.003996, mieE: 0.004440, mieG: 0.8,
    ozoE: [0.000650, 0.001881, 0.000085], ground: 0.3, viewH: 6360.35 };
  var TW = 256, TH = 64, MW = 32, MH = 32, SKYW = 192, SKYH = 104, PRO = 0.001;      // PRO: PLANET_RADIUS_OFFSET
  var transLUT = null, msLUT = null, msScale = 1, PI = Math.PI;
  var _md = { m: 0, r0: 0, r1: 0, r2: 0, e0: 0, e1: 0, e2: 0 }, _c3 = [0, 0, 0], _c3b = [0, 0, 0];
  function sat(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  // SampleMediumRGB
  function medium(h) {
    var dM = Math.exp(AT.mieExp * h), dR = Math.exp(AT.rayExp * h), dO = sat(h < 25 ? h / 15 - 2 / 3 : 8 / 3 - h / 15);
    _md.m = dM * AT.mieS; _md.r0 = dR * AT.rayS[0]; _md.r1 = dR * AT.rayS[1]; _md.r2 = dR * AT.rayS[2];
    var em = dM * AT.mieE; _md.e0 = em + _md.r0 + dO * AT.ozoE[0]; _md.e1 = em + _md.r1 + dO * AT.ozoE[1]; _md.e2 = em + _md.r2 + dO * AT.ozoE[2];
  }
  // RaySphereIntersectNearest
  function rsNearest(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
    var sx = ox - cx, sy = oy - cy, sz = oz - cz, b = 2 * (dx * sx + dy * sy + dz * sz), c = sx * sx + sy * sy + sz * sz - r * r, d = b * b - 4 * c;
    if (d < 0) return -1; var sq = Math.sqrt(d), s0 = (-b - sq) / 2, s1 = (-b + sq) / 2;
    if (s0 < 0 && s1 < 0) return -1; if (s0 < 0) return Math.max(0, s1); if (s1 < 0) return Math.max(0, s0); return Math.max(0, Math.min(s0, s1));
  }
  function lutBilinear(data, W, H, u, v, out) {
    var x = sat(u) * W - 0.5, y = sat(v) * H - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    var xa = x0 < 0 ? 0 : x0, xb = x0 + 1 > W - 1 ? W - 1 : x0 + 1, ya = y0 < 0 ? 0 : y0, yb = y0 + 1 > H - 1 ? H - 1 : y0 + 1;
    var a = (ya * W + xa) * 3, b = (ya * W + xb) * 3, c = (yb * W + xa) * 3, d = (yb * W + xb) * 3, w0 = (1 - fx) * (1 - fy), w1 = fx * (1 - fy), w2 = (1 - fx) * fy, w3 = fx * fy;
    out[0] = data[a] * w0 + data[b] * w1 + data[c] * w2 + data[d] * w3; out[1] = data[a + 1] * w0 + data[b + 1] * w1 + data[c + 1] * w2 + data[d + 1] * w3; out[2] = data[a + 2] * w0 + data[b + 2] * w1 + data[c + 2] * w2 + data[d + 2] * w3;
  }
  // LutTransmittanceParamsToUv + GetTransmittance
  function transmittance(pH, mu, out) {
    var Hh = Math.sqrt(Math.max(0, AT.top * AT.top - AT.bottom * AT.bottom)), rho = Math.sqrt(Math.max(0, pH * pH - AT.bottom * AT.bottom));
    var disc = pH * pH * (mu * mu - 1) + AT.top * AT.top, d = Math.max(0, -pH * mu + Math.sqrt(Math.max(0, disc))), dmin = AT.top - pH, dmax = rho + Hh;
    lutBilinear(transLUT, TW, TH, (d - dmin) / (dmax - dmin), rho / Hh, out);
  }
  function subUv(u, r) { return (u + 0.5 / r) * (r / (r + 1)); }             // FromUnitToSubUvs
  function unitUv(u, r) { return (u - 0.5 / r) * (r / (r - 1)); }            // FromSubUvsToUnit
  // IntegrateScatteredLuminance with a fixed sample count. mode 0: optical depth only (transmittance table);
  // mode 1: uniform phase, ground bounce, no multiple scattering (multi-scattering table); mode 2: Mie + Rayleigh phase and the multi-scattering table (sky probes).
  var IR = { L: [0, 0, 0], ms: [0, 0, 0], od: [0, 0, 0] };
  function integrate(px, py, pz, dx, dy, dz, sx, sy, sz, n, mode) {
    var L0 = 0, L1 = 0, L2 = 0, M0 = 0, M1 = 0, M2 = 0, O0 = 0, O1 = 0, O2 = 0, T0 = 1, T1 = 1, T2 = 1;
    IR.L[0] = IR.L[1] = IR.L[2] = IR.ms[0] = IR.ms[1] = IR.ms[2] = IR.od[0] = IR.od[1] = IR.od[2] = 0;
    if (Math.sqrt(px * px + py * py + pz * pz) <= AT.bottom) return IR;
    var tB = rsNearest(px, py, pz, dx, dy, dz, 0, 0, 0, AT.bottom), tT = rsNearest(px, py, pz, dx, dy, dz, 0, 0, 0, AT.top), tMax = 0;
    if (tB < 0) { if (tT < 0) return IR; tMax = tT; } else if (tT > 0) tMax = Math.min(tT, tB);
    var cosT = sx * dx + sy * dy + sz * dz, g = AT.mieG, uni = 1 / (4 * PI);
    // CornetteShanksMiePhaseFunction(g, -cosTheta) and RayleighPhase(cosTheta)
    var mieP = 3 / (8 * PI) * (1 - g * g) / (2 + g * g) * (1 + cosT * cosT) / Math.pow(Math.abs(1 + g * g - 2 * g * cosT), 1.5), rayP = 3 / (16 * PI) * (1 + cosT * cosT);
    var t = 0, s, ts = _c3, mv = _c3b;
    for (s = 0; s < n; s++) {
      var newT = tMax * (s + 0.3) / n, dt = newT - t; t = newT;
      var Px = px + t * dx, Py = py + t * dy, Pz = pz + t * dz, pH = Math.sqrt(Px * Px + Py * Py + Pz * Pz);
      medium(pH - AT.bottom);
      var o0 = _md.e0 * dt, o1 = _md.e1 * dt, o2 = _md.e2 * dt, x0 = Math.exp(-o0), x1 = Math.exp(-o1), x2 = Math.exp(-o2);
      O0 += o0; O1 += o1; O2 += o2;
      if (mode) {
        var ux = Px / pH, uy = Py / pH, uz = Pz / pH, sunMu = sx * ux + sy * uy + sz * uz;
        transmittance(pH, sunMu, ts);
        var sh = rsNearest(Px, Py, Pz, sx, sy, sz, PRO * ux, PRO * uy, PRO * uz, AT.bottom) >= 0 ? 0 : 1;            // earth shadow
        var c0 = _md.m + _md.r0, c1 = _md.m + _md.r1, c2 = _md.m + _md.r2, p0, p1, p2;
        if (mode === 2) { p0 = _md.m * mieP + _md.r0 * rayP; p1 = _md.m * mieP + _md.r1 * rayP; p2 = _md.m * mieP + _md.r2 * rayP; multiScat(pH, sunMu, mv); }
        else { p0 = c0 * uni; p1 = c1 * uni; p2 = c2 * uni; mv[0] = mv[1] = mv[2] = 0; }
        var S0 = sh * ts[0] * p0 + mv[0] * c0, S1 = sh * ts[1] * p1 + mv[1] * c1, S2 = sh * ts[2] * p2 + mv[2] * c2;
        M0 += T0 * (c0 - c0 * x0) / _md.e0; M1 += T1 * (c1 - c1 * x1) / _md.e1; M2 += T2 * (c2 - c2 * x2) / _md.e2;
        L0 += T0 * (S0 - S0 * x0) / _md.e0; L1 += T1 * (S1 - S1 * x1) / _md.e1; L2 += T2 * (S2 - S2 * x2) / _md.e2;      // analytic integration of the step (Frostbite 2015, slide 28)
      }
      T0 *= x0; T1 *= x1; T2 *= x2;
    }
    if (mode === 1 && tMax === tB && tB > 0) {            // light bounced off the ground
      var gx = px + tB * dx, gy = py + tB * dy, gz = pz + tB * dz, gh = Math.sqrt(gx * gx + gy * gy + gz * gz), nl;
      transmittance(gh, (sx * gx + sy * gy + sz * gz) / gh, ts); nl = sat((sx * gx + sy * gy + sz * gz) / gh) * AT.ground / PI;
      L0 += ts[0] * T0 * nl; L1 += ts[1] * T1 * nl; L2 += ts[2] * T2 * nl;
    }
    IR.L[0] = L0; IR.L[1] = L1; IR.L[2] = L2; IR.ms[0] = M0; IR.ms[1] = M1; IR.ms[2] = M2; IR.od[0] = O0; IR.od[1] = O1; IR.od[2] = O2; return IR;
  }
  // GetMultipleScattering
  function multiScat(pH, mu, out) { lutBilinear(msLUT, MW, MH, subUv(sat(mu * 0.5 + 0.5), MW), subUv(sat((pH - AT.bottom) / (AT.top - AT.bottom)), MH), out); }
  // skyAtmosphere_transmittanceLutCS: 40 samples per texel
  function buildTransmittance() {
    var out = new Float32Array(TW * TH * 3), x, y, Hh = Math.sqrt(AT.top * AT.top - AT.bottom * AT.bottom);
    for (y = 0; y < TH; y++) for (x = 0; x < TW; x++) {
      var xmu = (x + 0.5) / TW, xr = (y + 0.5) / TH, rho = Hh * xr, vh = Math.sqrt(rho * rho + AT.bottom * AT.bottom);            // UvToLutTransmittanceParams
      var dmin = AT.top - vh, dmax = rho + Hh, d = dmin + xmu * (dmax - dmin), mu = d === 0 ? 1 : (Hh * Hh - rho * rho - d * d) / (2 * vh * d); mu = mu < -1 ? -1 : mu > 1 ? 1 : mu;
      var r = integrate(0, 0, vh, 0, Math.sqrt(1 - mu * mu), mu, 0, 0, 1, 40, 0), i = (y * TW + x) * 3;
      out[i] = Math.exp(-r.od[0]); out[i + 1] = Math.exp(-r.od[1]); out[i + 2] = Math.exp(-r.od[2]);
    }
    return out;
  }
  // skyAtmosphere_multiScatteredLuminanceLutCS: nd x nd directions over the sphere, ns samples each (Wicked: 8 x 8 and 20)
  function buildMultiScat(nd, ns) {
    var out = new Float32Array(MW * MH * 3), x, y, i, j;
    for (y = 0; y < MH; y++) for (x = 0; x < MW; x++) {
      var u = unitUv((x + 0.5) / MW, MW), v = unitUv((y + 0.5) / MH, MH), cz = u * 2 - 1, sy = Math.sqrt(sat(1 - cz * cz));
      var vh = AT.bottom + sat(v + PRO) * (AT.top - AT.bottom - PRO), m0 = 0, m1 = 0, m2 = 0, l0 = 0, l1 = 0, l2 = 0, w = 4 * PI / (nd * nd);
      for (i = 0; i < nd; i++) for (j = 0; j < nd; j++) {
        var th = 2 * PI * (i + 0.5) / nd, ph = PI * (j + 0.5) / nd, sp = Math.sin(ph);
        var r = integrate(0, 0, vh, Math.cos(th) * sp, Math.sin(th) * sp, Math.cos(ph), 0, sy, cz, ns, 1);
        m0 += r.ms[0] * w; m1 += r.ms[1] * w; m2 += r.ms[2] * w; l0 += r.L[0] * w; l1 += r.L[1] * w; l2 += r.L[2] * w;
      }
      var iso = 1 / (4 * PI), k = (y * MW + x) * 3;            // equation 10 of the paper: the sum of every scattering order is a geometric series
      out[k] = l0 * iso / (1 - m0 * iso); out[k + 1] = l1 * iso / (1 - m1 * iso); out[k + 2] = l2 * iso / (1 - m2 * iso);
    }
    return out;
  }
  // tables go to the GPU as 8-bit textures holding the square root (no float texture support needed anywhere)
  function lutTexture(data, W, H, scale) {
    var px = new Uint8Array(W * H * 4), i;
    for (i = 0; i < W * H; i++) { px[i * 4] = Math.round(Math.sqrt(sat(data[i * 3] / scale)) * 255); px[i * 4 + 1] = Math.round(Math.sqrt(sat(data[i * 3 + 1] / scale)) * 255); px[i * 4 + 2] = Math.round(Math.sqrt(sat(data[i * 3 + 2] / scale)) * 255); px[i * 4 + 3] = 255; }
    var tex = new T.DataTexture(px, W, H, T.RGBAFormat); tex.magFilter = tex.minFilter = T.LinearFilter; tex.wrapS = tex.wrapT = T.ClampToEdgeWrapping; tex.generateMipmaps = false; tex.needsUpdate = true; return tex;
  }
  // radiance of the sky toward direction d for a light of illuminance 1 at direction s (three.js axes: y up)
  function skyProbe(dx, dy, dz, sx, sy, sz, out) { var r = integrate(0, 0, AT.viewH, dx, dz, dy, sx, sz, sy, 14, 2); out[0] = r.L[0]; out[1] = r.L[1]; out[2] = r.L[2]; return out; }

  // GLSL side of the same model
  var GL_ATMO = [
    '#define PI 3.14159265359',
    'const float A_BOTTOM = 6360.0; const float A_TOP = 6460.0;',
    'const float A_RAY_EXP = -0.125; const float A_MIE_EXP = -0.8333333;',
    'const vec3 A_RAY_S = vec3(0.005802, 0.013558, 0.033100);',
    'const float A_MIE_S = 0.003996; const float A_MIE_E = 0.004440; const float A_MIE_G = 0.8;',
    'const vec3 A_OZO_E = vec3(0.000650, 0.001881, 0.000085);',
    'const float PLANET_RADIUS_OFFSET = 0.001;',
    'const vec2 MS_RES = vec2(' + MW + '.0, ' + MH + '.0); const vec2 SKY_RES = vec2(' + SKYW + '.0, ' + SKYH + '.0);',
    'uniform sampler2D tTrans; uniform sampler2D tMulti; uniform float uMsScale; uniform float uViewH;',
    'float FromUnitToSubUvs(float u, float r) { return (u + 0.5 / r) * (r / (r + 1.0)); }',
    'float FromSubUvsToUnit(float u, float r) { return (u - 0.5 / r) * (r / (r - 1.0)); }',
    // LutTransmittanceParamsToUv + GetTransmittance (the table holds square roots)
    'vec3 GetTransmittance(float viewHeight, float viewZenithCosAngle) {',
    '  float H = sqrt(max(0.0, A_TOP * A_TOP - A_BOTTOM * A_BOTTOM));',
    '  float rho = sqrt(max(0.0, viewHeight * viewHeight - A_BOTTOM * A_BOTTOM));',
    '  float discriminant = viewHeight * viewHeight * (viewZenithCosAngle * viewZenithCosAngle - 1.0) + A_TOP * A_TOP;',
    '  float d = max(0.0, (-viewHeight * viewZenithCosAngle + sqrt(max(discriminant, 0.0))));',
    '  float d_min = A_TOP - viewHeight; float d_max = rho + H;',
    '  vec3 e = texture2D(tTrans, vec2((d - d_min) / (d_max - d_min), rho / H)).rgb; return e * e;',
    '}',
    'vec3 GetMultipleScattering(float pHeight, float viewZenithCosAngle) {',
    '  vec2 uv = clamp(vec2(viewZenithCosAngle * 0.5 + 0.5, (pHeight - A_BOTTOM) / (A_TOP - A_BOTTOM)), 0.0, 1.0);',
    '  uv = vec2(FromUnitToSubUvs(uv.x, MS_RES.x), FromUnitToSubUvs(uv.y, MS_RES.y));',
    '  vec3 e = texture2D(tMulti, uv).rgb; return e * e * uMsScale;',
    '}',
    'float RaySphereIntersectNearest(vec3 rayOrigin, vec3 rayDirection, vec3 sphereCenter, float sphereRadius) {',
    '  vec3 s0_r0 = rayOrigin - sphereCenter;',
    '  float b = 2.0 * dot(rayDirection, s0_r0); float c = dot(s0_r0, s0_r0) - sphereRadius * sphereRadius;',
    '  float delta = b * b - 4.0 * c; if (delta < 0.0) return -1.0;',
    '  float sq = sqrt(delta); float sol0 = (-b - sq) * 0.5; float sol1 = (-b + sq) * 0.5;',
    '  if (sol0 < 0.0 && sol1 < 0.0) return -1.0;',
    '  if (sol0 < 0.0) return max(0.0, sol1); else if (sol1 < 0.0) return max(0.0, sol0);',
    '  return max(0.0, min(sol0, sol1));',
    '}',
    'float RayleighPhase(float cosTheta) { return 3.0 / (16.0 * PI) * (1.0 + cosTheta * cosTheta); }',
    'float CornetteShanksMiePhaseFunction(float g, float cosTheta) {',
    '  float k = 3.0 / (8.0 * PI) * (1.0 - g * g) / (2.0 + g * g);',
    '  return k * (1.0 + cosTheta * cosTheta) / pow(abs(1.0 + g * g - 2.0 * g * -cosTheta), 1.5);',
    '}',
    // SkyViewLutParamsToUv (NONLINEARSKYVIEWLUT): more texels near the horizon and near the light
    'vec2 SkyViewLutParamsToUv(bool intersectGround, float viewZenithCosAngle, float lightViewCosAngle, float viewHeight) {',
    '  float Vhorizon = sqrt(viewHeight * viewHeight - A_BOTTOM * A_BOTTOM);',
    '  float CosBeta = Vhorizon / viewHeight; float Beta = acos(CosBeta); float ZenithHorizonAngle = PI - Beta; vec2 uv;',
    '  if (!intersectGround) { float coord = acos(viewZenithCosAngle) / ZenithHorizonAngle; coord = 1.0 - coord; coord = sqrt(abs(coord)); coord = 1.0 - coord; uv.y = coord * 0.5; }',
    '  else { float coord = (acos(viewZenithCosAngle) - ZenithHorizonAngle) / Beta; coord = sqrt(abs(coord)); uv.y = coord * 0.5 + 0.5; }',
    '  { float coord = -lightViewCosAngle * 0.5 + 0.5; coord = sqrt(coord); uv.x = coord; }',
    '  return vec2(FromUnitToSubUvs(uv.x, SKY_RES.x), FromUnitToSubUvs(uv.y, SKY_RES.y));',
    '}'
  ].join('\n');

  // skyAtmosphere_skyViewLutCS.hlsl + IntegrateScatteredLuminance (variable sample count, Mie and Rayleigh phase, multi-scattering table).
  // One difference from Wicked: a second, much weaker light (the moon) sits exactly opposite the sun and is integrated in the same loop.
  var FS_SKYLUT = [
    'varying vec2 vUv; uniform float uSunCos; uniform vec3 uSunI; uniform vec3 uMoonI;',
    GL_ATMO,
    'void UvToSkyViewLutParams(out float viewZenithCosAngle, out float lightViewCosAngle, float viewHeight, vec2 uv) {',
    '  uv = vec2(FromSubUvsToUnit(uv.x, SKY_RES.x), FromSubUvsToUnit(uv.y, SKY_RES.y));',
    '  float Vhorizon = sqrt(viewHeight * viewHeight - A_BOTTOM * A_BOTTOM);',
    '  float CosBeta = Vhorizon / viewHeight; float Beta = acos(CosBeta); float ZenithHorizonAngle = PI - Beta;',
    '  if (uv.y < 0.5) { float coord = 2.0 * uv.y; coord = 1.0 - coord; coord *= coord; coord = 1.0 - coord; viewZenithCosAngle = cos(ZenithHorizonAngle * coord); }',
    '  else { float coord = uv.y * 2.0 - 1.0; coord *= coord; viewZenithCosAngle = cos(ZenithHorizonAngle + Beta * coord); }',
    '  float coord = uv.x; coord *= coord; lightViewCosAngle = -(coord * 2.0 - 1.0);',
    '}',
    'void main() {',
    '  float viewZenithCosAngle; float lightViewCosAngle;',
    '  UvToSkyViewLutParams(viewZenithCosAngle, lightViewCosAngle, uViewH, vUv);',
    '  vec3 sunDirection = normalize(vec3(sqrt(max(0.0, 1.0 - uSunCos * uSunCos)), 0.0, uSunCos));',
    '  vec3 worldPosition = vec3(0.0, 0.0, uViewH);',
    '  float viewZenithSinAngle = sqrt(max(0.0, 1.0 - viewZenithCosAngle * viewZenithCosAngle));',
    '  vec3 worldDirection = vec3(viewZenithSinAngle * lightViewCosAngle, viewZenithSinAngle * sqrt(max(0.0, 1.0 - lightViewCosAngle * lightViewCosAngle)), viewZenithCosAngle);',
    '  float tBottom = RaySphereIntersectNearest(worldPosition, worldDirection, vec3(0.0), A_BOTTOM);',
    '  float tTop = RaySphereIntersectNearest(worldPosition, worldDirection, vec3(0.0), A_TOP);',
    '  float tMax = 0.0;',
    '  if (tBottom < 0.0) { if (tTop >= 0.0) tMax = tTop; } else if (tTop > 0.0) tMax = min(tTop, tBottom);',
    '  vec3 L = vec3(0.0);',
    '  if (tMax > 0.0) {',
    '    float sampleCount = mix(4.0, 14.0, clamp(tMax * 0.01, 0.0, 1.0));            // rayMarchMinMaxSPP, distanceSPPMaxInv',
    '    float sampleCountFloor = floor(sampleCount);',
    '    float tMaxFloor = tMax * sampleCountFloor / sampleCount;            // rescale tMax to map to the last entire step segment',
    '    float cosTheta = dot(sunDirection, worldDirection);',
    '    float miePhaseSun = CornetteShanksMiePhaseFunction(A_MIE_G, -cosTheta);            // negate cosTheta because worldDirection is an "in" direction',
    '    float miePhaseMoon = CornetteShanksMiePhaseFunction(A_MIE_G, cosTheta);',
    '    float rayleighPhaseValue = RayleighPhase(cosTheta);',
    '    vec3 throughput = vec3(1.0);',
    '    for (int i = 0; i < 14; i++) {',
    '      float s = float(i); if (s >= sampleCount) break;',
    '      float t0 = s / sampleCountFloor; float t1 = (s + 1.0) / sampleCountFloor;',
    '      t0 = t0 * t0; t1 = t1 * t1;            // non linear distribution of samples within the range',
    '      t0 = tMaxFloor * t0; if (t1 > 1.0) t1 = tMax; else t1 = tMaxFloor * t1;',
    '      float t = t0 + (t1 - t0) * 0.3; float dt = t1 - t0;',
    '      vec3 P = worldPosition + t * worldDirection; float pHeight = length(P);',
    '      float viewHeight = pHeight - A_BOTTOM;            // SampleMediumRGB',
    '      float densityMie = exp(A_MIE_EXP * viewHeight); float densityRay = exp(A_RAY_EXP * viewHeight);',
    '      float densityOzo = clamp(viewHeight < 25.0 ? viewHeight / 15.0 - 2.0 / 3.0 : 8.0 / 3.0 - viewHeight / 15.0, 0.0, 1.0);',
    '      float scatteringMie = densityMie * A_MIE_S; vec3 scatteringRay = densityRay * A_RAY_S;',
    '      vec3 scattering = scatteringMie + scatteringRay;',
    '      vec3 extinction = densityMie * A_MIE_E + scatteringRay + densityOzo * A_OZO_E;',
    '      vec3 sampleTransmittance = exp(-extinction * dt);',
    '      vec3 UpVector = P / pHeight; float sunZenithCosAngle = dot(sunDirection, UpVector);',
    '      vec3 earthO = PLANET_RADIUS_OFFSET * UpVector;',
    '      float shadowSun = RaySphereIntersectNearest(P, sunDirection, earthO, A_BOTTOM) >= 0.0 ? 0.0 : 1.0;            // earth shadow',
    '      float shadowMoon = RaySphereIntersectNearest(P, -sunDirection, earthO, A_BOTTOM) >= 0.0 ? 0.0 : 1.0;',
    '      vec3 S = uSunI * (shadowSun * GetTransmittance(pHeight, sunZenithCosAngle) * (scatteringMie * miePhaseSun + scatteringRay * rayleighPhaseValue) + GetMultipleScattering(pHeight, sunZenithCosAngle) * scattering)',
    '             + uMoonI * (shadowMoon * GetTransmittance(pHeight, -sunZenithCosAngle) * (scatteringMie * miePhaseMoon + scatteringRay * rayleighPhaseValue) + GetMultipleScattering(pHeight, -sunZenithCosAngle) * scattering);',
    '      vec3 Sint = (S - S * sampleTransmittance) / extinction;            // integrate along the current step segment',
    '      L += throughput * Sint; throughput *= sampleTransmittance;',
    '    }',
    '  }',
    '  gl_FragColor = vec4(SKY_ENC(L), 1.0);',
    '}'
  ].join('\n');

  // ---------- noise helpers shared by the sky shaders ----------
  // hash_gradient_3D / noise_gradient_3D: ported from WickedEngine/shaders/globals.hlsli, Wicked Engine, MIT, which takes them from
  // https://www.shadertoy.com/view/Xsl3Dl (Inigo Quilez, "Noise - gradient - 3D", The MIT License, Copyright (c) 2013 Inigo Quilez).
  var GL_NOISE3 = [
    'vec3 hash_gradient_3D(vec3 p) {',
    '  p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)));',
    '  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);',
    '}',
    'float noise_gradient_3D(vec3 p) {',
    '  vec3 i = floor(p); vec3 f = fract(p); vec3 u = f * f * (3.0 - 2.0 * f);',
    '  return mix(mix(mix(dot(hash_gradient_3D(i + vec3(0.0, 0.0, 0.0)), f - vec3(0.0, 0.0, 0.0)), dot(hash_gradient_3D(i + vec3(1.0, 0.0, 0.0)), f - vec3(1.0, 0.0, 0.0)), u.x),',
    '                 mix(dot(hash_gradient_3D(i + vec3(0.0, 1.0, 0.0)), f - vec3(0.0, 1.0, 0.0)), dot(hash_gradient_3D(i + vec3(1.0, 1.0, 0.0)), f - vec3(1.0, 1.0, 0.0)), u.x), u.y),',
    '             mix(mix(dot(hash_gradient_3D(i + vec3(0.0, 0.0, 1.0)), f - vec3(0.0, 0.0, 1.0)), dot(hash_gradient_3D(i + vec3(1.0, 0.0, 1.0)), f - vec3(1.0, 0.0, 1.0)), u.x),',
    '                 mix(dot(hash_gradient_3D(i + vec3(0.0, 1.0, 1.0)), f - vec3(0.0, 1.0, 1.0)), dot(hash_gradient_3D(i + vec3(1.0, 1.0, 1.0)), f - vec3(1.0, 1.0, 1.0)), u.x), u.y), u.z);',
    '}'
  ].join('\n');

  // ---------- sky: what the dome and the light-shaft pass share ----------
  // GetDynamicSkyColor / AccurateAtmosphericScattering (the sky-view table path) and GetSunLuminance: ported from
  // WickedEngine/shaders/skyHF.hlsli and skyAtmosphere.hlsli, Wicked Engine, MIT.
  // The cloud layer is a flat adaptation of Wicked's volumetric clouds for one slab seen from below:
  // SampleCloudDensity, Remap, SampleAlbedo (beer-powder) from volumetricCloudsHF.hlsli; VolumetricShadow, SampleParticipatingMedia,
  // SampleParticipatingMediaPhase, the dual-lobe phase and the analytic scattering integration from volumetricCloud_renderCS.hlsl;
  // the numbers from VolumetricCloudParameters::init in ShaderInterop_Weather.h. Wicked marches up to 96 steps through 3D noise volumes;
  // here one sample of the layer plus a short march toward the light is taken in tileable 2D noise (js/noise.js, FastNoise Lite).
  var GL_SKY = [
    GL_ATMO,
    'uniform sampler2D tSky; uniform sampler2D tNoise;',
    'uniform vec3 uSunDir; uniform vec3 uSunDisc; uniform vec3 uMoonDisc; uniform vec3 uFogCol;',
    'uniform vec4 uCloud;            // coverage, density scale, wind offset x, wind offset z',
    'uniform vec3 uCloudLightDir; uniform vec3 uCloudSun; uniform vec3 uCloudAmb;',
    'const float CLOUD_ALT = 1.5;            // km above the ground: cloudStartHeight',
    'const float CLOUD_THICK = 0.45;         // km: the slab that is integrated',
    'vec3 skyLuminance(vec3 V) {',
    '  vec2 vh = V.xz; float l = length(vh); vec2 sh = uSunDir.xz; float ls = length(sh);',
    '  float lightViewCosAngle = (l > 1e-4 && ls > 1e-4) ? dot(vh / l, sh / ls) : 1.0;',
    '  bool intersectGround = V.y < -sqrt(uViewH * uViewH - A_BOTTOM * A_BOTTOM) / uViewH;',
    '  vec2 uv = SkyViewLutParamsToUv(intersectGround, clamp(V.y, -1.0, 1.0), clamp(lightViewCosAngle, -1.0, 1.0), uViewH);',
    '  return SKY_DEC(texture2D(tSky, uv).rgb);',
    '}',
    // GetAtmosphereTransmittance for a view ray that starts at the camera
    'vec3 viewTransmittance(vec3 V) { if (V.y < -sqrt(uViewH * uViewH - A_BOTTOM * A_BOTTOM) / uViewH) return vec3(0.0); return GetTransmittance(uViewH, V.y); }',
    // GetSunLuminance: disc with a soft edge
    'float lightDisc(float VdotL, float apexDeg) {',
    '  float cosHalfApex = cos(0.5 * apexDeg * PI / 180.0);',
    '  if (VdotL <= cosHalfApex) return 0.0;',
    '  float halfCosHalfApex = cosHalfApex + (1.0 - cosHalfApex) * 0.25;            // start fading at 75% of the way from the centre',
    '  return 1.0 - clamp((halfCosHalfApex - VdotL) / (halfCosHalfApex - cosHalfApex), 0.0, 1.0);',
    '}',
    'float cRemap(float v, float l0, float h0, float l1, float h1) { return l1 + ((v - l0) / (h0 - l0)) * (h1 - l1); }',
    'float HgPhaseCS(float g, float cosTheta) { return CornetteShanksMiePhaseFunction(g, cosTheta); }',
    // SampleCloudDensity for a point p (km, horizontal) at height fraction hf of the layer
    'float cloudDensity(vec2 p, float hf, float detail) {',
    '  float weather = texture2D(tNoise, p * 0.0125 + uCloud.zw * 0.31).a;            // weather map: where clouds may form (SampleWeather)',
    '  float coverage = clamp((weather - 0.5) * 1.6 + uCloud.x * 1.3 - 0.15, 0.0, 1.0);',
    '  vec4 n = texture2D(tNoise, p * 0.085 + uCloud.zw);',
    '  float lowFrequencyFBM = clamp(n.g * 0.625 + n.b * 0.375, 0.0, 1.0);',
    '  float cloudSample = cRemap(n.r, -(1.0 - lowFrequencyFBM), 1.0, 0.0, 1.0);',
    '  cloudSample *= smoothstep(0.0, 0.25, hf) - smoothstep(0.7, 1.0, hf);            // SampleGradient: height profile of the layer',
    '  cloudSample = cRemap(cloudSample, 1.0 - coverage, 1.0, 0.0, 1.0) * coverage;            // apply coverage',
    '  if (cloudSample > 0.0 && detail > 0.0) {            // erode with detail noise (detailNoiseModifier 0.3)',
    '    float hfn = texture2D(tNoise, p * 0.41 + uCloud.zw * 2.3).b;',
    '    cloudSample = cRemap(cloudSample, hfn * 0.3, 1.0, 0.0, 1.0);',
    '  }',
    '  return max(cloudSample, 0.0) * uCloud.y;',
    '}',
    // returns premultiplied colour and alpha of the cloud layer along V
    'vec4 cloudLayer(vec3 V) {',
    '  if (V.y < 0.004 || uCloud.x <= 0.001) return vec4(0.0);',
    '  float R0 = A_BOTTOM + CLOUD_ALT; float b = uViewH * V.y;',
    '  float tDepth = -b + sqrt(max(b * b - uViewH * uViewH + R0 * R0, 0.0));            // distance to the bottom of the layer (km)',
    '  vec2 p = V.xz * tDepth;',
    '  float density = cloudDensity(p, 0.45, 1.0);',
    '  if (density <= 0.0005) return vec4(0.0);',
    '  vec3 extinction = density * vec3(0.71, 0.86, 1.0) * 14.0;            // extinctionCoefficient per km of the slab',
    '  vec3 albedo = pow(clamp(vec3(density * 0.9 * 20.0), 0.0, 1.0), vec3(0.5));            // SampleAlbedo: beerPowder 20, beerPowderPower 0.5',
    // VolumetricShadow: march toward the light, non linear sample distribution
    '  vec3 ext0 = vec3(0.0);',
    '  for (int i = 0; i < CLOUD_SHADOW_STEPS; i++) {',
    '    float t0 = float(i) / float(CLOUD_SHADOW_STEPS); float t1 = float(i + 1) / float(CLOUD_SHADOW_STEPS);',
    '    t0 = t0 * t0; t1 = t1 * t1; float delta = t1 - t0; float t = t0 + delta * 0.5;',
    '    float shadowSampleT = 2.4 * t;            // shadowStepLength (km)',
    '    float hf = 0.45 + uCloudLightDir.y * shadowSampleT / CLOUD_THICK;',
    '    if (hf > 1.0) break;',
    '    ext0 += cloudDensity(p + uCloudLightDir.xz * shadowSampleT, hf, 0.0) * vec3(0.71, 0.86, 1.0) * 14.0 * delta;',
    '  }',
    '  ext0 *= 2.4;',
    // SampleParticipatingMedia with MS_COUNT 2: the second octave scatters as much (multiScatteringScattering 1) and is extinguished ten times less
    '  vec3 transmittanceToLight0 = exp(-ext0); vec3 transmittanceToLight1 = exp(-ext0 * 0.1);',
    '  float cosTheta = dot(V, uCloudLightDir);',
    '  float phase0 = mix(HgPhaseCS(0.5, cosTheta), HgPhaseCS(-0.5, cosTheta), 0.2);            // DualLobPhase(phaseG, phaseG2, phaseBlend)',
    '  float phase1 = mix(1.0 / (4.0 * PI), phase0, 0.2);            // multiScatteringEccentricity',
    '  vec3 scattering0 = albedo * extinction; vec3 scattering1 = scattering0; vec3 extinction1 = extinction * 0.1;',
    '  vec3 lum0 = (transmittanceToLight0 * uCloudSun * phase0 + uCloudAmb * clamp(0.75 + 0.45, 0.0, 1.0)) * scattering0;            // ambientGroundMultiplier + height fraction',
    '  vec3 lum1 = transmittanceToLight1 * uCloudSun * phase1 * scattering1;',
    '  vec3 st0 = exp(-max(extinction, 1e-6) * CLOUD_THICK); vec3 st1 = exp(-max(extinction1, 1e-6) * CLOUD_THICK);',
    '  vec3 luminance = (lum1 - lum1 * st1) / max(extinction1, 1e-6) + (lum0 - lum0 * st0) / max(extinction, 1e-6);            // analytic integration over the slab',
    '  float alpha = 1.0 - dot(st0, vec3(1.0 / 3.0));',
    '  float fade = pow(clamp(tDepth * 0.0125, 0.0, 1.0), 2.0); fade = smoothstep(0.0, 1.0, fade);            // CalculateAtmosphereBlend: horizonBlendAmount, horizonBlendPower',
    '  return vec4(luminance, alpha) * (1.0 - fade);',
    '}'
  ].join('\n');

  var VS_DOME = 'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
  var FS_DOME = [
    'varying vec3 vP; uniform float uTime; uniform vec2 uStars; uniform mat3 uStarRot; uniform float uDither; uniform float uHaze;',
    GL_SKY, GL_NOISE3,
    'void main() {',
    '  vec3 V = normalize(vP);',
    '  vec3 col = skyLuminance(V);',
    '  col = col / (1.0 + 0.22 * col);            // soft shoulder: the sky stays in the range the game\'s colours were authored for',
    '  vec3 Tv = viewTransmittance(V);',
    '  float sd = dot(V, uSunDir);',
    '  vec3 disc = lightDisc(sd, 2.4) * uSunDisc;            // Wicked: "modified sun size" 2.4 degrees',
    '  float md = lightDisc(-sd, 3.4);',
    '  if (md > 0.0) { float maria = texture2D(tNoise, V.xz * 4.0 + V.y * 2.0).r; disc += md * uMoonDisc * (0.72 + 0.4 * maria); }',
    '  if (uStars.x > 0.0 && V.y > 0.0) {            // GetSunLuminance: the star field',
    '    vec3 stars_direction = uStarRot * V;',
    '    float stars_threshold = mix(32.0, mix(22.0, 8.0, uStars.y), uStars.x);            // modifies the number of stars that are visible',
    '    float stars_exposure = mix(0.0, 512.0, uStars.x);            // modifies the overall strength of the stars',
    '    float stars = clamp(pow(max(noise_gradient_3D(stars_direction * 300.0), 0.0), stars_threshold), 0.0, 1.0) * stars_exposure;',
    '    stars *= mix(0.4, 1.4, noise_gradient_3D(stars_direction * 256.0 + uTime));            // time based flickering',
    '    disc += vec3(stars) * (1.0 - md);',
    '  }',
    '  col += disc * Tv;',
    '#ifdef CLOUDS',
    '  vec4 cl = cloudLayer(V);',
    '  col = col * (1.0 - cl.a) + cl.rgb;            // GetDynamicSkyColor: sky.rgb * (1 - cloudmap.a) + cloudmap.rgb',
    '#endif',
    '  col = mix(col, uFogCol, (1.0 - smoothstep(-0.02, 0.11, V.y)) * uHaze);            // horizon haze: meet the scene fog (Wicked blends its height fog into the sky here)',
    '  gl_FragColor = vec4(col, 1.0);',
    '  #include <tonemapping_fragment>',
    '  #include <encodings_fragment>',
    '  gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) * uDither;',
    '}'
  ].join('\n');

  // =====================================================================================================================
  // GLSL: the post-processing passes
  // =====================================================================================================================
  var VS_FS = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  // bloomseparateCS.hlsl: "This will cut out bright parts (>1) and also downsample 4x". Wicked Engine, MIT.
  var FS_BLOOM_SEP = [
    'varying vec2 vUv; uniform sampler2D tInput; uniform vec2 uRcp; uniform float uExposure; uniform float uThreshold;',
    'void main() {',
    '  vec3 color = vec3(0.0);',
    '  color += texture2D(tInput, vUv + vec2(-0.5, -0.5) * uRcp).rgb;',
    '  color += texture2D(tInput, vUv + vec2(0.5, -0.5) * uRcp).rgb;',
    '  color += texture2D(tInput, vUv + vec2(-0.5, 0.5) * uRcp).rgb;',
    '  color += texture2D(tInput, vUv + vec2(0.5, 0.5) * uRcp).rgb;',
    '  color /= 4.0;',
    '  color *= uExposure;',
    '  color = min(color, 10.0);            // clamp upper limit: avoid incredibly large values to overly dominate bloom',
    '  color = max(color - uThreshold, 0.0);',
    '  gl_FragColor = vec4(color, 1.0);',
    '}'
  ].join('\n');
  // blur_gaussian_float4CS.hlsl with BLUR_WIDE (33 taps), used by Wicked's bloom mip chain (wiRenderer.cpp ComputeBloom, GenerateMipChain
  // with MIPGENFILTER_GAUSSIAN and wide_gauss). Wicked Engine, MIT. The 33 weights are Wicked's; neighbouring taps are merged in pairs so
  // that the GPU's bilinear filter fetches two of them at once (17 fetches instead of 33, same result).
  var GAUSS33 = [0.004013, 0.005554, 0.007527, 0.00999, 0.012984, 0.016524, 0.020594, 0.025133, 0.030036, 0.035151, 0.040283, 0.045207, 0.049681, 0.053463, 0.056341, 0.058141, 0.058754];
  var FS_BLUR = (function () {
    var s = ['varying vec2 vUv; uniform sampler2D tInput; uniform vec2 uDir;', 'void main() {', '  vec4 color = texture2D(tInput, vUv) * ' + GAUSS33[16].toFixed(6) + ';'], i;
    for (i = 1; i < 16; i += 2) { var w1 = GAUSS33[16 - i], w2 = GAUSS33[16 - i - 1], w = w1 + w2, o = (i * w1 + (i + 1) * w2) / w; s.push('  color += (texture2D(tInput, vUv + uDir * ' + o.toFixed(5) + ') + texture2D(tInput, vUv - uDir * ' + o.toFixed(5) + ')) * ' + w.toFixed(6) + ';'); }
    s.push('  gl_FragColor = color;', '}'); return s.join('\n');
  })();
  // tonemapCS.hlsl samples the bloom texture at mip 1.5, 3.5 and 4.5 and averages them. Render targets cannot be sampled across mips
  // the same way in WebGL, so the same mix is prepared once at low resolution: (m1 + m2) / 2, (m3 + m4) / 2 and m4, divided by 3.
  var FS_BLOOM_MIX = [
    'varying vec2 vUv; uniform sampler2D t1; uniform sampler2D t2; uniform sampler2D t3; uniform sampler2D t4;',
    'void main() { vec3 bloom = (texture2D(t1, vUv).rgb + texture2D(t2, vUv).rgb) * 0.5 + (texture2D(t3, vUv).rgb + texture2D(t4, vUv).rgb) * 0.5 + texture2D(t4, vUv).rgb;',
    '  gl_FragColor = vec4(bloom / 3.0, 1.0); }'
  ].join('\n');
  // Light shafts, step 1: Wicked draws the sky in "dark mode" (skyHF.hlsli: pow(saturate(dot(sunDirection, rayDirection)), 64) * sunColor * luminance,
  // clouds black) through the depth test, so only the sky around the sun that is not hidden by the scene stays bright (wiRenderPath3D.cpp RenderLightShafts,
  // "sun stencil cutout"), then downsamples it 4x. Here both happen in one quarter-resolution pass that reads the scene depth.
  var FS_SHAFT_CUT = [
    'varying vec2 vUv; uniform sampler2D tDepth; uniform vec2 uRcp; uniform vec3 uFwd; uniform vec3 uRight; uniform vec3 uUp; uniform vec3 uShaftCol;',
    GL_SKY,
    'void main() {',
    '  vec3 V = normalize(uFwd + (vUv.x * 2.0 - 1.0) * uRight + (vUv.y * 2.0 - 1.0) * uUp);',
    '  float s = pow(clamp(dot(uSunDir, V), 0.0, 1.0), 64.0);',
    '  vec3 color = vec3(0.0);',
    '  if (s > 0.002) {',
    '    float vis = step(0.99999, texture2D(tDepth, vUv + vec2(-1.0, -1.0) * uRcp).x) + step(0.99999, texture2D(tDepth, vUv + vec2(1.0, -1.0) * uRcp).x)',
    '              + step(0.99999, texture2D(tDepth, vUv + vec2(-1.0, 1.0) * uRcp).x) + step(0.99999, texture2D(tDepth, vUv + vec2(1.0, 1.0) * uRcp).x);',
    '    if (vis > 0.0) {',
    '      color = s * uShaftCol * skyLuminance(V) * (vis * 0.25);',
    '#ifdef CLOUDS',
    '      color *= 1.0 - cloudLayer(V).a;',
    '#endif',
    '    }',
    '  }',
    '  gl_FragColor = vec4(color, 1.0);',
    '}'
  ].join('\n');
  // Light shafts, step 2: lightShaftsCS.hlsl, the radial blur toward the sun on screen. Wicked Engine, MIT.
  // params0 = density 0.65, weight 0.25, decay 0.945, exposure = strength (wiRenderer.cpp Postprocess_LightShafts).
  var FS_SHAFT_BLUR = [
    'varying vec2 vUv; uniform sampler2D tInput; uniform vec2 uLightPos; uniform vec4 uParams;',
    'void main() {',
    '  vec2 uv = vUv;',
    '  vec3 color = texture2D(tInput, uv).rgb;',
    '  vec2 deltaTexCoord = uv - uLightPos;',
    '  deltaTexCoord *= uParams.x / float(NUM_SAMPLES);',
    '  float illuminationDecay = 1.0;',
    '  for (int i = 0; i < NUM_SAMPLES; i++) {',
    '    uv -= deltaTexCoord;',
    '    vec3 sam = texture2D(tInput, uv).rgb;',
    '    sam *= illuminationDecay * uParams.y;',
    '    color += sam;',
    '    illuminationDecay *= uParams.z;',
    '  }',
    '  color *= uParams.w;',
    '  gl_FragColor = vec4(color, 1.0);',
    '}'
  ].join('\n');
  // The composite: tonemapCS.hlsl (exposure, bloom, ACES, sRGB curve, dither, contrast / brightness / saturation) with, folded into the same
  // full-screen pass to save fill rate: the additive light shafts (wiRenderPath3D.cpp "Contribute LightShafts"), sharpenCS.hlsl, a vignette
  // and the wet ground. Wicked Engine, MIT. ApplySRGBCurve_Fast comes from WickedEngine/shaders/ColorSpaceUtility.hlsli:
  //   Copyright (c) Microsoft. All rights reserved. This code is licensed under the MIT License (MIT). Developed by Minigraph. Author: James Stanard
  // saturationMatrix is from WickedEngine/shaders/globals.hlsli.
  var FS_COMPOSITE = [
    'varying vec2 vUv; uniform sampler2D tScene; uniform vec2 uRcp; uniform float uExposure; uniform vec4 uGrade;            // contrast, brightness, saturation, vignette',
    '#ifdef AO',
    'uniform sampler2D tAO; uniform float uAO;',
    '#endif',
    '#ifdef BLOOM',
    'uniform sampler2D tBloom; uniform float uBloom;',
    '#endif',
    '#ifdef SHAFTS',
    'uniform sampler2D tShafts; uniform float uShaftFade;',
    '#endif',
    '#ifdef SHARPEN',
    'uniform float uSharpen;',
    '#endif',
    '#ifdef WET',
    'uniform sampler2D tDepth; uniform sampler2D tNoise; uniform vec3 uFwd; uniform vec3 uRight; uniform vec3 uUp; uniform vec3 uCamPos; uniform vec2 uNearFar;',
    'uniform float uWet; uniform vec3 uSkyRefl; uniform vec3 uLightDir; uniform vec3 uLightCol; uniform mat4 uViewProj; uniform float uTime;',
    '#endif',
    GL_TONEMAP,
    'vec3 ApplySRGBCurve_Fast(vec3 x) { return mix(1.13005 * sqrt(max(x - 0.00228, 0.0)) - 0.13448 * x + 0.005719, 12.92 * x, vec3(lessThan(x, vec3(0.0031308)))); }',
    'vec3 toDisplay(vec3 hdr) {',
    '#ifdef TONEMAP',
    '  return ApplySRGBCurve_Fast(gameTonemap(hdr));',
    '#else',
    '  return ApplySRGBCurve_Fast(clamp(hdr, 0.0, 1.0));            // TONEMAP_FLAG_CLAMP',
    '#endif',
    '}',
    'void main() {',
    '  vec3 result = texture2D(tScene, vUv).rgb;',
    '#ifdef AO',
    // full strength in the shade, less on surfaces in direct sun, none on things that glow
    '  { float ao = texture2D(tAO, vUv).r, lm = dot(result, vec3(0.3, 0.59, 0.11)) * uExposure; result *= mix(1.0, ao, uAO * mix(1.0, 0.5, smoothstep(0.25, 0.9, lm)) * (1.0 - smoothstep(1.2, 2.2, lm))); }',
    '#endif',
    '#ifdef SHARPEN',
    // sharpenCS.hlsl: center + (4 * center - top - bottom - left - right) * amount, measured on the display-referred picture as in Wicked (its sharpen runs after tone mapping)
    '  vec3 sharp = 4.0 * toDisplay(result * uExposure) - toDisplay(texture2D(tScene, vUv + vec2(0.0, -1.0) * uRcp).rgb * uExposure) - toDisplay(texture2D(tScene, vUv + vec2(-1.0, 0.0) * uRcp).rgb * uExposure)',
    '             - toDisplay(texture2D(tScene, vUv + vec2(1.0, 0.0) * uRcp).rgb * uExposure) - toDisplay(texture2D(tScene, vUv + vec2(0.0, 1.0) * uRcp).rgb * uExposure);',
    '#endif',
    '#ifdef WET',
    // Wet ground. Wicked keeps a wet map per object and turns it into darker albedo and lower roughness inside the surface shader (wetmap_updateCS.hlsl).
    // The game's materials must stay untouched, so the same two effects are applied here on surfaces that face up, found from the depth buffer.
    '  float depth = texture2D(tDepth, vUv).x;',
    '  if (depth < 0.99999) {',
    '    float z = uNearFar.x * uNearFar.y / (uNearFar.y - depth * (uNearFar.y - uNearFar.x));            // distance along the view axis',
    '    vec3 ray = uFwd + (vUv.x * 2.0 - 1.0) * uRight + (vUv.y * 2.0 - 1.0) * uUp;',
    '    vec3 P = uCamPos + ray * z;',
    '    vec3 N = normalize(cross(dFdx(P), dFdy(P)));            // flat normal from the reconstructed position (the first way described in ssaoCS.hlsl)',
    '    vec3 Vn = normalize(-ray); if (dot(N, Vn) < 0.0) N = -N;',
    '    float w = uWet * smoothstep(0.86, 0.97, N.y) * (1.0 - smoothstep(70.0, 150.0, z));',
    '    w *= 1.0 - smoothstep(0.02, 0.06, fwidth(z) / z);            // not across depth edges, where the normal is meaningless',
    '    float lum = dot(result, vec3(0.3, 0.59, 0.11)); w *= 1.0 - 0.75 * clamp((result.g - max(result.r, result.b)) * 5.0 / (lum + 0.03), 0.0, 1.0);            // grass soaks water up, it does not shine',
    '    if (w > 0.002) {',
    '      float puddle = smoothstep(0.52, 0.68, texture2D(tNoise, P.xz * 0.021).r) * smoothstep(0.6, 1.0, uWet);',
    '      float ripple = texture2D(tNoise, P.xz * 0.9 + vec2(uTime * 0.7, -uTime * 0.5)).b - 0.5;',
    '      N = normalize(N + vec3(ripple, 0.0, -ripple) * mix(0.05, 0.015, puddle));',
    '      float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, Vn), 0.0), 5.0);',
    '      float gloss = mix(0.16, 0.85, puddle);',
    '      result *= 1.0 - w * mix(0.3, 0.45, puddle);            // wet surfaces are darker',
    '      vec3 refl = uSkyRefl;',
    '#ifdef BLOOM',
    // bright things above the ground (lamps, headlights, lit windows) mirror in it: follow the reflected ray to three distances and read the blurred bright pass there
    '      vec3 Rr = reflect(-Vn, vec3(0.0, 1.0, 0.0)); vec3 glow = vec3(0.0);',
    '      for (int i = 0; i < 3; i++) { vec4 c = uViewProj * vec4(P + Rr * (3.0 + float(i) * float(i) * 6.0), 1.0); vec2 ruv = c.xy / max(c.w, 0.001) * 0.5 + 0.5;',
    '        glow += texture2D(tBloom, clamp(ruv, 0.0, 1.0)).rgb * step(0.0, c.w); }',
    '      refl += glow * (4.0 / uExposure);',
    '#endif',
    '      vec3 Hn = normalize(uLightDir + Vn);',
    '      refl += uLightCol * pow(max(dot(N, Hn), 0.0), mix(90.0, 600.0, puddle)) * mix(1.5, 8.0, puddle);            // the sun or the moon glints on it',
    '      result += refl * fres * gloss * w;',
    '    }',
    '  }',
    '#endif',
    '#ifdef SHAFTS',
    '  result += texture2D(tShafts, vUv).rgb * uShaftFade;',
    '#endif',
    '  result *= uExposure;',
    '#ifdef BLOOM',
    '  result += texture2D(tBloom, vUv).rgb * uBloom;',
    '#endif',
    '  result = toDisplay(result);',
    '#ifdef SHARPEN',
    '  result = clamp(result + sharp * uSharpen, 0.0, 1.0);',
    '#endif',
    '#ifdef DITHER',
    '  result += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 128.0;            // dithering before outputting to SDR will reduce color banding',
    '#endif',
    '#ifdef GRADE',
    '  result = (result - 0.5) * uGrade.x + 0.5 + uGrade.y;',
    '  result = mix(vec3(dot(result, vec3(0.3086, 0.6094, 0.0820))), result, uGrade.z);            // saturationMatrix',
    '#endif',
    '#ifdef VIGNETTE',
    '  vec2 vq = vUv - 0.5; result *= 1.0 - uGrade.w * smoothstep(0.25, 1.0, dot(vq, vq) * 2.0);',
    '#endif',
    '  gl_FragColor = vec4(clamp(result, 0.0, 1.0), 1.0);',
    '}'
  ].join('\n');
  // Ambient occlusion from the depth buffer (written for this game): corners, the ground under cars and people, and the inside of
  // porches receive less sky light. Half resolution, 12 taps on a spiral turned per pixel, then a depth-aware blur in two passes.
  // Output: red = open share (1 = nothing nearby), green = distance along the view axis for the blur.
  var FS_AO = [
    'varying vec2 vUv; uniform sampler2D tDepth; uniform vec2 uRcp; uniform vec2 uNearFar; uniform vec2 uProj; uniform float uRadius;',
    'float lz(vec2 uv) { float d = texture2D(tDepth, uv).x; return uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x)); }',
    'vec3 vp(vec2 uv, float z) { return vec3((uv * 2.0 - 1.0) * uProj * z, -z); }',
    'void main() {',
    '  float z = lz(vUv); if (z > 160.0) { gl_FragColor = vec4(1.0, z, 0.0, 1.0); return; }',
    '  vec3 P = vp(vUv, z);',
    // the normal from the nearer neighbour on each axis, so silhouettes do not bend it
    '  float zr = lz(vUv + vec2(uRcp.x, 0.0)), zl = lz(vUv - vec2(uRcp.x, 0.0)), zu = lz(vUv + vec2(0.0, uRcp.y)), zd = lz(vUv - vec2(0.0, uRcp.y));',
    '  vec3 dx = abs(zr - z) < abs(zl - z) ? vp(vUv + vec2(uRcp.x, 0.0), zr) - P : P - vp(vUv - vec2(uRcp.x, 0.0), zl);',
    '  vec3 dy = abs(zu - z) < abs(zd - z) ? vp(vUv + vec2(0.0, uRcp.y), zu) - P : P - vp(vUv - vec2(0.0, uRcp.y), zd);',
    '  vec3 N = normalize(cross(dx, dy));',
    '  float R = uRadius * (1.0 + z * 0.03); vec2 sr = min(vec2(R) / (uProj * z * 2.0), vec2(0.16));',
    '  float a0 = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), occ = 0.0;',
    '  for (int i = 0; i < 12; i++) { float f = (float(i) + 0.5) / 12.0, a = a0 + float(i) * 2.3999632; vec2 uv = vUv + vec2(cos(a), sin(a)) * sr * sqrt(f) * mix(0.35, 1.0, f);',
    '    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) continue; vec3 V = vp(uv, lz(uv)) - P; float d2 = dot(V, V), nv = dot(V, N);',
    '    occ += max(nv - 0.02 - z * 0.0012, 0.0) / sqrt(d2 + 0.0025) * max(1.0 - d2 / (R * R), 0.0); }',
    '  float ao = clamp(1.0 - occ * 0.30, 0.0, 1.0); gl_FragColor = vec4(mix(ao, 1.0, smoothstep(90.0, 160.0, z)), z, 0.0, 1.0);',
    '}'
  ].join('\n');
  var FS_AO_BLUR = [
    'varying vec2 vUv; uniform sampler2D tInput; uniform vec2 uDir;',
    'void main() { vec2 c = texture2D(tInput, vUv).rg; float s = c.r, w = 1.0;',
    '  for (int i = 1; i <= 3; i++) for (int k = -1; k <= 1; k += 2) { vec2 t = texture2D(tInput, vUv + uDir * float(i * k)).rg; float q = exp(-float(i * i) * 0.13) * max(0.0, 1.0 - abs(t.g - c.g) / (0.12 + c.g * 0.025)); s += t.r * q; w += q; }',
    '  gl_FragColor = vec4(s / w, c.g, 0.0, 1.0); }'
  ].join('\n');
  // Anti-aliasing of the final picture when the scene target has no MSAA. Wicked runs NVIDIA FXAA 3.11 here (fxaaCS.hlsl includes fxaa.hlsli).
  // That file says "COPYRIGHT (C) 2010, 2011 NVIDIA CORPORATION. ALL RIGHTS RESERVED" and grants no licence, so none of it is copied.
  // This is an independent, much shorter filter built on the same published idea (find the local contrast from the luma of the neighbours,
  // leave flat areas alone, blend across the edge), with Wicked's settings: green as luma, edge threshold 0.166, minimum 0.0833, subpixel 0.75.
  var FS_AA = [
    'varying vec2 vUv; uniform sampler2D tInput; uniform vec2 uRcp;',
    'void main() {',
    '  vec3 cM = texture2D(tInput, vUv).rgb;',
    '  float lM = cM.g;',
    '  float lN = texture2D(tInput, vUv + vec2(0.0, uRcp.y)).g; float lS = texture2D(tInput, vUv - vec2(0.0, uRcp.y)).g;',
    '  float lE = texture2D(tInput, vUv + vec2(uRcp.x, 0.0)).g; float lW = texture2D(tInput, vUv - vec2(uRcp.x, 0.0)).g;',
    '  float lMax = max(lM, max(max(lN, lS), max(lE, lW))); float lMin = min(lM, min(min(lN, lS), min(lE, lW)));',
    '  float range = lMax - lMin;',
    '  if (range < max(0.0833, lMax * 0.166)) { gl_FragColor = vec4(cM, 1.0); return; }',
    '  float lNE = texture2D(tInput, vUv + uRcp).g; float lSW = texture2D(tInput, vUv - uRcp).g;',
    '  float lNW = texture2D(tInput, vUv + vec2(-uRcp.x, uRcp.y)).g; float lSE = texture2D(tInput, vUv + vec2(uRcp.x, -uRcp.y)).g;',
    '  float edgeH = abs(lNW + lNE - 2.0 * lN) + 2.0 * abs(lW + lE - 2.0 * lM) + abs(lSW + lSE - 2.0 * lS);            // how strongly the picture changes along a column',
    '  float edgeV = abs(lNW + lSW - 2.0 * lW) + 2.0 * abs(lN + lS - 2.0 * lM) + abs(lNE + lSE - 2.0 * lE);            // ... and along a row',
    '  bool horizontal = edgeV >= edgeH;            // true: the edge runs left to right, so blend up or down',
    '  float l1 = horizontal ? lS : lW; float l2 = horizontal ? lN : lE;',
    '  float g1 = abs(l1 - lM); float g2 = abs(l2 - lM);',
    '  float sgn = g1 >= g2 ? -1.0 : 1.0;',
    '  float avg = (2.0 * (lN + lS + lE + lW) + lNE + lNW + lSE + lSW) / 12.0;',
    '  float sub = clamp(abs(avg - lM) / range, 0.0, 1.0); sub = sub * sub * (3.0 - 2.0 * sub);',
    '  float blend = max(sub * sub * 0.75, 0.5 * smoothstep(0.0, 1.0, max(g1, g2) / range) * 0.66);',
    '  vec2 off = horizontal ? vec2(0.0, sgn * uRcp.y) : vec2(sgn * uRcp.x, 0.0);',
    '  vec3 a = texture2D(tInput, vUv + off * blend).rgb;',
    '  vec2 along = horizontal ? vec2(uRcp.x, 0.0) : vec2(0.0, uRcp.y);',
    '  vec3 b = (texture2D(tInput, vUv + off * blend + along * 1.5).rgb + texture2D(tInput, vUv + off * blend - along * 1.5).rgb) * 0.5;',
    '  float lb = b.g; vec3 c = (lb < lMin || lb > lMax) ? a : mix(a, b, 0.5);',
    '  gl_FragColor = vec4(c, 1.0);',
    '}'
  ].join('\n');
  // Rain. Wicked's rain is a GPU particle emitter that follows the camera, set up from the weather (rain_amount, rain_length, rain_speed, rain_scale,
  // rain_color in ShaderInterop_Weather.h; wiScene.cpp). Here the same streaks are a fixed set of quads wrapped inside a box around the camera,
  // moved entirely in the vertex shader. Idea and parameters from Wicked Engine (MIT); no shader code was copied for this part.
  var VS_RAIN = [
    'attribute vec4 seed; attribute vec2 corner; uniform vec3 uVel; uniform float uTime; uniform vec3 uBox; uniform vec2 uSize; varying float vA; varying float vX;',
    'void main() {',
    '  vec3 p = seed.xyz * uBox + uVel * (uTime * (0.8 + 0.4 * seed.w));',
    '  p = mod(p - cameraPosition, uBox) - 0.5 * uBox + cameraPosition;',
    '  vec3 dir = normalize(uVel);',
    '  vec3 toCam = cameraPosition - p; float dist = length(toCam);',
    '  vec3 side = normalize(cross(dir, toCam));',
    '  p += dir * (corner.y * uSize.x * (0.7 + 0.6 * seed.w)) + side * (corner.x * uSize.y * (1.0 + dist * 0.06));',
    '  vA = (1.0 - smoothstep(uBox.x * 0.3, uBox.x * 0.5, dist)) * smoothstep(0.4, 1.6, dist) * (0.5 + 0.5 * seed.w); vX = corner.x;',
    '  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);',
    '}'
  ].join('\n');
  var FS_RAIN = [
    'uniform vec4 uColor; varying float vA; varying float vX;',
    'void main() {',
    '  gl_FragColor = vec4(uColor.rgb, uColor.a * vA * (1.0 - abs(vX) * 2.0));',
    '  #include <tonemapping_fragment>',
    '  #include <encodings_fragment>',
    '}'
  ].join('\n');

  // =====================================================================================================================
  // runtime state
  // =====================================================================================================================
  var caps = { half: false, depthTex: false, deriv: false, gl2: false, maxSamples: 0 };
  var sky = null, rain = null, chain = null, chainOn = false, chainFailed = null, clock = 0;
  var fsCam, fsScene, fsMesh, emptyScene, hookMesh, msFlag = true;
  var v2 = null, v3a = null, v3b = null, v3c = null, m4 = null;
  var base = null;            // values of the game that are overridden while the sky is on (restored when it is switched off)
  var ST = { sunDir: null, moonDir: null, lightDir: null, sunUp: 0, night: 0, exposure: 1, fog: null, skyRefl: null, lightCol: null, zenith: null, shaftFade: 0, inside: false, lastSunY: 9, lastProbeY: 9, lastCov: -1 };

  function testTarget(type) {
    try {
      var rt = new T.WebGLRenderTarget(4, 4, { type: type, format: T.RGBAFormat, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false, stencilBuffer: false });
      var gl = R.getContext(); R.setRenderTarget(rt); var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE; R.setRenderTarget(null); rt.dispose(); return ok;
    } catch (e) { try { R.setRenderTarget(null); } catch (_) {} return false; }
  }
  function fsMat(fs, uniforms, defines, ext) {
    return new T.ShaderMaterial({ vertexShader: VS_FS, fragmentShader: fs, uniforms: uniforms || {}, defines: defines || {}, depthTest: false, depthWrite: false, toneMapped: false, fog: false, extensions: ext || {} });
  }
  function pass(material, target) { fsMesh.material = material; R.setRenderTarget(target); R.render(fsScene, fsCam); }
  function programOk(material) { var p = R.properties.get(material).currentProgram; return !(p && p.diagnostics && p.diagnostics.runnable === false); }

  // ---------- boot: tone mapping inside the game's own materials, capabilities, look-up tables ----------
  function init(boot) {
    B = boot; T = boot.THREE; R = boot.renderer;
    v2 = new T.Vector2(); v3a = new T.Vector3(); v3b = new T.Vector3(); v3c = new T.Vector3(); m4 = new T.Matrix4();
    ST.sunDir = new T.Vector3(0, 1, 0); ST.moonDir = new T.Vector3(0, -1, 0); ST.lightDir = new T.Vector3(0, 1, 0); ST.fog = new T.Color(); ST.skyRefl = new T.Color(); ST.lightCol = new T.Color(); ST.zenith = new T.Color();
    var gl = R.getContext(); caps.gl2 = R.capabilities.isWebGL2; caps.maxSamples = R.capabilities.maxSamples || 0;
    gl.getExtension('EXT_color_buffer_half_float'); if (caps.gl2) gl.getExtension('EXT_color_buffer_float');
    caps.half = (caps.gl2 || (!!R.extensions.get('OES_texture_half_float') && !!R.extensions.get('OES_texture_half_float_linear'))) && testTarget(T.HalfFloatType);
    caps.depthTex = caps.gl2 || !!R.extensions.get('WEBGL_depth_texture');
    caps.deriv = caps.gl2 || !!R.extensions.get('OES_standard_derivatives');
    // The ACES fit goes into three.js' custom tone mapping slot, so that on the cheap path (no render targets at all) every material of the game
    // tone-maps its own output. A negative exposure means "leave the colour alone": that is what the HDR chain uses while it fills its target.
    T.ShaderChunk.tonemapping_pars_fragment = T.ShaderChunk.tonemapping_pars_fragment.replace('vec3 CustomToneMapping( vec3 color ) { return color; }',
      GL_TONEMAP + '\nvec3 CustomToneMapping( vec3 color ) { if ( toneMappingExposure < 0.0 ) return color; return gameTonemap( color * toneMappingExposure ); }');
    if (T.ShaderChunk.tonemapping_pars_fragment.indexOf('gameTonemap') < 0) throw new Error('tone mapping chunk not found');
    R.toneMapping = T.CustomToneMapping; R.toneMappingExposure = -1;
    fsCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1); fsScene = new T.Scene(); fsScene.autoUpdate = false; emptyScene = new T.Scene(); emptyScene.autoUpdate = false;
    fsMesh = new T.Mesh(new T.PlaneGeometry(2, 2), null); fsMesh.frustumCulled = false; fsScene.add(fsMesh);
    var t0 = performance.now(), hi = ENG.tier !== 'low';
    if (!hi) { MW = 16; MH = 16; }
    transLUT = buildTransmittance(); msLUT = buildMultiScat(hi ? 6 : 5, hi ? 16 : 12);
    var i, mx = 0; for (i = 0; i < msLUT.length; i++) if (msLUT[i] > mx) mx = msLUT[i]; msScale = mx * 1.02 || 1;
    POST.lutMs = +(performance.now() - t0).toFixed(1);
    if (ENG.debug) console.info('[post] atmosphere tables built in', POST.lutMs, 'ms; half-float targets:', caps.half, 'webgl2:', caps.gl2, 'max samples:', caps.maxSamples);
    POST.caps = caps;
    guardInstanceColor();
  }

  // three.js r128 keeps a material's program when an InstancedMesh without instance colours is drawn with a material whose program was built for
  // one with instance colours (the game's pools share materials that way), and then fails with "reading 'isInterleavedBufferAttribute'".
  // Whether it happens depends on which mesh is drawn first after a recompile, and switching the chain on or off recompiles every material
  // (render targets use no tone mapping and linear output). Guard: an instanced mesh without colours is drawn with a shared white colour
  // attribute (multiplying by one changes nothing), so every program agrees. The game's own data is never touched.
  var white = null, holder = null;
  function guardInstanceColor() {
    var orig = R.renderBufferDirect;
    R.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
      if (object && object.isInstancedMesh && !object.instanceColor) {
        if (!white || white.count < object.count) { var n = Math.max(16384, object.count * 2), a = new Float32Array(n * 3); a.fill(1); white = new T.InstancedBufferAttribute(a, 3); if (holder) holder.instanceColor = white; }
        // three uploads instance colours while it collects the scene (before this call), so a buffer set only here never reaches the GPU
        // and WebGL reads the default (0, 0, 0): black. The holder, a tiny never-visible instanced mesh in the scene, gets it uploaded.
        if (!holder) { holder = new T.InstancedMesh(new T.BufferGeometry(), new T.MeshBasicMaterial(), 1); holder.instanceColor = white; holder.frustumCulled = false; holder.name = 'postWhiteHolder'; holder.geometry.setAttribute("position", new T.BufferAttribute(new Float32Array(9), 3)); ENG.boot.scene.add(holder); }
        object.instanceColor = white;
        try { return orig.apply(this, arguments); } finally { object.instanceColor = null; }
      }
      return orig.apply(this, arguments);
    };
  }

  // ---------- sky ----------
  function buildSky() {
    var g = G, hi = ENG.tier !== 'low', nsz = hi ? 256 : 128;
    var t0 = performance.now();
    // R: cloud shape, G: billows (cells), B: fine detail, A: weather map (where clouds form)
    var noise = window.NOISE && NOISE.ok ? NOISE.texture(nsz, [{ seed: 11, type: 'perlin', freq: 4, octaves: 4, gain: 0.55 }, { seed: 5, type: 'cellular', freq: 7, cell: 'distance', jitter: 1 }, { seed: 23, type: 'simplex', freq: 9, octaves: 3 }, { seed: 99, type: 'simplex', freq: 2, octaves: 3 }]) : null;
    if (noise) { var d = noise.image.data, i; for (i = 1; i < d.length; i += 4) d[i] = 255 - d[i]; noise.needsUpdate = true; }            // cell distance -> round billows
    POST.noiseMs = +(performance.now() - t0).toFixed(1);
    var skyType = caps.half ? T.HalfFloatType : T.UnsignedByteType;
    var lut = new T.WebGLRenderTarget(SKYW, SKYH, { type: skyType, format: T.RGBAFormat, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false, stencilBuffer: false });
    lut.texture.generateMipmaps = false;
    // without half-float targets the table is stored as a square root in 8 bits
    var enc = caps.half ? { SKY_ENC: '(L)', SKY_DEC: '(e)' } : { SKY_ENC: 'sqrt(clamp((L) * 0.5, 0.0, 1.0))', SKY_DEC: '((e) * (e) * 2.0)' };
    var encSrc = '#define SKY_ENC(L) ' + enc.SKY_ENC + '\n#define SKY_DEC(e) ' + enc.SKY_DEC + '\n';
    var shared = { tTrans: { value: lutTexture(transLUT, TW, TH, 1) }, tMulti: { value: lutTexture(msLUT, MW, MH, msScale) }, uMsScale: { value: msScale }, uViewH: { value: AT.viewH } };
    var lutMat = fsMat(encSrc + FS_SKYLUT, { tTrans: shared.tTrans, tMulti: shared.tMulti, uMsScale: shared.uMsScale, uViewH: shared.uViewH, uSunCos: { value: 1 }, uSunI: { value: new T.Vector3() }, uMoonI: { value: new T.Vector3() } });
    var U = { tTrans: shared.tTrans, tMulti: shared.tMulti, uMsScale: shared.uMsScale, uViewH: shared.uViewH, tSky: { value: lut.texture }, tNoise: { value: noise },
      uSunDir: { value: ST.sunDir }, uSunDisc: { value: new T.Vector3() }, uMoonDisc: { value: new T.Vector3() }, uFogCol: { value: ST.fog },
      uCloud: { value: new T.Vector4(0.3, 1, 0, 0) }, uCloudLightDir: { value: new T.Vector3(0, 1, 0) }, uCloudSun: { value: new T.Vector3() }, uCloudAmb: { value: new T.Vector3() },
      uTime: { value: 0 }, uStars: { value: new T.Vector2() }, uStarRot: { value: new T.Matrix3() }, uDither: { value: 0 }, uHaze: { value: 1 } };
    var defs = { CLOUD_SHADOW_STEPS: hi ? 4 : 2 }; if (noise && S.clouds) defs.CLOUDS = 1;
    var mat = new T.ShaderMaterial({ uniforms: U, defines: defs, vertexShader: VS_DOME, fragmentShader: encSrc + FS_DOME, side: T.BackSide, depthWrite: false, fog: false });
    var dome = new T.Mesh(new T.SphereGeometry(1750, 32, 16), mat); dome.renderOrder = -10; dome.frustumCulled = false; dome.visible = false; dome.name = 'post-sky'; G.scene.add(dome);
    // sky brightness: Wicked's sky_exposure. Chosen so that the zenith at noon has about the blue of the game's old sky.
    var z = skyProbe(0, 1, 0, 0, 0.94, 0.34, [0, 0, 0]), gain = 0.46 / z[2];
    sky = { dome: dome, mat: mat, U: U, lut: lut, lutMat: lutMat, noise: noise, gain: gain, encSrc: encSrc, cloudsOn: !!defs.CLOUDS, starAng: 0, probe: [0, 0, 0], amb: new T.Color(), hor: new T.Color(), sunT: [1, 1, 1], moonT: [1, 1, 1] };
    base = { hemiSky: B.hemi.color.clone(), hemiGround: B.hemi.groundColor.clone(), fogNear: G.scene.fog.near, fogFar: G.scene.fog.far };
  }
  var _p = [0, 0, 0], _q = [0, 0, 0];
  function updateSkyState(dt) {
    var g = G, hour = g.hour, a = (hour - 6) / 12 * PI, el = Math.sin(a), U = sky.U;
    // the sun of the game: same path as the game's updateSky, the moon is exactly opposite (a full moon)
    ST.sunDir.set(Math.cos(a) * 260, el * 320, 120).normalize(); ST.moonDir.copy(ST.sunDir).negate();
    var sy = ST.sunDir.y, sunUp = sat(sy * 6 + 0.25), moonUp = sat(-sy * 6 - 0.35), oc = WX.overcast;
    ST.sunUp = sunUp;
    // twilight: the eye adapts while the sun sets (Wicked measures the luminance and adapts the exposure). The game has no such measure,
    // so the sky's sunlight term is raised as the sun goes down; the moon term is not.
    var tw = sat((0.01 - sy) / 0.21), adapt = 1 + 20 * tw * tw * (3 - 2 * tw) * sat((sy + 0.34) / 0.1);            // back to 1 once it is fully dark (the term is then only the faint multiple scattering)
    // probes of the atmosphere on the CPU (same model as the table on the GPU): only when the sun has moved a little
    if (Math.abs(sy - ST.lastProbeY) > 0.004 || ST.lastCov !== oc) {
      ST.lastProbeY = sy; ST.lastCov = oc;
      var sx = ST.sunDir.x, sz = ST.sunDir.z, hl = Math.hypot(sx, sz) || 1, ux = sx / hl, uz = sz / hl, mI = 0.022 * moonUp, i, hr = 0, hg = 0, hb = 0, zr, zg, zb;
      for (i = 0; i < 5; i++) {            // horizon ring, 5 directions from toward the sun to away from it (the ring is symmetric)
        var az = i / 4 * PI, cx = Math.cos(az), cz = Math.sin(az), dx = (ux * cx - uz * cz) * 0.9986, dz = (uz * cx + ux * cz) * 0.9986, w = i === 0 || i === 4 ? 0.125 : 0.25;
        skyProbe(dx, 0.052, dz, sx, sy, sz, _p); skyProbe(dx, 0.052, dz, -sx, -sy, -sz, _q);
        hr += (_p[0] * adapt + _q[0] * mI * 0.75) * w; hg += (_p[1] * adapt + _q[1] * mI * 0.85) * w; hb += (_p[2] * adapt + _q[2] * mI) * w;
      }
      skyProbe(0, 1, 0, sx, sy, sz, _p); skyProbe(0, 1, 0, -sx, -sy, -sz, _q);
      zr = _p[0] * adapt + _q[0] * mI * 0.75; zg = _p[1] * adapt + _q[1] * mI * 0.85; zb = _p[2] * adapt + _q[2] * mI;
      var gn = sky.gain; sky.hor.setRGB(hr * gn, hg * gn, hb * gn); ST.zenith.setRGB(zr * gn, zg * gn, zb * gn);
      if (sy > -0.02) transmittance(AT.viewH, Math.max(sy, 0.0), sky.sunT); else sky.sunT[0] = sky.sunT[1] = sky.sunT[2] = 0;
      transmittance(AT.viewH, Math.max(-sy, 0.0), sky.moonT);
    }
    // sky-view table: redraw when the sun moved by about a tenth of a degree
    if (Math.abs(sy - ST.lastSunY) > 0.0015) {
      ST.lastSunY = sy; var lm = sky.lutMat.uniforms, gI = sky.gain, mi = 0.022 * moonUp * gI;
      lm.uSunCos.value = sy; lm.uSunI.value.set(gI * adapt, gI * adapt, gI * adapt); lm.uMoonI.value.set(mi * 0.75, mi * 0.85, mi);
      var prev = R.getRenderTarget(); pass(sky.lutMat, sky.lut); R.setRenderTarget(prev);
    }
    // lights of the scene. The game set them a moment ago in its own updateSky; the sky model replaces colour and direction, weather dims the sun.
    var T3 = sky.sunT, mx = Math.max(T3[0], T3[1], T3[2], 1e-4), sun = B.sun, hemi = B.hemi, night = gameNight();
    var useMoon = sy < -0.06, L = useMoon ? ST.moonDir : ST.sunDir; ST.lightDir.copy(L);
    var px = g.player.x, py = g.player.y, pz = g.player.z, ly = Math.max(L.y, 0.14), ln = 420 / Math.hypot(L.x, ly, L.z);
    sun.position.set(px + L.x * ln, pz + ly * ln, -py + L.z * ln); sun.target.position.set(px, pz, -py);
    var dayI = 1.1 * sat(sy * 3.2) * (1 - 0.82 * oc), moonI = 0.09 * moonUp * (1 - 0.7 * oc);
    if (useMoon) { sun.color.setRGB(0.62, 0.74, 1.0); sun.intensity = 0.03 + moonI; }
    else { var k = 0.88; sun.color.setRGB(1 - k + k * T3[0] / mx, 1 - k + k * T3[1] / mx, 1 - k + k * T3[2] / mx * 0.92); sun.intensity = 0.03 + dayI; }
    // ambient: the game's intensity, tinted by the sky above (blue by day, deep blue at night, grey under clouds)
    var zc = ST.zenith, zm = Math.max(zc.r, zc.g, zc.b, 1e-4), tint = 0.45;
    hemi.color.setRGB(base.hemiSky.r * (1 - tint) + tint * (0.55 + 0.45 * zc.r / zm), base.hemiSky.g * (1 - tint) + tint * (0.55 + 0.45 * zc.g / zm), base.hemiSky.b * (1 - tint) + tint * (0.55 + 0.45 * zc.b / zm));
    hemi.color.lerp(_grey.setRGB(0.86, 0.88, 0.92), oc * 0.8);
    hemi.intensity = (0.2 + 0.36 * (1 - night)) * (1 + 0.18 * oc * (1 - night)) * (1 - 0.25 * oc * night);
    // fog: the colour of the sky at the horizon; clouds grey it and rain pulls it closer
    var cloudGrey = sunUp * (0.5 - 0.18 * WX.rain) + 0.012 + 0.03 * moonUp;
    ST.fog.copy(sky.hor).lerp(_grey.setRGB(cloudGrey * 0.93, cloudGrey * 0.96, cloudGrey), sat(oc * 0.92));
    g.scene.fog.color.copy(ST.fog); if (!g.inside) g.scene.background = ST.fog;
    g.scene.fog.near = base.fogNear * (1 - 0.6 * WX.rain - 0.2 * oc * (1 - WX.rain)); g.scene.fog.far = base.fogFar * (1 - 0.42 * WX.rain - 0.15 * oc * (1 - WX.rain));
    // what the wet ground mirrors
    ST.skyRefl.copy(ST.fog).lerp(ST.zenith, 0.35);
    ST.lightCol.copy(sun.color).multiplyScalar(sun.intensity * (useMoon ? 2.5 : 1.0));
    // dome uniforms
    var disc = 34 * (1 - 0.97 * sat(oc * 1.15)); U.uSunDisc.value.set(disc, disc, disc);
    var md = 2.6 * moonUp * (1 - 0.9 * oc); U.uMoonDisc.value.set(md * 0.92, md * 0.96, md);
    var sv = sat((-sy - 0.06) / 0.2); sv *= sv; U.uStars.value.set(sv * (S.stars > 0 ? 1 : 0) * (1 - sat(oc * 1.3)), sat(S.stars));
    sky.starAng += dt * 0.004; U.uStarRot.value.set(Math.cos(sky.starAng), 0, Math.sin(sky.starAng), 0, 1, 0, -Math.sin(sky.starAng), 0, Math.cos(sky.starAng));
    U.uTime.value = clock;
    // clouds: lit by the sun through the atmosphere (red at dusk), or by the moon; ambient from the sky above them
    var cs = useMoon ? 0.14 * moonUp * (1 - 0.6 * oc) : 9.0 * sat(sy * 5 + 0.12) * (1 - 0.55 * oc) * (1 - 0.5 * WX.rain), cl = U.uCloudSun.value;
    if (useMoon) cl.set(cs * 0.75, cs * 0.85, cs); else cl.set(cs * T3[0], cs * T3[1], cs * T3[2]);
    U.uCloudLightDir.value.copy(L); if (U.uCloudLightDir.value.y < 0.03) { U.uCloudLightDir.value.y = 0.03; U.uCloudLightDir.value.normalize(); }
    var amb = 1.15 * (1 - 0.45 * oc * WX.rain) * (1 - 0.3 * WX.rain);            // rain clouds are dark U.uCloudAmb.value.set((zc.r * 0.8 + sky.hor.r * 0.5) * amb, (zc.g * 0.8 + sky.hor.g * 0.5) * amb, (zc.b * 0.8 + sky.hor.b * 0.5) * amb);
    sky.wx = (sky.wx || 0) + dt * WX.wind[0] * 0.0016 * (1 + WX.rain * 2); sky.wz = (sky.wz || 0) + dt * WX.wind[1] * 0.0016 * (1 + WX.rain * 2);
    U.uCloud.value.set(S.clouds ? WX.clouds : 0, 1 + 0.8 * oc, sky.wx % 1, sky.wz % 1);
    U.uDither.value = chainOn ? 0 : 1 / 255;
    // the game's own dome, stars and sprite clouds step aside
    var vis = !g.inside; sky.dome.visible = vis; sky.dome.position.copy(g.camera.position);
    g.skyDome.visible = false; g.stars.visible = false; var c = g.clouds, n; for (n = 0; n < c.length; n++) c[n].visible = false;
  }
  var _grey = null;

  // ---------- weather ----------
  var WK = { clear: { clouds: 0.3, overcast: 0, rain: 0 }, cloudy: { clouds: 0.72, overcast: 0.5, rain: 0 }, rain: { clouds: 1.0, overcast: 0.9, rain: 1 } };
  var wxT = { clouds: 0.3, overcast: 0, rain: 0 }, wxNext = 240 + Math.random() * 240;
  function setWeather(kind, instant) {
    if (kind === 'auto') { WX.auto = true; return; }
    if (!WK[kind]) return; WX.auto = false; applyWeather(kind, instant);
  }
  function applyWeather(kind, instant) {
    WX.kind = kind; var w = WK[kind]; wxT.clouds = kind === 'clear' ? 0.16 + Math.random() * 0.24 : w.clouds; wxT.overcast = w.overcast; wxT.rain = w.rain;
    if (instant) { WX.clouds = wxT.clouds; WX.overcast = wxT.overcast; WX.rain = wxT.rain; WX.wet = wxT.rain; }
  }
  function updateWeather(dt) {
    if (WX.auto && S.weatherAuto && gameStarted()) {
      wxNext -= dt;
      if (wxNext <= 0) {            // a slow cycle that mostly stays clear: this is Israel
        var r = Math.random(), k = WX.kind;
        var nk = k === 'clear' ? (r < 0.78 ? 'clear' : 'cloudy') : k === 'cloudy' ? (r < 0.5 ? 'clear' : r < 0.75 ? 'cloudy' : 'rain') : (r < 0.6 ? 'cloudy' : r < 0.85 ? 'clear' : 'rain');
        applyWeather(nk, false); wxNext = nk === 'rain' ? 100 + Math.random() * 140 : nk === 'cloudy' ? 150 + Math.random() * 200 : 240 + Math.random() * 360;
      }
    }
    var step = function (v, t, rate) { return v < t ? Math.min(t, v + rate * dt) : Math.max(t, v - rate * dt); };
    WX.clouds = step(WX.clouds, wxT.clouds, 0.02); WX.overcast = step(WX.overcast, wxT.overcast, 0.022);
    WX.rain = step(WX.rain, WX.clouds > 0.85 ? wxT.rain : 0, 0.05);            // it only starts once the sky has closed
    WX.wet = step(WX.wet, WX.rain > 0.05 ? 1 : 0, WX.rain > 0.05 ? 0.035 * WX.rain : 0.006);            // the ground soaks in half a minute and dries in a few
    var gust = window.NOISE && NOISE.wind ? NOISE.wind(G.player.x, G.player.y, clock) : 0;
    var WD = window.WIND;            // js/wind.js, when present: game coordinates (x east, y north); three.js z is south
    if (WD && isFinite(WD.dirX) && isFinite(WD.dirY) && isFinite(WD.strength)) { var ws = 0.4 + Math.min(2, Math.max(0, WD.strength)); WX.wind[0] = WD.dirX * ws; WX.wind[1] = -WD.dirY * ws; }
    else { WX.wind[0] = 0.8 + 0.3 * gust; WX.wind[1] = 0.6 + 0.2 * gust; }
  }
  function buildRain() {
    var n = ENG.tier === 'low' ? 1000 : 2800, seed = new Float32Array(n * 4 * 4), corner = new Float32Array(n * 4 * 2), idx = new Uint16Array(n * 6), rnd = ENG.rng(7781), i, j;
    for (i = 0; i < n; i++) {
      var a = rnd(), b = rnd(), c = rnd(), d = rnd();
      for (j = 0; j < 4; j++) { seed.set([a, b, c, d], (i * 4 + j) * 4); corner.set([j === 0 || j === 3 ? -0.5 : 0.5, j < 2 ? 0 : 1], (i * 4 + j) * 2); }
      idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    }
    var geo = new T.BufferGeometry(); geo.setAttribute('position', new T.BufferAttribute(new Float32Array(n * 4 * 3), 3)); geo.setAttribute('seed', new T.BufferAttribute(seed, 4)); geo.setAttribute('corner', new T.BufferAttribute(corner, 2)); geo.setIndex(new T.BufferAttribute(idx, 1));
    var U = { uVel: { value: new T.Vector3(1, -11, 0.7) }, uTime: { value: 0 }, uBox: { value: new T.Vector3(26, 18, 26) }, uSize: { value: new T.Vector2(0.9, 0.017) }, uColor: { value: new T.Vector4(0.7, 0.75, 0.82, 0.3) } };
    var mat = new T.ShaderMaterial({ uniforms: U, vertexShader: VS_RAIN, fragmentShader: FS_RAIN, transparent: true, depthWrite: false, fog: false });
    var mesh = new T.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 50; mesh.visible = false; mesh.name = 'post-rain'; G.scene.add(mesh);
    rain = { mesh: mesh, U: U, n: n, snd: null };
  }
  function updateRain(dt) {
    var on = WX.rain > 0.01 && !G.inside; rain.mesh.visible = on;
    if (on) {
      var U = rain.U; U.uTime.value = clock % 3600; rain.mesh.geometry.setDrawRange(0, Math.max(1, Math.round(rain.n * WX.rain)) * 6);
      U.uVel.value.set(WX.wind[0] * 3.0, -14, WX.wind[1] * 3.0);            // rain_speed; the wind slants it (a stormy downpour)
      // rain_color: lit by the sky by day; at night only what street light there is
      var lum = 0.1 + 0.9 * ST.sunUp, a = 0.34 + 0.34 * ST.sunUp;            // by day the streaks must stand out against the bright air U.uColor.value.set(0.62 * lum + 0.07, 0.68 * lum + 0.075, 0.76 * lum + 0.08, a);
    }
    rainSound(dt);
  }
  // The game context copies its 'started', 'night' and 'audio' getters as values (Object.assign in index.html calls them once at init),
  // so they are read here from their sources: the body class, the hour (same formula as the game's updateSky), and an audio context
  // created after the player has clicked start (the game's own context is not reachable).
  function gameStarted() { return document.body.classList.contains('started'); }
  function gameNight() { return 1 - sat(Math.sin((G.hour - 6) / 12 * PI) * 3 + 0.25); }
  var ownAC = null;
  function gameAudio() {
    var d = G && Object.getOwnPropertyDescriptor(G, 'audio'); if (d && d.get && G.audio) return G.audio;
    if (!ownAC) { try { ownAC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { ownAC = false; } }
    if (ownAC && ownAC.state === 'suspended') ownAC.resume().catch(function () {});
    return ownAC || null;
  }
  // soft rain sound through Web Audio
  function rainSound() {
    var want = S.rainSound && gameStarted() ? WX.rain * (G.inside ? 0.35 : 1) : 0, sn = rain.snd;
    if (!sn) {
      if (want <= 0.01) return; var AC = gameAudio(); if (!AC) return;
      try {
        var len = AC.sampleRate * 2 | 0, buf = AC.createBuffer(1, len, AC.sampleRate), d = buf.getChannelData(0), i, last = 0;
        for (i = 0; i < len; i++) { var wn = Math.random() * 2 - 1; last = last * 0.72 + wn * 0.28; d[i] = wn * 0.55 + last * 0.9; }
        for (i = 0; i < 2000; i++) { var f = i / 2000; d[i] = d[i] * f + d[len - 2000 + i] * (1 - f); }            // seamless loop
        var src = AC.createBufferSource(), hp = AC.createBiquadFilter(), lp = AC.createBiquadFilter(), gain = AC.createGain();
        src.buffer = buf; src.loop = true; src.loopEnd = (len - 2000) / AC.sampleRate; hp.type = 'highpass'; hp.frequency.value = 700; lp.type = 'lowpass'; lp.frequency.value = 6500; gain.gain.value = 0;
        src.connect(hp); hp.connect(lp); lp.connect(gain); gain.connect(AC.destination); src.start();
        sn = rain.snd = { AC: AC, gain: gain, lp: lp, v: 0 };
      } catch (e) { rain.snd = { dead: true }; return; }
    }
    if (sn.dead) return;
    if (Math.abs(want - sn.v) > 0.01) { sn.v = want; sn.gain.gain.setTargetAtTime(want * 0.16, sn.AC.currentTime, 0.4); sn.lp.frequency.setTargetAtTime(G.inside ? 1400 : 6500, sn.AC.currentTime, 0.3); }
  }

  // ---------- the chain ----------
  function wantChain() { return !chainFailed && caps.half && caps.depthTex && (S.hdr === true || (S.hdr === 'auto' && ENG.tier === 'high')); }
  function buildChain() {
    var gl = R.getContext(), c = { W: 0, H: 0, samples: 0, mats: {}, key: '', passes: 0, list: [] };
    c.mats.sep = fsMat(FS_BLOOM_SEP, { tInput: { value: null }, uRcp: { value: new T.Vector2() }, uExposure: { value: 1 }, uThreshold: { value: 1 } });
    c.mats.blur = fsMat(FS_BLUR, { tInput: { value: null }, uDir: { value: new T.Vector2() } });
    c.mats.mix = fsMat(FS_BLOOM_MIX, { t1: { value: null }, t2: { value: null }, t3: { value: null }, t4: { value: null } });
    c.mats.shaftBlur = fsMat(FS_SHAFT_BLUR, { tInput: { value: null }, uLightPos: { value: new T.Vector2() }, uParams: { value: new T.Vector4(0.65, 0.25, 0.945, 0.5) } }, { NUM_SAMPLES: 64 });
    c.mats.ao = fsMat(FS_AO, { tDepth: { value: null }, uRcp: { value: new T.Vector2() }, uNearFar: { value: new T.Vector2() }, uProj: { value: new T.Vector2() }, uRadius: { value: 0.9 } });
    c.mats.aoBlur = fsMat(FS_AO_BLUR, { tInput: { value: null }, uDir: { value: new T.Vector2() } });
    c.mats.aa = fsMat(FS_AA, { tInput: { value: null }, uRcp: { value: new T.Vector2() } });
    c.cam = { fwd: new T.Vector3(), right: new T.Vector3(), up: new T.Vector3() };
    // an invisible mesh that is drawn first in the main pass. three.js r128 resolves a multisampled target at the end of every render() into it;
    // the effects module draws after the scene, so that first resolve would be wasted. The hook switches it off for the scene render
    // (see msFlag and the isWebGLMultisampleRenderTarget getter in sizeChain) and the chain resolves once, after 'afterScene'.
    hookMesh = new T.Mesh(new T.BufferGeometry(), new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false, fog: false }));
    hookMesh.geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(9), 3)); hookMesh.frustumCulled = false; hookMesh.renderOrder = -1000; hookMesh.name = 'post-hook';
    hookMesh.onBeforeRender = function () { if (chainOn && chain && chain.samples) msFlag = false; };
    G.scene.add(hookMesh);
    return c;
  }
  function rt(w, h, type) {
    var t = new T.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), { type: type, format: T.RGBAFormat, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false, stencilBuffer: false });
    t.texture.generateMipmaps = false; return t;
  }
  function sizeChain(W, H) {
    var c = chain, gl = R.getContext(), i, k;
    for (k in c.t) { var o = c.t[k]; if (o && o.dispose) { if (o.depthTexture) o.depthTexture.dispose(); o.dispose(); } }
    c.t = {}; c.W = W; c.H = H; c.list = [];
    var px = W * H, want = S.msaa === 'auto' ? (px <= 2600000 ? 4 : 0) : (S.msaa | 0), samples = caps.gl2 ? Math.min(want, caps.maxSamples) : 0;
    var opts = { type: T.HalfFloatType, format: T.RGBAFormat, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: true, stencilBuffer: false };
    var mk = function (n) {
      var s = n > 1 ? new T.WebGLMultisampleRenderTarget(W, H, opts) : new T.WebGLRenderTarget(W, H, opts);
      if (n > 1) { s.samples = n; Object.defineProperty(s, 'isWebGLMultisampleRenderTarget', { get: function () { return msFlag; }, configurable: true }); }
      s.texture.generateMipmaps = false; s.depthTexture = new T.DepthTexture(W, H, T.UnsignedIntType); return s;
    };
    msFlag = true; var scene = mk(samples);
    R.setRenderTarget(scene);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      scene.depthTexture.dispose(); scene.dispose(); if (samples > 1) { samples = 0; scene = mk(0); R.setRenderTarget(scene); }
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { R.setRenderTarget(null); throw new Error('HDR target is not renderable'); }
    }
    R.setRenderTarget(null);
    c.samples = samples > 1 ? samples : 0; c.t.scene = scene; c.list.push(['scene', W, H, 'RGBA16F + depth24' + (c.samples ? ', MSAA x' + c.samples : '')]);
    var qw = Math.max(1, W >> 2), qh = Math.max(1, H >> 2);
    c.t.b0 = rt(qw, qh, T.HalfFloatType); c.list.push(['bloom 0', qw, qh, 'RGBA16F']); c.bw = [qw]; c.bh = [qh];
    for (i = 1; i <= 4; i++) { var w = Math.max(1, qw >> i), h = Math.max(1, qh >> i); c.bw[i] = w; c.bh[i] = h; c.t['bt' + i] = rt(w, h, T.HalfFloatType); c.t['b' + i] = rt(w, h, T.HalfFloatType); c.list.push(['bloom ' + i + ' (x2)', w, h, 'RGBA16F']); }
    c.t.bmix = rt(c.bw[1], c.bh[1], T.HalfFloatType); c.list.push(['bloom mix', c.bw[1], c.bh[1], 'RGBA16F']);
    c.t.s0 = rt(qw, qh, T.HalfFloatType); c.t.s1 = rt(qw, qh, T.HalfFloatType); c.list.push(['light shafts (x2)', qw, qh, 'RGBA16F']);
    c.aw = Math.max(1, W >> 1); c.ah = Math.max(1, H >> 1); c.t.ao0 = rt(c.aw, c.ah, T.HalfFloatType); c.t.ao1 = rt(c.aw, c.ah, T.HalfFloatType); c.list.push(['ambient occlusion (x2)', c.aw, c.ah, 'RGBA16F']);
    c.t.ldr = rt(W, H, T.UnsignedByteType); c.list.push(['LDR (only with FXAA)', W, H, 'RGBA8']);
    c.key = '';
  }
  // the composite and the cutout are compiled for exactly the stages that are on, so a stage that is off costs nothing. Every pair is kept:
  // the light shafts go on and off whenever the camera turns to or from the sun, and compiling again each time stopped the game for 50 ms.
  // For the same reason a new pair brings its siblings along, drawn once unseen: with and without shafts, dry and wet (last: where the composite goes)
  function chainMaterials(f, last) {
    var c = chain, sets = c.sets || (c.sets = {}), id = function (o) { return [o.bloom, o.shafts, o.wet, o.sharpen, o.tonemap, o.dither, o.grade, o.vignette, o.clouds, o.ao].join(''); }, key = id(f);
    if (key === c.key) return; c.key = key;
    if (!sets[key]) {
      sets[key] = chainSet(f); c.checked = false;
      for (var i = 1; i < 4; i++) {
        var o = Object.assign({}, f), k; if (i & 1) o.shafts = f.shafts ? 0 : 1; if (i & 2) { if (!S.wet || !caps.deriv) continue; o.wet = f.wet ? 0 : 1; }
        k = id(o); if (sets[k]) continue; sets[k] = chainSet(o); if (sets[k].cut) pass(sets[k].cut, c.t.s0); pass(sets[k].comp, last);
      }
      pass(c.mats.shaftBlur, c.t.s1);
    }
    c.mats.comp = sets[key].comp; c.mats.cut = sets[key].cut; c.mats.comp.uniforms.tNoise.value = sky ? sky.noise : null;
  }
  function chainSet(f) {
    var c = chain, o = { comp: null, cut: null }, d = {}; if (f.ao) d.AO = 1; if (f.bloom) d.BLOOM = 1; if (f.shafts) d.SHAFTS = 1; if (f.wet) d.WET = 1; if (f.sharpen) d.SHARPEN = 1; if (f.tonemap) d.TONEMAP = 1; if (f.dither) d.DITHER = 1; if (f.grade) d.GRADE = 1; if (f.vignette) d.VIGNETTE = 1;
    o.comp = fsMat(FS_COMPOSITE, { tScene: { value: null }, uRcp: { value: new T.Vector2() }, uExposure: { value: 1 }, uGrade: { value: new T.Vector4(1, 0, 1, 0) },
      tAO: { value: null }, uAO: { value: 1 }, tBloom: { value: null }, uBloom: { value: 1 }, tShafts: { value: null }, uShaftFade: { value: 0 }, uSharpen: { value: 0 },
      tDepth: { value: null }, tNoise: { value: sky ? sky.noise : null }, uFwd: { value: c.cam.fwd }, uRight: { value: c.cam.right }, uUp: { value: c.cam.up }, uCamPos: { value: new T.Vector3() }, uNearFar: { value: new T.Vector2() },
      uWet: { value: 0 }, uSkyRefl: { value: ST.skyRefl }, uLightDir: { value: ST.lightDir }, uLightCol: { value: ST.lightCol }, uViewProj: { value: new T.Matrix4() }, uTime: { value: 0 } }, d, { derivatives: true });
    if (sky) {
      var sd = { CLOUD_SHADOW_STEPS: 2 }; if (f.clouds) sd.CLOUDS = 1; var su = sky.U;
      o.cut = fsMat(sky.encSrc + FS_SHAFT_CUT, { tTrans: su.tTrans, tMulti: su.tMulti, uMsScale: su.uMsScale, uViewH: su.uViewH, tSky: su.tSky, tNoise: su.tNoise, uSunDir: su.uSunDir, uSunDisc: su.uSunDisc, uMoonDisc: su.uMoonDisc, uFogCol: su.uFogCol,
        uCloud: su.uCloud, uCloudLightDir: su.uCloudLightDir, uCloudSun: su.uCloudSun, uCloudAmb: su.uCloudAmb,
        tDepth: { value: null }, uRcp: { value: new T.Vector2() }, uFwd: { value: c.cam.fwd }, uRight: { value: c.cam.right }, uUp: { value: c.cam.up }, uShaftCol: { value: new T.Vector3(1, 1, 1) } }, sd);
    }
    return o;
  }
  function renderChain(scene, camera, dt) {
    var c = chain, t = c.t, m = c.mats, n = 0, i;
    R.getDrawingBufferSize(v2); var W = Math.max(1, Math.round(v2.x * S.scale)), H = Math.max(1, Math.round(v2.y * S.scale));
    if (W !== c.W || H !== c.H || c.msaaSet !== S.msaa) { c.msaaSet = S.msaa; sizeChain(W, H); t = c.t; }
    var inside = !!G.inside, sunFront = 0;
    if (sky && S.shafts && !inside && ST.sunUp > 0.02 && WX.overcast < 0.8) { camera.getWorldDirection(v3a); sunFront = v3a.dot(ST.sunDir); }
    // light shaft fade, as in RenderPath3D::RenderLightShafts: full when the sun is well inside the view, quick fade out near the edge
    var target = sunFront > 0.25 ? 1 : 0, speed = 3; if (target < ST.shaftFade) speed = speed * (13 + (1 - 13) * sat(sunFront / 0.25));
    ST.shaftFade += (target - ST.shaftFade) * (1 - Math.exp(-speed * dt)); if (sunFront <= 0) ST.shaftFade = 0;
    var f = { ao: S.ao && S.aoStrength > 0 ? 1 : 0, bloom: S.bloom ? 1 : 0, shafts: sunFront > 0 && ST.shaftFade > 0.003 && S.shaftStrength > 0 ? 1 : 0, wet: S.wet && caps.deriv && WX.wet > 0.01 && !inside ? 1 : 0, sharpen: S.sharpen > 0 ? 1 : 0, tonemap: S.tonemap ? 1 : 0, dither: S.dither ? 1 : 0,
      grade: S.contrast !== 1 || S.saturation !== 1 || S.brightness !== 0 ? 1 : 0, vignette: S.vignette > 0 ? 1 : 0, clouds: sky && sky.cloudsOn ? 1 : 0 };
    var fxaa = S.fxaa === true || (S.fxaa === 'auto' && !c.samples);
    chainMaterials(f, fxaa ? t.ldr : null); m = c.mats;
    // 1. the scene into the HDR target (materials output linear light, their tone mapping is bypassed)
    R.toneMappingExposure = -1; R.info.autoReset = false; R.info.reset();
    msFlag = true; R.setRenderTarget(t.scene); R.render(scene, camera); msFlag = true; n++;
    // 2. the effects module draws into the same target (depth tested), then the multisampled target is resolved once
    R.autoClear = false; ENG.emit('afterScene', t.scene);
    if (c.samples) { R.setRenderTarget(t.scene); R.render(emptyScene, fsCam); }
    R.autoClear = true;
    var E = ST.exposure;
    // camera basis for the passes that rebuild a view ray or a world position
    if (f.shafts || f.wet) {
      var th = Math.tan(camera.fov * PI / 360), e = camera.matrixWorld.elements;
      c.cam.right.set(e[0], e[1], e[2]).multiplyScalar(th * camera.aspect); c.cam.up.set(e[4], e[5], e[6]).multiplyScalar(th); c.cam.fwd.set(-e[8], -e[9], -e[10]);
    }
    if (f.ao) {
      var ao = m.ao.uniforms, tn = Math.tan(camera.fov * PI / 360); ao.tDepth.value = t.scene.depthTexture; ao.uRcp.value.set(1 / c.aw, 1 / c.ah); ao.uNearFar.value.set(camera.near, camera.far); ao.uProj.value.set(tn * camera.aspect, tn); ao.uRadius.value = S.aoRadius; pass(m.ao, t.ao0);
      var ab = m.aoBlur.uniforms; ab.tInput.value = t.ao0.texture; ab.uDir.value.set(1 / c.aw, 0); pass(m.aoBlur, t.ao1); ab.tInput.value = t.ao1.texture; ab.uDir.value.set(0, 1 / c.ah); pass(m.aoBlur, t.ao0); n += 3;
    }
    // 3. light shafts: sun cutout at quarter resolution, radial blur toward the sun
    if (f.shafts && m.cut) {
      var cu = m.cut.uniforms; cu.tDepth.value = t.scene.depthTexture; cu.uRcp.value.set(1 / W, 1 / H);
      var sh = 0.9 * sat(ST.sunUp * 1.4) * (1 - WX.overcast); cu.uShaftCol.value.set(sh * (0.4 + 0.6 * sky.sunT[0]) * 5, sh * (0.4 + 0.6 * sky.sunT[1]) * 5, sh * (0.4 + 0.6 * sky.sunT[2]) * 5);
      pass(m.cut, t.s0); n++;
      v3b.copy(camera.position).addScaledVector(ST.sunDir, 1000).project(camera);
      var bu = m.shaftBlur.uniforms; bu.tInput.value = t.s0.texture; bu.uLightPos.value.set(v3b.x * 0.5 + 0.5, v3b.y * 0.5 + 0.5); bu.uParams.value.w = S.shaftStrength;
      pass(m.shaftBlur, t.s1); n++;
    }
    // 4. bloom: bright pass at quarter resolution, four blurred half-size levels, one mix
    if (f.bloom) {
      var su = m.sep.uniforms; su.tInput.value = t.scene.texture; su.uRcp.value.set(1 / W, 1 / H); su.uExposure.value = E; su.uThreshold.value = S.bloomThreshold + (S.bloomThresholdDay - S.bloomThreshold) * (1 - gameNight());            // the bright daytime sky and sunlit walls must not haze the picture
      pass(m.sep, t.b0); n++;
      var bl = m.blur.uniforms;
      for (i = 1; i <= 4; i++) {
        bl.tInput.value = t['b' + (i - 1)].texture; bl.uDir.value.set(1 / c.bw[i], 0); pass(m.blur, t['bt' + i]);
        bl.tInput.value = t['bt' + i].texture; bl.uDir.value.set(0, 1 / c.bh[i]); pass(m.blur, t['b' + i]); n += 2;
      }
      var mu = m.mix.uniforms; mu.t1.value = t.b1.texture; mu.t2.value = t.b2.texture; mu.t3.value = t.b3.texture; mu.t4.value = t.b4.texture; pass(m.mix, t.bmix); n++;
    }
    // 5. composite: exposure, bloom, shafts, wet ground, ACES, sRGB, sharpen, grade, vignette, dither
    var u = m.comp.uniforms; u.tScene.value = t.scene.texture; u.uRcp.value.set(1 / W, 1 / H); u.uExposure.value = E; u.uGrade.value.set(S.contrast, S.brightness, S.saturation, S.vignette);
    u.tAO.value = t.ao0.texture; u.uAO.value = S.aoStrength;
    u.tBloom.value = t.bmix.texture; u.uBloom.value = S.bloomStrength * (1 + S.bloomNight * gameNight());            // lamps and windows glow more at night
    u.tShafts.value = t.s1.texture; u.uShaftFade.value = ST.shaftFade; u.uSharpen.value = S.sharpen;
    if (f.wet) { u.tDepth.value = t.scene.depthTexture; u.uCamPos.value.copy(camera.position); u.uNearFar.value.set(camera.near, camera.far); u.uWet.value = WX.wet; u.uViewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); u.uTime.value = clock % 1000; }
    pass(m.comp, fxaa ? t.ldr : null); n++;
    // 6. anti-aliasing of the finished picture when the scene target is not multisampled
    if (fxaa) { var au = m.aa.uniforms; au.tInput.value = t.ldr.texture; au.uRcp.value.set(1 / W, 1 / H); pass(m.aa, null); n++; }
    R.setRenderTarget(null); R.info.autoReset = true; c.passes = n; c.fxaa = fxaa; c.flags = f;
    if (!c.checked) { c.checked = true; for (i in m) if (m[i] && !programOk(m[i])) throw new Error('shader "' + i + '" did not compile'); }
  }
  function chainHandler(scene, camera, dt) {
    try { renderChain(scene, camera, dt); }
    catch (e) {            // never leave the player with a black screen: fall back to the game's own render for good
      console.warn('[post] HDR chain switched off:', e && e.message || e); chainFailed = String(e && e.message || e); chainOn = false; delete ENG.h.render; POST.mode = 'direct'; msFlag = true;
      try { R.setRenderTarget(null); R.autoClear = true; R.info.autoReset = true; R.toneMappingExposure = S.tonemap ? ST.exposure : -1; R.render(scene, camera); ENG.emit('afterScene', null); } catch (_) {}
      ENG.setStatus('post', 'ready (no HDR: ' + chainFailed + ')');
    }
    return true;
  }
  function info() {
    var c = chain, o = { mode: POST.mode, tier: ENG.tier, caps: caps, weather: WX.kind, lutMs: POST.lutMs, noiseMs: POST.noiseMs, frameMs: POST.frameMs, chainFailed: chainFailed };
    if (chainOn && c) { o.passes = c.passes; o.msaa = c.samples; o.fxaa = c.fxaa; o.flags = c.flags; o.targets = c.list; o.size = [c.W, c.H]; }
    if (sky) o.sky = { table: [SKYW, SKYH, caps.half ? 'RGBA16F' : 'RGBA8 sqrt'], noise: sky.noise ? sky.noise.image.width : 0 };
    return o;
  }

  // ---------- per frame ----------
  var cpuAcc = 0, cpuN = 0;
  function onFrame(dt) {
    var t0 = performance.now(), g = G; clock += dt;
    var want = wantChain();
    if (want !== chainOn) {
      chainOn = want;
      if (want) { if (!chain) chain = buildChain(); ENG.h.render = chainHandler; POST.mode = 'hdr'; }
      else { if (ENG.h.render === chainHandler) delete ENG.h.render; POST.mode = 'direct'; }
    }
    if (dirty) {
      dirty = false;
      if (sky) { var on = !!(sky.noise && S.clouds); if (on !== sky.cloudsOn) { sky.cloudsOn = on; if (on) sky.mat.defines.CLOUDS = 1; else delete sky.mat.defines.CLOUDS; sky.mat.needsUpdate = true; } }
    }
    updateWeather(dt);
    var night = gameNight(), inside = !!g.inside;
    if (sky) {
      if (S.sky) updateSkyState(dt);
      else if (sky.dome.visible || ST.skyOff !== true) { sky.dome.visible = false; B.hemi.color.copy(base.hemiSky); g.scene.fog.near = base.fogNear; g.scene.fog.far = base.fogFar; }
      ST.skyOff = !S.sky;
    }
    if (rain) updateRain(dt);
    // exposure: the eye opens at night (Wicked adapts from the measured luminance; the game knows its hour, so the hour drives it)
    ST.exposure = S.exposure * (inside ? S.indoorExposure : 1 + (S.nightExposure - 1) * night * (1 - 0.3 * WX.overcast));
    if (chainOn) {
      // lights that should glow get more energy than the old 0..1 colours could hold: lamp bulbs and lit windows
      var gl = S.glow; if (gl > 0 && g.lampMat) g.lampMat.color.multiplyScalar(1 + 2.6 * night * gl); if (gl > 0 && g.wallMat) g.wallMat.emissiveIntensity *= 1 + 0.9 * gl;
      if (inside && g.scene.background && g.scene.background.isColor) g.scene.background = _indoor.copy(g.scene.background).convertSRGBToLinear().multiplyScalar(1 / ST.exposure);            // dark: the tone curve leaves it as it is
    } else R.toneMappingExposure = S.tonemap ? ST.exposure : -1;
    cpuAcc += performance.now() - t0; if (++cpuN >= 60) { POST.frameMs = +(cpuAcc / cpuN).toFixed(3); cpuAcc = 0; cpuN = 0; }
  }
  var _indoor = null;

  // ---------- start ----------
  ENG.before(function (boot) {
    return ENG.start('post', function () {
      init(boot); _grey = new T.Color(); _indoor = new T.Color();
      ENG.on('init', function (game) {
        try {
          G = game;
          var wq = q.get('weather'); if (wq && WK[wq]) { WX.auto = false; applyWeather(wq, true); }
          if (window.NOISE && NOISE.ok) buildSky(); else console.warn('[post] NOISE is missing: the new sky is off');
          buildRain();
          ENG.on('frame', onFrame);
          POST.ready = true; POST.mode = 'direct';
        } catch (e) { console.warn('[post] start failed:', e && e.message || e); ENG.setStatus('post', 'failed: ' + (e && e.message || e)); R.toneMappingExposure = -1; }
      });
    });
  });
})();
