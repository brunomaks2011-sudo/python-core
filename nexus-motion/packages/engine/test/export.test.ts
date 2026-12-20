import { describe, expect, it } from 'vitest';
import { createProject } from '@nexus/core';
import { planExport } from '../src/export/Exporter';
import { revealText } from '../src/layers/basic';

describe('planExport', () => {
  it('uses the work area and composition fps by default', () => {
    const project = createProject({ width: 1920, height: 1080, fps: 30, duration: 10 });
    const comp = project.compositions[0];
    comp.workArea = [2, 4];
    const plan = planExport(project, { compId: comp.id, format: 'mp4' });
    expect(plan.total).toBe(60);
    expect(plan.times[0]).toBe(2);
    expect(plan.times[59]).toBeCloseTo(2 + 59 / 30);
    expect([plan.width, plan.height]).toEqual([1920, 1080]);
  });

  it('keeps the aspect ratio and even sizes for video codecs', () => {
    const project = createProject({ width: 1000, height: 562, fps: 24, duration: 2 });
    const comp = project.compositions[0];
    const plan = planExport(project, { compId: comp.id, format: 'webm', width: 501 });
    expect(plan.width % 2).toBe(0);
    expect(plan.height % 2).toBe(0);
    const png = planExport(project, { compId: comp.id, format: 'png-sequence', width: 501, fps: 12 });
    expect(png.width).toBe(501);
    expect(png.total).toBe(24);
  });

  it('rejects empty ranges', () => {
    const project = createProject({ duration: 2 });
    expect(() => planExport(project, { compId: project.compositions[0].id, format: 'gif', start: 1, end: 1 })).toThrow();
  });
});

describe('revealText', () => {
  it('reveals characters and words', () => {
    expect(revealText('Hello world', 0, 'characters')).toBe('');
    expect(revealText('Hello world', 1, 'characters')).toBe('Hello world');
    expect(revealText('Hello world', 0.5, 'characters').length).toBeGreaterThan(3);
    expect(revealText('one two three four', 0.5, 'words').trim()).toBe('one two');
  });
});
