# ozz-animation in the game

Library: [ozz-animation](https://github.com/guillaumeblanc/ozz-animation) by Guillaume Blanc, release 0.17.0, MIT licence
(`web/lib/ozz/LICENSE`). Module: `web/js/anim_ozz.js` (global `OZZANIM`, module name `anim`, switch off with `?off=anim`).

## What was integrated

| Part | Where | What it does |
|---|---|---|
| Offline conversion | `tools/ozz/convert.py`, `tools/ozz/clips.json` | Runs ozz's own `gltf2ozz` (glTF importer, `AnimationOptimizer` keyframe reduction, `AnimationBuilder` compressed runtime format) on `assets/models/q/ual1.glb` and packs the skeleton and one animation per clip into `web/models/q/ual1.ozzpack`. |
| Runtime | `tools/ozz/ozz_glue.cc` -> `web/lib/ozz/ozz_rt.js` + `ozz_rt.wasm` | ozz's `SamplingJob` and `BlendingJob` compiled to WebAssembly with Emscripten. Skeleton and animations are loaded once and shared; every character owns an instance (its own `SamplingJob::Context` and SoA buffers per layer, up to 4 layers). |
| Game side | `web/js/anim_ozz.js` | `OzzMixer`/`OzzAction`: the part of `THREE.AnimationMixer`/`AnimationAction` the game uses (`clipAction`, `reset`, `setLoop`, `clampWhenFinished`, `setEffectiveWeight`, `crossFadeFrom`, `fadeIn/Out`, `play`, `stop`, `timeScale`, `update`), with three r128's exact time, loop and fade rules. ozz samples and blends; the mixer writes bone position, quaternion and scale like three does. Plus an update-rate throttle by distance. |
| Build | `tools/ozz/build.sh` | Rebuilds everything from a clean machine (see below). |
| QA | `tools/qa/ozz_check.js`, `ozz_compare.js`, `ozz_perf.js` | Active path and fallback in the real game; numerical comparison with three's mixer; timings and memory. |

Only the "q" (high-quality) characters use it. The lite "k" characters and the animals keep three's mixer.

### Hooks in `web/index.html` (two one-statement changes)
- `loadModels`: `ENG.take('animClips', 'q') || ld('models/q/ual1.glb')` - the module hands over clip objects
  (`THREE.AnimationClip` with name and duration, no tracks), so `ual1.glb` (7.6 MB) is not downloaded.
- `setModel`: `mixer: ENG.take('mixer', inner, M) || new THREE.AnimationMixer(inner)` - the module returns an `OzzMixer`
  only for "q" models whose clips came from the pack.

`animHuman` is unchanged. Its hand-made bone rotations (kicks, crawling, driving, riding) are applied after
`mixer.update()` exactly as before, because the mixer writes all local transforms every update.

### Fallback
If WebAssembly is missing, the runtime or pack fails to load, the module is late (`ENG.runBefore` gives up after 15 s),
`?off=anim` is set, or the lite characters are chosen, neither hook answers: the game downloads `ual1.glb` and uses
three's mixer exactly as before. `tools/qa/ozz_check.js` checks both paths.

## Rebuild

```
tools/ozz/build.sh             # fetch ozz 0.17.0, build gltf2ozz natively, convert, fetch emsdk 3.1.74, build the wasm
tools/ozz/build.sh convert     # only the pack (after editing tools/ozz/clips.json)
tools/ozz/build.sh wasm        # only the runtime (after editing tools/ozz/ozz_glue.cc); OZZ_SIMD=1 also builds the SIMD variant
```

Needs bash, git, a C++ compiler, python3 and network access to github.com (CMake 3.30+ is taken from PyPI into a venv if
the system one is older). Intermediate files go to `$OZZ_WORK` (default `/tmp/ozz-build`). The conversion is
deterministic: rebuilding gives a byte-identical `ual1.ozzpack`.

**Adding a clip**: add its name to `clips` (used by the game) or `extra_clips` in `tools/ozz/clips.json`, run
`tools/ozz/build.sh convert`. The converter fails if a name in `CLIPSETS.q` is missing from the config, if a clip is not
in the glb, or if clips animate different joints (the runtime writes all channels of a fixed joint set).

**Pack format** (`ual1.ozzpack`): `"OZPK"`, uint32 version 1, uint32 header length, a JSON header (ozz version,
settings, skeleton offset/size, animated joint names, clips with name/duration/offset/size), padding to 8, then the ozz
archives exactly as gltf2ozz wrote them. The runtime and the pack must come from the same ozz release (ozz archives are
versioned; a mismatch is rejected at load and the game falls back to `ual1.glb`).

## Numbers (measured here: headless Chromium, software rendering, 234 "q" people)

| | ozz | three's mixer |
|---|---|---|
| Animation download | 633 KB (pack 430,612 B + wasm 186,543 B + js 15,966 B); gzip: pack 215 KB, wasm 68 KB | `ual1.glb` 7,618,436 B (gzip 2.7 MB) |
| Pack: the 22 clips the game uses / 21 extra clips | 210,909 B / 211,508 B | |
| Load time of the animation data (local server) | 145 ms | 418 ms |
| Page start until the world is built | 15.2 s | 16.2 s |
| One character, `mixer.update` (bench) | 4.7 us | 24.1 us |
| 230 characters, every frame (bench) | 1.08 ms | 5.54 ms |
| One character in a cross-fade (bench) | 10.7 us | 57.8 us |
| In game: time in mixer updates per frame | 0.86 ms (about a quarter of the updates skipped by the throttle) | 1.62 ms |
| Memory per character | 51 KB (2.5 KB JS + 48.8 KB wasm heap) | 188 KB JS heap |

Numbers from `tools/qa/ozz_perf.js`; they vary from run to run by roughly 10-20 %. Not measured on a real GPU, phone or
a remote server.

### Accuracy (`tools/qa/ozz_compare.js`)
Two clones of each body, one on three's mixer with the original clips, one on the ozz mixer, same calls and time steps,
all 43 clips, 46,256 compared steps, 65 bones each:
- clocks, loop counts and fade weights: identical (difference 0);
- outside cross-fades: a point 10 cm from any joint differs by at most 3.3 mm in world space (mean 0.5 mm, 99 % below
  1.35 mm); local rotations by at most 0.74 degrees (a finger joint). This is ozz's keyframe optimisation: tolerance
  0.25 mm at 10 cm from each joint, accumulated down the hierarchy to finger tips;
- during the 0.16 s cross-fades the difference reaches up to 14 cm (mean 1 cm) on extreme pairs (for example from
  Swim_Fwd_Loop). three blends quaternions by successive slerp, ozz's `BlendingJob` by normalised lerp of all layers.
  Applying ozz's rule to the three poses gives the ozz result within 2.6 mm, so this is the blending rule, not a bug.
  On the clips the game cross-fades (walk, jog, idle, punches) it is not visible.

### Distance throttle (`OZZANIM.lod`)
Pairs of [distance in metres, seconds between samples]: desktop `[25, every frame, 50, 1/30, 90, 1/20, beyond, 1/12]`,
phones (`ENG.tier === 'low'`) `[15, every frame, 35, 1/24, 70, 1/15, beyond, 1/10]`; people more than 8 m away and
behind the camera are sampled at most 8 times a second. The clocks of all actions run every frame, so a skipped
character stays in sync. On a skipped frame the last sampled pose is put back on the bones the game rotated by hand.
`OZZANIM.throttle = false` turns it off. Close characters (under 25 m, 15 m on phones) are sampled every frame, so
there is no stutter close up.

## Choices and limits
- **Scalar, not WebAssembly SIMD.** The SIMD build (`-msimd128`, ozz's SSE2 path translated by Emscripten) was built and
  is about 7 % smaller, but every browser that runs the game must then support Wasm SIMD (older Safari on iOS before
  16.4 does not), so it needs feature detection, two builds shipped and two to test. At about 5 us per character
  (including writing 65 bones into the three objects in JavaScript) the whole update is already 5 times cheaper than
  three's mixer, so the simpler scalar build was shipped. The speed of the SIMD build inside the game was not measured. `OZZ_SIMD=1 tools/ozz/build.sh wasm` builds the SIMD variant for a later switch.
- `OZZANIM.syncEuler = false`: bone quaternions are written to `_x/_y/_z/_w` directly, which skips three's
  quaternion-to-Euler update of `bone.rotation` (8 times cheaper). The game only uses `rotateX/Y/Z` on bones, which work
  on the quaternion. Code that reads or assigns `bone.rotation.x/y/z` of an animated bone right after the update must set
  it to `true`.
- Not implemented (the game does not use them): `'loop'`/`'finished'` events, time warping in `crossFadeFrom(.., warp)`,
  additive clips, per-clip joint masks. More than 4 simultaneous weighted actions per character: the weakest is dropped.
- Instances live on the WebAssembly heap; they are freed by `mixer.dispose()` or, for characters that are thrown away,
  by a `FinalizationRegistry` when the mixer is garbage-collected.
- Root motion: the clips are played in place as before (the game moves the characters itself).
- Unverified here: real GPU devices, phones, Safari. The screenshots and timings come from headless Chromium with
  software rendering.
