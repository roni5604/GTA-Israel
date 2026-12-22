#!/bin/sh
# Everything from the downloaded sources to the files the game loads. Usage: MH_DIR=<folder filled by fetch.sh> sh tools/people/make.sh <work folder> [name ...]
set -e
T=$(dirname "$0"); W=$1; shift
python3 "$T/build.py" "$W" "$@"
python3 "$T/pictures.py" "$W" "$T/../../web/models/people" "$@"
node "$T/pack.mjs" "$W" "$T/../../web/models/people"
