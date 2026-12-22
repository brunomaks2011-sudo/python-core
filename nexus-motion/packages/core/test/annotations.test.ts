import { describe, expect, it } from 'vitest';
import { detectShaderStyle, parseShaderParams } from '../src';

describe('@param annotations', () => {
  it('describe every kind of uniform', () => {
    const params = parseShaderParams(`
      uniform float uAmount; // @param label="Amount" min=0 max=1 default=0.5 step=0.05 group="Look"
      uniform float uTurn;   // @param type=angle default=45
      uniform highp int uSteps; // @param min=1 max=9 default=3 unit=px
      uniform bool uSoft;    // @param default=true
      uniform vec2 uCenter;  // @param default=0.5,0.25
      uniform vec3 uTint;    // @param type=color default=#ff00aa
      uniform vec3 uAxis;    // @param default=0,1,0
      uniform vec4 uShade;   // @param label='Shade'
      uniform float uHidden;`);
    expect(params.map((p) => [p.key, p.type, p.default])).toEqual([
      ['uAmount', 'number', 0.5],
      ['uTurn', 'angle', 45],
      ['uSteps', 'number', 3],
      ['uSoft', 'boolean', true],
      ['uCenter', 'vec2', [0.5, 0.25]],
      ['uTint', 'color', '#ff00aa'],
      ['uAxis', 'vec3', [0, 1, 0]],
      ['uShade', 'color', '#ffffff'],
    ]);
    expect(params[0]).toMatchObject({ label: 'Amount', min: 0, max: 1, step: 0.05, group: 'Look' });
    expect(params[2]).toMatchObject({ label: 'Steps', step: 1, unit: 'px' });
    expect(params[7].label).toBe('Shade');
  });

  it('make menus of whole numbers with options', () => {
    const menu = (rest: string) => parseShaderParams(`uniform int uMode; // @param options="Soft, Hard,Very hard"${rest}`)[0];
    expect(menu('')).toMatchObject({ type: 'enum', default: 'Soft', options: [{ value: 'Soft', label: 'Soft' }, { value: 'Hard', label: 'Hard' }, { value: 'Very hard', label: 'Very hard' }] });
    expect(menu(' default=1').default).toBe('Hard');
    expect(menu(' default="Very hard"').default).toBe('Very hard');
    expect(menu(' default=7').default).toBe('Soft');
  });

  it('leave alone what the studio sets, and repeated names', () => {
    expect(parseShaderParams('uniform float uTime; // @param\nuniform float uA; // @param default=1\nuniform float uA; // @param default=2')).toMatchObject([{ key: 'uA', default: 1 }]);
  });

  it('tell the ways of writing a shader apart', () => {
    expect(detectShaderStyle('void mainImage( out vec4 c, in vec2 p ) {}')).toBe('shadertoy');
    expect(detectShaderStyle('vec4 effect(vec2 uv) { return sampleTexture(uv); }')).toBe('effect');
    expect(detectShaderStyle('void main() {}')).toBe('raw');
  });
});
