#!/usr/bin/env python3
"""Generate every particle texture of the game's effects (tools/fx/proj/Texture/*.png).
All images are made here from maths and seeded noise, nothing is copied from anywhere, so there is no licence to track.
Needs Python 3 with numpy and Pillow. Deterministic: the same script gives the same files.
Textures are RGBA with straight (not premultiplied) alpha and power-of-two sizes (the runtime builds mipmaps only for those).
Usage: python3 tools/fx/make_textures.py [output folder]"""
import pathlib, sys
import numpy as np
from PIL import Image

OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent / 'proj' / 'Texture'


def smooth(t):
    return t * t * (3 - 2 * t)


def value_noise(size, cells, rng):
    """One octave of smooth value noise, size x size, with `cells` lattice cells across (does not tile)."""
    g = rng.random((cells + 2, cells + 2))
    p = np.arange(size) * (cells / size)
    i = p.astype(int); f = smooth(p - i)
    a = g[np.ix_(i, i)]; b = g[np.ix_(i, i + 1)]; c = g[np.ix_(i + 1, i)]; d = g[np.ix_(i + 1, i + 1)]
    fx = f[None, :]; fy = f[:, None]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def fbm(size, cells, octaves, rng, gain=0.5):
    out = np.zeros((size, size)); amp = 1.0; tot = 0.0
    for _ in range(octaves):
        out += value_noise(size, cells, rng) * amp; tot += amp; amp *= gain; cells *= 2
    return out / tot


def grid(size):
    """x, y in -1..1 (y up), radius, angle"""
    v = (np.arange(size) + 0.5) / size * 2 - 1
    x, y = np.meshgrid(v, -v)
    return x, y, np.hypot(x, y), np.arctan2(y, x)


def clamp01(a):
    return np.clip(a, 0.0, 1.0)


def save(name, rgb, alpha):
    """rgb: (h, w, 3) or scalar/2D grey in 0..1; alpha: (h, w) in 0..1"""
    h, w = alpha.shape
    if np.ndim(rgb) < 3:
        rgb = np.repeat((np.zeros((h, w)) + rgb)[:, :, None], 3, axis=2)
    im = np.dstack([clamp01(rgb), clamp01(alpha)[:, :, None]])
    Image.fromarray((im * 255 + 0.5).astype(np.uint8), 'RGBA').save(OUT / name, optimize=True)
    print('  %-12s %dx%d' % (name, w, h))


def atlas(tiles):
    """2 x 2 sheet from four equal (rgb, alpha) tiles, read left to right, top to bottom"""
    rgb = [np.repeat(t[0][:, :, None], 3, axis=2) if t[0].ndim == 2 else t[0] for t in tiles]
    top = np.hstack([rgb[0], rgb[1]]); bot = np.hstack([rgb[2], rgb[3]])
    atop = np.hstack([tiles[0][1], tiles[1][1]]); abot = np.hstack([tiles[2][1], tiles[3][1]])
    return np.vstack([top, bot]), np.vstack([atop, abot])


def edge_fade(size, margin=0.06):
    """1 inside, 0 on the border of a tile: nothing may touch the edge of an atlas cell (bleeding between cells)"""
    x, y, r, _ = grid(size)
    return clamp01((1 - np.maximum(np.abs(x), np.abs(y))) / margin)


# ---------- soft round dot: glow, mist, the base of many particles ----------
def tex_soft():
    _, _, r, _ = grid(64)
    save('soft.png', 1.0, clamp01(1 - r) ** 2.2)


# ---------- smoke puff: a billowy cloud made of overlapping lobes eroded by noise, shaded lighter on top ----------
def puff(size, seed, lobes=9, erode=0.5, soft=1.0, wisp=0.0):
    rng = np.random.default_rng(seed)
    x, y, r, _ = grid(size)
    body = clamp01(1 - r / 0.62) ** 0.7
    for _ in range(lobes):
        a = rng.random() * 6.283; d = 0.18 + rng.random() * 0.42; rad = 0.26 + rng.random() * 0.26
        cx, cy = np.cos(a) * d, np.sin(a) * d
        body = np.maximum(body, clamp01(1 - np.hypot(x - cx, y - cy) / rad) ** 0.7)
    n = fbm(size, 4, 5, rng)
    n2 = fbm(size, 10, 3, rng)
    dens = body * (1 - erode) + body * erode * 2.0 * n + (n2 - 0.5) * 0.22
    if wisp:
        dens = dens * (1 - wisp) + dens * wisp * 2.0 * fbm(size, 6, 4, rng)
    lo, hi = 0.10, 0.10 + 0.38 * soft
    alpha = smooth(clamp01((dens - lo) / (hi - lo))) * clamp01((0.97 - r) * 6)
    # fake volume: light comes from the upper left, the lower side of every lump is darker
    gy, gx = np.gradient(dens)
    light = clamp01(0.70 + (gx * -1.0 + gy * -1.7) * size * 0.035 + (n - 0.5) * 0.3 + y * 0.12)
    return 0.50 + 0.50 * light, alpha


def tex_smoke():
    save('smoke.png', *atlas([puff(256, 100 + k) for k in range(4)]))


def tex_dust():
    # softer and thinner than smoke: dust, tyre smoke, mist
    tiles = []
    for k in range(4):
        rgb, a = puff(128, 300 + k, lobes=5, erode=0.6, soft=1.6, wisp=0.5)
        tiles.append((0.82 + 0.18 * rgb, a * 0.9))
    save('dust.png', *atlas(tiles))


# ---------- fire: ragged blobs with the colour ramp of a flame baked in (white-yellow core, orange body, dark red rim) ----------
def fire_ramp(t):
    """t in 0..1 (heat) -> rgb"""
    r = clamp01(t * 2.4)
    g = clamp01(t * 1.55 - 0.30) ** 1.2
    b = clamp01(t * 2.6 - 1.95)
    return np.dstack([r, g, b])


def flame(size, seed, tall=False):
    rng = np.random.default_rng(seed)
    x, y, r, _ = grid(size)
    n = fbm(size, 5, 5, rng); n2 = fbm(size, 11, 3, rng)
    if tall:   # a tongue: wide at the bottom, pointed and torn at the top
        w = 0.50 * clamp01(0.95 - y) ** 0.6 * (0.55 + 0.45 * clamp01(y + 1.0))
        body = clamp01(1 - np.abs(x + (n2 - 0.5) * 0.5 * (y + 1)) / np.maximum(w, 1e-3)) * clamp01((y + 0.92) * 6) * clamp01((0.95 - y) * 2.2)
    else:      # a rolling ball of fire
        body = clamp01(1 - r / 0.9) ** 1.1
    heat = clamp01(body * (0.35 + 1.25 * n) + (n2 - 0.5) * 0.35 * body)
    heat = smooth(clamp01(heat * 1.1)) * edge_fade(size)
    return fire_ramp(heat), clamp01(heat * 1.5) ** 1.2


def tex_fire():
    save('fire.png', *atlas([flame(128, 500), flame(128, 501), flame(128, 502, True), flame(128, 503, True)]))


# ---------- streak: a tapered line with a bright head (sparks, blood drops, flying grit). The head is at the top ----------
def tex_streak():
    w, h = 32, 128
    x = ((np.arange(w) + 0.5) / w * 2 - 1)[None, :]; v = ((np.arange(h) + 0.5) / h)[:, None]     # v: 0 at the top (head), 1 at the tail
    width = 0.16 + 0.55 * np.exp(-((v - 0.12) / 0.10) ** 2) + 0.20 * (1 - v)
    core = clamp01(1 - np.abs(x) / width) ** 1.5
    along = clamp01(v / 0.05) * clamp01((1 - v) / 0.9) ** 1.3
    save('streak.png', 1.0, core * along)


# ---------- ring: a soft shock wave seen from above ----------
def tex_ring():
    rng = np.random.default_rng(7)
    _, _, r, a = grid(256)
    n = fbm(256, 6, 3, rng)
    band = np.exp(-((r - 0.78) / 0.075) ** 2) + 0.35 * clamp01((r - 0.25) / 0.5) * clamp01((0.80 - r) / 0.1)
    save('ring.png', 1.0, clamp01(band * (0.75 + 0.5 * n)) * clamp01((0.97 - r) * 25))


# ---------- flash: the star of light of an explosion or a muzzle seen from the front ----------
def tex_flash():
    rng = np.random.default_rng(11)
    _, _, r, a = grid(256)
    spikes = np.zeros_like(r)
    for _ in range(9):
        ang = rng.random() * 6.283; sharp = 28 + rng.random() * 60; ln = 0.45 + rng.random() * 0.5
        d = np.abs(np.angle(np.exp(1j * (a - ang))))
        spikes = np.maximum(spikes, np.exp(-(d * sharp / 6) ** 2) * clamp01(1 - r / ln) ** 1.4)
    glow = clamp01(1 - r) ** 3.2
    core = clamp01(1 - r / 0.32) ** 1.5
    v = clamp01(glow * 0.9 + spikes * 0.8 + core)
    save('flash.png', np.dstack([np.ones_like(v), 0.90 + 0.10 * core, 0.62 + 0.38 * core]), v)


# ---------- muzzle: the side view of a muzzle flash, a ragged cone of fire that leaves the barrel at the bottom ----------
def tex_muzzle():
    rng = np.random.default_rng(23)
    w, h = 128, 256
    x = ((np.arange(w) + 0.5) / w * 2 - 1)[None, :] + np.zeros((h, 1)); v = (1 - (np.arange(h) + 0.5) / h)[:, None] + np.zeros((1, w))   # v: 0 at the barrel, 1 at the tip
    n = np.array(Image.fromarray((fbm(64, 5, 4, rng) * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)) / 255.0
    n2 = np.array(Image.fromarray((fbm(64, 12, 3, rng) * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)) / 255.0
    width = 0.07 + 0.70 * clamp01(v / 0.30) ** 0.7 * clamp01((1.0 - v) / 0.70) ** 1.1
    body = clamp01(1 - np.abs(x + (n - 0.5) * 0.5 * v) / width)
    heat = clamp01(body * (0.30 + 1.25 * n) - (n2 - 0.4) * 0.5 * v) * clamp01(v / 0.02) * clamp01((1 - v) / 0.10)
    heat = smooth(clamp01(heat * 1.2))
    save('muzzle.png', fire_ramp(0.30 + 0.62 * heat), heat ** 0.9)


# ---------- shards and chunks: random convex polygons (broken glass, bits of stone and metal) ----------
def poly(size, seed, sides, jag):
    """a random convex polygon around the centre, as the intersection of `sides` half planes"""
    rng = np.random.default_rng(seed)
    x, y, r, a = grid(size)
    ang = (np.arange(sides) + rng.random(sides) * 0.7) / sides * 6.283 + rng.random() * 6.283
    far = 0.30 + rng.random(sides) * 0.42 * jag
    dist = np.full(x.shape, 9.0)
    for i in range(sides):
        dist = np.minimum(dist, far[i] - (x * np.cos(ang[i]) + y * np.sin(ang[i])))
    dist = np.minimum(dist, 0.9 - r)
    return dist > 0, clamp01(dist * size / 2.0), x, y, rng


def tex_shard():
    tiles = []
    for k in range(4):
        inside, d, x, y, rng = poly(64, 700 + k, 3 if k < 2 else 4, 1.0)
        ax, ay = rng.random() - 0.5, rng.random() - 0.5
        shine = clamp01(0.55 + (x * ax + y * ay) * 1.3)                        # a flat facet that catches the light on one side
        edge = clamp01(1 - d * 0.35)                                            # bright cut edges
        tiles.append((np.dstack([0.80 + 0.2 * shine, 0.90 + 0.1 * shine, np.ones_like(shine)]) * (0.75 + 0.25 * edge)[:, :, None],
                      inside * clamp01(d) * (0.45 + 0.4 * edge + 0.3 * shine)))
    save('shard.png', *atlas(tiles))


def tex_chunk():
    tiles = []
    for k in range(4):
        inside, d, x, y, rng = poly(64, 800 + k, 5 + k % 2, 0.6)
        n = fbm(64, 6, 3, rng)
        tiles.append((clamp01(0.45 + 0.55 * n + y * 0.15), inside * clamp01(d)))
    save('chunk.png', *atlas(tiles))


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    print('textures ->', OUT)
    for f in (tex_soft, tex_smoke, tex_dust, tex_fire, tex_streak, tex_ring, tex_flash, tex_muzzle, tex_shard, tex_chunk):
        f()
