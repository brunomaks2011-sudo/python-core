/**
 * Parts for screens, dashboards and science fiction. Generators draw around 0, 0; what they
 * make is a group that can be moved, scaled and animated like any layer.
 */

/** Only a line, no surface. */
const outline = (color, width) => ({ fillEnabled: false, strokeEnabled: true, stroke: color, strokeWidth: width });
const reach = (t) => 1 - (1 - clamp(t, 0, 1)) ** 4;

export default definePlugin({
  id: "nexus.hud",
  name: "HUD Parts",
  version: "1.0.0",
  author: "NEXUS MOTION",
  description: "Dials, progress rings, level bars, gears and callouts that animate by themselves.",

  generators: {
    dial: {
      name: "HUD Dial",
      description: "A ring of ticks with arcs that turn.",
      params: {
        radius: { value: 260, min: 30, max: 2000, unit: "px" },
        ticks: { value: 72, min: 4, max: 360, step: 1 },
        spin: { value: 1, min: -10, max: 10, label: "Speed" },
        color: "#5CE1FF",
        accent: "#FF5C8A",
      },
      create(scene, { radius, ticks, spin, color, accent }) {
        const line = Math.max(1, radius / 110);
        // a dashed circle: the dashes are the ticks
        const step = (TAU * radius) / ticks;
        scene.create("circle", { name: "Ticks", radius, ...outline(color, radius * 0.07), dash: Math.min(line, step / 2), gap: step - Math.min(line, step / 2), lineCap: "butt", opacity: 0.75 });
        scene.create("circle", { name: "Ring", radius: radius * 0.86, ...outline(color, line), opacity: 0.35 });
        [
          { size: 0.86, part: 0.22, turn: 24, paint: accent, width: 3 },
          { size: 0.76, part: 0.35, turn: -40, paint: color, width: 1.5 },
          { size: 0.66, part: 0.12, turn: 75, paint: color, width: 5 },
        ].forEach(({ size, part, turn, paint, width }, i) => {
          const arc = scene.create("circle", { name: `Arc ${i + 1}`, radius: radius * size, ...outline(paint, line * width), trimEnd: part, rotation: i * 130 });
          animate(arc, { rotation: i * 130 + turn * spin * scene.duration, duration: scene.duration, easing: "linear" });
        });
        const all = scene.layers;
        all.forEach((layer, i) => layer.keys("opacity", [[i * 0.08, 0], [i * 0.08 + 0.4, layer.opacity, "easeOutCubic"]]));
      },
    },

    progress: {
      name: "Progress Ring",
      description: "Fills up to a value and counts along.",
      params: {
        value: { value: 75, min: 0, max: 100, unit: "%" },
        seconds: { value: 1.6, min: 0.1, max: 20, unit: "s", label: "Time to fill" },
        radius: { value: 180, min: 20, max: 2000, unit: "px" },
        width: { value: 28, min: 1, max: 400, unit: "px", label: "Line width" },
        color: "#19E3B1",
        track: { value: "#FFFFFF22", label: "Track color" },
        textColor: "#FFFFFF",
      },
      create(scene, { value, seconds, radius, width, color, track, textColor }) {
        scene.create("circle", { name: "Track", radius, ...outline(track, width) });
        const ring = scene.create("circle", { name: "Ring", radius, ...outline(color, width), lineCap: "round", rotation: -90 });
        // the ring and the number follow the same curve, so they always agree
        ring.expression("trimEnd", `countTo(${value}, ${seconds}) / 100`);
        const number = scene.create("text", { name: "Number", text: `${value}%`, font: "Space Grotesk", fontWeight: 700, fontSize: radius * 0.52, color: textColor });
        number.expression("text", `Math.round(countTo(${value}, ${seconds})) + "%"`);
      },
    },

    bars: {
      name: "Level Bars",
      description: "Bars that move like the levels of music.",
      params: {
        count: { value: 24, min: 2, max: 200, step: 1 },
        size: { value: [640, 200], min: 1, unit: "px" },
        gap: { type: "percent", value: 0.35 },
        tempo: { value: 2, min: 0, max: 20 },
        color: "#7C4DFF",
        colorEnd: { value: "#00E5FF", label: "Color at the end" },
        mirrored: false,
      },
      create(scene, { count, size, gap, tempo, color, colorEnd, mirrored }) {
        const [w, h] = size;
        const step = w / count;
        for (const i of range(count)) {
          const bar = scene.create("rect", {
            name: `Bar ${i + 1}`,
            width: step * (1 - gap),
            height: h,
            cornerRadius: Math.min(step * (1 - gap), h) * 0.25,
            color: mixColor(color, colorEnd, i / Math.max(1, count - 1)),
            x: (i + 0.5) * step - w / 2,
            // bars grow from their bottom edge, or from the middle
            ...(mirrored ? {} : { anchor: [0, h / 2], y: h / 2 }),
          });
          bar.expression("scale", `[1, clamp(0.08 + 0.92 * Math.abs(noise([time * ${tempo}, ${(i * 0.37).toFixed(2)}])) * 1.6, 0.08, 1)]`);
        }
      },
    },

    gear: {
      name: "Gear",
      params: {
        teeth: { value: 12, min: 4, max: 80, step: 1 },
        radius: { value: 180, min: 10, max: 2000, unit: "px" },
        toothDepth: { type: "percent", value: 0.18, max: 0.6 },
        hole: { type: "percent", value: 0.35, max: 0.9 },
        turns: { value: 1, min: -50, max: 50, label: "Turns" },
        color: "#FFB547",
      },
      create(scene, { teeth, radius, toothDepth, hole, turns, color }) {
        const low = radius * (1 - toothDepth);
        const points = range(teeth).flatMap((i) =>
          [[0, low], [0.22, low], [0.32, radius], [0.68, radius], [0.78, low]].map(([k, r]) => {
            const a = ((i + k) / teeth) * TAU;
            return [Math.cos(a) * r, Math.sin(a) * r];
          }),
        );
        const gear = scene.create("path", { name: "Gear", points, closed: true, color });
        if (hole > 0) gear.mask({ circle: radius * hole, mode: "subtract" });
        animate(gear, { rotation: turns * 360, duration: scene.duration, easing: "linear" });
      },
    },

    callout: {
      name: "Callout",
      description: "A marker on something in the picture, with a line to a label. Put its middle on the thing.",
      params: {
        title: "Fuel cell",
        note: { value: "92 % charged", label: "Second line" },
        side: { value: "right", options: { right: "Right", left: "Left" } },
        length: { value: 300, min: 20, max: 2000, unit: "px" },
        height: { value: 120, min: -1000, max: 1000, unit: "px" },
        size: { value: 40, min: 6, max: 300, unit: "px", label: "Text size" },
        color: "#FFFFFF",
        accent: "#00E5FF",
      },
      create(scene, { title, note, side, length, height, size, color, accent }) {
        const way = side === "left" ? -1 : 1;
        const bend = Math.min(Math.abs(height), length * 0.6);
        const line = Math.max(1.5, size / 16);
        const dot = scene.create("circle", { name: "Dot", radius: size * 0.16, color: accent });
        const ring = scene.create("circle", { name: "Ring", radius: size * 0.4, ...outline(accent, line) });
        const wire = scene.create("path", { name: "Line", points: [[0, 0], [way * bend, -height], [way * length, -height]], ...outline(accent, line), lineJoin: "round", x: 0, y: 0 });
        // the words begin where the line turns, clear of its slanted part
        const text = { align: way > 0 ? "left" : "right", x: way * bend, revealMode: "characters", revealStyle: "fade", reveal: 0 };
        const head = scene.create("text", { name: "Title", text: title, font: "Space Grotesk", fontWeight: 700, fontSize: size, color, y: -height - size * 0.75, ...text });
        animate([dot, ring], { scale: [1, 1], from: { scale: [0, 0] }, duration: 0.5, easing: "easeOutBack", stagger: 0.08 });
        animate(wire, { trimEnd: 1, from: { trimEnd: 0 }, delay: 0.25, duration: 0.6, easing: "easeInOutCubic" });
        animate(head, { reveal: 1, delay: 0.7, duration: 0.5, easing: "linear" });
        if (note) {
          const more = scene.create("text", { name: "Note", text: note, fontWeight: 400, fontSize: size * 0.62, color, y: -height + size * 0.65, ...text });
          animate(more, { reveal: 1, delay: 0.9, duration: 0.5, easing: "linear" });
        }
      },
    },
  },

  expressions: {
    /** Counts from 0 to a value and slows down at the end: countTo(75, 1.6) */
    countTo(value, seconds = 1, delay = 0) {
      return value * reach((this.time - this.startTime - delay) / seconds);
    },
  },
});
