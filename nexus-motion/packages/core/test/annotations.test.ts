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

  it('are pictures of the project', () => {
    expect(parseShaderParams('uniform sampler2D uPicture; // @param label="Photo" group="Look"\nuniform sampler2D uOther;')).toEqual([
      { key: 'uPicture', uniform: 'uPicture', glslType: 'sampler2D', type: 'asset', label: 'Photo', group: 'Look', default: '', assetKinds: ['image', 'video', 'composition'] },
    ]);
  });

  it('are the channels that Shadertoy code uses. In an effect the first one is the layer', () => {
    const code = `// iChannel3 is not used
      void mainImage(out vec4 c, in vec2 p) { c = texture(iChannel0, p) + texture(iChannel1, p / iChannelResolution[ 2 ].xy); }`;
    const channels = (...rest: Array<'effect' | 'layer'>) => parseShaderParams(code, ...rest).map((x) => [x.key, x.label]);
    expect(channels('layer')).toEqual([['iChannel0', 'Channel 0'], ['iChannel1', 'Channel 1'], ['iChannel2', 'Channel 2']]);
    expect(channels()).toEqual([['iChannel1', 'Channel 1'], ['iChannel2', 'Channel 2']]);
    expect(parseShaderParams('vec4 effect(vec2 uv) { return vec4(iChannel1); }')).toEqual([]);
    // one with a name of its own
    expect(parseShaderParams(`uniform sampler2D iChannel1; // @param label="Noise"\n${code}`).map((x) => x.label)).toEqual(['Noise', 'Channel 2']);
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
