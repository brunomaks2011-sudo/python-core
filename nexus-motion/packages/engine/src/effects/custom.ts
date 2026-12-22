/**
 * User/AI authored GLSL: effect shaders (`vec4 effect(vec2 uv)`), Shadertoy-style
 * `mainImage`, or raw fragment shaders. Uniforms annotated with `@param` become
 * animatable properties; the code is validated before it reaches the renderer so a
 * typo never breaks the composition.
 */
import { detectShaderStyle, parseShaderParams, type PropValue, type ShaderParam } from '@nexus/core';
import { countLines, rewriteBoolUniforms, ShaderFilter, validateFragment, type GlslDiagnostic, type UniformSpec } from '../gl/filters';
import { FILTER_HEADER, NOISE_GLSL } from '../gl/glsl';
import type { EffectFrame, EffectImpl, EffectInstance } from './builtin';

const BUILTIN_UNIFORMS = /* glsl */ `uniform float uTime;
uniform vec2 uResolution;
uniform float uProgress;
uniform float uPixelScale;
uniform float iTime;
uniform vec3 iResolution;
uniform int iFrame;
uniform vec4 iMouse;
`;

const RESERVED_DECL = /^[ \t]*uniform\s+(?:(?:lowp|mediump|highp)\s+)?\w+\s+(uTexture|uTime|uResolution|uProgress|uPixelScale|uInputSize|uOutputFrame|uOutputTexture|uInputClamp|uInputPixel|iTime|iResolution|iFrame|iMouse)\s*;[^\n]*$/gm;
const IO_DECL = /^[ \t]*(in\s+vec2\s+vTextureCoord|out\s+vec4\s+finalColor|precision\s+\w+\s+float)\s*;[^\n]*$/gm;

export interface CompiledShader {
  fragment: string;
  params: ShaderParam[];
  diagnostics: GlslDiagnostic[];
  spec: UniformSpec;
}

const cache = new Map<string, CompiledShader>();

export function compileUserShader(code: string, purpose: 'effect' | 'layer'): CompiledShader {
  const key = `${purpose}\u0000${code}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const style = detectShaderStyle(code);
  const params = parseShaderParams(code);
  let fragment: string;
  let lineOffset = 0;
  if (style === 'raw') {
    fragment = /precision\s+\w+\s+float/.test(code) ? rewriteBoolUniforms(code) : `precision highp float;\n${rewriteBoolUniforms(code)}`;
    lineOffset = fragment.length - rewriteBoolUniforms(code).length > 0 ? 1 : 0;
  } else {
    const user = rewriteBoolUniforms(code.replace(RESERVED_DECL, '').replace(IO_DECL, ''));
    const prelude = `${FILTER_HEADER}${NOISE_GLSL}${BUILTIN_UNIFORMS}
vec4 sampleTexture(vec2 uv) { return nxSampleLocal(uv); }
// a distance in pixels of the layer as a step in uv
vec2 nxPx(vec2 d) { return d / uResolution; }
#define iChannel0 uTexture
`;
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
    iMouse: { type: 'vec4<f32>', value: [0, 0, 0, 0] },
  };
  for (const p of params) {
    if (p.glslType === 'float') spec[p.uniform] = { type: 'f32', value: Number(p.default) || 0 };
    else if (p.glslType === 'int') spec[p.uniform] = { type: 'i32', value: Number(p.default) || 0 };
    else if (p.glslType === 'bool') spec[`${p.uniform}_nxb`] = { type: 'f32', value: p.default ? 1 : 0 };
    else if (p.glslType === 'vec2') spec[p.uniform] = { type: 'vec2<f32>', value: [0, 0] };
    else if (p.glslType === 'vec3') spec[p.uniform] = { type: 'vec3<f32>', value: [0, 0, 0] };
    else spec[p.uniform] = { type: 'vec4<f32>', value: [0, 0, 0, 1] };
  }
  const result: CompiledShader = { fragment, params, diagnostics, spec };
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

/** Apply evaluated params + frame uniforms to a compiled user shader filter. */
function bindUniforms(filter: ShaderFilter, compiled: CompiledShader, p: Record<string, PropValue>, f: EffectFrame, localTime: number, progress: number) {
  filter.set('uTime', localTime);
  filter.set('iTime', localTime);
  filter.set('uProgress', progress);
  filter.set('uPixelScale', f.pixelScale);
  filter.set('uResolution', [f.width, f.height]);
  filter.set('iResolution', [f.width, f.height, 1]);
  filter.set('iFrame', Math.floor(localTime * f.fps));
  for (const prm of compiled.params) {
    const v = p[prm.key] ?? prm.default;
    if (prm.glslType === 'bool') filter.set(`${prm.uniform}_nxb`, v === true || v === 1);
    else if (prm.options) filter.set(prm.uniform, Math.max(0, prm.options.findIndex((o) => o.value === v)));
    else if (typeof v === 'string') filter.set(prm.uniform, v);
    else if (Array.isArray(v)) filter.set(prm.uniform, v as number[]);
    else filter.set(prm.uniform, Number(v) || 0);
  }
}

export function createCustomEffect(code: string): UserShaderInstance {
  const compiled = compileUserShader(code, 'effect');
  const ok = compiled.diagnostics.length === 0;
  const filter = new ShaderFilter(ok ? compiled.fragment : PASSTHROUGH, ok ? compiled.spec : {}, { name: 'nexus-custom-effect', padding: 0 });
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
  const filter = new ShaderFilter(ok ? compiled.fragment : ERROR_PATTERN, ok ? compiled.spec : {}, { name: 'nexus-shader-layer' });
  return {
    filter,
    compiled,
    ok,
    update(p, f, localTime, progress) {
      if (ok) bindUniforms(filter, compiled, p, f, localTime, progress);
    },
  };
}
