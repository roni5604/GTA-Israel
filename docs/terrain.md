# The real hills: terrain, colours, trees and horizon

Both towns stand on their real relief. `tools/build_town.py` builds everything; `tools/geo.py` reads the open data, `tools/terrain.py` makes the ground, `tools/topo_map.py` draws the maps.

Topographic maps made from the result: `docs/topo_ky.png` (Kochav Yair - Tzur Yigal) and `docs/topo_am.png` (Alfei Menashe), contour lines every 5 m, bold every 25 m, heights above sea level.

## Rebuild
```
pip install numpy scipy pillow shapely tifffile imagecodecs
cd tools && python build_town.py ky && python build_town.py am && python build_site.py
```
The first run downloads the open data into `data/cache/` (not in git, about 100 MB). Later runs take about 20 seconds a town.

## Sources
| What | Source | Licence |
|---|---|---|
| Height | Copernicus DEM GLO-30, ALOS World 3D 30 m, GEDTM30 (bare ground) | Copernicus free licence; (c) JAXA; CC BY 4.0 |
| Streets, houses, areas | OpenStreetMap (`data/ky.osm`, `data/am.osm`) | ODbL |
| Houses missing in OSM | Microsoft building footprints | ODbL |
| Tree positions | Canopy height 1.2 m (Meta, WRI) with Sentinel-2 greenness | CC BY 4.0; Copernicus Sentinel |
| Ground colours, share of red roofs | Sentinel-2, 23.10.2026 | Copernicus Sentinel |

Google 3D tiles are not used. Commercial satellite images were only looked at, to compare; nothing of them is in the game.

## How the ground is made
1. The three height models are put on the same grid. Copernicus files count a pixel from its centre, ALOS from its corner; ignoring that moves the hills by half a pixel. The check: streets are graded smoothly in reality, so the right position is the one where heights along the OSM streets are smoothest. In Alfei Menashe the RMS street grade is 7.8 % on the old SRTM data and 7.1 % on Copernicus after the shift.
2. Streets are graded as one network (sparse least squares with a largest grade per street kind), with cut and fill at the sides.
3. Every house gets a level pad, so gardens become terraces. Where a garden fence crosses a drop of more than 0.55 m the game builds a limestone retaining wall under it (`fenceRun` in `web/index.html`).

| | Alfei Menashe | Kochav Yair - Tzur Yigal |
|---|---|---|
| Size | 3285 x 2405 m | 3060 x 3070 m |
| Lowest and highest, relative to the first house | -170 .. 29 m | -36 .. 40 m |
| Street grade: median, 95 %, steepest | 4.5 %, 12.1 %, 21.0 % | 2.5 %, 8.1 %, 13.7 % |
| Buildings (added from footprints) | 1011 (25) | 2381 (25) |

## In the game
- `web/js/horizon.js`: the land round the town in two rings (4.8 km at 60 m, 18.8 km at 280 m, down to the sea), a coarse copy of the ground under the town, far houses, far trees, water tanks, the power line. `?off=horizon` switches it off.
- `web/worlds/<id>_land.jpg` colours open ground; lawns, streets and yards are painted over it.
- `rocks_packed` in the world file: limestone outcrops, more on steep dry ground.
- The map screen shows hill shading, contour lines and heights (`<id>_topo.jpg`, `W.peaks`).

## Known limits
- The height data has one value per 30 m. Ridges, wadis and street slopes are real; single terraces, steps and walls are estimated.
- Tree positions are estimated from canopy height and greenness, species are guessed. Most building heights are guessed too.
