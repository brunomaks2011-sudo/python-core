// A real 3D scene: a glowing ball sends waves through a field of pillars.
import { coral, ground, ink, lime, paper, playMusic, violet } from "Style";

const { size, wave } = controls({
  size: { value: 15, min: 5, max: 21, step: 2, label: "Pillars per side" },
  wave: { value: 0.75, min: 0, max: 2, label: "Height of the waves" },
});

scene.setSize(1920, 1080);
scene.setDuration(4);
ground(ink);
playMusic(12);

const space = scene.create("scene3d", {
  name: "Space", width: scene.width, height: scene.height, background: ink,
  fov: 35, environment: "night", ambientIntensity: 0.3, toneMapping: "neutral", exposure: 1.15,
  fog: true, fogColor: ink, fogDensity: 0.05,
  bloomStrength: 0.38, bloomRadius: 0.7, bloomThreshold: 0.72,
});

// lights: violet from behind, coral from the side, and the ball itself
space.object("directionalLight", { name: "Violet light", position: [-6, 4, -7], color: "#8E6BFF", intensity: 4.6, castShadow: false });
space.object("directionalLight", { name: "Coral light", position: [8, 3, 3], color: coral, intensity: 2.6, castShadow: false });
const lamp = space.object("pointLight", { name: "Lamp", color: lime, position: [0, 1.9, 0], castShadow: false });
const ball = space.object("sphere", { name: "Ball", radius: 0.55, material: "basic", color: lime, position: [0, 1.9, 0], castShadow: false });
for (const it of [lamp, ball]) it.expression("position", "[0, 1.9 + 0.3 * Math.sin(time * Math.PI), 0]");
ball.animate({ scale: [1, 1, 1], from: { scale: [0, 0, 0] }, delay: 0.1, duration: 0.9, easing: "easeOutElastic" });
lamp.animate({ intensity: 34, from: { intensity: 0 }, delay: 0.1, duration: 0.6, easing: "easeOutCubic" });

// the wave starts in the middle and gets weaker on its way
const half = (size - 1) / 2;
for (const row of range(size)) {
  for (const column of range(size)) {
    const x = column - half;
    const z = row - half;
    const far = Math.hypot(x, z);
    const pillar = space.object("box", { name: `Pillar ${column + 1}-${row + 1}`, size: [0.9, 5, 0.9], bevel: 0.05, color: "#77708F", metalness: 0.6, roughness: 0.34, position: [x, -3, z] });
    pillar.expression("position", `[${x}, -3 + ${+(wave / (1 + far * 0.16)).toFixed(3)} * Math.sin(time * 4 - ${+(far * 0.95).toFixed(3)}) * Math.min(1, time), ${z}]`);
  }
}
space.object("particles3d", { name: "Dust", count: 500, spread: 11, size: 0.035, color: paper, color2: violet, speed: 0.12, position: [0, 2.5, 0] });

// around the ball, up, and straight down onto it
space.keys("cameraPosition", [[0, [-3.2, 1.3, 8.6], "easeInOutSine"], [2.9, [4.6, 5.2, 8], "easeInOutCubic"], [3.65, [0.3, 13, 0.6], "easeInQuad"], [4 - 1 / 30, [0, 7.8, 0.02]]]);
space.keys("cameraTarget", [[0, [0, 1.2, 0], "easeInOutSine"], [2.9, [0, 0.4, 0], "easeInOutCubic"], [3.65, [0, 0, 0]]]);
