/** The code that new scripts start with. */
import { DEFAULT_SCENE_SCRIPT, type ScriptKind } from '@nexus/core';

const moduleStarter = (name: string) => `// Functions for all scenes of this project. A scene script imports them:
//   import { orbit } from "./${name}";

/** Let a layer circle around a point. */
export function orbit(layer, { cx = 960, cy = 540, radius = 300, seconds = 4 } = {}) {
  layer.expression("position", \`
    const angle = (time / \${seconds}) * TAU;
    [\${cx} + Math.cos(angle) * \${radius}, \${cy} + Math.sin(angle) * \${radius}]
  \`);
  return layer;
}
`;

const MACRO_STARTER = `// A macro runs once and changes the layers that are there. It is one step to undo.
// This one lets the selected layers rise in at the playhead, one after the other.
selection.forEach((layer, i) => {
  const y = layer.get("y");
  layer.animate({
    from: { opacity: 0, y: y + 40 },
    opacity: 1,
    y,
    delay: time + i * 0.08,
    duration: 0.6,
    easing: "easeOutCubic",
  });
});
console.log(\`\${selection.length} layers rise in at \${time.toFixed(2)} s\`);
`;

/** `name` is the name of the script, `id` that of the plugin. */
export function starterCode(kind: ScriptKind, name: string, id = 'my.plugin'): string {
  if (kind === 'plugin') return pluginStarter(id, name);
  if (kind === 'module') return moduleStarter(name);
  return kind === 'macro' ? MACRO_STARTER : DEFAULT_SCENE_SCRIPT;
}

export const pluginStarter = (id: string, name: string) => `// A plugin can add layers, effects, tools, presets, easings and expression functions.
// It works in this project while you edit it. Install it to have it in every project.
export default definePlugin({
  id: ${JSON.stringify(id)},
  name: ${JSON.stringify(name)},
  version: "1.0.0",

  // Made with Layer > New, or in scene scripts: scene.create(${JSON.stringify(`${id}/burst`)}, { count: 20 })
  generators: {
    burst: {
      name: "Burst",
      params: {
        count: { value: 12, min: 3, max: 60, step: 1 },
        radius: { value: 260, min: 20, max: 1200 },
        color: "#00E5FF",
      },
      create(scene, { count, radius, color }) {
        for (const i of range(count)) {
          const angle = (i / count) * TAU;
          const dot = scene.create("circle", { radius: 10, color });
          animate(dot, { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, duration: 0.9, easing: "easeOutCubic" });
          dot.keys("opacity", [[0, 0], [0.1, 1], [0.6, 1], [0.9, 0]]);
        }
      },
    },
  },

  // Listed in Effects & Presets. Uniforms with @param become parameters that can be animated.
  effects: {
    stripes: {
      name: "Stripes",
      category: "Stylize",
      glsl: \`
uniform float uSize; // @param label="Size" min=2 max=200 default=24
uniform float uAmount; // @param label="Amount" min=0 max=1 default=0.5
vec4 effect(vec2 uv) {
  float y = uv.y * uResolution.y;
  return sampleTexture(uv) * (1.0 - uAmount * step(0.5, fract(y / uSize)));
}\`,
    },
  },

  // Listed in the Plugins menu. Everything a tool changes is one step to undo.
  commands: {
    cascade: {
      name: "Cascade Layers",
      description: "Start the selected layers one after the other.",
      needs: "selection",
      params: { step: { value: 0.1, min: 0, max: 2, unit: "s" } },
      run({ selection, params }) {
        const first = Math.min(...selection.map((layer) => layer.startTime));
        selection.forEach((layer, i) => { layer.startTime = first + i * params.step; });
        return \`\${selection.length} layers, \${params.step} s apart\`;
      },
    },
  },
});
`;
