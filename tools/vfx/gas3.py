"""Трёхмерный газ для дыма старта: перенос Мак-Кормака, проекция в спектральном пространстве, рендер маршем лучей.

Земля — плоскость z = 0 (зеркальная граница), бока и верх гасят поток. Единицы — метры и секунды.
"""
import math
import numpy as np
import numba as nb
import scipy.fft as F


@nb.njit(fastmath=True, inline='always')
def tri(A, x, y, z):
    nx, ny, nz = A.shape; x = min(max(x, 0.), nx - 1.001); y = min(max(y, 0.), ny - 1.001); z = min(max(z, 0.), nz - 1.001); i, j, k = int(x), int(y), int(z); a, b, c = x - i, y - j, z - k
    return ((A[i, j, k] * (1 - c) + A[i, j, k + 1] * c) * (1 - b) + (A[i, j + 1, k] * (1 - c) + A[i, j + 1, k + 1] * c) * b) * (1 - a) + ((A[i + 1, j, k] * (1 - c) + A[i + 1, j, k + 1] * c) * (1 - b) + (A[i + 1, j + 1, k] * (1 - c) + A[i + 1, j + 1, k + 1] * c) * b) * a


@nb.njit(parallel=True, fastmath=True)
def move(Q, V, c, out):
    """Полулагранжев перенос всех полей Q скоростью V (клетки за шаг = c·V)."""
    nf, nx, ny, nz = Q.shape
    for i in nb.prange(nx):
        for j in range(ny):
            for k in range(nz):
                x, y, z = i - .5 * c * V[0, i, j, k], j - .5 * c * V[1, i, j, k], k - .5 * c * V[2, i, j, k]
                x, y, z = i - c * tri(V[0], x, y, z), j - c * tri(V[1], x, y, z), k - c * tri(V[2], x, y, z)
                for f in range(nf): out[f, i, j, k] = tri(Q[f], x, y, z)


@nb.njit(parallel=True, fastmath=True)
def mac(Q, Q1, Q0, V, c, out):
    """Поправка Мак-Кормака с ограничителем по соседям точки вылета."""
    nf, nx, ny, nz = Q.shape
    for i in nb.prange(nx):
        for j in range(ny):
            for k in range(nz):
                x, y, z = min(max(i - c * V[0, i, j, k], 0.), nx - 1.001), min(max(j - c * V[1, i, j, k], 0.), ny - 1.001), min(max(k - c * V[2, i, j, k], 0.), nz - 1.001); a, b, d = int(x), int(y), int(z)
                for f in range(nf):
                    lo = 1e9; hi = -1e9
                    for p in range(2):
                        for q in range(2):
                            for r in range(2): v = Q[f, a + p, b + q, d + r]; lo = min(lo, v); hi = max(hi, v)
                    out[f, i, j, k] = min(max(Q1[f, i, j, k] + .5 * (Q[f, i, j, k] - Q0[f, i, j, k]), lo), hi)


@nb.njit(parallel=True, fastmath=True)
def curl_force(V, W, eps):
    """Удержание вихрей: возвращает мелкие завитки, которые съедает сетка."""
    _, nx, ny, nz = V.shape
    for i in nb.prange(1, nx - 1):
        for j in range(1, ny - 1):
            for k in range(1, nz - 1):
                a = V[2, i, j + 1, k] - V[2, i, j - 1, k] - V[1, i, j, k + 1] + V[1, i, j, k - 1]; b = V[0, i, j, k + 1] - V[0, i, j, k - 1] - V[2, i + 1, j, k] + V[2, i - 1, j, k]; c = V[1, i + 1, j, k] - V[1, i - 1, j, k] - V[0, i, j + 1, k] + V[0, i, j - 1, k]
                W[0, i, j, k] = a * .5; W[1, i, j, k] = b * .5; W[2, i, j, k] = c * .5; W[3, i, j, k] = math.sqrt(a * a + b * b + c * c) * .5
    for i in nb.prange(2, nx - 2):
        for j in range(2, ny - 2):
            for k in range(2, nz - 2):
                x, y, z = W[3, i + 1, j, k] - W[3, i - 1, j, k], W[3, i, j + 1, k] - W[3, i, j - 1, k], W[3, i, j, k + 1] - W[3, i, j, k - 1]; n = eps / (math.sqrt(x * x + y * y + z * z) + 1e-5); x *= n; y *= n; z *= n
                V[0, i, j, k] += y * W[2, i, j, k] - z * W[1, i, j, k]; V[1, i, j, k] += z * W[0, i, j, k] - x * W[2, i, j, k]; V[2, i, j, k] += x * W[1, i, j, k] - y * W[0, i, j, k]


class Gas3:
    def __init__(s, box, h, workers=4):
        s.box, s.h, s.w = box, h, workers; s.n = tuple(F.next_fast_len(int(round((b - a) / h)), True) for a, b in box); nx, ny, nz = s.n; s.V = np.zeros((3, *s.n), 'f4'); s.Q = np.zeros((3, *s.n), 'f4') # дым, тепло, пламя
        s.X = [np.float32(box[i][0] + (np.arange(s.n[i]) + .5) * h) for i in range(3)]; s.solid = np.zeros(s.n, bool); s.S = np.zeros(s.n, 'f4'); s.wind = (0., 0.); s.high = np.clip(s.X[2] / 9, .15, 1.6)[None, None, :]
        s.kx = np.float32(2 * np.pi * F.fftfreq(nx, h))[:, None, None]; s.ky = np.float32(2 * np.pi * F.rfftfreq(ny, h))[None, :, None]; s.kz = np.float32(np.pi * np.arange(nz) / (nz * h))[None, None, :]; k2 = s.kx ** 2 + s.ky ** 2 + s.kz ** 2; k2[0, 0, 0] = 1; s.ik2 = 1 / k2; s.ik2[0, 0, 0] = 0
        e = lambda n, m: np.clip(np.minimum(np.arange(n), np.arange(n)[::-1]) / m, 0, 1); s.sp = (e(nx, 9)[:, None, None] * e(ny, 9)[None, :, None] * np.clip(np.arange(nz)[::-1] / 10, 0, 1)[None, None, :]).astype('f4')

    def grid(s): return np.meshgrid(*s.X, indexing='ij', sparse=True)

    def project(s):
        w = s.w; f = lambda A, t: F.fft(F.rfft((F.dct if t else F.dst)(A, 2, axis=2, workers=w), axis=1, workers=w), axis=0, workers=w); U, V, W = f(s.V[0], 1), f(s.V[1], 1), f(s.V[2], 0); D = 1j * s.kx * U; D += 1j * s.ky * V; D[..., 1:] += s.kz[..., 1:] * W[..., :-1]; D -= f(s.S, 1); D *= -s.ik2
        U -= 1j * s.kx * D; V -= 1j * s.ky * D; W[..., :-1] += s.kz[..., 1:] * D[..., 1:]; g = lambda A, t: (F.idct if t else F.idst)(F.irfft(F.ifft(A, axis=0, workers=w), n=s.n[1], axis=1, workers=w), 2, axis=2, workers=w); s.V[0], s.V[1], s.V[2] = g(U, 1), g(V, 1), g(W, 0)

    def step(s, dt, sources, buoy=5.5, sink=.25, cool=1.6, burn=5., eps=.28):
        c = dt / s.h; A = np.concatenate([s.V, s.Q]); B, C, O = np.empty_like(A), np.empty_like(A), np.empty_like(A); move(A, s.V, c, B); move(B, s.V, -c, C); mac(A, B, C, s.V, c, O); s.V[:] = O[:3]; s.Q[:] = np.maximum(O[3:], 0)
        s.Q[1] *= math.exp(-cool * dt); s.Q[2] *= math.exp(-burn * dt); s.V[2] += dt * (buoy * s.Q[1] - sink * s.Q[0]); curl_force(s.V, np.zeros((4, *s.n), 'f4'), eps * dt * 25); s.S[:] = 0; sources(s, dt)
        s.V *= s.sp; s.V[0] += s.wind[0] * dt * .35 * (1 - s.sp * 0) * s.high; s.V[1] += s.wind[1] * dt * .35 * s.high; s.V[:, s.solid] = 0; s.project()
        if s.solid.any(): s.V[:, s.solid] = 0; S = s.S.copy(); s.S[:] = S; s.project(); s.V[:, s.solid] = 0
        s.Q *= .02 * s.sp + .98; s.Q[:, s.solid] = 0


# ───────────────────────── рендер ─────────────────────────
@nb.njit(parallel=True, fastmath=True)
def depth_dir(D, d, st, n):
    """Оптическая толща к далёкому источнику в направлении d."""
    nx, ny, nz = D.shape; T = np.zeros(D.shape, np.float32)
    for i in nb.prange(nx):
        for j in range(ny):
            for k in range(nz):
                s = 0.; x, y, z = float(i), float(j), float(k)
                for q in range(n):
                    x += d[0] * st; y += d[1] * st; z += d[2] * st
                    if x < 0 or y < 0 or z < 0 or x > nx - 1 or y > ny - 1 or z > nz - 1: break
                    s += tri(D, x, y, z)
                T[i, j, k] = s * st
    return T


@nb.njit(parallel=True, fastmath=True)
def glow(D, P, I, h, m):
    """Свет факела: несколько точек вдоль струи, ослабление по пути, многократное рассеяние — тремя октавами."""
    nx, ny, nz = D.shape; T = np.zeros(D.shape, np.float32)
    for i in nb.prange(nx):
        for j in range(ny):
            for k in range(nz):
                v = 0.
                for p in range(len(P)):
                    a, b, c = P[p, 0] - i, P[p, 1] - j, P[p, 2] - k; r = math.sqrt(a * a + b * b + c * c) + 1e-3; s = 0.
                    for q in range(m): t = (q + .5) / m; s += tri(D, i + a * t, j + b * t, k + c * t)
                    s *= r / m; g = I[p] / ((r * h) ** 2 + 1.2); v += g * (math.exp(-s) + .42 * math.exp(-.34 * s) + .16 * math.exp(-.10 * s))
                T[i, j, k] = v
    return T


@nb.njit(parallel=True, fastmath=True)
def march(D, Ts, Ta, G, E, o, f, r, u, tx, w, hh, orig, ih, zmax, step, ph):
    """Кадр: A — непрозрачность, L — дневной свет, H — свет факела и пламя."""
    out = np.zeros((hh, w, 3), np.float32); nx, ny, nz = D.shape; hx, hy, hz = Ts.shape; kx, ky, kz = hx / nx, hy / ny, hz / nz
    for py in nb.prange(hh):
        for px in range(w):
            a, b = (2 * (px + .5) / w - 1) * tx, (1 - 2 * (py + .5) / hh) * tx * hh / w; dx, dy, dz = f[0] + r[0] * a + u[0] * b, f[1] + r[1] * a + u[1] * b, f[2] + r[2] * a + u[2] * b; n = 1 / math.sqrt(dx * dx + dy * dy + dz * dz); dx *= n; dy *= n; dz *= n; t0 = 0.; t1 = 1e9
            for q in range(3):
                O = (o[q] - orig[q]) * ih; d = (dx, dy, dz)[q] * ih; m = (nx, ny, nz)[q] - 1.
                if abs(d) < 1e-9: continue
                p, s = (0 - O) / d, (m - O) / d; t0 = max(t0, min(p, s)); t1 = min(t1, max(p, s))
            T = 1.; L = 0.; H = 0.; t = t0 + step * ((px * 7 + py * 13) % 16) / 16
            while t < t1 and T > .004:
                x, y, z = (o[0] + dx * t - orig[0]) * ih, (o[1] + dy * t - orig[1]) * ih, (o[2] + dz * t - orig[2]) * ih; v = tri(D, x, y, z); e = tri(E, x, y, z)
                if v > 1e-3 or e > 1e-3:
                    k = math.exp(-v * step * ih); X, Y, Z = x * kx, y * ky, z * kz; ts = tri(Ts, X, Y, Z); sun = ph * math.exp(-ts) + .55 * math.exp(-.30 * ts) + .30 * math.exp(-.09 * ts); L += T * (1 - k) * (sun * .62 + .38 * math.exp(-.45 * tri(Ta, X, Y, Z))); H += T * ((1 - k) * tri(G, X, Y, Z) + e * step * ih); T *= k
                t += step
            out[py, px, 0] = 1 - T; out[py, px, 1] = L; out[py, px, 2] = H
    return out


def soft(n, h, m=3.2):
    """Плавное исчезновение дыма у боковых границ, в метрах от стенки."""
    e = lambda q: np.clip(np.minimum(np.arange(q), np.arange(q)[::-1]) * h / m, 0, 1); a, b = e(n[0]), e(n[1]); f = (a * a * (3 - 2 * a))[:, None] * (b * b * (3 - 2 * b))[None, :]; return f[..., None].astype('f4')


def half(A):
    n = [q // 2 * 2 for q in A.shape]; A = A[:n[0], :n[1], :n[2]]; return (A[::2, ::2, ::2] + A[1::2, ::2, ::2] + A[::2, 1::2, ::2] + A[::2, ::2, 1::2] + A[1::2, 1::2, ::2] + A[1::2, ::2, 1::2] + A[::2, 1::2, 1::2] + A[1::2, 1::2, 1::2]).astype('f4') / 8


def shade(gas, cam, size, lights, sun=(.35, -.45, .82), k=2.6, flame=9., step=.8, floor=2):
    """cam = (точка, взгляд, вправо, вверх, tg половины угла); lights = [(x, y, z, сила)]. Возвращает (h, w, 3)."""
    h = gas.h; D = gas.Q[0] * (k * h) * soft(gas.n, h); H = half(D) * 2; sd = np.array(sun) / np.linalg.norm(sun); m = max(H.shape); Ts = depth_dir(H, sd, 1.3, int(m * .9)); Ta = depth_dir(H, np.array([0., 0., 1.]), 1.6, int(H.shape[2] / 1.6)); org = np.array([b[0] for b in gas.box])
    P = np.array([[(p[i] - org[i]) / h / 2 for i in range(3)] for p in lights] or [[0., 0., -99.]]); I = np.array([p[3] for p in lights] or [0.]); G = glow(H, P, I, h * 2, 26); E = (gas.Q[2] ** 1.5 * (flame * h)).astype('f4')
    o, f, r, u, tx = cam; return march(D, Ts, Ta, G, E, np.array(o, float), np.array(f, float), np.array(r, float), np.array(u, float), tx, size[0], size[1], org, 1 / h, 0., h * step, 1.0)


def look(target, az, el, span, lens=42.):
    """Камера как в сцене с машиной: азимут, высота, охват в метрах на расстоянии цели."""
    a, e = math.radians(az), math.radians(el); d = np.array([math.cos(a) * math.cos(e), math.sin(a) * math.cos(e), math.sin(e)]); tx = 18 / lens; D = span / 2 / tx; f = -d; r = np.cross(f, [0, 0, 1.]); r /= np.linalg.norm(r); return np.array(target, float) + d * D, f, r, np.cross(r, f), tx
