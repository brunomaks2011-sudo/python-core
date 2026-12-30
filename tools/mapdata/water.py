"""Моря, озёра, водохранилища и широкие реки (полигоны OSM через geo-maps).

Результат — water_cells.pkl: {(cx, cy): wkb} с объединёнными полигонами по ячейкам.
"""
import pickle
import sys
import time
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import shapely
from shapely.geometry import Polygon, box

from common import *

CELL = W // 64           # ячейка нарезки (z6)
PAD = 1.0                # нахлёст, чтобы не было щелей между ячейками


def to_units(ring):
    a = np.asarray(ring, dtype=float)[:, :2]
    lon = np.where(a[:, 0] < -100, a[:, 0] + 360, a[:, 0])
    lat = np.clip(a[:, 1], -85, 84.9)
    return np.column_stack([(lon + 180) / 360 * W, (1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * W])


def polys_of(g):
    if g.is_empty:
        return []
    if g.geom_type == 'Polygon':
        return [g]
    return [q for x in getattr(g, 'geoms', []) for q in polys_of(x)]


def split(g, cx0, cy0, cx1, cy1, out):
    """Рекурсивная нарезка большого полигона на ячейки сетки."""
    c = shapely.clip_by_rect(g, cx0 * CELL - 200, cy0 * CELL - 200, cx1 * CELL + 200, cy1 * CELL + 200)
    if c.is_empty:
        return
    if cx1 - cx0 == 1 and cy1 - cy0 == 1:
        out[(cx0, cy0)] = c
        return
    if cx1 - cx0 >= cy1 - cy0:
        m = (cx0 + cx1) // 2
        split(c, cx0, cy0, m, cy1, out)
        split(c, m, cy0, cx1, cy1, out)
    else:
        m = (cy0 + cy1) // 2
        split(c, cx0, cy0, cx1, m, out)
        split(c, cx0, m, cx1, cy1, out)


def ocean_cells(p, C):
    """Океан: берём нужные широты, режем отдельно восточный и сдвинутый западный край."""
    res = {}
    for l0, l1, sh in ((LON0 - 6, 180.0, 0), (-180.0, LON1 - 360 + 6, 360)):
        q = (l0, LAT0 - 4, l1, LAT1 + 3)
        holes = []
        for h in p[1:]:
            a = np.asarray(h)[:, :2]
            if a[:, 0].max() > q[0] and a[:, 0].min() < q[2] and a[:, 1].max() > q[1] and a[:, 1].min() < q[3]:
                holes.append(a)
        g = shapely.clip_by_rect(Polygon(np.asarray(p[0])[:, :2], holes), *q)
        rr = []
        for f in polys_of(g):
            t = []
            for rg in [f.exterior, *f.interiors]:
                b = np.asarray(rg.coords)[:, :2]
                t.append(np.column_stack([(b[:, 0] + sh + 180) / 360 * W,
                                          (1 - np.arcsinh(np.tan(np.radians(b[:, 1]))) / np.pi) / 2 * W]))
            rr.append(Polygon(t[0], t[1:]))
        for f in rr:
            o = {}
            if not f.is_valid:
                f = shapely.make_valid(f)
            split(f, *C, o)
            for k, v in o.items():
                res.setdefault(k, []).extend(polys_of(v))
    return res


def cell_job(a):
    cx, cy, w = a
    g = shapely.from_wkb(w)
    bad = ~shapely.is_valid(g)
    if bad.any():
        g[bad] = shapely.make_valid(g[bad])
    u = shapely.union_all(shapely.buffer(g, 0.7, quad_segs=1))
    return cx, cy, shapely.to_wkb(u)


def run():
    t = time.time()
    keep = pickle.load(open(f'{SRC}/wb_keep.pkl', 'rb'))
    ocean = max(keep, key=lambda p: sum(map(len, p)))
    X0, X1, Y0, Y1 = fx(LON0), fx(LON1), fy(LAT1), fy(LAT0)
    C = (int(X0 // CELL), int(Y0 // CELL), int(X1 // CELL) + 1, int(Y1 // CELL) + 1)
    oc = ocean_cells(ocean, C)
    print('ocean cells', len(oc), round(time.time() - t, 1), flush=True)
    P = []
    for p in keep:
        if p is ocean:
            continue
        u = to_units(p[0])
        lo, hi = u.min(0), u.max(0)
        if hi[0] < X0 or lo[0] > X1 or hi[1] < Y0 or lo[1] > Y1 or hi[0] - lo[0] > W / 8:
            continue
        P.append(Polygon(u, [to_units(h) for h in p[1:] if len(h) > 3]))
    P = np.array(P, dtype=object)
    print('polys', len(P), round(time.time() - t, 1), flush=True)
    tree = shapely.STRtree(P)
    jobs = []
    for cx in range(C[0], C[2]):
        for cy in range(C[1], C[3]):
            pad = CELL * 0.1
            idx = tree.query(box(cx * CELL - pad, cy * CELL - pad, (cx + 1) * CELL + pad, (cy + 1) * CELL + pad))
            L = list(P[idx]) + oc.get((cx, cy), [])
            if L:
                jobs.append((cx, cy, shapely.to_wkb(np.array(L, dtype=object))))
    jobs.sort(key=lambda j: -len(j[2]))
    print('cells', len(jobs), round(time.time() - t, 1), flush=True)
    cells = {}
    with ProcessPoolExecutor(4) as ex:
        for cx, cy, w in ex.map(cell_job, jobs, chunksize=1):
            cells[(cx, cy)] = w
    print('union', round(time.time() - t, 1), sum(map(len, cells.values())) / 1e6, 'MB wkb')
    pickle.dump(cells, open(f'{SRC}/water_cells.pkl', 'wb'))


if __name__ == '__main__':
    sys.setrecursionlimit(10000)
    run()
