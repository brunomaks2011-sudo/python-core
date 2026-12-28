// title: Marble run
// about: Marbles roll down drawn tracks, tip a seesaw and pile up on the title
const { title, marbles, bounce, take, background, ink } = controls({
  title: "MARBLE RUN",
  marbles: { value: 24, min: 1, max: 40, step: 1 },
  bounce: { type: "percent", value: 0.45, label: "Bounciness" },
  take: { value: 1, min: 1, max: 50, step: 1, label: "Take" },
  background: "#F6EFE3",
  ink: "#23202B",
});
const COLORS = [["#FF5A4E", "#FFD8CF"], ["#FFB000", "#FFF0C2"], ["#17A398", "#C9F2EA"], ["#3A6DF0", "#D2DEFF"], ["#B14BE0", "#F0D9FF"]];

scene.setDuration(10);
scene.background(background);
seed(take);

const { width: W, height: H } = scene;
const u = Math.min(W, H) / 1080;
const tall = H > W;

const word = scene.create("text", { name: "Title", text: title, font: "Archivo Black", fontSize: 210 * u, fitWidth: W * 0.72, color: ink, x: W / 2, y: H - 125 * u, revealStyle: "slide" });
animate(word, { reveal: 1, from: { reveal: 0 }, duration: 0.8, easing: "linear" });

// tracks lead to and fro, each steep at first and nearly flat at its end
const count = tall ? 3 : 2;
const [first, distance, drop] = tall ? [0.07, 0.18, 0.12] : [0.06, 0.22, 0.23];
const tracks = range(count).map((i) => {
  const [from, to] = i % 2 ? [1.02, tall ? 0.36 : 0.44] : [-0.02, 0.62];
  const points = [[0, 0], [0.3, 0.45], [0.65, 0.8], [1, 1]].map(([x, y]) => [lerp(from, to, x) * W, (first + i * distance + y * drop) * H]);
  const line = scene.create("path", { name: `Track ${i + 1}`, x: 0, y: 0, path: curve(points), fill: false, stroke: { color: ink, width: 16 * u } });
  animate(line, { trimEnd: 1, from: { trimEnd: 0 }, delay: i * 0.25, duration: 0.7, easing: "easeInOutCubic" });
  return { line, end: points[3] };
});

// a plank on a pin turns as it likes
const [x, y] = tracks[count - 1].end;
const pin = [x + (count % 2 ? 180 : -180) * u, y + 130 * u];
const plank = scene.create("rect", { name: "Seesaw", x: pin[0], y: pin[1], width: 370 * u, height: 22 * u, radius: 11 * u, color: ink });
scene.create("circle", { name: "Pin", x: pin[0], y: pin[1], radius: 6 * u, color: background });

const paint = new Map();
const balls = range(marbles).map((i) => {
  const [color, light] = COLORS[i % COLORS.length];
  const ball = scene.create("circle", { name: `Marble ${i + 1}`, x: W * (tall ? 0.09 : 0.16) + random(-20, 20) * u, y: -50 * u, radius: pick([22, 27, 33]) * u, gradient: { colors: [color, color, light, light], angle: 60 } });
  paint.set(ball, color);
  return ball;
});

const hits = physics({ gravity: 2600 * u, bounce, friction: 0.5, sides: true })
  .add([word, ...tracks.map((t) => t.line)], { fixed: true })
  .add(plank, { bounce: 0.1 })
  .link(plank, pin, { length: 0 })
  .add(balls, (ball, i) => ({ release: 0.6 + i * 0.16 }))
  .run();

// a ring wherever something lands hard
for (const { time, x, y, speed, layer } of hits.filter((h) => h.speed > 450 * u).slice(0, 80)) {
  const ring = scene.create("circle", { name: "Hit", x, y, radius: 60 * u, fill: false, stroke: { color: paint.get(layer) ?? ink, width: 5 * u }, start: time, end: time + 0.4 });
  animate(ring, { scale: 1, opacity: 0, from: { scale: 0.2, opacity: 1 }, delay: time, duration: 0.4, easing: "easeOutCubic" });
}
