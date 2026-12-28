# User guide

How to work with the studio, panel by panel. For code there are guides of their own: [Scripting](SCRIPTING.md), [Expressions](EXPRESSIONS.md) and the [Plugin SDK](PLUGIN_SDK.md).

On a Mac, Ctrl is ⌘ and Alt is ⌥.

- [First steps](#first-steps)
- [The window](#the-window)
- [Projects](#projects)
- [Files and folders](#files-and-folders)
- [Compositions](#compositions)
- [Layers](#layers)
- [The viewer](#the-viewer)
- [Properties](#properties)
- [The timeline](#the-timeline)
- [Easing and the graph editor](#easing-and-the-graph-editor)
- [Text](#text)
- [Effects, masks and mattes](#effects-masks-and-mattes)
- [3D](#3d)
- [Sound](#sound)
- [Code](#code)
- [AI](#ai)
- [Plugins](#plugins)
- [Export](#export)
- [When something is wrong](#when-something-is-wrong)

## First steps

The welcome screen offers the **showreel**, a film of 28 seconds. Open it and press Space. Its seven scenes are compositions in the folder *Scenes*, and each is made by a script in the folder *Scripts*. Double-click `02 Shapes`, change a color in the code, and watch the picture follow.

To start your own:

1. **File ▸ New Project**, then **Layer ▸ New ▸ Text**. Double-click the text in the viewer to write something.
2. In the Properties panel, click the stopwatch next to *Position*. That sets a keyframe at the playhead.
3. Move the playhead to one second and drag the text somewhere else. The second keyframe comes by itself.
4. Select both keyframes in the timeline and press F9. Now the movement is smooth.
5. **File ▸ Export** (Ctrl+M) makes a video of it.

Or let code do it: **Code ▸ New Scene Script**, and write

```js scene
const title = scene.create("text", { text: "Hello", fontSize: 200, x: 960, y: 540 });
animate(title, { from: { x: 300, opacity: 0 }, x: 960, opacity: 1, duration: 1, easing: "easeOutCubic" });
```

The layers that a script makes are the same as those made by hand. They can be selected, moved and keyframed in the panels, and the script keeps working.

**Composition ▸ New from Template** has fourteen scenes to begin with. Each has settings under *Controls* in the Properties panel: change the words, colors and speed without touching the code.

## The window

| Panel | What it is for |
|---|---|
| Project | Compositions, scripts and files, sorted into folders |
| Effects & Presets | Effects and animation presets, with a search field |
| Viewer | The picture. Select, move and draw here |
| Code | The editor for scripts, plugins and shaders |
| Properties | Everything about the selected layers, or about the composition when none is selected |
| AI Hub | Conversations with AI models, generated media, the history of both |
| Timeline | Layers, keyframes, markers, the graph editor |
| Console | What scripts, plugins and the app have to say |
| Render Queue | Exports that wait, run or are done |
| History | All steps that can be undone. Click one to go there |
| Plugins | Installed plugins and those that come with the app |
| Documentation | This guide and the others. **F1** opens it. Examples of scenes can be tried with a click |

Drag a tab to move a panel: to another group, to an edge, or out of the way. Drag the lines between panels to resize them. The layout is remembered. The **Window** menu brings back a closed panel, and **Window ▸ Reset Workspace Layout** the original arrangement.

**Ctrl+K** opens the command palette, which finds every command by name. **Ctrl+/** lists all shortcuts; they are in the [reference](REFERENCE.md#commands-and-shortcuts) too.

## Projects

**Saving.** The desktop app saves a project as a `.nexus` file where you want it. In a browser, projects live in the storage of that browser; use **File ▸ Export Project File** to get one out, with its media inside.

**Nothing gets lost:**

- *Autosave* saves a project that has been saved once before, every two minutes. Change this under **File ▸ Settings**.
- *Recovery.* Every 20 seconds, unsaved work is written down. After a crash the app offers it.
- *Versions.* Every save keeps a version. **File ▸ Version History** goes back to one, and that can be undone. **File ▸ Save Version** gives one a name; named versions are kept for good, of the others the last 50.
- *Undo* goes back 300 steps, for everything: layers, code, files, folders.

**To another computer.** On the desktop, **File ▸ Collect Project and Media** puts the project and copies of its files into one new folder. A project folder can be moved as a whole: files next to the project are found again.

The [project format](PROJECT_FORMAT.md) is open, readable JSON.

## Files and folders

Drop files on the window, or use **File ▸ Import Files** (Ctrl+I).

| Kind | Formats |
|---|---|
| Images | PNG, JPEG, GIF, WebP, AVIF, SVG, BMP |
| Video | MP4, MOV, WebM, MKV, M4V, as far as the system can decode them |
| Sound | MP3, WAV, OGG, M4A, AAC, FLAC, Opus |
| 3D models | GLB, glTF |
| Fonts | TTF, OTF, WOFF, WOFF2 |
| Code | JS and TypeScript: a script, or a plugin if it is one |

A file dropped into the viewer or the timeline becomes a layer at once, anywhere else it goes into the project. From the Project panel, drag it there or double-click it.

- **Folders** hold compositions, scripts and files alike. Drag items onto a folder, or select several (Ctrl or Shift) and use the right-click menu.
- **Replace** (right-click) exchanges a file. All layers that use it keep their animation.
- **File ▸ Remove Unused Files** takes out what no layer and no script uses.
- Originals are never changed. The desktop app uses them where they are; a browser keeps a copy.

## Compositions

A composition has a size, a frame rate, a length and layers. **Ctrl+N** makes one, with presets from vertical video to 4K. The settings are in the Properties panel when nothing is selected.

A composition can be a layer of another one: drag it from the Project panel into the timeline. Double-click the layer to go inside; the path above the picture leads back. **Layer ▸ Pre-compose** turns selected layers into such a composition.

- A nested composition is transparent where only its background color is. Add a solid layer if the color should come along.
- The **work area** (B and N) is the part that plays in a loop and that is exported by default.
- **Markers** (M) name points in time. Drag them in the ruler, double-click one to rename it. Playhead, bars and keyframes snap to them.

## Layers

**Layer ▸ New** has them all:

| Layer | Notes |
|---|---|
| Text | [Styled text](#text) that can appear part by part |
| Rectangle, Ellipse, Star, Polygon | One shape layer: the form can be changed later. Fill, stroke, dashes, gradient, trimmed strokes, repeated copies |
| Solid | A plain area |
| Null Object | Invisible. Other layers follow it |
| Adjustment Layer | Its effects apply to everything below |
| Camera | Moves, zooms and turns the whole composition. Layers with a *Depth* shift against each other |
| Particle Emitter | Sparks, snow, confetti, dust |
| Shader (GLSL) | A picture computed on the GPU, from code |
| 3D Scene | [Objects, lights and a camera](#3d) |
| Group | One transform, opacity, blend mode, mask and set of effects for several layers |

**Order.** The layer at the top of the timeline is in front. Drag names up and down, or use Ctrl+[ and Ctrl+].

**Groups and parents.** Ctrl+G groups the selected layers; drag a layer onto a group to add it. A layer with a *parent* (the menu next to its name) moves, turns and scales with it but keeps its own place in the stack. Layers stay where they are when you change either.

**Switches** next to the name: the eye hides a layer, the speaker silences a sound, **S** shows only this layer, the lock protects it. In the right-click menu: Motion Blur, Shy (left out of the timeline while the ghost button is on), label color, blending mode.

## The viewer

| Tool | Key | |
|---|---|---|
| Selection | V | Drag layers, corners to scale, the knob to turn. Drag a frame around several |
| Hand, Zoom | H, Z | Also: Ctrl+wheel zooms, the wheel moves, the middle button drags |
| Rotation | W | Turns the selected layers |
| Anchor point | Y | Moves the point that a layer turns and scales around. The layer stays in place |
| Rectangle, ellipse, star | Q | Press Q again for the next form. Shift makes it regular |
| Pen | G | Click for corners, drag for curves, click the first point to close, Enter to leave the path open |
| Text | T | Click where it should be |
| 3D camera | O | Turns the camera of a [3D scene](#3d). Shift moves it, the wheel changes the distance |

- **Shift** keeps a movement straight, a scale in proportion, a rotation in steps. The arrow keys move layers by one pixel, with Shift by ten.
- **Double-click** a text to edit it (Ctrl+Enter ends that), or a nested composition to go inside.
- **The mask button** makes the shape tools and the pen draw masks on the selected layer.
- **Motion paths** show where a layer goes. They can be [bent in the picture](#motion-paths).
- **Resolution.** *Auto* lowers it while playing if the scene is heavy, and draws the full picture when it stops. Exports always have full quality.
- Below the picture are the playback buttons. Click the time to type a timecode or a frame number.
- The other buttons: grid, safe areas for titles, the transparency grid, *Save frame as PNG*.

## Properties

Every property has the same controls:

- **The value.** Drag a number sideways; Shift makes that ten times as fast, Alt or Ctrl ten times finer. Or click it and type. It calculates too: `1920/3`.
- **The stopwatch** turns animation on, and sets a keyframe at the playhead. While it is on, each change makes or updates a keyframe. Turned off, it removes all of them.
- **The arrows and the diamond** go from keyframe to keyframe, and add or remove one here.
- **ƒ** opens an [expression](EXPRESSIONS.md): a line of code that computes the value.
- **Right-click** the name of a property for more: select its keyframes, *Same as Layer* (take the value from another layer from now on), *Copy for Expressions*, *Reset*.

With several layers selected, a change applies to all of them.

## The timeline

- **Bars**: drag to move a layer in time, drag an end to trim it. `[` and `]` bring its start or end to the playhead, Alt with them trims there, Ctrl+Shift+D cuts it in two.
- **Keyframes**: click or draw a frame around several, then drag, copy (Ctrl+C, Ctrl+V pastes at the playhead) or delete them. A click on the name of a property selects all of its keyframes. J and K jump from one to the next.
- **U** shows only what is animated. The search field finds layers by name.
- **Snapping** (the magnet) pulls to the playhead, to markers, to other layers and keyframes, and to the beats of sounds. Hold Alt while you drag the playhead to ignore it.
- **Zoom** with Ctrl+wheel, `=` and `-`, or the slider. Shift+wheel scrolls sideways.
- **Slow motion, freeze, reverse**: see [Time](#time).
- **Frame by frame**: Page Up and Page Down, or Ctrl with the arrow keys; ten frames with Shift.

## Time

**Layer ▸ Time** changes how time runs in a layer: in a video, a sound, a nested composition, particles, a shader or a 3D scene. What is heard goes along with the picture.

| | |
|---|---|
| Reverse (Ctrl+Alt+R) | The layer runs backwards, with all of its keyframes. This works for every layer, and a group takes its members along. Expressions go on forwards |
| Freeze Frame at Playhead | It stands still at the picture that you see |
| Enable Time Remapping (Ctrl+Alt+T) | Gives the layer the property *Time Remap*, with a keyframe at both ends. Its value says which second of the content is shown |

**Time remapping** is for everything in between. Keyframes that are farther apart than their values make slow motion, keyframes that are closer make it fast. Two with the same value are a still picture, and a smaller value after a larger one runs backwards. For a speed ramp, open the graph editor and bend the curve: the steeper it is, the faster it runs.

- To run a whole layer slower or faster, change *Stretch* under **Timing** in the Properties: 200 % takes twice as long.
- To turn around only a part of an animation, select its keyframes and choose *Reverse Keyframes* in the right-click menu.

## Easing and the graph editor

How a value gets from one keyframe to the next is its *easing*. F9 makes both ends soft. Right-click keyframes for the rest: bezier presets, curves such as *back*, *elastic* and *bounce*, springs, steps, hold.

**Shift+F3** opens the graph editor. It draws the values of the selected properties over time. Drag points in time and value, and the handles for the easing; Shift keeps a handle flat. The buttons above it do the same as the menu. *Normalize* draws every curve over its own range, so that a movement of 1000 px and a fade can be compared.

A keyframe that you put between two others changes nothing at first: both parts keep their pace and their curve.

Texts, switches and choices cannot be in between two values. Their keyframes change them in steps.

## Motion paths

A layer with a keyframed position shows its way in the picture: a diamond for every keyframe, and a dot for every frame around the playhead. The farther apart the dots, the faster it moves. Select the layer to change its way:

| | |
|---|---|
| Drag a diamond | Move the layer at the time of this keyframe |
| Alt+click a diamond | Make a curve of a corner, or a corner of a curve |
| Drag the end of a handle | Bend the curve. Alt moves one handle without the other |
| Double-click the line | Add a keyframe there |
| Ctrl+click a diamond | Remove it |

Shift keeps a diamond on one line, and turns handles in steps. The points of drawn paths and masks work the same way.

- **Layer ▸ Orient to Path** (Ctrl+Alt+O) turns a layer the way it moves. Its rotation is added.
- **Animation ▸ Motion Path** makes one smooth curve through all keyframes, or straight lines. *Even Out Speed* moves the keyframes in between in time, until the layer is equally fast everywhere.
- **Plugins ▸ Motion Tools ▸ Move Along a Path** sends layers along a path that you have drawn, or around any other shape. Select them and the shape together.

**Falling layers.** **Plugins ▸ Motion Tools ▸ Fall and Collide** drops the selected layers at the playhead. They land on the other shapes, roll down lines, bounce off each other and pile up. They can also burst apart, fly upwards, or fall one after the other. The movement becomes keyframes, and one undo takes it back. What should stay together has to be in a group. Scripts have the same with more possibilities, from hinges to planets: [`physics()`](SCRIPTING.md#falling-bouncing-piling-up).

## Text

- Eleven font families come with the app and look the same on every computer. Import a font file to use another one.
- **Animator** in the Properties panel lets a text appear letter by letter, word by word or line by line. *Look* says how: typed, faded, rising, sliding, spinning and more; *Order* says where it begins. *Reveal* goes from 0 to 100%. The presets under *Text* set its keyframes.
- **Wrap Width** breaks long lines. **Fit Width** makes a text smaller when it gets too long, so that a title from a setting always fits.
- Size, tracking, line height, colors and the outline can all be animated. The words can change over time as well.

## Effects, masks and mattes

**Effects.** Double-click one in **Effects & Presets**, or drag it onto a layer. They stack: the first in the list is applied first. Drag to reorder, switch single ones off, animate every value. Delete and Ctrl+D act on the one you clicked last. All of them, with their settings, are in the [reference](REFERENCE.md#effects).

**Liquids.** *Fluid* carries a layer away with a swirling flow, like ink in water. Animate *Flow* from or to 0 and the layer takes shape or dissolves; the presets **Flow In** and **Flow Out** do that for you. *Smear* and a *Drift* upwards make smoke of it. On an adjustment layer it stirs everything below, like marbled paper.

**Your own effects.** *Custom GLSL Shader* is an effect with a code editor. `uniform` lines become properties that can be animated. [Effects](SCRIPTING.md#effects) explains the format; the AI Hub can write them for you.

**Presets** make keyframes or expressions at the playhead: entrances, exits, emphasis, loops, text. The result is ordinary animation, free to be changed.

**Masks** cut out parts of a layer. Draw one in mask mode, or use Ctrl+Shift+N. Several masks add, subtract or intersect; edges can be soft; the path can be animated.

**Mattes.** Right-click ▸ **Track Matte** uses the layer above as a stencil: by its transparency or its brightness, or the opposite of either.

**Blending modes** combine a layer with what is below it, from *Multiply* and *Screen* to *Luminosity*.

## 3D

**Layer ▸ New ▸ 3D Scene** makes a layer with its own space: boxes, spheres, text, imported models, lights, particles. The objects are listed in the Properties panel. Each can be moved, turned, scaled and keyframed, and can be the child of another one.

**Objects.** Click one in the viewer and drag it where it should be. Its handles change one number each:

| Handle | |
|---|---|
| Arrows | Move it along one axis |
| Squares | Stretch it along one axis, with Shift along all three |
| Rings | Turn it around one axis, with Shift in steps of 15° |

Lights and groups cannot be seen in the picture, so the viewer shows icons for them. The dashed line of a light ends at its target, which can be dragged as well. The arrow keys, Ctrl+D and Delete act on the selected object. Escape goes back to the layer as a whole: then a drag moves the picture, not the objects in it.

**The camera.** Drag with the 3D camera tool (O) to look around, with Shift to move sideways; the wheel changes the distance. **Layer ▸ Aim 3D Camera at Selected Object** turns it to an object, and from then on it circles around that. Position, target and field of view can be animated. The grid button shows the floor of the scene.

**Textures.** With *Texture*, an object is covered with an image, a video or a composition of the project. Videos and compositions run along and start over at their end. So the screen of a phone in a 3D scene can show an animation that you go on editing in its own composition. They can also be heard, unless you mute the layer. What is transparent in the picture is open.

An object turns white when it gets a texture, because its color tints the picture, and a plane takes the proportions of the picture. Both keep what you have set yourself. For the exact colors of the picture, without light and shade, set the *Material* of the object to *Unlit* and the *Tone Mapping* of the layer to *None*.

**2D layers in space.** **Layer ▸ Put on a 3D Plane** pre-composes the selected layers and shows them on a plane in a new 3D scene. At first everything looks as it did, down to the colors. Now turn the plane with its rings, look around with the camera, or put lights and other objects into the scene. The layers themselves are in a composition of their own now. Double-click the plane to edit them there.

*Bloom* and *Depth of field* are properties of the layer.

A 3D scene is a layer like any other. It takes effects, masks and blending modes, and other layers can be in front of it or behind.

## Sound

Import a sound and drop it into the timeline: the layer shows its waveform. Volume and pan can be animated. Video keeps its own sound; the speaker switch silences it. You can change things while it plays, and hear the difference at once. The slider on the level meter below the viewer sets how loud you hear it, and the speaker next to it mutes it. Neither changes the project or an export.

The studio listens to every sound and finds its **tempo and beats**. They show as ticks on the bar, and dragged things snap to them. From there:

- **Scripts and expressions** follow the music: `audio().pulse()` jumps at each beat, `audio().level("bass")` follows the low tones. See [Sound](SCRIPTING.md#sound).
- The bundled plugin **Music** has presets (*Beat Pulse*, *Bass Shake*), commands (*Cut to the Beat*, *Markers at Beats*) and a spectrum to add.

## Code

Four kinds of scripts live in a project, and the Code panel edits all of them:

| | |
|---|---|
| Scene script | Builds a composition, and rebuilds it with every change while *Live* is on |
| Macro | Runs once, on what is there: rename, distribute, clean up |
| Module | Shared functions and colors, imported by the others |
| Plugin | New effects, commands and panels for the app |

The editor knows the whole API: it completes names, shows descriptions and marks mistakes. The book button opens a summary next to the code.

**By hand and by code.** When you change something in a panel that a script has made, your change wins, and the name of the property turns pink. The next run of the script leaves it alone. Right-click ▸ **Back to the Script** gives the property back, *Reset edits* at the top of the Properties panel all of them. **Layer ▸ Detach from Script** makes layers independent.

**Composition ▸ Edit Composition as Code** writes out everything in a composition, also what was made by hand, and reads it back.

Scripts run in a sandbox without access to files, the network or the app. [Security](SECURITY.md) has the details.

## AI

Open the AI Hub with **Ctrl+J**. It works with Claude, OpenAI, Gemini, Replicate, Runway and any server with an OpenAI-compatible API. You bring your own access; **AI ▸ AI Services and Keys** says how for each, and stores keys safely.

- **Scenes** from a description, as a script that you can read, change and run again.
- **Animation** for selected layers, as ordinary keyframes.
- **Effects** as shaders with settings.
- **Code**: explain, change or repair a script. You see the difference before it is applied.
- **Images, sounds, music and video**, put into the project as files.

Nothing is sent before you press Send, and the box under the message shows what goes along. More in [AI Hub](AI_HUB.md).

## Plugins

**Plugins ▸ Manage Plugins** lists what comes with the app. Switch on what you need:

| Plugin | Adds |
|---|---|
| Looks | Effects: line art, oil paint, light leaks, heat haze, frosted glass, long shadows, mirrors |
| Motion Tools | Stagger, sequence and arrange many layers at once, send them along a path, or let them fall and collide; presets, easings and expression functions |
| Music | Layers that follow the beat or the bass, cuts on the beat, sound shown as bars |
| HUD Parts | Dials, progress rings, level bars, gears and callouts that animate by themselves |
| Subtitles | SRT and VTT files to text layers and back |
| Charts from Data | Bar and line charts from CSV and JSON files |
| Web Export | Movement of layers as CSS animations, or as numbers for your own code |

To install another one, drop its file on the window. To write one, see the [Plugin SDK](PLUGIN_SDK.md). A project carries the plugins that it uses.

## Export

**File ▸ Export** (Ctrl+M) opens the settings, for the work area, the whole composition or a range.

| Format | Codecs | Transparency |
|---|---|---|
| MP4 | H.264, HEVC, AV1 | no |
| MOV | H.264, HEVC; ProRes with FFmpeg | ProRes 4444, on the desktop |
| WebM | VP9, AV1, VP8 | yes |
| GIF | | yes |
| PNG sequence | | yes |
| JPEG sequence | | no |
| WAV | sound only | |

- Any size up to 8192 pixels and any frame rate, whatever the composition has. *Motion blur* mixes several moments into each frame.
- **Render** starts at once. **Add to Queue** collects jobs, to be rendered one after another. You can go on working: a render uses the project as it was when it was added.
- The desktop app asks where to save, and writes while it renders, so long films need little memory. A browser downloads the finished file.
- **Encoders.** The one built into the app uses the graphics chip where it can. If FFmpeg is installed, the desktop app offers it too. Which codecs are available depends on the system; the dialog marks those that are not.

## When something is wrong

| | |
|---|---|
| A script does not run | The Console says why, and a click on the message goes to the line |
| Red marks in the code, but it runs | The editor checks types. Its remarks are hints, not errors |
| A layer is not there | Look at the playhead and the bar, the eye, *Opacity*, the solo switches of others, and whether it is covered |
| An animation starts too late | Times in scripts count from the start of the composition, keyframes from the start of their layer |
| Playback stutters | Lower the preview resolution above the picture. The number at the bottom right is the time per frame. Exports are not affected |
| "Missing media" | Put the file back, or next to the project, and open the project again. Or replace it in the Project panel |
| MP4 cannot be encoded | Browsers on Linux often lack the codec. Choose WebM, or use the desktop app with FFmpeg |
| The picture stays black | The app needs WebGL 2. Check that the browser may use the graphics chip |
| "The graphics driver is starting again" | Nothing is lost: the picture returns after a second, and a render goes on where it was. When it happens often, update the driver |
