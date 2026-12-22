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
| Street grade: median, 95 %, steepest | 4.5 %, 12.5 %, 22.0 % | 2.5 %, 8.1 %, 16.8 % |
| Buildings (added from footprints) | 1011 (25) | 2381 (25) |

## In the game
- `web/js/horizon.js`: the land round the town in two rings (4.8 km at 60 m, 18.8 km at 280 m, down to the sea), a coarse copy of the ground under the town, far houses, far trees, water tanks, the power line. `?off=horizon` switches it off.
- `web/worlds/<id>_land.jpg` colours open ground; lawns, streets and yards are painted over it.
- `rocks_packed` in the world file: limestone outcrops, more on steep dry ground.
- The map screen shows hill shading, contour lines and heights (`<id>_topo.jpg`, `W.peaks`).

## Streets, paths, fence (`tools/streets.py`, `web/js/streets.js`)
- `smooth()` runs before the ground is graded. Mapped roundabouts are fitted with a circle, bends get arcs, shared junction points stay shared. Lanes of petrol stations stay as mapped.
- `build()` joins all roadways to one area, rounds the kerb corners at junctions, and takes pavements, traffic islands, paths, car parks and markings from it. Every area is cut along the triangles of the ground, so it lies exactly on it. The result is `web/worlds/<id>_streets.bin` (cm, difference coded, deflated).
- The roadway is 3 cm above the ground and the pavement 14 cm: a real kerb of 11 cm. In the game the height of whatever stands, walks or drives is `F0(x, y)` = `H(x, y)` + `STREETS.offset(x, y)`.
- Kerb colours follow the Israeli rules but are placed by us: red and white near junctions and crossings, red and yellow at bus stops, blue and white near shops and car parks, black and white on roundabouts.
- Not in the map data, so estimated: pavement width (1.9 m on both sides), markings, kerb colours, what is planted on a roundabout.
- **Fence and patrol road.** The separation barrier is mapped in OpenStreetMap and stands on its real line. The town's own fence and the patrol road inside it are not mapped: `perimeter()` draws them round the outermost houses and streets, and uses mapped tracks where they exist. They show the idea, not the surveyed line.

## Plants (`web/js/flora.js`, `web/js/meadow.js`)
- Trees are built in the browser: trunk, bent branches, and a crown of leaf cards whose pictures are drawn on a canvas. No downloaded models or photos. Where a tree stands and how tall it is comes from the canopy height map; the species is chosen by the kind of place.
- Dry grass, thistles and lawn tufts exist only near the player and are made from the position, so nothing is stored.

- `tools/planting.py` decides where shrubs grow. Wild ones stand where the satellite shows green, in clumps: mastic and rockrose on north slopes and under the pines, thorny burnet on dry south slopes, broom, reeds in the wadi beds. Planted ones: oleander along the main roads, rosemary and lantana beside park paths, clipped pittosporum round car parks, beds under the walls of public buildings. Beds in house gardens are planted in `web/index.html`, away from doors, gates and drives. The species are a guess by place, not a survey.
- `FLORA.hedge` and `FLORA.drape` are the leaves of garden hedges and of bougainvillea on walls.

## Electricity (`tools/planting.py`, `web/js/power.js`)
- OpenStreetMap knows 17 poles, west and north of Kochav Yair, and the 161 kV line south of Alfei Menashe: both stand where they are mapped.
- The concrete poles along the main roads, their transformers and the cabinets on the pavements are an estimate. In reality most cables inside the towns are probably underground, so there are no poles between the houses. Trees within 4 m of a wire are left out.

## Neighbours
- Beyond the detailed ground, `<id>_far.json` holds up to 16,000 real building outlines (Microsoft, ODbL) and up to 26,000 tall trees (canopy height map) within about 4.6 km. Number of floors and the walls are guesses.

## Known limits
- The height data has one value per 30 m. Ridges, wadis and street slopes are real; single terraces, steps and walls are estimated.
- Tree positions are estimated from canopy height and greenness, species are guessed. Most building heights are guessed too.
