/** Subtitles in and out: .srt and .vtt files become text layers, and text layers become files. */

/** "01:02:03,500" and "02:03.5" in seconds */
const seconds = (stamp) => stamp.trim().replace(",", ".").split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

/** 3723.5 as "01:02:03,500" */
function stamp(t, mark) {
  const ms = Math.round(t * 1000);
  const two = (n) => String(Math.floor(n)).padStart(2, "0");
  return `${two(ms / 3_600_000)}:${two((ms / 60_000) % 60)}:${two((ms / 1000) % 60)}${mark}${String(ms % 1000).padStart(3, "0")}`;
}

/** Both formats have blocks with a line of times and the text below it. */
export function parse(text) {
  return text.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/).flatMap((block) => {
    const lines = block.split("\n");
    const at = lines.findIndex((line) => line.includes("-->"));
    if (at < 0) return [];
    const [from, to] = lines[at].split("-->").map((part) => seconds(part.trim().split(/\s/)[0]));
    const words = lines.slice(at + 1).join("\n").replace(/<[^>]*>|\{\\[^}]*\}/g, "").trim();
    return words && to > from ? [{ from, to, text: words }] : [];
  });
}

export default definePlugin({
  id: "nexus.subtitles",
  name: "Subtitles",
  version: "1.0.0",
  author: "NEXUS MOTION",
  description: "Turns .srt and .vtt files into text layers, and text layers into subtitle files.",

  commands: {
    import: {
      name: "Import Subtitles",
      description: "Every line becomes a text layer, all of them in one group.",
      needs: "composition",
      file: ["srt", "vtt"],
      params: {
        font: { type: "font", value: "Inter" },
        size: { type: "percent", value: 0.05, min: 0.01, max: 0.3, step: 0.005, label: "Text size", description: "Share of the height of the picture" },
        color: "#FFFFFF",
        outline: { value: true, label: "Black outline" },
        bottom: { type: "percent", value: 0.1, label: "Distance from the bottom" },
        playhead: { value: false, label: "Start at the playhead" },
        extend: { value: true, label: "Extend composition", description: "Make it long enough for the last subtitle" },
      },
      run({ comp, file, time, params }) {
        const cues = parse(file.text);
        if (!cues.length) throw new Error(`There are no subtitles in ${file.name}`);
        const shift = params.playhead ? time : 0;
        const end = Math.max(...cues.map((c) => c.to)) + shift;
        if (params.extend && end > comp.duration) comp.duration = end;
        const fontSize = comp.height * params.size;
        const wrapWidth = comp.width * 0.84;
        // how many lines a text needs, with letters about half as wide as they are high
        const rows = (text) => text.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil((line.length * fontSize * 0.47) / wrapWidth)), 0);
        const layers = cues
          .filter((c) => c.from + shift < comp.duration)
          .map((c) =>
            comp.add("text", {
              name: c.text.replace(/\s+/g, " ").slice(0, 40),
              text: c.text,
              start: c.from + shift,
              end: Math.min(comp.duration, c.to + shift),
              font: params.font,
              fontWeight: 600,
              fontSize,
              color: params.color,
              wrapWidth,
              x: comp.width / 2,
              // more lines grow upward
              y: comp.height * (1 - params.bottom) - ((rows(c.text) - 1) * fontSize) / 2,
              ...(params.outline ? { strokeEnabled: true, stroke: "#000000", strokeWidth: fontSize * 0.14 } : {}),
            }),
          );
        comp.group("Subtitles", layers).collapsed = true;
        return `${layers.length} subtitles from ${file.name}`;
      },
    },
    export: {
      name: "Export Subtitles",
      description: "Writes text layers and their times into a subtitle file.",
      needs: "composition",
      params: { format: { value: "srt", options: { srt: "SubRip (.srt)", vtt: "WebVTT (.vtt)" } }, layers: { value: "all", options: { all: "All text layers", selected: "Selected layers and groups" } } },
      run({ comp, selection, params, save }) {
        const chosen = params.layers === "all" ? comp.layers : selection.flatMap((l) => [l, ...l.members]);
        const cues = [...new Set(chosen)]
          .filter((l) => l.type === "text" && l.visible && String(l.get("text", l.inPoint)).trim())
          .sort((a, b) => a.inPoint - b.inPoint);
        if (!cues.length) throw new Error(params.layers === "all" ? "There are no text layers" : "Select text layers, or a group with some");
        const vtt = params.format === "vtt";
        const mark = vtt ? "." : ",";
        const blocks = cues.map((l, i) => `${i + 1}\n${stamp(l.inPoint, mark)} --> ${stamp(l.outPoint, mark)}\n${String(l.get("text", l.inPoint)).trim().replace(/\n{2,}/g, "\n")}`);
        save(`${comp.name}.${params.format}`, `${vtt ? "WEBVTT\n\n" : ""}${blocks.join("\n\n")}\n`);
        return `${cues.length} subtitles written`;
      },
    },
  },
});
