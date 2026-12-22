"""Who lives in the town. Everybody is made up, except the hero, who is modelled on the game's owner at their own request (see hero_morph.json: only slider values, no photo)."""
import glob, json, os, time, numpy as np
import mhlib as m, build, extras as x
SKIN = lambda n: [p for p in glob.glob(f'{m.MH}/a/makehuman_system_assets/skins/{n}/*.png') if 'norm' not in p.lower() and 'spec' not in p.lower()][0]
HERO_MORPH = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'hero_morph.json')))
H = m.hexc
def curly_top(xx, y, z):         # thick on top, running out toward the sides (a fade)
    a = np.abs(xx); return x.st(.30, .46, y + np.clip(z, -1, .6) * -.05 + np.clip(-z - .3, 0, 1) * .12) * x.st(.72, .56, a - np.clip(y - .3, 0, 1) * .25)
def full_head(line=.34, low=-.45):          # everywhere hair grows
    def f(xx, y, z): a = np.abs(xx); hl = np.interp(a, [0, .3, .46, .56, .62, .66, .70], [line, line - .01, line - .05, line - .16, line - .34, -.10, -.34]) + .05; return np.where(z > .1, x.st(-.02, .06, y - hl), x.st(low - .15, low + .05, y + np.clip(-z - .35, 0, 1) * .42) * ((a < .74) | (y > .02)))
    return f
def face(seed, k=.26):           # an individual face: small random slider values
    r = np.random.default_rng(seed); skip = ('expression', 'head-scale', 'eye-trans-out'); d = {q: round(float(np.clip(r.normal() * k, -.5, .5)), 3) for q in HERO_MORPH if not any(s in q for s in skip)}; d['expression/units/caucasian/mouth-corner-puller'] = round(float(r.uniform(.05, .30)), 3); return d
# ---------- hair styles: each returns the colour of the painted part (or None) ----------
def hair_of(p, kind, seed):
    if kind == 'curly_fade': x.cap_shell(p, curly_top, .10); x.locks(p, n=420, region=curly_top, length=(.34, .56), radius=(.06, .11), turns=(.8, 1.5), width=.15, lift=.7, sweep=(.03, .1, .25), fall=.9, spread=.2, seed=seed); return dict(top=1., sides=.9, fade=.55, line=.33)
    if kind == 'curls': r = full_head(); x.cap_shell(p, r, .16); x.locks(p, n=620, region=r, length=(.5, .85), radius=(.07, .13), turns=(1., 1.9), width=.17, lift=.75, sweep=(0, .05, .05), fall=1.1, spread=.25, seed=seed); return dict(top=1., sides=.9, fade=0)
    if kind == 'long_curls': r = full_head(low=-.75); x.cap_shell(p, r, .16); x.locks(p, n=700, region=r, length=(1.0, 1.8), radius=(.07, .13), turns=(2., 3.6), width=.22, lift=.55, sweep=(0, .05, -.45), fall=2.6, spread=.2, seed=seed, S=12, part_=.05); return dict(top=1., sides=1., fade=0)
    if kind == 'afro': r = full_head(line=.33); x.cap_shell(p, r, .30, edge=.6); x.locks(p, n=760, region=r, length=(.30, .48), radius=(.06, .10), turns=(1.4, 2.2), width=.13, lift=1., sweep=(0, .1, 0), fall=.05, spread=.3, seed=seed, S=6); return dict(top=1., sides=1., fade=0, line=.35)
    if kind == 'coils': r = full_head(line=.33); x.cap_shell(p, r, .12); x.locks(p, n=700, region=r, length=(.16, .26), radius=(.05, .08), turns=(1.2, 2.), width=.11, lift=1., sweep=(0, 0, 0), fall=.1, spread=.3, seed=seed, S=6); return dict(top=1., sides=1., fade=.2, line=.35)
    if kind == 'crop': x.crop(p, seed=seed); return dict(top=1., sides=.95, fade=.25)
    if kind == 'crop_fade': x.crop(p, seed=seed, sides=.06, n=440, length=(.2, .32)); return dict(top=1., sides=.8, fade=.7)
    if kind == 'quiff': x.crop(p, seed=seed, sides=.10, n=460, length=(.30, .46), sweep=(.10, .40, .25), lift=.35, fall=.7, spread=.12, width=.17, radius=(.02, .05), turns=(.3, .6), shell=.10); return dict(top=1., sides=.85, fade=.5)
    if kind == 'swept': x.crop(p, seed=seed, sides=.35, n=560, length=(.30, .44), sweep=(.6, .05, .25), lift=.2, fall=.7, spread=.12, width=.17, radius=(.01, .04), shell=.08); return dict(top=1., sides=.95, fade=.15)
    if kind == 'buzz': return dict(top=.86, sides=.72, fade=.35)
    if kind == 'shadow': return dict(top=.42, sides=.42, fade=.2)
    if kind == 'balding': r0 = full_head(); r = lambda a, y, z: r0(a, y, z) * x.st(.36, .16, y + np.clip(-z, 0, 1) * -.10); x.locks(p, n=360, region=r, length=(.16, .28), radius=(0, .02), turns=(.1, .3), width=.14, lift=.25, sweep=(0, -.5, -.3), fall=.4, seed=seed, S=5); return dict(top=.10, sides=.9, fade=0, line=.42)
    if kind == 'bald': return None
    if kind.startswith('bun:'): p.hair(kind[4:]); x.bun(p); return dict(top=1., sides=1., fade=0)
    p.hair(kind); return dict(top=1., sides=1., fade=0, line=.34)
def person(p):
    s = p.spec; seed = s['seed']; fem = s['female']
    for c in s['wear']:
        n, o = (c, {}) if isinstance(c, str) else (c[0], dict(c[1])); o = {k: (x.jogger if v == 'jogger' else v) for k, v in o.items()}; p.wear(n, **o)
    if s.get('stripe'): x.stripe(p, s['stripe'])
    if s.get('pockets'): x.pockets(p, s['pockets'])
    if s.get('vest'): x.vest(p, s['vest'])
    p.tuck(); p.eyes(s.get('eyes', 0x4a2f1c)); hc = s['colors']['hair']; dk = tuple(H(hc) * .62); hx = int(dk[0] * 255) << 16 | int(dk[1] * 255) << 8 | int(dk[2] * 255); sc = hair_of(p, s['hair'], seed); bd = s.get('beard'); br = s.get('brow_color', hx if max(dk) < .42 else 0x6d645a)
    def paint(q, a):
        a = x.even(a, s.get('even', .3))
        if bd: a = x.beard(a, bd.get('color', hx), full=bd.get('full', .5), stubble=bd.get('k', .6), moustache=bd.get('m', 1.), neck=bd.get('neck', 1.))
        if sc: a = x.scalp(a, hx, **sc)
        a = x.brows(a, br, thick=.036 if fem else .052, strength=.8, arch=.045 if fem else .03, calm=.028)
        if s.get('lips') or fem: a = x.lips(a, s.get('lips', 0xa8605a), .45)
        r = np.random.default_rng(seed + 5)
        for _ in range(r.integers(0, 4)): a = x.mole(a, r.uniform(-.5, .5), r.uniform(-1.2, .2), r.uniform(.010, .018), .4)
        return a
    if bd and bd.get('long'):
        reg = lambda a, y, z: x.st(-.92, -1.06, y + np.clip(np.abs(a) - .3, 0, 1) * -.55) * (z > .05) * (np.hypot(a / .30, (y + 1.02) / .13) > 1) * (y > -1.6) * (np.abs(a) < .66); x.locks(p, n=320, region=reg, length=(.16 * bd['long'], .30 * bd['long']), radius=(.03, .05), turns=(.7, 1.3), width=.12, lift=.35, sweep=(0, -.7, .15), fall=.5, seed=seed + 1, S=6)
    if fem: p.lashes(brow=None, lash='eyelashes01')
    p.skin(SKIN(s['skin']), tone=s.get('tone', (1, 1, 1)), paint=paint, head=2.1)
    for h in s.get('extra', ()):
        k, a = h[0], (h[1] if len(h) > 1 else {})
        if k == 'wear': p.wear(a)
        else: getattr(x, k)(p, **a)
def hero(p):
    if p.spec.get('suit'): p.wear('suit', paint='beige', cut=(.84, .73, .94, .98)); p.wear('shoes_brown')
    else: p.wear('tee'); p.wear('jeans', paint='plain', shape=x.jogger); p.wear('sneakers'); x.pockets(p, 'jeans')
    p.tuck(); p.eyes(0x55361f)
    def paint(s, a):
        a = x.even(a, .35); a = x.beard(a, 0x33231a, full=.35, stubble=.6); a = x.scalp(a, 0x21170f, top=1., sides=.9, fade=.55, line=.33); a = x.brows(a, 0x2c1e15, thick=.058); a = x.lips(a, 0xa8705f, .6)
        for q in ((.385, -.50, .028, .55), (.30, -.10, .02, .45), (-.33, -.44, .016, .35), (.10, .23, .013, .35), (-.10, -.66, .012, .3)): a = x.mole(a, *q)
        return a
    x.cap_shell(p, curly_top, .10); x.locks(p, n=520, region=curly_top, length=(.36, .60), radius=(.07, .12), turns=(.8, 1.5), width=.15, lift=.7, sweep=(.05, .1, .30), fall=.9, spread=.2, seed=11); p.skin(SKIN('young_caucasian_male'), tone=(1.0, .99, .98), paint=paint, head=2.3)
    if not p.spec.get('suit'): x.chain(p)
    x.earring(p); x.watch(p)
PEOPLE = {'hero': dict(size=2048, make=hero, body=dict(gender=1, age=.5, muscle=.62, weight=.47, height=.5, prop=.65, race={'caucasian': 1}, morph=HERO_MORPH), colors=dict(top=0xf6f6f4, bottom=0x24252a, hair=0x5a3d2a), tags=['hero'], female=False)}
YM, YM2, MM, OM = 'young_caucasian_male', 'young_caucasian_male2', 'middleage_caucasian_male', 'old_caucasian_male'; YF, YF2, MF, OF = 'young_caucasian_female', 'young_caucasian_female2', 'middleage_caucasian_female', 'old_caucasian_female'
AM, AF, MAM, MAF, OAM, OAF = 'young_african_male', 'young_african_female', 'middleage_african_male', 'middleage_african_female', 'old_african_male', 'old_african_female'; SM, SF = 'young_asian_male', 'young_asian_female'
TAN, OLIVE, PALE = (.80, .72, .66), (.90, .84, .78), (1.08, 1.06, 1.06)
_n = [100]
def add(name, sex, age, build_, skin, tone, wear, hair, colors, race=None, tags=(), **o):
    """build_: (muscle, weight, height)"""
    _n[0] += 7; f = sex == 'f'; race = race or {'caucasian': 1}; mu, we, he = build_; he = .47 + (he - .5) * .8; mo = face(o.pop('face', _n[0]), .17 if f else .25); fat = o.pop('belly', 0); mo.update({} if not fat else {'stomach/stomach-pregnant': fat * .55, 'torso/measure-waist-circ': fat * .8, 'torso/measure-hips-circ': fat * .4, 'neck/neck-double': fat, 'neck/neck-scale-horiz': fat * .4, 'head/head-fat': fat * .8}); mo.update(o.pop('morph', {}))
    PEOPLE[name] = dict(size=1024, make=person, female=f, seed=_n[0], skin=skin, tone=tone, wear=wear, hair=hair, colors=dict(top=colors[0], bottom=colors[1], hair=colors[2]), tags=list(tags), body=dict(gender=0 if f else 1, age=age, muscle=mu, weight=we, height=he, prop=o.pop('prop', .6), race=race, morph=mo), **o)
JOG = ('jeans', dict(paint='plain', shape='jogger')); AFR = {'african': 1}; ETH = {'african': .6, 'caucasian': .4}; ASI = {'asian': 1}; ST = dict(k=.5, full=.4)
# men
add('m01', 'm', .50, (.55, .45, .52), YM, PALE, ['tee', 'jeans', 'sneakers'], 'crop', (0x2f6db5, 0x3a4a66, 0x4a3221), beard=ST, tags=['res'])
add('m02', 'm', .52, (.60, .55, .48), YM2, OLIVE, ['polo', 'jeans', 'shoes_brown'], 'crop_fade', (0x24303f, 0x55606e, 0x1c1410), beard=dict(k=.95, full=.6), tags=['res', 'clerk'])
add('m03', 'm', .72, (.45, .72, .42), MM, OLIVE, ['shirt', 'woolpants', 'shoes_brown'], 'balding', (0xb9cbe0, 0x4a4640, 0x5a5650), beard=dict(k=.9, full=0, m=1.6, neck=0), extra=[('wear', 'glasses')], belly=0.5, tags=['res', 'clerk'])
add('m04', 'm', .92, (.35, .50, .36), OM, PALE, ['sweater', 'woolpants', 'shoes_brown'], 'balding', (0x5d6b52, 0x5a5248, 0xd8d4cc), beard=dict(k=.8, full=.7, color=0xd8d4cc), extra=[('wear', 'glasses')], tags=['res', 'old'])
add('m05', 'm', .58, (.45, .52, .46), YM, PALE, ['shirt', 'woolpants', 'shoes_black'], 'crop', (0xf4f4f0, 0x1c1d22, 0x2b1d14), beard=dict(k=1., full=.9, long=1.), extra=[('kippah', dict(color=H(0x20232c)))], tags=['res'])
add('m06', 'm', .50, (.62, .42, .55), AM, (1.35, 1.25, 1.2), ['longtee', JOG, 'sneakers'], 'coils', (0xd9a428, 0x26282e, 0x17110e), race=ETH, beard=dict(k=.45, full=.2), tags=['res'])
add('m07', 'm', .50, (.90, .48, .68), YM2, (1, .97, .94), ['tee', JOG, 'sneakers'], 'buzz', (0x3d434c, 0x2b2e36, 0x9a7b4f), beard=dict(k=.45, full=.4), eyes=0x5f7f8f, tags=['res', 'fit'])
add('m08', 'm', .62, (.45, .88, .45), MM, (1, .96, .94), ['stripes', 'jeans', 'shoes_brown'], 'crop', (0xffffff, 0x3b4a63, 0x2b1d14), beard=dict(k=.95, full=-.6, neck=.3), belly=0.7, tags=['res'])
add('m09', 'm', .60, (.52, .48, .56), MM, OLIVE, ['suit', 'shoes_black'], 'swept', (0xffffff, 0xffffff, 0x2a1d15), beard=dict(k=.3, full=.4), extra=[('watch', {})], tags=['res', 'smart'])
add('m10', 'm', .62, (.68, .58, .48), MM, TAN, ['overall', 'boots'], 'buzz', (0xffffff, 0xffffff, 0x1c1410), beard=dict(k=.7, full=.6), extra=[('cap', dict(color=H(0xd98a1f)))], tags=['res', 'worker'])
add('m11', 'm', .48, (.42, .36, .52), YM, PALE, ['jacket', 'jeans', 'sneakers'], 'curls', (0xffffff, 0x2a3040, 0x3b2719), beard=dict(k=.25, full=.1), tags=['res'])
add('m12', 'm', .74, (.55, .58, .56), MM, PALE, ['jacket', 'woolpants', 'shoes_black'], 'crop', (0xffffff, 0x3a3c42, 0x9a9a98), eyes=0x6d8796, beard=dict(k=.4, full=.4, color=0x77736d), belly=0.3, tags=['res'])
add('m13', 'm', .88, (.42, .50, .44), OAM, (1.0, 1.06, 1.08), ['shirt', 'woolpants', 'shoes_brown'], 'coils', (0xe8dfc8, 0x6b5a45, 0xcac6be), race=ETH, beard=dict(k=.6, full=.3, color=0xcac6be), tags=['res', 'old'])
add('m14', 'm', .54, (.58, .52, .58), YM2, PALE, ['shirt', 'jeans', 'boots'], 'quiff', (0x4f6b4a, 0x4a3d33, 0x9a4a22), eyes=0x5b7a5a, beard=dict(k=.95, full=.7, long=.6), tags=['res'])
add('m15', 'm', .60, (.58, .36, .50), SM, (.96, .95, .92), ['longtee', 'jeans', 'sneakers'], 'swept', (0x7a8794, 0x23262e, 0x14100e), race={'asian': .8, 'caucasian': .2}, face=41, beard=dict(k=.4, full=-.2), tags=['res'])
add('m16', 'm', .60, (.95, .60, .54), YM2, TAN, ['tee', 'jeans', 'boots'], 'shadow', (0x1b1c20, 0x3d3a34, 0x1c1410), beard=dict(k=1., full=.5, long=.5), extra=[('chain', {})], tags=['res', 'fit'])
# women
add('f01', 'f', .50, (.45, .42, .50), YF, PALE, ['ftee', 'fjeans', 'sneakers'], 'long01', (0xe9e4d6, 0x3b4f73, 0x4a2f1e), tags=['res'])
add('f02', 'f', .50, (.58, .36, .56), YF2, (1, .96, .93), ['croptop', 'leggings', 'sneakers'], 'long01', (0x2aa198, 0x23252d, 0xb08a52), eyes=0x56788a, tags=['res', 'fit'])
add('f03', 'f', .68, (.45, .55, .46), MF, OLIVE, ['blouse', 'fskirt', 'flats'], 'toigo_curled_under_bob', (0xc9d6e8, 0x2b2f3a, 0x2a1a12), lips=0xa8443f, tags=['res', 'smart', 'clerk'])
add('f04', 'f', .92, (.35, .58, .34), OF, PALE, ['sweater', 'longskirt', 'flats'], 'toigo_curled_under_bob', (0xa86a7a, 0xffffff, 0xcfcac2), extra=[('wear', 'glasses')], belly=0.3, tags=['res', 'old'])
add('f05', 'f', .50, (.45, .40, .52), AF, (1.15, 1.18, 1.18), ['dress', 'flats'], 'braid01', (0xd9682c, 0xffffff, 0x17100d), race=ETH, extra=[('earring', dict(color=x.GOLD, studs=0, dangle=False)), ('earring', dict(left=False, color=x.GOLD, studs=0, dangle=False))], tags=['res'])
add('f06', 'f', .60, (.42, .55, .46), MF, PALE, ['longtee', 'longskirt', 'flats'], 'buzz', (0x34506b, 0xffffff, 0x3b2719), extra=[('scarf', dict(color=H(0x8d4a6b)))], tags=['res'])
add('f07', 'f', .50, (.48, .46, .48), YF, TAN, ['ftee2', 'fshorts', 'sneakers'], 'long_curls', (0xc94f5c, 0x5a7396, 0x1f1510), tags=['res'])
add('f08', 'f', .58, (.48, .42, .54), YF2, OLIVE, ['fsuit', 'shoes_black'], 'toigo_inverted_bob', (0xffffff, 0xffffff, 0x1f1510), lips=0x9c3f3c, tags=['res', 'smart'])
add('f09', 'f', .62, (.42, .86, .46), MF, OLIVE, ['ftee', 'fjeans', 'sneakers'], 'toigo_blunt_bob', (0x7b4ea3, 0x2b3346, 0x5a2a1c), belly=0.5, tags=['res', 'clerk'])
add('f10', 'f', .52, (.45, .40, .58), YF, PALE, ['dress', 'shoes_black'], 'toigo_curled_under_bob_with_bangs', (0x2f5d50, 0xffffff, 0x9c4320), eyes=0x5b7a5a, lips=0xb04a44, tags=['res'])
add('f11', 'f', .50, (.44, .38, .42), SF, (1, 1, 1), ['ftee2', 'fjeans', 'shoes_black'], 'long01', (0xf2f2f2, 0x24262b, 0x120e0c), race=ASI, tags=['res'])
add('f12', 'f', .84, (.40, .66, .40), OF, OLIVE, ['blouse', 'woolpants', 'flats'], 'short01', (0xb98a4a, 0x3a3440, 0x7a3b2a), lips=0xa04a44, belly=0.35, tags=['res', 'old'])
# police
add('cop1', 'm', .56, (.78, .52, .60), YM2, OLIVE, ['shirt', 'woolpants', 'boots'], 'buzz', (0x24406e, 0x1a2238, 0x1c1410), vest='shirt', beard=dict(k=.35, full=.4), extra=[('cap', dict(color=H(0x17223c)))], tags=['police'])
add('cop2', 'f', .54, (.65, .46, .56), YF2, OLIVE, ['shirt', 'woolpants', 'boots'], 'ponytail01', (0x24406e, 0x1a2238, 0x2a1a12), vest='shirt', tags=['police'])
add('cop3', 'm', .60, (.80, .58, .62), AM, (1.35, 1.25, 1.2), ['shirt', 'woolpants', 'boots'], 'buzz', (0x24406e, 0x1a2238, 0x17110e), race=ETH, vest='shirt', tags=['police'])
# the seven friends (looks from the FRIENDS table of the game)
add('fr1', 'm', .50, (.58, .44, .54), YM, OLIVE, ['tee', 'jeans', 'sneakers'], 'quiff', (0xf2f2f2, 0x2d3550, 0x1c1512), beard=dict(k=.35, full=.3), tags=['friend'])
add('fr2', 'm', .52, (.55, .97, .56), YM2, (1, .96, .92), ['tee', 'jeans', 'sneakers'], 'crop', (0x24262b, 0x4a5a78, 0x171210), beard=dict(k=.7, full=.5), morph={'nose/nose-scale-vert': .35, 'nose/nose-width3': .5, 'nose/nose-base': .3}, belly=1.0, tags=['friend'])
add('fr3', 'm', .50, (.55, .46, .50), YM, PALE, ['tee', 'jeans', 'sneakers'], 'buzz', (0x3d8a55, 0x24262b, 0x4a3221), beard=dict(k=.4, full=.4), extra=[('cap', dict(color=H(0xb53a3a)))], tags=['friend'])
add('fr4', 'm', .50, (.75, .52, .54), YM2, OLIVE, ['tee', JOG, 'sneakers'], 'afro', (0xd9a428, 0x2d3550, 0x2b1d14), beard=dict(k=.5, full=.4), tags=['friend'])
add('fr5', 'm', .50, (.50, .42, .56), YM, PALE, ['longtee', 'jeans', 'sneakers'], 'swept', (0x8a8f99, 0x1f2a3a, 0x9a7b4f), eyes=0x5f7f8f, beard=dict(k=.25, full=.2), tags=['friend'])
add('fr6', 'm', .50, (.68, .46, .54), YM2, TAN, ['longtee', JOG, 'sneakers'], 'crop_fade', (0x15161a, 0x15161a, 0x15110e), stripe='jeans', beard=dict(k=.6, full=.4), extra=[('chain', dict(color=x.GOLD))], tags=['friend'])
add('fr7', 'm', .54, (.60, .54, .52), YM, PALE, ['tee', 'jeans', 'shoes_brown'], 'bald', (0xc94f7c, 0x6b5a45, 0x3b2a1a), beard=dict(k=.75, full=.5), tags=['friend'])
add('heroine', 'f', .50, (.58, .42, .54), YF, (1, .98, .95), ['ftee', 'fjeans', 'sneakers'], 'long_curls', (0xf6f6f4, 0x24252a, 0x4a3122), extra=[('chain', {}), ('earring', {}), ('watch', {})], tags=['hero'])
PEOPLE['hero_suit'] = dict(PEOPLE['hero'], suit=True)
def make(a):
    t = time.time(); name, out = a; s = PEOPLE[name]; p = build.Person(s); s['make'](p); o, c, n = p.finish(s.get('size', 1024)); build.save(out, name, o, c, n)
    json.dump({k: s[k] for k in ('colors', 'tags', 'female') if k in s}, open(f'{out}/{name}.meta', 'w')); return f"{name}: {len(o['P'])} vertices, {len(o['I'])} triangles, {o['height']:.2f} m, pelvis scale {o['scale']:.3f}, {time.time() - t:.0f} s"
