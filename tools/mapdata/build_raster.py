"""Растровая подложка: тайлы местности, обзорная карта, ночные огни.

Источники: NASA Blue Marble (с тенями рельефа) и Black Marble в проекции Web Mercator.
Цвета приводятся к палитре тактической карты, вода внутри тайлов закрашивается сушей
(контуры воды рисует движок поверх, поэтому берега остаются чёткими на любом масштабе).
"""
import os
import pickle
import sys
import time
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import rasterio.features
import shapely
from affine import Affine
from PIL import Image
from scipy import ndimage as ndi

from common import *

BM = f'{SRC}/dl/bm/package/tiles'
NB = f'{SRC}/dl/nb/package/tiles'
CELL = W // 64
TX0, TX1, TY0, TY1 = 17, 33, 4, 13          # тайлы z5 (по 32768 юнитов)
TS = 32768


def mosaic(root, z, px0, py0, w, h, mode='RGB'):
    """Кусок мозаики в пикселях масштаба z."""
    n = 2 ** z
    im = Image.new(mode, (w, h))
    for tx in range(px0 // 256, (px0 + w - 1) // 256 + 1):
        for ty in range(max(0, py0 // 256), min(n - 1, (py0 + h - 1) // 256) + 1):
            f = f'{root}/{z}/{tx % n}/{ty}.jpeg'
            if os.path.exists(f):
                im.paste(Image.open(f).convert(mode), (tx * 256 - px0, ty * 256 - py0))
    return np.asarray(im)


_cells = None


def water_mask(ux0, uy0, upp, w, h, grow=0):
    global _cells
    if _cells is None:
        _cells = pickle.load(open(f'{SRC}/water_cells.pkl', 'rb'))
    shp = []
    for cx in range(int(ux0 // CELL), int((ux0 + w * upp) // CELL) + 1):
        for cy in range(int(uy0 // CELL), int((uy0 + h * upp) // CELL) + 1):
            k = _cells.get((cx, cy))
            if k:
                g = shapely.get_parts(shapely.from_wkb(k))
                g = g[shapely.area(g) * km_per_unit((cy + .5) * CELL) ** 2 > 1.5]     # пруды остаются на снимке
                g = shapely.clip_by_rect(g, cx * CELL - 2, cy * CELL - 2, (cx + 1) * CELL + 2, (cy + 1) * CELL + 2)
                shp += [q for q in g if not q.is_empty]
    if not shp:
        return np.zeros((h, w), dtype=np.uint8)
    tr = Affine(upp, 0, ux0, 0, upp, uy0)
    m = rasterio.features.rasterize(shp, out_shape=(h, w), transform=tr, fill=0, default_value=1, dtype='uint8', all_touched=grow > 0)
    if grow > 1:
        m = ndi.binary_dilation(m, iterations=grow - 1).astype(np.uint8)
    return m


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * t[..., None]


C = {k: np.array(v, dtype=np.float32) for k, v in dict(
    forest=(57, 75, 57), forest2=(71, 90, 68), field=(103, 107, 83), field2=(114, 113, 89), dry=(124, 119, 94), sand=(138, 131, 106),
    rock=(108, 109, 99), snow=(186, 194, 193)).items()}

_rel = None


def relief(px0, py0, w, h):
    """Тени рельефа (Shaded Relief, 2') в пикселях z7: 1 — ровно, <1 — тень, >1 — свет."""
    global _rel
    if _rel is None:
        Image.MAX_IMAGE_PIXELS = None
        a = np.asarray(Image.open(f'{SRC}/bmd/mpl_toolkits/basemap_data/shadedrelief.jpg').convert('L')).astype(np.float32)
        _rel = np.concatenate([a, a[:, :1200]], 1)
    H, W0 = 5400, 10800
    x = ((np.arange(w) + px0 + .5) * 32 / W) * W0 - .5
    n = 1 - 2 * ((np.arange(h) + py0 + .5) * 32) / W
    lat = np.degrees(np.arctan(np.sinh(np.pi * n)))
    y = (90 - lat) / 180 * H - .5
    x0, y0 = int(x[0]) - 24, int(y[0]) - 24
    sub = _rel[max(0, y0):int(y[-1]) + 26, x0:int(x[-1]) + 26]
    # крупные тона (цвет низин и гор) убираем, оставляем форму склонов
    lo = ndi.gaussian_filter(sub, 7)
    d = ndi.gaussian_filter(sub, .7) - lo
    sd = np.sqrt(ndi.gaussian_filter(d * d, 14))
    d = d / (sd + 5.5)                                   # равнины чуть усиливаем, горы сдерживаем
    yy, xx = np.meshgrid(y - max(0, y0), x - x0, indexing='ij')
    return ndi.map_coordinates(d, [yy, xx], order=3, mode='nearest')


def grade(rgb, rel, mt):
    """Приведение спутниковых цветов к палитре карты. rgb — float32 0..255, mt — гористость 0..1."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    L = .3 * r + .59 * g + .11 * b
    sm = lambda v, s: ndi.gaussian_filter(v, s)
    R1, G1, B1 = sm(r, 2.2), sm(g, 2.2), sm(b, 2.2)
    Ls = sm(L, 1.35)
    Lm = sm(L, 4.0)
    mx, mn = np.maximum(np.maximum(R1, G1), B1), np.minimum(np.minimum(R1, G1), B1)
    sat = (mx - mn) / np.maximum(mx, 1)
    warm = (R1 - G1) / np.maximum(Lm, 8)              # >0 — сухая/голая земля
    f = 1 - smooth(39, 57, .8 * Ls + .2 * Lm)          # лес
    f = np.maximum(f, smooth(-.10, -.26, warm) * (1 - smooth(60, 84, Lm)) * .3)
    d = smooth(80, 122, Lm) * smooth(-.04, .14, warm)  # степь -> сухая земля
    s = smooth(130, 180, Lm) * smooth(.02, .2, warm)
    base = mix(np.broadcast_to(C['field2'], rgb.shape), C['field'], smooth(98, 62, Lm))
    base = mix(base, C['dry'], d)
    base = mix(base, C['sand'], s)
    fc = mix(np.broadcast_to(C['forest2'], rgb.shape), C['forest'], smooth(46, 22, Ls))
    base = mix(base, fc, f)
    grey = smooth(.24, .08, sat) * smooth(66, 112, Lm)
    base = mix(base, C['rock'], grey * .85)
    base = mix(base, C['snow'], smooth(.16, .05, sat) * smooth(140, 205, Ls))
    # лёгкая фактура снимка + рельеф
    hp = np.clip(sm(L, .6) / np.maximum(sm(L, 9), 6), .5, 1.7)
    lp = np.clip(Lm / np.maximum(sm(L, 48), 6), .6, 1.5)
    k = hp ** (.2 + .5 * mt + .15 * np.clip(grey + smooth(120, 200, Ls), 0, 1) * (1 - mt)) * lp ** .14
    k = k * (1 + np.clip(rel, -2.2, 2.2) * (.105 - .03 * mt))
    out = base * k[..., None]
    tint = np.stack([R1, G1, B1], -1) / np.maximum(.3 * R1 + .59 * G1 + .11 * B1, 6)[..., None]
    out = out * (1 + (np.clip(tint, .6, 1.6) - 1) * .07)
    return np.clip(out, 0, 255)


def inpaint(rgb, mask):
    """Закрашивает воду цветом ближайшей суши (нормированная свёртка + ближайший сосед)."""
    if not mask.any():
        return rgb
    if mask.all():
        return np.broadcast_to(np.array([70, 78, 60], dtype=np.float32), rgb.shape).copy()
    idx = ndi.distance_transform_edt(mask, return_distances=False, return_indices=True)
    near = rgb[idx[0], idx[1]]
    sm = np.stack([ndi.gaussian_filter(near[..., i], 3) for i in range(3)], -1)
    d = ndi.distance_transform_edt(mask)
    t = np.clip(d / 4, 0, 1)
    out = rgb.copy()
    m = mask.astype(bool)
    out[m] = (near * (1 - t[..., None]) + sm * t[..., None])[m]
    return out


_elev = None


def sample_elev(a, px, py, w, h, upp=32):
    """Билинейная выборка сетки 256 юнитов/пиксель."""
    x = ((np.arange(w) + px + .5) * upp) / 256 - .5
    y = ((np.arange(h) + py + .5) * upp) / 256 - .5
    yy, xx = np.meshgrid(y, x, indexing='ij')
    return ndi.map_coordinates(a, [yy, xx], order=1, mode='nearest')


def mountains(px, py, w, h, upp=32):
    global _elev
    if _elev is None:
        e = np.maximum(np.load(f'{SRC}/elev4096.npy')[900:3400, :], 0)
        rg = ndi.maximum_filter(e, 7) - ndi.minimum_filter(e, 7)
        _elev = np.zeros((4096, e.shape[1]), np.float32)
        _elev[900:3400] = ndi.gaussian_filter(rg, 2)
    return smooth(140, 620, sample_elev(_elev, px, py, w, h, upp))


def patch(ux0, uy0, w, h, pad=96):
    """Готовая земля w×h пикселей (32 юнита на пиксель) от юнитов ux0, uy0."""
    px, py = int(ux0 // 32) - pad, int(uy0 // 32) - pad
    a = mosaic(BM, 7, px, py, w + 2 * pad, h + 2 * pad).astype(np.float32)
    m = water_mask(px * 32, py * 32, 32, w + 2 * pad, h + 2 * pad, grow=2)
    a = inpaint(a, m)
    g = grade(a, relief(px, py, w + 2 * pad, h + 2 * pad), mountains(px, py, w + 2 * pad, h + 2 * pad))
    return g[pad:-pad, pad:-pad], m[pad:-pad, pad:-pad]


TILES = os.path.join(os.path.dirname(OUT), 'tiles')
SEA = [(-6000, (50, 78, 94)), (-3000, (56, 87, 103)), (-1200, (62, 95, 110)), (-200, (73, 109, 123)), (-60, (79, 116, 130)), (0, (86, 124, 136))]


_sea = None


def sea_shade(px, py, w, h, upp):
    """0..1: глубина (1 — мелко)."""
    global _sea
    if _sea is None:
        _sea = ndi.gaussian_filter(np.minimum(np.load(f'{SRC}/elev4096.npy'), 0), 5)
    e = np.minimum(sample_elev(_sea, px, py, w, h, upp), 0)
    return np.interp(e, [k for k, _ in SEA], [0, .18, .34, .66, .84, 1.0]).astype(np.float32)


def sea_color(t):
    ks = [0, .18, .34, .66, .84, 1.0]
    return np.stack([np.interp(t, ks, [c[i] for _, c in SEA]) for i in range(3)], -1)


def tile_job(a):
    tx, ty, need = a
    ux, uy = tx * TS, ty * TS
    g, _ = patch(ux, uy, 1024, 1024)
    u8 = np.round(g).astype(np.uint8)
    im = Image.fromarray(u8)
    if need:
        im.save(f'{TILES}/t_{tx}_{ty}.webp', quality=89, method=4)
    # обзор: уменьшение в 4 раза + вода
    small = np.asarray(im.resize((256, 256), Image.BOX)).astype(np.float32)
    m = water_mask(ux, uy, 32, 1024, 1024).astype(np.float32)
    # за пределами игровой карты векторной воды нет — берём море со снимка
    yy, xx = np.mgrid[0:1024, 0:1024]
    lx, ly = xx * 32 + ux, yy * 32 + uy
    out = (lx < (fx(LON0) // CELL) * CELL) | (ly > (fy(LAT0) // CELL + 1) * CELL) | (ly < (fy(LAT1) // CELL) * CELL) | (lx > (fx(LON1) // CELL + 1) * CELL)
    if out.any():
        raw = mosaic(BM, 7, tx * 1024, ty * 1024, 1024, 1024).astype(np.float32)
        blue = ndi.median_filter(((raw[..., 2] > raw[..., 0] * 1.45) & (raw[..., 2] > raw[..., 1] * 1.12)).astype(np.uint8), 5)
        m = np.where(out, blue, m)
    m = m.reshape(256, 4, 256, 4).mean((1, 3))
    sea = sea_color(sea_shade(tx * 256, ty * 256, 256, 256, 128))
    small = small * (1 - m[..., None]) + sea * m[..., None]
    return tx, ty, np.round(small).astype(np.uint8)


def terrain():
    reg = np.load(f'{SRC}/regiongrid.npy') > 0
    gx0, gy0 = int(fx(LON0) // 256), int(fy(LAT1) // 256)
    near = ndi.binary_dilation(reg, iterations=16)
    jobs = []
    for tx in range(TX0, TX1):
        for ty in range(TY0, TY1):
            x0, y0 = tx * 128 - gx0, ty * 128 - gy0
            sub = near[max(0, y0):max(0, y0 + 128), max(0, x0):max(0, x0 + 128)]
            jobs.append((tx, ty, bool(sub.size and sub.any())))
    os.makedirs(TILES, exist_ok=True)
    ov = np.zeros(((TY1 - TY0) * 256, (TX1 - TX0) * 256, 3), np.uint8)
    with ProcessPoolExecutor(4) as ex:
        for tx, ty, s in ex.map(tile_job, sorted(jobs, key=lambda j: -j[2]), chunksize=2):
            ov[(ty - TY0) * 256:(ty - TY0 + 1) * 256, (tx - TX0) * 256:(tx - TX0 + 1) * 256] = s
    Image.fromarray(ov).save(f'{TILES}/overview.webp', quality=86, method=5)
    save('tiles.json', dict(ts=TS, x0=TX0, x1=TX1, y0=TY0, y1=TY1, have=[f'{a}_{b}' for a, b, n in jobs if n]))


def aux():
    """Глубины моря (256 юнитов/пиксель) и ночные огни (64 юнита/пиксель, четыре листа)."""
    w, h = (TX1 - TX0) * 128, (TY1 - TY0) * 128
    d = sea_shade(TX0 * 128, TY0 * 128, w, h, 256)
    Image.fromarray(np.round(ndi.gaussian_filter(d, 1.2) * 255).astype(np.uint8)).save(f'{TILES}/depth.webp', quality=80)
    a = mosaic(NB, 6, TX0 * 512, TY0 * 512, (TX1 - TX0) * 512, (TY1 - TY0) * 512).astype(np.float32)
    lt = night(a)
    H, W2 = lt.shape
    for i in range(2):
        for j in range(2):
            q = lt[j * H // 2:(j + 1) * H // 2, i * W2 // 2:(i + 1) * W2 // 2]
            Image.fromarray(q).save(f'{TILES}/night_{i}{j}.webp', quality=72, method=5)


def night(a):
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    v = .55 * r + .45 * g - .62 * b                     # тёплый свет минус синий фон
    v = np.clip((v - 6) / 135, 0, 1) ** .72
    v = np.maximum(v, smooth(150, 235, np.minimum(r, g)) * smooth(1.0, 1.25, r / np.maximum(b, 1)))
    v = np.maximum(v * .82, ndi.gaussian_filter(v, 1.1) * 1.05)
    return np.round(np.clip(v, 0, 1) * 255).astype(np.uint8)


def ref(out):
    """Подложка рядом с образцом ref.jpg: нужно только при настройке цвета."""
    x0, y0, x1, y1 = fx(27.8328), fy(51.2394), fx(33.0458), fy(49.3661)
    w, h = round((x1 - x0) / 32), round((y1 - y0) / 32)
    g, m = patch(x0, y0, w, h)
    wm = water_mask(x0, y0, 16, w * 2, h * 2)
    g = np.asarray(Image.fromarray(g.astype(np.uint8)).resize((w * 2, h * 2), Image.BICUBIC))
    o = np.where(wm[..., None] > 0, np.array([84, 123, 134]), g).astype(np.uint8)
    r = np.asarray(Image.open(f'{SRC}/ref.jpg').convert('RGB').resize((w * 2, h * 2)))
    Image.fromarray(np.concatenate([o, r], 0)).save(out, quality=92)


if __name__ == '__main__':
    t = time.time()
    what = sys.argv[1] if len(sys.argv) > 1 else 'all'
    if what == 'ref':
        ref(sys.argv[2])
    if what in ('all', 'aux'):
        aux()
        print('aux', round(time.time() - t, 1))
    if what in ('all', 'terrain'):
        terrain()
        print('terrain', round(time.time() - t, 1))
