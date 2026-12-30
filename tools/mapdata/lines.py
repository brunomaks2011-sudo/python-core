"""Линейные слои: реки, дороги, железные дороги; полигоны городской застройки; подписи вод."""
import math
import random
import warnings
from collections import defaultdict

import geopandas as gpd
import numpy as np
import shapely
from shapely.geometry import LineString
from shapely.ops import linemerge

from common import *
from minor_rivers import RIVERS
from regions import load as load_adm, side_of

warnings.filterwarnings('ignore')


def project(g):
    """Геометрия lon/lat -> юниты, западный край Чукотки переносится за 180°."""
    def f(a):
        lon = np.where(a[:, 0] < -100, a[:, 0] + 360, a[:, 0])
        lat = np.clip(a[:, 1], -85, 85)
        return np.column_stack([(lon + 180) / 360 * W, (1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * W])
    return shapely.transform(g, f)


def interest():
    """Зона подробных данных: Украина и Россия с полосой ~200 км вокруг."""
    a = load_adm()
    m = [side_of(r) is not None for r in a.itertuples()]
    ua = shapely.union_all(shapely.simplify(project(a[m].geometry.values), 200))
    near = shapely.buffer(ua, 9000, quad_segs=2)
    west = shapely.box(fx(LON0), fy(62), fx(42), fy(43.2))
    return shapely.union_all([near, west]), ua


def lines_of(gs):
    out = []
    for g in gs:
        if g is None or g.is_empty:
            continue
        if g.geom_type == 'LineString':
            out.append(g)
        else:
            out += [x for x in getattr(g, 'geoms', []) if x.geom_type == 'LineString']
    return out


def merged(gs, zone, tol, minlen=0):
    L = lines_of(project(np.array(lines_of(gs), dtype=object)))
    L = [l for l in L if l.length < W / 4]
    c = lines_of(shapely.intersection(np.array(L, dtype=object), zone))
    # снап концов, чтобы сшить соседние куски
    c = [LineString([(round(x), round(y)) for x, y in l.coords]) for l in c if l.length > 0]
    c = [l for l in c if l.length > 0]
    m = linemerge(c)
    res = []
    for l in lines_of([m]):
        if l.length < minlen:
            continue
        p = quant(dp(list(l.coords), tol))
        if len(p) > 1:
            res.append(p)
    return res


def smooth(p, n=3):
    """Catmull — Rom."""
    if len(p) < 3:
        return p
    q = [p[0], *p, p[-1]]
    out = []
    for i in range(1, len(q) - 2):
        p0, p1, p2, p3 = q[i - 1:i + 3]
        for k in range(n):
            t = k / n
            out.append(tuple(.5 * (2 * p1[j] + (p2[j] - p0[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t * t
                                   + (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * t ** 3) for j in (0, 1)))
    out.append(p[-1])
    return out


def meander(p, rnd, amp=.15, minseg=85):
    out = [p[0]]
    for a, b in zip(p, p[1:]):
        def sub(a, b, d):
            dx, dy = b[0] - a[0], b[1] - a[1]
            ln = math.hypot(dx, dy)
            if ln < minseg or d > 7:
                out.append(b)
                return
            k = rnd.uniform(-amp, amp)
            m = ((a[0] + b[0]) / 2 - dy * k, (a[1] + b[1]) / 2 + dx * k)
            sub(a, m, d + 1)
            sub(m, b, d + 1)
        sub(a, b, 0)
    return out


def label_points(p, every, first=.5):
    """Точки подписи вдоль линии с углом наклона."""
    l = LineString(p)
    n = max(1, int(l.length / every))
    out = []
    for i in range(n):
        s = l.length * (i + first) / n
        a, b, c = l.interpolate(max(0, s - 700)), l.interpolate(min(l.length, s + 700)), l.interpolate(s)
        ang = math.degrees(math.atan2(b.y - a.y, b.x - a.x))
        ang = ang + 180 if ang < -90 else ang - 180 if ang > 90 else ang
        out.append((round(c.x), round(c.y), round(ang)))
    return out


def rivers(zone, ua):
    r = gpd.read_file(NE_P + 'ne_10m_rivers_lake_centerlines.shp')
    groups = defaultdict(list)
    labs = defaultdict(list)
    for a in r.itertuples():
        if a.geometry is None:
            continue
        k = 0 if a.scalerank <= 5 else 1 if a.scalerank <= 7 else 2
        groups[k].append(a.geometry)
        if isinstance(a.name_ru, str) and 'lake' not in (a.featurecla or '').lower():
            labs[(a.name_ru.replace('река ', ''), a.name_uk if isinstance(a.name_uk, str) else a.name_ru, k)].append(a.geometry)
    out = []
    for k, gs in sorted(groups.items()):
        for p in merged(gs, zone, 2.0):
            out.append((k, p))
    L = []
    wide = shapely.buffer(ua, 2500)
    for (ru, uk, k), gs in labs.items():
        for p in merged(gs, wide, 40, 5000):
            for x, y, an in label_points(p, 26000 if k == 0 else 20000):
                L.append([uk, ru, k, x, y, an])
    rnd = random.Random(7)
    for uk, ru, pts in RIVERS:
        u = [(fx(lo), fy(la)) for la, lo in pts]
        s = quant(dp(meander(smooth(u, 3), rnd), 2.0))
        out.append((3, s))
        for x, y, an in label_points(u, 9000):
            L.append([uk, ru, 3, x, y, an])
    return out, L


def lakes(ua):
    l = gpd.read_file(NE_P + 'ne_10m_lakes.shp')
    wide = shapely.buffer(ua, 1500)
    out = []
    for a in l.itertuples():
        if not isinstance(a.name_ru, str) or (a.geometry.bounds[0] < 17 and a.geometry.bounds[2] > -168):
            continue                                    # Западное полушарие, кроме Чукотки
        g = project(a.geometry)
        if not shapely.intersects(g, wide):
            continue
        p = g.representative_point()
        x0, y0, x1, y1 = g.bounds
        km = km_per_unit(p.y)

        def ab(s):
            return (s.replace('водохранилище', 'вдхр.').replace('водосховище', 'вдсх.').replace('озеро ', 'оз. ')
                    .replace(' озеро', ' оз.').replace('Озеро ', 'оз. '))
        uk = a.name_uk if isinstance(a.name_uk, str) else a.name_ru
        out.append([ab(uk), ab(a.name_ru), round(g.area * km * km), round(p.x), round(p.y)])
    out.sort(key=lambda t: -t[2])
    return out


def roads(zone):
    r = gpd.read_file(NE_C + 'ne_10m_roads.shp')
    r = r[r.geometry.notna() & r.intersects(shapely.box(-180, 41, 180, 78))]
    r = r[~r['type'].isin(['Ferry Route', 'Ferry, seasonal', 'Track'])]
    cls = {'Major Highway': 0, 'Beltway': 0, 'Secondary Highway': 1, 'Road': 2}
    out = []
    for k in range(4):
        s = r[[cls.get(t, 3) == k for t in r['type']]]
        for p in merged(s.geometry, zone, 2.5, 60):
            out.append((k, p))
    return out


def rails(zone):
    r = gpd.read_file(NE_C + 'ne_10m_railroads.shp', bbox=(17, 41, 180, 78))
    out = []
    for k in (0, 1):
        s = r[(r['mult_track'] == 0) == bool(k)]          # 0 — многопутные, 1 — однопутные
        for p in merged(s.geometry, zone, 2.5, 0):
            out.append((k, p))
    return connect(out)


def connect(L, gap=520):
    """Делает из набора линий связную сеть: общие вершины становятся узлами, разрывы до ~12 км закрываются."""
    from scipy.spatial import cKDTree
    V = [(x, y) for _, p in L for x, y in p]
    line = np.array([i for i, (_, p) in enumerate(L) for _ in p])
    uniq = {}
    vid = np.array([uniq.setdefault(v, len(uniq)) for v in V])
    par = list(range(len(L)))

    def find(a):
        while par[a] != a:
            par[a] = par[par[a]]
            a = par[a]
        return a
    first = {}
    use = defaultdict(set)
    for i, v in enumerate(vid):
        use[v].add(line[i])
        if v in first:
            par[find(line[i])] = find(first[v])
        else:
            first[v] = line[i]
    cuts = {v for v, l in use.items() if len(l) > 1}
    P = np.array(list(uniq), dtype=float)
    owner = np.zeros(len(P), dtype=int)
    owner[vid] = line
    tree = cKDTree(P)
    links = []
    for _ in range(12):
        comp = np.array([find(i) for i in range(len(L))])
        cv = comp[owner]
        best = {}
        d, nb = tree.query(P, k=24, distance_upper_bound=gap)
        for j in range(1, 24):
            ok = np.isfinite(d[:, j])
            idx = np.flatnonzero(ok)
            idx = idx[cv[idx] != cv[nb[idx, j]]]
            for i in idx:
                c = cv[i]
                if c not in best or d[i, j] < best[c][0]:
                    best[c] = (d[i, j], i, nb[i, j])
        if not best:
            break
        n = 0
        for c, (dd, i, j) in sorted(best.items(), key=lambda t: t[1][0]):
            a, b = find(owner[i]), find(owner[j])
            if a != b:
                par[a] = b
                links.append((i, j))
                cuts |= {i, j}
                n += 1
        if not n:
            break
    out = []
    names = list(uniq)
    for k, p in L:
        cur = [p[0]]
        for i, q in enumerate(p[1:], 1):
            cur.append(q)
            if uniq[q] in cuts and i < len(p) - 1:
                out.append((k, cur))
                cur = [q]
        out.append((k, cur))
    out += [(1, [names[i], names[j]]) for i, j in links]
    print('рельсы: линий', len(L), '->', len(out), 'связок', len(links), 'компонент', len({find(i) for i in range(len(L))}))
    return out


def urban(zone):
    r = gpd.read_file(NE_C + 'ne_10m_urban_areas.shp', bbox=(17, 41, 180, 78))
    out = []
    for g in shapely.intersection(project(r.geometry.values), zone):
        for q in ([g] if g.geom_type == 'Polygon' else getattr(g, 'geoms', [])):
            if q.geom_type != 'Polygon' or q.area < 900:
                continue
            p = quant(dp(list(q.exterior.coords), 3.0))
            if len(p) > 4:
                out.append(p[:-1])
    return out


if __name__ == '__main__':
    import time
    t = time.time()
    z, ua = interest()
    print('zone', round(time.time() - t, 1))
    for f in (lambda: rivers(z, ua)[0], lambda: roads(z), lambda: rails(z), lambda: urban(z)):
        o = f()
        print(len(o), sum(len(p[1]) if isinstance(p, tuple) and not isinstance(p[0], tuple) else len(p) for p in o), round(time.time() - t, 1))
    print(len(rivers(z, ua)[1]), len(lakes(ua)), lakes(ua)[:12])
