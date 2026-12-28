# Roadmap

Where NEXUS MOTION stands, what it cannot do yet, and what could come next. Nothing here is promised.

## Where it stands

The studio was planned in five stages. All five are in place and covered by tests:

| Stage | |
|---|---|
| 1. Foundation | Desktop app and web edition, panels, projects, 2D picture, layers, timeline, code editor with live preview |
| 2. Motion | Keyframes with a graph editor, effects, nested compositions, sound, export |
| 3. Graphics | 3D scenes, shaders, particles, masks, mattes, chroma key |
| 4. AI | Scenes, animation, effects, code, pictures, sound and video from six kinds of services |
| 5. Professional work | Plugins, render queue, FFmpeg, versions, recovery, layers that sleep while nobody sees them |

It was developed and tested on Linux, the web edition in Chromium. **Before a first release** it needs tests on macOS and Windows and in other browsers, signed installers, and a license.

## What it cannot do yet

| | What happens now |
|---|---|
| Colors beyond 8 bits, HDR | Layers are put together in 8 bits per channel, in sRGB. Long dark gradients can show bands; a little *Film Grain* hides them |
| Drawings as shapes | An SVG file becomes a picture. Scripts can turn the data of a path into a shape (`d: "M0 0 …"`), but only its first part if it has several |
| Numbered pictures as one clip | Each picture of a sequence is imported on its own |
| Gradients on strokes | Fills can have gradients, strokes have one color |
| Several fonts or colors in one text | A text layer has one style. Letters can move on their own, but not look different |
| Tracking and stabilizing | Movement in footage is not analyzed |
| Working together | A project belongs to whoever has it open. Two people cannot edit it at once |

## What could come next

**Speed.** WebGPU instead of WebGL: PixiJS and three.js have it, the effects need a second version of their shaders; frames kept in memory, so that heavy scenes play smoothly after the first round; renders in a process of their own; long sounds read in pieces instead of as a whole.

**Pictures.** Color in 16 bits with a choice of color spaces; SVG files as groups of shape layers; image sequences; gradient strokes; styles within a text.

**Work.** Watching scripts and plugins in a folder, for those who prefer their own editor; components that can be shared between projects; rendering from the command line; footage tracking.

**AI.** Speech with the times of its words, to set titles by it; looking at a rendered clip as a whole instead of at single frames; the hub as tools for agents outside the app.

If you want to build one of these, [Architecture](ARCHITECTURE.md) shows where things are, and many ideas fit in a [plugin](PLUGIN_SDK.md).
