/** The code a new plugin starts with: one small example of the things most plugins add. */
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
  float y = uv.y * uResolution.y / uPixelScale;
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
