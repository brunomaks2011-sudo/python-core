/** Damaged files: whatever part of a project is broken, the rest opens and can be drawn. */
import { describe, expect, it } from 'vitest';
import {
  CompositionEvaluator,
  createAsset,
  createComposition,
  createEffect,
  createLayer,
  createMask,
  createObject3D,
  createProject,
  createRandom,
  createScript,
  effectRegistry,
  generateCompositionCode,
  getPropDescriptor,
  layerTypeRegistry,
  migrateProject,
  parseProject,
  OBJECT3D_KINDS,
  ProjectFormatError,
  serializeProject,
  setKeyframe,
  usedAssetIds,
  type AnimProp,
  type Project,
} from '../src';

/** One of everything. */
function fullProject(): Project {
  const p = createProject({ name: 'Full' });
  const c = p.compositions[0];
  p.assets.push(createAsset({ name: 'a.png', kind: 'image', uri: 'idb://1' }));
  for (const t of layerTypeRegistry.all()) {
    const l = createLayer(t.type, c, { name: t.label });
    for (const [k, a] of Object.entries(l.transform)) {
      setKeyframe(a, 0, a.value, 'easeInOut');
      setKeyframe(a, 1, a.value, { type: 'bezier', x1: 0.2, y1: 0, x2: 0, y2: 1 });
      if (k === 'position') Object.assign(a.keyframes![0], { outTangent: [10, 0], inTangent: [0, 5] });
    }
    for (const a of Object.values(l.props).slice(0, 4)) setKeyframe(a, 0.5, a.value, 'spring');
    l.masks.push(createMask({ feather: 4 }));
    if (t.type === 'scene3d') l.objects = OBJECT3D_KINDS.map((k) => createObject3D(k));
    if (t.type === 'image') l.source = { assetId: p.assets[0].id };
    if (t.type === 'video') l.timeRemap = { value: 0, enabled: true, keyframes: [{ id: 'k', time: 0, value: 1 }] };
    c.layers.push(l);
  }
  c.layers[0].effects = effectRegistry.all().map((e) => createEffect(e.type));
  const group = c.layers.findIndex((l) => l.type === 'group');
  c.layers[group + 1].groupId = c.layers[group].id;
  c.layers[2].parentId = c.layers[0].id;
  c.layers[3].matte = { layerId: c.layers[0].id, mode: 'alpha' };
  c.layers[4].transform.rotation.expression = 'time * 90';
  c.layers[5].script = { scriptId: 's', key: 'x', overrides: ['transform.position'] };
  c.markers.push({ id: 'm', time: 1, label: 'Hit' });
  const second = createComposition({ name: 'Second' });
  p.compositions.push(second);
  c.layers.push(createLayer('precomp', c, { source: { compositionId: second.id } }));
  p.scripts.push(createScript({ name: 'Scene', code: '//', compositionId: c.id, controls: [] }), createScript({ name: 'Plugin', kind: 'plugin', code: '//' }));
  p.folders.push({ id: 'f', name: 'Folder' });
  p.renderQueue.push({ id: 'r', compositionId: c.id, name: 'Render', output: 'x.mp4', enabled: true, settings: { format: 'mp4', width: 1920, height: 1080, fps: 30, start: 0, end: 5, quality: 'high', transparent: false, includeAudio: true, motionBlur: true } });
  p.ai.history.push({ id: 'h', task: 'scene', provider: 'x', model: 'y', prompt: 'z', createdAt: p.createdAt, status: 'ok' });
  return p;
}

/** What is wrong with a value, or null. */
function wrong(type: string, v: unknown): string | null {
  const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
  const ok =
    type === 'number' || type === 'angle' || type === 'percent' ? num(v)
    : type === 'vec2' ? Array.isArray(v) && v.length >= 2 && v.every(num)
    : type === 'vec3' ? Array.isArray(v) && v.length === 3 && v.every(num)
    : type === 'boolean' ? typeof v === 'boolean'
    : type === 'path' ? !!v && typeof v === 'object' && Array.isArray((v as { vertices: unknown }).vertices)
    : typeof v === 'string';
  return ok ? null : `${type} ${JSON.stringify(v)}`;
}

/** Everything the application does with a project before the renderer gets it. */
function use(p: Project) {
  usedAssetIds(p);
  for (const c of p.compositions) {
    const ev = new CompositionEvaluator(p, c);
    for (const t of [0, 0.7, 4]) {
      for (const l of ev.renderableLayers(t, new Set())) {
        for (const n of Object.values(ev.renderMatrix(l, t))) if (!Number.isFinite(n)) throw new Error('matrix is not finite');
        const all: Array<[string, unknown]> = [
          ...Object.entries(ev.transform(l, t)).map(([k, v]) => [`transform.${k}`, v] as [string, unknown]),
          ...Object.entries(ev.props(l, t)).map(([k, v]) => [`props.${k}`, v] as [string, unknown]),
          ...ev.effects(l, t).flatMap((e) => Object.entries(e.params).map(([k, v]) => [`effects.${e.id}.${k}`, v] as [string, unknown])),
          ...ev.objects(l, t).flatMap((o) => Object.entries(o.props).map(([k, v]) => [`objects.${o.id}.${k}`, v] as [string, unknown])),
          ...ev.masks(l, t).flatMap((m) => [[`masks.${m.id}.path`, m.path], [`masks.${m.id}.feather`, m.feather]] as Array<[string, unknown]>),
        ];
        for (const [path, v] of all) {
          const d = getPropDescriptor(l, path);
          const bad = d && wrong(d.type, v);
          if (bad) throw new Error(`${l.type} ${path.replace(/\.[^.]+\./, '.*.')}: ${bad}`);
        }
        ev.sourceTime(l, t).toFixed(2);
      }
    }
    generateCompositionCode(c);
  }
  for (const s of p.scripts) s.name.toLowerCase() + s.code.trim();
  for (const a of p.assets) a.name.toLowerCase() + a.uri.startsWith('x') + a.kind;
  for (const f of p.folders) f.name.toLowerCase();
  for (const r of p.renderQueue) r.name.toLowerCase() + r.settings.format;
  serializeProject(p);
}

const JUNK: unknown[] = [null, 0, -1, 1e308, 'junk', '', true, false, [], {}, [null], ['x', 'y'], [1], { value: null }, { a: 1 }];

/** Every place in a document. */
function places(node: unknown, at: string[] = [], out: string[][] = []): string[][] {
  if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) places(v, [...at, k], (out.push([...at, k]), out));
  return out;
}

/** More with e.g. DAMAGE=10000. */
const ROUNDS = Number(process.env.DAMAGE ?? 500);

describe('damaged projects', () => {
  it('one of everything is in order', () => {
    const p = fullProject();
    const before = serializeProject(p);
    use(migrateProject(p));
    expect(serializeProject(p)).toBe(before);
  });

  it('open whatever is broken in them', () => {
    const source = JSON.stringify(fullProject());
    const spots = places(JSON.parse(source));
    const random = createRandom(process.env.DAMAGE ?? 7);
    const pick = <T>(from: T[]): T => from[Math.floor(random() * from.length)];
    const problems = new Set<string>();
    for (let i = 0; i < ROUNDS; i++) {
      const doc = JSON.parse(source) as Record<string, unknown>;
      const spot = pick(spots);
      const holder = spot.slice(0, -1).reduce((o, k) => o[k] as Record<string, unknown>, doc);
      const value = random() < 0.15 ? undefined : pick(JUNK);
      holder[spot[spot.length - 1]] = value;
      try {
        use(parseProject(JSON.stringify(doc)));
      } catch (e) {
        if (!(e instanceof ProjectFormatError)) problems.add(`${spot.join('.')} = ${JSON.stringify(value)?.slice(0, 40)}: ${(e as Error).message}`);
      }
    }
    expect([...problems].sort()).toEqual([]);
  }, 600_000);
});
