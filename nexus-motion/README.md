# NEXUS MOTION

A studio for motion graphics in which everything can be code, and everything made by code can be edited by hand.

![The studio with the showreel that comes with it: files on the left, the picture, its code, properties on the right, the timeline below](docs/images/studio.jpg)

Write a scene as a script, describe it to an AI model, or draw and animate it with the mouse. All three ways end in the same place: ordinary layers with keyframes, on one timeline. Change them in the panels and the script still runs. Change the script and your edits stay.

![Eight seconds of the showreel: colored tiles that turn on the beat, then large moving words](docs/images/film.gif)

*Eight seconds of the showreel, exported as a GIF by the app. The film is seven scripts, cut to its own music.*

## Start

You need [Node.js](https://nodejs.org) 22.12 or newer. In this folder:

```bash
npm install
```

Then the desktop app (the first start downloads Electron):

```bash
npm run dev
```

Or the same studio in a browser, at http://localhost:5173:

```bash
npm run dev:web
```

Open the showreel from the welcome screen, press Space, and change a line in one of its scripts. The [user guide](docs/GUIDE.md) goes on from there.

## A scene

**Code ▸ New Scene Script**, and type:

```js scene
const circle = scene.create("circle", { x: 300, y: 540, radius: 100, color: "#00E5FF" });

animate(circle, {
  x: 1500,
  scale: 1.5,
  rotation: 180,
  duration: 2,
  easing: "easeInOut",
});
```

The picture follows while you type. The circle is a layer in the timeline with a keyframe at each end of the movement, and you can drag them.

## What it does

| | |
|---|---|
| **[Code](docs/SCRIPTING.md)** | Scene scripts, macros, modules in JavaScript or TypeScript. An editor that knows the API. Settings for scripts that show up as sliders and colors. A composition can be written out as code and read back |
| **[Animation](docs/GUIDE.md#the-timeline)** | Keyframes for every property, easing, springs, a graph editor, motion paths, [physics](docs/SCRIPTING.md#falling-bouncing-piling-up), [expressions](docs/EXPRESSIONS.md), time remapping, nested compositions, groups, parents |
| **[Graphics](docs/GUIDE.md#layers)** | Shapes, text that appears letter by letter, images, video, particles, shaders, 24 blending modes, masks, mattes, motion blur |
| **[Effects](docs/REFERENCE.md#effects)** | 44 of them, stackable and animated, and your own in GLSL |
| **[3D](docs/GUIDE.md#3d)** | Scenes with objects, text, models, lights, shadows, particles and a camera, as layers among the others. Images, videos and whole compositions as textures |
| **[Sound](docs/GUIDE.md#sound)** | Waveforms, beats and loudness that animation can follow |
| **[AI Hub](docs/AI_HUB.md)** | Scenes, animation, effects, code, pictures, sound and video with Claude, OpenAI, Gemini, Replicate, Runway or a model on your own computer. Every result can be edited |
| **[Plugins](docs/PLUGIN_SDK.md)** | Seven come with it. One file adds effects, commands, generators, presets, easings and panels |
| **[Export](docs/GUIDE.md#export)** | MP4, MOV, WebM, GIF, PNG and JPEG sequences, WAV. Transparency, any size and frame rate, a render queue that works while you do |
| **[Projects](docs/PROJECT_FORMAT.md)** | Readable files, autosave, recovery after a crash, versions, 300 steps of undo |

Everything that runs code runs it in a [sandbox](docs/SECURITY.md) without network, files or access to the app: your scripts, plugins, projects from others, and what an AI writes.

## AI services

The studio works without them. To use one, bring your own access:

- **Claude:** run `ant auth login` once, or use an API key.
- **All services:** paste a key in **Settings ▸ AI Providers**, or copy `.env.example` to `.env` and fill it in.

The desktop app encrypts keys with the system. They never get into projects, scripts or the page. [More about keys](docs/SECURITY.md#api-keys).

## Documentation

| | |
|---|---|
| [User guide](docs/GUIDE.md) | Working with the panels |
| [Scripting](docs/SCRIPTING.md) | Scenes, macros and modules |
| [Expressions](docs/EXPRESSIONS.md) | One line of code for one property |
| [Reference](docs/REFERENCE.md) | All layers, effects, easings and shortcuts, written by the code itself |
| [AI Hub](docs/AI_HUB.md) | Services, models, what is sent, costs |
| [Plugin SDK](docs/PLUGIN_SDK.md) | Extending the studio |
| [Project format](docs/PROJECT_FORMAT.md) | `.nexus` files |
| [Security](docs/SECURITY.md) | The sandbox, keys, projects from strangers, hosting |
| [Architecture](docs/ARCHITECTURE.md) | How it is built, and where to add things |
| [Roadmap](docs/ROADMAP.md) | What is missing, what could come next |

The code examples in these files are run by the tests.

## Commands

| | |
|---|---|
| `npm run dev` | Desktop app that reloads when the code changes |
| `npm run dev:web` | The studio in a browser |
| `npm start` | Build everything and open the desktop app |
| `npm run build:web` | The web edition as a static site in `apps/studio/dist`. [Hosting it](docs/SECURITY.md#hosting-the-web-edition) needs one header |
| `npm run package` | Installers for the system you are on, in `apps/desktop/release` |
| `npm test`, `npm run typecheck` | Unit tests, types |
| `npm run e2e`, `npm run e2e:desktop` | Tests of the whole app |

## Tests

`npm test` needs nothing else and takes about 15 seconds.

The tests of the whole app use a real browser. Install it once:

```bash
npm install --no-save playwright
```

```bash
npx playwright install chromium
```

Then `npm run e2e` works through the built studio, and `npm run e2e:desktop` through the desktop app. A few desktop tests need FFmpeg and are left out without it. [More about the tests](docs/ARCHITECTURE.md#tests).

## Before you give it to others

- **Installers are not signed.** macOS and Windows warn about such programs. Signing needs certificates of your own, see [electron-builder](https://www.electron.build/code-signing).
- **The address of the maintainer** in `apps/desktop/electron-builder.yml` is a placeholder.
- **There is no license yet.** Until you choose one, nobody else has permission to use the code. The parts it is built from have [licenses of their own](docs/THIRD_PARTY.md).

It was developed and tested on Linux, the web edition in Chromium, which Chrome and Edge are built on. The code for macOS and Windows is there, but has not been tried on those systems, and the web edition has not been tried in Firefox and Safari.
