// Everything here follows the music: the bars show how loud each tone is, the ball jumps on
// the beat and counts along. The bars and the dial are generators of two bundled plugins.
import { BEAT, coral, ground, ink, lime, paper, playMusic, sky, violet } from "Style";

scene.setSize(1920, 1080);
scene.setDuration(8); // four seconds in the film, and four more on the wall
ground(ink);
const music = playMusic(16);

const [x, y] = scene.center;
const RADIUS = 146; // as big as the ball at the end of the 3D scene

// a new color flows out of the middle on every bar and in between
const waves = [violet, coral, ink, sky, violet, coral, ink, sky];
waves.forEach((color, i) => {
  const at = i * BEAT * 2;
  const wave = scene.create("circle", { name: `Wave ${i + 1}`, x, y, radius: 1190, color, start: at });
  wave.keys("scale", [[at, 0.1, "easeOutQuart"], [at + 0.62, 1]]);
});

const dial = scene.create("nexus.hud/dial", { name: "Dial", x, y, radius: 500, ticks: 96, spin: 1.4, color: paper, accent: lime });
dial.expression("scale", "1 + 0.06 * audio().pulse(0.3)");

const bars = scene.create("nexus.music/bars", { name: "Bars", x, y, shape: "ring", count: 88, width: 400, height: 250, gap: 0.42, low: lime, high: paper, fall: 0.28, sound: "music.mp3" });
bars.expression("rotation", "time * 12");

const ball = scene.create("circle", { name: "Ball", x, y, radius: RADIUS, color: lime });
ball.expression("scale", "1 + 0.16 * audio().pulse(0.35)");
const number = scene.create("text", { name: "Beat", text: "1", font: "Archivo Black", fontWeight: 400, fontSize: 170, color: ink, x, y: y + 4 });
number.expression("text", "String((Math.floor(audio().beat() + 0.02) - 1) % 4 + 1)");
number.expression("scale", "1 + 0.3 * audio().pulse(0.25)");

// the claps shake the picture and pull its colors apart
const claps = music.beats.filter((_, i) => i % 2 === 1);
const lens = scene.create("adjustment", { name: "Lens" });
const split = lens.effect("chromaticAberration", { amount: 0 });
split.keys("amount", claps.flatMap((t) => [[t - 0.01, 0, "hold"], [t, 26, "easeOutCubic"], [t + 0.3, 0]]));
const camera = scene.create("camera", { name: "Camera", x, y });
camera.keys("zoom", [[0, 1.25, "easeOutExpo"], [0.7, 1]]);
camera.expression("position", "add(value, mul([noise([time * 9, 1]), noise([time * 9, 2])], 26 * audio().level('bass', time, 0.2)))");
