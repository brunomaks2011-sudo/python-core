/** GLSL sources for built-in effects implemented as single-pass filters. */
import { BLEND_GLSL, COLOR_GLSL, FILTER_HEADER, NOISE_GLSL } from '../gl/glsl';

const H = FILTER_HEADER;

export const SHADERS = {
  sharpen: `${H}
uniform float uAmount;
void main() {
  vec2 px = uInputSize.zw;
  vec4 c = nxSample(vTextureCoord);
  vec4 n = nxSample(vTextureCoord + vec2(0.0, -px.y)) + nxSample(vTextureCoord + vec2(0.0, px.y)) + nxSample(vTextureCoord + vec2(-px.x, 0.0)) + nxSample(vTextureCoord + vec2(px.x, 0.0));
  vec4 r = c + (4.0 * c - n) * uAmount;
  r.a = c.a;
  finalColor = vec4(clamp(r.rgb, 0.0, r.a), r.a);
}`,

  radialBlur: `${H}
uniform float uAngle;
uniform vec2 uCenter;
uniform float uRadius;
void main() {
  vec2 px = nxPixel();
  vec2 center = uCenter * uOutputFrame.zw;
  vec2 d = px - center;
  float dist = length(d);
  float k = uRadius > 0.0 ? clamp(1.0 - dist / uRadius, 0.0, 1.0) : 1.0;
  float a = uAngle * k;
  const int N = 32;
  vec4 acc = vec4(0.0);
  for (int i = 0; i < N; i++) {
    float t = (float(i) / float(N - 1) - 0.5) * a;
    float cs = cos(t), sn = sin(t);
    vec2 p = center + vec2(d.x * cs - d.y * sn, d.x * sn + d.y * cs);
    acc += nxSamplePx(p);
  }
  finalColor = acc / float(N);
}`,

  zoomBlur: `${H}
uniform float uStrength;
uniform vec2 uCenter;
uniform float uInner;
void main() {
  vec2 px = nxPixel();
  vec2 center = uCenter * uOutputFrame.zw;
  vec2 d = px - center;
  float dist = length(d);
  float s = dist <= uInner ? 0.0 : uStrength * (dist - uInner) / max(dist, 1e-4);
  const int N = 32;
  vec4 acc = vec4(0.0);
  for (int i = 0; i < N; i++) {
    float t = float(i) / float(N - 1);
    acc += nxSamplePx(center + d * (1.0 - s * t));
  }
  finalColor = acc / float(N);
}`,

  // Noise-based light rays added as light: transparent areas receive light with alpha, so the
  // effect works on adjustment layers and over any background.
  lightRays: `${H}
${NOISE_GLSL}
uniform float uAngle;
uniform float uParallel;
uniform vec2 uCenter;
uniform float uGain;
uniform float uDetail;
uniform float uAlpha;
uniform float uTime;
uniform vec3 uColor;
void main() {
  vec4 src = nxSample(vTextureCoord);
  vec2 px = nxPixel();
  vec2 size = uOutputFrame.zw;
  float m = max(size.x, size.y);
  float k = 1.0 + uDetail * 2.0;
  float n;
  float fade;
  if (uParallel > 0.5) {
    vec2 dir = vec2(cos(uAngle), sin(uAngle));
    vec2 perp = vec2(-dir.y, dir.x);
    n = nxFbm(vec3(dot(px, perp) / m * k * 6.0, uTime, 0.0), 5);
    float along = dot(px - size * 0.5, dir) / m + 0.5;
    fade = clamp(1.0 - along, 0.0, 1.0);
  } else {
    vec2 d = px - uCenter * size;
    float a = atan(d.y, d.x);
    n = nxFbm(vec3(cos(a) * k, sin(a) * k, uTime), 5);
    fade = exp(-length(d) / (0.6 * m));
  }
  float rays = pow(clamp(n * 0.75 + 0.5, 0.0, 1.0), mix(5.0, 1.2, uGain));
  float light = clamp(rays * fade * uAlpha, 0.0, 1.0);
  float a = clamp(src.a + light * (1.0 - src.a), 0.0, 1.0);
  vec3 rgb = min(src.rgb + uColor * light, vec3(a));
  finalColor = vec4(rgb, a);
}`,

  lensFlare: `${H}
${NOISE_GLSL}
uniform vec2 uCenter;
uniform float uIntensity;
uniform vec3 uColor;
uniform float uStreak;
void main() {
  vec4 base = nxSample(vTextureCoord);
  vec2 res = uOutputFrame.zw;
  vec2 p = nxPixel() / res.y;
  vec2 c = uCenter * res / res.y;
  vec2 d = p - c;
  float r = length(d);
  float glow = 0.02 / (r * r + 0.02);
  float ring = smoothstep(0.012, 0.0, abs(r - 0.18)) * 0.35;
  float streak = uStreak * 0.012 / (abs(d.y) * 40.0 + 0.012) * smoothstep(0.9, 0.0, abs(d.x));
  vec2 mid = vec2(0.5 * res.x / res.y, 0.5);
  vec2 axis = mid - c;
  float ghosts = 0.0;
  for (int i = 1; i <= 4; i++) {
    vec2 gp = c + axis * (0.45 * float(i));
    float gr = 0.02 + 0.015 * float(i);
    ghosts += smoothstep(gr, gr * 0.4, length(p - gp)) * (0.25 / float(i));
  }
  vec3 flare = uColor * (glow + ring + streak) + mix(uColor, vec3(0.6, 0.8, 1.0), 0.5) * ghosts;
  flare *= uIntensity;
  vec3 rgb = base.rgb + flare * (1.0 - base.rgb);
  float a = max(base.a, clamp(max(max(flare.r, flare.g), flare.b), 0.0, 1.0));
  finalColor = vec4(min(rgb, vec3(a)), a);
}`,

  colorGrade: `${H}
uniform float uExposure;
uniform float uContrast;
uniform float uSaturation;
uniform float uVibrance;
uniform float uTemperature;
uniform float uTint;
uniform vec3 uLift;
uniform vec3 uGamma;
uniform vec3 uGain;
uniform float uMix;
void main() {
  vec4 src = nxSample(vTextureCoord);
  if (src.a <= 0.0) { finalColor = src; return; }
  vec3 c = src.rgb / src.a;
  c *= exp2(uExposure);
  c *= vec3(1.0 + uTemperature * 0.25, 1.0 + uTint * 0.2, 1.0 - uTemperature * 0.25);
  vec3 lift = (uLift - 0.5) * 0.5;
  vec3 gain = 1.0 + (uGain - 0.5);
  vec3 gam = 1.0 / max(1.0 + (uGamma - 0.5) * 2.0, vec3(0.05));
  c = c * gain + lift * (1.0 - c);
  c = pow(max(c, 0.0), gam);
  c = (c - 0.5) * uContrast + 0.5;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float sat = max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b);
  c = mix(vec3(l), c, uSaturation * (1.0 + uVibrance * (1.0 - sat)));
  c = clamp(c, 0.0, 1.0);
  vec3 outc = mix(src.rgb / src.a, c, uMix);
  finalColor = vec4(outc * src.a, src.a);
}`,

  hueSaturation: `${H}
${COLOR_GLSL}
uniform float uHue;
uniform float uSaturation;
uniform float uLightness;
uniform float uColorize;
uniform float uMix;
void main() {
  vec4 src = nxSample(vTextureCoord);
  if (src.a <= 0.0) { finalColor = src; return; }
  vec3 c = src.rgb / src.a;
  vec3 hsl = nxRgb2Hsl(c);
  if (uColorize > 0.5) {
    hsl.x = fract(uHue / 360.0);
    hsl.y = clamp(0.5 + uSaturation * 0.5, 0.0, 1.0);
  } else {
    hsl.x = fract(hsl.x + uHue / 360.0);
    hsl.y = clamp(hsl.y * (1.0 + uSaturation), 0.0, 1.0);
  }
  hsl.z = clamp(uLightness >= 0.0 ? hsl.z + (1.0 - hsl.z) * uLightness : hsl.z * (1.0 + uLightness), 0.0, 1.0);
  vec3 o = mix(c, nxHsl2Rgb(hsl), uMix);
  finalColor = vec4(o * src.a, src.a);
}`,

  fill: `${H}
uniform vec3 uColor;
uniform float uAlpha;
void main() {
  vec4 src = nxSample(vTextureCoord);
  finalColor = vec4(mix(src.rgb, uColor * src.a, uAlpha), src.a);
}`,

  gradientMap: `${H}
uniform vec3 uShadows;
uniform vec3 uMidtones;
uniform vec3 uHighlights;
uniform float uMix;
void main() {
  vec4 src = nxSample(vTextureCoord);
  if (src.a <= 0.0) { finalColor = src; return; }
  vec3 c = src.rgb / src.a;
  float l = nxLuma(c);
  vec3 g = l < 0.5 ? mix(uShadows, uMidtones, l * 2.0) : mix(uMidtones, uHighlights, (l - 0.5) * 2.0);
  finalColor = vec4(mix(c, g, uMix) * src.a, src.a);
}`,

  vignette: `${H}
uniform float uAmount;
uniform float uSize;
uniform float uSoftness;
uniform vec3 uColor;
void main() {
  vec4 src = nxSample(vTextureCoord);
  vec2 uv = nxLocal() - 0.5;
  uv.x *= uOutputFrame.z / uOutputFrame.w;
  float r = length(uv) / (0.5 * length(vec2(uOutputFrame.z / uOutputFrame.w, 1.0)));
  float v = smoothstep(uSize, uSize + uSoftness, r) * uAmount;
  finalColor = vec4(mix(src.rgb, uColor * src.a, v), src.a);
}`,

  levels: `${H}
uniform float uInBlack;
uniform float uInWhite;
uniform float uGamma;
uniform float uOutBlack;
uniform float uOutWhite;
void main() {
  vec4 src = nxSample(vTextureCoord);
  if (src.a <= 0.0) { finalColor = src; return; }
  vec3 c = src.rgb / src.a;
  c = clamp((c - uInBlack) / max(uInWhite - uInBlack, 1e-4), 0.0, 1.0);
  c = pow(c, vec3(1.0 / max(uGamma, 0.01)));
  c = mix(vec3(uOutBlack), vec3(uOutWhite), c);
  finalColor = vec4(c * src.a, src.a);
}`,

  chromaticAberration: `${H}
uniform float uAmount;
uniform float uRadial;
uniform float uAngle;
void main() {
  vec2 local = nxLocal();
  vec2 dir;
  if (uRadial > 0.5) {
    vec2 d = local - 0.5;
    dir = d * 2.0;
  } else {
    dir = vec2(cos(uAngle), sin(uAngle));
  }
  vec2 off = dir * uAmount / uOutputFrame.zw;
  vec4 r = nxSampleLocal(local + off);
  vec4 g = nxSampleLocal(local);
  vec4 b = nxSampleLocal(local - off);
  float a = max(max(r.a, g.a), b.a);
  finalColor = vec4(r.r, g.g, b.b, a);
}`,

  turbulentDisplace: `${H}
${NOISE_GLSL}
uniform float uAmount;
uniform float uSize;
uniform float uComplexity;
uniform float uEvolution;
uniform float uSeed;
void main() {
  vec2 px = nxPixel();
  vec3 p = vec3(px / max(uSize, 1.0) + uSeed * 17.31, uEvolution);
  int oct = int(clamp(uComplexity, 1.0, 8.0));
  vec2 d = vec2(nxFbm(p, oct), nxFbm(p + vec3(31.7, 11.3, 5.1), oct));
  finalColor = nxSamplePx(px + d * uAmount);
}`,

  displacementMap: `${H}
uniform sampler2D uMap;
uniform vec2 uScale;
uniform vec2 uOffset;
uniform float uHasMap;
void main() {
  vec2 local = nxLocal();
  if (uHasMap < 0.5) { finalColor = nxSample(vTextureCoord); return; }
  vec4 m = texture(uMap, fract(local + uOffset));
  vec2 d = (m.rg - 0.5) * 2.0 * uScale;
  finalColor = nxSamplePx(nxPixel() + d);
}`,

  waveWarp: `${H}
uniform float uAmplitude;
uniform float uWavelength;
uniform float uDirection;
uniform float uPhase;
void main() {
  vec2 px = nxPixel();
  vec2 dir = vec2(cos(uDirection), sin(uDirection));
  vec2 perp = vec2(-dir.y, dir.x);
  float s = dot(px, perp);
  float w = sin(6.2831853 * s / max(uWavelength, 1.0) - uPhase) * uAmplitude;
  finalColor = nxSamplePx(px + dir * w);
}`,

  bulge: `${H}
uniform vec2 uCenter;
uniform float uRadius;
uniform float uStrength;
void main() {
  vec2 px = nxPixel();
  vec2 c = uCenter * uOutputFrame.zw;
  vec2 d = px - c;
  float dist = length(d);
  if (dist < uRadius && uRadius > 0.0) {
    float percent = 1.0 - ((uRadius - dist) / uRadius) * uStrength;
    px = c + d * percent * percent;
  }
  finalColor = nxSamplePx(px);
}`,

  twirl: `${H}
uniform vec2 uCenter;
uniform float uRadius;
uniform float uAngle;
void main() {
  vec2 px = nxPixel();
  vec2 c = uCenter * uOutputFrame.zw;
  vec2 d = px - c;
  float dist = length(d);
  if (dist < uRadius) {
    float pct = (uRadius - dist) / uRadius;
    float th = pct * pct * uAngle;
    float s = sin(th), co = cos(th);
    d = vec2(d.x * co - d.y * s, d.x * s + d.y * co);
  }
  finalColor = nxSamplePx(c + d);
}`,

  shockwave: `${H}
uniform vec2 uCenter;
uniform float uAmplitude;
uniform float uWavelength;
uniform float uBrightness;
uniform float uRadius;
uniform float uCurrent;
void main() {
  vec2 px = nxPixel();
  vec2 c = uCenter * uOutputFrame.zw;
  vec2 d = px - c;
  float dist = length(d);
  float half_ = uWavelength * 0.5;
  float diff = dist - uCurrent;
  vec4 col;
  if ((uRadius > 0.0 && dist > uRadius) || abs(diff) > half_ || dist < 1e-3) {
    col = nxSamplePx(px);
  } else {
    float p = diff / half_;
    float fade = uRadius > 0.0 ? 1.0 - uCurrent / uRadius : 1.0;
    float amt = sin(p * 3.14159265) * uAmplitude * (1.0 - p * p) * max(fade, 0.0);
    col = nxSamplePx(px - normalize(d) * amt);
    col.rgb *= 1.0 + (uBrightness - 1.0) * (1.0 - abs(p));
  }
  finalColor = col;
}`,

  lensDistortion: `${H}
uniform float uAmount;
uniform float uZoom;
void main() {
  vec2 uv = nxLocal() - 0.5;
  float aspect = uOutputFrame.z / uOutputFrame.w;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float r2 = dot(p, p);
  p *= (1.0 + uAmount * r2 * 1.6) / uZoom;
  finalColor = nxSampleLocal(vec2(p.x / aspect, p.y) + 0.5);
}`,

  pixelate: `${H}
uniform float uSize;
void main() {
  vec2 px = nxPixel();
  vec2 cell = (floor(px / uSize) + 0.5) * uSize;
  finalColor = nxSamplePx(cell);
}`,

  glitch: `${H}
${NOISE_GLSL}
uniform float uSlices;
uniform float uOffset;
uniform float uDirection;
uniform float uSeed;
uniform vec2 uRed;
uniform vec2 uBlue;
uniform float uIntensity;
void main() {
  vec2 px = nxPixel();
  vec2 dir = vec2(cos(uDirection), sin(uDirection));
  vec2 perp = vec2(-dir.y, dir.x);
  float along = dot(nxLocal(), abs(perp));
  float slice = floor(along * uSlices);
  float h = nxHash12(vec2(slice, uSeed));
  float sliceOn = step(0.55, nxHash12(vec2(slice * 1.7, uSeed + 3.1)));
  float shift = (h - 0.5) * 2.0 * uOffset * sliceOn * uIntensity;
  vec2 p = px + dir * shift;
  vec4 g = nxSamplePx(p);
  vec4 r = nxSamplePx(p + uRed * uIntensity);
  vec4 b = nxSamplePx(p + uBlue * uIntensity);
  float a = max(g.a, max(r.a, b.a));
  finalColor = vec4(r.r, g.g, b.b, a);
}`,

  filmGrain: `${H}
${NOISE_GLSL}
uniform float uAmount;
uniform float uSize;
uniform float uColored;
uniform float uSeed;
void main() {
  vec4 src = nxSample(vTextureCoord);
  vec2 p = floor(nxPixel() / uSize);
  float n = nxHash12(p + uSeed * 91.7) - 0.5;
  vec3 g = uColored > 0.5 ? vec3(n, nxHash12(p + uSeed * 37.1 + 11.0) - 0.5, nxHash12(p + uSeed * 13.3 + 29.0) - 0.5) : vec3(n);
  vec3 c = src.rgb + g * uAmount * src.a * 1.6;
  finalColor = vec4(clamp(c, 0.0, src.a), src.a);
}`,

  noise: `${H}
${NOISE_GLSL}
uniform float uAmount;
uniform float uSeed;
void main() {
  vec4 src = nxSample(vTextureCoord);
  float n = nxHash12(nxPixel() + uSeed * 57.3);
  vec3 c = mix(src.rgb, vec3(n) * src.a, uAmount);
  finalColor = vec4(c, src.a);
}`,

  chromaKey: `${H}
uniform vec3 uKey;
uniform float uSimilarity;
uniform float uSmoothness;
uniform float uSpill;
vec2 toCbCr(vec3 c) {
  return vec2(-0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b, 0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b);
}
void main() {
  vec4 src = nxSample(vTextureCoord);
  if (src.a <= 0.0) { finalColor = src; return; }
  vec3 c = src.rgb / src.a;
  float d = distance(toCbCr(c), toCbCr(uKey));
  float alpha = smoothstep(uSimilarity * 0.5, uSimilarity * 0.5 + uSmoothness * 0.5 + 1e-4, d);
  // spill suppression: pull the key channel toward the others
  float spillMask = pow(clamp(1.0 - smoothstep(0.0, uSpill + 1e-4, d), 0.0, 1.0), 1.5);
  vec3 desat = vec3(nxLuma(c));
  c = mix(c, desat, spillMask * uSpill * 4.0);
  float a = src.a * alpha;
  finalColor = vec4(c * a, a);
}`,

  lumaKey: `${H}
uniform float uThreshold;
uniform float uSoftness;
uniform float uInvert;
void main() {
  vec4 src = nxSample(vTextureCoord);
  if (src.a <= 0.0) { finalColor = src; return; }
  vec3 c = src.rgb / src.a;
  float l = nxLuma(c);
  float k = smoothstep(uThreshold, uThreshold + uSoftness + 1e-4, l);
  if (uInvert > 0.5) k = 1.0 - smoothstep(1.0 - uThreshold - uSoftness - 1e-4, 1.0 - uThreshold, l);
  float a = src.a * k;
  finalColor = vec4(c * a, a);
}`,

  linearWipe: `${H}
uniform float uCompletion;
uniform float uAngle;
uniform float uFeather;
void main() {
  vec4 src = nxSample(vTextureCoord);
  vec2 uv = nxLocal() - 0.5;
  vec2 dir = vec2(sin(uAngle), -cos(uAngle));
  float extent = 0.5 * (abs(dir.x) + abs(dir.y));
  float pos = dot(uv, dir) / max(extent, 1e-4) * 0.5 + 0.5;
  float edge = uCompletion * (1.0 + uFeather) - uFeather * 0.5;
  float k = smoothstep(edge - uFeather * 0.5, edge + uFeather * 0.5 + 1e-5, pos);
  finalColor = src * k;
}`,

  radialWipe: `${H}
uniform float uCompletion;
uniform float uStart;
uniform vec2 uCenter;
uniform float uFeather;
void main() {
  vec4 src = nxSample(vTextureCoord);
  vec2 d = nxPixel() - uCenter * uOutputFrame.zw;
  float a = atan(d.x, -d.y) - uStart;
  a = mod(a, 6.2831853) / 6.2831853;
  float k = smoothstep(uCompletion - uFeather, uCompletion + uFeather + 1e-5, a);
  finalColor = src * k;
}`,

  dissolve: `${H}
${NOISE_GLSL}
uniform float uCompletion;
uniform float uScale;
uniform vec3 uEdgeColor;
uniform float uEdgeWidth;
void main() {
  vec4 src = nxSample(vTextureCoord);
  float n = nxFbm(vec3(nxPixel() / max(uScale, 1.0), 0.0), 4) * 0.5 + 0.5;
  float t = uCompletion * (1.0 + uEdgeWidth);
  float keep = smoothstep(t - 0.01, t + 0.01, n);
  float edge = (1.0 - smoothstep(t, t + uEdgeWidth, n)) * keep * step(0.0001, uCompletion);
  vec3 rgb = mix(src.rgb, uEdgeColor * src.a, edge);
  finalColor = vec4(rgb, src.a) * keep;
}`,

  halftone: `${H}
uniform float uScale;
uniform float uAngle;
uniform float uGray;
void main() {
  vec4 src = nxSample(vTextureCoord);
  vec2 px = nxPixel();
  float s = sin(uAngle), c = cos(uAngle);
  float cell = 8.0 * uScale;
  vec2 r = vec2(c * px.x - s * px.y, s * px.x + c * px.y) / cell;
  vec2 f = fract(r) - 0.5;
  vec3 col = src.a > 0.0 ? src.rgb / src.a : vec3(0.0);
  float l = nxLuma(col);
  float radius = sqrt(1.0 - l) * 0.7;
  float dotv = 1.0 - smoothstep(radius - 0.08, radius + 0.08, length(f));
  vec3 ink = uGray > 0.5 ? vec3(0.0) : col * 0.35;
  vec3 paper = uGray > 0.5 ? vec3(1.0) : col;
  vec3 o = mix(paper, ink, dotv);
  finalColor = vec4(o * src.a, src.a);
}`,

  posterize: `${H}
uniform float uLevels;
void main() {
  vec4 src = nxSample(vTextureCoord);
  if (src.a <= 0.0) { finalColor = src; return; }
  vec3 c = src.rgb / src.a;
  float n = max(uLevels - 1.0, 1.0);
  c = floor(c * n + 0.5) / n;
  finalColor = vec4(c * src.a, src.a);
}`,

  kaleidoscope: `${H}
uniform float uSegments;
uniform float uRotation;
uniform vec2 uCenter;
void main() {
  vec2 c = uCenter * uOutputFrame.zw;
  vec2 d = nxPixel() - c;
  float r = length(d);
  float a = atan(d.y, d.x) - uRotation;
  float seg = 6.2831853 / max(uSegments, 1.0);
  a = mod(a, seg);
  a = abs(a - seg * 0.5);
  vec2 p = c + r * vec2(cos(a + uRotation), sin(a + uRotation));
  finalColor = nxSamplePx(p);
}`,

  /** Composite pass: opacity, blend mode against the backdrop, and adjustment mix. */
  composite: `${H}
${BLEND_GLSL}
uniform sampler2D uBackTexture;
uniform sampler2D uOriginal;
uniform sampler2D uMaskTex;
uniform float uOpacity;
uniform int uMode;
uniform float uUseBack;
uniform float uMixOriginal;
uniform float uUseMask;
void main() {
  vec4 s = nxSample(vTextureCoord);
  if (uMixOriginal > 0.5) {
    vec4 o = texture(uOriginal, clamp(vTextureCoord, uInputClamp.xy, uInputClamp.zw));
    float m = uOpacity;
    if (uUseMask > 0.5) {
      vec2 sp = (uOutputFrame.xy + nxPixel()) / uOutputTexture.xy;
      m *= texture(uMaskTex, sp).a;
    }
    finalColor = mix(o, s, m);
    return;
  }
  s *= uOpacity;
  if (uUseBack < 0.5) { finalColor = s; return; }
  vec4 b = texture(uBackTexture, vTextureCoord);
  vec3 Cs = s.a > 0.0 ? s.rgb / s.a : vec3(0.0);
  vec3 Cb = b.a > 0.0 ? b.rgb / b.a : vec3(0.0);
  vec3 B = clamp(nxBlend(uMode, Cb, Cs), 0.0, 1.0);
  // W3C compositing, expressed for a subsequent "normal" (src-over) composite
  // Result after the following src-over composite equals W3C separable/non-separable blending:
  // co = cs(1-ab) + cb(1-as) + as*ab*B(Cb,Cs); the cb(1-as) term is added by src-over itself.
  finalColor = vec4(s.rgb * (1.0 - b.a) + s.a * b.a * B, s.a);
}`,

  lumaToAlpha: `${H}
uniform float uInvert;
uniform float uUseLuma;
void main() {
  vec4 c = nxSample(vTextureCoord);
  float a = uUseLuma > 0.5 ? nxLuma(c.rgb) : c.a;
  if (uInvert > 0.5) a = 1.0 - a;
  finalColor = vec4(a);
}`,
};
