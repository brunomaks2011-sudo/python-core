"""Съёмочная площадка: поле, трава, лесополоса, небо, камера, рендер Cycles."""
import math
import os
import random
import bpy
import numpy as np
from mathutils import Vector
from kit import Nodes, lin, plain, TAU


def reset(samples=96, seed=1):
    bpy.ops.wm.read_factory_settings(use_empty=True); s = bpy.context.scene; s.render.engine = 'CYCLES'; c = s.cycles; c.device = 'CPU'; c.samples = samples; c.use_adaptive_sampling = True; c.adaptive_threshold = .02; c.use_denoising = True; c.denoiser = 'OPENIMAGEDENOISE'; c.seed = seed
    c.max_bounces = 5; c.diffuse_bounces = 3; c.glossy_bounces = 3; c.transparent_max_bounces = 8; c.caustics_reflective = c.caustics_refractive = False; s.render.use_persistent_data = True
    s.view_settings.view_transform = 'AgX'; s.view_settings.look = 'AgX - Medium High Contrast'; s.render.image_settings.file_format = 'PNG'; s.render.threads_mode = 'FIXED'; s.render.threads = int(os.environ.get('THR', '4')); return s


def sky(el=13, az=-62, power=1.0, dust=2.2, exposure=0.0):
    """Солнце: el — высота, az — азимут относительно носа машины (минус — слева спереди)."""
    w = bpy.data.worlds.new('w'); bpy.context.scene.world = w; w.use_nodes = True; t = w.node_tree; t.nodes.clear(); o = t.nodes.new('ShaderNodeOutputWorld'); b = t.nodes.new('ShaderNodeBackground'); q = t.nodes.new('ShaderNodeTexSky')
    q.sky_type = 'NISHITA'; q.sun_elevation = math.radians(el); q.sun_rotation = math.radians(90 - az); q.dust_density = dust; q.air_density = 1.1; q.ozone_density = 1.2; q.sun_disc = True; q.sun_size = math.radians(1.4); q.sun_intensity = .55
    b.inputs[1].default_value = .11 * power; t.links.new(q.outputs[0], b.inputs[0]); t.links.new(b.outputs[0], o.inputs[0]); bpy.context.scene.view_settings.exposure = exposure; return w


def clouds(el=16, az=-60, power=1.0, night=0):
    """Небо на высоте: дымка у горизонта и облачное поле внизу, посчитанные по направлению взгляда."""
    w = sky(el, az, power, 1.6); t = w.node_tree; q = next(n for n in t.nodes if n.type == 'TEX_SKY'); b = next(n for n in t.nodes if n.type == 'BACKGROUND'); N = lambda k, **a: (lambda n: ([setattr(n, i, v) for i, v in a.items()], n)[1])(t.nodes.new(k)); ln = t.links.new
    M = lambda op, a, c=0., d=0., cl=False: (lambda n: ([ln(v, n.inputs[i]) if hasattr(v, 'links') else setattr(n.inputs[i], 'default_value', v) for i, v in enumerate((a, c, d))], n.outputs[0])[1])(N('ShaderNodeMath', operation=op, use_clamp=cl))
    tc = N('ShaderNodeTexCoord'); s = N('ShaderNodeSeparateXYZ'); ln(tc.outputs['Generated'], s.inputs[0]); z = s.outputs[2]; d = M('MAXIMUM', M('ABSOLUTE', z), .012); cb = N('ShaderNodeCombineXYZ'); ln(M('DIVIDE', s.outputs[0], d), cb.inputs[0]); ln(M('DIVIDE', s.outputs[1], d), cb.inputs[1]); ln(M('MULTIPLY', M('SIGN', z), 3.7), cb.inputs[2])
    def nz(sc, off=0):
        n = N('ShaderNodeTexNoise'); mp = N('ShaderNodeMapping'); ln(cb.outputs[0], mp.inputs[0]); mp.inputs['Location'].default_value = (off, off * .6, 0); ln(mp.outputs[0], n.inputs['Vector']); n.inputs['Scale'].default_value = sc; n.inputs['Detail'].default_value = 9; n.inputs['Roughness'].default_value = .58; return n.outputs[0]
    a, c = nz(.62), nz(.62, .10); low = M('LESS_THAN', z, 0.); f = M('MULTIPLY_ADD', a, 4.6, -2.1, True); lit = M('MULTIPLY_ADD', M('SUBTRACT', a, c), 4.2, .62, True); fade = M('MULTIPLY_ADD', M('ABSOLUTE', z), 7., -.10, True); cover = M('MULTIPLY', M('MULTIPLY', f, fade), M('MULTIPLY_ADD', low, .62, .30))
    mix = lambda fa, A, B: (lambda n: ([ln(v, n.inputs[i]) if hasattr(v, 'links') else setattr(n.inputs[i], 'default_value', v if i == 0 else (*v, 1)) for i, v in zip((0, 6, 7), (fa, A, B))], n.outputs[2])[1])(N('ShaderNodeMix', data_type='RGBA'))
    ground = mix(fade, (5.0, 4.6, 4.1), (.42, .60, .66)); hz = M('MULTIPLY_ADD', M('ABSOLUTE', z), 11., 0., True); up = mix(hz, (5.0, 4.6, 4.1), q.outputs[0]); base = mix(low, up, ground); cl = mix(lit, (1.05, 1.35, 1.95), (9.5, 7.0, 4.6)); ln(mix(cover, base, cl), b.inputs[0]); return w


def mesh(name, v, f, mat, smooth=False):
    """Сетка из массивов numpy: v (n,3), f (m,3|4)."""
    me = bpy.data.meshes.new(name); n, m, k = len(v), len(f), f.shape[1]; me.vertices.add(n); me.vertices.foreach_set('co', np.asarray(v, 'f4').ravel()); me.loops.add(m * k); me.loops.foreach_set('vertex_index', f.astype('i4').ravel()); me.polygons.add(m); me.polygons.foreach_set('loop_start', np.arange(m, dtype='i4') * k)
    if smooth: me.polygons.foreach_set('use_smooth', np.ones(m, bool))
    me.update(calc_edges=True); me.materials.append(mat); return me


def link(me, name=None): o = bpy.data.objects.new(name or me.name, me); bpy.context.scene.collection.objects.link(o); return o


def noise2(x, y, seed=0, oct=4):
    R = np.random.default_rng(seed); r = np.zeros_like(x); a = 1.
    for o in range(oct):
        P = R.uniform(0, 1, (64, 64)); f = 2. ** o; u, v = x * f + 17.3 * o, y * f + 9.1 * o; i, j = np.floor(u).astype(int), np.floor(v).astype(int); s, t = u - i, v - j; s, t = s * s * (3 - 2 * s), t * t * (3 - 2 * t); g = lambda p, q: P[p % 64, q % 64]
        r += a * ((g(i, j) * (1 - s) + g(i + 1, j) * s) * (1 - t) + (g(i, j + 1) * (1 - s) + g(i + 1, j + 1) * s) * t - .5); a *= .5
    return r


def height(x, y, flat=9.):
    d = np.sqrt((x / 1.35) ** 2 + y ** 2); k = np.clip((d - flat * .55) / flat, 0, 1); return noise2(x * .16, y * .16, 3) * .75 * k + noise2(x * 1.3, y * 1.3, 5, 3) * .055 - .015


def field(kind='grass', seed=2, flat=9., ruts=True, grass=1.0, clear=None):
    """Земля вокруг машины; kind: grass | dirt | conc."""
    n = 340; u = np.linspace(-1, 1, n); g = np.sign(u) * (np.abs(u) ** 2.2) * 210 + u * 14; X, Y = np.meshgrid(g, g, indexing='ij'); Z = height(X, Y, flat)
    if ruts:
        for y0 in (-1.3, 1.3): Z -= .055 * np.exp(-((Y - y0 - .25 * np.sin(X * .11)) / .30) ** 2) * (X < 2)
    v = np.stack([X, Y, Z], -1).reshape(-1, 3); i = np.arange(n * n).reshape(n, n); f = np.stack([i[:-1, :-1], i[1:, :-1], i[1:, 1:], i[:-1, 1:]], -1).reshape(-1, 4)
    N = Nodes('ground'); p = N.n('ShaderNodeNewGeometry'); pos = (p, 'Position'); a = N.noise(.55, 6, .62, pos); b = N.noise(6.5, 6, .7, pos); c = N.noise(38, 4, .7, pos)
    soil = N.ramp(b, [(.25, lin('#4a3d2b')), (.5, lin('#6d5b40')), (.78, lin('#8b7858'))]); green = N.ramp(b, [(.2, lin('#3b3d20')), (.55, lin('#5c5a30')), (.85, lin('#7f7446'))]); k = N.ramp(a, [(.40, (0, 0, 0)), (.60, (1, 1, 1))]); col = N.mix((k[0], 0), soil, green) if kind == 'grass' else soil
    if kind == 'conc': col = N.ramp(b, [(.2, lin('#6d6c66')), (.8, lin('#94928a'))])
    col = N.mix(.6, col, N.ramp(c, [(.25, (.55, .55, .55)), (.75, (1.15, 1.15, 1.15))]), 'MULTIPLY'); bp = N.n('ShaderNodeBump'); bp.inputs['Strength'].default_value = .55; bp.inputs['Distance'].default_value = .05; N.t.links.new(c[0].outputs[0], bp.inputs['Height']); N.l(bp, 0, N.p, 'Normal'); N.set(Base_Color=col, Roughness=.95, Specular_IOR_Level=.15)
    link(mesh('ground', v, f, N.m, True))
    if grass and kind != 'conc': tufts(seed, int(46000 * grass), flat, clear)


def distance(near=214, col=(.50, .52, .52)):
    """Дальняя равнина: поля и перелески, тонущие в дымке. Без неё за лесом виден тёмный низ неба."""
    n = 48; v = [(math.cos(TAU * i / n) * r, math.sin(TAU * i / n) * r, z) for r, z in ((near, -1.5), (9000, -8)) for i in range(n)]; f = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    N = Nodes('far'); g = N.n('ShaderNodeNewGeometry'); c = N.n('ShaderNodeCameraData'); m = N.n('ShaderNodeMath'); m.operation = 'MULTIPLY_ADD'; m.inputs[1].default_value = 1 / 1500; m.inputs[2].default_value = .34; m.use_clamp = True; N.t.links.new(c.outputs['View Distance'], m.inputs[0]); q = N.noise(.0065, 4, .55, (g, 'Position'))
    land = N.ramp(q, [(.36, (.075, .085, .04)), (.44, (.17, .15, .075)), (.56, (.27, .225, .12)), (.63, (.12, .13, .06))]); N.set(Base_Color=(0, 0, 0, 1), Specular_IOR_Level=0, Emission_Color=N.mix((m, 0), land, col), Emission_Strength=1.0); link(mesh('far', np.array(v, 'f4'), np.array(f), N.m))


def catcher(r=160):
    """Плоскость, на которой видна только тень."""
    o = link(mesh('catch', np.array([(-r, -r, 0), (r, -r, 0), (r, r, 0), (-r, r, 0)], 'f4'), np.array([[0, 1, 2, 3]]), plain('catch', '#808080', .9))); o.is_shadow_catcher = True; o.location.z = -.03; return o


def tufts(seed, n, flat, clear=None):
    """Трава: пучки стеблей, гуще у камеры, вытоптаны под машиной."""
    R = np.random.default_rng(seed); r = R.uniform(0, 1, n) ** .62 * (max(62, clear[1] * 2.2) if clear else 62); a = R.uniform(0, TAU, n); x, y = r * np.cos(a), r * np.sin(a); d = noise2(x * .5, y * .5, 11) + noise2(x * .09, y * .09, 12) * 1.3
    keep = (d > -.12 - .3 * (r > 26)) & ~((np.abs(y) < 2.1) & (np.abs(x) < 7.5) & (R.uniform(0, 1, n) < .93)) & ~((np.abs(np.abs(y) - 1.3) < .42) & (x < 0) & (R.uniform(0, 1, n) < .85)); keep = (d > -.2) & ~((x > clear[0] - 1) & (x < clear[1] + 1) & (y > clear[2] - 1) & (y < clear[3] + 1)) if clear else keep; x, y, d, r = x[keep], y[keep], d[keep], r[keep]; m = len(x); B = 7; V, F = [], []
    x = np.repeat(x, B) + R.normal(0, .07, m * B); y = np.repeat(y, B) + R.normal(0, .07, m * B); k = m * B; h = (.10 + .24 * R.uniform(0, 1, k) ** 1.6) * (1 + np.clip(np.repeat(d, B), -.3, .6)); a = R.uniform(0, TAU, k); w = .0042 * (1 + np.repeat(r, B) / 16); lx, ly = R.normal(0, .30, k) * h + .05 * h, R.normal(0, .30, k) * h; z = height(x, y, flat) - .01
    cx, cy = np.cos(a) * w, np.sin(a) * w; P = [np.stack([x - cx, y - cy, z], -1), np.stack([x + cx, y + cy, z], -1), np.stack([x + cx * .7 + lx * .4, y + cy * .7 + ly * .4, z + h * .62], -1), np.stack([x - cx * .7 + lx * .4, y - cy * .7 + ly * .4, z + h * .62], -1), np.stack([x + lx, y + ly, z + h], -1)]
    v = np.stack(P, 1).reshape(-1, 3); i = np.arange(k) * 5; f = np.concatenate([np.stack([i, i + 1, i + 2, i + 3], -1), np.stack([i + 3, i + 2, i + 4, i + 4], -1)])
    N = Nodes('grass'); g = N.n('ShaderNodeNewGeometry'); q = N.noise(1.1, 4, .6, (g, 'Position')); s = N.noise(60, 1, .5, (g, 'Position')); N.set(Base_Color=N.mix(.5, N.ramp(q, [(.3, lin('#5d6331')), (.5, lin('#8a8348')), (.7, lin('#b3a06a'))]), N.ramp(s, [(.3, (.55, .55, .5)), (.7, (1.2, 1.15, 1.0))]), 'MULTIPLY'), Roughness=.8, Specular_IOR_Level=.2)
    tri = f.copy(); me = bpy.data.meshes.new('grass'); q4 = f[:k]; t3 = f[k:, :3]; me.vertices.add(len(v)); me.vertices.foreach_set('co', v.astype('f4').ravel()); me.loops.add(k * 7); me.loops.foreach_set('vertex_index', np.concatenate([q4.ravel(), t3.ravel()]).astype('i4')); me.polygons.add(2 * k); me.polygons.foreach_set('loop_start', np.concatenate([np.arange(k) * 4, k * 4 + np.arange(k) * 3]).astype('i4')); me.update(calc_edges=True); me.materials.append(N.m); link(me)


def tree(seed, h=9.):
    """Дерево: ствол с ветвями и листва карточками."""
    R = np.random.default_rng(seed); n = 5200; C = []
    for i in range(17): a = R.uniform(0, TAU); z = R.uniform(.30, 1.0); q = .30 * math.sin(math.pi * min(1, (z - .16) / .86)) + .05; C.append((math.cos(a) * q * h * R.uniform(.3, 1), math.sin(a) * q * h * R.uniform(.3, 1), z * h * .93, R.uniform(.10, .19) * h))
    C = np.array(C); k = R.integers(0, len(C), n); u = R.normal(0, 1, (n, 3)); u /= np.linalg.norm(u, axis=1)[:, None]; p = C[k, :3] + u * (C[k, 3] * R.uniform(.55, 1, n) ** .5)[:, None] * [1, 1, .8]; s = R.uniform(.09, .20, n) * h / 9; a = R.normal(0, 1, (n, 3)); a /= np.linalg.norm(a, axis=1)[:, None]; b = np.cross(a, R.normal(0, 1, (n, 3))); b /= np.linalg.norm(b, axis=1)[:, None]
    v = np.stack([p - a * s[:, None], p + b * s[:, None] * .6, p + a * s[:, None], p - b * s[:, None] * .6], 1).reshape(-1, 3); f = np.arange(n * 4).reshape(-1, 4); return v, f


def woods(cam_az, seed=4, near=52, far=120, n=150, spread=1.25, shade_='#3f4a26'):
    """Лесополоса за машиной, напротив камеры."""
    N = Nodes('leaf'); o = N.n('ShaderNodeObjectInfo'); g = N.n('ShaderNodeNewGeometry'); c = N.ramp((o, 'Random'), [(0, lin('#3a4522')), (.5, lin(shade_)), (.8, lin('#5b5a2c')), (1, lin('#6e5f30'))]); q = N.noise(1.5, 3, .6, (g, 'Position')); N.set(Base_Color=N.mix(.6, c, N.ramp(q, [(.3, (.5, .5, .5)), (.7, (1.25, 1.25, 1.2))]), 'MULTIPLY'), Roughness=.75, Specular_IOR_Level=.2)
    bark = plain('bark', '#3b3026', .9); T = []; R = random.Random(seed)
    for i in range(4): v, f = tree(seed + i, 9); T.append(mesh(f'tree{i}', v, f, N.m))
    tv = []; tf = []
    for i in range(8): a = TAU * i / 8; tv += [(math.cos(a) * .17, math.sin(a) * .17, -.5), (math.cos(a) * .06, math.sin(a) * .06, 7.6)]
    for i in range(8): j = (i + 1) % 8; tf.append((2 * i, 2 * j, 2 * j + 1, 2 * i + 1))
    tk = mesh('trunk', np.array(tv), np.array(tf), bark, True)
    for i in range(n):
        a = cam_az + math.pi + R.uniform(-spread, spread); r = near + (far - near) * R.random() ** 1.3 + 9 * math.sin(a * 5); x, y = math.cos(a) * r, math.sin(a) * r; s = R.uniform(.72, 1.35); z = float(height(np.array([x]), np.array([y]))[0])
        for me in (T[R.randrange(4)], tk): q = link(me); q.location = (x, y, z - .1); q.scale = (s, s, s * R.uniform(.9, 1.15)); q.rotation_euler = (0, 0, R.uniform(0, TAU))


def bounds(obs):
    dg = bpy.context.evaluated_depsgraph_get(); P = []
    for o in obs: P += [o.matrix_world @ Vector(c) for c in o.bound_box]
    return P


def verts(obs, step=7):
    P = []
    for o in obs: P += [o.matrix_world @ v.co for v in list(o.data.vertices)[::step]]
    return P


def camera(P, az=32, el=5, lens=70, aspect=16 / 9, fill=.80, up=.0, side=.0, fstop=4.0, ortho=False):
    """Ставит камеру так, чтобы точки P заняли долю fill кадра. az — от носа машины, el — высота угла."""
    a, e = math.radians(az), math.radians(el); d = Vector((math.cos(a) * math.cos(e), math.sin(a) * math.cos(e), math.sin(e))); c = bpy.data.cameras.new('cam'); o = bpy.data.objects.new('cam', c); bpy.context.scene.collection.objects.link(o); bpy.context.scene.camera = o; q = (-d).to_track_quat('-Z', 'Y'); o.rotation_euler = q.to_euler(); M = q.to_matrix(); R, U = M.col[0], M.col[1]
    mid = Vector([(min(p[i] for p in P) + max(p[i] for p in P)) / 2 for i in range(3)]); c.lens = lens; c.sensor_width = 36; tx = 18 / lens; ty = tx / aspect
    if ortho:
        X = [(p - mid).dot(R) for p in P]; Y = [(p - mid).dot(U) for p in P]; c.type = 'ORTHO'; c.ortho_scale = max(max(X) - min(X), (max(Y) - min(Y)) * aspect) / fill; o.location = mid + R * (max(X) + min(X)) / 2 + U * (max(Y) + min(Y)) / 2 + d * 60; c.clip_end = 400; return o
    D = 20.; off = Vector((0, 0, 0))
    for _ in range(12): # подбор расстояния и смещения
        C = mid + d * D + off; Q = [((p - C).dot(R), (p - C).dot(U), -(p - C).dot(d)) for p in P]; X = [x / z / tx for x, y, z in Q]; Y = [y / z / ty for x, y, z in Q]; k = max((max(X) - min(X)) / 2, (max(Y) - min(Y)) / 2) / fill; off += R * ((max(X) + min(X)) / 2 + side) * tx * D + U * ((max(Y) + min(Y)) / 2 + up) * ty * D; D *= .4 + .6 * k
    o.location = mid + d * D + off; c.clip_end = 900; c.dof.use_dof = fstop > 0
    if fstop > 0: c.dof.focus_distance = D; c.dof.aperture_fstop = fstop
    return o


def haze(col=(.50, .52, .52), start=30, depth=260, k=.62, back=None):
    """Дымка по глубине через компоновку. back — цвет неба у горизонта: им закрывается прозрачный фон кадра."""
    s = bpy.context.scene; v = s.view_layers[0]; v.use_pass_mist = True; s.world.mist_settings.start = start; s.world.mist_settings.depth = depth; s.world.mist_settings.falloff = 'LINEAR'; s.use_nodes = True; t = s.node_tree; t.nodes.clear(); r = t.nodes.new('CompositorNodeRLayers'); m = t.nodes.new('CompositorNodeMixRGB'); q = t.nodes.new('CompositorNodeMath'); q.operation = 'MULTIPLY'; q.inputs[1].default_value = k; o = t.nodes.new('CompositorNodeComposite'); m.inputs[2].default_value = (*col, 1)
    c = t.nodes.new('CompositorNodeMath'); c.operation = 'LESS_THAN'; c.inputs[1].default_value = .9995; z = t.nodes.new('CompositorNodeMath'); z.operation = 'MULTIPLY'; t.links.new(r.outputs['Mist'], c.inputs[0]); t.links.new(r.outputs['Mist'], z.inputs[0]); t.links.new(c.outputs[0], z.inputs[1]); t.links.new(z.outputs[0], q.inputs[0]); t.links.new(q.outputs[0], m.inputs[0]); t.links.new(r.outputs['Image'], m.inputs[1]); t.links.new(m.outputs[0], o.inputs[0])
    if back:
        a = t.nodes.new('CompositorNodeMath'); a.operation = 'MULTIPLY'; t.links.new(q.outputs[0], a.inputs[0]); t.links.new(r.outputs['Alpha'], a.inputs[1]); t.links.new(a.outputs[0], m.inputs[0]); p = t.nodes.new('CompositorNodeSetAlpha'); p.mode = 'REPLACE_ALPHA'; t.links.new(m.outputs[0], p.inputs[0]); t.links.new(r.outputs['Alpha'], p.inputs[1]); v_ = t.nodes.new('CompositorNodeAlphaOver'); v_.inputs[1].default_value = (*back, 1); t.links.new(p.outputs[0], v_.inputs[2]); t.links.new(v_.outputs[0], o.inputs[0])


def shoot(path, w, h, transparent=False):
    s = bpy.context.scene; s.render.resolution_x = w; s.render.resolution_y = h; s.render.resolution_percentage = 100; s.render.film_transparent = transparent; s.render.image_settings.color_mode = 'RGBA' if transparent else 'RGB'; s.render.filepath = path; bpy.ops.render.render(write_still=True)
