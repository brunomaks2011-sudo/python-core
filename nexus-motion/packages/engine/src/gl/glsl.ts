/**
 * Shared GLSL ES 3.00 building blocks for NEXUS filters. glProgram() adds `#version 300 es`
 * (Pixi then compiles both stages as ES 3.00); we declare precision ourselves so shader
 * validation compiles the same source the renderer does.
 */

/**
 * Standard filter header: input texture, Pixi's global filter uniforms and helpers.
 *
 * Pixi filters the part of the screen that a layer covers. Effects count in the layer itself
 * instead, so that they look the same while it moves out of the frame, turns, or gets room
 * around it for a glow. StackFilter passes where the layer is; without that (a shader that
 * fills its own texture) the filtered area takes its place.
 */
export const FILTER_HEADER = /* glsl */ `precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform highp vec4 uInputSize;
uniform highp vec4 uOutputFrame;
uniform highp vec4 uOutputTexture;
uniform highp vec4 uInputClamp;
uniform highp vec4 uNxBasis;
uniform highp vec2 uNxOrigin;
uniform highp vec2 uNxSize;
uniform highp float uNxRoom;
uniform float uNxMirror;

// size of the layer in pixels
vec2 nxSize() { return uNxSize.x > 0.0 ? uNxSize : uOutputFrame.zw; }
// 0..1 across the layer
vec2 nxLocal() {
  if (uNxSize.x <= 0.0) return vTextureCoord * uInputSize.xy / uOutputFrame.zw;
  return uNxOrigin + vec2(dot(uNxBasis.xy, vTextureCoord), dot(uNxBasis.zw, vTextureCoord));
}
// pixels from the top left corner of the layer
vec2 nxPixel() { return nxLocal() * nxSize(); }
vec2 nxToTex(vec2 local) {
  if (uNxSize.x <= 0.0) return local * uOutputFrame.zw / uInputSize.xy;
  vec2 d = local - uNxOrigin;
  return vec2(uNxBasis.w * d.x - uNxBasis.y * d.y, uNxBasis.x * d.y - uNxBasis.z * d.x) / (uNxBasis.x * uNxBasis.w - uNxBasis.y * uNxBasis.z);
}
vec4 nxSample(vec2 tc) { return texture(uTexture, clamp(tc, uInputClamp.xy, uInputClamp.zw)); }
vec2 nxMirrored(vec2 local) { return 1.0 - abs(1.0 - mod(local, 2.0)); }
// beyond the edge there is nothing, or the picture again as in a mirror
vec4 nxSampleLocal(vec2 local) {
  if (uNxMirror > 0.5) local = nxMirrored(local);
  vec2 tc = nxToTex(local);
  vec2 px = tc * uInputSize.xy;
  if (px.x < -0.01 || px.y < -0.01 || px.x > uOutputFrame.z + 0.01 || px.y > uOutputFrame.w + 0.01) return vec4(0.0);
  return nxSample(tc);
}
vec4 nxSamplePx(vec2 px) { return nxSampleLocal(px / nxSize()); }
// 1 on the layer's rectangle and in the given room around it, 0 beyond, with a smooth edge.
// uNxRoom is the room that this effect and those before it have asked for.
float nxWithin(float room) {
  vec2 p = nxPixel();
  vec2 d = clamp(min(p, nxSize() - p) + room + 0.5, 0.0, 1.0);
  return d.x * d.y;
}
vec3 nxUnpremul(vec4 c) { return c.a > 0.0 ? c.rgb / c.a : vec3(0.0); }
float nxLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;

/** Reading pictures that are not the layer. */
export const PICTURE_GLSL = /* glsl */ `
// a picture that starts over at its edges. Textures stop there, because layers share them,
// so the last pixels are mixed with those of the other side here
vec4 nxTileGrad(sampler2D s, vec2 uv, vec2 dx, vec2 dy) {
  vec2 p = fract(uv);
  vec4 c = textureGrad(s, p, dx, dy);
  vec2 w = max(0.5 - min(p, 1.0 - p) * vec2(textureSize(s, 0)), 0.0);
  if (w.x + w.y == 0.0) return c;
  vec2 q = step(p, vec2(0.5));
  vec4 over = mix(textureGrad(s, vec2(p.x, q.y), dx, dy), textureGrad(s, q, dx, dy), w.x);
  return mix(mix(c, textureGrad(s, vec2(q.x, p.y), dx, dy), w.x), over, w.y);
}
vec4 nxTile(sampler2D s, vec2 uv) { return nxTileGrad(s, uv, dFdx(uv), dFdy(uv)); }
`;

export const NOISE_GLSL = /* glsl */ `
float nxHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 nxHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float nxValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(nxHash12(i), nxHash12(i + vec2(1.0, 0.0)), u.x), mix(nxHash12(i + vec2(0.0, 1.0)), nxHash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
// 3D simplex noise (Ashima Arts, MIT)
vec3 nxMod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 nxMod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 nxPermute(vec4 x) { return nxMod289(((x * 34.0) + 1.0) * x); }
vec4 nxTaylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float nxSimplex(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = nxMod289(i);
  vec4 p = nxPermute(nxPermute(nxPermute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = nxTaylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
float nxFbm(vec3 p, int octaves) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    s += a * nxSimplex(p);
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}
`;

export const COLOR_GLSL = /* glsl */ `
vec3 nxRgb2Hsl(vec3 c) {
  float mx = max(max(c.r, c.g), c.b);
  float mn = min(min(c.r, c.g), c.b);
  float l = (mx + mn) * 0.5;
  float h = 0.0;
  float s = 0.0;
  float d = mx - mn;
  if (d > 1e-5) {
    s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn);
    if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
    else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
    else h = (c.r - c.g) / d + 4.0;
    h /= 6.0;
  }
  return vec3(h, s, l);
}
float nxHue2Rgb(float p, float q, float t) {
  if (t < 0.0) t += 1.0;
  if (t > 1.0) t -= 1.0;
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}
vec3 nxHsl2Rgb(vec3 hsl) {
  if (hsl.y <= 0.0) return vec3(hsl.z);
  float q = hsl.z < 0.5 ? hsl.z * (1.0 + hsl.y) : hsl.z + hsl.y - hsl.z * hsl.y;
  float p = 2.0 * hsl.z - q;
  return vec3(nxHue2Rgb(p, q, hsl.x + 1.0 / 3.0), nxHue2Rgb(p, q, hsl.x), nxHue2Rgb(p, q, hsl.x - 1.0 / 3.0));
}
`;

/** W3C compositing blend functions on straight colors. uBlend selects the mode. */
export const BLEND_GLSL = /* glsl */ `
float nxLum(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
vec3 nxClipColor(vec3 c) {
  float l = nxLum(c);
  float n = min(min(c.r, c.g), c.b);
  float x = max(max(c.r, c.g), c.b);
  if (n < 0.0) c = l + (c - l) * l / max(l - n, 1e-5);
  if (x > 1.0) c = l + (c - l) * (1.0 - l) / max(x - l, 1e-5);
  return c;
}
vec3 nxSetLum(vec3 c, float l) { return nxClipColor(c + (l - nxLum(c))); }
float nxSat(vec3 c) { return max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b); }
vec3 nxSetSat(vec3 c, float s) {
  float mx = max(max(c.r, c.g), c.b);
  float mn = min(min(c.r, c.g), c.b);
  if (mx - mn < 1e-5) return vec3(0.0);
  return (c - mn) * s / (mx - mn);
}
float nxDodge(float b, float s) { return b <= 0.0 ? 0.0 : (s >= 1.0 ? 1.0 : min(1.0, b / (1.0 - s))); }
float nxBurn(float b, float s) { return b >= 1.0 ? 1.0 : (s <= 0.0 ? 0.0 : 1.0 - min(1.0, (1.0 - b) / s)); }
float nxSoft(float b, float s) {
  if (s <= 0.5) return b - (1.0 - 2.0 * s) * b * (1.0 - b);
  float d = b <= 0.25 ? ((16.0 * b - 12.0) * b + 4.0) * b : sqrt(b);
  return b + (2.0 * s - 1.0) * (d - b);
}
float nxHard(float b, float s) { return s <= 0.5 ? b * 2.0 * s : 1.0 - (1.0 - b) * (1.0 - (2.0 * s - 1.0)); }
float nxVivid(float b, float s) { return s <= 0.5 ? nxBurn(b, 2.0 * s) : nxDodge(b, 2.0 * s - 1.0); }
float nxPin(float b, float s) { return s <= 0.5 ? min(b, 2.0 * s) : max(b, 2.0 * s - 1.0); }

vec3 nxBlend(int mode, vec3 b, vec3 s) {
  if (mode == 1) return min(b + s, 1.0);                       // add
  if (mode == 2) return b * s;                                   // multiply
  if (mode == 3) return b + s - b * s;                           // screen
  if (mode == 4) return vec3(nxHard(s.r, b.r), nxHard(s.g, b.g), nxHard(s.b, b.b)); // overlay
  if (mode == 5) return min(b, s);                               // darken
  if (mode == 6) return max(b, s);                               // lighten
  if (mode == 7) return vec3(nxDodge(b.r, s.r), nxDodge(b.g, s.g), nxDodge(b.b, s.b));
  if (mode == 8) return vec3(nxBurn(b.r, s.r), nxBurn(b.g, s.g), nxBurn(b.b, s.b));
  if (mode == 9) return vec3(nxHard(b.r, s.r), nxHard(b.g, s.g), nxHard(b.b, s.b)); // hard light
  if (mode == 10) return vec3(nxSoft(b.r, s.r), nxSoft(b.g, s.g), nxSoft(b.b, s.b));
  if (mode == 11) return abs(b - s);                             // difference
  if (mode == 12) return b + s - 2.0 * b * s;                    // exclusion
  if (mode == 13) return nxSetLum(nxSetSat(s, nxSat(b)), nxLum(b)); // hue
  if (mode == 14) return nxSetLum(nxSetSat(b, nxSat(s)), nxLum(b)); // saturation
  if (mode == 15) return nxSetLum(s, nxLum(b));                  // color
  if (mode == 16) return nxSetLum(b, nxLum(s));                  // luminosity
  if (mode == 17) return max(b - s, 0.0);                        // subtract
  if (mode == 18) return vec3(s.r > 0.0 ? min(1.0, b.r / s.r) : 1.0, s.g > 0.0 ? min(1.0, b.g / s.g) : 1.0, s.b > 0.0 ? min(1.0, b.b / s.b) : 1.0); // divide
  if (mode == 19) return max(b + s - 1.0, 0.0);                  // linear burn
  if (mode == 20) return clamp(b + 2.0 * s - 1.0, 0.0, 1.0);     // linear light
  if (mode == 21) return vec3(nxVivid(b.r, s.r), nxVivid(b.g, s.g), nxVivid(b.b, s.b));
  if (mode == 22) return vec3(nxPin(b.r, s.r), nxPin(b.g, s.g), nxPin(b.b, s.b));
  if (mode == 23) return step(vec3(1.0), b + s);                 // hard mix
  return s;
}
`;
