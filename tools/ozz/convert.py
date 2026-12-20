#!/usr/bin/env python3
"""Convert the character animation library to ozz-animation runtime data and pack it into one file for the game.

  python3 tools/ozz/convert.py --gltf2ozz <path to the gltf2ozz tool> [--config tools/ozz/clips.json] [--work <folder>]
                               [--tolerance 0.001] [--distance 0.1] [--out <file>] [--no-extra]

Steps (the real ozz offline pipeline does the work, this script only drives it and packs the result):
  1. read the clip lists from the config and check them against the source glb and against CLIPSETS.q in web/index.html
  2. write a gltf2ozz configuration and run gltf2ozz: skeleton import, one runtime animation per clip
     (keyframe reduction by ozz::animation::offline::AnimationOptimizer, then AnimationBuilder's compressed runtime format)
  3. pack skeleton and animations into <output>:
       bytes 0..3  "OZPK"
       uint32      format version (1)
       uint32      length of the JSON header in bytes
       JSON        { ozz, source, settings, skeleton: {offset, size, joints}, animated: [joint names],
                     clips: [{name, duration, offset, size}] }     (offsets from the start of the file)
       padding to a multiple of 8, then the ozz archives exactly as gltf2ozz wrote them (little endian)

tools/ozz/build.sh runs this after building gltf2ozz. Only the Python standard library is needed.
"""
import argparse, json, pathlib, re, struct, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent.parent


def read_glb_json(path):
    data = path.read_bytes()
    magic, version, _ = struct.unpack_from("<4sII", data, 0)
    if magic != b"glTF" or version != 2:
        sys.exit("%s is not a binary glTF 2 file" % path)
    length, kind = struct.unpack_from("<I4s", data, 12)
    if kind != b"JSON":
        sys.exit("%s: the first chunk is not JSON" % path)
    return json.loads(data[20:20 + length].decode("utf-8"))


def game_clip_names(index_html):
    """The clip names of CLIPSETS.q in web/index.html (every string value of the object)."""
    src = index_html.read_text(encoding="utf-8")
    m = re.search(r"const CLIPSETS = \{.*?\n\s*q: \{(.*?)\}\s*\n\};", src, re.S)
    if not m:
        return None
    return sorted(set(re.findall(r"\w+:\s*'([^']+)'", m.group(1))))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--gltf2ozz", required=True, help="path to the gltf2ozz executable built from ozz-animation")
    ap.add_argument("--config", default=str(ROOT / "tools/ozz/clips.json"))
    ap.add_argument("--work", default=None, help="folder for the intermediate .ozz files (default: ozzpack_work next to the gltf2ozz executable)")
    ap.add_argument("--tolerance", type=float, default=None, help="override the optimizer tolerance in metres")
    ap.add_argument("--distance", type=float, default=None, help="override the optimizer distance in metres")
    ap.add_argument("--out", default=None, help="override the output file")
    ap.add_argument("--no-extra", action="store_true", help="pack only the clips the game uses")
    ap.add_argument("--ozz-version", default="", help="recorded in the header (tag of the ozz checkout)")
    args = ap.parse_args()

    cfg = json.loads(pathlib.Path(args.config).read_text(encoding="utf-8"))
    src = ROOT / cfg["source"]
    out = pathlib.Path(args.out).resolve() if args.out else ROOT / cfg["output"]
    tolerance = args.tolerance if args.tolerance is not None else cfg.get("tolerance", 0.001)
    distance = args.distance if args.distance is not None else cfg.get("distance", 0.1)
    names = list(cfg["clips"]) + ([] if args.no_extra else list(cfg.get("extra_clips", [])))
    if len(set(names)) != len(names):
        sys.exit("a clip is listed twice in the config")

    # ---- 1. checks against the source file and the game
    gltf = read_glb_json(src)
    nodes = gltf["nodes"]
    anims = {a.get("name", ""): a for a in gltf.get("animations", [])}
    missing = [n for n in names if n not in anims]
    if missing:
        sys.exit("not in %s: %s\navailable: %s" % (src.name, ", ".join(missing), ", ".join(sorted(anims))))
    used = game_clip_names(ROOT / "web/index.html")
    if used is None:
        print("warning: CLIPSETS.q not found in web/index.html, the clip list was not checked against the game")
    else:
        lost = [n for n in used if n not in names]
        if lost:
            sys.exit("the game uses clips that are not in the config (add them to 'clips'): " + ", ".join(lost))
        print("game clips (CLIPSETS.q): %d, all in the pack" % len(used))
    # The game's mixer writes translation, rotation and scale of every animated joint, as three.js does for these clips.
    # That is only the same thing when every clip animates the same joints on all three channels: check it.
    animated = None
    for n in names:
        per = {}
        for ch in anims[n]["channels"]:
            t = ch["target"]
            if t["path"] not in ("translation", "rotation", "scale"):
                sys.exit("clip %s animates '%s': only translation, rotation and scale are supported" % (n, t["path"]))
            per.setdefault(t["node"], set()).add(t["path"])
        partial = [nodes[i].get("name", str(i)) for i, s in per.items() if len(s) != 3]
        if partial:
            sys.exit("clip %s animates only some channels of: %s\nThe runtime mixer writes all three channels of every "
                     "animated joint; per-channel masks would have to be added to the pack and to anim_ozz.js." % (n, ", ".join(partial[:8])))
        joints = sorted(per)
        if animated is None:
            animated = joints
        elif joints != animated:
            sys.exit("clip %s animates a different set of joints than %s: per-clip joint masks are not implemented" % (n, names[0]))
    animated_names = [nodes[i]["name"] for i in animated]
    if len(set(animated_names)) != len(animated_names):
        sys.exit("two animated joints share a name: joints are mapped to the model's bones by name")

    # ---- 2. the ozz offline pipeline
    work = pathlib.Path(args.work).resolve() if args.work else pathlib.Path(args.gltf2ozz).resolve().parent / "ozzpack_work"
    work.mkdir(parents=True, exist_ok=True)
    for f in work.glob("*.ozz"):
        f.unlink()
    conf = {
        "skeleton": {"filename": "skeleton.ozz", "import": {"enable": True, "raw": False}},
        "animations": [{
            "clip": n, "filename": "clip_%03d.ozz" % i, "raw": False, "additive": False,
            "sampling_rate": cfg.get("sampling_rate", 0), "iframe_interval": cfg.get("iframe_interval", 10),
            "optimize": bool(cfg.get("optimize", True)),
            "optimization_settings": {"tolerance": tolerance, "distance": distance},
        } for i, n in enumerate(names)],
    }
    (work / "gltf2ozz_config.json").write_text(json.dumps(conf, indent=1), encoding="utf-8")
    run = subprocess.run([str(pathlib.Path(args.gltf2ozz).resolve()), "--file=" + str(src), "--config_file=gltf2ozz_config.json", "--endian=little"],
                         cwd=str(work), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    (work / "gltf2ozz.log").write_text(run.stdout, encoding="utf-8")
    if run.returncode != 0:
        sys.exit("gltf2ozz failed:\n" + run.stdout[-3000:])

    # ---- 3. pack
    f32 = lambda v: struct.unpack("<f", struct.pack("<f", v))[0]
    acc = gltf["accessors"]
    blobs = [(work / "skeleton.ozz").read_bytes()]
    clips = []
    for i, n in enumerate(names):
        p = work / ("clip_%03d.ozz" % i)
        if not p.exists():
            sys.exit("gltf2ozz wrote no animation for clip " + n)
        blobs.append(p.read_bytes())
        duration = max(acc[s["input"]]["max"][0] for s in anims[n]["samplers"])
        clips.append({"name": n, "duration": f32(duration), "size": len(blobs[-1])})
    header = {
        "format": 1, "ozz": args.ozz_version, "source": src.name,
        "settings": {"optimize": bool(cfg.get("optimize", True)), "tolerance": tolerance, "distance": distance,
                     "sampling_rate": cfg.get("sampling_rate", 0), "iframe_interval": cfg.get("iframe_interval", 10)},
        "skeleton": {"offset": 0, "size": len(blobs[0])},
        "animated": animated_names,
        "clips": clips,
    }
    # offsets depend on the header length: lay out with a fixed-width placeholder first
    def build(first):
        off = first
        header["skeleton"]["offset"] = off
        off += len(blobs[0])
        for c, b in zip(clips, blobs[1:]):
            c["offset"] = off
            off += len(b)
        return json.dumps(header, separators=(",", ":")).encode("utf-8")
    js = build(10 ** 7)                                   # widest offsets the file could have
    first = (12 + len(js) + 7) // 8 * 8
    js = build(first)
    pad = first - 12 - len(js)
    assert pad >= 0
    js += b" " * pad                                       # JSON allows trailing white space
    data = b"OZPK" + struct.pack("<II", 1, len(js)) + js + b"".join(blobs)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    total = sum(len(b) for b in blobs[1:])
    print("%s: %d clips, skeleton %d B, animations %d B, pack %d B (source %s: %d B, %.1f%%)" % (
        out, len(clips), len(blobs[0]), total, len(data), src.name, src.stat().st_size, 100.0 * len(data) / src.stat().st_size))
    game = [c for c in clips if c["name"] in cfg["clips"]]
    print("  the %d clips the game uses: %d B; the %d extra clips: %d B" % (
        len(game), sum(c["size"] for c in game), len(clips) - len(game), total - sum(c["size"] for c in game)))


if __name__ == "__main__":
    main()
