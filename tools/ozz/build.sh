#!/usr/bin/env bash
# Rebuild everything of the ozz-animation integration from a clean machine (Linux, bash, git, cmake, a C++ compiler,
# python3; Emscripten is fetched by this script). Run from anywhere:
#
#   tools/ozz/build.sh            all steps: fetch, native tools, convert, wasm
#   tools/ozz/build.sh convert    only rebuild web/models/q/ual1.ozzpack (after editing tools/ozz/clips.json)
#   tools/ozz/build.sh wasm       only rebuild web/lib/ozz/ozz_rt.js + ozz_rt.wasm (after editing ozz_glue.cc)
#   tools/ozz/build.sh fetch|native|emsdk
#
# Outputs (committed): web/models/q/ual1.ozzpack, web/lib/ozz/{ozz_rt.js,ozz_rt.wasm,LICENSE,VERSION}.
# Intermediate files go to $OZZ_WORK (default /tmp/ozz-build). Set OZZ_SIMD=1 to also build the WebAssembly SIMD
# variant into $OZZ_WORK/out (not shipped, see docs/libs/ozz.md for why).
set -euo pipefail

OZZ_TAG=0.17.0                       # ozz-animation release; the pack and the runtime must come from the same release
EMSDK_VERSION=3.1.74                 # Emscripten release used for web/lib/ozz
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
WORK="${OZZ_WORK:-/tmp/ozz-build}"
SRC="$WORK/ozz-src"
JOBS="$(nproc 2>/dev/null || echo 4)"
GEN=(); command -v ninja >/dev/null && GEN=(-G Ninja)

# ozz 0.17.0 needs CMake 3.30 or newer: when the system one is older, use the one from PyPI in a venv under $WORK
cmake_ok() { local v; v="$("$1" --version 2>/dev/null | head -1 | grep -oE '[0-9]+\.[0-9]+' | head -1)"; [ -n "$v" ] && [ "$(printf '%s\n3.30\n' "$v" | sort -V | head -1)" = 3.30 ]; }
if ! cmake_ok "$(command -v cmake || echo cmake)"; then
  if [ ! -x "$WORK/venv/bin/cmake" ]; then mkdir -p "$WORK"; python3 -m venv "$WORK/venv"; "$WORK/venv/bin/pip" install -q 'cmake>=3.30'; fi
  export PATH="$WORK/venv/bin:$PATH"
fi
OFF="-Dozz_build_fbx=OFF -Dozz_build_samples=OFF -Dozz_build_howtos=OFF -Dozz_build_tests=OFF -Dozz_build_postfix=OFF"

step_fetch() {
  mkdir -p "$WORK"
  if [ ! -d "$SRC/.git" ]; then
    git clone --depth 1 --branch "$OZZ_TAG" https://github.com/guillaumeblanc/ozz-animation.git "$SRC"
  fi
  git -C "$SRC" fetch --depth 1 origin "refs/tags/$OZZ_TAG:refs/tags/$OZZ_TAG" 2>/dev/null || true
  git -C "$SRC" -c advice.detachedHead=false checkout -q "$OZZ_TAG"
  git -C "$SRC" submodule update --init --depth 1 2>/dev/null || true      # extern/ (tinygltf, jsoncpp) ships in the tree at this tag
}

# native build of the offline tools: gltf2ozz (glTF importer + AnimationOptimizer + AnimationBuilder)
step_native() {
  cmake -S "$SRC" -B "$WORK/build-native" "${GEN[@]}" -DCMAKE_BUILD_TYPE=Release -Dozz_build_tools=ON -Dozz_build_gltf=ON $OFF
  cmake --build "$WORK/build-native" --target gltf2ozz -j "$JOBS"
}

step_convert() {
  local tool="$WORK/build-native/src/animation/offline/gltf/gltf2ozz"
  [ -x "$tool" ] || step_native
  python3 "$HERE/convert.py" --gltf2ozz "$tool" --work "$WORK/conv" --ozz-version "$OZZ_TAG"
}

step_emsdk() {
  if [ ! -d "$WORK/emsdk" ]; then git clone --depth 1 https://github.com/emscripten-core/emsdk.git "$WORK/emsdk"; fi
  "$WORK/emsdk/emsdk" install "$EMSDK_VERSION"
  "$WORK/emsdk/emsdk" activate "$EMSDK_VERSION"
}

# one WebAssembly build of the runtime: $1 = scalar|simd
build_wasm() {
  local kind="$1" dir="$WORK/build-wasm-$1" cxx="" ref=ON
  if [ "$kind" = simd ]; then cxx="-msimd128 -msse2"; ref=OFF; fi
  # shellcheck disable=SC1091
  source "$WORK/emsdk/emsdk_env.sh" >/dev/null 2>&1
  emcmake cmake -S "$SRC" -B "$dir" "${GEN[@]}" -DCMAKE_BUILD_TYPE=Release "-DCMAKE_CXX_FLAGS=$cxx" -Dozz_build_simd_ref=$ref \
    -Dozz_build_tools=OFF -Dozz_build_gltf=OFF $OFF
  cmake --build "$dir" --target ozz_animation ozz_base -j "$JOBS"
  local name=ozz_rt; [ "$kind" = simd ] && name=ozz_rt_simd
  mkdir -p "$WORK/out"
  # shellcheck disable=SC2086
  em++ -O3 -DNDEBUG -std=c++17 $cxx -I"$SRC/include" "$HERE/ozz_glue.cc" \
    "$dir/src/animation/runtime/libozz_animation.a" "$dir/src/base/libozz_base.a" \
    -sMODULARIZE=1 -sEXPORT_NAME=OzzRuntime -sENVIRONMENT=web,worker -sALLOW_MEMORY_GROWTH=1 \
    -sFILESYSTEM=0 -sEXPORTED_FUNCTIONS=_malloc,_free -sEXPORTED_RUNTIME_METHODS=UTF8ToString,HEAPU8,HEAPF32 \
    -o "$WORK/out/$name.js"
}

step_wasm() {
  [ -d "$WORK/emsdk/upstream" ] || step_emsdk
  build_wasm scalar
  [ "${OZZ_SIMD:-0}" = 1 ] && build_wasm simd
  mkdir -p "$ROOT/web/lib/ozz"
  cp "$WORK/out/ozz_rt.js" "$WORK/out/ozz_rt.wasm" "$ROOT/web/lib/ozz/"
  cp "$SRC/LICENSE.md" "$ROOT/web/lib/ozz/LICENSE"
  echo "web/lib/ozz: $(wc -c < "$ROOT/web/lib/ozz/ozz_rt.js") B js, $(wc -c < "$ROOT/web/lib/ozz/ozz_rt.wasm") B wasm"
}

case "${1:-all}" in
  all) step_fetch; step_native; step_convert; step_wasm ;;
  fetch) step_fetch ;;
  native) step_native ;;
  convert) step_convert ;;
  emsdk) step_emsdk ;;
  wasm) step_wasm ;;
  *) echo "usage: $0 [all|fetch|native|convert|emsdk|wasm]"; exit 2 ;;
esac
