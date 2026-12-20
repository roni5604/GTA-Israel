#!/usr/bin/env python3
"""The game's particle effects, described in Python and written as Effekseer editor projects (tools/fx/proj/*.efkproj).

Every effect here was made for this game (nothing comes from the Effekseer samples). Sizes are in metres, times in seconds,
Y is up, and an effect that has a direction (a muzzle flash, a bullet impact) points along +Z: the game turns it when it plays it.
Each game effect is split in up to two files, because the game dims what is lit by daylight and leaves alone what glows:
  <name>_glow  fire, flashes, sparks: drawn as they are, day and night
  <name>_lit   smoke, dust, debris, blood, glass: multiplied by the ambient light of the hour
A file may have a cheaper twin <file>_lo (about half the particles) for phones.
Run tools/fx/build.sh after changing anything here. The projects can also be opened and edited in the Effekseer editor,
but this script overwrites them: either edit here, or stop generating the effect you edit by hand (see docs/libs/effekseer.md)."""
import pathlib, sys
from efk import (node, project, to_xml, count_nodes, sprite, colour, fly, glide, still, spin, turned, size, size_rng, grow, grow_xyz,
                 ball, box, drag, gravity, turbulence, bounce)

OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent / 'proj'

SMOKE = dict(tex='smoke.png', sheets=(2, 2, 256, 256))
DUST = dict(tex='dust.png', sheets=(2, 2, 128, 128))
FIREBALL = dict(tex='fire.png', sheets=(2, 2, 128, 128), sheet=(0, 1))
FLAME = dict(tex='fire.png', sheets=(2, 2, 128, 128), sheet=(2, 3))
SHARD = dict(tex='shard.png', sheets=(2, 2, 64, 64))
CHUNK = dict(tex='chunk.png', sheets=(2, 2, 64, 64))
ANYROT = spin(rot=(0, 0, (0, 360)))


def n_(count, q):
    return max(1, int(round(count * q)))


# ---------- explosion: a car blowing up (s = 1, a fireball about 7 m across) or a grenade (s = 0.45, less fire, more dust) ----------
def explosion_glow(s=1.0, q=1.0, fire=1.0):
    return [
        node('flash', life=0.12, move=still((0, 1.0 * s, 0)), scale=grow(7 * s, 15 * s), draw=sprite('flash.png', 'add', 'spin'), rot=ANYROT,
             tint=colour((0, 255, 250, 235, 255), (40, 255, 235, 190, 200), (100, 255, 200, 120, 0))),
        node('light', life=0.45, move=still((0, 1.2 * s, 0)), scale=grow(14 * s, 22 * s), draw=sprite('soft.png', 'add'),
             tint=colour((0, 255, 200, 130, 110), (30, 255, 170, 90, 70), (100, 255, 120, 50, 0))),
        node('fireball', count=n_(20 * fire, q), life=(0.55 * (0.6 + 0.4 * fire), 0.95 * (0.6 + 0.4 * fire)), delay=(0, 0.05),
             where=ball((0.2 * s, 0.9 * s), tilt=(0, 80)), move=glide((0, 0, 0), (0, (1.6 * s, 3.4 * s), 0), 'out3'), forces=[gravity(2.4 * s, up=True)],
             rot=spin(rot=(0, 0, (0, 360)), vel=(0, 0, (-60, 60))), scale=grow((1.6 * s, 2.4 * s), (3.4 * s, 4.8 * s), 'out3'),
             draw=sprite(blend='blend', billboard='spin', **FIREBALL), sort=True,
             tint=colour((0, 255, 255, 255, 0), (6, 255, 255, 255, 255), (35, 255, 215, 170, 255), (65, 235, 120, 70, 215), (100, 90, 30, 18, 0))),
        node('core', count=n_(8 * fire, q), life=(0.25, 0.4), where=ball((0, 0.6 * s), tilt=(0, 70)), move=glide((0, 0.5 * s, 0), (0, (1.0 * s, 2.2 * s), 0)),
             rot=ANYROT, scale=grow((1.8 * s, 2.6 * s), (3.2 * s, 4.0 * s)), draw=sprite(blend='add', billboard='spin', **FIREBALL),
             tint=colour((0, 255, 255, 255, 255), (40, 255, 220, 160, 210), (100, 255, 120, 40, 0))),
        node('sparks', count=n_(44, q), life=(0.5, 1.3), where=ball((0.2 * s, 0.8 * s), tilt=(0, 85)), move=fly(vel=(0, (9 * s + 3, 24 * s + 6), 0)),
             forces=[gravity(9.8), drag(0.9)], hit=bounce((0.25, 0.5), (0.2, 0.5), lose=0.15),
             scale=grow_xyz((0.05, (0.5, 0.9), 1), (0.03, 0.12, 1), 'linear'), draw=sprite('streak.png', 'add', 'dir'),
             tint=colour((0, 255, 250, 220, 255), (30, 255, 210, 120, 255), (75, 255, 120, 40, 220), (100, 200, 50, 10, 0))),
        node('ring', life=0.32, move=still((0, 0.15, 0)), rot=turned((90, 0, 0)), scale=grow(2.5 * s, 24 * s, 'out3'), draw=sprite('ring.png', 'add', 'free'),
             tint=colour((0, 255, 240, 220, 150), (50, 255, 235, 215, 60), (100, 255, 230, 210, 0))),
    ]


def explosion_lit(s=1.0, q=1.0, fire=1.0):
    dark = (38, 35, 33) if fire >= 1 else (92, 86, 78)
    late = (70, 68, 66) if fire >= 1 else (130, 124, 114)
    return [
        node('smoke ball', count=n_(22, q), life=(2.2, 3.6), delay=(0.04, 0.22), where=ball((0.3 * s, 1.0 * s), tilt=(0, 85)),
             move=glide((0, 0, 0), (0, (2.4 * s, 5.2 * s), 0), 'out4'), forces=[gravity(1.1 * s, up=True)],
             rot=spin(rot=(0, 0, (0, 360)), vel=(0, 0, (-25, 25))), scale=grow((2.0 * s, 3.0 * s), (5.5 * s, 8.0 * s), 'out3'),
             draw=sprite(blend='blend', billboard='spin', **SMOKE), sort=True,
             tint=colour((0, 120, 70, 40, 0), (5, 110, 66, 40, 235), (16, *dark, 235), (55, *late, 170), (100, *late, 0))),
        node('column', count=n_(26, q), life=(2.4, 3.8), every=0.055 / q, delay=0.25, bind='spawn', where=box((-0.8 * s, 0.8 * s), (0.5 * s, 1.5 * s), (-0.8 * s, 0.8 * s)),
             move=fly(vel=((-0.5 * s, 0.5 * s), (2.2 * s, 4.2 * s), (-0.5 * s, 0.5 * s))), forces=[drag(0.35)],
             rot=spin(rot=(0, 0, (0, 360)), vel=(0, 0, (-20, 20))), scale=grow((1.6 * s, 2.4 * s), (4.5 * s, 6.5 * s), 'out2'),
             draw=sprite(blend='blend', billboard='spin', **SMOKE), sort=True,
             tint=colour((0, *dark, 0), (10, *dark, 200), (60, *late, 130), (100, *late, 0))),
        node('ground dust', count=n_(16, q), life=(1.0, 1.9), where=ball((0.6 * s, 1.2 * s), tilt=(86, 90)), move=glide((0, 0, 0), (0, (5 * s, 9 * s), 0), 'out4'),
             rot=spin(rot=(0, 0, (0, 360)), vel=(0, 0, (-15, 15))), scale=grow((1.4 * s, 2.0 * s), (3.6 * s, 5.2 * s), 'out3'),
             draw=sprite(blend='blend', billboard='spin', **DUST), sort=True,
             tint=colour((0, 176, 160, 138, 0), (8, 176, 160, 138, 150), (50, 170, 156, 136, 90), (100, 168, 154, 134, 0))),
        node('debris', count=n_(18, q), life=(1.2, 2.2), where=ball((0.3 * s, 0.9 * s), tilt=(0, 75)), move=fly(vel=(0, (7 * s + 2, 17 * s + 4), 0)),
             forces=[gravity(9.8)], hit=bounce((0.2, 0.4), (0.3, 0.6), lose=0.2), rot=spin(rot=(0, 0, (0, 360)), vel=(0, 0, (-900, 900))),
             scale=size_rng((0.12 * s + 0.05, 0.38 * s + 0.08)), draw=sprite(blend='blend', billboard='spin', **CHUNK),
             tint=colour((0, 255, 190, 120, 255), (12, 70, 62, 56, 255), (85, 60, 55, 50, 255), (100, 60, 55, 50, 0))),
    ]


# ---------- fire: a burning car. Loops until it is stopped. The base of the fire is at the origin, about 1.6 m wide and 2.5 m high ----------
def fire_glow(q=1.0):
    return [
        node('flames', count=None, every=0.022 / q, life=(0.5, 0.8), bind='spawn', where=box((-0.6, 0.6), (0.0, 0.3), (-0.6, 0.6)),
             move=fly(vel=((-0.35, 0.35), (1.6, 3.2), (-0.35, 0.35))), rot=spin(rot=(0, 0, (-14, 14))),
             scale=grow((0.9, 1.5), (0.45, 0.8), 'in2'), draw=sprite(blend='blend', billboard='spin', **FLAME),
             tint=colour((0, 255, 255, 255, 0), (12, 255, 255, 255, 235), (55, 255, 200, 150, 215), (100, 200, 70, 30, 0))),
        node('body', count=None, every=0.045 / q, life=(0.35, 0.6), bind='spawn', where=box((-0.5, 0.5), (0.1, 0.5), (-0.5, 0.5)),
             move=fly(vel=((-0.2, 0.2), (0.8, 1.8), (-0.2, 0.2))), rot=spin(rot=(0, 0, (0, 360)), vel=(0, 0, (-90, 90))),
             scale=grow((0.8, 1.3), (0.5, 0.9), 'linear'), draw=sprite(blend='add', billboard='spin', **FIREBALL),
             tint=colour((0, 255, 255, 255, 0), (20, 255, 235, 200, 150), (100, 255, 120, 40, 0))),
        node('light', count=None, every=0.09, life=(0.22, 0.34), bind='spawn', move=still((0, 0.8, 0)), scale=size_rng((3.4, 4.6)), draw=sprite('soft.png', 'add'),
             tint=colour((0, 255, 150, 60, 0), (40, 255, 150, 60, 44), (100, 255, 130, 40, 0))),
        node('embers', count=None, every=0.11 / q, life=(0.9, 1.7), bind='spawn', where=box((-0.5, 0.5), (0.6, 1.4), (-0.5, 0.5)),
             move=fly(vel=((-0.8, 0.8), (1.8, 4.2), (-0.8, 0.8))), forces=[turbulence(0.35, 2.0), drag(0.5)],
             scale=size_rng((0.035, 0.07)), draw=sprite('soft.png', 'add'),
             tint=colour((0, 255, 220, 140, 255), (60, 255, 150, 50, 230), (100, 255, 80, 20, 0))),
    ]


def fire_lit(q=1.0):
    return [
        node('smoke', count=None, every=0.07 / q, life=(2.4, 3.6), bind='spawn', where=box((-0.45, 0.45), (1.2, 1.9), (-0.45, 0.45)),
             move=fly(vel=((-0.3, 0.5), (2.0, 3.3), (-0.3, 0.3))), forces=[drag(0.25)],
             rot=spin(rot=(0, 0, (0, 360)), vel=(0, 0, (-22, 22))), scale=grow((0.9, 1.4), (3.8, 5.4), 'out2'),
             draw=sprite(blend='blend', billboard='spin', **SMOKE), sort=True,
             tint=colour((0, 60, 40, 30, 0), (10, 36, 32, 30, 185), (55, 44, 42, 40, 120), (100, 60, 58, 56, 0))),
    ]


# ---------- smoke: a column from a damaged engine. Loops until stopped. Light grey here: the game darkens it (the 'dark' option) ----------
def smoke_lit(q=1.0):
    return [
        node('smoke', count=None, every=0.085 / q, life=(1.9, 3.0), bind='spawn', where=box((-0.18, 0.18), (0, 0.15), (-0.18, 0.18)),
             move=fly(vel=((-0.25, 0.4), (1.5, 2.5), (-0.25, 0.25))), forces=[drag(0.3)],
             rot=spin(rot=(0, 0, (0, 360)), vel=(0, 0, (-25, 25))), scale=grow((0.4, 0.65), (2.0, 3.0), 'out2'),
             draw=sprite(blend='blend', billboard='spin', **SMOKE), sort=True,
             tint=colour((0, 235, 235, 235, 0), (10, 235, 235, 235, 170), (55, 225, 225, 225, 105), (100, 215, 215, 215, 0))),
    ]


# ---------- muzzle flash: along +Z from the muzzle. About 0.5 m long for a pistol (the game scales it per weapon) ----------
def muzzle_glow(q=1.0):
    tongue = dict(life=0.055, scale=grow_xyz((0.20, 0.42, 1), (0.30, 0.62, 1), 'out2'), draw=sprite('muzzle.png', 'add', 'free'),
                  tint=colour((0, 255, 255, 255, 255), (50, 255, 235, 200, 230), (100, 255, 190, 120, 0)))
    return [
        node('aim', life=0.06, rot=turned((90, 0, 0)), children=[
            node('roll', life=0.06, rot=spin(rot=(0, (0, 360), 0)), children=[
                node('tongue a', move=still((0, 0.26, 0)), **tongue),
                node('tongue b', move=still((0, 0.26, 0)), rot=turned((0, 90, 0)), **tongue)])]),
        node('star', life=0.05, move=still((0, 0, 0.06)), rot=ANYROT, scale=grow((0.32, 0.42), (0.5, 0.6)), draw=sprite('flash.png', 'add', 'spin'),
             tint=colour((0, 255, 245, 225, 255), (100, 255, 200, 140, 0))),
        node('light', life=0.07, move=still((0, 0, 0.15)), scale=size(1.5), draw=sprite('soft.png', 'add'),
             tint=colour((0, 255, 190, 110, 90), (100, 255, 150, 60, 0))),
    ]


def muzzle_lit(q=1.0):
    return [
        node('wisp', count=n_(3, q), life=(0.5, 0.9), delay=(0.02, 0.06), move=fly(pos=(0, 0, (0.1, 0.3)), vel=((-0.3, 0.3), (0.2, 0.7), (0.8, 2.6))),
             forces=[drag(3.5)], rot=spin(rot=(0, 0, (0, 360)), vel=(0, 0, (-50, 50))), scale=grow((0.10, 0.16), (0.45, 0.7)),
             draw=sprite(blend='blend', billboard='spin', **DUST),
             tint=colour((0, 215, 215, 215, 0), (12, 215, 215, 215, 80), (100, 215, 215, 215, 0))),
    ]


# ---------- bullet into the ground or a wall: +Z points out of the surface ----------
def impact_dust_lit(q=1.0):
    return [
        node('puff', count=n_(7, q), life=(0.5, 0.95), move=fly(vel=((-1.2, 1.2), (-0.6, 1.6), (0.8, 4.5))), forces=[drag(4.0)],
             rot=spin(rot=(0, 0, (0, 360)), vel=(0, 0, (-40, 40))), scale=grow((0.14, 0.24), (0.6, 0.95)),
             draw=sprite(blend='blend', billboard='spin', **DUST), sort=True,
             tint=colour((0, 202, 188, 164, 0), (8, 202, 188, 164, 200), (45, 198, 185, 162, 120), (100, 195, 182, 160, 0))),
        node('grit', count=n_(11, q), life=(0.3, 0.6), move=fly(vel=((-2.8, 2.8), (-1.5, 3.5), (1.5, 7.0))), forces=[gravity(9.8), drag(0.8)],
             rot=spin(rot=(0, 0, (0, 360)), vel=(0, 0, (-700, 700))), scale=size_rng((0.025, 0.07)), draw=sprite(blend='blend', billboard='spin', **CHUNK),
             tint=colour((0, 150, 138, 120, 255), (80, 150, 138, 120, 255), (100, 150, 138, 120, 0))),
    ]


# ---------- bullet or crash into metal: sparks along +Z ----------
def impact_sparks_glow(q=1.0):
    return [
        node('flash', life=0.05, rot=ANYROT, scale=grow((0.3, 0.42), (0.5, 0.65)), draw=sprite('flash.png', 'add', 'spin'),
             tint=colour((0, 255, 245, 220, 255), (100, 255, 190, 110, 0))),
        node('sparks', count=n_(16, q), life=(0.22, 0.6), move=fly(vel=((-4.5, 4.5), (-3.0, 5.5), (1.5, 10.0))), forces=[gravity(9.8), drag(1.2)],
             scale=grow_xyz((0.022, (0.22, 0.42), 1), (0.012, 0.05, 1), 'linear'), draw=sprite('streak.png', 'add', 'dir'),
             tint=colour((0, 255, 250, 225, 255), (35, 255, 205, 110, 255), (80, 255, 110, 30, 200), (100, 190, 40, 10, 0))),
        node('light', life=0.09, scale=size(1.1), draw=sprite('soft.png', 'add'),
             tint=colour((0, 255, 190, 110, 70), (100, 255, 150, 60, 0))),
    ]


# ---------- blood: a short spray along +Z (the game points it up, or along the bullet) ----------
def blood_lit(q=1.0):
    return [
        node('mist', count=n_(5, q), life=(0.28, 0.5), move=fly(vel=((-0.9, 0.9), (-0.9, 0.9), (0.6, 2.6))), forces=[drag(4.0)],
             rot=spin(rot=(0, 0, (0, 360))), scale=grow((0.12, 0.2), (0.45, 0.7)), draw=sprite(blend='blend', billboard='spin', **DUST),
             tint=colour((0, 120, 8, 8, 0), (10, 120, 8, 8, 215), (100, 96, 6, 6, 0))),
        node('drops', count=n_(15, q), life=(0.35, 0.75), move=fly(vel=((-2.2, 2.2), (-2.2, 2.2), (1.0, 5.0))), forces=[gravity(9.8), drag(0.6)],
             scale=grow_xyz((0.035, (0.10, 0.22), 1), (0.025, 0.07, 1), 'linear'), draw=sprite('streak.png', 'blend', 'dir'),
             tint=colour((0, 128, 6, 6, 255), (75, 110, 5, 5, 255), (100, 100, 4, 4, 0))),
    ]


# ---------- dust kicked up from the ground: feet, a slide, a wheel on dirt. Origin on the ground ----------
def dust_puff_lit(q=1.0):
    return [
        node('puff', count=n_(4, q), life=(0.6, 1.0), move=fly(pos=((-0.12, 0.12), (0.05, 0.15), (-0.12, 0.12)), vel=((-0.9, 0.9), (0.25, 0.9), (-0.9, 0.9))),
             forces=[drag(2.2)], rot=spin(rot=(0, 0, (0, 360)), vel=(0, 0, (-30, 30))), scale=grow((0.28, 0.42), (0.9, 1.35)),
             draw=sprite(blend='blend', billboard='spin', **DUST), sort=True,
             tint=colour((0, 205, 190, 162, 0), (12, 205, 190, 162, 120), (100, 200, 186, 160, 0))),
    ]


# ---------- tyre smoke: a skid or a burnout. Origin on the ground under the wheel ----------
def tire_smoke_lit(q=1.0):
    return [
        node('smoke', count=n_(3, q), life=(0.9, 1.6), move=fly(pos=((-0.15, 0.15), (0.05, 0.2), (-0.15, 0.15)), vel=((-0.5, 0.5), (0.35, 1.0), (-0.5, 0.5))),
             forces=[drag(1.2)], rot=spin(rot=(0, 0, (0, 360)), vel=(0, 0, (-30, 30))), scale=grow((0.45, 0.7), (1.7, 2.5)),
             draw=sprite(blend='blend', billboard='spin', **DUST), sort=True,
             tint=colour((0, 236, 236, 238, 0), (10, 236, 236, 238, 135), (50, 232, 232, 234, 80), (100, 228, 228, 230, 0))),
    ]


# ---------- glass: a window breaks ----------
def glass_lit(q=1.0):
    return [
        node('shards', count=n_(18, q), life=(0.55, 0.9), move=fly(pos=((-0.25, 0.25), (-0.25, 0.25), (-0.25, 0.25)), vel=((-2.6, 2.6), (-0.5, 3.2), (-2.6, 2.6))),
             forces=[gravity(9.8)], rot=spin(rot=((0, 360), (0, 360), (0, 360)), vel=((-720, 720), (-720, 720), (-720, 720))),
             scale=size_rng((0.06, 0.16)), draw=sprite(blend='blend', billboard='free', **SHARD),
             tint=colour((0, 225, 240, 255, 235), (80, 225, 240, 255, 235), (100, 225, 240, 255, 0))),
        node('glints', count=n_(8, q), life=(0.12, 0.3), delay=(0, 0.35), move=fly(pos=((-0.5, 0.5), (-0.6, 0.4), (-0.5, 0.5)), vel=((-1.5, 1.5), (-2, 1), (-1.5, 1.5))),
             rot=ANYROT, scale=size_rng((0.10, 0.22)), draw=sprite('flash.png', 'add', 'spin'),
             tint=colour((0, 255, 255, 255, 0), (40, 255, 255, 255, 230), (100, 255, 255, 255, 0))),
        node('powder', count=n_(3, q), life=(0.4, 0.7), move=fly(vel=((-0.8, 0.8), (-0.2, 0.6), (-0.8, 0.8))), forces=[drag(3.0)],
             rot=ANYROT, scale=grow((0.25, 0.4), (0.7, 1.0)), draw=sprite(blend='blend', billboard='spin', **DUST),
             tint=colour((0, 235, 240, 245, 0), (12, 235, 240, 245, 70), (100, 235, 240, 245, 0))),
    ]


# ---------- something heavy hit the ground: a low ring of dust and a few flying bits. Origin on the ground ----------
def debris_dust_lit(q=1.0):
    return [
        node('ring', count=n_(12, q), life=(0.9, 1.6), where=ball((0.2, 0.5), tilt=(84, 90)), move=glide((0, 0, 0), (0, (1.6, 3.2), 0), 'out4'),
             rot=spin(rot=(0, 0, (0, 360)), vel=(0, 0, (-20, 20))), scale=grow((0.7, 1.1), (2.0, 3.0), 'out3'),
             draw=sprite(blend='blend', billboard='spin', **DUST), sort=True,
             tint=colour((0, 190, 176, 152, 0), (8, 190, 176, 152, 165), (50, 186, 172, 150, 95), (100, 182, 170, 148, 0))),
        node('rise', count=n_(5, q), life=(1.1, 1.9), delay=(0, 0.1), bind='spawn', move=fly(pos=((-0.4, 0.4), (0.2, 0.6), (-0.4, 0.4)), vel=((-0.4, 0.4), (0.8, 2.0), (-0.4, 0.4))),
             forces=[drag(1.0)], rot=spin(rot=(0, 0, (0, 360)), vel=(0, 0, (-20, 20))), scale=grow((0.8, 1.2), (2.2, 3.2)),
             draw=sprite(blend='blend', billboard='spin', **DUST), sort=True,
             tint=colour((0, 190, 176, 152, 0), (10, 190, 176, 152, 130), (100, 184, 172, 150, 0))),
        node('bits', count=n_(12, q), life=(0.8, 1.5), where=ball((0.1, 0.4), tilt=(0, 70)), move=fly(vel=(0, (3, 8), 0)), forces=[gravity(9.8)],
             hit=bounce((0.2, 0.4), (0.3, 0.6), lose=0.2), rot=spin(rot=(0, 0, (0, 360)), vel=(0, 0, (-800, 800))), scale=size_rng((0.05, 0.16)),
             draw=sprite(blend='blend', billboard='spin', **CHUNK),
             tint=colour((0, 120, 110, 96, 255), (85, 120, 110, 96, 255), (100, 120, 110, 96, 0))),
    ]


# ---------- tracer: the path of a bullet, 1 m long along +Z; the game stretches it to the real length ----------
def tracer_glow(q=1.0):
    line = dict(life=0.085, scale=size((1, 1, 1)), tint=colour((0, 255, 236, 170, 235), (35, 255, 225, 150, 150), (100, 255, 210, 130, 0)))
    return [
        node('aim', life=0.09, rot=turned((90, 0, 0)), children=[
            node('line a', move=still((0, 0.5, 0)), draw=sprite('soft.png', 'add', 'free'), **line),
            node('line b', move=still((0, 0.5, 0)), rot=turned((0, 90, 0)), draw=sprite('soft.png', 'add', 'free'), **line)]),
    ]


# name -> (nodes builder, seconds shown in the editor, loops, has a cheaper twin for phones)
EFFECTS = {
    'explosion_glow': (lambda q: explosion_glow(1.0, q), 4.5, False, True),
    'explosion_lit': (lambda q: explosion_lit(1.0, q), 4.5, False, True),
    'explosion_small_glow': (lambda q: explosion_glow(0.42, q, fire=0.55), 3.5, False, True),
    'explosion_small_lit': (lambda q: explosion_lit(0.42, q, fire=0.55), 3.5, False, True),
    'fire_glow': (fire_glow, 4.0, True, True),
    'fire_lit': (fire_lit, 4.0, True, True),
    'smoke_lit': (smoke_lit, 4.0, True, True),
    'muzzle_glow': (muzzle_glow, 0.5, False, False),
    'muzzle_lit': (muzzle_lit, 1.0, False, False),
    'impact_dust_lit': (impact_dust_lit, 1.2, False, False),
    'impact_sparks_glow': (impact_sparks_glow, 1.0, False, False),
    'blood_lit': (blood_lit, 1.0, False, False),
    'dust_puff_lit': (dust_puff_lit, 1.2, False, False),
    'tire_smoke_lit': (tire_smoke_lit, 2.0, False, False),
    'glass_lit': (glass_lit, 1.2, False, False),
    'debris_dust_lit': (debris_dust_lit, 2.2, False, True),
    'tracer_glow': (tracer_glow, 0.3, False, False),
}

if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    made = []
    for name, (build, seconds, loop, lo) in EFFECTS.items():
        for suffix, q in (('', 1.0), ('_lo', 0.5)) if lo else (('', 1.0),):
            nodes = build(q)
            (OUT / (name + suffix + '.efkproj')).write_text(to_xml(project(nodes, seconds, loop)), encoding='utf-8')
            made.append('%s%s (%d nodes)' % (name, suffix, count_nodes(nodes)))
    print('effect projects ->', OUT)
    print('  ' + ', '.join(made))
