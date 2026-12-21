/**
 * Video layers. Each layer owns a muted <video> element (audio is mixed by the AudioEngine).
 * Paused/scrubbing and exports seek frame-accurately; playback lets the element play and
 * only corrects drift, which keeps the UI fluid.
 */
import { Sprite, Texture, VideoSource } from 'pixi.js';
import type { PropValue } from '@nexus/core';
import { hexToNum } from './basic';
import type { ContentFrame, LayerContent, Rect } from './types';

export class VideoContent implements LayerContent {
  readonly view = new Sprite(Texture.EMPTY);
  private video: HTMLVideoElement | null = null;
  private source: VideoSource | null = null;
  private assetId: string | null = null;
  private url: string | null = null;
  private seeking: Promise<void> | null = null;
  private lastTarget = -1;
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
    const ready = new Promise<void>((resolve) => {
      const done = () => {
        v.removeEventListener('loadeddata', done);
        v.removeEventListener('error', done);
        resolve();
      };
      v.addEventListener('loadeddata', done);
      v.addEventListener('error', done);
    }).then(() => {
      if (!this.video || this.video !== v || v.error) {
        if (v.error) {
          this.problem = `Video could not be decoded (${v.error.message || v.error.code})`;
          frame.services.invalidate();
        }
        return;
      }
      this.source = new VideoSource({ resource: v, autoPlay: false, autoLoad: true, updateFPS: 0 });
      this.source.autoUpdate = false;
      this.view.texture = new Texture({ source: this.source });
      frame.services.invalidate();
    });
    frame.services.waitFor(ready);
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
  }

  update(frame: ContentFrame): void {
    const assetId = frame.layer.source?.assetId ?? null;
    if (assetId !== this.assetId) {
      this.assetId = assetId;
      this.detach();
      this.url = null;
      this.problem = null;
    }
    frame.services.diagnose(`layer:${frame.layer.id}:media`, this.problem);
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
    const v = this.video;
    if (!v || !this.source || !Number.isFinite(v.duration)) return;
    const loop = (frame.props.loop as PropValue) === true;
    let target = frame.sourceTime;
    const dur = v.duration;
    if (loop && dur > 0) target = ((target % dur) + dur) % dur;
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
      this.source.update();
      return;
    }
    if (!v.paused) v.pause();
    if (Math.abs(target - this.lastTarget) < 0.5 / fps && !this.seeking) {
      return;
    }
    if (Math.abs(v.currentTime - target) > 0.25 / fps) {
      this.lastTarget = target;
      const seek = new Promise<void>((resolve) => {
        const done = () => {
          v.removeEventListener('seeked', done);
          resolve();
        };
        v.addEventListener('seeked', done);
        v.currentTime = target;
      }).then(() => {
        this.seeking = null;
        this.source?.update();
        frame.services.invalidate();
      });
      this.seeking = seek;
      frame.services.waitFor(seek);
    } else {
      this.lastTarget = target;
      this.source.update();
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
