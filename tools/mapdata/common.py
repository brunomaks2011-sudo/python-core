"""Общие константы и помощники пайплайна карты.

Мировые координаты игры — Web Mercator в целых «юнитах»:
W = 2**20 юнитов на 360° долготы (≈ 24 м на юнит на широте Киева).
Карта продолжается за 180-й меридиан (Чукотка), поэтому x может быть > W.
"""
import base64
import json
import math
import os

W = 1 << 20
LON0, LON1 = 17.0, 191.0       # границы игровой карты
LAT0, LAT1 = 40.6, 78.4

SRC = os.environ.get('GEO_SRC') or os.path.join(os.path.dirname(os.path.abspath(__file__)), 'src')  # исходники карты, в репозитории их нет
OUT = os.path.normpath(os.path.join(os.path.dirname(__file__), '..', '..', 'game', 'data'))
NE_C = f'{SRC}/dl/carto/share/cartopy/shapefiles/natural_earth/cultural/'
NE_P = f'{SRC}/dl/carto/share/cartopy/shapefiles/natural_earth/physical/'


def fx(lon):
    return (lon + 180.0) / 360.0 * W


def fy(lat):
    return (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * W


def inv(x, y):
    return x / W * 360 - 180, math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / W))))


def km_per_unit(y):
    return 40075.017 / W / math.cosh(math.pi * (1 - 2 * y / W))


def zigzag(n):
    return (n << 1) ^ (n >> 63)


class Packer:
    """Дельта-кодирование целых координат: varint + base64."""

    def __init__(self):
        self.b = bytearray()

    def uint(self, n):
        n = int(n)
        assert n >= 0
        while n > 127:
            self.b.append(n & 127 | 128)
            n >>= 7
        self.b.append(n)

    def sint(self, n):
        self.uint(zigzag(int(n)))

    def line(self, pts):
        """Число точек, затем дельты x,y."""
        self.uint(len(pts))
        px = py = 0
        for x, y in pts:
            x, y = int(x), int(y)
            self.sint(x - px)
            self.sint(y - py)
            px, py = x, y

    def b64(self):
        return base64.b64encode(bytes(self.b)).decode()


def dp(pts, tol):
    """Упрощение Дугласа — Пекера (итеративное)."""
    n = len(pts)
    if n < 3:
        return list(pts)
    keep = [False] * n
    keep[0] = keep[-1] = True
    st = [(0, n - 1)]
    t2 = tol * tol
    while st:
        a, b = st.pop()
        ax, ay = pts[a]
        bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        d2 = dx * dx + dy * dy
        m, mi = 0, -1
        for i in range(a + 1, b):
            x, y = pts[i]
            if d2 == 0:
                e = (x - ax) ** 2 + (y - ay) ** 2
            else:
                t = ((x - ax) * dx + (y - ay) * dy) / d2
                t = 0 if t < 0 else 1 if t > 1 else t
                e = (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2
            if e > m:
                m, mi = e, i
        if m > t2:
            keep[mi] = True
            st.append((a, mi))
            st.append((mi, b))
    return [p for p, k in zip(pts, keep) if k]


def quant(pts):
    """Округление до юнитов без повторов подряд."""
    out = []
    for x, y in pts:
        q = (round(x), round(y))
        if not out or out[-1] != q:
            out.append(q)
    return out


def save(name, obj):
    os.makedirs(OUT, exist_ok=True)
    p = os.path.join(OUT, name)
    with open(p, 'w', encoding='utf8') as f:
        json.dump(obj, f, ensure_ascii=False, separators=(',', ':'))
    print(f'{name}: {os.path.getsize(p) / 1e6:.2f} MB')
