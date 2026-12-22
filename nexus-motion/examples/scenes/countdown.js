// title: Countdown
// about: A ring empties every second, then the scene opens
const { seconds, lastWord, background } = controls({
  seconds: { value: 5, min: 1, max: 30, step: 1, label: "Count from" },
  lastWord: "GO",
  background: "#0E0F14",
});
const COLORS = ["#FF3D6E", "#FF7A2F", "#FFC93C", "#2EE6A6", "#28B7FF"];

const count = Math.round(seconds);
scene.setDuration(count + 2);
scene.background(background);

const { width: W, height: H } = scene;
const u = Math.min(W, H) / 1080;
const cx = W / 2;
const cy = H / 2;
const R = 330 * u;

// sixty ticks: one short line, repeated around the centre
const ticks = scene.create("line", { name: "Ticks", x: cx, y: cy, points: [[0, -R - 52 * u], [0, -R - 76 * u]], stroke: { color: "#4A4F60", width: 5 * u }, repeatCount: 60, repeatRotation: 6 });
ticks.animate({ rotation: 30 * count, duration: count, easing: "linear" });
ticks.animate({ opacity: 0, scale: 1.5, delay: count, duration: 0.4, easing: "easeOutQuad" });

const track = scene.create("circle", { name: "Track", x: cx, y: cy, radius: R, fillEnabled: false, stroke: { color: "#22252F", width: 30 * u } });
track.animate({ opacity: 0, delay: count, duration: 0.2 });

for (const i of range(count)) {
  const color = COLORS[i % COLORS.length];
  const ring = scene.create("circle", { name: `Ring ${count - i}`, x: cx, y: cy, radius: R, fillEnabled: false, stroke: { color, width: 30 * u }, start: i, end: i + 1 });
  ring.animate({ trimStart: 1, from: { trimStart: 0 }, delay: i, duration: 1, easing: "easeInOutSine" });

  const digit = scene.create("text", { name: `${count - i}`, text: `${count - i}`, font: "Archivo Black", fontSize: 380 * u, color: "#FFFFFF", x: cx, y: cy, start: i, end: i + 1 });
  digit.animate({ scale: 1, from: { scale: 1.7, opacity: 0 }, opacity: 1, delay: i, duration: 0.35, easing: "easeOutExpo" });
  digit.animate({ scale: 0.7, opacity: 0, delay: i + 0.78, duration: 0.22, easing: "easeInCubic" });
}

// the last word arrives with a wave of colour
const reach = Math.hypot(W, H) / 2;
COLORS.slice(1, 4).forEach((color, i) => {
  const wave = scene.create("circle", { name: `Wave ${i + 1}`, x: cx, y: cy, radius: reach, color, scale: 0, start: count });
  wave.animate({ scale: 1.05, delay: count + i * 0.09, duration: 0.75, easing: "easeOutQuart" });
});
const word = scene.create("text", {
  name: "Last word", text: lastWord, font: "Archivo Black", fontSize: 520 * u, fitWidth: W * 0.86, color: background, x: cx, y: cy, start: count + 0.15,
});
word.animate({ scale: 1, rotation: 0, from: { scale: 0, rotation: -14 }, delay: count + 0.15, duration: 0.9, easing: "springBouncy" });
