// noise.js -> window.NOISE: coherent noise for the game, built on FastNoise Lite (web/lib/fastnoiselite, MIT).
// One place that turns a few options into a configured FastNoiseLite generator, seamless noise tiles and textures,
// and the world-scale fields the game shares (macro colour variation, wind). Deterministic: same options, same result.
(function () {
  'use strict';
  var F = window.FastNoiseLite;
  var TYPES = F ? { simplex: F.NoiseType.OpenSimplex2, simplexS: F.NoiseType.OpenSimplex2S, perlin: F.NoiseType.Perlin, value: F.NoiseType.Value, valueCubic: F.NoiseType.ValueCubic, cellular: F.NoiseType.Cellular } : {};
  var FRACT = F ? { none: F.FractalType.None, fbm: F.FractalType.FBm, ridged: F.FractalType.Ridged, pingpong: F.FractalType.PingPong } : {};
  // opts: { seed, type, freq, octaves, fractal, gain, lacunarity, cell: 'distance'|'value'|'edge', jitter }
  function make(o) {
    o = o || {};
    var n = new F(o.seed == null ? 1337 : o.seed);
    n.SetNoiseType(TYPES[o.type || 'simplex']);
    n.SetFrequency(o.freq == null ? 0.01 : o.freq);
    var oct = o.octaves || 1;
    n.SetFractalType(FRACT[o.fractal || (oct > 1 ? 'fbm' : 'none')]);
    n.SetFractalOctaves(oct);
    if (o.gain != null) n.SetFractalGain(o.gain);
    if (o.lacunarity != null) n.SetFractalLacunarity(o.lacunarity);
    if ((o.type || '') === 'cellular') {
      n.SetCellularReturnType(o.cell === 'value' ? F.CellularReturnType.CellValue : o.cell === 'edge' ? F.CellularReturnType.Distance2Sub : F.CellularReturnType.Distance);
      if (o.jitter != null) n.SetCellularJitter(o.jitter);
    }
    return n;
  }
  // a function (x, y[, z]) -> 0..1
  function field(o) { var n = make(o); return function (x, y, z) { return z === undefined ? n.GetNoise(x, y) * 0.5 + 0.5 : n.GetNoise(x, y, z) * 0.5 + 0.5; }; }
  // seamless size x size tile of values 0..1 (Float32Array). The noise is sampled four times, shifted by one tile, and cross-faded;
  // the blend keeps the contrast (weights are normalised by their root sum of squares, not their sum).
  // opts.freq is in cycles per tile here (default 4), the rest as in make().
  function tile(size, o) {
    o = Object.assign({}, o); var cyc = o.freq == null ? 4 : o.freq; o.freq = cyc / size;
    var n = make(o), out = new Float32Array(size * size), lo = 1e9, hi = -1e9, x, y, i;
    for (y = 0; y < size; y++) for (x = 0; x < size; x++) {
      var u = x / size, v = y / size, wu = 1 - u, wv = 1 - v;
      var a = wu * wv, b = u * wv, c = wu * v, d = u * v;
      var val = (n.GetNoise(x, y) * a + n.GetNoise(x - size, y) * b + n.GetNoise(x, y - size) * c + n.GetNoise(x - size, y - size) * d) / Math.sqrt(a * a + b * b + c * c + d * d);
      out[y * size + x] = val; if (val < lo) lo = val; if (val > hi) hi = val;
    }
    var k = 1 / ((hi - lo) || 1); for (i = 0; i < out.length; i++) out[i] = (out[i] - lo) * k;
    return out;
  }
  // grey canvas of a seamless tile: opts.contrast (default 1), opts.bias (default 0), plus the options of tile()
  function canvas(size, o) {
    o = o || {}; var t = tile(size, o), c = document.createElement('canvas'); c.width = c.height = size;
    var g = c.getContext('2d'), im = g.createImageData(size, size), ct = o.contrast == null ? 1 : o.contrast, bias = o.bias || 0;
    for (var i = 0; i < t.length; i++) { var v = Math.max(0, Math.min(255, ((t[i] - 0.5) * ct + 0.5 + bias) * 255)); im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255; }
    g.putImageData(im, 0, 0); return c;
  }
  // repeating RGBA texture with a different seamless tile in each channel: channels = [opts, opts, opts, opts] (missing ones are 0.5 grey).
  // Linear data (not sRGB): meant for shaders that read variation, masks or cloud density.
  function texture(size, channels) {
    var T3 = window.THREE, data = new Uint8Array(size * size * 4), k, i;
    for (k = 0; k < 4; k++) { var t = channels[k] ? tile(size, channels[k]) : null; for (i = 0; i < size * size; i++) data[i * 4 + k] = t ? Math.round(t[i] * 255) : 128; }
    var tex = new T3.DataTexture(data, size, size, T3.RGBAFormat); tex.wrapS = tex.wrapT = T3.RepeatWrapping; tex.magFilter = T3.LinearFilter; tex.minFilter = T3.LinearMipmapLinearFilter; tex.generateMipmaps = true; tex.needsUpdate = true; return tex;
  }
  var NOISE = { ok: !!F, make: make, field: field, tile: tile, canvas: canvas, texture: texture };
  if (F) {
    // world-scale fields shared by the game (x east, y north, metres)
    var macroN = make({ seed: 4117, type: 'simplex', freq: 1 / 90, octaves: 3 }), patchN = make({ seed: 977, type: 'simplex', freq: 1 / 14, octaves: 2 }), windN = make({ seed: 61, type: 'simplex', freq: 1 / 55, octaves: 2 });
    NOISE.macro = function (x, y) { return macroN.GetNoise(x, y); };            // -1..1, slow drift over about 90 m: tints, dryness, density
    NOISE.patch = function (x, y) { return patchN.GetNoise(x, y); };            // -1..1, patches of about 14 m: worn lawn, bare soil
    NOISE.wind = function (x, y, t) { return windN.GetNoise(x + t * 6, y + t * 2.5, t * 0.35); };            // -1..1, gusts that travel east-north-east
  } else console.warn('[noise] FastNoiseLite is missing: NOISE is not available');
  window.NOISE = NOISE;
})();
