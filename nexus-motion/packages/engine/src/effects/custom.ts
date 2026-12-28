/**
 * User/AI authored GLSL: effect shaders (`vec4 effect(vec2 uv)`), Shadertoy-style
 * `mainImage`, or raw fragment shaders. Uniforms annotated with `@param` become
 * animatable properties; the code is validated before it reaches the renderer so a
 * typo never breaks the composition.
 */
import { Texture } from 'pixi.js';
import { detectShaderStyle, parseShaderParams, type PropValue, type ShaderParam, type ShaderPurpose } from '@nexus/core';
import { countLines, rewriteBoolUniforms, ShaderFilter, validateFragment, type GlslDiagnostic, type UniformSpec } from '../gl/filters';
import { FILTER_HEADER, NOISE_GLSL, PICTURE_GLSL } from '../gl/glsl';
import type { EffectFrame, EffectImpl, EffectInstance } from './builtin';

const BUILTIN_UNIFORMS = /* glsl */ `uniform float uTime;
uniform vec2 uResolution;
uniform float uProgress;
uniform float uPixelScale;
uniform float iTime;
uniform vec3 iResolution;
uniform int iFrame;
uniform float iFrameRate;
uniform vec4 iMouse;
`;

const RESERVED_DECL = /^[ \t]*uniform\s+(?:(?:lowp|mediump|highp)\s+)?\w+\s+(uTexture|uTime|uResolution|uProgress|uPixelScale|uInputSize|uOutputFrame|uOutputTexture|uInputClamp|uInputPixel|iTime|iTimeDelta|iResolution|iFrame|iFrameRate|iMouse|iDate)\s*;[^\n]*$/gm;
const SAMPLER_DECL = /^[ \t]*uniform\s+(?:(?:lowp|mediump|highp)\s+)?sampler2D\s+\w+\s*;[^\n]*$/gm;
const IO_DECL = /^[ \t]*(in\s+vec2\s+vTextureCoord|out\s+vec4\s+finalColor|precision\s+\w+\s+float)\s*;[^\n]*$/gm;

export interface CompiledShader {
  fragment: string;
  params: ShaderParam[];
  /** Uniforms that are pictures. */
  pictures: string[];
  diagnostics: GlslDiagnostic[];
  spec: UniformSpec;
}

/** Goes with every picture: its own size, whatever the size of the texture. */
const sizeOf = (uniform: string) => `${uniform}_nxSize`;

/**
 * What Shadertoy code finds there. Its pictures have their first line at the bottom, repeat,
 * and are read through their number, so that code can hand them to its functions as well. In
 * an effect channel 0 is the layer. Shaders that fill a layer read and give colors that are
 * not multiplied with their alpha.
 */
function shadertoyPrelude(pictures: ShaderParam[], purpose: ShaderPurpose): string {
  const channel = (n: number) => `iChannel${n}`;
  const others = pictures.map((p) => p.uniform).filter((u) => !/^iChannel[0-3]$/.test(u));
  const number = (uniform: string) => (others.includes(uniform) ? 4 + others.indexOf(uniform) : Number(uniform.slice(-1)));
  const each = (line: (uniform: string, n: number) => string) => pictures.map((p) => line(p.uniform, number(p.uniform))).join('\n');
  const four = (item: (n: number) => string) => [0, 1, 2, 3].map(item).join(', ');
  return /* glsl */ `
${each((u) => `uniform sampler2D ${u};\nuniform vec2 ${sizeOf(u)};`)}
vec4 nxRead(int n, vec2 uv, vec2 dx, vec2 dy) {
  uv.y = 1.0 - uv.y;
  ${purpose === 'effect' ? 'if (n == 0) return nxSampleLocal(uv);' : ''}
  vec4 c = vec4(0.0);
  ${each((u, n) => `if (n == ${n}) c = nxTileGrad(${u}, uv, dx, dy);`)}
  ${purpose === 'effect' ? 'return c;' : 'return vec4(nxUnpremul(c), c.a);'}
}
vec2 nxSizeOf(int n) {
  ${each((u, n) => `if (n == ${n}) return ${sizeOf(u)};`)}
  return iResolution.xy;
}
vec4 nxTexture(int n, vec2 uv) { return nxRead(n, uv, dFdx(uv), dFdy(uv)); }
vec4 nxTexture(int n, vec2 uv, float bias) { return nxRead(n, uv, dFdx(uv) * exp2(bias), dFdy(uv) * exp2(bias)); }
vec4 nxTextureLod(int n, vec2 uv, float lod) {
  vec2 d = exp2(lod) / nxSizeOf(n);
  return nxRead(n, uv, vec2(d.x, 0.0), vec2(0.0, d.y));
}
vec4 nxTexelFetch(int n, ivec2 p, int lod) { return nxTextureLod(n, (vec2(p) + 0.5) / nxSizeOf(n), 0.0); }
ivec2 nxTextureSize(int n, int lod) { return ivec2(nxSizeOf(n)); }
#define iChannelResolution (vec3[4](${four((n) => `vec3(nxSizeOf(${n}), 1.0)`)}))
#define iChannelTime (float[4](${four(() => 'iTime')}))
#define iTimeDelta (1.0 / iFrameRate)
#define iDate vec4(2025.0, 0.0, 1.0, iTime)
${[0, 1, 2, 3].map((n) => `#define ${channel(n)} ${n}`).join('\n')}
${others.map((u) => `#define ${u} ${number(u)}`).join('\n')}
#define sampler2D int
#define texture nxTexture
#define texture2D nxTexture
#define textureLod nxTextureLod
#define texture2DLodEXT nxTextureLod
#define textureGrad nxRead
#define texelFetch nxTexelFetch
#define textureSize nxTextureSize
`;
}

const cache = new Map<string, CompiledShader>();

export function compileUserShader(code: string, purpose: ShaderPurpose): CompiledShader {
  const key = `${purpose}\u0000${code}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const style = detectShaderStyle(code);
  const params = parseShaderParams(code, purpose);
  const pictures = params.filter((p) => p.glslType === 'sampler2D');
  let fragment: string;
  let lineOffset = 0;
  if (style === 'raw') {
    fragment = /precision\s+\w+\s+float/.test(code) ? rewriteBoolUniforms(code) : `precision highp float;\n${rewriteBoolUniforms(code)}`;
    lineOffset = fragment.length - rewriteBoolUniforms(code).length > 0 ? 1 : 0;
  } else {
    const own = code.replace(RESERVED_DECL, '').replace(IO_DECL, '');
    const user = rewriteBoolUniforms(style === 'shadertoy' ? own.replace(SAMPLER_DECL, '') : own);
    const prelude = `${FILTER_HEADER}${NOISE_GLSL}${PICTURE_GLSL}${BUILTIN_UNIFORMS}
vec4 sampleTexture(vec2 uv) { return nxSampleLocal(uv); }
// a distance in pixels of the layer as a step in uv
vec2 nxPx(vec2 d) { return d / uResolution; }
// where to read a picture so that it fills the layer without being stretched
vec2 nxCover(sampler2D s, vec2 uv) {
  vec2 k = uResolution / vec2(textureSize(s, 0));
  return (uv - 0.5) * k / max(k.x, k.y) + 0.5;
}
${style === 'shadertoy' ? shadertoyPrelude(pictures, purpose) : ''}`;
    const run = style === 'effect' ? 'vec4 c = effect(nxLocal());' : 'vec4 c = vec4(0.0); mainImage(c, vec2(nxLocal().x, 1.0 - nxLocal().y) * iResolution.xy);';
    const main =
      purpose === 'effect'
        ? // what a shader makes up by itself ends with the layer, also when the layer is turned
          `\nvoid main() { ${run} finalColor = c * nxWithin(uNxRoom + 0.5); }\n`
        : style === 'effect'
          ? `\nvoid main() { ${run} finalColor = c; }\n`
          : `\nvoid main() { ${run} c.a = clamp(c.a, 0.0, 1.0); finalColor = vec4(c.rgb * c.a, c.a); }\n`;
    fragment = `${prelude}\n${user}${main}`;
    lineOffset = countLines(prelude) + 1;
  }
  const diagnostics = validateFragment(fragment, lineOffset);
  const spec: UniformSpec = {
    uTime: { type: 'f32', value: 0 },
    uResolution: { type: 'vec2<f32>', value: [1, 1] },
    uProgress: { type: 'f32', value: 0 },
    uPixelScale: { type: 'f32', value: 1 },
    iTime: { type: 'f32', value: 0 },
    iResolution: { type: 'vec3<f32>', value: [1, 1, 1] },
    iFrame: { type: 'i32', value: 0 },
    iFrameRate: { type: 'f32', value: 30 },
    iMouse: { type: 'vec4<f32>', value: [0, 0, 0, 0] },
  };
  for (const p of params) {
    if (p.glslType === 'sampler2D') spec[sizeOf(p.uniform)] = { type: 'vec2<f32>', value: [1, 1] };
    else if (p.glslType === 'float') spec[p.uniform] = { type: 'f32', value: Number(p.default) || 0 };
    else if (p.glslType === 'int') spec[p.uniform] = { type: 'i32', value: Number(p.default) || 0 };
    else if (p.glslType === 'bool') spec[`${p.uniform}_nxb`] = { type: 'f32', value: p.default ? 1 : 0 };
    else if (p.glslType === 'vec2') spec[p.uniform] = { type: 'vec2<f32>', value: [0, 0] };
    else if (p.glslType === 'vec3') spec[p.uniform] = { type: 'vec3<f32>', value: [0, 0, 0] };
    else spec[p.uniform] = { type: 'vec4<f32>', value: [0, 0, 0, 1] };
  }
  const result: CompiledShader = { fragment, params, pictures: pictures.map((p) => p.uniform), diagnostics, spec };
  cache.set(key, result);
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return result;
}

const PASSTHROUGH = `${FILTER_HEADER}
void main() { finalColor = nxSample(vTextureCoord); }`;

const ERROR_PATTERN = `${FILTER_HEADER}
void main() {
  vec2 p = floor(nxPixel() / 16.0);
  float c = mod(p.x + p.y, 2.0);
  finalColor = vec4(mix(vec3(0.35, 0.0, 0.25), vec3(0.9, 0.1, 0.5), c), 1.0);
}`;

export interface UserShaderInstance extends EffectInstance {
  diagnostics: GlslDiagnostic[];
  params: ShaderParam[];
}

/** The filter of a shader. What is there instead of one with errors is given as `otherwise`. */
function shaderFilter({ fragment, spec, pictures, diagnostics }: CompiledShader, otherwise: string, name: string): ShaderFilter {
  if (diagnostics.length) return new ShaderFilter(otherwise, {}, { name });
  return new ShaderFilter(fragment, spec, { name, textures: Object.fromEntries(pictures.map((u) => [u, Texture.EMPTY.source])) });
}

/** Apply evaluated params + frame uniforms to a compiled user shader filter. */
function bindUniforms(filter: ShaderFilter, compiled: CompiledShader, p: Record<string, PropValue>, f: EffectFrame, localTime: number, progress: number) {
  filter.set('uTime', localTime);
  filter.set('iTime', localTime);
  filter.set('uProgress', progress);
  filter.set('uPixelScale', f.pixelScale);
  filter.set('uResolution', [f.width, f.height]);
  filter.set('iResolution', [f.width, f.height, 1]);
  filter.set('iFrame', Math.floor(localTime * f.fps));
  filter.set('iFrameRate', f.fps);
  for (const prm of compiled.params) {
    const v = p[prm.key] ?? prm.default;
    if (prm.glslType === 'sampler2D') {
      const picture = f.picture(String(v ?? ''));
      filter.setTexture(prm.uniform, picture?.source ?? Texture.EMPTY.source);
      filter.set(sizeOf(prm.uniform), picture?.size ?? [1, 1]);
    } else if (prm.glslType === 'bool') filter.set(`${prm.uniform}_nxb`, v === true || v === 1);
    else if (prm.options) filter.set(prm.uniform, Math.max(0, prm.options.findIndex((o) => o.value === v)));
    else if (typeof v === 'string') filter.set(prm.uniform, v);
    else if (Array.isArray(v)) filter.set(prm.uniform, v as number[]);
    else filter.set(prm.uniform, Number(v) || 0);
  }
}

export function createCustomEffect(code: string): UserShaderInstance {
  const compiled = compileUserShader(code, 'effect');
  const ok = compiled.diagnostics.length === 0;
  const filter = shaderFilter(compiled, PASSTHROUGH, 'nexus-custom-effect');
  return {
    filters: [filter],
    whole: true, // nobody knows where it looks
    diagnostics: compiled.diagnostics,
    params: compiled.params,
    error: ok ? null : compiled.diagnostics.map((d) => (d.line ? `line ${d.line}: ${d.message}` : d.message)).join('\n'),
    update(p, f) {
      if (ok) bindUniforms(filter, compiled, p, f, f.time, 0);
    },
  };
}

/** What a plugin says about one of its effects. */
export interface ShaderEffectSpec {
  /** Shaders that run one after the other, each on the picture of the one before. */
  passes: string[];
  /** Room the effect needs around the layer in composition pixels: a number, or the parameter that gives it. */
  padding?: number | string;
}

/** An effect made of shaders written like those of the custom shader effect. */
export function shaderEffect(spec: ShaderEffectSpec): EffectImpl {
  return {
    create() {
      const passes = spec.passes.map(createCustomEffect);
      return {
        filters: passes.flatMap((x) => x.filters),
        whole: true,
        error: passes.find((x) => x.error)?.error ?? null,
        update(p, f) {
          for (const x of passes) x.update(p, f);
          const px = typeof spec.padding === 'string' ? Number(p[spec.padding]) || 0 : (spec.padding ?? 0);
          passes[0].filters[0].padding = Math.ceil(Math.max(0, Math.min(2000, px * f.pixelScale)));
        },
      };
    },
  };
}

/** Generator filter for shader layers (fills the layer quad). */
export function createLayerShader(code: string): { filter: ShaderFilter; compiled: CompiledShader; ok: boolean; update(p: Record<string, PropValue>, f: EffectFrame, localTime: number, progress: number): void } {
  const compiled = compileUserShader(code, 'layer');
  const ok = compiled.diagnostics.length === 0;
  const filter = shaderFilter(compiled, ERROR_PATTERN, 'nexus-shader-layer');
  return {
    filter,
    compiled,
    ok,
    update(p, f, localTime, progress) {
      if (ok) bindUniforms(filter, compiled, p, f, localTime, progress);
    },
  };
}
