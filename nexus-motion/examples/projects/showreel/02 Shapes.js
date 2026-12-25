// Tiles that turn on the beat. Each one is a square with one simple form in it.
import { BEAT, coral, ground, ink, lime, paper, playMusic, sky, violet } from "Style";

const { turns, chance } = controls({
  turns: { value: 0.42, min: 0.1, max: 1, label: "Share that turns", type: "percent" },
  chance: { value: 7, min: 1, max: 999, step: 1, label: "Pattern" },
});

scene.setSize(1920, 1080);
scene.setDuration(4);
ground(coral); // the dot of the scene before
const music = playMusic(4);
seed(`tiles ${chance}`);

const S = 216;
const h = S / 2 + 0.5; // a little overlap, so that no gaps show
const COLUMNS = 9;
const ROWS = 5;
const left = (scene.width - COLUMNS * S) / 2;
const FROM = [1610, 540]; // where the dot was

const FORMS = {
  quarter: `M${-h} ${-h} H${h} A${2 * h} ${2 * h} 0 0 1 ${-h} ${h} Z`,
  half: `M${-h} ${-h} H${h} A${h} ${h} 0 0 1 ${-h} ${-h} Z`,
  leaf: `M${-h} ${-h} A${2 * h} ${2 * h} 0 0 1 ${h} ${h} A${2 * h} ${2 * h} 0 0 1 ${-h} ${-h} Z`,
  corner: `M${-h} ${-h} H${h} L${-h} ${h} Z`,
  roof: `M${-h} ${-h} H${h} L0 0 Z`,
};
// back and front go well together, and neighbors differ
const PAIRS = [[ink, lime], [violet, paper], [paper, coral], [lime, violet], [coral, ink], [sky, ink], [ink, sky], [paper, violet]];

const TARGET = [4, 2]; // the camera flies into this tile at the end
let last = null;
const tiles = range(ROWS).flatMap((r) => range(COLUMNS).map((c) => ({ c, r }))).map(({ c, r }) => {
  const middle = c === TARGET[0] && r === TARGET[1];
  const pair = middle ? [ink, paper] : pick(PAIRS.filter((p) => p[0] !== last));
  last = pair[0];
  const x = left + (c + 0.5) * S;
  const y = (r + 0.5) * S;
  return { c, r, x, y, pair, form: middle ? "circle" : pick([...Object.keys(FORMS), "circle"]), start: Math.hypot(x - FROM[0], y - FROM[1]) / 3400 };
});

for (const { c, r, x, y, pair, start } of tiles) {
  const back = scene.create("rect", { name: `Tile ${c + 1}-${r + 1}`, x, y, width: 2 * h, height: 2 * h, color: pair[0] });
  back.animate({ scale: 1, from: { scale: 0 }, delay: start, duration: 0.5, easing: "easeOutExpo" });
}
for (const { c, r, x, y, pair, form, start } of tiles) {
  const name = `Form ${c + 1}-${r + 1}`;
  const front = form === "circle" ? scene.create("circle", { name, x, y, radius: h * 0.72, color: pair[1] }) : scene.create("path", { name, x, y, d: FORMS[form], color: pair[1] });
  // start in any direction, then a quarter turn on some of the beats, as a wave across the picture
  let angle = randomInt(0, 3) * 90;
  const turn = [[start, angle - 180, "easeOutExpo"], [start + 0.75, angle]];
  const size = [[start, 0, "easeOutBack"], [start + 0.45, 1]];
  for (const beat of music.beats.filter((t) => t > 0.9 && t < 3.4)) {
    if (random() > turns) continue;
    const at = beat + (c + r) * 0.012 - 0.03;
    if (form === "circle") size.push([at, 1, "easeOutQuad"], [at + 0.1, 0.62, "easeOutElastic"], [at + 0.48, 1]);
    else turn.push([at, angle, "easeInOutQuint"], [at + BEAT * 0.85, (angle += pick([90, 90, -90, 180]))]);
  }
  front.keys("rotation", turn);
  front.keys("scale", size);
}

// into the paper colored dot, where the next scene begins
const target = [left + (TARGET[0] + 0.5) * S, (TARGET[1] + 0.5) * S];
const camera = scene.create("camera", { name: "Camera", x: 960, y: 540 });
camera.keys("position", [[3.3, [960, 540], "easeInCubic"], [3.9, target]]);
camera.keys("zoom", [[0, 1.12, "easeOutCubic"], [2.6, 1, "easeInOutSine"], [3.2, 1.03, "easeInExpo"], [4 - 1 / 30, 15]]);
camera.keys("rotation", [[3.3, 0, "easeInCubic"], [4 - 1 / 30, 40]]);
