// Мелкие помощники интерфейса: поиск узлов, экранирование, «вживление» HTML без потери фокуса и прокрутки.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const num = v => Math.round(v).toLocaleString('ru-RU').replace(/\u00a0/g, '\u202f');
export const plural = (n, a, b, c) => { const m = Math.abs(n) % 100, k = m % 10; return m > 10 && m < 20 ? c : k === 1 ? a : k > 1 && k < 5 ? b : c; };
/** Название в середине фразы: «крылатая ракета», но «Су-34» и «F-16» как есть. */
export const low = s => /^[А-ЯЁ][а-яё]{2}/.test(s || '') ? s[0].toLowerCase() + s.slice(1) : s || '';
/** Расстояние: до десяти километров с десятыми. */
export const kmTxt = v => v < 9.5 ? v.toFixed(1).replace('.', ',') : String(Math.round(v));
/** Длительность в игровых часах: «40 мин», «3 ч 20 мин», «2 сут 4 ч». */
export function dur(h) {
  const m = Math.max(0, Math.round(h * 60));
  if (m < 60) return `${m} мин`;
  if (m < 1440) return `${Math.floor(m / 60)} ч${m % 60 && m < 600 ? ` ${m % 60} мин` : ''}`;
  return `${Math.floor(m / 1440)} сут${Math.floor(m % 1440 / 60) ? ` ${Math.floor(m % 1440 / 60)} ч` : ''}`;
}

const tpl = document.createElement('template');
/** Обновляет содержимое el под новую разметку, меняя только отличия. Элементы с data-k сопоставляются по ключу. */
export function morph(el, html) {
  if (!el || el._html === html) return;
  el._html = html; tpl.innerHTML = html;
  kids(el, tpl.content);
}
const key = n => n.nodeType === 1 ? n.getAttribute('data-k') : null;
function kids(a, b) {
  let o = a.firstChild;
  const map = new Map();
  for (let c = o; c; c = c.nextSibling) { const k = key(c); if (k) map.set(k, c); }
  for (const n of [...b.childNodes]) {
    const k = key(n);
    if (k) {
      const m = map.get(k);
      if (m && m.nodeName === n.nodeName) { if (m !== o) a.insertBefore(m, o); else o = o.nextSibling; patch(m, n); map.delete(k); continue; }
      a.insertBefore(n, o); continue;
    }
    while (o && key(o) && map.has(key(o))) o = o.nextSibling;
    if (o && o.nodeType === n.nodeType && o.nodeName === n.nodeName) { const x = o.nextSibling; patch(o, n); o = x; } else a.insertBefore(n, o);
  }
  while (o) { const x = o.nextSibling; if (!(key(o) && !map.has(key(o)))) o.remove(); o = x; }
  for (const m of map.values()) m.remove();
}
function patch(o, n) {
  if (o.nodeType !== 1) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; return; }
  if (o.hasAttribute('data-keep')) return;
  for (const t of [...o.attributes]) if (!n.hasAttribute(t.name) && t.name !== 'open') o.removeAttribute(t.name);
  let v = null;
  for (const t of n.attributes) if (o.getAttribute(t.name) !== t.value) { o.setAttribute(t.name, t.value); if (t.name === 'value') v = t.value; }
  const f = o.nodeName;
  if (f === 'INPUT') { if (v !== null && o !== document.activeElement) o.value = v; o.checked = n.hasAttribute('checked'); return; }
  if (f === 'TEXTAREA') { if (o !== document.activeElement && o._v !== n.textContent) o.value = o._v = n.textContent; return; }
  if (f === 'svg' && o._s === n.outerHTML) return;
  if (f === 'svg') { const s = n.outerHTML; if (o.innerHTML !== n.innerHTML) o.innerHTML = n.innerHTML; o._s = s; return; }
  kids(o, n);
  if (f === 'SELECT' && o !== document.activeElement) { const q = [...n.options].findIndex(x => x.hasAttribute('selected')); if (q >= 0 && o.selectedIndex !== q) o.selectedIndex = q; }
}

/** Делегирование: data-do="команда" data-…="параметры" → handler(команда, dataset, событие, узел). */
export function wire(root, h) {
  root.addEventListener('click', e => { const t = e.target.closest('[data-do]'); if (!t || t.disabled || t.getAttribute('aria-disabled') === 'true' || t.matches('input[type=range],select,input[type=text],input[type=number],textarea')) return; h(t.dataset.do, t.dataset, e, t); });
  const inp = e => { const t = e.target.closest('[data-in]'); if (t) h(t.dataset.in, { ...t.dataset, value: t.type === 'checkbox' ? t.checked : t.value, final: e.type === 'change' }, e, t); };
  root.addEventListener('input', inp); root.addEventListener('change', inp);
}

export const bar = (v, cls = '', max = 100) => `<span class="bar ${cls}"><i style="width:${clamp(v / max * 100, 0, 100).toFixed(0)}%"></i></span>`;
export const hpCls = v => v <= 0 ? 'x' : v < 35 ? 'bad' : v < 70 ? 'warn' : 'ok';
export const dots = (n, m) => Array.from({ length: m }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('');
