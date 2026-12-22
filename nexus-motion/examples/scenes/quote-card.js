// title: Quote card
// about: A quote for stories in 9:16, word by word
const { quote, source, paper, ink, accent } = controls({
  quote: { type: "text", value: "Start before you are ready. The rest is editing." },
  source: "Notes from the cutting room",
  paper: "#F3ECDF",
  ink: "#1D2A26",
  accent: "#D9482B",
});

scene.setSize(1080, 1920);
scene.setDuration(7);
scene.background(paper);

const { width: W, height: H } = scene;
const left = 110;

// large shapes that breathe slowly behind the text
const sun = scene.create("circle", { name: "Sun", x: 860, y: 330, radius: 300, color: accent });
sun.animate({ scale: 1, y: 330, from: { scale: 0.6, y: 520 }, duration: 1.4, easing: "easeOutExpo" });
sun.animate({ y: 370, delay: 1.4, duration: 5.6, easing: "easeInOutSine" });
const hill = scene.create("circle", { name: "Hill", x: 330, y: 2230, radius: 620, color: "#2F5D50" });
hill.animate({ y: 2230, from: { y: 2700 }, delay: 0.1, duration: 1.5, easing: "easeOutExpo" });
hill.animate({ x: 380, delay: 1.6, duration: 5.4, easing: "easeInOutSine" });
const field = scene.create("circle", { name: "Field", x: 930, y: 2330, radius: 560, color: "#23473D" });
field.animate({ y: 2330, from: { y: 2800 }, delay: 0.25, duration: 1.5, easing: "easeOutExpo" });

const mark = scene.create("text", { name: "Quote mark", text: "“", font: "Playfair Display", fontWeight: 700, fontSize: 420, color: ink, align: "left", x: left - 24, y: 610 });
mark.animate({ opacity: 1, y: 610, from: { opacity: 0, y: 670 }, delay: 0.5, duration: 0.9, easing: "easeOutCubic" });

// longer quotes are set smaller, so that they always fit the same space
const words = scene.create("text", {
  name: "Quote", text: quote, font: "Playfair Display", fontWeight: 700, fontSize: Math.min(124, 870 / Math.sqrt(quote.length + 1)), lineHeight: 1.14, wrapWidth: W - 2 * left, align: "left", color: ink,
  x: left, y: 970, revealStyle: "rise", revealMode: "words", revealAmount: 0.5, revealOverlap: 0.35, reveal: 0,
});
words.animate({ reveal: 1, delay: 0.8, duration: 2.6, easing: "linear" });

const rule = scene.create("rect", { name: "Rule", x: left, y: 1370, anchor: [-60, 0], width: 120, height: 6, color: accent });
rule.animate({ scale: [1, 1], from: { scale: [0, 1] }, delay: 3.1, duration: 0.7, easing: "easeOutExpo" });
const from = scene.create("text", { name: "Source", text: source, fontWeight: 500, fontSize: 38, fitWidth: W - 2 * left, align: "left", color: ink, x: left, y: 1426 });
from.animate({ opacity: 0.8, from: { opacity: 0 }, delay: 3.4, duration: 0.8 });
