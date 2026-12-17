# Vehicle module interface (web/js/vehicles.js)

A classic script (no ES modules) loaded after three.js r128 and before the game script. It defines `window.VEH`.
All designs are fictional: no real brand shapes, names or logos. Israeli feel: yellow plates with a made-up number, common road colors.

## Coordinate frame of a built vehicle
- Origin on the ground under the vehicle center. +X forward (headlights at +X), +Y up, -Z is the LEFT side (driver side, Israel drives on the right, wheel on the left), +Z is the right side.
- 1 unit = 1 meter. Wheels touch y = 0.

## VEH.TYPES
`VEH.TYPES[key] = { key, name /* Hebrew */, kind: 'car' | 'bike', L, W, H, wheelR, wheelbase, seat: {x, y, z} /* driver hip, local */, door: {x, z} /* point outside the driver door where the character stands, local */, colors: [hex...] }`
Keys (at least): `mini` (small city car), `sedan` (family sedan), `suv`, `pickup`, `van` (minibus), `truck` (small box truck), `taxi` (yellow-ish sedan with roof sign, Israeli taxi feel), `jeep` (off-road), `sport` (sport motorcycle), `scooter`.

## VEH.build(key, colorHex, lod) -> v
`lod`: 'high' (desktop), 'low' (phone). Returns:
- `v.g` THREE.Group placed by the game (position, rotation.y = heading, pitch/roll for slope).
- `v.body` Group inside g holding everything but the wheels. The game tilts it slightly for suspension (pitch/roll, a few degrees).
- `v.wheels` array of `{ spin: Object3D /* rotate .rotation.z to roll, axle along local Z */, steer: Object3D|null /* rotate .rotation.y to steer, front wheels only */, front: bool }`.
- `v.doors` array of `{ pivot: Object3D, side: -1|1, front: bool, max: radians }` hinge at the door's front edge. `pivot.rotation.y = max * t` opens it (t 0..1). Cars: at least the two front doors. Bikes: [].
- `v.steering` Object3D|null: the steering wheel (cars) or handlebar (bikes). The game rotates it about its own axis via `v.setSteer(s)`.
- `v.setSteer(s)` s in -1..1 (positive = left): turns front wheel steer pivots and the steering wheel/handlebar.
- `v.setLights(head, brake, reverse)` booleans: headlights glow (also a soft beam/cone or emissive at night), tail lights dim red when head on, bright red when brake.
- `v.far` a single merged mesh (one draw call, wheels included) shown instead of the detailed parts when the vehicle is far; `v.setFar(bool)` toggles.
- `v.dispose()` optional.

## Budgets
- High: about 3k to 6k triangles per car, about 12 draw calls max when near. Low: about 1.5k triangles, about 8 draw calls. Far mesh: under 600 triangles, 1 draw call.
- No textures required. Vertex colors and a few shared materials (MeshLambert or MeshStandard with flatShading off). Share materials and geometry between vehicles of the same key and color (cache).
- Must look good at night under the game's lighting (headlight emissive, maybe a cheap additive cone sprite).
- There are about 100 vehicles in the world (80 parked, 16 traffic, the player's).

## Visual detail wanted
Rounded, beveled bodies (ExtrudeGeometry from a side profile, bevel on), separate glass that is semi-transparent dark, wheels with tyre + rim + hub, wheel arches, bumpers, grille, mirrors, door handles, a basic interior (seats, dashboard, steering wheel) visible through the glass and when a door opens, yellow plates front and rear. Bikes: frame, tank, seat, fork, handlebar, exhaust, two wheels with spokes or rims; the scooter with floorboard and front shield.

## Fleet extension (VEH.version 2)
The first ten keys are unchanged (same look, keys and API; only `TYPES[k].seat.y` of mini, sedan, taxi, suv and pickup dropped, see headroom).
More keys, same `TYPES` fields and the same `VEH.build` result:
- cars: `hatch`, `coupe`, `wagon`, `crossover`, `minivan`, `cabrio` (open top), `luxury`, `electric`, `oldcar`, `kei`, `muscle`
- work and service (kind 'car'): `delivery`, `bus`, `minibus16`, `garbage`, `tow`, `firetruck`, `tractor`, `police`, `ambulance`, `security`, `golfcart`
- kind 'bike': `ebike`, `bicycle`, `moped`, `chopper`, `dirtbike`, `quad` (four wheels, the front two steer, `v.steering` is the handlebar)

Additions to the API (all additive):
- `v.setSiren(on, t)` on every vehicle (no-op without such lights), `t` = time in seconds (defaults to the clock). Group A flashes three times, then group B (police: red then blue; ambulance and firetruck: red left then right); amber beacons blink at 2 Hz. `v.hasSiren`, `v.siren`.
- `TYPES[k].siren`: `'rb'` (police), `'rr'` (ambulance, firetruck), `'amber'` (security, tow, garbage, tractor) or `null`.
- `TYPES[k].headroom`: roof inner surface above the head centre minus `seat.y` (closed cars, >= 0.97; `null` for open vehicles). Rule: a seated 1.8 m driver's head tops out 0.92 m above the hip point.
- `TYPES[k].open`: no closed cabin (cabrio, tractor, golfcart, bikes).
- `TYPES[k].doorSide`: side of the driver's entry door: -1 left (default), +1 right (`bus`: its only entry in `v.doors` is the front right door, `side: 1, front: true`, and `TYPES.bus.door` is the boarding point on the right), 0 = no door (`tractor`, `golfcart`, bikes: `v.doors` is empty).
- `TYPES[k].wheelCount` (2, 4 or 6 with dual rear wheels; `v.wheels` always has one entry per wheel position), `TYPES.tractor.wheelRF` (front radius; the faster spin of the small front wheels is handled inside, the game keeps using `wheelR`), `TYPES.quad.noLean` (ridden like a bike but must not lean).
- `VEH.farTint(key)`: cached BufferGeometry (position, normal, color, paint) of the far mesh with pure white body paint, for `InstancedMesh`. Use it with `VEH.material` (tints only the paint vertices by the instance colour; other parts keep their colours) and `mesh.setColorAt(i, VEH.tintColor(hex))` (linear colour).
