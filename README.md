# GTA ישראל (GTA Israel)

A GTA-like sandbox of two real Israeli towns, Kochav Yair - Tzur Yigal (the whole town, about 9 km2) and Alfei Menashe, built from OpenStreetMap data. The town is chosen on the start screen. Browser prototype (Three.js) plus the data pipeline and plan for an Unreal Engine 5 version.

- Play: open `site/index.html` through any static server (`cd site && python -m http.server 8000`). Works on desktop and on phones (touch controls).
- Edit the game in `web/index.html`, then run `python tools/build_site.py` to rebuild `site/`.
- Rebuild map data: `pip install numpy pillow trimesh mapbox_earcut shapely && python tools/fetch_osm.py && python tools/build_world.py && cp data/world.json web/`
- Another town: add it to `TOWNS` in `tools/build_town.py` and in `web/index.html`, then `cd tools && python build_town.py <id>` writes `web/worlds/<id>.json`.
- Art is built in code by the kit modules in `web/js/` (vehicles, house and yard parts, trees and street furniture, landmarks). `docs/kits_interface.md` and `docs/town_modules.md` describe them. `tools/qa/` has browser test scripts.
- `PLAN.md` (Hebrew) has status and next steps. `CLAUDE.md` has agent rules.

All residents are fictional. Business and place names are real names taken from public directories and OpenStreetMap; their positions are approximate and no brand logos are used.
Map data (c) OpenStreetMap contributors, ODbL.
