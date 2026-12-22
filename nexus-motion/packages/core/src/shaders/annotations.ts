/**
 * Custom GLSL shaders expose their uniforms as animatable properties through
 * `@param` annotations, e.g.
 *
 *   uniform float uAmount; // @param label="Amount" min=0 max=1 default=0.5
 *   uniform vec3  uTint;   // @param type=color default=#ff00aa
 *   uniform vec2  uCenter; // @param default=0.5,0.5
 *   uniform int   uMode;   // @param options="Soft,Hard" default=0
 *
 * This parser is shared by the inspector (to build UI), the engine (to bind
 * uniforms) and the AI effect generator (to validate output).
 */
import type { PropertyDescriptor } from '../registry/descriptors';

export interface ShaderParam extends PropertyDescriptor {
  uniform: string;
  glslType: 'float' | 'int' | 'bool' | 'vec2' | 'vec3' | 'vec4';
}

const RESERVED = new Set([
  'uTexture', 'uTime', 'uResolution', 'uInputSize', 'uOutputFrame', 'uInputClamp', 'uInputPixel', 'uOutputTexture',
  'uFrame', 'uProgress', 'uPixelScale', 'iTime', 'iResolution', 'iFrame', 'iMouse', 'uBackTexture',
]);

function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /(\w+)\s*=\s*("([^"]*)"|'([^']*)'|[^\s]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out[m[1]] = m[3] ?? m[4] ?? m[2];
  return out;
}

const humanize = (u: string) =>
  u.replace(/^u(?=[A-Z])/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

export function parseShaderParams(code: string): ShaderParam[] {
  const params: ShaderParam[] = [];
  const seen = new Set<string>();
  const re = /uniform\s+(?:(?:lowp|mediump|highp)\s+)?(float|int|bool|vec2|vec3|vec4)\s+(\w+)\s*;[^\n]*?@param([^\n]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    const glslType = m[1] as ShaderParam['glslType'];
    const uniform = m[2];
    if (RESERVED.has(uniform) || seen.has(uniform)) continue;
    seen.add(uniform);
    const a = parseAttrs(m[3]);
    const label = a.label ?? humanize(uniform);
    const num = (v: string | undefined, d: number) => (v !== undefined && !Number.isNaN(parseFloat(v)) ? parseFloat(v) : d);
    const base = { key: uniform, uniform, glslType, label, group: a.group } as const;
    const nums = (v: string | undefined, n: number, d: number[]) => {
      if (!v) return d;
      const parts = v.split(',').map((x) => parseFloat(x));
      return Array.from({ length: n }, (_, k) => (Number.isNaN(parts[k]) || parts[k] === undefined ? d[k] : parts[k]));
    };
    const choices = glslType === 'int' ? (a.options ?? '').split(',').map((x) => x.trim()).filter(Boolean) : [];
    if (choices.length) {
      // the shader gets the position in the list
      const options = choices.map((x) => ({ value: x, label: x }));
      params.push({ ...base, type: 'enum', default: choices[num(a.default, choices.indexOf(a.default ?? ''))] ?? choices[0], options });
    } else if (glslType === 'float' || glslType === 'int') {
      const isAngle = a.type === 'angle' || a.unit === 'deg';
      params.push({
        ...base,
        type: isAngle ? 'angle' : 'number',
        default: num(a.default, 0),
        min: a.min !== undefined ? num(a.min, 0) : undefined,
        max: a.max !== undefined ? num(a.max, 1) : undefined,
        step: glslType === 'int' ? 1 : a.step !== undefined ? num(a.step, 0.01) : undefined,
        unit: a.unit,
      });
    } else if (glslType === 'bool') {
      params.push({ ...base, type: 'boolean', default: a.default === 'true' || a.default === '1' });
    } else if (glslType === 'vec2') {
      params.push({ ...base, type: 'vec2', default: nums(a.default, 2, [0, 0]) as [number, number] });
    } else if (glslType === 'vec3' || glslType === 'vec4') {
      if (a.type === 'color' || (a.default && a.default.startsWith('#'))) {
        params.push({ ...base, type: 'color', default: a.default && a.default.startsWith('#') ? a.default : '#ffffff' });
      } else if (glslType === 'vec3') {
        params.push({ ...base, type: 'vec3', default: nums(a.default, 3, [0, 0, 0]) as [number, number, number] });
      } else {
        params.push({ ...base, type: 'color', default: '#ffffff' });
      }
    }
  }
  return params;
}

export type ShaderStyle = 'effect' | 'shadertoy' | 'raw';

/** Detect which authoring convention a shader uses. */
export function detectShaderStyle(code: string): ShaderStyle {
  if (/void\s+mainImage\s*\(/.test(code)) return 'shadertoy';
  if (/vec4\s+effect\s*\(/.test(code)) return 'effect';
  return 'raw';
}
