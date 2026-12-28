import { readdirSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerPluginTypes, readManifest } from '../src/plugins';
import { SHAPE_ALIASES, TYPE_ALIASES } from '../src/sandbox/sceneApi';
import { declarativeTypings, expressionTypings, macroTypings, pluginTypings, sceneTypings } from '../src/typings';
import { check } from './check';

const dir = new URL('../../../examples/scenes/', import.meta.url);
const templates = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]));

describe('typings of the code editor', () => {
  let scene: string[];
  beforeAll(() => {
    const names = [...Object.keys(SHAPE_ALIASES), ...Object.keys(TYPE_ALIASES)];
    scene = check(sceneTypings(), { ...templates, 'every type.js': names.map((n) => `scene.create("${n}", { name: "A" });`).join('\n') });
  }, 60_000);

  it('knows the name of every type, and finds nothing wrong with the templates, even when all are open at once', () => {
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
          const road = scene.create("circle", { ...pointOn(curve(corners), 0.5), radius: 90, orient: true });
          animate(g, { along: road, orient: true, duration: 2 });
          animate(g, { along: { points: corners, closed: true, from: 0.5, to: 1.5 } });
          animate([g, s], { along: "M0 0 L 10 10", stagger: 0.2 });
          animate(g, { along: corners });
          animate(g, { along: { path: road.outline(2), relative: true } });
          scene.create("rect", { ...g.bounds(2), fill: false });
          const world = physics({ gravity: [0, 900], bounce: 0.5, sides: true, ceiling: 100, force: ({ x, time }) => (x > 500 ? [Math.sin(time) * 200, 0] : null) });
          const balls = range(5).map((i) => scene.create("circle", { x: i * 100 }));
          world.add(road, { fixed: true }).add(balls, (ball, i) => ({ velocity: [i * 10, 0], release: i, size: 40, shape: "circle" })).add([g, s], { mass: 2 });
          for (const hit of world.link(balls[0], [100, 100], { spring: 2 }).link(balls[0], balls[1], { length: 0, from: [0, 20] }).run({ delay: 1 })) {
            if (hit.speed > 100 && hit.other !== road) scene.create("circle", { x: hit.x, y: hit.layer.bounds(hit.time).bottom, start: hit.time });
          }
          physics().add(g).run(2);
        `,
        'short.js': `
          const c = scene.create("circle", { x: 200, y: 300, radius: 80, color: "#00FFFF" });
          animate(c, { x: 900, rotation: 360, scale: 1.5, duration: 3, easing: "easeInOut" });
          animate(c, { opacity: 0, easing: "ease-out" });
          c.keys("y", [[0, 0, "power2.out"], [1, 9]]);
          console.log("Position", c.position, scene.duration);
          console.warn("slow");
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
          physics({ floor: comp.height - 100 }).add(selection).run({ delay: time });
          comp.add("rect", selection[0].bounds()).name = "Frame";
          project.createComposition({ name: "New" }).layers[0].name = random() > 0.5 ? "A" : "B";
        `,
      }),
    ).toEqual([]);
    // a property is its value, a number or a list, and also has methods
    const expressions = [
      'const a = thisComp.layer("A").position;\nwiggle(2, 30) + a[0] + effect("Glow")("outerStrength")',
      'thisComp.layer("C").transform.rotation * 2',
      'const [x, y] = position; [y, x]',
      'lookAt(position, thisComp.layer("C").position)',
      'length(position, [0, 0]) / 10 + Math.max(opacity, 0.5)',
      'text.sourceText + "!"',
      'rotation + Math.sin(time) * 10',
      'thisComp.layer("C").effect("Slider")("amount") / thisComp.layer("C").props.fontSize',
      'noise(position) + velocity[0] * 2',
      'add(normalize(sub(thisComp.layer("C").position, position)), velocity)',
      'thisComp.layer(index - 1).position.valueAtTime(time - 0.1)',
      'scale.map((v) => clamp(v * 2, 0, 3))',
      'if (numKeys === 0) return value;\nkey(1).time',
      'const road = thisComp.layer("Road");\nadd(road.pointAlong(time / 4), [0, road.angleAlong(0.5)])',
      'const p = thisComp.layer("Road").props.path;\ncreatePath(p.points().map(([x, y]) => [x, y + 10]), p.inTangents(), p.outTangents(), p.isClosed())',
      'curve([[0, 0], mask(1).maskPath.pointOnPath(0.5), mask(1).maskPath.normalOnPath(0.5, 2)], true)',
    ];
    expect(check(expressionTypings(), Object.fromEntries(expressions.map((code, i) => [`${i}.js`, code])))).toEqual([]);
    expect(check(declarativeTypings(), { 'd.js': 'composition({ name: "Main", width: 100, height: 100, layers: [] });' })).toEqual([]);
  }, 60_000);

  it('still finds mistakes', () => {
    const found = check(sceneTypings(), {
      'a.js': 'const dot = scene.create("circle", { radius: "big" });\ndot.animat({ x: 1 });\nscene.crate("circle");\nscene.create("circel");\nnowhere();',
    });
    expect(found).toHaveLength(5);
    expect(found.join('\n')).toMatch(/animate.*\n.*create/s);
  }, 60_000);

  const PLUGIN = `
    const palette = ["#f00", "#0f0"];
    export default definePlugin({
      id: "typed.kit",
      name: "Typed kit",
      effects: { soft: { glsl: "vec4 effect(vec2 uv) { return sampleTexture(uv); }" }, plain: "…" },
      generators: {
        ring: {
          name: "Ring",
          params: { count: { value: 6, min: 1 }, color: "#fff", look: { options: ["a", "b"] }, offset: [0, 10] },
          create(scene, { count, color, look, offset }) {
            for (let i = 0; i < count; i++) scene.create("circle", { radius: count * 2, color: palette[i % 2] ?? color.toUpperCase(), name: look, position: offset });
            scene.group("All", scene.layers, { y: scene.duration });
          },
        },
        dot: { create(scene) { animate(scene.create("circle"), { x: 10 }); } },
      },
      commands: {
        move: { name: "Move", needs: "selection", params: { by: 0.5 }, run({ selection, params, time, comp }) {
          selection.forEach((l, i) => (l.startTime = time + i * params.by));
          comp.layers[0].set("x", params.by.toFixed(1));
          return "done";
        } },
        load: { file: ["srt"], async run({ file, save, comp }) { save("a.txt", file.text); comp.add("text", { text: file.name }); } },
      },
      presets: { pop: { category: "Entrance", run({ selection }) { animate(selection, { scale: 1, from: { scale: 0 } }); } } },
      easings: { hop: (t) => t * t, skip: { name: "Skip", ease: (t) => t } },
      expressions: { orbit: (radius, seconds) => [radius, seconds] },
    });
  `;

  it('know what plugins are made of', () => {
    expect(check(pluginTypings(), { 'p.js': PLUGIN, 'q.ts': PLUGIN })).toEqual([]);
    const found = check(pluginTypings(), {
      'p.js': `definePlugin({ id: "a.b", name: "x", generators: { ring: { params: { count: 6 }, create(scene, params) {
        params.cout;
        scene.background("#000");
      } } }, commands: { go: { run({ selection }) {
        selection.length.foo;
      } } } });`,
    });
    expect(found.map((f) => f.split(' ')[0])).toEqual(['/p.js:2', '/p.js:3', '/p.js:5']);
  }, 60_000);

  it('offer what plugins and controls add', () => {
    const undo = registerPluginTypes(readManifest({
      id: 'typed.kit',
      name: 'Kit',
      effects: { soft: { glsl: 'uniform float uAmount; // @param\nvec4 effect(vec2 uv) { return sampleTexture(uv); }' } },
      generators: { ring: { params: { count: 6, color: '#fff' } } },
    }));
    try {
      expect(
        check(sceneTypings(), {
          'a.js': `
            const ring = scene.create("typed.kit/ring", { count: 4, color: "#f00", x: 100, opacity: 0.5 });
            ring.effect("typed.kit/soft", { uAmount: 2 });
            scene.create("typed.kit/ring", controls("typed.kit/ring"));
            const { size, title, tint, look, glow } = controls({ size: { value: 10, min: 0 }, title: "Hi", tint: { type: "color", value: "#fff" }, look: { options: { a: "A", b: "B" } }, glow: false });
            scene.create("text", { text: title.toUpperCase() + look.length, fontSize: size.toFixed(2), color: tint, visible: glow });
          `,
        }),
      ).toEqual([expect.stringContaining("'string' is not assignable to type 'number'")]);
      expect(check(sceneTypings(), { 'a.js': 'scene.create("typed.kit/ring", { count: "4" });' })).toHaveLength(1);
      expect(check(expressionTypings(['orbit']), { 'e.js': 'orbit(100, 4)' })).toEqual([]);
    } finally {
      undo();
    }
  }, 60_000);
});
