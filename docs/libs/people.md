# Realistic people (js/people.js, tools/people/)

**What ships:** `web/models/people/`: `people.bin` (geometry of everybody, three levels of detail, meshopt-compressed) and per person `<name>.webp` (colour), `<name>_n.webp` (relief, half size), `<name>_s.webp` (small colour for phones).

**Who:** the hero (`hero`, `hero_suit`, `heroine`), 28 residents (`m01`..`m16`, `f01`..`f12`), police (`cop1`..`cop3`), the seven friends (`fr1`..`fr7`). They are listed in `tools/people/people.py`: body sliders, skin, clothes, hair style, beard, extras, colours and tags (`res`, `old`, `fit`, `clerk`, `police`, `friend`).

**In the game:** `CAST` in `web/index.html` decides who plays whom: `makeHuman({ who: 'm05' })` asks for one person, otherwise police, clerks, tough people and residents are drawn from their group, everybody once before anybody comes twice. Clothes marked with a tint slot (1 top, 2 bottom, 3 hair, 4 skin) take other colours at run time (`PEOPLE.material(M, { top, bottom, hair, skin })`).

**Skeleton:** bone names and rest rotations of the Universal Animation Library, but every person's own bone lengths. The clips only turn bones; the pelvis is moved, scaled to the leg length (`model.rt`, used by `anim_ozz.js` and by `PEOPLE.setClips` for three's own mixer). The mesh is called `BODY`, so ragdolls (`phys.js`) work as before.

**Cost:** one figure is one draw call. Levels change at 8 and 22 m (phones 3 and 14 m). Pictures are fetched when a person first comes within 70 m, and the rest quietly after the start.

**Fallback:** `?off=people`, or a missing file: the Quaternius base bodies; if those fail, the Kenney figures.

**Build again:** `MH_DIR=/some/folder bash tools/people/fetch.sh` (about 1.2 GB, CC0 only), `pip install numpy scipy pillow`, `cd tools && npm ci`, then `MH_DIR=... sh tools/people/make.sh /tmp/people [names]`. All of it takes about four minutes on four cores and needs about 8 GB of memory.

**The hero:** `hero_morph.json` holds face slider values fitted to the owner's photos. The photos are not in the repository and must never be added: the site and the repository are public.

**Check:** `node tools/qa/people_check.js`.
