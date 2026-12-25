// The name, on the last beat.
import { ground, ink, lime, paper, playMusic, sky, violet } from "Style";

const { name, line } = controls({
  name: "NEXUS MOTION",
  line: { value: "Every frame of this film is code. Open a scene and change it.", type: "text", label: "Second line" },
});

scene.setSize(1920, 1080);
scene.setDuration(4);
ground(ink);
playMusic(24);

const x = 960;
const y = 430;

const light = scene.create("circle", { name: "Light", x, y, radius: 1100, gradient: { type: "radial", from: `${violet}88`, to: `${violet}00`, start: [0, 0], end: [1100, 0] } });
light.keys("opacity", [[0, 0, "easeOutExpo"], [0.12, 1, "easeOutCubic"], [2.2, 0.45]]);
light.keys("scale", [[0, 0.4, "easeOutExpo"], [0.9, 1]]);

scene.create("particles", {
  name: "Sparks", x: 960, y: 540, rate: 0, burst: 150, lifetime: 2.6, lifetimeRandom: 0.5, speed: 900, speedRandom: 0.8, spread: 360, drag: 2.6, gravity: [0, 60],
  size: 9, sizeEnd: 0, sizeRandom: 0.7, color: lime, colorEnd: sky, particleShape: "circle", particleBlend: "normal", turbulence: 60,
});
for (const [i, color] of [lime, sky, violet].entries()) {
  const ring = scene.create("circle", { name: `Ring ${i + 1}`, x: 960, y: 540, radius: 80, fillEnabled: false, stroke: { color, width: 10 - i * 3 } });
  ring.animate({ radius: 1300, strokeWidth: 0.5, opacity: 0, from: { opacity: 1 }, delay: i * 0.09, duration: 1.1 + i * 0.15, easing: "easeOutExpo" });
}

// the sign: two strokes that draw themselves, filled with a gradient that they cut out
const strokes = ["M-216 232 V-232 L0 40 V-232", "M0 232 L216 -232 V232"].map((d, i) => {
  const stroke = scene.create("path", { name: `Stroke ${i + 1}`, d, x, y, closed: false, fillEnabled: false, stroke: { color: "#FFFFFF", width: 66 }, lineCap: "round", lineJoin: "round" });
  stroke.animate({ trimEnd: 1, from: { trimEnd: 0 }, delay: 0.04 + i * 0.12, duration: 0.85, easing: "easeInOutQuint" });
  return stroke;
});
const sign = scene.group("Sign", strokes);
const colors = scene.create("rect", { name: "Colors", x, y, width: 640, height: 640, gradient: { colors: [sky, violet], angle: 45 } });
colors.matte(sign);

const dot = scene.create("circle", { name: "Dot", x: 960, y: 540, radius: 40, color: lime });
dot.animate({ scale: 0, delay: 0, duration: 0.16, easing: "easeInQuad" });

const title = scene.create("text", { name: "Name", text: name, font: "Space Grotesk", fontWeight: 700, fontSize: 118, letterSpacing: 22, fitWidth: 1600, color: paper, x: x + 11, y: 800, revealStyle: "rise", revealClip: true, revealOrder: "center", reveal: 0 });
title.animate({ reveal: 1, delay: 0.42, duration: 0.8, easing: "linear" });
const second = scene.create("text", { name: "Line", text: line, font: "Inter", fontWeight: 400, fontSize: 36, fitWidth: 1600, color: paper, opacity: 0.7, x, y: 906, revealStyle: "fade", revealMode: "words", reveal: 0 });
second.animate({ reveal: 1, delay: 0.95, duration: 0.9, easing: "linear" });

const all = scene.create("solid", { name: "Curtain", color: ink, opacity: 0 });
all.keys("opacity", [[3.4, 0, "easeInOutSine"], [3.95, 1]]);
