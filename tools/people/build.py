#!/usr/bin/env python3
"""Builds the realistic people of the game. MH_DIR=<folder filled by fetch.sh> python build.py <out folder> [name ...]
Writes <name>.npz (geometry) and <name>.png/_n.png (atlases); pack.mjs turns them into web/models/people/."""
import os, sys, json, numpy as np
from scipy import ndimage
from PIL import Image
import mhlib as m, skeleton as sk, atlas, garments as gm
def normals(V, F):
    n = np.zeros_like(V); f = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    for k in range(3): np.add.at(n, F[:, k], f)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
def tex_rgba(p):
    a = m.img(p, 'RGBA'); return a
m.Clo.__module__ = 'mhlib'
class Person:
    def __init__(s, spec):
        s.spec = spec; s.V = m.body(spec['body']); s.names, s.W = m.weights(); s.parts = []; s.hidden = np.zeros(len(s.V), bool); s.hidden[13380:] = True; s.N = None
    def clothes_weights(s, c): w = (s.W[c.idx] * np.clip(c.w, 0, None)[:, :, None]).sum(1); return w / np.maximum(w.sum(1, keepdims=True), 1e-9)
    def wear(s, name, grow=0, **o):
        g = gm.paint(name, o.get('paint')); c = g['c']; P = m.fit_clo(c, s.V); f = g['f']; w = s.clothes_weights(c)
        if grow: P = P + normals(P, c.F) * grow
        if 'shape' in o: P = o['shape'](s, P)
        used = np.unique(c.F[f]); lo, hi = P[used, 1].min(), P[used, 1].max(); d = np.array(sorted(c.delete), int); d = d[d < 13380]
        if len(d): y = s.V[d, 1]; arm = np.abs(s.V[d, 0]) > 2.3; k = (y > lo + .25) & (y < hi + .5) if g['f'].size < len(c.F) else np.ones(len(d), bool); s.hidden[d[k]] = True
        
        if 'cut' in o: uv = c.VT[c.FT[f]].mean(1); u0, v0, u1, v1 = o['cut']; f = f[~((uv[:, 0] > u0) & (uv[:, 0] < u1) & (uv[:, 1] > v0) & (uv[:, 1] < v1))]            # a piece of the garment left off, by its place in the picture
        part = dict(V=P, F=c.F[f], UV=c.VT, FT=c.FT[f], N=normals(P, c.F), W=w, col=g['col'], nor=g['nor'], res=o.get('res', .55), slot=g['slot'], rough=g['rough'], name=name); s.parts.append(part); return part
    def hair(s, name, slot=3, res=.7, rough=.6, lift=0, alpha=True):
        c = m.load_clo(name); P = m.fit_clo(c, s.V); a = tex_rgba(c.tex['di']).copy(); l = gm.lum(a[..., :3]); k = a[..., 3] > .5
        if slot: l = np.clip(l / max(.02, np.percentile(l[k], 85)) * .8, .12, 1); a[..., :3] = l[..., None]
        N = normals(P, c.F); h = s.head_center(); r = P - h; r /= np.linalg.norm(r, axis=1, keepdims=True); N = N * np.sign((N * r).sum(1, keepdims=True) + 1e-6); N = N + r * 1.2; N /= np.linalg.norm(N, axis=1, keepdims=True)
        w = s.clothes_weights(c); s.parts.append(dict(V=P + r * lift, F=c.F, UV=c.VT, FT=c.FT, N=N, W=w, col=a, nor=None, res=res, slot=slot, rough=rough, alpha=alpha, two=True, name=name)); s.parts[-1].update(dict(share=1) if name == 'afro01' else {}); return s.parts[-1]            # every card of the afro uses the same whole picture
    def N_full(s):
        if s.N is None: F = m.base()[2]; s.N = normals(s.V, F[(F < 13380).all(1)])
        return s.N
    def head_center(s): return m.joint_pos(s.V, dict(strategy='CUBE', cube_name='joint-head')) + [0, .75, .15]
    def eyes(s, color=0x5a3a22, dark=1.):
        """iris painted in any colour over the grey of the brown eye picture"""
        c = m.load_clo('low-poly'); P = m.fit_clo(c, s.V); a = tex_rgba(f'{m.MH}/a/makehuman_system_assets/eyes/materials/brown_eye.png').copy(); a[..., 3] = 1; g = gm.lum(a[..., :3])[..., None]; mx = a[..., :3].max(2, keepdims=True); iris = np.clip(((mx - a[..., :3].min(2, keepdims=True)) / np.maximum(mx, .02) - .30) * 5, 0, 1); a[..., :3] = ((g * .9 + a[..., :3] * .1) * .92 * (1 - iris) + np.float32(m.hexc(color)) * (.35 + 3.2 * g) * iris) * dark; a = np.clip(a, 0, 1)
        s.parts.append(dict(V=P, F=c.F, UV=c.VT, FT=c.FT, N=normals(P, c.F), W=s.clothes_weights(c), col=a, nor=None, res=3.2, slot=0, rough=.12, name='eyes'))
    def lashes(s, brow='eyebrow001', lash='eyelashes01', dark=.35):
        for n, slot in ((brow, 3), (lash, 0)):
            if not n: continue
            c = m.load_clo(n); P = m.fit_clo(c, s.V); a = tex_rgba(c.tex['di']).copy()
            if slot: a[..., :3] = dark
            else: a[..., :3] = a[..., :3] * .2 + .03
            N = np.tile([0, 0, 1.], (len(P), 1)); s.parts.append(dict(V=P + N * .012, F=c.F, UV=c.VT, FT=c.FT, N=N, W=s.clothes_weights(c), col=a, nor=None, res=2.0, slot=slot, rough=.8, alpha=True, two=True, name=n))
    def tuck(s):
        """trousers go in under the tops, and skin that clothes cover completely is left out (rays along the skin's normals)"""
        import extras; g = [p for p in s.parts if not p.get('alpha') and p['name'] not in ('eyes', 'extra')]
        if not g: return
        for q in g:
            for t in g:
                if q['slot'] != 2 or t['slot'] != 1: continue
                u = np.unique(q['F']); u = u[q['V'][u, 1] > t['V'][np.unique(t['F']), 1].min() - .1]; n = q['N'][u]; d, _ = extras.cast(t['V'], t['F'], q['V'][u] - n * .45, n, .9); k = np.isfinite(d) & (d < .66); q['V'] = q['V'].copy(); q['V'][u[k]] += n[k] * (d[k] - .66)[:, None]
        V = np.concatenate([p['V'] for p in g]); o = np.cumsum([0] + [len(p['V']) for p in g]); F = np.concatenate([p['F'] + k for p, k in zip(g, o)]); hd = s.W[:, s.names.index('Head')]; q = np.where((np.arange(len(s.V)) < 13380) & (hd < .2))[0]; N = s.N_full()[q]; cov = np.zeros(len(s.V), bool); cov[13380:] = True
        t, _ = extras.cast(V, F, s.V[q] - N * np.where(s.hidden[q], .3, .05)[:, None], N, 1.6); cov[q] = np.isfinite(t); B = m.base()[2]; B = B[(B < 13380).all(1)]; bad = ~cov
        for _ in range(2): n = bad.copy(); n[B[bad[B].any(1)]] = True; bad = n
        s.hidden = ~bad
        # skin that stays under the edge of a garment lies a little further in, so it never shows through the cloth
        q = np.where(~s.hidden & (np.arange(len(s.V)) < 13380) & (hd < .5))[0]; nk = m.joint_pos(s.V, dict(strategy='CUBE', cube_name='joint-neck')); near = np.where((np.arange(len(s.V)) < 13380) & (np.abs(s.V[:, 0]) < .95) & (s.V[:, 1] > nk[1] - 1.7) & (s.V[:, 1] < nk[1] + 1) & (hd < .5))[0]; s.hidden[near] = False; q = np.union1d(q, near); N = s.N_full()[q]
        t, _ = extras.cast(V, F, s.V[q] - N * .3, N, 1.); s.V = s.V.copy(); s.V[q] -= N * np.where(np.isfinite(t), np.clip(.38 - t, 0, .3), 0)[:, None]
    def skin(s, tex, tone=(1, 1, 1), paint=None, res=1.0, head=2.1, relief=.6):
        V, VT, F, FT = m.base(); a = m.img(tex).copy(); lin = np.clip(m.to_lin(a) * np.float32(tone), 0, 1); a = np.where(lin <= .0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - .055).astype(np.float32); s.N_full()
        if paint: a = paint(s, a)
        H, w = a.shape[:2]; under = ndimage.binary_dilation((a.min(2) > .62) & (a.max(2) - a.min(2) < .10), iterations=3) & (np.arange(H)[:, None] > 0); isB = m.uv_mask(m.base()[1], m.base()[3][(m.base()[2] < 13380).all(1) & (s.W[:, s.names.index('Head')][m.base()[2]] < .1).all(1)], w, H); a = a.copy(); a[under & isB] = [.09, .09, .10]            # the underwear in the skin picture: plain dark, a waistband at most
        yy, xx = np.mgrid[0:H, 0:w]; v = 1 - yy / H; u = xx / w; a[((u < .16) & (np.abs(v - .595) < .06)) | ((u > .74) & (v < .145))] = [.16, .05, .05]            # dark mouth
        l = gm.lum(a); l = l - ndimage.gaussian_filter(l, 6); gy, gx = np.gradient(ndimage.gaussian_filter(l, .8)); k = relief * 14; n = np.stack([-gx * k, gy * k, np.ones_like(l)], -1); n /= np.linalg.norm(n, axis=2, keepdims=True); nor = (n * .5 + .5).astype(np.float32); col = np.concatenate([a, np.ones(a.shape[:2] + (1,), np.float32)], 2)
        vis = (F < 13380).all(1) & ~s.hidden[F].any(1); hw = s.W[:, s.names.index('Head')] + s.W[:, s.names.index('neck_01')]; isH = (hw[F] > .5).all(1)
        # inner pieces are never seen: mouth cavity and eye sockets (red areas of the skin layout)
        c = VT[FT].mean(1); red = ((c[:, 0] < .16) & (np.abs(c[:, 1] - .595) < .06)) | ((c[:, 0] > .74) & (c[:, 1] < .145)); 
        for mask, r in ((isH & ~red, head), (~isH & ~red, res), (red, .12)):
            f = np.where(vis & mask)[0]
            if len(f): s.parts.append(dict(V=s.V, F=F[f], UV=VT, FT=FT[f], N=s.N, W=s.W, col=col, nor=nor, res=r, slot=4, rough=.62, name='skin'))
    def finish(s, size):
        col, nor, dens = atlas.build(s.parts, size); out = {k: [] for k in 'PNUJWRSX'}; idx = []; two = []; base = 0; ground = min(p['V'][np.unique(p['F']), 1].min() for p in s.parts); order = None
        names, JP, IB, scale = sk.fit(s.V / 10, ground / 10); L = sk.local(names, JP, ground / 10); perm = [s.names.index(n) for n in names]
        for pi, p in enumerate(s.parts):
            key = np.concatenate([p['F'].reshape(-1, 1), np.round(p['uv2'].reshape(-1, 2) * 65535).astype(int)], 1); u, inv = np.unique(key, axis=0, return_inverse=True); inv = inv.ravel(); v = u[:, 0]
            W = p['W'][v][:, perm]; j = np.argsort(-W, 1)[:, :4]; w = np.take_along_axis(W, j, 1); w = w / np.maximum(w.sum(1, keepdims=True), 1e-9); j = np.where(w > 0, j, 0)
            out['P'].append(p['V'][v] / 10); out['N'].append(p['N'][v]); out['U'].append(u[:, 1:] / 65535); out['J'].append(j); out['W'].append(w); out['R'].append(np.full(len(v), p['rough'])); out['S'].append(np.full(len(v), p['slot'])); out['X'].append(np.full(len(v), pi)); t = inv.reshape(-1, 3) + base; idx.append(t); two.append(np.full(len(t), 1 if p.get('two') else 0))
            base += len(v)
        o = {k: np.concatenate(v) for k, v in out.items()}; o['P'][:, 1] -= ground / 10; o['I'] = np.concatenate(idx); o['T'] = np.concatenate(two); IBg = np.stack([IB[n] for n in names]).copy()
        IBg[:, :, 3] += IBg[:, :, 1] * (ground / 10)            # vertices were lowered to the ground
        o.update(names=np.array(names), joints=np.stack([L[n] for n in names]), ibm=IBg, scale=scale, height=o['P'][:, 1].max(), parts=np.array([p['name'] for p in s.parts])); return o, col, nor
def save(out, name, o, col, nor):
    """raw arrays for pack.mjs plus the atlases as PNG"""
    A = [('P', '<f4'), ('N', '<f4'), ('U', '<f4'), ('J', 'u1'), ('W', '<f4'), ('R', '<f4'), ('S', 'u1'), ('I', '<u4'), ('T', 'u1')]; head = dict(name=name, n=len(o['P']), arrays={}, bones=o['names'].tolist(), joints=np.round(o['joints'], 5).tolist(), ibm=np.round(o['ibm'], 6).tolist(), scale=round(float(o['scale']), 4), height=round(float(o['height']), 3), parts=o['parts'].tolist()); off = 0
    with open(f'{out}/{name}.raw', 'wb') as f:
        for k, t in A: d = np.ascontiguousarray(o[k]).astype(t).tobytes(); head['arrays'][k] = [off, len(d)]; f.write(d); off += len(d)
    json.dump(head, open(f'{out}/{name}.json', 'w')); Image.fromarray((np.clip(col, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{out}/{name}.png'); Image.fromarray((np.clip(nor, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{out}/{name}_n.png')
if __name__ == '__main__':
    import people; from multiprocessing import Pool
    out = sys.argv[1]; os.makedirs(out, exist_ok=True); names = sys.argv[2:] or list(people.PEOPLE)
    with Pool(min(4, len(names)), maxtasksperchild=3) as p:           # a fresh process now and then: the pictures take a lot of memory
        for r in p.imap_unordered(people.make, [(n, out) for n in names]): print(r, flush=True)
    G = sk.game(); import mhlib; order = sk.order(); json.dump(dict(parent=[G[n]['parent'] for n in order], quat=[G[n]['q'] for n in order], root=dict(t=G['root']['t'], q=G['root']['q'])), open(out + '/skeleton.rest', 'w'))
