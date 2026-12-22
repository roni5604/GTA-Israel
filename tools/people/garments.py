"""Wardrobe: pieces cut out of the CC0 garments, repainted so the game can tint them."""
import functools, numpy as np
from scipy import ndimage
import mhlib as m
# name: (source garment, which connected pieces: up / low / all, paint, tint slot 0 none 1 top 2 bottom 3 hair, roughness)
W = {
  'tee': ('male_casualsuit06', 'up', 'plain', 1, .92), 'jeans': ('male_casualsuit06', 'low', 'lum', 2, .9), 'longtee': ('male_casualsuit02', 'up', 'plain', 1, .92),
  'shirt': ('male_casualsuit03', 'up', 'plain', 1, .85), 'stripes': ('male_casualsuit03', 'up', 'tex', 1, .85), 'jacket': ('male_casualsuit05', 'up', 'tex', 1, .85), 'polo': ('namuhekam_male_polo_shirt', 'all', 'lum', 1, .9),
  'sweater': ('toigo_fisherman_sweater', 'all', 'lum', 1, .95), 'woolpants': ('toigo_wool_pants', 'all', 'lum', 2, .95), 'overall': ('male_worksuit01', 'all', 'tex', 0, .9), 'denimset': ('male_casualsuit01', 'all', 'tex', 0, .9),
  'suit': ('toigo_male_suit_3', 'all', 'tex', 0, .75), 'suit2': ('male_elegantsuit01', 'all', 'tex', 0, .75), 'fsuit': ('toigo_female_double-breasted_suit', 'all', 'tex', 0, .8),
  'ftee': ('female_casualsuit01', 'up', 'plain', 1, .92), 'fjeans': ('female_casualsuit01', 'low', 'lum', 2, .9), 'fshorts': ('female_casualsuit02', 'low', 'lum', 2, .9), 'ftee2': ('female_casualsuit02', 'up', 'plain', 1, .92),
  'blouse': ('female_elegantsuit01', 'up', 'plain', 1, .8), 'fskirt': ('female_elegantsuit01', 'low', 'lum', 2, .85), 'croptop': ('female_sportsuit01', 'up', 'plain', 1, .8), 'leggings': ('female_sportsuit01', 'low', 'plain', 2, .7),
  'camisole': ('toigo_camisole_top', 'all', 'lum', 1, .85), 'longskirt': ('toigo_long_full_skirt', 'all', 'tex', 0, .9), 'dress': ('toigo_shift_dress', 'all', 'lum', 1, .8), 'sundress': ('toigo_camisole_dress_with_full_skirt', 'all', 'tex', 0, .85),
  'shoes_brown': ('shoes01', 'all', 'tex', 0, .55), 'shoes_black': ('shoes04', 'all', 'dark', 0, .5), 'sneakers': ('shoes05', 'all', 'sneaker', 0, .6), 'boots': ('toigo_ankle_boots_male', 'all', 'tex', 0, .7), 'fboots': ('toigo_ankle_boots_female', 'all', 'tex', 0, .6),
  'flats': ('toigo_ballet_flats', 'all', 'tex', 0, .5), 'glasses': ('spamrakuen_tbm_glasses_frames_01', 'all', 'tex', 0, .3), 'fedora': ('fedora01', 'all', 'tex', 0, .9),
}
def pieces(c, which):
    if which == 'all': return np.arange(len(c.F))
    from atlas import comps
    k = comps(c.F, len(c.V)); y = [c.V[c.F[q]].mean((0, 1))[1] for q in k]; up = [q for q, v in zip(k, y) if v > 0.6]; lo = [q for q, v in zip(k, y) if v <= 0.6]; return np.concatenate(up if which == 'up' else lo)
def lum(a): return a @ np.float32([.3, .59, .11])
def noise(shape, s, seed=0):
    n = np.random.default_rng(seed).normal(size=shape).astype(np.float32); n = ndimage.gaussian_filter(n, s, mode='wrap'); return n / (n.std() + 1e-9)
@m.disk
def paint(name, mode_=None):
    src, which, mode, slot, rough = W[name]; mode = mode_ or mode; c = m.load_clo(src); f = pieces(c, which); p = c.tex.get('di'); a = m.img(p) if p else np.ones((512, 512, 3), np.float32) * .6; H, w = a.shape[:2]
    fix = lambda q: q if q.shape[:2] == (H, w) else np.stack([ndimage.zoom(q[..., k], (H / q.shape[0], w / q.shape[1]), order=1) for k in range(3)], -1)
    ao = lum(fix(m.img(c.tex['ao'])))[..., None] if 'ao' in c.tex else np.ones((H, w, 1), np.float32); nor = fix(m.img(c.tex['no'])) if 'no' in c.tex else None
    msk = m.uv_mask(c.VT, c.FT[f], w, H)
    # the shading map is pitch black under overlaps (hem, belt): keep the soft part only
    ao = np.clip(ao, .35, 1); ao = .25 + .75 * ao
    if mode in ('plain', 'lum') and nor is not None:           # fold relief also shades the colour a little, as in a photo
        n = nor * 2 - 1; ao = ao * np.clip(1 + (n[..., 1:2] * .22 + n[..., 0:1] * .05), .75, 1.15)
    if mode == 'plain': col = np.repeat(np.clip(.93 * ao * (1 + .012 * noise((H, w), .8)[..., None]), 0, 1), 3, 2)
    elif mode == 'lum': l = lum(a)[..., None]; l = l / max(.02, np.percentile(l[msk], 88)); col = np.repeat(np.clip(.9 * np.clip(l, .12, 1.12) * ao, 0, 1), 3, 2)
    elif mode == 'dark': l = lum(a)[..., None]; col = np.repeat(np.clip(l * .35, 0, .3), 3, 2)
    elif mode == 'beige':       # the dark cloth turned into sand-coloured linen, shirt and tie keep their light parts
        l = lum(a)[..., None]; a = np.where((a.max(2) - a.min(2) > .3)[..., None], np.float32([.86, .88, .9]), a); l = lum(a)[..., None]; kk = np.clip((l - .45) / .15, 0, 1); col = np.clip((np.float32([.74, .64, .52]) * np.clip(.86 + (l - np.median(l[msk])) * 1.6, .45, 1.12) * (1 - kk) + (l * .5 + .46) * kk) * ao, 0, 1)
    elif mode == 'sneaker': col = sneaker(c, f, w, H, lum(a)[..., None])
    else: col = np.clip(a * ao, 0, 1)
    return dict(c=c, f=f, col=np.concatenate([col, np.ones((H, w, 1), np.float32)], 2), nor=nor, slot=slot, rough=rough)
def sneaker(c, f, w, H, l):      # plain white leather trainers: painted by position, so no maker's marks remain
    V = c.V; P, k = m.raster(c.VT, c.FT[f], np.zeros((len(c.VT), 3)), 8, 8); vt = np.zeros((len(c.VT), 3)); vt[c.FT[f].ravel()] = V[c.F[f].ravel()]
    P, k = m.raster(c.VT, c.FT[f], vt, w, H); y0, z0, z1 = V[:, 1].min(), V[:, 2].min(), V[:, 2].max(); y = P[..., 1] - y0; t = (P[..., 2] - z0) / (z1 - z0); x = np.abs(np.abs(P[..., 0]) - np.abs(V[:, 0]).mean())
    col = np.zeros((H, w, 3), np.float32) + np.float32([.90, .89, .87]); sole = y < .27; col[sole] = [.80, .79, .76]; col[(y > .25) & (y < .29)] = [.55, .54, .52]
    lace = (t > .42) & (t < .74) & (x < .2) & (y > .55); s = np.sin(t * 95); col[lace] = np.where(s[lace][:, None] > -.2, np.float32([.95, .95, .94]), np.float32([.45, .44, .43]))
    toe = np.abs(t - .80 + x * .25) < .006; col[toe & ~sole] *= .75; heel = np.abs(t - .2) < .007; col[heel & ~sole] *= .78; sock = y > 1.15; col[sock] = [.12, .12, .13]
    col *= (1 + .02 * noise((H, w), 1.5)[..., None]); return np.clip(ndimage.gaussian_filter(col, (.7, .7, 0)), 0, 1)
