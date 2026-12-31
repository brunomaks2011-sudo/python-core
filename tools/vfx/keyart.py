"""Заставка меню: проходы Blender (tools/models/render.py art) + посчитанный объём дыма из launch.py.

python keyart.py <проходы.npz> <дым сейчас.npz> <дым прошлого пуска.npz> <куда.webp> [ширина]
"""
import math
import os
import sys
import numpy as np
import numba as nb
from PIL import Image
from scipy.ndimage import gaussian_filter
from gas3 import tri, depth_dir, glow, half, soft


@nb.njit(fastmath=True)
def tile(N, x, y, z):
    """Трилинейная выборка из периодического куба шума."""
    n = N.shape[0]; i, j, k = math.floor(x), math.floor(y), math.floor(z); a, b, c = x - i, y - j, z - k; i %= n; j %= n; k %= n; p, q, r = (i + 1) % n, (j + 1) % n, (k + 1) % n
    return ((N[i, j, k] * (1 - a) + N[p, j, k] * a) * (1 - b) + (N[i, q, k] * (1 - a) + N[p, q, k] * a) * b) * (1 - c) + ((N[i, j, r] * (1 - a) + N[p, j, r] * a) * (1 - b) + (N[i, q, r] * (1 - a) + N[p, q, r] * a) * b) * c


@nb.njit(parallel=True, fastmath=True)
def march(D, Ts, Ta, G, E, N, Z, o, f, r, u, tx, orig, ih, step, er):
    """Луч до поверхности (Z — глубина вдоль оси камеры); мелкие клубы добавляет шум, который размывает края дыма."""
    hh, w = Z.shape; out = np.zeros((hh, w, 3), np.float32); nx, ny, nz = D.shape; hx, hy, hz = Ts.shape; kx, ky, kz = hx / nx, hy / ny, hz / nz
    for py in nb.prange(hh):
        for px in range(w):
            a, b = (2 * (px + .5) / w - 1) * tx, (1 - 2 * (py + .5) / hh) * tx * hh / w; dx, dy, dz = f[0] + r[0] * a + u[0] * b, f[1] + r[1] * a + u[1] * b, f[2] + r[2] * a + u[2] * b; n = math.sqrt(dx * dx + dy * dy + dz * dz); dx /= n; dy /= n; dz /= n; t0 = 0.; t1 = Z[py, px] * n
            for q in range(3):
                O = (o[q] - orig[q]) * ih; d = (dx, dy, dz)[q] * ih; m = (nx, ny, nz)[q] - 1.
                if abs(d) < 1e-9: continue
                p, s = (0 - O) / d, (m - O) / d; t0 = max(t0, min(p, s)); t1 = min(t1, max(p, s))
            T = 1.; L = 0.; H = 0.; t = t0 + step * (((px * 7 + py * 13) % 16) / 16)
            while t < t1 and T > .004:
                X0, Y0, Z0 = o[0] + dx * t, o[1] + dy * t, o[2] + dz * t; n1 = tile(N, X0 * 9., Y0 * 9., Z0 * 9.); n2 = tile(N, X0 * 21. + 11, Y0 * 21., Z0 * 21. + 5); n3 = tile(N, X0 * 47., Y0 * 47. + 7, Z0 * 47.)
                fb = .52 * n1 + .30 * n2 + .18 * n3; wx = (n1 - .5) * 1.7 + (n2 - .5) * .8; x, y, z = (X0 - orig[0]) * ih + wx, (Y0 - orig[1]) * ih + (n2 - .5) * 1.4, (Z0 - orig[2]) * ih + (n3 - .5) * 1.2 - wx * .6; v = tri(D, x, y, z); e = tri(E, x, y, z)
                if v > 1e-3 or e > 1e-3:
                    v = max(0., v - er * (fb - .22) * 1.5) * 1.35 * min(1., (t1 - t) / 1.1); k = math.exp(-v * step * ih); X, Y, ZZ = x * kx, y * ky, z * kz; ts = tri(Ts, X, Y, ZZ); sun = math.exp(-ts) + .5 * math.exp(-.3 * ts) + .25 * math.exp(-.09 * ts); sh = .62 + .76 * fb
                    L += T * (1 - k) * (sun * .62 + .38 * math.exp(-.45 * tri(Ta, X, Y, ZZ))) * sh; H += T * ((1 - k) * tri(G, X, Y, ZZ) * sh + e * step * ih); T *= k
                t += step
            out[py, px, 0] = 1 - T; out[py, px, 1] = L; out[py, px, 2] = H
    return out


def cube(n=64, seed=5):
    """Периодический шум 0…1 с мягким спектром."""
    R = np.random.default_rng(seed); q = np.zeros((n, n, n), 'f4')
    for s, a in ((3.2, 1.), (1.5, .45)): b = gaussian_filter(R.standard_normal((n, n, n)), s, mode='wrap'); q += a * b / b.std()
    q = (q - q.mean()) / q.std(); return np.clip(.5 + q * .21, 0, 1).astype('f4')


def fbm2(h, w, sx, sy, seed, oct=6):
    R = np.random.default_rng(seed); out = np.zeros((h, w)); a = 1.; tot = 0
    for o in range(oct):
        k = 2 ** o; gh, gw = int(h / sy * k) + 3, int(w / sx * k) + 3; g = R.random((gh, gw)); y, x = np.linspace(0, gh - 2.001, h), np.linspace(0, gw - 2.001, w); i, j = y.astype(int), x.astype(int); b, c = y - i, x - j; b, c = (b * b * (3 - 2 * b))[:, None], (c * c * (3 - 2 * c))[None]; i, j = i[:, None], j[None]; out += a * ((g[i, j] * (1 - c) + g[i, j + 1] * c) * (1 - b) + (g[i + 1, j] * (1 - c) + g[i + 1, j + 1] * c) * b); tot += a; a *= .52
    return out / tot


def volume(now, old, slant):
    """Свежая струя плюс облако, оставшееся на земле от прошлого пуска."""
    a, b = np.load(now), np.load(old); Q = a['Q'].astype('f4'); D, E = Q[0].copy(), Q[1]; h = float(a['h']); z = (np.arange(D.shape[2]) * h)[None, None]; O = b['Q'][0].astype('f4'); O = O if slant else O[::-1, ::-1]
    top = 9. if slant else 11.; O = O * np.clip((top - z) / 5, 0, 1); O = np.roll(O, (int(-7.5 / h), int(4.5 / h)) if slant else (int(-3 / h), int(-2.2 / h)), (0, 1)); D = np.maximum(D, O * (.55 if slant else .62)); return D, E, h, a['box']


def main(passes, now, old, out, w=1600):
    P = np.load(passes); slant = 'slant' in now; hh, ww = P['z'].shape; Z = P['z'].copy(); Z[Z > 1e5] = 1e4; D, E, h, box = volume(now, old, slant); k = 1.9; D = D * (k * h) * soft(D.shape, h, 2.4)
    p, d = P['p'], P['d']; L = [(*(p - d * q), i) for q, i in ((.8, 30), (3.2, 22), (6.5, 12), (11, 6))]; H = half(D) * 2; moon = P['r'] * (.75 if slant else -.8) - P['f'] * .15 + np.array([0, 0, .55]); moon /= np.linalg.norm(moon); org = np.array([b[0] for b in box]); Ts = depth_dir(H, moon, 1.3, int(max(H.shape) * .9)); Ta = depth_dir(H, np.array([0., 0., 1.]), 1.6, int(H.shape[2] / 1.6)); G = glow(H, np.array([[(q[i] - org[i]) / h / 2 for i in range(3)] for q in L]), np.array([q[3] for q in L], float), h * 2, 26); flame = (E ** 1.5 * (9. * h)).astype('f4')
    S = march(D.astype('f4'), Ts, Ta, G, flame, cube(), Z.astype('f8'), *(P[q].astype(float) for q in ('eye', 'f', 'r', 'u')), float(P['tx']), org.astype(float), 1 / h, h * .6, .55 * k * h)
    A, Lm, He = S[..., 0:1], S[..., 1:2], S[..., 2:3]; m = P['moon']; a = np.clip(m[..., 3:4], 0, 1); HOT, WARM = np.array([1., .47, .17]), np.array([1., .53, .24]); COLD = np.array([.62, .80, 1.])
    # небо: синь, рваные облака, звёзды, отсвет факела
    y, x = np.mgrid[0:hh, 0:ww] / hh; tx = float(P['tx']); q = p - d * .3 - P['eye']; fx, fy = (q @ P['r']) / (q @ P['f']) / tx, (q @ P['u']) / (q @ P['f']) / tx; cx, cy = (fx * .5 + .5) * ww / hh, .5 - fy * ww / hh * .5; sky = np.array([.012, .020, .036]) * (1 - y[..., None]) + np.array([.060, .078, .094]) * y[..., None] ** 1.6; c = np.clip((fbm2(hh, ww, 620, 170, 3) - .47) * 4.6, 0, 1)[..., None]; lit = np.exp(-np.hypot(x - cx, (y - cy) * 1.15) * 1.55)[..., None]; R = np.random.default_rng(8); st = np.zeros((hh, ww)); n = 520; st[R.integers(0, int(hh * .72), n), R.integers(0, ww, n)] = R.random(n) ** 6; st = gaussian_filter(st, .55 * ww / 1600)[..., None] * .8
    sky = sky * (1 - .35 * c) + c * np.array([.030, .040, .054]) + (c * .35 + .05) * lit ** 1.25 * WARM * .55 + st * (1 - c) * np.array([.85, .92, 1.])
    glo = P['fire'] * (1.05 if slant else 5.2); land = m[..., :3] * .30 + glo / (1 + glo.max(-1, keepdims=True) * .55) * WARM * 1.5; haze = np.clip((Z - 60) / 260, 0, .55)[..., None]; land = land * (1 - haze) + haze * (np.array([.034, .042, .050]) + lit * WARM * .16); I = land * a + sky * (1 - a)
    fire = He * (.62 if slant else .62); fire = fire / (1 + fire * .10); I = I * (1 - A) + (Lm * .062 + A * .020) * COLD + fire * HOT * .95 + np.clip(fire - 1.2, 0, None) * np.array([.45, .62, .46])
    # сопло: белое ядро, ореол и засветка объектива
    s = hh / 900; core = np.exp(-(np.hypot(x - cx, y - cy) / .008) ** 2)[..., None]; I = I + core * np.array([9., 6.4, 3.6]); plume = np.zeros((hh, ww))
    for l in np.linspace(.1, 6.5, 90):
        v = p - d * l - P['eye']; w_ = v @ P['f']; px, py = ((v @ P['r']) / w_ / tx * .5 + .5) * ww / hh, .5 - (v @ P['u']) / w_ / tx * ww / hh * .5; rad = (.13 + .075 * l) / (2 * w_ * tx) * ww / hh; plume += np.exp(-((x - px) ** 2 + (y - py) ** 2) / rad ** 2) * math.exp(-l / 2.6) * .30
    I = I + (plume[..., None] * np.array([1.9, 1.15, .52]) + np.clip(plume - .9, 0, None)[..., None] * np.array([1.2, 1.5, 1.3])); B = np.minimum(I, 14.)
    for sg, am in ((3, .22), (12, .16), (46, .11), (150, .07)): I = I + am * np.stack([gaussian_filter(np.clip(B[..., i] - .35, 0, None), sg * s) for i in range(3)], -1)
    v = 1 - .42 * np.clip(np.hypot((x - .5 * ww / hh) * .62, y - .5) * 1.45, 0, 1) ** 2.4; I = I * v[..., None] * 1.18; I = 1 - np.exp(-I * 1.25); I = np.clip(I, 0, 1) ** (1 / 2.2); I = I + (I - .5) * .10 * (1 - np.abs(2 * I - 1)); g = np.random.default_rng(1).normal(0, .010, (hh, ww, 1)); I = np.clip(I + g * (1 - I), 0, 1)
    im = Image.fromarray((I * 255 + .5).astype('u1')); im = im.resize((w, round(w * 9 / 16)), Image.LANCZOS) if w != ww else im; im.save(out, quality=80, method=6) if out.endswith('webp') else im.save(out); print(out, im.size, os.path.getsize(out) // 1024, 'КБ', 'сопло', round(float(fx), 3), round(float(fy * ww / hh), 3))


if __name__ == '__main__': main(*sys.argv[1:5], *(int(q) for q in sys.argv[5:6]))
