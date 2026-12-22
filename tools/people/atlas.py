import numpy as np
from scipy import ndimage
import mhlib as m
def comps(FT, n):            # connected pieces of the UV layout
    p = np.arange(n)
    def f(x):
        while p[x] != x: p[x] = p[p[x]]; x = p[x]
        return x
    for t in FT: a, b, c = f(t[0]), f(t[1]), f(t[2]); p[b] = a; p[f(c)] = f(a)
    r = np.array([f(t[0]) for t in FT]); return [np.where(r == k)[0] for k in np.unique(r)]
def pack(sz, W, H):          # skyline packing, biggest first; None when it does not fit
    sky = [(0, 0, W)]; out = [None] * len(sz)
    for i in sorted(range(len(sz)), key=lambda i: (-sz[i][1], -sz[i][0])):
        w, h = sz[i]; best = None
        for k in range(len(sky)):
            x = sky[k][0]
            if x + w > W: continue
            y, r, j = 0, w, k
            while r > 0: y = max(y, sky[j][1]); r -= sky[j][2]; j += 1
            if y + h <= H and (best is None or (y + h, x) < best[:2]): best = (y + h, x, y)
        if best is None: return None
        t, x, y = best; out[i] = (x, y); n = []
        for sx, sy, sw in sky:
            a, b = sx, sx + sw
            if b <= x or a >= x + w: n.append((sx, sy, sw)); continue
            if a < x: n.append((a, sy, x - a))
            if b > x + w: n.append((x + w, sy, b - x - w))
        n.append((x, t, w)); n.sort(); sky = []
        for s in n:
            if sky and sky[-1][1] == s[1] and sky[-1][0] + sky[-1][2] == s[0]: sky[-1] = (sky[-1][0], s[1], sky[-1][2] + s[2])
            else: sky.append(s)
    return out
def resize(a, w, h):
    from PIL import Image
    if a.shape[1] == w and a.shape[0] == h: return a
    return np.stack([np.asarray(Image.fromarray(a[..., k]).resize((w, h), Image.BOX if w < a.shape[1] else Image.BILINEAR)) for k in range(a.shape[2])], -1)
def build(parts, size, pad=3):
    """parts: dicts with UV (n,2), FT, F, col (h,w,4), nor (h,w,3) or None, res (relative texel density, may be per face group). Returns atlases and writes part['uv2'] per corner"""
    R = []
    for p in parts:
        for c in ([np.arange(len(p['FT']))] if p.get('share') else comps(p['FT'], len(p['UV']))):         # share: many copies use the same bit of texture
            u = p['UV'][p['FT'][c].ravel()]; lo, hi = u.min(0), u.max(0); hi = np.maximum(hi, lo + 1e-4); H, W = p['col'].shape[:2]
            # texel density follows the real size of the piece, so different garments get matching detail
            v = p['V'][p['F'][c]]; area = np.linalg.norm(np.cross(v[:, 1] - v[:, 0], v[:, 2] - v[:, 0]), axis=1).sum() / 2; t = p['UV'][p['FT'][c]]; ua = np.abs(np.cross(np.c_[t[:, 1] - t[:, 0], 0 * t[:, 0, :1]], np.c_[t[:, 2] - t[:, 0], 0 * t[:, 0, :1]])[:, 2]).sum() / 2 * W * H
            k = np.sqrt(area / ua) * p['res'] if ua > 2 else 0.; k *= p.get('share', 1); R.append((p, c, lo, hi, W, H, k))
    lo_s, hi_s = 8., 20000.; best = None
    for _ in range(18):
        s = (lo_s * hi_s) ** .5; sz = [(max(3, int(np.ceil((hi[0] - lo[0]) * W * min(k * s, 2.5)))) + 2 * pad, max(3, int(np.ceil((hi[1] - lo[1]) * H * min(k * s, 2.5)))) + 2 * pad) for _, _, lo, hi, W, H, k in R]; pos = pack(sz, size, size)
        if pos: best = (s, sz, pos); lo_s = s
        else: hi_s = s
    s, sz, pos = best; col = np.zeros((size, size, 4), np.float32); nor = np.zeros((size, size, 3), np.float32) + [.5, .5, 1.]
    for p in parts: p['uv2'] = np.zeros((len(p['FT']), 3, 2))
    for (p, c, lo, hi, W, H, k), (w, h), (x, y) in zip(R, sz, pos):
        iw, ih = w - 2 * pad, h - 2 * pad; ex, ey = pad / iw * (hi[0] - lo[0]), pad / ih * (hi[1] - lo[1]); g = 2                      # sample a little around the piece, filled with its own edge colours
        mw, mh = w * g, h * g; X = (lo[0] - ex + (np.arange(mw) + .5) / mw * (hi[0] - lo[0] + 2 * ex)) * W - .5; Y = (1 - (hi[1] + ey) + (np.arange(mh) + .5) / mh * (hi[1] - lo[1] + 2 * ey)) * H - .5; gy, gx = np.meshgrid(Y, X, indexing='ij')
        a = np.concatenate([p['col'], p['nor'] if p.get('nor') is not None else np.zeros((H, W, 3), np.float32) + np.float32([.5, .5, 1])], 2)
        x0, x1, y0, y1 = int(max(0, X[0] - 4)), int(min(W, X[-1] + 5)), int(max(0, Y[0] - 4)), int(min(H, Y[-1] + 5)); q = a[y0:y1, x0:x1]; f = max(1, min((X[1] - X[0]), (Y[1] - Y[0])))
        if f > 1.3: q = ndimage.gaussian_filter(q, (f * .42, f * .42, 0))
        smp = np.stack([ndimage.map_coordinates(q[..., ch], [gy - y0, gx - x0], order=1, mode='nearest') for ch in range(7)], -1)
        uv = (p['UV'] - [lo[0] - ex, lo[1] - ey]) / [hi[0] - lo[0] + 2 * ex, hi[1] - lo[1] + 2 * ey]; msk = m.uv_mask(uv, p['FT'][c], mw, mh)
        if p.get('alpha'): keep = smp[..., 3:4].copy(); smp = m.fill_out(smp, msk & (smp[..., 3] > .5)); smp[..., 3:4] = keep * msk[..., None]
        else: smp = m.fill_out(smp, msk); smp[..., 3] = 1
        smp = smp.reshape(h, g, w, g, 7).mean((1, 3)); col[y:y + h, x:x + w] = smp[..., :4]; nor[y:y + h, x:x + w] = smp[..., 4:]
        t = uv[p['FT'][c]]; p['uv2'][c] = np.stack([(x + t[..., 0] * w) / size, 1 - (y + (1 - t[..., 1]) * h) / size], -1)
    return col, nor, s
