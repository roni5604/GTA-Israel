#!/bin/bash
# Re-bakes every surface texture of the game with Material Maker (RodZill4/material-maker, MIT) and packs them into web/tex/.
#
#   tools/materials/bake.sh            bake all graphs in tools/materials/*.ptex
#   tools/materials/bake.sh soil rock  bake only these
#
# Needs: Linux x86_64, Python 3 with Pillow, curl. Without a display or GPU (a server, CI) it also needs Xvfb and Mesa's
# software Vulkan driver (lavapipe):  apt-get install -y xvfb mesa-vulkan-drivers
# The Material Maker 1.8 release (about 100 MB) is downloaded once into $MM_HOME (default ~/.cache/material_maker).
# Set MM=/path/to/material_maker.x86_64 to use a copy you already have.
# Graphs are edited in Material Maker itself (open the .ptex files) or in code with graphs.py (then run it, then this).
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
MM_HOME=${MM_HOME:-$HOME/.cache/material_maker}
MM_URL=https://github.com/RodZill4/material-maker/releases/download/1.8/material_maker_1_8_linux.tar.gz
MM=${MM:-$MM_HOME/material_maker_1_8_linux/material_maker.x86_64}
SIZE=${SIZE:-512}
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"; [ -n "${XPID:-}" ] && kill $XPID 2>/dev/null' EXIT

if [ ! -x "$MM" ]; then
  echo "downloading Material Maker 1.8 into $MM_HOME"
  mkdir -p "$MM_HOME" && curl -fL "$MM_URL" -o "$MM_HOME/mm.tar.gz" && tar xzf "$MM_HOME/mm.tar.gz" -C "$MM_HOME" && rm "$MM_HOME/mm.tar.gz" || { echo "download failed"; exit 1; }
fi

# a display: the tool is a Godot application and opens a window even when it only exports
if [ -z "${DISPLAY:-}" ]; then
  command -v Xvfb >/dev/null || { echo "no DISPLAY and no Xvfb: apt-get install -y xvfb mesa-vulkan-drivers"; exit 1; }
  export DISPLAY=:93; Xvfb $DISPLAY -screen 0 1280x720x24 >/dev/null 2>&1 & XPID=$!; sleep 1.5
fi
# software Vulkan (lavapipe) unless MM_GPU=1 says a real GPU driver should be used
if [ -z "${VK_ICD_FILENAMES:-}" ] && [ -f /usr/share/vulkan/icd.d/lvp_icd.json ] && [ -z "${MM_GPU:-}" ]; then export VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.json; fi
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-$WORK/xdg}; mkdir -p "$XDG_RUNTIME_DIR"; chmod 700 "$XDG_RUNTIME_DIR"
export HOME=$WORK/home; mkdir -p "$HOME"            # keeps the tool's settings and caches out of the real home folder

if [ $# -gt 0 ]; then NAMES="$*"; else NAMES=$(cd "$HERE" && ls *.ptex | grep -v '^_' | sed 's/\.ptex$//'); fi
FILES="$HERE/_warmup.ptex"; N=0
for n in $NAMES; do FILES="$FILES $HERE/$n.ptex"; N=$((N + 1)); done

# The tool's command line export (material_maker/main_window.gd, "--export"): every .ptex is loaded and exported with the
# "Godot/Godot 4 Standard" target, which writes <name>_albedo.png, <name>_normal.png and <name>_heightmap.png.
# The first file (_warmup.ptex, no material in it) gives the render thread time to start: without it the first real graph
# sometimes renders with an invalid shader (an empty normal map). The tool does not quit by itself after exporting, so it is
# stopped once every graph has printed "Done".
echo "baking $N graphs at ${SIZE}px"
"$MM" --export -t 'Godot/Godot 4 Standard' -o "$WORK/out" --size $SIZE $FILES > "$WORK/log.txt" 2>&1 &
PID=$!
# (its output is buffered when it is not a terminal, so progress is read from the files it writes)
done_all() { for n in $NAMES; do for m in albedo normal heightmap; do [ -f "$WORK/out/${n}_$m.png" ] || return 1; done; done; }
for i in $(seq 1 600); do
  sleep 1
  done_all && break
  kill -0 $PID 2>/dev/null || break
done
sleep 3; kill $PID 2>/dev/null; wait $PID 2>/dev/null
grep -E '^(Exporting|Files succ|ERROR)' "$WORK/log.txt" | grep -v 'resources still in use' | sed 's#'"$WORK"'/##'
if grep -q 'invalid shader' "$WORK/log.txt"; then echo "WARNING: the tool reported an invalid shader: check the maps (run again if one is flat)"; fi

missing=0; for n in $NAMES; do for m in albedo normal heightmap; do [ -f "$WORK/out/${n}_$m.png" ] || { echo "missing: ${n}_$m.png"; missing=1; }; done; done
[ $missing = 1 ] && { echo "bake failed, web/tex unchanged"; exit 1; }
[ -n "${KEEP:-}" ] && { mkdir -p "$KEEP" && cp "$WORK"/out/*.png "$KEEP"/; echo "raw maps kept in $KEEP"; }
python3 "$HERE/pack.py" "$WORK/out" "$ROOT/web/tex"
