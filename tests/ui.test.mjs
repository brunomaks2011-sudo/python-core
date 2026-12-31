// Проверки интерфейса в настоящем браузере: клики мышью, касания, клавиши, сохранения.
//   node --test tests/ui.test.mjs
// Нужен Playwright с Chromium (npm i -g playwright). Без него проверки пропускаются.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join, normalize } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'game');
const TYPE = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', webp: 'image/webp', woff2: 'font/woff2' };
let pw = null;
try { pw = createRequire(import.meta.url)('playwright'); } catch { /* браузера нет */ }

const NAME = ['Украина', 'Россия'], HOME = ['UA-53', 'RU-VOR'];
let srv, br, url;

/** Ждёт загрузку. Подложка в тестах рисуется программно, поэтому её разрешение снижено. */
async function ready(page) {
  await page.waitForFunction(() => document.querySelector('#boot').hidden, null, { timeout: 60000 });
  await page.evaluate(() => { app.view.autoQ = false; app.view.setQ(.3); });
}
/** Открывает игру в чистом профиле и собирает ошибки страницы. */
async function open(o = {}) {
  const ctx = await br.newContext({ viewport: { width: o.w || 1440, height: o.h || 900 }, hasTouch: !!o.touch, isMobile: !!o.touch, locale: 'ru-RU' });
  const page = await ctx.newPage(), errs = [];
  page.on('pageerror', e => errs.push(e.stack.split('\n').slice(0, 3).join(' | ')));
  page.on('console', m => { if (m.type() === 'error' || (m.type() === 'warning' && !/GL Driver|GPU stall|swiftshader/i.test(m.text()))) errs.push(m.text().slice(0, 300)); });
  await page.goto(url + '?debug');
  await ready(page);
  return { page, errs, ctx, end: async () => { await ctx.close(); assert.deepEqual(errs, [], 'ошибки на странице'); } };
}
const pause = (page, ms = 250) => page.waitForTimeout(ms);
const click = async (page, sel) => { await page.locator(sel).first().click({ timeout: 8000 }); await pause(page, 180); };
/** Начинает партию через меню, как это делает игрок. */
async function play(page, side, mode = 'ai') {
  await click(page, `[data-do="mode"][data-v="${mode}"]`);
  await click(page, `[data-do="mset"][data-k2="side"][data-v="${side}"]`);
  await click(page, '[data-do="start"]');
  await page.waitForFunction(() => window.app.playing);
  await pause(page, 400);
}
/** Прокручивает партию без ожидания реального времени. */
const run = (page, n) => page.evaluate(n => { for (let i = 0; i < n && !app.S.s.over; i++) app.S.step(); app.ses.drain(); app.brief = null; app.S.s.ch = []; app.toasts = []; app.dirty = true; }, n);
const at = (page, code) => page.evaluate(c => { const r = app.S.e.regions.find(q => q.code === c), v = app.view.cam; app.view.focus(r.lx, r.ly, 7.4, 0); return [Math.round(v.sx(r.lx)), Math.round(v.sy(r.ly))]; }, code);

describe('интерфейс', { skip: pw ? false : 'Playwright не установлен', concurrency: 3, timeout: 120000 }, () => {
  before(async () => {
    srv = createServer(async (q, r) => {
      if (q.url.startsWith('/api/')) { r.writeHead(200, { 'Content-Type': 'application/json' }); return r.end('{}'); } // сетевого сервера в этих проверках нет
      const p = normalize(decodeURIComponent(q.url.split('?')[0])).replace(/\/$/, '/index.html');
      try { const b = await readFile(join(root, p)); r.writeHead(200, { 'Content-Type': TYPE[p.split('.').pop()] || 'application/octet-stream' }); r.end(b); } catch { r.writeHead(404); r.end(); }
    });
    await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
    url = `http://127.0.0.1:${srv.address().port}/`;
    br = await pw.chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  });
  after(async () => { await br?.close(); srv?.close(); });

  test('меню: обе стороны и все режимы', async () => {
    const { page, end } = await open();
    const modes = await page.$$eval('[data-do="mode"]', l => l.map(b => b.dataset.v));
    assert.deepEqual(modes, ['camp0', 'camp1', 'ai', 'free', 'sandbox', 'scen', 'duo']);
    for (const m of modes) { await click(page, `[data-do="mode"][data-v="${m}"]`); assert.ok((await page.innerText('#menu')).length > 100, `пустой экран ${m}`); await click(page, '#menu [data-do="scr"]'); }
    await end();
  });

  for (const side of [0, 1]) {
    test(`${NAME[side]}: в панелях и окнах нет пустых значений и обрезанных надписей`, async () => {
      const { page, end } = await open({ w: side ? 1440 : 1200, h: 800 }), bad = new Set();
      await play(page, side); await run(page, 14000);
      const scan = async where => {
        await page.evaluate(() => { app.dirty = true; }); await pause(page, 160);
        for (const t of await page.evaluate(() => {
          const l = (document.body.innerText.match(/[^\n]*(undefined|NaN|\[object|Infinity)[^\n]*/g) || []).map(t => 'пустое значение: ' + t);
          for (const e of document.querySelectorAll('#app *')) {
            if (!e.offsetParent || e.closest('svg') || !e.textContent.trim() || e.scrollWidth <= e.clientWidth + 1) continue;
            const c = getComputedStyle(e);
            if (c.overflowX === 'hidden' && (c.textOverflow === 'ellipsis' || c.whiteSpace === 'nowrap')) l.push('обрезано: ' + e.textContent.trim().slice(0, 60));
          }
          return l;
        })) bad.add(`${where}: ${t}`);
      };
      for (const v of ['eq', 'obj', 'units', 'res']) { await page.evaluate(v => { app.tabL = v; }, v); await scan('слева ' + v); }
      for (const v of ['log', 'note', 'hist', 'sys']) { await page.evaluate(v => { app.tabD = v; }, v); await scan('снизу ' + v); }
      const pick = await page.evaluate(s => {
        const S = app.S.s, first = (l, t) => { const seen = new Set(), k = q => q.k ?? q.t; return l.filter(q => !seen.has(k(q)) && seen.add(k(q))).map(q => ({ t, id: q.id })); };
        return [...first(S.sites.filter(q => q.s === s), 'site'), ...first(S.units.filter(q => q.s === s), 'unit'), ...first(S.air.filter(q => q.s === s), 'air'), ...app.view.D.regions.filter((r, i) => i % 11 === 0).map(r => ({ t: 'region', id: r.id }))];
      }, side);
      assert.ok(pick.length > 25);
      for (const q of pick) { await page.evaluate(q => app.select(q), q); await scan(`справа ${q.t} ${q.id}`); }
      for (const n of ['menu', 'stats', 'save', 'load', 'cfg', 'help']) { await page.evaluate(n => app.act('dlg', { n }), n); await scan('окно ' + n); await page.evaluate(() => app.act('close', {})); }
      assert.deepEqual([...bad], []);
      await end();
    });

    test(`${NAME[side]}: командный центр и ход времени`, async () => {
      const { page, end } = await open();
      await play(page, side);
      const top = await page.innerText('#top');
      assert.match(top, /AIR DEFENSE COMMAND/); assert.match(top, side ? /России/ : /Украины/); assert.match(top, /\d\d:\d\d/);
      assert.equal(await page.evaluate(() => app.me), side);
      // пробел запускает время, затем снова ставит паузу
      const t0 = await page.evaluate(() => app.S.s.t); await page.keyboard.press('Space'); await pause(page, 900);
      const t1 = await page.evaluate(() => app.S.s.t); assert.ok(t1 > t0, 'время не идёт');
      await page.keyboard.press('Space'); await pause(page, 200); const t2 = await page.evaluate(() => app.S.s.t); await pause(page, 400); assert.equal(await page.evaluate(() => app.S.s.t), t2, 'пауза не остановила время');
      await run(page, 5200); await pause(page, 300);
      for (const v of ['eq', 'obj', 'units', 'res']) { await click(page, `#left .tabs [data-do="tabL"][data-v="${v}"]`); assert.ok((await page.innerText('#left')).length > 120, `пустая вкладка ${v}`); }
      const tabs = await page.$$('#dock .tabs button'); assert.equal(tabs.length, 4); for (const b of tabs) { await b.click(); await pause(page, 150); assert.ok((await page.innerText('#dock')).length > 60); }
      await click(page, '#top [data-do="dlg"][data-n="stats"]'); assert.match(await page.innerText('#dlg'), /Статистика сторон/);
      await end();
    });

    test(`${NAME[side]}: карточка региона, масштаб и перемещение карты`, async () => {
      const { page, end } = await open();
      await play(page, side); await run(page, 5200);
      const [x, y] = await at(page, HOME[side]); await pause(page, 500);
      await page.evaluate(c => app.select({ t: 'region', id: app.S.e.regions.find(q => q.code === c).id }), HOME[side]); await pause(page, 300);
      const txt = await page.innerText('#right');
      for (const w of [side ? 'Воронежская' : 'Полтавська|Полтавская', 'Контролирует', NAME[side], 'Энергоснабжение', 'Инфраструктура', 'Объекты', 'События']) assert.match(txt, new RegExp(w, 'i'), `в карточке региона нет «${w}»`);
      const z0 = await page.evaluate(() => app.view.cam.z); await page.mouse.move(x, y); await page.mouse.wheel(0, -500); await pause(page, 700);
      assert.ok(await page.evaluate(() => app.view.cam.z) > z0 + .2, 'колесо не приближает');
      const x0 = await page.evaluate(() => app.view.cam.x); await page.mouse.down(); await page.mouse.move(x - 160, y, { steps: 6 }); await page.mouse.up(); await pause(page, 400);
      assert.ok(await page.evaluate(() => app.view.cam.x) > x0, 'карта не перетаскивается');
      await page.keyboard.press('m'); await pause(page, 1300);
      const all = await page.evaluate(() => { const c = app.view.cam, b = app.view.D.box, p = c.pad; return c.sx(b.x0) >= p.l - 2 && c.sx(b.x1) <= c.w - p.r + 2 && c.sy(b.y0) >= p.t - 2 && c.sy(b.y1) <= c.h - p.b + 2; });
      assert.ok(all, '«Вся карта» не помещает всю территорию');
      await end();
    });

    test(`${NAME[side]}: развёртывание техники и удар по объекту`, async () => {
      const { page, end } = await open();
      await play(page, side); await run(page, 300);
      await page.evaluate(() => Object.assign(app.S.s.sd[app.me], { budget: 3000, ammo: 1500, cp: 50, sp: 300 })); await pause(page, 200);
      const [x, y] = await at(page, HOME[side]); await pause(page, 600);
      const n0 = await page.evaluate(() => app.S.s.ord.length + app.S.s.units.length);
      await click(page, '#left [data-do="deploy"]:not([disabled])'); await page.mouse.move(x + 24, y + 18); await page.mouse.click(x + 26, y + 20); await pause(page, 300);
      assert.ok(await page.evaluate(() => app.S.s.ord.length + app.S.s.units.length) > n0, 'заказ не принят');
      // удар: ближайший разведанный объект противника
      const tg = await page.evaluate(() => { const S = app.S, l = S.s.sites.filter(q => q.s !== app.me && q.kn).sort((a, b) => S.e.frontKm[a.reg - 1] - S.e.frontKm[b.reg - 1]); return l[0].id; });
      await page.evaluate(id => app.act('raid', { id }), tg); await pause(page, 400);
      await click(page, '#right [data-do="raidGo"]:not([disabled])');
      assert.equal(await page.evaluate(() => app.S.s.raids.filter(r => r.s === app.me).length), 1, 'операция не началась');
      await end();
    });

    test(`${NAME[side]}: сохранение переживает перезагрузку`, async () => {
      const { page, end } = await open();
      await play(page, side); await run(page, 2400);
      const a = await page.evaluate(async () => { app.ses.paused = true; const r = app.record('save:test', 'Проверка'); app.act('dlg', { n: 'save' }); return JSON.stringify(app.S.s).length && r.state; });
      await pause(page, 300); await click(page, '#dlg [data-do="saveNew"]'); await pause(page, 500);
      await page.reload(); await ready(page); await pause(page, 300);
      await click(page, '#menu [data-do="dlg"][data-n="load"]'); await pause(page, 400); await click(page, '#dlg [data-do="loadKey"]'); await page.waitForFunction(() => window.app.playing); await pause(page, 300);
      assert.equal(await page.evaluate(() => JSON.stringify(app.S.s)), a, 'состояние после загрузки отличается');
      await end();
    });

    test(`${NAME[side]}: кампания открывает следующую операцию`, async () => {
      const { page, end } = await open();
      await click(page, `[data-do="mode"][data-v="camp${side}"]`); assert.equal(await page.$$eval('.ms', l => l.length), 8);
      assert.ok(await page.$eval('.ms:nth-of-type(2)', e => e.disabled)); await click(page, '[data-do="startCamp"]'); await page.waitForFunction(() => window.app.playing);
      await page.evaluate(() => { const S = app.S; Object.assign(S.s.sd[app.me].auto, { pvo: 1, air: 1, rep: 1, sup: 1 }); app.brief = null; while (!S.s.over) S.step(); app.finish(); });
      assert.equal(await page.evaluate(() => app.S.s.over.win), side, 'первая операция не выиграна'); await page.waitForSelector('#dlg .res-h.win');
      await click(page, '#dlg [data-do="campBack"]'); await pause(page, 400); assert.equal(await page.$eval('.ms:nth-of-type(2)', e => e.disabled), false);
      await click(page, '.up [data-do="up"]:not([disabled])'); assert.ok(await page.evaluate(s => Object.values(app.camp[s].up).some(v => v > 0), side));
      await end();
    });
  }

  test('песочница: запуск целей кликом и смена стороны', async () => {
    const { page, end } = await open();
    await play(page, 0, 'sandbox'); await page.evaluate(() => { app.brief = null; app.dirty = true; }); await pause(page);
    const [x, y] = await at(page, HOME[1]); await pause(page, 600); await click(page, '#right [data-do="sbAir"]'); await page.mouse.move(x, y); await page.mouse.click(x, y); await pause(page, 300);
    assert.ok(await page.evaluate(() => app.S.s.air.length) >= 4, 'цели не появились'); await page.keyboard.press('Escape');
    await click(page, '#right [data-do="swap"]'); assert.equal(await page.evaluate(() => app.me), 1); assert.match(await page.innerText('#top'), /России/);
    await end();
  });

  test('телефон: касания, панели, без прокрутки вбок', async () => {
    const { page, end } = await open({ w: 390, h: 844, touch: true });
    await play(page, 1); await run(page, 600); await pause(page, 300);
    for (const b of await page.$$('#nav button')) { await b.tap(); await pause(page, 250); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'страница шире экрана'); }
    await page.evaluate(() => { app.openSheet(''); app.cfg.slow = 0; app.ses.speed = 1; app.ses.paused = true; app.dirty = true; }); await pause(page, 300);
    await page.tap('#top [data-do="pause"]'); await pause(page, 300); for (const v of [2, 8, .25]) { await page.tap(`#top .sp[data-v="${v}"]`); await pause(page, 200); assert.equal(await page.evaluate(() => app.ses.speed), v, 'скорость не переключается касанием'); }
    await page.tap('#top [data-do="dlg"][data-n="menu"]'); await pause(page, 300); assert.ok(await page.$('#dlg [data-do="close"]')); await page.evaluate(() => app.close()); await pause(page, 200);
    await page.evaluate(() => { app.ses.paused = true; Object.assign(app.S.s.sd[app.me], { budget: 3000, ammo: 1500, cp: 50, sp: 300 }); }); await at(page, HOME[1]); await pause(page, 700);
    const n0 = await page.evaluate(() => app.S.s.ord.length); await page.evaluate(() => app.act('deploy', { key: Object.values(app.S.s.units).find(u => u.s === app.me).k })); await page.touchscreen.tap(200, 330); await pause(page, 250); await page.tap('#place [data-do="placeOk"]'); await pause(page, 250);
    assert.ok(await page.evaluate(() => app.S.s.ord.length) > n0, 'касание с подтверждением не сработало');
    await end();
  });
});
