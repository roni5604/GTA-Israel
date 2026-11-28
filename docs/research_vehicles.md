# Research: free vehicle models and vehicle code (three.js r128, glTF)

Date: 2026-11-28. Method: web/API research plus inspection of the actual .glb/.dae files in a scratch folder outside the game (node names, triangle counts, materials parsed from the glTF JSON / COLLADA XML). Nothing was downloaded into the game folder.

Legend: Wheels/Doors = separate nodes in the file. "Verified" = license read on the LICENSE/License.txt/COPYING file or the official listing page.

## 1. Car models

| # | Name / author | URL | License (check) | Formats | Tris / size | Wheels | Doors | Interior | Real brand look? |
|---|---|---|---|---|---|---|---|---|---|
| A | **Cartoon Vehicles Pack 1** / Divinux (2016), 8 cars + variants: sedan, hatchback, estate, cabrio, sportster, pickup, transporter (van, 2 versions), truck | https://opengameart.org/content/cartoon-vehicles-pack-1 | CC0, verified (OGA page + `COPYING.txt` in zip is CC0 1.0) | FBX, DAE (Collada, v1.1). No glTF | 2.5k-3.9k tris per car; zip 4.3 MB, DAE ~260-360 KB each | Yes (`WheelFL/FR/RL/RR`) | **Yes**, per door with hinge-placed pivot (`DoorFL/FR/RL/RR` + handle + glass on sedan/estate/transporter; `DoorL/R` on 2-door), also `Hood`, `Trunk` | **Yes** (seats, dash, steering wheel, pedals, gear lever, mirror) | No. Chunky cartoon shapes, no logos (preview checked). Cabrio/sportster have a rigged soft-top (skinned) |
| B | **Kenney Car Kit 3.1** (20+ vehicles: sedan, sedan-sports, hatchback-sports, suv, suv-luxury, van, taxi, police, ambulance, delivery, garbage-truck, firetruck, truck, tractor, race, race-future, karts...) | https://kenney.nl/assets/car-kit (403 to scripts) / https://kenney-assets.itch.io/car-kit | CC0, verified (itch page + `License.txt` "Car Kit (3.1) ... CC0") | glTF/GLB, FBX, OBJ | 1.9k-3.1k tris, 175-275 KB/glb, 1 shared colormap texture | Yes (`wheel-front-left` ...) | Only ambulance (rear `door-left/right`) and delivery (`door`); cars: **no** | No (opaque windows) | No, generic toy style |
| C | **Quaternius Cars Pack (Nov 2018)**: NormalCar1/2, SUV, Cop, Taxi, SportsCar, SportsCar2 | https://quaternius.com/packs/cars.html , https://quaternius.itch.io/lowpoly-cars | CC0, verified on both pages + `License.txt` | FBX, OBJ, Blend (glb only via Poly Pizza, obj2gltf) | 3.0k-3.3k tris, 160-180 KB/glb | Partly: `BackWheels` (one node for both), `FrontLeftWheel`, `FrontRightWheel`; pivots at origin (re-center needed) | No | No (opaque windows) | No, generic. SportsCar loosely supercar-like but no brand |
| D | **Sketchbook car** / swift502 | https://github.com/swift502/Sketchbook (`build/assets/car.glb`) | MIT, verified (LICENSE). Asset covered by repo MIT (no separate asset license; credit + keep notice) | GLB | 12.8k tris, 605 KB | Yes, with `extras` (steering/drive) | **Yes**, `door_1..4` + `seat_1..4` + `entrance_1..4` markers + `Steering wheel` | Yes (seats) | Generic sedan as far as node data shows; not visually checked. Too heavy for our 3-6k budget |
| E | three.js Ferrari 458 (`examples/models/gltf/ferrari.glb`) | https://github.com/mrdoob/three.js/tree/r128/examples/models/gltf | Credited to vicent091036 on Sketchfab; the Sketchfab page is now **disabled**, license unverifiable | GLB (Draco) | 1.6 MB | Yes | No | Yes | **UNUSABLE: real brand (Ferrari)** |
| F | Sketchfab cars (CC-BY) | API search `downloadable=true` | No CC0 low-poly car with doors+interior found; all hits CC-BY, many replicate real brands | - | - | - | - | - | Not worth it given A |

## 2. Motorcycle / scooter models

| # | Name / author | URL | License (check) | Formats | Tris / size | Wheels | Brand look? |
|---|---|---|---|---|---|---|---|
| M1 | **Kenney `vehicle-motorcycle`** (Starter Kit Racing) | https://github.com/KenneyNL/Starter-Kit-Racing (`models/vehicle-motorcycle.glb`) | Assets CC0, code MIT, verified in README "License" section (no LICENSE file) | GLB | 960 tris, 94 KB | Yes: `wheel-front`, `wheel-back`, `fork` (steer), `body` | No, toy style. Racing bike, not a scooter |
| M2 | "Scooter Motorcycle" / norberto3d | https://sketchfab.com/3d-models/53474287ff1045e49f82819f50b8736f | CC-BY (Sketchfab API label) | Sketchfab glTF download (login needed) | 3.1k faces, 1 animation | Unknown | Generic per description |
| M3 | "Summer Scooter" / steryo | https://sketchfab.com/3d-models/19a62f2cd913458d96fd0d61c92abc2b | CC-BY (API label) | as above | 3.4k faces | Unknown | Tagged "vespa": Vespa-like silhouette, **flag** |
| M4 | "Old Scooter" / ribitis | https://sketchfab.com/3d-models/5e9b5072b2224ba982366490ad5f31d9 | CC-BY | as above | 1.8k faces | Unknown | **UNUSABLE: replica of Piaggio Vespa Primavera** |
| M5 | Low-poly scooter / styloo (itch) | https://styloo.itch.io/scooter | CC0 per listing (not verified in file) | FBX (+Godot/Unity) | unknown | unknown | Retro scooter, check visually |
| - | Many more Sketchfab scooters (Vespa, Xiaomi, OLA, Piaggio, Tier...) | - | CC-BY | - | mostly 10k-2M faces | - | Real brands: unusable |

No Quaternius or Kenney scooter exists (Kenney Car Kit has no two-wheelers). Poly Pizza (poly.pizza) returns 403 to scripts; could not browse it.

## 3. Raw GitHub mirrors (tested HTTP 200, GLB magic checked)

| Asset | Raw URL base | Notes |
|---|---|---|
| Kenney Car Kit 3.1 | `https://raw.githubusercontent.com/Arslan12216775/kenney_car-kit/master/Models/GLB%20format/<name>.glb` | Includes `License.txt` (CC0). Names: sedan, sedan-sports, hatchback-sports, suv, suv-luxury, van, taxi, police, ambulance, delivery, delivery-flat, garbage-truck, firetruck, truck, truck-flat, tractor, tractor-police, race, race-future, kart-* |
| Kenney Car Kit (older v1, camelCase nodes, ambulance/delivery doors) | `https://raw.githubusercontent.com/kidscancode/3d_car_sphere/master/assets/kenney_car_kit/<name>.glb` | taxi, police, suv, van, ambulance, sedan, truck, delivery, firetruck, race, tractor |
| Kenney motorcycle | `https://raw.githubusercontent.com/KenneyNL/Starter-Kit-Racing/main/models/vehicle-motorcycle.glb` | Official Kenney repo; also `vehicle-truck-{green,purple,red,yellow}.glb` |
| Quaternius Cars (glb) | `https://raw.githubusercontent.com/Code430Game/Code430Game/main/art/quaternius/cars/<Name>.glb` | NormalCar1, NormalCar2, SUV, Cop, Taxi, SportsCar, SportsCar2 + `License.txt`, `SOURCE.md` with sha256 |
| Sketchbook car | `https://raw.githubusercontent.com/swift502/Sketchbook/master/build/assets/car.glb` | MIT repo |
| Cartoon Vehicles Pack 1 | No GitHub mirror found. Direct OGA download works with a browser User-Agent: `https://opengameart.org/sites/default/files/CartoonVehiclesPack1.1.zip` | Need DAE/FBX -> GLB conversion |

## 4. Code (vehicle physics, car entry)

| Name | URL | License (check) | What it gives | r128 fit |
|---|---|---|---|---|
| **cannon-es RaycastVehicle** | https://github.com/pmndrs/cannon-es | MIT, verified (LICENSE) | Raycast suspension, steering, engine/brake, wheel transforms | Engine-agnostic, works with r128 (needs bundling or UMD build) |
| cannon.js (original) | https://github.com/schteppe/cannon.js | MIT, verified | Same RaycastVehicle, UMD build available, unmaintained | Easy classic-script include |
| **Sketchbook** (swift502) | https://github.com/swift502/Sketchbook | MIT, verified | Car/heli/plane on cannon.js; character states `OpenVehicleDoor`, `EnteringVehicle`, `ExitingVehicle`, `CloseVehicleDoor`, `VehicleDoor` (spring-driven door angle), seat/entry-point markers via glTF `extras` | Built on three 0.113 (TypeScript); port the ideas/state machine. Best reference for door-open + enter animation |
| Rapier `DynamicRayCastVehicleController` | https://github.com/dimforge/rapier.js | Apache-2.0, verified | Modern WASM raycast vehicle | WASM + ES module; heavier integration |
| Bruno Simon folio-2019 | https://github.com/brunosimon/folio-2019 | MIT, verified (license.md) | Arcade car on cannon.js with tuned feel | Idea/reference |
| three.js `webgl_materials_car` | https://github.com/mrdoob/three.js/blob/r128/examples/webgl_materials_car.html | Code MIT; model Ferrari (unusable) | Car paint/glass material setup only | Material ideas only |
| ammo.js btRaycastVehicle (three.js physics_ammo examples) | https://github.com/kripken/ammo.js | zlib (Bullet) - **not in our MIT/Apache/BSD list**, avoid unless allowed | - | - |

Excluded: GTA-derived models, GPL repos, no-license repos (ideas only), all real-brand replicas (Ferrari, Vespa/Piaggio, Xiaomi, OLA, Tier, etc.).

## 5. Recommendation

**Does a CC0, low-poly, non-brand pack with separate doors + wheels + interior exist? Yes: Divinux "Cartoon Vehicles Pack 1" (OpenGameArt, CC0, verified).** 8 cars (sedan, hatchback, estate, cabrio, sportster, pickup, van, box truck), 2.5k-3.9k tris, per-door nodes with hinge pivots, hood/trunk, wheels, steering wheel, seats, dash. It fits our 3-6k high-LOD budget.
Caveats: (1) no glTF; DAE/FBX only (Y-up, centimeters), needs an offline conversion step (Blender 4.x Collada import -> glTF export, or assimp; Blender 5 dropped Collada) or load DAE with r128 `ColladaLoader` (not recommended at runtime); (2) cartoon style (cel look in preview) may clash with a realistic town; (3) UV/texture based, our interface wants vertex colors/shared materials, so we would re-material it; (4) no taxi roof sign, jeep or minibus variants, no motorcycles; (5) cabrio/sportster roofs are skinned meshes; (6) must be remapped to our frame (+X forward, meter units) and `v.far` merged mesh built in code anyway.

Suggested plan:
1. Keep the **procedural build** as the primary route (it already matches `docs/vehicles_interface.md`: fictional, vertex colors, exact door/wheel/steer pivots, Israeli plates, LOD and far mesh, no conversion pipeline). Use Divinux pack only as a visual/proportion reference, or adopt it later if the procedural look is weak (then convert offline, credit optional).
2. Two-wheelers: procedural too. Kenney `vehicle-motorcycle.glb` (CC0, 960 tris, separate wheels + fork) is a good fallback/reference for proportions; no clean CC0 scooter found (Sketchfab ones are CC-BY and many are Vespa/brand replicas).
3. Quick fallback for parked/traffic cars if needed: Kenney Car Kit 3.1 GLBs (CC0, separate wheels, ~2k tris, raw GitHub mirror above) - no doors/interior, so not for the player car.
4. Code: if real physics is wanted, cannon-es/cannon.js RaycastVehicle (MIT). For door-open + enter/exit, port the **idea** of Sketchbook's state sequence (walk to entry point -> open door with spring -> sit -> close door) and its glTF `extras` markers (seat, entrance, door_object); if any code is copied, keep the MIT notice in THIRD_PARTY.md.
5. Do not use the three.js Ferrari or any brand-replica model.
