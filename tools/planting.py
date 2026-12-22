"""Shrubs where they would really grow, and electricity poles.

shrubs(): hedgerows of oleander along the main roads, low flowering shrubs beside park paths, round clipped shrubs at car parks and
public buildings, and clumps of wild shrubs on the hills. Shrubs inside house gardens are planted by the game itself (web/index.html),
because only the game knows where gates, drives and terraces are.
wild(): which wild shrub stands at a spot, from the slope, the dampness and the greenness.
poles(): OpenStreetMap knows 17 poles west and north of Kochav Yair; they stand where they are mapped. A line along the main roads is an
estimate: most cables in both towns are underground and nothing about them is mapped.
"""
import math
import numpy as np
from shapely import contains_xy, prepare
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import linemerge, unary_union

import build_world as bw

TREES = ["almond", "fig", "mulberry", "bauhinia", "redbud", "tipuana", "melia", "grevillea", "casuarina", "acaciaBlue", "avocado", "loquat", "plane", "terebinth", "bottlebrush"]
SHRUBS = ["oleander", "rosemary", "lantana", "hibiscus", "pittosporum", "lentisk", "sira", "broom", "cistus", "reed"]
WILD = {"lentisk", "sira", "broom", "cistus", "reed", "bushRound"}


def h(*k):
    return bw.h01("|".join(map(str, k)))


class Near:
    """Is anything nearer than d? Points in a 4 m grid."""
    def __init__(self):
        self.g = {}

    def add(self, x, y):
        self.g.setdefault((int(x // 4), int(y // 4)), []).append((x, y))

    def hit(self, x, y, d):
        i, j, n = int(x // 4), int(y // 4), int(d // 4) + 1
        return any((q[0] - x) ** 2 + (q[1] - y) ** 2 < d * d for a in range(i - n, i + n + 1) for b in range(j - n, j + n + 1) for q in self.g.get((a, b), ()))


def wild(terrain, x, y, forest, green, rng):
    """One species per spot. North slopes keep their water: mastic and rockrose. Dry south slopes: thorny burnet. Reeds stand in the wadi beds."""
    at, e = terrain.at, 7.0
    gy = (at(x, y + e) - at(x, y - e)) / (2 * e)
    ring = [at(x + 28 * math.cos(a), y + 28 * math.sin(a)) for a in np.arange(8) * math.pi / 4]
    hollow = np.mean(ring, axis=0) - at(x, y); across = np.minimum.reduce([np.minimum(ring[k], ring[k + 4]) for k in range(4)]) - at(x, y)
    kinds = np.array(["lentisk", "cistus", "broom", "sira", "bushRound"]); out = np.empty(len(x), dtype=object)
    for i in range(len(x)):
        if hollow[i] > 1.5 and across[i] < 0.6 and green[i] > 0.22 and rng.random() < 0.6:
            out[i] = "reed"; continue
        p = [0.45, 0.25, 0.1, 0.1, 0.1] if forest[i] else [0.4, 0.2, 0.18, 0.12, 0.1] if gy[i] < -0.04 else [0.1, 0.07, 0.15, 0.45, 0.23] if gy[i] > 0.04 or green[i] < 0.2 else [0.24, 0.13, 0.17, 0.28, 0.18]
        out[i] = kinds[rng.choice(5, p=p)]
    return out


def along(line, step, start=0.0, end=0.0):
    """Points every step metres with the unit normal to the left."""
    d = start
    while d < line.length - end:
        a, b = line.interpolate(max(0, d - 0.4)), line.interpolate(min(line.length, d + 0.4)); l = math.hypot(b.x - a.x, b.y - a.y) or 1
        p = line.interpolate(d); yield d, p.x, p.y, -(b.y - a.y) / l, (b.x - a.x) / l
        d += step


def shrubs(terrain, buildings, roads, areas, trees):
    """[x, y, scale, species] for the public ground of the town. trees: Near with every tree that already stands."""
    polys = [Polygon(b["poly"]) for b in buildings]
    homes = unary_union([p.buffer(14) for p, b in zip(polys, buildings) if b["kind"] == "house"])
    lines = [(r, LineString(r["pts"])) for r in roads]
    no = unary_union([p.buffer(0.9) for p in polys] + [ls.buffer(r["width"] / 2 + (2.4 if r["kind"] in ("tertiary", "residential") else 0.75)) for r, ls in lines]
                     + [Polygon(a["poly"]).buffer(0.6) for a in areas if a["kind"] in ("parking", "pitch", "pool", "water", "playground", "track") and len(a["poly"]) >= 3])
    parks = unary_union([Polygon(a["poly"]).buffer(0) for a in areas if a["kind"] in ("park", "green", "playground", "school", "dog_park", "cemetery", "sports") and len(a["poly"]) >= 3])
    for g in (homes, no, parks):
        prepare(g)
    x0, y0, x1, y1 = terrain.x0 + 8, terrain.y0 + 8, terrain.x1 - 8, terrain.y1 - 8; mine, out = Near(), []

    def put(x, y, s, sp, gap, yard=False):
        if not (x0 < x < x1 and y0 < y < y1) or contains_xy(no, x, y) or (not yard and contains_xy(homes, x, y)) or trees.hit(x, y, 1.3) or mine.hit(x, y, gap):
            return False
        mine.add(x, y); out.append((x, y, s, sp)); return True
    for r, ls in lines:
        if ls.length < 12 or r.get("rb"):
            continue
        if r["kind"] == "tertiary":            # oleander along the main roads, with openings
            for side in (1, -1):
                for d, x, y, nx, ny in along(ls, 2.3, 5, 5):
                    if h(r["id"], side, int(d // 30)) < 0.55:
                        o = side * (r["width"] / 2 + 3.6 + 0.4 * h(r["id"], d)); put(x + nx * o, y + ny * o, 0.85 + 0.4 * h(d, side, r["id"]), "oleander", 1.8)
        elif not r["drivable"] and r["kind"] in ("footway", "path"):            # beds beside the park paths
            for side in (1, -1):
                sp = ("rosemary", "lantana", "pittosporum", "rosemary")[int(h(r["id"], side, "sp") * 4)]
                for d, x, y, nx, ny in along(ls, 1.15 if sp != "pittosporum" else 1.9, 2, 2):
                    if h(r["id"], side, int(d // 11), "bed") < 0.38 and contains_xy(parks, x, y):
                        o = side * (r["width"] / 2 + 1.05); put(x + nx * o, y + ny * o, 0.85 + 0.35 * h(d, side, r["id"]), sp, 0.9, True)
    for k, a in enumerate(areas):            # the edges of car parks
        if a["kind"] != "parking" or len(a["poly"]) < 3:
            continue
        ring = Polygon(a["poly"]).buffer(0).buffer(1.3, join_style=2)
        for g in getattr(ring, "geoms", [ring]):
            for d, x, y, nx, ny in along(LineString(g.exterior.coords), 1.7):
                if h("lot", k, int(d // 14)) < 0.6:
                    put(x, y, 0.9 + 0.3 * h("lot", k, d), "pittosporum" if h("lot", k) < 0.6 else "rosemary", 1.3)
    for b, p in zip(buildings, polys):            # beds under the walls of public buildings; the middle of the longest wall has the door
        if b["kind"] in ("house", "shed", "greenhouse", "roof", "industrial") or p.area < 120:
            continue
        q = list(p.exterior.coords); edges = sorted(zip(q[:-1], q[1:]), key=lambda e: -math.dist(*e))
        for n, (u, v) in enumerate(edges[:6]):
            ls = LineString([u, v]); sp = ("pittosporum", "lantana", "hibiscus", "rosemary")[int(h(b["id"], n) * 4)]
            if ls.length < 6 or h(b["id"], n, "bed") > 0.6:
                continue
            for d, x, y, nx, ny in along(ls, 1.5, 1.2, 1.2):
                if n < 2 and abs(d - ls.length / 2) < 3.2:
                    continue
                for s in (1, -1):
                    X, Y = x + nx * s * 1.25, y + ny * s * 1.25
                    if not p.contains(Point(X, Y)):
                        put(X, Y, 0.85 + 0.3 * h(b["id"], n, d), sp, 1.1, True)
    return out


def poles(mapped, terrain, buildings, roads):
    """{"poles": [[x, y, kind, transformer], ...], "wires": [[i, j], ...]}; kind 0: mapped, wood; 1: estimated, concrete."""
    P, W = [], []; x0, y0, x1, y1 = terrain.x0 + 5, terrain.y0 + 5, terrain.x1 - 5, terrain.y1 - 5
    solid = unary_union([Polygon(b["poly"]).buffer(2.5) for b in buildings if b["kind"] != "roof"]); prepare(solid)
    for x, y in sorted(mapped):
        if x0 < x < x1 and y0 < y < y1:
            P.append([x, y, 0, 0])
    # mapped poles: the shortest tree that joins them, spans up to 175 m (the poles between are missing on the map)
    left, tree = set(range(1, len(P))), {0} if P else set()
    while left:
        d, i, j = min((math.dist(P[i][:2], P[j][:2]), i, j) for i in tree for j in left)
        if d < 175:
            W.append([i, j])
        tree.add(j); left.discard(j)
    n0 = len(P); drv = unary_union([LineString(r["pts"]).buffer(r["width"] / 2 + 1.2) for r in roads if r["drivable"]]); prepare(drv)
    homes = unary_union([Polygon(b["poly"]).buffer(12) for b in buildings if b["kind"] == "house"]); prepare(homes)
    main = [r for r in roads if r["kind"] == "tertiary" and not r.get("rb")]
    if main:
        g = linemerge([LineString(r["pts"]) for r in main]); wide = max(r["width"] for r in main)
        for ls in sorted(getattr(g, "geoms", [g]), key=lambda q: -q.length):
            if ls.length < 90:
                continue
            best = None
            for side in (1, -1):            # the side with fewer houses
                run = []
                for d, x, y, nx, ny in along(ls, 41, 14, 8):
                    for dd in (wide / 2 + 3.1, wide / 2 + 4.6):
                        X, Y = x + nx * side * dd, y + ny * side * dd
                        if x0 < X < x1 and y0 < Y < y1 and not contains_xy(drv, X, Y) and not contains_xy(homes, X, Y) and not contains_xy(solid, X, Y) and all(math.dist((X, Y), q[:2]) > 27 for q in P):
                            run.append((d, X, Y)); break
                if best is None or len(run) > len(best):
                    best = run
            prev = None
            for k, (d, X, Y) in enumerate(best):
                P.append([X, Y, 1, 1 if k % 7 == 3 else 0]); i = len(P) - 1
                if prev is not None and d - prev[0] < 90 and not solid.intersects(LineString([P[prev[1]][:2], (X, Y)])):
                    W.append([prev[1], i])
                prev = (d, i)
    used = {i for w in W for i in w}; keep = [i for i in range(len(P)) if i < n0 or i in used]; at = {i: k for k, i in enumerate(keep)}
    # cabinets on the pavement of the housing streets, close to the garden walls
    cab = []
    for r in roads:
        if r["kind"] != "residential" or r.get("rb"):
            continue
        ls = LineString(r["pts"]); side = 1 if h(r["id"], "cab") < 0.5 else -1
        for d, x, y, nx, ny in along(ls, 95, 18 + 30 * h(r["id"], "c0"), 12):
            X, Y = x + nx * side * (r["width"] / 2 + 1.62), y + ny * side * (r["width"] / 2 + 1.62)
            if x0 < X < x1 and y0 < Y < y1 and not contains_xy(drv, X, Y) and not contains_xy(solid, X, Y):
                cab.append([round(X, 1), round(Y, 1), round(math.atan2(-ny * side, -nx * side), 2)])
    print(f"power: {n0} mapped poles, {len(keep) - n0} estimated, {len(W)} spans, {len(cab)} cabinets")
    return {"poles": [[round(P[i][0], 1), round(P[i][1], 1), P[i][2], P[i][3]] for i in keep], "mapped": n0, "wires": [[at[a], at[b]] for a, b in W], "cabinets": cab}
