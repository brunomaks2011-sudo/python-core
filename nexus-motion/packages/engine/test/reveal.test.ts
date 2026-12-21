import { describe, expect, it } from 'vitest';
import { partPose, partProgress, revealRanks, textParts, typedLines } from '../src/layers/reveal';

describe('typedLines', () => {
  it('reveals letters, words and lines of laid out text', () => {
    const lines = ['Hello big', 'world'];
    expect(typedLines(lines, 0, 'characters')).toEqual([]);
    expect(typedLines(lines, 1, 'characters')).toEqual(lines);
    expect(typedLines(lines, 0.5, 'characters')).toEqual(['Hello b']);
    expect(typedLines(lines, 0.34, 'words')).toEqual(['Hello']);
    expect(typedLines(lines, 0.67, 'words')).toEqual(['Hello big']);
    expect(typedLines(lines, 0.5, 'lines')).toEqual(['Hello big']);
  });

  it('counts an emoji sequence as one letter', () => {
    expect(typedLines(['👩‍👩‍👧!'], 0.5, 'characters')).toEqual(['👩‍👩‍👧']);
  });
});

describe('textParts', () => {
  it('cuts lines into parts and remembers what precedes them', () => {
    expect(textParts(['Hi you', 'é'], 'characters').map((p) => [p.text, p.line, p.before])).toEqual([['H', 0, ''], ['i', 0, 'H'], ['y', 0, 'Hi '], ['o', 0, 'Hi y'], ['u', 0, 'Hi yo'], ['é', 1, '']]);
    expect(textParts(['one  two'], 'words').map((p) => [p.text, p.before])).toEqual([['one', ''], ['two', 'one  ']]);
    expect(textParts(['a b', '', 'c'], 'lines').map((p) => [p.text, p.line])).toEqual([['a b', 0], ['c', 2]]);
  });

  it('keeps joined scripts in one piece', () => {
    expect(textParts(['مرحبا بالعالم'], 'characters')).toHaveLength(1);
  });
});

describe('timing', () => {
  const row = (n: number) => new Array<number>(n).fill(0);

  it('orders the parts', () => {
    expect(revealRanks(row(3), 'forward')).toEqual([0, 0.5, 1]);
    expect(revealRanks(row(3), 'backward')).toEqual([1, 0.5, 0]);
    expect(revealRanks(row(3), 'center')).toEqual([1, 0, 1]);
    expect(revealRanks(row(3), 'edges')).toEqual([0, 1, 0]);
    expect(revealRanks(row(1), 'center')).toEqual([0]);
    expect(revealRanks([], 'random')).toEqual([]);
    const random = revealRanks(row(9), 'random');
    expect(random).toEqual(revealRanks(row(9), 'random'));
    expect([...random].sort((a, b) => a - b)).toEqual(revealRanks(row(9), 'forward'));
    expect(random).not.toEqual(revealRanks(row(9), 'forward'));
  });

  it('starts in the middle of every line at the same time', () => {
    expect(revealRanks([0, 0, 0, 1, 1, 1, 1, 1], 'center')).toEqual([0.5, 0, 0.5, 1, 0.5, 0, 0.5, 1]);
    expect(revealRanks([0, 0, 0, 1, 1, 1, 1, 1], 'edges')).toEqual([0.5, 1, 0.5, 0, 0.5, 1, 0.5, 0]);
    // whole lines start with the middle line
    expect(revealRanks([0, 1, 2], 'center')).toEqual([1, 0, 1]);
  });

  it('starts every part at 0 and brings it to rest by the end', () => {
    for (const overlap of [0, 0.3, 1]) {
      const at = (reveal: number) => revealRanks(row(5), 'forward').map((r) => partProgress(reveal, r, 5, overlap));
      expect(at(0)).toEqual([0, 0, 0, 0, 0]);
      at(1).forEach((t) => expect(t).toBeCloseTo(1));
    }
    // without overlap one part moves at a time
    expect(partProgress(0.2, 0, 5, 0)).toBeCloseTo(1);
    expect(partProgress(0.2, 0.25, 5, 0)).toBeCloseTo(0);
    expect(partProgress(0.5, 1, 5, 1)).toBeCloseTo(0.5);
  });
});

describe('partPose', () => {
  it('ends every look exactly at rest', () => {
    for (const look of ['fade', 'rise', 'drop', 'slide', 'zoom', 'pop', 'spin'])
      for (const clip of [0, 80]) {
        const p = partPose(look, 1, 1, 100, clip);
        for (const [k, v] of Object.entries({ x: 0, y: 0, scale: 1, rotation: 0, alpha: 1 })) expect(Math.abs(p[k as 'x'] - v), `${look} ${k}`).toBeLessThan(1e-9);
        const start = partPose(look, 0, 1, 100, clip);
        expect(start.alpha === 0 || start.scale === 0, `${look} starts invisible`).toBe(true);
      }
  });

  it('hides clipped letters completely behind the edge at first', () => {
    expect(partPose('rise', 1e-6, 1, 100, 120).y).toBeCloseTo(120, 2);
    expect(partPose('drop', 1e-6, 1, 100, 120).y).toBeCloseTo(-120, 2);
    expect(partPose('rise', 0.3, 1, 100, 120).alpha).toBe(1);
  });
});
