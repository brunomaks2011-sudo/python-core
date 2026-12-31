"""Зенитные ракеты для окна наблюдения: сопло в нуле, нос по +X, размеры в метрах."""
import math
from kit import plain


def fins(k, x, ch, r, span, tip=.5, sweep=.35, roll=45, n=4, t=.018, mat='fin'):
    """Крест плоскостей: x — задняя кромка у корпуса, ch — корневая хорда, span — полуразмах от оси, tip — доля концевой хорды, sweep — сдвиг концевой хорды вперёд от задней кромки."""
    for i in range(n):
        with k.at(ax=roll + 360 / n * i):
            a, b = x, x + ch; c, d = x + ch * sweep * (1 - tip) * 0, x + ch * tip; m = t * .35
            k.add([(a, -t, r * .92), (b, -m, r * .92), (d, -m * .6, span), (c, -m * .6, span), (a, t, r * .92), (b, m, r * .92), (d, m * .6, span), (c, m * .6, span)], [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)], mat, .002)


def ogive(L0, L1, r, n=12, p=1.75): return [(L0 + (L1 - L0) * i / n, r * math.sqrt(max(0, 1 - (i / n) ** p))) for i in range(1, n + 1)]


def body(k, prof, mat='body'): k.lathe(prof, (0, 0, 0), (1, 0, 0), mat, 40)


def tail(k, r, d=.05): k.lathe([(0, r * .86), (-d, r * .74), (-d, r * .66), (d, r * .42), (d * 2, .001)], (0, 0, 0), (1, 0, 0), 'dark', 28)


def band(k, x, w, r, mat='dark'): k.lathe([(x, r * .9), (x, r * 1.012), (x + w, r * 1.012), (x + w, r * .9)], (0, 0, 0), (1, 0, 0), mat, 40)


def pac3(k):
    r = .145; tail(k, r); body(k, [(0, r * .86), (.05, r), (3.55, r)]); body(k, [(3.55, r), (4.35, r)], 'fin'); body(k, [(4.35, r)] + ogive(4.35, 5.2, r), 'nose')
    band(k, .55, .05, r); band(k, 3.52, .04, r); band(k, 4.33, .03, r); fins(k, .06, .34, r, .42, .62); fins(k, 1.75, 1.05, r, .235, .72, t=.012)


def aster(k):
    R, r = .27, .095; tail(k, R); body(k, [(0, R * .86), (.06, R), (1.75, R), (2.1, r * 1.1), (2.12, r)]); fins(k, .10, .55, R, .62, .45)
    body(k, [(2.1, r), (4.35, r)], 'light'); body(k, [(4.35, r)] + ogive(4.35, 4.9, r), 'nose'); band(k, 1.60, .06, R); band(k, .72, .05, R); fins(k, 2.25, .30, r, .33, .5); fins(k, 2.75, 1.15, r, .26, .8, t=.010); band(k, 4.0, .04, r)


def v48(k):
    r = .257; tail(k, r, .08); body(k, [(0, r * .84), (.10, r), (5.55, r)]); body(k, [(5.55, r)] + ogive(5.55, 7.5, r, 14, 1.65), 'nose')
    for x in (1.15, 2.9, 4.4): band(k, x, .035, r, 'fin')
    band(k, 5.50, .07, r); band(k, .62, .05, r); fins(k, .12, .50, r, .58, .55)


def v82(k):
    R = .46; tail(k, R, .10); body(k, [(0, R * .84), (.12, R), (2.55, R), (2.75, R * .93), (4.6, R * .74)]); body(k, [(4.6, R * .74), (6.2, R * .42), (7.4, R * .16), (7.9, .012)], 'nose')
    band(k, 2.52, .07, R); band(k, 4.56, .05, R * .752); band(k, 1.1, .04, R, 'fin'); fins(k, .14, .62, R, .92, .5); fins(k, 2.95, .42, R * .9, .66, .5)


def buk(k):
    r = .20; tail(k, r, .06); body(k, [(0, r * .84), (.08, r), (4.05, r)]); body(k, [(4.05, r)] + ogive(4.05, 5.55, r, 14, 1.7), 'nose')
    band(k, 4.0, .06, r); band(k, 1.3, .035, r, 'fin'); band(k, 2.95, .035, r, 'fin'); fins(k, .10, .46, r, .43, .55); fins(k, 1.05, 2.05, r, .43, .16, t=.014)


def amraam(k):
    r = .09; tail(k, r, .035); body(k, [(0, r * .84), (.04, r), (2.95, r)], 'light'); body(k, [(2.95, r)] + ogive(2.95, 3.66, r), 'nose'); band(k, 2.93, .03, r); band(k, .52, .03, r, 'yellow'); band(k, 2.0, .03, r, 'yellow'); fins(k, .06, .28, r, .32, .5); fins(k, 1.45, .36, r, .27, .08)


def iris(k):
    r = .085; tail(k, r, .035); body(k, [(0, r * .84), (.04, r), (2.75, r)], 'light'); body(k, [(2.75, r)] + ogive(2.75, 3.25, r * 1.0, 10, 2.1), 'nose'); band(k, 2.72, .03, r); band(k, 1.0, .03, r, 'yellow'); fins(k, .05, .24, r, .28, .6); fins(k, .85, 1.35, r, .175, .85, t=.009)


def osa(k):
    r = .105; tail(k, r, .04); body(k, [(0, r * .84), (.05, r), (2.55, r)]); body(k, [(2.55, r)] + ogive(2.55, 3.16, r), 'nose'); band(k, 2.5, .04, r); band(k, 1.6, .03, r, 'fin'); fins(k, .06, .52, r, .325, .45); fins(k, 2.52, .17, r * .97, .23, .4)


def tor(k):
    r = .117; tail(k, r, .04); body(k, [(0, r * .84), (.05, r), (2.25, r)]); body(k, [(2.25, r)] + ogive(2.25, 2.9, r, 12, 1.9), 'nose'); band(k, 2.2, .04, r); band(k, .9, .03, r, 'fin'); fins(k, .06, .38, r, .33, .6); fins(k, 2.18, .20, r, .27, .5)


def pants(k):
    R, r = .085, .045; tail(k, R, .03); body(k, [(0, R * .84), (.04, R), (1.62, R), (1.78, r)]); body(k, [(1.7, r), (2.75, r)], 'light'); body(k, [(2.75, r)] + ogive(2.75, 3.2, r), 'nose'); band(k, 1.55, .04, R); fins(k, .05, .22, R, .20, .6); fins(k, 1.86, .15, r, .15, .5); fins(k, 2.60, .11, r, .125, .4)


def strela(k):
    r = .06; tail(k, r, .025); body(k, [(0, r * .84), (.03, r), (1.92, r)]); body(k, [(1.92, r)] + ogive(1.92, 2.19, r, 10, 2.2), 'dark'); band(k, 1.90, .02, r); band(k, 1.25, .02, r, 'fin'); fins(k, .05, .34, r, .18, .5); fins(k, 1.72, .14, r, .16, .1)


def vt1(k):
    r = .082; tail(k, r, .03); body(k, [(0, r * .84), (.04, r), (1.85, r)], 'light'); body(k, [(1.85, r)] + ogive(1.85, 2.34, r), 'nose'); band(k, 1.82, .03, r); fins(k, .05, .18, r, .22, .6); fins(k, .62, .72, r, .19, .3, t=.010)


def v96(k):
    r = .12; tail(k, r, .045); body(k, [(0, r * .84), (.05, r), (4.55, r)]); body(k, [(4.55, r)] + ogive(4.55, 5.65, r, 14, 1.7), 'nose'); band(k, 4.5, .05, r); band(k, 1.7, .03, r, 'fin'); band(k, 3.2, .03, r, 'fin'); fins(k, .06, .42, r, .36, .55); fins(k, 3.95, .26, r, .30, .45)


#: порядок строк листа задаёт ROCKETS в pack.py
MODELS = dict(pac3=pac3, aster=aster, v48=v48, v82=v82, buk=buk, amraam=amraam, iris=iris, osa=osa, tor=tor, pants=pants, strela=strela, vt1=vt1, v96=v96)


def materials(): return {'body': plain('body', '#aab0a0', .42, var=.12), 'light': plain('light', '#c9ccc4', .38, var=.10), 'nose': plain('nose', '#7d8376', .5, var=.10), 'fin': plain('fin', '#868d7d', .45, var=.12), 'dark': plain('dark', '#23251f', .6), 'yellow': plain('yellow', '#c79a2c', .5)}
