# Plugin SDK

A plugin is one JavaScript or TypeScript file. It can add:

| Part | What it adds | Where it shows up |
|---|---|---|
| `generators` | Things made of layers, such as a dial, a chart or a burst | Layer ▸ New, `scene.create("<id>/<name>")` |
| `effects` | GLSL effects with parameters that can be animated | Effects & Presets |
| `commands` | Tools that change the project, read a file or write files | Plugins menu |
| `presets` | Animations for the selected layers | Effects & Presets |
| `easings` | Curves | Easing menus, `easing: "<id>/<name>"` |
| `expressions` | Functions for expressions | Every expression |

Plugin code runs in the same sandbox as scripts: no network, no page, no files except the one that a person picks for it. See [Security](SECURITY.md).

The seven plugins in [`plugins/`](../plugins) are written with nothing but what this page describes. They are good to copy from.

## A first plugin

Choose **New plugin** in the Plugins panel. The project gets a script of the kind "plugin" with a working example in it. While you edit it, the plugin is active in this project: its effects, layers and tools change as soon as the code works again.

```js plugin
export default definePlugin({
  id: "docs.first",
  name: "First Plugin",
  version: "1.0.0",
  author: "You",
  description: "A ring of dots, and a tool that lines layers up.",

  generators: {
    ring: {
      name: "Ring of Dots",
      params: {
        count: { value: 12, min: 3, max: 60, step: 1 },
        size: { value: 260, min: 20, max: 1000, unit: "px" },
        color: "#00E5FF",
      },
      create(scene, { count, size, color }) {
        for (const i of range(count)) {
          const angle = (i / count) * TAU;
          const dot = scene.create("circle", { x: Math.cos(angle) * size, y: Math.sin(angle) * size, radius: 14, color });
          animate(dot, { from: { scale: 0 }, scale: 1, delay: i * 0.05, duration: 0.5, easing: "easeOutBack" });
        }
      },
    },
  },

  commands: {
    lineUp: {
      name: "Line Up",
      description: "Put the selected layers at the same height.",
      needs: "selection",
      run({ selection }) {
        for (const layer of selection) layer.y = selection[0].y;
        return `${selection.length} layers lined up`;
      },
    },
  },
});
```

Only `id` is required. It is made of lower-case letters and digits, separated by dots or hyphens, such as `studio.light-leaks`. Scripts and projects refer to everything that the plugin adds as `<id>/<name>`, so do not change ids and names once other people use them.

## Parameters

Generators, commands and presets have `params`. They are written like the [controls of a script](SCRIPTING.md#values-outside-the-code): a plain value, or an object with more about it.

```js plugin
export default definePlugin({
  id: "docs.params",
  name: "Parameters",
  commands: {
    everyKind: {
      name: "Every Kind of Parameter",
      needs: "composition",
      params: {
        count: 5, // a number
        title: "Hello", // a text
        tint: "#FF2E88", // a color
        soft: true, // a switch
        spot: [960, 540], // a point
        speed: { value: 1, min: 0, max: 4, step: 0.1, unit: "×", label: "Speed" },
        look: { options: { calm: "Calm", wild: "Wild and loud" }, label: "Look" },
        turn: { type: "angle", value: 45 },
        amount: { type: "percent", value: 0.5 },
        font: { type: "font", value: "Inter" },
        picture: { type: "asset", kinds: ["image"], group: "Files", description: "Shown behind the title." },
      },
      run({ comp, params }) {
        comp.add("text", { text: params.title, x: params.spot[0], y: params.spot[1], color: params.tint, font: params.font });
      },
    },
  },
});
```

Values are checked and converted before your code sees them: a number is a number between `min` and `max`, a choice is one of its options.

## Generators

`create(scene, params)` makes layers around the point 0, 0. They become the members of a group, which is used like any layer: it has a position, a scale, a start and an end, and it can be animated.

```js scene
const ring = scene.create("docs.first/ring", { x: 960, y: 540, count: 24, color: "#FFD166", start: 0.5 });
animate(ring, { rotation: 90, duration: scene.duration, easing: "linear" });
```

- `scene` has what [scene scripts](SCRIPTING.md) have, except for what concerns the whole composition: `background`, `setSize`, `setFps`, `setDuration`, `transparent`, `marker` and `camera`.
- Time 0 is where the group starts. `scene.duration` is the length of the group.
- `random()` and `noise()` give the same values on every run, and different ones for every layer that is made.
- Parameters cannot have the name of something that every layer has, such as `x`, `scale`, `opacity`, `duration` or `speed`.
- Generators can use generators of the same plugin and of others.

When someone adds the layer from the menu, the app writes a small scene script for it. Its parameters are then in the Properties panel, and the layers can be edited like any others.

## Effects

An effect is a GLSL function that gives the color for a point of the layer. The uniforms that are marked with `@param` become its parameters.

```js plugin
export default definePlugin({
  id: "docs.effects",
  name: "Example Effects",
  effects: {
    scanlines: {
      name: "Scan Lines",
      category: "Stylize",
      description: "Dark lines that wander down.",
      keywords: ["crt", "tv", "retro"],
      glsl: `
uniform float uSize;   // @param label="Size" min=2 max=100 default=8 unit=px
uniform float uAmount; // @param label="Amount" min=0 max=1 default=0.5
uniform float uSpeed;  // @param label="Speed" default=20
uniform vec3 uTint;    // @param label="Tint" type=color default=#9BFFD0
uniform int uShape;    // @param label="Shape" options="Hard,Soft" default=Soft

vec4 effect(vec2 uv) {
  float y = fract((uv.y * uResolution.y - uTime * uSpeed) / uSize);
  float line = uShape == 0 ? step(0.5, y) : 0.5 - 0.5 * cos(y * 6.2832);
  vec4 c = sampleTexture(uv);
  return vec4(c.rgb * mix(vec3(1.0), uTint, uAmount) * (1.0 - uAmount * line), c.a);
}`,
    },

    halo: {
      name: "Halo",
      category: "Light & Glow",
      padding: "uRadius",
      passes: [
        `
uniform float uRadius; // @param label="Radius" min=0 max=200 default=40 unit=px
vec4 effect(vec2 uv) {
  vec4 sum = vec4(0.0);
  for (int i = -12; i <= 12; i++) sum += sampleTexture(uv + nxPx(vec2(float(i) / 12.0 * uRadius, 0.0)));
  return sum / 25.0;
}`,
        `
uniform float uRadius; // @param label="Radius" min=0 max=200 default=40 unit=px
uniform float uGain;   // @param label="Gain" min=0 max=4 default=1.5
vec4 effect(vec2 uv) {
  vec4 sum = vec4(0.0);
  for (int i = -12; i <= 12; i++) sum += sampleTexture(uv + nxPx(vec2(0.0, float(i) / 12.0 * uRadius)));
  return min(sum / 25.0 * uGain, vec4(1.0));
}`,
      ],
    },
  },
});
```

| In the shader | Meaning |
|---|---|
| `vec4 effect(vec2 uv)` | Called for every pixel. `uv` runs from 0, 0 (top left) to 1, 1 across the layer, and turns and scales with it. |
| `sampleTexture(uv)` | The picture so far. Colors are premultiplied: a half transparent white is 0.5, 0.5, 0.5, 0.5. Outside of the layer it is empty. |
| `uniform sampler2D uPicture; // @param` | A picture that is chosen in the Properties panel: an image, a video or a composition of the project. `texture(uPicture, uv)` reads it, premultiplied and from the top left as well. It is empty until something is chosen. |
| `nxTile(uPicture, uv)` | The same, but it repeats beyond its edges. |
| `nxCover(uPicture, uv)` | Where to read a picture so that it fills the layer without being stretched: `texture(uPicture, nxCover(uPicture, uv))`. |
| `uResolution` | Size of the layer in its own pixels. |
| `nxPx(vec2 px)` | A distance in those pixels as a step in `uv`. |
| `uTime` | Time of the composition in seconds. |
| `uPixelScale` | Pixels on screen for one pixel of the composition. It is less than 1 in a reduced preview. |
| `nxUnpremul(c)`, `nxLuma(rgb)` | The color without its alpha, and its brightness. |
| `nxHash12(p)`, `nxValueNoise(p)`, `nxSimplex(p3)`, `nxFbm(p3, octaves)` | Noise that looks the same on every run. |

After `// @param` come: `label`, `group`, `default`, `min`, `max`, `step`, `unit`, `type=color` (for `vec3` and `vec4`), `type=angle`, and `options="A,B,C"` for an `int`, which gets the number of the option.

- `passes` is a list of shaders, each of which works on the result of the one before. A uniform that several passes declare is one parameter.
- `padding` is the room that the effect needs around the layer, in pixels: a number, or the name of the parameter that gives it. What is drawn beyond that is cut off.
- A shader with a mistake does not break the picture. The layer is shown without the effect, and the code editor marks the line.

## Commands

A command gets everything that [macros](SCRIPTING.md#macros) have, as one object: `project`, `comp`, `selection`, `time` and its `params`. `animate()`, `timeline()`, [`physics()`](SCRIPTING.md#falling-bouncing-piling-up) and [`audio()`](SCRIPTING.md#sound) are there as well. All of its changes are one step to undo; if it fails, nothing has changed. A text that `run` returns is shown to the user.

`needs` says what has to be there: a `"selection"`, or an open `"composition"`. With `file`, the app asks for a file with one of the given extensions first. `save(name, data)` makes files, and the person decides where they go.

```js plugin
export default definePlugin({
  id: "docs.tables",
  name: "Tables",
  commands: {
    importList: {
      name: "Import List…",
      description: "Make a text layer for every line of a file.",
      file: ["csv", "txt"],
      needs: "composition",
      params: { size: { value: 60, min: 8, max: 300, unit: "px" } },
      run({ comp, file, params }) {
        const lines = file.text.split(/\r?\n/).filter((line) => line.trim());
        if (!lines.length) throw new Error(`${file.name} is empty`);
        lines.forEach((text, i) => {
          const layer = comp.add("text", { text, x: comp.width / 2, y: 200 + i * params.size * 1.4, fontSize: params.size });
          layer.keys("opacity", [[i * 0.1, 0], [i * 0.1 + 0.4, 1]]);
        });
        return `${lines.length} lines from ${file.name}`;
      },
    },
    exportTimes: {
      name: "Export Times…",
      needs: "composition",
      run({ comp, save }) {
        save(`${comp.name}.json`, comp.layers.map(({ name, inPoint, outPoint }) => ({ name, from: inPoint, to: outPoint })));
      },
    },
  },
});
```

`file` has a `name`, its `text` and its `bytes`. `save()` takes a text, bytes (`Uint8Array`), or an object, which is written as JSON. It can be called more than once.

`random()` gives other values each time a command runs, so "Scatter" scatters differently every time.

## Presets, easings and expression functions

A preset is a command that is listed with the animation presets, under its `category`. An easing is a function from 0..1 to 0..1. Functions for expressions find what the expression sees in `this`: `this.time`, `this.value`, `this.index`, `this.thisLayer` and so on.

```js plugin
export default definePlugin({
  id: "docs.motion",
  name: "Example Motion",
  presets: {
    flipIn: {
      name: "Flip In",
      category: "Entrances",
      needs: "selection",
      params: { seconds: { value: 0.6, min: 0.1, max: 3, unit: "s" } },
      run({ selection, time, params }) {
        for (const layer of selection) {
          const [x, y] = layer.scale;
          layer.keys("scale", [[time, [0, y], "docs.motion/overshoot"], [time + params.seconds, [x, y]]]);
        }
      },
    },
  },
  easings: {
    overshoot: { name: "Overshoot", ease: (t) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2 },
    stairs: (t) => Math.floor(t * 4) / 4,
  },
  expressions: {
    // heartbeat(1.2, 0.1): the value, a tenth larger at every beat
    heartbeat(beats = 1, amount = 0.1) {
      const beat = Math.exp(-6 * ((this.time * beats) % 1));
      return Array.isArray(this.value) ? this.value.map((v) => v * (1 + amount * beat)) : this.value * (1 + amount * beat);
    },
  },
});
```

```js expression transform.scale
heartbeat(1.2, 0.15)
```

Easings are stored in keyframes as a curve. Animations that use them keep working without the plugin.

## Sharing code

Scripts, macros and other plugins of a project can use what a plugin exports besides its definition:

```js
import { formatNumber } from "plugin:studio.numbers";
```

A plugin itself is a single file and cannot import others.

## Installing and sharing

- **Install for All Projects…** in the menu of a plugin copies it from the project to your computer. **Install…** does the same with a `.js` or `.ts` file; so does dropping the file on the window.
- **Save as File…** gives you the file to share. A plugin file is its source code: there is nothing to build.
- A project carries a copy of every plugin that it uses, so it looks the same on other computers. The Plugins panel lists these copies under the project, where you can install them.
- If there are several copies of a plugin, the script in the open project is used first, and otherwise the one with the higher `version`. Raise the version when you publish a change.
- An installed plugin can be switched off. Layers that it made stay as they are; effects are left out until it is back.

## Mistakes

Problems are shown in the Plugins panel and in the status line of the code editor, with the line. That includes the line of a mistake inside a shader. `console.log()` writes to the Console panel.

## Limits

| | |
|---|---|
| Code | 1 MB |
| Entries of each kind | 200 |
| One shader | 200,000 characters, 8 passes |
| Running a command | 30 seconds |
| File that a command reads | 100 MB |
| Files that a command writes | 200 files, 500 MB |

Plugins cannot open network connections, show windows of their own, or add AI providers and native renderers. Those are parts of the application; [Architecture](ARCHITECTURE.md#extending-the-application) shows where they plug in.
