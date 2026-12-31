"""Старт ракеты в объёме: python launch.py <vert|slant|hot> <шаг сетки, м> <кадров> <размер кадра> <выходной .npz> [потоки]

vert  — миномётный старт: выброс из контейнера, зависание, включение двигателя, струя бьёт в землю.
hot   — вертикальный старт с работающим двигателем: газы сначала бьют из контейнера вверх, затем струя уходит вниз.
slant — старт с наклонной направляющей: струя уходит назад под пусковую, ракета тянет за собой след.
"""
import math
import sys
import time
import numpy as np
import numba as nb
from gas3 import Gas3, shade, look

FPS = 12.5
SL = math.radians(38)
CASE = {'vert': dict(box=((-18, 18), (-15, 15), (0, 33)), d=(0, 0, 1), o=(0, 0, 8.6), mid=(0, 0, 14.0), span=32), 'hot': dict(box=((-18, 18), (-15, 15), (0, 33)), d=(0, 0, 1), o=(0, 0, 8.6), mid=(0, 0, 14.0), span=32), 'slant': dict(box=((-19, 22), (-13, 13), (0, 26)), d=(math.cos(SL), 0, math.sin(SL)), o=(0, 0, 3.2), mid=(0, 0, 12), span=34)}


def path(kind, t):
    """Сопло: метры от среза вдоль направления и тяга."""
    if kind == 'vert': return (20.5 * t - 9.2 * t * t, 0.) if t < .95 else (11.17 + 3.0 * (t - .95) + 22 * (t - .95) ** 2, 1.)
    if kind == 'hot': return -6.2 + 46 * t * t, 1.
    return 5 * t + 55 * t * t - 5.2, 1.


def jet(g, p, d, L, r0, r1, sp, amt, dt, R, wob):
    """Струя: конус от сопла p против направления d длиной L; задаёт скорость, тепло, дым и расширение газа."""
    X, Y, Z = g.grid(); a = (X - p[0]) * -d[0] + (Y - p[1]) * -d[1] + (Z - p[2]) * -d[2]; rr = np.sqrt(np.maximum((X - p[0]) ** 2 + (Y - p[1]) ** 2 + (Z - p[2]) ** 2 - a * a, 0)); u = np.clip(a / L, 0, 1); rad = r0 + (r1 - r0) * u; m = np.clip(1.25 - rr / rad, 0, 1) * (a > -.2) * (a < L) * np.clip((L - a) / 1.5, 0, 1); m = m.astype('f4')
    n = 1 + wob * R.standard_normal(g.n, 'f4'); v = sp * (1 - .45 * u) * n; k = np.clip(m * amt * 1.6, 0, 1)
    for i in range(3): g.V[i] += k * (-d[i] * v - g.V[i])
    hit = np.clip(1.6 - Z / 2.2, 0, 1) * np.clip(u * 1.6 - .2, 0, 1); q = m * amt; g.S += (q * hit * 26).astype('f4'); g.Q[0] += dt * q * hit * 16; g.Q[1] = np.maximum(g.Q[1], q * (1.7 - .9 * u)); g.Q[2] = np.maximum(g.Q[2], q * np.clip(1.25 - 1.5 * a / min(L, 9.), 0, 1)); g.Q[0] += dt * q * (3.0 + 6.5 * u) * np.clip(n, .3, 2); g.S += q * 5.5


def run(kind, h, frames, size, out, threads=4):
    nb.set_num_threads(threads); C = CASE[kind]; g = Gas3(C['box'], h, threads); X, Y, Z = g.grid(); d, o = np.array(C['d']), np.array(C['o']); R = np.random.default_rng(5); g.wind = (-1.6, 2.2); keep = {'vert': (15, 18, 21, 24, 28, 33), 'hot': (3, 4, 5, 6, 8, 11, 15), 'slant': (3, 4, 5, 6, 8, 11, 15)}[kind]; sub = 4; dt = 1 / FPS / sub; print('сетка', g.n, flush=True)
    if kind != 'slant': g.solid |= (X ** 2 + (Y / 1.15) ** 2 < 1.15 ** 2) & (Z < 8.6) & (Z > 1.1); g.solid |= (X > -1) & (X < 9.5) & (np.abs(Y) < 1.35) & (Z < 2.7) & (Z > .9)
    else: g.solid |= (X > -4) & (X < 4) & (np.abs(Y) < 1.4) & (Z < 1.9) & (Z > .5)
    cam = look(C['mid'], 34, 2.2, C['span']); F = []; pos = []; T0 = time.time()

    def src(g, dt):
        t = src.t; s, th = path(kind, t); p = o + d * s
        if kind == 'vert' and t < .20: # пороховые газы пыжа
            m = np.clip(1.5 - np.sqrt(X ** 2 + Y ** 2 + ((Z - 9.0) * .8) ** 2), 0, 1).astype('f4'); g.V[2] += m * (15 - g.V[2]) * .8; g.Q[0] += dt * m * 16; g.Q[1] = np.maximum(g.Q[1], m * .7); g.S += m * 9
        if kind == 'hot' and s < .6:   # ракета ещё в контейнере: пламя и дым вырываются вокруг неё вверх
            k = min(1., t * 9) * (1. if s < 0 else 1 - s / .6); m = (np.clip(1.6 - np.sqrt(X ** 2 + Y ** 2) / .75, 0, 1) * np.clip(1.4 - np.abs(Z - 9.4) / 1.1, 0, 1)).astype('f4') * k; n = 1 + .3 * R.standard_normal(g.n, 'f4')
            g.V[2] += m * (34 * n - g.V[2]) * .85; g.V[0] += m * X * 5; g.V[1] += m * Y * 5; g.Q[0] += dt * m * 15 * n; g.Q[1] = np.maximum(g.Q[1], m * 1.5); g.Q[2] = np.maximum(g.Q[2], m * 1.1); g.S += m * 16
        if th and (kind != 'hot' or s > 0):
            zg = p[2] / max(d[2], .2); L = min(max(zg, 1.5) + .5, 17., s + .6 + max(0., s - 5) * 1.6 if kind == 'hot' else 17.); fall = float(np.clip(1.35 - max(0., s - (11 if kind == 'vert' else 3)) / 24, 0, 1)); jet(g, p, d, L, .34, .34 + .10 * L, 52, min(1., fall * min(1., (t - (.95 if kind == 'vert' else 0)) * 9 + .25)), dt, R, .32)
        # пыль: быстрый поток у земли поднимает её
        v = np.sqrt(g.V[0][..., :2] ** 2 + g.V[1][..., :2] ** 2).mean(-1); g.Q[0][..., :2] += (dt * 1.5 * np.clip(v - 4, 0, 14))[..., None] * R.uniform(.4, 1.6, (*g.n[:2], 1)).astype('f4')
    src.t = 0.
    for f in range(frames):
        for _ in range(sub): g.step(dt, src); src.t += dt
        s, th = path(kind, src.t); p = o + d * s; L = [(*(p - d * q), th * w) for q, w in ((.8, 30), (3.2, 22), (6.5, 12)) if (p - d * q)[2] > .1 and s < 40]; im = shade(g, cam, (size, size), L); F.append(im.astype('f2')); pos.append((float(s), float(th)))
        if f in keep: np.savez_compressed(out[:-4] + f'-{f}.npz', Q=g.Q[[0, 2]].astype('f2'), box=np.array(C['box']), h=h, p=p, d=d, th=th)
        if f % 4 == 3: print(f'кадр {f + 1}/{frames}, {time.time() - T0:.0f} с, Vmax {np.abs(g.V).max():.0f}, дым {g.Q[0].max():.1f}', flush=True)
        np.savez_compressed(out, F=np.array(F), pos=np.array(pos)) if f == frames - 1 else None


if __name__ == '__main__': run(sys.argv[1], float(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), sys.argv[5], int(sys.argv[6]) if len(sys.argv) > 6 else 4)
