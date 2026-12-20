#!/usr/bin/env python3
"""Writes the Material Maker graphs (.ptex) of the game's surfaces into this folder.

The .ptex files are ordinary Material Maker 1.8 projects: open them in the tool to look at or change a graph.
They were authored through this script (node names and parameters are those of the tool's node library).
Running the script again overwrites the .ptex files, so run it only to change graphs here in code.
Every graph ends in the tool's Material node with three inputs connected: albedo (port 0), normal (port 4) and
depth (port 6, depth = 1 - height), which the "Godot/Godot 4 Standard" export target writes as
<name>_albedo.png, <name>_normal.png and <name>_heightmap.png.
"""
import json, pathlib
HERE = pathlib.Path(__file__).resolve().parent

class G:
    def __init__(s, name): s.name, s.nodes, s.conns, s.count = name, [], [], {}
    def node(s, type, _name=None, **params):
        k = s.count.get(type, 0); s.count[type] = k + 1
        name = _name or (type + '_' + str(k) if k else type)
        s.nodes.append({'name': name, 'node_position': {'x': 220 * (len(s.nodes) // 4), 'y': 170 * (len(s.nodes) % 4)}, 'parameters': params, 'type': type})
        return name
    def c(s, a, b, to_port=0, from_port=0): s.conns.append({'from': a, 'from_port': from_port, 'to': b, 'to_port': to_port})
    def then(s, a, type, from_port=0, **params):            # a new node fed by a
        n = s.node(type, **params); s.c(a, n, 0, from_port); return n
    def blend(s, a, b, mode, amount=1.0, mask=None):          # a over b. modes: normal multiply screen overlay lighten darken additive
        modes = ['normal', 'dissolve', 'multiply', 'screen', 'overlay', 'hard_light', 'soft_light', 'burn', 'dodge', 'lighten', 'darken', 'difference', 'additive']
        n = s.node('blend', blend_type=modes.index(mode), amount=amount); s.c(a, n, 0); s.c(b, n, 1)
        if mask: s.c(mask, n, 2)
        return n
    def finish(s, albedo, height, normal_strength=1.0):
        nm = s.then(height, 'normal_map', param0=9, param1=normal_strength, param2=0, param4=1)
        depth = s.then(height, 'invert')
        m = s.node('material', _name='Material', albedo_color={'a': 1, 'b': 1, 'g': 1, 'r': 1, 'type': 'Color'}, ao=1, depth_scale=0.5, emission_energy=1, flags_transparent=False, metallic=0, normal=1, roughness=1, size=9, sss=0)
        s.c(albedo, m, 0); s.c(nm, m, 4); s.c(depth, m, 6)
        d = {'connections': s.conns, 'label': 'Graph', 'longdesc': '', 'name': s.name, 'node_position': {'x': 0, 'y': 0}, 'nodes': s.nodes, 'parameters': {}, 'seed_int': 0, 'shortdesc': '', 'type': 'graph'}
        (HERE / (s.name + '.ptex')).write_text(json.dumps(d, indent='\t', sort_keys=True) + '\n')

def hexc(h): h = h.lstrip('#'); return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
def grad(*pts):            # (pos, '#rrggbb') or (pos, grey)
    out = []
    for pos, v in pts:
        r, g, b = hexc(v) if isinstance(v, str) else (v, v, v)
        out.append({'a': 1, 'r': r, 'g': g, 'b': b, 'pos': pos})
    return {'interpolation': 1, 'points': out, 'type': 'Gradient'}
def grey(g, a, lo=0.0, hi=1.0, p0=0.0, p1=1.0): return g.then(a, 'colorize', gradient=grad((p0, lo), (p1, hi)))

def asphalt():
    g = G('asphalt')
    agg = g.node('fbm', noise=2, scale_x=44, scale_y=44, folds=0, iterations=3, persistence=0.7)            # stones of the aggregate
    fine = g.node('fbm', noise=0, scale_x=120, scale_y=120, folds=0, iterations=2, persistence=0.6)
    worn = g.node('perlin', scale_x=3, scale_y=3, iterations=5, persistence=0.6)            # slow patches of wear
    h = g.blend(fine, agg, 'overlay', 0.5)
    col = g.then(h, 'colorize', gradient=grad((0.0, '#1c1d20'), (0.45, '#3a3b3f'), (0.8, '#55565a'), (1.0, '#8a8a88')))
    col = g.blend(g.then(worn, 'colorize', gradient=grad((0.25, 0.72), (0.75, 1.0))), col, 'multiply', 1.0)
    g.finish(col, h, 0.55)

def pavers():
    g = G('pavers')            # interlocking concrete pavers in herringbone, 10 x 20 cm blocks, the usual Israeli sidewalk
    b = g.node('bricks', pattern=2, repeat=1, rows=10, columns=5, row_offset=0.5, mortar=0.07, bevel=0.14, round=0.12, corner=0.1)
    grain = g.node('fbm', noise=0, scale_x=90, scale_y=90, folds=0, iterations=3, persistence=0.65)
    tone = g.node('colorize', gradient=grad((0.0, 0.74), (1.0, 1.0))); g.c(b, tone, 0, 1)            # every block a little different
    stain = g.then(g.node('perlin', scale_x=4, scale_y=4, iterations=5, persistence=0.6), 'colorize', gradient=grad((0.2, 0.8), (0.8, 1.0)))
    face = g.then(grain, 'colorize', gradient=grad((0.0, '#8f8c85'), (0.5, '#b1aea6'), (1.0, '#cbc8c0')))
    face = g.blend(tone, face, 'multiply')
    face = g.blend(stain, face, 'multiply')
    joint = g.then(b, 'colorize', gradient=grad((0.0, '#4f4b45'), (0.55, '#8a867e'), (1.0, '#ffffff')))
    col = g.blend(joint, face, 'multiply')
    h = g.blend(grey(g, grain, 0.82, 1.0), b, 'multiply')
    g.finish(col, h, 0.9)

def stone():
    g = G('stone')            # Jerusalem stone: courses of pale limestone ashlar with a chiselled face
    b = g.node('bricks', pattern=0, repeat=1, rows=8, columns=3, row_offset=0.5, mortar=0.035, bevel=0.07, round=0.1, corner=0.25)
    chisel = g.node('fbm', noise=2, scale_x=26, scale_y=26, folds=0, iterations=4, persistence=0.65)
    lumps = g.node('perlin', scale_x=10, scale_y=10, iterations=5, persistence=0.6)
    rough = g.blend(chisel, lumps, 'overlay', 0.7)
    tone = g.node('colorize', gradient=grad((0.0, '#d9c59a'), (0.3, '#ead9b4'), (0.6, '#e3cfa6'), (0.8, '#f0e3c6'), (1.0, '#d3bd8f'))); g.c(b, tone, 0, 1)
    face = g.blend(g.then(rough, 'colorize', gradient=grad((0.0, 0.66), (0.5, 0.9), (1.0, 1.0))), tone, 'multiply')
    joint = g.then(b, 'colorize', gradient=grad((0.0, '#8f8672'), (0.45, '#cfc6b0'), (1.0, '#ffffff')))
    col = g.blend(joint, face, 'multiply')
    h = g.blend(grey(g, rough, 0.55, 1.0), b, 'multiply')
    g.finish(col, h, 1.0)

def plaster():
    g = G('plaster')            # sprayed exterior plaster: a fine sandy bump and faint weather marks
    spray = g.node('fbm', noise=2, scale_x=70, scale_y=70, folds=0, iterations=3, persistence=0.6)
    wave = g.node('perlin', scale_x=8, scale_y=8, iterations=4, persistence=0.55)
    marks = g.node('perlin', scale_x=2, scale_y=5, iterations=6, persistence=0.65)
    h = g.blend(spray, wave, 'overlay', 0.8)
    col = g.then(h, 'colorize', gradient=grad((0.0, '#cfcbc2'), (0.5, '#eeebe4'), (1.0, '#ffffff')))
    col = g.blend(g.then(marks, 'colorize', gradient=grad((0.25, 0.86), (0.7, 1.0))), col, 'multiply')
    g.finish(col, h, 0.45)

def rooftiles():
    g = G('rooftiles')            # terracotta tiles: 8 half-round tiles across, 6 overlapping rows down the slope
    prof = g.node('pattern', mix=0, x_wave=0, x_scale=8, y_wave=3, y_scale=6)            # round across, ramp along each row
    rowlip = g.node('pattern', mix=0, x_wave=4, x_scale=8, y_wave=3, y_scale=6)            # the ramp alone: the shadow line under each row
    b = g.node('bricks', pattern=4, repeat=1, rows=6, columns=8, row_offset=0, mortar=0.0, bevel=0.0, round=0, corner=0)
    grain = g.node('fbm', noise=0, scale_x=60, scale_y=60, folds=0, iterations=3, persistence=0.6)
    grime = g.node('perlin', scale_x=3, scale_y=6, iterations=5, persistence=0.65)
    tone = g.node('colorize', gradient=grad((0.0, '#a8502f'), (0.35, '#c4633c'), (0.65, '#b85a36'), (0.85, '#cf7349'), (1.0, '#9c4a2e'))); g.c(b, tone, 0, 1)
    shade = g.then(prof, 'colorize', gradient=grad((0.0, 0.42), (0.25, 0.8), (1.0, 1.0)))
    lip = g.then(rowlip, 'colorize', gradient=grad((0.0, 0.5), (0.12, 1.0), (1.0, 1.0)))
    col = g.blend(shade, tone, 'multiply')
    col = g.blend(lip, col, 'multiply')
    col = g.blend(g.then(grime, 'colorize', gradient=grad((0.2, 0.74), (0.75, 1.0))), col, 'multiply')
    col = g.blend(g.then(grain, 'colorize', gradient=grad((0.0, 0.86), (1.0, 1.0))), col, 'multiply')
    h = g.blend(grey(g, grain, 0.9, 1.0), prof, 'multiply')
    g.finish(col, h, 1.0)

def grass():
    g = G('grass')            # mown lawn seen from above: blades as short strokes over soft clumps
    blades = g.node('scratches', length=0.09, width=0.28, layers=12, waviness=0.35, angle=0, randomness=1.0)
    blades2 = g.node('scratches', length=0.06, width=0.2, layers=10, waviness=0.3, angle=70, randomness=1.0)
    clumps = g.node('perlin', scale_x=9, scale_y=9, iterations=5, persistence=0.65)
    fine = g.node('fbm', noise=0, scale_x=110, scale_y=110, folds=0, iterations=2, persistence=0.6)
    st = g.blend(blades, blades2, 'lighten')
    h = g.blend(grey(g, st, 0.0, 0.75), grey(g, clumps, 0.1, 0.55), 'additive')
    h = g.blend(grey(g, fine, 0.75, 1.0), h, 'multiply')
    col = g.then(h, 'colorize', gradient=grad((0.0, '#2c4a1c'), (0.3, '#456b28'), (0.6, '#6a9338'), (0.85, '#93b44e'), (1.0, '#c3cf7a')))
    dry = g.then(g.node('perlin', scale_x=4, scale_y=4, iterations=4, persistence=0.6), 'colorize', gradient=grad((0.3, '#fff3c4'), (0.7, '#ffffff')))
    col = g.blend(dry, col, 'multiply')
    g.finish(col, h, 0.8)

def soil():
    g = G('soil')            # dry Mediterranean soil: packed pale earth, fine cracks, small stones lying on it
    lumps = g.node('perlin', scale_x=7, scale_y=7, iterations=8, persistence=0.72)
    dust = g.node('fbm', noise=0, scale_x=100, scale_y=100, folds=0, iterations=3, persistence=0.6)
    cells = g.node('voronoi', scale_x=9, scale_y=9, stretch_x=1, stretch_y=1, intensity=1, randomness=1)
    warp = g.node('warp', mode=0, amount=0.12, eps=0.05); g.c(cells, warp, 0, 1); g.c(lumps, warp, 1)
    cracks = g.then(warp, 'colorize', gradient=grad((0.0, 0.0), (0.05, 1.0)))            # 0 in the cracks
    dot = g.node('shape', shape=1, sides=7, radius=0.85, edge=0.55)
    stones = g.node('splatter', count=40, inputs=0, scale_x=0.045, scale_y=0.038, rotate=180, scale=0.6, value=0.4, variations=False); g.c(dot, stones)
    pebbles = g.node('splatter', count=220, inputs=0, scale_x=0.018, scale_y=0.015, rotate=180, scale=0.5, value=0.5, variations=False); g.c(dot, pebbles)
    st = g.blend(stones, pebbles, 'lighten')
    ground = g.blend(grey(g, dust, 0.8, 1.0), grey(g, lumps, 0.15, 0.6), 'multiply')
    ground = g.blend(grey(g, cracks, 0.72, 1.0), ground, 'multiply')
    h = g.blend(grey(g, st, 0.0, 1.0, 0.0, 0.6), ground, 'lighten')
    earth = g.then(ground, 'colorize', gradient=grad((0.0, '#6b5639'), (0.3, '#a38a62'), (0.6, '#c2aa7e'), (1.0, '#d8c49b')))
    rockc = g.then(st, 'colorize', gradient=grad((0.0, '#7d7464'), (0.4, '#a39b88'), (1.0, '#c9c1ae')))
    mask = g.then(st, 'colorize', gradient=grad((0.04, 0.0), (0.16, 1.0)))
    col = g.blend(rockc, earth, 'normal', 1.0, mask)
    g.finish(col, h, 0.9)

def rock():
    g = G('rock')            # bare limestone: broken pale-grey blocks with darker joints
    cells = g.node('voronoi', scale_x=5, scale_y=5, stretch_x=1, stretch_y=1, intensity=1, randomness=1)
    big = g.node('perlin', scale_x=4, scale_y=4, iterations=6, persistence=0.75)
    small = g.node('fbm', noise=2, scale_x=30, scale_y=30, folds=0, iterations=4, persistence=0.7)
    warp = g.node('warp', mode=0, amount=0.3, eps=0.045); g.c(cells, warp, 0, 1); g.c(big, warp, 1)
    joints = g.then(warp, 'colorize', gradient=grad((0.0, 0.0), (0.22, 0.8), (1.0, 1.0)))
    face = g.blend(small, big, 'overlay', 0.6)
    h = g.blend(grey(g, face, 0.45, 1.0), joints, 'multiply')
    col = g.then(h, 'colorize', gradient=grad((0.0, '#4a443a'), (0.25, '#8b8475'), (0.55, '#b3ad9d'), (0.8, '#cfc9b8'), (1.0, '#e6e1d3')))
    lichen = g.then(g.node('perlin', scale_x=6, scale_y=6, iterations=5, persistence=0.6), 'colorize', gradient=grad((0.3, '#f2e6c6'), (0.7, '#ffffff')))
    col = g.blend(lichen, col, 'multiply')
    g.finish(col, h, 1.0)

def gravel():
    g = G('gravel')            # crushed stone: two sizes of rounded chips, every chip its own tone
    v1 = g.node('voronoi', scale_x=16, scale_y=16, stretch_x=1, stretch_y=1, intensity=1, randomness=1)
    v2 = g.node('voronoi', scale_x=31, scale_y=31, stretch_x=1, stretch_y=1, intensity=1, randomness=1)
    grit = g.node('fbm', noise=0, scale_x=100, scale_y=100, folds=0, iterations=2, persistence=0.6)
    r1 = g.node('colorize', gradient=grad((0.0, 0.0), (0.3, 1.0))); g.c(v1, r1, 0, 1)
    r2 = g.node('colorize', gradient=grad((0.0, 0.0), (0.3, 0.7))); g.c(v2, r2, 0, 1)
    t1 = g.node('colorize', gradient=grad((0.0, '#8e867a'), (0.3, '#b4ab9b'), (0.55, '#a39480'), (0.8, '#cfc8ba'), (1.0, '#77726a'))); g.c(v1, t1, 0, 2)
    t2 = g.node('colorize', gradient=grad((0.0, '#a09786'), (0.5, '#c2b9a6'), (1.0, '#857d70'))); g.c(v2, t2, 0, 2)
    pick = g.node('colorize', gradient=grad((0.45, 0.0), (0.55, 1.0))); g.c(g.node('perlin', scale_x=14, scale_y=14, iterations=3, persistence=0.6), pick)
    h = g.blend(r1, r2, 'normal', 1.0, pick)
    tone = g.blend(t1, t2, 'normal', 1.0, pick)
    col = g.blend(grey(g, h, 0.35, 1.0), tone, 'multiply')
    col = g.blend(grey(g, grit, 0.85, 1.0), col, 'multiply')
    g.finish(col, h, 1.0)

def concrete():
    g = G('concrete')            # cast concrete: cloudy grey, fine sand grain, a few pores
    cloud = g.node('perlin', scale_x=4, scale_y=4, iterations=6, persistence=0.6)
    sand = g.node('fbm', noise=0, scale_x=110, scale_y=110, folds=0, iterations=3, persistence=0.6)
    pores = g.then(g.node('fbm', noise=2, scale_x=36, scale_y=36, folds=0, iterations=2, persistence=0.5), 'colorize', gradient=grad((0.0, 0.0), (0.1, 1.0)))
    h = g.blend(grey(g, sand, 0.8, 1.0), grey(g, cloud, 0.6, 1.0), 'multiply')
    h = g.blend(grey(g, pores, 0.55, 1.0), h, 'multiply')
    col = g.then(h, 'colorize', gradient=grad((0.0, '#6f6d68'), (0.45, '#a3a19b'), (0.75, '#bdbbb4'), (1.0, '#d6d4cd')))
    g.finish(col, h, 0.5)

def warmup():
    # A graph without a Material node. bake.sh passes it first: loading it gives the tool's render thread time to create its
    # rendering device before the first real material compiles its shaders (see docs/libs/surface.md, "start-up race").
    g = G('_warmup'); prev = None
    for i in range(60):
        p = g.node('perlin', scale_x=4, scale_y=4, iterations=3, persistence=0.5)
        prev = g.blend(prev, p, 'normal', 0.5) if prev else p
    d = {'connections': g.conns, 'label': 'Graph', 'longdesc': '', 'name': g.name, 'node_position': {'x': 0, 'y': 0}, 'nodes': g.nodes, 'parameters': {}, 'seed_int': 0, 'shortdesc': '', 'type': 'graph'}
    (HERE / '_warmup.ptex').write_text(json.dumps(d, indent='\t', sort_keys=True) + '\n')

if __name__ == '__main__':
    for f in (asphalt, pavers, stone, plaster, rooftiles, grass, soil, rock, gravel, concrete, warmup): f()
    print('graphs written to', HERE)
