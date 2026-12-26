# Expressions

An expression is a line of JavaScript that calculates one property, on every frame. Use it for motion that has a formula, for loops, and to connect layers with each other.

Click **ƒ** next to a property to write one, and press Ctrl/Cmd+Enter to apply it. For more room, open it in the code panel with **‹/›** below the field: it takes effect as you type there, with completion, the value at the playhead, and mistakes marked at their line. In a scene script it is `layer.expression("rotation", "time * 90")`.

```js expression transform.rotation
time * 90
```

The keyframes of the property stay: `value` is what they give at this moment, and the expression can build on it. Disable the expression and the property is back to its keyframes.

## Examples

**Shake.** Twice a second, by up to 30 pixels:

```js expression transform.position
wiggle(2, 30)
```

**Loop** the keyframes, back and forth or in a circle:

```js expression transform.position
loopOut("pingpong")
```

**Breathe.** Scale is a multiplier here: 1 is 100 %.

```js expression transform.scale
const s = 1 + 0.08 * Math.sin(time * 3);
[s, s]
```

**Follow another layer** by a tenth of a second, with an offset for every layer:

```js expression transform.position
const leader = thisComp.layer("Controller");
add(leader.position.valueAtTime(time - 0.1 * index), [40 * index, 0])
```

**Look at another layer:**

```js expression transform.rotation
lookAt(position, thisComp.layer("Controller").position)
```

You do not have to type such names: right-click a property ▸ **Copy for Expressions** copies how to refer to it, and **Same as Layer** makes the property follow the same one of another layer.

**Follow a path** that another layer draws, also while it moves or changes. `angleAlong()` is for the rotation:

```js expression transform.position
thisComp.layer("Road").pointAlong(ease(time, 0, 4, 0, 1))
```

**Draw with a formula.** This is the path of a shape:

```js expression props.path
const points = [];
for (let x = -300; x <= 300; x += 50) points.push([x, Math.sin(x / 80 + time * 3) * 60]);
curve(points)
```

**Fade in and out** with the length of the layer:

```js expression transform.opacity
Math.min(linear(time, inPoint, inPoint + 0.5, 0, 1), linear(time, outPoint - 0.5, outPoint, 1, 0))
```

**Count up:**

```js expression props.text
`${Math.round(ease(time, 0, 2, 0, 1250)).toLocaleString("en")} km`
```

**Change color:**

```js expression props.fill
hslToRgb([(time * 0.1) % 1, 0.8, 0.6, 1])
```

**Move in steps**, like animation on twos:

```js expression transform.position
posterizeTime(12);
wiggle(3, 20)
```

**Bounce** after the last keyframe:

```js expression transform.scale
if (numKeys === 0) return value;
const last = key(numKeys);
const t = time - last.time;
if (t < 0) return value;
const swing = Math.sin(t * 18) * Math.exp(-5 * t) * 0.1;
return mul(value, 1 + swing);
```

**Follow music.** A little larger on every beat, and a quarter turn from beat to beat:

```js expression transform.scale
mul(value, 1 + 0.2 * audio().pulse(0.3))
```

```js expression transform.rotation
Math.floor(audio().beat()) * 90
```

An expression can have several statements. Its result is the value of the last one, or what it returns.

## What an expression can use

| About time | |
|---|---|
| `time`, `frame`, `fps` | Time of the composition in seconds, the number of the frame, frames per second |
| `inPoint`, `outPoint`, `startTime` | Where the layer starts and ends, and where its time 0 is |
| `posterizeTime(fps)` | Calculate the rest only this often |

| About this property | |
|---|---|
| `value` | Its value without the expression |
| `valueAtTime(t)`, `velocity`, `speed` | Its value at another time, and how fast it changes |
| `numKeys`, `key(n)`, `nearestKey(t)` | Its keyframes, each with a `time` and a `value`; the first is number 1 |
| `wiggle(times per second, amount)` | Its value, shaken |
| `loopOut(kind)`, `loopIn(kind)` | Repeat the keyframes after the last one or before the first: `"cycle"`, `"pingpong"`, `"offset"` or `"continue"` |
| `smooth(seconds)` | Its value, averaged over this time |

| About layers | |
|---|---|
| `thisLayer`, `index`, `name` | This layer, its place in the stack (1 is the top), its name |
| `position`, `scale`, `rotation`, `opacity`, `anchorPoint` | Properties of this layer |
| `thisComp.layer("Name")`, `thisComp.layer(3)` | Another layer, by name or place |
| `comp("Name").layer("Name")` | A layer of another composition |
| `….props.fontSize`, `….effect("Glow")("outerStrength")` | A property of its content, a parameter of an effect |
| `….toComp([x, y])` | Where a point of the layer is in the composition |
| `….pointAlong(0.5)`, `….angleAlong(0.5)` | A place on the outline of a shape, from 0 to 1, in the composition, and the direction there in degrees |
| `parent`, `hasParent` | The layer that this one follows |
| `thisComp.width`, `.height`, `.duration`, `.marker` | The composition and its markers |

| About paths | |
|---|---|
| `….props.path`, `….mask("Mask 1").maskPath` | The path of a shape or a mask, in the space of its layer |
| `….pointOnPath(0.5)`, `….tangentOnPath(0.5)`, `….normalOnPath(0.5)` | A place on it, from 0 to 1; the direction there, and the one at a right angle to it, both one pixel long |
| `….points()`, `….inTangents()`, `….outTangents()`, `….isClosed()` | What it is made of |
| `curve(points, closed)` | A smooth path through points |
| `createPath(points, inTangents, outTangents, closed)` | A path of points and their handles; closed, unless the last value is `false` |

| About sound | |
|---|---|
| `audio()` | What is heard in the first layer with sound |
| `audio("song.mp3")`, `thisComp.layer("Music").audio` | What is heard of a file, or in one layer |
| `….level("bass")`, `….level("all", time, 0.3)` | How loud it is, from 0 to 1: `"all"`, `"bass"`, `"mid"`, `"treble"`, or a number from 0 (low tones) to 1 (high ones); the third value lets it die away slowly |
| `….pulse(0.3)`, `….beat()` | 1 on every beat and then fading; the number of the beat, with a fraction |
| `….beats`, `….hits`, `….tempo` | All beats, all moments when something starts to sound, beats per minute |

[Scripting](SCRIPTING.md#sound) has more about it.

| Calculating | |
|---|---|
| `linear(t, t1, t2, from, to)`, `ease`, `easeIn`, `easeOut` | Turn a range of time (or of anything) into a range of values |
| `clamp`, `lerp`, `add`, `sub`, `mul`, `div`, `length`, `normalize`, `dot`, `cross` | For numbers and lists of numbers |
| `random(min, max)`, `gaussRandom()`, `seedRandom(n, timeless)`, `noise(v)` | Random numbers that are the same on every run |
| `lookAt(from, to)`, `degreesToRadians`, `radiansToDegrees` | Angles, in degrees |
| `hslToRgb`, `rgbToHsl`, `hexToRgb` | Colors |
| `timeToFrames`, `framesToTime`, `timeToTimecode` | Time |
| `Math` | As in JavaScript, with a `Math.random()` that repeats exactly |

[Plugins](PLUGIN_SDK.md#presets-easings-and-expression-functions) can add more functions.

## Kinds of values

- **Numbers**: rotation is in degrees, opacity runs from 0 to 1.
- **Points**: `[x, y]`, for 3D objects `[x, y, z]`. A single number stands for all of them.
- **Scale** is a multiplier: `[1, 1]` is 100 %.
- **Colors** arrive as `[r, g, b, a]` from 0 to 1. You can also return `"#FF2E88"`.
- **Text** is what you return, as text.
- **Paths** come from `curve()`, `createPath()` or another path.

Anyone who knows expressions from After Effects will find most of them here. The differences are scale (1 instead of 100) and opacity (1 instead of 100).

## When something is wrong

The message appears under the expression, in its tab in the code panel, and in the console, where a click leads to the line. Until it is fixed the property keeps the value of its keyframes, so a mistake never breaks the picture.

Expressions can refer to properties that have expressions themselves. One that depends on itself is reported as a circular reference. An expression that does not come to an end is stopped, and left out until you edit it.

Expressions run in the same sandbox as scripts; see [Security](SECURITY.md).
