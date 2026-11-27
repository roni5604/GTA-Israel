# Data quality report - Arbel slice

- Area: 1688 x 1088 m, origin (0,0) = Arbel 27 (32.17142, 35.01563), ground 259 m above sea level.
- Terrain: relief -149.9 .. 23.4 m relative to origin. Source is SRTM (~30 m), smoothed. Good for hills, NOT for retaining walls / terraces / exact kerbs.
- Buildings: 611. Height known from OSM: 5. **Height guessed: 606** (1-2 floors by rule). Roof type is guessed for all.
- Roads: 193 ways, 125 drivable, 18.37 km drivable.
- Arbel street length in data: 2501 m.
- Named streets: ארבל (2501 m), ערבה (1337 m), גלבוע (1022 m), גולן (773 m), שגיא (627 m), ליבנה (619 m), כרכום (524 m), חוחית (504 m), סנונית (443 m), גלעד (435 m), סלעית (406 m), אדיר (394 m), בניה (383 m), אודם (361 m), עצמון (329 m), דרור (293 m), רביד (280 m), לוטם (277 m), חרוב (275 m), כרמל (267 m), גרניט (235 m), מנור (234 m), שלדג (213 m), צופית (194 m), ירדן (192 m), חרמון (184 m), הזית (182 m), מירון (177 m), כלנית (151 m), צבעוני (126 m), טופז (125 m), חבצלת (117 m), הרדוף (111 m), נרקיס (99 m), כנען (93 m), שורק (89 m), רקפת (79 m), אירוס (75 m), העמק (62 m).
- Areas: 53 (parks, playgrounds, pitches, parking). Points from OSM: 38 (bus stops, crossings, benches).
- Trees: 4654 **procedurally scattered** (OSM has no individual trees here). Positions are not real.
- House numbers in OSM: 3 nodes only, so addresses cannot be placed automatically.

## Gaps to fix by hand (in order of impact)
1. Building heights and roof shapes (walk the street / photos, then tag in OSM or override in data/overrides.json).
2. Fences, walls, gates, driveways, garden layout: not in OSM at all.
3. Sidewalk geometry is synthesized as a constant-width strip along residential and tertiary roads.
4. Fine terrain (terraces, retaining walls) needs a better DEM or manual sculpting in the Unreal landscape.