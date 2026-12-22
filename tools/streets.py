#!/usr/bin/env python3
"""Streets as they are built: smooth bends, true circles for roundabouts, rounded kerb corners, pavements with kerb stones, road markings,
paved park paths, and the fence with its patrol road around the town.

smooth(roads, points)   works on the road lines, before the ground is graded
perimeter(world parts)  the fence line and the patrol road (an estimate, see docs/terrain.md)
build(world, path)      writes worlds/<id>_streets.bin (whole numbers in cm, each one stored as the difference to the one before, then deflated): flat areas cut along the ground triangles, kerb lines and fence lines
"""
import json
import math
import struct
import zlib
from collections import Counter, defaultdict

import numpy as np
import shapely
from shapely.geometry import LineString, MultiPoint, Point, Polygon, box
from shapely.ops import linemerge, substring, unary_union
from shapely.strtree import STRtree

STREET = ("tertiary", "residential")
WALK = 1.9            # width of a pavement
KERB = {"grey": 0, "redwhite": 1, "bluewhite": 2, "redyellow": 3, "low": 4, "edge": 5, "island": 6, "blackwhite": 7}


def rnd2(p):
    return [round(float(p[0]), 2), round(float(p[1]), 2)]


def geoms(g, kind="Polygon"):
    return [q for q in getattr(g, "geoms", [g]) if q.geom_type == kind and not q.is_empty]


def circle_of(pts):
    p = np.array(pts[:-1]); A = np.c_[2 * p, np.ones(len(p))]; s = np.linalg.lstsq(A, (p ** 2).sum(1), rcond=None)[0]
    return s[0], s[1], math.sqrt(s[2] + s[0] ** 2 + s[1] ** 2)


def smooth(roads, points, places=()):
    """Roundabouts become circles, bends become arcs. Points shared by two roads stay shared."""
    use = Counter(tuple(q) for r in roads for q in {tuple(p) for p in r["pts"]}); move = {}
    for r in roads:
        if not r.get("rb") or r["pts"][0] != r["pts"][-1] or len(r["pts"]) < 6:
            continue
        cx, cy, R = circle_of(r["pts"]); d = [abs(math.dist((cx, cy), q) - R) for q in r["pts"]]
        if max(d) > 0.3 * R:
            continue
        ang = [math.atan2(q[1] - cy, q[0] - cx) for q in r["pts"][:-1]]; ccw = sum(math.sin(b - a) for a, b in zip(ang, ang[1:] + ang[:1])) > 0
        fixed = []
        for q, a in zip(r["pts"][:-1], ang):
            if use[tuple(q)] > 1:
                n = rnd2((cx + R * math.cos(a), cy + R * math.sin(a))); move[tuple(q)] = n; fixed.append((a, n))
        n = max(20, int(2 * math.pi * R / 2.2)); a0 = fixed[0][0] if fixed else 0.0; s = 1 if ccw else -1
        ring = [(0.0, fixed[0][1])] if fixed else []
        off = sorted(((s * (a - a0)) % (2 * math.pi), p) for a, p in fixed[1:]); step = 2 * math.pi / n
        grid = [k * step for k in range(0 if not fixed else 1, n)]
        ring += off + [(g, rnd2((cx + R * math.cos(a0 + s * g), cy + R * math.sin(a0 + s * g)))) for g in grid if all(abs(g - o[0]) > step * 0.45 for o in off)]
        ring.sort(key=lambda q: q[0]); r["pts"] = [p for _, p in ring] + [ring[0][1]]; r["ring"] = [round(cx, 2), round(cy, 2), round(R, 2)]
    fuel = [(p["x"], p["y"]) for p in places if p["k"] == "fuel"]            # the lanes of a petrol station stay as mapped: the pumps stand along them
    for r in roads:
        if r.get("ring") or (r["kind"] == "service" and any(LineString(r["pts"]).distance(Point(f)) < 40 for f in fuel)):
            r["pts"] = [move.get(tuple(q), q) for q in r["pts"]] if not r.get("ring") else r["pts"]
            continue
        P = [move.get(tuple(q), q) for q in r["pts"]]; out = [P[0]]; want = {"tertiary": 22, "residential": 14, "service": 7, "track": 9}.get(r["kind"], 4)
        for k in range(1, len(P) - 1):
            a, b, c = P[k - 1], P[k], P[k + 1]; la, lc = math.dist(a, b), math.dist(b, c)
            if use[tuple(r["pts"][k])] > 1 or r["kind"] == "steps" or min(la, lc) < 0.8:
                out.append(b); continue
            u, v = ((a[0] - b[0]) / la, (a[1] - b[1]) / la), ((c[0] - b[0]) / lc, (c[1] - b[1]) / lc); th = math.pi - math.acos(max(-1, min(1, u[0] * v[0] + u[1] * v[1])))
            if th < 0.1 or th > 2.6:
                out.append(b); continue
            t = min(want * math.tan(th / 2), 0.47 * la, 0.47 * lc); m = max(2, int(th / 0.2) + 1)
            s, e = (b[0] + u[0] * t, b[1] + u[1] * t), (b[0] + v[0] * t, b[1] + v[1] * t); R = t / math.tan(th / 2)
            bis = (u[0] + v[0], u[1] + v[1]); L = math.hypot(*bis) or 1; h = R / math.cos(th / 2); o = (b[0] + bis[0] / L * h, b[1] + bis[1] / L * h)
            a0, a1 = math.atan2(s[1] - o[1], s[0] - o[0]), math.atan2(e[1] - o[1], e[0] - o[0]); da = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
            out += [rnd2((o[0] + R * math.cos(a0 + da * i / m), o[1] + R * math.sin(a0 + da * i / m))) for i in range(m + 1)]
        out.append(P[-1]); r["pts"] = [q for i, q in enumerate(out) if i == 0 or math.dist(q, out[i - 1]) > 0.05] if len(out) > 2 else out
    drv = [(r, LineString(r["pts"])) for r in roads if r["drivable"]]; tree = STRtree([q[1] for q in drv])
    for p in points:            # a mapped crossing sits on its street
        if p["kind"] == "crossing":
            ls = drv[int(tree.nearest(Point(p["x"], p["y"])))][1]; q = ls.interpolate(ls.project(Point(p["x"], p["y"])))
            if q.distance(Point(p["x"], p["y"])) < 5:
                p["x"], p["y"] = round(q.x, 2), round(q.y, 2)


def perimeter(own, buildings, roads, walls, terrain):
    """The town's own fence and the patrol road inside it. OpenStreetMap has neither, so the line is an estimate: it follows the outermost
    houses and streets at a distance. Where a mapped track already runs there, that track is the patrol road."""
    shapely.prepare(own); mapped = unary_union([LineString(w["pts"]).buffer(60) for w in walls if w["kind"] == "fence" and LineString(w["pts"]).length > 150])
    own = [q for q in [Polygon(b["poly"]).buffer(0) for b in buildings if not b.get("bg") and b["kind"] != "shed"] + [LineString(r["pts"]).buffer(5) for r in roads if r["kind"] == "residential"] if own.contains(q.centroid)]
    grow = unary_union(own).buffer(100).buffer(-62); x0, y0, x1, y1 = terrain.x0 + 25, terrain.y0 + 25, terrain.x1 - 25, terrain.y1 - 25; frame = box(x0, y0, x1, y1)
    parts = sorted(geoms(grow), key=lambda g: -g.area); town = [Polygon(g.exterior) for g in parts if g.area > max(12e4, 0.15 * parts[0].area)]
    if not town:
        return [], []
    solid = unary_union([p.buffer(9) for p in own]); fences, patrol = [], []
    drv = [LineString(r["pts"]) for r in roads]; near = unary_union([LineString(r["pts"]).buffer(11) for r in roads if r["kind"] in ("track", "tertiary", "residential", "service")])
    big = unary_union([LineString(r["pts"]).buffer(r["width"] / 2 + 2.4) for r in roads if r["drivable"]]); small = unary_union([LineString(r["pts"]).buffer(r["width"] / 2 + 0.6) for r in roads if not r["drivable"]])
    beside = unary_union([LineString(r["pts"]).buffer(16) for r in roads if r["kind"] == "tertiary"])            # no fence along the main road itself
    for g in town:
        ring = Polygon(g.simplify(9).exterior).buffer(-14).buffer(28).buffer(-14); ring = max(geoms(ring), key=lambda q: q.area)
        line = LineString(ring.simplify(0.4).exterior.coords)
        inner = ring.buffer(-5.5); inner = LineString(max(geoms(inner), key=lambda q: q.area).simplify(0.3).exterior.coords)
        for q in geoms(line.intersection(frame).difference(big).difference(small).difference(solid).difference(mapped), "LineString") + sum((geoms(m, "LineString") for m in geoms(line.intersection(frame).difference(big).difference(small).difference(solid).difference(mapped), "MultiLineString")), []):
            if q.length > 6 and q.intersection(beside).length < 0.5 * q.length:
                fences.append({"kind": "town", "pts": [rnd2(p) for p in q.coords]})
        d = inner.intersection(frame).difference(near).difference(solid).difference(mapped)
        d = linemerge(d) if d.geom_type == "MultiLineString" else d
        for q in geoms(d, "LineString"):
            if q.length > 60:
                patrol.append({"id": f"patrol{len(patrol)}", "kind": "track", "name": "", "oneway": False, "width": 3.4, "drivable": False, "patrol": 1, "pts": [rnd2(p) for p in q.simplify(0.3).coords]})
    for w in walls:            # the separation barrier is mapped: use its real line
        L = LineString(w["pts"]).length
        if L < 150 or w["kind"] not in ("fence", "wall"):
            continue
        ls = LineString(w["pts"]).intersection(frame).difference(big)
        for q in geoms(ls, "LineString"):
            if q.length > 8:
                fences.append({"kind": "barrier" if w["kind"] == "fence" else "wall", "pts": [rnd2(p) for p in q.coords]})
        if w["kind"] == "fence":
            hub = MultiPoint([p for g in town for p in g.exterior.coords]).centroid
            for q in geoms(LineString(w["pts"]).simplify(1.5).intersection(frame), "LineString"):
                sides = [q.offset_curve(s) for s in (7, -7)]; side = min((s for s in sides if not s.is_empty), key=lambda s: s.distance(hub), default=None)
                if side is None:
                    continue
                e = side.difference(near).difference(solid); e = linemerge(e) if e.geom_type == "MultiLineString" else e
                for k in geoms(e, "LineString"):
                    if k.length > 60:
                        patrol.append({"id": f"patrol{len(patrol)}", "kind": "track", "name": "", "oneway": False, "width": 4.0, "drivable": False, "patrol": 2, "pts": [rnd2(p) for p in k.simplify(0.4).coords]})
    return fences, patrol


# ------------------------------------------------------------------------------------------------ flat areas, cut along the ground triangles
def tiles_of(g, size=60.0):
    out = []
    for p in geoms(g):
        x0, y0, x1, y1 = p.bounds
        xs, ys = np.arange(math.floor(x0 / size), math.ceil(x1 / size)), np.arange(math.floor(y0 / size), math.ceil(y1 / size))
        shapely.prepare(p)
        for i in xs:
            for j in ys:
                b = box(i * size, j * size, (i + 1) * size, (j + 1) * size)
                if p.intersects(b):
                    out += geoms(p.intersection(b))
    return out


def cut(g, T):
    """Triangles of the area g; each one lies inside a single ground triangle, so the area hugs the ground."""
    x0, y0, C = T["x0"], T["y0"], T["cell"]; tris = []
    for p in tiles_of(g):
        a, b, c, d = p.bounds; I, J = np.meshgrid(np.arange(math.floor((a - x0) / C), math.floor((c - x0) / C) + 1), np.arange(math.floor((b - y0) / C), math.floor((d - y0) / C) + 1)); X, Y = x0 + I.ravel() * C, y0 + J.ravel() * C
        lo = np.stack([np.c_[X, Y], np.c_[X + C, Y], np.c_[X + C, Y + C], np.c_[X, Y]], 1); hi = np.stack([np.c_[X, Y], np.c_[X + C, Y + C], np.c_[X, Y + C], np.c_[X, Y]], 1); cs = np.concatenate([lo, hi])
        cells = shapely.polygons(cs); shapely.prepare(p); full = shapely.contains_properly(p, cells); hit = shapely.intersects(p, cells) & ~full
        tris.append(cs[full][:, :3])
        for q in shapely.intersection(cells[hit], p):
            for h in geoms(q):
                if h.area < 0.0008:
                    continue
                co = np.array(h.exterior.coords)[:-1]
                if len(co) == 3:
                    tris.append(co[None]); continue
                t = shapely.get_parts(shapely.constrained_delaunay_triangles(h)); tris.append(shapely.get_coordinates(t).reshape(-1, 4, 2)[:, :3])
    if not tris:
        return np.zeros(0, np.int32), np.zeros(0, np.int32)
    t = np.concatenate(tris); cr = (t[:, 1, 0] - t[:, 0, 0]) * (t[:, 2, 1] - t[:, 0, 1]) - (t[:, 1, 1] - t[:, 0, 1]) * (t[:, 2, 0] - t[:, 0, 0]); t[cr < 0] = t[cr < 0][:, ::-1]; t = t[np.abs(cr) > 2e-4]
    k = np.round((t.reshape(-1, 2) - [x0, y0]) * 100).astype(np.int64); _, first, inv = np.unique(k[:, 0] * 2 ** 22 + k[:, 1], return_index=True, return_inverse=True)
    order = np.argsort(first); rank = np.empty_like(order); rank[order] = np.arange(len(order)); u = k[first[order]]; idx = rank[inv].reshape(-1, 3)            # corners in the order of use: packs well
    idx = idx[(idx[:, 0] != idx[:, 1]) & (idx[:, 1] != idx[:, 2]) & (idx[:, 0] != idx[:, 2])]
    return np.diff(u, axis=0, prepend=0).astype(np.int32).T.ravel(), np.diff(idx.ravel(), prepend=0).astype(np.int32)


def round_corners(g, at, r):
    """Kerbs turn a corner on an arc: fill the inner corners near junctions."""
    out = [g]
    for k in (r, r * 0.45):            # a wide gap between two streets is not a corner: try again with a tighter arc
        for q in geoms(g.buffer(k, quad_segs=6).buffer(-k, quad_segs=6).difference(g)):
            if q.area < 6 * k and q.intersects(at):
                out.append(q)
    return unary_union(out).buffer(0.02, join_style="mitre").buffer(-0.02, join_style="mitre")


def rect(x, y, ux, uy, l, w):
    return Polygon([(x + ux * a - uy * b, y + uy * a + ux * b) for a, b in ((-l / 2, -w / 2), (l / 2, -w / 2), (l / 2, w / 2), (-l / 2, w / 2))])


def build(world, out):
    roads, T = world["roads"], world["terrain"]; L = {id(r): LineString(r["pts"]) for r in roads}; drv = [r for r in roads if r["drivable"]]
    bld = unary_union([Polygon(b["poly"]).buffer(0.05) for b in world["buildings"]]); buf = lambda r, e=0.0: L[id(r)].buffer(r["width"] / 2 + e, quad_segs=6)
    deg = Counter(); kinds = defaultdict(set)
    for r in drv:
        for i, q in enumerate(r["pts"]):
            deg[tuple(q)] += 1 if i in (0, len(r["pts"]) - 1) else 2; kinds[tuple(q)].add("rb" if r.get("rb") else r["kind"])
    nodes = [q for q, n in deg.items() if n >= 3]; jn = unary_union([Point(q).buffer(15) for q in nodes])
    rings = [r for r in drv if r.get("ring")]; holes = {}
    for r in rings:
        cx, cy, R = r["ring"]; rr = R - r["width"] / 2
        if rr > 1.2:
            holes[r["id"]] = (cx, cy, rr)
    hole = unary_union([Point(c[0], c[1]).buffer(c[2], quad_segs=16) for c in holes.values()])
    street = [r for r in drv if r["kind"] in STREET]
    pav = unary_union([buf(r) for r in drv if r.get("pav")]); asph = unary_union([buf(r) for r in drv if not r.get("pav")])
    road = round_corners(pav.union(asph), jn, 5.0).difference(hole)
    # small gaps between one-way arms are traffic islands
    parking = unary_union([Polygon(a["poly"]).buffer(0) for a in world["areas"] if a["kind"] == "parking" and len(a["poly"]) > 2]); isl = []
    clean = []
    for p in geoms(road):
        keep = []
        for h in p.interiors:
            q = Polygon(h)
            if q.area < 260 and q.distance(hole) > 0.5 and not q.buffer(-0.5).is_empty and q.intersection(parking).area < 0.4 * q.area:
                isl.append(q.difference(hole)); keep.append(h)
            elif q.area < 260 and q.intersection(parking).area >= 0.4 * q.area:
                continue            # the middle of a car park is asphalt too
            elif q.area >= 4:
                keep.append(h)
        clean.append(Polygon(p.exterior, keep))
    road = unary_union(clean); pav = pav.difference(asph).intersection(road); asph = road.difference(pav)
    walk = round_corners(unary_union([buf(r, WALK) for r in street]).union(unary_union([buf(r, 0.02) for r in street])), jn, 4.0).difference(road).difference(hole).difference(bld)
    islands = unary_union(isl) if isl else Polygon(); walk = walk.difference(islands); walk = unary_union([p for p in geoms(walk) if p.area > 1.5])
    lots = unary_union([Polygon(a["poly"]).buffer(0) for a in world["areas"] if a["kind"] == "parking" and len(a["poly"]) > 2]).difference(road).difference(walk).difference(bld)
    foot = [r for r in roads if r["kind"] == "footway"]; fj = Counter(tuple(q) for r in foot for q in r["pts"])
    path = unary_union([buf(r) for r in foot]); path = round_corners(path, unary_union([Point(q).buffer(5) for q, n in fj.items() if n > 1]), 1.6).difference(road.buffer(0.02)).difference(walk).difference(bld).difference(hole)
    path = unary_union([p for p in geoms(path) if p.area > 1.0])

    # markings
    M, Y = [], []
    cross = [(p["x"], p["y"]) for p in world["points"] if p["kind"] == "crossing"]; stop = unary_union([Point(c).buffer(4.5) for c in cross] + [Point(q).buffer(9) for q in nodes]); ringzone = unary_union([Point(c[0], c[1]).buffer(c[2] + 10) for c in holes.values()]) if holes else Polygon()
    for r in street:
        if r.get("rb") or r.get("pav"):
            continue
        ls = L[id(r)]
        if not r["oneway"] and r["width"] >= 6 and ls.length > 12:
            for q in geoms(ls.difference(stop.union(ringzone)), "LineString") + [k for m in geoms(ls.difference(stop.union(ringzone)), "MultiLineString") for k in m.geoms]:
                on, off = (3, 5) if r["kind"] == "tertiary" else (2, 4); s = 0.0
                solid = 12 if q.length > 40 and r["kind"] == "tertiary" else 0
                for a, b in ((0, solid), (q.length - solid, q.length)):
                    if b > a:
                        M.append(substring(q, a, b).buffer(0.06, cap_style="flat"))
                s = solid + off
                while s + on < q.length - solid:
                    M.append(substring(q, s, s + on).buffer(0.06, cap_style="flat")); s += on + off
        if r.get("main") or (r["oneway"] and r["kind"] == "tertiary"):
            for sd in (1, -1):
                o = ls.offset_curve(sd * (r["width"] / 2 - 0.25))
                if not o.is_empty:
                    M.append(o.difference(jn).buffer(0.06, cap_style="flat"))
    main_at = {q for q in nodes if "tertiary" in kinds[q]}
    for r in drv:            # give way at the roundabout, stop line where a side street meets the main one
        if r.get("rb"):
            continue
        ls = L[id(r)]
        for end in (0, 1):
            q = tuple(r["pts"][-1 if end else 0])
            if r["oneway"] and not end or deg[q] < 3:
                continue
            isrb = "rb" in kinds[q]
            if not isrb and not (q in main_at and r["kind"] == "residential" and len([k for k in kinds[q]]) > 1):
                continue
            others = unary_union([buf(o) for o in drv if o is not r and tuple(q) in {tuple(o["pts"][0]), tuple(o["pts"][-1])} | ({tuple(p) for p in o["pts"]} if o.get("rb") or o["kind"] == "tertiary" else set())])
            for s in np.arange(2.0, min(26.0, ls.length * 0.6), 0.5):
                p, p2 = ls.interpolate(ls.length - s if end else s), ls.interpolate(ls.length - s - 0.5 if end else s + 0.5)
                if p.distance(others) > 0.9:
                    ux, uy = p.x - p2.x, p.y - p2.y; n = math.hypot(ux, uy) or 1; ux, uy = ux / n, uy / n; w = r["width"]; lane = (0, w) if r["oneway"] else (w / 4, w / 2)
                    cx, cy = p.x + uy * lane[0], p.y - ux * lane[0]
                    if isrb:
                        k = int((lane[1] - 0.5) / 0.9)
                        for i in range(k):
                            o = (i - (k - 1) / 2) * 0.9; M.append(rect(cx + uy * o, cy - ux * o, ux, uy, 0.4, 0.55))
                    else:
                        M.append(rect(cx, cy, ux, uy, 0.4, lane[1] - 0.5))
                    break
    tac = []
    for c in cross:            # zebra, and the warning plates where the pavement goes down to it
        i = min(drv, key=lambda r: L[id(r)].distance(Point(c))); ls = L[id(i)]
        if ls.distance(Point(c)) > 1.5 or i["kind"] not in STREET + ("service",):
            continue
        s = ls.project(Point(c)); a, b = ls.interpolate(max(0, s - 0.6)), ls.interpolate(min(ls.length, s + 0.6)); n = math.hypot(b.x - a.x, b.y - a.y) or 1; ux, uy = (b.x - a.x) / n, (b.y - a.y) / n; k = int(i["width"] / 1.0)
        M += [rect(c[0] - uy * o, c[1] + ux * o, ux, uy, 3.2, 0.5) for o in (np.arange(k) - (k - 1) / 2) * 1.0]
        tac += [rect(c[0] - uy * o, c[1] + ux * o, ux, uy, 3.0, 0.6) for o in (i["width"] / 2 + 0.55, -i["width"] / 2 - 0.55)]
    walk, path = walk.simplify(0.03), path.simplify(0.03)
    marks = unary_union([m for m in M if not m.is_empty]).intersection(road.buffer(-0.02)); tact = unary_union(tac).intersection(walk) if tac else Polygon()

    # kerbs: sampled lines with the road on the right hand side
    shops = unary_union([Polygon(a["poly"]).buffer(9) for a in world["areas"] if a["kind"] in ("retail", "parking") and len(a["poly"]) > 2] + [Polygon(b["poly"]).buffer(14) for b in world["buildings"] if b["kind"] in ("commercial", "public", "school")])
    red = unary_union([Point(q).buffer(15 if "tertiary" in kinds[q] or "rb" in kinds[q] else 9) for q in nodes if len(kinds[q]) and kinds[q] != {"service"}] + [Point(c).buffer(9) for c in cross]); low = unary_union([Point(c).buffer(5.2) for c in cross]).intersection(unary_union([t.buffer(0.9) for t in tac])) if tac else Polygon()
    bus = unary_union([Point(p["x"], p["y"]).buffer(11) for p in world["points"] if p["kind"] == "bus_stop"])
    for g in (red, shops, bus, low, walk, road):
        shapely.prepare(g)
    KP, KT, KS = [], [], []

    def kerb(line, kind, right_in):
        """right_in: the area that must lie to the right of the line"""
        for ls in line:
            ls = ls.simplify(0.02)
            if ls.length < 0.6:
                continue
            m = ls.interpolate(ls.length / 2); m2 = ls.interpolate(ls.length / 2 + 0.05); dx, dy = m2.x - m.x, m2.y - m.y; n = math.hypot(dx, dy) or 1
            if not right_in.intersects(Point(m.x + dy / n * 0.12, m.y - dx / n * 0.12)):
                ls = LineString(list(ls.coords)[::-1])
            n = max(1, round(ls.length / (3 if kind == "edge" else 1))); s = np.unique(np.concatenate([np.linspace(0, ls.length, n + 1), [ls.project(Point(c)) for c in ls.coords[1:-1]]])); s = s[np.concatenate([[True], np.diff(s) > 0.12])]; P = shapely.get_coordinates(shapely.line_interpolate_point(ls, s))
            if len(P) < 2:
                continue
            mid = (P[1:] + P[:-1]) / 2; k = np.full(len(mid), KERB[kind], np.uint8)
            if kind == "grey":
                pt = shapely.points(mid); k[shapely.intersects(shops, pt)] = 2; k[shapely.intersects(red, pt)] = 1; k[shapely.intersects(bus, pt)] = 3; k[shapely.intersects(low, pt)] = 4
            KS.append(len(P)); KP.append(P); KT.append(np.append(k, k[-1]))

    def lines(g):
        g = linemerge(g) if g.geom_type == "MultiLineString" else g
        return geoms(g, "LineString") if g.geom_type != "GeometryCollection" else [q for m in g.geoms for q in (geoms(m, "LineString") if m.geom_type != "MultiLineString" else geoms(linemerge(m), "LineString"))]
    rb = road.boundary
    kerb(lines(rb.intersection(walk.buffer(0.06))), "grey", road)
    if not islands.is_empty:
        kerb(lines(islands.boundary), "island", road)
    for c in holes.values():
        kerb([LineString(Point(c[0], c[1]).buffer(c[2], quad_segs=16).exterior.coords)], "blackwhite" if c[2] > 3 else "island", road)
    kerb(lines(path.boundary.difference(road.union(walk).buffer(0.25))), "edge", path)
    kerb(lines(walk.boundary.difference(road.buffer(0.1)).difference(path.buffer(0.1)).difference(bld.buffer(0.1))), "edge", walk)

    B, H = [], {"layers": {}, "bytes": 0, "rings": [[round(v, 2) for v in c] for c in holes.values()], "fences": world.get("fences", [])}; at = 0

    def put(a):
        nonlocal at
        b = a.tobytes(); b += b"\0" * (-len(b) % 4); B.append(b); o = at; at += len(b); return [o, int(a.size)]
    for nm, g in (("asphalt", asph), ("pav", pav), ("walk", walk), ("island", islands), ("path", path), ("mark", marks), ("tactile", tact), ("lot", lots)):
        v, i = cut(g, T); H["layers"][nm] = {"v": put(v), "i": put(i), "area": round(g.area)}
    H["kerb"] = {"n": put(np.array(KS, np.uint32)), "p": put(np.diff(np.round((np.concatenate(KP) - [T["x0"], T["y0"]]) * 100).astype(np.int32), axis=0, prepend=0).astype(np.int32).T.ravel()), "t": put(np.concatenate(KT))}
    H["bytes"] = at; h = json.dumps(H, separators=(",", ":")).encode(); h += b" " * (-len(h) % 4); out.write_bytes(struct.pack("<I", len(h)) + h + zlib.compress(b"".join(B), 9))
    print("streets:", {k: (q["area"], q["i"][1] // 3) for k, q in H["layers"].items()}, "kerb m", int(sum(KS)), "rings", len(holes), "fence m", round(sum(LineString(f["pts"]).length for f in H["fences"])), f"{out.stat().st_size // 1024} KB")


if __name__ == "__main__":            # streets again from a finished world file, without the ground
    import pathlib
    import sys
    p = pathlib.Path(__file__).resolve().parent.parent / "web" / "worlds"
    for t in sys.argv[1:]:
        build(json.loads((p / f"{t}.json").read_text(encoding="utf-8")), p / f"{t}_streets.bin")
