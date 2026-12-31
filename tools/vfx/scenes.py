"""Сцены для покадровых текстур. Запуск: python scenes.py <сцена> <сетка> <папка>.

Все величины заданы для сетки 96 и пересчитываются на любую другую, поэтому черновик и чистовик похожи.
Результат — npz с кадрами (n, H, W, 4): непрозрачность, свет солнца, жар, отсвет огня.
"""
import os
import sys
import time
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gas import Gas, noise, view


class Scene:
    def __init__(s, N, dim=(1, 1, 1.05), seed=1, **k):
        s.q = q = N / 96; s.n = tuple(int(round(N * d / 4) * 4) for d in dim); s.c = s.n[0] / 2, s.n[1] / 2
        for a in ('buoy', 'conf', 'weight'): k[a] = k.get(a, dict(buoy=.05, conf=.16, weight=.004)[a]) * q
        k['wind'] = tuple(w * q for w in k.get('wind', (0, 0)))
        s.g = Gas(*s.n, **k); s.R = np.random.default_rng(seed)
        s.x, s.y, s.z = np.meshgrid(*[np.arange(v, dtype='f4') / q for v in s.n], indexing='ij')
        s.a = noise(s.n, 11 * q, seed + 3); s.b = noise(s.n, 5 * q, seed + 9); s.c = (s.c[0] / q, s.c[1] / q)

    def blob(s, p, r, fuel=0, heat=0, smoke=0, vel=(0, 0, 0), rough=1.0, add=False):
        g, q = s.g, s.q
        d = np.sqrt((s.x - p[0]) ** 2 + (s.y - p[1]) ** 2 + (s.z - p[2]) ** 2) + (s.a * .35 + s.b * .22) * r * rough
        m = np.clip((r - d) / 1.5, 0, 1); k = np.clip(1 + s.b * .7, .15, 2.4)
        if fuel: g.f[:] = np.maximum(g.f, m * fuel * k)
        if heat: g.T[:] = np.maximum(g.T, m * heat)
        if smoke: g.d[:] = np.maximum(g.d, m * smoke * k)
        g.u[:-1] += m * vel[0] * q; g.v[:, :-1] += m * vel[1] * q; g.w[:, :, :-1] += m * vel[2] * q

    def jets(s, n, v, r, el, at, **k):
        for i in range(n):
            a = i * 2.39996 + s.R.random() * .7; e = s.R.uniform(*el); d = np.array([np.cos(a) * np.cos(e), np.sin(a) * np.cos(e), np.sin(e)])
            s.blob(np.array(at) + d * r[1] * 2, s.R.uniform(*r), vel=d * v * s.R.uniform(.55, 1.25), **k)

    def look(s, W, H, at, span, **k):
        """span — сколько единиц помещается по ширине кадра."""
        q = s.q; k['ext'] = k.get('ext', .3) / q; k['em'] = k.get('em', .15) / q
        return view(s.g, W, H, [v * q for v in at], span * q / W, step=.75, **k)


def boom(N, W):
    """Попадание с огненным шаром: горючее выбрасывается вверх, темнеет и поднимается грибом."""
    s = Scene(N, (1, 1, 1.12), 4, buoy=.085, conf=.20, cool=.026, burn=.050, heat=1.6, soot=3.2, expand=1.35); c = s.c
    s.blob((*c, 2), 7, fuel=2.5, heat=1.8, vel=(0, 0, 2.0)); s.jets(18, 4.2, (1.8, 3.2), (.12, 1.25), (*c, 1.5), fuel=2.2, heat=1.7)
    fr = []
    for i in range(128):
        s.g.stir(.65 * s.q, 7 * s.q, 2); s.g.step()
        if i % 2 == 1: fr.append(s.look(W, W, (c[0], c[1] + 11, 29), 96, el=46, ext=.50, em=.17, t0=.16, glow=.5))
    return fr


def dirt(N, W):
    """Попадание в грунт: короткая вспышка, веер земли, пыль оседает."""
    s = Scene(N, (1, 1, 1), 12, buoy=.02, conf=.18, cool=.09, burn=.16, heat=1.5, soot=1.0, expand=.8, weight=.016, diss=.005); c = s.c; g = s.g; q = s.q
    X, Y = s.x - c[0], s.y - c[1]; r = np.sqrt(X * X + Y * Y) + 1e-3; lob = np.clip(1 + .55 * np.cos(np.arctan2(Y, X) * 7 + s.a * 1.4) + s.b * .8, .05, 2.6); fr = []
    s.blob((*c, 1), 5, fuel=1.6, heat=2, rough=.5)
    for i in range(96):
        p = max(0, 1 - i / 9)
        if p:
            m = np.clip((7.5 - r) / 1.5, 0, 1) * np.clip(5 - s.z, 0, 1) * lob; g.d[:] = np.maximum(g.d, m * 1.7)
            f = m * p * 1.5 * q; g.u[:-1] += f * X / 7.5 * 1.15; g.v[:, :-1] += f * Y / 7.5 * 1.15; g.w[:, :, :-1] += f * np.clip(1.25 - r / 9, .3, 1.2)
        g.stir(.34 * q, 6 * q, 5); g.step()
        if i % 2 == 1: fr.append(s.look(W, W, (c[0], c[1] + 9, 24), 92, el=46, ext=.55, em=.16, t0=.2, glow=.5))
    return fr


def air(N, W):
    """Подрыв боевой части в воздухе: вспышка, лучи осколков, тёмный клуб."""
    s = Scene(N, (1, 1, 1), 21, ground=False, buoy=.010, conf=.22, cool=.045, burn=.10, heat=1.7, soot=2.2, expand=1.5, weight=0); c = (*s.c, s.c[0]); g = s.g; q = s.q
    X, Y, Z = s.x - c[0], s.y - c[1], s.z - c[2]; r = np.sqrt(X * X + Y * Y + Z * Z) + 1e-3; ang = np.zeros_like(r)
    for i in range(54):                                     # острые лучи равномерно по сфере
        t = np.arccos(1 - 2 * (i + .5) / 54); a = i * 2.39996; k = (X * np.sin(t) * np.cos(a) + Y * np.sin(t) * np.sin(a) + Z * np.cos(t)) / r
        ang = np.maximum(ang, np.clip((k - .965) / .03, 0, 1) * s.R.uniform(.35, 1.3))
    m = np.clip((5 + ang * 6 - r) / 1.2, 0, 1); g.f[:] = m * 2.1 * np.clip(1 + s.b * .5, .3, 2); g.T[:] = m * 1.9; v = m * (.8 + ang * 7) * q / r
    g.u[:-1] += v * X; g.v[:, :-1] += v * Y; g.w[:, :, :-1] += v * Z; fr = []
    for i in range(96):
        s.g.stir(.50 * s.q, 6 * s.q, 3); s.g.step()
        if i % 2 == 1: fr.append(s.look(W, W, c, 92, el=52, ext=.42, em=.18, t0=.16, glow=.5))
    return fr


def fire(N, W):
    """Пожар на объекте, замкнутый цикл."""
    s = Scene(N, (1, 1, 1.35), 31, buoy=.10, conf=.22, cool=.050, burn=.045, heat=1.1, soot=.55, expand=.5, diss=.006, damp=.004); c = s.c; g = s.g; q = s.q
    r = np.sqrt((s.x - c[0]) ** 2 * .75 + (s.y - c[1]) ** 2 * 1.5); base = np.clip((15 + s.a * 5 - r) / 4, 0, 1) * np.clip(3.2 - s.z, 0, 1); fr = []
    big = noise((s.n[0], s.n[1], 256), 9 * q, 77, 3)
    for i in range(64 + 2 * (64 + 16)):
        m = base * np.clip(.35 + big[:, :, (i // 1) % 256][:, :, None] * .9, 0, 1.6)
        g.f[:] = np.maximum(g.f, m * .62); g.T[:] = np.maximum(g.T, m * .8); g.w[:, :, 1:-1] += (m[:, :, 1:] * .12 * q)
        g.stir(.34 * q, 6 * q, 8); g.step()
        if i >= 64 and i % 2 == 1: fr.append(s.look(W, int(W * 1.25), (c[0], c[1] + 5, 24), 58, el=34, ext=.20, em=.16, t0=.14, glow=.5))
    return loop(fr, 16)


def pad(N, W):
    """Облако пуска: газы бьют в грунт и расходятся валом."""
    s = Scene(N, (1.25, 1.25, .7), 51, buoy=.030, conf=.18, cool=.08, burn=.10, heat=1.2, soot=.6, expand=.4, weight=0, diss=.004); c = s.c; g = s.g; q = s.q
    X, Y = s.x - c[0], s.y - c[1]; r = np.sqrt(X * X + Y * Y) + 1e-3; th = np.arctan2(Y, X); fr = []
    lob = np.clip(1 + .16 * np.cos(th * 2 + .5) + .14 * np.cos(th * 5 + 1.) + .10 * np.cos(th * 9) + s.b * .35, .1, 2)
    for i in range(96):
        p = max(0, 1 - i / 40)
        if p > 0:
            m = np.clip((10 - r + s.a * .6) / 3, 0, 1) * np.clip(6 - s.z, 0, 1); k = p ** .6
            g.d[:] = np.maximum(g.d, m * 1.5 * k * lob); g.T[:] = np.maximum(g.T, m * np.clip((5 - r) / 3, 0, 1) * 1.6 * p ** 2 + m * .25 * p); f = m * k * .95 * q * lob
            g.u[:-1] += f * X / r; g.v[:, :-1] += f * Y / r; g.w[:, :, :-1] += m * .22 * k * q
        g.stir(.50 * q, 7 * q, 4); g.step()
        if i % 2 == 1: fr.append(s.look(W, int(W * .75), (c[0], c[1] + 6, 12), 118, el=46, ext=.30, em=.12, t0=.25, glow=.5))
    return fr


def puff(N, W):
    """Шестнадцать отдельных клубов для следов и мелкого дыма."""
    fr = []
    for k in range(16):
        s = Scene(N, (1, 1, 1), 60 + k, ground=False, buoy=.03, conf=.2, cool=.03, soot=1, expand=0, weight=0); c = (*s.c, s.c[0])
        s.blob(c, 15, smoke=1.3, heat=.6, rough=1.5); s.jets(7, 2.2, (4, 8), (-1.2, 1.2), c, smoke=1.2, heat=.6)
        for i in range(26): s.g.stir(.55 * s.q, 8 * s.q, k); s.g.step()
        s.g.T[:] = 0; fr.append(s.look(W, W, (c[0], c[1], c[2] + 2), 74, el=52, ext=.17))
    return fr


def loop(fr, k):
    """Замыкает цикл: последние k кадров перетекают в первые."""
    n = len(fr) - k
    return [fr[i] * (i / k) + fr[n + i] * (1 - i / k) if i < k else fr[i] for i in range(n)]


SIZE = dict(boom=192, dirt=160, air=160, fire=128, pad=192, puff=128)
if __name__ == '__main__':
    k, N, out = sys.argv[1], int(sys.argv[2]), sys.argv[3]; t = time.time(); W = int(sys.argv[4]) if len(sys.argv) > 4 else SIZE[k]
    fr = np.stack(globals()[k](N, W)); np.savez_compressed(f'{out}/{k}.npz', fr=fr.astype('f2'))
    print(k, fr.shape, f'{time.time() - t:.0f} с', 'A', fr[..., 0].max().round(2), 'L', fr[..., 1].max().round(2), 'E', fr[..., 2].max().round(1), 'G', fr[..., 3].max().round(1), flush=True)
