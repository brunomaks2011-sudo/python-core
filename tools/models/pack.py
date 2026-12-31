"""Собирает картинки для игры из готовых рендеров: python pack.py <папка рендеров> <game/art> [units top cards scenes rockets targets panel]

Порядок ключей в атласах совпадает со списками UNITS и TOPS в game/js/ui/art.js.
"""
import json
import os
import sys
import numpy as np
from PIL import Image, ImageFilter

UNITS = 'patriot sampt s300ps iris nasams buk1 crotale osa gepard mvg trml bukovel s400 s300v4 s300pm buk3 s350 buk2 tor strela pantsir mog nebo pole f16 mig29 su24 saab su35 mig31 su34 a50 uav0 uav1 decoy0 decoy1 jet0 jet1 cruise0 cruise1 ball0 ball1 recon0 recon1 stray hq airfield radar power factory depot hub missile uav covert'.split()
TOPS = 'f16 mig29 su24 saab su35 mig31 su34 a50 uav0 uav1 decoy0 decoy1 jet0 jet1 cruise0 cruise1 ball0 ball1 recon0 recon1'.split()
SITES = 'hq airfield radar power factory depot hub missile uav covert'.split()
ROCKETS = 'pac3 aster v48 v82 buk amraam iris osa tor pants strela vt1 v96'.split()
GUNS = 'patriot sampt s300ps iris nasams buk1 crotale osa gepard mvg s400 s300v4 s300pm buk3 s350 buk2 tor strela pantsir mog'.split()


def soften(im, key):
    """Края ячейки: тени техники тают, площадки объектов плавно сходят в местность и чуть приглушены под цвет карты."""
    a = np.asarray(im).astype(np.float32); h, w = a.shape[:2]; y, x = np.mgrid[0:h, 0:w]; st = lambda e0, e1, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - e0) / (e1 - e0), 0, 1))
    if key in SITES:
        r = (np.abs((x + .5) / w * 2 - 1) ** 3 + np.abs((y + .5) / h * 2 - 1) ** 3) ** (1 / 3); a[..., 3] *= 1 - st(.72, .99, r); a[..., :3] *= (.86, .87, .78)
    else: a[..., 3] *= st(0, w * .07, np.minimum(np.minimum(x, w - 1 - x), np.minimum(y, h - 1 - y)).astype(np.float32))
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def atlas(keys, d, cw, ch, cols, out, q=84, f=None):
    S = Image.new('RGBA', (cols * cw, -(-len(keys) // cols) * ch)); miss = []
    for i, k in enumerate(keys):
        p = f'{d}/{k}.png'
        if not os.path.exists(p): miss.append(k); continue
        m = Image.open(p).convert('RGBA').resize((cw, ch), Image.LANCZOS).filter(ImageFilter.UnsharpMask(1, 45, 2)); S.paste(f(m, k) if f else m, ((i % cols) * cw, (i // cols) * ch))
    S.save(out, quality=q, alpha_quality=88, method=6); print(os.path.basename(out), S.size, os.path.getsize(out) // 1024, 'КБ', 'нет: ' + ' '.join(miss) if miss else '')


def units(src, out): atlas(UNITS, src + '/sprite', 224, 168, 8, out + '/units.webp', f=soften)
def top(src, out): atlas(TOPS, src + '/top', 128, 128, 5, out + '/top.webp', 88)


def cards(src, out):
    os.makedirs(out + '/p', exist_ok=True); n = b = 0
    for kind, pre in (('card', ''), ('site', 's-'), ('fly', '')):
        for f in sorted(os.listdir(f'{src}/{kind}')) if os.path.isdir(f'{src}/{kind}') else []:
            if not f.endswith('.png'): continue
            m = Image.open(f'{src}/{kind}/{f}').convert('RGB'); m = m.resize((640, 360), Image.LANCZOS) if m.size != (640, 360) else m; p = f'{out}/p/{pre}{f[:-4]}.webp'; m.filter(ImageFilter.UnsharpMask(1.2, 40, 2)).save(p, quality=76, method=6); n += 1; b += os.path.getsize(p)
    print('снимки', n, b // 1024, 'КБ')


def scenes(src, out):
    """Кадр пуска: сверху день с прозрачным небом, снизу свет факела (яркость) и маска машины (прозрачность)."""
    os.makedirs(out + '/l', exist_ok=True); J = {}; b = 0
    for k in GUNS:
        p = f'{src}/scene/{k}'
        if not os.path.exists(p + '.json'): continue
        d = Image.open(p + '-day.png').convert('RGBA'); w, h = d.size; f = np.asarray(Image.open(p + '-fire.png').convert('RGB')).astype('f4').mean(-1); m = np.asarray(Image.open(p + '-mask.png').convert('RGBA'))[..., 3]; f = f / max(1, np.percentile(f, 99.6)) * 255
        lo = np.dstack([np.clip(f, 0, 255)] * 3 + [m]).astype('u1'); S = Image.new('RGBA', (w, h * 2)); S.paste(d, (0, 0)); S.paste(Image.fromarray(lo, 'RGBA'), (0, h)); S.save(f'{out}/l/{k}.webp', quality=74, alpha_quality=80, method=6, exact=True); b += os.path.getsize(f'{out}/l/{k}.webp'); J[k] = {q: [round(x, 3) for x in v] if isinstance(v, list) else v for q, v in json.load(open(p + '.json')).items()}
    json.dump(J, open(out + '/launch.json', 'w'), separators=(',', ':')); print('пуски', len(J), b // 1024, 'КБ')


def rockets(src, out):
    """Зенитные ракеты в профиль: по одной в строке 512×112, порядок строк — ROCKETS, тот же в game/js/map/launchcam.js."""
    S = Image.new('RGBA', (512, 112 * len(ROCKETS)))
    for i, k in enumerate(ROCKETS): S.paste(Image.open(f'{src}/rocket/{k}.png').convert('RGBA'), (0, i * 112))
    S.save(out + '/rockets.webp', quality=86, alpha_quality=90, method=6); print('ракеты', len(ROCKETS), os.path.getsize(out + '/rockets.webp') // 1024, 'КБ')


def targets(src, out):
    """Цели для тепловизора: серые кадры 384×216 с прозрачным фоном, порядок — TOPS; координаты носа и хвоста — в launch.json."""
    n = len(TOPS); cw, ch, co = 384, 216, 4; S = Image.new('LA', (co * cw, -(-n // co) * ch)); J = json.load(open(out + '/launch.json')); J['_t'] = {}
    for i, k in enumerate(TOPS):
        a = np.asarray(Image.open(f'{src}/target/{k}.png').convert('RGBA')).astype('f4'); g = a[..., :3] @ np.array([.3, .59, .11], 'f4'); m = a[..., 3] > 200; lo, hi = np.percentile(g[m], (3, 97)); g = np.clip((g - lo) / max(1, hi - lo), 0, 1) * 255
        S.paste(Image.fromarray(np.dstack([g, a[..., 3]]).astype('u1'), 'LA'), ((i % co) * cw, (i // co) * ch)); d = json.load(open(f'{src}/target/{k}.json')); J['_t'][k] = [*d['tail'], *d['nose'], d['len']]
    S.convert('RGBA').save(out + '/targets.webp', quality=78, alpha_quality=88, method=6); json.dump(J, open(out + '/launch.json', 'w'), separators=(',', ':')); print('цели', n, S.size, os.path.getsize(out + '/targets.webp') // 1024, 'КБ')


def soft(m, e=9):
    """Тень не должна обрываться на краю кадра."""
    A = np.asarray(m.convert('RGBA')).astype('f4'); f = lambda n: np.clip(np.minimum(np.arange(n), np.arange(n)[::-1]) / e, 0, 1); A[..., 3] *= f(A.shape[0])[:, None] * f(A.shape[1])[None, :]; return Image.fromarray(A.astype('u1'), 'RGBA')


def panel(src, out):
    """Лампы (4 цвета, выключена и включена), тумблер, винт — одним листом; кнопка под крышкой — отдельно."""
    S = Image.new('RGBA', (576, 192))
    for i, c in enumerate('rygw'):
        for v in (0, 1): m = Image.open(f'{src}/panel/lamp-{c}{v}.png'); S.paste(m, ((i * 2 + v) * 72, 0))
    for v in (0, 1): S.paste(soft(Image.open(f'{src}/panel/toggle-{v}.png'), 6), (v * 88, 72))
    S.paste(Image.open(f'{src}/panel/screw.png'), (180, 72)); S.save(out + '/panel.webp', quality=88, alpha_quality=92, method=6); G = Image.new('RGBA', (6 * 232, 232))
    for i in range(6): G.paste(soft(Image.open(f'{src}/panel/guard-{i}.png'), 16).resize((232, 232), Image.LANCZOS), (i * 232, 0))
    G.save(out + '/guard.webp', quality=86, alpha_quality=90, method=6); print('пульт', os.path.getsize(out + '/panel.webp') // 1024, os.path.getsize(out + '/guard.webp') // 1024, 'КБ')


if __name__ == '__main__':
    src, out = sys.argv[1:3]; os.makedirs(out, exist_ok=True)
    for n in sys.argv[3:] or ('units', 'top', 'cards', 'scenes', 'rockets', 'targets', 'panel'): globals()[n](src, out)
