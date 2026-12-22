#!/usr/bin/env python3
"""Atlases (png, from build.py) -> <name>.webp colour, <name>_n.webp relief at half size, <name>_s.webp half-size colour for phones.
python pictures.py <built folder> <web/models/people> [name ...]        Run it before pack.mjs: it also notes the average colour shown until a picture has arrived."""
import glob, json, os, sys
from multiprocessing import Pool
import numpy as np
from PIL import Image
src, out = sys.argv[1:3]
def one(n):
    c, r = Image.open(f'{src}/{n}.png').convert('RGBA'), Image.open(f'{src}/{n}_n.png').convert('RGB'); w = c.width
    c.save(f'{out}/{n}.webp', quality=84, method=4, alpha_quality=70); r.resize((w // 2, w // 2), Image.BOX).save(f'{out}/{n}_n.webp', quality=82, method=4); c.resize((min(w // 2, 768), min(w // 2, 768)), Image.LANCZOS).save(f'{out}/{n}_s.webp', quality=80, method=4, alpha_quality=70)
    a = np.asarray(c, np.float32); m = json.load(open(f'{src}/{n}.meta')); m['avg'] = '#%02x%02x%02x' % tuple(int(v) for v in np.median(a[a[..., 3] > 128][:, :3], 0)); json.dump(m, open(f'{src}/{n}.meta', 'w'))
if __name__ == '__main__':
    os.makedirs(out, exist_ok=True); names = sys.argv[3:] or [os.path.basename(p)[:-5] for p in sorted(glob.glob(src + '/*.meta'))]
    with Pool(4) as p: p.map(one, names)
    print(len(names), 'people,', sum(os.path.getsize(p) for p in glob.glob(out + '/*.webp')) // 1024, 'KB of pictures')
