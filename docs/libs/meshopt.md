# meshoptimizer in the game

Library: [zeux/meshoptimizer](https://github.com/zeux/meshoptimizer), MIT, release 1.3 (commit `9e1f07b`).
Module: `web/js/meshopt_rt.js`, global `MOPT`, module name `meshopt` (switch off the geometry work with `?off=meshopt`).

## What was integrated

| Part | Where | When it runs |
|---|---|---|
| gltfpack (offline packer) | `tools/optimize_models.mjs`, `tools/package.json` | by hand, when a model in `assets/models/` changes |
| decoder (`EXT_meshopt_compression`) | `web/lib/meshopt/meshopt_decoder.mjs` | loaded before the world is built (`ENG.before`), given to every `GLTFLoader` through `ENG.h.gltfLoader` |
| simplifier | `web/lib/meshopt/meshopt_simplifier.js` | after the world is built, a few ms per frame |
| encoder (only `reorderMesh`: vertex cache + vertex fetch order) | `web/lib/meshopt/meshopt_encoder.js` | same |

The three library files are the unchanged release builds from npm `meshoptimizer@1.3.0` (ES modules with the WebAssembly embedded, no extra requests). `web/lib/meshopt/VERSION` has the hashes.

### 1. Packed models

`assets/models/` holds the untouched source copy of every model the game ships. `node tools/optimize_models.mjs` packs them into `web/models/` with the same paths, so the game's loader paths did not change. Textures are copied byte for byte.

Flags (see the head of the script for the reasons): `-cc -kn -km -vpf -vtf -vp 16 -tr`, plus per file `-ar 16` (rotation precision for the animations) and `-af <source frame rate>` (or `-af 0`, no resampling, when the keys are not on a frame grid). Positions and UVs stay floating point, so no dequantisation transforms appear in the scene graph and the game's measurements in metres stay right. After packing the script:

- gives meshes back their source names (gltfpack drops mesh names; three.js names the parts of a multi-primitive mesh after it, e.g. the pig's `Cylinder`, `Cylinder_1`);
- gives clips that only hold a pose their full length back (`repairDurations`);
- for the animation library `q/ual1.glb`: removes the mannequin mesh (never drawn), and lists in `asset.extras.restTracks` the tracks gltfpack dropped because they only repeat the library's own rest pose. The library is played on other skeletons (`male.gltf`, `female.gltf`), so `meshopt_rt.js` puts those tracks back as one-key tracks when the file is loaded (6149 tracks). Without that the bodies would keep their own rest pose on those bones.

Then it checks every packed file against its source by numbers and prints a table. Current result (KB):

| model | source | packed | gzip source | gzip packed |
|---|---:|---:|---:|---:|
| q/ual1.glb (animation library) | 7440 | 634 | 2792 | 197 |
| q/male.gltf + .bin | 724 | 134 | 310 | 100 |
| q/female.gltf + .bin | 989 | 138 | 319 | 101 |
| animals/horse.glb | 702 | 256 | 248 | 112 |
| animals/husky.glb | 580 | 230 | 186 | 95 |
| animals/shiba.glb | 550 | 220 | 177 | 93 |
| animals/pig.glb | 179 | 75 | 62 | 35 |
| character-*.glb (12 files, each) | 237-267 | 64-66 | 34-40 | 16-18 |
| **all models** | **14131** | **2456** | **4532** | **930** |

Largest differences (all inside the tolerances of the script): vertex positions 0.08 mm, UV 0.00025, normals 1.1 degrees, skin weights 0.006, clip lengths 0, animated bone positions 0.32 mm, rotations 0.08 degrees. Node names, parents, rest transforms, mesh names, material names, skins, clip names and track targets are identical. The vertex counts drop a little (identical vertices merged).

`ual1.glb` stays the fallback path for the animation library if another module (ozz) takes over the primary path.

### 2. Decoder in the game

`meshopt_rt.js` imports the decoder with `ENG.loadModule`, waits for it in `ENG.before` (the world build loads the character models), then installs `ENG.h.gltfLoader`, which calls `L.setMeshoptDecoder(...)` and restores the rest tracks after each load. The game already calls `ENG.take('gltfLoader', L)` for both its loaders (characters and animals); no other change to `index.html` was needed. The three.js r128 `examples/js/loaders/GLTFLoader.js` from the CDN supports `EXT_meshopt_compression` and `KHR_mesh_quantization` (verified: it loads every packed file).

The decoder loads even with `?off=meshopt`, because the shipped models need it.

**If the decoder cannot load** (no WebAssembly, file blocked): the hook then makes every glTF load fail at once with a clear message; the game falls back as it always did (lite characters, then simple box figures; animals keep the light instanced figures) and runs normally. The QA script tests this by blocking the file.

### 3. Geometry built in code

Measured first (Kochav Yair, start view, before): about 1.11 M triangles and 667 draw calls per frame. The instance pools are by far the largest part (430 k near + 146 k far triangles, 1.68 M vertices processed per frame); static chunks are 35 k triangles, terrain 129 k (it already has its own far level), skinned people 339 k. So the work goes into the pools; the static chunks were left alone because the numbers say it does not pay (and simplifying them would need crack-free borders between chunks for a few percent).

What happens, after the third frame, time-sliced (6 ms per frame on the start screen, 2 ms in play, 1 ms on phones), largest pools first:

- **weld**: identical vertices (every attribute bit for bit) become one indexed vertex; triangles reordered for the vertex cache and vertices for fetch (`reorderMesh`). One welded geometry per source geometry, however many pools share it. Kits return non-indexed geometry, so this cuts the vertices of trees, fences, cars and furniture by about a third.
- **far models**: pools without a far geometry (`geo1`) that are drawn far enough and often enough get one from `simplifyWithAttributes` (normals, colours, UVs and the car paint mask weigh in; error at most 3% of the model size; it must drop to 72% of the triangles or less). It is only added when the estimated triangles saved per frame (instances beyond the switch distance times triangles saved each) are worth the extra draw call (2500 triangles). Switch distance 105 m, 125 m for pools that cast shadows (beyond the shadow map), scaled by the phone range factor.
- Only geometry without groups, morph targets, interleaved or instanced attributes or `userData` is touched; anything else is left as it is.

Tuning: `MOPT.cfg` (or `?moptlod=0` to turn the far models off, `?moptsw=<metres>` to move the switch). `MOPT.stats` has the counters; `MOPT.flush()` finishes all queued work at once (for tests).

Measured by `tools/qa/meshopt_check.js` (software rendering, 1280x720, same viewpoints with `?off=meshopt` and without):

Kochav Yair (`?town=ky`): 344 geometries welded (121 170 -> 81 554 vertices), 21 far models; 6 slices in play, longest 13 ms.

| view | draw calls | triangles/frame | pool triangles | pool vertices/frame | geometry MB |
|---|---|---|---|---|---|
| start | 667 -> 683 | 1 112 200 -> 1 087 792 | 576 868 -> 552 460 | 1 677 354 -> 1 069 429 | 53.9 -> 53.0 |
| centre | 565 -> 570 | 713 344 -> 699 597 | 455 743 -> 441 996 | 1 319 481 -> 868 202 | 48.9 -> 47.9 |
| overview | 544 -> 544 | 509 316 -> 509 316 | 162 291 -> 162 291 | 485 313 -> 435 785 | 48.9 -> 47.9 |

Alfei Menashe (`?town=am`): 270 geometries welded (88 449 -> 55 073 vertices), 7 far models; 14 slices in play, longest 11 ms.

| view | draw calls | triangles/frame | pool triangles | pool vertices/frame | geometry MB |
|---|---|---|---|---|---|
| start | 668 -> 676 | 940 943 -> 928 951 | 397 105 -> 384 905 | 1 155 327 -> 727 008 | 30.3 -> 29.6 |
| centre | 668 -> 673 | 619 039 -> 610 323 | 351 386 -> 342 670 | 1 018 386 -> 649 087 | 26.5 -> 25.7 |
| overview | 813 -> 814 | 629 806 -> 606 434 | 212 577 -> 204 499 | 621 483 -> 373 332 | 26.3 -> 25.5 |

The main win is vertices processed per frame for the pools (about -35% to -40%); triangles fall 1-4%, draw calls rise by up to 16 (the far models). Startup: the geometry work starts after the world is built and the first frames are drawn, so the world-ready time does not change (the measured differences, 2-8 s either way, are software-rendering noise). Before/after screenshots at every viewpoint show no visible difference (`mopt_<town>_<view>_off|on.png`).

## How to re-run

```
cd tools && npm install            # gltfpack and meshoptimizer, node_modules is git-ignored
node tools/optimize_models.mjs     # pack assets/models -> web/models and check (exit code 1 on any problem)
node tools/optimize_models.mjs --check     # only check
python3 tools/build_site.py /some/folder && (cd /some/folder/.. && python3 -m http.server 8771)
node tools/qa/meshopt_check.js http://localhost:8771/<folder>/ ky,am /folder/for/screenshots
```

A new model: put the source into `assets/models/`, add a rule to `RULES` in the script if it is not covered, run it.

## Limits and open points

- No real GPU here: the per-frame numbers come from `renderer.info` under software rendering. The vertex-fetch win should be real on phones, but it was not timed on a device.
- The static chunks (buildings, roads, details) and the landmarks are not simplified; see the numbers above. Terrain has its own levels.
- The far models are made at run time each session (about 100-300 ms of work in total, spread over frames). They could be cached, but that has not been needed.
- Only the instance pools that exist when the scan runs are processed; pools created later (first parked car of a type) are picked up by a rescan every 2 s.
- `ENG.game.started` (and the other getters added with `Object.assign` in `index.html`: `night`, `day`, `kills`, `shake`, `hitMark`) is a copy taken at init, always the initial value: `Object.assign` reads getters instead of copying them. This module reads the start screen from `document.body.classList` instead. Fix in `index.html` (for example with `Object.defineProperties(window.__game, Object.getOwnPropertyDescriptors({...}))`) when merging.
