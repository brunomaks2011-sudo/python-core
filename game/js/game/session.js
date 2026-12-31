// Партия: часы, скорость, команды. Одинаково работает локально, вдвоём за одним экраном и по сети.
import { Sim, HOUR } from '../sim/sim.js';

export const SPEEDS = [.25, 1, 2, 4, 8, 16];
export const speedName = v => (v < 1 ? '¼' : v) + '×';

export class Session {
  constructor(env, state, o = {}) {
    this.sim = new Sim(env, state); this.me = o.view ?? state.me; this.net = null; this.duo = o.duo || null;
    this.paused = true; this.speed = 1; this.slow = 1; this.acc = 0;   // slow — замедление на время ручного пуска, скорость игрока не меняется
    this.alpha = 1; this.skip = 0; this.played = 0;
    this.onFx = () => {}; this.onSkip = () => {}; this.onTurn = () => {}; this.onResult = () => {};
  }
  get s() { return this.sim.s; }
  get running() { return !this.paused && !this.s.over; }
  /** Команда стороны игрока. В сетевой игре уходит в общую очередь. */
  cmd(c) {
    c = { s: this.me, ...c };
    if (this.net) { this.net.push(c); return { ok: 1, net: 1 }; }
    const r = this.sim.cmd(c); this.drain(); return r;
  }
  drain() { const l = this.sim.fx; if (l.length) { this.sim.fx = []; this.onFx(l, !!this.skip); } }
  setPaused(p) { if (this.net) { this.net.meta({ p: p ? 1 : 0 }); return; } this.paused = p; if (p) this.skip = 0; }
  setSpeed(v) { if (this.net) { this.net.meta({ v, p: 0 }); return; } this.speed = v; this.slow = 1; this.skip = 0; this.paused = false; }
  /** Быстрая перемотка до ближайшего важного события (не дольше 12 часов). */
  fast() { if (this.net || this.s.over) return; this.skip = this.s.t + 12 * HOUR; this.slow = 1; this.paused = false; }
  stopSkip(why) { if (this.skip) { this.skip = 0; this.onSkip(why); } }

  /** dt — реальные миллисекунды. */
  tick(dt) {
    if (this.net) { this.net.tick(Math.min(dt, 2000)); this.drain(); return; }
    dt = Math.min(dt, 250);
    if (!this.running) return;
    this.played += dt;
    if (this.duo && !this.skip) { this.duo.left -= dt / 1000 * this.slow; if (this.duo.left <= 0) { this.duo.left = 0; this.paused = true; this.onTurn(); return; } }
    this.acc += dt / 1000 * 12 * (this.skip ? 60 : this.speed * this.slow);
    const t0 = performance.now();
    while (this.acc >= 1) {
      this.sim.step(); this.acc--;
      this.drain();
      if (this.skip && this.s.t >= this.skip) this.stopSkip('');
      if (!this.running) { this.acc = 0; break; }
      if (performance.now() - t0 > 20) { this.acc = Math.min(this.acc, .99); break; }
    }
    this.alpha = Math.min(1, this.acc);
  }
}
