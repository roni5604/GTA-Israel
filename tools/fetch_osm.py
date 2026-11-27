#!/usr/bin/env python3
"""Download OSM XML for the Arbel street area of Alfei Menashe.
Usage: python tools/fetch_osm.py            -> data/arbel_full.osm
Data is (c) OpenStreetMap contributors, ODbL.
"""
import sys, urllib.request, urllib.parse, pathlib
# south, west, north, east. Covers all Arbel segments + ~450 m east of Arbel 27 (32.17142, 35.01563).
BBOX = (32.1670, 35.0045, 32.1760, 35.0215)
s, w, n, e = BBOX
out = pathlib.Path(__file__).resolve().parent.parent / "data" / "arbel_full.osm"
out.parent.mkdir(exist_ok=True)
UA = {"User-Agent": "alfei-menashe-hobby-game"}
q = f"[out:xml][timeout:90];(node({s},{w},{n},{e});way({s},{w},{n},{e});relation({s},{w},{n},{e}););out meta;>;out meta qt;"
attempts = [("https://api.openstreetmap.org/api/0.6/map?bbox=%s,%s,%s,%s" % (w, s, e, n), None)]
attempts += [(m, urllib.parse.urlencode({"data": q}).encode()) for m in (
    "https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter")]
for url, body in attempts:
    try:
        data = urllib.request.urlopen(urllib.request.Request(url, data=body, headers=UA), timeout=120).read()
        if b"<osm" not in data[:500]:
            raise ValueError("not OSM XML")
        out.write_bytes(data); print("OK", url.split("?")[0], len(data), "bytes ->", out); break
    except Exception as ex:
        print("fail", url.split("?")[0], ex)
else:
    sys.exit("all sources failed")
