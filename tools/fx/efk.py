#!/usr/bin/env python3
"""A small description language that writes Effekseer editor projects (.efkproj, plain XML, tool version 1.80).

Only the values that differ from the editor's defaults are written, exactly as the editor saves them, so that
tools/fx/build.sh can check every written value against what the editor read back (a misspelled element name would
otherwise be ignored silently). The element names are the property names of the editor's data classes
(Effekseer/Dev/Editor/EffekseerCore/Data/*.cs, MIT); nothing is copied from there, this file only writes the file format.

Units used by the helpers: metres, seconds, degrees. Effekseer itself counts in frames (60 a second): the helpers convert.
Axes: Y is up. Effects that have a direction are made along +Z and turned by the game when they are played."""
from xml.sax.saxutils import escape

FPS = 60.0


# ---------- values ----------
def num(v):
    if isinstance(v, bool):
        return 'True' if v else 'False'
    if isinstance(v, int):
        return str(v)
    s = ('%.6g' % v)
    return s


def rng(v, default=0.0):
    """a 'value with random' (min..max). v: number or (min, max). Only the parts that differ from the default are written."""
    lo, hi = (v, v) if not isinstance(v, (tuple, list)) else v
    lo, hi = min(lo, hi), max(lo, hi)
    out = {}
    c = (lo + hi) / 2.0
    if abs(c - default) > 1e-9: out['Center'] = c
    if abs(hi - default) > 1e-9: out['Max'] = hi
    if abs(lo - default) > 1e-9: out['Min'] = lo
    return out


def irng(v, default):
    """integer 'value with random' (frames, sheet numbers)"""
    lo, hi = (v, v) if not isinstance(v, (tuple, list)) else v
    lo, hi = int(round(min(lo, hi))), int(round(max(lo, hi)))
    out = {}
    c = (lo + hi) // 2
    if c != default: out['Center'] = c
    if hi != default: out['Max'] = hi
    if lo != default: out['Min'] = lo
    return out


def vec_rng(v, default=0.0, k=1.0):
    """vector with random: v = (x, y, z), each a number or (min, max); k scales (unit conversion)"""
    out = {}
    for name, c in zip('XYZ', v):
        c = tuple(q * k for q in c) if isinstance(c, (tuple, list)) else c * k
        r = rng(c, default)
        if r: out[name] = r
    return out


def vec(v, default=0.0):
    out = {}
    for name, c in zip('XYZ', v):
        if abs(c - default) > 1e-9: out[name] = c
    return out


def put(d, key, value):
    """add a child only when it has content"""
    if value is None or value == {}:
        return
    d[key] = value


# ---------- motion ----------
def still(pos=(0, 0, 0)):
    return {'Fixed': {'Location': vec(pos)}} if any(pos) else {}


def fly(pos=(0, 0, 0), vel=(0, 0, 0), acc=(0, 0, 0)):
    """position, velocity (m/s), acceleration (m/s2), each component a number or (min, max). In the effect's own axes."""
    p = {}
    put(p, 'Location', vec_rng(pos)); put(p, 'Velocity', vec_rng(vel, 0.0, 1 / FPS)); put(p, 'Acceleration', vec_rng(acc, 0.0, 1 / FPS / FPS))
    return {'Type': 1, 'PVA': p}


EASE = {'linear': 1, 'in2': 10, 'out2': 11, 'inout2': 12, 'in3': 20, 'out3': 21, 'inout3': 22, 'out4': 31, 'out5': 41}


def glide(start=(0, 0, 0), end=(0, 0, 0), ease='out3'):
    """move from start to end over the particle's life, fast at first and slowing down (ease 'out3'), like something thrown into thick air"""
    p = {}
    put(p, 'Start', vec_rng(start)); put(p, 'End', vec_rng(end)); p['Type'] = EASE[ease]
    return {'Type': 2, 'Easing': p}


# ---------- rotation (degrees, degrees per second) ----------
def turned(rot=(0, 0, 0)):
    return {'Fixed': {'Rotation': vec(rot)}} if any(rot) else {}


def spin(rot=(0, 0, 0), vel=(0, 0, 0)):
    p = {}
    put(p, 'Rotation', vec_rng(rot)); put(p, 'Velocity', vec_rng(vel, 0.0, 1 / FPS))
    return {'Type': 1, 'PVA': p}


# ---------- size (metres: a sprite is a 1 x 1 quad) ----------
def size(s):
    """fixed size: a number, or (x, y, z)"""
    s = (s, s, s) if not isinstance(s, (tuple, list)) else s
    v = vec(s, 1.0)
    return {'Fixed': {'Scale': v}} if v else {}


def size_rng(s):
    """random uniform size (min, max), constant during life"""
    return {'Type': 3, 'SinglePVA': {'Scale': rng(s, 1.0)}}


def grow(start, end, ease='out2'):
    """uniform size from start to end over life; each a number or (min, max)"""
    p = {}
    put(p, 'Start', rng(start, 1.0)); put(p, 'End', rng(end, 1.0)); p['Type'] = EASE[ease]
    return {'Type': 4, 'SingleEasing': p}


def grow_xyz(start, end, ease='out2'):
    """size per axis from start to end; each (x, y, z) with numbers or (min, max)"""
    p = {}
    put(p, 'Start', vec_rng(start, 1.0)); put(p, 'End', vec_rng(end, 1.0)); p['Type'] = EASE[ease]
    return {'Type': 2, 'Easing': p}


# ---------- where particles appear ----------
def ball(radius=0.0, tilt=(0, 180), around=(0, 360), aim=True):
    """on a sphere around the emitter. tilt: angle from straight up (0) to straight down (180); around: compass angle.
    aim=True turns each particle's own axes so that its +Y points away from the centre: a velocity along +Y then flies outward."""
    p = {}
    put(p, 'Radius', rng(radius)); put(p, 'RotationX', rng(tilt)); put(p, 'RotationY', rng(around))
    d = {'Type': 1, 'Sphere': p}
    if aim: d = {'EffectsRotation': True, 'Type': 1, 'Sphere': p}
    return d


def box(x=0, y=0, z=0):
    """random offset inside a box: each a number or (min, max)"""
    return {'Point': {'Location': vec_rng((x, y, z))}}


# ---------- forces ----------
def drag(power):
    """air resistance: the particle's own velocity decays by about `power` per second"""
    d = {'Type': 7}
    if power != 1: d['Power'] = float(power)
    return d


def gravity(g=9.8, up=False):
    """world gravity in m/s2 (always straight down, whatever the direction of the effect). up=True: buoyancy, the same thing upward"""
    return {'Type': 8, 'Gravity': {'Gravity': {'Y': (g if up else -g) / FPS / FPS}}}


def turbulence(power, scale=4.0, seed=1):
    d = {'Type': 1}
    if power != 1: d['Power'] = float(power)
    t = {}
    if seed != 1: t['Seed'] = seed
    if scale != 4.0: t['FieldScale'] = float(scale)
    put(d, 'Turbulence', t)
    return d


def bounce(amount=0.3, friction=0.4, height=0.0, lose=0.0):
    """hit the ground plane at the height of the effect's origin (+ height) and bounce"""
    d = {'IsGroundCollisionEnabled': True}
    put(d, 'Bounce', rng(amount, 1.0)); put(d, 'Friction', rng(friction, 0.0))
    if height: d['Height'] = float(height)
    put(d, 'LifetimeReductionPerCollision', rng(lose, 0.0))
    return d


# ---------- colour over life ----------
def colour(*keys):
    """colour over life. One key (r, g, b, a) is a fixed colour; several keys (percent of life, r, g, b, a) make a curve (0..255)."""
    if len(keys) == 1 and len(keys[0]) == 4:
        r, g, b, a = keys[0]
        d = {}
        for n, v in zip('RGBA', (r, g, b, a)):
            if v != 255: d[n] = int(v)
        return {'Fixed': d} if d else {}
    chans = {}
    for ci, n in enumerate('RGBA'):
        ch = {'Sampling': 2}
        for i, k in enumerate(keys):
            t, v = float(k[0]), float(k[1 + ci])
            ch['Key%d' % i] = {'Frame': int(round(t)), 'Value': v, 'LeftX': t, 'LeftY': v, 'RightX': t, 'RightY': v, 'InterpolationType': 1}
        chans[n] = ch
    return {'Type': 3, 'FCurve': {'FCurve': {'Keys': chans}}}


BILLBOARD = {'face': 0, 'spin': 3, 'dir': 4, 'upright': 1, 'free': 2}
BLEND = {'opaque': 0, 'blend': 1, 'add': 2, 'sub': 3, 'mul': 4}


def sprite(tex, blend='blend', billboard='face', sheets=None, sheet=None, fade_in=0, fade_out=0, ztest=True, emissive=1.0):
    """drawing settings of a sprite node. tex: file in Texture/. sheets=(columns, rows, cell width px, cell height px): one random cell of
    an atlas per particle (sheet=(first, last) narrows the choice). billboard: 'face' the camera, 'spin' (face it and use the Z rotation),
    'dir' (stretched along the movement), 'upright' (turns around the vertical axis only), 'free' (a quad in space that uses the node's rotation)."""
    rc = {'ColorTexture': 'Texture/' + tex}
    if emissive != 1.0: rc['EmissiveScaling'] = float(emissive)
    rc['Wrap'] = 1
    if BLEND[blend] != 1: rc['AlphaBlend'] = BLEND[blend]
    if not ztest: rc['ZTest'] = False
    if fade_in:
        rc['FadeInType'] = 1
        if round(fade_in * FPS) != 1: rc['FadeIn'] = {'Frame': float(round(fade_in * FPS))}
    if fade_out:
        rc['FadeOutType'] = 1
        if round(fade_out * FPS) != 1: rc['FadeOut'] = {'Frame': float(round(fade_out * FPS))}
    if sheets:
        cols, rows, cw, ch = sheets
        ap = {'Size': {'X': float(cw), 'Y': float(ch)}, 'FrameLength': {'Infinite': True}}
        if cols != 1: ap['FrameCountX'] = cols
        if rows != 1: ap['FrameCountY'] = rows
        put(ap, 'StartSheet', irng(sheet if sheet is not None else (0, cols * rows - 1), 0))
        rc['UV'] = 2; rc['UVAnimation'] = {'AnimationParams': ap}
    dv = {}
    if BILLBOARD[billboard] != 0: dv['Sprite'] = {'Billboard': BILLBOARD[billboard]}
    return rc, dv


# ---------- nodes ----------
BIND = {'never': 0, 'spawn': 1, 'always': 2}


def node(name, count=1, life=1.0, every=None, delay=0, bind='always', move=None, rot=None, scale=None, where=None, forces=(), hit=None,
         draw=None, tint=None, sort=False, order=0, children=(), die_with_parent=False):
    """One node of the effect tree: an emitter that makes `count` particles (None: without end), one every `every` seconds
    (None: all at once), each living `life` seconds (number or (min, max)). delay: seconds before the first one (number or (min, max)).
    bind: does a living particle follow its parent ('always'), only take its place when it appears ('spawn': it stays behind when
    the emitter moves, right for smoke) or ignore it ('never')."""
    cv = {}
    if count is None: cv['MaxGeneration'] = {'Infinite': True}
    elif count != 1: cv['MaxGeneration'] = {'Value': int(count)}
    if BIND[bind] != 2:
        cv['LocationEffectType'] = BIND[bind]; cv['RotationEffectType'] = BIND[bind]; cv['ScaleEffectType'] = BIND[bind]
    lf = tuple(max(1, round(q * FPS)) for q in life) if isinstance(life, (tuple, list)) else max(1, round(life * FPS))
    put(cv, 'Life', irng(lf, 100))
    gen = {}
    put(gen, 'GenerationTime', rng(1e-5 if every is None else every * FPS, 1.0))
    dl = tuple(q * FPS for q in delay) if isinstance(delay, (tuple, list)) else delay * FPS
    put(gen, 'GenerationTimeOffset', rng(dl, 0.0))
    put(cv, 'Generation', gen)
    if die_with_parent: cv['Removal'] = {'WhenParentIsRemoved': True}
    n = {}
    put(n, 'CommonValues', cv)
    put(n, 'LocationValues', move); put(n, 'RotationValues', rot); put(n, 'ScalingValues', scale)
    if forces:
        n['LocationAbsValues'] = {'LocalForceField%d' % (i + 1): f for i, f in enumerate(forces)}
    put(n, 'GenerationLocationValues', where)
    dp = {}
    if sort: dp['ZSort'] = 1
    if order: dp['DrawingPriority'] = int(order)
    put(n, 'DepthValues', dp)
    if draw is None:
        n['DrawingValues'] = {'Type': 0}
    else:
        rc, dv = draw
        n['RendererCommonValues'] = rc
        dv = dict(dv); put(dv, 'ColorAll', tint)
        put(n, 'DrawingValues', dv)
    put(n, 'CollisionsValues', hit)
    n['Name'] = name
    n['Children'] = [('Node', c) for c in children]
    return n


def project(nodes, seconds=2.0, loop=False):
    return {'Root': {'Name': 'Root', 'Children': [('Node', c) for c in nodes]},
            'ToolVersion': '1.80.8', 'Version': 3, 'StartFrame': 0, 'EndFrame': int(round(seconds * FPS)), 'IsLoop': 'True' if loop else 'False'}


# ---------- XML ----------
def _xml(name, v, ind, out):
    pad = '  ' * ind
    if isinstance(v, dict):
        if not v: out.append('%s<%s />' % (pad, name)); return
        out.append('%s<%s>' % (pad, name))
        for k, c in v.items(): _xml(k, c, ind + 1, out)
        out.append('%s</%s>' % (pad, name))
    elif isinstance(v, list):
        if not v: out.append('%s<%s />' % (pad, name)); return
        out.append('%s<%s>' % (pad, name))
        for k, c in v: _xml(k, c, ind + 1, out)
        out.append('%s</%s>' % (pad, name))
    else:
        out.append('%s<%s>%s</%s>' % (pad, name, escape(v if isinstance(v, str) else num(v)), name))


def to_xml(proj):
    # no XML comment: the editor only accepts a file that holds the declaration and the root element, nothing else
    out = ['<?xml version="1.0" encoding="utf-8"?>']
    _xml('EffekseerProject', proj, 0, out)
    return '\n'.join(out) + '\n'


def count_nodes(nodes):
    return sum(1 + count_nodes([c for _, c in n['Children']]) for n in nodes)
