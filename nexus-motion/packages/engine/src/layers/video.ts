/**
 * Video layers. In the viewer a muted <video> element plays the file (the AudioEngine mixes
 * the sound): it seeks while the playhead is moved, and plays along with the composition.
 * Renders decode the file picture by picture instead, which is exact and does not start at
 * a key frame for every frame. The element also serves files that only it can play.
 */
import { detectVideoAlphaMode, ImageSource, Sprite, Texture, VideoSource } from 'pixi.js';
import type { PropValue } from '@nexus/core';
import { VideoReader } from '../assets/videoFile';
import { nextTask } from '../gl/wait';
import { hexToNum } from './basic';
import type { ContentFrame, LayerContent, Rect } from './types';

interface Footage {
  /** Set while it loads or moves to another picture. Exact renders wait for it. */
  readonly busy: Promise<void> | null;
  readonly problem: string | null;
  /** Null until there is a picture. */
  readonly texture: Texture | null;
  /** Bring the texture to a time of the file. */
  follow(time: number, loop: boolean, frame: ContentFrame): void;
  destroy(): void;
}

/** The time within the file. */
function clampTime(time: number, duration: number, loop: boolean): number {
  // recordings made in a browser often do not know how long they are
  const length = duration > 0 ? duration : Infinity;
  if (loop && Number.isFinite(length)) return ((time % length) + length) % length;
  return Math.max(0, Math.min(length - 1e-3, time));
}

/** What browsers can play. */
const SLOWEST = 0.0625;
const FASTEST = 16;
/** Files store rounded times (WebM: whole milliseconds); aim just behind the start of a picture. */
const ROUNDING = 1e-3;
/** How long to wait for a picture that may be the same as the one before, in ms. */
const SAME_PICTURE = 250;

/** Resolves on `event` once `done` holds, and in any case when the element fails or is emptied. */
function settled(v: HTMLVideoElement, event: string, done: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const all = [event, 'error', 'emptied'];
    const check = (e: Event) => {
      if (e.type === event && !done()) return;
      for (const name of all) v.removeEventListener(name, check);
      resolve();
    };
    for (const name of all) v.addEventListener(name, check);
  });
}

/** Which picture an element shows, by its time in the file. Null when it cannot be told. */
function pictureOf(v: HTMLVideoElement): number | null {
  if (typeof VideoFrame === 'undefined') return null;
  try {
    const f = new VideoFrame(v);
    const { timestamp } = f;
    f.close();
    return timestamp;
  } catch {
    return null;
  }
}

class PlayedVideo implements Footage {
  busy: Promise<void> | null;
  problem: string | null = null;
  texture: Texture | null = null;
  private readonly video = document.createElement('video');
  private source: VideoSource | null = null;
  /** Time last asked for, and the one whose picture the texture holds (NaN: some other). */
  private aim = NaN;
  private shown = NaN;
  /** Pictures are looked for one by one. Otherwise it plays along. */
  private seeks = true;
  /** Where it was in the last frame, for its speed. */
  private last = { time: NaN, root: NaN };
  private gone = false;

  constructor(url: string, invalidate: () => void) {
    const v = this.video;
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.crossOrigin = 'anonymous';
    v.src = url;
    this.busy = Promise.all([detectVideoAlphaMode(), settled(v, 'loadeddata', () => true)]).then(([alphaMode]) => {
      if (this.gone) return;
      this.busy = null;
      if (v.error) this.problem = `Video could not be decoded (${v.error.message || v.error.code})`;
      else {
        // the source does not load by itself: it would go on with that after it was destroyed
        this.source = new VideoSource({ resource: v, alphaMode, autoPlay: false, autoLoad: false, updateFPS: 0 });
        this.source.autoUpdate = false;
        this.texture = new Texture({ source: this.source });
      }
      invalidate();
    });
  }

  follow(time: number, loop: boolean, frame: ContentFrame): void {
    const v = this.video;
    if (!this.source) return;
    const target = clampTime(time, v.duration, loop);
    if (frame.playing && !frame.services.exporting) {
      const speed = this.speed(time, frame);
      const inRange = time >= 0 && (loop || !(time >= v.duration));
      if (!inRange || (speed >= SLOWEST && speed <= FASTEST)) {
        this.seeks = false;
        if (inRange) this.playAlong(target, speed, loop);
        else if (!v.paused) v.pause();
        this.show(NaN);
        return;
      }
      // a player cannot stand still, crawl or run backwards
    } else this.last.time = NaN;
    if (!v.paused) v.pause();
    this.seeks = true;
    this.aim = target;
    if (!this.busy && !this.isShown(frame.comp.fps)) this.busy = this.seek(frame);
  }

  /** Seconds of the file for every second that is played. */
  private speed(time: number, { layer, rootTime }: ContentFrame): number {
    const { last } = this;
    const passed = rootTime - last.root;
    const speed = passed > 0 && passed < 1 ? (time - last.time) / passed : NaN;
    this.last = { time, root: rootTime };
    return Number.isFinite(speed) ? speed : 1 / (layer.stretch || 1);
  }

  private playAlong(target: number, speed: number, loop: boolean): void {
    const v = this.video;
    let off = v.currentTime - target;
    if (loop && v.duration > 0) off -= Math.round(off / v.duration) * v.duration;
    if (v.paused) {
      v.currentTime = target;
      void v.play().catch(() => {});
    } else if (Math.abs(off) > 0.25 * Math.max(1, speed)) v.currentTime = target;
    // small differences go away unnoticed
    const rate = Math.max(SLOWEST, Math.min(FASTEST, speed * (1 - Math.max(-0.2, Math.min(0.2, off / Math.max(1, speed))))));
    if (Math.abs(v.playbackRate - rate) > 0.02 * rate) v.playbackRate = rate;
  }

  private isShown(fps: number): boolean {
    return Math.abs(this.shown - this.aim) < 0.5 / fps;
  }

  /** One seek after the other until the wanted picture is there. Those on the way are shown, so that moving the playhead is visible. */
  private async seek(frame: ContentFrame): Promise<void> {
    const v = this.video;
    const { fps } = frame.comp;
    while (!this.gone && !v.error && this.seeks && !this.isShown(fps)) {
      const { aim } = this;
      const before = pictureOf(v);
      const to = Math.min(aim + ROUNDING, v.duration || Infinity);
      if (v.seeking || Math.abs(v.currentTime - to) > 1e-4) {
        v.currentTime = to;
        await settled(v, 'seeked', () => !v.seeking);
        if (this.gone) return;
        this.show(NaN);
        frame.services.invalidate();
        // under load the end of a seek is reported before the new picture is there
        const end = performance.now() + SAME_PICTURE;
        while (before !== null && pictureOf(v) === before && this.aim === aim && performance.now() < end) await (document.hidden ? nextTask() : new Promise((r) => setTimeout(r, 4)));
        if (this.gone) return;
      }
      this.show(aim);
    }
    if (this.gone) return;
    this.busy = null;
    frame.services.invalidate();
  }

  private show(time: number) {
    this.source?.update();
    this.shown = time;
  }

  destroy(): void {
    this.gone = true;
    this.texture?.destroy(true);
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
  }
}

class DecodedVideo implements Footage {
  busy: Promise<void> | null;
  readonly problem = null;
  texture: Texture | null = null;
  private reader: VideoReader | null = null;
  private source: ImageSource | null = null;
  private picture: VideoFrame | HTMLCanvasElement | null = null;
  /** Which picture of the file it is. */
  private stamp = NaN;
  private shown = NaN;
  private gone = false;

  /** `failed` is called when the file cannot be read, or not further. */
  constructor(
    url: string,
    private readonly failed: () => void,
  ) {
    this.busy = VideoReader.open(url).then((reader) => {
      this.busy = null;
      if (this.gone) reader?.close();
      else if (reader) this.reader = reader;
      else failed();
    });
  }

  follow(time: number, loop: boolean): void {
    const { reader } = this;
    if (!reader || this.busy) return;
    const target = clampTime(time, reader.duration, loop);
    if (target === this.shown) return;
    this.busy = reader.at(target).then(
      (sample) => {
        if (this.gone) return;
        this.busy = null;
        this.shown = target;
        if (sample && sample.timestamp !== this.stamp) {
          this.stamp = sample.timestamp;
          this.show(sample);
        }
      },
      () => {
        if (!this.gone) this.failed();
      },
    );
  }

  private show(sample: Awaited<ReturnType<VideoReader['at']>> & object) {
    let picture: VideoFrame | HTMLCanvasElement;
    if (sample.rotation || sample.flip) {
      // recorded with the camera turned
      picture = document.createElement('canvas');
      picture.width = sample.displayWidth;
      picture.height = sample.displayHeight;
      sample.draw(picture.getContext('2d')!, 0, 0);
    } else picture = sample.toVideoFrame();
    if (!this.source) {
      this.source = new ImageSource({ resource: picture as VideoFrame });
      this.texture = new Texture({ source: this.source });
    } else {
      this.source.resource = picture as VideoFrame;
      this.source.update();
    }
    this.release();
    this.picture = picture;
  }

  private release() {
    if (this.picture && 'close' in this.picture) this.picture.close();
    this.picture = null;
  }

  destroy(): void {
    this.gone = true;
    this.texture?.destroy(true);
    this.release();
    this.reader?.close();
  }
}

export class VideoContent implements LayerContent {
  readonly view = new Sprite(Texture.EMPTY);
  private footage: Footage | null = null;
  private assetId: string | null = null;

  constructor() {
    this.view.anchor.set(0.5);
  }

  update(frame: ContentFrame): void {
    const { services } = frame;
    const assetId = frame.layer.source?.assetId ?? null;
    if (assetId !== this.assetId) {
      this.assetId = assetId;
      this.detach();
    }
    if (assetId && !this.footage) {
      const url = services.assets.urlNow(assetId);
      if (url) this.attach(url, frame);
      else {
        const loading = services.assets.url(assetId);
        if (loading) {
          services.waitFor(loading);
          loading.then(() => services.invalidate(), () => {});
        }
      }
    }
    this.view.tint = hexToNum(String(frame.props.tint ?? '#FFFFFF'));
    this.footage?.follow(frame.sourceTime, (frame.props.loop as PropValue) === true, frame);
    this.view.texture = this.footage?.texture ?? Texture.EMPTY;
    if (this.footage?.busy) services.waitFor(this.footage.busy);
    const missing = assetId && !services.assets.get(assetId);
    services.diagnose(`layer:${frame.layer.id}:media`, missing ? 'The video cannot be shown: its file is no longer in the project' : (this.footage?.problem ?? null));
  }

  private attach(url: string, { services }: ContentFrame) {
    const play = () => new PlayedVideo(url, () => services.invalidate());
    if (!services.offline) {
      this.footage = play();
      return;
    }
    const decoded: Footage = new DecodedVideo(url, () => {
      if (this.footage !== decoded) return;
      this.detach();
      this.footage = play();
      services.invalidate();
    });
    this.footage = decoded;
  }

  private detach() {
    this.view.texture = Texture.EMPTY;
    this.footage?.destroy();
    this.footage = null;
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
