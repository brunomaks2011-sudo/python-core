# Software and fonts

NEXUS MOTION is built on the work of others. The complete list, with versions and the text of every license, is in the app: **Help ▸ About NEXUS MOTION ▸ Software and Fonts in This App**. The build writes it from the packages that are installed (`apps/studio/licenses.ts`), so it is always up to date.

## Libraries

| Library | What it does here | License |
|---|---|---|
| [PixiJS](https://pixijs.com) and PixiJS Filters | Layers, blending and effects on the GPU | MIT |
| [three.js](https://threejs.org) | 3D scenes | MIT |
| [Mediabunny](https://mediabunny.dev) | Reads and writes MP4, MOV, WebM and sound files | MPL-2.0 |
| [gifenc](https://github.com/mattdesl/gifenc) | Writes GIFs | MIT |
| [fflate](https://github.com/101arrowz/fflate) | Zip files for image sequences and exports | MIT |
| [Monaco Editor](https://github.com/microsoft/monaco-editor) | The Code panel | MIT |
| [Sucrase](https://github.com/alangpierce/sucrase) | TypeScript in scripts | MIT |
| [React](https://react.dev) | The interface | MIT |
| [Zustand](https://github.com/pmndrs/zustand) and [Immer](https://github.com/immerjs/immer) | The project in memory, with undo | MIT |
| [Dockview](https://github.com/mathuo/dockview) | Panels that can be moved | MIT |
| [Lucide](https://lucide.dev) | Icons | ISC |
| [Anthropic SDK](https://github.com/anthropics/anthropic-sdk-typescript) | Talks to Claude | Apache-2.0 |

Mediabunny is used as published, without changes. Its source code is at [github.com/Vanilagy/mediabunny](https://github.com/Vanilagy/mediabunny).

## Fonts

All fonts come from [Fontsource](https://fontsource.org) and are under the SIL Open Font License 1.1, which allows their use in films, logos and other work of any kind:

Inter · Space Grotesk · Montserrat · Oswald · Playfair Display · Orbitron · Syne · Bebas Neue · Archivo Black · Pacifico · JetBrains Mono

## The desktop app

The desktop app also contains [Electron](https://www.electronjs.org) (MIT) with Chromium and Node.js. Their notices are in the files `LICENSE.electron.txt` and `LICENSES.chromium.html` of the installed app.

[FFmpeg](https://ffmpeg.org) is **not** part of the app. If it is installed on the computer, the desktop app offers it as an encoder and runs it as a program of its own.

## Examples

The example scenes, the showreel and its music were made for this project. The music is composed by code, in `examples/projects/showreel/music.mjs`.
