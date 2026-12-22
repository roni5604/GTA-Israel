# GTA ישראל (GTA Israel)

A GTA-like sandbox of two real Israeli towns, Kochav Yair - Tzur Yigal (the whole town, about 9 km2) and Alfei Menashe, built from OpenStreetMap data. The town is chosen on the start screen. Browser prototype (Three.js) plus the data pipeline and plan for an Unreal Engine 5 version.

- Play: open `site/index.html` through any static server (`cd site && python -m http.server 8000`). Works on desktop and on phones (touch controls).
- Edit the game in `web/index.html`, then run `python tools/build_site.py` to rebuild `site/`.
- Rebuild the towns (terrain, streets, houses, trees, horizon): `pip install numpy scipy pillow shapely tifffile imagecodecs && cd tools && python build_town.py ky && python build_town.py am`. Sources and method: `docs/terrain.md`.
- Data for the Unreal pipeline (`data/world.json`): `pip install numpy pillow trimesh mapbox_earcut shapely && python tools/fetch_osm.py && python tools/build_world.py`
- Another town: add it to `TOWNS` in `tools/build_town.py` and in `web/index.html`, then `cd tools && python build_town.py <id>` writes `web/worlds/<id>.json`.
- Art is built in code by the kit modules in `web/js/` (vehicles, house and yard parts, trees and street furniture, landmarks). `docs/kits_interface.md` and `docs/town_modules.md` describe them. `tools/qa/` has browser test scripts.
- Engine libraries: ten open-source libraries plug into the game as modules in `web/js/` (physics: Jolt, effects: Effekseer, people's navigation: Recast, animation: ozz-animation, model compression: meshoptimizer, rendering ported from Wicked Engine, surfaces from Material Maker and Terrain3D, digging after Voxel Tools, noise and wind: FastNoise Lite). `docs/libs_interface.md` is the contract, `docs/libs/` has one note per library with its rebuild steps (`tools/ozz`, `tools/fx`, `tools/materials`, `tools/optimize_models.mjs`). Any module can be switched off in the rules screen or with `?off=phys,fx`; `?tier=low` forces the phone settings. Licences are in `THIRD_PARTY.md`.
- `PLAN.md` (Hebrew) has status and next steps. `CLAUDE.md` has agent rules.

All residents are fictional. Business and place names are real names taken from public directories and OpenStreetMap; their positions are approximate and no brand logos are used.
Map data (c) OpenStreetMap contributors, ODbL. Heights, land colours and trees: see `THIRD_PARTY.md`.
