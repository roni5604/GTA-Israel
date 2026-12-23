# Engine libraries: how the ten open-source libraries plug into the game

The game (`web/index.html`, three.js r128, classic scripts, no build step) gets ten open-source game libraries. Most of them are C++ or Godot projects, so each is brought in the way that is actually possible in a browser game:

| # | Library | What goes into the game | Module (global) | Files |
|---|---|---|---|---|
| 01 | Wicked Engine (MIT) | The engine cannot run in a browser. Its rendering techniques (shaders) are ported to GLSL: post-processing chain, sky and weather | `js/post.js` (`POST`) | none vendored, ported code keeps the notice |
| 02 | Jolt Physics (MIT) | The official WebAssembly build: rigid bodies for knocked props, loose street objects, debris, ragdolls, explosion forces | `js/phys.js` (`PHYS`) | `lib/jolt/` |
| 03 | Effekseer (MIT) | The official WebGL runtime plus effects made for this game: explosions, fire, smoke, muzzle flashes, impacts, blood, dust | `js/fx.js` (`FX`) | `lib/effekseer/`, `fx/` |
| 04 | Terrain3D (MIT) | Godot plugin, cannot run here. Its terrain shading techniques are ported: texture blending by control map, slope auto-shader, detiling, macro variation | `js/surface.js` (`SURF`) | ported code keeps the notice |
| 05 | Voxel Tools (MIT) | Godot module, cannot run here. Its runtime editing idea (a tool that adds, removes and smooths a sphere, re-meshing only dirty chunks) is rebuilt for the game's height-field terrain: craters and digging | `js/dig.js` (`DIG`) | idea only |
| 06 | Material Maker (MIT) | The tool is run offline to bake tileable PBR texture sets from node graphs kept in `tools/materials/` | `js/surface.js` (`SURF`) | `tex/` |
| 07 | Recast Navigation (zlib) | The recast-navigation-js WebAssembly build: a navigation mesh streamed around the player, paths for people who chase, flee and follow | `js/nav.js` (`NAV`) | `lib/recast/` |
| 08 | ozz-animation (MIT) | The C++ runtime compiled to WebAssembly, and its offline tools used to convert and compress the animation library | `js/anim_ozz.js` (`OZZANIM`) | `lib/ozz/`, `models/q/*.ozz*`, `tools/ozz/` |
| 09 | meshoptimizer (MIT) | gltfpack compresses the models offline, the decoder runs in the loader, the simplifier and the cache optimiser run on the geometry built in code | `js/meshopt_rt.js` (`MOPT`) | `lib/meshopt/`, `tools/optimize_models.mjs` |
| 10 | FastNoise Lite (MIT) | The JavaScript port, vendored: noise fields and seamless noise textures for every other module | `js/noise.js` (`NOISE`) | `lib/fastnoiselite/` |

Reference clones of all the repositories (read only, shallow) are in `/tmp/claude-0/s/381806271747/scratchpad/repos/` while this work is going on: `WickedEngine`, `JoltPhysics.js`, `EffekseerForWebGL`, `Effekseer` (sparse), `Terrain3D`, `godot_voxel`, `material-maker`, `recast-navigation-js`, `ozz-animation`, `meshoptimizer`, `FastNoiseLite`.

## Rules for every module
- One classic script per module in `web/js/`, one global. It must never throw at load time and never break the game: if its library fails to load, the game behaves exactly as before. Start with `ENG.start(name, async () => { ... })`, which records `ENG.status[name]` and swallows failures.
- Third-party builds are vendored (no CDN) in `web/lib/<name>/`, each with its `LICENSE` file and a `VERSION` text file (repository, commit or release, how the files were produced). Only MIT, Apache, BSD and zlib code. No GPL. A repository without a licence gives ideas only, never code.
- Ported code (shaders, algorithms) carries a comment with the source file, repository, commit and licence.
- three.js r128 only, global `THREE`. `BufferGeometryUtils` is not loaded. ES module libraries are loaded with `ENG.loadModule('lib/x/y.mjs')` (dynamic import), classic ones with `ENG.loadScript`.
- Never use the game's `rnd` (it would shift the game's own random sequence). Use `ENG.rng(seed)` or `Math.random` for pure eye candy.
- Phones matter: the game runs on phones. `ENG.tier` is `'low'` on phones and `'high'` on desktop. Heavy paths are for `'high'` only, and every module needs a cheap or disabled path for `'low'`. Nothing heavy may run before the first frame: load WebAssembly in the background after `'init'` unless the world build really needs it (then use `ENG.before`).
- Budget per frame on a desktop: at most about 1 ms of CPU per module in steady state. No per-frame allocations in hot paths.
- The game must keep working with any module switched off: `?off=phys,fx` in the URL, or `?only=nav`.
- Code and comments in English. Text the player sees is Hebrew.
- Tests: Playwright with Chromium in software rendering, as in `tools/qa/` (`chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })`). Software rendering runs the game at about 4 frames a second, so measure CPU time with `performance.now()` around your own code, not frame rate. Build a private site with `python3 tools/build_site.py <your scratch folder>/site` and serve it on your own port. Look at every screenshot you take. No console errors.
- Every module ships a QA script in `tools/qa/` that proves its feature works in the real game, and a short section for `THIRD_PARTY.md` (report it, do not edit that file).

## ENG (web/js/eng.js)
- `ENG.on(event, fn)`, `ENG.emit(event, ...args)`: events, many listeners. A listener that throws is removed.
- `ENG.h[name] = fn`, `ENG.take(name, ...args)`: takeover handlers, one provider each. The game calls `ENG.take`; when the handler returns a truthy value the game skips its built-in behaviour. A handler that throws is removed (the game falls back).
- `ENG.before(async ctx => ...)`: preparation that must finish before the world is built (at most 15 s, then the game goes on without it). `ctx` is `ENG.boot`.
- `ENG.start(name, asyncFn)`, `ENG.register(name, obj)`, `ENG.status`, `ENG.enabled(name)`, `ENG.tier`, `ENG.TOUCH`, `ENG.loadScript(src)`, `ENG.loadModule(src)`, `ENG.rng(seed)`, `ENG.debug` (`?libdebug`).
- `ENG.boot` (from the `'boot'` event on): `{ THREE, renderer, scene, camera, canvas, sun, hemi, W, T, HM, H, V3, TOWN, KY, TOUCH, clamp, lerp }`.
- `ENG.game` (from the `'init'` event on): everything in `window.__game` (see the end of `web/index.html`), including `scene, camera, renderer, player, npcs, cars, cops, W, H, HM, T, CELL, CTX, POOLS, STATICS, TCH, OBST, obsCell, addObs, collide, collideBld, collideObs, inBuilding, BGRID, RSEG, roadInfo, carObb, placeCar, makePool, kitPool, mergeParts, splitStatic, KITMAT, wallMat, lampMat, sfx, toast, haptic, alarm, hurt, hitPlayer, bleed, bloodPool, dust, tracer, fling, stunNpc, killNpc, provoke, alive, animHuman, makeHuman, MODELS, WEAPONS, curW, paused, ANIMALS, cats, BIRDS, skyDome, clouds, stars` and the getters `hour, wanted, inside, started, night, shake` (`addShake(v)`).

### Events the game emits
| Event | Arguments | When |
|---|---|---|
| `boot` | `ENG.boot` | renderer and scene exist, the world is not built yet |
| `init` | `ENG.game` | the world is built, before the start screen is dismissed |
| `tick` | `dt` | every simulated frame (not while paused or before start), after the game's own updates |
| `frame` | `dt` | every frame, camera already placed, just before rendering |
| `afterScene` | `renderTarget or null` | right after the scene was rendered into the bound target: draw extra things here (effects) |
| `inside` | `bool` | the player entered or left an interior (interiors are rooms far outside the map, x > 4000) |
| `teleport` | `x, y` | the player moved more than 30 m in one frame |
| `shot` | `{ who, w, x, y, z, dx, dy, ex, ey, ez, hit, first }` | a bullet or pellet: muzzle point, direction, end point, `hit` is `'npc' 'animal' 'wall' 'player' 'none'`, `first` is false for the extra pellets of a shotgun |
| `npcHurt` | `n, dmg, kx, ky` | a person was hurt (kx, ky: knock-back) |
| `npcDie` | `n` | a person died |
| `runOver` | `n, car, speed` | a car hit a person |
| `carHit` | `car, impactSpeed, otherCar or null, nx, ny` | a car hit a building, an obstacle or another car (impact above 2 m/s; nx, ny: unit push direction away from what was hit) |
| `explosion` | `{ x, y, z, r, power, by }` | something exploded (emitted by `js/wreck.js`: car explosions, grenades). DIG answers with a crater, FX with the blast effect, PHYS with an impulse |
| `carShot` | `car, dmg, x, y` | a bullet of the player hit a vehicle (needs the `rayCar` handler) |
| `carWreck` | `car` | a vehicle exploded and is now a burnt wreck (`car.dead`) |
| `terrainEdit` | `{ x0, y0, x1, y1 }` | the height field changed inside this rectangle (emitted by DIG): colliders and navigation must refresh |
| `status` | `name, status` | a module changed status |
| `melee` | `x, y, fx, fy, range, dmg, knock` | the player struck (punch or kick) from (x, y) facing (fx, fy): loose objects in reach get pushed |
| `drive` | `car, slide, boosting, dt` | every frame the player drives (tyre smoke, dust off the road) |
| `land` | `player, vz` | the player landed after a fall faster than 3 m/s |
| `material` | `material, kind, info` | the game created a material: `kind` is `'road:<type>'`, `'wall'`, `'roof'`, `'kit'`, `'groundFar'` or `'ground'` (a painted terrain chunk, `info` is the chunk). Used by `js/surface.js` to add texture detail |

### Takeover handlers the game asks
| Handler | Arguments | Built-in behaviour it replaces |
|---|---|---|
| `gltfLoader` | `loader` | nothing: called for each `THREE.GLTFLoader` the game creates, so a module can attach decoders (`setMeshoptDecoder`) |
| `render` | `scene, camera, dt` | `renderer.render(scene, camera)`. The provider must emit `afterScene` itself with the scene target still bound |
| `tracer` | `x0, y0, z0, x1, y1, z1` | the yellow bullet line |
| `bleed` | `x, y, h, count` | blood drops |
| `dust` | `x, y` | dust puff |
| `glass` | `x, y, z` | glass shards |
| `fling` | `n, vx, vy, vz` | a person is thrown (hit by a car, killed by a strong hit): `n.vx, n.vy, n.vz, n.zoff` ballistic arc |
| `knockProp` | `o, dx, dy, v` | a lamp post or sign tipped over by a car. The handler must set `o.dead = true` and later stand it up again as the game does (see `FALLS`, `standProp`, `poseProp`) |
| `rayCar` | `ox, oy, dx, dy, maxT` | nothing (bullets pass through vehicles). Returns `{ c, t }`: the first vehicle the ray meets and the distance. Provided by `js/wreck.js` |
| `treeMaterial` | `KITMAT` | the plain kit material. Asked once while the tree pools are built; returns the material trees and bushes are drawn with. Provided by `js/wind.js` (FastNoise Lite wind sway) |
| `knockLoose` | `o, car, speed` | a car meets a loose object (`o.loose`, listed in `LOOSE`, see `looseObj`): returns true when the physics module took it over (it flies, and its collision box follows where it lands) |
| `animClips` | `'q'` | loading `models/q/ual1.glb`. Returns a promise of the clips in another form. Provided by `js/anim_ozz.js` (ozz pack) |
| `mixer` | `root, model` | `new THREE.AnimationMixer(root)`. Returns an object with the AnimationMixer API. Provided by `js/anim_ozz.js` |
| `steer` | `n, tx, ty` | the straight line to the target. Returns the unit direction `{ x, y, turn }` along a navigation-mesh path, or null to fall back. The game moves the person (`navStep`). Provided by `js/nav.js` |
| `steerAway` | `n, fx, fy, backOff` | running straight away from (fx, fy). Returns the direction towards a reachable refuge, or null. Provided by `js/nav.js` |

A module may need more hooks. Add them in `web/index.html` in the same style (`ENG.emit` or `ENG.take`, one short statement at the call site), list them in this file, and keep each change to the game small and local so that the modules, which are written in parallel, merge cleanly.

### Other hooks

- `ENG.items[weaponId] = function (weapon)`: what a weapon of kind `'throw'` or `'tool'` does when the player uses it. The weapon shop sells such an item only while its function exists (`grenade`: `js/wreck.js`, `shovel`: `js/dig.js`).
- `ENG.boot.setHeightOverlay({ flag, at })`: a sparse fine height layer on top of the 6 m grid. `flag[k]` (one byte per terrain cell) marks edited cells, `at(k, fx, fy)` returns the offset in metres inside cell `k`. `H(x, y)` adds it, so everything that asks the ground height follows dug ground. Only `js/dig.js` uses it.
- `ENG.game.reviveCar(car)`: replaces a burnt wreck with a fresh vehicle (the game calls nothing by itself: `js/wreck.js` decides when).
- `js/libs_ui.js` adds the "engine" section of the rules screen: module status, switches (`ENG.setEnabled`), quality tier (`ENG.setTier`), and a button for `DIG.reset()`.

## Game facts every module needs
- Coordinates: game `(x, y)` is east and north in metres, `h` is up. three.js position is `(x, h, -y)`. A game heading `a` means direction `(cos a, sin a)` in game coordinates; a model facing that way has `rotation.y = a` (see `placeCar` and the people code for the exact conventions).
- Terrain: `T = W.terrain` is a grid of `T.nx` x `T.ny` heights with a 6 m cell (`CELL`), origin `T.x0, T.y0`; `HM` is the Float32Array of heights in metres; `H(x, y)` is the bilinear height. The meshes are in `TCH` (chunks of 32 cells, a fine and a coarse index buffer over the same vertices, `c.tex` is the painted ground texture of a near chunk). Kochav Yair is 3 km x 3 km, Alfei Menashe 1.7 km x 1.1 km.
- Static collisions are 2D with heights: buildings (`W.buildings[i].poly`, `BGRID`, `collideBld`, `inBuilding`) and obstacles (`OBST` grid of oriented boxes `{ cx, cy, ux, uy, hl, hw, h, base, prop, dead }` made by `addObs`; `collideObs`, `floorAt`). People are circles of radius 0.4 to 0.45, cars are oriented boxes (`carObb`).
- Big-world rendering: static meshes are cut into chunks by `splitStatic` and hidden by distance (`STATICS`); repeated things live in instance pools (`makePool`, `POOLS`: only instances near the player are on the GPU, with an optional far geometry). Nearly everything is `MeshLambertMaterial` with vertex colours (`KITMAT`).
- People: `npcs` entries have `x, y, heading, state ('walk' 'idle' 'home' 'flee' 'fight' 'shoot' 'stun' 'dead' ...), hp, type ('civil' 'fighter' 'armed'), police, friend, crew, g` (the THREE.Group; `g.userData.inner` is the skinned model, `g.userData.mixer` its animation mixer), and the fling state `vx, vy, vz, zoff`. `updateNPC` moves them; `animHuman` picks and blends the animation.
- Cars: `cars` entries have `x, y, heading, v` (signed speed along the heading), `mv` (movement direction while sliding), `L, Wd` (length, width), `type, bike, ai, g` (THREE.Group), `T` (handling, with `mass`). `myCar` is the player's car, `player.car` the car being driven.
- Time: `hour` (0 to 24, one game hour per real minute), `night` (0 to 1).
- Two towns: `?town=ky` (default, big) and `?town=am`. Test both.

## Loading files and keeping the picture smooth (23 December 2026)
Measured on an Apple M1 at 1440 x 900, double pixel density.
- `ENG.load(url, 'json' | 'arrayBuffer')` fetches a data file and tries again three times when the connection drops. Use it instead of `fetch`.
- Never read a canvas or a render target back to memory while the game runs (`getImageData`, `readRenderTargetPixels`): it waits for the graphics card, 80 to 140 ms.
- `firstLook()` in index.html draws one object of every material behind the start screen, so no shader is compiled during a drive. A material that is made later should share an existing program (`customProgramCacheKey`).
- Hidden objects get no world matrix (`Object3D.updateMatrixWorld` is replaced in index.html). To read the place of something hidden, call `updateWorldMatrix(true, false)` or `getWorldPosition` on it.
- The resolution goes down one step while the usual frame takes more than 18.5 ms (`PX` in index.html; `?px=1.5` fixes it).
- Keys: `pressKey` and `releaseKey` keep a tap that is shorter than a frame until `keysRead()` at the end of the tick.
