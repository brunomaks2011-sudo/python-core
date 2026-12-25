// One sentence, a new shot every two beats: "Every letter has its rhythm".
import { BEAT, coral, ground, ink, lime, paper, playMusic, sky, violet } from "Style";

scene.setSize(1920, 1080);
scene.setDuration(4);
ground(paper);
playMusic(8);

const { width: W, height: H } = scene;
const SHOT = BEAT * 2;
const heavy = { font: "Archivo Black", fontWeight: 400 };

/** A shot: what is made in it is only there for two beats. */
const shot = (n, make) => make(n * SHOT, { start: n * SHOT, end: (n + 1) * SHOT });

// EVERY: cut into three slices that slide into place, and out again
shot(0, (t, during) => {
  const cap = 480 * 0.703;
  [-1, 0, 1].forEach((part) => {
    const slice = scene.create("text", { name: `Every ${part + 2}`, text: "EVERY", ...heavy, fontSize: 480, color: part ? ink : coral, x: W / 2, y: H / 2, ...during });
    slice.mask({ rect: [2400, cap / 3 + 1], y: (part * cap) / 3 - 8 });
    const way = part ? part : -1;
    slice.keys("x", [[t, W / 2 + way * 1500, "easeOutExpo"], [t + 0.5, W / 2 + way * 18, "easeInOutSine"], [t + 0.72, W / 2 - way * 18, "easeInExpo"], [t + SHOT, W / 2 - way * 1500]]);
  });
});

// LETTER: rows that run against each other
shot(1, (t, during) => {
  scene.create("solid", { name: "Letter back", color: ink, ...during });
  range(5).forEach((r) => {
    const middle = r === 2;
    const way = r % 2 ? 1 : -1;
    const row = scene.create("text", {
      name: `Letter ${r + 1}`, text: Array(5).fill("LETTER").join(" "), ...heavy, fontSize: 262, x: W / 2, y: H / 2 + (r - 2) * 222, ...during,
      ...(middle ? { color: lime } : { color: "#00000000", strokeEnabled: true, stroke: paper, strokeWidth: 3, opacity: 0.6 }),
    });
    row.keys("x", [[t, W / 2 - way * 1300, "easeOutExpo"], [t + 0.55, W / 2, "linear"], [t + SHOT, W / 2 + way * 130]]);
  });
});

// HAS ITS: two halves that change places in color
shot(2, (t, during) => {
  [["HAS", violet, lime, -1], ["ITS", sky, ink, 1]].forEach(([text, back, front, side]) => {
    const x = W / 2 + (side * W) / 4;
    const panel = scene.create("rect", { name: `${text} back`, x, y: H / 2, width: W / 2 + 1, height: H, color: back, ...during });
    const word = scene.create("text", { name: text, text, ...heavy, fontSize: 400, fitWidth: 800, color: front, x, y: H / 2, ...during });
    for (const layer of [panel, word]) layer.animate({ y: H / 2, from: { y: H / 2 + side * H }, delay: t, duration: 0.42, easing: "easeOutExpo" });
    panel.keys("color", [[t, back, "hold"], [t + BEAT, front === ink ? ink : lime]]);
    word.keys("color", [[t, front, "hold"], [t + BEAT, back]]);
    word.keys("scale", [[t + BEAT, 1.16, "easeOutExpo"], [t + SHOT, 1]]);
  });
});

// RHYTHM: every letter stretches with its own part of the sound, from low to high
shot(3, (t, during) => {
  scene.create("solid", { name: "Rhythm back", color: coral, ...during });
  const WIDTHS = { R: 0.778, H: 0.833, Y: 0.778, T: 0.722, M: 0.944 };
  const size = 330;
  const column = W / 6;
  [..."RHYTHM"].forEach((letter, i) => {
    const wide = (column - 16) / (WIDTHS[letter] * size);
    // the layer stands on its baseline
    const it = scene.create("text", { name: `${letter} ${i + 1}`, text: letter, ...heavy, fontSize: size, color: ink, x: (i + 0.5) * column, y: H - 60, anchor: [0, size * 0.334], scale: [wide, 1], ...during });
    it.expression("scale", `[value[0], (1.1 + 2.7 * audio().level(${short(i / 6)}, time, 0.35)) * linear(time, ${t}, ${t + 0.12}, 0, 1)]`);
  });
  // the bars of an equalizer close the scene
  range(6).forEach((i) => {
    const bar = scene.create("rect", { name: `Bar ${i + 1}`, x: (i + 0.5) * column, y: H, anchor: [0, H / 2], width: column + 1, height: H, color: ink, ...during });
    bar.animate({ scale: [1, 1], from: { scale: [1, 0] }, delay: t + 0.54 + [0.02, 0.12, 0, 0.16, 0.06, 0.1][i], duration: 0.22, easing: "easeInQuart" });
  });
});

function short(n) {
  return +n.toFixed(3);
}
