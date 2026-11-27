# Unreal Engine setup (runs on the gaming PC, not in the cloud sandbox)

Nothing in this folder has been run in Unreal yet. `import_world.py` is untested.

1. `powershell -ExecutionPolicy Bypass -File tools\check_hardware.ps1` and compare with the guide it prints.
2. Install Unreal Engine 5 (one fixed version) from the Epic Games Launcher, plus Visual Studio 2022 with "Game development with C++".
3. New project: Games > Third Person, C++, name `AlfeiMenashe`, location `unreal/`. Then Content Drawer > Add > Add Feature or Content Pack > Vehicle.
4. Edit > Plugins: enable "Python Editor Script Plugin" and "Interchange" glTF import (on by default in recent versions). Restart.
5. New empty level `L_Arbel` with a Sky Atmosphere, Directional Light, Sky Light, Exponential Height Fog (Window > Env. Light Mixer creates all of them).
6. Tools > Execute Python Script > `unreal/import_world.py`.
7. Press Play: you should be standing at Arbel 27. Drag the vehicle pawn from the Vehicle template into the level to drive.

Coordinates: Unreal X = east, Y = -north (the glTF importer handles this), Z = up, 1 unit = 1 cm, origin = Arbel 27.
Data tables: `data/csv/*.csv` use the same convention in cm (for PCG / DataTables in later phases).
Landscape alternative to terrain.glb: `export/heightmap_1009.png` with the scales in `export/heightmap.json`.
