// Линейный график для двух сторон: перекрестье, подсказка со всеми рядами, подписи на концах линий.
import { esc, clamp } from './dom.js';
export const SER = ['#3f97f5', '#f0604f'];
/** o: {t:[часы], s:[{side,n,v:[]}], ref:{v,n}, h, lab(t)→строка} */
export function lineChart(o) {
  const W = Math.round(clamp(innerWidth - 60, 300, 860)), HH = o.h || 190, L = 34, R = 86, T = 12, B = 24, n = o.t.length;
  if (n < 2) return `<p class="note">График появится через час игрового времени.</p>`;
  const all = o.s.flatMap(q => q.v).concat(o.ref ? [o.ref.v] : []), lo = Math.max(0, Math.floor((Math.min(...all) - 4) / 10) * 10), hi = 100, X = i => L + (o.t[i] - o.t[0]) / Math.max(1, o.t[n - 1] - o.t[0]) * (W - L - R), Y = v => T + (hi - v) / Math.max(10, hi - lo) * (HH - T - B);
  const ticks = []; for (let v = hi; v >= lo; v -= hi - lo > 50 ? 25 : hi - lo > 20 ? 10 : 5) ticks.push(v);
  const ends = o.s.map(q => ({ q, y: Y(q.v[n - 1]) })).sort((a, b) => a.y - b.y); if (ends.length > 1 && ends[1].y - ends[0].y < 17) { const m = (ends[0].y + ends[1].y) / 2; ends[0].y = m - 9; ends[1].y = m + 9; }
  const st = Math.max(1, Math.ceil(n / (W < 480 ? 4 : 6))), xt = []; for (let i = 0; i < n - st * .4; i += st) xt.push(i);
  return `<div class="chart" data-chart="${esc(JSON.stringify({ x: o.t.map((_, i) => +X(i).toFixed(1)), l: o.t.map(o.lab), s: o.s.map(q => ({ n: q.n, c: SER[q.side], v: q.v, y: q.v.map(v => +Y(v).toFixed(1)) })), W, T, B: HH - B }))}">
  <svg viewBox="0 0 ${W} ${HH}" role="img" aria-label="${esc(o.title)}"><g class="ax">${ticks.map(v => `<path d="M${L} ${Y(v)}H${W - R}"/><text x="${L - 7}" y="${Y(v) + 4.5}" text-anchor="end">${v}</text>`).join('')}${xt.map(i => `<text x="${X(i)}" y="${HH - 5}" text-anchor="${i ? 'middle' : 'start'}">${esc(o.lab(o.t[i]))}</text>`).join('')}</g>
  ${o.ref && o.ref.v >= lo ? `<path class="rf" d="M${L} ${Y(o.ref.v)}H${W - R}"/><text class="rl" x="${W - R - 4}" y="${Y(o.ref.v) + 17}" text-anchor="end">${esc(o.ref.n)}</text>` : ''}
  ${o.s.map(q => `<path class="sr2" d="${q.v.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join('')}"/><path class="se" stroke="${SER[q.side]}" d="${q.v.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join('')}"/>`).join('')}
  ${ends.map(({ q, y }) => `<circle cx="${X(n - 1)}" cy="${Y(q.v[n - 1])}" r="4" fill="${SER[q.side]}" class="pt"/><path d="M${X(n - 1) + 5} ${Y(q.v[n - 1])}L${W - R + 13} ${y}" class="ld"/><text x="${W - R + 16}" y="${y + 4.5}" class="en">${esc(q.n)}</text>`).join('')}<g class="hv" hidden><path/></g></svg><div class="ct" hidden></div></div>`;
}
/** Подключает наведение ко всем графикам внутри root. */
export function wireCharts(root) {
  for (const c of root.querySelectorAll('.chart')) {
    if (c._w) continue; c._w = 1; const sv = c.querySelector('svg'), hv = c.querySelector('.hv'), tip = c.querySelector('.ct');
    const off = () => { hv.setAttribute('hidden', ''); tip.hidden = true; };
    c.addEventListener('pointerleave', off);
    c.addEventListener('pointermove', e => {
      const d = c._d && c._k === c.dataset.chart ? c._d : (c._k = c.dataset.chart, c._d = JSON.parse(c.dataset.chart)), r = sv.getBoundingClientRect(), k = r.width / d.W, x = (e.clientX - r.left) / k;
      let i = 0; d.x.forEach((q, j) => { if (Math.abs(q - x) < Math.abs(d.x[i] - x)) i = j; });
      hv.removeAttribute('hidden'); hv.replaceChildren(); const NS = 'http://www.w3.org/2000/svg', P = document.createElementNS(NS, 'path'); P.setAttribute('d', `M${d.x[i]} ${d.T}V${d.B}`); hv.append(P);
      for (const s of d.s) { const q = document.createElementNS(NS, 'circle'); q.setAttribute('cx', d.x[i]); q.setAttribute('cy', s.y[i]); q.setAttribute('r', 4.5); q.setAttribute('fill', s.c); q.setAttribute('class', 'pt'); hv.append(q); }
      tip.hidden = false; tip.replaceChildren(); const h = document.createElement('small'); h.textContent = d.l[i]; tip.append(h);
      for (const s of d.s) { const p = document.createElement('div'), m = document.createElement('i'), b = document.createElement('b'), t = document.createElement('span'); m.style.background = s.c; b.textContent = `${Math.round(s.v[i])}%`; t.textContent = s.n; p.append(m, b, t); tip.append(p); }
      tip.style.left = `${clamp(d.x[i] * k + 12, 0, r.width - tip.offsetWidth - 4)}px`; tip.style.top = '6px';
    });
  }
}
