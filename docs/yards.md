# Houses and gardens (`web/js/yards.js`)

Everything here is made up by rule from a seed per house. It is not mapped data: which house has a pool, its colours and its garden are invented.
Turn it off with `?off=yards`: the plain gardens come back.

| Step | What it does |
|---|---|
| `look(b)` | Plaster and roof colours. Houses within about 130 m share a family of colours; one in nine goes its own way. |
| front line (`index.html`) | The front fence moves out to the pavement where the ground in between is empty. |
| `grow(lots)` | Each plot grows back and sideways in 0.4 m steps until it meets a plot, street, path, park, building or a drop of more than 3.2 m. `WL` and `WR` are its widths left and right of the house, `B` its depth, `F` its front. |
| `garage(t)` / `putGarage` | A garage beside the house where there are 3.9 m of nearly level ground; the drive leads to its door. |
| `house(t)` | Lamps, number plate, mat, pots, cladding, shutters or window boxes. |
| `plan(t)` | Tries a pool, otherwise picks one of eleven other characters that no plot within 38 m has, then lays out its items. |
| `paint(t)` | The ground texture: lawn, gravel, terrace, planting strips, stepping stones. |

**Placing.** Every item is a rectangle in plot coordinates (`lf` toward the street, `ls` to the side). `find()` tries seeded places and refuses those that
touch another item, a building, a road or path, another plot, or ground that is too steep. The door path, the drive and the garden door are reserved first.

**Pools.** The deck lies 17 cm above the highest ground under it. The water is a flat surface just above the ground, and its shader traces the refracted view
ray into the basin (tiles, caustics, depth colour, reflection of the sky, a lamp at night), so the terrain needs no hole. `YARDS.offset(x, y)` gives the walking
height: the deck, or the pool floor about 1.15 m lower with sloping sides. Eight basin shapes share one distance function in JavaScript and GLSL (`sd`, `ySd`).

**To add an item:** one line in `KIT` (builder, width, depth, variants, collision height, view range) and a call to `item()` in a garden of `CHAR`.

**Check:** `node tools/qa/yards_check.js --town ky` and `--town am`.
