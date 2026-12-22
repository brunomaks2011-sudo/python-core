// title: Bar chart
// about: Bars grow while their numbers count up, the best one stands out
const { title, note, bars, best } = controls({
  title: "Monthly active users",
  note: "in thousands, January to June",
  bars: { value: "#3D4A66", label: "Bars" },
  best: { value: "#4CC9FF", label: "Best bar" },
});
const DATA = [
  { label: "Jan", value: 18 },
  { label: "Feb", value: 24 },
  { label: "Mar", value: 31 },
  { label: "Apr", value: 29 },
  { label: "May", value: 46 },
  { label: "Jun", value: 58 },
];

scene.setDuration(6);
scene.background("#0F131C");

const { width: W, height: H } = scene;
const u = Math.min(W, H) / 1080;
const left = W * 0.09;
const right = W * 0.91;
const base = H * 0.84;
const top = H * 0.32;
const most = Math.max(...DATA.map((d) => d.value));
const step = (right - left) / DATA.length;
const barWidth = Math.min(step * 0.62, 190 * u);

const heading = scene.create("text", {
  name: "Title", text: title, font: "Space Grotesk", fontWeight: 700, fontSize: 76 * u, align: "left", fitWidth: right - left, color: "#F4F7FB",
  x: left, y: H * 0.12, revealStyle: "rise", revealMode: "words", revealClip: true, reveal: 0,
});
heading.animate({ reveal: 1, delay: 0.1, duration: 0.9, easing: "linear" });
const line = scene.create("text", { name: "Note", text: note, fontWeight: 400, fontSize: 36 * u, align: "left", fitWidth: right - left, color: "#8A96AB", x: left, y: H * 0.12 + 74 * u });
line.animate({ opacity: 1, from: { opacity: 0 }, delay: 0.6, duration: 0.6 });

const axis = scene.create("rect", { name: "Baseline", x: left, y: base, anchor: [-(right - left) / 2, 0], width: right - left, height: 3 * u, color: "#39435A" });
axis.animate({ scale: [1, 1], from: { scale: [0, 1] }, delay: 0.4, duration: 0.8, easing: "easeInOutQuart" });

DATA.forEach(({ label, value }, i) => {
  const x = left + step * (i + 0.5);
  const height = ((base - top) * value) / most;
  const from = 0.8 + i * 0.1;
  const paint = value === most ? best : bars;

  // bars grow from the baseline because their anchor is the bottom edge
  const bar = scene.create("rect", { name: `Bar ${label}`, x, y: base - 1.5 * u, anchor: [0, height / 2], width: barWidth, height, color: paint });
  bar.animate({ scale: [1, 1], from: { scale: [1, 0] }, delay: from, duration: 1.2, easing: "easeOutExpo" });

  // the number is an expression that reads the height of its bar
  const number = scene.create("text", { name: `Value ${label}`, text: `${value}`, font: "Space Grotesk", fontWeight: 700, fontSize: 48 * u, color: value === most ? best : "#D5DCE8", x, y: base - height - 42 * u });
  number.expression("text", `String(Math.round(thisComp.layer("Bar ${label}").scale[1] * ${value}))`);
  number.animate({ y: base - height - 42 * u, opacity: 1, from: { y: base - 42 * u, opacity: 0 }, delay: from, duration: 1.2, easing: "easeOutExpo" });

  const month = scene.create("text", { name: `Label ${label}`, text: label, fontWeight: 500, fontSize: 34 * u, color: "#8A96AB", x, y: base + 44 * u });
  month.animate({ opacity: 1, from: { opacity: 0 }, delay: from - 0.2, duration: 0.5 });
});
