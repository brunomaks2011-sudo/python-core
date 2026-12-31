"""Конструктор моделей: простые детали в метрах, X — вперёд, Y — влево, Z — вверх.

Детали складываются в корзины по материалу и фаске; каждая корзина становится одним объектом Blender.
"""
import math
import random
import bpy
import bmesh
from mathutils import Matrix, Vector

TAU = math.tau


def rot(ax=0, ay=0, az=0):
    return Matrix.Rotation(math.radians(az), 4, 'Z') @ Matrix.Rotation(math.radians(ay), 4, 'Y') @ Matrix.Rotation(math.radians(ax), 4, 'X')


class Kit:
    def __init__(s, seed=1):
        s.b = {}; s.M = [Matrix.Identity(4)]; s.R = random.Random(seed); s.marks = {}

    # ── положение ──
    def at(s, x=0, y=0, z=0, ax=0, ay=0, az=0):
        k = s

        class Ctx:
            def __enter__(c): k.M.append(k.M[-1] @ Matrix.Translation((x, y, z)) @ rot(ax, ay, az))
            def __exit__(c, *a): k.M.pop()
        return Ctx()

    def mark(s, name, p):
        """Запоминает точку и направление вперёд в этом месте (для вспышки и дыма)."""
        s.marks[name] = tuple(s.M[-1] @ Vector(p)); d = s.M[-1].to_3x3() @ Vector((1, 0, 0)); s.marks[name + ':az'] = math.atan2(d.y, d.x)

    def bucket(s, mat, bev, smooth):
        k = (mat, round(bev, 3), smooth)
        if k not in s.b: s.b[k] = bmesh.new()
        return s.b[k]

    def add(s, verts, faces, mat='paint', bev=.015, smooth=False):
        b = s.bucket(mat, bev, smooth); m = s.M[-1]; V = [b.verts.new(m @ Vector(v)) for v in verts]
        for f in faces:
            try: b.faces.new([V[i] for i in f])
            except ValueError: pass

    # ── детали ──
    def box(s, x, y, z, sx, sy, sz, mat='paint', bev=.015, top=None):
        """Центр основания (x, y, z) и размеры. top = (доля длины, доля ширины, сдвиг) — сужение кверху."""
        tx, ty, dx = top or (1, 1, 0); a, b = sx / 2, sy / 2
        v = [(x - a, y - b, z), (x + a, y - b, z), (x + a, y + b, z), (x - a, y + b, z)]
        v += [(x + dx - a * tx, y - b * ty, z + sz), (x + dx + a * tx, y - b * ty, z + sz), (x + dx + a * tx, y + b * ty, z + sz), (x + dx - a * tx, y + b * ty, z + sz)]
        s.add(v, [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], mat, bev)

    def prism(s, prof, y0, y1, mat='paint', bev=.015, taper=1.0, pivot=None):
        """Профиль в плоскости XZ, вытянутый по Y; taper сужает дальний торец относительно pivot."""
        n = len(prof); px, pz = pivot or (sum(p[0] for p in prof) / n, sum(p[1] for p in prof) / n)
        v = [(p[0], y0, p[1]) for p in prof] + [(px + (p[0] - px) * taper, y1, pz + (p[1] - pz) * taper) for p in prof]
        area = sum(prof[i][0] * prof[(i + 1) % n][1] - prof[(i + 1) % n][0] * prof[i][1] for i in range(n)); fl = (area > 0) == (y1 > y0)
        f = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))] + [((i + 1) % n, i, n + i, n + (i + 1) % n) for i in range(n)]
        s.add(v, f if fl else [q[::-1] for q in f], mat, bev)

    def sym(s, prof, w, mat='paint', bev=.015, cham=None):
        """Корпус: профиль XZ шириной w по обе стороны оси; cham = (сужение торцов, ширина скоса)."""
        if not cham: s.prism(prof, -w / 2, w / 2, mat, bev); return
        t, c = cham; n = len(prof); px, pz = sum(p[0] for p in prof) / n, sum(p[1] for p in prof) / n; g = lambda y, k: [(px + (p[0] - px) * k, y, pz + (p[1] - pz) * k) for p in prof]
        v = g(-w / 2, t) + g(-w / 2 + c, 1) + g(w / 2 - c, 1) + g(w / 2, t); f = [tuple(range(n)), tuple(range(4 * n - 1, 3 * n - 1, -1))]
        for r in range(3): f += [(r * n + (i + 1) % n, r * n + i, (r + 1) * n + i, (r + 1) * n + (i + 1) % n) for i in range(n)]
        area = sum(prof[i][0] * prof[(i + 1) % n][1] - prof[(i + 1) % n][0] * prof[i][1] for i in range(n)); s.add(v, f if area > 0 else [q[::-1] for q in f], mat, bev)

    def cyl(s, p0, p1, r0, r1=None, mat='paint', seg=20, bev=0, cap=True):
        a, b = Vector(p0), Vector(p1); d = b - a; L = d.length
        if L < 1e-6: return
        q = d.to_track_quat('Z', 'X').to_matrix(); r1 = r0 if r1 is None else r1; v, f = [], []
        for i in range(seg):
            t = TAU * i / seg; c = Vector((math.cos(t), math.sin(t), 0)); v += [tuple(a + q @ (c * r0)), tuple(b + q @ (c * r1))]
        for i in range(seg): j = (i + 1) % seg; f.append((2 * i, 2 * j, 2 * j + 1, 2 * i + 1))
        s.add(v, f, mat, 0, True)
        if cap: s.add(v, [tuple(2 * i for i in range(seg))[::-1], tuple(2 * i + 1 for i in range(seg))], mat, 0)

    def lathe(s, prof, p0, d, mat='paint', seg=32, smooth=True):
        """Тело вращения: prof = [(вдоль оси, радиус)…] от точки p0 по направлению d."""
        a = Vector(p0); D = Vector(d).normalized(); q = D.to_track_quat('Z', 'X').to_matrix(); v, f = [], []; n = len(prof)
        for i in range(seg):
            t = TAU * i / seg; c, z = math.cos(t), math.sin(t); v += [tuple(a + q @ Vector((c * r, z * r, h))) for h, r in prof]
        for i in range(seg):
            j = (i + 1) % seg; f += [(i * n + k, j * n + k, j * n + k + 1, i * n + k + 1) for k in range(n - 1)]
        s.add(v, f, mat, 0, smooth)

    def loft(s, rings, mat='paint', bev=0, smooth=True, close=True):
        """Обшивка по сечениям: список колец с одинаковым числом точек."""
        n = len(rings[0]); v = [p for r in rings for p in r]; f = []
        for k in range(len(rings) - 1): f += [(k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i) for i in range(n)]
        s.add(v, f, mat, bev, smooth)
        if close: s.add(rings[0], [tuple(range(n))[::-1]], mat, bev); s.add(rings[-1], [tuple(range(n))], mat, bev)

    # ── узлы ──
    def rods(s, pts, r, mat='steel', seg=8):
        for a, b in zip(pts, pts[1:]): s.cyl(a, b, r, mat=mat, seg=seg)

    def rail(s, x0, x1, y, z, h=.12, n=4, mat='steel'):
        """Поручень."""
        s.rods([(x0, y, z), (x0, y, z + h), (x1, y, z + h), (x1, y, z)], .014, mat)
        for i in range(1, n - 1): x = x0 + (x1 - x0) * i / (n - 1); s.cyl((x, y, z), (x, y, z + h), .012, mat=mat, seg=6)

    def wheel(s, x, y, r=.65, w=.44, side=1, rim='paint', lug=22):
        """Колесо с грунтозацепами; side = 1 — левый борт."""
        k = side; h = w / 2; T = [(-h * .84, r * .60), (-h, r * .70), (-h * .98, r * .88), (-h * .80, r * .965), (-h * .4, r * .985), (h * .4, r * .985), (h * .80, r * .965), (h * .98, r * .88), (h, r * .70), (h * .84, r * .60)]
        s.lathe(T, (x, y, r), (0, k, 0), 'rubber', 36)
        for i in range(lug):
            for q in (-1, 1):
                a = TAU * (i + (.5 if q > 0 else 0)) / lug
                with s.at(x, y, r, ay=-math.degrees(a)): s.add(*_lug(r, h, q), 'rubber', 0)
        s.lathe([(h * .80, r * .615), (h * .86, r * .60), (h * .62, r * .56), (h * .22, r * .50), (h * .10, r * .30), (h * .55, r * .24), (h * .62, r * .19), (h * .62, .001)], (x, y, r), (0, k, 0), rim, 28)
        s.lathe([(-h * .80, r * .6), (-h * .3, r * .5), (-h * .3, .001)], (x, y, r), (0, k, 0), 'dark', 20)
        for i in range(10): a = TAU * i / 10; s.cyl((x + math.cos(a) * r * .38, y + k * h * .12, r + math.sin(a) * r * .38), (x + math.cos(a) * r * .38, y + k * h * .24, r + math.sin(a) * r * .38), r * .032, mat='steel', seg=6)

    def road(s, x, y, z, r, w, side, mat='paint'):
        """Опорный каток."""
        k = side; h = w / 2
        s.lathe([(-h, r * .80), (-h, r), (h, r), (h, r * .82)], (x, y, z), (0, k, 0), 'rubber', 28, False)
        s.lathe([(h * .95, r * .83), (h * .55, r * .74), (h * .30, r * .40), (h * 1.05, r * .30), (h * 1.10, r * .20), (h * 1.10, .001)], (x, y, z), (0, k, 0), mat, 24)
        for i in range(6): a = TAU * i / 6; s.cyl((x + math.cos(a) * r * .55, y + k * h * .3, z + math.sin(a) * r * .55), (x + math.cos(a) * r * .55, y + k * h * .56, z + math.sin(a) * r * .55), r * .05, mat='steel', seg=6)

    def track(s, x0, x1, y, side, n=6, r=.33, w=.42, zt=.98, front=1):
        """Гусеница: x0 — корма, x1 — нос; катки, ленивец, звёздочка, поддерживающие ролики, траки."""
        re, ze = .27, zt - .34; xs, xf = x0 + .30, x1 - .30; a0, a1 = x0 + .95, x1 - .95
        for i in range(n): s.road(a0 + (a1 - a0) * i / (n - 1), y, r + .06, r, w * .72, side)
        for i in range(3): s.lathe([(-w * .3, .10), (w * .3, .10), (w * .3, .001)], (a0 + (a1 - a0) * (i + .7) / 3.4, y, zt - .16), (0, side, 0), 'dark', 14)
        for x, m in ((xs, 'paint'), (xf, 'paint')):
            s.lathe([(-w * .36, re * .9), (w * .36, re * .9), (w * .36, re * .55), (w * .20, re * .35), (w * .44, re * .28), (w * .44, .001)], (x, y, ze), (0, side, 0), m, 22)
            for i in range(11): a = TAU * i / 11; s.cyl((x + math.cos(a) * re, y - w * .3, ze + math.sin(a) * re), (x + math.cos(a) * re, y + w * .3, ze + math.sin(a) * re), .034, mat='steel', seg=6)
        P = [(a0 - .10, .03), (a1 + .10, .03)]; arc = lambda c, q0, q1, k: [(c[0] + (re + .045) * math.cos(math.radians(q0 + (q1 - q0) * i / k)), c[1] + (re + .045) * math.sin(math.radians(q0 + (q1 - q0) * i / k))) for i in range(k + 1)]
        P += arc((xf, ze), -48, 95, 8); m = 8; P += [(xf + (xs - xf) * i / m, zt - .05 - .035 * math.sin(math.pi * ((i * 2.2 / m) % 1))) for i in range(1, m)]; P += arc((xs, ze), 85, 228, 8)
        L = [0]; Q = P + [P[0]]
        for a, b in zip(Q, Q[1:]): L.append(L[-1] + math.dist(a, b))
        c = int(L[-1] / .155)
        for i in range(c):
            t = L[-1] * i / c; j = max(k for k in range(len(L)) if L[k] <= t + 1e-9); j = min(j, len(Q) - 2); u = (t - L[j]) / max(1e-6, L[j + 1] - L[j]); a, b = Q[j], Q[j + 1]
            with s.at(a[0] + (b[0] - a[0]) * u, y, a[1] + (b[1] - a[1]) * u, ay=-math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))):
                s.box(0, 0, -.022, .135, w, .044, 'steel', 0); s.box(0, 0, -.050, .035, w * .94, .03, 'steel', 0); s.box(0, 0, .02, .05, .05, .07, 'steel', 0)

    def tube(s, p0, d, L, r, mat='paint', ribs=5, cap='paint2', seg=28, base=True):
        """Круглый транспортно-пусковой контейнер с бандажами."""
        a = Vector(p0); D = Vector(d).normalized(); s.lathe([(0, r * .8), (.02, r), (L - .03, r), (L, r * .96), (L + .001, r * .90)], a, D, mat, seg)
        s.lathe([(L - .02, r * .92), (L + .05, r * .72), (L + .07, .001)], a, D, cap, seg)
        for i in range(ribs):
            h = L * (.04 + .92 * i / max(1, ribs - 1)); s.lathe([(h - .05, r), (h - .05, r * 1.075), (h + .05, r * 1.075), (h + .05, r)], a, D, mat, seg, False)
        if base: s.lathe([(-.12, r * .55), (-.12, r * .86), (0, r * .9)], a, D, 'steel', seg, False)

    def canister(s, x, y, z, L, w, h, mat='paint', ribs=6, lid='paint2'):
        """Прямоугольный контейнер вдоль X от точки (x, y, z) — центр заднего торца."""
        s.box(x + L / 2, y, z - h / 2, L, w, h, mat, .02)
        for i in range(ribs): q = x + L * (.03 + .94 * i / (ribs - 1)); s.box(q, y, z - h / 2 - .025, .07, w + .05, h + .05, mat, .008)
        s.box(x + L + .02, y, z - h / 2 + .04, .05, w - .10, h - .08, lid, .01); s.box(x + L + .05, y, z - .06, .03, w * .5, .12, 'steel', .005)
        for k in (-1, 1): s.box(x + L * .5, y + k * (w / 2 + .012), z - h * .18, L * .9, .02, .05, mat, 0)

    def rocket(s, p0, d, L, r, fins=((.0, .16, 2.6), (.42, .20, 1.9)), mat='white', nose='nose', roll=45):
        """Ракета: сопло в p0, нос по направлению d. fins = (доля длины, хорда, размах в радиусах)."""
        a = Vector(p0); D = Vector(d).normalized(); q = D.to_track_quat('X', 'Z').to_matrix().to_4x4()
        s.lathe([(0, r * .7), (.01, r), (L * .80, r)], a, D, mat, 20); s.lathe([(L * .80, r)] + [(L * (.80 + .20 * t), r * math.sqrt(max(0, 1 - t ** 1.7))) for t in (.2, .4, .6, .75, .88, .96, 1)], a, D, nose, 20)
        s.lathe([(0, r * .7), (-.03, r * .62), (.05, r * .3)], a, D, 'dark', 16)
        s.M.append(s.M[-1] @ Matrix.Translation(a) @ q)
        for at, ch, sp in fins:
            for i in range(4):
                with s.at(L * at, 0, 0, ax=roll + 90 * i): c = L * ch; s.add([(0, -.008, r * .9), (c, -.008, r * .9), (c * .55, -.004, r * sp), (0, -.004, r * sp), (0, .008, r * .9), (c, .008, r * .9), (c * .55, .004, r * sp), (0, .004, r * sp)], [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)], mat, 0)
        s.M.pop()

    def dish(s, x, y, z, r, d=(1, 0, 0), mat='paint', deep=.28):
        D = Vector(d).normalized(); s.lathe([(-deep * r, .02)] + [(-deep * r * (1 - t * t), r * t) for t in (.2, .4, .6, .8, 1)] + [(.03, r), (.0, r * .97)] + [(-deep * r * (1 - t * t) + .03, r * t) for t in (.8, .6, .4, .2)] + [(-deep * r + .03, .01)], (x, y, z), D, mat, 36)
        p = Vector((x, y, z)); f = p + D * r * .62; s.lathe([(-.06, .05), (.08, .07), (.10, .001)], f, -D, 'dark', 12); u = D.orthogonal().normalized(); w = D.cross(u)
        for i in range(3): a = TAU * i / 3; s.cyl(tuple(p + (u * math.cos(a) + w * math.sin(a)) * r * .92), tuple(f), .012, mat='steel', seg=6)

    def panel(s, w, h, t=.18, nx=12, nz=8, mat='paint', face='radar', cell=True):
        """Антенная решётка лицом к +X, центр основания в начале координат."""
        s.box(0, 0, 0, t, w, h, mat, .02); s.box(t / 2, 0, .06, .02, w - .12, h - .12, face, 0)
        if cell:
            for i in range(nx + 1): s.box(t / 2 + .016, -w / 2 + .06 + (w - .12) * i / nx, .06, .014, .016, h - .12, mat, 0)
            for j in range(nz + 1): s.box(t / 2 + .016, 0, .055 + (h - .12) * j / nz, .014, w - .12, .016, mat, 0)
        for y in (-.32, 0, .32): s.box(-t / 2 - .04, y * w, .1, .08, .10, h - .2, mat, .01)
        for z in (.25, .72): s.box(-t / 2 - .03, 0, z * h, .06, w * .9, .08, mat, .01)

    def jack(s, x, y, h=.95, out=.0, mat='paint'):
        """Домкрат."""
        s.box(x, y, h - .55, .22, .22, .62, mat, .01); s.cyl((x, y, .07), (x, y, h - .5), .065, mat='chrome', seg=12); s.lathe([(0, .26), (.05, .26), (.09, .10), (.09, .001)], (x, y, 0), (0, 0, 1), 'steel', 18, False)

    def whip(s, x, y, z, h=2.4, lean=6):
        a = math.radians(lean); s.cyl((x, y, z), (x, y, z + .16), .035, mat='dark', seg=8); s.cyl((x, y, z + .14), (x - math.sin(a) * h, y, z + math.cos(a) * h), .012, .004, mat='dark', seg=6)

    def lamp(s, x, y, z, r=.09, d=(1, 0, 0), guard=True):
        s.lathe([(-.10, r * .6), (-.02, r * 1.12), (.02, r * 1.12), (.02, r)], (x, y, z), d, 'dark', 16); s.lathe([(.012, r), (.03, r * .6), (.035, .001)], (x, y, z), d, 'lamp', 16)

    def hatch(s, x, y, z, r=.27):
        s.lathe([(0, r), (.05, r), (.07, r * .9), (.07, .001)], (x, y, z), (0, 0, 1), 'paint', 20, False); s.box(x - r, y, z + .03, .08, .16, .06, 'steel', .004); s.cyl((x + r * .3, y - .06, z + .1), (x + r * .3, y + .06, z + .1), .014, mat='steel', seg=6)

    def louver(s, x, y, z, w, h, n=6, axis='x', mat='dark'):
        """Жалюзи: плоскость y = const, наружу по знаку y."""
        k = 1 if y > 0 else -1; s.box(x, y, z, w, .02, h, 'dark', 0)
        for i in range(n):
            with s.at(x, y + k * .014, z + h * (i + .5) / n, ax=-k * 35): s.box(0, 0, -.008, w - .03, h / n * 1.05, .014, 'paint', 0)

    def crate(s, x, y, z, sx, sy, sz, mat='paint'):
        """Ящик ЗИП с защёлками и рёбрами."""
        s.box(x, y, z, sx, sy, sz, mat, .014); s.box(x, y, z + sz * .72, sx + .02, sy + .02, .025, mat, 0); k = 1 if y > 0 else -1
        for q in (-.28, .28): s.box(x + q * sx, y + k * (sy / 2 + .012), z + sz * .62, .05, .025, .12, 'steel', 0)

    # ── сборка ──
    def build(s, mats, coll=None):
        out = []
        for (m, bev, sm), b in s.b.items():
            bmesh.ops.recalc_face_normals(b, faces=b.faces) if not sm and False else None
            me = bpy.data.meshes.new(f'{m}'); b.to_mesh(me); b.free(); o = bpy.data.objects.new(me.name, me); (coll or bpy.context.scene.collection).objects.link(o); me.materials.append(mats[m])
            if sm: me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
            if bev > 0:
                q = o.modifiers.new('b', 'BEVEL'); q.width = bev; q.segments = 2; q.limit_method = 'ANGLE'; q.angle_limit = math.radians(38); q.harden_normals = True
                w = o.modifiers.new('w', 'WELD'); w.merge_threshold = .0004; o.modifiers.move(1, 0)
            out.append(o)
        s.b = {}; return out


def _lug(r, h, q):
    a, b = r * .955, r * 1.012; x = .055 * r / .65; y0, y1 = (h * .05, h * .90) if q > 0 else (-h * .90, -h * .05); sk = .05 * r / .65 * q
    return [(-x, y0, a), (x, y0, a), (x + sk, y1, a), (-x + sk, y1, a), (-x * .8, y0, b), (x * .8, y0, b), (x * .8 + sk, y1, b), (-x * .8 + sk, y1, b)], [(4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]


# ───────────────────────── материалы ─────────────────────────
class Nodes:
    def __init__(s, name):
        s.m = bpy.data.materials.new(name); s.m.use_nodes = True; s.t = s.m.node_tree; s.t.nodes.clear(); s.out = s.n('ShaderNodeOutputMaterial'); s.p = s.n('ShaderNodeBsdfPrincipled'); s.l(s.p, 'BSDF', s.out, 'Surface')

    def n(s, k, **a):
        q = s.t.nodes.new(k)
        for i, v in a.items(): setattr(q, i, v)
        return q

    def l(s, a, ao, b, bi): s.t.links.new(a.outputs[ao], b.inputs[bi])

    def mix(s, fac, a, b, mode='MIX'):
        q = s.n('ShaderNodeMix', data_type='RGBA', blend_type=mode); I = [i for i in q.inputs if i.enabled]
        for i, v in zip(I, (fac, a, b)):
            if isinstance(v, tuple): s.t.links.new(v[0].outputs[v[1]], i) if hasattr(v[0], 'outputs') else setattr(i, 'default_value', (*v, 1) if len(v) == 3 else v)
            else: i.default_value = v
        return (q, [o.name for o in q.outputs if o.enabled][0]) if False else (q, 2)

    def math(s, op, a, b=0., c=0., clamp=False):
        q = s.n('ShaderNodeMath', operation=op, use_clamp=clamp)
        for i, v in enumerate((a, b, c)):
            if isinstance(v, tuple): s.t.links.new(v[0].outputs[v[1]], q.inputs[i])
            else: q.inputs[i].default_value = v
        return (q, 0)

    def noise(s, scale, detail=3, rough=.55, vec=None, w=0):
        q = s.n('ShaderNodeTexNoise'); q.inputs['Scale'].default_value = scale; q.inputs['Detail'].default_value = detail; q.inputs['Roughness'].default_value = rough
        if vec: s.t.links.new(vec[0].outputs[vec[1]], q.inputs['Vector'])
        return (q, 0)

    def ramp(s, f, stops, const=False):
        q = s.n('ShaderNodeValToRGB'); s.t.links.new(f[0].outputs[f[1]], q.inputs[0]); e = q.color_ramp; e.interpolation = 'CONSTANT' if const else 'LINEAR'
        while len(e.elements) < len(stops): e.elements.new(.5)
        for i, (p, c) in enumerate(stops): e.elements[i].position = p; e.elements[i].color = (*c, 1) if len(c) == 3 else c
        return (q, 0)

    def set(s, **k):
        for a, v in k.items():
            i = s.p.inputs[a.replace('_', ' ')]
            if isinstance(v, tuple) and hasattr(v[0], 'outputs'): s.t.links.new(v[0].outputs[v[1]], i)
            else: i.default_value = (*v, 1) if isinstance(v, tuple) and len(v) == 3 else v


def lin(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]; return tuple(v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in c)


def paint(name, cols, pixel=0, scale=.55, dirt='#6b5a41', wear=.5, dust=.35, mud=.78):
    """Краска: камуфляж, пыль сверху, грязь снизу, потёртые кромки."""
    N = Nodes(name); g = N.n('ShaderNodeNewGeometry'); pos = (g, 'Position'); vec = pos
    if pixel: q = N.n('ShaderNodeVectorMath', operation='SNAP'); N.l(g, 'Position', q, 0); q.inputs[1].default_value = (pixel,) * 3; vec = (q, 0)
    c = [lin(h) for h in cols]; col = c[0]
    if len(c) > 1:
        st = [(0, c[0]), (.47, c[1])] + ([(.60, c[2])] if len(c) > 2 else []); col = N.ramp(N.noise(scale, 2 if pixel else 1.2, .5, vec), st, True)
    big = N.noise(1.7, 5, .6, pos); fine = N.noise(14, 6, .65, pos); col = N.mix(.5, col, N.ramp(big, [(.3, (.66, .66, .66)), (.7, (1.12, 1.12, 1.12))]), 'MULTIPLY')
    sep = N.n('ShaderNodeSeparateXYZ'); N.l(g, 'Position', sep, 0); nz = N.n('ShaderNodeSeparateXYZ'); N.l(g, 'Normal', nz, 0); D = lin(dirt)
    low = N.math('MULTIPLY', N.math('SUBTRACT', 1.35, N.math('MULTIPLY', (sep, 2), .85), clamp=True), N.math('MULTIPLY_ADD', big, 1.5, -.25), clamp=True); col = N.mix(N.math('MULTIPLY', low, mud), col, D)
    top = N.math('MULTIPLY', N.math('MULTIPLY_ADD', (nz, 2), 1.6, -.7, clamp=True), N.math('MULTIPLY_ADD', fine, 1.7, -.45, clamp=True), clamp=True); col = N.mix(N.math('MULTIPLY', top, dust), col, tuple(v * 1.25 for v in D))
    edge = N.math('MULTIPLY', N.math('MULTIPLY_ADD', (g, 'Pointiness'), 14., -7.15, clamp=True), N.math('MULTIPLY_ADD', fine, 2.2, -.75, clamp=True), clamp=True); col = N.mix(N.math('MULTIPLY', edge, wear), col, tuple(v * 1.9 + .02 for v in c[0]))
    # потёки: шум, сильно вытянутый по вертикали
    m = N.n('ShaderNodeMapping'); N.l(g, 'Position', m, 0); m.inputs['Scale'].default_value = (5, 5, .35); run = N.noise(1, 3, .6, (m, 0)); col = N.mix(N.math('MULTIPLY_ADD', run, 1.6, -.82, clamp=True), col, N.mix(1., col, (.42, .38, .32), 'MULTIPLY'))
    b = N.n('ShaderNodeBump'); b.inputs['Strength'].default_value = .10; b.inputs['Distance'].default_value = .02; N.t.links.new(fine[0].outputs[0], b.inputs['Height']); N.l(b, 0, N.p, 'Normal')
    N.set(Base_Color=col, Roughness=N.math('MULTIPLY_ADD', fine, .35, .42), Specular_IOR_Level=.4); return N.m


def plain(name, col, rough=.6, metal=0., bump=0, spec=.5, var=.25, **k):
    N = Nodes(name); g = N.n('ShaderNodeNewGeometry'); f = N.noise(9, 5, .6, (g, 'Position')); c = lin(col); N.set(Base_Color=N.mix(1., c, N.ramp(f, [(.25, (1 - var,) * 3), (.75, (1 + var * .6,) * 3)]), 'MULTIPLY'), Roughness=N.math('MULTIPLY_ADD', f, .3, rough - .15), Metallic=metal, Specular_IOR_Level=spec)
    if bump: b = N.n('ShaderNodeBump'); b.inputs['Strength'].default_value = bump; b.inputs['Distance'].default_value = .02; N.t.links.new(f[0].outputs[0], b.inputs['Height']); N.l(b, 0, N.p, 'Normal')
    N.set(**k); return N.m


# Раскраски сторон. Числа — цвета краски, не опознавательные знаки.
PAINT = {
    'ua': dict(cols=('#6a6f50', '#454c35', '#8a8263'), pixel=.17, scale=.85),
    'nato': dict(cols=('#565b41', '#33362a', '#6d5b43'), scale=.42),
    'ru': dict(cols=('#4a5536', '#3a442c'), scale=.38),
    'ru3': dict(cols=('#515a3a', '#2c3126', '#857a58'), scale=.40),
    'solidua': dict(cols=('#666a55',), dust=.45),
    'solidru': dict(cols=('#4c5739',), dust=.4),
    'grey': dict(cols=('#8d9498', '#737a80'), scale=.30, dust=.0, wear=.25, mud=0),
    'greyd': dict(cols=('#6a7178', '#565d64'), scale=.30, dust=0, wear=.25, mud=0),
    'su': dict(cols=('#6f8390', '#55656f', '#8b9aa2'), scale=.22, dust=0, wear=.15, mud=0),
    'dark': dict(cols=('#3a3d3d',), dust=0, wear=.35, mud=0),
    'blue': dict(cols=('#7d95a6', '#5d7486', '#a9b6bd'), pixel=.30, scale=.55, dust=0, wear=.2, mud=0),
}


def materials(scheme):
    P = PAINT[scheme]; base = P['cols'][0]
    m = {'paint': paint('paint', **P), 'paint2': paint('paint2', **{**P, 'cols': tuple(shade(c, .86) for c in P['cols'])}), 'solid': paint('solid', (base,), dust=.25)}
    m['rubber'] = plain('rubber', '#1b1b1a', .86, bump=.12); m['steel'] = plain('steel', '#3b3a37', .5, .55, .1); m['dark'] = plain('dark', '#131412', .75); m['chrome'] = plain('chrome', '#a9aaa8', .2, .95)
    g = Nodes('glass'); g.set(Base_Color=(.004, .007, .008), Roughness=.025, Specular_IOR_Level=.42); m['glass'] = g.m; m['lamp'] = plain('lamp', '#d8d8cc', .12, .2, spec=.9); m['radar'] = plain('radar', '#6c6f5d', .7, 0, .2); m['white'] = plain('white', '#d2d3cc', .42); m['nose'] = plain('nose', '#c9c6b4', .4); m['red'] = plain('red', '#8f2a20', .5)
    m['mis'] = plain('mis', '#8f9486', .45); m['lampon'] = plain('lampon', '#e8e6d8', .15, 0, spec=.9)
    m['canvas'] = plain('canvas', '#5b5a41', .9, 0, .5); m['sand'] = plain('sand', '#77694c', .95, 0, .4); m['conc'] = plain('conc', '#85857d', .9, 0, .25); m['asph'] = plain('asph', '#3a3b3a', .93, 0, .2); m['roof'] = plain('roof', '#5e6460', .7, .1, .15); m['brick'] = plain('brick', '#6e4a3c', .9, 0, .3); m['wood'] = plain('wood', '#5d4a33', .85, 0, .3)
    m['grey'] = plain('grey', '#7f858a', .5, .1, .06); m['brown'] = plain('brown', '#4a2f24', .35, 0); m['gravel'] = plain('gravel', '#6b675e', .95, 0, .6, var=.4); m['turf'] = plain('turf', '#56562f', .95, 0, .7, var=.45); m['net'] = plain('net', '#4f5233', .95, 0, .8, var=.6)
    e = Nodes('lamplit'); e.set(Base_Color=(.6, .55, .4), Emission_Color=(1., .85, .55), Emission_Strength=3.); m['lamplit'] = e.m
    e = Nodes('fire'); e.set(Base_Color=(0., 0., 0.), Emission_Color=(1., .55, .2), Emission_Strength=30.); m['fire'] = e.m; e = Nodes('win'); e.set(Base_Color=(.02, .02, .02), Emission_Color=(1., .72, .38), Emission_Strength=2.4); m['win'] = e.m
    return m


def shade(h, k): return '#' + ''.join(f'{max(0, min(255, round(int(h[i:i + 2], 16) * k))):02x}' for i in (1, 3, 5))
