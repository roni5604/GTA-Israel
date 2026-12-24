# Browser QA scripts
Run the site locally first: `cd site && python3 -m http.server 8766`, then `node tools/qa/<script>.js`.
They use Playwright with Chromium in software rendering (swiftshader), so the game runs at about a quarter of real speed and FPS numbers are only relative.
- qa.js <crawl|carhit|lamp|bike|parkour>: scenarios of the fixes round, screenshots qa_<scenario>_*.png
- building_hit.js: drive into a building, sample speed and position
- bike_crash.js: motorbike into a wall at speed, rider thrown, game keeps running
- world.js: a moved bus stop, pedestrians inside the road, stuck traffic
- props_report.js: count of props inside a road (window.__propReport)
- perf.js d|m: draw calls, triangles and frame rate (desktop or phone emulation)
- prof.js: CPU profile of the running game
- vehicles_enter_exit.js <types>: get in, drive, turn, brake and get out of each vehicle type
- ozz_check.js [--shots dir] [--only ozz|off]: ozz animation path active (pack, wasm, ozz mixers, no ual1.glb), scenes (walk, sprint, punch, kick, crawl, car, die), and the ?off=anim fallback; PASS/FAIL lines
- ozz_compare.js [--clips all|game] [--pack file]: bone world positions of three's mixer against the ozz mixer over all clips, loops, one-shots and cross-fades
- ozz_perf.js: animation CPU time per frame, memory per character, download size and load time, ozz against three's mixer
- meshopt_check.js [url] [towns] [screenshot folder]: packed models against their sources (names, clips, bone positions while playing), both towns with the meshoptimizer geometry work off and on (triangles, draw calls, vertices, memory at three viewpoints), phone tier, and a blocked decoder
- car_climb.js [url] [screenshot folder]: on foot against cars: never inside a car (also where two cars overlap), mount the bonnet, jump to the roof, climb to the roof from the side, walk off, and climb over a 2.2 m fence; PASS/FAIL lines
- car_types.js [url] [types]: every vehicle type on an open road: the outline read from its model, dropped in the middle, jump button at the front, back and side, feet against the real surface; PASS/FAIL per type
- steps_doors.js [url] [screenshot folder]: how many placed models have low parts, walking up the steps of three fronts without sinking, and screenshots of a friend's door
- parked_ghosts.js [url]: at the home spawn and five other places, every parking slot within 40 m is a real car (or hidden under one), and the player dropped into each nearby parked car is pushed out
- houses_check.js [url] [town]: window layout of every house (no window in a door or on a corner), porches, the picture chain with ambient occlusion, shader errors
- yards_check.js [url] [--town ky|am]: gardens differ from each other and from their neighbours, pools and garages stand in sensible places, the way to every door is free, a swim
- motion_check.js [url]: running starts and stops gradually, leaning, no running on the spot at a wall, car springs, auto gas does not steer, traffic points where it drives
- people_check.js [url] [--shots dir] [--only high|low|off|lost|fallback]: the realistic people: who plays whom, five poses of every person with feet on the ground, levels of detail, clothes shop, old saves, phone path, and both fallbacks; PASS/FAIL lines
- bail_police.js [url] [bail|police|police2]: jumping out of a moving vehicle (roll, health, the car rolls on); police react only to crimes an officer or a resident saw
- start_check.js [url] [town]: room around the start position and a clear walk out to the street
- feel_check.js [url] [town]: a lost file is asked for again, a failed load can be retried, a very short tap on Space jumps, the hero is in view at the start, residents walk beside the road
- cull_check.js [url] [town] [places]: groups of trees, fences and furniture that are out of view are not drawn: none of them may have an instance in view or in the shadowed square, and the picture stays the same (cull_page.js is the part that runs in the page)
- smooth_check.js [url] [town] [seconds]: frame times standing and on a drive through the town, with the longest stops. Only on a real graphics card (GPU=1), plugged in: browsers cap themselves at 30 frames a second on a low battery. Add ?px=2 to the address to hold the resolution
- crawl_ground.js [url] [town]: crawling on flat ground, uphill and downhill: the skin of the hero, not only the bones, stays above the road (Q='&off=people' checks the base body)
