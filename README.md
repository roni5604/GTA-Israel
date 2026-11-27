# GTA Israel - Alfei Menashe, Arbel street

A GTA-like sandbox of a real Israeli town, built from OpenStreetMap data. Browser prototype (Three.js) plus the data pipeline and plan for an Unreal Engine 5 version.

- Play: open `site/index.html` through any static server (`cd site && python -m http.server 8000`). Works on desktop and on phones (touch controls).
- Edit the game in `web/index.html`, then run `python tools/build_site.py` to rebuild `site/`.
- Rebuild map data: `pip install numpy pillow trimesh mapbox_earcut shapely && python tools/fetch_osm.py && python tools/build_world.py && cp data/world.json web/`
- `PLAN.md` (Hebrew) has status and next steps. `CLAUDE.md` has agent rules.

All residents are fictional. Business and place names are real names taken from public directories and OpenStreetMap; their positions are approximate and no brand logos are used.
Map data (c) OpenStreetMap contributors, ODbL.
