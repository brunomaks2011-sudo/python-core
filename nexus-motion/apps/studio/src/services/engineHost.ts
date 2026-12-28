/**
 * EngineHost — owns the viewer's render engine, the playback clock, audio and the
 * expression service, and keeps them in sync with the stores.
 *
 *  - Renders are coalesced to one per animation frame and only happen when something
 *    visible changed (document, playhead, view settings, async media/expression updates).
 *  - Playback follows the audio clock when audio is playing, else the wall clock, and is
 *    quantized to the composition frame rate.
 *  - Expressions are evaluated in a sandbox worker; playback prefetches upcoming frames.
 */
import { AudioEngine, Engine, type LayerGeometry, type SceneTools } from '@nexus/engine';
import { ExpressionService } from '@nexus/scripting';
import { findComposition, type Composition, type Project } from '@nexus/core';
import { platform } from '../platform';
import { useDoc } from '../state/doc';
import { editor, useEditor, type PreviewSound } from '../state/editor';
import { ui, useUI } from '../state/ui';
import { usePlugins } from './plugins';
import { runtime } from './runtime';
import { createSandboxWorker } from './workers';

type Listener = () => void;

/** The setting that keeps how loud the preview is played. */
const SOUND = 'preview.sound';

class EngineHost {
  engine: Engine | null = null;
  audio: AudioEngine | null = null;
  readonly expressions: ExpressionService;
  private ready: Promise<Engine> | null = null;
  private frameQueued = false;
  private dirty = true;
  private listeners = new Set<Listener>();
  private playStart = { wall: 0, time: 0 };
  private lastFrame = -1;
  private fpsCounter = { frames: 0, since: performance.now() };
  /** The project whose sound is played, and since when. */
  private heard: { project: Project | null; at: number } = { project: null, at: 0 };
  private viewQuality = 1;
  private lastProject: Project | null = null;
  private patience: ReturnType<typeof setTimeout> | undefined;
  private saving: ReturnType<typeof setTimeout> | undefined;
  error: string | null = null;

  constructor() {
    this.expressions = new ExpressionService({
      createWorker: createSandboxWorker,
      onUpdate: () => {
        this.invalidate();
        useUI.setState((s) => ({ exprTick: s.exprTick + 1 }));
      },
      onErrors: (errors) => useUI.setState({ exprErrors: Object.fromEntries(errors) }),
    });
    usePlugins.subscribe((s, prev) => {
      if (s.version === prev.version) return;
      this.expressions.setPlugins(s.active);
      this.invalidate();
    });
    runtime.setTextMeasure(async (looks) => (await this.init()).textBoxes(looks));
    useEditor.subscribe((s, prev) => {
      if (s.sound === prev.sound) return;
      this.setVolume();
      clearTimeout(this.saving);
      this.saving = setTimeout(() => void platform.setSetting(SOUND, s.sound), 400);
    });
    void platform.getSetting<PreviewSound>(SOUND).then((saved) => {
      if (saved && Number.isFinite(saved.volume)) editor.sound({ volume: Math.max(0, Math.min(1, saved.volume)), muted: !!saved.muted });
    });
    // the canvases of the panels lose their pictures together with the graphics driver
    window.addEventListener('contextrestored', () => useUI.setState((s) => ({ canvasTick: s.canvasTick + 1 })), true);
  }

  /** Create the WebGL engine (once). */
  init(): Promise<Engine> {
    this.ready ??= Engine.create({
      resolveAssetUrl: (asset) => platform.assetUrl(asset),
      onInvalidate: () => this.invalidate(),
      onDiagnostics: (d) => useUI.setState({ engineDiagnostics: Object.fromEntries(d) }),
      onContext: (lost) => this.graphicsChanged(lost),
    }).then(
      (engine) => {
        this.engine = engine;
        this.audio = new AudioEngine(engine.assets, () => this.invalidate());
        this.setVolume();
        this.syncProject();
        this.invalidate();
        return engine;
      },
      (err) => {
        this.error = String(err?.message ?? err);
        ui.log('error', `Could not start the GPU renderer: ${this.error}`, 'engine');
        throw err;
      },
    );
    return this.ready;
  }

  private setVolume(): void {
    const { volume, muted } = useEditor.getState().sound;
    // squared: half way up sounds about half as loud
    if (this.audio) this.audio.volume = muted ? 0 : volume ** 2;
  }

  /** The graphics driver was restarted. Usually it is back after a second, and the engine draws again by itself. */
  private graphicsChanged(lost: boolean): void {
    clearTimeout(this.patience);
    if (lost) {
      useUI.setState({ graphics: 'waiting' });
      this.patience = setTimeout(() => {
        useUI.setState({ graphics: 'gone' });
        ui.log('error', 'The graphics driver stopped and did not start again. Save the project, then restart NEXUS MOTION.', 'engine');
      }, 20000);
    } else {
      useUI.setState({ graphics: 'ok' });
      ui.log('warn', 'The graphics driver was restarted. Everything was drawn again.', 'engine');
    }
  }

  get canvas(): HTMLCanvasElement | null {
    return this.engine?.canvas ?? null;
  }

  /** Resolves when the sounds of a composition can be drawn and heard. */
  async loadSounds(compId: string): Promise<void> {
    await this.init();
    this.syncProject();
    await this.audio?.preload(useDoc.getState().project, compId);
  }

  /** Decoded media shared with exports and thumbnails. */
  get assetCache() {
    this.syncProject();
    return this.engine?.assets ?? null;
  }

  /** Subscribe to "a frame was rendered" (overlays, meters). */
  onFrame(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  setViewQuality(q: number): void {
    const v = Math.max(0.1, Math.min(2, q));
    if (Math.abs(v - this.viewQuality) > 1e-3) {
      this.viewQuality = v;
      this.invalidate();
    }
  }

  get quality(): number {
    return this.viewQuality;
  }

  invalidate(): void {
    this.dirty = true;
    this.queue();
  }

  private queue() {
    if (this.frameQueued) return;
    this.frameQueued = true;
    requestAnimationFrame(() => this.tick());
  }

  /** Tell the engine what the project is now. Files that it does not know cannot be drawn or heard. */
  private syncProject() {
    const project = useDoc.getState().project;
    if (project === this.lastProject || !this.engine) return;
    this.lastProject = project;
    this.engine.setProject(project);
    this.expressions.setProject(project);
  }

  private tick() {
    this.frameQueued = false;
    const e = useEditor.getState();
    const project = useDoc.getState().project;
    const comp = findComposition(project, e.compId);
    if (e.playing && comp) {
      this.advancePlayback(comp);
      this.queue();
    }
    if (!this.dirty || !this.engine || !comp) return;
    this.dirty = false;
    this.syncProject();
    const time = editor.time(comp.id);
    try {
      const stats = this.engine.render(comp.id, time, {
        quality: this.viewQuality,
        playing: e.playing,
        expressions: this.expressions.resolver,
        motionBlur: comp.motionBlur.enabled,
      });
      this.fpsCounter.frames++;
      const now = performance.now();
      if (now - this.fpsCounter.since > 500) {
        useUI.setState({ renderMs: stats.ms, fps: (this.fpsCounter.frames * 1000) / (now - this.fpsCounter.since) });
        this.fpsCounter = { frames: 0, since: now };
      }
    } catch (err) {
      ui.log('error', `Render failed: ${(err as Error).message}`, 'engine');
    }
    for (const l of this.listeners) l();
  }

  /* ------------------------------------------------------------ playback */

  play(): void {
    const comp = editor.comp();
    if (!comp || useEditor.getState().playing) return;
    let t = editor.time();
    const [wa0, wa1] = comp.workArea;
    if (t >= wa1 - 1 / comp.fps || t < wa0) t = wa0;
    editor.setTime(t);
    this.playStart = { wall: performance.now(), time: t };
    this.lastFrame = -1;
    useEditor.setState({ playing: true });
    this.playSound(comp, t);
    this.prefetch(comp, t);
    this.queue();
  }

  private playSound(comp: Composition, from: number): void {
    this.syncProject();
    const { project } = useDoc.getState();
    this.heard = { project, at: performance.now() };
    this.audio?.play(project, comp.id, from, { expressions: this.expressions.resolver });
  }

  pause(): void {
    if (!useEditor.getState().playing) return;
    useEditor.setState({ playing: false });
    this.audio?.stop();
    const comp = editor.comp();
    if (comp) editor.setFrameTime(editor.time());
    this.invalidate();
  }

  toggle(): void {
    if (useEditor.getState().playing) this.pause();
    else this.play();
  }

  private advancePlayback(comp: Composition) {
    const [wa0, wa1] = comp.workArea;
    const audioClock = this.audio?.isPlaying ? this.audio.time : null;
    let t = audioClock ?? this.playStart.time + (performance.now() - this.playStart.wall) / 1000;
    if (t >= wa1) {
      if (useEditor.getState().loop) {
        t = wa0;
        this.playStart = { wall: performance.now(), time: wa0 };
        this.playSound(comp, wa0);
      } else {
        editor.setTime(Math.max(wa0, wa1 - 1 / comp.fps));
        this.pause();
        return;
      }
    }
    // what is changed meanwhile is heard at once, but a slider that is dragged must not make it stutter
    const { project } = useDoc.getState();
    if (project !== this.heard.project && performance.now() - this.heard.at > 100) {
      this.syncProject();
      this.heard = { project, at: performance.now() };
      this.audio?.update(project, comp.id, { expressions: this.expressions.resolver });
    }
    const frame = Math.floor(t * comp.fps + 1e-6);
    if (frame !== this.lastFrame) {
      this.lastFrame = frame;
      editor.setTime(frame / comp.fps);
      if (frame % 12 === 0) this.prefetch(comp, frame / comp.fps);
    }
  }

  /** Warm the expression cache for the next second of playback. */
  private prefetch(comp: Composition, from: number) {
    if (!this.expressions.active) return;
    const times: number[] = [];
    for (let i = 0; i < comp.fps * 1.5; i++) {
      const t = from + i / comp.fps;
      if (t > comp.workArea[1]) break;
      times.push(t);
    }
    this.expressions.prefetch(comp.id, times);
  }

  scrubAudio(time: number): void {
    const comp = editor.comp();
    if (!comp || !this.audio || useEditor.getState().playing) return;
    this.syncProject();
    this.audio.scrub(useDoc.getState().project, comp.id, time, { expressions: this.expressions.resolver });
  }

  /* ------------------------------------------------------------ queries */

  geometry(layerId: string): LayerGeometry | null {
    const compId = useEditor.getState().compId;
    return compId && this.engine ? this.engine.geometry(compId, layerId) : null;
  }

  /** Where the objects of a 3D layer are in its picture. */
  scene3d(layerId: string): SceneTools | null {
    const compId = useEditor.getState().compId;
    return compId && this.engine ? this.engine.scene3d(compId, layerId) : null;
  }

  hitTest(point: [number, number]): string | null {
    const compId = useEditor.getState().compId;
    return compId && this.engine ? this.engine.hitTest(compId, point) : null;
  }

  /** A frame as the viewer would show it, at once: what is still loading is not waited for. */
  quickFrame(maxWidth = 0, time = editor.time()): HTMLCanvasElement | null {
    const engine = this.engine;
    const comp = editor.comp();
    if (!engine || !comp) return null;
    this.syncProject();
    // a canvas of WebGL is only readable until the browser has shown it, so it is drawn again
    engine.render(comp.id, time, { quality: this.viewQuality, expressions: this.expressions.resolver, motionBlur: comp.motionBlur.enabled });
    const shot = engine.snapshot(maxWidth);
    if (time !== editor.time()) this.invalidate();
    return shot;
  }

  /** Exact render of the current frame (media loaded, expressions evaluated). */
  async exactFrame(maxWidth = 0): Promise<HTMLCanvasElement | null> {
    const engine = this.engine;
    const comp = editor.comp();
    if (!engine || !comp) return null;
    // the document may have changed since the last drawn frame
    this.syncProject();
    await engine.renderExact(comp.id, editor.time(), { quality: 1, expressions: this.expressions.resolver, motionBlur: comp.motionBlur.enabled });
    const shot = engine.snapshot(maxWidth);
    this.invalidate();
    return shot;
  }
}

export const engineHost = new EngineHost();

// re-render on any relevant store change
useDoc.subscribe((s, p) => {
  if (s.project !== p.project) engineHost.invalidate();
});
useEditor.subscribe((s, p) => {
  if (s.compId !== p.compId) {
    engineHost.pause();
    engineHost.invalidate();
  }
  const id = s.compId;
  if (id && s.times[id] !== p.times[id]) engineHost.invalidate();
  if (s.viewer !== p.viewer) engineHost.invalidate();
});
