/**
 * Writes docs/REFERENCE.md: every layer, property, effect, 3D object, easing, blend mode,
 * font and command, from the registries that the application itself works with.
 */
import {
  BLEND_MODE_GROUPS,
  effectRegistry,
  fontRegistry,
  isAnimatableDescriptor,
  isContinuous,
  layerTypeRegistry,
  listEasingAliases,
  listEasingNames,
  OBJECT3D_KINDS,
  object3DDescriptors,
  OBJECT3D_LABELS,
  TRANSFORM_PROPS,
  type PropertyDescriptor,
} from '@nexus/core';
import type { Command } from '../src/services/commands';

const code = (v: string) => `\`${v}\``;
const codes = (list: readonly string[]) => list.map(code).join(' ');
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const table = (head: string[], rows: string[][]) => [head, head.map(() => '---'), ...rows].map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n');
const n = (v: number) => String(Math.round(v * 1e4) / 1e4);
const sentence = (s: string) => (/[.!?)]$/.test(s) ? s : `${s}.`);

/** "0 … 100 px", "from 0", "[x, y] px", "`left` `center` `right`". */
function values(d: PropertyDescriptor): string {
  const unit = d.unit && d.type !== 'angle' ? ` ${d.unit}` : '';
  switch (d.type) {
    case 'number':
    case 'angle':
    case 'percent': {
      const what = d.type === 'angle' ? ' degrees' : unit;
      if (d.min !== undefined && d.max !== undefined) return `${n(d.min)} … ${n(d.max)}${what}`;
      if (d.min !== undefined) return `from ${n(d.min)}${what}`;
      if (d.max !== undefined) return `up to ${n(d.max)}${what}`;
      return what.trim() || 'number';
    }
    case 'vec2':
      return `[x, y]${unit}`;
    case 'vec3':
      return `[x, y, z]${d.unit === '°' ? ' degrees' : unit}`;
    case 'enum':
      return codes((d.options ?? []).map((o) => o.value));
    case 'boolean':
      return codes(['true', 'false']);
    case 'text':
    case 'string':
      return 'text';
    case 'asset':
      return `${(d.assetKinds ?? []).join(' or ')} from the project, by name`;
    case 'code':
      return 'GLSL';
    default:
      return d.type;
  }
}

/** Starts out with the size or in the middle of its composition. */
const fromComposition = (d: PropertyDescriptor) => ['[1920,1080]', '[960,540]'].includes(JSON.stringify(d.default));

const standard = (d: PropertyDescriptor): string => {
  if (['code', 'path', 'asset'].includes(d.type) || fromComposition(d)) return '';
  const v = d.default;
  return code(typeof v === 'string' ? (d.type === 'text' || d.type === 'string' ? JSON.stringify(v) : v) : JSON.stringify(v));
};

const row = (d: PropertyDescriptor): string[] => [
  code(d.key),
  d.label,
  [values(d), d.description ? sentence(d.description) : '', fromComposition(d) ? `Starts ${d.key === 'size' ? 'with the size' : 'in the middle'} of the composition.` : '', !isAnimatableDescriptor(d) && isContinuous(d.type) ? 'No keyframes.' : ''].filter(Boolean).join('. ').replace(/([.!?])\. /g, '$1 '),
  standard(d),
];

const HEAD = ['Name', 'In the app', 'Values', 'Default'];

/** With a line for every section of the properties panel. */
function props(list: readonly PropertyDescriptor[]): string {
  const rows: string[][] = [];
  let group: string | undefined;
  const shown = list.filter((d) => !d.hidden);
  const sections = new Set(shown.map((d) => d.group)).size > 1;
  for (const d of shown) {
    if (sections && d.group !== group) rows.push([`**${d.group}**`, '', '', '']);
    group = d.group;
    rows.push(row(d));
  }
  return table(HEAD, rows);
}

const SHAPES = ['circle', 'ellipse', 'rect', 'square', 'polygon', 'star', 'line', 'path'];

/** What each type needs besides its properties. */
const LAYER_NOTES: Record<string, string> = {
  shape: 'A corner radius belongs to rectangles, points to polygons and stars, and so on: the app shows what the shape has.',
  image: 'Needs `asset`, the name of a picture in the project.',
  video: 'Needs `asset`, the name of a video in the project.',
  audio: 'Needs `asset`, the name of a sound in the project.',
  group: 'Made with `scene.group(name, layers)`.',
  precomp: 'Needs `composition`, the name of another composition.',
  scene3d: 'Its objects are [below](#3d-objects). At the standard camera the picture is about 6 units high.',
  shader: 'Every uniform with an `// @param` comment is a property as well.',
};

function layers(): string {
  return layerTypeRegistry
    .all()
    .map((t) => {
      const names = t.type === 'shape' ? SHAPES : [t.type];
      const text = [t.description, LAYER_NOTES[t.type]].filter(Boolean).join(' ');
      return `### ${t.label}\n\n${codes(names)} — ${text}${t.props.length ? `\n\n${props(t.props)}` : ''}`;
    })
    .join('\n\n');
}

function objects(): string {
  const all = OBJECT3D_KINDS.map((kind) => ({ kind, list: object3DDescriptors(kind) }));
  const same = (a: PropertyDescriptor, b: PropertyDescriptor) => a.key === b.key && JSON.stringify(a.default) === JSON.stringify(b.default);
  const solids = all.filter((o) => o.list.some((d) => d.key === 'material'));
  const common = solids[0].list.filter((d) => solids.every((o) => o.list.some((x) => same(x, d))));
  const place = common.filter((d) => d.group === 'Transform');
  const surface = common.filter((d) => d.group !== 'Transform');
  const own = (o: (typeof all)[number]) => o.list.filter((d) => !place.some((x) => same(x, d)) && !(solids.includes(o) && surface.some((x) => same(x, d))));
  const lights = all.filter((o) => /Light$/.test(o.kind));
  return [
    `Lengths are in units of the 3D scene. Lights have a \`position\`; everything else has these:`,
    props(place),
    `### Materials\n\nFor ${codes(solids.map((o) => o.kind))}:`,
    props(surface),
    ...[...solids, ...all.filter((o) => !solids.includes(o) && !lights.includes(o)), ...lights].map((o) => {
      const list = own(o);
      return `### 3D: ${OBJECT3D_LABELS[o.kind].replace(/^3D /, '')}\n\n${code(o.kind)}${o.kind === 'group' ? ' — Moves, turns and scales the objects in it.' : ''}${list.length ? `\n\n${props(list)}` : ''}`;
    }),
  ].join('\n\n');
}

function effects(): string {
  const all = effectRegistry.all().filter((e) => !e.plugin);
  const categories = [...new Set(all.map((e) => e.category))];
  const overview = table(
    ['Category', 'Effects'],
    categories.map((c) => [c, all.filter((e) => e.category === c).map((e) => `[${e.name}](#${anchor(e.name)})`).join(', ')]),
  );
  return [
    overview,
    ...categories.flatMap((c) => all.filter((e) => e.category === c).map((e) => `### ${e.name}\n\n${code(e.type)}${e.description ? ` — ${sentence(e.description)}` : ''}${e.params.length ? `\n\n${props(e.params)}` : ''}`)),
  ].join('\n\n');
}

/** The anchor that a heading has on GitHub and in the app. */
export const anchor = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');

function easings(): string {
  const names = listEasingNames();
  const families = new Map<string, string[]>();
  for (const name of names) {
    const m = /^ease(InOut|In|Out)([A-Z]\w*)$/.exec(name);
    if (m) families.set(m[2], [...(families.get(m[2]) ?? []), name]);
  }
  const rest = names.filter((x) => ![...families.values()].flat().includes(x));
  return `${table(['', 'Starts gently', 'Ends gently', 'Both'], [...families].map(([f, list]) => [f, ...['easeIn', 'easeOut', 'easeInOut'].map((p) => (list.includes(p + f) ? code(p + f) : ''))]))}

Also: ${codes(rest)}

Short names and names from other tools work too: ${codes(listEasingAliases())}

With numbers: \`"cubic-bezier(0.2, 0, 0, 1)"\`, \`[0.2, 0, 0, 1]\`, \`"steps(6)"\`, \`"spring(170, 18)"\` (stiffness and damping). In a script, a function works as well: \`(t) => t * t\`.`;
}

const KEYS: Record<string, string> = { Mod: 'Ctrl', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', PageDown: 'Page Down', PageUp: 'Page Up' };

function commands(all: Command[]): string {
  const rows = new Map<string, { category: string; label: string; keys: string[] }>();
  for (const c of all) {
    const id = `${c.category}|${c.label}`;
    const r = rows.get(id) ?? { category: c.category, label: c.label, keys: [] };
    for (const keys of [c.shortcut, c.also]) if (keys) r.keys.push(keys.split('+').map((k) => KEYS[k] ?? k).join('+'));
    rows.set(id, r);
  }
  const categories = [...new Set([...rows.values()].map((r) => r.category))];
  return categories
    .map((c) => {
      const list = [...rows.values()].filter((r) => r.category === c);
      return `### ${c} commands\n\n${table(['Command', 'Keys'], list.map((r) => [r.label, r.keys.map((k) => (k.includes('`') ? k : code(k))).join(', ')]))}`;
    })
    .join('\n\n');
}

export function reference(all: Command[]): string {
  return `# Reference

Every layer, property, effect, 3D object, easing, font and command, by the names that code uses. This page is written from the application itself, so it has what the application has.

[Layers](#layers) · [3D objects](#3d-objects) · [Effects](#effects) · [Easings](#easings) · [Blend modes](#blend-modes) · [Fonts](#fonts) · [Commands and shortcuts](#commands-and-shortcuts)

## Using the names

| Where | How |
| --- | --- |
| Scene script | \`scene.create("text", { fontSize: 120 })\`, \`layer.set({ … })\`, \`animate(layer, { fontSize: 200 })\`, \`layer.effect("blur", { amount: 8 })\` |
| Expression | \`thisComp.layer("Title").props.fontSize\`, \`thisComp.layer("Title").effect("Gaussian Blur")("amount")\` |
| Project file | \`props.fontSize\`, \`transform.rotation\`, \`effects.<id>.amount\` |

- Percentages are factors: 1 is 100 %, also where the app shows a % sign.
- Colors are \`"#RRGGBB"\` or \`"#RRGGBBAA"\`. In scripts, CSS colors and \`hsl()\`, \`rgb()\` work too.
- Numbers, points, colors and paths move from one keyframe to the next. Texts, switches and choices change at the keyframe.
- Where a range is given, values outside of it count as its nearest end.

## Layers

Every layer has these:

${props(TRANSFORM_PROPS.map((d) => (d.key === 'position' ? { ...d, description: 'In a script, x and y as well.' } : d)))}

Scripts also understand short names:

| Name | Is |
| --- | --- |
| \`x\` \`y\` \`z\` | Position and depth |
| \`scaleX\` \`scaleY\` \`anchorX\` \`anchorY\` | One direction |
| \`width\` \`height\` | The two parts of \`size\` |
| \`radius\` | Radius of a circle, corner radius of a rectangle, outer radius of a polygon or star |
| \`sides\` | \`points\` of a polygon |
| \`color\` | \`fill\` of shapes and text, \`tint\` of images and videos |
| \`fill: false\` | No fill |
| \`stroke\` | A color, or \`{ color, width, dash, gap }\` |
| \`gradient\` | A list of two to five colors, or \`{ type, colors, angle, offset, start, end }\` |
| \`points\` \`closed\` | A path as a list of points |
| \`d\` | A path in SVG notation |

${layers()}

## 3D objects

In a script: \`const stage = scene.create("scene3d"); stage.object("box", { size: [1, 1, 1] })\`.

${objects()}

## Effects

The effects of a layer run from top to bottom.

${effects()}

## Easings

${easings()}

## Blend modes

${BLEND_MODE_GROUPS.map((g) => `- ${codes(g)}`).join('\n')}

## Fonts

These come with the application, so they look the same on every computer. Font files that you import travel with the project. The name of any other font works when it is installed on the computer.

${table(['Font', 'Kind', '3D text'], fontRegistry.all().map((f) => [f.name, f.category, f.outlines?.length ? 'yes' : '']))}

## Commands and shortcuts

On a Mac, Ctrl is ⌘ and Alt is ⌥. The command palette (Ctrl+K) finds all of them by name.

${commands(all)}
`;
}
