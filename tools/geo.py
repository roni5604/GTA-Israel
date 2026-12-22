#!/usr/bin/env python3
"""Open geodata for the town builder: elevation models, tree heights, satellite colours, building outlines.

Everything is read as a small window straight from the public files (HTTP range requests) and cached in data/cache/ (not in git).
  dem_cop    Copernicus DEM GLO-30 (surface model, 30 m)               (c) DLR e.V. 2010-2014, (c) Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the EU and ESA
  dem_alos   ALOS World 3D 30 m (surface model)                        (c) JAXA
  dem_ged    GEDTM30 (bare-ground model, 30 m)                         CC BY 4.0, OpenGeoHub
  canopy     High Resolution Canopy Height, 1.2 m                      CC BY 4.0, Meta and World Resources Institute
  s2         Sentinel-2 L2A bands, 10 m                                contains modified Copernicus Sentinel data 2026
  footprints Global ML Building Footprints                             ODbL, Microsoft
Requires: numpy scipy tifffile imagecodecs pillow
"""
import functools, gzip, io, json, math, pathlib, urllib.request
import numpy as np
from scipy.ndimage import map_coordinates

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / "data" / "cache"
R = 6378137.0
UA = {"User-Agent": "town-hobby-game"}
COP = "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N32_00_E0{e}_00_DEM/Copernicus_DSM_COG_10_N32_00_E0{e}_00_DEM.tif"
ALOS = "https://ai4edataeuwest.blob.core.windows.net/alos-dem/AW3D30_global/ALPSMLC30_N032E0{e}_DSM.tif"
GED = "https://s3.opengeohub.org/global/edtm/gedtm_rf_m_30m_s_20060101_20151231_go_epsg.4326.3855_v20250611.tif"
CHM = "https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm/122112223.tif"
S2 = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/36/S/XA/2026/10/S2A_36SXA_20261023_0_L2A/{b}.tif"       # cloud-free, end of the dry season: only trees and watered gardens are green
MSB_INDEX = "https://minedbuildings.z5.web.core.windows.net/global-buildings/dataset-links.csv"


def get(url, rng=None, timeout=90):
    h = dict(UA)
    if rng:
        h["Range"] = "bytes=%d-%d" % rng
    return urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=timeout).read()


class RangeFile(io.RawIOBase):
    """A remote file read in blocks of 256 KB."""
    B = 1 << 18

    def __init__(self, url):
        self.url, self.pos, self.blocks = url, 0, {}
        self.size = int(urllib.request.urlopen(urllib.request.Request(url, method="HEAD", headers=UA), timeout=60).headers["Content-Length"])

    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos

    def seek(self, o, w=0):
        self.pos = o if w == 0 else self.pos + o if w == 1 else self.size + o
        return self.pos

    def read(self, n=-1):
        n = self.size - self.pos if n < 0 else n
        a, b, out = self.pos, min(self.pos + n, self.size), []
        for i in range(a // self.B, (max(b, a + 1) - 1) // self.B + 1):
            if i not in self.blocks:
                self.blocks[i] = get(self.url, (i * self.B, min((i + 1) * self.B, self.size) - 1))
            out.append(self.blocks[i])
        self.pos = b
        return b"".join(out)[a - (a // self.B) * self.B:][:b - a]

    def readinto(self, buf):
        d = self.read(len(buf)); buf[:len(d)] = d
        return len(d)


def window(url, x0, y0, x1, y1, level=0):
    """Pixels covering [x0,x1] x [y0,y1] in the file's own coordinates -> (array, x of pixel centre 0, y of pixel centre 0, sx, sy)."""
    import tifffile
    t = tifffile.TiffFile(RangeFile(url)); p0 = t.pages[0]
    pg = p0 if level == 0 else t.pages[level]
    sx, sy = p0.tags[33550].value[:2]; tp = p0.tags[33922].value
    keys = p0.tags[34735].value; point = any(keys[k] == 1025 and keys[k + 3] == 2 for k in range(4, len(keys), 4))      # coordinates name pixel centres, not corners
    f = p0.imagewidth / pg.imagewidth; sx, sy = sx * f, sy * f
    ox, oy = tp[3], tp[4]
    if point:
        ox, oy = ox - sx / 2, oy + sy / 2
    c0, c1 = max(0, int((x0 - ox) / sx)), min(pg.imagewidth, int((x1 - ox) / sx) + 2)
    r0, r1 = max(0, int((oy - y1) / sy)), min(pg.imagelength, int((oy - y0) / sy) + 2)
    tw, tl = (pg.tilewidth, pg.tilelength) if pg.is_tiled else (pg.imagewidth, pg.rowsperstrip)
    out, ncol, fh = np.zeros((r1 - r0, c1 - c0), pg.dtype), (pg.imagewidth + tw - 1) // tw, t.filehandle
    for tr in range(r0 // tl, (r1 - 1) // tl + 1):
        for tc in range(c0 // tw, (c1 - 1) // tw + 1):
            k = tr * ncol + tc
            if not pg.databytecounts[k]:
                continue
            fh.seek(pg.dataoffsets[k]); a = pg.decode(fh.read(pg.databytecounts[k]), k)[0]
            a = a.reshape(a.shape[-3], a.shape[-2]) if a.ndim >= 3 else a.reshape(-1, tw)
            y, x = tr * tl, tc * tw
            ya, yb, xa, xb = max(r0, y), min(r1, y + a.shape[0]), max(c0, x), min(c1, x + a.shape[1])
            out[ya - r0:yb - r0, xa - c0:xb - c0] = a[ya - y:yb - y, xa - x:xb - x]
    return out, ox + (c0 + 0.5) * sx, oy - (r0 + 0.5) * sy, sx, sy


class Grid:
    """A georeferenced raster; at(x, y) interpolates in the raster's own coordinates."""

    def __init__(self, a, x0, y0, sx, sy):
        self.a, self.x0, self.y0, self.sx, self.sy = np.asarray(a), float(x0), float(y0), float(sx), float(sy)

    def f64(self):
        if getattr(self, "_f", None) is None:
            self._f = self.a.astype(np.float64)
        return self._f

    def at(self, x, y, order=1):
        return map_coordinates(self.f64(), [(self.y0 - np.asarray(y)) / self.sy, (np.asarray(x) - self.x0) / self.sx], order=order, mode="nearest")


@functools.lru_cache(None)
def _load(name):
    z = np.load(CACHE / (name + ".npz"))
    return Grid(z["a"], *z["m"])


def cached(name, make):
    f = CACHE / (name + ".npz")
    if not f.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        g = make(); np.savez_compressed(f, a=g.a, m=[g.x0, g.y0, g.sx, g.sy])
    return _load(name)


def deg_pair(url, s, w, n, e):
    """Mosaic of the 1-degree tiles E034 and E035 (both towns sit on the border between them)."""
    a, x, y, sx, sy = window(url.format(e=34), w, s, 35.0 - 1e-9, n)
    b = window(url.format(e=35), 35.0, s, e, n)[0]
    cols = int(round((35.0 - x) / sx + (0.5 if abs((35.0 - x) / sx % 1 - 0.5) < 0.1 else 0)))          # drop any overlap at the border
    h = min(len(a), len(b))
    return Grid(np.hstack([a[:h, :cols], b[:h]]).astype(np.float32), x, y, sx, sy)


REGION = (32.13, 34.95, 32.26, 35.06)            # s, w, n, e: both towns
REGION_S2 = (32.12, 34.93, 32.275, 35.08)        # and the 5 km around them
WIDE = (32.0, 34.76, 32.37, 35.31)              # what is seen on the horizon: the sea to the first Samaria ridges


def dem_cop(): return cached("dem_cop", lambda: deg_pair(COP, *REGION))
def dem_wide(): return cached("dem_wide", lambda: deg_pair(COP, *WIDE))


def dem_alos():
    def make():
        tok = json.loads(get("https://planetarycomputer.microsoft.com/api/sas/v1/token/alos-dem"))["token"]
        return deg_pair(ALOS + "?" + tok, *REGION)
    return cached("dem_alos", make)


def dem_ged():
    s, w, n, e = REGION
    def make():
        g = Grid(*window(GED, w, s, e, n)); g.a = (g.a / 10.0).astype(np.float32); return g
    return cached("dem_ged", make)


def ground(lat, lon):
    """Bare-ground elevation (m) from three independent models.
    Offsets were measured on the town's own streets: the shift that makes the street profiles smoothest is the right one
    (GEDTM30 sits 8 m east of the streets; AW3D30 reads 1.6 m high). See docs/terrain.md."""
    kx = 111320 * math.cos(math.radians(32.2))
    g = dem_ged().at(np.asarray(lon) - 8 / kx, lat, 3)
    c = dem_cop().at(lon, lat, 3)
    a = dem_alos().at(np.asarray(lon) - 5 / kx, lat, 3) - 1.6
    return np.median([g, c, a, g, (g + c + a) / 3], axis=0) * 0.5 + (0.5 * g + 0.3 * c + 0.2 * a) * 0.5


def merc(lat, lon):
    return R * np.radians(lon), R * np.log(np.tan(math.pi / 4 + np.radians(lat) / 2))


def canopy():
    s, w, n, e = REGION
    def make():
        import tifffile
        d = b"".join(get(CHM, (i, min(i + (1 << 23), 89849928) - 1)) for i in range(0, 89849928, 1 << 23))        # one row per strip: windowed reading would be thousands of requests
        t = tifffile.TiffFile(io.BytesIO(d)); p = t.pages[0]; sx, sy = p.tags[33550].value[:2]; tp = p.tags[33922].value
        x0, y0 = merc(s, w); x1, y1 = merc(n, e); a = p.asarray()
        c0, c1, r0, r1 = int((x0 - tp[3]) / sx), int((x1 - tp[3]) / sx), int((tp[4] - y1) / sy), int((tp[4] - y0) / sy)
        return Grid(a[r0:r1, c0:c1], tp[3] + (c0 + 0.5) * sx, tp[4] - (r0 + 0.5) * sy, sx, sy)
    return cached("canopy", make)


def utm(lat, lon, lon0=33.0):
    """WGS84 -> UTM zone 36N."""
    a, f = R, 1 / 298.257223563; e2 = f * (2 - f); ep = e2 / (1 - e2); k0 = 0.9996
    p = np.radians(lat); N = a / np.sqrt(1 - e2 * np.sin(p) ** 2); T = np.tan(p) ** 2; C = ep * np.cos(p) ** 2; A = np.cos(p) * np.radians(np.asarray(lon) - lon0)
    M = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * p - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * np.sin(2 * p) + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * np.sin(4 * p) - 35 * e2 ** 3 / 3072 * np.sin(6 * p))
    return (k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep) * A ** 5 / 120) + 500000,
            k0 * (M + N * np.tan(p) * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep) * A ** 6 / 720)))


def band(b, wide=False):
    """Sentinel-2 reflectance (0..1). wide: 40 m overview of the whole horizon."""
    s, w, n, e = WIDE if wide else REGION_S2
    def make():
        x0, y0 = utm(s, w); x1, y1 = utm(n, e)
        g = Grid(*window(S2.format(b=b), x0 - 300, y0 - 300, x1 + 300, y1 + 300, 2 if wide else 0)); g.a = np.clip((g.a.astype(np.float32) - 0) / 10000, 0, 1).astype(np.float32); return g
    return cached(f"s2_{b}" + ("_wide" if wide else ""), make)


def footprints():
    """Building outlines found by Microsoft in aerial images, [[(lon, lat), ...], ...] for the region."""
    f = CACHE / "footprints.json"
    if not f.exists():
        CACHE.mkdir(parents=True, exist_ok=True); s, w, n, e = REGION; out = []
        for l in get(MSB_INDEX).decode().splitlines():
            c = l.split(",")
            if c[1] != "122112223":
                continue
            for q in gzip.decompress(get(c[2])).decode().splitlines():
                p = json.loads(q)["geometry"]["coordinates"][0]
                if w < p[0][0] < e and s < p[0][1] < n:
                    out.append([[round(a, 7), round(b, 7)] for a, b in p[:-1]])
        f.write_text(json.dumps(out))
    return json.loads(f.read_text())
