"""Регионы Украины и России + линии границ с общей топологией.

Источник: Natural Earth 10m admin-1. Границы Украины — международно признанные
(Автономная Республика Крым и Севастополь входят в состав Украины).
"""
import collections
import warnings

import geopandas as gpd
import shapely

from common import *

warnings.filterwarnings('ignore')

UA_CODES = {'UA-43', 'UA-40'}


def load():
    a = gpd.read_file(NE_C + 'ne_10m_admin_1_states_provinces_lakes.shp')
    box = shapely.box(-180, 38, 180, 84)
    a = a[a.geometry.notna() & a.intersects(box)]
    return a


def side_of(r):
    if r.iso_3166_2 in UA_CODES or r.adm0_a3 == 'UKR':
        return 'ua'
    if r.adm0_a3 == 'RUS':
        return 'ru'
    return None


def rings_units(g):
    polys = [g] if g.geom_type == 'Polygon' else list(g.geoms)
    out = []
    for p in polys:
        x0, y0, x1, y1 = p.bounds
        for r in [p.exterior, *p.interiors]:
            c = []
            for lon, lat in r.coords:
                if lon < -100:
                    lon += 360
                q = (round(lon, 6), round(lat, 6))
                if not c or c[-1] != q:
                    c.append(q)
            if len(c) > 3:
                out.append((c, p.area))
    return out


def build():
    a = load()
    regs = []
    owner = {}           # индекс строки -> id региона (1..)
    foreign = {}
    rows = list(a.itertuples())
    for r in rows:
        s = side_of(r)
        if s and isinstance(r.name_ru, str) and r.iso_3166_2 != 'RU-X01~':
            regs.append(dict(side=s, row=r))
    regs.sort(key=lambda d: (d['side'] != 'ua', d['row'].longitude + (360 if d['row'].longitude < -100 else 0)))
    for i, d in enumerate(regs):
        owner[d['row'].Index] = i + 1
    # рёбра: (p,q) -> множество владельцев
    edges = collections.defaultdict(list)
    ringsof = collections.defaultdict(list)
    for r in rows:
        rid = owner.get(r.Index)
        lab = rid if rid else 'f:' + str(r.adm0_a3)
        near = rid or (r.geometry.bounds[2] > 15 and r.geometry.bounds[3] > 40) or r.geometry.bounds[0] < -168
        if not near:
            continue
        if not rid and r.adm0_a3 in ('USA', 'CAN', 'GRL', 'ISL', 'GBR', 'IRL', 'FRA', 'ESP', 'PRT', 'ITA'):
            continue
        rr = rings_units(r.geometry)
        big = max(x[1] for x in rr) if rr else 0
        for c, ar in rr:
            if rid and ar < 0.0025 and ar < big:     # мелкие острова
                continue
            if not rid and ar < 0.01:
                continue
            if rid:
                ringsof[rid].append(c)
            for p, q in zip(c, c[1:]):
                k = (p, q) if p < q else (q, p)
                edges[k].append(lab)
    print('regions', len(regs), 'edges', len(edges))
    # классификация ребра
    side = {i + 1: d['side'] for i, d in enumerate(regs)}

    def cls(labs):
        rs = sorted({l for l in labs if isinstance(l, int)})
        fs = sorted({l for l in labs if not isinstance(l, int)})
        if len(rs) >= 2:
            return ('r', rs[0], rs[1])
        if len(rs) == 1:
            return ('n', rs[0], 0) if fs else ('c', rs[0], 0)
        if len(fs) >= 2:
            return ('f', 0, 0)
        return None

    adj = collections.defaultdict(list)
    ecls = {}
    for k, labs in edges.items():
        c = cls(labs)
        if c is None:
            continue
        ecls[k] = c
        adj[k[0]].append(k)
        adj[k[1]].append(k)

    def is_node(p):
        ks = adj[p]
        return len(ks) != 2 or ecls[ks[0]] != ecls[ks[1]]

    used = set()
    arcs = []
    edge_arc = {}

    def walk(start, k):
        pts = [start]
        ks = []
        p = start
        while True:
            used.add(k)
            ks.append((k, p))
            p = k[1] if k[0] == p else k[0]
            pts.append(p)
            if is_node(p) or p == start:
                break
            n = [e for e in adj[p] if e not in used]
            if not n:
                break
            k = n[0]
        return pts, ks

    for p in list(adj):
        if is_node(p):
            for k in adj[p]:
                if k not in used:
                    pts, ks = walk(p, k)
                    for kk, frm in ks:
                        edge_arc[kk] = (len(arcs), frm)
                    arcs.append((ecls[k], pts))
    for k in ecls:
        if k not in used:
            pts, ks = walk(k[0], k)
            for kk, frm in ks:
                edge_arc[kk] = (len(arcs), frm)
            arcs.append((ecls[k], pts))
    cnt = collections.Counter(c[0] for c, _ in arcs)
    print('arcs', len(arcs), dict(cnt), 'pts', sum(len(p) for _, p in arcs))

    # упрощение дуг в юнитах
    SA = []
    for c, pts in arcs:
        u = [(fx(lon), fy(lat)) for lon, lat in pts]
        t = 3.0 if c[0] != 'c' else 5.0
        s = quant(dp(u, t))
        if len(s) < 2:
            s = [tuple(map(round, u[0])), tuple(map(round, u[-1]))]
        SA.append(s)
    print('simplified pts', sum(len(s) for s in SA))
    # кольца регионов как ссылки на дуги
    RR = {}
    for rid, rl in ringsof.items():
        out = []
        for c in rl:
            refs = []
            for p, q in zip(c, c[1:]):
                k = (p, q) if p < q else (q, p)
                if k not in edge_arc:
                    refs = None
                    break
                ai, frm = edge_arc[k]
                fwd = frm == p
                ref = ai if fwd else ~ai
                if not refs or refs[-1] != ref:
                    refs.append(ref)
            if not refs:
                continue
            if len(refs) > 1 and refs[0] == refs[-1]:
                refs.pop()
            out.append(refs)
        RR[rid] = out
    pk = Packer()
    meta = []
    kinds = {'r': 0, 'n': 1, 'c': 2, 'f': 3}
    for (c, _), s in zip(arcs, SA):
        k = kinds[c[0]]
        if c[0] == 'r' and side[c[1]] != side[c[2]]:
            k = 4                                   # граница UA–RU
        meta.append(k)
        pk.line(s)
    pr = Packer()
    for i in range(len(regs)):
        rl = RR.get(i + 1, [])
        pr.uint(len(rl))
        for refs in rl:
            pr.uint(len(refs))
            for r in refs:
                pr.sint(r)
    R = []
    for i, d in enumerate(regs):
        r = d['row']
        lon = r.longitude + (360 if r.longitude < -100 else 0)
        R.append(dict(code=r.iso_3166_2, side=d['side'], ru=r.name_ru, uk=r.name_uk,
                      x=round(fx(lon)), y=round(fy(r.latitude)), geom=r.geometry))
    return R, SA, meta, pk.b64(), pr.b64(), RR


if __name__ == '__main__':
    R, SA, meta, a64, r64, RR = build()
    print(len(a64), len(r64))
    for r in R:
        print(r['side'], r['code'], r['ru'], '|', r['uk'], len(RR.get(R.index(r) + 1, [])))
