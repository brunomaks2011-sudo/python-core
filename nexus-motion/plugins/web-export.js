/** Animation for web pages: the movement of layers as CSS keyframes, or as plain numbers. */

const TRACKS = ["x", "y", "rotation", "scaleX", "scaleY", "opacity"];
/** Differences that nobody sees. */
const TOLERANCE = { x: 0.25, y: 0.25, rotation: 0.1, scaleX: 0.002, scaleY: 0.002, opacity: 0.004 };

/** What the layer does from its first to its last moment, with expressions. */
function movement(layer, fps) {
  const count = Math.max(1, Math.round((layer.outPoint - layer.inPoint) * fps));
  const times = range(count + 1).map((i) => lerp(layer.inPoint, layer.outPoint, i / count));
  return layer.sample(["x", "y", "rotation", "scale", "opacity"], times).map(({ scale: [scaleX, scaleY], ...rest }) => ({ ...rest, scaleX, scaleY }));
}

/** Leave out what lies on a straight line between its neighbours (Douglas-Peucker). */
export function simplify(samples) {
  const keep = new Set([0, samples.length - 1]);
  const parts = [[0, samples.length - 1]];
  while (parts.length) {
    const [from, to] = parts.pop();
    const [a, b] = [samples[from], samples[to]];
    let worst = 1;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const k = (samples[i].time - a.time) / (b.time - a.time);
      for (const name of TRACKS) {
        const off = Math.abs(samples[i][name] - lerp(a[name], b[name], k)) / TOLERANCE[name];
        if (off > worst) [worst, at] = [off, i];
      }
    }
    if (at > 0) {
      keep.add(at);
      parts.push([from, at], [at, to]);
    }
  }
  return samples.filter((_, i) => keep.has(i));
}

const short = (n, digits = 2) => String(Number(n.toFixed(digits)));

export default definePlugin({
  id: "nexus.web",
  name: "Web Export",
  version: "1.0.0",
  author: "NEXUS MOTION",
  description: "Writes the movement of layers as CSS animations, or as numbers for your own code.",

  commands: {
    css: {
      name: "Export as CSS Animation",
      description: "Position, rotation, scale and opacity of the selected layers become @keyframes. What a layer gets from its parent or group is not included.",
      needs: "selection",
      params: {
        origin: { value: "end", options: { end: "Where the layer ends", start: "Where the layer starts", middle: "The middle of the composition" }, label: "Elements stand", description: "Where the element is on the page before it is animated" },
        repeat: { value: "infinite", options: { infinite: "Endlessly", 1: "Once" } },
        fps: { value: 30, min: 5, max: 60, step: 1, label: "Samples per second" },
      },
      run({ comp, selection, params, save }) {
        const names = new Set();
        const rules = selection.map((layer) => {
          const words = layer.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "layer";
          const base = /^\d/.test(words) ? `l-${words}` : words;
          let name = base;
          for (let n = 2; names.has(name); n++) name = `${base}-${n}`;
          names.add(name);
          const samples = movement(layer, params.fps);
          const home = params.origin === "middle" ? { x: comp.width / 2, y: comp.height / 2 } : params.origin === "start" ? samples[0] : samples[samples.length - 1];
          const length = layer.outPoint - layer.inPoint;
          const frames = simplify(samples).map((s) => {
            const at = ((s.time - layer.inPoint) / length) * 100;
            const transform = `translate(${short(s.x - home.x)}px, ${short(s.y - home.y)}px) rotate(${short(s.rotation)}deg) scale(${short(s.scaleX, 4)}, ${short(s.scaleY, 4)})`;
            return `  ${short(at, 3)}% { transform: ${transform}; opacity: ${short(s.opacity, 3)}; }`;
          });
          return `.${name} {\n  animation: ${name} ${short(length, 3)}s linear ${short(layer.inPoint, 3)}s ${params.repeat} both;\n}\n@keyframes ${name} {\n${frames.join("\n")}\n}`;
        });
        save(`${comp.name}.css`, `/* ${comp.name}: made with NEXUS MOTION */\n\n${rules.join("\n\n")}\n`);
        return `CSS for ${selection.length} ${selection.length === 1 ? "layer" : "layers"}`;
      },
    },
    data: {
      name: "Export Movement as Data",
      description: "The values of the selected layers for every frame. What a layer gets from its parent or group is not included.",
      needs: "selection",
      params: { format: { value: "json", options: { json: "JSON", csv: "CSV" } } },
      run({ comp, selection, params, save }) {
        const layers = selection.map((layer) => ({ name: layer.name, type: layer.type, start: layer.inPoint, end: layer.outPoint, samples: movement(layer, comp.fps) }));
        if (params.format === "json") {
          const frames = (samples) => Object.fromEntries(["time", ...TRACKS].map((k) => [k, samples.map((s) => Number(s[k].toFixed(4)))]));
          save(`${comp.name}.json`, { composition: comp.name, width: comp.width, height: comp.height, fps: comp.fps, layers: layers.map(({ samples, ...l }) => ({ ...l, frames: frames(samples) })) });
        } else {
          const rows = layers.flatMap((l) => l.samples.map((s) => [`"${l.name.replace(/"/g, '""')}"`, s.time.toFixed(4), ...TRACKS.map((k) => short(s[k], 4))].join(",")));
          save(`${comp.name}.csv`, `layer,time,${TRACKS.join(",")}\n${rows.join("\n")}\n`);
        }
        return `Values of ${layers.length} ${layers.length === 1 ? "layer" : "layers"}`;
      },
    },
  },
});
