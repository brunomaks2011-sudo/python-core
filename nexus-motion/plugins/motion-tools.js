/**
 * Everyday tools for many layers at once, presets with settings, and a few curves.
 * Tools are commands: they edit the project the way a macro does, in one step to undo.
 */

const ORDER = { top: "Top to bottom", bottom: "Bottom to top", left: "Left to right", middle: "From the middle", random: "Random" };

/** How many steps each layer has to wait. */
function waits(layers, order) {
  const last = layers.length - 1;
  if (order === "bottom") return layers.map((_, i) => last - i);
  if (order === "middle") return layers.map((_, i) => Math.abs(i - last / 2));
  if (order === "left" || order === "random") {
    const sorted = layers.map((layer) => [order === "left" ? layer.x : random(), layer]).sort((a, b) => a[0] - b[0]);
    return layers.map((layer) => sorted.findIndex((s) => s[1] === layer));
  }
  return layers.map((_, i) => i);
}

/** Move layers to new places. Those that are animated get a keyframe at the playhead. */
function place(layers, positions) {
  layers.forEach((layer, i) => layer.set("position", positions[i]));
  return `${layers.length} layers arranged`;
}

const middleOf = (layers) => {
  const xs = layers.map((l) => l.x);
  const ys = layers.map((l) => l.y);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
};

const SHAPES = ["rectangle", "ellipse", "polygon", "star", "path"];

const PACE = { linear: "Even", easeInOut: "Slow at both ends", easeOut: "Slow at the end", easeIn: "Slow at the start" };

const drop = (t) => (t < 0.55 ? (t / 0.55) ** 2 : 1 - 4 * 0.18 * ((t - 0.55) / 0.45) * (1 - (t - 0.55) / 0.45));

export default definePlugin({
  id: "nexus.motion",
  name: "Motion Tools",
  version: "1.0.0",
  author: "NEXUS MOTION",
  description: "Stagger, sequence and arrange many layers at once, presets with settings, more easings and expression functions.",

  commands: {
    stagger: {
      name: "Stagger Layers",
      description: "Starts the selected layers one after the other, with their animation.",
      needs: "selection",
      params: { step: { value: 0.1, min: 0, max: 5, step: 0.01, unit: "s", label: "Delay between layers" }, order: { value: "top", options: ORDER } },
      run({ selection, params }) {
        const first = Math.min(...selection.map((l) => l.inPoint));
        const wait = waits(selection, params.order);
        const least = Math.min(...wait);
        selection.forEach((layer, i) => {
          layer.startTime += first + (wait[i] - least) * params.step - layer.inPoint;
        });
        return `${selection.length} layers, ${params.step} s apart`;
      },
    },
    sequence: {
      name: "Sequence Layers",
      description: "Puts the selected layers end to end. With an overlap they can fade into each other.",
      needs: "selection",
      params: { overlap: { value: 0, min: 0, max: 5, step: 0.05, unit: "s" }, order: { value: "top", options: { top: "Top to bottom", bottom: "Bottom to top" } }, fade: { value: false, label: "Fade in the overlap" } },
      run({ selection, params }) {
        const layers = params.order === "bottom" ? [...selection].reverse() : selection;
        let at = Math.min(...layers.map((l) => l.inPoint));
        layers.forEach((layer, i) => {
          layer.startTime += at - layer.inPoint;
          if (params.fade && params.overlap > 0) {
            if (i > 0) layer.keys("opacity", [[layer.inPoint, 0], [layer.inPoint + params.overlap, 1]]);
            if (i < layers.length - 1) layer.keys("opacity", [[layer.outPoint - params.overlap, 1], [layer.outPoint, 0]]);
          }
          at = Math.max(at, layer.outPoint - params.overlap);
        });
        return `${layers.length} layers in a row`;
      },
    },
    grid: {
      name: "Arrange in a Grid",
      needs: "selection",
      params: { columns: { value: 4, min: 1, max: 50, step: 1 }, distance: { value: [240, 240], min: 0, label: "Distance", unit: "px" } },
      run({ selection, params: { columns, distance } }) {
        const [cx, cy] = middleOf(selection);
        const rows = Math.ceil(selection.length / columns);
        const wide = Math.min(columns, selection.length);
        return place(selection, selection.map((_, i) => [cx + ((i % columns) - (wide - 1) / 2) * distance[0], cy + (Math.floor(i / columns) - (rows - 1) / 2) * distance[1]]));
      },
    },
    circle: {
      name: "Arrange in a Circle",
      needs: "selection",
      params: { radius: { value: 300, min: 0, max: 5000, unit: "px" }, start: { type: "angle", value: -90, label: "Start at" }, turn: { value: false, label: "Turn layers outward" } },
      run({ selection, params: { radius, start, turn } }) {
        const [cx, cy] = middleOf(selection);
        const angles = selection.map((_, i) => start + (i / selection.length) * 360);
        if (turn) selection.forEach((layer, i) => layer.set("rotation", angles[i] + 90));
        return place(selection, angles.map((a) => [cx + Math.cos(rad(a)) * radius, cy + Math.sin(rad(a)) * radius]));
      },
    },
    path: {
      name: "Move Along a Path",
      description: "The other selected layers follow the outline of a shape: of the path that is selected, or else of the lowest shape.",
      needs: "selection",
      params: {
        seconds: { value: 3, min: 0.1, max: 60, step: 0.1, unit: "s", label: "Time for the way" },
        delay: { value: 0.2, min: 0, max: 10, step: 0.05, unit: "s", label: "Delay between layers" },
        pace: { value: "easeInOut", options: PACE },
        turn: { value: true, label: "Turn along the path" },
        loop: { value: false, label: "Again and again" },
      },
      run({ selection, time, comp, params: { seconds, delay, pace, turn, loop } }) {
        const shapes = selection.filter((l) => SHAPES.includes(l.type));
        const paths = shapes.filter((l) => l.type === "path");
        const path = paths.length === 1 ? paths[0] : shapes.at(-1);
        const layers = selection.filter((l) => l !== path);
        if (!path || !layers.length) throw new Error("Select the layers that move and a shape whose outline they follow");
        layers.forEach((layer, i) => {
          const at = time + i * delay;
          const rounds = loop ? Math.ceil((Math.min(layer.outPoint, comp.duration) - at) / seconds) : 1;
          layer.animate({ along: path, at, duration: seconds, easing: pace, orient: turn, repeat: Math.max(0, rounds - 1) });
        });
        return `${layers.length} ${layers.length === 1 ? "layer follows" : "layers follow"} "${path.name}"`;
      },
    },
    scatter: {
      name: "Scatter",
      description: "Moves, turns and scales the selected layers by chance. Every run gives another result.",
      needs: "selection",
      params: { distance: { value: 200, min: 0, max: 5000, unit: "px" }, rotation: { type: "angle", value: 0, min: 0, max: 180 }, scale: { type: "percent", value: 0, label: "Size difference" } },
      run({ selection, params }) {
        for (const layer of selection) {
          const d = params.distance;
          layer.set("position", [layer.x + random(-d, d), layer.y + random(-d, d)]);
          if (params.rotation) layer.set("rotation", layer.rotation + random(-params.rotation, params.rotation));
          if (params.scale) {
            const k = 1 + random(-params.scale, params.scale);
            layer.set("scale", layer.scale.map((s) => s * k));
          }
        }
      },
    },
  },

  presets: {
    squash: {
      name: "Squash & Stretch",
      category: "Emphasis",
      description: "Gives way like rubber and swings back into shape.",
      needs: "selection",
      params: { amount: { type: "percent", value: 0.3 }, seconds: { value: 0.8, min: 0.1, max: 5, unit: "s" } },
      run({ selection, time, params: { amount, seconds } }) {
        for (const layer of selection) {
          const [x, y] = layer.scale;
          const at = (k, squash) => [time + k * seconds, [x * (1 + squash * amount), y * (1 - squash * amount)], "easeInOutSine"];
          layer.keys("scale", [at(0, 0), at(0.18, 1), at(0.4, -0.7), at(0.62, 0.35), at(0.82, -0.12), at(1, 0)]);
        }
      },
    },
    jelly: {
      name: "Jelly Pop",
      category: "Entrance",
      description: "Pops up and wobbles until it is still.",
      needs: "selection",
      params: { bounce: { value: 0.6, min: 0, max: 1, label: "Bounciness" } },
      run({ selection, time, params: { bounce } }) {
        const seconds = lerp(0.5, 1.6, bounce);
        for (const layer of selection) {
          layer.keys("scale", [[time, [0, 0]], [time + seconds, layer.scale, `spring(220, ${lerp(26, 7, bounce).toFixed(1)}, 1)`]]);
        }
      },
    },
    swing: {
      name: "Swing",
      category: "Loop",
      description: "Swings to and fro for as long as the layer lasts.",
      needs: "selection",
      params: { angle: { type: "angle", value: 12, min: 0, max: 180 }, seconds: { value: 2, min: 0.1, max: 20, unit: "s", label: "Time for one swing" } },
      run({ selection, params }) {
        for (const layer of selection) layer.expression("rotation", `value + swing(${params.angle}, ${params.seconds})`);
      },
    },
  },

  easings: {
    settle: { name: "Settle", ease: (t) => 1 - Math.exp(-5 * t) * Math.cos(3 * PI * t) * (1 - t) },
    hesitate: { name: "Hesitate", ease: (t) => 0.5 + 4 * (t - 0.5) ** 3 },
    drop: { name: "Drop", ease: drop },
    stairs: {
      name: "Smooth Stairs",
      ease: (t) => {
        const step = Math.min(3, Math.floor(t * 4));
        const f = t * 4 - step;
        return (step + f * f * (3 - 2 * f)) / 4;
      },
    },
  },

  // in here, `this` is what the expression sees
  expressions: {
    /** Degrees to and fro: value + swing(12, 2) */
    swing(angle, seconds = 2, phase = 0) {
      return Math.sin(((this.time - this.startTime) / seconds + phase) * TAU) * angle;
    },
    /** Breathing between two values: pulse(0.4, 1, 1.5) */
    pulse(low, high, seconds = 1, phase = 0) {
      return low + (high - low) * (0.5 - 0.5 * Math.cos(((this.time - this.startTime) / seconds + phase) * TAU));
    },
    /** A way around a point, for position: add(value, circling(200, 4)) */
    circling(radius, seconds = 4, phase = 0) {
      const angle = ((this.time - this.startTime) / seconds + phase) * TAU;
      const [rx, ry] = Array.isArray(radius) ? radius : [radius, radius];
      return [Math.cos(angle) * rx, Math.sin(angle) * ry];
    },
  },
});
