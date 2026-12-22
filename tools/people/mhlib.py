"""Offline helpers for tools/people/build.py: MakeHuman CC0 data -> posed, skinned, atlas-textured people.
Only data files are read (base mesh, targets, garments, textures, rig and weight tables). No MakeHuman/MPFB code is used."""
import glob, gzip, json, os, re, functools, inspect
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
Image.MAX_IMAGE_PIXELS = None
MH = os.environ.get('MH_DIR', '/tmp/mh')             # see fetch.sh
D = MH + '/m/data/'; T = D + 'targets/'

def disk(f):                 # results kept in $MH_DIR/cache, keyed by the function's module text: a rebuild repaints only what changed
    import hashlib, pickle
    key = hashlib.md5(open(f.__code__.co_filename, 'rb').read() if f.__name__ == 'paint' else inspect.getsource(f).encode()).hexdigest()[:10]
    @functools.lru_cache(2)
    def g(*a):
        p = f'{MH}/cache/{f.__name__}_{"_".join(str(x) for x in a)}_{key}.pkl'
        if os.path.exists(p): return pickle.load(open(p, 'rb'))
        r = f(*a); os.makedirs(MH + '/cache', exist_ok=True); t = f'{p}.{os.getpid()}'; pickle.dump(r, open(t, 'wb'), 4); os.replace(t, p); return r
    return g
# ---------- files ----------
def read_obj(path):
    V, VT, F, FT = [], [], [], []
    for l in open(path, errors='replace'):
        if l.startswith('v '): V.append([float(x) for x in l.split()[1:4]])
        elif l.startswith('vt '): VT.append([float(x) for x in l.split()[1:3]])
        elif l.startswith('f '):
            c = [p.split('/') for p in l.split()[1:]]; v = [int(p[0]) - 1 for p in c]; t = [int(p[1]) - 1 if len(p) > 1 and p[1] else 0 for p in c]
            for k in range(1, len(c) - 1): F.append([v[0], v[k], v[k + 1]]); FT.append([t[0], t[k], t[k + 1]])
    return np.array(V), np.array(VT if VT else [[0, 0]]), np.array(F), np.array(FT)
@functools.lru_cache(None)
def base():
    return read_obj(D + '3dobjs/base.obj')
@functools.lru_cache(None)
def target(name):
    p = T + name + '.target.gz'
    if not os.path.exists(p): return None
    a = np.array([l.split() for l in gzip.open(p, 'rt') if l.strip() and l[0] != '#'], float)
    a = a.reshape(-1, 4); return a[:, 0].astype(int), a[:, 1:4]
def add(V, name, w):
    if abs(w) < 1e-4: return
    t = target(name)
    if t is None: raise KeyError(name)
    V[t[0]] += t[1] * w
def two(v, lo, mid, hi): return {lo: max(0, 1 - 2 * v), mid: 1 - abs(2 * v - 1), hi: max(0, 2 * v - 1)}
# signed slider: 'nose/nose-hump' +0.4 -> nose-hump-incr 0.4; pairs are looked up in the folder
PAIRS = [('incr', 'decr'), ('up', 'down'), ('out', 'in'), ('forward', 'backward'), ('convex', 'concave'), ('uncompress', 'compress')]
def slider(V, name, w):
    if target(name): return add(V, name, w)
    for a, b in PAIRS:
        if target(name + '-' + a) or target(name + '-' + b): return add(V, name + '-' + (a if w > 0 else b), abs(w))
    raise KeyError(name)
def sym(V, name, w):             # 'eyes/*-eye-scale': both sides
    for s in 'lr': slider(V, name.replace('*', s), w)
def body(p):
    """p: gender 0 f..1 m, age (0.5 = 25 y, 1 = 90 y), muscle, weight, height, prop 0..1, race {caucasian, asian, african}, morph {slider: value}"""
    V = base()[0].copy(); g = {'male': p['gender'], 'female': 1 - p['gender']}; a = p['age']; A = {'young': 1 - (a - 0.5) * 2, 'old': (a - 0.5) * 2}
    M = two(p.get('muscle', .5), 'minmuscle', 'averagemuscle', 'maxmuscle'); W = two(p.get('weight', .5), 'minweight', 'averageweight', 'maxweight')
    R = p.get('race', {'caucasian': 1}); s = sum(R.values()); h, pr = p.get('height', .5), p.get('prop', .5); cup = p.get('cup', .5)
    for gk, gv in g.items():
        for ak, av in A.items():
            for r, rv in R.items(): add(V, f'macrodetails/{r}-{gk}-{ak}', gv * av * rv / s)
            for mk, mv in M.items():
                for wk, wv in W.items():
                    f = gv * av * mv * wv
                    if f < 1e-4: continue
                    add(V, f'macrodetails/universal-{gk}-{ak}-{mk}-{wk}', f)
                    if h != .5: add(V, f'macrodetails/height/{gk}-{ak}-{mk}-{wk}-' + ('maxheight' if h > .5 else 'minheight'), f * abs(h - .5) * 2)
                    if pr != .5: add(V, f'macrodetails/proportions/{gk}-{ak}-{mk}-{wk}-' + ('idealproportions' if pr > .5 else 'uncommonproportions'), f * abs(pr - .5) * 2)
                    if gk == 'female' and cup != .5:
                        n = f'breast/{gk}-{ak}-{mk}-{wk}-' + ('maxcup' if cup > .5 else 'mincup') + '-averagefirmness'
                        if target(n): add(V, n, f * abs(cup - .5) * 2)
    for k, v in p.get('morph', {}).items(): (sym if '*' in k else slider)(V, k, v)
    return V

# ---------- garments, hair, eyes (.mhclo) ----------
class Clo: pass
@functools.lru_cache(None)
def find_clo(name):
    r = glob.glob(f'{MH}/a/*/*/{name}/{name}.mhclo') + glob.glob(f'{MH}/a/*/*/*/{name}.mhclo')
    if not r: raise KeyError(name)
    return r[0]
@functools.lru_cache(None)
def load_clo(name):
    path = find_clo(name); c = Clo(); c.dir = os.path.dirname(path); c.scale = {}; c.refs = []; c.delete = set(); mode = None; c.name = name; mat = None
    for l in open(path, errors='replace'):
        w = l.split()
        if not w or w[0][0] == '#': continue
        if w[0] in ('x_scale', 'y_scale', 'z_scale'): c.scale['xyz'.index(w[0][0])] = (int(w[1]), int(w[2]), float(w[3])); continue
        if w[0] == 'obj_file': c.obj = w[1]; continue
        if w[0] == 'material': mat = w[1]; continue
        if w[0] == 'verts': mode = 'v'; continue
        if w[0] == 'delete_verts': mode = 'd'; continue
        if re.match(r'^[a-zA-Z_]', w[0]): continue
        if mode == 'v':
            if len(w) == 1: c.refs.append((int(w[0]),) * 3 + (1., 0., 0., 0., 0., 0.))
            elif len(w) >= 9: c.refs.append(tuple(int(x) for x in w[:3]) + tuple(float(x) for x in w[3:9]))
            elif len(w) >= 6: c.refs.append(tuple(int(x) for x in w[:3]) + tuple(float(x) for x in w[3:6]) + (0., 0., 0.))
        elif mode == 'd':
            s = ' '.join(w).replace(' - ', '-')
            for t in s.split():
                if '-' in t: a, b = t.split('-'); c.delete.update(range(int(a), int(b) + 1))
                else: c.delete.add(int(t))
    c.V, c.VT, c.F, c.FT = read_obj(os.path.join(c.dir, c.obj)); r = np.array(c.refs); c.idx = r[:, :3].astype(int); c.w = r[:, 3:6]; c.off = r[:, 6:9]
    c.tex = {}
    mats = [os.path.join(c.dir, mat)] if mat else []; mats += sorted(glob.glob(c.dir + '/*.mhmat'))
    for m in mats:
        if not os.path.exists(m): continue
        for l in open(m, errors='replace'):
            w = l.split(None, 1)
            if len(w) == 2 and w[0] in ('diffuseTexture', 'normalmapTexture', 'aomapTexture'): c.tex.setdefault(w[0][:2], os.path.join(c.dir, w[1].strip()))
        if c.tex: break
    return c
def fit_clo(c, V):
    s = np.ones(3)
    for k, (a, b, d) in c.scale.items(): s[k] = abs(V[a][k] - V[b][k]) / d
    return (V[c.idx] * c.w[:, :, None]).sum(1) + c.off * s

# ---------- skeleton ----------
Q_JOINTS = None
def bones_json(): return json.load(open(D + 'rigs/standard/rig.game_engine.json'))
@functools.lru_cache(None)
def groups():
    g = {}
    for k, v in json.load(open(D + 'mesh_metadata/basemesh_vertex_groups.json')).items(): g[k] = np.concatenate([np.arange(a, b + 1) for a, b in v])
    return g
def joint_pos(V, s):
    if s['strategy'] == 'CUBE': return V[groups()[s['cube_name']]].mean(0)
    if s['strategy'] == 'VERTEX': return V[s['vertex_index']]
    if s['strategy'] == 'MEAN': return V[s['vertex_indices']].mean(0)
    raise KeyError(str(s)[:200])
@functools.lru_cache(None)
def weights():
    w = json.load(open(D + 'rigs/standard/weights.game_engine.json'))['weights']; names = [n for n in w if n != 'Root']; n = len(base()[0]); M = np.zeros((n, len(names) + 0), np.float32)
    for k, nm in enumerate(names):
        a = np.array(w[nm]); 
        if len(a): M[a[:, 0].astype(int), k] = a[:, 1]
    for a in w.get('Root', []): M[a[0], names.index('pelvis')] += a[1]
    s = M.sum(1, keepdims=True); M /= np.where(s > 0, s, 1); return ['Head' if n == 'head' else n for n in names], M
def rot_between(a, b):
    a = a / np.linalg.norm(a); b = b / np.linalg.norm(b); v = np.cross(a, b); c = a @ b; K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]]); return np.eye(3) + K + K @ K / (1 + c)
def frame(y, x):             # orthonormal frame from a main direction and a side hint
    y = y / np.linalg.norm(y); x = x - y * (x @ y); x = x / np.linalg.norm(x); return np.stack([x, y, np.cross(x, y)], 1)

# ---------- images ----------
@functools.lru_cache(2)
def img(path, mode='RGB'):
    im = Image.open(path)
    return np.asarray(im.convert(mode)).astype(np.float32) / 255
def to_lin(c): return np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
def hexc(h): return np.array([h >> 16 & 255, h >> 8 & 255, h & 255]) / 255.
def uv_mask(UV, F, w, h, grow=0):
    im = Image.new('L', (w, h)); d = ImageDraw.Draw(im); P = UV * [w, -h] + [0, h]
    for f in F: d.polygon([tuple(P[i]) for i in f], fill=255, outline=255)
    m = np.asarray(im) > 0
    return ndimage.binary_dilation(m, iterations=grow) if grow else m
def fill_out(a, m):              # colours of the nearest valid pixel outside the mask
    if m.all() or not m.any(): return a
    i = ndimage.distance_transform_edt(~m, return_distances=False, return_indices=True); return a[i[0], i[1]]

def raster(UV, F, A, w, h):
    """per-pixel interpolation of a vertex attribute over the UV layout -> (map h x w x n, mask)"""
    P = UV * [w, -h] + [0, h]; out = np.zeros((h, w, A.shape[1]), np.float32); m = np.zeros((h, w), bool)
    for f in F:
        a, b, c = P[f]; x0, x1 = int(max(0, np.floor(min(a[0], b[0], c[0]) - 1))), int(min(w - 1, np.ceil(max(a[0], b[0], c[0]) + 1))); y0, y1 = int(max(0, np.floor(min(a[1], b[1], c[1]) - 1))), int(min(h - 1, np.ceil(max(a[1], b[1], c[1]) + 1)))
        if x1 < x0 or y1 < y0: continue
        d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(d) < 1e-9: continue
        X, Y = np.meshgrid(np.arange(x0, x1 + 1) + .5, np.arange(y0, y1 + 1) + .5); u = ((b[1] - c[1]) * (X - c[0]) + (c[0] - b[0]) * (Y - c[1])) / d; v = ((c[1] - a[1]) * (X - c[0]) + (a[0] - c[0]) * (Y - c[1])) / d; t = 1 - u - v
        e = -0.02; k = (u >= e) & (v >= e) & (t >= e)
        if k.any(): out[y0:y1 + 1, x0:x1 + 1][k] = (u[k][:, None] * A[f[0]] + v[k][:, None] * A[f[1]] + t[k][:, None] * A[f[2]]); m[y0:y1 + 1, x0:x1 + 1] |= k
    return out, m
