// title: Logo sting
// about: Six blades slam together into a mark, then the name appears
const { name, tagline, background } = controls({
  name: "HEXA",
  tagline: "Design studio",
  background: "#0B0A16",
});
const COLORS = ["#7C5CFF", "#5B7BFF", "#35A2FF", "#19C8F5", "#4F8DFF", "#6A6BFF"];
const HIT = 1.15; // the moment the blades meet

scene.setDuration(5);
scene.background(background);

const { width: W, height: H } = scene;
const u = Math.min(W, H) / 1080;
const R = 190 * u;
const cx = W / 2;
const cy = H / 2 - 110 * u;

const light = scene.create("circle", {
  name: "Backlight", x: cx, y: cy, radius: 900 * u, opacity: 0.25,
  gradient: { type: "radial", from: "#3B2FA0C0", to: "#3B2FA000", start: [0, 0], end: [900 * u, 0] },
});
light.keys("opacity", [[HIT - 0.05, 0.25, "easeOutExpo"], [HIT + 0.12, 1, "easeInOutSine"], [3, 0.5]]);

// each blade is one sixth of a hexagon and flies in from its own direction
const blades = COLORS.map((color, i) => {
  const a = rad(60 * i - 90);
  const corner = (k) => [Math.cos(a + rad(60 * k)) * R, Math.sin(a + rad(60 * k)) * R];
  const out = [Math.cos(a + rad(30)), Math.sin(a + rad(30))];
  const [x, y] = [cx + out[0] * 9 * u, cy + out[1] * 9 * u];
  const blade = scene.create("path", { name: `Blade ${i + 1}`, x, y, points: [[0, 0], corner(0), corner(1)], closed: true, color });
  blade.animate({
    x, y, rotation: 0, scale: 1, opacity: 1,
    from: { x: x + out[0] * 1300 * u, y: y + out[1] * 1300 * u, rotation: 200, scale: 2.2, opacity: 0.4 },
    delay: 0.1 + i * 0.05, duration: HIT - 0.1 - 0.25, easing: "easeInQuart",
  });
  return blade;
});
const core = scene.create("polygon", { name: "Core", sides: 6, radius: R * 0.42, color: background, x: cx, y: cy, scale: 0 });
core.animate({ scale: 1, delay: HIT + 0.05, duration: 0.9, easing: "easeOutElastic" });

const mark = scene.group("Mark", [...blades, core]);
mark.effect("bloom", { intensity: 0.5, blur: 14 }).keys("intensity", [[HIT - 0.05, 0.5, "easeOutExpo"], [HIT + 0.05, 3.2, "easeOutCubic"], [HIT + 1, 0.6]]);
mark.keys("scale", [[HIT - 0.02, 1, "easeOutQuad"], [HIT + 0.05, 1.14, "easeOutElastic"], [HIT + 1, 1]]);

// two rings run away from the impact
for (const [i, delay] of [0, 0.12].entries()) {
  const ring = scene.create("circle", { name: `Shock ring ${i + 1}`, x: cx, y: cy, radius: R, fillEnabled: false, stroke: { color: "#B9C6FF", width: (16 - i * 9) * u }, start: HIT + delay });
  ring.animate({ radius: 1200 * u, strokeWidth: 1, opacity: 0, from: { opacity: 1 }, delay: HIT + delay, duration: 1.3, easing: "easeOutCubic" });
}

const word = scene.create("text", {
  name: "Name", text: name, font: "Montserrat", fontWeight: 800, fontSize: 132 * u, letterSpacing: 26 * u, fitWidth: W * 0.84, color: "#FFFFFF",
  x: cx + 13 * u, y: cy + 310 * u, revealStyle: "rise", revealClip: true, revealOrder: "center", reveal: 0,
});
word.animate({ reveal: 1, delay: HIT + 0.35, duration: 0.9, easing: "linear" });

const line = scene.create("text", {
  name: "Tagline", text: tagline, fontWeight: 400, fontSize: 40 * u, letterSpacing: 10 * u, textCase: "upper", fitWidth: W * 0.84, color: "#9AA3C7",
  x: cx + 5 * u, y: cy + 410 * u, revealStyle: "fade", revealOrder: "center", reveal: 0,
});
line.animate({ reveal: 1, delay: HIT + 0.8, duration: 0.9, easing: "linear" });
