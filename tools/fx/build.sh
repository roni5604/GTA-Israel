#!/usr/bin/env bash
# Build the game's particle effects: tools/fx/proj/*.efkproj  ->  web/fx/*.efk (+ web/fx/Texture/*.png)
#
#   tools/fx/build.sh            generate the textures and the projects from the Python descriptions, then compile everything
#   tools/fx/build.sh --keep     compile the projects that are in tools/fx/proj as they are (after editing one in the Effekseer editor)
#
# The compiler is the official Effekseer editor run without its window (-cui). On Linux it is downloaded once (98 MB) into
# $EFK_CACHE (default ~/.cache/effekseer-tool) and needs the OpenGL libraries it links to: apt-get install libopengl0 libglu1-mesa
# Set EFK_TOOL to the folder that holds the Effekseer executable to use another copy (on Windows: Effekseer.exe -cui works the same way).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "$here/../.." && pwd)"
proj="$here/proj"; out="$root/web/fx"
ver=1.80.8; tag=1808; zip="Effekseer${ver}Linux.zip"
sha=4bab586ed5664a1b02fc5bba7309050d7e6453067444fd3dacc4a9157e3de190
cache="${EFK_CACHE:-$HOME/.cache/effekseer-tool}"
tool="${EFK_TOOL:-$cache/Effekseer${ver}Linux/Tool/bin}"

if [ ! -x "$tool/Effekseer" ]; then
  echo "downloading the Effekseer editor $ver (used only as a compiler) ..."
  mkdir -p "$cache"
  curl -fsSL -o "$cache/$zip" "https://github.com/effekseer/Effekseer/releases/download/$tag/$zip"
  echo "$sha  $cache/$zip" | sha256sum --check --quiet
  (cd "$cache" && unzip -q -o "$zip")
  chmod +x "$cache/Effekseer${ver}Linux/Tool/Effekseer" "$tool/Effekseer"
fi
if command -v ldd >/dev/null && ldd "$tool/libViewer.so" 2>/dev/null | grep -q "not found"; then
  echo "the Effekseer editor needs these libraries:"; ldd "$tool/libViewer.so" | grep "not found"
  echo "install them with: apt-get install -y libopengl0 libglu1-mesa"; exit 1
fi

if [ "${1:-}" != "--keep" ]; then
  python3 "$here/make_textures.py" "$proj/Texture"
  (cd "$here" && python3 make_effects.py "$proj")
fi

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir -p "$out/Texture"
rm -f "$out"/*.efk
n=0; fail=0
for src in "$proj"/*.efkproj "$proj"/*.efkefc; do
  [ -e "$src" ] || continue
  name="$(basename "${src%.*}")"
  # export next to the project, so that the texture paths inside the effect stay relative (Texture/x.png), then move it
  # (the copy saved with -o is only for the check below; it has to be in the same folder, or the paths change)
  chk="$proj/.check_$name.efkefc"
  (cd "$tool" && ./Effekseer -cui -in "$src" -o "$chk" -e "$proj/$name.efk") >"$tmp/log" 2>&1 || true
  if [ ! -s "$proj/$name.efk" ]; then echo "FAILED  $name"; sed 's/^/    /' "$tmp/log" | head -20; rm -f "$chk"; fail=1; continue; fi
  mv "$proj/$name.efk" "$out/$name.efk"
  case "$src" in *.efkproj)
    if ! python3 "$here/efkefc.py" check "$src" "$chk"; then echo "CHECK FAILED  $name: the editor did not keep the values above"; fail=1; fi;;
  esac
  rm -f "$chk"
  n=$((n + 1))
done
# only the textures the effects use are shipped
python3 - "$out" "$proj" <<'PY'
import pathlib, re, shutil, sys
out, proj = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
used = set()
for f in out.glob('*.efk'):
    # paths are stored as UTF-16 text inside the effect
    used.update(m.decode('utf-16-le') for m in re.findall(rb'(?:[\x20-\x7e]\x00)+', f.read_bytes()) if m.decode('utf-16-le').lower().endswith(('.png', '.jpg')))
for old in (out / 'Texture').glob('*'):
    old.unlink()
size = 0
for u in sorted(used):
    src = proj / u
    if not src.exists(): print('MISSING TEXTURE', u); sys.exit(1)
    (out / u).parent.mkdir(parents=True, exist_ok=True); shutil.copy(src, out / u); size += src.stat().st_size
print('%d textures (%d KB), %d effect files (%d KB) -> %s' % (len(used), size // 1024, len(list(out.glob('*.efk'))), sum(f.stat().st_size for f in out.glob('*.efk')) // 1024, out))
PY
[ "$fail" = 0 ] || { echo "build finished with errors"; exit 1; }
echo "built $n effects"
