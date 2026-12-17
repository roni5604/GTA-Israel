#!/usr/bin/env python3
"""Build a whole-town world file for the browser game from an OSM extract + elevation tiles.

Usage: python tools/build_town.py ky
Input : data/<id>.osm (OSM XML of the bounding box, see TOWNS below; fetched from the OSM API if missing)
Output: web/worlds/<id>.json   compact world: terrain grid, buildings, roads, areas, points, places, walls, trees
        docs/preview_<id>.svg
Coordinates are local metres (x east, y north, z up), origin = TOWNS[id]["home"].
Map data (c) OpenStreetMap contributors (ODbL). Elevation: Mapzen terrain tiles (SRTM).
Requires: numpy pillow shapely (and tools/build_world.py next to this file, whose terrain code is reused).
"""
import json, math, pathlib, sys, urllib.request, xml.etree.ElementTree as ET
import numpy as np
from shapely.geometry import Polygon, LineString, Point, box as sbox
from shapely.ops import unary_union
from shapely import contains_xy
import build_world as bw

ROOT = pathlib.Path(__file__).resolve().parent.parent
TOWNS = {
    "ky": {"name": "כוכב יאיר - צור יגאל", "name_en": "Kochav Yair - Tzur Yigal",
           "bbox": (32.2068, 34.9790, 32.2338, 35.0108),          # south, west, north, east
           "home": (32.21432, 34.99052), "home_note": "Tzor'a street, Tzur Yigal", "cell": 6.0},
}
# OSM highway -> (game kind, width m, drivable)
ROADS = {"primary": ("tertiary", 10.0, True), "primary_link": ("tertiary", 6.5, True), "secondary": ("tertiary", 8.0, True),
         "secondary_link": ("tertiary", 6.0, True), "tertiary": ("tertiary", 7.0, True), "tertiary_link": ("tertiary", 5.5, True),
         "unclassified": ("residential", 6.0, True), "residential": ("residential", 6.0, True), "living_street": ("residential", 5.6, True),
         "service": ("service", 3.8, True), "pedestrian": ("footway", 4.0, False), "track": ("track", 3.0, False),
         "footway": ("footway", 1.8, False), "cycleway": ("footway", 2.0, False), "path": ("path", 1.5, False), "steps": ("steps", 1.8, False)}
SPECIES = ["olive", "pine", "cypress", "datePalm", "fanPalm", "ficus", "jacaranda", "poinciana", "citrus", "carob", "eucalyptus", "oak",
           "pomegranate", "bougainTree", "cactus", "agave", "bushRound"]
SP = {s: i for i, s in enumerate(SPECIES)}


def fetch(town, path):
    s, w, n, e = town["bbox"]
    url = f"https://api.openstreetmap.org/api/0.6/map?bbox={w},{s},{e},{n}"
    data = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "town-hobby-game"}), timeout=180).read()
    path.write_bytes(data)


def load(path):
    root = ET.parse(path).getroot()
    nodes, node_tags = {}, {}
    for n in root.iter("node"):
        nodes[n.get("id")] = bw.proj(float(n.get("lat")), float(n.get("lon")))
        t = {x.get("k"): x.get("v") for x in n.findall("tag")}
        if t:
            node_tags[n.get("id")] = t
    ways = []
    for w in root.iter("way"):
        t = {x.get("k"): x.get("v") for x in w.findall("tag")}
        refs = [nd.get("ref") for nd in w.findall("nd")]
        pts = [nodes[r] for r in refs if r in nodes]
        if t and len(pts) >= 2:
            ways.append({"id": w.get("id"), "tags": t, "pts": pts, "closed": refs[0] == refs[-1] and len(refs) > 3})
    return nodes, node_tags, ways


def rnd2(p):
    return [round(p[0], 1), round(p[1], 1)]


def main(tid):
    town = TOWNS[tid]
    bw.HOME = town["home"]; bw.KX = math.cos(math.radians(bw.HOME[0])) * bw.R * math.pi / 180; bw.CELL = town["cell"]
    osm = ROOT / "data" / f"{tid}.osm"
    if not osm.exists():
        fetch(town, osm)
    nodes, node_tags, ways = load(osm)
    terrain = bw.Terrain(town["bbox"], pad=30.0)
    m = 8.0
    clip = sbox(terrain.x0 + m, terrain.y0 + m, terrain.x1 - m, terrain.y1 - m)

    buildings, roads, areas, walls, places = [], [], [], [], []
    for w in ways:
        t = w["tags"]
        hw = t.get("highway")
        if "building" in t and w["closed"]:
            poly = Polygon(w["pts"])
            if not poly.is_valid:
                poly = poly.buffer(0)
            if poly.is_empty or poly.geom_type != "Polygon" or poly.area < 6 or not clip.contains(poly):
                continue
            poly = Polygon(poly.exterior.coords).simplify(0.25)
            if not poly.exterior.is_ccw:
                poly = Polygon(list(poly.exterior.coords)[::-1])
            ring = [rnd2(p) for p in list(poly.exterior.coords)[:-1]]
            area, bt, am = poly.area, t["building"], t.get("amenity", "")
            floors = None
            if "building:levels" in t:
                try:
                    floors = max(1, int(float(t["building:levels"])))
                except ValueError:
                    pass
            if bt in ("greenhouse", "roof", "carport", "shed", "garage", "hut") or area < 30:
                kind = "roof" if bt in ("roof", "carport") else "greenhouse" if bt == "greenhouse" else "shed"
                floors = floors or 1
            elif am == "place_of_worship" or bt == "synagogue":
                kind, floors = "synagogue", floors or 2
            elif am in ("school", "kindergarten") or bt in ("school", "kindergarten"):
                kind, floors = "school", floors or 2
            elif bt in ("industrial", "warehouse"):
                kind, floors = "industrial", floors or 2
            elif bt in ("commercial", "retail", "supermarket") or t.get("shop"):
                kind, floors = "commercial", floors or 2
            elif area > 420 or am or bt in ("public", "civic", "sports_hall") or t.get("leisure"):
                kind, floors = "public", floors or 2
            else:
                kind = "house"
                floors = floors or (2 if bw.h01(w["id"]) < 0.72 else 1)
            roof = "flat"
            if kind == "house":
                roof = "tile" if bw.h01(w["id"], "r") < 0.92 else "flat"       # red tile roofs dominate here
            elif kind == "synagogue" and area < 500:
                roof = "tile" if bw.h01(w["id"], "r") < 0.4 else "flat"
            height = floors * 3.0 + 0.4
            if "height" in t:
                try:
                    height = float(t["height"].split()[0])
                except ValueError:
                    pass
            b = {"id": w["id"], "poly": ring, "height": round(height, 1), "floors": floors, "roof": roof, "kind": kind, "area": round(area)}
            if t.get("name"):
                b["name"] = t["name"]
            if am or t.get("shop") or t.get("leisure"):
                b["use"] = am or t.get("shop") or t.get("leisure")
            buildings.append(b)
        elif hw in ROADS and "area" not in t:
            kind, width, drv = ROADS[hw]
            if t.get("access") in ("private", "no") and hw == "service":
                drv = True
            one = t.get("oneway") == "yes" or t.get("junction") == "roundabout"
            if one and hw in ("tertiary", "secondary", "primary"):
                width = 6.0
            if hw == "service" and t.get("service") in ("parking_aisle", "driveway"):
                width = 5.0 if t.get("service") == "parking_aisle" else 3.2
            clipped = LineString(w["pts"]).intersection(clip)
            parts = [clipped] if clipped.geom_type == "LineString" else list(getattr(clipped, "geoms", []))
            for k, part in enumerate(parts):
                if part.geom_type != "LineString" or part.length < 3:
                    continue
                r = {"id": w["id"] if len(parts) == 1 else f"{w['id']}_{k}", "kind": kind, "name": t.get("name", ""), "oneway": one,
                     "width": width, "drivable": drv, "pts": [rnd2(p) for p in part.coords]}
                if t.get("surface") in ("paving_stones", "sett", "cobblestone") or hw == "living_street":
                    r["pav"] = 1          # interlocking pavers instead of asphalt
                if hw in ("primary", "secondary", "primary_link"):
                    r["main"] = 1
                if t.get("junction") == "roundabout":
                    r["rb"] = 1
                if hw == "service":
                    r["svc"] = t.get("service", "")
                roads.append(r)
        elif t.get("barrier") in ("wall", "fence", "retaining_wall", "hedge", "city_wall") and not hw:
            cl = LineString(w["pts"]).intersection(clip)
            for part in ([cl] if cl.geom_type == "LineString" else list(getattr(cl, "geoms", []))):
                if part.geom_type == "LineString" and part.length > 3:
                    walls.append({"kind": t["barrier"], "pts": [rnd2(p) for p in part.coords]})
        elif w["closed"]:
            kind = None
            le, am, lu, na = t.get("leisure"), t.get("amenity"), t.get("landuse"), t.get("natural")
            if le in ("park", "garden", "playground", "pitch", "dog_park", "swimming_pool", "track", "sports_centre"):
                kind = {"swimming_pool": "pool", "garden": "park", "sports_centre": "sports"}.get(le, le)
            elif am == "parking":
                kind = "parking"
            elif lu == "forest" or na == "wood":
                kind = "forest"
            elif na in ("scrub", "heath"):
                kind = "scrub"
            elif lu in ("grass", "meadow", "recreation_ground", "village_green") or na == "grassland":
                kind = "green"
            elif lu in ("farmland", "orchard", "vineyard", "greenhouse_horticulture"):
                kind = "orchard" if lu in ("orchard", "vineyard") else "farm"
            elif lu == "cemetery":
                kind = "cemetery"
            elif am in ("school", "kindergarten"):
                kind = "school"
            elif lu in ("retail", "commercial"):
                kind = "retail"
            elif na == "water":
                kind = "water"
            if kind:
                poly = Polygon(w["pts"]).buffer(0)
                poly = poly.intersection(clip)
                if poly.is_empty or poly.geom_type != "Polygon" or poly.area < 12:
                    continue
                poly = poly.simplify(0.5)
                a = {"kind": kind, "poly": [rnd2(p) for p in list(poly.exterior.coords)[:-1]]}
                if t.get("name"):
                    a["name"] = t["name"]
                if t.get("sport"):
                    a["sport"] = t["sport"]
                areas.append(a)
        # named places on ways (shops, public buildings, viewpoints): one point each
        key = next((k for k in ("amenity", "shop", "tourism", "leisure", "historic", "office") if k in t), None)
        if key and (t.get("name") or t[key] in ("fuel", "fire_station", "library", "place_of_worship", "school", "kindergarten", "dog_park", "sports_hall", "townhall", "police", "community_centre")) and t[key] not in ("parking", "pitch", "playground", "park", "garden"):
            c = Polygon(w["pts"]).centroid if w["closed"] and len(w["pts"]) > 3 else LineString(w["pts"]).centroid
            if clip.contains(c):
                places.append({"k": t[key], "name": t.get("name", ""), "en": t.get("name:en", ""), "brand": t.get("brand", ""), "x": round(c.x, 1), "y": round(c.y, 1), "way": 1})

    points = []
    for nid, t in node_tags.items():
        x, y = nodes[nid]
        if not clip.contains(Point(x, y)):
            continue
        kind = None
        if t.get("highway") in ("bus_stop", "crossing", "street_lamp", "traffic_signals", "mini_roundabout"):
            kind = t["highway"]
        elif t.get("amenity") in ("bench", "waste_basket", "drinking_water", "recycling", "fountain", "post_box"):
            kind = t["amenity"]
        elif t.get("natural") == "tree":
            kind = "tree"
        elif t.get("barrier") in ("gate", "swing_gate", "lift_gate", "border_control", "block"):
            kind = "gate" if t["barrier"] != "block" else "block"
        if kind:
            p = {"kind": kind, "x": round(x, 1), "y": round(y, 1)}
            if t.get("name"):
                p["name"] = t["name"]
            points.append(p)
        key = next((k for k in ("amenity", "shop", "tourism", "leisure", "historic", "office") if k in t), None)
        if key and t[key] not in ("bench", "waste_basket", "drinking_water", "recycling", "parking", "post_box", "fountain", "telephone", "vending_machine", "bicycle_parking") and (t.get("name") or t[key] in ("fuel", "viewpoint", "bank", "fire_station", "cafe", "fast_food", "pharmacy")):
            places.append({"k": t[key], "name": t.get("name", ""), "en": t.get("name:en", ""), "brand": t.get("brand", ""), "x": round(x, 1), "y": round(y, 1)})

    bw.carve_roads(roads, terrain)
    for b in buildings:
        zs = terrain.at([p[0] for p in b["poly"]], [p[1] for p in b["poly"]])
        b["ground"], b["ground_min"] = round(float(zs.mean()), 2), round(float(zs.min()), 2)

    trees = scatter(buildings, roads, areas, terrain)
    world = {
        "meta": {"id": tid, "place": town["name"], "place_en": town["name_en"], "origin_latlon": bw.HOME, "origin_note": town["home_note"],
                 "units": "metres; x east, y north, z up relative to origin ground", "origin_elevation_m_asl": round(terrain.abs0, 1),
                 "attribution": "Map data (c) OpenStreetMap contributors (ODbL). Elevation: Mapzen terrain tiles (SRTM)."},
        "terrain": {"x0": terrain.x0, "y0": terrain.y0, "cell": bw.CELL, "nx": terrain.nx, "ny": terrain.ny,
                    "h_cm": [int(round(v * 100)) for v in terrain.h.ravel()]},
        "buildings": buildings, "roads": roads, "areas": areas, "points": points, "places": places, "walls": walls,
        "species": SPECIES, "trees_packed": trees}
    out = ROOT / "web" / "worlds"; out.mkdir(exist_ok=True)
    (out / f"{tid}.json").write_text(json.dumps(world, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    svg(world, terrain, ROOT / "docs" / f"preview_{tid}.svg")
    km = sum(LineString(r["pts"]).length for r in roads if r["drivable"]) / 1000
    print(f"{tid}: {(terrain.nx - 1) * bw.CELL:.0f} x {(terrain.ny - 1) * bw.CELL:.0f} m, relief {terrain.h.min():.0f}..{terrain.h.max():.0f} m, "
          f"{len(buildings)} buildings, {len(roads)} roads ({km:.1f} km drivable), {len(areas)} areas, {len(points)} points, "
          f"{len(places)} places, {len(walls)} walls, {len(trees) // 4} trees, file {(out / f'{tid}.json').stat().st_size // 1024} KB")


def scatter(buildings, roads, areas, terrain, seed=11):
    """Trees are NOT in OSM here. Plant them by rule: gardens near houses, rows along the main streets, dense woods in
    forest polygons, shade trees in parks. Returned packed as [x*10, y*10, scale*100, species index, ...]."""
    rng = np.random.default_rng(seed)
    bpolys = [Polygon(b["poly"]) for b in buildings]
    road_ls = [(r, LineString(r["pts"])) for r in roads]
    blocked = unary_union([p.buffer(1.6) for p in bpolys] + [ls.buffer(r["width"] / 2 + (2.4 if r["kind"] in ("tertiary", "residential") else 1.0)) for r, ls in road_ls]
                          + [Polygon(a["poly"]).buffer(1) for a in areas if a["kind"] in ("parking", "pitch", "pool", "water", "track") and len(a["poly"]) >= 3])
    homes = unary_union([p.buffer(11) for p, b in zip(bpolys, buildings) if b["kind"] == "house"])
    def U(kinds):
        ps = [Polygon(a["poly"]).buffer(0) for a in areas if a["kind"] in kinds and len(a["poly"]) >= 3]
        return unary_union(ps) if ps else Point(1e9, 1e9)
    forest, scrub, parks, orchard, farm = U(("forest",)), U(("scrub",)), U(("park", "playground", "green", "dog_park", "school", "cemetery", "sports")), U(("orchard",)), U(("farm",))
    x0, y0, x1, y1 = terrain.x0 + 6, terrain.y0 + 6, terrain.x1 - 6, terrain.y1 - 6
    n = int((x1 - x0) * (y1 - y0) / 26)
    xs, ys, u = rng.uniform(x0, x1, n), rng.uniform(y0, y1, n), rng.uniform(0, 1, n)
    ok = ~contains_xy(blocked, xs, ys)
    inF, inS, inP, inO, inFa, inH = (contains_xy(g, xs, ys) for g in (forest, scrub, parks, orchard, farm, homes))
    p = np.where(inF, 0.6, np.where(inP, 0.22, np.where(inO, 0.5, np.where(inS, 0.2, np.where(inFa, 0.012, np.where(inH, 0.13, 0.035))))))
    keep = np.nonzero(ok & (u < p))[0]
    mix = {"forest": (["pine", "cypress", "oak", "carob", "eucalyptus", "olive"], [0.42, 0.14, 0.16, 0.12, 0.08, 0.08]),
           "park": (["ficus", "jacaranda", "pine", "poinciana", "olive", "datePalm", "oak", "cypress", "eucalyptus"], [0.2, 0.13, 0.15, 0.1, 0.12, 0.08, 0.1, 0.07, 0.05]),
           "orchard": (["citrus", "olive", "pomegranate"], [0.6, 0.3, 0.1]),
           "scrub": (["bushRound", "carob", "cactus", "olive", "oak", "agave"], [0.4, 0.18, 0.1, 0.14, 0.12, 0.06]),
           "home": (["citrus", "olive", "cypress", "fanPalm", "datePalm", "ficus", "pomegranate", "bougainTree", "pine", "jacaranda", "bushRound", "agave"],
                    [0.15, 0.13, 0.14, 0.07, 0.06, 0.09, 0.06, 0.08, 0.07, 0.05, 0.08, 0.02]),
           "open": (["olive", "carob", "pine", "bushRound", "oak", "cactus"], [0.25, 0.15, 0.15, 0.25, 0.12, 0.08])}
    out = []
    for i in keep:
        z = "forest" if inF[i] else "park" if inP[i] else "orchard" if inO[i] else "scrub" if inS[i] else "open" if inFa[i] else "home" if inH[i] else "open"
        names, pr = mix[z]
        sp = names[int(rng.choice(len(names), p=pr))]
        out += [int(round(xs[i] * 10)), int(round(ys[i] * 10)), int(round((0.75 + 0.5 * rng.random()) * 100)), SP[sp]]
    # street trees in rows along the wide streets: one species per street, like real avenues
    ave = ["ficus", "jacaranda", "poinciana", "datePalm", "fanPalm", "pine", "olive", "cypress"]
    bl2 = unary_union([p.buffer(1.0) for p in bpolys])
    rd_only = unary_union([ls.buffer(r["width"] / 2 + 0.6) for r, ls in road_ls if r["drivable"]])
    for r, ls in road_ls:
        if r["kind"] not in ("tertiary", "residential") or r.get("rb") or ls.length < 40:
            continue
        nm = r["name"]
        sp = "datePalm" if "דקל" in nm else "pine" if "אורן" in nm else "cypress" if "ברוש" in nm else "olive" if "זית" in nm else ave[int(bw.h01(nm or r["id"], "ave") * len(ave))]
        step = 11.0 if r["kind"] == "tertiary" else 16.0
        if r["kind"] == "residential" and bw.h01(r["id"], "has") < 0.35:
            continue
        d = step * (0.3 + bw.h01(r["id"], "o"))
        while d < ls.length - 4:
            a, b = ls.interpolate(d), ls.interpolate(d + 0.5)
            nx, ny = -(b.y - a.y) * 2, (b.x - a.x) * 2
            for sd in (1, -1):
                px, py = a.x + nx * sd * (r["width"] / 2 + 2.0), a.y + ny * sd * (r["width"] / 2 + 2.0)
                if x0 < px < x1 and y0 < py < y1 and not contains_xy(bl2, px, py) and not contains_xy(rd_only, px, py):
                    out += [int(round(px * 10)), int(round(py * 10)), int(round((0.85 + 0.3 * bw.h01(f"{r['id']}{d:.0f}{sd}")) * 100)), SP[sp]]
            d += step
    return out


def svg(world, t, path):
    x0, y0 = t.x0, t.y0
    W, H = (t.nx - 1) * bw.CELL, (t.ny - 1) * bw.CELL
    P = lambda p: f"{p[0] - x0:.0f},{H - (p[1] - y0):.0f}"
    col = {"park": "#b9d8a0", "playground": "#d9e8a8", "pitch": "#9fce9f", "green": "#c5d9ad", "parking": "#d3d3d3", "forest": "#8fbf86", "scrub": "#c9d6a8",
           "farm": "#e6dfb5", "orchard": "#cfe0a0", "pool": "#7cc4e8", "dog_park": "#d8c89a", "school": "#f0e2c0", "retail": "#f3d9d9", "water": "#9cc9ee"}
    s = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W:.0f} {H:.0f}" width="{W / 2:.0f}" height="{H / 2:.0f}">', f'<rect width="{W:.0f}" height="{H:.0f}" fill="#e9e5d6"/>']
    for a in world["areas"]:
        s.append(f'<polygon points="{" ".join(P(p) for p in a["poly"])}" fill="{col.get(a["kind"], "#ddd")}"/>')
    for r in sorted(world["roads"], key=lambda r: r["drivable"]):
        c = ("#f2d7c0" if r.get("pav") else "#ffffff") if r["drivable"] else "#c9a06a"
        s.append(f'<polyline points="{" ".join(P(p) for p in r["pts"])}" fill="none" stroke="{c}" stroke-width="{r["width"]:.1f}" stroke-linecap="round"/>')
    for b in world["buildings"]:
        s.append(f'<polygon points="{" ".join(P(p) for p in b["poly"])}" fill="{"#c9684f" if b["roof"] == "tile" else "#bdb8ae"}"/>')
    for p in world["places"]:
        s.append(f'<circle cx="{p["x"] - x0:.0f}" cy="{H - (p["y"] - y0):.0f}" r="5" fill="#16c"/><text x="{p["x"] - x0 + 7:.0f}" y="{H - (p["y"] - y0) + 4:.0f}" font-size="13" font-family="sans-serif" fill="#024">{p["name"] or p["k"]}</text>')
    s.append(f'<circle cx="{-x0:.0f}" cy="{H + y0:.0f}" r="9" fill="#e11" stroke="#fff" stroke-width="2"/></svg>')
    path.write_text("\n".join(s), encoding="utf-8")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "ky")
