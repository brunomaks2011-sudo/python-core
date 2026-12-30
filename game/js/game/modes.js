// Режимы и партии: свободная, против ИИ, песочница, кампании, сценарии. Правила для сторон зеркальны.
import { newState } from '../sim/gen.js';
import { DIFF, START_UNITS, START_WINGS, SIDES, UNIT } from '../sim/catalog.js';
import { UPS } from '../sim/sim.js';

/** Начало партии: 13 апреля, заданный час по времени Киева и Москвы (UTC+3). */
export const T0 = h => 1776027600 + h * 3600;

export const MODES = {
  camp: { n: 'Кампания', d: 'Восемь операций с нарастающей сложностью и развитием командования между ними.', icon: 'flag' },
  ai: { n: 'Против ИИ', d: 'Равный старт, четыре уровня противника, победа по оперативному потенциалу.', icon: 'target' },
  free: { n: 'Свободная игра', d: 'Без лимита времени и поражения. Сила противника настраивается.', icon: 'route' },
  sandbox: { n: 'Песочница', d: 'Безлимитные ресурсы, расстановка любых целей и техники, смена стороны в любой момент.', icon: 'box' },
  scen: { n: 'Сценарии', d: 'Готовые ситуации и собственный редактор с обменом по коду.', icon: 'edit' },
  duo: { n: 'Два игрока', d: 'По очереди за одним экраном или вдвоём по сети.', icon: 'users' },
};

const scale = (o, k) => Object.fromEntries(Object.entries(o).map(([q, n]) => [q, Math.max(0, Math.round(n * k))]));
const add = (D, r) => { for (const k of ['budget', 'ammo', 'cp', 'sp', 'crews']) if (r[k] !== undefined) D[k] = Math.max(0, D[k] + r[k]); for (const k in r.st || {}) D.st[k] = Math.max(0, D.st[k] + r.st[k]); };

/** Создаёт состояние партии по настройкам режима. */
export function create(env, o) {
  const me = o.side ?? 0, foe = 1 - me, seed = (o.seed ?? Math.floor(Math.random() * 4294967295)) >>> 0;
  if (o.mode === 'camp') return createMission(env, o, me, foe, seed);
  if (o.mode === 'scen') return createScenario(env, o, me, foe, seed);
  const sb = o.mode === 'sandbox', free = o.mode === 'free', duo = o.mode === 'duo';
  const ctl = duo ? ['me', 'me'] : me ? ['ai', 'me'] : ['me', 'ai'];
  const raid = o.raid ?? 1;
  if (raid === 0) ctl[foe] = 'off';
  const s = newState(env, { seed, t0: T0(o.start ?? 7), mode: o.mode, me, ctl, diff: o.diff ?? 1, name: MODES[o.mode].n,
    opt: { hours: sb || free ? 0 : o.hours ?? 96, lim: sb || free ? 0 : o.lim ?? 55, ev: o.ev ?? 1, wx: o.wx ?? 1, free: sb ? 1 : 0, sb: sb ? 1 : 0, raid: raid || 1 } });
  if (!duo) s.sd[foe].inc = DIFF[s.diff].inc;
  if (raid === 0) Object.assign(s.sd[foe].auto, { air: 1, rep: 1, sup: 1, pvo: 1, strike: 0 });
  if (sb) { s.sd.forEach(D => { D.budget = 2000; D.ammo = 1200; D.cp = 60; D.sp = 300; }); }
  if (o.asst) for (const q of duo ? [0, 1] : [me]) Object.assign(s.sd[q].auto, { pvo: 1 });
  return s;
}

// ───────────────────────── кампания ─────────────────────────
const W = { ua: { north: ['UA-30', 'UA-32', 'UA-74', 'UA-18', 'UA-71'], sea: ['UA-51', 'UA-48', 'UA-65', 'UA-43', 'UA-40'], east: ['UA-63', 'UA-59', 'UA-12', 'UA-23', 'UA-14', 'UA-09'], rear: ['UA-46', 'UA-56', 'UA-07', 'UA-21', 'UA-61', 'UA-68', 'UA-26', 'UA-77'] },
  ru: { north: ['RU-MOW', 'RU-MOS', 'RU-TUL', 'RU-KLU', 'RU-RYA', 'RU-TVE', 'RU-VLA'], sea: ['RU-KDA', 'RU-AD', 'RU-ROS', 'RU-STA', 'RU-KL', 'RU-DA'], east: ['RU-BEL', 'RU-KRS', 'RU-BRY', 'RU-VOR', 'RU-ORL', 'RU-LIP', 'RU-SMO'], rear: ['RU-SPE', 'RU-LEN', 'RU-PSK', 'RU-NGR', 'RU-KR', 'RU-MUR', 'RU-ARK', 'RU-VLG'] } };
const Z = side => side ? W.ru : W.ua;

/** Общая механика миссий: одинакова для обеих сторон, зоны подставляются зеркально. */
const CORE = [
  { hours: 9, early: 7.6, lim: 60, start: 21, foe: 'off', res: { budget: -160, ammo: -120, sp: -20 }, zone: 'north',
    obj: [{ k: 'kill', v: 18, main: 1, m: 'Сбить {v} воздушных целей' }, { k: 'pot', v: 94, main: 1, m: 'Сохранить потенциал не ниже 94%' }, { k: 'rate', v: 78, m: 'Перехватить не меньше 78% целей' }, { k: 'det', v: 36, m: 'Обнаружить {v} воздушных объектов' }],
    scr: (z, f, m) => [
      { h: .05, k: 'msg', m: 'Командующий, на рубеже обнаружения пока тихо. Выберите любой ЗРК на карте: справа появятся его зона и действия.' },
      { h: .2, k: 'raid', s: f, reg: z, mix: { uav: 5, decoy: 2 }, n: 1 }, { h: 1.4, k: 'msg', m: 'Первые группы БПЛА в воздухе. Цели можно назначить приоритетными, а истребители поднять вручную.' },
      { h: 1.6, k: 'raid', s: f, reg: z, mix: { uav: 7, decoy: 3 }, n: 1 }, { h: 3.4, k: 'raid', s: f, mix: { uav: 7, decoy: 3, jet: 1 }, n: 2 },
      { h: 4.6, k: 'res', s: m, budget: 90, ammo: 80, m: 'Прибыло пополнение: бюджет +90, боекомплект +80' }, { h: 5, k: 'raid', s: f, reg: z, mix: { uav: 8, cruise: 3 }, n: 1 }] },
  { hours: 24, early: 22, lim: 55, start: 17, foe: 'ai', raid: .55, zone: 'all',
    obj: [{ k: 'energy', v: [66, 80], main: 1, m: 'Удержать энергоснабжение не ниже {v}%' }, { k: 'keep', t: 'power', v: [12, 13], main: 1, m: 'Сохранить в работе {v} энергоузлов' }, { k: 'rate', v: 76, m: 'Перехватить не меньше 76% целей' }, { k: 'train', v: [12, 4], m: 'Принять эшелонов: {v}' }],
    scr: (z, f) => [{ h: .1, k: 'msg', m: 'Разведка: противник готовит серию ударов по энергоузлам. Прикройте их средними и ближними ЗРК, держите бригады в резерве.' }, { h: .4, k: 'raid', s: f, t: ['power'], mix: { uav: 8, decoy: 4 }, n: 2 }, { h: 8, k: 'raid', s: f, t: ['power'], mix: { uav: 9, decoy: 3, cruise: 4 }, n: 2 }, { h: 16, k: 'raid', s: f, t: ['power'], mix: { uav: 8, decoy: 4, cruise: 5, ball: 1 }, n: 3 }] },
  { hours: 30, lim: 55, start: 4, foe: 'ai', raid: .7, zone: 'sea',
    obj: [{ k: 'keep', less: [5, 4], zone: 1, main: 1, m: 'Удержать объекты приморской зоны: потерять не больше {less}' }, { k: 'hits', v: 25, main: 1, m: 'Нанести 25 точных попаданий по объектам противника' }, { k: 'kill', cls: 'cruise', v: 20, m: 'Сбить {v} крылатых ракет' }, { k: 'lost', v: 3, m: 'Потерять не больше 3 подразделений' }],
    scr: (z, f) => [{ h: .1, k: 'msg', m: 'Над морем низкие цели видны поздно: радарное поле обрывается у берега. Поднимите самолёт ДРЛО и выдвиньте мобильные РЛС.' }, { h: .5, k: 'storm', reg: z[0], pw: .8 }, { h: 1.5, k: 'raid', s: f, reg: z, mix: { uav: 7, cruise: 4 }, n: 2 }, { h: 10, k: 'storm', reg: z[2], pw: .9 }, { h: 11, k: 'raid', s: f, reg: z, mix: { cruise: 7, decoy: 4 }, n: 2 }, { h: 21, k: 'raid', s: f, reg: z, mix: { uav: 8, cruise: 6, ball: 1 }, n: 2 }] },
  { hours: 36, lim: 50, start: 20, foe: 'ai', raid: .8, zone: 'east',
    obj: [{ k: 'kill', v: 150, main: 1, m: 'Сбить {v} воздушных целей' }, { k: 'pot', v: 80, main: 1, m: 'Сохранить потенциал не ниже 80%' }, { k: 'lost', v: 2, m: 'Потерять не больше 2 подразделений' }, { k: 'rate', v: 68, m: 'Перехватить не меньше 68% целей' }],
    scr: (z, f) => [{ h: .1, k: 'msg', m: 'Ожидаются плотные группы БПЛА с имитаторами. Берегите дорогие ракеты: переводите дальние ЗРК в режим экономии, работайте огневыми группами и РЭБ.' }, { h: .4, every: 6, till: 34, k: 'raid', s: f, reg: z, mix: { uav: 11, decoy: 6, jet: 2 }, n: 2 }] },
  { hours: 36, lim: 50, start: 1, foe: 'ai', raid: .85, zone: 'rear',
    obj: [{ k: 'keep', t: 'radar', v: 11, main: 1, m: 'Вернуть в строй 11 РЛС к концу операции' }, { k: 'cov', v: 1, main: 1, m: 'Найти и ликвидировать скрытую пусковую площадку' }, { k: 'pot', v: 84, m: 'Закончить с потенциалом не ниже 84%' }, { k: 'det', v: 220, m: 'Обнаружить {v} воздушных объектов' }],
    scr: (z, f, m) => [{ h: 0, k: 'dark', s: m, reg: z, hp: 14 }, { h: 0, k: 'covert', s: f, reg: z }, { h: .1, k: 'msg', m: 'Радиолокационное поле в тылу пробито. Перебросьте мобильные РЛС, восстановите станции и проведите контрразведку в тыловых регионах: где-то там готовят пуск.' }, { h: 1, k: 'raid', s: f, reg: z, mix: { uav: 8, decoy: 2, cruise: 2 }, n: 2 }, { h: 14, k: 'raid', s: f, t: ['radar'], mix: { uav: 6, cruise: 4 }, n: 2 }, { h: 26, k: 'raid', s: f, reg: z, mix: { uav: 9, cruise: 5 }, n: 2 }] },
  { hours: 48, lim: 50, start: 6, foe: 'ai', raid: .8, zone: 'deep', res: { st: { uav: 60, decoy: 30, jet: 14, cruise: 26, ball: 8, recon: 4 }, cp: 14 },
    obj: [{ k: 'crit', t: 'factory', v: 3, main: 1, m: 'Вывести из строя 3 оборонных завода противника' }, { k: 'pot', v: 82, main: 1, m: 'Сохранить собственный потенциал не ниже 82%' }, { k: 'hits', v: 90, m: 'Добиться 90 попаданий' }, { k: 'raids', v: 12, m: 'Провести 12 ударных операций' }],
    scr: () => [{ h: .1, k: 'msg', m: 'Наступательная фаза. Разведайте заводы, проложите маршруты в обход ПВО и синхронизируйте волны: имитаторы вперёд, ракеты следом.' }] },
  { hours: 48, lim: 45, start: 19, foe: 'ai', raid: 1.05, zone: 'all', res: { budget: 120, ammo: 160, sp: 40 },
    obj: [{ k: 'pot', v: 70, main: 1, m: 'Сохранить потенциал не ниже 70%' }, { k: 'energy', v: [52, 66], main: 1, m: 'Удержать энергоснабжение не ниже {v}%' }, { k: 'rate', v: 63, m: 'Перехватить не меньше 63% целей' }, { k: 'kill', cls: 'ball', v: 4, m: 'Сбить баллистических ракет: {v}' }],
    scr: (z, f) => [{ h: .1, k: 'msg', m: 'Противник накопил ракеты всех типов. Удары пойдут волнами сразу по нескольким направлениям, включая глубокий тыл.' }, { h: 1, every: 12, till: 46, k: 'raid', s: f, mix: { uav: 10, decoy: 6, jet: 2, cruise: 7, ball: 2 }, n: 4 }] },
  { hours: 96, lim: 45, start: 5, foe: 'ai', raid: 1.1, zone: 'all', res: { budget: 160, ammo: 160, sp: 60, cp: 10 },
    obj: [{ k: 'foe', v: 80, main: 1, m: 'Снизить потенциал противника до 80%' }, { k: 'pot', v: 74, main: 1, m: 'Удержать собственный потенциал не ниже 74%' }, { k: 'cov', v: 2, m: 'Ликвидировать 2 скрытые площадки' }, { k: 'energy', v: 85, m: 'Закончить с энергоснабжением не ниже 85%' }],
    scr: () => [{ h: .1, k: 'msg', m: 'Решающая операция. Противник действует без ограничений, в вашем распоряжении вся территория страны и все средства.' }] },
];
const TXT = [
  [ // Украина
    { n: 'Первая тревога', p: 'Киев и северные области', b: 'Радиотехнические посты фиксируют групповой взлёт БПЛА. Проведите первую ночь без потерь в энергетике и убедитесь, что оповещение, ЗРК и авиация работают как единая система.' },
    { n: 'Энергощит', p: 'Вся территория Украины', b: 'Противник переключился на энергоузлы. Обесточенный регион даёт меньше доходов, а РЛС в нём теряют дальность. Распределите прикрытие по всей стране: от Закарпатья до Луганщины.' },
    { n: 'Черноморский рубеж', p: 'Одесса, Николаев, Херсон, Крым', b: 'С моря идут низколетящие ракеты, грозовой фронт сужает обзор. Удержите порты и базы юга и ответьте по объектам, с которых ведутся пуски.' },
    { n: 'Восточный фланг', p: 'Харьков, Сумы, Днепр, Запорожье, Донбасс', b: 'Каждые шесть часов через линию соприкосновения идут плотные рои БПЛА. Нужна экономная оборона: дешёвые средства впереди, дальние ЗРК в резерве.' },
    { n: 'Слепая зона', p: 'Львов, Волынь, Ровно, Закарпатье', b: 'После удара по западным областям половина станций молчит. Восстановите радиолокационное поле и найдите площадку, с которой запускали аппараты в глубоком тылу.' },
    { n: 'Дальний рейд', p: 'Промышленные районы противника', b: 'Перехватываем инициативу. Цель — оборонные заводы от Поволжья до Урала. Маршруты длинные, поэтому без разведки и имитаторов не обойтись.' },
    { n: 'Массированный удар', p: 'Все области одновременно', b: 'Четыре большие волны по всем направлениям. Держите резерв боекомплекта, чередуйте позиции и не оставляйте запад и центр без прикрытия.' },
    { n: 'Чистое небо', p: 'Весь театр', b: 'Финальная операция кампании: подорвать потенциал противника и сохранить собственный. Победа откроет достижение кампании.' },
  ],
  [ // Россия
    { n: 'Первая тревога', p: 'Москва и центральные области', b: 'Радиотехнические посты фиксируют групповой взлёт БПЛА. Проведите первую ночь без потерь в энергетике и убедитесь, что оповещение, ЗРК и авиация работают как единая система.' },
    { n: 'Энергетический рубеж', p: 'Вся территория России', b: 'Противник переключился на энергоузлы. Обесточенный регион даёт меньше доходов, а РЛС в нём теряют дальность. Распределите прикрытие по всей стране: от Калининграда до Приморья.' },
    { n: 'Южный фланг', p: 'Краснодар, Ростов, Ставрополь, Дагестан', b: 'С моря идут низколетящие ракеты, грозовой фронт сужает обзор. Удержите порты и базы юга и ответьте по объектам, с которых ведутся пуски.' },
    { n: 'Западный рубеж', p: 'Белгород, Курск, Брянск, Воронеж, Смоленск', b: 'Каждые шесть часов через линию соприкосновения идут плотные рои БПЛА. Нужна экономная оборона: дешёвые средства впереди, дальние ЗРК в резерве.' },
    { n: 'Слепая зона', p: 'Санкт-Петербург, Карелия, Мурманск, Архангельск', b: 'После удара по северо-западу половина станций молчит. Восстановите радиолокационное поле и найдите площадку, с которой запускали аппараты в глубоком тылу.' },
    { n: 'Дальний рейд', p: 'Промышленные районы противника', b: 'Перехватываем инициативу. Цель — оборонные заводы от Днепра до Карпат. ПВО противника плотная, поэтому без разведки и имитаторов не обойтись.' },
    { n: 'Массированный удар', p: 'Все регионы одновременно', b: 'Четыре большие волны по всем направлениям. Держите резерв боекомплекта, чередуйте позиции и не оставляйте Урал, Сибирь и Дальний Восток без прикрытия.' },
    { n: 'Чистое небо', p: 'Весь театр', b: 'Финальная операция кампании: подорвать потенциал противника и сохранить собственный. Победа откроет достижение кампании.' },
  ],
];
/** Значение цели может быть парой [Украина, Россия]: география разная, а сложность должна быть равной. */
const forSide = (g, side, d) => {
  const at = v => Array.isArray(v) ? v[side] : v, q = { ...g, v: at(g.v) }; if (d === 0 && (g.k === 'kill' || g.k === 'det')) q.v = Math.round(q.v * .72); // на лёгком уровне целей в воздухе меньше
  if (g.less !== undefined) q.less = at(g.less);
  q.m = q.m.replace('{v}', q.v).replace('{less}', q.less); return q;
};
export const missions = (side, d = 1) => CORE.map((c, i) => ({ i, ...c, obj: c.obj.map(g => forSide(g, side, d)), ...TXT[side][i] }));
export const CAMP_N = CORE.length;
export const upCost = lvl => lvl + 1;
export const UP_INFO = Object.fromEntries(Object.entries(UPS).map(([k, v]) => [k, v]));

function goals(env, s, list, side, zone) {
  return list.map(g => {
    const q = { ...g }; delete q.zone; delete q.less;
    if (g.zone) q.reg = zone;
    if (g.less !== undefined) q.v = s.sites.filter(o => o.s === side && (!g.t || o.t === g.t) && (!q.reg || q.reg.includes(env.regions[o.reg - 1].code))).length - g.less;
    return q;
  });
}
function createMission(env, o, me, foe, seed) {
  const c = missions(me, o.diff ?? 1)[o.idx], t = TXT[me][o.idx], z = c.zone === 'all' || c.zone === 'deep' ? env.regions.filter(r => r.side === me).map(r => r.code) : Z(me)[c.zone], ctl = ['me', 'me']; ctl[foe] = c.foe;
  const d = o.diff ?? 1, s = newState(env, { seed, t0: T0(c.start), mode: 'camp', me, ctl, diff: d, name: `${t.n}`, opt: { hours: c.hours, lim: c.lim, ev: o.idx ? 1 : 0, wx: 1, raid: (c.raid || 1) * [.75, 1, 1.2, 1.35][d], early: c.early || 0 }, scr: c.scr(z, foe, me).map(q => ({ ...q })) });
  s.camp = o.idx;
  s.sd[foe].inc = DIFF[d].inc; if (c.foe === 'off') Object.assign(s.sd[foe].auto, { pvo: 1, strike: 0 });
  for (const q of s.scr) if (q.k === 'raid' && q.mix) q.mix = scale(q.mix, [.75, 1, 1.15, 1.3][d]);
  if (c.res) add(s.sd[me], c.res);
  Object.assign(s.sd[me].up, o.up || {});
  s.obj = goals(env, s, c.obj, me, z);
  return s;
}

// ───────────────────────── сценарии ─────────────────────────
export const THEME_N = { '': 'Любые цели', power: 'Энергетика', blind: 'РЛС и командные пункты', air: 'Аэродромы и базы', supply: 'Снабжение и узлы', plant: 'Промышленность', deep: 'Глубокий тыл' };
export const SIZE_N = { small: 'Малая группа', mid: 'Средний удар', mass: 'Массированный удар' };
export const GOAL_N = {
  pot: 'Сохранить свой потенциал, %', foe: 'Снизить потенциал противника до, %', energy: 'Энергоснабжение не ниже, %', kill: 'Сбить целей', rate: 'Доля перехвата, %', hits: 'Попаданий по объектам противника',
  crit: 'Вывести из строя объектов', lost: 'Потерять подразделений не больше', train: 'Принять эшелонов', cov: 'Раскрыть скрытых площадок', raids: 'Провести ударных операций', det: 'Обнаружить объектов',
};
export const blankScenario = () => ({ v: 1, name: 'Новый сценарий', desc: '', start: 7, hours: 48, lim: 40, diff: 1, raid: 1, ev: 1, wx: 1, force: [1, 1], res: [{ budget: 420, ammo: 520, cp: 18, sp: 45 }, { budget: 420, ammo: 520, cp: 18, sp: 45 }], arms: [1, 1], waves: [], goals: [{ k: 'pot', v: 75, main: 1 }] });
export const SCENARIOS = [
  { ...blankScenario(), id: 'b1', name: 'Ночь тысячи целей', desc: 'Двенадцать часов непрерывных волн. Обе стороны бьют всем, что есть; решает расход боекомплекта.', start: 20, hours: 12, lim: 40, raid: 1.2, arms: [1.8, 1.8], res: [{ budget: 500, ammo: 900, cp: 30, sp: 80 }, { budget: 500, ammo: 900, cp: 30, sp: 80 }], waves: [{ h: .5, every: 2, till: 10, by: 'foe', size: 'mass', theme: '' }], goals: [{ k: 'pot', v: 78, main: 1 }, { k: 'rate', v: 66 }, { k: 'kill', v: 150 }] },
  { ...blankScenario(), id: 'b2', name: 'Блэкаут', desc: 'Сеть повреждена с первой минуты. Восстановите энергетику раньше, чем противник добьёт её.', start: 3, hours: 48, dark: ['power'], raid: .9, res: [{ budget: 620, ammo: 420, cp: 24, sp: 60, crews: 11 }, { budget: 620, ammo: 420, cp: 24, sp: 60, crews: 11 }], waves: [{ h: 6, every: 10, till: 40, by: 'foe', size: 'mid', theme: 'power' }], goals: [{ k: 'energy', v: [64, 48], main: 1 }, { k: 'train', v: 12 }, { k: 'pot', v: 82 }] },
  { ...blankScenario(), id: 'b3', name: 'Глубокий тыл', desc: 'Основные события далеко от фронта: Карпаты, Урал, Сибирь, Дальний Восток. Скрытые площадки, эшелоны и контрразведка.', start: 9, hours: 60, raid: .8, covert: 3, waves: [{ h: 3, every: 9, till: 55, by: 'foe', size: 'mid', theme: 'deep' }], goals: [{ k: 'cov', v: 2, main: 1 }, { k: 'pot', v: 82, main: 1 }, { k: 'train', v: 10 }] },
  { ...blankScenario(), id: 'b4', name: 'Ракетный кризис', desc: 'Противник сделал ставку на крылатые и баллистические ракеты. Времени на реакцию почти нет.', start: 23, hours: 30, raid: .7, mix: 1, res: [{ budget: 460, ammo: 760, cp: 24, sp: 120 }, { budget: 460, ammo: 760, cp: 24, sp: 120 }], waves: [{ h: 1, every: 5, till: 28, by: 'foe', size: 'mid', mix: { cruise: 7, ball: 3, decoy: 3 }, n: 2 }], goals: [{ k: 'pot', v: 78, main: 1 }, { k: 'kill', v: 130 }, { k: 'lost', v: 2 }] },
  { ...blankScenario(), id: 'b5', name: 'Контрудар', desc: 'Запасы полны, сутки на то, чтобы сломать наступательный потенциал противника.', start: 5, hours: 30, raid: .8, arms: [2.4, 2.4], res: [{ budget: 480, ammo: 620, cp: 50, sp: 70 }, { budget: 480, ammo: 620, cp: 50, sp: 70 }], goals: [{ k: 'foe', v: [89, 87], main: 1 }, { k: 'hits', v: 120 }, { k: 'pot', v: 90 }] },
];
export const goalText = g => ({ pot: `Сохранить потенциал не ниже ${g.v}%`, foe: `Снизить потенциал противника до ${g.v}%`, energy: `Удержать энергоснабжение не ниже ${g.v}%`, kill: `Сбить ${g.v} целей`, rate: `Перехватить не меньше ${g.v}% целей`, hits: `Добиться ${g.v} попаданий`, crit: `Вывести из строя ${g.v} объектов противника`, lost: `Потерять не больше ${g.v} подразделений`, train: `Принять ${g.v} эшелонов`, cov: `Ликвидировать скрытых площадок: ${g.v}`, raids: `Провести ${g.v} ударных операций`, det: `Обнаружить ${g.v} объектов` }[g.k] || '');

function createScenario(env, o, me, foe, seed) {
  const c = o.scen, ctl = me ? ['ai', 'me'] : ['me', 'ai'];
  const s = newState(env, { seed: c.seed ?? seed, t0: T0(c.start), mode: 'scen', me, ctl, diff: o.diff ?? c.diff, name: c.name, opt: { hours: c.hours, lim: c.lim, ev: c.ev, wx: c.wx, raid: c.raid || .2 },
    units: START_UNITS.map((u, i) => scale(u, c.force[i])), wings: START_WINGS.map((u, i) => scale(u, Math.min(2, c.force[i]))) });
  if (!c.raid) { s.ctl[foe] = 'off'; Object.assign(s.sd[foe].auto, { pvo: 1 }); }
  s.sd[foe].inc = DIFF[s.diff].inc;
  s.sd.forEach((D, i) => { Object.assign(D, c.res[i]); D.st = scale(D.st, c.arms[i]); });
  if (c.dark) for (const q of s.sites) if (c.dark.includes(q.t)) q.hp = q.kh = q.id % 3 ? 26 : 62;
  s.scr = (c.waves || []).map(w => ({ k: 'raid', h: w.h, ...(w.every ? { every: w.every, till: w.till || c.hours } : {}), s: w.by === 'foe' ? foe : w.by === 'me' ? me : w.by, size: w.size, ...(w.theme ? { theme: w.theme } : {}), ...(w.mix ? { mix: w.mix, n: w.n || 1 } : {}), rf: w.rf || 1, skill: .85 }));
  for (let i = 0; i < (c.covert || 0); i++) for (const q of [0, 1]) s.scr.push({ h: i * 8, k: 'covert', s: q });
  if (c.desc) s.scr.push({ h: .03, k: 'msg', m: c.desc });
  s.obj = (c.goals || []).map(g => { const q = { ...g, v: Array.isArray(g.v) ? g.v[me] : g.v }; return { ...q, m: goalText(q) }; });
  return s;
}
/** Проверка сценария, пришедшего по коду: лишнее отбрасывается, числа ограничиваются. */
export function cleanScenario(q) {
  const N = (v, a, b, d) => Number.isFinite(+v) ? Math.min(b, Math.max(a, +v)) : d, B = blankScenario(), S = (v, n) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
  const two = (l, f) => [0, 1].map(i => f(Array.isArray(l) ? l[i] : undefined));
  const M = { uav: 60, decoy: 40, jet: 16, cruise: 40, ball: 12 };
  return { ...B, name: S(q.name, 60) || B.name, desc: S(q.desc, 400), start: N(q.start, 0, 23, 7), hours: N(q.hours, 4, 240, 48), lim: N(q.lim, 0, 90, 40), diff: N(q.diff, 0, 3, 1) | 0, raid: N(q.raid, 0, 2.5, 1), ev: N(q.ev, 0, 2, 1) | 0, wx: q.wx ? 1 : 0,
    force: two(q.force, v => N(v, .2, 2, 1)), arms: two(q.arms, v => N(v, 0, 4, 1)), res: two(q.res, v => ({ budget: N(v?.budget, 0, 5000, 420), ammo: N(v?.ammo, 0, 3000, 520), cp: N(v?.cp, 0, 60, 18), sp: N(v?.sp, 0, 400, 45), ...(v?.crews ? { crews: N(v.crews, 1, 14, 6) | 0 } : {}) })),
    ...(Number.isFinite(+q.seed) && q.seed !== null && q.seed !== '' ? { seed: +q.seed >>> 0 } : {}), ...(Array.isArray(q.dark) ? { dark: q.dark.filter(t => ['power', 'radar', 'airfield', 'factory', 'hub', 'depot'].includes(t)) } : {}), ...(q.covert ? { covert: N(q.covert, 0, 4, 0) | 0 } : {}),
    waves: (Array.isArray(q.waves) ? q.waves : []).slice(0, 24).map(w => ({ h: N(w.h, 0, 240, 1), ...(w.every ? { every: N(w.every, 1, 48, 6), till: N(w.till, 1, 240, 48) } : {}), by: w.by === 'me' ? 'me' : 'foe', size: SIZE_N[w.size] ? w.size : 'mid', theme: THEME_N[w.theme] ? w.theme : '', ...(w.mix ? { mix: Object.fromEntries(Object.entries(M).map(([k, m]) => [k, N(w.mix[k], 0, m, 0) | 0])), n: N(w.n, 1, 4, 1) | 0 } : {}) })),
    goals: mainGoal((Array.isArray(q.goals) ? q.goals : []).slice(0, 8).filter(g => GOAL_N[g.k]).map(g => ({ k: g.k, v: N(Array.isArray(g.v) ? Math.round((+g.v[0] + +g.v[1]) / 2) : g.v, 0, 2000, 1), ...(g.main ? { main: 1 } : {}) }))) };
}
/** Без главной задачи победа не определена: главной становится первая. */
const mainGoal = l => { if (l.length && !l.some(g => g.main)) l[0].main = 1; return l; };
export const sideName = s => SIDES[s].name;
export const totalUnits = () => Object.keys(UNIT).length;
