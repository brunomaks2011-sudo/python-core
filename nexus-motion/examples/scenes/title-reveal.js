// title: Title reveal
// about: Letters rise from behind a line, a subtitle follows
const { headline, subtitle, accent, background } = controls({
  headline: "NEXUS MOTION",
  subtitle: "Motion graphics, written in code",
  accent: "#00E5FF",
  background: "#0A0C12",
});

scene.setDuration(6);
scene.background(background);

// sizes follow the format, so the scene works in landscape, square and portrait
const { width: W, height: H } = scene;
const u = Math.min(W, H) / 1080;
const room = W * 0.84;
const size = Math.min(190 * u, room / (headline.length * 0.64 + 0.01));
const lineY = H / 2 + 34 * u;

// soft light that drifts behind the title
const light = scene.create("ellipse", { name: "Light", x: W * 0.32, y: H * 0.42, width: 900 * u, height: 560 * u, color: "#1B4C7E", opacity: 0.6 });
light.effect("blur", { amount: 170 * u });
animate(light, { x: W * 0.68, duration: 6, easing: "easeInOutSine" });

// "reveal" runs from 0 to 1; every letter eases by itself, hidden by the edge of its line
const title = scene.create("text", {
  name: "Headline", text: headline, font: "Space Grotesk", fontWeight: 700, fontSize: size, fitWidth: room, color: "#FFFFFF",
  x: W / 2, y: lineY - size * 0.6, revealStyle: "rise", revealClip: true, reveal: 0,
});
title.animate({ reveal: 1, delay: 0.5, duration: 1.4, easing: "linear" });

const line = scene.create("rect", { name: "Line", x: W / 2, y: lineY, width: Math.min(room, headline.length * size * 0.62), height: 5 * u, color: accent });
line.animate({ scale: [1, 1], from: { scale: [0, 1] }, delay: 0.1, duration: 0.8, easing: "easeInOutQuart" });

const second = scene.create("text", {
  name: "Subtitle", text: subtitle, fontWeight: 400, fontSize: 44 * u, fitWidth: room, color: "#A9B4C6",
  x: W / 2, y: lineY + 66 * u, revealStyle: "rise", revealMode: "words", revealAmount: 0.7, reveal: 0,
});
second.animate({ reveal: 1, delay: 1.5, duration: 1.1, easing: "linear" });

// everything leaves the way it came
title.animate({ reveal: 0, delay: 4.7, duration: 0.8, easing: "linear" });
second.animate({ opacity: 0, delay: 4.7, duration: 0.4 });
line.animate({ scale: [0, 1], delay: 5.2, duration: 0.6, easing: "easeInQuart" });
