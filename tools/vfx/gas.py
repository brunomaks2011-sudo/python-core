"""Газодинамика для огня и дыма: разнесённая сетка, MacCormack, точная проекция через косинусное преобразование.

Ось z направлена вверх, низ области твёрдый, бока и верх открыты. Горение задаётся топливом:
оно выгорает, греет газ, даёт сажу и расширение (дивергенцию), поэтому взрыв получается сам, а не рисуется.
"""
import os
import numpy as np
import scipy.fft as sf
from numba import njit, prange

F = np.float32
NW = int(os.environ.get("NUMBA_NUM_THREADS", "4"))


@njit(fastmath=True, inline='always')
def tri(f, x, y, z):
    nx, ny, nz = f.shape
    x = min(max(x, 0.0), nx - 1.001); y = min(max(y, 0.0), ny - 1.001); z = min(max(z, 0.0), nz - 1.001)
    i, j, k = int(x), int(y), int(z)
    a, b, c = x - i, y - j, z - k
    f00 = f[i, j, k] * (1 - c) + f[i, j, k + 1] * c
    f01 = f[i, j + 1, k] * (1 - c) + f[i, j + 1, k + 1] * c
    f10 = f[i + 1, j, k] * (1 - c) + f[i + 1, j, k + 1] * c
    f11 = f[i + 1, j + 1, k] * (1 - c) + f[i + 1, j + 1, k + 1] * c
    return (f00 * (1 - b) + f01 * b) * (1 - a) + (f10 * (1 - b) + f11 * b) * a


@njit(fastmath=True, parallel=True)
def advect(f, u, v, w, dt, ox, oy, oz, out):
    """Полулагранжев перенос поля f, узлы которого смещены на (ox, oy, oz) от угла ячейки."""
    nx, ny, nz = f.shape
    for i in prange(nx):
        for j in range(ny):
            for k in range(nz):
                X, Y, Z = i + ox, j + oy, k + oz
                a = tri(u, X, Y - .5, Z - .5); b = tri(v, X - .5, Y, Z - .5); c = tri(w, X - .5, Y - .5, Z)
                hx, hy, hz = X - .5 * dt * a, Y - .5 * dt * b, Z - .5 * dt * c
                a = tri(u, hx, hy - .5, hz - .5); b = tri(v, hx - .5, hy, hz - .5); c = tri(w, hx - .5, hy - .5, hz)
                out[i, j, k] = tri(f, X - dt * a - ox, Y - dt * b - oy, Z - dt * c - oz)


@njit(fastmath=True, parallel=True)
def correct(f, f1, f0, u, v, w, dt, ox, oy, oz, out):
    """Поправка MacCormack с ограничением по соседям: сохраняет мелкие завитки."""
    nx, ny, nz = f.shape
    for i in prange(nx):
        for j in range(ny):
            for k in range(nz):
                X, Y, Z = i + ox, j + oy, k + oz
                a = tri(u, X, Y - .5, Z - .5); b = tri(v, X - .5, Y, Z - .5); c = tri(w, X - .5, Y - .5, Z)
                x = min(max(X - dt * a - ox, 0.0), nx - 1.001); y = min(max(Y - dt * b - oy, 0.0), ny - 1.001); z = min(max(Z - dt * c - oz, 0.0), nz - 1.001)
                p, q, r = int(x), int(y), int(z)
                lo = 1e30; hi = -1e30
                for d in range(2):
                    for e in range(2):
                        for g in range(2):
                            t = f[p + d, q + e, r + g]
                            if t < lo: lo = t
                            if t > hi: hi = t
                n = f1[i, j, k] + .5 * (f[i, j, k] - f0[i, j, k])
                out[i, j, k] = min(max(n, lo), hi)


@njit(fastmath=True, parallel=True)
def confine(u, v, w, eps, dt):
    """Усиление завихренности: возвращает клубы, съеденные сеткой."""
    nx, ny, nz = u.shape[0] - 1, v.shape[1] - 1, w.shape[2] - 1
    ox = np.zeros((nx, ny, nz), np.float32); oy = np.zeros_like(ox); oz = np.zeros_like(ox); m = np.zeros_like(ox)
    for i in prange(1, nx - 1):
        for j in range(1, ny - 1):
            for k in range(1, nz - 1):
                dwdy = (w[i, j + 1, k] + w[i, j + 1, k + 1] - w[i, j - 1, k] - w[i, j - 1, k + 1]) * .25
                dvdz = (v[i, j, k + 1] + v[i, j + 1, k + 1] - v[i, j, k - 1] - v[i, j + 1, k - 1]) * .25
                dudz = (u[i, j, k + 1] + u[i + 1, j, k + 1] - u[i, j, k - 1] - u[i + 1, j, k - 1]) * .25
                dwdx = (w[i + 1, j, k] + w[i + 1, j, k + 1] - w[i - 1, j, k] - w[i - 1, j, k + 1]) * .25
                dvdx = (v[i + 1, j, k] + v[i + 1, j + 1, k] - v[i - 1, j, k] - v[i - 1, j + 1, k]) * .25
                dudy = (u[i, j + 1, k] + u[i + 1, j + 1, k] - u[i, j - 1, k] - u[i + 1, j - 1, k]) * .25
                a, b, c = dwdy - dvdz, dudz - dwdx, dvdx - dudy
                ox[i, j, k] = a; oy[i, j, k] = b; oz[i, j, k] = c; m[i, j, k] = (a * a + b * b + c * c) ** .5
    fx = np.zeros_like(ox); fy = np.zeros_like(ox); fz = np.zeros_like(ox)
    for i in prange(2, nx - 2):
        for j in range(2, ny - 2):
            for k in range(2, nz - 2):
                a = m[i + 1, j, k] - m[i - 1, j, k]; b = m[i, j + 1, k] - m[i, j - 1, k]; c = m[i, j, k + 1] - m[i, j, k - 1]
                l = (a * a + b * b + c * c) ** .5 + 1e-5
                a /= l; b /= l; c /= l
                fx[i, j, k] = b * oz[i, j, k] - c * oy[i, j, k]
                fy[i, j, k] = c * ox[i, j, k] - a * oz[i, j, k]
                fz[i, j, k] = a * oy[i, j, k] - b * ox[i, j, k]
    for i in prange(1, nx):
        for j in range(ny):
            for k in range(nz):
                u[i, j, k] += dt * eps * .5 * (fx[i, j, k] + fx[i - 1, j, k])
    for i in prange(nx):
        for j in range(1, ny):
            for k in range(nz):
                v[i, j, k] += dt * eps * .5 * (fy[i, j, k] + fy[i, j - 1, k])
        for j in range(ny):
            for k in range(1, nz):
                w[i, j, k] += dt * eps * .5 * (fz[i, j, k] + fz[i, j, k - 1])


def noise(shape, cell, seed, oct=4, gain=.55):
    """Гладкий шум заданного масштаба (в ячейках), примерно в пределах ±1."""
    r = np.random.default_rng(seed); out = np.zeros(shape, F); a = 1.0; tot = 0
    for o in range(oct):
        c = max(2.0, cell / 2 ** o); n = [int(np.ceil(s / c)) + 3 for s in shape]; g = r.standard_normal(n).astype(F)
        for ax, s in enumerate(shape):
            x = np.arange(s) / c + r.random(); i = x.astype(int); t = (x - i); t = (t * t * (3 - 2 * t)).astype(F)
            sh = [1, 1, 1]; sh[ax] = s; t = t.reshape(sh); g = np.take(g, i, ax) * (1 - t) + np.take(g, i + 1, ax) * t
        out += a * g; tot += a * a; a *= gain
    return out / (tot ** .5 * .62)


class Gas:
    def __init__(s, nx, ny, nz, dt=1.0, buoy=.012, weight=.0, conf=.18, cool=.012, burn=.05, heat=1.0, soot=1.0, expand=.35, diss=0.0, wind=(0, 0), ground=True, damp=0.0):
        s.n = (nx, ny, nz); s.dt = dt; s.buoy = buoy; s.weight = weight; s.conf = conf; s.cool = cool; s.burn = burn; s.heat = heat
        s.soot = soot; s.expand = expand; s.diss = diss; s.wind = wind; s.ground = ground; s.damp = damp
        s.u = np.zeros((nx + 1, ny, nz), F); s.v = np.zeros((nx, ny + 1, nz), F); s.w = np.zeros((nx, ny, nz + 1), F)
        s.d = np.zeros((nx, ny, nz), F); s.T = np.zeros_like(s.d); s.f = np.zeros_like(s.d); s.t = 0
        s.u += wind[0]; s.v += wind[1]
        ex = 2 - 2 * np.cos(np.pi * (np.arange(nx) + 1) / nx); ey = 2 - 2 * np.cos(np.pi * (np.arange(ny) + 1) / ny)
        m = np.arange(nz); s.zt = 4 if ground else 2
        ez = 2 - 2 * np.cos(np.pi * (2 * m + 1) / (2 * nz)) if ground else 2 - 2 * np.cos(np.pi * (m + 1) / nz)
        s.eig = (ex[:, None, None] + ey[None, :, None] + ez[None, None, :]).astype(F)

    def stir(s, amp, cell=7, seed=0):
        """Возмущения: случайные вихри там, где газ горячий или дым неоднороден. Каждый шаг — новый сдвиг готового шума."""
        if not hasattr(s, 'nz') or s.nz[0] != cell: s.nz = (cell, [noise(s.n, cell, 100 + i + seed, 3, .6) for i in range(3)], np.random.default_rng(seed))
        sh = [int(s.nz[2].integers(0, k)) for k in s.n]; m = np.clip(s.T * 1.1, 0, 1) * .8 + np.clip(s.d * .6, 0, 1) * .2
        a, b, c = [np.roll(q, sh, (0, 1, 2)) * m * amp * s.dt for q in s.nz[1]]
        s.u[1:-1] += .5 * (a[1:] + a[:-1]); s.v[:, 1:-1] += .5 * (b[:, 1:] + b[:, :-1]); s.w[:, :, 1:-1] += .5 * (c[:, :, 1:] + c[:, :, :-1])

    def move(s, f, o, lim=True):
        a = np.empty_like(f); advect(f, s.u, s.v, s.w, s.dt, *o, a)
        if not lim: return a
        b = np.empty_like(f); advect(a, s.u, s.v, s.w, -s.dt, *o, b)
        c = np.empty_like(f); correct(f, a, b, s.u, s.v, s.w, s.dt, *o, c); return c

    def project(s, src):
        u, v, w = s.u, s.v, s.w
        if s.ground: w[:, :, 0] = 0
        div = (u[1:] - u[:-1]) + (v[:, 1:] - v[:, :-1]) + (w[:, :, 1:] - w[:, :, :-1]) - src
        zf = (lambda q: sf.dct(q, 4, axis=2, workers=NW)) if s.ground else (lambda q: sf.dst(q, 2, axis=2, workers=NW))
        zi = (lambda q: sf.idct(q, 4, axis=2, workers=NW)) if s.ground else (lambda q: sf.idst(q, 2, axis=2, workers=NW))
        h = zf(sf.dst(sf.dst(div, 2, axis=0, workers=NW), 2, axis=1, workers=NW)); h /= -s.eig
        p = sf.idst(sf.idst(zi(h), 2, axis=1, workers=NW), 2, axis=0, workers=NW)
        u[1:-1] -= p[1:] - p[:-1]; u[0] -= 2 * p[0]; u[-1] += 2 * p[-1]
        v[:, 1:-1] -= p[:, 1:] - p[:, :-1]; v[:, 0] -= 2 * p[:, 0]; v[:, -1] += 2 * p[:, -1]
        w[:, :, 1:-1] -= p[:, :, 1:] - p[:, :, :-1]; w[:, :, -1] += 2 * p[:, :, -1]
        if s.ground: w[:, :, 0] = 0
        else: w[:, :, 0] -= 2 * p[:, :, 0]

    def step(s, emit=None):
        dt = s.dt
        if emit: emit(s)
        b = np.minimum(s.f, s.burn * dt * np.clip(s.T * 4, 0, 1)); s.f -= b
        s.T += b * s.heat / max(s.burn, 1e-6) * .5; np.clip(s.T, 0, 2.5, s.T); s.d += b * s.soot
        s.T -= dt * s.cool * (s.T ** 2 * 1.2 + s.T * .35); np.clip(s.T, 0, None, s.T)
        if s.diss: s.d *= 1 - s.diss * dt
        g = s.buoy * s.T - s.weight * s.d
        s.w[:, :, 1:-1] += dt * .5 * (g[:, :, 1:] + g[:, :, :-1])
        if s.conf: confine(s.u, s.v, s.w, F(s.conf), F(dt))
        if s.damp:
            for q, t in ((s.u, s.wind[0]), (s.v, s.wind[1]), (s.w, 0)): q += (t - q) * s.damp * dt
        s.project(b * s.expand / dt)
        u, v, w = s.move(s.u, (0, .5, .5)), s.move(s.v, (.5, 0, .5)), s.move(s.w, (.5, .5, 0))
        c = (.5, .5, .5); s.d, s.T, s.f = s.move(s.d, c), s.move(s.T, c), s.move(s.f, c)
        s.u, s.v, s.w = u, v, w; s.t += dt


# ── отображение ──
@njit(fastmath=True, parallel=True)
def shadow(d, lx, ly, lz, ext, step, n):
    """Доля света, дошедшая до ячейки: луч к источнику через плотность."""
    nx, ny, nz = d.shape; hx, hy, hz = (nx + 1) // 2, (ny + 1) // 2, (nz + 1) // 2
    out = np.empty((hx, hy, hz), np.float32)
    for i in prange(hx):
        for j in range(hy):
            for k in range(hz):
                x, y, z, s = 2. * i, 2. * j, 2. * k, 0.
                for _ in range(n):
                    x += lx * step; y += ly * step; z += lz * step
                    if x < 0 or y < 0 or z < 0 or x > nx - 1 or y > ny - 1 or z > nz - 1: break
                    s += tri(d, x, y, z)
                out[i, j, k] = s * step * ext
    return out


@njit(fastmath=True, parallel=True)
def march(d, T, sh, gl, W, H, cx, cy, cz, sc, el, ext, em, t0, step, dither):
    """Ортографическая камера смотрит на север и вниз под углом el. Каналы: непрозрачность, свет солнца, жар, отсвет огня."""
    nx, ny, nz = d.shape; ce, se = np.cos(el), np.sin(el)
    out = np.zeros((H, W, 4), np.float32); R = np.sqrt(float(nx * nx + ny * ny + nz * nz)); N = int(R / step)
    for r in prange(H):
        for c in range(W):
            sx = (c + .5 - W / 2) * sc; sy = (H / 2 - r - .5) * sc
            # точка на плоскости экрана: вправо — x, вверх — (0, sin, cos)
            px, py, pz = cx + sx, cy + sy * se, cz + sy * ce
            dx, dy, dz = 0., ce, -se
            t = -R / 2 + dither[r % 64, c % 64] * step
            tr = 1.; L = 0.; E = 0.; G = 0.
            for _ in range(N):
                x, y, z = px + dx * t, py + dy * t, pz + dz * t; t += step
                if x < 0 or y < 0 or z < 0 or x > nx - 1 or y > ny - 1 or z > nz - 1: continue
                q = tri(d, x, y, z); h = tri(T, x, y, z)
                if q < 1e-3 and h < t0 * .5: continue
                a = 1 - np.exp(-q * ext * step)
                s = tri(sh, x * .5, y * .5, z * .5)
                # несколько рассеяний: ослабленные копии тени
                l = .62 * np.exp(-s) + .26 * np.exp(-s * .32) + .12 * np.exp(-s * .08)
                L += tr * a * l
                G += tr * a * tri(gl, x * .25, y * .25, z * .25)
                if h > t0 * .5:
                    e = max(0., h - t0); E += tr * em * e * e * step / (.25 + e)
                tr *= 1 - a
                if tr < .004: break
            out[r, c, 0] = 1 - tr; out[r, c, 1] = L; out[r, c, 2] = E; out[r, c, 3] = G
    return out


def blur(a, r):
    from scipy.ndimage import gaussian_filter
    return gaussian_filter(a, r, mode='constant')


def view(g, W, H, look, sc, el=52, ext=.9, em=1.0, t0=.12, sun=(-.62, -.34, .71), glow=6.0, step=.8, d=None, T=None):
    """Кадр (H, W, 4). look — точка в ячейках, попадающая в центр кадра; sc — ячеек на пиксель."""
    d = g.d if d is None else d; T = g.T if T is None else T
    l = np.array(sun) / np.linalg.norm(sun)
    sh = shadow(d, l[0], l[1], l[2], F(ext * .55), F(1.6), 40)
    e = np.clip(T - t0, 0, None); q = e[::4, ::4, ::4]
    gl = (blur(q, 1.2) * .6 + blur(q, 3.2) * 2.2).astype(F) * F(glow)
    dz = np.random.default_rng(5).random((64, 64)).astype(F)
    return march(d.astype(F), T.astype(F), sh, gl, W, H, *[F(v) for v in look], F(sc), np.deg2rad(el), F(ext), F(em), F(t0), F(step), dz)


# просмотр: примерный дневной и ночной вид, как в шейдере игры
def ramp(e):
    e = np.clip(e, 0, None)[..., None]; c = np.array([1.0, .42, .12]); k = 1 - np.exp(-e * np.array([2.6, 1.15, .42])); return k * (1 + .25 * np.clip(e - 1, 0, 1)) * (c * .25 + .75)


def comp(im, bg=(.30, .33, .25), sunc=(1.0, .96, .88), amb=(.34, .38, .42), smoke=(.62, .61, .59), night=False):
    A, L, E, G = [im[..., i:i + 1] for i in range(4)]
    if night: sunc, amb, bg = (.10, .12, .17), (.05, .06, .09), (.07, .085, .08)
    s = np.array(smoke); c = s * (np.array(sunc) * L * 1.25 + np.array(amb) * A) + s * ramp(G[..., 0]) * .9 * A
    out = np.array(bg) * (1 - A) + c + ramp(E[..., 0]) * 1.15
    return np.clip(out, 0, 1) ** (1 / 1.15)
