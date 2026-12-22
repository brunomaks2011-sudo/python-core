/**
 * Layers that follow a sound. The studio knows the beats and the loudness of every file
 * with sound; the tools here write expressions and places from them that can be changed
 * afterwards like any other.
 */

const sound = { type: "asset", kinds: ["audio", "video"], label: "Sound", description: "Without a choice it is the first layer with sound" };
const fall = { value: 0.25, min: 0, max: 3, step: 0.01, unit: "s", label: "Time to calm down" };
const WHAT = { beat: "The beat", all: "Loudness", bass: "Bass", mid: "Middle", treble: "Treble" };

/** The sound, and how expressions ask for it: by its name, so that they keep to it when there are more. */
function listen(file) {
  const heard = audio(file || undefined);
  return { heard, call: `audio(${JSON.stringify(heard.name)})` };
}

const signal = (call, what, seconds) => (what === "beat" ? `${call}.pulse(${seconds})` : `${call}.level("${what}", time, ${seconds})`);
const short = (n) => String(+n.toFixed(3));

function needsBeat(heard) {
  if (!heard.beats.length) throw new Error("There is no steady beat in this sound");
  return heard.beats;
}

export default definePlugin({
  id: "nexus.music",
  name: "Music",
  version: "1.0.0",
  author: "NEXUS MOTION",
  description: "Layers that follow a sound: move with the beat or the bass, change pictures on the beat, set markers, and show the sound as bars.",

  commands: {
    follow: {
      name: "Follow the Sound",
      description: "Writes an expression that moves the selected layers with the beat or the loudness. Strength 100 %: twice the size, invisible when it is quiet, a quarter turn, or half the picture up.",
      needs: "selection",
      params: {
        property: { value: "scale", options: { scale: "Size", opacity: "Opacity", rotation: "Rotation", position: "Height" } },
        what: { value: "beat", options: WHAT, label: "Follows" },
        strength: { type: "percent", value: 0.25, min: -5, max: 5 },
        fall,
        sound,
      },
      run({ comp, selection, params }) {
        const { heard, call } = listen(params.sound);
        if (params.what === "beat") needsBeat(heard);
        const now = signal(call, params.what, params.fall);
        const k = params.strength;
        const code = {
          scale: `mul(value, 1 + ${short(k)} * ${now})`,
          opacity: `value * (1 - ${short(k)} * (1 - ${now}))`,
          rotation: `value + ${short(k * 90)} * ${now}`,
          position: `add(value, [0, ${short((-k * comp.height) / 2)} * ${now}])`,
        }[params.property];
        for (const layer of selection) layer.expression(params.property, code);
      },
    },
    cut: {
      name: "Cut to the Beat",
      description: "Shows the selected layers one after the other, from the playhead on. The picture changes on a beat.",
      needs: "selection",
      params: { every: { value: 4, min: 1, max: 64, step: 1, label: "Beats for each layer" }, order: { value: "top", options: { top: "Top to bottom", bottom: "Bottom to top" } }, sound },
      run({ comp, selection, time, params }) {
        const beats = needsBeat(listen(params.sound).heard);
        const layers = params.order === "bottom" ? [...selection].reverse() : selection;
        const first = beats.findIndex((t) => t >= time - 0.5 / comp.fps);
        const room = first < 0 ? 0 : Math.ceil((beats.length - first) / params.every);
        if (room < layers.length) throw new Error(`After the playhead there are beats for ${room} of ${layers.length} layers`);
        layers.forEach((layer, i) => {
          const at = beats[first + i * params.every];
          layer.startTime += at - layer.inPoint;
          layer.outPoint = beats[first + (i + 1) * params.every] ?? Math.max(at + 1 / comp.fps, comp.duration);
        });
        return `${layers.length} layers, ${params.every === 1 ? "one on every beat" : `each for ${params.every} beats`}`;
      },
    },
    markers: {
      name: "Markers at Beats",
      description: "Sets markers in the composition where the beats are, or wherever something starts to sound.",
      needs: "composition",
      params: { at: { value: "beats", options: { beats: "Beats", hits: "Every start of a sound" } }, every: { value: 4, min: 1, max: 64, step: 1, label: "Only every …" }, first: { value: 1, min: 1, max: 64, step: 1, label: "Beginning with number" }, sound },
      run({ comp, params }) {
        const { heard } = listen(params.sound);
        if (params.at === "beats") needsBeat(heard);
        const times = heard[params.at].filter((t, i) => t < comp.duration && i >= params.first - 1 && (i - params.first + 1) % params.every === 0);
        if (times.length > 1000) throw new Error(`That would be ${times.length} markers. Choose fewer of them`);
        times.forEach((t, i) => comp.marker(t, String(i + 1)));
        return `${times.length} markers`;
      },
    },
  },

  presets: {
    pulse: {
      name: "Beat Pulse",
      category: "Sound",
      description: "A little larger on every beat.",
      needs: "selection",
      params: { strength: { type: "percent", value: 0.2, min: 0, max: 3 }, fall, sound },
      run({ selection, params }) {
        const { heard, call } = listen(params.sound);
        needsBeat(heard);
        for (const layer of selection) layer.expression("scale", `mul(value, 1 + ${short(params.strength)} * ${call}.pulse(${params.fall}))`);
      },
    },
    turn: {
      name: "Beat Turn",
      category: "Sound",
      description: "Turns on every beat and stands still in between.",
      needs: "selection",
      params: { angle: { type: "angle", value: 90 }, sound },
      run({ selection, params }) {
        const { heard, call } = listen(params.sound);
        needsBeat(heard);
        for (const layer of selection) layer.expression("rotation", `const beat = ${call}.beat();\nvalue + ${short(params.angle)} * Math.max(0, Math.floor(beat) - 1 + easeOut(beat % 1, 0, 0.5, 0, 1))`);
      },
    },
    shake: {
      name: "Bass Shake",
      category: "Sound",
      description: "Trembles as long as the bass is loud.",
      needs: "selection",
      params: { distance: { value: 24, min: 0, max: 1000, unit: "px" }, fall: { ...fall, value: 0.15 }, sound },
      run({ selection, params }) {
        const { call } = listen(params.sound);
        for (const layer of selection) layer.expression("position", `const force = ${short(params.distance)} * ${call}.level("bass", time, ${params.fall});\nadd(value, [noise([time * 15, index]) * force, noise([time * 15, index, 9]) * force])`);
      },
    },
    shine: {
      name: "Sound Glow",
      category: "Sound",
      description: "Glows as bright as the sound is loud.",
      needs: "selection",
      params: { strength: { value: 6, min: 0, max: 30 }, color: "#4CC9FF", what: { value: "all", options: WHAT, label: "Follows" }, fall, sound },
      run({ selection, params }) {
        const { heard, call } = listen(params.sound);
        if (params.what === "beat") needsBeat(heard);
        for (const layer of selection) layer.effect("glow", { name: "Sound Glow", color: params.color, distance: 24 }).expression("outerStrength", `${short(params.strength)} * ${signal(call, params.what, params.fall)}`);
      },
    },
  },

  generators: {
    bars: {
      name: "Sound Bars",
      description: "The sound as bars, from the lowest tones to the highest.",
      params: {
        shape: { value: "middle", options: { middle: "From the middle", ground: "Standing", ring: "Around a circle" } },
        count: { value: 32, min: 2, max: 160, step: 1 },
        width: { value: 900, min: 10, max: 10000, unit: "px", label: "Width" },
        height: { value: 260, min: 1, max: 10000, unit: "px", label: "Height when loud" },
        gap: { type: "percent", value: 0.4, min: 0, max: 0.95 },
        low: { value: "#4CC9FF", label: "Color of low tones" },
        high: { value: "#FF5C8A", label: "Color of high tones" },
        fall,
        sound,
      },
      create(scene, { shape, count, width, height, gap, low, high, fall, sound }) {
        const { call } = listen(sound);
        const ring = shape === "ring";
        const radius = ring ? width / 2 : 0;
        const step = ring ? (TAU * radius) / count : width / count;
        const thick = Math.max(1, step * (1 - gap));
        for (let i = 0; i < count; i++) {
          // around a circle the tones go up on one side and down on the other, so that the ends meet
          const tone = ring ? 1 - Math.abs((i / count) * 2 - 1) : i / (count - 1);
          const bar = scene.create("rect", {
            name: "Bar",
            width: thick,
            height: thick,
            radius: thick / 2,
            color: mixColor(low, high, tone),
            x: ring ? 0 : (i + 0.5) * step - width / 2,
            y: shape === "ground" ? height / 2 : 0,
            rotation: ring ? 180 + (i / count) * 360 : 0,
          });
          bar.expression("size", `[${short(thick)}, ${short(thick)} + ${short(Math.max(0, height - thick))} * ${call}.level(${short(tone)}, time, ${fall})]`);
          // the foot stays where it is
          if (shape !== "middle") bar.expression("anchor", `[0, ${short(radius)} + thisLayer.props.size[1] / 2]`);
        }
      },
    },
  },
});
