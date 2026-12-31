"""Объекты: командный пункт, аэродром, РЛС, энергоузел, завод, база снабжения, транспортный узел, ракетная база, база БПЛА."""
import math
import air
import ground as G
from kit import TAU

L, R = 1, -1


def shed(k, x, y, sx, sy, h, roof='gable', wall='conc', rf='roof', doors=2, win=0, rise=None):
    """Здание: стены, крыша, ворота на торце +X, окна по бокам."""
    k.box(x, y, 0, sx, sy, h, wall, .05); e = .35; q = rise or sy * .16
    if roof == 'gable':
        with k.at(x, y, h): k.prism([(-sx / 2 - e, 0), (sx / 2 + e, 0), (sx / 2 + e, .12), (-sx / 2 - e, .12)], -sy / 2 - e, -sy / 2 - e + .01, rf, 0); k.loft([[(a, -sy / 2 - e, 0), (a, sy / 2 + e, 0), (a, 0, q)] for a in (-sx / 2 - e, sx / 2 + e)], rf, .03, False)
        n = int(sx / .9)
        for i in range(n + 1): X = x - sx / 2 - e + (sx + 2 * e) * i / n; k.cyl((X, y - sy / 2 - e, h + .02), (X, y, h + q + .03), .035, mat=rf, seg=5); k.cyl((X, y + sy / 2 + e, h + .02), (X, y, h + q + .03), .035, mat=rf, seg=5)
    elif roof == 'flat': k.box(x, y, h, sx + .3, sy + .3, .25, rf, .04); [k.box(x + sx * (i / 4 - .38), y + sy * (.2 if i % 2 else -.2), h + .25, 1.2, .9, .6, 'steel', .03) for i in range(4)]
    elif roof == 'saw':
        n = max(2, round(sx / 5.2)); d = sx / n
        for i in range(n): a = x - sx / 2 + i * d; k.prism([(a, h), (a + d, h), (a + d, h + d * .42), ], y - sy / 2, y + sy / 2, rf, .02); k.box(a + d + .03, y, h + .3, .05, sy - .8, d * .42 - .5, 'win' if win else 'glass', 0)
    for i in range(doors): w = min(4.2, sy / doors * .72); k.box(x + sx / 2 + .03, y + (i - (doors - 1) / 2) * sy / doors, 0, .08, w, min(h - .4, 4.2), 'steel', .01)
    for s in (L, R):
        n = int(sx / 3)
        for i in range(n): k.box(x - sx / 2 + sx * (i + .5) / n, y + s * (sy / 2 + .02), h * .52, sx / n * .5, .06, h * .24, 'win' if win and (i * 7 + win) % 3 else 'glass', 0)


def fence(k, x0, x1, y0, y1, h=2.2, step=3.2, gap=None):
    P = [(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]
    for (a, b), (c, d) in zip(P, P[1:]):
        n = max(1, round(math.dist((a, b), (c, d)) / step))
        for i in range(n): x, y = a + (c - a) * i / n, b + (d - b) * i / n; k.cyl((x, y, 0), (x, y, h), .05, mat='conc', seg=6)
        for z in (.3, .8, 1.3, 1.8, h - .05): k.cyl((a, b, z), (c, d, z), .012, mat='steel', seg=4)


def pylon(k, x, y, h=17, w=3.2, az=0, arms=3):
    """Решётчатая опора ЛЭП."""
    with k.at(x, y, 0, az=az):
        n = 7; W = lambda z: w * (1 - z / h) ** 1.15 + .35
        for a in (L, R):
            for b in (L, R):
                P = [(a * W(h * i / n) / 2, b * W(h * i / n) / 2, h * i / n) for i in range(n + 1)]; k.rods(P, .07, 'steel', 5)
        for i in range(n):
            z, z1 = h * i / n, h * (i + 1) / n; a, b = W(z) / 2, W(z1) / 2
            for s in (L, R): k.rods([(-a, s * a, z), (b, s * b, z1)], .035, 'steel', 4); k.rods([(a, s * a, z), (-b, s * b, z1)], .035, 'steel', 4); k.rods([(s * a, -a, z), (s * b, b, z1)], .035, 'steel', 4); k.rods([(s * a, a, z), (s * b, -b, z1)], .035, 'steel', 4)
        for i in range(arms):
            z = h * (.66 + .14 * i); v = 3.4 - .5 * i
            for s in (L, R): k.rods([(0, s * .3, z), (0, s * v, z + .1), (0, s * .3, z + .9)], .05, 'steel', 5); k.lathe([(0, .05), (.1, .12), (.3, .05), (.5, .12), (.7, .05), (.9, .12), (1.1, .04)], (0, s * v, z + .05), (0, 0, -1), 'solid', 10)


def transformer(k, x, y, s=1.0):
    with k.at(x, y, 0):
        k.box(0, 0, 0, 4.4 * s, 3.6 * s, .3, 'conc', .03); k.box(0, 0, .3, 3.0 * s, 1.7 * s, 2.4 * s, 'grey', .06)
        for q in (L, R):
            for i in range(7): k.box((-1.2 + i * .4) * s, q * 1.25 * s, .55, .10, .62 * s, 1.9 * s, 'grey', .01)
        for i in range(3): k.lathe([(0, .16)] + [v for j in range(6) for v in ((.1 + j * .2, .10), (.18 + j * .2, .19))] + [(1.4, .05), (1.7, .03)], ((-.9 + i * .9) * s, 0, 2.7 * s), (0, -.2, 1), 'brown', 12)
        k.lathe([(0, .01), (0, .42), (2.2 * s, .42), (2.2 * s, .01)], (-1.1 * s, .45, 3.25 * s), (1, 0, 0), 'grey', 18)


def berm(k, x, y, sx, sy, h, mat='turf', az=0):
    """Земляное обвалование."""
    with k.at(x, y, 0, az=az): k.box(0, 0, -.2, sx, sy, h + .2, mat, .25, (.62, .45, 0))


def truck(k, x, y, az, f):
    with k.at(x, y, 0, az=az): f(k)


def kung(k):
    """Штабная машина с будкой."""
    G.frame(k, -3.6, 2.9, 1.05); G.axles(k, (2.2, -1.4, -2.7), .60, .40, 1.0); G.cab_nose(k, 3.7, 2.9, 2.4, 1.1, 2.75, 1.35); k.box(-1.35, 0, 1.15, 4.6, 2.4, 2.0, 'paint', .04); k.whip(.6, .9, 3.15, 3.4); k.whip(-3.2, -.9, 3.15, 3.0); k.box(-1.0, 0, 3.15, 1.2, 1.0, .3, 'paint2', .03)
    for s in (L, R): G.door(k, -.6, .3, 1.25, 3.0, 1.2, s); k.box(-2.3, s * 1.21, 2.3, .9, .03, .45, 'win', .01)


def tent(k, x, y, sx=8, sy=5, az=0):
    """Маскировочная сеть на шестах."""
    with k.at(x, y, 0, az=az):
        n, m = 14, 10; V = []; F = []
        for i in range(n + 1):
            for j in range(m + 1): u, v = i / n, j / m; z = 3.1 * (1 - .55 * abs(2 * u - 1) ** 3.2) * (1 - .62 * abs(2 * v - 1) ** 2.6) + .16 * math.sin(i * 2.1 + j * 1.3) ; V.append(((u - .5) * sx, (v - .5) * sy, max(.15, z)))
        for i in range(n):
            for j in range(m): a = i * (m + 1) + j; F.append((a, a + m + 1, a + m + 2, a + 1))
        k.add(V, F, 'net', 0, True)
        for i in (-.3, .3): k.cyl((i * sx, 0, 0), (i * sx, 0, 3.4), .05, mat='wood')


def lattice(k, x, y, h, w=1.6, plat=True):
    pylon(k, x, y, h, w, 0, 0)
    if plat: k.box(x, y, h, 2.2, 2.2, .12, 'steel', .02); k.rail(x - 1.05, x + 1.05, y + 1.05, h + .1, 1.0, 4); k.rail(x - 1.05, x + 1.05, y - 1.05, h + .1, 1.0, 4)


def hq(k):
    berm(k, -4, 0, 30, 20, 4.6); k.box(4.6, 0, 0, 9.0, 8.5, 3.6, 'conc', .10); k.box(8.4, 0, 3.6, 2.2, 9.4, .45, 'conc', .06); k.box(9.13, 0, .1, .1, 3.4, 2.7, 'steel', .02); k.box(9.20, 2.9, 1.9, .08, .8, .5, 'win', .01); k.box(9.20, -2.9, 1.9, .08, .8, .5, 'win', .01)
    for s in (L, R): k.prism([(9.1, 0), (17, 0), (9.1, 3.4)], s * 4.3, s * 4.9, 'conc', .05)
    for x, y, h in ((-6, 3.5, 13), (-10, -4, 10)): lattice(k, x, y, 4.3 + h, 1.5, False)
    for x, y, z, r, a in ((-6, 3.5, 15.5, 1.1, 20), (-10, -4, 12.6, .9, 60), (-1.5, -3, 6.0, 1.6, 30), (.5, 3.2, 5.6, 1.2, -10)): t = math.radians(a); k.dish(x, y, z, r, (math.cos(t), math.sin(t), .35), 'white'); k.cyl((x, y, 4.0 if z < 7 else z - 1), (x, y, z), .12, mat='steel')
    for i in range(4): k.whip(-2 - i * 2.4, (-1) ** i * 2.5, 4.5, 7.5, 2)
    truck(k, 18, 9.5, 200, kung); truck(k, 11, -13, 155, kung); tent(k, 22, -8, 9, 7, 20); k.crate(15.4, 6.6, 0, 1.5, 1.0, .9); k.crate(16.8, 6.4, 0, 1.2, .9, .7)


def airfield(k):
    k.box(0, 0, -.02, 120, 26, .06, 'asph', 0); k.box(-6, 30, -.02, 80, 34, .05, 'conc', 0)
    for i in range(16): k.box(-56 + i * 7.5, 0, .045, 3.4, .35, .01, 'white', 0)
    for s in (L, R): k.box(0, s * 12.2, .045, 118, .25, .01, 'white', 0); [k.lathe([(0, .10), (.22, .10), (.28, .05), (.28, .001)], (-54 + i * 9, s * 13.4, 0), (0, 0, 1), 'lamplit', 8) for i in range(13)]
    for i in range(3): arch(k, -26 + i * 19, 42, 15, 7.5)
    k.box(26, 40, 0, 7, 7, 5, 'conc', .08); k.box(26, 40, 5, 4.4, 4.4, 7.5, 'conc', .08); k.box(26, 40, 12.5, 6.4, 6.4, .35, 'conc', .05); k.lathe([(0, 2.6), (2.0, 3.2), (2.0, .01)], (26, 40, 12.85), (0, 0, 1), 'glass', 8, False); k.lathe([(0, 3.5), (.35, 3.5), (.6, 2.6), (.6, .01)], (26, 40, 14.85), (0, 0, 1), 'roof', 8, False); k.whip(26, 40, 15.4, 4.5, 0); k.dish(24.6, 38.6, 16.2, .8, (1, -1, .2), 'white')
    for i, (x, y, a) in enumerate(((-24, 23, -90), (-5, 23, -90), (14, 22, -112), (34, 4, 180))):
        with k.at(x, y, 1.72, az=a): air.mig29(k)
        with k.at(x, y, 0, az=a): [k.cyl((gx, gy, .3), (gx, gy, 1.4), .07, mat='chrome') or k.wheel(gx, gy, .34, .22, 1, 'steel', 8) for gx, gy in ((4.6, 0), (-1.2, 1.35), (-1.2, -1.35))]


def arch(k, x, y, w, h, d=16, mat='conc'):
    """Арочное укрытие самолёта, въезд к −Y."""
    n = 18; A = [(math.cos(math.pi * i / n) * w / 2, math.sin(math.pi * i / n) ** .8 * h) for i in range(n + 1)]; B = [(a * .90, b * .90) for a, b in A]; V = [(x + a, y - d / 2, b) for a, b in A] + [(x + a, y + d / 2, b) for a, b in A] + [(x + a, y - d / 2, b) for a, b in B]; m = n + 1
    k.add(V, [(i, i + 1, m + i + 1, m + i) for i in range(n)], mat, 0, True); k.add(V, [(i + 1, i, 2 * m + i, 2 * m + i + 1) for i in range(n)], mat, 0); k.add([(x + a, y + d / 2 - .5, b) for a, b in A], [tuple(range(m))], 'dark', 0); k.add([(x + a, y - d / 2 + 1.5, b) for a, b in B], [tuple(range(m))], 'dark', 0)


def radar(k):
    k.box(0, 0, -.05, 34, 26, .12, 'conc', .02); shed(k, -5, -5, 11, 7, 3.6, 'flat', doors=1, win=2); k.box(4, 4, 0, 6.5, 6.5, 6.8, 'conc', .10); k.box(4, 4, 6.8, 7.4, 7.4, .3, 'conc', .04); k.rail(.6, 7.4, 7.5, 7.1, 1.0, 6); k.rail(.6, 7.4, .5, 7.1, 1.0, 6); k.box(7.28, 4, .1, .08, 1.4, 2.3, 'steel', .02)
    k.lathe([(0, 1.5), (.7, 1.5), (.9, 1.1), (1.8, .9), (1.8, .01)], (4, 4, 7.1), (0, 0, 1), 'steel', 28)
    with k.at(4.3, 4, 9.0, az=16, ay=-6):
        W, H, n = 11.0, 5.4, 22
        curve = lambda y: -(1 - (2 * y / W) ** 2) * 1.1
        for i in range(n + 1): y = -W / 2 + W * i / n; e = H * (1 - .38 * abs(2 * y / W) ** 2.4); k.cyl((curve(y), y, (H - e) / 2), (curve(y), y, (H + e) / 2), .05, mat='white', seg=6)
        for j in range(12):
            z = H * j / 11; P = [(curve(-W / 2 + W * i / n), -W / 2 + W * i / n, z) for i in range(n + 1) if abs(z - H / 2) <= H * (1 - .38 * abs(2 * (-W / 2 + W * i / n) / W) ** 2.4) / 2 + .01]
            if len(P) > 1: k.rods(P, .035, 'white', 5)
        for s in (L, R): k.rods([(-.5, s * 3.6, .8), (-2.4, 0, 1.4), (-.5, s * 3.6, H - .8)], .10, 'white', 8)
        k.box(-1.9, 0, .2, 1.2, 1.4, 2.6, 'grey', .05); k.rods([(-1.2, 0, 0), (4.2, 0, 1.7)], .10, 'white', 8); k.box(4.3, 0, 1.5, .6, 1.2, .8, 'grey', .04)
    k.box(-8, 7, 0, 3.6, 3.6, 4.5, 'conc', .06); k.lathe([(0, 1.9), (.5, 2.4), (1.5, 2.75), (2.6, 2.6), (3.7, 1.9), (4.5, .9), (4.8, .01)], (-8, 7, 4.5), (0, 0, 1), 'white', 40); fence(k, -17, 17, -13, 13); truck(k, 11, -7.5, 172, kung); G.genset(k, 1.5, -10, 0, 4.5, 2.0, 2.2)


def power(k):
    k.box(0, 0, -.05, 60, 44, .1, 'gravel', 0)
    for i in range(3): transformer(k, 14 - i * 9.5, -8, 1.25); k.box(14 - i * 9.5, -4.8, 0, 7, .3, 4.6, 'conc', .04)
    for j, y in enumerate((3.5, 13)):
        for i in range(4):
            x = -20 + i * 12
            for s in (L, R): lattice(k, x, y + s * 3.6, 9.5, 1.0, False)
            k.box(x, y, 9.5, .5, 8.6, .5, 'steel', .02)
            for q in (-2.4, 0, 2.4):
                k.lathe([v for t in range(8) for v in ((t * .2, .05), (t * .2 + .08, .15))], (x, y + q, 9.4), (0, 0, -1), 'brown', 10)
                if i < 3: k.rods([(x + 12 * t / 6, y + q, 7.8 - 1.1 * math.sin(math.pi * t / 6)) for t in range(7)], .022, 'dark', 4)
        for i in range(9): x = -22 + i * 5; k.cyl((x, y - 4.4, 0), (x, y - 4.4, 2.0), .09, mat='steel'); k.lathe([v for t in range(7) for v in ((t * .2, .07), (t * .2 + .08, .17))], (x, y - 4.4, 2.0), (0, 0, 1), 'brown', 10)
    shed(k, -20, -14, 12, 7, 4.5, 'flat', 'brick', win=1); pylon(k, 21, -26, 25, 5, 90); pylon(k, -46, 34, 28, 5.5, 90)
    for i, (x, y) in enumerate(((-104, -34), (-122, 22))):
        n = 20; P = [(26 * t / n * 1.6, 13.5 * math.sqrt(1 + ((26 * t / n - 19) / 14.5) ** 2) * .62 + 2.6) for t in range(n + 1)]; k.lathe(P + [(P[-1][0], P[-1][1] - .8), (P[-1][0] - 5, P[-1][1] - 1)], (x, y, 0), (0, 0, 1), 'conc', 48)
    fence(k, -28, 26, -20, 19)


def factory(k):
    k.box(0, 0, -.05, 84, 60, .1, 'asph', 0); shed(k, -4, 8, 32, 17, 8.5, 'saw', 'brick', win=1, doors=3); shed(k, 4, -12, 26, 12, 7, 'gable', 'conc', win=2, doors=2); shed(k, 27, 14, 13, 13, 11.5, 'flat', 'brick', win=3, doors=1)
    for x, y, h, r in ((-24, -4, 38, 1.7), (-28.5, 4, 31, 1.4)): k.lathe([(0, r), (h, r * .62), (h, r * .50), (h - 2, r * .48)], (x, y, 0), (0, 0, 1), 'brick', 28); [k.lathe([(h * q - .5, r * (1 - .38 * q) + .05), (h * q + .5, r * (1 - .38 * q) + .05)], (x, y, 0), (0, 0, 1), 'white', 28, False) for q in (.80, .90)]
    for i in range(3): k.lathe([(0, 2.4), (7, 2.4), (7.8, 1.6), (8, .01)], (-20 + i * 5.6, -19.5, 0), (0, 0, 1), 'grey', 32); k.rail(-22 + i * 5.6, -18.2 + i * 5.6, -19.5, 8, .9, 4)
    for z, y in ((6.2, -4.2), (6.8, -3.6), (5.6, -4.8)): k.cyl((-22, y, z), (24, y, z), .28, mat='grey', seg=12)
    for i in range(6): x = -20 + i * 8.5; k.box(x, -4.2, 0, .3, 1.8, 5.5, 'steel', .02)
    truck(k, 28, -8, 8, lorry); truck(k, 34, -20, 200, lorry); [k.crate(20 + (i % 4) * 1.7, -20 + (i // 4) * 1.6, 0, 1.5, 1.3, 1.2, 'wood') for i in range(8)]


def lorry(k):
    G.frame(k, -4.2, 2.9, 1.05); G.axles(k, (2.2, -1.9, -3.2), .58, .40, 1.02); G.cab_over(k, 3.4, 1.9, 2.4, 1.1, 2.85, .16, .52, True, False); G.bumper(k, 3.4, 2.4, .60); k.box(-1.55, 0, 1.15, 5.6, 2.45, .75, 'paint', .02); n = 10; V = []
    for x in (-4.35, 1.25): V.append([(x, -1.22, 1.9)] + [(x, -1.22 * math.cos(math.pi * i / n), 2.55 + .55 * math.sin(math.pi * i / n)) for i in range(n + 1)] + [(x, 1.22, 1.9)])
    k.loft(V, 'canvas', .02, False)


def depot(k):
    k.box(8, 0, -.05, 60, 46, .1, 'gravel', 0)
    for i in range(3):
        y = -15 + i * 15; berm(k, -10, y, 26, 13, 5.2); k.box(2.5, y, 0, 1.0, 9.5, 5.2, 'conc', .08); k.box(3.06, y, .1, .12, 4.4, 3.8, 'solid', .02); [k.prism([(2.9, 0), (9.0, 0), (2.9, 4.6)], y + s * 4.6 - .25, y + s * 4.6 + .25, 'conc', .04) for s in (L, R)]; [k.lathe([(0, .3), (1.2, .3), (1.5, .5), (1.6, .01)], (-14 + q * 7, y, 5.0), (0, 0, 1), 'steel', 14) for q in (0, 1)]
    cols = ['paint', 'solid', 'grey', 'canvas']
    for i in range(9): cont(k, 17 + (i % 3) * 7, -16 + (i // 3) * 2.8, 2.6 if i in (1, 4) and False else 0, cols[i % 4])
    for i in range(4): cont(k, 17 + (i % 2) * 7, -16 + (i // 2) * 2.8, 2.6, cols[(i + 1) % 4])
    truck(k, 14, 2.5, 186, lorry); truck(k, 24, 12, 200, lorry); [k.crate(10.4 + (i % 5) * 1.5, 16.5 + (i // 5) * 1.3, (i // 10) * .75, 1.4, 1.0, .7, 'wood') for i in range(10)]; fence(k, -26, 38, -23, 23, step=4)


def cont(k, x, y, z, mat, ln=6.0):
    k.box(x, y, z, ln, 2.44, 2.55, mat, .03)
    for s in (L, R):
        for i in range(16): k.box(x - ln / 2 + ln * (i + .5) / 16, y + s * 1.235, z + .15, .14, .05, 2.25, mat, 0)
    for q in (-.6, .6): k.cyl((x + ln / 2 + .03, y + q, z + .2), (x + ln / 2 + .03, y + q, z + 2.4), .025, mat='steel', seg=6)


def rails(k, y, x0=-60, x1=60):
    k.box((x0 + x1) / 2, y, -.05, x1 - x0, 4.0, .28, 'gravel', .1)
    for i in range(int((x1 - x0) / .75)): k.box(x0 + i * .75, y, .2, .24, 2.6, .14, 'wood', 0)
    for s in (L, R): k.box((x0 + x1) / 2, y + s * .76, .34, x1 - x0, .07, .16, 'chrome', 0)


def bogie(k, x, y):
    for a in (-.9, .9):
        for s in (L, R): k.lathe([(-.05, .46), (.02, .46), (.02, .42), (.06, .3), (.06, .001)], (x + a, y + s * .76, .95), (0, s, 0), 'steel', 20, False)
        k.cyl((x + a, y - .76, .95), (x + a, y + .76, .95), .08, mat='dark')
    for s in (L, R): k.box(x, y + s * .95, .80, 2.6, .14, .34, 'dark', .02)


def wagon(k, x, y, kind, mat):
    bogie(k, x - 4.4, y); bogie(k, x + 4.4, y); k.box(x, y, 1.35, 13.2, 2.7, .25, 'dark', .02); [k.cyl((x + s * 6.6, y + q, 1.5), (x + s * 7.05, y + q, 1.5), .16, mat='steel', seg=12) for s in (L, R) for q in (-.85, .85)]
    if kind == 'tank': k.lathe([(0, .01), (.05, .9), (.4, 1.42), (12.2, 1.42), (12.55, .9), (12.6, .01)], (x - 6.3, y, 3.05), (1, 0, 0), mat, 32); k.lathe([(0, .5), (.45, .5), (.5, .01)], (x, y, 4.4), (0, 0, 1), mat, 18); k.rail(x - 2, x + 2, y + .5, 4.4, .8, 4)
    elif kind == 'box': k.box(x, y, 1.6, 13.0, 2.75, 2.85, mat, .06); k.loft([[(a, y - 1.42, 4.45), (a, y + 1.42, 4.45), (a, y, 4.95)] for a in (x - 6.55, x + 6.55)], 'roof', .02, False); [k.box(x, y + s * 1.40, 1.75, 3.0, .08, 2.5, 'steel', .02) for s in (L, R)]; [k.box(x - 6.2 + i * 1.03, y + s * 1.39, 1.65, .08, .05, 2.75, mat, 0) for i in range(13) for s in (L, R)]
    elif kind == 'flat':
        with k.at(x, y, 1.6): G.buk2(k)
    else: k.box(x, y, 1.6, 13.0, 2.8, .12, mat, .02); [k.box(x, y + s * 1.38, 1.6, 13.0, .07, 1.9, mat, .02) for s in (L, R)]; [k.box(x + s * 6.47, y, 1.6, .07, 2.8, 1.9, mat, .02) for s in (L, R)]; k.box(x, y, 1.7, 12.6, 2.5, 1.5, 'gravel', .4, (.96, .5, 0)); [k.box(x - 6.2 + i * 1.03, y + s * 1.43, 1.6, .1, .06, 1.95, mat, 0) for i in range(13) for s in (L, R)]


def loco(k, x, y):
    for a in (-6, 6): bogie(k, x + a, y); bogie(k, x + a * .62, y)
    k.sym([(x - 8.6, 1.35), (x + 8.4, 1.35), (x + 8.9, 1.9), (x + 8.75, 3.0), (x + 7.9, 4.5), (x + 7.5, 4.7), (x - 8.4, 4.7), (x - 8.6, 4.4)], 2.9, 'solid', .08) if y == 0 else None
    with k.at(0, y, 0):
        if y: k.sym([(x - 8.6, 1.35), (x + 8.4, 1.35), (x + 8.9, 1.9), (x + 8.75, 3.0), (x + 7.9, 4.5), (x + 7.5, 4.7), (x - 8.4, 4.7), (x - 8.6, 4.4)], 2.9, 'solid', .08)
        G.front_window(k, (x + 8.72, 3.08), (x + 8.0, 4.35), -1.2, -.06); G.front_window(k, (x + 8.72, 3.08), (x + 8.0, 4.35), .06, 1.2); k.lamp(x + 8.15, 0, 4.72, .2); [k.lamp(x + 8.9, s * 1.05, 2.1, .14) for s in (L, R)]; [k.louver(x - 5 + i * 2.6, s * 1.452, 2.2, 2.0, 1.4, 9) for i in range(4) for s in (L, R)]; [k.box(x + 5.8, s * 1.452, 2.9, 1.0, .03, .9, 'glass', .02) for s in (L, R)]; k.box(x + 8.86, 0, 1.55, .1, 2.8, .5, 'red', .03); [k.box(x - 5 + i * 3.2, 0, 4.7, 1.6, 1.8, .3, 'paint2', .04) for i in range(4)]


def hub(k):
    for y in (0, 5.2, 10.4): rails(k, y)
    loco(k, 13, 0); [wagon(k, -4.6 - i * 14.6, 0, t, m) for i, (t, m) in enumerate((('flat', 'dark'), ('box', 'brick'), ('tank', 'grey'), ('box', 'paint')))]; [wagon(k, 16 - i * 14.6, 5.2, t, m) for i, (t, m) in enumerate((('tank', 'grey'), ('tank', 'solid'), ('open', 'brick'), ('open', 'paint')))]; [wagon(k, 6 - i * 14.6, 10.4, t, m) for i, (t, m) in enumerate((('box', 'solid'), ('box', 'brick'), ('box', 'grey')))]
    shed(k, -14, 24, 30, 10, 6.5, 'gable', 'brick', win=1); k.box(-14, 17.5, 0, 34, 3.6, 1.1, 'conc', .04)
    for s in (0, 1): [k.box(9 + s * 0, a, 0, .7, .7, 12, 'steel', .03) for a in (-4.6, 14.6)]; 
    k.box(9, 5, 12, 1.4, 21, 1.3, 'steel', .05); k.box(9, 3, 11, 2.0, 2.2, 1.0, 'solid', .05); k.cyl((9, 3, 5.6), (9, 3, 11), .04, mat='dark'); [lattice(k, x, -4.6, 11, 1.1, False) for x in (-22, 27)]; [k.box(x, -4.6, 11, 1.4, 2.6, .5, 'lamplit', .02) for x in (-22, 27)]
    for i in range(4): cont(k, 24 + (i % 2) * 7, 18 + (i // 2) * 3.0, 0, ('paint', 'brick', 'grey', 'solid')[i])


def tel(k):
    """Двухракетная самоходная пусковая установка."""
    G.frame(k, -5.4, 5.6, 1.18); G.axles(k, (4.4, 2.4, -1.6, -3.6), .70, .50, 1.2); G.cab_over(k, 6.4, 3.1, 2.9, 1.3, 3.0, .45, .45, True, True); G.bumper(k, 6.4, 2.9, .72, .34); k.sym([(-5.8, 1.35), (3.1, 1.35), (3.1, 2.9), (2.7, 3.2), (-5.5, 3.2), (-5.8, 2.9)], 2.95, 'paint', .05)
    for s in (L, R): [k.louver(-3.8 + i * 2.1, s * 1.48, 1.7, 1.2, .7, 6) for i in range(3)]; k.jack(-5.6, s * 1.2, 1.35)
    k.box(-1.5, .85, 3.2, 8.2, 1.1, .12, 'paint2', .02); k.box(-5.5, -.72, 1.3, .8, 1.2, .5, 'steel', .03)
    with k.at(-5.4, -.70, 1.75, ay=-90):
        with k.at(3.6, 0, 0): air.ball(k, 7.2, .46)
    k.box(-4.9, -.72, 3.2, .35, 1.0, 2.6, 'paint', .03); k.mark('muzzle', (-5.4, -.7, 1.6))


def missile(k):
    k.box(0, 0, -.05, 56, 40, .1, 'conc', .02); truck(k, 6, -5, 18, tel); truck(k, -11, 7, 14, tel); arch(k, -19, 20, 13, 7.5, 18, 'turf'); arch(k, -2, 21, 13, 7.5, 18, 'turf'); berm(k, 16, 17, 18, 6, 4.2, az=8); berm(k, -26, -6, 7, 22, 4.2); truck(k, 17, 8, 196, kung)
    for x, y in ((25, 24), (-24, -16)): lattice(k, x, y, 12, 1.2, False); k.box(x, y, 12, .5, 2.6, .6, 'lamplit', .02)
    fence(k, -30, 28, -20, 31, step=4)


def uav(k):
    k.box(0, 0, -.05, 50, 36, .1, 'conc', .02); arch(k, -12, 13, 16, 7.0, 14, 'canvas'); arch(k, 6, 13.5, 13, 6.2, 12, 'canvas')
    for i in range(3):
        with k.at(10 - i * 7.5, -5 - i * .8, 0, az=-24):
            for s in (L, R): k.box(0, s * .35, .9, 5.6, .10, .14, 'steel', .01)
            [k.rods([(q, -.8, 0), (q, 0, 1.0), (q, .8, 0)], .05, 'steel') for q in (-2.3, 2.0)]
            with k.at(-.3, 0, 1.55, ay=-10): air.delta(k) if i % 2 == 0 else air.lyuty(k)
    for i in range(3):
        with k.at(-15 + i * 4.8, 4.0, .92, az=-80): air.delta(k)
        k.box(-15 + i * 4.8, 4.0, 0, 1.4, 1.2, .78, 'steel', .02)
    truck(k, 15, 5, 205, lorry); truck(k, 19.5, -8, 170, kung); G.mast(k, -21, -8, 0, 11, .14, 4); k.dish(-21, -8, 10.4, .8, (1, -.3, .2), 'white'); k.dish(-20.6, -8, 8.6, .6, (.6, .8, .2), 'white'); [k.crate(1 + (i % 3) * 2.8, 3.2 + (i // 3) * 1.5, 0, 2.6, 1.2, .8, 'wood') for i in range(6)]


def covert(k):
    """Скрытая площадка: грузовик под сетью и дрон на рельсе."""
    truck(k, -2.6, 2.6, 18, lorry); tent(k, -3.4, 2.4, 10.5, 6.4, 18)
    with k.at(4.6, -2.6, 0, az=8):
        for s in (L, R): k.box(0, s * .35, .9, 5.6, .10, .14, 'steel', .01)
        [k.rods([(q, -.8, 0), (q, 0, 1.0), (q, .8, 0)], .05, 'steel') for q in (-2.3, 2.0)]
        with k.at(-.3, 0, 1.55, ay=-10): air.delta(k)
    with k.at(-2.6, -4.6, .92, az=30): air.delta(k)
    k.box(-2.6, -4.6, 0, 1.4, 1.2, .78, 'steel', .02); [k.crate(-7.2 + i * 1.7, -3.0 - (i % 2) * 1.2, 0, 1.5, .9, .7, 'wood') for i in range(3)]


#: ключ: (модель, раскраска, съёмка). flat — радиус ровной площадки.
MODELS = {
    'hq': (hq, 'ua', dict(az=30, el=12, flat=34)), 'airfield': (airfield, 'grey', dict(az=-52, el=11, flat=70, fill=.86, focus=(-30, 40, -8, 40))), 'radar': (radar, 'solidua', dict(az=34, el=9, flat=26)), 'power': (power, 'solidua', dict(az=38, el=8, flat=60, focus=(-28, 30, -22, 24), fill=.98, up=.16)), 'factory': (factory, 'solidua', dict(az=36, el=12, flat=60)),
    'covert': (covert, 'solidua', dict(az=34, el=9, flat=16)), 'depot': (depot, 'solidua', dict(az=30, el=14, flat=40)), 'hub': (hub, 'solidua', dict(az=28, el=10, flat=60, focus=(-24, 26, -4, 20))), 'missile': (missile, 'solidru', dict(az=-34, el=9, flat=40, focus=(-18, 20, -12, 14))), 'uav': (uav, 'solidua', dict(az=-40, el=13, flat=34, focus=(-18, 18, -10, 14))),
}
