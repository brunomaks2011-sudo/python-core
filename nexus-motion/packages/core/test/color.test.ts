import { describe, expect, it } from 'vitest';
import { formatColor, isColorString, lerpColor, normalizeColor, parseColor } from '../src';

describe('colours', () => {
  it.each([
    ['#0af', '#00aaff'], ['#0AF8', '#00aaff88'], [' #00E5FF ', '#00e5ff'], ['#11223344', '#11223344'],
    ['red', '#ff0000'], ['Green', '#008000'], ['lime', '#00ff00'], ['RebeccaPurple', '#663399'], ['transparent', '#00000000'],
    ['rgb(255, 128, 0)', '#ff8000'], ['rgba(255, 128, 0, 0.5)', '#ff800080'], ['rgb(100% 50% 0% / 50%)', '#ff800080'], ['rgb(300, -20, 0)', '#ff0000'],
    ['hsl(120, 100%, 50%)', '#00ff00'], ['hsl(240deg 100% 50% / .5)', '#0000ff80'], ['hsla(0.5turn, 100%, 50%, 1)', '#00ffff'], ['hsl(-120 100 50)', '#0000ff'],
  ])('reads %s', (css, hex) => {
    expect(isColorString(css)).toBe(true);
    expect(normalizeColor(css)).toBe(hex);
  });

  it.each(['', '#', '#12', '#12345', '#ggg', 'redd', 'rgb(1, 2)', 'rgb(1 2 3 4 5)', 'rgb(a, b, c)', 'hsl()', 'url(#a)', 'toString', '__proto__'])('knows that %j is none', (css) => {
    expect(isColorString(css)).toBe(false);
    expect(formatColor(parseColor(css))).toBe('#000000');
  });

  it('fades into "transparent" without getting dark, and mixes the rest evenly', () => {
    expect(lerpColor('#ffcc00', 'transparent', 0.5)).toBe('#ffcc0080');
    expect(lerpColor('transparent', '#ffcc00', 0.25)).toBe('#ffcc0040');
    expect(lerpColor('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(lerpColor('#ff000080', '#0000ff80', 0.5)).toBe('#80008080');
    expect([0, 1].map((t) => lerpColor('#ff0000', '#0000ff00', t))).toEqual(['#ff0000', '#0000ff00']);
  });

  it('hands out copies, so nobody can change a cached colour', () => {
    parseColor('red')[1] = 1;
    expect(parseColor('red')).toEqual([1, 0, 0, 1]);
  });
});
