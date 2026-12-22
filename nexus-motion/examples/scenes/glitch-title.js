// title: Glitch title
// about: A title breaks up in short bursts on an old screen
const { title, status, color, statusColor } = controls({
  title: "SIGNAL LOST",
  status: "> reconnecting to channel 07 ...",
  color: { value: "#E9FFF6", label: "Title color" },
  statusColor: "#52E0A8",
});
const BURSTS = [0.5, 1.9, 3.6]; // seconds

scene.setDuration(5);
scene.background("#060A0B");

const { width: W, height: H } = scene;
const u = Math.min(W, H) / 1080;

const sign = scene.create("text", { name: "Title", text: title, font: "Archivo Black", fontSize: 200 * u, fitWidth: W * 0.84, color, x: W / 2, y: H / 2 - 20 * u, start: 0.35 });
const split = sign.effect("chromaticAberration", { amount: 3 * u, radial: false });
const glitch = sign.effect("glitch", { slices: 14, offset: 90 * u, rate: 18, red: [9 * u, 0], blue: [-9 * u, 0], intensity: 0 });
for (const at of BURSTS) {
  glitch.keys("intensity", [[at - 0.02, 0, "hold"], [at, 1, "easeOutQuad"], [at + 0.45, 0, "hold"]]);
  split.keys("amount", [[at - 0.02, 3 * u, "hold"], [at, 26 * u, "easeOutExpo"], [at + 0.6, 3 * u, "hold"]]);
}
sign.keys("opacity", [[0.35, 0, "hold"], [0.42, 1, "hold"], [0.48, 0.2, "hold"], [0.54, 1, "hold"], [BURSTS[1] + 0.1, 0.3, "hold"], [BURSTS[1] + 0.16, 1, "hold"]]);

const line = scene.create("text", { name: "Status", text: status, font: "JetBrains Mono", fontWeight: 400, fontSize: 38 * u, align: "left", fitWidth: W * 0.8, color: statusColor, x: W / 2 - Math.min(W * 0.4, status.length * 11.5 * u), y: H / 2 + 150 * u, reveal: 0 });
line.animate({ reveal: 1, delay: 1, duration: 1.4, easing: "linear" });

// bars of static that only show up during a burst
seed(title);
for (const i of range(9)) {
  const at = BURSTS[i % BURSTS.length] + random(0, 0.25);
  const bar = scene.create("rect", { name: `Static ${i + 1}`, x: random(0.1, 0.9) * W, y: random(0.25, 0.75) * H, width: random(160, 620) * u, height: random(4, 26) * u, color: pick([color, "#FF2E63", "#19E3FF"]), opacity: 0.8, start: at, end: at + random(0.06, 0.16), blendMode: "screen" });
  bar.expression("position", "[value[0] + random(-60, 60), value[1]]");
}

const screen = scene.create("adjustment", { name: "Old screen" });
screen.effect("crt", { curvature: 1.5, lineWidth: 3, lineContrast: 0.22, noise: 0.12, vignetting: 0.35 });
screen.effect("bloom", { threshold: 0.4, intensity: 0.9, blur: 9 * u });
