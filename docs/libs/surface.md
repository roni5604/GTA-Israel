# Surfaces: Material Maker textures and Terrain3D terrain shading (`web/js/surface.js`, global `SURF`)

Two of the ten libraries live in this module:
- **Material Maker** (RodZill4/material-maker, MIT): the tool itself is run offline, headless, to bake the game's tileable surface textures from node graphs kept in `tools/materials/`.
- **Terrain3D** (TokisanGames/Terrain3D, MIT): a Godot plugin that cannot run in a browser. The techniques of its terrain shader (`src/shaders/*.glsl`, commit `ea9067b`) are ported into the game's terrain material; the ported lines carry the notice in `surface.js`.

Nothing in the world is rebuilt. The game's existing `MeshLambertMaterial`s get extra shader code through `onBeforeCompile`. If the textures fail to load, or the module is off (`?off=surface`), every material stays exactly as it was.

## Material Maker: how the textures are made
- `tools/materials/*.ptex`: ten Material Maker 1.8 graphs (open them in the tool to look at or change them): `asphalt`, `pavers` (interlocking concrete pavers in herringbone), `stone` (Jerusalem stone courses), `plaster`, `rooftiles` (terracotta), `grass` (lawn), `soil` (dry Mediterranean soil with small stones), `rock` (bare limestone), `gravel`, `concrete`. Every graph is built from the tool's own node library (fbm, perlin, voronoi, bricks, pattern, scratches, splatter, warp, colorize, blend, normal_map) and ends in its Material node with albedo, normal and depth connected. `_warmup.ptex` is not a material (see below).
- `tools/materials/graphs.py` wrote the graphs (node names and parameters as in the tool's library). Edit either the .ptex in the tool, or the Python and run it (it overwrites the .ptex files).
- `tools/materials/bake.sh` re-bakes everything: it runs the tool's command-line export (`material_maker.x86_64 --export -t 'Godot/Godot 4 Standard' -o <dir> --size 512 <graphs>`), which writes `<name>_albedo.png`, `<name>_normal.png`, `<name>_heightmap.png`, then `pack.py` packs them into `web/tex/`. `bake.sh soil rock` re-bakes only some. The first run downloads the Material Maker 1.8 Linux release (about 100 MB) into `~/.cache/material_maker` (`MM=/path/to/material_maker.x86_64` uses another copy).
  - On a machine without a screen or GPU it needs `Xvfb` and Mesa's software Vulkan (`apt-get install -y xvfb mesa-vulkan-drivers`); the script starts Xvfb and points Vulkan at lavapipe by itself. On a desktop with a GPU run it with `MM_GPU=1`. A full bake takes about 45 s on a CPU.
  - Two quirks of the tool's export mode, handled by the script: it does not quit after exporting (the script waits for the files and then stops it), and the first graph it loads may render before its render thread is ready, which gives an empty normal map. `_warmup.ptex` (sixty noise nodes, no material) is passed first to give it that time.
- `pack.py` writes per surface `<name>_a.jpg` (albedo, sRGB) and `<name>_n.jpg` (red and green: the tangent-space normal's x and y, OpenGL convention, z is rebuilt in the shader; blue: height, 0 low to 1 high), and `surface.json` (sizes, mean albedo in linear colour, mean height). Sizes: albedo 512 px (256 for asphalt, plaster, concrete), normal+height 512 for pavers and stone, 256 for the rest. **Total 1.18 MB** (2 x 10 JPEG files).

## How the shader uses them
- The albedo is used as a **detail multiplier** around 1.0: `(albedo / mean albedo) ^ contrast` multiplies the game's own colour (vertex colour, facade texture, painted ground). The towns keep their colours and layout; the texture adds the grain. `contrast` and a floor for the darkest joints are set per surface.
- Lambert lights per vertex in three.js r128, so a normal map cannot change the lighting by itself. The shader computes the bent normal and scales the sun's (direct) share of the light by `max(dot(bent normal, sun), 0) / max(dot(geometric normal, sun), 0)` (with a small bias, clamped), and darkens the ambient share by the height map in joints and cavities. The sun direction is read from the game's `sun` every frame, so `updateSky` (day, dusk, night, sun colour and intensity) keeps working unchanged: at night the sun term is near zero and only the cavity shading is left.
- Detail fades out with distance (high: 45 to 140 m, walls and roofs further; low: 14 to 40 m), so far views do not shimmer; mipmaps and anisotropic filtering do the rest. three.js r128 does not give Lambert materials the camera position, so the module passes its own (`sCam`).

| Material (kind) | Texture | Projection |
|---|---|---|
| asphalt roads (`road:asphalt`) | asphalt, 3.2 m tile | top-down, world space |
| sidewalks (`road:walk`) | pavers, 1.7 m | top-down |
| footpaths (`road:path`) | gravel, 1.6 m | top-down |
| paver streets (`road:pav`, keep their coloured herringbone canvas) | concrete grain | top-down |
| building walls (`wall`) | plaster (2.2 m), or Jerusalem stone courses (3.3 x 2.8 m) on the cream and beige buildings (vertex colour g - b > 0.085) | the wall UVs (4 m x 3 m per unit), masked by the facade texture so windows, shutters and frames stay clean |
| roofs and foundation skirts (`roof`, one vertex-coloured mesh) | terracotta tiles on red slopes (rows run along the eaves, tile length along the slope), concrete on flat roofs, stone on the vertical skirt | per-face frame from the normal |
| kit pieces and trees (`kit`, `KITMAT`) | concrete grain, low contrast | facing-based pick of one of three planar projections (no triplanar blend) |
| painted near terrain chunks (`ground`) | grass, soil, pavers, gravel, rock | top-down, see below |
| far terrain chunks (`groundFar`) | grass, soil, rock at the far scale, albedo only | top-down |

## Terrain3D techniques on the terrain
- **Control map.** Terrain3D blends textures by a control map. The game paints each near terrain chunk on a canvas (`paintChunk`: lawns, garden beds, paths, driveways, parking, pitches, areas from the map). After every paint the module draws that texture into a 128 x 128 render target (64 on phones) with a small shader that classifies every texel (lawn, soil, pavers, gravel; water, pools and courts get no layer) as layer weights: red lawn, green soil (bare ground, farm, garden beds), blue pavers (driveways, paths, parking, terraces), alpha gravel (forest floor, scrub). The canvas painting stays the colour and layout source. Repainting a chunk (for example after `dig.js` changes the ground) makes a new material, which the game announces again, so a new control map is made; the old one is freed with its material. It used to read the canvas back to memory; on a real graphics card (Apple M1) that stopped the game for 80 to 140 ms at every new chunk, so nothing is read back any more (`SURF.stats.ctlMs / ctlMaps`).
- **Far chunks** have no painted texture: the same classes are derived in the shader from the vertex colour the game gives each terrain cell, so they show the same land at the far texture scale.
- **Height blending** (`accumulate_material`): each layer's weight is `blend * (blend + height) ^ sharpness` (sharpness 6, 4 on phones), so stones and grass tufts poke through at the borders instead of a straight cross-fade.
- **Auto-shader by slope** (`auto_shader.glsl`): `rock = 1 - clamp(slope * 2 * (normal.y - 1) + 1, 0, 1)` with slope 3; rock takes over soil and gravel (not lawns or paving) and, on near chunks, also pulls the colour towards the rock texture.
- **Detiling**: two lattices of texture cells, the second turned 45 degrees and 13 % larger; every cell turns and shifts the texture by its own random amount (Terrain3D's `uv_center`, `random`, `rotate_vec2`, also turning the normal back), and the two are blended by distance to their cell borders and by height. Used for lawn and soil (the big open surfaces) on the high tier.
- **Dual scaling** (`dual_scaling.glsl`): soil is also sampled at 3.2 x its size and blended in between 25 and 95 m.
- **Macro variation** (`macro_variation.glsl`): two noise fields (`NOISE.texture`, FastNoise Lite) of about 230 m and 100 m tint the ground warm-dry and green-grey, less on steep slopes.
- Not ported: Terrain3D's per-vertex bilinear control lookup (four times the samples), texture arrays (WebGL 1 has none), displacement, its editor and region system.

## Tiers and texture samples per pixel
`ENG.tier === 'low'` (phones): only albedo textures are loaded (half size on the GPU), no normal maps, no detiling, no dual scaling, no far-chunk or kit detail, a 64 px control map, and detail only within 40 m.

| Surface | high | low |
|---|---|---|
| road, sidewalk, path | 2 | 1 |
| wall | 2 (facade map not counted) | 1 |
| roof / skirt | 2 | 1 |
| kit pieces, trees | 2 | 0 (unchanged) |
| near terrain | painted map 1 + control 1 + macro 1, then per layer present: lawn and soil 4 (two detiling taps x albedo and normal) + 1 far-scale soil albedo, pavers, gravel and rock 2. Typical 7 to 10, at most 18 where four layers and rock meet | map 1 + control 1 + 1 per layer present: typical 3 to 4, at most 7 |
| far terrain | macro 1 + 1 per layer present: 2 to 4 | 0 (unchanged) |

Layers whose weight is zero are skipped with a branch (`if (weight > 0.003)`), so the counts above are what is actually sampled. Texture units on the near terrain: 13 on high (plus the shadow map), 7 on low. The code is plain GLSL ES 1.0 (`texture2D`, no arrays, no derivatives), which three.js r128 also turns into WebGL 2 shaders.

## Hooks in `web/index.html`
One event, `ENG.emit('material', material, kind, info)`, at each place a material is made: roads (`'road:' + layer`), `wallMat` (`'wall'`), the roof and skirt mesh (`'roof'`), `KITMAT` (`'kit'`), the far terrain material (`'groundFar'`) and every painted chunk material (`'ground'`, info is the chunk with its `tex`). Materials announced before the textures have loaded are queued and patched when they arrive.

## Limits
- Checked on an Apple M1 (December 2026); not checked on a real phone, only in phone emulation.
- Walls use one plaster or stone choice per building (from its colour); no stone on houses that are not cream or beige.
- The control map is 1.5 m per texel, so lawn and soil borders in the detail are soft; the painted colour stays sharp.
- Trees share `KITMAT` and get a faint grain too.
- `road:line` (lane markings) is not patched.

## Credits for THIRD_PARTY.md
See the final report of this work (two paragraphs, Material Maker and Terrain3D).
