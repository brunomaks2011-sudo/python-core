import { describe, expect, it } from 'vitest';
import { dashPolyline, ellipsePath, flattenPath, lerpPath, parseSvgPath, pathBounds, pathLength, pathToSvg, pointInPath, polylineLength, rectPath, starPath, trimPolyline } from '../src';

describe('paths', () => {
  it('builds primitives with correct geometry', () => {
    const r = rectPath(200, 100);
    expect(r.vertices).toHaveLength(4);
    expect(pathLength(r)).toBeCloseTo(600, 1);
    const c = ellipsePath(200, 200);
    expect(pathLength(c)).toBeCloseTo(Math.PI * 200, 0);
    const s = starPath(5, 100, 40);
    expect(s.vertices).toHaveLength(10);
    const b = pathBounds(r);
    expect([b.x, b.y, b.width, b.height]).toEqual([-100, -50, 200, 100]);
  });

  it('hit-tests points', () => {
    const r = rectPath(100, 100);
    expect(pointInPath(r, [0, 0])).toBe(true);
    expect(pointInPath(r, [80, 0])).toBe(false);
  });

  it('trims and dashes polylines', () => {
    const pts = flattenPath(rectPath(100, 100), 1);
    const total = polylineLength(pts, true);
    const half = trimPolyline(pts, true, 0, 0.5);
    const len = half.reduce((a, seg) => a + polylineLength(seg), 0);
    expect(len).toBeCloseTo(total / 2, 0);
    // wrap-around trim stays one piece
    const wrapped = trimPolyline(pts, true, 0.9, 1, 0.2);
    expect(wrapped.length).toBeGreaterThanOrEqual(1);
    const dashes = dashPolyline([[0, 0], [100, 0]], 10, 10);
    expect(dashes).toHaveLength(5);
    expect(polylineLength(dashes[0])).toBeCloseTo(10);
    // a pattern that is too fine gets coarser
    const coarse = dashPolyline([[0, 0], [1e9, 0]], 10, 30, 0, 100);
    expect(coarse).toHaveLength(100);
    expect(polylineLength(coarse[0])).toBeCloseTo(2.5e6);
  });

  it('parses and prints SVG paths', () => {
    const [p] = parseSvgPath('M0 0 L100 0 L100 100 Z');
    expect(p.closed).toBe(true);
    expect(p.vertices.map((v) => v.p)).toEqual([[0, 0], [100, 0], [100, 100]]);
    const [again] = parseSvgPath(pathToSvg(p));
    expect(again.vertices.map((v) => v.p)).toEqual(p.vertices.map((v) => v.p));
    const arcs = parseSvgPath('M10 10 a 20 20 0 1 0 40 0');
    expect(arcs[0].vertices.length).toBeGreaterThan(2);
    const rel = parseSvgPath('m 5 5 h 10 v 10 h -10 z');
    expect(rel[0].vertices.map((v) => v.p)).toEqual([[5, 5], [15, 5], [15, 15], [5, 15]]);
  });

  it('morphs between shapes with different vertex counts', () => {
    const a = rectPath(100, 100);
    const b = starPath(5, 80, 30);
    expect(lerpPath(a, b, 0)).toEqual(a);
    expect(lerpPath(a, b, 1)).toEqual(b);
    const mid = lerpPath(a, b, 0.5);
    expect(mid.vertices.length).toBe(10);
    const nearEnd = lerpPath(a, b, 0.9999);
    expect(pathLength(nearEnd)).toBeCloseTo(pathLength(b), 0);
  });
});
