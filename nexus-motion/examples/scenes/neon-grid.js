// title: Neon grid
// about: Synthwave sunset over an endless grid, with a glowing title
const { title, glow, sky, grid } = controls({
  title: "NIGHT DRIVE",
  glow: "#FF3DA5",
  sky: "#0B0420",
  grid: "#2DE2FF",
});

scene.setDuration(8);
scene.background(sky);

const { width: W, height: H } = scene;
const u = Math.min(W, H) / 1080;

// sky, sun and grid in one shader; the annotated uniforms are properties of the layer
const world = scene.create("shader", {
  name: "Sunset",
  code: `
uniform vec3 uSky; // @param label="Sky" type=color default=#0B0420
uniform vec3 uDusk; // @param label="Dusk" type=color default=#5B1A7A
uniform vec3 uSunTop; // @param label="Sun top" type=color default=#FFE45E
uniform vec3 uSunBottom; // @param label="Sun bottom" type=color default=#FF2E88
uniform vec3 uGrid; // @param label="Grid" type=color default=#2DE2FF
uniform float uSpeed; // @param label="Speed" min=0 max=6 default=1.5
uniform float uHorizon; // @param label="Horizon" min=0.2 max=0.8 default=0.4
uniform float uSunSize; // @param label="Sun size" min=0.05 max=0.6 default=0.27
uniform float uSunHeight; // @param label="Sun height" min=-0.4 max=0.6 default=0.1

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  float unit = min(iResolution.x, iResolution.y);
  vec2 p = (fragCoord - vec2(0.5 * iResolution.x, uHorizon * iResolution.y)) / unit;
  float px = 1.5 / unit;
  vec3 col;
  if (p.y > 0.0) {
    col = mix(uDusk, uSky, smoothstep(0.0, 0.55, p.y));
    // stars, each with its own rhythm
    vec2 cell = floor(p * 90.0);
    float star = step(0.985, nxHash12(cell)) * smoothstep(0.35, 0.05, length(fract(p * 90.0) - 0.5));
    col += star * (0.45 + 0.4 * sin(iTime * 2.0 + nxHash12(cell + 7.0) * 40.0)) * smoothstep(0.1, 0.4, p.y);
    // the sun, cut by stripes that widen towards the horizon
    vec2 s = p - vec2(0.0, uSunHeight);
    float d = length(s);
    float disc = smoothstep(uSunSize + px, uSunSize - px, d);
    float h = (s.y + uSunSize) / (2.0 * uSunSize);
    float band = fract(h * 11.0 + iTime * 0.12);
    float gap = mix(0.62, 0.0, smoothstep(0.28, 0.82, h));
    disc *= smoothstep(gap - 0.03, gap + 0.03, band);
    col += uSunBottom * 0.42 * exp(-4.0 * max(0.0, d - uSunSize * 0.6));
    col = mix(col, mix(uSunBottom, uSunTop, smoothstep(0.15, 0.9, h)), disc);
  } else {
    float z = 0.16 / max(1e-4, -p.y);
    vec2 g = vec2(p.x * z * 6.0, z * 3.2 + iTime * uSpeed);
    vec2 w = fwidth(g);
    vec2 line = smoothstep(w * 1.5 + 0.02, vec2(0.0), abs(fract(g - 0.5) - 0.5));
    float grid = max(line.x, line.y) * exp(-0.16 * z);
    vec2 soft = exp(-9.0 * abs(fract(g - 0.5) - 0.5));
    col = mix(uSky * 0.6, uDusk * 0.55, exp(p.y * 9.0));
    col += uGrid * (grid + 0.22 * max(soft.x, soft.y) * exp(-0.10 * z));
  }
  col += uSunBottom * 0.55 * exp(-60.0 * abs(p.y));
  fragColor = vec4(col, 1.0);
}`,
  uSky: sky, uGrid: grid,
});
if (H > W) world.set({ uHorizon: 0.36, uSunHeight: 0.16, uSunSize: 0.34 });
world.animate({ uSunHeight: world.get("uSunHeight"), from: { uSunHeight: -0.3 }, duration: 2.6, easing: "easeOutQuart" });

const sign = scene.create("text", {
  name: "Title", text: title, font: "Orbitron", fontWeight: 900, fontStyle: "italic", fontSize: 168 * u, fitWidth: W * 0.88, color: "#FFFFFF",
  x: W / 2, y: H * (H > W ? 0.24 : 0.2), revealStyle: "slide", revealOrder: "backward", reveal: 0,
});
sign.animate({ reveal: 1, delay: 1.3, duration: 1.2, easing: "linear" });
const neon = sign.effect("glow", { color: glow, distance: 34 * u, outerStrength: 3 });
// the sign flickers once, then stays on
neon.keys("outerStrength", [[2.6, 3, "hold"], [2.66, 0.4, "hold"], [2.72, 4, "hold"], [2.8, 0.8, "hold"], [2.86, 3.4, "easeInOutSine"], [4.4, 2.2, "easeInOutSine"], [6, 3.4, "easeInOutSine"], [8, 2.6]]);
