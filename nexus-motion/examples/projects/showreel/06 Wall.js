// All scenes of the film at once. Compositions are layers here: they can be nested, moved
// and cut like anything else, and follow every change of their scripts.
import { ground, ink, lime, paper, playMusic } from "Style";

scene.setSize(1920, 1080);
scene.setDuration(4);
ground(paper).set({ scale: 5 }); // larger than what the camera sees when it is far away
playMusic(20);

const GAP = 90;
const place = (column, row) => [960 + (column - 1) * (1920 + GAP), 540 + (row - 0.5) * (1080 + GAP)];

const TILES = [
  { name: "01 Code", column: 0, row: 0 },
  { name: "02 Shapes", column: 1, row: 0 },
  { name: "03 Type", column: 2, row: 0 },
  { name: "04 Space", column: 0, row: 1 },
  { name: "05 Sound", column: 1, row: 1, from: 4 }, // it goes on where the film has left it
];
for (const { name, column, row, from = 0 } of TILES) {
  const [x, y] = place(column, row);
  const tile = scene.create("composition", { name, composition: name, x, y, startTime: -from, start: 0, end: scene.duration, muted: true });
  tile.mask({ rect: [1920, 1080], radius: 36 });
}
// the last tile is empty but for a dot, which is where the next scene begins
const [endX, endY] = place(2, 1);
scene.create("rect", { name: "Last tile", x: endX, y: endY, width: 1920, height: 1080, radius: 36, color: ink });
const dot = scene.create("circle", { name: "Dot", x: endX, y: endY, radius: 40, color: lime });
dot.animate({ scale: 1, from: { scale: 0 }, delay: 1.5, duration: 0.6, easing: "easeOutBack" });

// back from one tile, along the wall, and into another one
const camera = scene.create("camera", { name: "Camera" });
camera.keys("position", [[0, place(1, 1), "easeInOutCubic"], [1.3, [960, 540], "easeInOutSine"], [2.6, [1010, 540], "easeInOutCubic"], [3.85, [endX, endY]]]);
camera.keys("zoom", [[0, 1, "easeInOutQuart"], [1.3, 0.312, "easeInOutSine"], [2.6, 0.33, "easeInOutQuart"], [3.85, 1.02]]);
camera.keys("rotation", [[0, 0, "easeInOutCubic"], [1.3, -5, "easeInOutSine"], [2.6, -3, "easeInOutCubic"], [3.85, 0]]);
