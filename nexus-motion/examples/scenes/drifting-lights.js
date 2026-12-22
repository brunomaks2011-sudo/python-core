// title: Drifting lights
// about: Calm particle background to put behind titles
const { background, warm, cool, lights, dust, speed } = controls({
  background: "#07131C",
  warm: { value: "#6B2E1F", label: "Warm cloud" },
  cool: { value: "#0F5468", label: "Cool cloud" },
  lights: "#FFB45E",
  dust: "#7FD6E8",
  speed: { value: 1, min: 0.1, max: 4, step: 0.1 },
});

scene.setDuration(10);
scene.background(background);

const { width: W, height: H } = scene;
const u = Math.min(W, H) / 1080;

// two slow clouds of colour, drawn by a small shader
scene.create("shader", {
  name: "Clouds",
  code: `
uniform vec3 uBack; // @param label="Background" type=color default=#07131C
uniform vec3 uWarm; // @param label="Warm cloud" type=color default=#6B2E1F
uniform vec3 uCool; // @param label="Cool cloud" type=color default=#0F5468
uniform float uSpeed; // @param label="Speed" min=0 max=2 default=0.35

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 k = iResolution.xy / min(iResolution.x, iResolution.y);
  float t = iTime * uSpeed;
  vec2 warm = (uv - vec2(0.26 + 0.08 * sin(t), 0.18 + 0.05 * cos(t * 1.3))) * k;
  vec2 cool = (uv - vec2(0.76 + 0.09 * cos(t * 0.8), 0.78 + 0.06 * sin(t))) * k;
  vec3 col = uBack + uWarm * 0.8 * exp(-3.2 * dot(warm, warm)) + uCool * 0.9 * exp(-2.4 * dot(cool, cool));
  // a little noise keeps the dark gradient free of bands
  fragColor = vec4(col + (nxHash12(fragCoord) - 0.5) / 160.0, 1.0);
}`,
  uBack: background, uWarm: warm, uCool: cool, uSpeed: 0.35 * speed,
});

// "prewarm" lets the particles run before the first frame, so the picture starts full
const field = { emitterShape: "rectangle", emitterSize: [W * 1.2, H * 1.2], direction: -80, spread: 50, gravity: [0, 0], opacityEnd: 0, prewarm: 12 };
scene.create("particles", { name: "Dust", ...field, rate: 26, lifetime: 9, speed: 24 * u * speed, size: 7 * u, sizeEnd: 3 * u, sizeRandom: 0.7, color: dust, colorEnd: mixColor(dust, background, 0.5), opacityStart: 0.7, turbulence: 24, seed: 3 });
const glow = scene.create("particles", { name: "Lights", ...field, rate: 5, lifetime: 9, speed: 46 * u * speed, size: 90 * u, sizeEnd: 40 * u, sizeRandom: 0.8, color: lights, colorEnd: mixColor(lights, "#FF2A2A", 0.4), opacityStart: 0.5, turbulence: 30, seed: 11 });
glow.effect("blur", { amount: 5 * u });

const finish = scene.create("adjustment", { name: "Finish" });
finish.effect("vignette", { amount: 0.5, size: 0.6, softness: 0.6 });
