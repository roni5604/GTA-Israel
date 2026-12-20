# Recast Navigation in the game (module `nav`, `web/js/nav.js`, global `NAV`)

## What was integrated
- **Library**: Recast Navigation (recastnavigation/recastnavigation, zlib) through recast-navigation-js 0.44.0
  (isaac-mason/recast-navigation-js, MIT), WebAssembly build. Vendored in `web/lib/recast/`:
  `recast-navigation.mjs` (one ES module: `@recast-navigation/core` bundled with the JS glue of `@recast-navigation/wasm`,
  built with esbuild, not modified), `recast-navigation.wasm.wasm` (copied unchanged), `LICENSE` (zlib + MIT + FastLZ MIT)
  and `VERSION` (exact versions, hashes and the build recipe).
- The generators package is not used: the mesh is built tile by tile by the game's own pipeline over the core Recast calls,
  because it is streamed around the player and fed with the game's collision data rather than with three.js meshes.
- Loaded in the background after `'init'` (`ENG.start('nav', ...)`). If loading fails, nothing is installed and the game
  moves people in straight lines exactly as before. `?off=nav` switches it off.

## How it works
1. **Tiled navmesh around the player.** A Detour tiled mesh covers the map grid; tiles whose distance to the player is below
   `build` (72 m, phones 46 m) are queued nearest first, tiles beyond `keep` (100 m, phones 66 m) are dropped. Interiors
   (rooms at x > 4000) keep the street mesh the player left.
2. **One tile = nine small steps** (`terrain, heightfield, compact, mask, distance, regions, contours, polymesh, detour`).
   Each frame runs steps until the budget is spent (2 ms per frame, phones 3 ms because their tiles are fewer; 7 ms on the
   start screen). The old tile keeps serving queries until its replacement is swapped in, so a rebuild never leaves a hole.
3. **Inputs are the game's own collision data**, so the mesh agrees with `collide`:
   - terrain: triangles sampled from `H(x, y)` every half terrain cell (2 to 3 m; the terrain is bilinear, so this follows it
     within centimetres);
   - buildings: `W.buildings` footprints, scan-line filled, plus a band of one agent radius around the outline;
   - obstacles: every live box from `OBST` (via `obsCell`), expanded by the agent radius with the same circle-against-box
     test `collide` uses. Dead props (`o.dead`) are left out. Note: the brief suggested walking over boxes under 0.36 m, but
     the game's `collide(n, 0.4)` pushes people out of every box regardless of its height (no height is passed), so the mesh
     blocks all of them too; otherwise paths would lead people into boxes they are then pushed out of;
   - fences: they are OBST boxes, so they block; every yard with a pedestrian gate (`LOTS`, front gate at `ox + fx*F + sx*ds`)
     gets an explicit corridor carved through the fence line. Reason: the gate gap is 1.1 m with posts (1.0 m clear) and a
     0.8 m wide person has only 0.2 m of slack, less than one cell, so an eroded voxel mesh would close it;
   - the playable rectangle (`XMIN..XMAX`, `YMIN..YMAX`) is the outer wall.
   The radius is applied exactly in the mask step instead of Recast's voxel erosion (the walkable area is written into the
   compact height field's area array directly; the struct layout is checked once at run time and the module shuts down
   cleanly if it ever differs).
4. **Updates**: `'terrainEdit' {x0,y0,x1,y1}` marks every tile whose input rectangle it touches as dirty; dirty tiles are
   rebuilt (after missing ones). Knocked props: every 0.7 s each tile compares a signature of the dead flags of its props and
   rebuilds when one fell or stood up again (a dirty tile outside the build radius waits until the player comes near). `NAV.invalidate(x0, y0, x1, y1)` does the same on demand.

## Parameters and why
| parameter | high | low (phones) | why |
|---|---|---|---|
| cell size `cs` | 0.25 m | 0.30 m | fences are 0.32 m thick and people 0.8 m wide; finer than about 0.3 m keeps every real gap between props and houses |
| cell height `ch` | 0.25 m | 0.25 m | terrain only, no stairs |
| tile | 128 cells = 32 m | 96 cells = 28.8 m | a few ms per tile, ~40 tiles in range |
| agent radius | 0.4 m | 0.4 m | `collide(n, 0.4)` |
| agent height | 2.0 m | 2.0 m | a standing person |
| climb | 0.75 m | 0.75 m | steep terrain is walked in the game; there are no kerbs in the collision data |
| slope | not limited | | the game lets people walk any terrain slope |
| detail mesh | off | off | paths are 2D, heights come from `H(x, y)` |
| re-plan | 0.6 s | 1.0 s | plus when the target moved more than max(0.8 m, 12% of the distance), when blocked, or when the mesh changed |
| path searches per frame | 4 | 2 | the rest keep their old path one more frame |
| flee candidates | 6 | 4 | random reachable points within 26 m, scored |

## Queries (`NAV`)
`NAV.ready`; `NAV.path(ax, ay, bx, by)` -> `[[x, y], ...]` (first point is a; `.partial`, `.len`) or null;
`NAV.reachable(ax, ay, bx, by)`; `NAV.nearest(x, y, r)`; `NAV.random(x, y, r)` (random point reachable by walking);
`NAV.clear(ax, ay, bx, by)` (straight walk on the mesh without touching a wall); `NAV.stats()`; `NAV.invalidate(...)`;
`NAV.debugPolys()`.

## Movement of people (hooks in `index.html`)
- Takeover handlers `ENG.take('steer', n, tx, ty)` and `ENG.take('steerAway', n, fx, fy, short)` return a reused
  `{x, y, turn}` unit direction, or null when there is no mesh there (the caller then walks straight as before).
- Each person gets a cached state (WeakMap): straight line when the mesh says it is clear, otherwise a Detour path that is
  re-planned on a timer, when the target moves, when the mesh changes, or when the person makes no progress for 0.5 s
  (then also a short side step to get out of a jam). People closer than 7 m to their target get a small separation push
  from other steered people, so several pursuers do not stand inside each other (DetourCrowd was not used: the game owns
  the positions and speeds, and a separation term was enough, see the crowd test).
- Fleeing: a few random reachable points are scored (far from the threat, short to walk, the way there must not pass the
  threat). Armed people stepping back test straight back and four side angles for 2.5 m of free mesh.
- `index.html`: a short helper `navStep(n, tx, ty, v, dt, away)` next to `NPC_HITS`, used at every former straight-line
  site: `updateFriend` (follow, fight), `updateNPC` (fight approach, shoot approach and retreat, the generic move used by
  police search and leave, flee), `updateThief`, `updateVandal`, `updatePatient`, and animals that come for the player.
  Speeds, timers and rules are unchanged. Residents on their routine still use the `WALK` graph.

## Debug overlay
`?libdebug`: every tile's polygons as coloured lines and a translucent fill, the active paths as lines (red: chasing,
cyan: fleeing, white: straight line).

## Measurements (headless Chromium, software rendering, shared CPU: real devices should be faster)
`node tools/qa/nav_check.js <out> ky,am 2` (QA_URL pointing at a built site), 2 places per scenario, game clock fast-forwarded.

| town | high tier after the run | low tier (phones) |
|---|---|---|
| Kochav Yair | 32 tiles, 2078 polygons, 328 KB tile data, tile build 6.8 ms avg (55 ms worst), worst single step 33 ms, 178 path searches of 0.07 ms avg (3.7 ms worst) | 16 tiles, 584 polygons, 93 KB, 12.4 ms a tile (36 ms worst) |
| Alfei Menashe | 33 tiles, 1296 polygons, 202 KB, 6.5 ms avg (34 ms worst), worst step 20.5 ms, 179 searches of 0.09 ms avg (4.5 ms worst) | 16 tiles, 453 polygons, 70 KB, 9.4 ms a tile (54 ms worst) |

The WebAssembly heap is 64 MB (the build's default reservation; the tiles use a few hundred KB of it). A tile is spread over
frames; build work per frame averaged about 6 ms in an earlier run, with a worst frame of 13 ms (high) and 41 ms (low, start
screen), because one Recast step cannot be split. Timings vary by a factor of about two between runs on this shared machine.

Scenarios (reached = the fighter got within 1.8 m of the player within 45 s):

| town | scenario | straight line (`?off=nav`) | nav |
|---|---|---|---|
| ky | fighter behind a house (path 32.5 m, straight 24.4 m) | 0/2 | 2/2, 6.6 s |
| ky | behind a fence (path 9.6 m, straight 4.4 m) | 0/2 | 2/2, 2.4 s |
| ky | in a fenced back yard, player at the gate (path 32.7 m) | 0/2 | 2/2, 6.9 s |
| ky | across a street (10 m, nothing in the way) | 2/2, 2.1 s | 2/2, 2.0 s |
| ky | flee from a house door: metres from the player after 10 s (start 4.8 m) | 5.3 / 22.6 | 38.9 / 46.0 |
| ky | crew friend follows around a house: mean / max distance (m) | 3.5 / 3.9 ; 3.3 / 4.1 | 3.5 / 3.9 ; 3.3 / 3.8 |
| ky | 5 fighters together: closest pair | 0.01 m | 0.19 m |
| am | behind a house (path 48.3 m, straight 22.1 m) | 0/2 | 2/2, 9.9 s |
| am | behind a fence (path 9.5 m, straight 4.4 m) | 0/2 | 2/2, 2.5 s |
| am | in a fenced back yard (path 32.6 m) | 0/2 | 2/2, 7.0 s |
| am | across a street (10.4 m) | 2/2, 2.2 s | 2/2, 2.1 s |
| am | flee (start 5.3 m) | 8.1 / 12.4 | 15.0 / 42.4 |
| am | crew friend follows: mean / max distance (m) | 3.7 / 4.2 ; 3.7 / 4.3 | 3.9 / 6.8 ; 3.7 / 5.1 |
| am | 5 fighters together: closest pair | 0.03 m | 0.11 m |

The follow test does not separate the two modes: the friend stays close in both, because the route goes through the gate
right behind the player. The flee distances depend on the random refuge points and vary between runs.

## Limits
- One mesh layer: roofs, bridges and interiors are not covered (interiors are out of scope; people inside follow the old code).
- Cars are not in the mesh; a person blocked by one is noticed by the progress check and side-steps, then re-plans.
- Low boxes (benches, kerb-like props) block people even though the player can step over them, because `collide` does.
- A single Recast step of a tile can take longer than the frame budget on a slow device (worst seen: about 40 ms on the low
  tier during the start screen); splitting the region step further is possible but not done.
