"""Бесшовные текстуры двух командных пунктов: пиксельный камуфляж, молотковая эмаль, бумага.  python textures.py <папка>"""
import sys
import numpy as np
from PIL import Image

R = np.random.default_rng(11)


def noise(n, f0, f1, seed=None):
    """Периодический шум с полосой частот f0…f1 (периодов на плитку), от -1 до 1."""
    r = np.random.default_rng(seed) if seed is not None else R; k = np.fft.fftfreq(n) * n; q = np.hypot(k[:, None], k[None, :]); a = np.exp(-((q - (f0 + f1) / 2) / max(.6, (f1 - f0) / 2)) ** 2) * (q > 0); v = np.fft.ifft2(np.fft.fft2(r.standard_normal((n, n))) * a).real; return v / np.abs(v).max()


def lin(c): return np.array([int(c[i:i + 2], 16) for i in (1, 3, 5)], float)


def camo(n=256, cell=8):
    """Цифровой камуфляж: пятна крупной сетки с рваным пиксельным краем."""
    m = n // cell; a = noise(m, .5, 3, 5) + .30 * noise(m, 5, 9, 6); b = noise(m, .5, 3.4, 7) + .34 * noise(m, 5, 10, 8); c = noise(m, 1, 4, 9) + .42 * noise(m, 6, 12, 10); out = np.empty((m, m, 3)); out[:] = lin('#3a3f2d'); out[a > .28] = lin('#4a4e37'); out[b > .34] = lin('#2b2f22'); out[c > .46] = lin('#57553c'); out[(a < -.45) & (b < .1)] = lin('#23261c'); out += R.normal(0, 1.2, (m, m, 1)); W = np.repeat(np.repeat(out, cell, 0), cell, 1) + noise(n, 40, 110, 12)[..., None] * 5; return W


def enamel(n=320, base='#768270'):
    """Молотковая эмаль: округлые вмятинки под светом слева сверху."""
    r = np.random.default_rng(3); k = 1500; P = r.uniform(0, n, (k, 2)); yy, xx = np.mgrid[0:n, 0:n]; D1 = np.full((n, n), 1e9); D2 = D1.copy()
    for x, y in P: d = np.hypot(np.minimum(np.abs(xx - x), n - np.abs(xx - x)), np.minimum(np.abs(yy - y), n - np.abs(yy - y))); D2 = np.minimum(D2, np.maximum(D1, d)); D1 = np.minimum(D1, d)
    H = np.clip((D2 - D1) / 4.5, 0, 1); H = H * H * (3 - 2 * H) * (.65 + .35 * noise(n, 4, 14, 8)); q = lambda A: (A + np.roll(A, 1, 0) + np.roll(A, -1, 0) + np.roll(A, 1, 1) + np.roll(A, -1, 1)) / 5
    for _ in range(3): H = q(H)
    H = H + .10 * noise(n, 20, 60, 4); gx, gy = (np.roll(H, -1, 1) - np.roll(H, 1, 1)) / 2, (np.roll(H, -1, 0) - np.roll(H, 1, 0)) / 2; L = -(gx * .55 + gy * .83); L = np.clip(L * 3.4, -1, 1); W = lin(base)[None, None] * (1 + .085 * L[..., None] + .035 * noise(n, 1, 3, 9)[..., None]); return W + np.clip(L - .5, 0, 1)[..., None] * 20


def paper(n=200):
    W = np.empty((n, n, 3)); W[:] = lin('#e6e1cf'); W *= 1 + .016 * noise(n, 20, 90, 2)[..., None] + .014 * noise(n, 1, 5, 3)[..., None]; return W


if __name__ == '__main__':
    o = sys.argv[1]
    for n, q in (('camo', 82), ('enamel', 80), ('paper', 70)): Image.fromarray(np.clip(globals()[n](), 0, 255).astype('u1')).save(f'{o}/{n}.webp', quality=q, method=6)
