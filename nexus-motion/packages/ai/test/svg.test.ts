import { describe, expect, it } from 'vitest';
import { safeCss } from '../src/svg';

// sanitizeSvg() itself needs a browser and is tested in tests/e2e/specs/10-ai.mjs
describe('CSS in drawings', () => {
  it('keeps references inside the drawing, however they are quoted', () => {
    expect(safeCss('fill: url(#sky); filter: url( "#soft" ); clip-path: url(\'#a.b-c\')')).toBe('fill: url(#sky); filter: url(#soft); clip-path: url(#a.b-c)');
    expect(safeCss('transform: rotate(45deg) translate(10px, 5px); fill: hsl(200 50% 50% / 0.5)')).toBe('transform: rotate(45deg) translate(10px, 5px); fill: hsl(200 50% 50% / 0.5)');
    expect(safeCss('.a::before { content: "\\201C" }')).toBe('.a::before { content: "\u201c" }');
  });

  it.each([
    ['an address', 'a { fill: url(https://evil.example/x) }'],
    ['quotes and spaces', 'a { fill: URL(  "//evil.example/x"  ) }'],
    ['an unfinished address', 'a { fill: url(https://evil.example/x'],
    ['a bracket in the address', 'a { fill: url("https://evil.example/a)b") }'],
    ['a local part first', 'a { fill: url(#a) url(#https://evil.example/#x) }'],
    ['an import', '@import "https://evil.example/x.css"; a { fill: red }'],
    ['an import at the end', '@IMPORT url(https://evil.example/x.css)'],
    ['an import inside an import', '@imp@import "a";ort "https://evil.example/x.css";'],
    ['escaped letters', '@\\69mport "https://evil.example/x"; a { fill: u\\72l(https://evil.example/x) }'],
    ['an escaped escape', 'a { fill: u\\5c 72l(https://evil.example/x) }'],
    ['comments', '@import/**/"https://evil.example/x"; a { fill: url(/**/https://evil.example/x) }'],
    ['other functions that load', 'a { background: -webkit-image-set("https://evil.example/x" 1x), image("https://evil.example/x"); src: src("https://evil.example/x") }'],
  ])('loads nothing: %s', (_, css) => {
    const out = safeCss(css);
    expect(out).not.toMatch(/@import/i);
    expect(out).not.toMatch(/\\/);
    // no function that takes an address is left, except url(#…)
    expect(out.replace(/url\(#[^#()]+\)/g, '')).not.toMatch(/(url|image|image-set|src)\s*\(/i);
  });
});
