# Town modules: how js/town_places.js and js/town_dress.js plug into the game

The game (web/index.html, one big classic script inside an async function) builds the world, then calls two optional modules with a context object `ctx`. A module only writes its own file under web/js/. It must not edit web/index.html. If a module needs something the context does not offer, its author reports it instead of working around it.

- `window.TOWNPLACES = { plan(ctx0), build(ctx) }` (web/js/town_places.js): real places and businesses (kit: web/js/landmarks.js, `ctx.LANDMARKS`).
  - `plan(ctx0)` runs early, before buildings are built. `ctx0 = { W, TOWN, KY, place, pointInPoly, clamp }`. Its only job is to set `b.skip = true` on OpenStreetMap buildings (`W.buildings`, each `{ id, poly: [[x, y], ...], height, floors, roof, kind, area, name?, use? }`) that a kit landmark will replace, for example the roof of a fuel station. Building centroids are not computed yet: compute them from `poly`. `W.roofs` holds OSM `building=roof` footprints (canopies), which the game never draws.
  - `build(ctx)` runs later (see below).
- `window.TOWNDRESS = function (ctx) { ... }` (web/js/town_dress.js): street furniture, road signs, lamps, bus shelters, playgrounds, parks, dog parks, sports pitches, roundabouts (kits: web/js/kit_street.js `ctx.KITS`, web/js/kit_house.js `ctx.KITH`).
- Both are called once, in the order places then dress, after terrain data, roads, buildings and house lots exist, and before trees, the road graphs, shops, people and cars are created. Modules run for every town; guard town-specific content with `ctx.KY` (true for Kochav Yair - Tzur Yigal, `ctx.TOWN.id === 'ky'`). The other town is Alfei Menashe (`'am'`), whose world file has fewer area kinds and no `W.places`.

## Coordinates
- Game coordinates: `x` east, `y` north, in metres, origin at the first house. Height `ctx.H(x, y)` is the ground height. three.js position of a game point is `(x, H, -y)`.
- An object whose local +X should point along the game direction `(dx, dy)` gets `rotation.y = Math.atan2(dy, dx)`. Its local +Z (the "front" of kit pieces) then points to the RIGHT of that direction, `(dy, -dx)`.
- To make a kit piece's front (+Z) face the game direction `(nx, ny)` use `rotation.y = ctx.faceRot(nx, ny)`.
- Road surface is 0.14 m above `H`, sidewalks 0.07 m. Put flat decals a little above that (0.16 to 0.2).

## World data (`ctx.W`)
- `W.roads`: `{ id, kind ('tertiary' | 'residential' | 'service' | 'footway' | 'path' | 'steps' | 'track'), name, oneway, width, drivable, pts: [[x, y], ...], pav? (paver street), main? (primary or secondary road), rb? (roundabout ring), svc? ('parking_aisle', 'driveway', ...), park? (side with kerb parking: 1 = right of the point order, -1 = left) }`.
- `W.areas`: `{ kind, poly, name?, sport?, bb: [x0, y0, x1, y1] }` with kinds `park, playground, pitch, dog_park, pool, forest, scrub, green, farm, orchard, parking, school, retail, sports, cemetery, track, water`.
- `W.points`: `{ kind ('bus_stop' | 'crossing' | 'bench' | 'waste_basket' | 'traffic_signals' | 'gate' | 'drinking_water' | 'recycling' | 'post_box' | 'mini_roundabout' | 'block'), x, y, name? }`. Bus stops and benches were already moved from the road line to the kerb.
- `W.places`: named places from OpenStreetMap `{ k (OSM value: fuel, fast_food, cafe, pharmacy, bank, supermarket, mall, books, clothes, alcohol, butcher, restaurant, townhall, post_office, school, kindergarten, place_of_worship, community_centre, library, fire_station, viewpoint, picnic_site, park, memorial, dog_park, sports_hall, swimming_pool, ...), name, en, brand, x, y, way? }`. `ctx.place(namePart, k)` finds one.
- `W.buildings` (after the game processed them) also have `c: [x, y]` centroid, `bb`, `obb: [ox, oy, ux, uy, hl, hw]` (centre, unit long axis, half length, half width), `ground` (floor height), `lot?`.
- `W.walls`: OSM barrier lines `{ kind, pts }`. `W.trees`: `{ species, x, y, s }`; a module may push more (species names are those of `ctx.KITS.TREES`), they are drawn and collide automatically.
- `ctx.LOTS`: house yards `{ b, ox, oy, fx, fy (unit vector from the house to its street), sx, sy, fh, sh, F, B, Wd, front, door: {x, y}, style, home? }`; `ctx.inYard(x, y, margin)` returns the lot containing a point or null. `ctx.HOMEB` is the first house.
- docs/research_kochav_yair.md describes the real town: read sections 1 and 2 before placing anything.

## Queries
`H(x, y)`, `inBuilding(x, y)`, `pointInPoly(x, y, poly)`, `inYard(x, y, m)`, `roadInfo(x, y)` -> nearest drivable road within about 10 m `{ d (distance to the road EDGE, negative = on the road), qx, qy (closest point on the centre line), nx, ny (unit vector from the road to the point), ang (road direction), r (the road) }`, `roadNear(x, y)` (same idea, reaches about 45 m, `e` = distance to the edge, `dx, dy` road direction), `offRoad(x, y, margin)`, `densify(pts, step)`, `rnd()` (the game's seeded random; prefer `seeded(hash32(key))()` so adding things does not shift everything else), `clamp, lerp, angDiff`.

## Placing things
- Instanced kit pieces (anything repeated): `const p = ctx.kitPool(key, () => geometry, fallbackOrNull, rangeMetres, { shadow: true })` returns a pool (or null when the geometry function throws); `p.addAt(x, y, h, rotY, sx, sy, sz, colorOrNull)` adds an instance at game `(x, y)` and height `h` (pass `ctx.H(x, y)` for ground level) and returns its index. One pool per geometry; pools are drawn only within `range` of the player, so use small ranges for small things (60 to 150 m), 200 to 260 for fences and shelters, up to 420 for tall things. Kit geometries use `ctx.KITMAT` automatically. An instance colour multiplies the vertex colours.
- Unique kit groups (landmarks): `ctx.placeGroup(group, x, y, rotY, { dh, h, range, noObs })` puts it on the ground at `H + 0.14` by default (pass `h` to choose the height, for sloped sites use the highest ground under the footprint), adds its `userData.obstacles`, wires `userData.setNight`, and hides it beyond `range` (default 520 m). `ctx.toWorld(x, y, rotY, lx, lz)` converts a point in the group's local frame to game `[x, y]` (for doors).
- Collision: `ctx.addObs(x, y, ang, halfLength, halfWidth, height, prop)`: an oriented box; `ang` is the game angle of its length axis. Height matters: up to 0.36 m people step on it, up to about 1.35 m they vault it, up to about 2.1 m they climb it, 99 is a wall. `prop` makes it knock-down-able by a fast car: `{ kind: 'lamp' | 'sign', len: heightMetres, parts: [{ im: pool, i: instanceIndex, y: 0, ry: rotY }] }` (the piece's origin must be at its base; give every instance that belongs to the prop, for example the pole and its glow).
- Fences: `ctx.fenceLine(ax, ay, bx, by, style, gaps)` and `ctx.fencePoly(poly, style, { edge, from, to })` (a gap for an entrance on one edge). Styles are those of `ctx.KITH.FENCES` (`mesh` for pitches, schools and dog parks). Panels are skipped automatically inside buildings, on roads and inside house yards, and they collide.
- Lamp glow: `const [pool, i] = ctx.lampGlow(x, y, h)` adds the small sphere that lights up at night at a lamp head.
- Lists the game reads later:
  - `ctx.shops.push({ type: 'garage' | 'food' | 'kiosk' | 'clinic' | 'clothes' | 'gun', name, x, y, brand? })`: an enterable business; `(x, y)` is where the player stands at its door, on the outside, clear of any collision box. When this list is not empty in Kochav Yair, the game builds no generic shop buildings for the town's real businesses.
  - `ctx.labels.push([name, x, y])`: a name tag above a place and a point on the map.
  - `ctx.spots.push({ x, y, label })`: a place where residents go and stand around (playground, café terrace, dog park).
  - `ctx.night.push(k => ...)` (k from 0 day to 1 night), `ctx.tick.push((dt, playerX, playerY) => ...)` (every frame: keep it cheap), `ctx.groundPaint.push((g, X, Y, k, box, poly) => ...)`: paint on the ground texture; `g` is a 2D canvas context, `X(x)` and `Y(y)` convert game coordinates to pixels, `k` is pixels per metre (2.7 to 5.3), `box = { x0, y0, x1, y1 }` is the tile's extent (return at once when your shape is outside), `poly(points)` starts a closed path. Use it for asphalt aprons, plazas, parking lines, sports courts, flower beds.
  - `ctx.PSLOTS.push({ x, y, h, kind: 'lot', seed })`: a parking space with a parked car (heading `h`); cars become real when the player is near.
  - `ctx.done.lamps = true`, `ctx.done.stops = true`, `ctx.done.benches = true`, `ctx.done.bins = true`: tell the game that the module placed street lamps, bus shelters, OSM benches or street dumpsters, so the game's old simple ones are not built as well.

## Rules
- Nothing on a drivable road (`roadInfo(x, y).d > 0.5`, more for big things), nothing inside a building, nothing inside a house yard unless it belongs there. Every solid thing gets a collision box. Check with `window.__propReport` in the running game: `inRoad` must stay empty.
- Performance: the game runs on phones. Use pools for everything repeated, at most a few dozen unique groups in the whole town, no per-frame work except tiny `tick` functions, no new textures except what the kits create.
- Deterministic: same world, same result. Never `Math.random`.
- Hebrew texts are plain names of real public places and businesses; no real private people.

## Testing in the real game
- Build a private copy: `cd /home/user/alfei-menashe-game && python3 tools/build_site.py <your folder>` (rebuild after every change), serve it with `python3 -m http.server <your port>` from that folder, open `index.html?town=ky` (or `?town=am`).
- Playwright: `require('playwright')`, `chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })`. Wait for `window.__game` (up to 240 s), click `#go`, then move the camera: `const g = __game, P = g.player; P.x = ...; P.y = ...; P.z = g.H(P.x, P.y) + 0.14; g.hour = 12; g.cam.yaw = ...; g.cam.pitch = 0.4; g.cam.dist = 20; g.cam.free = 99999;` wait 3 to 5 s (pools and ground texture fill in), screenshot. `g.CTX` is the context, `g.W` the world, `g.hour = 22` for night. Hide the HUD with `document.querySelectorAll('.hud,#toast,#hint,#mini').forEach(e => e.style.display = 'none')`. The software renderer runs at about 4 frames per second: that is normal. Collect `pageerror` and console errors: there must be none from your module.
- A ready script to copy: /tmp/claude-0/-home-user/c3453bc2-c081-56d0-b867-1124c9fdb860/scratchpad/k2.js (change the port).
