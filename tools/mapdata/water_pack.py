"""Смыкание разрывов, сглаживание, фильтрация и упаковка водных полигонов в game/data/water.json.

Берега в исходнике привязаны к сетке ~0,01°, а русла порваны на куски. Поэтому сначала смыкаем
разрывы, затем убираем ступеньки и скругляем берег.
"""
import pickle
import time
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import shapely
from shapely.geometry import Polygon, box

from common import *
from water import CELL, PAD, polys_of


def chaikin(ring, n=2):
    """Скругление замкнутого кольца срезанием углов."""
    a = np.asarray(ring, dtype=float)[:-1, :2]
    for _ in range(n):
        b = np.roll(a, -1, 0)
        q = np.empty((len(a) * 2, 2))
        q[0::2] = a * .75 + b * .25
        q[1::2] = a * .25 + b * .75
        a = q
    return np.vstack([a, a[:1]])


def bridge(u, r):
    """Участки, которые появляются при смыкании радиусом r."""
    c = shapely.buffer(shapely.buffer(u, r, quad_segs=3), -r, quad_segs=3)
    add = shapely.get_parts(shapely.difference(c, u))
    return add[shapely.area(add) > 30]


def close_gaps(P, r=20, far=34):
    """Смыкает разрывы русел. Перемычки между двумя большими водоёмами (косы, перешейки) не трогает."""
    u = shapely.union_all(P)
    add = bridge(u, r)
    small = P[shapely.is_empty(shapely.buffer(shapely.simplify(P, 8), -45))]
    if len(add) and len(small):
        i = np.unique(shapely.STRtree(small).query(add, predicate='dwithin', distance=1.0)[0])
        u = shapely.union_all([u, *shapely.buffer(add[i], .8, quad_segs=1)])
    # второй проход, пошире: только между двумя вытянутыми полигонами
    Q = np.array(polys_of(u), dtype=object)
    long = Q[shapely.length(Q) ** 2 / (4 * np.pi * np.maximum(shapely.area(Q), 1)) > 5]
    add = bridge(u, far)
    if len(add) and len(long) > 1:
        hit = shapely.STRtree(long).query(add, predicate='dwithin', distance=1.0)[0]
        n = np.bincount(hit, minlength=len(add))
        u = shapely.union_all([u, *shapely.buffer(add[n > 1], .8, quad_segs=1)])
    return polys_of(u)


def cell_job(a):
    (cx, cy), w, tol, lake, isle, fin = a
    k2 = km_per_unit((cy + .5) * CELL) ** 2
    P = np.array([p for p in polys_of(shapely.from_wkb(w)) if p.area * k2 > .12], dtype=object)
    if not len(P):
        return (cx, cy), []
    b = box(cx * CELL - PAD, cy * CELL - PAD, (cx + 1) * CELL + PAD, (cy + 1) * CELL + PAD)
    rings = []
    for p in close_gaps(P):
        x0, y0, x1, y1 = p.bounds
        area = p.area * k2
        onedge = x0 <= cx * CELL - 90 or x1 >= (cx + 1) * CELL + 90 or y0 <= cy * CELL - 90 or y1 >= (cy + 1) * CELL + 90
        if area < lake and not (onedge and area > lake * .4):
            continue
        for s in polys_of(shapely.simplify(p, tol, preserve_topology=True)):
            s = Polygon(chaikin(s.exterior.coords), [chaikin(h.coords) for h in s.interiors if Polygon(h).area * k2 > isle])
            s = shapely.simplify(s, fin)
            if not s.is_valid:
                s = shapely.make_valid(s)
            for q in polys_of(shapely.intersection(s, b)):
                if q.area * k2 < lake * .25:
                    continue
                ex = quant(q.exterior.coords)
                if len(ex) < 4:
                    continue
                hs = [quant(h.coords) for h in q.interiors if Polygon(h).area * k2 > isle * .5]
                rings.append([ex, *[h for h in hs if len(h) > 3]])
    return (cx, cy), rings


def pack(tol=6.0, lake=1.8, isle=1.5, fin=2.3, verbose=True):
    cells = pickle.load(open(f'{SRC}/water_cells.pkl', 'rb'))
    jobs = sorted(((k, w, tol, lake, isle, fin) for k, w in cells.items()), key=lambda j: -len(j[1]))
    with ProcessPoolExecutor(4) as ex:
        simp = dict(ex.map(cell_job, jobs, chunksize=1))
    pk = Packer()
    index = []
    nv = np_ = top = 0
    for (cx, cy), rings in sorted(simp.items()):
        if not rings:
            continue
        index.append([cx, cy])
        pk.uint(len(rings))
        v = 0
        for r in rings:
            pk.uint(len(r))
            np_ += 1
            for q in r:
                pk.line(q[:-1])
                v += len(q) - 1
        nv += v
        top = max(top, v)
    b64 = pk.b64()
    if verbose:
        print('cells', len(index), 'polys', np_, 'verts', nv, 'max in cell', top, 'b64 MB', round(len(b64) / 1e6, 2), flush=True)
    return index, b64, simp


def load():
    """Полигоны воды из готового water.json: то, что игрок видит вблизи."""
    with open(os.path.join(OUT, 'water.json'), encoding='utf8') as f:
        w = json.load(f)
    b = base64.b64decode(w['d'])
    i = 0

    def uint():
        nonlocal i
        n = s = 0
        while True:
            c = b[i]
            i += 1
            n |= (c & 127) << s
            if c < 128:
                return n
            s += 7

    def line():
        x = y = 0
        out = []
        for _ in range(uint()):
            a, c = uint(), uint()
            x += (a >> 1) ^ -(a & 1)
            y += (c >> 1) ^ -(c & 1)
            out.append((x, y))
        return out
    P = []
    for _ in w['index']:
        for _ in range(uint()):
            r = [line() for _ in range(uint())]
            p = Polygon(r[0], r[1:])
            P += [p] if p.is_valid else polys_of(shapely.make_valid(p))
    return np.array(P, dtype=object)


def write(**kw):
    index, b64, _ = pack(**kw)
    save('water.json', dict(cell=CELL, index=index, d=b64))


if __name__ == '__main__':
    t = time.time()
    write()
    print(round(time.time() - t, 1), 'с')
