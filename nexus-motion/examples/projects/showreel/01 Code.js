// A line of code becomes a picture. Every keystroke is a sound in the music.
import { BEAT, coral, ground, ink, lime, paper, playMusic, sky, violet } from "Style";

scene.setSize(1920, 1080);
scene.setDuration(4);
ground(ink);
const music = playMusic(0);

const SIZE = 62;
const STEP = SIZE * 0.6; // every letter of this font has the same width
const LEFT = 170;
const ROWS = [486, 600];
const RUN = 3.5; // when the code is executed

// what is written, in colors like in an editor
const LINES = [
  [["const", "#B79CFF"], [" dot ", paper], ["=", "#8F8AA8"], [" scene.", paper], ["create", sky], ["(", "#8F8AA8"], ['"circle"', lime], [");", "#8F8AA8"]],
  [["dot.", paper], ["animate", sky], ["({ ", "#8F8AA8"], ["scale: ", paper], ["40", coral], [" });", "#8F8AA8"]],
];
const total = LINES.flat().reduce((n, [text]) => n + text.length, 0);

// light behind the code, and the rest of the program, which never ends
scene.create("circle", { name: "Light", x: 760, y: 560, radius: 900, gradient: { type: "radial", from: `${violet}3C`, to: `${violet}00`, start: [0, 0], end: [900, 0] } });
const rest = scene.create("text", {
  name: "More code",
  text: range(26).map((i) => `${" ".repeat((i * 5) % 9)}${["for (const beat of music.beats) {", "layer.keys(\"scale\", [[beat, 1.2], [beat + 0.3, 1]]);", "}", "const ring = scene.create(\"circle\", { radius: 240 });", "ring.expression(\"rotation\", \"time * 90\");", "animate(title, { reveal: 1, duration: 0.8 });", "scene.marker(4, \"Shapes\");"][i % 7]}`).join("\n"),
  font: "JetBrains Mono", fontSize: 30, lineHeight: 1.7, align: "left", color: "#8F8AA8", opacity: 0.09, x: LEFT, y: 640,
});
rest.animate({ y: 440, duration: scene.duration, easing: "linear" });

// the keystrokes: this many letters are there after each sound
const keys = music.hits.filter((t) => t < RUN - 0.15);
const typed = keys.map((t, i) => [t, Math.round(((i + 1) / keys.length) * total)]);

let before = 0;
LINES.forEach((line, row) => {
  scene.create("text", { name: `Number ${row + 1}`, text: String(row + 1), font: "JetBrains Mono", fontSize: SIZE * 0.6, color: "#8F8AA8", opacity: 0.45, align: "right", x: LEFT - 46, y: ROWS[row] });
  let column = 0;
  for (const [text, color] of line) {
    const word = scene.create("text", { name: `“${text.trim()}”`, key: `word ${row}-${column}`, text, font: "JetBrains Mono", fontWeight: 500, fontSize: SIZE, color, align: "left", x: LEFT + column * STEP, y: ROWS[row], reveal: 0, revealStyle: "type" });
    const from = before;
    word.keys("reveal", [[0, 0, "hold"], ...typed.map(([t, n]) => [t, clamp((n - from) / text.length, 0, 1), "hold"])]);
    column += text.length;
    before += text.length;
  }
});

const first = LINES[0].reduce((n, [text]) => n + text.length, 0);
const caret = scene.create("rect", { name: "Caret", width: STEP * 0.92, height: SIZE * 1.24, radius: 4, color: lime, opacity: 0.9, x: LEFT + STEP / 2, y: ROWS[0] });
caret.keys("position", [[0, [LEFT + STEP / 2, ROWS[0]], "hold"], ...typed.map(([t, n]) => [t, n < first ? [LEFT + (n + 0.5) * STEP, ROWS[0]] : [LEFT + (n - first + 0.5) * STEP, ROWS[1]], "hold"])]);
caret.keys("opacity", [[RUN - 0.12, 0.9, "hold"], [RUN - 0.04, 0, "hold"]]);

// the first line makes the dot, the second one lets it fill the picture
const born = typed.find(([, n]) => n >= first)[0];
const dot = scene.create("circle", { name: "Dot", x: 1610, y: 540, radius: 60, color: coral, start: born });
dot.keys("scale", [[born, 0, "easeOutElastic"], [born + 0.9, 1], [RUN - 0.25, 1, "easeOutQuad"], [RUN - 0.02, 0.72, "easeInExpo"], [4 - 1 / 30, 31]]);
const ring = scene.create("circle", { name: "Ring", x: 1610, y: 540, radius: 60, fillEnabled: false, stroke: { color: coral, width: 6 }, start: born });
for (const t of [born, 2.5, 3]) ring.keys("scale", [[t, 1, "easeOutExpo"], [t + BEAT * 0.98, 3.4, "hold"]]).keys("opacity", [[t, 1, "easeOutQuad"], [t + BEAT * 0.98, 0, "hold"]]);
