import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';
import { SCRIPT_CHECK_IGNORED, SCRIPT_CHECK_OPTIONS, declarativeTypings, expressionTypings, macroTypings, sceneTypings } from '../src/typings';

/** Check scripts together, like tabs that are open in the code editor. */
function check(typings: string, scripts: Record<string, string>): string[] {
  const files = new Map([['/api.d.ts', typings], ...Object.entries(scripts).map(([name, code]) => [`/${name}`, code] as const)]);
  const options = { ...SCRIPT_CHECK_OPTIONS, lib: SCRIPT_CHECK_OPTIONS.lib.map((l) => `lib.${l}.d.ts`), noEmit: true, types: [] } as ts.CompilerOptions;
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists, readFile } = host;
  host.getSourceFile = (name, version) => (files.has(name) ? ts.createSourceFile(name, files.get(name)!, version) : getSourceFile(name, version));
  host.fileExists = (name) => files.has(name) || fileExists(name);
  host.readFile = (name) => files.get(name) ?? readFile(name);
  return ts
    .getPreEmitDiagnostics(ts.createProgram([...files.keys()], options, host))
    .filter((d) => !SCRIPT_CHECK_IGNORED.includes(d.code))
    .map((d) => {
      const line = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : 0;
      return `${d.file?.fileName ?? ''}:${line} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`.slice(0, 400);
    });
}

const dir = new URL('../../../examples/scenes/', import.meta.url);
const templates = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]));

describe('typings of the code editor', () => {
  let scene: string[];
  beforeAll(() => {
    scene = check(sceneTypings(), templates);
  }, 60_000);

  it('finds nothing wrong with the templates, even when all are open at once', () => {
    expect(Object.keys(templates).length).toBeGreaterThan(10);
    expect(scene).toEqual([]);
  });

  it('accepts what the sandbox accepts', () => {
    expect(
      check(sceneTypings(), {
        'a.js': `
          const look = { align: "left", fontWeight: 600, color: [0, 1, 1] };
          const corners = [0, 1, 2].map((i) => [i * 100, i * 50]);
          const g = scene.group({ name: "All", anchor: [10, 20] }, [
            scene.create("text", { text: "Hello", ...look, position: scene.center }),
            scene.create("polygon", { points: corners, stroke: { color: "#fff", width: 4 }, fill: false }),
            scene.create("star", { points: 5, radius: 80, gradient: { colors: ["#f00", "#00f"] } }),
            scene.create("shader", { width: 400, height: 300, uMine: 3 }),
          ]);
          g.position = corners[0];
          g.scale = 2;
          g.mask({ points: corners });
          g.keys("rotation", corners);
          const s = scene.create("scene3d", { width: 500, height: 500, objects: [{ kind: "box", color: "red" }] });
          const holder = s.object("group");
          s.object("sphere", { parent: holder, position: 0 }).animate({ position: [1, 2, 3], duration: 1 });
          timeline().to(g, { x: 100 }).with([s, g], { opacity: 1 });
        `,
        'b.ts': `
          const look: Partial<CreatePropsMap["text"]> = { fontSize: 20 };
          const t: LayerHandle = scene.create("text", { text: "Typed", ...look });
          animate(t, { x: 5, easing: (v) => v * v });
        `,
      }),
    ).toEqual([]);
    expect(
      check(macroTypings(), {
        'm.js': `
          for (const l of selection) l.set("rotation", 10, time);
          animate(selection, { opacity: 1, from: { opacity: 0 }, stagger: 0.1 });
          timeline(time).to(comp.layer("A"), { x: 1 });
          comp.add("circle", { radius: 50 }).joinGroup(comp.group("G", selection));
          project.createComposition({ name: "New" }).layers[0].name = random() > 0.5 ? "A" : "B";
        `,
      }),
    ).toEqual([]);
    expect(check(expressionTypings(), { 'e.js': 'const a = thisComp.layer("A").position;\nwiggle(2, 30) + a[0] + effect("Glow")("outerStrength")' })).toEqual([]);
    expect(check(declarativeTypings(), { 'd.js': 'composition({ name: "Main", width: 100, height: 100, layers: [] });' })).toEqual([]);
  }, 60_000);

  it('still finds mistakes', () => {
    const found = check(sceneTypings(), {
      'a.js': 'const dot = scene.create("circle", { radius: "big" });\ndot.animat({ x: 1 });\nscene.crate("circle");\nscene.create("circel");\nnowhere();',
    });
    expect(found).toHaveLength(5);
    expect(found.join('\n')).toMatch(/animate.*\n.*create/s);
  }, 60_000);
});
