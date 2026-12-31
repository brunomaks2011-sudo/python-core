// Игра вдвоём по сети: обе стороны считают одну и ту же партию и обмениваются только командами.
// Каналы связи: комната артефакта, ретранслятор main.py в локальной сети, соседняя вкладка.
import { pack, unpack } from '../ui/store.js';
import { CMD } from '../sim/sim.js';
import { SPEEDS } from './session.js';

export const NET_V = 1;
const TURN = 250, LAG = 2, MAXB = 3600;                         // длительность хода, мс; задержка команд в ходах; байт в сообщении
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const newCode = () => Array.from({ length: 5 }, () => ABC[Math.floor(Math.random() * ABC.length)]).join('');
export const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6);

// ───────────────────────── каналы связи ─────────────────────────
class RoomLink {
  // отдельные комнаты (join) доступны не каждой странице, поэтому партии делят общую и различаются кодом
  constructor(room) { this.room = room; this.kind = 'через claude.ai'; }
  async open(code, on) { this.c = code; this.off = this.room.on('g', m => { if (!m.sameTab && this.c && m.data?.c === this.c) on(m.data.d); }); }
  send(d) { if (this.c) Promise.resolve(this.room.emit('g', { c: this.c, d })).catch(() => {}); }
  close() { this.c = null; if (typeof this.off === 'function') this.off(); this.off = null; }
}
class HttpLink {
  constructor(url) { this.url = url; this.kind = 'локальная сеть'; this.me = Math.random().toString(36).slice(2, 10); this.q = []; }
  async open(code, on) {
    this.u = `${this.url}/${code}`; this.live = 1; let at = -1;
    (async () => {
      while (this.live) {
        try {
          const r = await fetch(`${this.u}?at=${at}&me=${this.me}`, { cache: 'no-store' }), j = await r.json();
          at = j.at; for (const m of j.m) if (this.live) on(m);
        } catch { await new Promise(r => setTimeout(r, 600)); }
      }
    })();
  }
  send(d) { this.q.push(d); if (!this.busy) this.flush(); }
  async flush() {
    this.busy = 1;
    while (this.q.length && this.live) { const l = this.q.splice(0, 40); try { await fetch(`${this.u}?me=${this.me}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(l) }); } catch { /* повторы встроены в протокол */ } }
    this.busy = 0;
  }
  close() { this.live = 0; }
}
class TabLink {
  constructor() { this.kind = 'соседняя вкладка этого браузера'; }
  async open(code, on) { this.c = new BroadcastChannel(`adc-${code}`); this.c.onmessage = e => on(e.data); }
  send(d) { this.c?.postMessage(d); }
  close() { this.c?.close(); this.c = null; }
}
/** Лучший доступный канал: комната → ретранслятор → вкладки. */
export async function findLink() {
  const wait = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
  if (window.claude?.use) { const room = await wait(Promise.resolve(window.claude.use('room')).catch(() => null), 12000); if (room) return () => new RoomLink(room); }
  if (location.protocol === 'http:') try { const r = await wait(fetch('api/relay', { cache: 'no-store' }), 2500); if (r?.ok && (await r.json()).adc === 1) return () => new HttpLink('api/relay'); } catch { /* нет ретранслятора */ }
  return typeof BroadcastChannel === 'function' ? () => new TabLink() : null;
}

// ───────────────────────── протокол ─────────────────────────
const KEYS = { k: 's', x: 'n', y: 'n', id: 'n', a: 'n', b: 'n', m: 'v', n: 'n', v: 'n', i: 'n', key: 's', role: 's', act: 's', reg: 'n', t: 's', tg: 'n', style: 's', seed: 'n', at: 'n', sync: 'n', p: 'n' };
/** Команда соперника: только известные поля простых типов. */
export function cleanCmd(c, side) {
  if (!c || typeof c !== 'object' || (c.k !== '_meta' && !Object.hasOwn(CMD, c.k)) || String(c.k).startsWith('sb')) return null;
  const o = { s: side };
  for (const k in KEYS) { const v = c[k]; if (v === undefined) continue; if (typeof v === 'number' && Number.isFinite(v) && KEYS[k] !== 's') o[k] = v; else if (typeof v === 'string' && KEYS[k] !== 'n' && /^[\w-]{1,24}$/.test(v)) o[k] = v; }
  for (const k of ['mix', 'w']) if (c[k] && typeof c[k] === 'object') { o[k] = {}; for (const q of ['uav', 'decoy', 'jet', 'cruise', 'ball', 'recon']) if (Number.isFinite(c[k][q])) o[k][q] = Math.max(0, Math.min(99, c[k][q] | 0)); }
  return o;
}
export function hashOf(s) { const j = JSON.stringify(s); let h = 0x811c9dc5; for (let i = 0; i < j.length; i++) h = Math.imul(h ^ j.charCodeAt(i), 0x01000193); return (h >>> 0).toString(36); }
/** Строки чужого состояния не должны нести разметку. */
export function scrub(v) {
  if (typeof v === 'string') return /[<>&"'`]/.test(v) ? v.replace(/[<>&"'`]/g, ' ') : v;
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = scrub(v[i]); return v; }
  if (v && typeof v === 'object') for (const k in v) v[k] = scrub(v[k]);
  return v;
}

export class Net {
  /** o: {link, code, host, side, cfg, make(cfg)→state, begin(state,side), swap(state), info(текст|null), end(текст), err(текст)} */
  constructor(o) {
    Object.assign(this, o); this.kind = o.link.kind; this.st = o.host ? 'wait' : 'join'; this.id = Math.random().toString(36).slice(2, 9);
    this.e = 0; this.T = 0; this.acc = 0; this.stall = 0; this.ses = null; this.out = []; this.seen = 0; this.chunks = null; this.rs = 0;
  }
  async open() { await this.link.open(this.code, d => { try { this.recv(d); } catch (e) { console.warn('net', e); } }); this.iv = setInterval(() => this.beat(), 700); this.beat(); }
  close(silent) { if (this.dead) return; if (!silent) this.send({ t: 'bye' }); this.dead = 1; this.st = 'end'; clearInterval(this.iv); clearInterval(this.cv); setTimeout(() => this.link.close(), 300); }
  send(d) { this.link.send({ ...d, f: this.id, v: NET_V }); }

  /** Повторяет последнее неподтверждённое сообщение рукопожатия. */
  beat() {
    if (this.dead) return;
    if (this.st === 'join') this.send({ t: 'hi' });
    else if (this.st === 'ready') this.send({ t: 'ready', e: this.e, h: this.h });
    else if (this.st === 'load' && !this.chunks) this.send({ t: 'need', e: this.e, l: [0] });
    else if (this.st === 'load' && performance.now() - this.chunks.at > 900) { const l = []; for (let i = 0; i < this.chunks.n && l.length < 60; i++) if (this.chunks.d[i] === undefined) l.push(i); this.send({ t: 'need', e: this.e, l }); }
    if (this.st === 'play' && document.hidden) this.ses?.tick(700);
    if (this.seen && this.st !== 'wait' && performance.now() - this.seen > 9000) this.info('Соперник не отвечает'); else if (this.st === 'play' && this.stall > 1500) this.info('Ждём соперника'); else if (this.st === 'load' || this.st === 'sync') this.info('Сверяем состояние партии'); else this.info(null);
  }
  recv(d) {
    if (this.dead || !d || typeof d !== 'object' || d.f === this.id) return;
    if (this.peer && d.f !== this.peer && d.t !== 'hi') return;
    if (d.v !== NET_V) { if (d.t === 'hi' || d.t === 'cfg') this.err('У соперника другая версия игры'); return; }
    if (d.t !== 'hi' || !this.peer || d.f === this.peer) this.seen = performance.now();
    const H = this.host;
    if (H && this.st === 'sync' && d.e < this.e && !this.cv && this.parts && performance.now() - (this.gv || 0) > 1500) { this.gv = performance.now(); this.give(); }
    switch (d.t) {
      case 'hi':
        if (!H) return;
        if (this.st === 'wait') { this.peer = d.f; this.send({ t: 'cfg', cfg: this.cfg, side: 1 - this.side }); }
        else if (d.f !== this.peer && this.ses && performance.now() - this.seen > 5000) { this.peer = d.f; this.seen = performance.now(); this.resync(); this.send({ t: 'cfg', cfg: this.cfg, side: 1 - this.side, late: 1, e: this.e }); }   // соперник перезагрузил страницу
        return;
      case 'cfg':
        if (H || this.st !== 'join') return;
        this.peer = d.f; this.side = d.side ? 1 : 0; this.cfg = d.cfg;
        if (d.late) { this.e = d.e | 0; this.st = 'load'; return; }
        this.state = this.make(this.cfg); this.h = hashOf(this.state); this.st = 'ready'; this.beat(); return;
      case 'ready':
        if (!H) return;
        if (this.st === 'wait') { this.state ||= this.make(this.cfg); this.st = 'sync'; }
        if (this.st === 'play') { if (d.e === this.e) this.send({ t: 'go', e: this.e }); return; }
        if (d.e !== this.e) return;
        this.h ||= hashOf(this.state);
        if (d.h === this.h) { this.send({ t: 'go', e: this.e }); this.start(); } else if (!this.cv) this.give();
        return;
      case 'go': if (!H && this.st === 'ready' && d.e === this.e) this.start(); return;
      case 'st': {
        if (H || d.e < this.e || !(d.n > 0 && d.n < 400)) return;
        if (d.e > this.e || !this.chunks) { if (this.st === 'play' && d.e === this.e) return; this.e = d.e; this.st = 'load'; this.chunks = { n: d.n, d: [], c: 0, at: 0 }; }
        const C = this.chunks; if (this.st !== 'load' || C.d[d.i] !== undefined) return;
        C.d[d.i] = String(d.d); C.c++; C.at = performance.now();
        if (C.c === C.n) unpack(C.d.join(''), 'ADN1').then(o => { this.state = scrub(o.s); this.run = Array.isArray(o.r) ? o.r : null; this.h = hashOf(this.state); this.chunks = null; this.st = 'ready'; this.beat(); }).catch(() => { this.chunks = null; });
        return;
      }
      case 'need': if (H && d.e === this.e && this.parts && Array.isArray(d.l)) this.give(d.l.filter(i => i >= 0 && i < this.parts.length)); return;
      case 'bad': if (H && d.e === this.e && this.st === 'play') this.resync(); return;
      case 'n':
        if (d.e !== this.e) return;
        if (this.st === 'ready' && !H) this.start();
        if (this.st !== 'play') return;
        if (Array.isArray(d.c)) d.c.forEach((l, j) => { const i = d.i + j; if (i >= this.i && !this.theirs.has(i) && Array.isArray(l)) { this.theirs.set(i, l.slice(0, 40).map(c => cleanCmd(c, 1 - this.side)).filter(Boolean)); } });
        for (const i of [...this.mine.keys()]) if (i <= d.a) this.mine.delete(i);
        if (d.h) this.check(d.h[0], d.h[1]);
        return;
      case 'bye': if (this.st === 'play' || this.st === 'sync' || this.st === 'ready' || this.st === 'load') { this.close(1); this.end('Соперник вышел из партии'); } else if (!H) { this.close(1); this.end('Партия с таким кодом закрыта'); } return;
    }
  }
  // ── передача полного состояния: при расхождении и повторном входе ──
  resync() {
    this.e++; this.st = 'sync'; this.state = this.ses.s; this.h = hashOf(this.state); this.parts = null; this.rs++; this.give();
  }
  async give(list) {
    if (!this.parts) { const e = this.e, z = await pack({ s: this.state, r: [this.ses?.speed || 1, this.ses?.paused ? 1 : 0] }, 'ADN1'); if (e !== this.e || this.dead) return; this.parts = z.match(/[\s\S]{1,3000}/g); }
    const l = list?.length ? list : this.parts.map((_, i) => i); clearInterval(this.cv); let j = 0;
    this.cv = setInterval(() => { if (j >= l.length || this.dead || this.st === 'play') { clearInterval(this.cv); this.cv = 0; return; } const i = l[j++]; this.send({ t: 'st', e: this.e, i, n: this.parts.length, d: this.parts[i] }); }, 34);
  }
  // ── ходы ──
  start() {
    this.i = 0; this.T = 0; this.open_ = 0; this.stall = 0; this.mine = new Map(); this.theirs = new Map(); this.exec = new Map(); this.hs = new Map(); this.want = new Map(); this.hx = null; this.out = [];
    for (let i = 0; i < LAG; i++) this.theirs.set(i, []);
    this.last = LAG - 1; this.st = 'play';
    if (!this.ses) this.begin(this.state, this.side); else if (this.ses.s !== this.state) this.swap(this.state);
    if (this.run) { this.ses.speed = SPEEDS.includes(this.run[0]) ? this.run[0] : 1; this.ses.paused = !!this.run[1]; this.run = null; }
    this.state = null; this.parts = null; this.info(null);
  }
  push(c) { this.out.push(c); }
  meta(m) { this.out.push({ k: '_meta', ...m }); }
  packet() {
    const l = [...this.mine.keys()].sort((a, b) => a - b), c = []; let b = 200, i0 = l[0] ?? this.last + 1;
    for (const i of l) { const q = this.mine.get(i), n = JSON.stringify(q).length * 1.2; if (i !== i0 + c.length || b + n > MAXB) break; b += n; c.push(q); }
    let a = this.i - 1; while (this.theirs.has(a + 1)) a++;
    this.send({ t: 'n', e: this.e, i: i0, c, a, ...(this.hx ? { h: this.hx } : {}) }); this.sent = performance.now();
  }
  tick(dt) {
    if (this.st !== 'play' || !this.ses) return;
    const S = this.ses; this.T += dt;
    for (let guard = 0; guard < 12; guard++) {
      if (!this.open_) {
        if (!this.theirs.has(this.i)) { this.stall += dt; S.alpha = 1; this.T = Math.min(this.T, TURN); if (performance.now() - (this.sent || 0) > 350) this.packet(); return; }
        this.stall = 0; this.turn(); if (S.s.over && S.paused) { /* партия окончена, связь остаётся */ }
      }
      const want = this.T >= TURN ? this.N : Math.floor(this.b + this.T / TURN * this.R);
      while (this.n < want && !S.s.over) { S.sim.step(); this.n++; S.drain(); }
      if (this.T < TURN) { S.alpha = this.R ? Math.min(1, this.b + this.T / TURN * this.R - this.n) : 1; return; }
      this.T -= TURN; this.open_ = 0; this.i++;
    }
  }
  turn() {
    const S = this.ses, i = this.i, my = this.exec.get(i) || [], th = this.theirs.get(i); this.theirs.delete(i); this.exec.delete(i);
    // порядок одинаков у обоих: сначала команды Украины, затем России
    for (const l of this.side === 0 ? [my, th] : [th, my]) for (const c of l) {
      if (c.k === '_meta') { if (c.p !== undefined) S.paused = !!c.p; if (c.v) { S.speed = SPEEDS.includes(c.v) ? c.v : 1; } continue; }
      let r; try { r = S.sim.cmd(c); } catch (e) { console.warn('cmd', e); r = null; } if (r?.err && c.s === this.side) this.err(r.err);
    }
    S.drain();
    // R тактов за ход; на скорости ¼× это три такта за четыре хода, b — уже пройденная доля такта
    this.R = S.paused || S.s.over ? 0 : 3 * S.speed; this.b = this.R % 1 * (i % 4) % 1; this.N = Math.floor(this.b + this.R); this.n = 0; this.open_ = 1;
    const l = this.out.splice(0, 40).map(c => ({ ...c, s: this.side })); this.exec.set(i + LAG, l); this.mine.set(i + LAG, l); this.last = i + LAG;
    if (i % 24 === 0) { const h = hashOf(S.s); this.hx = [i, h]; this.hs.set(i, h); if (this.hs.size > 8) this.hs.delete(this.hs.keys().next().value); const w = this.want.get(i); if (w) { this.want.delete(i); this.check(i, w); } }
    this.packet();
  }
  check(i, h) {
    const m = this.hs.get(i); if (m === undefined) { if (i >= this.i) { this.want.set(i, h); if (this.want.size > 8) this.want.delete(this.want.keys().next().value); } return; }
    if (m === h) return;
    console.warn('net: расхождение на ходу', i); if (this.host) this.resync(); else { this.send({ t: 'bad', e: this.e }); }
  }
}
