/**
 * Compact API reference for prompts. Property names, defaults, ranges, effects and fonts
 * come from the live registries, so what a model is told always matches what the
 * application (including its plugins) really offers.
 */
import {
  BLEND_MODES,
  effectRegistry,
  fontRegistry,
  generatorRegistry,
  layerTypeRegistry,
  listEasingNames,
  OBJECT3D_KINDS,
  object3DDescriptors,
  type PropertyDescriptor,
} from '@nexus/core';

const n = (v: number) => String(Math.round(v * 1e4) / 1e4);

/** `amount=12px 0..200`, `align=center|left|right`, `color=#FF0000`. */
export function describeProp(d: PropertyDescriptor): string {
  const range = () => {
    const lo = d.min;
    const hi = d.max ?? d.softMax;
    if (lo === undefined && hi === undefined) return '';
    return ` ${lo === undefined ? '' : n(lo)}..${hi === undefined ? '' : n(hi)}`;
  };
  switch (d.type) {
    case 'number':
    case 'angle':
    case 'percent':
      return `${d.key}=${n(Number(d.default))}${d.unit ?? ''}${range()}`;
    case 'enum': {
      const values = (d.options ?? []).map((o) => o.value);
      return `${d.key}=${[String(d.default), ...values.filter((v) => v !== d.default)].join('|')}`;
    }
    case 'vec2':
    case 'vec3':
      return `${d.key}=[${(d.default as number[]).map(n).join(',')}]${d.unit ?? ''}`;
    case 'color':
      return `${d.key}=${String(d.default)}`;
    case 'asset':
      return `${d.key}:${(d.assetKinds ?? ['asset']).join('|')} name`;
    case 'code':
      return `${d.key}:GLSL`;
    case 'path':
      return `${d.key}:path`;
    case 'font':
      return `${d.key}=${String(d.default)}`;
    default:
      return `${d.key}=${JSON.stringify(d.default)}`;
  }
}

const props = (list: PropertyDescriptor[]) => list.filter((d) => !d.hidden).map(describeProp).join(', ');

export function effectReference(): string {
  return effectRegistry
    .all()
    .map((e) => {
      const about = e.description ?? e.keywords?.slice(0, 4).join(', ');
      return `- ${e.type}${about ? ` (${about})` : ''}: ${props(e.params)}`;
    })
    .join('\n');
}

export function objectReference(): string {
  const all = OBJECT3D_KINDS.map((k) => ({ k, d: object3DDescriptors(k) }));
  const key = (d: PropertyDescriptor) => describeProp(d);
  // material and transform properties repeat for every solid: list them once
  const solids = all.filter((o) => o.d.some((d) => d.key === 'material'));
  const common = solids.length ? solids[0].d.filter((d) => solids.every((o) => o.d.some((x) => key(x) === key(d)))) : [];
  const names = new Set(common.map(key));
  const lines = all.map((o) => {
    const own = solids.includes(o) ? o.d.filter((d) => !names.has(key(d))) : o.d;
    return `- ${o.k}: ${props(own) || '—'}`;
  });
  return `Every solid (${solids.map((o) => o.k).join(', ')}) also has: ${props(common)}
map covers an object. It turns white then unless it is given a color, and a plane takes the proportions of the picture. Screens in exact colors: material basic, toneMapping none.
${lines.join('\n')}`;
}

export function fontReference(): string {
  const fonts = fontRegistry.all();
  if (!fonts.length) return 'Inter';
  return fonts.map((f) => `${f.name} (${f.category}${f.outlines?.length ? '' : ', not for text3d'})`).join(', ');
}

const layerProps = (type: string, skip: string[] = []) => props((layerTypeRegistry.get(type)?.props ?? []).filter((d) => !skip.includes(d.key)));

/** Layer types that are not part of the core set (contributed by plugins). */
const KNOWN_TYPES = ['shape', 'text', 'solid', 'image', 'video', 'audio', 'null', 'group', 'precomp', 'adjustment', 'shader', 'particles', 'scene3d', 'camera'];

export function layerReference(): string {
  const extra = layerTypeRegistry.all().filter((t) => !KNOWN_TYPES.includes(t.type));
  return `Shapes: circle, ellipse, rect, square, polygon, star, path, line. All of them take these properties:
- shorthand: radius (circle radius, rect corner radius, polygon/star outer radius), width, height, sides, color or fill, stroke: "#color" or {color, width, dash, gap}, gradient: ["#a", "#b", …] or {type: "linear"|"radial", colors: [2 to 5 colors, evenly spread], angle: degrees} which fits the shape (start: [x,y], end: [x,y] in pixels from the middle place it by hand). gradient also works on text, images and groups. Animate gradientAngle, or gradientOffset from 0 to 2 for colors that travel in a seamless loop, points: [[x,y], ...] with closed: true|false for freeform path/line (coordinates relative to the layer center), d: "SVG path data" (one subpath)
- full property names: ${layerProps('shape', ['shape'])}
- trimStart/trimEnd (0..1) draw a stroke on; repeatCount, repeatOffset, repeatRotation, repeatScale make radial or linear arrays inside one layer.
text: ${layerProps('text')}. "color" is the same as fill. x is the left edge, the middle or the right edge of the text depending on align; y is its vertical middle. bounds() of a text layer measures it exactly, so build frames, underlines and rows of words from that; to choose a fontSize, a line is about 0.55 × fontSize × characters wide in a regular sans, 0.62 in a heavy one. Set fitWidth to the available width and longer text shrinks to it. Text animates by letters, words or lines within one layer: choose revealStyle ("type" is a typewriter), revealMode and revealOrder, then animate reveal from 0 to 1 with easing "linear" (every part eases by itself; 0.8 to 1.5 s suits a headline), and back to 0 to let it leave. revealClip with "rise" or "drop" hides the letters behind the edge of their line, the classic title look. One text layer per piece is only needed when pieces go to different places.
image / video / audio: asset: "asset name"; ${[layerProps('image'), layerProps('video'), layerProps('audio')].filter(Boolean).join('; ')}
precomp: composition: "composition name". solid: width, height, color; ${layerProps('solid')}
adjustment: its effects apply to everything below it. null: invisible, used as a parent.
group: scene.group("Name", [layers], props?) moves, turns, scales, fades, masks and filters its members as one picture. Members keep their composition coordinates; the group's own x, y is the middle of its members, which it turns and scales around, so animate(group, {y: group.y - 40, scale: 1.1}) moves everything by 40 px. A mask on a group also uses composition coordinates.
camera: ${layerProps('camera')}. Layers with different depth (z) get parallax.
particles: ${layerProps('particles')}
shader: code (GLSL, see below) fills its size; every @param uniform is a property of the layer. ${layerProps('shader', ['code'])}
scene3d: a 3D viewport layer. ${layerProps('scene3d')}${extra.map((t) => `\n${t.type}: ${t.description} ${props(t.props)}`).join('')}${generatorReference()}`;
}

/** What plugins can make: ready-made systems of layers. */
export function generatorReference(): string {
  const all = generatorRegistry.all();
  if (!all.length) return '';
  const lines = all.map((g) => `- "${g.type}"${g.description ? ` (${g.description})` : ''}: ${props(g.params) || 'no parameters'}`);
  return `\nSystems from plugins. create("name/system", {its parameters, x, y, …}) returns a group that animates by itself and can be moved, scaled and animated like any layer:\n${lines.join('\n')}`;
}

export const SHADER_REFERENCE = `GLSL ES 3.00 (WebGL2). Leave out #version, precision and the output declaration.
Layer or background shader: void mainImage(out vec4 fragColor, in vec2 fragCoord), Shadertoy style: fragCoord in pixels, origin bottom-left, with iTime, iResolution, iFrame. Output straight color with alpha.
Effect on a layer: vec4 effect(vec2 uv), uv 0..1 with the origin at the top left; read the layer with sampleTexture(uv), which returns premultiplied color. Return premultiplied color and keep alpha sensible (transparent stays transparent unless the effect needs otherwise).
Built-in uniforms, already declared: uTime (seconds), uResolution (size of the layer in px), uProgress (0..1 through the layer), iTime, iResolution, iFrame.
Built-in functions, already defined: float nxHash12(vec2), vec2 nxHash22(vec2) (0..1), float nxValueNoise(vec2) (0..1), float nxSimplex(vec3) (-1..1), float nxFbm(vec3 p, int octaves) (about -1..1).
Declare your own uniforms with an annotation; each becomes a property people can edit, keyframe and link:
uniform float uSpeed; // @param label="Speed" min=0 max=5 default=1
uniform vec3 uColorA; // @param label="Color A" type=color default=#00E5FF
uniform float uAngle; // @param type=angle default=45
uniform vec2 uCenter; // @param default=0.5,0.5
uniform int uMode; // @param label="Mode" options="Soft,Hard" default=0   → a menu, the shader gets the position in the list
uniform sampler2D uPicture; // @param label="Picture"   → an image, video or composition that the user chooses in the inspector (scripts give its name); transparent until then
Uniforms can be float, int, bool, vec2, vec3 (vec4 for color with alpha) and sampler2D. Read pictures with texture(uPicture, uv), which has the origin and alpha of the function it is used in. In effect(), nxTile(uPicture, uv) repeats a picture and nxCover(uPicture, uv) is the uv that fills the layer undistorted. No buffers, no multi-pass. Loops need constant bounds.`;

const CONTROLS = `const { title, accent, dots, look } = controls({ title: "Hello", accent: "#00E5FF", dots: { value: 12, min: 3, max: 60, step: 1, label: "Number of dots" }, look: { options: ["soft", "hard"] } }) declares values that the user can change in the inspector without touching the code, and returns what they are now. Give the value itself, or {value, min, max, step, unit, label, options, type: "text" (several lines) | "angle" | "percent" | "font", group}. Call it once, at the top.`;

const HELPERS = `Helpers (globals): random(), random(max), random(min,max), randomInt(min,max), pick(array), seed(value) — seeded, the same on every run; noise(x,y?,z?) in -1..1; lerp, clamp, map(v,inMin,inMax,outMin,outMax), range(n) or range(a,b,step); hsl(h 0-360, s 0-1, l 0-1, a?), rgb(r,g,b) 0-255, mixColor(a,b,t); path(points, closed) with corners, curve(points, closed) smooth through the points, svgPath(d), polygon(sides, radius), starShape(points, outer, inner); pointOn(path or shape, 0..1) → {x, y, rotation}; deg, rad, PI, TAU; console.log. There is no DOM, network, timer or file access.`;

const SOUND = `Sound: audio("file or layer name"), without a name the first layer with sound, tells what can be heard: tempo (bpm, 0 without a steady beat), beats (times of all beats), hits (times when anything starts to sound), level(part, time, fall = 0) from 0 to 1, how loud "all", "bass", "mid", "treble" or a tone from 0 (lowest) to 1 (highest) is, going down over fall seconds; pulse(fade, time) is 1 on every beat and fades, beat(time) counts beats with their fraction. Times are those of the composition, starting where the layer does. The file has to be among the assets. Put it into the composition with scene.create("audio", { asset: "song.mp3" }).
Keyframes at the beats: for (const t of audio().beats) dot.keys("scale", [[t, 1.4], [t + 0.3, 1, "easeOut"]]); or as an expression, where time is the default: dot.expression("scale", "1 + 0.4 * audio().pulse(0.3)").`;

const PHYSICS = `Physics: physics({gravity: 2000 (px/s² downwards, or [x, y], 0 for none), bounce: 0.4, friction: 0.4, drag: 0, floor: true | y | false, sides: false | true | [left, right], ceiling: false, force: ({layer, index, time, x, y, vx, vy}) => [ax, ay]}).add(layer or array, options or (layer, i) => options).link(layer, other layer or [x, y], {length: 0 = hinge, slack: true = string, spring: swings per second, nothing = rod}).run() lets layers fall, bounce, roll, push each other and pile up until the end of the composition, as keyframes of position and rotation. Options of add: fixed: true for what others land on (lines and paths, shapes, texts; it may be animated), velocity: [x, y] px/s, spin: degrees/s, release: when it is let go, a time of the composition, mass, bounce, friction, shape: "circle" | "box". It returns the collisions, [{time, x, y, speed, layer, other}], for sparks, dust or flashes. Put layers where they start and leave their x, y and rotation to it. Use it whenever things should drop, bounce, tumble or collide: physics({bounce: 0.5, sides: true}).add(ground, {fixed: true}).add(balls, (b, i) => ({release: i * 0.1})).run(). Up to about 100 layers.`;

const HANDLE = `A layer handle has:
- animate({x, y, scale, rotation, opacity, any property..., from: {...}, duration, delay, easing, stagger, repeat, yoyo})
- animate({along: path, orient: true, duration, easing}) moves it over a path in composition pixels: curve([[x, y], …]), a list of points, SVG path data or a shape layer (its outline). orient turns it the way it goes. {along: {path, from: 0, to: 1}} takes a part (to: 2 is twice around a closed one). Prefer this to x and y for curved ways
- set({...}), key(prop, time, value, easing?), keys(prop, [[time, value, easing?], ...])
- expression(prop, "code"): evaluated every frame, After Effects style (time, value, wiggle(freq, amp), loopOut("cycle"|"pingpong"), ease/linear, index, thisComp.layer("Name")...). Use whole properties ("position", "rotation", "scale", "opacity"). scale is a multiplier, opacity 0..1.
- effect(type, params) → handle with animate, key, keys, set, expression
- x, y, z, position, anchor, scale, rotation, opacity (read or assign) and get(prop, time?). Everything else is changed with set(); assigning another property is an error.
- bounds(time?) → {x, y, width, height, left, top, right, bottom}: the room it takes, in composition pixels, x and y are its middle
- mask({rect: [w,h] | ellipse: [w,h] | circle: r | points | d, x, y, radius, feather, inverted, mode: "add"|"subtract"|"intersect", opacity}): x, y relative to the layer's center
- matte(sourceLayer, "alpha"|"alphaInverted"|"luma"|"lumaInverted"), trim(start, end)
- reverse(): its animation so far and what it shows run backwards, a group with its members
- timeRemap, a property of video, audio, composition, particles, shader and scene3d layers: the second of the content that is shown. animate(clip, {timeRemap: 2.5, delay: 2, duration: 2, easing: "linear"}) runs as usual until 2 s, then at a quarter of the speed, and stands still at 2.5 after that; set({timeRemap: 1}) freezes it at second 1; from: {timeRemap: 4}, timeRemap: 0 plays backwards. In an expression value is the usual time: expression("timeRemap", "value % 2") loops. The sound follows
- parent(layer): follow it from now on without moving. With parent: layer in create(), x and y are relative to the parent's center (default 0, 0). Position, rotation and scale are inherited, opacity is not.
- object(kind, props) on scene3d layers → handle with animate, key, keys, set, expression`;

const EASING = () => `Easings: ${listEasingNames().join(', ')}; also "cubic-bezier(x1,y1,x2,y2)", "steps(n)", "spring(stiffness, damping, mass)" or a function of t.`;

const CONVENTIONS = `Conventions
- Positions are composition pixels, origin top left. x, y is the center of a layer (text: see align). Rotation in degrees clockwise. scale 1 = 100% (number or [x, y]). opacity 0..1. Colors "#RRGGBB" or "#RRGGBBAA".
- Times are seconds in the composition. "delay" in animate() is the absolute start time, not relative to anything. "repeat" is the number of extra plays.
- Later layers are drawn on top of earlier ones.
- Every layer takes: name, x, y, z, scale, rotation, opacity, start, end, duration, parent, group, blendMode, motionBlur, orient, matte.
- Unknown property names are errors in animate() and are ignored with a warning in create(). Use only what is listed here.`;

/** The scene-script API (global `scene`). */
export function sceneReference(): string {
  return `${CONVENTIONS}

scene.create(type, props) → layer handle. scene.background(color), scene.setDuration(seconds), scene.setFps(fps), scene.setSize(w, h), scene.marker(time, label), scene.group(name, layers, props?), scene.camera(props), scene.find(name), scene.asset(name). Read scene.width, scene.height, scene.fps, scene.duration, scene.center.
animate(target or array of targets, options) → {start, end}. With an array, stagger (seconds) offsets each target.
timeline(start?).to(target, options).with(target, options).at(time).wait(seconds): to() plays at the cursor and moves the cursor to its end; with() plays at the cursor without moving it, so put with() before the to() it should run alongside. Inside a timeline, delay is relative to the cursor.
Defaults: duration 1, delay 0, easing "easeInOut". Without "from", an animation starts at the current value. Animating the same property again later continues from the earlier end value.
${CONTROLS}

${HANDLE}

Layer types
${layerReference()}

3D objects for scene3d (units are metres-like, camera looks at the origin; y is up)
${objectReference()}

Effects (animate their numbers and colors too; repeatEdges: true keeps the frame closed when the effect moves or blurs a picture that fills it)
${effectReference()}

Blend modes: ${BLEND_MODES.join(', ')}
Fonts: ${fontReference()}
${EASING()}
${HELPERS}
${PHYSICS}
${SOUND}

Shaders
${SHADER_REFERENCE}`;
}

/** What macros have instead of `scene`. */
export const MACRO_GLOBALS = `Globals: comp (the open composition), selection (array of selected layer handles, may be empty), time (playhead seconds), project, animate(...), timeline(...), audio(...). There is no "scene".
comp: name, width, height, fps, duration, background, layers (array, first = top), layer(name or 1-based index), add(type, props) → layer handle, group(name, layers) → group handle, marker(time, label).
project: compositions, comp(name), assets, createComposition({...}).
Handles of existing layers also have: name, index, inPoint, outPoint, startTime (changing it slides the layer with its keyframes), visible, locked, blendMode, parentLayer, groupLayer, members, joinGroup(group or null), ungroup(), get(prop, time?), set(prop, value, time?) (adds a keyframe when the property is animated), clearKeys(prop), expression(prop, null) to remove an expression, effects, removeEffect(nameOrType), duplicate(), remove(), moveTo(index).
Before replacing existing animation of a property call clearKeys(prop). New keyframes are added to the ones that are there.`;

/** The one file a plugin is. */
export const PLUGIN_REFERENCE = `export default definePlugin({
  id: "studio.kit", name: "Studio Kit", version: "1.0.0", description: "…",
  generators: { ring: { name: "Ring", params: { count: { value: 12, min: 3, max: 60, step: 1 }, color: "#00E5FF" }, create(scene, { count, color }) { … } } },
  effects: { stripes: { name: "Stripes", category: "Stylize", glsl: \`… vec4 effect(vec2 uv) { … }\` } },
  commands: { tidy: { name: "Tidy Up", description: "…", needs: "selection", params: { gap: 20 }, run({ selection, params }) { … return "3 layers moved"; } } },
  presets: { pop: { name: "Pop In", category: "Entrance", params: { strength: 1 }, run({ selection, time, params }) { … } } },
  easings: { hop: (t) => t * t * (3 - 2 * t) },
  expressions: { pulse(rate = 1) { return 1 + 0.1 * Math.sin(this.time * rate * TAU); } },
});
- The id has lower-case letters, digits, dots and hyphens. Every kind is optional. params are written like controls(); a generator's parameters cannot be called like something every layer has (x, scale, speed, duration, opacity, name, …).
- Generators make layers around 0, 0 with the scene API, without background, setSize, setDuration, setFps, marker and camera. They are used as scene.create("studio.kit/ring", { count: 20, x: 400, y: 300 }) and in the Layer menu.
- Effects are used as layer.effect("studio.kit/stripes", { uSize: 10 }). passes: [glsl, glsl] runs several shaders in turn. padding: 40, or the name of a parameter, is the room around the layer that the effect may draw into.
- Commands (Plugins menu) and presets (Effects & Presets) work like macros on what they are given: { project, comp, selection, time, params, file, save }. needs is "selection" or "composition". file: ["csv"] asks for a file, read as file.text; save("name.json", data) hands one out. A returned text is shown to the user.
- Easings are used as "studio.kit/hop". Functions under expressions can be called in every expression; this has time, value, index and startTime.
- Scripts and other plugins import what the file exports besides: import { x } from "plugin:studio.kit".`;

/** Per-property expressions. */
export const EXPRESSION_REFERENCE = `An expression is JavaScript evaluated for one property on every frame; its last value is the result. The API follows After Effects: time, value, index, inPoint, outPoint, fps, frame, thisLayer, thisComp, thisProperty, thisComp.layer("Name").position (or rotation, scale, opacity, effect("Glow")("outerStrength"), props.fontSize), parent, wiggle(freq, amp, octaves), loopOut("cycle"|"pingpong"|"offset"|"continue"), loopIn(...), valueAtTime(t), key(n), nearestKey(t), numKeys, velocity, linear / ease / easeIn / easeOut(t, tMin, tMax, v1, v2), clamp, lerp, random, seedRandom(seed, timeless), noise(x or [x,y,z]), posterizeTime(fps), lookAt, length, normalize, add, sub, mul, div, degreesToRadians, timeToFrames, hslToRgb, hexToRgb, layer.toComp(point).
Sound of the first layer with sound, or of audio("file or layer name"): audio().level("all"|"bass"|"mid"|"treble"|0..1 for low to high tones, time, fallSeconds) from 0 to 1, audio().pulse(fadeSeconds) is 1 on every beat and fades, audio().beat() counts the beats with their fraction, audio().beats are their times.
Differences from After Effects: scale is a multiplier ([1, 1] = 100%), opacity is 0..1, colors are [r, g, b, a] in 0..1. Expressions must be fast and depend only on time and other properties.`;

/** The macro API (edits what is already in the project). */
export function macroReference(): string {
  return `${CONVENTIONS}

${MACRO_GLOBALS}
animate(target or array, options) → {start, end}; timeline(start?).to(...).with(...).at(...).wait(...).

${HANDLE}

Layer types for comp.add
${layerReference()}

3D objects for scene3d
${objectReference()}

Effects
${effectReference()}

Blend modes: ${BLEND_MODES.join(', ')}
Fonts: ${fontReference()}
${EASING()}
${HELPERS}
${PHYSICS.replaceAll('.run()', '.run({delay: time})').replace('release: i * 0.1', 'release: time + i * 0.1')}
${SOUND.replace('scene.create', 'comp.add')}`;
}
