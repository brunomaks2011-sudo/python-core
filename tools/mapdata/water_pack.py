"""Упрощение, фильтрация и упаковка водных полигонов."""
import pickle

import numpy as np
import shapely
from shapely.geometry import Polygon, box

from common import *
from water import CELL, PAD, polys_of


def pack(tol=4.5, lake=1.6, isle=2.0, verbose=True):
    cells = pickle.load(open(f'{SRC}/water_cells.pkl', 'rb'))
    pk = Packer()
    index = []
    nv = np_ = 0
    simp = {}
    for (cx, cy), w in sorted(cells.items()):
        g = shapely.from_wkb(w)
        b = box(cx * CELL - PAD, cy * CELL - PAD, (cx + 1) * CELL + PAD, (cy + 1) * CELL + PAD)
        k2 = km_per_unit((cy + .5) * CELL) ** 2
        rings = []
        for p in polys_of(g):
            a = p.area * k2
            x0, y0, x1, y1 = p.bounds
            onedge = x0 <= cx * CELL - 90 or x1 >= (cx + 1) * CELL + 90 or y0 <= cy * CELL - 90 or y1 >= (cy + 1) * CELL + 90
            if a < lake and not (onedge and a > lake * .4):
                continue
            s = shapely.simplify(p, tol, preserve_topology=True)
            s = shapely.intersection(s, b)
            for q in polys_of(s):
                if q.area * k2 < lake * .25:
                    continue
                ex = quant(q.exterior.coords)
                if len(ex) < 4:
                    continue
                hs = []
                for h in q.interiors:
                    if Polygon(h).area * k2 < isle:
                        continue
                    hq = quant(h.coords)
                    if len(hq) > 3:
                        hs.append(hq)
                rings.append([ex, *hs])
        if not rings:
            continue
        index.append([cx, cy])
        pk.uint(len(rings))
        for r in rings:
            pk.uint(len(r))
            np_ += 1
            for q in r:
                pk.line(q[:-1])
                nv += len(q) - 1
        simp[(cx, cy)] = rings
    b64 = pk.b64()
    if verbose:
        print('cells', len(index), 'polys', np_, 'verts', nv, 'b64 MB', round(len(b64) / 1e6, 2))
    return index, b64, simp


if __name__ == '__main__':
    import time
    t = time.time()
    for a in ((4.5, 1.6, 2.0), (6, 3, 3)):
        r = pack(*a)
        print(a, round(time.time() - t, 1))
