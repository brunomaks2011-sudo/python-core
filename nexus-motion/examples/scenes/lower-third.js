// title: Lower third
// about: Name and role for interviews, with a transparent background
const NAME = "Robin Park";
const ROLE = "Head of design";
const ACCENT = "#FF5A36";
const LEAVES = 5; // when it closes again

scene.setDuration(6);
scene.transparent();

const { width: W, height: H } = scene;
const u = Math.min(W, H) / 1080;
const left = W * 0.07;
const y = H * (W > H ? 0.82 : 0.76);
const height = 150 * u;
const width = Math.min(W * 0.86, Math.max(NAME.length * 38, ROLE.length * 21) * u + 100 * u);

// the panel opens to the right from behind the bar
const panel = scene.create("rect", { name: "Panel", x: left, y, width, height, anchor: [-width / 2, 0], color: "#0D1017", opacity: 0.88 });
panel.animate({ scale: [1, 1], from: { scale: [0, 1] }, delay: 0.35, duration: 0.8, easing: "easeOutExpo" });
panel.animate({ scale: [0, 1], delay: LEAVES + 0.15, duration: 0.5, easing: "easeInExpo" });

const bar = scene.create("rect", { name: "Bar", x: left, y, width: 12 * u, height, color: ACCENT });
bar.animate({ scale: [1, 1], from: { scale: [1, 0] }, delay: 0, duration: 0.5, easing: "easeOutExpo" });
bar.animate({ scale: [1, 0], delay: LEAVES + 0.6, duration: 0.35, easing: "easeInExpo" });

const name = scene.create("text", {
  name: "Name", text: NAME, font: "Space Grotesk", fontWeight: 700, fontSize: 62 * u, align: "left", fitWidth: width - 80 * u, color: "#FFFFFF",
  x: left + 44 * u, y: y - 26 * u, revealStyle: "rise", revealClip: true, reveal: 0,
});
name.animate({ reveal: 1, delay: 0.6, duration: 0.9, easing: "linear" });
name.animate({ reveal: 0, delay: LEAVES - 0.2, duration: 0.5, easing: "linear" });

const role = scene.create("text", {
  name: "Role", text: ROLE, fontWeight: 500, fontSize: 34 * u, align: "left", fitWidth: width - 80 * u, color: ACCENT,
  x: left + 45 * u, y: y + 38 * u, revealStyle: "rise", revealClip: true, reveal: 0,
});
role.animate({ reveal: 1, delay: 0.85, duration: 0.8, easing: "linear" });
role.animate({ reveal: 0, delay: LEAVES - 0.2, duration: 0.4, easing: "linear" });
