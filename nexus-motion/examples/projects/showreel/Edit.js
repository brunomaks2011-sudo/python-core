// The cut. This macro was run once, with the composition "Showreel" open: it puts the
// scenes one after the other and adds the music. Its layers are ordinary ones, to be moved
// and trimmed by hand; run it in an empty composition to start again.
import { paper } from "Style";

const music = comp.add("audio", { name: "Music", asset: "music.mp3" });

const SCENES = ["01 Code", "02 Shapes", "03 Type", "04 Space", "05 Sound", "06 Wall", "07 End"];
const LENGTH = 4; // seconds: two bars at 120 bpm
SCENES.forEach((name, i) => {
  const start = i * LENGTH;
  // the sound of the scenes is only for working on them alone
  comp.add("composition", { name, composition: name, startTime: start, start, end: start + LENGTH, muted: true });
  comp.marker(start, name.slice(3), { color: "#6C4DFF" });
});

// a caption that reads on every color, because it inverts what is behind it
const caption = { font: "JetBrains Mono", fontWeight: 500, fontSize: 26, color: paper, y: 1022, end: 24, blendMode: "difference" };
const script = comp.add("text", { name: "Script", text: "01 Code.js", align: "left", x: 64, ...caption });
script.expression("text", `${JSON.stringify(SCENES)}[Math.floor(time / ${LENGTH} + 0.001)] + ".js"`);
const clock = comp.add("text", { name: "Time", text: "00:00:00", align: "right", x: 1920 - 64, ...caption });
clock.expression("text", "timeToTimecode(time)");
const line = comp.add("rect", { name: "Progress", x: 0, y: 1076, width: 1920, height: 8, anchor: [-960, 0], color: paper, end: 24, blendMode: "difference" });
line.expression("scale", "[time / 24, 1]");

console.log(`${SCENES.length} scenes on ${audio(music).beats.length} beats`);
