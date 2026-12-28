# Reference

Every layer, property, effect, 3D object, easing, font and command, by the names that code uses. This page is written from the application itself, so it has what the application has.

[Layers](#layers) · [3D objects](#3d-objects) · [Effects](#effects) · [Easings](#easings) · [Blend modes](#blend-modes) · [Fonts](#fonts) · [Commands and shortcuts](#commands-and-shortcuts)

## Using the names

| Where | How |
| --- | --- |
| Scene script | `scene.create("text", { fontSize: 120 })`, `layer.set({ … })`, `animate(layer, { fontSize: 200 })`, `layer.effect("blur", { amount: 8 })` |
| Expression | `thisComp.layer("Title").props.fontSize`, `thisComp.layer("Title").effect("Gaussian Blur")("amount")` |
| Project file | `props.fontSize`, `transform.rotation`, `effects.<id>.amount` |

- Percentages are factors: 1 is 100 %, also where the app shows a % sign.
- Colors are `"#RRGGBB"` or `"#RRGGBBAA"`. In scripts, CSS colors and `hsl()`, `rgb()` work too.
- Numbers, points, colors and paths move from one keyframe to the next. Texts, switches and choices change at the keyframe.
- Where a range is given, values outside of it count as its nearest end.

## Layers

Every layer has these:

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `anchor` | Anchor Point | [x, y] px | `[0,0]` |
| `position` | Position | [x, y] px. In a script, x and y as well. Starts in the middle of the composition. |  |
| `scale` | Scale | [x, y] | `[1,1]` |
| `rotation` | Rotation | degrees | `0` |
| `opacity` | Opacity | 0 … 1 | `1` |
| `skew` | Skew | -85 … 85 degrees | `0` |
| `skewAxis` | Skew Axis | degrees | `0` |
| `depth` | Depth (Z) | px. 2.5D depth used by camera layers for parallax. | `0` |

Scripts also understand short names:

| Name | Is |
| --- | --- |
| `x` `y` `z` | Position and depth |
| `scaleX` `scaleY` `anchorX` `anchorY` | One direction |
| `width` `height` | The two parts of `size` |
| `radius` | Radius of a circle, corner radius of a rectangle, outer radius of a polygon or star |
| `sides` | `points` of a polygon |
| `color` | `fill` of shapes and text, `tint` of images and videos |
| `fill: false` | No fill |
| `stroke` | A color, or `{ color, width, dash, gap }` |
| `gradient` | A list of two to five colors, or `{ type, colors, angle, offset, start, end }` |
| `points` `closed` | A path as a list of points |
| `d` | A path in SVG notation |

### Shape

`circle` `ellipse` `rect` `square` `polygon` `star` `line` `path` — Vector rectangle, ellipse, polygon, star or bezier path. A corner radius belongs to rectangles, points to polygons and stars, and so on: the app shows what the shape has.

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| **Geometry** |  |  |  |
| `shape` | Shape | `rectangle` `ellipse` `polygon` `star` `path` | `rectangle` |
| `size` | Size | [x, y] px | `[240,240]` |
| `cornerRadius` | Corner Radius | from 0 px | `0` |
| `points` | Points | 2 … 100 | `5` |
| `outerRadius` | Outer Radius | from 0 px | `120` |
| `innerRadius` | Inner Radius | from 0 px | `55` |
| `roundness` | Roundness | -1 … 1 | `0` |
| `path` | Path | path |  |
| **Fill** |  |  |  |
| `fillEnabled` | Fill | `true` `false` | `true` |
| `fillType` | Fill Type | `solid` `linear` `radial` | `solid` |
| `gradientCount` | Colors | 2 … 5. How many colors the gradient has. They are evenly spread. No keyframes. | `2` |
| `fill` | Fill Color | color | `#00E5FF` |
| `fill2` | Color 2 | color | `#7C4DFF` |
| `fill3` | Color 3 | color | `#FF4FA3` |
| `fill4` | Color 4 | color | `#FFB547` |
| `fill5` | Color 5 | color | `#FFF3C4` |
| `gradientAngle` | Gradient Angle | degrees. 0 runs to the right, 90 down. | `0` |
| `gradientOffset` | Gradient Offset | -100 … 100. Moves the colors along. 200 % is a full round. | `0` |
| `gradientFit` | Fit to Shape | `true` `false` | `true` |
| `gradientStart` | Gradient Start | [x, y] px | `[-120,0]` |
| `gradientEnd` | Gradient End | [x, y] px | `[120,0]` |
| `fillOpacity` | Fill Opacity | 0 … 1 | `1` |
| **Stroke** |  |  |  |
| `strokeEnabled` | Stroke | `true` `false` | `false` |
| `stroke` | Stroke Color | color | `#FFFFFF` |
| `strokeWidth` | Stroke Width | from 0 px | `6` |
| `strokeOpacity` | Stroke Opacity | 0 … 1 | `1` |
| `lineJoin` | Line Join | `miter` `round` `bevel` | `round` |
| `lineCap` | Line Cap | `butt` `round` `square` | `round` |
| `dash` | Dash | from 0 px | `0` |
| `gap` | Gap | from 0 px | `0` |
| `dashOffset` | Dash Offset | px | `0` |
| **Trim Paths** |  |  |  |
| `trimStart` | Trim Start | 0 … 1 | `0` |
| `trimEnd` | Trim End | 0 … 1 | `1` |
| `trimOffset` | Trim Offset | -10 … 10 | `0` |
| **Repeater** |  |  |  |
| `repeatCount` | Copies | 1 … 500 | `1` |
| `repeatOffset` | Copy Offset | [x, y] px | `[0,0]` |
| `repeatRotation` | Copy Rotation | degrees | `0` |
| `repeatScale` | Copy Scale | [x, y] | `[1,1]` |
| `repeatEndOpacity` | End Opacity | 0 … 1 | `1` |

### Text

`text` — Styled text that can appear letter by letter, word by word or line by line.

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| **Text** |  |  |  |
| `text` | Text | text | `"NEXUS"` |
| `font` | Font | font. A bundled or installed family, or an imported font file. | `Inter` |
| `fontSize` | Font Size | from 1 px | `96` |
| `fontWeight` | Weight | `300` `400` `500` `600` `700` `800` `900` | `700` |
| `fontStyle` | Style | `normal` `italic` | `normal` |
| `align` | Align | `left` `center` `right`. The layer position is the left edge, the middle or the right edge of the text. | `center` |
| `textCase` | Case | `none` `upper` `lower` | `none` |
| `fill` | Fill Color | color | `#FFFFFF` |
| `letterSpacing` | Tracking | px | `0` |
| `lineHeight` | Line Height | 0.5 … 4 | `1.15` |
| `wrapWidth` | Wrap Width | from 0 px. 0 disables wrapping. | `0` |
| `fitWidth` | Fit Width | from 0 px. Shrinks the text when it is wider than this. 0 turns it off. | `0` |
| **Stroke** |  |  |  |
| `strokeEnabled` | Stroke | `true` `false` | `false` |
| `stroke` | Stroke Color | color | `#000000` |
| `strokeWidth` | Stroke Width | from 0 px | `4` |
| **Animator** |  |  |  |
| `reveal` | Reveal | 0 … 1. How much of the text has appeared. Animate it from 0 to 1 with linear easing: every letter, word or line eases by itself. Back to 0 lets it leave again. | `1` |
| `revealMode` | Reveal By | `characters` `words` `lines` | `characters` |
| `revealStyle` | Look | `type` `fade` `rise` `drop` `slide` `zoom` `pop` `spin`. How each letter, word or line appears. | `type` |
| `revealOverlap` | Overlap | 0 … 1. 0: one after another, 1: all at once. | `0.6` |
| `revealOrder` | Order | `forward` `backward` `center` `edges` `random` | `forward` |
| `revealAmount` | Amount | from 0. Strength of the movement. | `1` |
| `revealClip` | Clip to Lines | `true` `false`. Letters come out from behind the edge of their line. | `false` |

### Solid

`solid` — Flat color rectangle (backgrounds, mattes).

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `color` | Color | color | `#1B1F2A` |
| `size` | Size | [x, y] px. Starts with the size of the composition. |  |

### Image

`image` — Still image footage. Needs `asset`, the name of a picture in the project.

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `tint` | Tint | color | `#FFFFFF` |

### Video

`video` — Video footage (with audio). Needs `asset`, the name of a video in the project.

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| **Audio** |  |  |  |
| `volume` | Volume | 0 … 2 | `1` |
| **Video** |  |  |  |
| `loop` | Loop | `true` `false` | `false` |
| `tint` | Tint | color | `#FFFFFF` |

### Audio

`audio` — Audio track. Needs `asset`, the name of a sound in the project.

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `volume` | Volume | 0 … 2 | `1` |
| `pan` | Pan | -1 … 1 | `0` |
| `loop` | Loop | `true` `false` | `false` |

### Null Object

`null` — Invisible controller for parenting and expressions.

### Group

`group` — Groups layers: shared transform, opacity, blend mode, masks and effects. Made with `scene.group(name, layers)`.

### Composition

`precomp` — Nested composition (precomp). Needs `composition`, the name of another composition.

### Adjustment Layer

`adjustment` — Applies its effects to all layers below it.

### Shader

`shader` — Procedural GLSL generator (Shadertoy compatible). Every uniform with an `// @param` comment is a property as well.

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `code` | GLSL Code | GLSL |  |
| `size` | Size | [x, y] px. Starts with the size of the composition. |  |

### Particles

`particles` — Deterministic GPU particle emitter.

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| **Emitter** |  |  |  |
| `emitterShape` | Emitter Shape | `point` `line` `circle` `ring` `rectangle` | `point` |
| `emitterSize` | Emitter Size | [x, y] px | `[200,200]` |
| `rate` | Birth Rate | from 0 /s | `60` |
| `burst` | Initial Burst | from 0 | `0` |
| `maxParticles` | Max Particles | 1 … 50000. No keyframes. | `3000` |
| `seed` | Random Seed | number. No keyframes. | `1` |
| `prewarm` | Pre-warm | 0 … 30 s. No keyframes. | `0` |
| **Particle** |  |  |  |
| `lifetime` | Life | from 0.01 s | `2.5` |
| `lifetimeRandom` | Life Random | 0 … 1 | `0.3` |
| `speed` | Velocity | px/s | `220` |
| `speedRandom` | Velocity Random | 0 … 1 | `0.4` |
| `direction` | Direction | degrees | `-90` |
| `spread` | Spread | 0 … 360 degrees | `360` |
| **Physics** |  |  |  |
| `gravity` | Gravity | [x, y] px/s² | `[0,120]` |
| `drag` | Drag | 0 … 10 | `0.3` |
| `turbulence` | Turbulence | from 0 | `0` |
| `turbulenceScale` | Turbulence Scale | 0.0001 … 0.1 | `0.006` |
| **Appearance** |  |  |  |
| `particleShape` | Shape | `circle` `glow` `square` `star` `spark` `ring` | `glow` |
| `size` | Birth Size | from 0 px | `14` |
| `sizeEnd` | Death Size | from 0 px | `2` |
| `sizeRandom` | Size Random | 0 … 1 | `0.4` |
| `color` | Birth Color | color | `#00E5FF` |
| `colorEnd` | Death Color | color | `#7C4DFF` |
| `opacityStart` | Birth Opacity | 0 … 1 | `1` |
| `opacityEnd` | Death Opacity | 0 … 1 | `0` |
| `spin` | Rotation Speed | °/s | `0` |
| `particleBlend` | Particle Blend | `normal` `add` `screen` | `add` |
| `alignToVelocity` | Align to Motion | `true` `false` | `false` |

### 3D Scene

`scene3d` — Three.js scene with meshes, 3D text, models, lights and camera. Its objects are [below](#3d-objects). At the standard camera the picture is about 6 units high.

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| **Scene** |  |  |  |
| `size` | Render Size | [x, y] px. Starts with the size of the composition. No keyframes. |  |
| `background` | Background | color | `#00000000` |
| **Camera** |  |  |  |
| `cameraPosition` | Camera Position | [x, y, z] | `[0,1.2,7]` |
| `cameraTarget` | Camera Target | [x, y, z] | `[0,0,0]` |
| `fov` | Field of View | 5 … 150 ° | `45` |
| `cameraRoll` | Camera Roll | degrees | `0` |
| `orbit` | Auto Orbit | `true` `false` | `false` |
| `orbitSpeed` | Orbit Speed | °/s | `20` |
| **Lighting** |  |  |  |
| `environment` | Lighting Preset | `none` `studio` `sunset` `night` `neon` | `studio` |
| `ambientColor` | Ambient Color | color | `#ffffff` |
| `ambientIntensity` | Ambient Intensity | 0 … 10 | `0.35` |
| `shadows` | Shadows | `true` `false` | `true` |
| **Rendering** |  |  |  |
| `exposure` | Exposure | 0 … 8 | `1` |
| `toneMapping` | Tone Mapping | `aces` `agx` `neutral` `none` | `aces` |
| **Post FX** |  |  |  |
| `bloomStrength` | Bloom | 0 … 5 | `0` |
| `bloomRadius` | Bloom Radius | 0 … 1 | `0.4` |
| `bloomThreshold` | Bloom Threshold | 0 … 1 | `0.75` |
| `dof` | Depth of Field | `true` `false` | `false` |
| `dofFocus` | Focus Distance | from 0.1 | `7` |
| `dofAperture` | Aperture | 0 … 0.1 | `0.004` |
| **Atmosphere** |  |  |  |
| `fog` | Fog | `true` `false` | `false` |
| `fogColor` | Fog Color | color | `#0b0d12` |
| `fogDensity` | Fog Density | 0 … 1 | `0.05` |

### Camera

`camera` — 2.5D camera: pans, zooms and rotates the composition with depth parallax.

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `zoom` | Zoom | from 0.01 | `1` |
| `perspective` | Focal Length | from 0 px. 0 disables depth parallax. | `1200` |

## 3D objects

In a script: `const stage = scene.create("scene3d"); stage.object("box", { size: [1, 1, 1] })`.

Lengths are in units of the 3D scene. Lights have a `position`; everything else has these:

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `position` | Position | [x, y, z] | `[0,0,0]` |
| `rotation` | Rotation | [x, y, z] degrees | `[0,0,0]` |
| `scale` | Scale | [x, y, z] | `[1,1,1]` |
| `spin` | Spin (°/s) | [x, y, z]. Continuous rotation speed per axis. | `[0,0,0]` |

### Materials

For `box` `sphere` `plane` `cylinder` `cone` `torus` `torusKnot` `icosahedron` `capsule` `text3d`:

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| **Material** |  |  |  |
| `material` | Material | `standard` `physical` `toon` `normal` `basic` | `standard` |
| `color` | Color | color | `#00E5FF` |
| `metalness` | Metalness | 0 … 1 | `0.2` |
| `roughness` | Roughness | 0 … 1 | `0.35` |
| `emissive` | Emissive | color | `#000000` |
| `emissiveIntensity` | Emissive Intensity | 0 … 50 | `1` |
| `opacity` | Opacity | 0 … 1 | `1` |
| `transmission` | Transmission | 0 … 1 | `0` |
| `wireframe` | Wireframe | `true` `false` | `false` |
| `flatShading` | Flat Shading | `true` `false` | `false` |
| `map` | Texture | image or video or composition from the project, by name. A picture, a video or a composition on the surface. Videos and compositions run with the layer, with their sound, and start over at their end. The color of the object tints it. |  |
| **Shadows** |  |  |  |
| `castShadow` | Cast Shadows | `true` `false` | `true` |
| `receiveShadow` | Receive Shadows | `true` `false` | `true` |

### 3D: Box

`box`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `size` | Size | [x, y, z] | `[1.6,1.6,1.6]` |
| `bevel` | Bevel Radius | 0 … 1. No keyframes. | `0.08` |

### 3D: Sphere

`sphere`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `radius` | Radius | from 0.001 | `1` |
| `segments` | Segments | 3 … 256. No keyframes. | `48` |

### 3D: Plane

`plane`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `size` | Size | [x, y] | `[4,4]` |

### 3D: Cylinder

`cylinder`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `radiusTop` | Top Radius | from 0 | `0.8` |
| `radiusBottom` | Bottom Radius | from 0 | `0.8` |
| `height` | Height | from 0.001 | `2` |

### 3D: Cone

`cone`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `radius` | Radius | from 0.001 | `1` |
| `height` | Height | from 0.001 | `2` |

### 3D: Torus

`torus`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `radius` | Radius | from 0.001 | `1.1` |
| `tube` | Tube | from 0.001 | `0.38` |

### 3D: Torus Knot

`torusKnot`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `radius` | Radius | from 0.001 | `1` |
| `tube` | Tube | from 0.001 | `0.3` |
| `p` | P | number. No keyframes. | `2` |
| `q` | Q | number. No keyframes. | `3` |

### 3D: Icosahedron

`icosahedron`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `radius` | Radius | from 0.001 | `1.2` |
| `detail` | Detail | 0 … 6. No keyframes. | `0` |

### 3D: Capsule

`capsule`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `radius` | Radius | from 0.001 | `0.6` |
| `length` | Length | from 0 | `1.4` |

### 3D: Text

`text3d`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `text` | Text | text | `"NEXUS"` |
| `font` | Font | font. A bundled family or an imported TTF, OTF or WOFF font. | `Inter` |
| `size` | Size | from 0.01 | `1` |
| `depth` | Extrude Depth | from 0 | `0.25` |
| `bevel` | Bevel | `true` `false` | `true` |
| `align` | Align | `left` `center` `right` | `center` |

### 3D: Model (GLTF)

`model`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| **Model** |  |  |  |
| `asset` | Model (GLTF/GLB) | model from the project, by name |  |
| `clip` | Animation Clip | text | `""` |
| `clipSpeed` | Clip Speed | number | `1` |
| **Material** |  |  |  |
| `opacity` | Opacity | 0 … 1 | `1` |
| **Shadows** |  |  |  |
| `castShadow` | Cast Shadows | `true` `false` | `true` |
| `receiveShadow` | Receive Shadows | `true` `false` | `true` |

### 3D: Particles

`particles3d`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `count` | Count | 1 … 200000. No keyframes. | `2000` |
| `spread` | Spread | from 0 | `6` |
| `size` | Point Size | from 0.001 | `0.05` |
| `color` | Color | color | `#00E5FF` |
| `color2` | Color 2 | color | `#7C4DFF` |
| `speed` | Swirl Speed | number | `0.3` |
| `distribution` | Distribution | `sphere` `cube` `galaxy` `ring` | `sphere` |
| `seed` | Seed | number. No keyframes. | `7` |

### 3D: Group

`group` — Moves, turns and scales the objects in it.

### 3D: Point Light

`pointLight`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `color` | Color | color | `#ffffff` |
| `intensity` | Intensity | 0 … 1000 | `3` |
| `castShadow` | Cast Shadows | `true` `false` | `true` |
| `distance` | Range | from 0 | `0` |

### 3D: Directional Light

`directionalLight`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `color` | Color | color | `#ffffff` |
| `intensity` | Intensity | 0 … 1000 | `3` |
| `castShadow` | Cast Shadows | `true` `false` | `true` |
| `target` | Target | [x, y, z] | `[0,0,0]` |

### 3D: Spot Light

`spotLight`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `color` | Color | color | `#ffffff` |
| `intensity` | Intensity | 0 … 1000 | `3` |
| `castShadow` | Cast Shadows | `true` `false` | `true` |
| `target` | Target | [x, y, z] | `[0,0,0]` |
| `angle` | Cone Angle | 1 … 89 degrees | `30` |
| `penumbra` | Penumbra | 0 … 1 | `0.4` |

## Effects

The effects of a layer run from top to bottom.

| Category | Effects |
| --- | --- |
| Blur & Sharpen | [Gaussian Blur](#gaussian-blur), [Directional Motion Blur](#directional-motion-blur), [Radial Blur (Spin)](#radial-blur-spin), [Zoom Blur](#zoom-blur), [Tilt-Shift (Lens Blur)](#tilt-shift-lens-blur), [Sharpen](#sharpen) |
| Light & Glow | [Glow](#glow), [Bloom](#bloom), [Drop Shadow](#drop-shadow), [Light Rays (God Rays)](#light-rays-god-rays), [Lens Flare](#lens-flare), [Stroke / Outline](#stroke--outline) |
| Color | [Color Grading](#color-grading), [Hue / Saturation](#hue--saturation), [Fill (Color Overlay)](#fill-color-overlay), [Gradient Overlay](#gradient-overlay), [Color Look (Presets)](#color-look-presets), [Gradient Map](#gradient-map), [Vignette](#vignette), [Levels](#levels) |
| Distort | [Chromatic Aberration](#chromatic-aberration), [Turbulent Displace](#turbulent-displace), [Fluid](#fluid), [Displacement Map](#displacement-map), [Wave Warp](#wave-warp), [Bulge / Pinch](#bulge--pinch), [Twirl](#twirl), [Shockwave / Ripple](#shockwave--ripple), [Lens Distortion](#lens-distortion), [Pixelate / Mosaic](#pixelate--mosaic), [Digital Glitch](#digital-glitch) |
| Stylize | [CRT / Scanlines](#crt--scanlines), [Halftone](#halftone), [Posterize](#posterize), [Kaleidoscope](#kaleidoscope) |
| Noise & Grain | [Film Grain](#film-grain), [Old Film](#old-film), [Noise](#noise) |
| Keying | [Chroma Key (Green Screen)](#chroma-key-green-screen), [Luma Key](#luma-key) |
| Transition | [Linear Wipe](#linear-wipe), [Radial Wipe](#radial-wipe), [Noise Dissolve](#noise-dissolve) |
| Custom | [Custom GLSL Shader](#custom-glsl-shader) |

### Gaussian Blur

`blur`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `amount` | Blurriness | from 0 px | `12` |
| `dimensions` | Dimensions | `both` `horizontal` `vertical` | `both` |
| `quality` | Quality | 1 … 10. No keyframes. | `4` |
| `repeatEdges` | Repeat Edge Pixels | `true` `false`. Keeps the edges of a photo or a video closed: its outermost pixels go on beyond them. | `false` |

### Directional Motion Blur

`directionalBlur`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `angle` | Direction | degrees | `0` |
| `distance` | Blur Length | from 0 px | `30` |
| `repeatEdges` | Repeat Edge Pixels | `true` `false`. Keeps the edges of a photo or a video closed: its outermost pixels go on beyond them. | `false` |

### Radial Blur (Spin)

`radialBlur`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `angle` | Angle | degrees | `20` |
| `center` | Center | [x, y]. Normalized (0..1) within the layer bounds. | `[0.5,0.5]` |
| `radius` | Radius | px. -1 = infinite. | `-1` |
| `repeatEdges` | Repeat Edge Pixels | `true` `false`. Keeps the edges of a photo or a video closed: its outermost pixels go on beyond them. | `false` |

### Zoom Blur

`zoomBlur`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `strength` | Strength | 0 … 1 | `0.15` |
| `center` | Center | [x, y]. Normalized (0..1) within the layer bounds. | `[0.5,0.5]` |
| `innerRadius` | Inner Radius | from 0 px | `0` |
| `repeatEdges` | Repeat Edge Pixels | `true` `false`. Keeps the edges of a photo or a video closed: its outermost pixels go on beyond them. | `false` |

### Tilt-Shift (Lens Blur)

`tiltShift`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `blur` | Blur | from 0 px | `60` |
| `gradientBlur` | Focus Falloff | from 0 px | `600` |
| `start` | Focus Line Start | [x, y] | `[0,0.5]` |
| `end` | Focus Line End | [x, y] | `[1,0.5]` |
| `repeatEdges` | Repeat Edge Pixels | `true` `false`. Keeps the edges of a photo or a video closed: its outermost pixels go on beyond them. | `true` |

### Sharpen

`sharpen`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `amount` | Amount | 0 … 5 | `0.5` |

### Glow

`glow`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `distance` | Radius | 1 … 60 px. No keyframes. | `18` |
| `outerStrength` | Outer Strength | 0 … 20 | `2.5` |
| `innerStrength` | Inner Strength | 0 … 20 | `0` |
| `color` | Color | color | `#00E5FF` |
| `alpha` | Opacity | 0 … 1 | `1` |
| `knockout` | Glow Only | `true` `false` | `false` |

### Bloom

`bloom`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `threshold` | Threshold | 0 … 1 | `0.45` |
| `intensity` | Intensity | 0 … 10 | `1.4` |
| `blur` | Radius | 0 … 60 px | `10` |
| `brightness` | Brightness | 0 … 3 | `1` |

### Drop Shadow

`dropShadow`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `offset` | Offset | [x, y] px | `[10,14]` |
| `color` | Color | color | `#000000` |
| `alpha` | Opacity | 0 … 1 | `0.55` |
| `blur` | Softness | 0 … 60 px | `8` |
| `shadowOnly` | Shadow Only | `true` `false` | `false` |

### Light Rays (God Rays)

`lightRays`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `angle` | Angle | degrees | `30` |
| `gain` | Gain | 0 … 1 | `0.55` |
| `lacunarity` | Detail | 0 … 5 | `2.6` |
| `parallel` | Parallel Rays | `true` `false` | `true` |
| `center` | Source (when not parallel) | [x, y]. Normalized (0..1) within the layer bounds. | `[0.5,0.5]` |
| `alpha` | Opacity | 0 … 1 | `1` |
| `speed` | Animation Speed | number | `0.3` |
| `color` | Light Color | color | `#FFF4D6` |

### Lens Flare

`lensFlare`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `center` | Flare Center | [x, y]. Normalized (0..1) within the layer bounds. | `[0.5,0.5]` |
| `intensity` | Intensity | 0 … 5 | `1` |
| `color` | Color | color | `#FFD38A` |
| `streak` | Anamorphic Streak | 0 … 2 | `0.6` |

### Stroke / Outline

`outline`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `thickness` | Thickness | 0 … 30 px | `4` |
| `color` | Color | color | `#FFFFFF` |
| `alpha` | Opacity | 0 … 1 | `1` |

### Color Grading

`colorGrade`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `exposure` | Exposure | -5 … 5 EV | `0` |
| `contrast` | Contrast | 0 … 3 | `1` |
| `saturation` | Saturation | 0 … 3 | `1` |
| `vibrance` | Vibrance | -1 … 1 | `0` |
| `temperature` | Temperature | -1 … 1 | `0` |
| `tint` | Tint | -1 … 1 | `0` |
| `lift` | Lift (Shadows) | color | `#808080` |
| `gamma` | Gamma (Midtones) | color | `#808080` |
| `gain` | Gain (Highlights) | color | `#808080` |
| `mix` | Mix | 0 … 1 | `1` |

### Hue / Saturation

`hueSaturation`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `hue` | Hue | -180 … 180 degrees | `0` |
| `saturation` | Saturation | -1 … 1 | `0` |
| `lightness` | Lightness | -1 … 1 | `0` |
| `colorize` | Colorize | `true` `false` | `false` |
| `alpha` | Mix | 0 … 1 | `1` |

### Fill (Color Overlay)

`fill`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `color` | Color | color | `#7C4DFF` |
| `alpha` | Opacity | 0 … 1 | `1` |

### Gradient Overlay

`gradientOverlay`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `kind` | Type | `linear` `radial` | `linear` |
| `count` | Colors | 2 … 5. How many colors the gradient has. They are evenly spread. No keyframes. | `2` |
| `color1` | Color 1 | color | `#00E5FF` |
| `color2` | Color 2 | color | `#7C4DFF` |
| `color3` | Color 3 | color | `#FF4FA3` |
| `color4` | Color 4 | color | `#FFB547` |
| `color5` | Color 5 | color | `#FFF3C4` |
| `angle` | Angle | degrees. 0 runs to the right, 90 down. | `0` |
| `offset` | Offset | -100 … 100. Moves the colors along. 200 % is a full round. | `0` |
| `size` | Size | 0.01 … 100 | `1` |
| `center` | Center | [x, y]. Normalized (0..1) within the layer bounds. | `[0.5,0.5]` |
| `mix` | Opacity | 0 … 1 | `1` |

### Color Look (Presets)

`colorLook`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `look` | Look | `grayscale` `sepia` `vintage` `polaroid` `kodachrome` `technicolor` `negative` `night` `lsd` | `grayscale` |
| `amount` | Amount | 0 … 1 | `1` |

### Gradient Map

`gradientMap`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `shadows` | Shadows | color | `#120A3A` |
| `midtones` | Midtones | color | `#C1279B` |
| `highlights` | Highlights | color | `#FFE6A8` |
| `mix` | Mix | 0 … 1 | `1` |

### Vignette

`vignette`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `amount` | Amount | 0 … 1 | `0.6` |
| `size` | Size | 0 … 1.5 | `0.55` |
| `softness` | Softness | 0.01 … 1 | `0.45` |
| `color` | Color | color | `#000000` |

### Levels

`levels`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `inBlack` | Input Black | 0 … 1 | `0` |
| `inWhite` | Input White | 0 … 1 | `1` |
| `gamma` | Gamma | 0.1 … 5 | `1` |
| `outBlack` | Output Black | 0 … 1 | `0` |
| `outWhite` | Output White | 0 … 1 | `1` |

### Chromatic Aberration

`chromaticAberration`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `amount` | Amount | from 0 px | `6` |
| `radial` | Radial (Lens) | `true` `false` | `true` |
| `angle` | Angle | degrees. Used when not radial. | `0` |

### Turbulent Displace

`turbulentDisplace`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `amount` | Amount | from 0 px | `24` |
| `size` | Size | from 1 px | `120` |
| `complexity` | Complexity | 1 … 8 | `3` |
| `evolution` | Evolution Speed | number | `0.6` |
| `seed` | Seed | number | `1` |
| `repeatEdges` | Repeat Edge Pixels | `true` `false`. Keeps the edges of a photo or a video closed: its outermost pixels go on beyond them. | `false` |

### Fluid

`fluid` — Carries the layer away with a swirling flow, like ink in water or smoke. Animate Flow from or to 0 to let it take shape or dissolve.

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `amount` | Flow | from 0 px. How far the layer is carried at most. 0 leaves it as it is. | `200` |
| `size` | Size of Swirls | from 1 px | `260` |
| `detail` | Detail | 1 … 6. How much smaller swirls there are in the large ones. | `3` |
| `smear` | Smear | 0 … 1. Draws what flows out into veils. | `0.3` |
| `loss` | Dissolve | 0 … 1. Thins out what has come far. 100% leaves nothing. | `0` |
| `drift` | Drift | [x, y] px. Where everything goes besides: upwards for smoke, downwards for paint. | `[0,0]` |
| `evolution` | Evolution Speed | number. How fast swirls form and vanish. | `0.5` |
| `seed` | Seed | number | `1` |
| `repeatEdges` | Repeat Edge Pixels | `true` `false`. Keeps the edges of a photo or a video closed: its outermost pixels go on beyond them. | `false` |

### Displacement Map

`displacementMap`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `map` | Map | image or video or composition from the project, by name. Red moves the layer to the side, green up and down; medium gray and transparent parts leave it where it is. |  |
| `scale` | Max Displacement | [x, y] px | `[30,30]` |
| `offset` | Map Offset | [x, y] | `[0,0]` |
| `repeatEdges` | Repeat Edge Pixels | `true` `false`. Keeps the edges of a photo or a video closed: its outermost pixels go on beyond them. | `false` |

### Wave Warp

`waveWarp`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `amplitude` | Wave Height | px | `12` |
| `wavelength` | Wave Width | from 1 px | `90` |
| `direction` | Direction | degrees | `90` |
| `speed` | Wave Speed | number | `1` |
| `repeatEdges` | Repeat Edge Pixels | `true` `false`. Keeps the edges of a photo or a video closed: its outermost pixels go on beyond them. | `false` |

### Bulge / Pinch

`bulge`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `center` | Center | [x, y]. Normalized (0..1) within the layer bounds. | `[0.5,0.5]` |
| `radius` | Radius | from 0 px | `260` |
| `strength` | Strength | -1 … 1 | `0.6` |

### Twirl

`twirl`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `center` | Center | [x, y]. Normalized (0..1) within the layer bounds. | `[0.5,0.5]` |
| `radius` | Radius | from 0 px | `300` |
| `angle` | Angle | degrees | `180` |

### Shockwave / Ripple

`shockwave`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `center` | Center | [x, y]. Normalized (0..1) within the layer bounds. | `[0.5,0.5]` |
| `amplitude` | Amplitude | from 0 | `24` |
| `wavelength` | Wavelength | from 1 | `140` |
| `radius` | Max Radius | number. -1 = unlimited. | `-1` |
| `speed` | Speed | px/s | `600` |
| `brightness` | Brightness | 0 … 3 | `1` |

### Lens Distortion

`lensDistortion`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `amount` | Curvature | -1 … 1 | `0.25` |
| `zoom` | Zoom | 0.2 … 3 | `1` |

### Pixelate / Mosaic

`pixelate`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `size` | Cell Size | from 1 px | `12` |

### Digital Glitch

`glitch`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `slices` | Slices | 2 … 60 | `10` |
| `offset` | Displacement | from 0 px | `60` |
| `direction` | Direction | degrees | `0` |
| `rate` | Glitch Rate | 0 … 60 /s. How often the glitch pattern changes. | `12` |
| `red` | Red Offset | [x, y] px | `[6,0]` |
| `blue` | Blue Offset | [x, y] px | `[-6,0]` |
| `intensity` | Intensity | 0 … 1 | `1` |

### CRT / Scanlines

`crt`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `curvature` | Curvature | 0 … 10 | `2` |
| `lineWidth` | Line Width | 0 … 10 | `2` |
| `lineContrast` | Line Contrast | 0 … 1 | `0.35` |
| `noise` | Noise | 0 … 1 | `0.2` |
| `vignetting` | Vignetting | 0 … 1 | `0.3` |

### Halftone

`halftone`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `scale` | Dot Scale | 0.2 … 10 | `1` |
| `angle` | Angle | degrees | `5` |
| `grayscale` | Grayscale | `true` `false` | `true` |

### Posterize

`posterize`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `levels` | Levels | 2 … 64 | `6` |

### Kaleidoscope

`kaleidoscope`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `segments` | Segments | 2 … 32 | `8` |
| `rotation` | Rotation | degrees | `0` |
| `center` | Center | [x, y]. Normalized (0..1) within the layer bounds. | `[0.5,0.5]` |

### Film Grain

`filmGrain`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `amount` | Amount | 0 … 1 | `0.12` |
| `size` | Grain Size | 0.5 … 6 | `1.4` |
| `colored` | Color Grain | `true` `false` | `false` |

### Old Film

`oldFilm`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `sepia` | Sepia | 0 … 1 | `0.3` |
| `noise` | Noise | 0 … 1 | `0.3` |
| `scratch` | Scratches | -1 … 1 | `0.5` |
| `scratchDensity` | Scratch Density | 0 … 1 | `0.3` |
| `vignetting` | Vignetting | 0 … 1 | `0.3` |

### Noise

`noise`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `amount` | Amount | 0 … 1 | `0.25` |
| `animated` | Animated | `true` `false` | `true` |

### Chroma Key (Green Screen)

`chromaKey`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `keyColor` | Key Color | color | `#00FF00` |
| `similarity` | Similarity | 0 … 1 | `0.38` |
| `smoothness` | Edge Softness | 0 … 1 | `0.08` |
| `spill` | Spill Suppression | 0 … 1 | `0.15` |

### Luma Key

`lumaKey`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `threshold` | Threshold | 0 … 1 | `0.1` |
| `softness` | Softness | 0 … 1 | `0.1` |
| `invert` | Key Out Brights | `true` `false` | `false` |

### Linear Wipe

`linearWipe`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `completion` | Completion | 0 … 1 | `0.5` |
| `angle` | Wipe Angle | degrees | `90` |
| `feather` | Feather | 0 … 1 | `0.05` |

### Radial Wipe

`radialWipe`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `completion` | Completion | 0 … 1 | `0.5` |
| `startAngle` | Start Angle | degrees | `0` |
| `center` | Center | [x, y]. Normalized (0..1) within the layer bounds. | `[0.5,0.5]` |
| `feather` | Feather | 0 … 0.5 | `0.02` |

### Noise Dissolve

`dissolve`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `completion` | Completion | 0 … 1 | `0.4` |
| `scale` | Noise Scale | from 1 px | `40` |
| `edgeColor` | Edge Color | color | `#FF7A00` |
| `edgeWidth` | Edge Width | 0 … 0.5 | `0.06` |

### Custom GLSL Shader

`customShader`

| Name | In the app | Values | Default |
| --- | --- | --- | --- |
| `code` | GLSL | GLSL |  |

## Easings

|  | Starts gently | Ends gently | Both |
| --- | --- | --- | --- |
| Quad | `easeInQuad` | `easeOutQuad` | `easeInOutQuad` |
| Cubic | `easeInCubic` | `easeOutCubic` | `easeInOutCubic` |
| Quart | `easeInQuart` | `easeOutQuart` | `easeInOutQuart` |
| Quint | `easeInQuint` | `easeOutQuint` | `easeInOutQuint` |
| Sine | `easeInSine` | `easeOutSine` | `easeInOutSine` |
| Expo | `easeInExpo` | `easeOutExpo` | `easeInOutExpo` |
| Circ | `easeInCirc` | `easeOutCirc` | `easeInOutCirc` |
| Back | `easeInBack` | `easeOutBack` | `easeInOutBack` |
| Elastic | `easeInElastic` | `easeOutElastic` | `easeInOutElastic` |
| Bounce | `easeInBounce` | `easeOutBounce` | `easeInOutBounce` |

Also: `linear` `hold` `cssEase` `cssEaseIn` `cssEaseOut` `cssEaseInOut` `easyEase` `easyEaseIn` `easyEaseOut` `smoothstep` `material` `materialDecelerate` `materialAccelerate` `anticipate` `snappy` `spring` `springGentle` `springWobbly` `springStiff` `springSlow` `springBouncy`

Short names and names from other tools work too: `ease` `easeIn` `easeOut` `easeInOut` `in` `out` `inOut` `ease-in` `ease-out` `ease-in-out` `smooth` `sine` `power1.in` `power1.out` `power1.inOut` `power2.in` `power2.out` `power2.inOut` `power3.in` `power3.out` `power3.inOut` `power4.in` `power4.out` `power4.inOut` `back.in` `back.out` `back.inOut` `elastic.in` `elastic.out` `elastic.inOut` `bounce.in` `bounce.out` `bounce.inOut` `expo.in` `expo.out` `expo.inOut` `circ.in` `circ.out` `circ.inOut` `sine.in` `sine.out` `sine.inOut` `bounce` `elastic` `back` `overshoot`

With numbers: `"cubic-bezier(0.2, 0, 0, 1)"`, `[0.2, 0, 0, 1]`, `"steps(6)"`, `"spring(170, 18)"` (stiffness and damping). In a script, a function works as well: `(t) => t * t`.

## Blend modes

- `normal`
- `darken` `multiply` `color-burn` `linear-burn`
- `lighten` `screen` `color-dodge` `add`
- `overlay` `soft-light` `hard-light` `vivid-light` `linear-light` `pin-light` `hard-mix`
- `difference` `exclusion` `subtract` `divide`
- `hue` `saturation` `color` `luminosity`

## Fonts

These come with the application, so they look the same on every computer. Font files that you import travel with the project. The name of any other font works when it is installed on the computer.

| Font | Kind | 3D text |
| --- | --- | --- |
| Inter | sans | yes |
| Space Grotesk | sans |  |
| Montserrat | sans |  |
| Oswald | display |  |
| Bebas Neue | display | yes |
| Archivo Black | display | yes |
| Orbitron | display |  |
| Syne | display |  |
| Playfair Display | serif |  |
| Pacifico | script | yes |
| JetBrains Mono | mono |  |

## Commands and shortcuts

On a Mac, Ctrl is ⌘ and Alt is ⌥. The command palette (Ctrl+K) finds all of them by name.

### File commands

| Command | Keys |
| --- | --- |
| New Project | `Ctrl+Alt+N` |
| New Project with a Starter Scene |  |
| Open the Showreel |  |
| Open Project File… | `Ctrl+O` |
| Welcome Screen and Recent Projects… |  |
| Save | `Ctrl+S` |
| Save As… | `Ctrl+Shift+S` |
| Save Version… |  |
| Version History… |  |
| Import Files… | `Ctrl+I` |
| New Folder… |  |
| Remove Unused Files |  |
| Export Project File (.nexus)… |  |
| Export / Add to Render Queue… | `Ctrl+M` |
| Save Frame as PNG | `Ctrl+Alt+S` |
| Settings… | `Ctrl+,` |

### Edit commands

| Command | Keys |
| --- | --- |
| Undo | `Ctrl+Z` |
| Redo | `Ctrl+Shift+Z` |
| Copy | `Ctrl+C` |
| Cut | `Ctrl+X` |
| Paste | `Ctrl+V` |
| Duplicate | `Ctrl+D` |
| Delete | `Delete`, `Backspace` |
| Select All Layers | `Ctrl+A` |
| Deselect All | `Ctrl+Shift+A` |
| Command Palette… | `Ctrl+K`, `Ctrl+Shift+P` |

### Composition commands

| Command | Keys |
| --- | --- |
| New Composition… | `Ctrl+N` |
| Composition Settings… | `Ctrl+Shift+K` |
| Duplicate Composition |  |
| Set Work Area Start to Playhead | `B` |
| Set Work Area End to Playhead | `N` |
| Reset Work Area |  |
| Add Marker at Playhead | `M` |
| Edit Composition as Code |  |
| New from Template: Bar chart |  |
| New from Template: Countdown |  |
| New from Template: Drifting lights |  |
| New from Template: Fluid gradient |  |
| New from Template: Glitch title |  |
| New from Template: Kinetic type |  |
| New from Template: Logo sting |  |
| New from Template: Lower third |  |
| New from Template: Marble run |  |
| New from Template: Neon grid |  |
| New from Template: Product spin |  |
| New from Template: Quote card |  |
| New from Template: Shape loop |  |
| New from Template: Title reveal |  |

### Layer ▸ New commands

| Command | Keys |
| --- | --- |
| Text | `Ctrl+Alt+Shift+T` |
| Solid | `Ctrl+Y` |
| Rectangle |  |
| Ellipse |  |
| Star |  |
| Polygon |  |
| Null Object | `Ctrl+Alt+Shift+Y` |
| Adjustment Layer | `Ctrl+Alt+Y` |
| Camera | `Ctrl+Alt+Shift+C` |
| Particle Emitter |  |
| Shader (GLSL) |  |
| 3D Scene |  |
| 3D Text |  |
| Group |  |

### Layer commands

| Command | Keys |
| --- | --- |
| Group Layers | `Ctrl+G` |
| Ungroup | `Ctrl+Shift+G` |
| Pre-compose… | `Ctrl+Shift+C` |
| Put on a 3D Plane |  |
| Split Layer at Playhead | `Ctrl+Shift+D` |
| Move In Point to Playhead | `[` |
| Move Out Point to Playhead | `]` |
| Trim In Point to Playhead | `Alt+[` |
| Trim Out Point to Playhead | `Alt+]` |
| Toggle Visibility |  |
| Toggle Mute |  |
| Toggle Solo |  |
| Toggle Lock | `Ctrl+L` |
| Enable / Disable Time Remapping | `Ctrl+Alt+T` |
| Freeze Frame at Playhead |  |
| Reverse | `Ctrl+Alt+R` |
| Separate Position Dimensions |  |
| Orient to Path | `Ctrl+Alt+O` |
| New Mask (Rectangle) | `Ctrl+Shift+N` |
| Aim 3D Camera at Selected Object |  |
| Detach from Script (bake) |  |

### Layer ▸ Arrange commands

| Command | Keys |
| --- | --- |
| Bring to Front | `Ctrl+Shift+]` |
| Bring Forward | `Ctrl+]` |
| Send Backward | `Ctrl+[` |
| Send to Back | `Ctrl+Shift+[` |

### Animation commands

| Command | Keys |
| --- | --- |
| Easy Ease | `F9` |
| Easy Ease In | `Shift+F9` |
| Easy Ease Out | `Ctrl+Shift+F9` |
| Linear Interpolation |  |
| Toggle Hold Keyframe | `Ctrl+Alt+H` |
| Reverse Keyframes |  |
| Smooth Motion Path |  |
| Straighten Motion Path |  |
| Even Out Speed Along Path |  |
| Go to Next Keyframe | `K` |
| Go to Previous Keyframe | `J` |
| Toggle Graph Editor | `Shift+F3` |

### Playback commands

| Command | Keys |
| --- | --- |
| Play / Pause | `Space` |
| Next Frame | `Page Down`, `Ctrl+→` |
| Previous Frame | `Page Up`, `Ctrl+←` |
| Forward 10 Frames | `Shift+Page Down` |
| Back 10 Frames | `Shift+Page Up` |
| Go to Start | `Home` |
| Go to End | `End` |
| Mute Preview |  |
| Loop Playback |  |

### Tools commands

| Command | Keys |
| --- | --- |
| Selection Tool | `V` |
| Hand Tool | `H` |
| Zoom Tool | `Z` |
| Rotation Tool | `W` |
| Anchor Point Tool | `Y` |
| Rectangle Tool | `Q` |
| Pen Tool | `G` |
| Text Tool | `T` |
| 3D Camera Tool | `O` |

### View commands

| Command | Keys |
| --- | --- |
| Fit Composition in Viewer | `Shift+/` |
| Zoom 100% | `/` |
| Zoom In | `.` |
| Zoom Out | `,` |
| Show Grid | `Ctrl+'` |
| Show Title/Action Safe |  |
| Transparency Grid |  |
| Show Motion Paths |  |
| Zoom Timeline In | `=` |
| Zoom Timeline Out | `-` |
| Show Only Animated Properties | `U` |
| Fit Timeline | `Shift+;` |

### Code commands

| Command | Keys |
| --- | --- |
| New Scene Script |  |
| New Module |  |
| New Macro |  |
| New Plugin |  |
| Run Current Script | `Ctrl+Enter` |

### AI commands

| Command | Keys |
| --- | --- |
| Open AI Hub | `Ctrl+J` |
| Generate Scene… |  |
| Animate Layers with AI… |  |
| Create Effect with AI… |  |
| Ask About Code… |  |
| Generate Images or Sound… |  |
| Generate Video… |  |
| AI History |  |
| AI Style Guide… |  |
| AI Services and Keys… |  |

### Plugins commands

| Command | Keys |
| --- | --- |
| Manage Plugins… |  |
| Install Plugin from File… |  |

### Window commands

| Command | Keys |
| --- | --- |
| Full Screen | `F11` |
| Reset Workspace Layout |  |
| Show Project |  |
| Show Effects & Presets |  |
| Show Plugins |  |
| Show Viewer |  |
| Show Timeline |  |
| Show Properties |  |
| Show Code |  |
| Show Console |  |
| Show Render Queue |  |
| Show AI Hub |  |
| Show History |  |
| Show Documentation |  |

### Help commands

| Command | Keys |
| --- | --- |
| Documentation | `F1` |
| Keyboard Shortcuts | `Ctrl+/` |
| About NEXUS MOTION |  |
