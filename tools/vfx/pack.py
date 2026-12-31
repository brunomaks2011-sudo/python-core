"""Упаковка кадров для игры: python pack.py <папка с npz> <game/fx>. На каждую сцену — одна серая картинка из трёх плоскостей (непрозрачность, свет, жар)."""
import sys
import os
import numpy as np
from PIL import Image

COLS = dict(boom=8, puff=4, dirt=8, air=8, fire=6, pad=8)


def main(src, dst):
    os.makedirs(dst, exist_ok=True)
    for k, c in COLS.items():
        f = np.load(f'{src}/{k}.npz')['fr'].astype('f4'); n, h, w, _ = f.shape
        x, y = np.arange(w) + .5, np.arange(h) + .5; m = .07 if k != 'fire' else .05
        fade = lambda p, s: np.clip(np.minimum(p, s - p) / (s * m), 0, 1) ** 1.3
        e = np.outer(fade(y, h) if k not in ('fire',) else np.clip((h - y) / (h * .03), 0, 1) * np.clip(y / (h * .16), 0, 1), fade(x, w))[None]
        A, L, E = f[..., 0] * e, f[..., 1] * e, np.sqrt(np.clip((f[..., 2] + .5 * f[..., 3]) * e, 0, 4) / 4)
        rows = -(-n // c); out = np.zeros((3, rows * h, c * w), 'f4')
        for i in range(n):
            r, q = divmod(i, c)
            for j, P in enumerate((A, L, E)): out[j, r * h:(r + 1) * h, q * w:(q + 1) * w] = P[i]
        im = Image.fromarray((np.clip(out.reshape(-1, c * w), 0, 1) * 255 + .5).astype('u1')).convert('RGB')
        im.save(f'{dst}/{k}.webp', quality=74, method=6); print(k, im.size, os.path.getsize(f'{dst}/{k}.webp') // 1024, 'КБ')


main(*sys.argv[1:3])
