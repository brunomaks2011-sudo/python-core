"""Населённые пункты Украины и России из GeoNames (CC BY 4.0) с местными названиями.

Результат build(): список словарей id, side, uk, ru, pop, x, y, reg, cap — отсортирован по населению.
"""
import json
import math
import re
import zipfile
from collections import defaultdict
from difflib import SequenceMatcher

import numpy as np
import shapely

from common import *
from names import KEEP, REGIONS, UA

UK_TR = {'а': 'a', 'б': 'b', 'в': 'v', 'г': 'h', 'ґ': 'g', 'д': 'd', 'е': 'e', 'є': 'ie', 'ж': 'zh', 'з': 'z', 'и': 'y',
         'і': 'i', 'ї': 'i', 'й': 'i', 'к': 'k', 'л': 'l', 'м': 'm', 'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's',
         'т': 't', 'у': 'u', 'ф': 'f', 'х': 'kh', 'ц': 'ts', 'ч': 'ch', 'ш': 'sh', 'щ': 'shch', 'ь': '', 'ю': 'iu',
         'я': 'ia', "'": '', '’': '', '-': '-', ' ': ' '}
UK_FIRST = {'є': 'ye', 'ї': 'yi', 'й': 'y', 'ю': 'yu', 'я': 'ya'}
RU_TR = {'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e', 'ж': 'zh', 'з': 'z', 'и': 'i', 'й': 'y',
         'к': 'k', 'л': 'l', 'м': 'm', 'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u', 'ф': 'f',
         'х': 'kh', 'ц': 'ts', 'ч': 'ch', 'ш': 'sh', 'щ': 'shch', 'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu',
         'я': 'ya', '-': '-', ' ': ' '}
UK_OK = re.compile(r"^[А-ЩЬЮЯҐЄІЇа-щьюяґєії'’\- ]+$")
RU_OK = re.compile(r'^[А-Яа-яЁё\- ]+$')
CYR = re.compile('[А-Яа-яЁёҐґЄєІіЇї]')
# слова, которые выдают район, станцию или иное «не город»
NOT_TOWN = re.compile(r'(район|масив|массив|микрорайон|мікрорайон|селище міського|посёлок|поселок|город |місто |станция|сельсовет|округ)', re.I)

RU_FIX = {
 'Moscow': 'Москва', 'Saint Petersburg': 'Санкт-Петербург', 'Narian-Mar': 'Нарьян-Мар', 'Orël': 'Орёл', 'Kazan': 'Казань', 'Perm': 'Пермь',
 'Tver': 'Тверь', 'Stavropol': 'Ставрополь', 'Grozny': 'Грозный', 'Volzhsky': 'Волжский', 'Petropavlovsk-Kamchatsky': 'Петропавловск-Камчатский',
 'Korolev': 'Королёв', 'Shchëlkovo': 'Щёлково', 'Orekhovo-Zuyevo': 'Орехово-Зуево', 'Khabarovsk': 'Хабаровск', 'Anadyr': 'Анадырь',
 'Artëm': 'Артём', 'Berëzovskiy': 'Берёзовский', 'Berezniki': 'Березники', 'Kineshma': 'Кинешма', 'Velikiy Novgorod': 'Великий Новгород',
 'Nizhniy Novgorod': 'Нижний Новгород', 'Rostov-on-Don': 'Ростов-на-Дону', 'Mineralnye Vody': 'Минеральные Воды', 'Sochi': 'Сочи',
 'Kamensk-Ural’skiy': 'Каменск-Уральский', 'Nizhniy Tagil': 'Нижний Тагил', 'Usolye-Sibirskoye': 'Усолье-Сибирское', 'Nazran': 'Назрань',
 'Makhachkala': 'Махачкала', 'Raduzhny': 'Радужный', 'Mirny': 'Мирный', 'Mirnyy': 'Мирный', 'Raduzhnyy': 'Радужный', 'Severodvinsk': 'Северодвинск', 'Tobolsk': 'Тобольск', 'Norilsk': 'Норильск', 'Vorkuta': 'Воркута',
}


# спутники больших городов, которые остаются на карте
SAT = {'Винники', 'Білогородка', 'Святопетрівське', 'Слобожанське', 'Дергачі', 'Таромське', 'Солоницівка', 'Балаклава', 'Чайки', 'Зимна Вода', 'Сартана',
       'Моспине', 'Великодолинське', 'Лиманка', 'Гаспра', 'Лутугине', 'Щастя', 'Софіївська Борщагівка', 'Кочеток', 'Стебник', 'Жданівка', 'Красногорівка',
       'Новогродівка', 'Українськ', 'Соледар', 'Часів Яр', 'Сіверськ', 'Олександрівськ', 'Молодогвардійськ', 'Зугрес', 'Іловайськ', 'Амвросіївка', 'Білозерське', 'Гірник', 'Станиця Луганська', 'Хорол',
       'Верхньодніпровськ', 'Бурштин', 'Дунаївці', 'Свалява', 'Рахів', 'Корсунь-Шевченківський', 'Новгород-Сіверський', 'Камінь-Каширський', 'Городок', 'Апостолове', 'Березань', 'Антонівка'}
DROP = {'Правий Берег', 'Соцмісто', 'Текстильник', 'Богунія', 'Молодіжне', 'Ханжонкове', 'Сокологірськ', 'Аршинцеве', 'Шахтарське', 'Терни', 'Отаманівка', 'Раківка', 'Ракове',
        'Вознесенівка', 'Багачеве', 'Абакумова', 'Бунге', 'Петрово-Красносілля', 'Боково-Хрустальне', 'Авдотьїне', 'Інгулець', 'Північне', 'Академгородок', 'Пашковский', 'Красная Глинка',
        'Старый Малгобек', 'Фрязево'}


def tr_uk(s):
    out = []
    for w in re.split(r'([ \-])', s.lower().replace('зг', 'z~h')):
        for i, ch in enumerate(w):
            out.append(UK_FIRST[ch] if i == 0 and ch in UK_FIRST else UK_TR.get(ch, 'g' if ch == '~' else ch))
    return ''.join(out)


def tr_ru(s):
    s = s.lower()
    out = []
    for i, ch in enumerate(s):
        if ch in 'её' and (i == 0 or s[i - 1] in 'аеёиоуыэюяъь -'):
            out.append('ye')
        else:
            out.append(RU_TR.get(ch, ch))
    return ''.join(out)


def norm(s):
    s = s.lower()
    for a, b in (("’", ''), ("'", ''), ('ë', 'e'), ('ö', 'o'), ('é', 'e'), ('ż', 'zh'), ('ʹ', ''), ('`', ''), ('”', '')):
        s = s.replace(a, b)
    return re.sub(r'[^a-z \-]', '', s)


def sim(a, b):
    if a == b:
        return 1.0
    return SequenceMatcher(None, a, b, autojunk=False).ratio()


WORDS = {
 'Нова': 'Новая', 'Нове': 'Новое', 'Новий': 'Новый', 'Нові': 'Новые', 'Стара': 'Старая', 'Старе': 'Старое', 'Старий': 'Старый', 'Старі': 'Старые',
 'Велика': 'Великая', 'Велике': 'Великое', 'Великі': 'Великие', 'Мала': 'Малая', 'Мале': 'Малое', 'Малий': 'Малый', 'Малі': 'Малые',
 'Біла': 'Белая', 'Біле': 'Белое', 'Білий': 'Белый', 'Білі': 'Белые', 'Чорна': 'Чёрная', 'Чорний': 'Чёрный', 'Червона': 'Красная', 'Червоне': 'Красное',
 'Червоний': 'Красный', 'Верхня': 'Верхняя', 'Верхнє': 'Верхнее', 'Верхній': 'Верхний', 'Верхні': 'Верхние', 'Нижня': 'Нижняя', 'Нижнє': 'Нижнее', 'Нижній': 'Нижний',
 'Нижні': 'Нижние', 'Середня': 'Средняя', 'Середнє': 'Среднее', 'Гола': 'Голая', 'Зимна': 'Зимняя', 'Суха': 'Сухая', 'Сухий': 'Сухой', 'Кам\'яна': 'Каменная',
 'Щастя': 'Счастье', 'Золоте': 'Золотое', 'Північне': 'Северное', 'Південне': 'Южное', 'Ріг': 'Рог', 'Ліс': 'Лес', 'Брід': 'Брод', 'Міст': 'Мост', 'Двір': 'Двор',
 'Перше': 'Первое', 'Друге': 'Второе', 'Широке': 'Широкое', 'Глибоке': 'Глубокое', 'Глибока': 'Глубокая', 'Довге': 'Долгое', 'Довга': 'Долгая', 'Високе': 'Высокое',
 'Високий': 'Высокий', 'Синє': 'Синее', 'Зелене': 'Зелёное', 'Зелений': 'Зелёный', 'Світле': 'Светлое', 'Веселе': 'Весёлое', 'Красне': 'Красное', 'Гірське': 'Горское',
 'Рівне': 'Ровно', 'Мирне': 'Мирное', 'Мирний': 'Мирный', 'Вільне': 'Вольное', 'Вільна': 'Вольная', 'Солоне': 'Солёное', 'Тепле': 'Тёплое', 'Чисте': 'Чистое',
}
STEMS = (("Кам'ян", 'Камен'), ('Олексі', 'Алексе'), ('Олекс', 'Алекс'), ('Олен', 'Елен'), ('Микол', 'Никол'), ('Катерин', 'Екатерин'), ('Матві', 'Матве'), ('Андрі', 'Андре'),
         ('Сергі', 'Серге'), ('Біл', 'Бел'), ('Ліс', 'Лес'), ('Світл', 'Светл'), ('Гірськ', 'Горск'), ('Гірн', 'Горн'), ('Вільн', 'Вольн'), ('Лозуват', 'Лозоват'),
         ('Верхньо', 'Верхне'), ('Нижньо', 'Нижне'), ('Середньо', 'Средне'), ('Новоолекс', 'Новоалекс'), ('Новомикол', 'Новоникол'), ('Берест', 'Берест'),
         ('Слов\'ян', 'Славян'), ('Червон', 'Красн'), ('Лип\'ян', 'Липьян'), ('Орлів', 'Орлов'), ('Кривор', 'Кривор'), ('Озер', 'Озёр'), ('Сніг', 'Снег'), ('Хліб', 'Хлеб'))
SUFF = ((r'(?<=[аеиоуяюєії])ївка$', 'евка'), (r'іївка$', 'иевка'), (r'(?<=[жчшщц])івка$', 'евка'), (r'івка$', 'овка'), (r'ївці$', 'евцы'), (r'івці$', 'овцы'), (r'івці', 'овцы'),
        (r'(?<=[жчшщц])ів$', 'ев'), (r'ів$', 'ов'), (r'їв$', 'ев'), (r'ське$', 'ское'), (r'цьке$', 'цкое'), (r'ська$', 'ская'), (r'цька$', 'цкая'), (r'ські$', 'ские'),
        (r'ський$', 'ский'), (r'цький$', 'цкий'), (r'ове$', 'ово'), (r'[еє]ве$', 'ево'), (r'[иї]не$', 'ино'), (r'(?<=[бвгджзклмнпрстфхцчшщь])не$', 'ное'),
        (r'ець$', 'ец'), (r'иця$', 'ица'), (r'иці$', 'ицы'), (r'ці$', 'цы'), (r'ця$', 'ца'), (r'лля$', 'лье'), (r'ння$', 'нье'), (r'ття$', 'тье'), (r"ж'я$", 'жье'), (r"р'я$", 'рье'),
        (r'(?<=[гкхжчшщ])и$', 'и'), (r'(?<=[бвдзлмнпрст])и$', 'ы'), (r'(?<=[гкх])ий$', 'ий'), (r'ий$', 'ый'), (r'ній$', 'ний'), (r'яни$', 'яны'))


def rus_word(w):
    if w in WORDS:
        return WORDS[w]
    for a, b in STEMS:
        if w.startswith(a):
            w = b + w[len(a):]
            break
    for a, b in SUFF:
        n = re.sub(a, b, w)
        if n != w:
            w = n
            break
    w = re.sub(r"^(.)'", r'\1', w)
    w = re.sub(r"'(?=[яюєї])", 'ь', w)
    for a, b in (('ськ', 'ск'), ('цьк', 'цк'), ('зьк', 'зк'), ('ьо', 'ё'), ('йо', 'ё'), ('і', 'и'), ('І', 'И'), ('ї', 'и'), ('Ї', 'И'), ('є', 'е'), ('Є', 'Е'), ('ґ', 'г'), ('Ґ', 'Г'), ("'", '')):
        w = w.replace(a, b)
    return w


def ukr_to_rus(s):
    """Передача украинского названия по-русски: словарь частых слов + суффиксы."""
    return re.sub(r"[^ \-]+", lambda m: rus_word(m.group()), s)


def title(s):
    s = s.strip().replace('’', "'")
    if s.isupper() and len(s) > 2:
        s = '-'.join(p.capitalize() for p in s.split('-'))
        s = ' '.join(p[:1].upper() + p[1:] for p in s.split(' '))
    return s


def pick_uk(alt, name):
    best = None
    for c in alt:
        if not UK_OK.match(c) or NOT_TOWN.search(c):
            continue
        s = sim(tr_uk(c), name) - .002 * abs(len(c) - len(name)) + (.01 if c[:1].isupper() else -.2)
        if c.isupper() and len(c) > 3:
            s -= .05
        l = c.lower()
        if re.search('ск(ий|а|е|)$', l) or re.search('цк(ий|а|е|)$', l):      # русская форма вместо …ськ
            s -= .12
        if re.search('[іїєґ]', l):
            s += .03
        if "'" in c or '’' in c:
            s += .02
        if best is None or s > best[0]:
            best = (s, c)
    return title(best[1]) if best and best[0] > .7 else None


def pick_ru_for_uk(alt, uk):
    t = ukr_to_rus(uk)
    best = None
    for c in alt:
        if not RU_OK.match(c) or NOT_TOWN.search(c) or c == uk:
            continue
        l = c.lower()
        s = sim(l, t.lower()) + (.04 if re.search('[ыэъё]', l) else 0) + (0 if c[:1].isupper() else -.2)
        if re.search('(ськ|цьк|зьк|ця$|ець$|дз|[а-я]э|дн[ыу]|йо|ьи)', l) or l.endswith('ъ'):
            s -= .3
        if c == t:
            s += .1
        if best is None or s > best[0]:
            best = (s, c)
    return title(best[1]) if best and best[0] > .78 else t


def pick_ru(alt, name):
    best = None
    for c in alt:
        if not RU_OK.match(c) or NOT_TOWN.search(c):
            continue
        l = c.lower()
        s = sim(tr_ru(c), name) - .002 * abs(len(c) - len(name)) + (.01 if c[:1].isupper() else -.2)
        if c.isupper() and len(c) > 3:
            s -= .05
        if re.search('(ськ|цьк|зьк)', l) or l.endswith('ъ') or 'шч' in l or 'йо' in l[1:] or 'ьо' in l:
            s -= .3
        if re.search('тс[а-я]', l) and 'ts' in name:
            s -= .05
        if re.search('[ь]$', l):
            s += .02
        if 'ё' in l:
            s += .01
        if best is None or s > best[0]:
            best = (s, c)
    return re.sub('(етс|ець)$', 'ец', title(best[1])) if best and best[0] > .7 else None


# точечные исправления: украинское имя -> (укр., рус.)
UA_FIX = {
 'Острог': ('Острог', 'Острог'), 'Гайворон': ('Гайворон', 'Гайворон'), 'Рогатин': ('Рогатин', 'Рогатин'), 'Тересва': ('Тересва', 'Тересва'), 'Теплодар': ('Теплодар', 'Теплодар'),
 'Ланчин': ('Ланчин', 'Ланчин'), 'Алупка': ('Алупка', 'Алупка'), 'Білки': ('Білки', 'Белки'), 'Чаплинка': ('Чаплинка', 'Чаплинка'), 'Дубровица': ('Дубровиця', 'Дубровица'),
 'Новоселица': ('Новоселиця', 'Новоселица'), 'Лохвица': ('Лохвиця', 'Лохвица'), 'Гуляйполе': ('Гуляйполе', 'Гуляйполе'), 'Яремче': ('Яремче', 'Яремче'), 'Шабо': ('Шабо', 'Шабо'),
 'Нью-Йорк': ('Нью-Йорк', 'Нью-Йорк'), 'Баштанка': ('Баштанка', 'Баштанка'), 'Василівка': ('Василівка', 'Васильевка'), 'Роздільна': ('Роздільна', 'Раздельная'), 'Беловодск': ('Біловодськ', 'Беловодск'),
 'Новгород-Сіверський': ('Новгород-Сіверський', 'Новгород-Северский'), 'Великий Дальник': ('Великий Дальник', 'Великий Дальник'), "Велика Знам'янка": ("Велика Знам'янка", 'Великая Знаменка'),
 'Розсошенці': ('Розсошенці', 'Рассошенцы'), 'Помічна': ('Помічна', 'Помошная'), 'Крижопіль': ('Крижопіль', 'Крыжополь'), 'Глибока': ('Глибока', 'Глубокая'), 'Новий Світ': ('Новий Світ', 'Новый Свет'),
 'Новоазовск': ('Новоазовськ', 'Новоазовск'), 'Овидиополь': ('Овідіополь', 'Овидиополь'), 'Випасне': ('Випасне', 'Выпасное'), 'Королево': ('Королево', 'Королево'), 'Слобода': ('Слобода', 'Слобода'),
 'Гресівський': ('Гресівський', 'Грэсовский'), 'Петрове': ('Петрове', 'Петрово'), 'Любашівка': ('Любашівка', 'Любашёвка'), 'Троїцьке': ('Троїцьке', 'Троицкое'), 'Вузлове': ('Вузлове', 'Узловое'),
}


def load():
    z = zipfile.ZipFile(f'{SRC}/dl/geonamescache-3.0.2-py3-none-any.whl')
    d = json.loads(z.read('geonamescache/data/cities500.json'))
    out = []
    for v in d.values():
        cc = v['countrycode']
        if cc not in ('UA', 'RU'):
            continue
        en = v['name']
        alt = sorted({a.strip() for a in v['alternatenames'] if CYR.search(a)})
        name = norm(en)
        uk = ru = None
        if cc == 'UA':
            if en in UA:
                uk, ru = UA[en]
            else:
                uk = pick_uk(alt, name)
                if uk in UA_FIX:
                    uk, ru = UA_FIX[uk]
                elif uk:
                    ru = pick_ru_for_uk(alt, uk)
        else:
            ru = RU_FIX.get(en) or pick_ru(alt, name)
        out.append(dict(id=v['geonameid'], cc=cc, en=en, lat=v['latitude'], lon=v['longitude'], pop=v['population'],
                        uk=uk, ru=ru, alt=alt))
    return out


def dist_km(a, b):
    k = math.cos(math.radians((a['lat'] + b['lat']) / 2))
    return math.hypot((a['lon'] - b['lon']) * k, a['lat'] - b['lat']) * 111.2


def radius(c):
    if c['en'] == 'Moscow':
        return 24
    if c['en'] == 'Saint Petersburg':
        return 30
    if c['en'] == 'Kyiv':
        return 15
    return 2.5 + .0065 * math.sqrt(c['pop'])


def build(R):
    """R — регионы из regions.build()."""
    L = [c for c in load() if (c['uk'] if c['cc'] == 'UA' else c['ru'])]
    # столицы регионов
    caps = {}
    for i, r in enumerate(R):
        rn, un, rc, uc, gn = REGIONS[r['code']]
        cc = 'UA' if r['side'] == 'ua' else 'RU'
        m = [c for c in L if c['en'] == gn and c['cc'] == cc]
        if not m:
            m = [c for c in L if c['cc'] == cc and (c['ru'] == rc or c['uk'] == uc)]
        assert m, (r['code'], gn)
        c = max(m, key=lambda c: c['pop'])
        c['ru'], c['uk'], c['cap'] = rc, uc, i + 1
        caps[i + 1] = c
    L.sort(key=lambda c: (-('cap' in c), -c['pop']))
    # районы и дубли
    grid = defaultdict(list)
    keep = []
    for c in sorted(L, key=lambda c: -c['pop']):
        gx, gy = int(c['lon'] * 2), int(c['lat'] * 2)
        ok = True
        if 'cap' not in c:
            for ix in range(gx - 2, gx + 3):
                for iy in range(gy - 1, gy + 2):
                    for b in grid[(ix, iy)]:
                        d = dist_km(b, c)
                        if d < 15 and (b['uk'] or b['ru']) == (c['uk'] or c['ru']) and b['cc'] == c['cc']:
                            ok = False
                        if c['en'] in KEEP or c['en'] in UA or c['uk'] in SAT or c['ru'] in SAT:
                            continue
                        if d < radius(b) and c['pop'] < b['pop'] * .35:
                            ok = False
                        if c['cc'] == 'UA' and c['pop'] > 11000 and d < 26 and b['pop'] > 60000:
                            ok = False
        nm = c['uk'] if c['cc'] == 'UA' else c['ru']
        if nm in DROP or (c['cc'] == 'UA' and c['pop'] > 11000 and c['en'] not in UA and nm not in SAT and re.search('(ський|ий)$', nm)):
            ok = False
        if ok:
            keep.append(c)
            grid[(gx, gy)].append(c)
    # регион по полигону
    G = np.array([r['geom'] for r in R], dtype=object)
    tree = shapely.STRtree(G)
    pts = shapely.points([[c['lon'], c['lat']] for c in keep])
    hit = defaultdict(list)
    for a, b in tree.query(pts, predicate='intersects').T:
        hit[a].append(b)
    out = []
    for i, c in enumerate(keep):
        side = 'ua' if c['cc'] == 'UA' else 'ru'
        if 'cap' in c:
            rid = c['cap']
        else:
            h = [b for b in hit.get(i, []) if R[b]['side'] == side]
            if h:
                rid = int(h[0]) + 1
            else:
                same = [k for k, r in enumerate(R) if r['side'] == side]
                dd = shapely.distance(G[same], pts[i])
                if dd.min() > .35:
                    continue
                rid = same[int(dd.argmin())] + 1
        lon = c['lon'] + (360 if c['lon'] < -100 else 0)
        ru = c['ru']
        uk = c['uk']
        if side == 'ua' and not ru:
            ru = ukr_to_rus(uk)
        if side == 'ru':
            uk = uk or ru
        out.append(dict(id=c['id'], side=side, uk=uk, ru=ru, pop=c['pop'], x=round(fx(lon)), y=round(fy(c['lat'])), reg=rid,
                        cap=1 if 'cap' in c else 0, en=c['en']))
    out.sort(key=lambda c: (-c['cap'], -c['pop'], c['id']))
    return out


if __name__ == '__main__':
    import sys
    import time
    from regions import build as rb
    t = time.time()
    R = rb()[0]
    L = build(R)
    print(len(L), round(time.time() - t, 1))
    for s in ('ua', 'ru'):
        S = [c for c in L if c['side'] == s]
        print(s, len(S), 'caps', sum(c['cap'] for c in S))
        n = 260 if len(sys.argv) < 2 else int(sys.argv[1])
        S.sort(key=lambda c: -c['pop'])
        print(' | '.join(f"{c['uk']}/{c['ru']}" for c in S[:n]))
        cnt = defaultdict(int)
        for c in S:
            cnt[c['reg']] += 1
        print('мин. пунктов в регионе', sorted((n, R[k - 1]['code']) for k, n in cnt.items())[:12], 'регионов', len(cnt))
