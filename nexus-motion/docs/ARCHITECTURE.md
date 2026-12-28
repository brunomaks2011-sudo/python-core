# Architecture

A project is plain data. The interface edits it, scripts and AI models generate it, the engine draws it. None of these know each other:

```
 interface ─┐                                  ┌─ viewer
 scripts ───┼──►  project (JSON, undoable)  ───┼─ export
 AI models ─┘                                  └─ code panel
```

This is why everything stays editable. Whatever makes a layer, a layer is what comes out.

## Packages

| Folder | What it is | Depends on |
|---|---|---|
| [`packages/core`](../packages/core/src) | The document model, animation math, all descriptions of layers and effects. Runs anywhere, no DOM | nothing |
| [`packages/engine`](../packages/engine/src) | Draws compositions, plays sound, encodes files. PixiJS, Three.js, WebAudio, WebCodecs | core |
| [`packages/scripting`](../packages/scripting/src) | The sandbox: scene scripts, macros, plugins, expressions | core |
| [`packages/ai`](../packages/ai/src) | AI services behind one interface, prompts, handling of keys | core |
| [`apps/studio`](../apps/studio/src) | The application: React, Zustand, Monaco, dockview | all packages |
| [`apps/desktop`](../apps/desktop/src) | The Electron shell: files, keys, network, FFmpeg | ai (keys only) |
| [`plugins`](../plugins), [`examples/scenes`](../examples/scenes) | Bundled plugins and templates, written with the public API | nothing |
| [`examples/projects`](../examples/projects) | The showreel. `build.mjs` makes the project file from its scripts, `showreel/music.mjs` its music | nothing |

The engine knows nothing about the interface. It takes a project, a composition and a time, and draws. [`tests/harness`](../tests/harness) uses it without the studio.

## The document

[`model/types.ts`](../packages/core/src/model/types.ts) describes a project from top to bottom: compositions, layers, properties, keyframes, effects, masks, 3D objects, scripts, files, render jobs, AI settings. [Project format](PROJECT_FORMAT.md) explains the file.

Every value that can be animated is an `AnimProp`: a value, keyframes and an expression. It has a path, such as `transform.position` or `effects.<id>.amount`. The timeline, scripts, expressions and overrides all use these paths.

What a layer or effect offers is described once, in a registry ([`packages/core/src/registry`](../packages/core/src/registry)): name, type, default, limits, group. The rest follows from that description: the Properties panel, the timeline, autocomplete in the code editor, the AI's knowledge of the app, [the reference](REFERENCE.md), and the check of opened files.

## Changes

There is one way to change a project: `doc.apply("Label", (project) => { … })` in [`state/doc.ts`](../apps/studio/src/state/doc.ts). It makes one undo step. Drags use a transaction, so that a whole drag is one step while the viewer follows it live. Documents are immutable (immer), and frozen: whoever writes into one gets an error. This makes undo cheap, and what is the same object as before did not change. The renderer, the interface and the sandbox all rely on that.

- [`state/actions.ts`](../apps/studio/src/state/actions.ts) holds what the interface does with layers.
- [`services/commands.ts`](../apps/studio/src/services/commands.ts) lists every command once. Menus, buttons, shortcuts and the command palette run the same ones.
- The operations themselves are in [`project/ops.ts`](../packages/core/src/project/ops.ts) and [`hierarchy.ts`](../packages/core/src/project/hierarchy.ts) of the core. Macros use them too.

## From data to picture

```
Composition ──► CompositionEvaluator ──► CompRenderer ──► canvas
 + time          values at that time      one node per layer
                      ▲
                 expression results from the sandbox
```

1. The [evaluator](../packages/core/src/animation/evaluator.ts) turns keyframes and expressions into values, applies parents, groups and the camera, and keeps every value within its limits.
2. The [CompRenderer](../packages/engine/src/compose/CompRenderer.ts) keeps one node per layer and updates it. Per layer: content → masks → effects → opacity and blend mode → track matte.
3. Each kind of layer has its own content class in [`engine/src/layers`](../packages/engine/src/layers). A 3D scene is drawn by [Three.js](../packages/engine/src/three) into a texture and then treated like any other layer. A picture inside of something else (the texture of a 3D object, the map of an effect, an input of a shader) can be an image, a video or a composition; [`pictures.ts`](../packages/engine/src/layers/pictures.ts) brings it to the right time. Three.js has a graphics context of its own, so [`Surfaces.ts`](../packages/engine/src/three/Surfaces.ts) hands it the pictures on a canvas, and only when they have changed.
4. The effects of a layer run in one [StackFilter](../packages/engine/src/compose/StackFilter.ts), which also does the 24 blend modes.

All of it is a function of time. Particles, noise and random numbers are calculated from seeds, not simulated frame by frame. So any frame can be drawn directly, and an export shows what the viewer showed.

It also makes the graphics driver replaceable. When it crashes or is updated, everything on the graphics card is gone, and the browser hands out an empty context a moment later. [`context.ts`](../packages/engine/src/gl/context.ts) notices, the engine throws its nodes away and draws the frame from the project again. An export asks the driver after every picture whether it is still there. If not, it waits and repeats that frame.

The viewer draws when something changed or while it plays, at most once per screen refresh. If a composition is too heavy for real time, playback skips frames and the sound stays in sync. Exports ask for exact frames: the engine waits until pictures are loaded, videos show the right frame and expressions are calculated.

Sound is a function of time as well. After an import, the [listener](../packages/engine/src/audio/listen.ts) goes through a file once, in small pieces, and finds its beats and its loudness. The result stays with the file in the project, so scripts, expressions and the timeline can ask what is heard at any time without playing anything. Runs and exports that need it wait until it is there.

[`clips.ts`](../packages/engine/src/audio/clips.ts) says which part of which file is heard when, through nested compositions and remapped time. What runs evenly is given to WebAudio as it is. The rest is [calculated](../packages/engine/src/audio/bent.ts) in pieces a second ahead of the playhead, or one after another for an export, so both sound the same. When the project changes while it plays, the new sound takes over from the old one within a few milliseconds.

## Code

Every piece of code runs in a [sandbox worker](../packages/scripting/src/sandbox/sandboxWorker.ts) that has no access to the app. See [Security](SECURITY.md).

- **Scene scripts** build layers with the [scene API](../packages/scripting/src/sandbox/sceneApi.ts). Their layers are marked with the script and a key. When the script runs again, [`scriptMerge.ts`](../packages/core/src/project/scriptMerge.ts) matches layers by key and keeps every property that was edited by hand. It follows layers into the composition they were pre-composed into, and leaves out what was deleted or detached.
- **Macros** and plugin commands edit a copy of the project, which comes back as one undo step.
- **Composition as code** turns a composition into a description in code and back, without loss ([`codegen/declarative.ts`](../packages/core/src/codegen/declarative.ts)).
- **Expressions** run in a worker that stays. The [ExpressionService](../packages/scripting/src/host/expressionService.ts) asks for the next frames in advance while playing, so drawing never waits for it. After an edit the worker gets only the layers that are new, and until it answers, the viewer shows the values it had.

The code editor knows the API from [`typings.ts`](../packages/scripting/src/typings.ts), which is generated from the registries, plugins included.

## AI Hub

1. A task (scene, animation, effect, code, image, video, audio) goes to the service that is chosen for it. Services are adapters behind one interface, [`AIProvider`](../packages/ai/src/types.ts).
2. [Prompts](../packages/ai/src/prompts) contain the API reference, made from the registries, and a description of the open composition.
3. For code, [`workflow.ts`](../packages/ai/src/workflow.ts) tries the answer in the sandbox. When it fails, the error goes back to the model, up to a limit.
4. The result is an ordinary script, macro, effect or file in the project, added as one undo step.

Adapters never see a key. They get a `fetch` that adds it on the other side: in Electron's main process, or in the local server of the web edition. [AI Hub](AI_HUB.md) has the details.

## Export

[`Exporter.ts`](../packages/engine/src/export/Exporter.ts) opens an engine of its own with its own WebGL context, so the editor stays usable. Frames go to WebCodecs (MP4, WebM), to workers that make a GIF, to a PNG or JPEG encoder, or, on the desktop, to an FFmpeg process (MOV with ProRes, for example). On the desktop the file is written while it is encoded, so length is not limited by memory.

## Two editions

The studio reaches the outside world only through [`platform/types.ts`](../apps/studio/src/platform/types.ts):

| | Browser | Desktop |
|---|---|---|
| Projects | IndexedDB, `.nexus` files as downloads | Files on disk |
| Media | Copied into IndexedDB | Read where they are |
| AI requests | From the page, or through the local server | Through the main process |
| Encoders | WebCodecs | WebCodecs and FFmpeg |

## Large projects

- Only layers that can be seen at the current time are drawn: not those outside the picture, fully transparent or without size. A 3D scene is drawn again only when something in it changes. Everything that is expensive to make (text sheets, masks, shapes, 3D geometry, decoded files) is kept until its input changes.
- An edit costs what it changes, not what the project holds. Unchanged layers stay the same objects, and properties without keyframes and expressions are evaluated once.
- Letters of a text share a texture, shapes with the same colors share a gradient. A half-transparent shape is drawn directly; only layers whose parts overlap need a picture of their own first.
- Pictures of 3D scenes go straight from one graphics context to the other. Three.js and Monaco are loaded when they are needed first.
- The timeline draws only visible rows and keyframes, on a canvas.
- Textures, dashes, particles and the room around effects have upper bounds, so an absurd number makes a picture coarse and does not end the app.

## Tests

| Command | What it checks | Time |
|---|---|---|
| `npm test` | Core, scripting, AI adapters, desktop logic, all examples in the documentation | 15 s |
| `npm run typecheck` | Types, and code that nothing uses | 20 s |
| `npm run e2e` | The built app in Chromium: editing, code, effects, export, AI with a pretend service, plugins | 3 min |
| `npm run e2e:desktop` | The real desktop app | 2 min |
| `node tests/harness/run.mjs <folder>` | The engine alone. Writes pictures of all effects and blend modes | 30 s |

`npm run e2e -- --filter=export` runs a part. The browser tests need Playwright with Chromium, see [the README](../README.md#tests).

## What is written by programs

| | |
|---|---|
| [The reference](REFERENCE.md) | `npx vitest run apps/studio/test/reference.test.ts -u`, after a change to layers, effects or shortcuts |
| The showreel | `node examples/projects/build.mjs`, after a change to its scripts, its plugins or the defaults of layers |
| The pictures in `docs/images` | `node docs/images/build.mjs`, while `npm run dev:web` runs |
| The list of [software and fonts](THIRD_PARTY.md) in the About dialog | [`licenses.ts`](../apps/studio/licenses.ts), with every build |

The tests notice when the reference or the showreel is out of date. The documentation panel of the app shows the files of this folder as they are.

## Extending the application

Most things are better done as a [plugin](PLUGIN_SDK.md): generators, GLSL effects, commands, presets, easings and expression functions. Plugins need no build, and people can share them. These are the places for everything else.

### A template

Put a scene script into [`examples/scenes`](../examples/scenes). Its first lines name it:

```js
// title: Countdown
// about: Numbers count down in a ring
```

### An AI service

Services that speak the OpenAI dialect need no code. Enter their address in **Settings ▸ AI Providers**, on the card **OpenAI-compatible endpoint**.

Others get an adapter: an object that translates requests. [`compatible.ts`](../packages/ai/src/providers/compatible.ts) is the shortest one for text, [`replicate.ts`](../packages/ai/src/providers/replicate.ts) shows jobs that take a while.

```ts
import { registerProvider } from "@nexus/ai";

registerProvider({
  id: "example",
  label: "Example",
  description: "Pictures from example.com",
  tasks: ["image"],
  browser: false,
  models: [{ id: "fast-1", label: "Fast 1", tasks: ["image"] }],
  async submit(request, context) {
    const answer = await context.fetch("https://api.example.com/v1/images", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: request.prompt }),
      signal: request.signal,
    });
    const { id, image } = await answer.json();
    return { provider: "example", kind: "image", model: request.model, id, status: "succeeded", outputs: [{ mime: "image/png", data: image }] };
  },
});
```

Its key is described in [`credentials.ts`](../packages/ai/src/credentials.ts): the environment variable, the header, and the only hosts that may receive it.

### An effect

GLSL effects are best written as plugins. An effect that needs a PixiJS filter has two parts: a description in [`registry/effects.ts`](../packages/core/src/registry/effects.ts), and an implementation in [`effects/builtin.ts`](../packages/engine/src/effects/builtin.ts) or through `registerEffectImpl(type, impl)`. The panels, the script API and the AI pick it up from the description.

### A kind of layer

1. Add its type to `LayerType` in [`types.ts`](../packages/core/src/model/types.ts) and describe it in [`layerTypes.ts`](../packages/core/src/registry/layerTypes.ts).
2. Write a class with the interface [`LayerContent`](../packages/engine/src/layers/types.ts), and create it in `createContent` of the CompRenderer.
3. If scripts should have a short name for it, add that in `sceneApi.ts` and `typings.ts`.

### A panel or a command

Panels are React components, listed in `COMPONENTS` of [`App.tsx`](../apps/studio/src/App.tsx) and `PANEL_TITLES` of [`layout.ts`](../apps/studio/src/services/layout.ts). A command is one entry in [`commands.ts`](../apps/studio/src/services/commands.ts). It shows up in the command palette by itself, and in a menu when `MENUS` of `App.tsx` names it.

### Another platform

Write a class with the interface `Platform` from [`platform/types.ts`](../apps/studio/src/platform/types.ts) and choose it in [`platform/index.ts`](../apps/studio/src/platform/index.ts).

## Why it is built this way

- **Electron, not Tauri.** WebCodecs and WebGL2 behave the same on every system, because every system gets the same Chromium. Tauri uses the web view of the system, which differs, and lacks video encoding on some.
- **PixiJS and Three.js.** Pixi is fast with many flat layers and has a filter system that effects can build on. Three does 3D. Each does its part, and a texture is the interface between them.
- **A worker as sandbox.** It runs next to the interface, so heavy scripts do not block it. It can be stopped at any time. And it has no page to escape to.
- **JSON as project format.** A project can be read, compared and repaired, also by scripts and tools that know nothing of this app.
- **Scripts generate layers and do not draw.** That is what makes the results editable, and exports independent of the script.
