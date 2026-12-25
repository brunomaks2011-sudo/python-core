/**
 * Helpers to build Pixi v8 GLSL filters with typed uniforms, plus GLSL validation that
 * reports compile errors with user-code line numbers (for custom shaders and AI output).
 */
import { defaultFilterVert, Filter, GlProgram, type Matrix, type TextureSource } from 'pixi.js';
import { parseColor } from '@nexus/core';

export type UniformType = 'f32' | 'i32' | 'vec2<f32>' | 'vec3<f32>' | 'vec4<f32>';
export type UniformValue = number | number[];
export interface UniformDef {
  type: UniformType;
  value: UniformValue;
}
export type UniformSpec = Record<string, UniformDef>;

export interface ShaderFilterOptions {
  padding?: number;
  textures?: Record<string, TextureSource>;
  blendRequired?: boolean;
  name?: string;
}

const programCache = new Map<string, GlProgram>();

/**
 * Pixi compiles a program as GLSL ES 3.00 only when the fragment source contains
 * `#version 300 es`; otherwise it injects WebGL1 macros (`#define in varying`...), which
 * breaks ES 3.00 code such as Shadertoy's `mainImage(out vec4, in vec2)`. Always opt in, so
 * the program compiles exactly like validateFragment() checks it.
 */
export function glProgram(fragment: string, name = 'nexus-filter'): GlProgram {
  let p = programCache.get(fragment);
  if (!p) {
    const source = fragment.includes('#version 300 es') ? fragment : `#version 300 es\n${fragment}`;
    p = GlProgram.from({ vertex: defaultFilterVert, fragment: source, name });
    programCache.set(fragment, p);
    if (programCache.size > 400) programCache.delete(programCache.keys().next().value!);
  }
  return p;
}

/** Uniforms of the standard header that StackFilter sets. */
const PLACE_UNIFORMS: UniformSpec = {
  uNxBasis: { type: 'vec4<f32>', value: [1, 0, 0, 1] },
  uNxOrigin: { type: 'vec2<f32>', value: [0, 0] },
  uNxSize: { type: 'vec2<f32>', value: [0, 0] },
  uNxRoom: { type: 'f32', value: 0 },
  uNxMirror: { type: 'f32', value: 0 },
};

/** Where a layer is in the texture that is filtered. */
export interface FilterPlace {
  /** Texture coordinates → 0..1 across the layer. */
  toLayer: Matrix;
  /** Size of the layer in pixels. */
  size: [number, number];
  /** Pixels around the layer that the effects so far may draw on. */
  room: number;
  /** The picture goes on beyond its edge as in a mirror. */
  mirror: boolean;
}

/** A Filter whose uniforms live in the `nx` resource group. */
export class ShaderFilter extends Filter {
  readonly spec: UniformSpec;

  constructor(fragment: string, uniformSpec: UniformSpec, opts: ShaderFilterOptions = {}) {
    const spec: UniformSpec = fragment.includes('uNxBasis') ? { ...uniformSpec, ...PLACE_UNIFORMS } : uniformSpec;
    const uniforms: Record<string, { type: UniformType; value: number | Float32Array }> = {};
    for (const [k, d] of Object.entries(spec)) uniforms[k] = { type: d.type, value: Array.isArray(d.value) ? new Float32Array(d.value) : d.value };
    super({
      glProgram: glProgram(fragment, opts.name),
      // An empty uniform group must not be created: Pixi derives its cache id from the
      // uniform names, and the empty string collides with ids of other resources, which
      // makes it upload the wrong group and throw mid-render.
      resources: { ...(Object.keys(uniforms).length ? { nx: uniforms } : {}), ...(opts.textures ?? {}) },
      padding: opts.padding ?? 0,
      resolution: 'inherit',
      blendRequired: opts.blendRequired ?? false,
    });
    this.spec = spec;
  }

  get u(): Record<string, number | Float32Array> {
    return (this.resources.nx as { uniforms: Record<string, number | Float32Array> }).uniforms;
  }

  set(name: string, value: UniformValue | string | boolean): void {
    const def = this.spec[name];
    if (!def) return;
    const u = this.u;
    if (def.type === 'f32' || def.type === 'i32') {
      u[name] = typeof value === 'boolean' ? (value ? 1 : 0) : Number(Array.isArray(value) ? value[0] : value) || 0;
      return;
    }
    const n = def.type === 'vec2<f32>' ? 2 : def.type === 'vec3<f32>' ? 3 : 4;
    const arr = u[name] as Float32Array;
    let src: number[];
    if (typeof value === 'string') {
      const c = parseColor(value);
      src = n === 3 ? [c[0], c[1], c[2]] : [c[0], c[1], c[2], c[3]];
    } else src = Array.isArray(value) ? value : [Number(value)];
    for (let i = 0; i < n; i++) arr[i] = Number(src[i] ?? 0);
  }

  place({ toLayer: m, size, room, mirror }: FilterPlace): void {
    if (!this.spec.uNxBasis) return;
    this.set('uNxBasis', [m.a, m.c, m.b, m.d]);
    this.set('uNxOrigin', [m.tx, m.ty]);
    this.set('uNxSize', size);
    this.set('uNxRoom', room);
    this.set('uNxMirror', mirror);
  }

  setTexture(name: string, source: TextureSource): void {
    (this.resources as Record<string, unknown>)[name] = source;
  }
}

/* ------------------------------------------------------------------ validation */

let validator: WebGL2RenderingContext | null | undefined;
const VALIDATE_VERT = `#version 300 es
in vec2 aPosition;
out vec2 vTextureCoord;
void main() { vTextureCoord = aPosition; gl_Position = vec4(aPosition, 0.0, 1.0); }`;

export interface GlslDiagnostic {
  line: number;
  message: string;
}

/**
 * Compile a fragment shader in a scratch WebGL2 context. `lineOffset` is the number of
 * lines that precede user code so reported lines match the editor.
 */
export function validateFragment(source: string, lineOffset = 0): GlslDiagnostic[] {
  if (validator === undefined || validator?.isContextLost()) {
    try {
      const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
      validator = (canvas.getContext('webgl2') as WebGL2RenderingContext | null) ?? null;
    } catch {
      validator = null;
    }
  }
  const gl = validator;
  if (!gl) return [];
  const full = `#version 300 es\n${source}`;
  const fs = gl.createShader(gl.FRAGMENT_SHADER)!;
  gl.shaderSource(fs, full);
  gl.compileShader(fs);
  const out: GlslDiagnostic[] = [];
  const compiled = gl.getShaderParameter(fs, gl.COMPILE_STATUS);
  // the graphics driver has just stopped, which says nothing about the shader
  if (gl.isContextLost()) return [];
  if (!compiled) {
    const log = gl.getShaderInfoLog(fs) ?? 'Unknown GLSL error';
    for (const raw of log.split('\n')) {
      const m = raw.match(/ERROR:\s*\d+:(\d+):\s*(.*)/);
      if (m) out.push({ line: Math.max(1, Number(m[1]) - 1 - lineOffset), message: m[2].trim() });
      else if (raw.trim()) out.push({ line: 0, message: raw.trim() });
    }
    gl.deleteShader(fs);
    return out.length ? out : [{ line: 0, message: log }];
  }
  const vs = gl.createShader(gl.VERTEX_SHADER)!;
  gl.shaderSource(vs, VALIDATE_VERT);
  gl.compileShader(vs);
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) out.push({ line: 0, message: gl.getProgramInfoLog(prog) ?? 'Link error' });
  gl.deleteProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return out;
}

/** Rewrite `uniform bool x;` into a float uniform + macro (Pixi uploads floats reliably). */
export function rewriteBoolUniforms(code: string): string {
  return code.replace(/uniform\s+bool\s+(\w+)\s*;/g, (_m, name: string) => `uniform float ${name}_nxb;\n#define ${name} (${name}_nxb > 0.5)`);
}

export function countLines(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) n++;
  return n;
}
