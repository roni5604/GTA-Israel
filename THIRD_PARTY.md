# Third-party code and data
- OpenStreetMap data (c) OpenStreetMap contributors, ODbL. Shown in the credits line of the start screen.
- Elevation: Mapzen / AWS terrain tiles (SRTM derived).
- three.js r128 (MIT), with GLTFLoader and SkeletonUtils from its examples. Loaded from CDN.
- Quaternius "Universal Animation Library" (CC0): web/models/q/ual1.glb. https://quaternius.com
- Quaternius "Universal Base Characters" (CC0): web/models/q/male.gltf, female.gltf and their .bin/.jpg files (textures downscaled to 1024 px JPEG, normal/roughness maps removed).
- Kenney "Mini Characters" (CC0): web/models/character-*.glb and Textures/colormap.png. https://kenney.nl/assets/mini-characters
The model files were fetched from public GitHub mirrors of these CC0 packs (series-ai/jam-ready-assets, ryanfitzpatrickio/threejs-playground).
- Maccabi Healthcare Services logo (web/img/maccabi.png), from Hebrew Wikipedia (file Maccabi.svg). It is a registered trademark of its owner, used here only to mark the real clinic's location. Remove it if the owner objects.
- Quaternius "Ultimate Animated Animals" (CC0): web/models/animals/horse.glb, husky.glb, shiba.glb, from the series-ai/jam-ready-assets mirror. Resampled, pruned and quantized with glTF-Transform.
- Quaternius "Lowpoly Animated Farm Animal Pack" (CC0): web/models/animals/pig.glb (tinted dark for the wild boars), from the threejsfundamentals mirror.
- Vehicles (web/js/vehicles.js): all ten vehicles (cars, minibus, truck, motorcycle, scooter) are built in code for this game. No external models, textures or code. Designs, plate numbers and the truck lettering are made up; no real car brands or models. Asset options that were checked are in docs/research_vehicles.md.
- Getting in and out of vehicles, the driving model and sounds are written for this game. The idea of separate open-door / sit / close-door states comes from Sketchbook by swift502 (MIT); no code was copied.
- Kochav Yair - Tzur Yigal world (web/worlds/ky.json): built by tools/build_town.py from OpenStreetMap data (c) OpenStreetMap contributors, ODbL, and Mapzen / AWS terrain tiles. Yards, fences, gates, driveways, parked cars, trees and street furniture are NOT in the map data: they are laid out by rule.
- Art kits written for this game, no external models, textures or code: web/js/kit_house.js (fences, gates, doors, balconies, solar heaters, yard items), web/js/kit_street.js (trees, lamps, signs, playgrounds, street furniture), web/js/landmarks.js (fuel station, restaurant, cafe, shop fronts, signs, entrance gate, pool and public places), web/js/town_places.js and web/js/town_dress.js (placement), and 28 more vehicles in web/js/vehicles.js.
- Business signs: real business NAMES written as plain text in each brand's familiar colours, with lettering drawn by the game on a canvas. No logo artwork, mascots or downloaded images are used. The names mark where the real branches are (positions from OpenStreetMap). They are trademarks of their owners; remove a sign if its owner objects.
- Photos: none are shipped. Two photos supplied by the game's owner and freely licensed photos on Wikimedia Commons were looked at as reference for the style of houses, fences and streets (see docs/research_kochav_yair.md).
