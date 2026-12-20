# Jolt Physics in the game (`web/js/phys.js`, global `PHYS`)

Library: Jolt Physics by Jorrit Rouwe (MIT), through its official WebAssembly port JoltPhysics.js (MIT),
npm package `jolt-physics` 1.1.2, vendored unchanged in `web/lib/jolt/` (see `VERSION` there for hashes).

## Which build and why
`jolt-physics.wasm.js` + `jolt-physics.wasm.wasm`: single threaded, separate `.wasm` file.
- Single threaded: the multi-threaded builds need `SharedArrayBuffer`, which needs cross-origin isolation headers
  (COOP/COEP) that a plain static host (GitHub Pages) does not send. Our scenes are small, one thread is enough.
- Separate `.wasm` file (not the "wasm-compat" flavour with the binary inlined as base64): 3.0 MB on disk instead of
  3.2 MB in one JS file, streamed and compiled while it downloads, and cached separately. About 0.9 MB gzipped.
- It is loaded in the background after the `'init'` event (in `requestIdleCallback`), so the start of the game is not
  slower. Until `PHYS.ready` is true the game plays exactly as before (all hooks are takeover handlers that are only
  installed when the module is ready). `?off=phys` switches it off. If it throws at run time it removes its handlers
  and the game falls back to its own code (`ENG.status.phys` then says `failed: ...`).

## What it does
The game keeps its own 2D collision, arcade driving and character movement. A small physics world follows the player:
- **Static world** (within `rStatic` = 46 m, 32 m on phones): a height field cut from the terrain (64 x 64 samples,
  2 m apart; rebuilt when the player moves 14 m, and on a `terrainEdit` that touches it), one static box per obstacle of the game's
  `OBST` grid, one compound body per building (a 0.5 m box along every wall). Streamed a few bodies per frame.
- **Kinematic bodies**: nearby cars (a body box and a cabin box, so people roll over the bonnet) and capsules for the
  player on foot and the nearest people. Their pose is copied from the game every step, so they push what is dynamic.
- **Knocked lamp posts and signs** (`ENG.h.knockProp`): the prop becomes a dynamic body (pole plus the parts on top:
  lamp head and arm, sign plate) with the car's impulse at bumper height, tumbles and comes to rest. Its pool
  instances follow the body. The game's rules stay: at most `CFG.fall.max` lie around, they stand up again after
  `CFG.fall.respawn` s when the player is more than 40 m away.
- **Loose street objects**: trash cans, wheelie bins, bollards, hydrants, post boxes, bike racks, benches, picnic
  tables, recycling cages, dumpsters, and yard items (garden tables, barbecues, planters, dog houses, toys, bikes).
  They are registered at the placement sites with `looseObj(cls, pool, index, obstacle)` (list `LOOSE` in the game).
  A car fast enough for the class (`vmin`, scaled by the car's mass), an explosion, a bullet (light ones) or a
  punch or kick (light ones) wakes the object into a dynamic body. While it moves, its obstacle box is marked dead;
  when it comes to rest the obstacle box is moved to where it lies (the shadow of its box on the ground) and is solid
  again, so the game's own collision stays consistent. Displaced objects go back home after 150 s when the player is
  more than 70 m from both places. Heavy things (dumpsters 140 kg, cages, tables, benches) need a real impact.
- **Ragdolls** (`ENG.h.fling`) for the Quaternius ("q") characters: 11 bodies (pelvis, chest, head, upper and lower
  arms, thighs, calves) built from the bind pose of the rig, with swing-twist joints (hinges for elbows and knees)
  and limits. The ragdoll starts from the current pose with the game's throw velocity plus a tumble, the bones follow
  the bodies, and `n.x, n.y` follow the pelvis. When it comes to rest (or after 9 s): a dead person keeps the pose
  (the game's loot, timers and respawn keep working); a stunned one blends back to the game's animation in 0.4 s.
  At most 4 at once (desktop). Lite ("k") and box figures, phones, and the case where the world is not streamed in yet
  keep the game's old ballistic arc.
- **Debris and forces** for the rest of the game (`PHYS.debris`, `PHYS.impulse`, the `'explosion'`, `'shot'`,
  `'melee'` and `'carHit'` events).
- Going indoors (`'inside'`), teleporting, or leaving the town clears the whole world; what lies around stays where it is.

## API
- `PHYS.ready` (boolean), `PHYS.cfg` (all tuning values), `PHYS.stats()`:
  `{ bodies, dynamic, awake, statics, kinematic, debris, ragdolls, frozenRagdolls, stepMs, stepMsAvg, stepMsMax,
  streamMs, steps, fellThrough, streaming, tier, heapMB, ... }`. `stepMs` is the CPU time of the whole module in the
  last frame (streaming, kinematics, `Step`, copying poses).
- `PHYS.debris(obj3d, o)`: `o = { shape: 'box'|'sphere'|'cylinder', size: [hx,hy,hz] | r | [r, halfHeight], mass,
  x, y, z, quat, vx, vy, vz, spin: [wx,wy,wz], ttl, friction, restitution }`, game coordinates (x east, y north, z up),
  `quat` in three.js space. PHYS adds the object to the scene, moves it, shrinks it away at the end of `ttl` (default
  8 s, at most 40 s) and removes it. Returns a handle `{ obj, remove() , alive }` or null (not ready, more than 44 m
  from the player, indoors). A cylinder's axis is the object's local Y (as `THREE.CylinderGeometry`).
  PHYS never disposes materials; with `dispose: true` it disposes the geometries of the object when it removes it
  (use it when every piece has its own geometry, as the wreck parts in `wreck.js` do).
- `PHYS.impulse(x, y, z, r, power)`: radial push, `power` in N s at the centre, falling linearly to 0 at `r`. No body
  gains more than `cfg.maxDv` (16 m/s). Wakes loose objects and knocks props over. Returns the number of bodies pushed.
- `'explosion'` event `{ x, y, z, r, power }`: the game's `power` is a factor (1 a hand grenade, 1.4 a car); PHYS
  calls `impulse` with `power * cfg.blastNs` (900 N s, capped at 4000) over `r * cfg.blastReach` (1.25). A power
  above 20 is taken as N s directly.
- `PHYS.raycast(x, y, z, dx, dy, dz, maxDist)`: `{ x, y, z, nx, ny, nz, dist, what, ref }` or null; `what` is one of
  `terrain building obstacle prop loose debris ragdoll car person`. The object is reused: copy what you keep.
- `PHYS.wake(obstacle)`: wake the loose object or prop of an obstacle by hand (tests).

## Hooks in the game (all one short statement at the call site)
- `web/index.html`: `LOOSE`, `YARD_LOOSE`, `looseObj()` next to `addObs`; wheelie bins and yard items registered where
  they are placed; `looseObj`/`LOOSE` exported in the game context and `__game`; `ENG.take('knockLoose', o, c, v)` in
  `knockProps`; `if (n.rag) return;` in `physNpc` (the ragdoll owns the person's position);
  `ENG.emit('melee', ...)` in the player's melee attack.
- `web/js/town_dress.js`: `put` returns the instance index; kit pieces listed in its `LOOSE` table are registered.

## Tuning (in `PHYS.cfg`, top of `phys.js`)
| value | desktop | phones (`ENG.tier === 'low'`) |
|---|---|---|
| fixed step / max steps per frame | 60 Hz / 3 | 60 Hz / 2 |
| terrain field | 64 x 64, 2 m | 32 x 32, 3 m |
| static radius / dynamic radius | 46 m / 44 m | 32 m / 30 m |
| live dynamic bodies / of which debris | 36 / 28 | 12 / 8 |
| ragdolls at once | 4 | 0 (old arc) |
| kinematic cars / people | 14 / 10 | 6 / 4 |

Time that does not fit in the step cap is dropped (the physics goes into slow motion instead of spiralling). Bodies
sleep (Jolt's own sleeping); a loose object that is slow for 1.2 s, or live for 14 s, is frozen back into a static
obstacle; when the live-body cap is reached, the longest sleeping thing is frozen, then the oldest debris removed.
Loose classes (mass kg, car speed m/s needed): bin 12/2, wheelie 16/2, toy 7/2, garden 20/3, bollard 22/6,
rack 40/8, postbox 45/8, hydrant 55/10, bench 60/7, table 85/8, cage 120/7.5, dumpster 140/6.5.
Ragdoll: rest when the fastest part is under 0.22 m/s for 0.7 s; linear / angular damping 0.08 / 0.45; friction 0.75.

## Measured (software rendering in a headless Chromium, so CPU only; see `tools/qa/phys_check.js`)
See the numbers printed by the QA script (`stepMsAvg`, `stepMsMax` in its last lines). In the runs made for this work
the whole module took on average 0.4 to 0.9 ms per frame on desktop settings, with peaks of 10 to 17 ms in single frames
while a new area streams in (terrain height field and building bodies). Not measured on a real phone.

## Limits
- Cars are not simulated: they are kinematic, so a dumpster does not stop a car; the game slows the car by a part of its
  speed per class instead (`slow`).
- Buildings are wall boxes from the footprint (no roofs, balconies or yard walls other than the game's obstacles).
- Yard fences and hedges that are not obstacles in the game are not in the physics world either; things can fly over them.
- A ragdoll at rest is a frozen pose; it is not pushed by later cars (the game's dead-body rules take over).
- Only "q" characters get ragdolls.
- The QA script runs in software rendering at about 4 frames a second, where the game clamps its frame time to 0.05 s:
  game time (and physics) runs at about a fifth of real time there. Behaviour on a real GPU and on phones is not verified.

## Tests
`node tools/qa/phys_check.js http://localhost:PORT/index.html OUTDIR [?tier=low]` (scenarios can be picked with
`ONLY=lamp,dumpster,bin,wheelie,person,impulse,explosion`). It drives into a lamp post, a dumpster (slow and fast), a
trash can and a wheelie bin, runs over a person, makes debris and pushes it with `PHYS.impulse`, fires the game's
`'explosion'` event next to loose objects, shoots a body, goes indoors, and checks positions against the terrain.
