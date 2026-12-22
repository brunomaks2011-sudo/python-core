// title: Shape loop
// about: One shape turns into the next, loops without a seam
const { step } = controls({ step: { value: 1.5, min: 0.4, max: 10, step: 0.1, unit: "s", label: "Time per shape" } });
const LOOKS = [
  { back: "#FFD166", ink: "#EF476F" },
  { back: "#EF476F", ink: "#FFF1E0" },
  { back: "#118AB2", ink: "#FFD166" },
  { back: "#06D6A0", ink: "#073B4C" },
];

scene.setDuration(step * LOOKS.length);
const { width: W, height: H } = scene;
const u = Math.min(W, H) / 1080;
const R = 300 * u;

// Every outline has the same number of points in the same order, so they blend cleanly.
// 80 points: one every 4.5 degrees, which meets the corners of all four shapes.
const outline = (radius) => path(range(80).map((i) => {
  const a = (i / 80) * TAU;
  return [Math.sin(a) * radius(a) * R, -Math.cos(a) * radius(a) * R];
}), true);
const circle = () => 1;
const square = (a) => 0.88 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
const flower = (a) => 0.98 + 0.17 * Math.cos(8 * a);
const star = (a) => {
  const [tip, dent, part] = [1.32, 0.56, PI / 5];
  const k = a % (2 * part);
  const from = Math.min(k, 2 * part - k); // angle from the nearest tip
  return (tip * dent * Math.sin(part)) / (tip * Math.sin(from) + dent * Math.sin(part - from));
};
const shapes = [circle, star, square, flower].map(outline);

const back = scene.create("solid", { name: "Back", color: LOOKS[0].back });
// echoes follow the main shape a little later
const layers = [3, 2, 1, 0].map((echo) => scene.create("path", { name: echo ? `Echo ${echo}` : "Shape", x: W / 2, y: H / 2, path: shapes[0], color: LOOKS[0].ink, scale: 1 + echo * 0.32, opacity: echo ? 0.34 - echo * 0.08 : 1 }));

LOOKS.forEach((_, i) => {
  const next = (i + 1) % LOOKS.length;
  const at = i * step + step * 0.4;
  const duration = step * 0.5;
  back.animate({ color: LOOKS[next].back, delay: at, duration, easing: "easeInOutCubic" });
  layers.forEach((layer, k) => {
    const lag = (3 - k) * 0.03;
    layer.animate({ path: shapes[next], rotation: (i + 1) * 90, delay: at + lag, duration, easing: "easeInOutBack" });
    layer.animate({ color: LOOKS[next].ink, delay: at + lag, duration, easing: "easeInOutCubic" });
  });
});
