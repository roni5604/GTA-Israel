#!/usr/bin/env python3
"""Terrain of a town: real hills, streets graded the way streets are built, level pads under the houses, horizon.

Used by tools/build_town.py. Heights are metres relative to the ground at the town's origin.
"""
import math
import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import spsolve
from shapely.geometry import Polygon, LineString
from shapely import contains_xy, distance, points as mkpoints
import geo


class Terrain:
    """Regular grid of heights h[j, i] at (x0 + i * cell, y0 + j * cell)."""

    def __init__(self, bbox, home, cell, pad=30.0):
        self.home, self.cell = home, cell
        self.ky = geo.R * math.pi / 180; self.kx = self.ky * math.cos(math.radians(home[0]))
        s, w, n, e = bbox
        x0, y0 = self.proj(s, w); x1, y1 = self.proj(n, e)
        self.x0, self.y0 = math.floor((x0 - pad) / cell) * cell, math.floor((y0 - pad) / cell) * cell
        self.nx, self.ny = int(math.ceil((x1 + pad - self.x0) / cell)) + 1, int(math.ceil((y1 + pad - self.y0) / cell)) + 1
        self.x1, self.y1 = self.x0 + (self.nx - 1) * cell, self.y0 + (self.ny - 1) * cell
        self.X, self.Y = np.meshgrid(self.x0 + np.arange(self.nx) * cell, self.y0 + np.arange(self.ny) * cell)
        lat, lon = self.geo(self.X, self.Y)
        self.abs0 = float(geo.ground(*[np.array([v]) for v in home])[0])
        self.h = gaussian_filter(geo.ground(lat, lon) - self.abs0, 6.0 / cell)

    def proj(self, lat, lon): return (np.asarray(lon) - self.home[1]) * self.kx, (np.asarray(lat) - self.home[0]) * self.ky
    def geo(self, x, y): return self.home[0] + np.asarray(y) / self.ky, self.home[1] + np.asarray(x) / self.kx

    def at(self, x, y):
        return map_coordinates(self.h, [(np.asarray(y, float) - self.y0) / self.cell, (np.asarray(x, float) - self.x0) / self.cell], order=1, mode="nearest")


def densify(pts, step):
    out, src = [pts[0]], [0]
    for i, (a, b) in enumerate(zip(pts[:-1], pts[1:])):
        k = max(1, int(math.ceil(math.hypot(b[0] - a[0], b[1] - a[1]) / step)))
        for s in range(1, k + 1):
            out.append((a[0] + (b[0] - a[0]) * s / k, a[1] + (b[1] - a[1]) * s / k)); src.append(i + 1 if s == k else -1)
    return out, src


MAXGRADE = {"tertiary": 0.11, "residential": 0.14, "service": 0.17}


def grade_roads(roads, t, step=5.0):
    """One height per street point, solved for the whole network at once: close to the measured ground, bending gently,
    equal where streets meet. Then the ground is cut and filled to it."""
    ids, X, Y, W, rows = {}, [], [], [], []
    for r in roads:
        p, src = densify(r["pts"], step); L = []
        for q, s in zip(p, src):
            key = (round(q[0], 1), round(q[1], 1)) if s >= 0 or q is p[0] else None
            i = ids.get(key) if key else None
            if i is None:
                i = len(X); X.append(q[0]); Y.append(q[1]); W.append(0.0)
                if key:
                    ids[key] = i
            L.append(i)
        rows.append(L)
    X, Y = np.array(X), np.array(Y); z0 = t.at(X, Y); n = len(X)
    I, J, V, b, k = [], [], [], [], 0
    def eq(idx, co, rhs):
        nonlocal k
        for i, c in zip(idx, co):
            I.append(k); J.append(i); V.append(c)
        b.append(rhs); k += 1
    for i in range(n):
        eq([i], [1.0], z0[i])
    ends = {}
    for r, L in zip(roads, rows):
        lam = {"tertiary": 22.0, "residential": 14.0, "service": 8.0}.get(r["kind"], 2.5)
        for a, c, d in zip(L[:-2], L[1:-1], L[2:]):
            if len({a, c, d}) == 3:
                eq([a, c, d], [lam, -2 * lam, lam], 0.0)
        if len(L) > 1:
            ends.setdefault(L[0], []).append((L[1], lam, r["drivable"])); ends.setdefault(L[-1], []).append((L[-2], lam, r["drivable"]))
    for c, E in ends.items():            # a street that goes on through a junction keeps its slope: pair the arms that lie opposite each other
        E = [q for q in E if q[2]]
        for m in range(len(E)):
            for q in range(m + 1, len(E)):
                a, d = E[m][0], E[q][0]
                u, v = np.array([X[a] - X[c], Y[a] - Y[c]]), np.array([X[d] - X[c], Y[d] - Y[c]]); lu, lv = np.hypot(*u), np.hypot(*v)
                if a != d and lu > .5 and lv > .5 and u @ v / (lu * lv) < -0.85:
                    lam = min(E[m][1], E[q][1]) * 0.7; eq([a, c, d], [lam, -2 * lam, lam], 0.0)
    A = coo_matrix((V, (I, J)), (k, n)).tocsr(); z = spsolve((A.T @ A).tocsc(), A.T @ np.array(b))
    for _ in range(60):            # no street is steeper than streets are built
        for r, L in zip(roads, rows):
            g = MAXGRADE.get(r["kind"])
            if not g:
                continue
            for a, c in zip(L[:-1], L[1:]):
                d = math.hypot(X[a] - X[c], Y[a] - Y[c]); e = abs(z[a] - z[c]) - g * d
                if e > 0:
                    s = math.copysign(e / 2, z[a] - z[c]); z[a] -= s; z[c] += s
    # cut and fill: level across the street and its pavements, then a bank down or up to the old ground
    num, den, wmax, C = np.zeros_like(t.h), np.zeros_like(t.h), np.zeros_like(t.h), t.cell
    for r, L in zip(roads, rows):
        walk = r["kind"] in ("tertiary", "residential")
        flat = r["width"] / 2 + (2.2 if walk else 0.4) + C * 0.7; blend = 10.0 if r["drivable"] else 4.0
        P = [(X[i], Y[i], z[i]) for i in L]; fine = []
        for a, c in zip(P[:-1], P[1:]):
            fine += [tuple(np.add(a, np.subtract(c, a) * s)) for s in (0, 0.5)]
        for x, y, zz in fine + [P[-1]]:
            rad = flat + blend
            i0, i1 = max(0, int((x - rad - t.x0) / C)), min(t.nx, int((x + rad - t.x0) / C) + 2); j0, j1 = max(0, int((y - rad - t.y0) / C)), min(t.ny, int((y + rad - t.y0) / C) + 2)
            if i0 >= i1 or j0 >= j1:
                continue
            d = np.hypot(t.X[j0:j1, i0:i1] - x, t.Y[j0:j1, i0:i1] - y); w = np.clip(1 - (d - flat) / blend, 0, 1) ** 2
            k2 = w ** 2 / (1 + (d / flat) ** 4) * (1.0 if r["drivable"] else 0.05)            # the nearest street decides, footpaths follow
            num[j0:j1, i0:i1] += k2 * zz; den[j0:j1, i0:i1] += k2; np.maximum(wmax[j0:j1, i0:i1], w, out=wmax[j0:j1, i0:i1])
    t.h = t.h * (1 - wmax) + np.where(den > 0, num / np.maximum(den, 1e-12), t.h) * wmax
    t.road_w = wmax
    return X, Y, z


def level_pads(buildings, t):
    """Hillside houses stand on levelled plots: flatten the ground under each house and a strip around it, leave the step in the slope beside it."""
    num, den, wmax, C = np.zeros_like(t.h), np.zeros_like(t.h), np.zeros_like(t.h), t.cell
    for b in buildings:
        if b["kind"] in ("shed", "roof", "greenhouse"):
            continue
        poly = Polygon(b["poly"]); x0, y0, x1, y1 = poly.bounds
        pts = [poly.exterior.interpolate(q, normalized=True) for q in np.linspace(0, 1, 13)[:-1]]
        zz = float(np.median(t.at([p.x for p in pts], [p.y for p in pts])))
        flat, blend = 2.4 if b["area"] < 420 else 5.0, 5.0; rad = flat + blend
        i0, i1 = max(0, int((x0 - rad - t.x0) / C)), min(t.nx, int((x1 + rad - t.x0) / C) + 2); j0, j1 = max(0, int((y0 - rad - t.y0) / C)), min(t.ny, int((y1 + rad - t.y0) / C) + 2)
        if i0 >= i1 or j0 >= j1:
            continue
        d = distance(poly, mkpoints(t.X[j0:j1, i0:i1], t.Y[j0:j1, i0:i1])); w = np.clip(1 - (d - flat) / blend, 0, 1); w = w * w * (3 - 2 * w)
        k = w ** 2 / (0.3 + d) ** 2
        num[j0:j1, i0:i1] += k * zz; den[j0:j1, i0:i1] += k; np.maximum(wmax[j0:j1, i0:i1], w, out=wmax[j0:j1, i0:i1])
    wmax = wmax * np.clip(1 - t.road_w * 1.15, 0, 1)            # never lift or sink a street
    t.h = t.h * (1 - wmax) + np.where(den > 0, num / np.maximum(den, 1e-12), t.h) * wmax


# ---------------------------------------------------------------- what is seen beyond the town
def far_rings(t):
    """Two square height grids round the town: near (60 m cells) and far (280 m cells, 19 km, to the sea and the Samaria ridges)."""
    out = []; wide = geo.dem_wide(); cx, cy = (t.x0 + t.x1) / 2, (t.y0 + t.y1) / 2
    for half, cell in ((4800.0, 60.0), (18760.0, 280.0)):
        n = int(2 * half / cell) + 1; xs = cx - half + np.arange(n) * cell; ys = cy - half + np.arange(n) * cell
        X, Y = np.meshgrid(xs, ys); lat, lon = t.geo(X, Y)
        a = gaussian_filter(wide.a.astype(np.float64), max(0.6, cell / 30 / 2.6)); g = geo.Grid(a, wide.x0, wide.y0, wide.sx, wide.sy)
        h = g.at(lon, lat) - t.abs0
        out.append({"x0": round(xs[0], 1), "y0": round(ys[0], 1), "cell": cell, "n": n, "h_dm": [int(v) for v in np.round(h.ravel() * 10)]})
    return out


def ground_rgb(lat, lon, wide=False, raw=False):
    """Colour of the land from Sentinel-2, as sRGB 0..255. Haze is taken out and the tone curve is gentle, so pale rock keeps its detail.
    The game adds its own light and contrast, so unless raw the colours are pulled towards the middle: dark fields do not go black, dry soil does not go orange."""
    x, y = geo.utm(lat, lon)
    c = np.stack([geo.band(b, wide).at(x, y) for b in ("B04", "B03", "B02")], -1)
    c = np.clip((c - np.array([0.010, 0.012, 0.012])) * 2.1, 0, None); c = c / (1 + c * 0.55)
    g = c.mean(-1, keepdims=True); c = np.clip(g + (c - g) * 1.08, 0, 1)
    s = np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)
    if not raw:
        sea = (s[..., 2] > s[..., 0] * 1.15) & (s.mean(-1) < 0.42)
        g = s.mean(-1, keepdims=True); k = 0.56 + (g - 0.56) * 0.55; s = k + (s - g) * 0.62 * np.clip(k / np.maximum(g, 0.2), 0.7, 1.4)
        s[..., 2] = np.minimum(s[..., 2], np.maximum(s[..., 0], s[..., 1]) * 0.77)            # always a little warm: the game paints grey ground as paving
        s[sea] = (0.20, 0.33, 0.43)
    return np.clip(s * 255, 0, 255)


def ndvi(t, x, y):
    lat, lon = t.geo(x, y); X, Y = geo.utm(lat, lon); r, n = geo.band("B04").at(X, Y), geo.band("B08").at(X, Y)
    return (n - r) / np.maximum(n + r, 1e-3)
