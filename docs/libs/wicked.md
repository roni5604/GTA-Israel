# Wicked Engine in the game (`web/js/post.js`, global `POST`)

Wicked Engine (https://github.com/turanszkij/WickedEngine, MIT, reference commit `5fe5203574ef5c5647c0d87de6b4bcd5788633ad`)
is a C++ DirectX 12 / Vulkan engine and cannot run in a browser. What the game takes from it is its rendering knowledge:
HLSL shaders ported to GLSL for three.js r128. Every ported block in `post.js` names its source file. Nothing is vendored.

## What was ported, from which file

| In the game | Wicked file(s) | Notes |
|---|---|---|
| ACES tone mapping | `shaders/tonemapCS.hlsl` (`ACESFitted`, `RRTAndODTFit`, the two matrices; Stephen Hill's fit from MJP's BakingLab, MIT) | matrices transposed for GLSL. One change: below a luminance of 0.35 the curve blends back to the untouched colour, because the ACES toe turned the game's dark cars and shadows black. A fixed gain of 1.6 keeps mid grey where the game had it |
| sRGB curve | `shaders/ColorSpaceUtility.hlsli` (`ApplySRGBCurve_Fast`, Microsoft, MIT) | |
| Saturation | `shaders/globals.hlsli` (`saturationMatrix` weights) | contrast / brightness / saturation as in `tonemapCS.hlsl` |
| Bloom | `shaders/bloomseparateCS.hlsl` (bright pass + 4x downsample), `shaders/blur_gaussian_float4CS.hlsl` (BLUR_WIDE 33-tap weights), `wiRenderer.cpp` `ComputeBloom` / mip chain, the mip 1.5 / 3.5 / 4.5 mix in `tonemapCS.hlsl` | the 33 taps are merged in pairs for bilinear fetches (17 fetches, same weights). Mips are separate small targets; the mix is done once at 1/8 size |
| Light shafts | `shaders/lightShaftsCS.hlsl` (radial blur, density 0.65, weight 0.25, decay 0.945), `wiRenderPath3D.cpp` `RenderLightShafts` (sun cutout through depth, fade near the screen edge), the "dark mode" sky of `skyHF.hlsli` (`pow(dot(sun, ray), 64)`) | cutout and 4x downsample are one quarter-resolution pass reading the scene depth |
| Sharpen | `shaders/sharpenCS.hlsl` | folded into the composite pass |
| Anti-aliasing | Wicked uses NVIDIA FXAA 3.11 (`fxaa.hlsli`). That file carries an NVIDIA copyright with **no licence grant**, so none of it was copied | an independent short edge filter with Wicked's settings (green as luma, thresholds 0.166 / 0.0833, subpixel 0.75). Only used when the scene target has no MSAA |
| Sky (atmosphere) | `shaders/skyAtmosphere.hlsli`, `skyAtmosphere_transmittanceLutCS.hlsl`, `skyAtmosphere_multiScatteredLuminanceLutCS.hlsl`, `skyAtmosphere_skyViewLutCS.hlsl`, `ShaderInterop_Weather.h` (`AtmosphereParameters`) | Sebastien Hillaire's model (his reference code is MIT; the transmittance parameterisation is Eric Bruneton's, BSD-3). Transmittance and multi-scattering tables are computed once on the CPU (about 250 ms on desktop, less on phones); the sky-view table (192 x 104) is redrawn on the GPU only when the sun has moved. A weak second light opposite the sun is the moon |
| Sun disc, moon, stars | `shaders/skyHF.hlsli` (`GetSunLuminance`, star field with `noise_gradient_3D`, flicker) | gradient noise from `globals.hlsli` (Inigo Quilez, MIT) |
| Cloud layer | `shaders/volumetricCloudsHF.hlsli` (`SampleCloudDensity`, `Remap`, coverage, detail erosion, beer-powder albedo), `volumetricCloud_renderCS.hlsl` (`VolumetricShadow`, two-octave multiple scattering, dual-lobe phase, analytic integration, horizon blend), `ShaderInterop_Weather.h` (`VolumetricCloudParameters`) | Wicked marches up to 96 steps through 3D noise; here one slab sample plus 4 (2 on phones) light steps in tileable 2D noise from `js/noise.js` (FastNoise Lite) |
| Rain | idea and parameters of Wicked's rain emitter (`rain_amount`, `rain_length`, `rain_speed`, `rain_color`, `wiScene.cpp`) | no shader code copied: 1800 (700 on phones) streak quads wrapped in a box around the camera, moved in the vertex shader |
| Wet ground | idea of `wetmap_updateCS.hlsl` (wet surfaces darker and glossier) | applied in the composite on up-facing surfaces found from the depth buffer, so the game's materials stay untouched. Puddles, ripples, sun or moon glint, reflection of bright lights through the bloom texture |

## The render chain (tier `'high'`, WebGL 2 with half-float targets)

`POST` takes the `render` handler. Per frame:

1. Scene into the HDR target: RGBA16F + 24-bit depth texture, MSAA x4 (none above 2.6 Mpixel, or with `msaa: 0`). Materials write linear light (three.js uses no tone mapping inside render targets).
2. `afterScene` is emitted with that target bound (effects draw depth-tested), then the MSAA target is resolved once.
3. Light shafts (only when the sun is in front and fairly high, outdoors, not overcast): cutout at 1/4 size, radial blur (64 taps) at 1/4 size.
4. Bloom: bright pass at 1/4 size, horizontal + vertical blur at 1/8, 1/16, 1/32, 1/64, mix at 1/8.
5. Composite at full size: wet ground, shafts, exposure, bloom, tone mapping, sRGB, sharpen, dither, grade, vignette. It is compiled for exactly the stages that are on.
6. Edge anti-aliasing at full size, only when the scene target has no MSAA (WebGL 1 or `msaa: 0`).

Passes per frame: 12 (night or no sun in view), 14 with light shafts, +1 with FXAA. Plus the sky-view table (192 x 104), only on frames where the sun moved.
Render targets at 1920 x 1080: scene 1920 x 1080 RGBA16F MSAA x4 + depth (about 66 MB multisampled colour + 33 MB depth + 16 MB resolved),
bloom 480 x 270, 240 x 135 (x2), 120 x 67 (x2), 60 x 33 (x2), 30 x 16 (x2), mix 240 x 135, shafts 480 x 270 (x2), an RGBA8 1920 x 1080 target only with FXAA.
`POST.info()` lists the actual targets and passes.

Tier `'low'` (phones) and any GPU without renderable half-float targets: no render targets at all. The game's materials tone-map their own output
(the same curve is put into three.js' custom tone mapping slot), so tone mapping costs nothing extra. The new sky (with clouds, 2 light steps), stars, moon
and rain are on. No bloom, shafts, sharpen or wet ground. Anti-aliasing stays the canvas MSAA the game already had.
If the chain fails at any point it switches itself off for good and the game renders directly (no black screen).

## Cost (estimated, not measured: there is no GPU here, only software rendering)

- High tier at 1080p on a mid-range desktop GPU: roughly 0.7 to 1.5 ms for the post chain (the full-size composite with 5 scene fetches for sharpen is the largest part; the bloom levels are tiny), plus the bandwidth of a half-float MSAA scene target instead of the 8-bit canvas.
- Sky dome: one table fetch and up to 11 noise fetches per sky pixel; cheaper than the old sprite clouds' overdraw in most views.
- CPU: about 0.05 ms per frame for `POST` itself (`POST.frameMs`), the atmosphere probes run only when the sun moved.
- Phones: no extra passes; the dome shader and the rain (700 quads, one draw) are the only additions.

## Settings

`POST.set({...})` (saved in `localStorage.am_post`), `POST.settings`, or `?post=bloom:false,exposure:1.1` in the URL:
`hdr` (`'auto'`: on for `'high'`), `sky`, `clouds`, `stars`, `tonemap`, `exposure`, `nightExposure`, `indoorExposure`, `bloom`, `bloomThreshold` (night),
`bloomThresholdDay`, `bloomStrength`, `shafts`, `shaftStrength`, `msaa` (`'auto'`, 0, 2, 4), `fxaa` (`'auto'`, true, false), `sharpen`, `vignette`,
`contrast`, `saturation`, `brightness`, `dither`, `wet`, `glow` (extra energy of lamps and lit windows so they bloom), `scale` (render scale of the chain),
`weatherAuto`, `rainSound`. A stage that is off is not compiled and costs nothing.

Weather: `POST.setWeather('clear' | 'cloudy' | 'rain' | 'auto', instant)`, `?weather=rain`. `POST.weather` = `{ kind, auto, clouds, overcast, rain, wet, wind }`
(read it from other modules). The automatic cycle changes every 4 to 10 minutes and mostly stays clear; rain only starts once the sky has closed,
the ground dries in a few minutes. Wind comes from `js/wind.js` (`WIND`) when present.

## Limits and known issues

- The game context copies the getters `started`, `night` and `audio` as values (the second `Object.assign` in `index.html` calls them once),
  so `POST` reads them from the body class, the hour, and its own audio context for the rain sound. Other modules reading `ENG.game.night` get 0.
- Wicked's eye adaptation measures the picture; here exposure follows the hour, and the sky's sunlight is raised during twilight instead.
- Wet ground is a screen-space effect: reflections are blurred bloom, not real reflections, and grass is excluded by colour.
- The clouds are one 2D layer, not volumes; they do not cast shadows on the town.
- SSAO, depth of field, motion blur, chromatic aberration and lens flares were not ported (cost or no gain for this game).
- A guard in `post.js` works around a three.js r128 crash: instanced meshes without instance colours sharing a material with ones that have them.
- Everything was checked in software rendering only (`tools/qa/post_check.js`); real GPU timings and the look on real phones are not verified.
