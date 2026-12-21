// title: Kinetic type
// about: Big words cut on the beat, each with its own move
const BPM = 128;
const SCENES = [
  { word: "MAKE", back: "#FF4B2B", ink: "#FFF3E4", move: "slam" },
  { word: "YOUR", back: "#FFF3E4", ink: "#141414", move: "rise" },
  { word: "WORDS", back: "#2447FF", ink: "#FFF3E4", move: "zoom" },
  { word: "MOVE", back: "#141414", ink: "#FFE14A", move: "stack" },
];

const beat = 60 / BPM;
const hold = beat * 2;
const finale = hold * (SCENES.length - 1);
scene.setDuration(finale + beat * 8);
const { width: W, height: H } = scene;
const u = Math.min(W, H) / 1080;
scene.background(SCENES[SCENES.length - 1].back);

const big = (word, props) => scene.create("text", { name: word, text: word, font: "Archivo Black", fontSize: H * 0.8, fitWidth: W * 0.92, x: W / 2, y: H / 2, ...props });

SCENES.forEach(({ word, back, ink, move }, i) => {
  const at = i * hold;
  scene.marker(at, word);
  if (move === "stack") return stack(word, ink, at);
  scene.create("solid", { name: `${word} back`, color: back, start: at, end: at + hold });
  const t = big(word, { color: ink, start: at, end: at + hold });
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
function stack(word, ink, at) {
  const size = W > H ? 300 * u : 230 * u;
  const rows = Math.ceil(H / (size * 0.86)) + 1;
  const text = Array(8).fill(word).join(" ");
  for (const r of range(rows)) {
    const middle = r === Math.floor(rows / 2);
    const way = r % 2 ? 1 : -1;
    const y = H / 2 + (r - Math.floor(rows / 2)) * size * 0.86;
    const row = scene.create("text", {
      name: `Row ${r + 1}`, text, font: "Archivo Black", fontSize: size, x: W / 2, y, start: at,
      ...(middle ? { color: ink } : { color: "#00000000", strokeEnabled: true, stroke: ink, strokeWidth: 4 * u, opacity: 0.55 }),
    });
    row.animate({ x: W / 2 + way * 420 * u, from: { x: W / 2 - way * 420 * u }, delay: at, duration: scene.duration - at, easing: "linear" });
    row.animate({ scale: [1, 1], from: { scale: [1, 0] }, delay: at + Math.abs(r - Math.floor(rows / 2)) * beat * 0.25, duration: beat, easing: "easeOutExpo" });
  }
}
