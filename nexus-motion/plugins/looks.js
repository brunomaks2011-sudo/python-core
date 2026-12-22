/**
 * Effects that the built-in set does not have.
 *
 * An effect is a shader with `vec4 effect(vec2 uv)`: the colour of one pixel. A few things
 * to know when you write one:
 *  - uv runs from 0 to 1 across the layer, wherever the layer is and however it is turned.
 *  - Colours are premultiplied. Multiply what you add by its alpha.
 *  - uv * uResolution counts in pixels of the layer, and nxPx(vec2(10.0, 0.0)) is a step of
 *    ten of them. Both are the same at every preview quality.
 *  - Uniforms with an @param comment are the settings. All of them can be animated.
 *  - What an effect draws outside of the layer is cut off, unless it asks for `padding`.
 */
export default definePlugin({
  id: "nexus.looks",
  name: "Looks",
  version: "1.0.0",
  author: "NEXUS MOTION",
  description: "Line art, oil paint, light leaks, heat haze, frosted glass, long shadows and mirrors.",

  effects: {
    lineArt: {
      name: "Line Art",
      category: "Stylize",
      description: "Draws the edges of everything in the picture.",
      keywords: ["edges", "sobel", "sketch", "outline"],
      padding: "uWidth",
      glsl: `
uniform float uWidth; // @param label="Line width" min=0.5 max=8 default=1.5 unit=px
uniform float uStrength; // @param label="Strength" min=0 max=10 default=3
uniform vec3 uColor; // @param label="Line color" default=#8CF5FF
uniform float uKeep; // @param label="Keep picture" min=0 max=1 default=0

float at(vec2 uv, float x, float y) {
  vec4 c = sampleTexture(uv + nxPx(vec2(x, y) * uWidth));
  return nxLuma(c.rgb) + 0.5 * c.a; // the outline of the layer counts too
}
vec4 effect(vec2 uv) {
  float a = at(uv, -1.0, -1.0), b = at(uv, 0.0, -1.0), c = at(uv, 1.0, -1.0);
  float d = at(uv, -1.0, 0.0), e = at(uv, 1.0, 0.0);
  float f = at(uv, -1.0, 1.0), g = at(uv, 0.0, 1.0), h = at(uv, 1.0, 1.0);
  vec2 slope = vec2(c + 2.0 * e + h - a - 2.0 * d - f, f + 2.0 * g + h - a - 2.0 * b - c);
  float line = clamp(length(slope) * uStrength * 0.25, 0.0, 1.0);
  return vec4(uColor, 1.0) * line + sampleTexture(uv) * uKeep * (1.0 - line);
}`,
    },

    oilPaint: {
      name: "Oil Paint",
      category: "Stylize",
      description: "Turns detail into brush strokes and keeps the edges sharp.",
      keywords: ["kuwahara", "painting", "brush"],
      glsl: `
uniform float uSize; // @param label="Brush size" min=1 max=40 default=10 unit=px

const int R = 5;
vec4 effect(vec2 uv) {
  vec2 unit = nxPx(vec2(uSize / float(R)));
  vec4 color = vec4(0.0);
  float total = 0.0;
  // of the four squares around the pixel, the most even ones give the colour
  for (int s = 0; s < 4; s++) {
    vec2 side = vec2(s == 0 || s == 2 ? -1.0 : 1.0, s < 2 ? -1.0 : 1.0);
    vec4 sum = vec4(0.0);
    vec4 squares = vec4(0.0);
    for (int y = 0; y <= R; y++) {
      for (int x = 0; x <= R; x++) {
        vec4 c = sampleTexture(uv + vec2(float(x), float(y)) * side * unit);
        sum += c;
        squares += c * c;
      }
    }
    vec4 mean = sum / float((R + 1) * (R + 1));
    float spread = dot(squares / float((R + 1) * (R + 1)) - mean * mean, vec4(1.0));
    float weight = 1.0 / (1.0 + pow(1000.0 * max(spread, 0.0), 4.0));
    color += mean * weight;
    total += weight;
  }
  return color / total;
}`,
    },

    lightLeak: {
      name: "Light Leak",
      category: "Light & Glow",
      description: "Warm light that wanders in from the sides, as in an old camera.",
      keywords: ["film", "analog", "flare", "burn"],
      glsl: `
uniform vec3 uOuter; // @param label="Outer color" default=#FF5A1F
uniform vec3 uInner; // @param label="Inner color" default=#FFD890
uniform float uAmount; // @param label="Amount" min=0 max=2 default=1
uniform float uSize; // @param label="Size" min=0.2 max=3 default=1
uniform float uSpeed; // @param label="Speed" min=0 max=5 default=1
uniform float uSeed; // @param label="Variation" min=0 max=100 step=1 default=4

vec4 effect(vec2 uv) {
  vec4 c = sampleTexture(uv);
  float t = uTime * uSpeed * 0.2;
  vec2 p = vec2(uv.x * uResolution.x / uResolution.y, uv.y) / uSize;
  float wide = nxSimplex(vec3(p * vec2(0.8, 0.35), t + uSeed * 7.31)) * 0.5 + 0.5;
  float fine = nxSimplex(vec3(p * vec2(1.7, 0.6) + 5.0, t * 1.7 + uSeed * 3.7)) * 0.5 + 0.5;
  float side = pow(abs(uv.x - 0.5) * 2.0, 1.4);
  float glow = smoothstep(0.35, 1.05, wide * 0.6 + fine * 0.25 + side * 0.35);
  vec3 light = clamp(mix(uOuter, uInner, glow) * glow * uAmount, 0.0, 1.0);
  // screen: light only ever adds
  return vec4(c.rgb + light * (c.a - c.rgb), c.a);
}`,
    },

    heatHaze: {
      name: "Heat Haze",
      category: "Distort",
      description: "The air above hot ground.",
      keywords: ["shimmer", "mirage", "fire", "water"],
      padding: "uAmount",
      glsl: `
uniform float uAmount; // @param label="Amount" min=0 max=80 default=8 unit=px
uniform float uSize; // @param label="Size" min=4 max=400 default=50 unit=px
uniform float uSpeed; // @param label="Speed" min=0 max=10 default=2
uniform float uGround; // @param label="Stronger at the bottom" min=0 max=1 default=0

vec4 effect(vec2 uv) {
  vec2 px = uv * uResolution;
  vec3 p = vec3(px / uSize * vec2(1.0, 0.5) + vec2(0.0, uTime * uSpeed), uTime * uSpeed * 0.3);
  vec2 push = vec2(nxFbm(p, 3), 0.4 * nxFbm(p + 17.0, 3));
  return sampleTexture(uv + nxPx(push * uAmount * mix(1.0, uv.y * uv.y, uGround)));
}`,
    },

    frostedGlass: {
      name: "Frosted Glass",
      category: "Blur & Sharpen",
      description: "A soft blur with a fine grain, for panels that lie over a picture.",
      keywords: ["blur", "acrylic", "glass", "panel"],
      padding: "uBlur",
      // two passes: a blur in both directions at once would need the square of the samples
      passes: [
        `
uniform float uBlur; // @param label="Blur" min=0 max=120 default=24 unit=px

vec4 effect(vec2 uv) {
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = -14; i <= 14; i++) {
    float x = float(i) / 14.0;
    float w = exp(-3.5 * x * x);
    sum += sampleTexture(uv + nxPx(vec2(x * uBlur, 0.0))) * w;
    total += w;
  }
  return sum / total;
}`,
        `
uniform float uBlur; // @param label="Blur" min=0 max=120 default=24 unit=px
uniform float uGrain; // @param label="Grain" min=0 max=1 default=0.3
uniform vec3 uTint; // @param label="Tint" default=#FFFFFF
uniform float uTintAmount; // @param label="Tint amount" min=0 max=1 default=0.12

vec4 effect(vec2 uv) {
  vec2 cell = floor(uv * uResolution);
  vec2 jitter = (nxHash22(cell) - 0.5) * uGrain * min(uBlur, 24.0) * 0.5;
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = -14; i <= 14; i++) {
    float y = float(i) / 14.0;
    float w = exp(-3.5 * y * y);
    sum += sampleTexture(uv + nxPx(vec2(0.0, y * uBlur) + jitter)) * w;
    total += w;
  }
  vec4 c = sum / total;
  c.rgb = mix(c.rgb, uTint * c.a, uTintAmount);
  c.rgb += (nxHash12(cell + 0.5) - 0.5) * 0.06 * uGrain * c.a;
  return c;
}`,
      ],
    },

    longShadow: {
      name: "Long Shadow",
      category: "Light & Glow",
      description: "A shadow that is drawn out across the ground, as in flat design.",
      keywords: ["shadow", "flat", "extrude"],
      padding: "uLength",
      glsl: `
uniform float uLength; // @param label="Length" min=0 max=800 default=200 unit=px
uniform float uAngle; // @param label="Direction" type=angle default=45
uniform vec3 uColor; // @param label="Color" default=#05070C
uniform float uOpacity; // @param label="Opacity" min=0 max=1 default=0.6
uniform float uFade; // @param label="Fade out" min=0 max=1 default=1

const int STEPS = 120;
vec4 effect(vec2 uv) {
  vec4 c = sampleTexture(uv);
  vec2 way = nxPx(vec2(cos(radians(uAngle)), sin(radians(uAngle))) * uLength);
  float shade = 0.0;
  for (int i = 1; i <= STEPS; i++) {
    float k = float(i) / float(STEPS);
    shade = max(shade, sampleTexture(uv - way * k).a * (1.0 - uFade * k));
  }
  return c + vec4(uColor, 1.0) * shade * uOpacity * (1.0 - c.a);
}`,
    },

    mirror: {
      name: "Mirror",
      category: "Distort",
      description: "One half of the picture replaces the other.",
      keywords: ["reflect", "symmetry", "flip"],
      glsl: `
uniform vec2 uCenter; // @param label="Center" default=0.5,0.5
uniform float uAngle; // @param label="Angle" type=angle default=0

vec4 effect(vec2 uv) {
  vec2 across = vec2(cos(radians(uAngle)), sin(radians(uAngle)));
  vec2 p = (uv - uCenter) * uResolution;
  p -= 2.0 * max(dot(p, across), 0.0) * across;
  return sampleTexture(uCenter + p / uResolution);
}`,
    },
  },
});
