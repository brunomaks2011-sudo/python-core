import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createCustomEffect, shaderEffect, type ShaderEffectSpec } from '../src/effects/custom';
import type { EffectFrame } from '../src/effects/builtin';
import type { ShaderFilter } from '../src/gl/filters';

// Pixi asks a canvas how precise the graphics card is; there is none here, which is an answer too
beforeAll(() => void vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) }));
afterAll(() => vi.unstubAllGlobals());

const frame = (o: Partial<EffectFrame> = {}): EffectFrame => ({ time: 1.5, fps: 24, pixelScale: 0.5, width: 640, height: 360, textureFor: () => null, ...o }) as EffectFrame;
const CODE = `
uniform int uMode; // @param options="Soft,Hard,Off" default=1
uniform bool uFlip; // @param default=true
uniform vec3 uTint; // @param type=color default=#ff0000
uniform float uAmount; // @param min=0 max=1 default=0.25
vec4 effect(vec2 uv) { return sampleTexture(uv); }`;

/** What the shader gets. */
const uniforms = (filter: unknown) => (filter as ShaderFilter).u;
const plain = (v: unknown) => (ArrayBuffer.isView(v) ? Array.from(v as Float32Array, (x) => Math.round(x * 1000) / 1000) : v);

describe('shaders written by people', () => {
  it('get their parameters the way they declare them', () => {
    const fx = createCustomEffect(CODE);
    expect(fx.error).toBeNull();
    fx.update({ uMode: 'Off', uFlip: false, uTint: '#00ff80', uAmount: 0.75 }, frame());
    const u = uniforms(fx.filters[0]);
    expect(u.uMode).toBe(2);
    expect(u.uFlip_nxb).toBe(0);
    expect(plain(u.uTint)).toEqual([0, 1, 0.502]);
    expect(u.uAmount).toBe(0.75);
  });

  it('get the defaults for what is not given, and the first option for one that is gone', () => {
    const fx = createCustomEffect(CODE);
    fx.update({}, frame());
    expect(uniforms(fx.filters[0])).toMatchObject({ uMode: 1, uFlip_nxb: 1, uAmount: 0.25 });
    fx.update({ uMode: 'Gone' }, frame());
    expect(uniforms(fx.filters[0]).uMode).toBe(0);
  });

  it('know the time, their size and the scale of the preview', () => {
    const fx = createCustomEffect(CODE);
    fx.update({}, frame({ time: 2, fps: 25, pixelScale: 0.25, width: 300, height: 200 }));
    const u = uniforms(fx.filters[0]);
    expect(u).toMatchObject({ uTime: 2, iTime: 2, iFrame: 50, uPixelScale: 0.25 });
    expect(plain(u.uResolution)).toEqual([300, 200]);
  });
});

describe('effects of plugins', () => {
  const make = (spec: ShaderEffectSpec) => shaderEffect(spec).create({}, frame());

  it('run their shaders one after the other', () => {
    const fx = make({ passes: [CODE, CODE.replace('uAmount;', 'uOther;')] });
    expect(fx.filters).toHaveLength(2);
    fx.update({ uAmount: 0.1, uOther: 0.9 }, frame());
    expect(uniforms(fx.filters[0]).uAmount).toBe(0.1);
    expect(uniforms(fx.filters[1]).uOther).toBe(0.9);
  });

  it('get the room they ask for, in pixels of the preview', () => {
    const room = (padding: number | string, params = {}) => {
      const fx = make({ passes: [CODE], padding });
      fx.update(params, frame());
      return (fx.filters[0] as unknown as { padding: number }).padding;
    };
    expect(room(40)).toBe(20);
    expect(room('uAmount', { uAmount: 90 })).toBe(45);
    expect(room('uAmount', { uAmount: -5 })).toBe(0);
    expect(room(1e9)).toBe(2000);
  });
});
