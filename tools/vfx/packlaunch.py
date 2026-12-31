"""Кадры старта для окна наблюдения: python packlaunch.py <game/art> <smoke-v|smoke-s|smoke-h>=<файл .npz>…

Каждый файл — 40 кадров 320×320 (10 колонок) в трёх серых плоскостях: непрозрачность, свет, корень из жара.
"""
import sys
import os
import numpy as np
from PIL import Image

N, C, Z, LK, EK = 40, 10, 320, 1.35, 7.


def main(out, *pairs):
    for name, src in (p.split('=', 1) for p in pairs):
        F = np.load(src)['F'].astype('f4')[:N]; rows = -(-N // C); S = np.zeros((3, rows * Z, C * Z), 'u1')
        x = np.arange(F.shape[1]) + .5; e = np.clip(np.minimum(x, F.shape[1] - x) / (F.shape[1] * .05), 0, 1) ** 1.2      # боковые края гаснут, верх и низ нет
        for i in range(N):
            f = F[i] * e[None, :, None]; P = (f[..., 0], f[..., 1] / LK, np.sqrt(np.clip(f[..., 2], 0, EK) / EK))
            for j, p in enumerate(P):
                r, c = divmod(i, C); S[j, r * Z:(r + 1) * Z, c * Z:(c + 1) * Z] = (np.asarray(Image.fromarray(np.clip(p, 0, 1).astype('f4')).resize((Z, Z), Image.LANCZOS)).clip(0, 1) * 255 + .5).astype('u1')
        im = Image.fromarray(S.reshape(-1, C * Z)).convert('RGB'); f = f'{out}/{name}.webp'; im.save(f, quality=80, method=6); print(name, im.size, os.path.getsize(f) // 1024, 'КБ')


main(*sys.argv[1:])
