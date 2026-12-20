/**
 * Engine harness: renders scenes covering every layer type, effect and blend mode in a
 * real browser, then exercises the exporter. Driven by tests/harness/run.mjs (Playwright).
 */
import {
  BLEND_MODES,
  BUILTIN_EFFECTS,
  createAsset,
  createComposition,
  createEffect,
  createLayer,
  createMask,
  createObject3D,
  createProject,
  ellipsePath,
  setKeyframe,
  type Composition,
  type Layer,
  type Project,
} from '@nexus/core';
import { Engine, Exporter } from '@nexus/engine';
import { scriptingTests } from './scripting';

type Result = Record<string, unknown>;
const results: { scenes: Result; effects: Record<string, { diag: string[]; nonEmpty: boolean; ms: number }>; blends: Result; exports: Result; scripting: Result; errors: string[] } = {
  scenes: {},
  scripting: {},
  effects: {},
  blends: {},
  exports: {},
  errors: [],
};
(window as unknown as { __results: typeof results }).__results = results;
window.addEventListener('error', (e) => results.errors.push(String(e.message)));
window.addEventListener('unhandledrejection', (e) => results.errors.push(String((e as PromiseRejectionEvent).reason)));

const out = document.getElementById('out')!;
// Capture GL/shader errors per test (Pixi reports compile failures through console.error).
let consoleBucket: string[] = [];
const origError = console.error.bind(console);
console.error = (...a: unknown[]) => {
  consoleBucket.push(a.map(String).join(' ').slice(0, 400));
  origError(...a);
};
const resolveAssetUrl = (a: { uri: string }) => a.uri;

function addLayer(comp: Composition, type: Layer['type'], init: Parameters<typeof createLayer>[2] = {}): Layer {
  const l = createLayer(type, comp, init);
  comp.layers.unshift(l); // index 0 = top
  return l;
}

function patternDataUrl(w = 256, h = 256): string {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const grd = g.createLinearGradient(0, 0, w, h);
  grd.addColorStop(0, '#ff4fa3');
  grd.addColorStop(1, '#4f8bff');
  g.fillStyle = grd;
  g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(255,255,255,0.85)';
  for (let y = 0; y < h; y += 32) for (let x = (y / 32) % 2 ? 0 : 32; x < w; x += 64) g.fillRect(x, y, 32, 32);
  return c.toDataURL('image/png');
}

function sineWavDataUrl(seconds = 2, freq = 440, rate = 48000): string {
  const n = Math.round(seconds * rate);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const s = (o: number, t: string) => [...t].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  s(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  s(8, 'WAVE');
  s(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  s(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin((2 * Math.PI * freq * i) / rate) * 0.5 * 0x7fff, true);
  let bin = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:audio/wav;base64,${btoa(bin)}`;
}

function showcase(): Project {
  const project = createProject({ name: 'Harness', width: 1280, height: 720, fps: 30, duration: 4 });
  const comp = project.compositions[0];
  comp.background = '#0B1020';
  comp.motionBlur = { enabled: true, shutterAngle: 180, shutterPhase: -90, samples: 12 };
  const img = createAsset({ name: 'pattern.png', kind: 'image', uri: patternDataUrl(), width: 256, height: 256 });
  project.assets.push(img);

  // Precomp with a spinning star
  const pre = createComposition({ name: 'Spinner', width: 400, height: 400, fps: 30, duration: 4 });
  pre.background = '#000000';
  pre.transparent = true;
  const star = createLayer('shape', pre, { props: { shape: 'star', points: 6, outerRadius: 150, innerRadius: 60, fill: '#FFB020' } });
  setKeyframe(star.transform.rotation, 0, 0);
  setKeyframe(star.transform.rotation, 4, 360);
  pre.layers.push(star);
  project.compositions.push(pre);

  const bg = addLayer(comp, 'shape', { name: 'BG', props: { shape: 'rectangle', size: [1280, 720], fillType: 'radial', fill: '#1B2A55', fill2: '#05070F', gradientStart: [0, 0], gradientEnd: [700, 0] } });
  void bg;
  const image = addLayer(comp, 'image', { name: 'Image', source: { assetId: img.id }, transform: { position: [200, 200] } });
  image.masks.push(createMask({ path: ellipsePath(110, 110), feather: 12 }));

  const box = addLayer(comp, 'shape', {
    name: 'Box',
    props: { shape: 'rectangle', size: [220, 140], cornerRadius: 24, fillType: 'linear', fill: '#00E5FF', fill2: '#7C4DFF', strokeEnabled: true, stroke: '#FFFFFF', strokeWidth: 4 },
  });
  setKeyframe(box.transform.position, 0, [380, 520], 'easeInOut');
  setKeyframe(box.transform.position, 1, [900, 520]);
  box.motionBlur = true;
  box.effects.push(createEffect('dropShadow', { distance: 18, blur: 8 }));

  const ring = addLayer(comp, 'shape', {
    name: 'Ring',
    props: { shape: 'ellipse', size: [260, 260], fillEnabled: false, strokeEnabled: true, stroke: '#3DDC97', strokeWidth: 14, trimEnd: 0.7, dash: 30, gap: 14 },
    transform: { position: [1050, 200] },
  });
  ring.effects.push(createEffect('glow', {}));

  const text = addLayer(comp, 'text', { name: 'Title', props: { text: 'NEXUS MOTION', fontSize: 96, fill: '#FFFFFF' }, transform: { position: [640, 360] } });
  text.effects.push(createEffect('dropShadow', {}));

  const parts = addLayer(comp, 'particles', { name: 'Sparks', transform: { position: [640, 640] } });
  parts.blendMode = 'add';

  const spin = addLayer(comp, 'precomp', { name: 'Spinner', source: { compositionId: pre.id }, transform: { position: [1080, 560] } });
  spin.blendMode = 'screen';

  const shader = addLayer(comp, 'shader', { name: 'Shader', props: { size: [300, 170] }, transform: { position: [180, 560] } });
  shader.blendMode = 'overlay';

  const s3d = addLayer(comp, 'scene3d', { name: '3D', props: { size: [420, 300] }, transform: { position: [640, 170] } });
  s3d.objects = [createObject3D('torusKnot', {}), createObject3D('text3d', { text: '3D' })];

  const adj = addLayer(comp, 'adjustment', { name: 'Grade' });
  adj.effects.push(createEffect('vignette', {}));
  return project;
}

async function renderScene(name: string, engine: Engine, project: Project, compId: string, time: number) {
  engine.setProject(project);
  const t0 = performance.now();
  await engine.renderExact(compId, time, { quality: 1 });
  const ms = performance.now() - t0;
  const snap = engine.snapshot();
  snap.dataset.name = name;
  snap.style.width = '640px';
  const label = document.createElement('div');
  label.textContent = `${name} — ${ms.toFixed(1)} ms`;
  out.append(label, snap);
  results.scenes[name] = { ms, diagnostics: Object.fromEntries(engine.getDiagnostics()) };
}

function nonEmpty(c: HTMLCanvasElement): boolean {
  const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  let lit = 0;
  for (let i = 3; i < d.length; i += 16) if (d[i] > 8) lit++;
  return lit > 20;
}

async function effectsGrid(engine: Engine) {
  const sheet = document.createElement('canvas');
  const cols = 7;
  const tw = 256;
  const th = 160;
  sheet.width = cols * tw;
  sheet.height = Math.ceil(BUILTIN_EFFECTS.length / cols) * th;
  sheet.dataset.name = 'effects';
  const g = sheet.getContext('2d')!;
  g.fillStyle = '#222';
  g.fillRect(0, 0, sheet.width, sheet.height);
  let i = 0;
  for (const d of BUILTIN_EFFECTS) {
    const project = createProject({ width: tw, height: th - 16, fps: 30, duration: 2 });
    const comp = project.compositions[0];
    comp.background = '#202840';
    addLayer(comp, 'shape', { props: { shape: 'rectangle', size: [150, 90], fillType: 'linear', fill: '#FF4FA3', fill2: '#4F8BFF', gradientStart: [-75, 0], gradientEnd: [75, 0] } });
    const top = addLayer(comp, 'text', { props: { text: 'Fx', fontSize: 48, fill: '#FFFFFF' } });
    // Transitions act on one layer; everything else runs on an adjustment layer over both
    // (exercises adjustment layers and shows distortions across the whole frame).
    const transition = d.type === 'linearWipe' || d.type === 'radialWipe' || d.type === 'dissolve';
    const target = transition ? top : addLayer(comp, 'adjustment', { name: 'FX' });
    target.effects.push(createEffect(d.type, {}));
    engine.setProject(project);
    consoleBucket = [];
    const t0 = performance.now();
    await engine.renderExact(comp.id, 0.5, { quality: 1 });
    const ms = performance.now() - t0;
    const snap = engine.snapshot();
    const diag = [...engine.getDiagnostics()].map(([k, v]) => `${k}: ${v}`);
    results.effects[d.type] = { diag, nonEmpty: nonEmpty(snap), ms, consoleErrors: consoleBucket };
    const x = (i % cols) * tw;
    const y = Math.floor(i / cols) * th;
    g.drawImage(snap, x, y + 16);
    g.fillStyle = diag.length || consoleBucket.length ? '#ff6060' : '#9fe0b0';
    g.font = '12px sans-serif';
    g.fillText(d.type, x + 4, y + 12);
    i++;
  }
  out.append(sheet);
}

async function blendGrid(engine: Engine) {
  const project = createProject({ width: 1200, height: 520, fps: 30, duration: 1 });
  const comp = project.compositions[0];
  comp.background = '#000000';
  const cols = 8;
  BLEND_MODES.forEach((mode, i) => {
    const x = 75 + (i % cols) * 150;
    const y = 70 + Math.floor(i / cols) * 150;
    const base = createLayer('shape', comp, { props: { shape: 'rectangle', size: [120, 120], fillType: 'linear', fill: '#2050FF', fill2: '#FFD040' }, transform: { position: [x, y] } });
    const over = createLayer('shape', comp, { props: { shape: 'ellipse', size: [90, 90], fill: '#E04080' }, transform: { position: [x + 20, y + 20], opacity: 0.9 } });
    over.blendMode = mode;
    comp.layers.unshift(base);
    comp.layers.unshift(over);
  });
  engine.setProject(project);
  await engine.renderExact(comp.id, 0, { quality: 1 });
  const snap = engine.snapshot();
  snap.dataset.name = 'blends';
  out.append(snap);
  results.blends = { diagnostics: Object.fromEntries(engine.getDiagnostics()), modes: BLEND_MODES.length };
}

async function exports() {
  const project = createProject({ width: 320, height: 180, fps: 30, duration: 1 });
  const comp = project.compositions[0];
  const wav = createAsset({ name: 'tone.wav', kind: 'audio', uri: sineWavDataUrl(1) });
  project.assets.push(wav);
  addLayer(comp, 'audio', { source: { assetId: wav.id } });
  const sh = addLayer(comp, 'shape', { props: { shape: 'star', fill: '#00E5FF', outerRadius: 60, innerRadius: 25 } });
  setKeyframe(sh.transform.rotation, 0, 0);
  setKeyframe(sh.transform.rotation, 1, 180);
  const viewer = await Engine.create({ width: 320, height: 180, resolveAssetUrl });
  const exporter = new Exporter({ resolveAssetUrl, assets: viewer.assets });
  results.exports.capabilities = await Exporter.capabilities(320, 180);
  for (const [format, extra] of [
    ['mp4', {}],
    ['webm', {}],
    ['webm', { transparent: true }],
    ['mov', {}],
    ['gif', {}],
    ['png-sequence', {}],
    ['jpeg-sequence', {}],
    ['wav', {}],
  ] as const) {
    const key = `${format}${'transparent' in extra ? '+alpha' : ''}`;
    const t0 = performance.now();
    try {
      const r = await exporter.export(project, { compId: comp.id, format, ...extra });
      results.exports[key] = { bytes: r.data?.byteLength ?? 0, mime: r.mime, video: r.videoCodec, audio: r.audioCodec, frames: r.frames, warnings: r.warnings, ms: Math.round(performance.now() - t0) };
    } catch (e) {
      results.exports[key] = { error: String(e) };
    }
  }
  // cancellation
  const ac = new AbortController();
  const p = exporter.export(project, { compId: comp.id, format: 'png-sequence' }, { signal: ac.signal, onProgress: (pr) => pr.frame > 3 && ac.abort() });
  results.exports.abort = await p.then(() => 'not aborted', (e: Error) => e.name);
  const frame = await exporter.exportFrame(project, comp.id, 0.5);
  results.exports.frame = { bytes: frame.byteLength };
  viewer.destroy();
}

async function main() {
  const engine = await Engine.create({ width: 1280, height: 720, resolveAssetUrl, preserveDrawingBuffer: true });
  const params = new URLSearchParams(location.search);
  const only = params.get('only');
  try {
    if (!only || only === 'showcase') {
      const p = showcase();
      await renderScene('showcase-t0.5', engine, p, p.compositions[0].id, 0.5);
      await renderScene('showcase-t2', engine, p, p.compositions[0].id, 2);
    }
    if (!only || only === 'effects') await effectsGrid(engine);
    if (!only || only === 'blends') await blendGrid(engine);
    if (!only || only === 'exports') await exports();
    if (!only || only === 'scripting') results.scripting = await scriptingTests(engine, out);
  } catch (e) {
    results.errors.push(`main: ${(e as Error).stack ?? e}`);
  }
  (window as unknown as { __done: boolean }).__done = true;
}
void main();
