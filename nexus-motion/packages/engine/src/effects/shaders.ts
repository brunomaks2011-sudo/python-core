/** GLSL sources for built-in effects implemented as single-pass filters. */
import { BLEND_GLSL, COLOR_GLSL, FILTER_HEADER, NOISE_GLSL, PICTURE_GLSL } from '../gl/glsl';

const H = FILTER_HEADER;

/** Most steps in which the fluid effect follows a way back. */
export const FLUID_STEPS = 32;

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

  // Blurs along a line, a circle or a ray run twice: once in 24 big steps, then across what lies
  // between two of them. That makes 576 samples, so long blurs show no separate copies.
  lineBlur: `${H}
uniform vec2 uAlong;
uniform float uGauss;
uniform float uFine;
void main() {
  vec2 px = nxPixel();
  const int N = 24;
  vec4 acc = vec4(0.0);
  float total = 0.0;
  for (int i = 0; i < N; i++) {
    float t = (float(i) + 0.5) / float(N) - 0.5;
    // the line covers three standard deviations on each side
    float w = uGauss > 0.5 && uFine < 0.5 ? exp(-18.0 * t * t) : 1.0;
    acc += nxSamplePx(px + uAlong * (uFine > 0.5 ? t / float(N) : t)) * w;
    total += w;
  }
  finalColor = acc / total;
}`,

  radialBlur: `${H}
uniform float uFine;
uniform float uAngle;
uniform vec2 uCenter;
uniform float uRadius;
void main() {
  vec2 px = nxPixel();
  vec2 center = uCenter * nxSize();
  vec2 d = px - center;
  float dist = length(d);
  float k = uRadius > 0.0 ? clamp(1.0 - dist / uRadius, 0.0, 1.0) : 1.0;
  float a = uAngle * k;
  const int N = 24;
  vec4 acc = vec4(0.0);
  for (int i = 0; i < N; i++) {
    float t = ((float(i) + 0.5) / float(N) - 0.5) * (uFine > 0.5 ? a / float(N) : a);
    float cs = cos(t), sn = sin(t);
    vec2 p = center + vec2(d.x * cs - d.y * sn, d.x * sn + d.y * cs);
    acc += nxSamplePx(p);
  }
  finalColor = acc / float(N);
}`,

  zoomBlur: `${H}
uniform float uFine;
uniform float uStrength;
uniform vec2 uCenter;
uniform float uInner;
void main() {
  vec2 px = nxPixel();
  vec2 center = uCenter * nxSize();
  vec2 d = px - center;
  float dist = length(d);
  float s = dist <= uInner ? 0.0 : uStrength * (dist - uInner) / max(dist, 1e-4);
  const int N = 24;
  vec4 acc = vec4(0.0);
  for (int i = 0; i < N; i++) {
    float t = uFine > 0.5 ? (float(i) + 0.5) / float(N * N) : float(i) / float(N);
    acc += nxSamplePx(center + d * (1.0 - s * t));
  }
  finalColor = acc / float(N);
}`,

  // Fill the room around a layer with its outermost pixels, and cut it away again.
  extendEdges: `${H}
void main() { finalColor = nxSamplePx(clamp(nxPixel(), vec2(1.0), max(nxSize() - 1.0, 1.0))); }`,
  cutEdges: `${H}
void main() { finalColor = nxSample(vTextureCoord) * nxWithin(0.0); }`,

  // Out of focus on both sides of a line, one axis at a time.
  tiltShift: `${H}
${NOISE_GLSL}
uniform float uBlur;
uniform float uFalloff;
uniform vec2 uStart;
uniform vec2 uEnd;
uniform vec2 uAxis;
void main() {
  vec2 px = nxPixel();
  vec2 size = nxSize();
  vec2 along = (uEnd - uStart) * size;
  vec2 normal = length(along) > 1e-3 ? normalize(vec2(-along.y, along.x)) : vec2(0.0, 1.0);
  float radius = smoothstep(0.0, 1.0, abs(dot(px - uStart * size, normal)) / uFalloff) * uBlur;
  if (radius < 0.1) { finalColor = nxSample(vTextureCoord); return; }
  float jitter = nxHash12(floor(px) + uAxis * 19.0) - 0.5;
  const int N = 20;
  vec4 acc = vec4(0.0);
  float total = 0.0;
  for (int i = -N; i <= N; i++) {
    float t = (float(i) + jitter) / float(N);
    float w = exp(-3.0 * t * t);
    acc += nxSamplePx(px + uAxis * t * radius) * w;
    total += w;
  }
  finalColor = acc / total;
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
  vec2 size = nxSize();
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
  float light = clamp(rays * fade * uAlpha, 0.0, 1.0) * nxWithin(0.0);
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
  vec2 res = nxSize();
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
  flare *= uIntensity * nxWithin(0.0);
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

  gradientOverlay: `${H}
${NOISE_GLSL}
uniform vec4 uColor1;
uniform vec4 uColor2;
uniform vec4 uColor3;
uniform vec4 uColor4;
uniform vec4 uColor5;
uniform float uCount;
uniform float uRadial;
uniform float uAngle;
uniform float uOffset;
uniform float uScale;
uniform vec2 uCenter;
uniform float uMix;
vec4 stop(int i) {
  vec4 c = i <= 0 ? uColor1 : i == 1 ? uColor2 : i == 2 ? uColor3 : i == 3 ? uColor4 : uColor5;
  return vec4(c.rgb * c.a, c.a);
}
void main() {
  vec4 src = nxSample(vTextureCoord);
  if (src.a <= 0.0) { finalColor = src; return; }
  vec2 size = nxSize();
  vec2 p = (nxLocal() - uCenter) * size;
  vec2 dir = vec2(cos(uAngle), sin(uAngle));
  float t = uRadial > 0.5
    ? length(p) / (0.5 * max(size.x, size.y) * uScale)
    : dot(p, dir) / (dot(size, abs(dir)) * uScale) + 0.5;
  t = nxMirrored(vec2(clamp(t, 0.0, 1.0) - uOffset, 0.0)).x * (uCount - 1.0);
  int i = int(min(floor(t), uCount - 2.0));
  vec4 c = mix(stop(i), stop(i + 1), t - float(i)) * uMix;
  // less than one step of a color, so that slow gradients show no bands
  float grain = (nxHash12(floor(nxPixel())) - 0.5) / 255.0;
  finalColor = vec4(clamp(src.rgb * (1.0 - c.a) + (c.rgb + grain) * src.a, 0.0, src.a), src.a);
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
  uv.x *= nxSize().x / nxSize().y;
  float r = length(uv) / (0.5 * length(vec2(nxSize().x / nxSize().y, 1.0)));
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
  vec2 off = dir * uAmount / nxSize();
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

  // Every pixel is followed back to where the flow has brought it from. The flow is the curl of a noise,
  // which has neither sources nor drains: it stirs, and what it stirs does not get more or less. The
  // gradients of the noise turn, which lets swirls form and die where they are.
  fluid: `${H}
${NOISE_GLSL}
uniform float uAmount;
uniform float uSize;
uniform float uDetail;
uniform float uSmear;
uniform float uLoss;
uniform vec2 uDrift;
uniform float uEvolution;
uniform float uSeed;
uniform float uStep;

const mat2 TILT = mat2(0.8, 0.6, -0.6, 0.8);

vec2 pointer(vec2 cell) {
  float h = nxHash12(cell + uSeed * 7.13);
  float a = 6.2831853 * (h + uEvolution * (0.1 + 0.2 * fract(h * 91.7)) * (h > 0.5 ? 1.0 : -1.0));
  return vec2(cos(a), sin(a));
}

// how steep the noise is at a point
vec2 slope(vec2 p) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  vec2 ga = pointer(i), gb = pointer(i + vec2(1.0, 0.0)), gc = pointer(i + vec2(0.0, 1.0)), gd = pointer(i + 1.0);
  float a = dot(ga, f), b = dot(gb, f - vec2(1.0, 0.0)), c = dot(gc, f - vec2(0.0, 1.0)), d = dot(gd, f - 1.0);
  float k = a - b - c + d;
  return ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd) + du * (u.yx * k + vec2(b, c) - a);
}

vec2 flow(vec2 p) {
  vec2 v = vec2(0.0);
  mat2 axes = TILT;
  float scale = 1.0 / uSize, k = 1.0;
  for (int i = 0; i < 6; i++) {
    float part = clamp(uDetail - float(i), 0.0, 1.0);
    if (part <= 0.0) break;
    vec2 s = slope(axes * p * scale + float(i) * 19.7) * axes;
    v += k * part * vec2(s.y, -s.x);
    axes = TILT * axes;
    scale *= 2.0;
    k *= 0.6;
  }
  v *= 0.6;
  // the fastest places are slowed down, so that nothing goes farther than asked for
  return v / max(1.0, length(v)) * uAmount + uDrift;
}

void main() {
  vec2 start = nxPixel(), p = start, v = flow(p), last = v;
  vec4 sum = vec4(0.0);
  float total = 0.0, from = 1.0 - uSmear;
  for (int i = 0; i < ${FLUID_STEPS}; i++) {
    float a = float(i) * uStep;
    if (a >= 1.0) break;
    float h = min(uStep, 1.0 - a);
    // the flow in the middle of the step: looked up once, then told from how it changed before
    vec2 q = p - h * (i == 0 ? flow(p - 0.5 * h * v) : v + (v - last) * 0.5 * h / uStep);
    // what is smeared comes from a stretch of the way, not from its end alone
    for (int j = 0; j < 6; j++) {
      float x = max(float(j) / 6.0, (from - a) / h), y = float(j + 1) / 6.0;
      if (x >= y) continue;
      sum += nxSamplePx(mix(p, q, 0.5 * (x + y))) * (y - x) * h;
      total += (y - x) * h;
    }
    p = q;
    last = v;
    if (a + uStep < 1.0) v = flow(p);
  }
  vec4 color = total > 0.0 ? sum / total : nxSamplePx(p);
  float far = length(p - start) / max(uAmount + length(uDrift), 1.0);
  finalColor = color * smoothstep(0.0, 0.4, (1.0 - uLoss) * 1.4 - far);
}`,

  displacementMap: `${H}${PICTURE_GLSL}
uniform sampler2D uMap;
uniform vec2 uScale;
uniform vec2 uOffset;
uniform float uHasMap;
void main() {
  vec2 local = nxLocal();
  if (uHasMap < 0.5) { finalColor = nxSample(vTextureCoord); return; }
  vec4 m = nxTile(uMap, local + uOffset);
  // no color, no way: colors are multiplied with their alpha
  vec2 d = (m.rg - 0.5 * m.a) * 2.0 * uScale;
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
  vec2 c = uCenter * nxSize();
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
  vec2 c = uCenter * nxSize();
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
  vec2 c = uCenter * nxSize();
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
  float aspect = nxSize().x / nxSize().y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float r2 = dot(p, p);
  p *= (1.0 + uAmount * r2 * 1.6) / uZoom;
  finalColor = nxSampleLocal(vec2(p.x / aspect, p.y) + 0.5) * nxWithin(uNxRoom);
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

  crt: `${H}
${NOISE_GLSL}
uniform float uCurvature;
uniform float uLineWidth;
uniform float uLineContrast;
uniform float uNoise;
uniform float uVignetting;
uniform float uTime;
uniform float uSeed;
uniform float uScale;
void main() {
  vec4 src = nxSample(vTextureCoord);
  vec2 size = nxSize() / uScale;
  vec2 d = nxLocal() - 0.5;
  vec3 c = src.rgb + (nxHash12(floor(nxPixel()) + uSeed * 997.0) - 0.5) * uNoise * src.a;
  if (uVignetting > 0.0) {
    float outer = 1.41421356 * (1.0 - uVignetting);
    c *= clamp((outer - length(vec2(d.x, d.y * size.y / size.x)) * 1.41421356) / 0.4243, 0.0, 1.0);
  }
  if (uLineWidth > 0.0) {
    // the lines bend with the glass of the tube
    float bend = uCurvature > 0.0 ? length(d * d) * 0.25 * uCurvature + 0.935 : 1.0;
    c *= 1.0 + cos(d.y * bend * size.y * 2.4 / uLineWidth - uTime) * 0.5 * uLineContrast;
    c *= 0.99 + ceil(mod((d.y + 0.5) * size.y, 4.0)) * 0.015;
  }
  finalColor = vec4(clamp(c, 0.0, src.a), src.a);
}`,

  oldFilm: `${H}
${NOISE_GLSL}
uniform float uSepia;
uniform float uNoise;
uniform float uScratch;
uniform float uDensity;
uniform float uVignetting;
uniform float uSeed;
uniform float uScale;
void main() {
  vec4 src = nxSample(vTextureCoord);
  if (src.a <= 0.0) { finalColor = src; return; }
  vec2 size = nxSize() / uScale;
  vec2 px = nxLocal() * size;
  vec3 c = src.rgb / src.a;
  float gray = dot(c, vec3(1.0 / 3.0));
  vec3 paper = vec3(0.4392, 0.2588, 0.0784);
  vec3 sepia = gray <= 0.5 ? 2.0 * paper * gray : 1.0 - 2.0 * (1.0 - gray) * (1.0 - paper);
  // halfway to brown the colors are gone already, as in a faded print
  c = mix(mix(c, vec3(gray), min(1.0, uSepia * 2.0)), sepia, uSepia);
  c += (nxHash12(floor(px) + uSeed * 997.0) - 0.5) * uNoise;
  // every frame has its own scratches and specks
  for (int i = 0; i < 10; i++) {
    vec2 r = nxHash22(vec2(float(i) * 7.3 + 1.0, uSeed * 613.0));
    vec2 q = nxHash22(vec2(float(i) * 3.1 + 5.0, uSeed * 409.0));
    if (r.x > uDensity) continue;
    float bend = sin(px.y * 0.012 + q.x * 6.28) * 2.0;
    float line = smoothstep(1.6, 0.4, abs(px.x - r.y * size.x - bend)) * smoothstep(0.0, 0.2, nxValueNoise(vec2(float(i) * 9.0, px.y * 0.01 + q.y * 50.0)) - 0.3);
    vec2 spot = px - nxHash22(vec2(uSeed * 211.0, float(i) * 5.7 + 2.0)) * size;
    float speck = smoothstep(1.0, 0.6, length(spot) / (2.0 + 5.0 * q.x) + nxValueNoise(spot * 0.4 + q * 40.0) * 0.6);
    c += (line * 0.6 + speck) * uScratch;
  }
  float outer = 1.41421356 * (1.0 - uVignetting);
  vec2 d = nxLocal() - 0.5;
  if (uVignetting > 0.0) c *= clamp((outer - length(vec2(d.x, d.y * size.y / size.x)) * 1.41421356) / 0.4243, 0.0, 1.0);
  finalColor = vec4(clamp(c, 0.0, 1.0) * src.a, src.a);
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
  float n = nxHash12(floor(nxPixel()) + uSeed * 57.3);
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
  vec2 d = nxPixel() - uCenter * nxSize();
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
  vec2 c = uCenter * nxSize();
  vec2 d = nxPixel() - c;
  float r = length(d);
  float a = atan(d.y, d.x) - uRotation;
  float seg = 6.2831853 / max(uSegments, 1.0);
  a = mod(a, seg);
  a = abs(a - seg * 0.5);
  vec2 p = c + r * vec2(cos(a + uRotation), sin(a + uRotation));
  // where a mirror shows more than there is of the picture, the picture goes on mirrored
  vec2 size = nxSize();
  finalColor = nxSamplePx(clamp(nxMirrored(p / size) * size, vec2(1.0), max(size - 1.0, 1.0))) * nxWithin(0.0);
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
      vec2 sp = (uOutputFrame.xy + vTextureCoord * uInputSize.xy) / uOutputTexture.xy;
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
