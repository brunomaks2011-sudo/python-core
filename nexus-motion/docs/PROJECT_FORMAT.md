# Project format

A project is one file, `*.nexus`: JSON in UTF-8. You can read it, compare two versions, write it from another program, or change it with a script. This is format version 1.

The exact types are in [`types.ts`](../packages/core/src/model/types.ts).

## A small project

Only the format and one composition are required. What is left out gets its default when the file is opened.

```json project
{
  "format": "nexus-motion",
  "version": 1,
  "name": "Hello",
  "compositions": [
    {
      "id": "main",
      "name": "Main",
      "width": 1920,
      "height": 1080,
      "fps": 30,
      "duration": 4,
      "background": "#0B0D12",
      "layers": [
        {
          "id": "title",
          "type": "text",
          "name": "Title",
          "props": {
            "text": { "value": "Hello" },
            "fontSize": { "value": 220 },
            "color": { "value": "#00E5FF" }
          },
          "transform": {
            "position": { "value": [960, 540] },
            "scale": {
              "value": [1, 1],
              "keyframes": [
                { "time": 0, "value": [0, 0], "easing": { "type": "named", "name": "easeOutBack" } },
                { "time": 0.6, "value": [1, 1] }
              ]
            },
            "rotation": { "value": 0, "expression": "wiggle(0.5, 4)" }
          }
        }
      ]
    }
  ]
}
```

## The project

| Field | Contents |
|---|---|
| `format`, `version` | `"nexus-motion"` and `1` |
| `id`, `name`, `createdAt`, `modifiedAt` | Dates are ISO 8601 |
| `settings` | Size, frame rate and length of new compositions, minutes between automatic saves |
| `compositions` | See below |
| `activeCompositionId` | The composition that is shown after opening |
| `assets` | Media files, see [Files](#files) |
| `scripts` | Scene scripts, modules, macros and plugins with their code. `released` has the keys of layers that a script leaves out because they were deleted (`null`) or detached (the id of the layer) |
| `folders` | Folders of the Project panel: `id`, `name`, `parentId`. Compositions, scripts and files have a `folder` |
| `plugins` | Copies of the installed plugins that the project uses, by id |
| `renderQueue` | Render jobs with their settings |
| `ai` | Services and models chosen for this project, the style guide, earlier requests and their code |

**API keys are never part of a project.** Neither are undo steps, saved versions and the arrangement of the panels.

## Compositions

`width`, `height`, `fps`, `duration` in seconds, `background`, `transparent`, `workArea` (`[start, end]`), `markers`, `motionBlur` and `layers`. The first layer is on top.

## Layers

| Field | Contents |
|---|---|
| `id`, `name`, `type` | The types are listed in the [reference](REFERENCE.md#layers) |
| `inPoint`, `outPoint` | When the layer is visible, in seconds of the composition |
| `startTime`, `stretch` | Where the layer's own time begins, and how much slower it runs |
| `transform` | `position`, `anchor`, `scale`, `rotation`, `opacity` and others |
| `props` | Properties of this type of layer |
| `effects` | A list: `id`, `type`, `enabled`, `params`. The first one is applied first |
| `masks` | A list: `id`, `name`, `mode`, `inverted`, `path`, `feather`, `opacity` |
| `blendMode` | One of 24 |
| `parentId` | The layer it follows |
| `groupId` | The group it is in |
| `matte` | `layerId` and `mode`: `alpha`, `alphaInverted`, `luma`, `lumaInverted` |
| `timeRemap` | A property in seconds of the source, plus `enabled` |
| `source` | `assetId` or `compositionId`, for media and nested compositions |
| `objects` | 3D objects of a `scene3d` layer: `id`, `name`, `kind`, `parentId`, `props` |
| `script` | Set when a script made the layer: `scriptId`, `key`, `overrides`, the properties edited by hand, and `away`, if it was pre-composed and is now in another composition than the one of its script |

Also `visible`, `solo`, `locked`, `shy`, `muted`, `label`, `collapsed`, `notes`, `motionBlur`, `orient` (turn along the path), `separatePosition`.

**Places.** Pixels from the top left corner of the composition, y points down. A layer's own zero point is its middle, and `anchor` is relative to it. Rotation is in degrees, clockwise. A scale of `1` is the original size, an opacity of `1` is opaque.

## Values

Every property that can be animated is an object:

| Field | Contents |
|---|---|
| `value` | The value without keyframes |
| `keyframes` | A list sorted by time |
| `expression` | JavaScript that is calculated for every frame, see [Expressions](EXPRESSIONS.md) |
| `expressionEnabled` | `false` switches it off |

Depending on the property, a value is a number, `true` or `false`, a text, a color (`"#rrggbb"` or `"#rrggbbaa"`), a point (`[x, y]` or `[x, y, z]`), or a path: `{ "closed": true, "vertices": [{ "p": [0, 0], "i": [0, 0], "o": [0, 0] }] }`, where `i` and `o` are the handles relative to `p`. Where a file or a composition is chosen, as for the `map` of a 3D object, the value is its `id`.

**Keyframes** have an `id`, a `time`, a `value` and optionally `easing`, `inTangent` and `outTangent`. Their time is the layer's own, so it moves along when the layer is moved. The easing belongs to the way from this keyframe to the next. Without one, the way is linear.

| Easing | Fields |
|---|---|
| `linear`, `hold` | |
| `named` | `name`, such as `easeOutBack`. All names are in the [reference](REFERENCE.md#easings) |
| `bezier` | `x1`, `y1`, `x2`, `y2`, like `cubic-bezier()` in CSS |
| `spring` | `stiffness`, `damping`, `mass`, `velocity` |
| `steps` | `steps`, `jump` (`start` or `end`) |
| `sampled` | `values`: a curve as a list of numbers. Easings of plugins are stored like this |
| `part` | `of`: another easing; `from` and `to`: the moments of it (0 to 1) between which it runs here. It appears when a keyframe is added between two others, so that both parts keep their pace |

## Files

Media is referenced, not included. `uri` says where a file is:

| Address | Where it comes from |
|---|---|
| `./media/clip.mp4` | Desktop: next to the project, or in a folder there |
| `file:///…` | Desktop: elsewhere on this computer |
| `idb://…` | Browser: the storage of this browser |
| `data:…` | Included in the project. The studio moves such media into its own storage when it opens the file |

The other fields describe the file: `kind`, `mime`, `bytes`, `width`, `height`, `duration`, `fps`, `hasAudio`, a small `thumbnail`. For generated files, `ai` has the service, the model and the prompt.

`sound` is what was heard in a file with sound: its `tempo`, its `beats` and `hits` as times in seconds, and how loud it is `rate` times a second (`levels`, 16 bytes for each moment in base64: all, bass, middle, treble, and twelve bands from low to high). It can be left out; the studio then listens again.

Addresses on the internet are refused. A project must not be able to tell another computer that it was opened.

**To take a project elsewhere,** use **File ▸ Collect Project and Media…** on the desktop, which copies everything into one folder, or **File ▸ Export Project File (.nexus)…** in the browser, which includes the media in the file (files up to 64 MB each).

**Pictures and videos made in the studio,** by AI services for example, are kept by the app until the project is saved. Then the desktop app copies them into the folder `<project name> media` next to it. What no project, version or recovery copy uses is removed from the app's own storage, on the desktop after a week.

**When a file is missing,** the desktop app looks for its name next to the project, in `media`, and in the folder `<project name> media`.

## Opening

- A file with a newer version number is refused with a message.
- Files from older versions are brought up to date.
- Everything is checked ([`repair.ts`](../packages/core/src/project/repair.ts)). A wrong value is replaced by its default, an unknown kind of layer is left out, and the rest opens. A file in good order stays as it is.
- Effects of a plugin that is not there are kept with their values. They work again when the plugin is back.

## Working with projects from outside

One film in several languages, with Node.js:

```js
import { readFileSync, writeFileSync } from "node:fs";

const project = JSON.parse(readFileSync("film.nexus", "utf8"));
const title = project.compositions[0].layers.find((layer) => layer.name === "Title");

for (const [language, text] of Object.entries({ en: "Hello", de: "Hallo", pt: "Olá" })) {
  title.props.text.value = text;
  writeFileSync(`film-${language}.nexus`, JSON.stringify(project, null, 2));
}
```

If the layer comes from a script, add `"props.text"` to `script.overrides`. Otherwise the script replaces the text when it runs again. Or change the value of the script's [controls](SCRIPTING.md#values-outside-the-code).

The file is written with line breaks and a fixed order, so version control shows which values have changed.
