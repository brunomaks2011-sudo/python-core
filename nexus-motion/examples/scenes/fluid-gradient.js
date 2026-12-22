// title: Fluid gradient
// about: Flowing colours from a shader, repeats without a seam
const { seconds, colorA, colorB, colorC, colorD } = controls({
  seconds: { value: 8, min: 2, max: 60, step: 1, unit: "s", label: "Loop length" },
  colorA: "#12082B",
  colorB: "#6B2BFF",
  colorC: "#FF4F9A",
  colorD: "#FFC36B",
});

scene.setDuration(seconds);
scene.background(colorA);

const flow = scene.create("shader", {
  name: "Flow",
  code: `
uniform vec3 uColorA; // @param label="Color A" type=color default=#12082B
uniform vec3 uColorB; // @param label="Color B" type=color default=#6B2BFF
uniform vec3 uColorC; // @param label="Color C" type=color default=#FF4F9A
uniform vec3 uColorD; // @param label="Color D" type=color default=#FFC36B
uniform float uLoop; // @param label="Loop (s)" min=1 max=60 default=8
uniform float uScale; // @param label="Scale" min=0.1 max=3 default=0.42
uniform float uFold; // @param label="Folds" min=0 max=3 default=0.9

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = (fragCoord - 0.5 * iResolution.xy) / min(iResolution.x, iResolution.y) * uScale;
  // time runs in a circle through the noise, so the end meets the beginning
  float a = 6.2831853 * iTime / uLoop;
  vec2 turn = vec2(cos(a), sin(a)) * 0.35;
  vec2 q = vec2(nxSimplex(vec3(p + turn, 1.7)), nxSimplex(vec3(p - turn.yx, 6.3)));
  vec2 r = vec2(nxSimplex(vec3(p + uFold * q + turn.yx * 0.6, 3.1)), nxSimplex(vec3(p + uFold * q.yx - turn * 0.6, 9.4)));
  float f = 0.5 + 0.5 * nxSimplex(vec3(p + uFold * r, 0.5));

  vec3 col = mix(uColorA, uColorB, smoothstep(0.1, 0.65, f));
  col = mix(col, uColorC, smoothstep(0.1, 0.9, 0.5 + 0.5 * r.x) * smoothstep(0.25, 0.8, f));
  col = mix(col, uColorD, smoothstep(0.35, 1.0, 0.5 + 0.5 * q.y) * smoothstep(0.55, 0.95, f));
  // light along the folds
  col += 0.08 * pow(max(0.0, 1.0 - abs(r.y) * 2.2), 3.0);
  fragColor = vec4(col, 1.0);
}`,
  uLoop: seconds, uColorA: colorA, uColorB: colorB, uColorC: colorC, uColorD: colorD,
});
flow.effect("filmGrain", { amount: 0.045 });
