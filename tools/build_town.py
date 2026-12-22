#!/usr/bin/env python3
"""Build a whole-town world file for the browser game from OpenStreetMap, elevation models and satellite data.

Usage: python tools/build_town.py ky|am
Input : data/<id>.osm (OSM XML of the bounding box, see TOWNS below; fetched from the OSM API if missing) and the open
        data sets listed in tools/geo.py (downloaded once into data/cache/)
Output: web/worlds/<id>.json        compact world: terrain grid, buildings, roads, areas, points, places, walls, trees
        web/worlds/<id>_far.json    the land beyond the town (two height grids)
        web/worlds/<id>_land.jpg, <id>_near.jpg, <id>_far.jpg   colour of the land: town, 5 km, 20 km (Sentinel-2)
        web/worlds/<id>_topo.png    hill shading and contour lines for the in-game map
        docs/preview_<id>.svg, docs/topo_<id>.png
Coordinates are local metres (x east, y north, z up), origin = TOWNS[id]["home"].
Requires: numpy scipy pillow shapely tifffile imagecodecs
"""
import json, math, pathlib, sys, urllib.request, xml.etree.ElementTree as ET
import numpy as np
from PIL import Image
from scipy.ndimage import maximum_filter
from shapely.geometry import Polygon, LineString, Point, box as sbox
from shapely.ops import unary_union, polygonize
from shapely import contains_xy, prepare, STRtree
import planting
import geo, terrain as tr, topo_map, streets
import hashlib


class bw:            # projection of the town being built, and a stable pseudo-random number per key
    HOME = KX = KY = None

    @staticmethod
    def proj(lat, lon): return ((lon - bw.HOME[1]) * bw.KX, (lat - bw.HOME[0]) * bw.KY)

    @staticmethod
    def h01(key, salt=""): return int(hashlib.md5(f"{key}{salt}".encode()).hexdigest()[:8], 16) / 0xFFFFFFFF


ROOT = pathlib.Path(__file__).resolve().parent.parent
TOWNS = {
    "ky": {"name": "כוכב יאיר - צור יגאל", "name_en": "Kochav Yair - Tzur Yigal",
           "bbox": (32.2068, 34.9790, 32.2338, 35.0108),          # south, west, north, east
           "home": (32.21432, 34.99052), "home_note": "Tzor'a street, Tzur Yigal", "cell": 5.0, "roof": (0.02, 0.075)},
    "am": {"name": "אלפי מנשה", "name_en": "Alfei Menashe",
           "bbox": (32.1605, 34.9958, 32.1815, 35.0300),
           "home": (32.17142, 35.01563), "home_note": "Arbel 27", "cell": 5.0, "roof": (0.04, 0.12)},
}
# OSM highway -> (game kind, width m, drivable)
ROADS = {"primary": ("tertiary", 10.0, True), "primary_link": ("tertiary", 6.5, True), "secondary": ("tertiary", 8.0, True),
         "secondary_link": ("tertiary", 6.0, True), "tertiary": ("tertiary", 7.0, True), "tertiary_link": ("tertiary", 5.5, True),
         "unclassified": ("residential", 6.0, True), "residential": ("residential", 6.0, True), "living_street": ("residential", 5.6, True),
         "service": ("service", 3.8, True), "pedestrian": ("footway", 4.0, False), "track": ("track", 3.0, False),
         "footway": ("footway", 1.8, False), "cycleway": ("footway", 2.0, False), "path": ("path", 1.5, False), "steps": ("steps", 1.8, False)}
SPECIES = ["olive", "pine", "cypress", "datePalm", "fanPalm", "ficus", "jacaranda", "poinciana", "citrus", "carob", "eucalyptus", "oak",
           "pomegranate", "bougainTree", "cactus", "agave", "bushRound"] + planting.TREES + planting.SHRUBS
SP = {s: i for i, s in enumerate(SPECIES)}


ATTRIBUTION = ("Map data (c) OpenStreetMap contributors (ODbL). Elevation: Copernicus DEM GLO-30 (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; "
               "ALOS World 3D (c) JAXA; GEDTM30 (CC BY 4.0, OpenGeoHub). Trees: canopy height, Meta and World Resources Institute (CC BY 4.0). Land colours: contains modified Copernicus Sentinel data 2026. Extra building outlines: Microsoft (ODbL).")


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
    # multipolygons (woods with clearings, large parks): one closed way each, holes joined to the outline by a cut
    raw = {w.get("id"): [nodes[nd.get("ref")] for nd in w.findall("nd") if nd.get("ref") in nodes] for w in root.iter("way")}
    for rel in root.iter("relation"):
        t = {x.get("k"): x.get("v") for x in rel.findall("tag")}
        if t.get("type") != "multipolygon" or not ({"natural", "landuse", "leisure"} & set(t)):
            continue
        side = {"outer": [], "inner": []}
        for m in rel.findall("member"):
            if m.get("type") == "way" and len(raw.get(m.get("ref"), [])) > 1:
                side["inner" if m.get("role") == "inner" else "outer"].append(LineString(raw[m.get("ref")]))
        o, i = (unary_union(list(polygonize(unary_union(side[k])))) if side[k] else Polygon() for k in ("outer", "inner"))
        o = o.difference(i)
        for k, g in enumerate(getattr(o, "geoms", [o])):
            if g.geom_type == "Polygon" and g.area > 60:
                ways.append({"id": f"r{rel.get('id')}_{k}", "tags": t, "pts": [], "closed": True, "poly": g})
    return nodes, node_tags, ways


def one_ring(poly):
    """A polygon with holes as a single ring (the game's areas are simple rings)."""
    ring = list(poly.exterior.coords)[:-1]
    for h in poly.interiors:
        q = list(h.coords)[:-1]
        i, j = min(((i, j) for i in range(len(ring)) for j in range(len(q))), key=lambda k: (ring[k[0]][0] - q[k[1]][0]) ** 2 + (ring[k[0]][1] - q[k[1]][1]) ** 2)
        ring = ring[:i + 1] + q[j:] + q[:j + 1] + ring[i:]
    return ring


def rnd2(p):
    return [round(p[0], 1), round(p[1], 1)]


def main(tid):
    town = TOWNS[tid]
    bw.HOME = town["home"]; bw.KY = geo.R * math.pi / 180; bw.KX = math.cos(math.radians(bw.HOME[0])) * bw.KY
    osm = ROOT / "data" / f"{tid}.osm"
    if not osm.exists():
        fetch(town, osm)
    nodes, node_tags, ways = load(osm)
    terrain = tr.Terrain(town["bbox"], town["home"], town["cell"])
    m = 8.0
    clip = sbox(terrain.x0 + m, terrain.y0 + m, terrain.x1 - m, terrain.y1 - m)

    buildings, roads, areas, walls, places = [], [], [], [], []

    def tiles(x, y):
        """Chance that a house here has a red tile roof: how red the neighbourhood looks from above (Sentinel-2, 30 m round the house)."""
        lat, lon = terrain.geo(x + np.array([0, 9, -9, 0, 0]), y + np.array([0, 0, 0, 9, -9])); c = tr.ground_rgb(lat, lon, raw=True).mean(0)
        return float(np.clip(((c[0] - c[2]) / c.sum() - town["roof"][0]) / (town["roof"][1] - town["roof"][0]), 0.04, 0.97))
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
                if tid == "am" and area > 300:            # apartment blocks: up to eight floors in Givat Tal, three round the centre
                    kind, floors = "public", floors if "building:levels" in t else (5 + int(bw.h01(w["id"], "f") * 3) if poly.centroid.y < -420 and poly.centroid.x > 60 else 3)
            roof = "flat"
            if kind == "house":
                roof = "tile" if bw.h01(w["id"], "r") < tiles(poly.centroid.x, poly.centroid.y) else "flat"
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
        elif w["closed"] or "poly" in w:
            kind = None
            le, am, lu, na = t.get("leisure"), t.get("amenity"), t.get("landuse"), t.get("natural")
            if le in ("park", "garden", "playground", "pitch", "dog_park", "swimming_pool", "track", "sports_centre"):
                kind = {"swimming_pool": "pool", "garden": "park", "sports_centre": "sports"}.get(le, le)
            elif am == "parking":
                kind = "parking"
            elif lu == "forest" or na == "wood":
                kind = "forest"
            elif na in ("scrub", "heath", "grassland", "bare_rock", "scree"):            # open limestone hillside: rocks, thorny burnet, dry grass
                kind = "scrub"
            elif lu in ("grass", "meadow", "recreation_ground", "village_green"):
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
                whole = (w["poly"] if "poly" in w else Polygon(w["pts"]).buffer(0)).intersection(clip)
                for poly in getattr(whole, "geoms", [whole]):
                    if poly.is_empty or poly.geom_type != "Polygon" or poly.area < 12:
                        continue
                    a = {"kind": kind, "poly": [rnd2(p) for p in one_ring(poly.simplify(0.5))]}
                    if t.get("name"):
                        a["name"] = t["name"]
                    if t.get("sport"):
                        a["sport"] = t["sport"]
                    areas.append(a)
        if "poly" in w:
            continue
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

    streets.smooth(roads, points, places)
    n_osm = len(buildings); buildings += missing(buildings, roads, ways, terrain, clip, tiles)
    own = built_up(ways); prepare(own)
    for b in buildings:            # neighbouring villages are part of the view, not of the game: flat roofs, no yards, nobody lives there
        c = Polygon(b["poly"]).centroid
        if tid == "am" and b["kind"] == "house" and not own.contains(c):
            b["bg"], b["roof"] = 1, "flat"
    print("background houses", sum("bg" in b for b in buildings))
    areas.sort(key=lambda a: -Polygon(a["poly"]).buffer(0).area)            # small ones are painted over large ones
    fences, patrol = streets.perimeter(built_up(ways), buildings, roads, walls, terrain); roads += patrol
    raw = terrain.h.copy()
    tr.grade_roads(roads, terrain)
    tr.level_pads(buildings, terrain)
    grades = [abs(float(np.diff(terrain.at(*np.array(q).T))[0])) / max(1e-6, math.dist(*q)) for r in roads if r["drivable"] for q in zip(r["pts"][:-1], r["pts"][1:]) if math.dist(*q) > 8]
    print(f"{n_osm} OSM buildings + {len(buildings) - n_osm} from footprints; street grades: median {np.median(grades):.1%}, 95% {np.quantile(grades, .95):.1%}, max {max(grades):.1%}; "
          f"cut/fill mean {np.abs(terrain.h - raw).mean():.2f} m, 99% {np.quantile(np.abs(terrain.h - raw), .99):.1f} m")
    for b in buildings:
        zs = terrain.at([p[0] for p in b["poly"]], [p[1] for p in b["poly"]])
        b["ground"], b["ground_min"] = round(float(zs.mean()), 2), round(float(zs.min()), 2)

    power = planting.poles([nodes[i] for i, t in node_tags.items() if t.get("power") == "pole"], terrain, buildings, roads)
    trees, rocks = scatter(buildings, roads, areas, terrain, keep=[q[:2] for q in power["poles"]],
                           wires=unary_union([LineString([power["poles"][i][:2], power["poles"][j][:2]]) for i, j in power["wires"]]).buffer(4))
    # tall things on the skyline: water tanks and the high-voltage line
    tall = []
    for w in ways:
        mm = w["tags"].get("man_made")
        if mm in ("storage_tank", "water_tower", "reservoir_covered") and w["closed"] and not "poly" in w:
            q = Polygon(w["pts"]); c = q.centroid
            if clip.contains(c) and q.area > 20:
                tall.append({"kind": "tank", "x": round(c.x, 1), "y": round(c.y, 1), "r": round(math.sqrt(q.area / math.pi), 1)})
        if w["tags"].get("power") == "line":
            q = [p for p in w["pts"] if terrain.x0 < p[0] < terrain.x1 and terrain.y0 < p[1] < terrain.y1]
            if len(q) > 1:
                tall.append({"kind": "line", "pts": [rnd2(p) for p in q]})
    world = {
        "meta": {"id": tid, "place": town["name"], "place_en": town["name_en"], "origin_latlon": bw.HOME, "origin_note": town["home_note"],
                 "units": "metres; x east, y north, z up relative to origin ground", "origin_elevation_m_asl": round(terrain.abs0, 1),
                 "attribution": ATTRIBUTION},
        "terrain": {"x0": terrain.x0, "y0": terrain.y0, "cell": terrain.cell, "nx": terrain.nx, "ny": terrain.ny,
                    "h_cm": [int(round(v * 100)) for v in terrain.h.ravel()]},
        "buildings": buildings, "roads": roads, "areas": areas, "points": points, "places": places, "walls": walls, "fences": fences,
        "tall": tall, "power": power, "species": SPECIES, "trees_packed": trees, "rocks_packed": rocks}
    out = ROOT / "web" / "worlds"; out.mkdir(exist_ok=True)
    land(out, tid, terrain, tiles)
    topo_map.build(world, terrain, out / f"{tid}_topo.jpg", ROOT / "docs" / f"topo_{tid}.png")
    (out / f"{tid}.json").write_text(json.dumps(world, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    streets.build(world, out / f"{tid}_streets.bin")
    svg(world, terrain, ROOT / "docs" / f"preview_{tid}.svg")
    km = sum(LineString(r["pts"]).length for r in roads if r["drivable"]) / 1000
    print(f"{tid}: {(terrain.nx - 1) * terrain.cell:.0f} x {(terrain.ny - 1) * terrain.cell:.0f} m, relief {terrain.h.min():.0f}..{terrain.h.max():.0f} m, "
          f"{len(buildings)} buildings, {len(roads)} roads ({km:.1f} km drivable), {len(areas)} areas, {len(points)} points, "
          f"{len(places)} places, {len(walls)} walls, {len(trees) // 4} trees, file {(out / f'{tid}.json').stat().st_size // 1024} KB")


def built_up(ways):
    """The town's own built-up area: named land-use outlines, and the plots of its streets."""
    he = lambda t: any("\u0590" <= c <= "\u05ff" for c in t.get("name", ""))
    return unary_union([Polygon(w["pts"]).buffer(25) for w in ways if w["closed"] and "poly" not in w and w["tags"].get("landuse") in ("residential", "industrial", "commercial", "retail") and he(w["tags"])]
                       + [LineString(w["pts"]).buffer(55) for w in ways if w["tags"].get("highway") in ("residential", "living_street", "tertiary") and he(w["tags"])])


def missing(buildings, roads, ways, terrain, clip, tiles):
    """Houses that exist but are not in OpenStreetMap yet: building outlines from aerial images, only inside the town's own built-up area."""
    town = built_up(ways)
    near = unary_union([LineString(r["pts"]).buffer(45) for r in roads if r["kind"] in ("residential", "tertiary")])
    have = [Polygon(b["poly"]).buffer(1.5) for b in buildings]; have += [LineString(r["pts"]).buffer(r["width"] / 2 + 0.5) for r in roads]
    tree, out = STRtree(have), []; prepare(town); prepare(near)
    for k, q in enumerate(geo.footprints()):
        poly = Polygon([bw.proj(la, lo) for lo, la in q])
        if not poly.is_valid or poly.area < 45 or not clip.contains(poly) or not town.contains(poly.centroid) or not near.contains(poly.centroid) or len(tree.query(poly, predicate="intersects")):
            continue
        poly = poly.simplify(0.3); ring = list(poly.exterior.coords)[:-1]; ring = ring if poly.exterior.is_ccw else ring[::-1]; c = poly.centroid
        kind = "house" if poly.area < 420 else "public"; floors = 2 if bw.h01(k, "ms") < 0.75 else 1
        out.append({"id": str(9000000000 + k), "poly": [rnd2(p) for p in ring], "height": round(floors * 3.0 + 0.4, 1), "floors": floors, "roof": "tile" if kind == "house" and bw.h01(k, "r") < tiles(c.x, c.y) else "flat", "kind": kind, "area": round(poly.area)})
    return out


def scenery(t, tiles):
    """What is seen beyond the detailed ground: every building outline and the tall trees of the neighbouring towns, villages and groves.
    houses [x*10, y*10, half length*10, half width*10, angle in degrees, height*10, tile roof], trees [x*10, y*10, height*10]; nearest first."""
    out = []; cx, cy = (t.x0 + t.x1) / 2, (t.y0 + t.y1) / 2
    for k, q in enumerate(geo.footprints()):
        p = [bw.proj(la, lo) for lo, la in q]; x, y = np.mean(p, 0)
        dx, dy = max(t.x0 - x, 0, x - t.x1), max(t.y0 - y, 0, y - t.y1); d = math.hypot(dx, dy)
        if d < 4 or max(abs(x - cx), abs(y - cy)) > 4600:
            continue
        g = Polygon(p)
        if not g.is_valid or g.area < 60:
            continue
        rc = np.array(g.minimum_rotated_rectangle.exterior.coords); e0, e1 = rc[1] - rc[0], rc[2] - rc[1]; l0, l1 = np.hypot(*e0), np.hypot(*e1)
        if l0 < l1:
            e0, l0, l1 = e1, l1, l0
        f = g.area / (l0 * l1); r = bw.h01(k, "far"); fl = (1 if r < 0.25 else 2 if r < 0.7 else 3 if r < 0.92 else 4) if g.area < 900 else (2 if r < 0.7 else 3)
        c = rc[:4].mean(0); out.append((d, [round(c[0] * 10), round(c[1] * 10), round(l0 * 5 * f ** 0.5), round(l1 * 5 * f ** 0.5), round(math.degrees(math.atan2(e0[1], e0[0]))) % 180, round(fl * 31 + 5), int(g.area < 420 and fl < 3 and bw.h01(k, "r") < tiles(c[0], c[1]))]))
    out.sort(key=lambda q: q[0]); houses = [v for q in out[:16000] for v in q[1]]
    ch = geo.canopy(); step = 14; H = ch.a[:ch.a.shape[0] // step * step, :ch.a.shape[1] // step * step]; B = H.reshape(H.shape[0] // step, step, H.shape[1] // step, step).swapaxes(1, 2).reshape(H.shape[0] // step, H.shape[1] // step, -1); m = B.argmax(2); hh = B.max(2)
    j, i = np.nonzero(hh >= 4); ly, lx = j * step + m[j, i] // step, i * step + m[j, i] % step
    lon, lat = np.degrees((ch.x0 + lx * ch.sx) / geo.R), np.degrees(2 * np.arctan(np.exp((ch.y0 - ly * ch.sy) / geo.R)) - math.pi / 2); x, y = t.proj(lat, lon); z = hh[j, i].astype(float)
    d = np.hypot(np.maximum(np.maximum(t.x0 - x, 0), x - t.x1), np.maximum(np.maximum(t.y0 - y, 0), y - t.y1)); ok = (d > 3) & (np.abs(x - cx) < 4700) & (np.abs(y - cy) < 4700); x, y, z, d = x[ok], y[ok], z[ok], d[ok]; o = np.argsort(d)[:26000]
    print("scenery:", len(houses) // 7, "buildings of", len(out), ",", len(o), "trees of", len(d))
    return {"houses": houses, "trees": np.stack([x[o] * 10, y[o] * 10, np.clip(z[o], 3, 20) * 10], 1).round().astype(int).ravel().tolist()}


def land(out, tid, t, tiles):
    """The land round the town: colours from Sentinel-2 and coarse height grids."""
    far = tr.far_rings(t)
    (out / f"{tid}_far.json").write_text(json.dumps({"rings": far, **scenery(t, tiles)}, separators=(",", ":")))
    def save(name, x0, y0, x1, y1, w, h, wide, q):
        X, Y = np.meshgrid(x0 + (np.arange(w) + 0.5) / w * (x1 - x0), y1 - (np.arange(h) + 0.5) / h * (y1 - y0)); lat, lon = t.geo(X, Y)
        Image.fromarray(tr.ground_rgb(lat, lon, wide).astype(np.uint8)).save(out / f"{tid}_{name}.jpg", quality=q)
    save("land", t.x0, t.y0, t.x1, t.y1, 512, 512, False, 88)
    for name, r, wide in (("near", far[0], False), ("far", far[1], True)):
        a = (r["n"] - 1) * r["cell"]; save(name, r["x0"], r["y0"], r["x0"] + a, r["y0"] + a, 1024, 1024, wide, 84)


def scatter(buildings, roads, areas, terrain, seed=11, keep=(), wires=Polygon()):
    """Trees and rocks where the real ones are. How green each spot is comes from Sentinel-2 (end of the dry season, so only trees and
    watered gardens show), tall crowns from the 1 m canopy height map. Orchards and olive groves stand in rows. The species is chosen by
    the kind of place. Returned packed: trees [x*10, y*10, scale*100, species index, ...], rocks [x*10, y*10, size*100, ...]."""
    rng = np.random.default_rng(seed)
    bpolys = [Polygon(b["poly"]) for b in buildings]
    road_ls = [(r, LineString(r["pts"])) for r in roads]
    blocked = unary_union([p.buffer(1.6) for p in bpolys] + [ls.buffer(r["width"] / 2 + (2.4 if r["kind"] in ("tertiary", "residential") else 1.0)) for r, ls in road_ls]
                          + [Polygon(a["poly"]).buffer(1) for a in areas if a["kind"] in ("parking", "pitch", "pool", "water", "track") and len(a["poly"]) >= 3])
    homes = unary_union([p.buffer(13) for p, b in zip(bpolys, buildings) if b["kind"] == "house"])
    def U(kinds):
        ps = [Polygon(a["poly"]).buffer(0) for a in areas if a["kind"] in kinds and len(a["poly"]) >= 3]
        return unary_union(ps) if ps else Point(1e9, 1e9)
    zones = [("home", homes), ("park", U(("park", "playground", "green", "dog_park", "school", "cemetery", "sports"))), ("orchard", U(("orchard",))), ("forest", U(("forest",))), ("scrub", U(("scrub",))), ("farm", U(("farm",)))]
    blocked2 = blocked.buffer(2)
    for g in [blocked, blocked2] + [q[1] for q in zones]:
        prepare(g)

    def zone(x, y):
        z = np.full(len(x), "open", dtype=object)
        for n, g in reversed(zones):
            z[contains_xy(g, x, y)] = n
        return z
    x0, y0, x1, y1 = terrain.x0 + 6, terrain.y0 + 6, terrain.x1 - 6, terrain.y1 - 6
    PX, PY, PS, PZ = [], [], [], []
    # 1. crowns seen in the canopy height map
    ch = geo.canopy(); ly, lx = np.nonzero((ch.a >= 3) & (ch.a == maximum_filter(ch.a, 5)))
    lon, lat = np.degrees((ch.x0 + lx * ch.sx) / geo.R), np.degrees(2 * np.arctan(np.exp((ch.y0 - ly * ch.sy) / geo.R)) - math.pi / 2)
    cx, cy = terrain.proj(lat, lon); hh = ch.a[ly, lx].astype(float); ok = (cx > x0) & (cx < x1) & (cy > y0) & (cy < y1); cx, cy, hh = cx[ok], cy[ok], hh[ok]
    ok = ~contains_xy(blocked, cx, cy); cx, cy, hh = cx[ok], cy[ok], hh[ok]; taken = {}
    def free(x, y, d):
        c = (int(x // 5), int(y // 5))
        for i in range(-1, 2):
            for j in range(-1, 2):
                for q in taken.get((c[0] + i, c[1] + j), ()):
                    if (q[0] - x) ** 2 + (q[1] - y) ** 2 < d * d:
                        return False
        taken.setdefault(c, []).append((x, y)); return True
    for i in np.argsort(-hh):
        if free(cx[i], cy[i], 3.4):
            PX.append(cx[i]); PY.append(cy[i]); PS.append(float(np.clip(hh[i] / 7.0, 0.75, 1.5)))
    n_crowns = len(PX)
    # 2. rows in groves and orchards
    for a in areas:
        if a["kind"] != "orchard" or len(a["poly"]) < 3:
            continue
        g = Polygon(a["poly"]).buffer(0).buffer(-2.5)
        if g.is_empty:
            continue
        rc = list(Polygon(a["poly"]).minimum_rotated_rectangle.exterior.coords); e = max(zip(rc[:-1], rc[1:]), key=lambda q: math.dist(*q)); an = math.atan2(e[1][1] - e[0][1], e[1][0] - e[0][0]); c = g.centroid; L = math.dist(rc[0], rc[2]) / 2 + 8
        U_, V_ = np.meshgrid(np.arange(-L, L, 5.4), np.arange(-L, L, 6.4)); gx, gy = (c.x + U_ * math.cos(an) - V_ * math.sin(an)).ravel(), (c.y + U_ * math.sin(an) + V_ * math.cos(an)).ravel()
        k = contains_xy(g, gx, gy); gx, gy = gx[k], gy[k]; k = ~contains_xy(blocked, gx, gy) & (gx > x0) & (gx < x1) & (gy > y0) & (gy < y1); gx, gy = gx[k], gy[k]
        k = rng.random(len(gx)) < np.clip(tr.ndvi(terrain, gx, gy) * 2.6, 0.25, 0.95)
        for x, y in zip(gx[k] + rng.normal(0, 0.3, k.sum()), gy[k] + rng.normal(0, 0.3, k.sum())):
            if free(x, y, 3.0):
                PX.append(x); PY.append(y); PS.append(0.8 + 0.25 * rng.random())
    # 3. the rest by greenness
    n = int((x1 - x0) * (y1 - y0) / 13); xs, ys = rng.uniform(x0, x1, n), rng.uniform(y0, y1, n); k = ~contains_xy(blocked, xs, ys); xs, ys = xs[k], ys[k]
    z, v = zone(xs, ys), tr.ndvi(terrain, xs, ys); ramp = lambda lo, hi: np.clip((v - lo) / (hi - lo), 0, 1)
    p = np.select([z == "home", z == "park", z == "forest", z == "scrub", z == "farm", z == "orchard"], [0.03 + 0.13 * ramp(0.15, 0.45), 0.01 + 0.2 * ramp(0.18, 0.5), 0.03 + 0.36 * ramp(0.2, 0.5), 0.01 + 0.17 * ramp(0.17, 0.42), 0.02 * ramp(0.3, 0.5), 0 * v], 0.008 + 0.15 * ramp(0.18, 0.45))
    for i in np.nonzero(rng.random(len(xs)) < p)[0]:
        if free(xs[i], ys[i], 2.6):
            PX.append(xs[i]); PY.append(ys[i]); PS.append(0.72 + 0.45 * rng.random())
    PX, PY, PS = np.array(PX), np.array(PY), np.array(PS); PZ, PV = zone(PX, PY), tr.ndvi(terrain, PX, PY)
    mix = {"forest": (["pine", "cypress", "oak", "carob", "eucalyptus", "olive", "terebinth", "redbud", "casuarina", "bushRound"], [0.5, 0.09, 0.09, 0.07, 0.03, 0.04, 0.04, 0.02, 0.02, 0.1]),
           "park": (["ficus", "jacaranda", "pine", "poinciana", "olive", "datePalm", "oak", "cypress", "eucalyptus", "tipuana", "plane", "bauhinia", "melia", "mulberry", "redbud", "grevillea", "casuarina"],
                    [0.12, 0.09, 0.12, 0.07, 0.08, 0.06, 0.07, 0.05, 0.03, 0.07, 0.05, 0.05, 0.04, 0.04, 0.03, 0.02, 0.01]),
           "orchard": (["olive", "almond", "citrus"], [0.85, 0.09, 0.06]) if terrain.home[0] < 32.19 else (["citrus", "olive", "avocado", "pomegranate"], [0.5, 0.25, 0.17, 0.08]),
           "scrub": (["bushRound", "carob", "olive", "oak", "terebinth", "almond", "acaciaBlue", "cactus", "agave"], [0.72, 0.07, 0.05, 0.06, 0.04, 0.02, 0.01, 0.02, 0.01]),
           "home": (["citrus", "olive", "cypress", "fanPalm", "datePalm", "ficus", "pomegranate", "bougainTree", "pine", "jacaranda", "bushRound", "agave", "loquat", "fig", "mulberry", "bauhinia", "avocado", "almond", "bottlebrush", "melia"],
                    [0.12, 0.1, 0.1, 0.06, 0.05, 0.05, 0.05, 0.07, 0.04, 0.04, 0.06, 0.02, 0.05, 0.04, 0.03, 0.03, 0.03, 0.02, 0.03, 0.01]),
           "farm": (["olive", "carob", "pine", "bushRound", "oak", "cactus", "fig", "eucalyptus", "almond"], [0.22, 0.12, 0.1, 0.25, 0.09, 0.08, 0.05, 0.05, 0.04]),
           "open": (["bushRound", "olive", "carob", "oak", "pine", "acaciaBlue", "terebinth", "cactus"], [0.62, 0.11, 0.07, 0.07, 0.06, 0.03, 0.02, 0.02])}
    out, bush = [], []
    for i in range(len(PX)):
        nm, pr = mix[PZ[i]]
        if i < n_crowns and PZ[i] in ("scrub", "open", "farm"):            # a tall crown on the hillside is a tree, not a bush
            nm, pr = ["pine", "oak", "carob", "olive", "eucalyptus"], [0.4, 0.2, 0.18, 0.14, 0.08]
        sp = nm[int(rng.choice(len(nm), p=pr))]
        if sp == "bushRound":            # chosen below, all together
            bush.append(i); continue
        out += [int(round(PX[i] * 10)), int(round(PY[i] * 10)), int(round(PS[i] * 100)), SP[sp]]
    print(f"trees: {n_crowns} crowns from the canopy map, {len(PX) - n_crowns} by greenness and in rows")
    # street trees in rows along the wide streets: one species per street, like real avenues
    ave = ["ficus", "jacaranda", "poinciana", "datePalm", "fanPalm", "pine", "olive", "cypress", "tipuana", "bauhinia", "melia", "plane", "redbud", "bottlebrush"]
    bl2 = unary_union([p.buffer(1.0) for p in bpolys])
    rd_only = unary_union([ls.buffer(r["width"] / 2 + 0.6) for r, ls in road_ls if r["drivable"]])
    prepare(bl2); prepare(rd_only)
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
    # no trees under the electricity wires, nothing at the foot of the poles
    X = np.array(out).reshape(-1, 4); out = X[~contains_xy(wires, X[:, 0] / 10, X[:, 1] / 10)].ravel().tolist()
    out = [v for k in range(0, len(out), 4) if all((out[k] / 10 - q[0]) ** 2 + (out[k + 1] / 10 - q[1]) ** 2 > 2.2 for q in keep) for v in out[k:k + 4]]
    # shrubs: wild ones in clumps where the greenness shows them, planted ones along roads, paths and buildings
    stand = planting.Near()
    for k in range(0, len(out), 4):
        stand.add(out[k] / 10, out[k + 1] / 10)
    for q in keep:
        stand.add(*q)
    rs = np.random.default_rng(seed + 1); bush = np.array(bush); free_ = bush[PZ[bush] != "home"]
    kind = planting.wild(terrain, PX[free_], PY[free_], PZ[free_] == "forest", PV[free_], rs); n_wild = n_town = 0
    def shrub(x, y, s, sp):
        out.extend([int(round(x * 10)), int(round(y * 10)), int(round(s * 100)), SP[sp]])
    for i, sp in zip(free_, kind):
        shrub(PX[i], PY[i], PS[i], sp); n_wild += 1
        for _ in range(int(rs.integers(2, 6)) if sp == "reed" else int(rs.integers(0, 4))):
            a, d = rs.uniform(0, 2 * math.pi), rs.uniform(1.1, 2.6); x, y = PX[i] + d * math.cos(a), PY[i] + d * math.sin(a)
            if x0 < x < x1 and y0 < y < y1 and not contains_xy(blocked, x, y) and not stand.hit(x, y, 1.2):
                shrub(x, y, 0.6 + 0.5 * rs.random(), sp); n_wild += 1
    for i in bush[PZ[bush] == "home"]:
        shrub(PX[i], PY[i], PS[i], ["hibiscus", "pittosporum", "lantana", "rosemary", "oleander"][int(rs.integers(0, 5))]); n_town += 1
    for q in planting.shrubs(terrain, buildings, roads, areas, stand):
        shrub(*q); n_town += 1
    print(f"shrubs: {n_wild} wild, {n_town} planted")
    # limestone outcrops on the open hillsides, more of them where the ground is steep and bare
    n = int((x1 - x0) * (y1 - y0) / 110); xs, ys = rng.uniform(x0, x1, n), rng.uniform(y0, y1, n); k = ~contains_xy(blocked2, xs, ys); xs, ys = xs[k], ys[k]; z = zone(xs, ys)
    sl = np.hypot(terrain.at(xs + 6, ys) - terrain.at(xs - 6, ys), terrain.at(xs, ys + 6) - terrain.at(xs, ys - 6)) / 12
    p = np.where((z == "scrub") | (z == "open"), 0.1 + 1.6 * np.clip(sl - 0.05, 0, 0.35), np.where(z == "forest", 0.12, 0)); rocks = []
    for i in np.nonzero(rng.random(len(xs)) < p)[0]:
        rocks += [int(round(xs[i] * 10)), int(round(ys[i] * 10)), int(round((0.35 + 1.5 * rng.random() ** 3) * 100))]
    return out, rocks


def svg(world, t, path):
    x0, y0 = t.x0, t.y0
    W, H = (t.nx - 1) * t.cell, (t.ny - 1) * t.cell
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
