import { describe, expect, it } from 'vitest';
import { drawingDetail } from '../src/assets/drawing';

describe('detail of SVG drawings', () => {
  const icon = { width: 100, height: 60 };

  it('follows the size on screen in steps that never fall short', () => {
    expect([0.01, 0.3, 0.5, 0.51, 1, 1.001, 1.5, 2, 5].map((s) => drawingDetail(icon, s))).toEqual([1 / 16, 0.5, 0.5, 1, 1, 1, 2, 2, 8]);
  });

  it('stays within the largest texture', () => {
    expect(drawingDetail(icon, 1000)).toBe(32);
    expect(drawingDetail({ width: 1920, height: 1080 }, 16)).toBe(2);
    expect(drawingDetail({ width: 10_000, height: 10 }, 1)).toBe(0.25);
  });

  it('is generous when the size on screen is unknown', () => {
    expect(drawingDetail(icon)).toBe(16);
    expect(drawingDetail({ width: 1920, height: 1080 })).toBe(1);
    expect(drawingDetail({})).toBe(2);
  });
});
