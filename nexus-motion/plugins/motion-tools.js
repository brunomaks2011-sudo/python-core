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
const UNSEEN = ["null", "camera", "audio", "adjustment", "particles"];

/** What layers can land on: others that are seen, but not what is behind the whole picture, nor what the layers are in or follow. */
function obstacles(layers, comp, kind, time) {
  const holding = new Set();
  const note = (layer) => {
    if (!layer || holding.has(layer.id)) return;
    holding.add(layer.id);
    note(layer.groupLayer);
    note(layer.parentLayer);
  };
  layers.forEach(note);
  const seen = (layer) => layer.visible && (!layer.groupLayer || seen(layer.groupLayer));
  // groups are as good as what is in them
  const solid = (layer) => layer.type !== "group" && (kind === "shapes" ? SHAPES.includes(layer.type) : !UNSEEN.includes(layer.type));
  return comp.layers.filter((layer) => {
    if (holding.has(layer.id) || !solid(layer) || !seen(layer)) return false;
    const { width, height } = layer.bounds(time);
    return width > 0 && (width < comp.width * 0.95 || height < comp.height * 0.95);
  });
}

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
    fall: {
      name: "Fall and Collide",
      description: "From the playhead on the selected layers fall, bounce off each other and pile up. The movement becomes keyframes. What belongs together has to be in a group.",
      needs: "selection",
      params: {
        gravity: { value: 2000, min: -20000, max: 20000, step: 50, unit: "px/s²" },
        bounce: { type: "percent", value: 0.4, label: "Bounciness" },
        friction: { type: "percent", value: 0.4 },
        start: { value: "rest", options: { rest: "At rest", burst: "Burst apart", up: "Thrown up", random: "Pushed at random" } },
        speed: { value: 900, min: 0, max: 20000, step: 10, unit: "px/s", label: "Speed of the push" },
        delay: { value: 0, min: 0, max: 10, step: 0.01, unit: "s", label: "Delay between layers" },
        edges: { value: "floor", options: { floor: "Lower edge", sides: "Lower edge and sides", all: "All edges", none: "No edge" }, label: "Stopped by" },
        others: { value: "shapes", options: { shapes: "Shapes that are not selected", all: "All that is not selected", none: "Nothing else" }, label: "And by" },
        seconds: { value: 5, min: 0.1, max: 60, step: 0.1, unit: "s", label: "Time" },
      },
      run({ selection, time, comp, params: { gravity, bounce, friction, start, speed, delay, edges, others, seconds } }) {
        // layers inside of a selected group fall with it
        const ids = new Set(selection.map((l) => l.id));
        const layers = selection.filter((l) => !ids.has(l.groupLayer?.id) && !ids.has(l.parentLayer?.id));
        const all = layers.map((l) => l.bounds(time));
        const [cx, cy] = [(Math.min(...all.map((b) => b.left)) + Math.max(...all.map((b) => b.right))) / 2, (Math.min(...all.map((b) => b.top)) + Math.max(...all.map((b) => b.bottom))) / 2];
        const push = (layer, i) => {
          if (start === "rest") return {};
          const spin = random(-0.2, 0.2) * speed;
          if (start === "up") return { velocity: [random(-0.25, 0.25) * speed, -random(0.8, 1.1) * speed * (Math.sign(gravity) || 1)], spin };
          const [dx, dy] = [all[i].x - cx, all[i].y - cy];
          const away = start === "random" || Math.hypot(dx, dy) < 1 ? random(TAU) : Math.atan2(dy, dx);
          const v = random(0.7, 1) * speed;
          return { velocity: [Math.cos(away) * v, Math.sin(away) * v], spin };
        };
        const world = physics({ gravity, bounce, friction, floor: edges !== "none", sides: edges === "sides" || edges === "all", ceiling: edges === "all" });
        if (others !== "none") world.add(obstacles(layers, comp, others, time), { fixed: true });
        const hits = world.add(layers, (layer, i) => ({ ...push(layer, i), release: time + i * delay })).run({ at: time, duration: Math.min(seconds, comp.duration - time) });
        return `${layers.length} ${layers.length === 1 ? "layer" : "layers"}, ${hits.length} ${hits.length === 1 ? "collision" : "collisions"}`;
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
