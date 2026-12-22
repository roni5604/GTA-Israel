#!/usr/bin/env bash
# Downloads the CC0 source data for build.py (about 1.2 GB) into $MH_DIR. Nothing from here is committed; only the built people are.
# Asset packs: MakeHuman community, CC0 packs. Core data (base mesh, targets, rig and weight tables): CC0 data files inside the MPFB download; its GPL code is not used.
set -euo pipefail
: "${MH_DIR:?set MH_DIR to an empty folder}"; mkdir -p "$MH_DIR/a" "$MH_DIR/m"; cd "$MH_DIR"
for p in makehuman_system_assets shirts01 pants01 shoes01 hair01 skins02 glasses01 suits01 skirts01 dress01 eyebrows01; do
  [ -d "a/$p" ] || { curl -sfL --retry 3 -o "$p.zip" "https://files.makehumancommunity.org/asset_packs/$p/${p}_cc0.zip"; mkdir -p "a/$p"; unzip -qo "$p.zip" -d "a/$p"; rm "$p.zip"; }
done
[ -d m/data ] || { curl -sfL -o mpfb.zip "https://extensions.blender.org/download/sha256:c075b3e9b94b8e5556a5f03f4653602d02ea306de08126e8f55ed6dee28a2dad/add-on-mpfb-v2.0.18.zip"; unzip -qo mpfb.zip 'data/*' -d m; rm mpfb.zip; }
