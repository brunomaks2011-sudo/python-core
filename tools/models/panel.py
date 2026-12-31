"""Детали пульта: лампы, тумблер, винт, кнопка пуска под крышкой.  python panel.py <папка> <сэмплы> [lamps toggle screw guard]"""
import math
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import numpy as np
import stage
from kit import Kit, Nodes, lin, plain, TAU


def mats():
    m = {}
    def flat(n, c, r, met=0., spec=.5, coat=0.):
        N = Nodes(n); g = N.n('ShaderNodeNewGeometry'); f = N.noise(6, 5, .6, (g, 'Position')); N.set(Base_Color=N.mix(1., lin(c), N.ramp(f, [(.3, (.9,) * 3), (.7, (1.08,) * 3)]), 'MULTIPLY'), Roughness=r, Metallic=met, Specular_IOR_Level=spec, Coat_Weight=coat, Coat_Roughness=.08); m[n] = N.m
    flat('metal', '#b9bab4', .28, 1.); flat('dull', '#7d7f78', .42, 1.); flat('black', '#17181a', .38); flat('soft', '#0d0e0e', .8); flat('red', '#a8150f', .30, 0., .5, .6); flat('redp', '#c21f14', .26, 0., .5, .8); flat('ivory', '#d9d4bf', .35, 0, .5, .3); flat('yellow', '#c99a1c', .5); return m


def glass(n, c, on):
    N = Nodes(n); L = lin(c); N.set(Base_Color=tuple(v * (.9 if on else .30) for v in L), Roughness=.12, Specular_IOR_Level=.7, Coat_Weight=1., Coat_Roughness=.04, Emission_Color=L, Emission_Strength=1.35 if on else .05); return N.m


def studio(el=58, span=1., aspect=1., az=0, shadow=True, center=(0, 0, 0)):
    """Мягкий свет сверху-слева, прямоугольная проекция; el = 90 — строго сверху."""
    from mathutils import Vector
    s = bpy.context.scene; w = bpy.data.worlds.new('w'); s.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.72, .80, .90, 1); w.node_tree.nodes['Background'].inputs[1].default_value = .32
    def area(x, y, z, size, e, c=(1, 1, 1)): L = bpy.data.lights.new('a', 'AREA'); L.size = size; L.energy = e; L.color = c; o = bpy.data.objects.new('a', L); o.location = (x, y, z); o.rotation_euler = (Vector(center) - Vector((x, y, z))).to_track_quat('-Z', 'Y').to_euler(); s.collection.objects.link(o)
    area(-3.2, 3.4, 4.6, 2.2, 330, (1, .97, .92)); area(3.6, -2.0, 3.6, 3.0, 60, (.8, .9, 1))
    if shadow: stage.catcher(20); [setattr(o.location, 'z', 0) for o in s.objects if o.name.startswith('catch')]
    c = bpy.data.cameras.new('c'); c.type = 'ORTHO'; c.ortho_scale = span; o = bpy.data.objects.new('c', c); e = math.radians(el); d = Vector((0, -math.cos(e), math.sin(e))); o.location = Vector(center) + d * 12; o.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler(); s.collection.objects.link(o); s.camera = o; s.view_settings.view_transform = 'Standard'; s.view_settings.look = 'None'; s.view_settings.exposure = -.1


def lamps(out, spp):
    for i, (n, c) in enumerate((('r', '#ff2a12'), ('y', '#ffb020'), ('g', '#38e06a'), ('w', '#fff1c8'))):
        for on in (0, 1):
            stage.reset(spp); M = mats(); M['lens'] = glass('lens', c, on); k = Kit(); k.lathe([(0, .47), (.05, .47), (.09, .43), (.09, .36), (.03, .34)], (0, 0, 0), (0, 0, 1), 'metal', 48); k.lathe([(.02, .345)] + [(.02 + .20 * math.sin(t), .345 * math.cos(t)) for t in np.linspace(0, math.pi / 2 - .02, 12)], (0, 0, 0), (0, 0, 1), 'lens', 48); k.build(M); studio(74, 1.06); stage.shoot(f'{out}/lamp-{n}{on}.png', 72, 72, True)


def screw(out, spp):
    stage.reset(spp); k = Kit(); k.lathe([(0, .46), (.03, .47), (.10, .44), (.14, .34), (.15, .001)], (0, 0, 0), (0, 0, 1), 'dull', 40)
    with k.at(0, 0, .098, az=32): k.box(0, 0, 0, .82, .11, .056, 'soft', 0)
    k.build(mats()); studio(82, 1.04); stage.shoot(f'{out}/screw.png', 36, 36, True)


def toggle(out, spp):
    for v in (0, 1):
        stage.reset(spp); k = Kit(); k.lathe([(0, .40), (.10, .40), (.12, .37), (.12, .26), (.24, .25), (.27, .22), (.27, .12)], (0, 0, 0), (0, 0, 1), 'metal', 6, False); k.lathe([(.10, .25), (.26, .25), (.29, .22), (.29, .10)], (0, 0, 0), (0, 0, 1), 'dull', 32)
        with k.at(0, 0, .22, ax=-33 if v else 33): k.lathe([(0, .085), (.55, .125), (.95, .150), (1.04, .125), (1.08, .06), (1.09, .001)], (0, 0, 0), (0, 0, 1), 'metal', 28)
        k.build(mats()); studio(60, 1.62, center=(0, .16, .42)); stage.shoot(f'{out}/toggle-{v}.png', 88, 120, True)


def guard(out, spp):
    """Кнопка пуска: 0…4 — крышка открывается, 5 — кнопка нажата."""
    for i, (a, p) in enumerate(((0, 0), (28, 0), (62, 0), (94, 0), (112, 0), (112, 1))):
        stage.reset(spp); M = mats(); M['lens'] = glass('lens', '#ff2412', 1 if p else 0); k = Kit()
        k.box(0, 0, 0, 2.3, 2.3, .14, 'black', .04); [k.lathe([(0, .10), (.03, .10), (.05, .07), (.05, .001)], (x, y, .14), (0, 0, 1), 'metal', 24) for x in (-.98, .98) for y in (-.98, .98)]
        for j in range(4):
            with k.at(0, 0, 0, az=90 * j): [k.add([(-.86 + q * .29, -.96, .1405), (-.72 + q * .29, -.96, .1405), (-.80 + q * .29, -.80, .1405), (-.94 + q * .29, -.80, .1405)], [(0, 1, 2, 3)], 'yellow', 0) for q in range(1, 6)] if False else None
        k.lathe([(.14, .74), (.22, .74), (.26, .70), (.26, .62)], (0, 0, 0), (0, 0, 1), 'metal', 56); z = .10 if p else .30
        k.lathe([(.14, .60), (z, .60), (z + .07, .56), (z + .10, .48), (z + .085, .30), (z + .08, .001)], (0, 0, 0), (0, 0, 1), 'lens' if p else 'redp', 56)
        for x in (-.86, .86): k.box(x, .86, .14, .16, .30, .42, 'dull', .03)
        k.cyl((-.98, .88, .44), (.98, .88, .44), .055, mat='metal', seg=18)
        with k.at(0, .88, .44, ax=a): # крышка: рамка с бортами на оси
            for x in (-.72, .72): k.box(x, -.86, -.26, .12, 1.72, .50, 'red', .035)
            k.box(0, -1.70, -.26, 1.56, .12, .50, 'red', .035); k.box(0, -.86, .20, 1.56, 1.76, .09, 'red', .035); k.box(0, -.08, -.10, 1.30, .14, .36, 'red', .03)
            for x in (-.45, 0, .45): k.box(x, -.95, .285, .10, 1.10, .05, 'red', .02)
            k.box(0, -1.84, -.02, .60, .22, .12, 'red', .03)
        k.build(M); studio(56, 3.05, center=(0, .22, .3)); stage.shoot(f'{out}/guard-{i}.png', 336, 336, True)


if __name__ == '__main__':
    out, spp = sys.argv[1], int(sys.argv[2]); os.makedirs(out, exist_ok=True)
    for n in sys.argv[3:] or ('lamps', 'toggle', 'screw', 'guard'): globals()[n](out, spp); print(n, 'готово', flush=True)
