# Alfei Menashe Game - instructions for the building agent
Read PLAN.md first, work phase by phase, never skip an acceptance test, commit after each phase.
- User communicates in Hebrew; code/comments in English. Reply to the user in Hebrew.
- Personal single-player hobby game, UE5 realistic, GTA-like sandbox: no missions, everything allowed.
- Real place names are used, including real public places and businesses as plain-text signs (user's decision, private game). Do not copy brand logos or artwork. All characters/residents are fictional. No real people. One exception, at the owner's own request (December 2026): the hero looks like the owner. Only slider values are stored (tools/people/hero_morph.json); never commit the owner's photos or anything cut from them. Residents, police and friends stay fictional, adults only.
- Licenses: copy only MIT/Apache/BSD code (keep notices in THIRD_PARTY.md). If a repo has no license, copy the idea, never the code. No GPL code in the game. OSM data is ODbL: show "(c) OpenStreetMap contributors" in the credits screen.
- Do not use Google Photorealistic 3D Tiles in the shipped game (reference only).
- If a step needs the user's PC/GPU/UE editor and you cannot do it, say exactly what to run and wait.
