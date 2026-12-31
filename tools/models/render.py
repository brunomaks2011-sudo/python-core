"""Рендер карточек: python render.py <папка> <вид: card|site|fly|sprite|top|scene|rocket|target|art> <ширина> <сэмплы> <ключ> [ключ…]"""
import os
import sys
import time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import stage
import air
import ground
import sites
import math
from kit import Kit, materials


def card(key, out, w, spp):
    f, scheme = ground.MODELS[key][:2]; o = ground.MODELS[key][2] if len(ground.MODELS[key]) > 2 else {}; stage.reset(spp); k = Kit(); f(k); obs = k.build(materials(scheme)); az = o.get('az', 34)
    stage.sky(el=o.get('sun', 19), az=az + (-52 if az > 0 else 52), power=1.25, dust=1.4, exposure=.15); stage.field(); stage.woods(math.radians(az)); stage.camera(stage.verts(obs), az, o.get('el', 4), o.get('lens', 85), 16 / 9, o.get('fill', .90), o.get('up', .035), 0, 1.1); stage.haze(); stage.shoot(f'{out}/{key}.png', w, round(w * 9 / 16))



def site(key, out, w, spp):
    """Объекты с высоты птичьего полёта."""
    f, scheme, o = sites.MODELS[key]; stage.reset(spp); k = Kit(); f(k); obs = k.build(materials(scheme)); az = o['az']; P = stage.verts(obs, 9); q = o.get('focus')
    X, Y = [p.x for p in P if p.z < 1], [p.y for p in P if p.z < 1]; stage.sky(el=20, az=az + (-56 if az > 0 else 56), power=1.25, dust=1.4, exposure=.15); stage.field(flat=o['flat'], ruts=False, grass=1.2, clear=(max(min(X), -62), min(max(X), 62), max(min(Y), -62), min(max(Y), 62))); stage.woods(math.radians(az), near=o['flat'] * 1.5 + 34, far=o['flat'] * 1.5 + 130, n=230)
    P = [p for p in P if q[0] <= p.x <= q[1] and q[2] <= p.y <= q[3]] if q else P; stage.camera(P, az, o['el'], o.get('lens', 60), 16 / 9, o.get('fill', .92), o.get('up', .02), 0, 0); stage.distance(); stage.haze(start=60, depth=460, back=(.52, .56, .60)); stage.shoot(f'{out}/{key}.png', w, round(w * 9 / 16), True)


def fly(key, out, w, spp):
    """Авиация и ракеты в воздухе."""
    f, scheme, o = air.MODELS[key]; stage.reset(spp); obs = posed(f, scheme, o); az = o['az']
    stage.clouds(20, az + (-58 if az > 0 else 58), 1.25); stage.camera(stage.verts(obs, 5), az, o['el'], 90, 16 / 9, o.get('fill', .80), .03, 0, 0); stage.shoot(f'{out}/{key}.png', w, round(w * 9 / 16))


def posed(f, scheme, o, flat=False):
    k = Kit(); M = k.at(0, 0, 0, ay=0 if flat else -o.get('pitch', 3), ax=0 if flat else o.get('roll', 9 if o['az'] > 0 else -9))
    with M: f(k)
    return k.build(materials(scheme))


def soft(az, el=48):
    """Свет для значков на карте: солнце слева сзади от камеры, мягкие тени."""
    stage.sky(el=el, az=az - 62, power=1.35, dust=.6); stage.bpy.context.scene.world.node_tree.nodes['Sky Texture'].sun_size = math.radians(5)


def sprite(key, out, w, spp):
    """Прозрачный вид сверху-сбоку: для карты и списков."""
    g = key in ground.MODELS; st = key in sites.MODELS; f, scheme, o = (ground.MODELS if g else sites.MODELS if st else air.MODELS)[key]; stage.reset(spp)
    if g or st: k = Kit(); f(k); obs = k.build(materials(scheme)); az, el = (36 if o.get('az', 34) > 0 else -36) if g else o['az'], 38 if g else 46
    else: obs = posed(f, scheme, {**o, 'pitch': min(o.get('pitch', 3), 30)}); az, el = o['az'], 24
    P = stage.verts(obs, 5); q = o.get('focus') if st else None; P = [p for p in P if q[0] - 6 <= p.x <= q[1] + 6 and q[2] - 6 <= p.y <= q[3] + 6] if q else P
    if g or st: stage.catcher()
    soft(az); stage.camera(P, az, el, 60, 4 / 3, .93, 0, 0, 0, True); stage.shoot(f'{out}/{key}.png', w, round(w * 3 / 4), True)


def top(key, out, w, spp):
    """Вид строго сверху, носом вверх: летящие объекты на карте."""
    f, scheme, o = air.MODELS[key]; stage.reset(spp); obs = posed(f, scheme, o, True); soft(180); stage.camera(stage.verts(obs, 5), 180, 89.9, 60, 1, .95, 0, 0, 0, True); stage.shoot(f'{out}/{key}.png', w, w, True)


def target(key, out, w, spp):
    """Цель для тепловизора: ракурс спереди-снизу, прозрачный фон, рядом — где на кадре нос и хвост."""
    from bpy_extras.object_utils import world_to_camera_view as see
    from mathutils import Vector
    import json
    f, scheme, o = air.MODELS[key]; s = stage.reset(spp); obs = posed(f, scheme, {'pitch': -2, 'roll': 7, 'az': 1}); soft(-50, 60); P = stage.verts(obs, 3); cam = stage.camera(P, -52, -30, 110, 16 / 9, .90, 0, 0, 0, True); stage.shoot(f'{out}/{key}.png', w, round(w * 9 / 16), True)
    stage.bpy.context.view_layer.update(); lo, hi = min(p.x for p in P), max(p.x for p in P); mid = lambda x, e: sum((p for p in P if abs(p.x - x) < e), Vector()) / max(1, sum(abs(p.x - x) < e for p in P)); g = lambda v: [round(c, 3) for c in see(s, cam, v)][:2]
    json.dump(dict(tail=g(mid(lo, (hi - lo) * .04)), nose=g(mid(hi, (hi - lo) * .02)), len=round(hi - lo, 1)), open(f'{out}/{key}.json', 'w'))


def rocket(key, out, w, spp):
    """Зенитная ракета в профиль, носом вправо: окно наблюдения."""
    import rockets
    stage.reset(spp); k = Kit(); rockets.MODELS[key](k); obs = k.build(rockets.materials()); stage.sky(el=52, az=-62, power=1.5, dust=.6); stage.bpy.context.scene.world.node_tree.nodes['Sky Texture'].sun_size = math.radians(4)
    stage.camera(stage.verts(obs, 3), -90, 6, 200, 32 / 7, .94, 0, 0, 0, True); stage.shoot(f'{out}/{key}.png', w, round(w * 7 / 32), True)


#: возвышение направляющих при пуске; 90 — вертикальный старт, второе число — высота включения двигателя
AIM = {'patriot': (38, 3), 'sampt': (90, 4), 's300ps': (90, 13), 'iris': (90, 4), 'nasams': (38, 2), 'buk1': (38, 2.5), 'crotale': (38, 1.6), 'osa': (38, 1.6), 'gepard': (24, .3), 'mvg': (28, .2), 's400': (90, 14), 's300v4': (90, 12), 's300pm': (90, 13), 'buk3': (38, 2.5), 's350': (90, 10), 'buk2': (38, 2.5), 'tor': (90, 9), 'strela': (38, 1.4), 'pantsir': (38, 1.4), 'mog': (34, .3)}


#: сцены шире кадра окна во столько раз: камере нужно место, чтобы отъехать
WIDE = 1.9


def scene(key, out, w, spp):
    """Кадры для окна наблюдения: день без неба, свет факела, маска машины; рядом — координаты среза в кадре 16:9."""
    import json
    from bpy_extras.object_utils import world_to_camera_view as see
    from mathutils import Vector
    bpy = stage.bpy; f, scheme, o = ground.MODELS[key]; e, up = AIM[key]; s = stage.reset(spp); k = Kit(); ground.LIFT = 38 if e == 38 else None; f(k); ground.LIFT = None; obs = k.build(materials(scheme)); az = o.get('az', 34) if e == 90 else math.degrees(k.marks['muzzle:az']) + 34; h = round(w * 9 / 16); m = Vector(k.marks['muzzle']); a = k.marks['muzzle:az']; r = math.radians(e); d = Vector((math.cos(a) * math.cos(r), math.sin(a) * math.cos(r), math.sin(r)))
    P = stage.verts(obs); tall = max(p.z for p in P); big = tall > 4.6; stage.sky(el=24, az=az - 50, power=1.25, dust=1.4, exposure=.15); stage.field(); stage.woods(math.radians(az), near=60, far=130, n=170, spread=1.5); cam = stage.camera(P, az, 2.2, 42, 16 / 9, .56 if big else .50, .30 if big else .26, 0, 0)
    if cam.location.z < .9: cam.location.z = .9
    s.render.resolution_x, s.render.resolution_y = w, h; bpy.context.view_layer.update(); g = lambda v: [round(c, 4) for c in see(s, cam, v)]; p = m + d * (up + 1.2)
    json.dump(dict(muzzle=g(m), aim=g(m + d * 10), fire=g(p), ground=g(Vector((m.x, m.y, 0))), front=g(Vector((m.x, m.y, 0)) + Vector((math.cos(a), math.sin(a), 0)) * 6), el=e, up=up, px=round(abs(see(s, cam, m + Vector((0, 0, 1))).y - see(s, cam, m).y), 5)), open(f'{out}/{key}.json', 'w'))
    cam.data.sensor_fit = 'HORIZONTAL'; cam.data.sensor_width *= WIDE; w = round(w * WIDE)
    stage.shoot(f'{out}/{key}-day.png', w, h, True); W = s.world.node_tree.nodes['Background'].inputs[1]; keep = W.default_value; W.default_value = 0; L = bpy.data.lights.new('f', 'POINT'); L.energy = 60000 if e == 90 and up > 5 else 14000 if e in (38, 90) else 2500; L.shadow_soft_size = .9 if big else .5; q = bpy.data.objects.new('f', L); q.location = p; s.collection.objects.link(q)
    s.view_settings.view_transform = 'Standard'; s.view_settings.look = 'None'; s.view_settings.exposure = 0; stage.shoot(f'{out}/{key}-fire.png', w, h, True); keepo = set(obs)
    for x in list(s.collection.objects):
        if x not in keepo and x != cam: x.hide_render = True
    s.cycles.samples = 4; s.cycles.use_denoising = False; stage.shoot(f'{out}/{key}-mask.png', w, h, True)


#: заставки меню: ракурс относительно полёта ракеты, расстояние, объектив, наклон, место машины в кадре, соседи (ключ, x, y, курс)
ART = {'patriot': dict(az=-58, dist=35, lens=30, pitch=11.0, side=.15, nozzle=(7.8, 0, 9.3), pitch_m=38, rocket=(5.2, .21), near=[('trml', -27, 34, 40), ('patriot', -20, 17, 0)], sun=(-130, 16)),
       's400': dict(az=37, dist=55, lens=27, pitch=15.8, side=.21, nozzle=(0, 0, 28.6), pitch_m=90, rocket=(7.4, .27), near=[('s400', -9, -23, 6), ('nebo', -46, -4, -30)], sun=(160, 17))}


def grab(path):
    """EXR → массив (h, w, каналы), строки сверху вниз."""
    import numpy as np
    im = stage.bpy.data.images.load(path); a = np.empty(im.size[0] * im.size[1] * im.channels, 'f4'); im.pixels.foreach_get(a); a = a.reshape(im.size[1], im.size[0], im.channels)[::-1]; stage.bpy.data.images.remove(im); return a


def art(key, out, w, spp):
    """Ночной пуск батареи: лунный свет, свет факела и глубина в линейных числах плюс камера; кадр собирает tools/vfx/keyart.py."""
    import numpy as np
    from mathutils import Matrix, Vector
    from kit import plain
    bpy = stage.bpy; C = ART[key]; s = stage.reset(spp); h = round(w * 9 / 16); R = math.radians

    def put(k_, x, y, course, main=False):
        f, scheme, _ = ground.MODELS[k_]; e = AIM.get(k_, (0, 0))[0]; k = Kit(); ground.LIFT = 38 if e == 38 else None; f(k); ground.LIFT = None; a = k.marks.get('muzzle:az', 0); m = k.marks.get('muzzle', (0, 0, 0)); M = Matrix.Translation((x, y, 0)) @ Matrix.Rotation(R(course) - (a if e == 38 else 0), 4, 'Z') @ Matrix.Translation((-m[0], -m[1], 0) if main or e else (0, 0, 0))
        for o in k.build(materials(scheme)): o.matrix_world = M @ o.matrix_world
    put(key, 0, 0, 0, True)
    for q in C['near']: put(*q)
    L, r = C['rocket']; p = Vector(C['nozzle']); k = Kit()
    with k.at(*p, ay=-C['pitch_m']):
        k.cyl((0, 0, 0), (L * .80, 0, 0), r, mat='paint', seg=28); k.cyl((L * .80, 0, 0), (L * .93, 0, 0), r, r * .55, mat='paint', seg=28); k.cyl((L * .93, 0, 0), (L, 0, 0), r * .55, .02, mat='paint', seg=28)
        for i in range(4):
            with k.at(ax=45 + 90 * i): k.prism([(.05, r), (.05, r * 2.5), (.42, r * 2.5), (.85, r)], -.015, .015)
    for o in k.build({'paint': plain('rocket', '#c3c6bd', .45)}): pass
    az = R(C['az']); e = R(C['pitch']); eye = Vector((math.cos(az) * C['dist'], math.sin(az) * C['dist'], 1.55)); f = Vector((-math.cos(az) * math.cos(e), -math.sin(az) * math.cos(e), math.sin(e))); c = bpy.data.cameras.new('cam'); cam = bpy.data.objects.new('cam', c); s.collection.objects.link(cam); s.camera = cam; c.lens = C['lens']; c.sensor_width = 36; c.clip_end = 2000; tx = 18 / C['lens']
    f = (Matrix.Rotation(math.atan(C['side'] * 2 * tx), 3, 'Z') @ f).normalized(); cam.location = eye; cam.rotation_euler = f.to_track_quat('-Z', 'Y').to_euler(); right = f.cross(Vector((0, 0, 1))).normalized(); up = right.cross(f)
    w_ = bpy.data.worlds.new('w'); s.world = w_; w_.use_nodes = True; B = w_.node_tree.nodes['Background']; B.inputs[0].default_value = (.30, .42, .62, 1); B.inputs[1].default_value = .22; n = bpy.data.lights.new('moon', 'SUN'); n.energy = 1.5; n.angle = R(1.5); n.color = (.72, .84, 1); moon = bpy.data.objects.new('moon', n); moon.rotation_euler = Vector((-math.cos(az + R(C['sun'][0])), -math.sin(az + R(C['sun'][0])), -math.tan(R(C['sun'][1])))).to_track_quat('-Z', 'Y').to_euler(); s.collection.objects.link(moon)
    stage.field(flat=9, ruts=False, grass=1.9); stage.woods(az, near=70, far=165, n=300, spread=1.15, shade_='#39421f')
    s.view_settings.view_transform = 'Raw'; s.render.image_settings.file_format = 'OPEN_EXR'; s.render.image_settings.color_depth = '32'; s.view_layers[0].use_pass_z = True; s.use_nodes = True; t = s.node_tree; t.nodes.clear(); rl = t.nodes.new('CompositorNodeRLayers'); co = t.nodes.new('CompositorNodeComposite'); t.links.new(rl.outputs['Image'], co.inputs[0]); fo = t.nodes.new('CompositorNodeOutputFile'); fo.base_path = out; fo.file_slots[0].path = f'{key}-z'; fo.format.file_format = 'OPEN_EXR'; fo.format.color_depth = '32'; t.links.new(rl.outputs['Depth'], fo.inputs[0])
    stage.shoot(f'{out}/{key}-moon.exr', w, h, True); D = {'moon': grab(f'{out}/{key}-moon.exr')[..., :4], 'z': grab(f'{out}/{key}-z0001.exr')[..., 0]}; t.links.remove(fo.inputs[0].links[0]); B.inputs[1].default_value = 0; moon.hide_render = True; d = Vector((math.cos(R(C['pitch_m'])), 0, math.sin(R(C['pitch_m']))))
    for q, i, rad in ((.8, 30, .5), (3.2, 22, .8), (6.5, 12, 1.1), (11, 5, 1.6)):
        l = bpy.data.lights.new('f', 'POINT'); l.energy = i * 1500; l.shadow_soft_size = rad; o = bpy.data.objects.new('f', l); o.location = p - d * q; s.collection.objects.link(o)
    stage.shoot(f'{out}/{key}-fire.exr', w, h, True); D['fire'] = grab(f'{out}/{key}-fire.exr')[..., :3]
    np.savez(f'{out}/{key}.npz', **{a: b.astype('f4') for a, b in D.items()}, eye=np.array(eye), f=np.array(f), r=np.array(right), u=np.array(up), tx=tx, p=np.array(p), d=np.array(d))


if __name__ == '__main__':
    out, kind, w, spp = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]); os.makedirs(out, exist_ok=True)
    for key in sys.argv[5:]:
        if os.environ.get('SKIP') and any(os.path.exists(f'{out}/{key}{q}') for q in ('.png', '.json')): continue
        t = time.time(); globals()[kind](key, out, w, spp); print(key, f'{time.time() - t:.0f} с', flush=True)
