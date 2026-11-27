# Research summary (condensed from three research agents, Nov 2026)

Caveats: the agents mostly read search-result summaries and GitHub HTML pages. Last-commit dates and several licenses were NOT verified. Check each repo's LICENSE file and commit history before use. Team sizes and reception of most similar games were not found.

## Similar projects
- COO (Toronto, browser, OSM footprints, solo dev): press coverage only, repo not confirmed. https://screenrant.com/gta-5-open-world-free-game-toronto/
- Code430 (Ottawa, Godot, OSM): https://github.com/Code430Game/Code430Game (not confirmed by the reuse agent)
- Hometown Open World (Godot 4, one US neighborhood from OSM, MIT code, ODbL data): https://github.com/trigger6980/hometown-open-world
- Helsinki Online (Steam, solo, hand-placed real city): https://www.killscreen.com/every-bench-in-helsinki-online-sits-where-it-really-is/
- Yakuza (Kamurocho): fictional name over a real layout, the usual way to reduce risk.
- WorldDrive (Steam, real map, "Mostly Negative" on 16 reviews): a real map alone is not fun, gameplay matters.
- No game set in a real Israeli yishuv was found. A Hebrew FiveM roleplay scene exists (GTA V based, not usable as an own game).
- OpenRW, OpenLiberty, San Andreas Unity depend on Rockstar assets. Do not use.

## Reusable building blocks (license as shown on GitHub, unverified)
| Item | License | Use |
|---|---|---|
| Epic Vehicle + Third Person templates | UE EULA | project base |
| OSM2World (tordanik/OSM2World) | MIT | OSM to glb |
| StreetMap plugin (MikeFricker/StreetMap, UE5 forks) | MIT | OSM parser/road graph reference |
| Cesium for Unreal | Apache-2.0 | terrain/georeference, not Google tiles in shipping |
| Megafunk/MassSample, getnamo/MassCommunitySample, Ji-Rath/MassAIExample | MIT | Mass, ZoneGraph, StateTree, SmartObject |
| Epic City Sample (Fab) | UE-only content | crowds and traffic reference |
| JunjieNian/PCG-City-Reconstruction | none stated | idea only |
| Spart12Dmi/unreal-npc-simulation- | none stated | idea only (schedule design) |
| Myxcil/MassTraffic-Test | none stated (Epic code) | study only |
| Blosm addon, shun126/DungeonGenerator | GPL | do not copy |
| CityEngine for Unreal | non-commercial | avoid |
| Google Photorealistic 3D Tiles | restrictive | reference only |

## Map data
- OSM (ODbL, attribute). HOT OSM building export exists. Overture only as a cross-check. Israeli open data (data.gov.il, Mapi) license varies per dataset: verify. Orthophotos: assume not free.
- Solo estimate (not sourced): about 1.5 to 2.5 years for a full town.

## Legal and cultural
- Israel's Protection of Privacy Law bars using a person's name, picture or voice for profit without consent. A personal, unpublished game is low risk. Before any sharing, remove identifiable people and businesses and consult an Israeli lawyer.
