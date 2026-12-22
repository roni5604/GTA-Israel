"""Details made by code: stubble and beards, short hair and fades, curls, moles, jewellery, watch, cargo pockets, kippah, cap.
Face areas are given in the frame of a standard head seen from the front: x to the figure's left, y up, both 0 at the picture centre (1 unit = 1 dm)."""
import functools, numpy as np
from scipy import ndimage
import mhlib as m
from garments import noise, lum
STD = dict(gender=1, age=.5, muscle=.55, weight=.45, height=.55)
@m.disk
def std():                   # standard head: vertex positions in the face frame, and the same baked into the skin texture
    V = m.body(STD); c = m.joint_pos(V, dict(strategy='CUBE', cube_name='joint-head')) + [0, .65, .15]; X = V - c; _, VT, F, FT = m.base(); W = m.weights(); h = W[1][:, W[0].index('Head')] + W[1][:, W[0].index('neck_01')]
    k = (F < 13380).all(1) & (h[F] > .05).all(1); vt = np.zeros((len(VT), 3)); vt[FT[k].ravel()] = X[F[k].ravel()]; P, M = m.raster(VT, FT[k], vt, 2048, 2048); return X, P, M
def st(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
@m.disk
def hairs(seed=1):           # fine short hair, as a density texture
    n = noise((2048, 2048), (.35, .9), seed) + .7 * noise((2048, 2048), .5, seed + 1) + .5 * noise((2048, 2048), 5, seed + 2); return np.clip(.5 + n * .2, 0, 1)
def beard(a, color, full=.5, stubble=.6, moustache=1., neck=1.):
    """a: skin 2048 px (sRGB). full: how high it grows on the cheeks, stubble: strength"""
    _, P, M = std(); x, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]; f = full * .16
    line = np.interp(x, [0, .22, .30, .40, .50, .60, .68, .74, .80], [-.90, -.90, -.98 + f, -.95 + f, -.84 + f, -.66 + f, -.38 + f, -.15, .1])      # cheek line: lip corner -> sideburn
    ear = st(.80, .74, x) * st(-.62, -.35, z); under = np.interp(z, [-.5, 0, .5, 1.], [-1.02, -1.28, -1.55, -1.75])            # stops in front of the ear and on the upper neck
    k = st(.16, -.10, y - line) * st(under - .10, under + .16, y) * neck * ear
    lip = st(1.12, .88, np.hypot(x / .27, (y + 1.02) / .125)); mst = st(.31, .20, x) * st(-.80, -.845, y + .10 * np.clip(.1 - x, 0, 1)) * st(-.985, -.93, y + .35 * np.clip(x - .1, 0, 1)) * moustache * (1 - .45 * st(.05, .0, x)) * (z > .3)
    soul = 1 - .55 * st(.05, .13, x) * st(.30, .20, x) * st(-1.24, -1.18, y); k = np.maximum(k * soul * st(.27, .36, x + np.clip(-1.10 - y, 0, 1) * 3), mst); k = ndimage.gaussian_filter(np.clip(k, 0, 1) * (1 - lip) * M, 4); d = hairs(); al = np.clip(k * stubble * (.62 + 1.1 * (d - .5)), 0, .95)[..., None]; col = np.float32(m.hexc(color)) * (.7 + .6 * d[..., None]); return (a * (1 - al) + col * al).astype(np.float32)
def scalp(a, color, top=1., sides=.8, fade=.5, line=.36):
    """short hair painted on the skin. sides: strength above the ears, fade: 0 = even length .. 1 = skin at the ears"""
    _, P, M = std(); x, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]; hl = np.interp(x, [0, .3, .46, .56, .62, .66, .70], [line, line - .01, line - .05, line - .16, line - .34, -.10, -.34])      # hairline and temple corners
    front = st(-.035, .05, y - hl) * (z > -.06); back = st(.12, -.02, z) * st(-.62, -.42, y + np.clip(-z - .35, 0, 1) * .42); k = np.maximum(front, back) * st(-.95, -.8, y + np.clip(-z - .35, 0, 1) * .3); k = np.maximum(k, st(.655, .70, x) * st(-.36, -.24, y) * st(.42, .25, z))
    lo = -.55 + .42 * fade; s = np.maximum(sides * st(lo, lo + .15 + .45 * fade, y + np.clip(-z - .3, 0, 1) * .35), .18 * sides); t = st(.18, .42, y); s = np.maximum(s, top * t) if top >= sides else s * (1 - t) + top * t; d = hairs(5); al = np.clip(ndimage.gaussian_filter(k * M, 3) * s * (.86 + .5 * (d - .5)), 0, .97)[..., None]; col = np.float32(m.hexc(color)) * (.7 + .6 * d[..., None]); return (a * (1 - al) + col * al).astype(np.float32)
def brows(a, color, thick=.052, strength=.85, arch=.03, inner=.115, outer=.60, y0=-.165, calm=0.):
    _, P, M = std(); x, y = np.abs(P[..., 0]), P[..., 1]; t = np.clip((x - inner) / (outer - inner), 0, 1); c = y0 + arch * np.sin(np.pi * np.clip(t * .75, 0, 1)) ** 1.3 * 1.6 - .075 * np.clip(t - .62, 0, 1) ** 1.2 * 2.2 + calm * (1 - t); w = thick * (1 - .72 * np.clip(t - .5, 0, 1) * 2) * (.75 + .25 * st(0, .18, t))
    n = noise((2048, 2048), (.45, 1.6), 9); d = np.clip(.5 + .3 * n, 0, 1); k = st(1.15, .55, np.abs(y - c) / w) * st(inner - .03, inner + .06, x) * st(outer + .02, outer - .10, x) * (P[..., 2] > .3) * M; al = np.clip(k * strength * (.70 + 1.1 * (d - .5)), 0, .96)[..., None]; return (a * (1 - al) + np.float32(m.hexc(color)) * (.7 + .6 * d[..., None]) * al).astype(np.float32)
def lips(a, color, k=.5):    # calmer lip colour
    _, P, M = std(); x, y = np.abs(P[..., 0]), P[..., 1]; w = (st(1.05, .8, np.hypot(x / .27, (y + 1.02) / .11)) * (P[..., 2] > .3) * M * k)[..., None]; l = lum(a)[..., None]; c = np.float32(m.hexc(color)); return (a * (1 - w) + c * (l / .55) * w).astype(np.float32)
def mole(a, x, y, r, dark=.6):
    _, P, M = std(); d = np.hypot(P[..., 0] - x, P[..., 1] - y); k = (st(r, r * .45, d) * (P[..., 2] > 0) * M * dark)[..., None]; return (a * (1 - k) + np.float32([.27, .13, .09]) * k).astype(np.float32)
def even(a, k=.4, red=0):    # calmer skin: less of the photo's blotches
    b = ndimage.gaussian_filter(a, (40, 40, 0)); return np.clip(a * (1 - k) + (a - ndimage.gaussian_filter(a, (9, 9, 0)) + b) * k, 0, 1).astype(np.float32)

# ---------- geometry ----------
def cast(V, F, O, Dr, tmax=5):   # rays against triangles: nearest hit distance and triangle (-1 = none)
    A, E1, E2 = V[F[:, 0]], V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]; lo, hi = V[F].min(1) - 1e-4, V[F].max(1) + 1e-4; T = np.full(len(O), np.inf); I = np.full(len(O), -1); E = O + Dr * tmax; order = np.lexsort((O[:, 2] // .5, O[:, 0] // .5, O[:, 1] // .5))
    for s in range(0, len(O), 64):
        q = order[s:s + 64]; o, d = O[q][:, None], Dr[q][:, None]; bl, bh = np.minimum(O[q], E[q]).min(0), np.maximum(O[q], E[q]).max(0); k = np.where(((hi >= bl) & (lo <= bh)).all(1))[0]            # only triangles near this bundle of rays
        if not len(k): continue
        a, e1, e2 = A[k], E1[k], E2[k]; h = np.cross(d, e2[None]); det = (e1[None] * h).sum(2); det = np.where(np.abs(det) < 1e-9, 1e-9, det); r0 = o - a[None]; u = (r0 * h).sum(2) / det; w = np.cross(r0, np.broadcast_to(e1[None], r0.shape)); v = (d * w).sum(2) / det; t = (e2[None] * w).sum(2) / det
        t = np.where((u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6) & (t > 1e-5) & (t < tmax), t, np.inf); i = t.argmin(1); r = np.arange(len(i)); T[q] = t[r, i]; I[q] = np.where(np.isfinite(t[r, i]), k[i], -1)
    return T, I
def part(p, V, F, UV, col, N=None, W=None, bone=None, **o):
    import build
    if W is None: W = np.zeros((len(V), len(p.names)), np.float32); W[:, p.names.index(bone)] = 1
    q = dict(V=V, F=F, UV=UV, FT=F, N=build.normals(V, F) if N is None else N, W=W, col=col, nor=None, res=.6, slot=0, rough=.5, name='extra'); q.update(o); p.parts.append(q); return q
def flat(c, n=8, jitter=0): a = np.ones((n, n, 4), np.float32); a[..., :3] = c; return a
def grid(nu, nv, closed=False):
    F = []; 
    for i in range(nu - (0 if closed else 1)):
        for j in range(nv - 1): a, b = i * nv + j, ((i + 1) % nu) * nv + j; F += [[a, b, b + 1], [a, b + 1, a + 1]]
    return np.array(F)
def tube(C, r, sides=5, closed=True):  # along a curve; UV runs along it
    n = len(C); T = np.roll(C, -1, 0) - np.roll(C, 1, 0) if closed else np.gradient(C, axis=0); T /= np.linalg.norm(T, axis=1, keepdims=True); up = np.tile([.13, .97, .2], (n, 1)); A = np.cross(T, up); A /= np.linalg.norm(A, axis=1, keepdims=True); B = np.cross(T, A); r = np.broadcast_to(np.asarray(r, float).reshape(-1, 1), (n, 1)) if np.ndim(r) else r
    ring = [C + (A * np.cos(t) + B * np.sin(t)) * r for t in np.linspace(0, 2 * np.pi, sides, endpoint=False)]; V = np.stack(ring, 1).reshape(-1, 3); F = []
    for i in range(n if closed else n - 1):
        for j in range(sides): a, b, c, d = i * sides + j, ((i + 1) % n) * sides + j, ((i + 1) % n) * sides + (j + 1) % sides, i * sides + (j + 1) % sides; F += [[a, c, b], [a, d, c]]
    UV = np.stack([np.repeat(np.arange(n) / n, sides), np.tile(np.arange(sides) / sides, n)], 1); return V, np.array(F), UV
def outside(p, names=None):      # everything worn or bare, as one surface with weights
    V, F, W, o = [], [], [], 0
    for q in p.parts:
        if q.get('alpha') or q['name'] in ('eyes', 'extra') or (names and q['name'] not in names): continue
        V.append(q['V']); F.append(q['F'] + o); W.append(q['W']); o += len(q['V'])
    return np.concatenate(V), np.concatenate(F), np.concatenate(W)
def stdvert(x, y, front=True):   # body vertex under a point of the standard face
    X = std()[0][:13380]; d = np.hypot(X[:, 0] - x, X[:, 1] - y) + (0 if front is None else (X[:, 2] < -.6) * 9); return int(np.argmin(d))
SILVER = [.80, .81, .83]; GOLD = [.86, .66, .27]
def chain(p, color=SILVER, drop=1.05, r=.019, link=True, half=.66):
    J = lambda n: m.joint_pos(p.V, dict(strategy='CUBE', cube_name='joint-' + n)); nk = J('neck'); V, F, W = outside(p); down = lambda x, z: (np.stack([x, np.full(len(x), nk[1] + 3.), z], 1), np.tile([0, -1., 0], (len(x), 1)))
    # over the shoulders beside the neck, down the chest in a U, behind the neck along the collar
    n1, n2 = 64, 30; u = np.linspace(-1, 1, n1); x = u * half; ys = nk[1] + .02; y = ys - drop * (1 - np.abs(u) ** 2.4); T, I = cast(V, F, np.stack([x, y, np.full(n1, 6.)], 1), np.tile([0, 0, -1.], (n1, 1)), 9); T = np.where(np.isfinite(T), T, np.nanmedian(T[np.isfinite(T)])); A = np.stack([x, y, 6 - T], 1)
    t = np.linspace(np.pi / 2, 3 * np.pi / 2, n2 + 2)[1:-1]; D = np.stack([np.sin(t), 0 * t, np.cos(t)], 1); O = np.stack([0 * t, ys + .22 * np.sin(np.linspace(0, np.pi, n2)), np.full(n2, nk[2])], 1); T2, I2 = cast(V, F, O + D * .05, D, 3); T2 = np.where(np.isfinite(T2), T2, .6); T2 = np.minimum(T2, .95); B = O + D * (T2 + .05)[:, None]
    C = np.concatenate([A, B]); ii = np.concatenate([I, I2]); C = ndimage.gaussian_filter1d(C, 2.0, axis=0, mode='wrap'); vn = np.zeros_like(V); 
    import build
    from scipy.spatial import cKDTree
    vn = build.normals(V, F); us = np.unique(F); d, k = cKDTree(V[us]).query(C, 4); k = us[k]; N = vn[k].mean(1); N /= np.linalg.norm(N, axis=1, keepdims=True)
    for _ in range(3): T3, _i = cast(V, F, C + N * .6, -N, 1.2); h = np.where(np.isfinite(T3), .6 - T3, -.01); C = C + N * np.clip(h + r * 1.05, -.05, .4)[:, None]; C = ndimage.gaussian_filter1d(C, .8, axis=0, mode='wrap')
    V2, F2, UV = tube(C, r); col = np.ones((4, 512, 4), np.float32); w = .5 + .5 * np.sign(np.sin(np.arange(512) / 512 * 2 * np.pi * 85)); col[..., :3] = np.float32(color) * (.62 + .42 * w[None, :, None]) if link else np.float32(color)
    w3 = W[k].mean(1); w3 = ndimage.gaussian_filter1d(w3, 2, axis=0, mode='wrap'); w3 /= w3.sum(1, keepdims=True); part(p, V2, F2, UV, col, W=np.repeat(w3, 5, 0), rough=.22, res=1.6)
def ball(c, r, n=6):
    u, v = np.meshgrid(np.linspace(0, np.pi, n), np.linspace(0, 2 * np.pi, n + 2), indexing='ij'); V = np.stack([np.sin(u) * np.cos(v), np.cos(u), np.sin(u) * np.sin(v)], -1).reshape(-1, 3) * r + c; return V, grid(n, n + 2)[:, ::-1], np.stack([u.ravel() / 4, v.ravel() / 7], 1)
def earring(p, left=True, color=SILVER, studs=2, dangle=True):
    s = 1 if left else -1; X = std()[0][:13380]; ear = np.where((X[:, 0] * s > .70) & (np.abs(X[:, 1] + .45) < .4) & (np.abs(X[:, 2]) < .7))[0]; low = ear[np.argsort(X[ear, 1])[:14]]; lobe = p.V[low].mean(0); out = p.V[ear][:, 0].max() if left else p.V[ear][:, 0].min(); c = flat(color)
    t = np.linspace(0, 2 * np.pi, 14, endpoint=False); C = np.stack([lobe[0] + .015 * s + 0 * t, lobe[1] - .03 + np.cos(t) * .062, lobe[2] + .02 + np.sin(t) * .05], 1); V, F, UV = tube(C, .013, 4); part(p, V, F, UV, c, bone='Head', rough=.2)
    if dangle: V, F, UV = tube(np.array([[lobe[0] + .015 * s, lobe[1] - y, lobe[2] + .02] for y in (.09, .14, .24, .29)]), np.array([.008, .028, .024, .004]), 5, False); part(p, V, F, UV, c, bone='Head', rough=.25)
    rim = ear[np.argsort(-X[ear, 0] * s)[:60]]; rim = rim[np.argsort(X[rim, 1])]
    for k in range(studs): i = rim[int(len(rim) * (.12 + .25 * k))]; V, F, UV = ball(p.V[i] + [.012 * s, 0, .015], .024); part(p, V, F, UV, c, bone='Head', rough=.2)
def watch(p, left=True, color=SILVER, face=(.05, .06, .08)):
    s = 'l' if left else 'r'; B = m.bones_json(); A = m.joint_pos(p.V, B['lowerarm_' + s]['head']); H = m.joint_pos(p.V, B['hand_' + s]['head']); d = (H - A) / np.linalg.norm(H - A); c0 = H - d * .30; hand = m.joint_pos(p.V, B['middle_01_' + s]['head']); side = m.joint_pos(p.V, B['index_01_' + s]['head']) - m.joint_pos(p.V, B['pinky_01_' + s]['head']); top = np.cross(side, d) * (1 if left else -1); top /= np.linalg.norm(top); lat = np.cross(d, top); f = m.base()[2]; f = f[(f < 13380).all(1)]
    n = 26; t = np.linspace(0, 2 * np.pi, n, endpoint=False); D = np.outer(np.cos(t), top) + np.outer(np.sin(t), lat); rows = []
    for w, lift in ((-.085, .012), (-.085, .045), (.085, .045), (.085, .012)): o = c0 + d * w; T, _ = cast(p.V, f, np.tile(o, (n, 1)), D, 1.2); T = np.where(np.isfinite(T), T, .3); T = ndimage.gaussian_filter1d(T, 1, mode='wrap'); rows.append(o + D * (T + lift)[:, None])
    V = np.stack(rows, 1).reshape(-1, 3); F = grid(n, 4, True); 
    if ((np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]) * (V[F].mean(1) - c0)).sum(1).mean() < 0): F = F[:, ::-1]
    UV = np.stack([np.repeat(np.arange(n) / n, 4), np.tile(np.arange(4) / 3, n)], 1); col = np.ones((32, 256, 4), np.float32); w = np.sin(np.arange(256) / 256 * 2 * np.pi * 26); col[..., :3] = np.float32(color) * (.9 - .45 * (w > .8))[None, :, None]; col[:, :, :3] *= (1 - .3 * (np.abs(np.abs(np.arange(32) - 15.5) - 5) < 1))[:, None, None]; part(p, V, F, UV, col, bone='lowerarm_' + s, rough=.25, res=1.3)
    T, _ = cast(p.V, f, c0[None], top[None], 1.2); o = c0 + top * (T[0] + .04); q = []
    for h, k in ((0, 1.), (.05, 1.), (.065, .86), (.066, .80)): q += [o + top * h + lat * x * .135 * k + d * y * .15 * k for x, y in ((-1, -.75), (-.75, -1), (.75, -1), (1, -.75), (1, .75), (.75, 1), (-.75, 1), (-1, .75))]
    V = np.array(q + [o + top * .066]); F = [[i * 8 + j, i * 8 + (j + 1) % 8, i * 8 + 8 + (j + 1) % 8] for i in range(3) for j in range(8)] + [[i * 8 + j, i * 8 + 8 + (j + 1) % 8, i * 8 + 8 + j] for i in range(3) for j in range(8)] + [[24 + j, 24 + (j + 1) % 8, 32] for j in range(8)]; F = np.array(F); g = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]) @ top
    if g[-8:].mean() < 0: F = F[:, ::-1]
    L = (V - o) @ np.stack([lat, d], 1) / .32 + .5; rr = np.hypot(*(np.stack(np.meshgrid(np.arange(64), np.arange(64)), 0) / 63 - .5) * 1.0); col = flat(color, 64); dial = np.maximum(*np.abs(np.stack(np.meshgrid(np.arange(64), np.arange(64)), 0) / 63 - .5)) < .33; col[dial, :3] = face; col[30:34, 32:48, :3] = .8; col[18:33, 31:33, :3] = .8; part(p, V, F, L, col, bone='lowerarm_' + s, rough=.2, res=1.6)
def pockets(p, src, slot=2, y=(.62, .30), tilt=0):
    """cargo pocket with a flap on the outside of each thigh"""
    J = lambda n: m.joint_pos(p.V, m.bones_json()[n]['head']); g = [q for q in p.parts if q['name'] == src][0]; seam = np.ones((64, 64, 4), np.float32); u = np.abs(np.arange(64) / 63 - .5) * 2; e = np.maximum(u[None], u[:, None]); seam[..., :3] = (.88 * (1 - .45 * ((e > .86) & (e < .91))) * (1 - .3 * (e > .97)) * (1 + .03 * noise((64, 64), .7)))[..., None]
    for s in 'lr':
        a, b = J('thigh_' + s), J('calf_' + s); sg = 1 if s == 'l' else -1; ln = b - a
        for (h0, h1, wd, lift, res) in ((y[1], y[0] + .06, .62, .10, .55), (y[1] - .035, y[1] + .085, .68, .145, .55)):
            nu, nv = 9, 9; U, H = np.meshgrid(np.linspace(-1, 1, nu), np.linspace(h0, h1, nv), indexing='ij'); O = a + H[..., None] * ln; ang = U * wd + .12; D = np.stack([np.cos(ang) * sg, np.zeros_like(ang), np.sin(ang)], -1); T, I = cast(g['V'], g['F'], O.reshape(-1, 3), D.reshape(-1, 3), 2.5); T = np.where(np.isfinite(T), T, np.nanmedian(np.where(np.isfinite(T), T, np.nan))); edge = np.minimum(1 - np.abs(U), 1 - np.abs(np.linspace(-1, 1, nv))[None]); lf = lift * np.clip(edge / .18, 0, 1) ** .5 - .02 * (edge < .01)
            T = ndimage.gaussian_filter(T.reshape(nu, nv), 1); V = (O + D * (T + lf)[..., None]).reshape(-1, 3); F = grid(nu, nv); w = g['W'][g['F'][np.maximum(I, 0)][:, 0]]
            if (np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]) @ np.array([sg, 0, 0])).mean() < 0: F = F[:, ::-1]
            part(p, V, F, np.stack([(U.ravel() + 1) / 2, 1 - (H.ravel() - h0) / (h1 - h0)], 1), seam, W=w, slot=slot, rough=.92, res=res)
def jogger(p, P):                # trouser legs gathered at the ankle
    B = m.bones_json(); Q = P.copy()
    for s in 'lr': a = m.joint_pos(p.V, B['foot_' + s]['head']); k = (P[:, 0] * (1 if s == 'l' else -1) > 0); h = P[:, 1] - a[1]; f = 1 - .36 * st(1.0, .28, h); Q[k, 0] = (a[0] + (P[:, 0] - a[0]) * f)[k]; Q[k, 2] = (a[2] - .06 + (P[:, 2] - a[2] + .06) * f)[k]; Q[k, 1] = np.where(h < .55, a[1] + .55 + (h - .55) * .62, P[:, 1])[k]
    return Q

# ---------- hair made of locks ----------
@m.disk
def lock_tex(seed=3):
    """four locks side by side: strands with soft tips"""
    r = np.random.default_rng(seed); H, Wd = 256, 256; a = np.zeros((H, Wd, 4), np.float32); y = np.arange(H) / H
    for k in range(4):
        x0 = k * 64
        for i in range(46):
            c = 32 + r.normal() * 10; amp = r.uniform(-7, 7); ph = r.uniform(0, 6); L = r.uniform(.62, 1.); sh = r.uniform(.45, 1.); wd = r.uniform(.8, 1.9)
            cx = c * (1 - y * .25) + 8 * y + amp * np.sin(y * 5 + ph) * y; px = np.arange(64)[None]; d = np.abs(px - cx[:, None]); g = np.clip(wd * (1 - .6 * (y / L) ** 3)[:, None] + .6 - d, 0, 1) * (y < L)[:, None]; b = a[:, x0:x0 + 64]; b[..., :3] = b[..., :3] * (1 - g[..., None]) + sh * g[..., None]; b[..., 3] = np.maximum(b[..., 3], g)
    a[..., :3] *= (.62 + .38 * np.clip(y * 3, 0, 1))[:, None, None]; return a
def locks(p, n=420, length=(.42, .7), radius=(.07, .11), turns=(.8, 1.5), lift=.55, sweep=(0, .1, .55), fall=.6, region=None, width=.17, seed=7, part_=None, rough=.72, S=9, spread=.25):
    """hair that grows from the scalp of the figure, each lock a ribbon wound round its own axis (radius 0 = straight).
    region(x, y, z) -> length factor (0 = none) in standard head coordinates"""
    r = np.random.default_rng(seed); X = std()[0]; F = m.base()[2]; F = F[(F < 13380).all(1)]; C = X[F].mean(1); g = region(C[:, 0], C[:, 1], C[:, 2]); k = g > .02; F, g = F[k], g[k]; A = np.linalg.norm(np.cross(p.V[F[:, 1]] - p.V[F[:, 0]], p.V[F[:, 2]] - p.V[F[:, 0]]), axis=1); i = r.choice(len(F), n, p=A / A.sum()); b = r.dirichlet([1, 1, 1], n); root = (p.V[F[i]] * b[:, :, None]).sum(1); nr = (p.N_full()[F[i]] * b[:, :, None]).sum(1); nr /= np.linalg.norm(nr, axis=1, keepdims=True); hc = p.head_center(); V, UV, NN, FF = [], [], [], []; base = grid(S, 2); un = lambda a: a / (np.linalg.norm(a, axis=-1, keepdims=True) + 1e-9); t = np.linspace(0, 1, S)[:, None]
    for q in range(n):
        gq = g[i[q]]; L = r.uniform(*length) * (.35 + .65 * gq); d = nr[q] * lift + np.array(sweep) + r.normal(size=3) * spread
        if part_ is not None: d[0] += .9 * np.sign(root[q][0] - part_)
        d = un(d); P = root[q] - nr[q] * .02; ax = [P]
        for s in range(1, S): dd = un(d - np.array([0, 1, 0]) * fall * (s / (S - 1)) - nr[q] * .35 * s / (S - 1)); P = P + dd * L / (S - 1); P = P - nr[q] * min(0, (P - root[q]) @ nr[q] - .05); c = P - hc; ax.append(P)
        ax = np.array(ax); T = un(np.gradient(ax, axis=0)); a1 = un(np.cross(T, nr[q] + r.normal(size=3) * .3)); a2 = np.cross(T, a1); R = r.uniform(*radius) * (.5 + .5 * gq) * np.clip(t * 2.2, 0, 1) * (1 - .35 * t); th = r.uniform(0, 6.28) + r.choice([-1, 1]) * 2 * np.pi * r.uniform(*turns) * t; rad = a1 * np.cos(th) + a2 * np.sin(th); pts = ax + rad * R; Tg = un(np.gradient(pts, axis=0)); w = width * r.uniform(.7, 1.25) * np.interp(t, [0, .25, .7, 1], [.8, 1, .85, .45])
        out = un(pts - hc); fn = un(rad * (.6 if R.max() > .02 else 0) + out * .55); side = un(np.cross(Tg, fn)); fn = un(np.cross(side, Tg)); fn *= np.sign((fn * out).sum(1, keepdims=True) + 1e-9)
        k4 = r.integers(4) / 4; o = len(V) * 2 * S; V.append(np.stack([pts - side * w / 2, pts + side * w / 2], 1).reshape(-1, 3)); UV.append(np.stack([np.tile([k4 + .01, k4 + .24], S), 1 - np.repeat(np.linspace(.01, .99, S), 2)], 1)); nn = np.repeat(fn * .7 + out, 2, 0) + np.stack([-side * .4, side * .4], 1).reshape(-1, 3); NN.append(un(nn)); FF.append(base + o)
    part(p, np.concatenate(V), np.concatenate(FF), np.concatenate(UV), lock_tex(), N=np.concatenate(NN), bone='Head', slot=3, rough=rough, alpha=True, two=True, res=3.0, name='locks', share=1)
def cap_shell(p, region, lift, shade=.5, edge=.35):      # closed layer under the locks, so no skin shows between them
    X = std()[0]; F = m.base()[2]; F = F[(F < 13380).all(1)]; f = F[(region(X[F][..., 0], X[F][..., 1], X[F][..., 2]) > edge).all(1)]; u, inv = np.unique(f, return_inverse=True); g = region(X[u, 0], X[u, 1], X[u, 2]); V = p.V[u] + p.N_full()[u] * (lift * np.clip(g, 0, 1))[:, None]; P = (X[u] - X[u].min(0)) / np.ptp(X[u], axis=0); d = hairs()[:256, :256]; c = flat(shade, 256); c[..., :3] *= (.5 + d)[..., None]; part(p, V, inv.reshape(-1, 3), P[:, [0, 2]], c, bone='Head', slot=3, rough=.7, res=.4)

# ---------- hats ----------
def dome(p, rim, tilt=0., lift=.06, slot=0, color=(1, 1, 1), nphi=36, nth=10, rough=.9, puff=0., thick=.03, tex=None, center=(0, .30, -.10), name='extra', res=.6):
    """cloth shell over the skull. rim(phi) -> angle from the top where it ends (phi 0 = front, pi = back), tilt leans the whole hat back"""
    from scipy.spatial.transform import Rotation as Ro
    c0 = p.head_center() + center; f = m.base()[2]; f = f[(f < 13380).all(1)]; hd = p.W[:, p.names.index('Head')]; f = f[(hd[f] > .5).all(1)]; ph = np.linspace(0, 2 * np.pi, nphi, endpoint=False); rt = np.array([rim(min(a, 2 * np.pi - a)) for a in ph]); th = np.linspace(.02, 1, nth)[None] * rt[:, None]; D = np.stack([np.sin(th) * np.sin(ph)[:, None], np.cos(th), np.sin(th) * np.cos(ph)[:, None]], -1); D = Ro.from_euler('x', -tilt).apply(D.reshape(-1, 3)); keep = p.V[f].mean(1); ce = std()[0][f].mean(1); f = f[~((np.abs(ce[:, 0]) > .70) & (np.abs(ce[:, 1] + .45) < .42) & (np.abs(ce[:, 2]) < .7))]; T, _ = cast(p.V, f, np.tile(c0, (len(D), 1)) + D * 3, -D, 3); r = np.where(np.isfinite(T) & (T < 2.5), 3 - T, np.nan).reshape(nphi, nth); r = np.where(np.isnan(r), .80, r); r = ndimage.gaussian_filter(r, (1.2, .8), mode=('wrap', 'nearest')); t = np.linspace(0, 1, nth)[None]; r = r + lift + puff * np.sin(np.pi * t) ; V = c0 + D.reshape(nphi, nth, 3) * r[..., None]; inner = c0 + D.reshape(nphi, nth, 3)[:, -1:] * (r[:, -1:, None] - thick - lift * .7); V = np.concatenate([V, inner], 1); F = grid(nphi, nth + 1, True); V = V.reshape(-1, 3)
    if (np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]) * (V[F].mean(1) - c0)).sum() < 0: F = F[:, ::-1]
    tt = np.linspace(0, .94, nth); tt = np.append(tt, 1.); UV = np.stack([.5 + np.sin(ph)[:, None] * tt * .49, .5 - np.cos(ph)[:, None] * tt * .49], -1).reshape(-1, 2); col = flat(color, 256); yy, xx = np.mgrid[0:256, 0:256] / 255. - .5; rr = np.hypot(yy, xx) / .49; an = np.arctan2(xx, -yy); sh = 1 + .03 * noise((256, 256), .8)
    if tex == 'panels': sh = sh * (1 - .28 * (np.abs(((an / (np.pi / 3)) % 1) - .5) > .492 - .0) * (rr > .05)) * (1 - .15 * (np.abs(rr - .86) < .008))
    if tex == 'knit': sh = sh * (.86 + .14 * np.sin(rr * 90)) * (1 - .12 * (rr > .84))
    if tex == 'scarf': sh = sh * (1 + .10 * np.sin(an * 7 + rr * 9) + .05 * np.sin(an * 17 - rr * 14))
    col[..., :3] *= sh[..., None]; part(p, V, F, UV, col, bone='Head', slot=slot, rough=rough, res=res, name=name); return c0, V.reshape(nphi, nth + 1, 3)
def kippah(p, color=(1, 1, 1), size=.72, slot=0): return dome(p, lambda a: size, tilt=.62, lift=.045, slot=slot, color=color, nphi=26, nth=6, tex='knit', center=(0, .2, -.1), thick=.02)
def cap(p, color=(1, 1, 1), slot=0, visor=None, police=False):      # peaked cap
    c0, V = dome(p, lambda a: 1.36 + .14 * a / np.pi, tilt=-.04, lift=.10, puff=.07, slot=slot, color=color, tex='panels', center=(0, .04, -.05)); n = 15; rim = V[:, -2]; k = np.arange(-n // 2 + 1, n // 2 + 1); k = np.arange(-7, 8); E = rim[k]; u = k / 7.; rows = []
    for j, s in enumerate(np.linspace(0, 1, 5)): w = np.sqrt(np.clip(1 - (u * .96) ** 2, 0, 1)); q = E.copy(); q[:, 2] += .72 * s * w + .02; q[:, 1] -= .16 * s * w + .10 * u * u * s; q[:, 0] *= 1 + .02 * s; rows.append(q)
    top = np.stack(rows, 1); bot = top - [0, .025, 0]; Q = np.concatenate([top, bot[:, ::-1]], 1); VV = Q.reshape(-1, 3); F = grid(15, 10); 
    if np.cross(VV[F[:9, 1]] - VV[F[:9, 0]], VV[F[:9, 2]] - VV[F[:9, 0]])[0, 1] < 0: F = F[:, ::-1]
    UV = np.stack([np.repeat((u + 1) / 2, 10), np.tile(np.linspace(0, 1, 10), 15)], 1); part(p, VV, F, UV, flat(visor if visor is not None else color, 16), bone='Head', slot=slot if visor is None else 0, rough=.85)
def scarf(p, color=(1, 1, 1), slot=0, bun=.42):       # tied head scarf, down over the hairline and the tops of the ears
    c0, V = dome(p, lambda a: 1.30 + .72 * st(.35, 1.9, a), tilt=0., lift=.10, puff=.08, slot=slot, color=color, tex='scarf', center=(0, .04, -.10), nth=14); B, F, UV = ball(np.zeros(3), 1, 9); B = B * [bun * 1.15, bun * .85, bun * .8] + c0 + [0, -.10, -1.0]; c = flat(color, 64); yy, xx = np.mgrid[0:64, 0:64]; c[..., :3] *= (1 + .12 * np.sin(xx * .5 + yy * .25))[..., None]; part(p, B, F, UV, c, bone='Head', slot=slot, rough=.9)
def bun(p, size=.34, at=(0, .42, -.92), color=.55): B, F, UV = ball(np.zeros(3), 1, 9); c = flat(color, 128); d = hairs()[:128, :128]; yy, xx = np.mgrid[0:128, 0:128]; c[..., :3] *= (.75 + .35 * np.sin(xx * .35 + yy * .12 + d * 3) * .5 + .3 * d)[..., None]; part(p, B * size * np.array([1.1, 1, .9]) + p.head_center() + at, F, UV, c, bone='Head', slot=3, rough=.6)
def vest(p, src, text='משטרה', color=(.07, .08, .10), lift=.13):
    """padded vest over the shirt with a word on chest and back"""
    from PIL import Image, ImageDraw, ImageFont
    import build
    g = [q for q in p.parts if q['name'] == src][0]; V0, F0, W = g['V'], g['F'], g['W']; ar = sum(W[:, p.names.index(n + s)] for n in ('upperarm_', 'lowerarm_') for s in 'lr'); u = np.unique(F0); y = V0[:, 1]; nk = m.joint_pos(p.V, dict(strategy='CUBE', cube_name='joint-neck'))[1]; pv = m.joint_pos(p.V, m.bones_json()['spine_01']['head'])[1]; k = (ar < .30) & (y < nk - .12) & (y > pv - .1); f = F0[k[F0].all(1)]; uq, inv = np.unique(f, return_inverse=True); F = inv.reshape(-1, 3); V = V0[uq]; N = build.normals(V0, F0)[uq]; nb = np.zeros(len(uq)); e = np.sort(np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]), axis=1); ue, ct = np.unique(e, axis=0, return_counts=True); nb[ue[ct == 1].ravel()] = 1; V = V + N * np.where(nb > 0, .02, lift)[:, None]
    for _ in range(2):
        a = np.zeros_like(V); c = np.zeros(len(V)); 
        for i in range(3): np.add.at(a, F[:, i], V[F[:, (i + 1) % 3]]); np.add.at(c, F[:, i], 1)
        V = np.where(nb[:, None] > 0, V, V * .5 + a / np.maximum(c, 1)[:, None] * .5)
    for _ in range(2):
        n2 = build.normals(V, F); T, _i = cast(V0, F0, V + n2 * .5, -n2, 1.2); h = np.where(np.isfinite(T), .5 - T, .2); V = V + n2 * (np.clip((.03 if _ else .06) - h, 0, .16) * (h > -.35) * (nb == 0))[:, None]
    n2 = build.normals(V, F); lo, hi = V.min(0), V.max(0); S = 512; im = Image.new('L', (S * 2, S), 0); d = ImageDraw.Draw(im); 
    for ox, sz, yy in ((0, 58, .30), (S, 92, .28)): fo = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', sz); t = text; w = d.textlength(t, font=fo); d.text((ox + S / 2 - w / 2 + (0 if ox else 0), S * yy - sz / 2), t, font=fo, fill=255)
    tx = np.asarray(im, np.float32)[..., None] / 255; col = np.ones((S, S * 2, 4), np.float32); yy, xx = np.mgrid[0:S, 0:S * 2]; bs = np.float32(color) * (1 + .05 * noise((S, S * 2), .8) - .35 * ((yy % 46) < 3) * (yy > S * .5))[..., None]; col[..., :3] = bs * (1 - tx) + .86 * tx; fr = (n2[F].mean(1)[:, 2] > 0); U = (V - lo) / (hi - lo); a = np.stack([U[:, 0] * .5, U[:, 1]], 1); b = np.stack([.5 + (1 - U[:, 0]) * .5, U[:, 1]], 1); UV = np.concatenate([a, b]); FT = np.where(fr[:, None], F, F + len(V)); part(p, V, F, UV, np.clip(col, 0, 1), W=W[uq], N=n2, FT=FT, rough=.85, res=.8)
def stripe(p, src, color=(.95, .95, .95), width=.055, y=(.02, .97)):        # stripe down the outside of the trouser legs
    J = lambda n: m.joint_pos(p.V, m.bones_json()[n]['head']); g = [q for q in p.parts if q['name'] == src][0]
    for s in 'lr':
        sg = 1 if s == 'l' else -1; pts = np.array([J('thigh_' + s), J('calf_' + s), J('foot_' + s)]); h = np.linspace(y[0] * 2, y[1] * 2, 40); C = np.stack([np.interp(h, [0, 1, 2], pts[:, k]) for k in range(3)], 1); ang = np.linspace(-width, width, 3); D = np.stack([np.cos(ang) * sg, 0 * ang, np.sin(ang)], 1); O = np.repeat(C, 3, 0); DD = np.tile(D, (40, 1)); T, I = cast(g['V'], g['F'], O + DD * 2.2, -DD, 2.2); ok = np.isfinite(T); R = np.where(ok, 2.2 - T, .7) + .018; V = O + DD * R[:, None]; F = grid(40, 3); w = g['W'][g['F'][np.maximum(I, 0)][:, 0]]
        if (np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]) @ np.array([sg, 0, 0])).mean() < 0: F = F[:, ::-1]
        part(p, V, F, np.stack([np.tile([0, .5, 1], 40), np.repeat(np.linspace(0, 1, 40), 3)], 1), flat(color), W=w, rough=.8, res=.3)
def crop(p, n=560, length=(.12, .20), seed=3, line=.36, sides=.5, top=1., sweep=(.05, .0, .5), radius=(0, .02), width=.13, turns=(.1, .4), lift=.26, fall=.35, shell=.05, rough=.7, spread=.15):
    """short hair with real volume: fine tufts over a closed layer"""
    def reg(x, y, z):
        a = np.abs(x); hl = np.interp(a, [0, .3, .46, .56, .62, .66, .70], [line, line - .01, line - .05, line - .16, line - .34, -.10, -.34]) + .05; f = np.where(z > .1, st(-.02, .06, y - hl), st(-.62, -.40, y + np.clip(-z - .35, 0, 1) * .42) * ((a < .74) | (y > .02))); return f * (sides + (top - sides) * st(.05, .45, y))
    cap_shell(p, reg, shell, edge=.7); locks(p, n=n, spread=spread, region=reg, length=length, radius=radius, turns=turns, width=width, sweep=sweep, seed=seed, lift=lift, fall=fall, rough=rough, S=5)
