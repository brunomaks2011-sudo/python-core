/** Animated charts from a table: .csv files as spreadsheets write them, or .json. */

const COLORS = ["#4CC9FF", "#7C4DFF", "#FF5C8A", "#FFB547", "#19E3B1"];
const grow = (t) => 1 - (1 - clamp(t, 0, 1)) ** 4;

/** Rows of a CSV file. Quotes may hold separators and line breaks. */
export function table(text) {
  const head = text.slice(0, text.indexOf("\n") >>> 0);
  const separator = [";", "\t", ","].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const row = rows[rows.length - 1];
    if (quoted) {
      if (c !== '"') row[row.length - 1] += c;
      else if (text[i + 1] === '"') row[row.length - 1] += text[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === separator) row.push("");
    else if (c === "\n") rows.push([""]);
    else if (c !== "\r") row[row.length - 1] += c;
  }
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some(Boolean));
}

/** "1,234.5", "1.234,5" and "12 %" are numbers too. NaN when it is none. */
export function number(v) {
  if (typeof v === "number") return v;
  let s = String(v ?? "").replace(/[\s%€$£]/g, "");
  if (/,\d{1,2}$/.test(s) && !/\.\d+$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  s = s.replace(/,/g, "");
  return s === "" ? NaN : Number(s);
}

/** [{ label, value }] from a file: the first column names them, `column` has the numbers. */
export function read(file, column = 2) {
  let rows;
  if (/\.json$/i.test(file.name)) {
    const data = JSON.parse(file.text);
    const list = Array.isArray(data) ? data.map((d, i) => (d && typeof d === "object" ? Object.values(d) : [String(i + 1), d])) : Object.entries(data);
    rows = list.map((r) => r.map((x) => x ?? ""));
  } else rows = table(file.text);
  const points = rows.map((r) => ({ label: String(r[0]), value: number(r.length > 1 ? r[column - 1] : r[0]) })).filter((p) => Number.isFinite(p.value));
  if (!points.length) throw new Error(`Column ${column} of ${file.name} has no numbers`);
  if (points.length > 200) throw new Error(`${file.name} has ${points.length} values. A chart has room for 200`);
  return points;
}

const style = {
  column: { value: 2, min: 1, max: 50, step: 1, label: "Column with the numbers" },
  title: "",
  color: COLORS[0],
  highlight: { value: COLORS[2], label: "Color of the highest" },
  textColor: "#E8EEF8",
  decimals: { value: 0, min: 0, max: 4, step: 1 },
  seconds: { value: 1.2, min: 0.1, max: 10, unit: "s", label: "Time to grow" },
};

/** A smooth line through points that never goes higher or lower than they do: [x, y, inX, inY, outX, outY]. */
function smoothLine(spots) {
  const slope = (i) => (spots[i + 1][1] - spots[i][1]) / (spots[i + 1][0] - spots[i][0]);
  return spots.map(([x, y], i) => {
    const [a, b] = [slope(Math.max(0, i - 1)), slope(Math.min(spots.length - 2, i))];
    const m = a * b > 0 ? (2 * a * b) / (a + b) : 0;
    const back = i ? (x - spots[i - 1][0]) / 3 : 0;
    const on = i < spots.length - 1 ? (spots[i + 1][0] - x) / 3 : 0;
    return [x, y, -back, -back * m, on, on * m];
  });
}

/** Measures that both charts share. Charts start at the playhead and fill the picture. */
function layout({ comp, time }, points) {
  const u = Math.min(comp.width, comp.height) / 1080;
  const [left, right, top, base] = [comp.width * 0.09, comp.width * 0.91, comp.height * 0.26, comp.height * 0.84];
  const high = Math.max(0, ...points.map((p) => p.value));
  const low = Math.min(0, ...points.map((p) => p.value));
  const y = (v) => base - ((v - low) / (high - low || 1)) * (base - top);
  const step = (right - left) / points.length;
  return { u, left, right, top, base, y, step, x: (i) => left + step * (i + 0.5), start: time, size: Math.min(34 * u, step * 0.42) };
}

function frame({ comp, params }, l, points, layers) {
  if (params.title) {
    layers.push(comp.add("text", { name: "Title", text: params.title, start: l.start, font: "Space Grotesk", fontWeight: 700, fontSize: 64 * l.u, align: "left", fitWidth: l.right - l.left, color: params.textColor, x: l.left, y: comp.height * 0.13 }));
  }
  const axis = comp.add("rect", { name: "Baseline", start: l.start, x: l.left, y: l.y(0), anchor: [-(l.right - l.left) / 2, 0], width: l.right - l.left, height: 3 * l.u, color: params.textColor, opacity: 0.35 });
  axis.animate({ scale: [1, 1], from: { scale: [0, 1] }, at: l.start, duration: 0.6, easing: "easeInOutQuart" });
  layers.push(axis);
  // many labels: only as many as there is room for
  const every = Math.ceil((60 * l.u) / l.step);
  points.forEach((p, i) => {
    if (i % every === 0) layers.push(comp.add("text", { name: `Label ${p.label}`, text: p.label, start: l.start, fontWeight: 500, fontSize: Math.min(30 * l.u, l.step * every * 0.4), fitWidth: l.step * every * 0.95, color: params.textColor, opacity: 0.75, x: l.x(i), y: l.base + 44 * l.u }));
  });
}

export default definePlugin({
  id: "nexus.charts",
  name: "Charts from Data",
  version: "1.0.0",
  author: "NEXUS MOTION",
  description: "Animated bar and line charts from .csv and .json files, made of ordinary layers.",

  commands: {
    bars: {
      name: "Bar Chart from Data",
      description: "The first column of the table has the names.",
      needs: "composition",
      file: ["csv", "tsv", "json"],
      params: style,
      run(ctx) {
        const { comp, params, file } = ctx;
        const points = read(file, params.column);
        const l = layout(ctx, points);
        const best = Math.max(...points.map((p) => p.value));
        const layers = [];
        points.forEach((p, i) => {
          const height = Math.max(1, Math.abs(l.y(p.value) - l.y(0)));
          const up = p.value >= 0 ? 1 : -1;
          const color = p.value === best ? params.highlight : params.color;
          const at = l.start + 0.3 + Math.min(1.5 / points.length, 0.1) * i;
          // the anchor is the edge on the baseline, so that is where it grows from
          const bar = comp.add("rect", { name: `Bar ${p.label}`, start: l.start, x: l.x(i), y: l.y(0), anchor: [0, (up * height) / 2], width: l.step * 0.62, height, color });
          bar.animate({ scale: [1, 1], from: { scale: [1, 0] }, at, duration: params.seconds, easing: "nexus.charts/grow" });
          layers.push(bar);
          if (l.size < 7) return;
          const text = comp.add("text", { name: `Value ${p.label}`, text: p.value.toFixed(params.decimals), start: l.start, font: "Space Grotesk", fontWeight: 700, fontSize: l.size, color, x: l.x(i), y: l.y(p.value) - up * l.size });
          text.expression("text", `countUp(${p.value}, ${(at - l.start).toFixed(3)}, ${params.seconds}, ${params.decimals})`);
          text.animate({ y: l.y(p.value) - up * l.size, opacity: 1, from: { y: l.y(0) - up * l.size, opacity: 0 }, at, duration: params.seconds, easing: "nexus.charts/grow" });
          layers.push(text);
        });
        frame(ctx, l, points, layers);
        comp.group("Bar chart", layers).collapsed = true;
        return `Bar chart with ${points.length} values`;
      },
    },
    line: {
      name: "Line Chart from Data",
      description: "The first column of the table has the names.",
      needs: "composition",
      file: ["csv", "tsv", "json"],
      params: { ...style, smooth: { value: true, label: "Round the line" }, dots: true },
      run(ctx) {
        const { comp, params, file } = ctx;
        const points = read(file, params.column);
        const l = layout(ctx, points);
        const spots = points.map((p, i) => [l.x(i), l.y(p.value)]);
        const layers = [];
        const wire = comp.add("path", { name: "Line", start: l.start, x: 0, y: 0, points: params.smooth && spots.length > 1 ? smoothLine(spots) : spots, fillEnabled: false, strokeEnabled: true, stroke: params.color, strokeWidth: 7 * l.u, lineCap: "round", lineJoin: "round" });
        wire.animate({ trimEnd: 1, from: { trimEnd: 0 }, at: l.start + 0.3, duration: params.seconds, easing: "easeInOutCubic" });
        layers.push(wire);
        const best = Math.max(...points.map((p) => p.value));
        points.forEach((p, i) => {
          const at = l.start + 0.3 + params.seconds * (0.1 + (0.85 * i) / points.length);
          const color = p.value === best ? params.highlight : params.color;
          if (params.dots) {
            const dot = comp.add("circle", { name: `Dot ${p.label}`, start: l.start, radius: Math.min(11 * l.u, l.step * 0.3), color, x: spots[i][0], y: spots[i][1] });
            dot.animate({ scale: [1, 1], from: { scale: [0, 0] }, at, duration: 0.4, easing: "easeOutBack" });
            layers.push(dot);
          }
          if (l.size < 12) return;
          const text = comp.add("text", { name: `Value ${p.label}`, text: p.value.toFixed(params.decimals), start: l.start, font: "Space Grotesk", fontWeight: 700, fontSize: l.size, color, x: spots[i][0], y: spots[i][1] - l.size * 1.1 });
          text.animate({ opacity: 1, from: { opacity: 0 }, at, duration: 0.4 });
          layers.push(text);
        });
        frame(ctx, l, points, layers);
        comp.group("Line chart", layers).collapsed = true;
        return `Line chart with ${points.length} values`;
      },
    },
  },

  easings: { grow: { name: "Grow", ease: grow } },
  expressions: {
    /** Counts along with a bar that grows with the easing nexus.charts/grow. */
    countUp(value, delay = 0, seconds = 1, decimals = 0) {
      return (value * grow((this.time - this.startTime - delay) / seconds)).toFixed(decimals);
    },
  },
});
