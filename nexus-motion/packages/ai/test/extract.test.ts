import { describe, expect, it } from 'vitest';
import { codeBlocks, kindOfBlock, mainBlock, metaComments, parseAnswer, proseOf, titleFor } from '../src';

const answer = `Here is a calm intro.

\`\`\`js
// title: Neon Orbit
const a = "x";
scene.create("circle", {});
\`\`\`

Done.`;

describe('code extraction', () => {
  it('separates prose and code', () => {
    expect(parseAnswer(answer).map((s) => s.type)).toEqual(['text', 'code', 'text']);
    expect(proseOf(answer)).toBe('Here is a calm intro.\n\nDone.');
    const [b] = codeBlocks(answer);
    expect(b).toMatchObject({ lang: 'js', closed: true });
    expect(b.code.split('\n')).toHaveLength(3);
  });

  it('shows partial code while the answer streams, never a stray fence', () => {
    for (let i = 0; i <= answer.length; i++) {
      const segs = parseAnswer(answer.slice(0, i));
      for (const s of segs) if (s.type === 'code') expect(s.code).not.toMatch(/^`{1,3}$/m);
    }
    expect(codeBlocks(answer.slice(0, 60))[0].closed).toBe(false);
  });

  it('handles longer fences, tildes and fences without a language', () => {
    const nested = '````md\n```js\n1\n```\n````\n~~~glsl\nvec4 effect(vec2 uv) { return vec4(0.0); }\n~~~\n```\nscene.create("rect")\n```';
    const b = codeBlocks(nested);
    expect(b).toHaveLength(3);
    expect(b[0].code).toBe('```js\n1\n```');
    expect(b.map(kindOfBlock)).toEqual(['other', 'glsl', 'js']);
  });

  it('picks the longest block of the wanted kind', () => {
    const t = '```js\nshort\n```\n```glsl\nvoid mainImage(out vec4 c, in vec2 p) { c = vec4(1.0); }\n```\n```js\nconst longer = scene.width;\n```';
    expect(mainBlock(t, ['js'])?.code).toContain('longer');
    expect(mainBlock(t, ['glsl'])?.code).toContain('mainImage');
    expect(mainBlock('No code here.', ['js'])).toBeNull();
  });

  it('accepts bare code from models that forget the fence', () => {
    expect(mainBlock('const c = scene.create("circle", { radius: 5 });', ['js'])?.lang).toBe('js');
    expect(mainBlock('Sure: <svg viewBox="0 0 1 1"><path d="M0 0"/></svg>', ['svg'])?.code).toMatch(/^<svg.*<\/svg>$/);
  });

  it('reads the heading comments', () => {
    const code = '\n// title: Heat Haze\n// Kind: effect\n// just a remark\nuniform float uA; // kind: other\n';
    expect(metaComments(code)).toEqual({ title: 'Heat Haze', kind: 'effect' });
    expect(titleFor(code, 'x')).toBe('Heat Haze');
    expect(titleFor('let a', 'make a neon city skyline with rain at night')).toBe('Neon city skyline rain');
    expect(titleFor('', '!!!')).toBe('Untitled');
  });
});
