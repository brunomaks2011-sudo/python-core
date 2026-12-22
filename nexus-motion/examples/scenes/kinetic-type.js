// title: Kinetic type
// about: Big words cut on the beat, each with its own move
const { text, bpm } = controls({
  text: "MAKE YOUR WORDS MOVE",
  bpm: { value: 128, min: 40, max: 240, step: 1, label: "Beats per minute" },
});
// the words take turns with these, the last word gets the finale
const LOOKS = [
  { back: "#FF4B2B", ink: "#FFF3E4", move: "slam" },
  { back: "#FFF3E4", ink: "#141414", move: "rise" },
  { back: "#2447FF", ink: "#FFF3E4", move: "zoom" },
];
const FINALE = { back: "#141414", ink: "#FFE14A" };

const words = text.trim().split(/\s+/).slice(0, 60);
const last = words.pop() || "MOVE";
const beat = 60 / bpm;
const hold = beat * 2;
const finale = hold * words.length;
scene.setDuration(finale + beat * 8);
const { width: W, height: H } = scene;
const u = Math.min(W, H) / 1080;
scene.background(FINALE.back);

words.forEach((word, i) => {
  const { back, ink, move } = LOOKS[i % LOOKS.length];
  const at = i * hold;
  const name = `${i + 1} ${word}`;
  scene.marker(at, word);
  scene.create("solid", { name: `${name} back`, color: back, start: at, end: at + hold });
  const t = scene.create("text", { name, text: word, font: "Archivo Black", fontSize: H * 0.8, fitWidth: W * 0.92, color: ink, x: W / 2, y: H / 2, start: at, end: at + hold });
  if (move === "slam") {
    t.animate({ scale: 1, rotation: 0, from: { scale: 2.6, rotation: -8 }, delay: at, duration: beat * 0.7, easing: "easeOutExpo" });
    t.animate({ scale: 0.92, delay: at + beat, duration: beat, easing: "easeInOutSine" });
  }
  if (move === "rise") {
    t.set({ revealStyle: "rise", revealClip: true, revealOverlap: 0.5 });
    t.animate({ reveal: 1, from: { reveal: 0 }, delay: at, duration: beat * 1.2, easing: "linear" });
  }
  if (move === "zoom") {
    t.set({ revealStyle: "zoom", revealOrder: "random", revealAmount: 1.6, revealOverlap: 0.4 });
    t.animate({ reveal: 1, from: { reveal: 0 }, delay: at, duration: beat, easing: "linear" });
  }
});

// the last word repeats down the frame, every second row runs the other way
scene.marker(finale, last);
const size = W > H ? 300 * u : 230 * u;
const rows = Math.ceil(H / (size * 0.86)) + 1;
const middle = Math.floor(rows / 2);
// enough words to fill the row at both ends of its way
const line = Array(Math.ceil((W / size + 3) / ((last.length + 1) * 0.35)) + 1).fill(last).join(" ");
for (const r of range(rows)) {
  const way = r % 2 ? 1 : -1;
  const row = scene.create("text", {
    name: `Row ${r + 1}`, text: line, font: "Archivo Black", fontSize: size, x: W / 2, y: H / 2 + (r - middle) * size * 0.86, start: finale,
    ...(r === middle ? { color: FINALE.ink } : { color: "#00000000", strokeEnabled: true, stroke: FINALE.ink, strokeWidth: 4 * u, opacity: 0.55 }),
  });
  row.animate({ x: W / 2 + way * 420 * u, from: { x: W / 2 - way * 420 * u }, delay: finale, duration: scene.duration - finale, easing: "linear" });
  row.animate({ scale: [1, 1], from: { scale: [1, 0] }, delay: finale + Math.abs(r - middle) * beat * 0.25, duration: beat, easing: "easeOutExpo" });
}
