# Scripting

Everything in NEXUS MOTION can be made with code, and everything that code makes can be edited by hand afterwards. This guide covers the kinds of code there are:

| Kind | What it does | Where it is |
| --- | --- | --- |
| Scene script | Builds the layers of a composition. Runs again whenever it changes. | Project panel ▸ Scripts, Code panel |
| Module | Functions that other scripts import. | Project panel ▸ Scripts |
| Macro | Changes the open project once, like a tool. | Project panel ▸ Scripts |
| Plugin | Adds effects, layers, tools and more to the app. | [Plugin SDK](PLUGIN_SDK.md) |
| Expression | Calculates one property, on every frame. | The ƒ button of a property, [Expressions](EXPRESSIONS.md) |
| Composition as code | A composition written out as code, and read back. | Composition ▸ Edit Composition as Code |

Scripts are JavaScript or TypeScript. The editor completes names (Ctrl+Space), explains them when you point at them and marks mistakes while you type.

## A first scene

Create a script with **+** in the Code panel, type, and watch the viewer. While **Live** is on, the script runs after every change; otherwise use **Run** or Ctrl/Cmd+Enter.

```js scene
const circle = scene.create("circle", {
  x: 200,
  y: 300,
  radius: 80,
  color: "#00FFFF",
});

animate(circle, {
  x: 900,
  rotation: 360,
  scale: 1.5,
  duration: 3,
  easing: "easeInOut",
});
```

The circle is now an ordinary layer with ordinary keyframes. You can drag it in the viewer, move its keyframes in the timeline or add an effect. The script does not undo that when it runs again; see [Code and hand edits](#code-and-hand-edits).

## Coordinates and time

- Positions are pixels from the top left corner of the composition; y points down.
- `scene.width`, `scene.height` and `scene.center` make a scene fit any format.
- `rotation` is in degrees, clockwise. `scale` and `opacity` are factors: 1 is 100 %.
- Times are seconds from the start of the composition.
- Later layers are drawn on top of earlier ones.

A scene may set up its composition:

```js scene
scene.setSize(1080, 1920);
scene.setFps(30);
scene.setDuration(5);
scene.background("#101418");
scene.marker(2, "Second part");

const { width, height, center } = scene;
scene.create("text", { text: "Portrait", x: center[0], y: height * 0.4, fontSize: width * 0.15, color: "#FFFFFF" });
```

## Layers

`scene.create(type, properties)` makes a layer and returns a handle to it.

| Types | |
| --- | --- |
| `circle` `rect` `ellipse` `square` `polygon` `star` `line` `path` | Shapes |
| `text` `solid` `image` `video` `audio` | Content |
| `scene3d` `particles` `shader` | Things that are calculated |
| `null` `group` `adjustment` `precomp` `camera` | Structure |

Every property is listed in the [Reference](REFERENCE.md). A `precomp` shows another composition and is transparent where only the background color of that one is; put a solid at the bottom of it if the color should come along. These work with every type:

| Property | |
| --- | --- |
| `name` | What the layer is called. It is also how it is recognized when the script runs again. |
| `x` `y` `scale` `rotation` `opacity` `anchor` | Where and how it is shown |
| `orient` | Turn the way it moves. `rotation` is added to that. |
| `start` `end` `duration` | When it is shown. Without them: from the beginning to the end. |
| `startTime` `speed` | When its own time begins, and how fast it runs. (`speed` of a particle layer is the speed of the particles.) |
| `parent` | Follow another layer. `x` and `y` then count from the middle of that layer. |
| `group` | Be a member of a group. `x` and `y` stay composition coordinates. |
| `blendMode` `motionBlur` `matte` `visible` | How it is mixed with the layers below, and whether it is shown |
| `muted` | No sound from this layer, or from anything in it if it is a composition or a group |
| `label` `shy` `collapsed` `notes` | Its color and place in the timeline, and a note |

```js scene
scene.background("#0B0D12");

// shapes: fill, stroke, dashes, corners
scene.create("rect", { x: 300, y: 300, width: 320, height: 200, radius: 24, color: "#7C5CFF" });
scene.create("star", { x: 700, y: 300, points: 5, radius: 120, fill: false, stroke: { color: "#FFB020", width: 8 } });
scene.create("line", { points: [[-200, 0], [0, -80], [200, 0]], closed: false, x: 1100, y: 300, fill: false, stroke: { color: "#00E5FF", width: 6, dash: 24, gap: 12 } });
scene.create("path", { d: "M0 0 L120 0 L60 100 Z", x: 1450, y: 300, color: "#FF4F6A" });

// two to five colors, linear or radial
scene.create("circle", { x: 300, y: 750, radius: 140, gradient: ["#FF7A18", "#AF002D", "#319197"] });
scene.create("rect", { x: 700, y: 750, width: 300, height: 260, gradient: { type: "radial", from: "#FFFFFF", to: "#2B2F77" } });

// text
scene.create("text", { x: 1300, y: 750, text: "Two\nlines", fontSize: 120, font: "Space Grotesk", fontWeight: 700, color: "#FFFFFF", align: "left" });
```

Pictures, videos, sounds, fonts and compositions are used by the name they have in the Project panel: `scene.create("image", { asset: "logo.png" })`, `scene.create("precomp", { composition: "Intro" })`. `scene.assets()` lists the files.

`layer.bounds()` is the room that a layer takes in the picture: its middle `x` and `y`, `width`, `height`, `left`, `top`, `right` and `bottom`. Texts are measured with their fonts, so what is built around them fits:

```js scene
const title = scene.create("text", { x: 960, y: 540, text: "Made to measure", fontSize: 120, color: "#FFFFFF" });
const { x, y, width, height } = title.bounds();
scene.create("rect", { name: "Frame", x, y, width: width + 120, height: height + 90, radius: 24, fill: false, stroke: { color: "#00E5FF", width: 6 } });
```

## Animation

`animate(layers, options)` moves properties from where they are to new values.

```js scene
const dots = range(8).map((i) => scene.create("circle", { name: `Dot ${i}`, x: 300 + i * 180, y: 540, radius: 50, color: hsl(180 + i * 15, 90, 60) }));

animate(dots, {
  from: { y: 900, opacity: 0 }, // where they come from
  y: 540,
  opacity: 1,
  duration: 0.8,
  delay: 0.5, // when it starts
  stagger: 0.08, // each a little after the one before
  easing: "easeOutBack",
});

animate(dots, { scale: 1.4, duration: 0.5, delay: 2, stagger: 0.05, repeat: 3, yoyo: true });
```

- `delay` is a time in the composition, not a pause after the last animation. `animate()` returns `{ start, end }`, so one animation can start where another ends: `animate(b, { delay: first.end, … })`.
- `repeat` is the number of extra rounds; `yoyo` lets every other one run backwards.
- `easing` is a name (`"easeOutCubic"`, `"easeInOutBack"`, …), `"cubic-bezier(0.2, 0, 0, 1)"`, `"steps(6)"`, `"spring(170, 18)"`, four numbers, or a function.

Exact keyframes are written with `keys()`: a time, a value, and the easing towards the next one.

```js scene
const box = scene.create("rect", { x: 400, y: 540, width: 200, height: 200, color: "#00E5FF" });
box.keys("x", [[0, 400, "easeInOutCubic"], [1.5, 1500, "easeOutBounce"], [3, 960]]);
box.keys("rotation", [[0, 0], [3, 540, "easeOutQuart"]]);

// texts, switches and choices change in steps
const count = scene.create("text", { text: "3", x: 960, y: 200, fontSize: 200 });
count.keys("text", [[0, "3"], [1, "2"], [2, "1"], [3, "Go!"]]);
box.keys("color", [[0, "#00E5FF"], [3, "#FF4FD8"]]);
```

A `timeline()` puts animations one after another. `to()` waits until it is finished, `with()` runs along:

```js scene
const a = scene.create("circle", { x: 300, y: 400, radius: 60, color: "#FFB020" });
const b = scene.create("circle", { x: 300, y: 680, radius: 60, color: "#7C5CFF" });

timeline(0.5)
  .to(a, { x: 1600, duration: 1, easing: "easeInOutCubic" })
  .with(b, { opacity: 0.3, duration: 0.5 })
  .to(b, { x: 1600, opacity: 1, duration: 1, easing: "easeInOutCubic" })
  .wait(0.5)
  .to([a, b], { y: 540, duration: 0.6, easing: "easeInBack" });
```

Motion that has a formula rather than keyframes is an [expression](EXPRESSIONS.md):

```js scene
const moon = scene.create("circle", { radius: 40, color: "#FFFFFF" });
moon.expression("position", "[thisComp.width / 2 + Math.cos(time * 2) * 300, thisComp.height / 2 + Math.sin(time * 2) * 300]");
moon.expression("opacity", "0.6 + 0.4 * Math.sin(time * 6)");
```

### Along a path

`along` moves a layer over a path. The keyframes that it makes are bent like the path, so it can still be pulled into another shape in the viewer.

```js scene
// a smooth curve through four points of the composition, and a line that shows it
const road = curve([[200, 800], [700, 300], [1200, 850], [1750, 350]]);
scene.create("path", { path: road, x: 0, y: 0, fill: false, stroke: { color: "#3A4363", width: 6, dash: 20, gap: 16 } });

// orient turns the arrow the way it goes
const arrow = scene.create("polygon", { points: 3, radius: 50, rotation: 90, color: "#00E5FF" });
animate(arrow, { along: road, orient: true, duration: 3, easing: "easeInOutCubic" });

// round and round the outline of a shape, one after the other
const track = scene.create("rect", { x: 960, y: 540, width: 1500, height: 800, radius: 200, fill: false, stroke: { color: "#222A44", width: 4 } });
const beads = range(6).map((i) => scene.create("circle", { name: `Bead ${i}`, radius: 16, color: "#FFB020" }));
animate(beads, { along: track, duration: 6, stagger: 0.2, repeat: 2, easing: "linear" });
```

- **A path** is what `curve(points)` or `path(points)` gives, a list of points, the data of an SVG path (`"M0 0 C …"`), or a shape: its outline is taken as it is at the start of the animation.
- **A part of it**, or more than one round: `along: { path: road, from: 0.25, to: 0.75 }`. From 1 to 0 is backwards, from 0 to 2 is twice around a closed path.
- **From where it is**: `along: { path: road, relative: true }` moves the path to the layer instead of the layer to the path.
- **The pace** is even with `"linear"`, whatever the path looks like. Other easings speed up and slow down along the whole of it.

`pointOn(path, fraction)` finds a place on a path or on the outline of a shape. Its result fits into `create()`:

```js scene
const ring = scene.create("ellipse", { x: 960, y: 540, width: 1100, height: 600, fill: false, stroke: { color: "#3A4363", width: 3 } });
range(24).forEach((i) => scene.create("rect", { name: `Tick ${i}`, ...pointOn(ring, i / 24), width: 34, height: 6, color: "#7C5CFF" }));
```

### Falling, bouncing, piling up

`physics()` is a small world with gravity. What you add to it falls, bounces, rolls and pushes other layers. `run()` calculates the movement and gives it to the layers as keyframes, so it plays as fast as any other animation and can be edited by hand.

```js scene
scene.background("#F6EFE3");
const ink = "#23202B";
const ramp = scene.create("path", { x: 0, y: 0, path: curve([[60, 200], [700, 520], [1300, 600]]), fill: false, stroke: { color: ink, width: 16 } });
const sign = scene.create("text", { x: 1500, y: 960, text: "OPEN", font: "Archivo Black", fontSize: 160, color: ink });
const balls = range(20).map((i) => scene.create("circle", { name: `Ball ${i}`, x: 200, y: 60, radius: 32, gradient: ["#FF5A4E", "#FFD8CF"] }));

physics({ bounce: 0.5, sides: true })
  .add([ramp, sign], { fixed: true }) // nothing moves these, but others land on them
  .add(balls, (ball, i) => ({ release: i * 0.2 })) // one after the other
  .run();
```

- **Shapes count as they look.** Things roll on lines, lie in bowls and stay inside of rings. Texts and pictures are boxes, texts as large as their letters. `shape: "circle"` or `"box"` and `size` replace that.
- **Layers keep their own movement.** A fixed layer with keyframes pushes others out of its way. A layer that is let go later follows its keyframes until then, and goes on with the speed that it has.
- **A group** falls as one piece, with everything in it.

| `physics({ … })` | |
|---|---|
| `gravity` | Pixels per second², 2000 unless you say otherwise. `[x, y]` pulls in another direction, 0 is space |
| `bounce`, `friction` | From 0 to 1, 0.4 each. `add()` takes them as well, for single layers |
| `drag` | The part of the speed that air takes away in a second |
| `floor`, `sides`, `ceiling` | The edges of the picture that stop things. Only the floor does so by itself. Numbers put them elsewhere: `floor: 900`, `sides: [200, 1700]` |
| `force` | A function that gets `{ layer, index, time, x, y, vx, vy, rotation, spin }` and returns another pull as `[x, y]`: wind, a magnet, a planet |

| `add(layers, { … })` | |
|---|---|
| `fixed` | Nothing can move it |
| `velocity`, `spin` | How it is thrown: pixels per second as `[x, y]`, degrees per second |
| `release` | When it is let go, as a time of the composition. Until then it stays in its place, and others can land on it |
| `mass` | Compared with other things of its size |

`link()` holds two layers together, or a layer and a place. Without options that is a stiff rod. `length: 0` makes a hinge, `slack: true` a string and `spring: 2` a spring that swings twice a second. `from` and `to` say where it holds each of them, from their centers.

```js scene
scene.background("#0B0D12");
const beam = scene.create("rect", { x: 960, y: 620, width: 700, height: 24, radius: 12, color: "#FFFFFF" });
const weight = scene.create("rect", { x: 1220, y: 100, width: 120, height: 120, color: "#FFB020" });
const chain = range(8).map((i) => scene.create("circle", { name: `Bead ${i}`, x: 400 + i * 50, y: 200, radius: 16, color: "#00E5FF" }));

const world = physics({ bounce: 0.3 }).add([beam, weight]).add(chain).link(beam, [960, 620], { length: 0 });
chain.forEach((bead, i) => world.link(bead, i ? chain[i - 1] : [350, 200], { slack: true }));
const hits = world.run({ duration: 4 });

// a ring where something hits hard
for (const { time, x, y } of hits.filter((h) => h.speed > 500)) {
  const ring = scene.create("circle", { name: "Ring", x, y, radius: 70, fill: false, stroke: { color: "#FFFFFF", width: 4 }, start: time, end: time + 0.4 });
  animate(ring, { from: { scale: 0.2 }, scale: 1, opacity: 0, delay: time, duration: 0.4 });
}
```

`run()` returns the collisions: `time`, `x`, `y`, `speed`, `layer` and `other`, which is `null` for the edges. They are good for sounds, dust and flashes. It also takes a `delay` and a `duration`; without them the world runs from the beginning to the end of the composition.

Without any code, **Plugins ▸ Motion Tools ▸ Fall and Collide** does this to the selected layers. The template *Marble run* is a longer example.

### Slower, faster, backwards

Videos, sounds, compositions, particles, shaders and 3D scenes run by themselves. `timeRemap` is the second of their content that is shown, and it can be animated like any other property. The sound goes along with the picture.

```js scene
const clip = scene.create("video", { asset: "jump.mp4" });

// as usual for 2 seconds, then at a quarter of the speed, then on at the usual one
animate(clip, { timeRemap: 2.5, delay: 2, duration: 2, easing: "linear" });
animate(clip, { timeRemap: 6, delay: 4, duration: 3.5, easing: "linear" });

// the same clip backwards, and a picture of it that stands still
animate(scene.create("video", { name: "Back", asset: "jump.mp4" }), { from: { timeRemap: 6 }, timeRemap: 0, duration: 6, easing: "linear" });
scene.create("video", { name: "Still", asset: "jump.mp4", timeRemap: 1.2 });

// sparks that come and go: value is the usual time in an expression
const sparks = scene.create("particles");
sparks.expression("timeRemap", "2 + 2 * Math.sin(value)");
```

- **Before the first animation** it runs as usual, **after the last one** it stands still.
- **`null`** gives a layer its usual time back: `clip.set({ timeRemap: null })`.
- **`layer.reverse()`** turns around everything that a layer has so far: its keyframes and what it shows. It works for every layer, and a group takes its members along.
- To run a whole layer faster or slower, give it a `speed`.

### Text, one letter at a time

```js scene
const title = scene.create("text", { x: scene.center[0], y: scene.center[1], text: "Letter by letter", fontSize: 140, color: "#FFFFFF", revealMode: "characters", revealStyle: "rise", revealClip: true });
animate(title, { from: { reveal: 0 }, reveal: 1, duration: 1.6, easing: "linear" });
```

`reveal` runs from 0 to 1, and every letter eases by itself, so linear easing is right for it. `revealMode` takes characters, words or lines, and `revealStyle` one of type, fade, rise, drop, slide, zoom, pop and spin. The other `reveal…` properties set the order and how much the letters overlap in time.

## Groups, parents, masks and mattes

A group has one transform, opacity, blend mode, mask and set of effects for everything in it. It turns and scales around the middle of its members.

```js scene
const card = scene.create("rect", { x: 960, y: 540, width: 700, height: 400, radius: 32, color: "#1B2030" });
const label = scene.create("text", { x: 960, y: 540, text: "One unit", fontSize: 90, color: "#FFFFFF" });
const unit = scene.group("Card", [card, label]);
animate(unit, { from: { scale: 0.6, opacity: 0, rotation: -8 }, scale: 1, opacity: 1, rotation: 0, duration: 1, easing: "easeOutBack" });

// a layer that follows another one: 260 pixels to the right of its middle
const sun = scene.create("circle", { x: 300, y: 250, radius: 90, color: "#FFB020" });
scene.create("circle", { parent: sun, x: 260, y: 0, radius: 24, color: "#8AB4FF" });
sun.expression("rotation", "time * 90");
```

`layer.mask({ … })` shows a part of a layer, `layer.matte(other)` shows it where another layer is:

```js scene
const words = scene.create("text", { x: 960, y: 540, text: "MATTE", fontSize: 420, fontWeight: 900, color: "#FFFFFF" });
const colors = scene.create("rect", { x: 960, y: 540, width: 1920, height: 700, gradient: ["#00E5FF", "#7C5CFF", "#FF4FD8"] });
colors.matte(words);
animate(colors, { gradientOffset: 2, duration: 4, easing: "linear" });

const window = scene.create("solid", { color: "#FFB020", width: 1920, height: 1080 });
window.mask({ circle: 120, x: 700, y: -380, feather: 12 });
```

## Effects

```js scene
const title = scene.create("text", { x: 960, y: 540, text: "GLOW", fontSize: 300, fontWeight: 800, color: "#00E5FF" });
const glow = title.effect("glow", { outerStrength: 0, distance: 30 });
animate(glow, { outerStrength: 4, duration: 1, delay: 0.5, repeat: 2, yoyo: true });
title.effect("chromaticAberration", { amount: 6 });
```

Effects run from top to bottom. All of them, with their parameters, are in the [Reference](REFERENCE.md). A shader of your own is `layer.effect("customShader", { code })`, and a whole picture from a shader is `scene.create("shader", { code })`:

```js scene
scene.create("shader", {
  width: scene.width,
  height: scene.height,
  code: `
uniform vec3 uColor; // @param label="Color" type=color default=#00E5FF
uniform float uDensity; // @param label="Density" min=2 max=60 default=18
void mainImage(out vec4 color, in vec2 pixel) {
  vec2 p = (pixel - 0.5 * iResolution.xy) / iResolution.y;
  float rings = sin(length(p) * uDensity - iTime * 3.0);
  color = vec4(uColor * smoothstep(0.0, 0.6, rings), 1.0);
}`,
  uDensity: 30,
});
```

Uniforms with an `@param` comment become properties that can be edited and animated. The [Plugin SDK](PLUGIN_SDK.md#effects) explains the comment.

A shader can read pictures: images, videos and compositions of the project. Declare them as `sampler2D`. The channels of code from [Shadertoy](https://www.shadertoy.com) work without that: `iChannel0: "jump.mp4"`. In an effect, channel 0 is the layer.

```js scene
scene.create("shader", {
  width: scene.width,
  height: scene.height,
  code: `
uniform sampler2D uClip; // @param label="Clip"
uniform float uTiles; // @param label="Tiles" min=1 max=20 default=4
vec4 effect(vec2 uv) {
  vec4 color = nxTile(uClip, uv * uTiles);
  float n = floor(uv.x * uTiles) + floor(uv.y * uTiles);
  return vec4(color.rgb * (0.7 + 0.3 * sin(uTime * 2.0 + n)), color.a);
}`,
  uClip: "jump.mp4",
});
```

## 3D

A `scene3d` layer has a scene of its own, with objects, lights and a camera. Its units are not pixels: with the default camera the picture is about 6 units high.

```js scene
const space = scene.create("scene3d", { width: scene.width, height: scene.height });
const knot = space.object("torusKnot", { radius: 0.9, color: "#7C5CFF", metalness: 0.6, roughness: 0.25 });
space.object("pointLight", { position: [3, 2, 3], color: "#00E5FF", intensity: 40 });
animate(knot, { rotation: [180, 360, 0], duration: scene.duration, easing: "linear" });
```

`map` covers an object with an image, a video or a composition of the project. The object is white then unless you give it a color, which tints the picture, and a plane takes the proportions of the picture. Videos and compositions are heard as well; `muted: true` on the layer turns that off. A screen that shows its picture in the exact colors has the material `basic`, on a layer without tone mapping:

```js scene
const room = scene.create("scene3d", { width: scene.width, height: scene.height, toneMapping: "none" });
const screen = room.object("plane", { map: "jump.mp4", material: "basic", rotation: [0, -40, 0] });
animate(screen, { rotation: [0, 40, 0], duration: scene.duration, easing: "easeInOut" });
```

GLTF models are objects too: import a `.glb` file and use `space.object("model", { asset: "robot.glb" })`.

## Sound

The studio listens to every imported file with sound, in the background, and finds its tempo, its beats, and how loud it is at any moment. `audio()` hands this to a script:

```js scene
const music = scene.create("audio", { asset: "song.mp3" });
const { tempo, beats } = audio(music);
console.log(`${beats.length} beats at ${tempo} bpm`);

// one dot after the other, each on its beat
const colors = ["#00E5FF", "#7C5CFF", "#FF4FD8", "#FFB020"];
beats.forEach((time, i) => {
  const dot = scene.create("circle", { name: `Dot ${i + 1}`, x: 330 + (i % 8) * 180, y: 400, radius: 60, color: colors[i % 4], start: time });
  animate(dot, { from: { scale: 0 }, scale: 1, delay: time, duration: 0.3, easing: "easeOutBack" });
});

// a line as wide as the bass is loud
const line = scene.create("rect", { name: "Bass", x: 960, y: 700, width: 1500, height: 24, radius: 12, color: "#FFFFFF" });
line.expression("scale", '[audio().level("bass", time, 0.3), 1]');
```

`audio()` takes a layer, or the name of a layer or of a file; without a name it is the first layer with sound. Its times are those of the composition: when the layer is moved, trimmed, stretched, looped or runs backwards, the beats go with it. They count from the beginning of the file only if no layer plays it.

| `audio(…)` | |
|---|---|
| `tempo` | Beats per minute, or 0 if there is no steady beat, as in speech |
| `beats` | The time of every beat |
| `hits` | The times when something starts to sound: a drum, a note, a word |
| `level(part, time, fall)` | How loud it is, from 0 to 1. `part` is `"all"`, `"bass"`, `"mid"`, `"treble"`, or a number from 0 for the lowest tones to 1 for the highest. `fall` is the time in seconds that loud moments take to die away |
| `pulse(fade, time)` | 1 on every beat, going down to 0 within `fade` seconds |
| `beat(time)` | Which beat it is, with a fraction: 2.5 is half way from the second to the third |
| `name`, `duration` | Name and length of the file |

In [expressions](EXPRESSIONS.md) the time can be left out: `audio().pulse(0.3)`. The volume of the layer makes no difference.

The timeline marks the beats on the layer, and the playhead, layers and keyframes snap to them. Without any code, the plugin **Music** (in **Window ▸ Plugins**) lets layers follow a sound, cuts pictures to the beat, sets markers, and draws the sound as bars.

## Values outside the code

`controls()` puts values into the Properties panel, where they can be changed without touching the code. The type follows from the value: a slider for a number, a color field, a switch.

```js scene
const { text, count, color, soft } = controls({
  text: "Hello",
  count: { value: 12, min: 3, max: 60, label: "Dots" },
  color: "#00E5FF",
  soft: { value: true, label: "Soft edges" },
});

range(count).forEach((i) => {
  const angle = (i / count) * TAU;
  const dot = scene.create("circle", { name: `Dot ${i}`, x: 960 + Math.cos(angle) * 380, y: 540 + Math.sin(angle) * 380, radius: 24, color });
  if (soft) dot.effect("blur", { amount: 6 });
});
scene.create("text", { x: 960, y: 540, text, fontSize: 160, color: "#FFFFFF" });
```

A setting can have `value`, `min`, `max`, `step`, `unit`, `label`, `description`, `group`, `options` (a menu) and `type`: number, angle, percent, boolean, color, string, text, vec2, vec3, choice, font or asset. An asset is a file; `kinds: ["image", "composition"]` says what can be chosen: image, video, audio, model or composition.

**The last change wins.** A value that was set in the panel stays when the code changes, unless you change this very value in the code: then the code counts again.

## Chance

`random()`, `randomInt()`, `pick()`, `noise()` and `Math.random()` give the same numbers on every run, so a scene looks the same tomorrow and in a render. `seed("another")` gives another series.

## Modules

Functions that several scripts need go into a script of the kind *module*. This one is called `Shapes`:

```js module Shapes
export function ring(count, radius, make) {
  return range(count).map((i) => {
    const angle = (i / count) * TAU;
    return make(scene.center[0] + Math.cos(angle) * radius, scene.center[1] + Math.sin(angle) * radius, i);
  });
}
```

Every other script can import it by its name:

```js scene
import { ring } from "Shapes";

ring(16, 320, (x, y, i) => scene.create("circle", { name: `Bead ${i}`, x, y, radius: 18, color: hsl(i * 22, 90, 65) }));
```

Plugins are imported with `import { … } from "plugin:<id>"`. Nothing else can be: scripts have no access to the network or to npm.

## Code and hand edits

When a scene script runs, its result is merged into the composition:

1. Every layer has a **key**: its `key`, or else its name. Layers with the same name are counted. When the script runs again, layers are matched by their key.
2. A property that you changed by hand keeps your value; everything else follows the script. The Properties panel shows the names of such properties in pink, and **Reset edits** gives them back to the script.
3. The same goes for the timing of a layer, its place in the stack, its parent, group and matte, and for the lists of effects, masks and 3D objects: once you add or remove one, that list is yours.
4. A layer that the script no longer makes is removed. Layers that do not come from this script are never touched and stay where you put them, also between those of the script.
5. A layer that you **delete** stays deleted, and one that you **detach** is yours: the script makes neither of them again. The status line of the Code panel says how many are left out. Click there to bring them back.
6. Layers that you **pre-compose** still belong to the script. It goes on with them in their new composition.

Give layers a `key` if their names change between runs, for instance because a name contains the text of a control.

You can try things out in the code, and with the controls, without losing what you did by hand. As long as you do nothing else in between, every run starts from how the composition was before. A layer that is missing for a moment, while you replace one number by another, comes back with all your changes.

A run is one step to undo. When a script fails, the last working result stays in place, and the status line shows the mistake; click it to go to the line.

## Macros

A macro edits the project that is open: it can rename, distribute, animate or clean up layers. The whole run is one step to undo, and when it fails nothing has changed. It sees `project`, `comp`, `selection` (the selected layers) and `time` (the playhead).

```js macro
// Spread the selected layers over the width of the composition, each half a second later.
const gap = comp.width / (selection.length + 1);
selection.forEach((layer, i) => {
  layer.set("x", gap * (i + 1));
  layer.startTime = i * 0.5;
  layer.name = `${i + 1} ${layer.name}`;
});
console.log(`${selection.length} layers spread`);
```

```js macro
// Fade every text layer in, and give it a shadow.
for (const layer of comp.layers) {
  if (layer.type !== "text") continue;
  layer.keys("opacity", [[layer.inPoint, 0, "easeOutCubic"], [layer.inPoint + 0.5, 1]]);
  if (!layer.effects.some((e) => e.type === "dropShadow")) layer.effect("dropShadow", { offset: [0, 12], blur: 8 });
}
```

Layers of a macro can do what layers of a scene can, and more: `sample()` reads what is on screen at any time, `members`, `joinGroup()` and `ungroup()` work with groups, `duplicate()`, `remove()` and `moveTo()` with the stack.

## Composition as code

**Composition ▸ Edit Composition as Code** writes out the open composition: every layer, keyframe, effect and mask. The code follows your edits until you change it; **Apply** builds the composition from it again.

```js composition
composition({
  name: "Written down",
  width: 1280,
  height: 720,
  fps: 30,
  duration: 4,
  background: "#0B0D12",
  layers: [
    layer("text", {
      name: "Title",
      transform: {
        position: keys([0, [640, 420], "easeOutCubic"], [1, [640, 360]]),
        opacity: keys([0, 0], [0.6, 1]),
      },
      props: { text: "Declarative", fontSize: 110, color: "#FFFFFF" },
      effects: [effect("glow", { outerStrength: 2 })],
    }),
    layer("shape", {
      name: "Disc",
      transform: { position: [640, 360], rotation: expr("time * 45") },
      props: { shape: "ellipse", size: [420, 420], fill: "#1B2A6B" },
    }),
  ],
});
```

The first layer in the list is the topmost one. This form is handy for search and replace, for looking at differences, and for copying parts between projects.

## Limits

Scripts run in a sandbox: a separate worker without the page, files, keys or the network. See [Security](SECURITY.md).

- A run may take 10 seconds. After that it is stopped, whatever it is doing. `physics()` may use 8 of them, which is enough for about 200 layers that pile up.
- A scene may have 2,000 layers and 200,000 keyframes, and 100 controls.
- `console.log()` writes to the Console panel. A click on a line there leads to the place in the code.
- A name that a layer, effect or object does not have costs only that one property: the scene is still made. The word is underlined, the Console names the one that was probably meant, and the status line counts the warnings.
- A script describes a scene; it is not running while the scene plays. Use keyframes and expressions for everything that changes over time.
