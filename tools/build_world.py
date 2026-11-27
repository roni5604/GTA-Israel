#!/usr/bin/env python3
"""Build the game world data for the Arbel street slice from OSM + elevation tiles.

Input : data/arbel_full.osm   (tools/fetch_osm.py)
Output: data/world.json        everything, local metres (x east, y north, z up), origin = Arbel 27
        data/csv/*.csv         buildings / roads / points tables (for Unreal DataTables)
        export/*.glb           terrain, buildings, roads meshes (glTF, Y-up, metres)
        export/heightmap_1009.png + heightmap.json   16-bit Unreal landscape heightmap
        docs/preview.svg, docs/data_quality.md
Elevation: Mapzen/AWS "terrarium" tiles (SRTM-derived, ~30 m real resolution).
Requires: numpy pillow trimesh mapbox_earcut shapely
"""
import csv, hashlib, io, json, math, pathlib, sys, urllib.request, xml.etree.ElementTree as ET
import numpy as np
from PIL import Image
import mapbox_earcut as earcut
import trimesh
from shapely.geometry import Polygon, LineString, Point
from shapely.ops import unary_union
from shapely import contains_xy, STRtree

ROOT = pathlib.Path(__file__).resolve().parent.parent
HOME = (32.17142, 35.01563)          # Arbel 27 = world origin / player spawn
R = 6378137.0
KX = math.cos(math.radians(HOME[0])) * R * math.pi / 180
KY = R * math.pi / 180
CELL = 4.0                            # terrain grid spacing, metres
ZOOM = 15

ROAD_W = {"tertiary": 7.0, "residential": 6.0, "service": 3.5, "pedestrian": 4.0, "track": 3.0,
          "footway": 1.8, "path": 1.5, "steps": 1.8, "construction": 5.0}
DRIVABLE = {"tertiary", "residential", "service"}


def proj(lat, lon):
    return ((lon - HOME[1]) * KX, (lat - HOME[0]) * KY)


def h01(key, salt=""):
    return int(hashlib.md5(f"{key}{salt}".encode()).hexdigest()[:8], 16) / 0xFFFFFFFF


# ---------------------------------------------------------------- OSM
def load_osm(path):
    root = ET.parse(path).getroot()
    b = root.find("bounds")
    bounds = tuple(float(b.get(k)) for k in ("minlat", "minlon", "maxlat", "maxlon"))
    nodes, node_tags = {}, {}
    for n in root.iter("node"):
        nodes[n.get("id")] = proj(float(n.get("lat")), float(n.get("lon")))
        t = {x.get("k"): x.get("v") for x in n.findall("tag")}
        if t:
            node_tags[n.get("id")] = t
    ways = []
    for w in root.iter("way"):
        t = {x.get("k"): x.get("v") for x in w.findall("tag")}
        refs = [nd.get("ref") for nd in w.findall("nd")]
        pts = [nodes[r] for r in refs if r in nodes]
        if t and len(pts) >= 2:
            ways.append({"id": w.get("id"), "tags": t, "pts": pts, "refs": refs,
                         "closed": refs[0] == refs[-1] and len(refs) > 3})
    return bounds, nodes, node_tags, ways


# ---------------------------------------------------------------- elevation
def tile_xy(lat, lon, z):
    n = 2 ** z
    return ((lon + 180) / 360 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)


def fetch_tile(z, x, y):
    cache = ROOT / "data" / "tiles" / f"{z}_{x}_{y}.png"
    if not cache.exists():
        cache.parent.mkdir(parents=True, exist_ok=True)
        url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
        cache.write_bytes(urllib.request.urlopen(url, timeout=60).read())
    a = np.asarray(Image.open(cache).convert("RGB"), dtype=np.float64)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768


def gauss_blur(a, sigma):
    r = int(sigma * 3)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    p = np.pad(a, r, mode="edge")
    p = np.apply_along_axis(lambda v: np.convolve(v, k, mode="valid"), 0, p)
    return np.apply_along_axis(lambda v: np.convolve(v, k, mode="valid"), 1, p)


class Terrain:
    """Regular grid of heights (metres, relative to the height at HOME)."""

    def __init__(self, bounds, pad=40.0):
        s, w, n, e = bounds
        x0, y0 = proj(s, w)
        x1, y1 = proj(n, e)
        self.x0, self.y0 = math.floor((x0 - pad) / CELL) * CELL, math.floor((y0 - pad) / CELL) * CELL
        self.nx = int(math.ceil((x1 + pad - self.x0) / CELL)) + 1
        self.ny = int(math.ceil((y1 + pad - self.y0) / CELL)) + 1
        self.x1, self.y1 = self.x0 + (self.nx - 1) * CELL, self.y0 + (self.ny - 1) * CELL
        # mosaic of tiles covering the padded area
        dlat, dlon = pad / KY * 2, pad / KX * 2
        fx0, fy0 = tile_xy(n + dlat, w - dlon, ZOOM)
        fx1, fy1 = tile_xy(s - dlat, e + dlon, ZOOM)
        tx0, tx1, ty0, ty1 = int(fx0), int(fx1), int(fy0), int(fy1)
        mos = np.vstack([np.hstack([fetch_tile(ZOOM, tx, ty) for tx in range(tx0, tx1 + 1)])
                         for ty in range(ty0, ty1 + 1)])
        xs = self.x0 + np.arange(self.nx) * CELL
        ys = self.y0 + np.arange(self.ny) * CELL
        lon = HOME[1] + xs / KX
        lat = HOME[0] + ys / KY
        n2 = 2 ** ZOOM
        px = ((lon + 180) / 360 * n2 - tx0) * 256 - 0.5
        py = ((1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n2 - ty0) * 256 - 0.5
        PX, PY = np.meshgrid(px, py)
        raw = self._bilinear(mos, PX, PY)
        self.h = gauss_blur(raw, 12.0 / CELL)       # SRTM is noisy at this scale; smooth ~12 m
        self.abs0 = float(self.at(0.0, 0.0))
        self.h -= self.abs0

    @staticmethod
    def _bilinear(a, X, Y):
        X = np.clip(X, 0, a.shape[1] - 1.001)
        Y = np.clip(Y, 0, a.shape[0] - 1.001)
        i, j = np.floor(Y).astype(int), np.floor(X).astype(int)
        fy, fx = Y - i, X - j
        return (a[i, j] * (1 - fx) * (1 - fy) + a[i, j + 1] * fx * (1 - fy)
                + a[i + 1, j] * (1 - fx) * fy + a[i + 1, j + 1] * fx * fy)

    def at(self, x, y):
        gx = (np.asarray(x, dtype=float) - self.x0) / CELL
        gy = (np.asarray(y, dtype=float) - self.y0) / CELL
        return self._bilinear(self.h, gx, gy)


# ---------------------------------------------------------------- features
def classify(ways, node_tags, nodes, terrain):
    buildings, roads, areas = [], [], []
    m = 6.0     # keep everything inside the terrain rectangle (OSM returns whole ways that cross the bbox)
    box = Polygon([(terrain.x0 + m, terrain.y0 + m), (terrain.x1 - m, terrain.y0 + m),
                   (terrain.x1 - m, terrain.y1 - m), (terrain.x0 + m, terrain.y1 - m)])
    for w in ways:
        t = w["tags"]
        if w["closed"] and not box.contains(Polygon(w["pts"]).buffer(0)):
            if "highway" not in t:
                continue
        if "building" in t and w["closed"]:
            poly = Polygon(w["pts"])
            if not poly.is_valid:
                poly = poly.buffer(0)
            if poly.is_empty or poly.geom_type != "Polygon" or poly.area < 4:
                continue
            poly = Polygon(poly.exterior.coords).simplify(0.05)
            if not poly.exterior.is_ccw:
                poly = Polygon(list(poly.exterior.coords)[::-1])
            ring = [(round(x, 2), round(y, 2)) for x, y in list(poly.exterior.coords)[:-1]]
            area = poly.area
            src = "osm"
            if "height" in t:
                try:
                    height = float(t["height"].split()[0]); floors = max(1, round(height / 3))
                except ValueError:
                    height = None
            else:
                height = None
            if height is None:
                if "building:levels" in t:
                    try:
                        floors = max(1, int(float(t["building:levels"])))
                    except ValueError:
                        floors = 2
                elif area < 35:
                    floors, src = 1, "guess"
                else:   # Alfei Menashe is mostly 1-2 storey private houses
                    floors, src = (2 if h01(w["id"]) < 0.7 else 1), "guess"
                height = floors * 3.0 + 0.4
            if area < 35:
                roof, kind = "flat", "shed"
            elif area > 450:
                roof, kind = "flat", "public"
            else:
                roof, kind = ("tile" if h01(w["id"], "r") < 0.6 else "flat"), "house"
            buildings.append({"id": w["id"], "poly": ring, "height": round(height, 2),
                              "floors": floors, "roof": roof, "kind": kind, "area": round(area, 1),
                              "height_source": src, "name": t.get("name", "")})
        elif "highway" in t and not w["closed"] or t.get("highway") in ROAD_W and "area" not in t:
            kind = t["highway"]
            if kind not in ROAD_W:
                continue
            width = ROAD_W[kind]
            if kind == "tertiary" and t.get("oneway") == "yes":
                width = 5.0
            clipped = LineString(w["pts"]).intersection(box)
            parts = [clipped] if clipped.geom_type == "LineString" else list(getattr(clipped, "geoms", []))
            for k, part in enumerate(parts):
                if part.geom_type != "LineString" or part.length < 2:
                    continue
                roads.append({"id": w["id"] if len(parts) == 1 else f"{w['id']}_{k}", "kind": kind, "name": t.get("name", ""),
                              "name_en": t.get("name:en", ""), "oneway": t.get("oneway") == "yes",
                              "width": width, "drivable": kind in DRIVABLE,
                              "pts": [(round(x, 2), round(y, 2)) for x, y in part.coords]})
        elif w["closed"]:
            kind = None
            if t.get("leisure") in ("park", "garden", "playground", "pitch"):
                kind = t["leisure"]
            elif t.get("amenity") == "parking":
                kind = "parking"
            elif t.get("natural") in ("wood", "scrub", "grassland") or t.get("landuse") in ("forest", "grass"):
                kind = "green"
            elif t.get("amenity") in ("school", "kindergarten") or t.get("landuse") in ("residential", "commercial"):
                kind = None
            if kind:
                areas.append({"id": w["id"], "kind": kind, "name": t.get("name", ""),
                              "poly": [(round(x, 2), round(y, 2)) for x, y in w["pts"][:-1]]})
    points = []
    for nid, t in node_tags.items():
        kind = None
        if t.get("highway") in ("bus_stop", "crossing", "street_lamp"):
            kind = t["highway"]
        elif t.get("amenity") in ("bench", "waste_basket", "fuel"):
            kind = t["amenity"]
        elif t.get("natural") == "tree":
            kind = "tree"
        elif t.get("barrier") == "gate":
            kind = "gate"
        if kind:
            x, y = nodes[nid]
            if not box.contains(Point(x, y)):
                continue
            points.append({"kind": kind, "x": round(x, 2), "y": round(y, 2), "name": t.get("name", "")})
    return buildings, roads, areas, points


def carve_roads(roads, t):
    """Grade the terrain under roads: real roads are cut flat across the slope, SRTM does not show that."""
    num = np.zeros_like(t.h); den = np.zeros_like(t.h); wmax = np.zeros_like(t.h)
    blend = 9.0
    for r in roads:
        p = densify(r["pts"], 2.0)
        z = t.at(p[:, 0], p[:, 1])
        k = 11 if r["drivable"] else 5                      # smooth the profile along the road
        z = np.convolve(np.pad(z, k // 2, mode="edge"), np.ones(k) / k, mode="valid")
        flat = r["width"] / 2 + (2.2 if r["kind"] in ("tertiary", "residential") else 0.4) + CELL * 0.75
        rad = flat + blend
        for (x, y), zz in zip(p, z):
            i0, i1 = int((x - rad - t.x0) / CELL), int((x + rad - t.x0) / CELL) + 2
            j0, j1 = int((y - rad - t.y0) / CELL), int((y + rad - t.y0) / CELL) + 2
            i0, j0, i1, j1 = max(i0, 0), max(j0, 0), min(i1, t.nx), min(j1, t.ny)
            if i0 >= i1 or j0 >= j1:
                continue
            X, Y = np.meshgrid(t.x0 + np.arange(i0, i1) * CELL, t.y0 + np.arange(j0, j1) * CELL)
            d = np.hypot(X - x, Y - y)
            w = np.clip(1 - (d - flat) / blend, 0, 1) ** 2
            num[j0:j1, i0:i1] += w * w * zz                 # w^2 so the nearest road dominates
            den[j0:j1, i0:i1] += w * w
            wmax[j0:j1, i0:i1] = np.maximum(wmax[j0:j1, i0:i1], w)
    target = np.where(den > 0, num / np.maximum(den, 1e-9), t.h)
    t.h = t.h * (1 - wmax) + target * wmax


def scatter_trees(buildings, roads, areas, terrain, seed=7):
    """OSM has almost no trees here: scatter garden / park trees procedurally (NOT real positions)."""
    rng = np.random.default_rng(seed)
    bpolys = [Polygon(b["poly"]) for b in buildings]
    blocked = unary_union([p.buffer(1.5) for p in bpolys] +
                          [LineString(r["pts"]).buffer(r["width"] / 2 + 1.5) for r in roads])
    near_homes = unary_union([p.buffer(14) for p in bpolys])
    greens = unary_union([Polygon(a["poly"]).buffer(0) for a in areas
                          if a["kind"] in ("park", "garden", "green") and len(a["poly"]) >= 3] or [Point(1e9, 1e9)])
    x1, y1 = terrain.x1, terrain.y1
    n = int((x1 - terrain.x0) * (y1 - terrain.y0) / 55)
    xs, ys = rng.uniform(terrain.x0 + 5, x1 - 5, n), rng.uniform(terrain.y0 + 5, y1 - 5, n)
    u = rng.uniform(0, 1, n)
    ok = ~contains_xy(blocked, xs, ys)
    p = np.where(contains_xy(greens, xs, ys), 0.55, np.where(contains_xy(near_homes, xs, ys), 0.22, 0.05))
    keep = ok & (u < p)
    kinds = rng.choice(["olive", "cypress", "pine", "palm"], n, p=[0.4, 0.25, 0.25, 0.1])
    return [{"kind": "tree", "species": str(kinds[i]), "x": round(float(xs[i]), 2), "y": round(float(ys[i]), 2),
             "s": round(float(0.7 + 0.6 * rng.random()), 2), "procedural": True} for i in np.nonzero(keep)[0]]


def road_graph(roads):
    """Nodes shared between drivable ways -> intersections; used for traffic / NPC routing."""
    use = {}
    for r in roads:
        for p in r["pts"]:
            use[p] = use.get(p, 0) + 1
    for r in roads:
        r["junctions"] = [i for i, p in enumerate(r["pts"]) if use[p] > 1 or i in (0, len(r["pts"]) - 1)]


# ---------------------------------------------------------------- meshes
def to_gltf(v):                       # (x east, y north, z up) -> glTF (x, y up, -z north)
    v = np.asarray(v, dtype=np.float64)
    return np.column_stack([v[:, 0], v[:, 2], -v[:, 1]])


def mesh(verts, faces, rgba, name):
    m = trimesh.Trimesh(to_gltf(verts), np.asarray(faces), process=False)
    m.visual = trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(
        name=name, baseColorFactor=rgba, roughnessFactor=0.9, metallicFactor=0.0, doubleSided=False))
    m.metadata["name"] = name
    return m


def terrain_mesh(t):
    xs = t.x0 + np.arange(t.nx) * CELL
    ys = t.y0 + np.arange(t.ny) * CELL
    X, Y = np.meshgrid(xs, ys)
    v = np.column_stack([X.ravel(), Y.ravel(), t.h.ravel()])
    i = np.arange((t.ny - 1) * t.nx).reshape(t.ny - 1, t.nx)[:, :-1].ravel()
    f = np.concatenate([np.column_stack([i, i + 1, i + t.nx + 1]), np.column_stack([i, i + t.nx + 1, i + t.nx])])
    return mesh(v, f, [0.47, 0.5, 0.33, 1], "M_Terrain")


def building_meshes(buildings):
    groups = {"M_Wall": ([], [], [0.9, 0.87, 0.8, 1]), "M_RoofTile": ([], [], [0.67, 0.3, 0.2, 1]),
              "M_RoofFlat": ([], [], [0.8, 0.8, 0.78, 1])}

    def add(g, vs, fs):
        V, F, _ = groups[g]
        o = sum(len(a) for a in V)
        V.append(np.asarray(vs, dtype=float)); F.append(np.asarray(fs) + o)

    for b in buildings:
        ring = np.asarray(b["poly"], dtype=float)
        n = len(ring)
        z0, z1 = b["ground_min"] - 0.6, b["ground"] + b["height"]
        wall_v = np.vstack([np.column_stack([ring, np.full(n, z0)]), np.column_stack([ring, np.full(n, z1)])])
        j = (np.arange(n) + 1) % n
        i = np.arange(n)
        add("M_Wall", wall_v, np.concatenate([np.column_stack([i, j, j + n]), np.column_stack([i, j + n, i + n])]))
        tri = earcut.triangulate_float64(ring, np.array([n], dtype=np.uint32)).reshape(-1, 3)
        roof = "M_RoofTile" if b["roof"] == "tile" else "M_RoofFlat"
        if b["roof"] == "tile":     # simple hipped-look: raise the centroid
            c = ring.mean(axis=0)
            top = np.vstack([np.column_stack([ring, np.full(n, z1)]), [[c[0], c[1], z1 + 1.8]]])
            add(roof, top, np.column_stack([i, j, np.full(n, n)]))
        else:
            add(roof, np.column_stack([ring, np.full(n, z1)]), tri)
    return [mesh(np.vstack(V), np.vstack(F), c, k) for k, (V, F, c) in groups.items() if V]


def densify(pts, step=3.0):
    out = [pts[0]]
    for a, b in zip(pts[:-1], pts[1:]):
        d = math.hypot(b[0] - a[0], b[1] - a[1])
        k = max(1, int(math.ceil(d / step)))
        out += [(a[0] + (b[0] - a[0]) * s / k, a[1] + (b[1] - a[1]) * s / k) for s in range(1, k + 1)]
    return np.asarray(out)


def ribbon(pts, width, terrain, lift):
    p = densify(pts)
    d = np.gradient(p, axis=0)
    d /= np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-6)
    nrm = np.column_stack([-d[:, 1], d[:, 0]]) * width / 2
    left, right = p + nrm, p - nrm
    zc = terrain.at(p[:, 0], p[:, 1]) + lift      # flat cross-section at the centre-line height
    v = np.vstack([np.column_stack([left, zc]), np.column_stack([p, zc]), np.column_stack([right, zc])])
    n = len(p)
    i = np.arange(n - 1)
    f = [np.column_stack([i, i + n, i + 1]), np.column_stack([i + 1, i + n, i + n + 1]),
         np.column_stack([i + n, i + 2 * n, i + n + 1]), np.column_stack([i + n + 1, i + 2 * n, i + 2 * n + 1])]
    return v, np.concatenate(f)


def disc(c, radius, z, seg=14):
    a = np.linspace(0, 2 * math.pi, seg, endpoint=False)
    v = np.vstack([[c[0], c[1], z], np.column_stack([c[0] + radius * np.cos(a), c[1] + radius * np.sin(a), np.full(seg, z)])])
    i = np.arange(seg)
    return v, np.column_stack([np.zeros(seg, int), 1 + i, 1 + (i + 1) % seg])


def road_meshes(roads, terrain):
    groups = {"M_Asphalt": ([], [], [0.2, 0.2, 0.22, 1]), "M_Sidewalk": ([], [], [0.68, 0.66, 0.62, 1]),
              "M_Path": ([], [], [0.74, 0.69, 0.58, 1])}

    def add(g, v, f):
        V, F, _ = groups[g]
        o = sum(len(a) for a in V)
        V.append(v); F.append(f + o)

    for r in roads:
        if r["kind"] in ("tertiary", "residential"):
            add("M_Sidewalk", *ribbon(r["pts"], r["width"] + 3.6, terrain, 0.10))
        g, lift = ("M_Asphalt", 0.16) if r["drivable"] else ("M_Path", 0.12)
        add(g, *ribbon(r["pts"], r["width"], terrain, lift))
        for k in (0, -1):               # round caps hide the gaps at joins
            c = r["pts"][k]
            add(g, *disc(c, r["width"] / 2, float(terrain.at(c[0], c[1])) + lift))
    return [mesh(np.vstack(V), np.vstack(F), c, k) for k, (V, F, c) in groups.items() if V]


# ---------------------------------------------------------------- exports
def export_heightmap(t, out):
    """Square 1009x1009, 2 m/px, centred on the terrain centre. UE: v = 32768 + h_m*128 (Z scale 100)."""
    cx = t.x0 + (t.nx - 1) * CELL / 2
    cy = t.y0 + (t.ny - 1) * CELL / 2
    n, res = 1009, 2.0
    xs = cx + (np.arange(n) - (n - 1) / 2) * res
    ys = cy - (np.arange(n) - (n - 1) / 2) * res       # image row 0 = north
    X, Y = np.meshgrid(xs, ys)
    v = np.clip(32768 + t.at(X, Y) * 128, 0, 65535).astype(np.uint16)
    Image.fromarray(v).save(out / "heightmap_1009.png")
    meta = {"size": n, "metres_per_pixel": res, "centre_local_m": [round(cx, 2), round(cy, 2)],
            "unreal": {"scale_xy": res * 100, "scale_z": 100,
                       "note": "height_cm = (value-32768)*100/128; landscape actor location = centre, in cm, Y flipped (UE Y = -north)"},
            "elevation_at_origin_m_asl": round(t.abs0, 2)}
    (out / "heightmap.json").write_text(json.dumps(meta, indent=2))


def export_svg(world, t, out):
    x0, y0 = t.x0, t.y0
    W, H = (t.nx - 1) * CELL, (t.ny - 1) * CELL
    P = lambda p: f"{p[0] - x0:.1f},{H - (p[1] - y0):.1f}"
    s = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W:.0f} {H:.0f}" width="{W:.0f}" height="{H:.0f}">',
         f'<rect width="{W:.0f}" height="{H:.0f}" fill="#e9e5d6"/>']
    col = {"park": "#b9d8a0", "garden": "#b9d8a0", "playground": "#d9e8a8", "pitch": "#9fce9f", "green": "#c5d9ad", "parking": "#d3d3d3"}
    for a in world["areas"]:
        s.append(f'<polygon points="{" ".join(P(p) for p in a["poly"])}" fill="{col.get(a["kind"], "#ddd")}"/>')
    for r in sorted(world["roads"], key=lambda r: r["drivable"]):
        c = "#ffffff" if r["drivable"] else "#c9a06a"
        s.append(f'<polyline points="{" ".join(P(p) for p in r["pts"])}" fill="none" stroke="#8a8a8a" stroke-width="{r["width"] + 1:.1f}" stroke-linecap="round"/>'
                 f'<polyline points="{" ".join(P(p) for p in r["pts"])}" fill="none" stroke="{c}" stroke-width="{r["width"]:.1f}" stroke-linecap="round"/>')
    for b in world["buildings"]:
        s.append(f'<polygon points="{" ".join(P(p) for p in b["poly"])}" fill="{"#c9684f" if b["roof"] == "tile" else "#bdb8ae"}" stroke="#6b5b53" stroke-width="0.3"/>')
    seen = set()
    for r in world["roads"]:
        if r["name"] and r["drivable"] and r["name"] not in seen:
            seen.add(r["name"]); m = r["pts"][len(r["pts"]) // 2]
            s.append(f'<text x="{m[0] - x0:.1f}" y="{H - (m[1] - y0):.1f}" font-size="11" font-family="sans-serif" fill="#333" text-anchor="middle">{r["name"]}</text>')
    s.append(f'<circle cx="{-x0:.1f}" cy="{H + y0:.1f}" r="7" fill="#e11" stroke="#fff" stroke-width="2"/>'
             f'<text x="{-x0 + 11:.1f}" y="{H + y0 + 4:.1f}" font-size="13" font-family="sans-serif" font-weight="bold" fill="#b00">ארבל 27</text></svg>')
    (out / "preview.svg").write_text("\n".join(s), encoding="utf-8")


def main():
    bounds, nodes, node_tags, ways = load_osm(ROOT / "data" / "arbel_full.osm")
    terrain = Terrain(bounds)
    buildings, roads, areas, points = classify(ways, node_tags, nodes, terrain)
    road_graph(roads)
    carve_roads(roads, terrain)
    for b in buildings:
        zs = terrain.at([p[0] for p in b["poly"]], [p[1] for p in b["poly"]])
        b["ground"], b["ground_min"] = round(float(zs.mean()), 2), round(float(zs.min()), 2)
    trees = scatter_trees(buildings, roads, areas, terrain)
    for p in points + trees:
        p["z"] = round(float(terrain.at(p["x"], p["y"])), 2)
    for r in roads:
        r["z"] = [round(float(z), 2) for z in terrain.at([p[0] for p in r["pts"]], [p[1] for p in r["pts"]])]
    world = {
        "meta": {"place": "Alfei Menashe - Arbel street slice", "origin_latlon": HOME, "origin_note": "Arbel 27",
                 "units": "metres; x east, y north, z up relative to origin ground",
                 "origin_elevation_m_asl": round(terrain.abs0, 2),
                 "attribution": "Map data (c) OpenStreetMap contributors (ODbL). Elevation: Mapzen terrain tiles (SRTM)."},
        "terrain": {"x0": terrain.x0, "y0": terrain.y0, "cell": CELL, "nx": terrain.nx, "ny": terrain.ny,
                    "h_cm": [int(round(v * 100)) for v in terrain.h.ravel()]},
        "buildings": buildings, "roads": roads, "areas": areas, "points": points, "trees": trees}
    (ROOT / "data" / "world.json").write_text(json.dumps(world, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    cdir = ROOT / "data" / "csv"; cdir.mkdir(exist_ok=True)
    with open(cdir / "buildings.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f); w.writerow(["Name", "CentreX_cm", "CentreY_cm", "Ground_cm", "Height_cm", "Floors", "Roof", "Kind", "Area_m2", "HeightSource", "Footprint"])
        for b in buildings:
            c = np.mean(b["poly"], axis=0)       # Unreal: X = east, Y = -north (left-handed), cm
            w.writerow([f"B_{b['id']}", round(c[0] * 100), round(-c[1] * 100), round(b["ground"] * 100), round(b["height"] * 100),
                        b["floors"], b["roof"], b["kind"], b["area"], b["height_source"],
                        ";".join(f"{round(x * 100)} {round(-y * 100)}" for x, y in b["poly"])])
    with open(cdir / "roads.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f); w.writerow(["Name", "Kind", "StreetName", "StreetNameEn", "Width_cm", "OneWay", "Drivable", "Points"])
        for r in roads:
            w.writerow([f"R_{r['id']}", r["kind"], r["name"], r["name_en"], round(r["width"] * 100), int(r["oneway"]), int(r["drivable"]),
                        ";".join(f"{round(p[0] * 100)} {round(-p[1] * 100)} {round(z * 100)}" for p, z in zip(r["pts"], r["z"]))])
    with open(cdir / "points.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f); w.writerow(["Name", "Kind", "Species", "X_cm", "Y_cm", "Z_cm", "Scale", "Procedural"])
        for i, p in enumerate(points + trees):
            w.writerow([f"P_{i}", p["kind"], p.get("species", ""), round(p["x"] * 100), round(-p["y"] * 100), round(p["z"] * 100), p.get("s", 1), int(p.get("procedural", False))])

    exp = ROOT / "export"; exp.mkdir(exist_ok=True)
    for name, meshes in (("terrain", [terrain_mesh(terrain)]), ("buildings", building_meshes(buildings)), ("roads", road_meshes(roads, terrain))):
        sc = trimesh.Scene()
        for m in meshes:
            sc.add_geometry(m, geom_name=m.metadata["name"], node_name=m.metadata["name"])
        (exp / f"{name}.glb").write_bytes(sc.export(file_type="glb"))
    export_heightmap(terrain, exp)
    docs = ROOT / "docs"; docs.mkdir(exist_ok=True)
    export_svg(world, terrain, docs)

    named = {}
    for r in roads:
        if r["name"] and r["drivable"]:
            named[r["name"]] = named.get(r["name"], 0) + LineString(r["pts"]).length
    guess = sum(b["height_source"] == "guess" for b in buildings)
    hr = terrain.h
    q = [f"# Data quality report - Arbel slice", "",
         f"- Area: {(terrain.nx - 1) * CELL:.0f} x {(terrain.ny - 1) * CELL:.0f} m, origin (0,0) = Arbel 27 ({HOME[0]}, {HOME[1]}), ground {terrain.abs0:.0f} m above sea level.",
         f"- Terrain: relief {hr.min():.1f} .. {hr.max():.1f} m relative to origin. Source is SRTM (~30 m), smoothed. Good for hills, NOT for retaining walls / terraces / exact kerbs.",
         f"- Buildings: {len(buildings)}. Height known from OSM: {len(buildings) - guess}. **Height guessed: {guess}** (1-2 floors by rule). Roof type is guessed for all.",
         f"- Roads: {len(roads)} ways, {sum(r['drivable'] for r in roads)} drivable, {sum(LineString(r['pts']).length for r in roads if r['drivable']) / 1000:.2f} km drivable.",
         f"- Arbel street length in data: {named.get('ארבל', 0):.0f} m.",
         f"- Named streets: {', '.join(f'{k} ({v:.0f} m)' for k, v in sorted(named.items(), key=lambda kv: -kv[1]))}.",
         f"- Areas: {len(areas)} (parks, playgrounds, pitches, parking). Points from OSM: {len(points)} (bus stops, crossings, benches).",
         f"- Trees: {len(trees)} **procedurally scattered** (OSM has no individual trees here). Positions are not real.",
         f"- House numbers in OSM: {sum('addr:housenumber' in t for t in node_tags.values())} nodes only, so addresses cannot be placed automatically.",
         "", "## Gaps to fix by hand (in order of impact)",
         "1. Building heights and roof shapes (walk the street / photos, then tag in OSM or override in data/overrides.json).",
         "2. Fences, walls, gates, driveways, garden layout: not in OSM at all.",
         "3. Sidewalk geometry is synthesized as a constant-width strip along residential and tertiary roads.",
         "4. Fine terrain (terraces, retaining walls) needs a better DEM or manual sculpting in the Unreal landscape."]
    (docs / "data_quality.md").write_text("\n".join(q), encoding="utf-8")
    print("\n".join(q[2:11]))


if __name__ == "__main__":
    main()
