"""The game's animation skeleton (Universal Animation Library, CC0) fitted to a body: same bone names and rest rotations, own proportions."""
import json, os, struct, functools
import numpy as np
import mhlib as m
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
def quat(q): x, y, z, w = q; return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
@functools.lru_cache(None)
def game():
    b = open(ROOT + '/assets/models/q/ual1.glb', 'rb').read(); j = json.loads(b[20:20 + struct.unpack_from('<I', b, 12)[0]]); N = j['nodes']; par = {c: i for i, n in enumerate(N) for c in n.get('children', [])}; W = {}
    def g(i):
        if i not in W:
            n = N[i]; R, p = quat(n.get('rotation', [0, 0, 0, 1])), np.array(n.get('translation', [0, 0, 0]), float)
            if i in par: PR, pp = g(par[i]); R, p = PR @ R, pp + PR @ p
            W[i] = (R, p)
        return W[i]
    out = {}
    for i, n in enumerate(N): R, p = g(i); out[n['name']] = dict(R=R, p=p, parent=N[par[i]]['name'] if i in par else None, q=n.get('rotation', [0, 0, 0, 1]), t=n.get('translation', [0, 0, 0]))
    return out
FING = ['index', 'middle', 'ring', 'pinky']
def order():                 # parents first
    G = game(); names = ['pelvis']; W = m.weights()[0]
    while len(names) < len(W):
        for n in W:
            if n not in names and G[n]['parent'] in names: names.append(n)
    return names
def fit(V, ground):
    """V: body vertices in metres, A pose. Returns joint order, rest positions (T pose), bind matrices (3x4, A-pose vertex -> bone space), pelvis scale"""
    G = game(); B = m.bones_json(); names = order(); A = {}
    for n in names: A[n] = m.joint_pos(V, B['head' if n == 'Head' else n]['head'])
    q = {n: G[n]['p'] for n in names}; mid = lambda P: (P['thigh_l'] + P['thigh_r']) / 2
    s = (mid(A)[1] - ground) / mid(q)[1]; A['pelvis'] = mid(A) + s * (q['pelvis'] - mid(q)); C = {n: np.eye(3) for n in names}
    for S in 'lr':
        d = lambda P, a, b: P[b + '_' + S] - P[a + '_' + S]; K = lambda n: n + '_' + S
        C[K('upperarm')] = m.rot_between(d(A, 'upperarm', 'lowerarm'), d(q, 'upperarm', 'lowerarm'))
        C[K('lowerarm')] = m.rot_between(C[K('upperarm')] @ d(A, 'lowerarm', 'hand'), d(q, 'lowerarm', 'hand')) @ C[K('upperarm')]
        lat = lambda P: d(P, 'index_01', 'pinky_01'); FQ = m.frame(d(q, 'hand', 'middle_01'), lat(q)); C[K('hand')] = FQ @ m.frame(d(A, 'hand', 'middle_01'), lat(A)).T
        for f in FING:
            for k in '123': 
                a, b = (f + '_0' + k, f + '_0' + str(int(k) + 1)) if k != '3' else (f + '_02', f + '_03'); C[K(f + '_0' + k)] = m.frame(d(q, a, b), lat(q)) @ m.frame(d(A, a, b), lat(A)).T
        for k in '123': a, b = ('thumb_0' + k, 'thumb_0' + str(int(k) + 1)) if k != '3' else ('thumb_02', 'thumb_03'); C[K('thumb_0' + k)] = m.rot_between(C[K('hand')] @ d(A, a, b), d(q, a, b)) @ C[K('hand')]
        C[K('thigh')] = m.rot_between(d(A, 'thigh', 'calf'), d(q, 'thigh', 'calf')); C[K('calf')] = m.rot_between(C[K('thigh')] @ d(A, 'calf', 'foot'), d(q, 'calf', 'foot')) @ C[K('thigh')]
        f = d(A, 'foot', 'ball'); g = d(q, 'foot', 'ball'); C[K('foot')] = C[K('ball')] = m.rot_between(np.array([f[0], 0, f[2]]), np.array([g[0], 0, g[2]]))
    P = {'pelvis': A['pelvis'].copy()}
    for n in names[1:]: p = G[n]['parent']; P[n] = P[p] + C[p] @ (A[n] - A[p])
    # legs come straight in the T pose, so the ankles drop a little: put the soles back on the ground
    drop = (P['foot_l'][1] - A['foot_l'][1]); P = {n: v - [0, drop, 0] for n, v in P.items()}
    I = {}
    for n in names: R = G[n]['R']; I[n] = np.concatenate([R.T @ C[n], (R.T @ (-C[n] @ A[n]))[:, None]], 1)
    return names, P, I, s
def local(names, P, ground):
    """local rest positions for the bones, with the ground at 0"""
    G = game(); L = {}
    for n in names:
        p = G[n]['parent']; pp, R = (P[p], G[p]['R']) if p in P else (G['root']['p'] + [0, ground, 0], G['root']['R'])
        L[n] = R.T @ (P[n] - pp)
    return L
