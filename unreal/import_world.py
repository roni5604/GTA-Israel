"""Unreal Editor Python: import the Arbel slice into the open level.

NOT TESTED: written without access to Unreal Engine. Expect to fix small API differences per engine version.
How to run (UE 5.3+): enable the "Python Editor Script Plugin", then
  Tools > Execute Python Script...  and pick this file.
It imports export/terrain.glb, buildings.glb, roads.glb (glTF, metres, Y-up; the importer converts to cm, Z-up),
turns on per-triangle collision so the Third Person character and Chaos vehicles can use the meshes,
places them at the world origin (= Arbel 27) and adds a PlayerStart there.
"""
import os
import unreal

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXPORT = os.path.join(ROOT, "export")
DEST = "/Game/World/Arbel"


def import_glb(name):
    task = unreal.AssetImportTask()
    task.filename = os.path.join(EXPORT, name + ".glb")
    task.destination_path = DEST + "/" + name
    task.automated = True
    task.replace_existing = True
    task.save = True
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])
    meshes = []
    for path in unreal.EditorAssetLibrary.list_assets(task.destination_path, recursive=True):
        asset = unreal.EditorAssetLibrary.load_asset(path)
        if isinstance(asset, unreal.StaticMesh):
            meshes.append(asset)
    return meshes


def use_complex_collision(mesh):
    body = mesh.get_editor_property("body_setup")
    body.set_editor_property("collision_trace_flag", unreal.CollisionTraceFlag.CTF_USE_COMPLEX_AS_SIMPLE)
    unreal.EditorAssetLibrary.save_loaded_asset(mesh)


def main():
    actors = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    for name in ("terrain", "roads", "buildings"):
        for mesh in import_glb(name):
            use_complex_collision(mesh)
            actor = actors.spawn_actor_from_object(mesh, unreal.Vector(0, 0, 0))
            actor.set_actor_label("Arbel_%s_%s" % (name, mesh.get_name()))
            actor.set_folder_path("World/Arbel")
    start = actors.spawn_actor_from_class(unreal.PlayerStart, unreal.Vector(0, 0, 300))
    start.set_actor_label("PlayerStart_Arbel27")
    unreal.log("Arbel slice imported. Check scale: the street should be ~6 m wide (600 units).")


main()
