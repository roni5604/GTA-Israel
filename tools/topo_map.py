#!/usr/bin/env python3
"""Topographic maps drawn from the town's own terrain: hill shading, contour lines every 5 m (bold every 25 m) and heights.
build() writes a dark one for the in-game map and a light one with streets and houses for docs/."""
import math
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import zoom, gaussian_filter


def shade(h, cell, az=315, alt=45, k=1.6):
    gy, gx = np.gradient(h, cell); s = np.arctan(k * np.hypot(gx, gy)); a = np.arctan2(gy, -gx); z = math.radians(90 - alt); az = math.radians(90 - az)
    return np.clip(math.cos(z) * np.cos(s) + math.sin(z) * np.sin(s) * np.cos(az - np.arctan2(-gy, -gx)), 0, 1)


def lines(h, step, px):
    """Coverage 0..1 of contour lines px pixels wide."""
    gy, gx = np.gradient(h); d = np.abs(h / step - np.round(h / step)) * step / np.maximum(np.hypot(gx, gy), 0.02)
    return np.clip(px / 2 + 0.5 - d, 0, 1)


def build(world, t, game, docs):
    H = t.h + t.abs0
    def up(ppm): return zoom(H, ((round((t.ny - 1) * t.cell * ppm)) / t.ny, round((t.nx - 1) * t.cell * ppm) / t.nx), order=3)[::-1]
    # in-game: 0.5 px per metre, dark
    h = up(0.5); s = shade(h[::-1], 2.0)[::-1]; hs = gaussian_filter(h, 1.2); r = np.clip((h - h.min()) / (h.max() - h.min()), 0, 1)[..., None]
    base = np.array([36, 54, 52]) * (1 - r) + np.array([112, 96, 74]) * r; img = base * (0.3 + 1.0 * s[..., None])
    for step, px, al in ((5, 1.0, 0.3), (25, 1.8, 0.62)):
        c = lines(hs, step, px)[..., None] * al; img = img * (1 - c) + np.array([214, 178, 120]) * c
    Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save(game, quality=86)
    # docs: 1 px per metre, light, with streets, houses and heights
    h = up(1.0); s = shade(h[::-1], 1.0)[::-1]; hs = gaussian_filter(h, 2.5); r = np.clip((h - h.min()) / (h.max() - h.min()), 0, 1)
    ramp = np.array([[190, 214, 170], [226, 229, 178], [240, 220, 168], [222, 190, 146], [200, 164, 128]], float); q = r * 4; i = np.clip(q.astype(int), 0, 3); f = (q - i)[..., None]
    img = (ramp[i] * (1 - f) + ramp[i + 1] * f) * (0.55 + 0.6 * s[..., None])
    for step, px, al in ((5, 1.0, 0.45), (25, 2.0, 0.85)):
        c = lines(hs, step, px)[..., None] * al; img = img * (1 - c) + np.array([140, 84, 40]) * c
    im = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)); d = ImageDraw.Draw(im); Hh = im.height; P = lambda p: (p[0] - t.x0, Hh - (p[1] - t.y0))
    for road in sorted(world["roads"], key=lambda r: r["drivable"]):
        L = [P(p) for p in road["pts"]]
        if road["drivable"]:
            d.line(L, fill=(90, 84, 78), width=int(road["width"]) + 3, joint="curve"); d.line(L, fill=(255, 250, 238), width=int(road["width"]), joint="curve")
        else:
            d.line(L, fill=(120, 92, 60), width=2)
    for b in world["buildings"]:
        d.polygon([P(p) for p in b["poly"]], fill=(201, 104, 79) if b["roof"] == "tile" else (118, 112, 106), outline=(70, 60, 54))
    try:
        font = ImageFont.truetype("DejaVuSans-Bold.ttf", 17)
    except OSError:
        font = ImageFont.load_default()
    from scipy.ndimage import maximum_filter
    g = gaussian_filter(H, 2); pk = np.argwhere((g == maximum_filter(g, int(320 / t.cell))) & (g > np.median(g)))
    for j, i in pk:
        if 8 < j < t.ny - 8 and 8 < i < t.nx - 8:
            x, y = P((t.x0 + i * t.cell, t.y0 + j * t.cell)); d.polygon([(x, y - 9), (x - 8, y + 6), (x + 8, y + 6)], fill=(60, 30, 10)); d.text((x + 11, y - 10), f"{g[j, i]:.0f}", fill=(60, 30, 10), font=font, stroke_width=3, stroke_fill=(255, 250, 235))
    im.quantize(200, dither=0).save(docs, optimize=True)
    world["peaks"] = [[round(t.x0 + i * t.cell), round(t.y0 + j * t.cell), round(float(g[j, i]))] for j, i in pk if 8 < j < t.ny - 8 and 8 < i < t.nx - 8]
