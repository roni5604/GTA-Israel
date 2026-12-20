#!/usr/bin/env python3
"""Packs the maps Material Maker exported into the small files the game loads (web/tex/).

usage: pack.py <folder with Material Maker's exports> <web/tex folder>

For every surface <name> Material Maker writes <name>_albedo.png, <name>_normal.png and <name>_heightmap.png
("Godot/Godot 4 Standard" export target). The game gets two JPEG files per surface:
  <name>_a.jpg  albedo (sRGB)
  <name>_n.jpg  red, green: the tangent-space normal's x and y (OpenGL convention, z is rebuilt in the shader);
                blue: height (0 low, 1 high), used for height blending between terrain layers and for cavity shading
and surface.json, with the size of each file and the mean albedo in linear colour, so the shader can use the albedo
as a detail multiplier around 1.0 over the game's own colours.
"""
import json, pathlib, sys, warnings
warnings.simplefilter('ignore', DeprecationWarning)
from PIL import Image

SIZES = {            # px of (albedo, normal + height): 256 where the pattern is fine and even enough. About 1.2 MB in all.
    'asphalt': (256, 256), 'plaster': (256, 256), 'concrete': (256, 256), 'pavers': (512, 512), 'stone': (512, 512),
    'rooftiles': (512, 256), 'grass': (512, 256), 'soil': (512, 256), 'rock': (512, 256), 'gravel': (512, 256),
}
QUALITY = 84


def lin(c):
    c /= 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def main(src, dst):
    src, dst = pathlib.Path(src), pathlib.Path(dst)
    dst.mkdir(parents=True, exist_ok=True)
    old = dst / 'surface.json'
    meta = json.loads(old.read_text())['maps'] if old.exists() else {}
    for name, (size, nsize) in SIZES.items():
        if not (src / (name + '_albedo.png')).exists():
            continue
        a = Image.open(src / (name + '_albedo.png')).convert('RGB').resize((size, size), Image.LANCZOS)
        n = Image.open(src / (name + '_normal.png')).convert('RGB').resize((nsize, nsize), Image.LANCZOS)
        h = Image.open(src / (name + '_heightmap.png')).convert('L').resize((nsize, nsize), Image.LANCZOS)
        r, g, _ = n.split()
        packed = Image.merge('RGB', (r, g, h))
        a.save(dst / (name + '_a.jpg'), quality=QUALITY, optimize=True, progressive=False)
        packed.save(dst / (name + '_n.jpg'), quality=QUALITY + 1, subsampling=0)
        small = a.resize((64, 64), Image.BOX)
        px = list(small.getdata())
        mean = [round(sum(lin(p[k]) for p in px) / len(px), 4) for k in range(3)]
        hs = list(h.resize((64, 64), Image.BOX).getdata())            # noqa (getdata: Pillow < 12 has no replacement)
        size_a, size_n = (dst / (name + '_a.jpg')).stat().st_size, (dst / (name + '_n.jpg')).stat().st_size
        meta[name] = {'size': size, 'nsize': nsize, 'mean': mean, 'height': round(sum(hs) / len(hs) / 255, 3), 'bytes': size_a + size_n}
    (dst / 'surface.json').write_text(json.dumps({'v': 1, 'maps': meta}, indent=1) + '\n')
    print('packed into %s: %d surfaces, %d KB' % (dst, len(meta), sum(m['bytes'] for m in meta.values()) // 1024))


if __name__ == '__main__':
    main(*sys.argv[1:3])
