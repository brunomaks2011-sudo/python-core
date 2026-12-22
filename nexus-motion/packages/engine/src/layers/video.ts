/**
 * Video layers. Each layer owns a muted <video> element (audio is mixed by the AudioEngine).
 * Paused/scrubbing and exports seek frame-accurately; playback lets the element play and
 * only corrects drift, which keeps the UI fluid.
 */
import { Sprite, Texture, VideoSource } from 'pixi.js';
import type { PropValue } from '@nexus/core';
import { hexToNum } from './basic';
import type { ContentFrame, LayerContent, Rect } from './types';

/** Resolves on one of the events once `done` holds, and in any case when the element fails or is emptied. */
function settled(v: HTMLVideoElement, events: string[], done: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const all = [...events, 'error', 'emptied'];
    const check = (e: Event) => {
      if (events.includes(e.type) && !done()) return;
      for (const name of all) v.removeEventListener(name, check);
      resolve();
    };
    for (const name of all) v.addEventListener(name, check);
  });
}

export class VideoContent implements LayerContent {
  readonly view = new Sprite(Texture.EMPTY);
  private video: HTMLVideoElement | null = null;
  private source: VideoSource | null = null;
  private assetId: string | null = null;
  private url: string | null = null;
  /** Loading or seeking right now. Exact renders wait for it, whoever started it. */
  private busy: Promise<void> | null = null;
  /** Media time last asked for, and the one whose frame the texture holds (-1: another frame). */
  private aim = -1;
  private shown = -1;
  private problem: string | null = null;

  constructor() {
    this.view.anchor.set(0.5);
  }

  private attach(url: string, frame: ContentFrame) {
    this.detach();
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.crossOrigin = 'anonymous';
    v.src = url;
    this.video = v;
    this.url = url;
    this.busy = settled(v, ['loadeddata'], () => true).then(() => {
      if (this.video !== v) return;
      this.busy = null;
      if (v.error) this.problem = `Video could not be decoded (${v.error.message || v.error.code})`;
      else {
        this.source = new VideoSource({ resource: v, autoPlay: false, autoLoad: true, updateFPS: 0 });
        this.source.autoUpdate = false;
        this.view.texture = new Texture({ source: this.source });
      }
      frame.services.invalidate();
    });
  }

  private seek(v: HTMLVideoElement, target: number, frame: ContentFrame) {
    this.aim = target;
    v.currentTime = target;
    // while a seek runs, a newer one replaces it: the promise covers both
    this.busy ??= settled(v, ['seeked'], () => !v.seeking).then(() => {
      if (this.video !== v) return;
      this.busy = null;
      this.show(this.aim);
      frame.services.invalidate();
    });
  }

  private show(time: number) {
    this.source?.update();
    this.shown = time;
  }

  private detach() {
    if (this.video) {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
    }
    if (this.view.texture !== Texture.EMPTY) {
      const t = this.view.texture;
      this.view.texture = Texture.EMPTY;
      t.destroy(true);
    }
    this.source = null;
    this.video = null;
    this.busy = null;
    this.aim = this.shown = -1;
  }

  update(frame: ContentFrame): void {
    const assetId = frame.layer.source?.assetId ?? null;
    if (assetId !== this.assetId) {
      this.assetId = assetId;
      this.detach();
      this.url = null;
      this.problem = null;
    }
    const missing = assetId && !frame.services.assets.get(assetId);
    frame.services.diagnose(`layer:${frame.layer.id}:media`, missing ? 'The video cannot be shown: its file is no longer in the project' : this.problem);
    if (assetId && !this.video) {
      const u = frame.services.assets.url(assetId);
      const now = frame.services.assets.urlNow(assetId);
      if (now) this.attach(now, frame);
      else if (u) {
        frame.services.waitFor(u);
        u.then(() => frame.services.invalidate());
      }
    }
    this.view.tint = hexToNum(String(frame.props.tint ?? '#FFFFFF'));
    this.follow(frame);
    if (this.busy) frame.services.waitFor(this.busy);
  }

  /** Bring the element to the frame's time. */
  private follow(frame: ContentFrame): void {
    const v = this.video;
    if (!v || !this.source) return;
    const loop = (frame.props.loop as PropValue) === true;
    let target = frame.sourceTime;
    // recordings made in a browser often do not know how long they are
    const dur = v.duration > 0 ? v.duration : Infinity;
    if (loop && Number.isFinite(dur)) target = ((target % dur) + dur) % dur;
    target = Math.max(0, Math.min(dur - 1e-3, target));
    const fps = frame.comp.fps;
    if (frame.playing && !frame.services.exporting) {
      v.playbackRate = Math.max(0.0625, Math.min(16, 1 / (frame.layer.stretch || 1)));
      const inRange = frame.sourceTime >= 0 && (loop || frame.sourceTime < dur);
      if (inRange && v.paused) {
        v.currentTime = target;
        void v.play().catch(() => {});
      } else if (inRange && Math.abs(v.currentTime - target) > 0.25) {
        v.currentTime = target;
      } else if (!inRange && !v.paused) v.pause();
      this.show(-1);
      return;
    }
    if (!v.paused) v.pause();
    const same = (t: number) => Math.abs(t - target) < 0.5 / fps;
    if (this.busy) {
      if (!same(this.aim)) this.seek(v, target, frame);
    } else if (!same(this.shown)) {
      if (v.seeking || Math.abs(v.currentTime - target) > 0.25 / fps) this.seek(v, target, frame);
      else this.show(target);
    }
  }

  bounds(): Rect {
    const w = this.view.texture.width || 1920;
    const h = this.view.texture.height || 1080;
    return { x: -w / 2, y: -h / 2, width: w, height: h };
  }

  destroy(): void {
    this.detach();
    this.view.destroy();
  }
}
