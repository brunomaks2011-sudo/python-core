"""Сборка векторных данных карты: game/data/map.json, places.json, water.json, grid.json."""
import sys
import time

import numpy as np
import rasterio.features
import shapely
from affine import Affine
from shapely.geometry import Polygon

import cities
import foreign
import lines
import regions
import water_pack
from common import *
from names import REGIONS

T0 = time.time()


def log(*a):
    print(f'[{time.time() - T0:5.1f}]', *a, flush=True)


def pack_lines(L):
    """[(класс, точки)] -> {k: [число линий], d: base64}, сгруппировано по классу."""
    pk = Packer()
    cls = []
    for k, p in L:
        cls.append(k)
        pk.line(p)
    return dict(k=''.join(str(c) for c in cls), d=pk.b64())


def rle(a):
    """Строки сетки: пары (значение, длина) varint -> base64."""
    pk = Packer()
    for row in a:
        idx = np.flatnonzero(np.diff(row)) + 1
        st = np.concatenate([[0], idx, [len(row)]])
        pk.uint(len(st) - 1)
        for i in range(len(st) - 1):
            pk.uint(int(row[st[i]]))
            pk.uint(int(st[i + 1] - st[i]))
    return pk.b64()


def region_polys(R, SA, RR):
    """Полигоны регионов в юнитах, собранные из упрощённых дуг."""
    out = []
    for i in range(len(R)):
        ps = []
        for refs in RR.get(i + 1, []):
            pts = []
            for r in refs:
                a = SA[r] if r >= 0 else SA[~r][::-1]
                pts += a if not pts else a[1:]
            if len(pts) > 3:
                p = Polygon(pts)
                ps.append(p if p.is_valid else shapely.make_valid(p))
        # вложенные кольца — дырки (Москва в области и т. п.)
        g = None
        for p in sorted(ps, key=lambda p: -p.area):
            if g is None:
                g = p
            elif g.contains(p.representative_point()):
                g = g.difference(p)
            else:
                g = g.union(p)
        out.append(g)
    return out


def label_spot(g):
    """Точка подписи: внутри самого большого полигона, подальше от краёв."""
    ps = [g] if g.geom_type == 'Polygon' else [p for p in g.geoms if p.geom_type == 'Polygon']
    p = max(ps, key=lambda q: q.area)
    c = shapely.maximum_inscribed_circle(shapely.simplify(p, 60), tolerance=80)
    a, b = list(c.coords)[0], list(c.coords)[1]
    return round(a[0]), round(a[1]), round(((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) ** .5)


def split_rivers(riv, near=95, gap=420):
    """Осевые линии внутри широких рек получают класс +4: вблизи вместо них видны полигоны.

    Рядом с прудами и старицами линия остаётся, в разрыве между двумя плёсами тоже.
    """
    P = water_pack.load()
    k2 = np.array([km_per_unit(y) ** 2 for y in shapely.get_y(shapely.centroid(P))])
    A, per = shapely.area(P), shapely.length(P)
    river = (A * k2 > 20) | ((per ** 2 / (4 * np.pi * A) > 5) & (per > 800))
    tree = shapely.STRtree(P)
    out = []

    def put(geom, k):
        for q in lines.lines_of([geom]):
            c = quant(q.coords)
            if len(c) > 1 and (q.length > 60 or k > 3):
                out.append((k, c))
    for k, p in riv:
        l = shapely.LineString(p)
        idx = tree.query(l, predicate='dwithin', distance=near)
        if not len(idx) or k == 3:
            out.append((k, p))
            continue
        x0, y0, x1, y1 = l.bounds
        loc = shapely.clip_by_rect(P[idx], x0 - 400, y0 - 400, x1 + 400, y1 + 400)
        water = shapely.buffer(shapely.union_all(loc), 12, quad_segs=2)
        zone = shapely.union_all([water, *shapely.buffer(loc[river[idx]], near, quad_segs=2)])
        hide = [l.intersection(water)]
        show = [l.difference(zone)]
        body = shapely.get_parts(water)
        for q in lines.lines_of([l.intersection(zone).difference(water)]):
            a, b = (int(np.argmin(shapely.distance(body, shapely.Point(q.coords[e])))) for e in (0, -1))
            bridge = q.length < gap and a != b and max(shapely.distance(body[a], shapely.Point(q.coords[0])), shapely.distance(body[b], shapely.Point(q.coords[-1]))) < 2
            if bridge:
                # заводим концы внутрь полигонов, чтобы не осталось просвета
                out.append((k, quant(q.coords)))
            else:
                hide.append(q)
        put(shapely.line_merge(shapely.union_all(shapely.set_precision(np.array(hide, dtype=object), .01))), k + 4)
        for g in show:
            put(g, k)
    return [(k, c) for k, c in out if len(c) > 1]


def river_layer(zone, ua):
    riv, labels = lines.rivers(zone, ua)
    return split_rivers(riv), labels


def main():
    R, SA, meta, arcs, rings, RR = regions.build()
    G = region_polys(R, SA, RR)
    zone, ua = lines.interest()
    log('регионы', len(R))
    regs = []
    for r, g in zip(R, G):
        n = REGIONS[r['code']]
        x, y, rad = label_spot(g)
        b = [round(v) for v in g.bounds]
        k = km_per_unit(g.centroid.y)
        regs.append([r['code'], 0 if r['side'] == 'ua' else 1, n[0], n[1], n[2], n[3], x, y, rad, b, round(g.area * k * k)])
    C = cities.build(R)
    log('города', len(C))
    water_pack.write()
    log('вода')
    riv, rlab = river_layer(zone, ua)
    lks = lines.lakes(ua)
    rds = lines.roads(zone)
    rls = lines.rails(zone)
    urb = lines.urban(zone)
    log('линии', len(riv), len(rds), len(rls), len(urb))
    save('map.json', dict(
        W=W, box=[LON0, LON1, LAT0, LAT1], regions=regs, arcKinds=''.join(map(str, meta)), arcs=arcs, rings=rings,
        rivers=pack_lines(riv), roads=pack_lines(rds), rails=pack_lines(rls), urban=pack_lines([(0, p) for p in urb])))
    f = [[n, round(fx(lo + (360 if lo < -100 else 0))), round(fy(la)), k] for n, la, lo, k in foreign.CITIES]
    co = [[n, round(fx(lo + (360 if lo < -100 else 0))), round(fy(la))] for n, la, lo in foreign.COUNTRIES]
    se = [[n, round(fx(lo + (360 if lo < -100 else 0))), round(fy(la)), k] for n, la, lo, k in foreign.SEAS]
    save('places.json', dict(
        # id, регион, столица, население, x, y, имя рус., имя укр. (если отличается)
        cities=[[c['id'], c['reg'], c['cap'], c['pop'], c['x'], c['y'], c['ru']] + ([c['uk']] if c['side'] == 'ua' and c['uk'] != c['ru'] else []) for c in C],
        rivers=rlab, lakes=lks, foreign=f, countries=co, seas=se))
    # сетка регионов для симуляции: 1 ячейка = 256 юнитов
    cell = 256
    gx0, gx1 = int(fx(LON0) // cell), int(fx(LON1) // cell) + 1
    gy0, gy1 = int(fy(LAT1) // cell), int(fy(LAT0) // cell) + 1
    tr = Affine(cell, 0, gx0 * cell, 0, cell, gy0 * cell)
    a = rasterio.features.rasterize([(g, i + 1) for i, g in enumerate(G)], out_shape=(gy1 - gy0, gx1 - gx0), transform=tr, fill=0, dtype='uint8', all_touched=False)
    log('сетка', a.shape, 'регионов в сетке', len(np.unique(a)) - 1)
    np.save(f'{SRC}/regiongrid.npy', a)
    return a, (gx0, gy0, cell)


def elevation(gx0, gy0, w, h):
    """Высоты по Terrarium z4 (256 юнитов на пиксель), усреднённые 4x4; шаг 40 м."""
    from PIL import Image
    import os
    base = f'{SRC}/dl/sundown/package/data/geo/dem/4'
    out = np.zeros((4096, 4096 + 1024), dtype=np.float32)
    for tx in range(16):
        for ty in range(16):
            for ext in ('png', 'webp'):
                f = f'{base}/{tx}/{ty}.{ext}'
                if os.path.exists(f):
                    q = np.asarray(Image.open(f).convert('RGB')).astype(np.float32)
                    out[ty * 256:ty * 256 + 256, tx * 256:tx * 256 + 256] = q[..., 0] * 256 + q[..., 1] + q[..., 2] / 256 - 32768
    out[:, 4096:] = out[:, :1024]
    a = out[gy0:gy0 + h, gx0:gx0 + w]
    H, W4 = h // 4, w // 4
    b = np.maximum(a[:H * 4, :W4 * 4], 0).reshape(H, 4, W4, 4)
    mean = b.mean((1, 3))
    rough = b.max((1, 3)) - b.min((1, 3))
    return np.clip(np.round(mean / 40), 0, 255).astype(np.uint8), np.clip(np.round(rough / 20), 0, 255).astype(np.uint8), out


if __name__ == '__main__':
    import base64
    a, (gx0, gy0, cell) = main()
    el, ro, full = elevation(gx0, gy0, a.shape[1], a.shape[0])
    np.save(f'{SRC}/elev4096.npy', full)
    log('высоты', el.shape, 'макс', el.max() * 40, 'м, перепад макс', ro.max() * 20)
    save('grid.json', dict(cell=cell, x0=gx0, y0=gy0, w=a.shape[1], h=a.shape[0], reg=rle(a), ew=el.shape[1], eh=el.shape[0],
                           elev=base64.b64encode(el.tobytes()).decode(), rough=base64.b64encode(ro.tobytes()).decode()))
    log('готово')
