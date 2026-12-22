import { describe, expect, it } from 'vitest';
import { createComposition, createEffect, createLayer, createProject, gradientColor, gradientSpan, parseColor, parseProject, serializeProject, shownLayerProps, type RGBA } from '../src';

const near = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 5));

describe('gradients', () => {
  it('span a shape from rim to rim, whatever their direction', () => {
    const box = { x: -100, y: -50, width: 200, height: 100 };
    const span = (angle: number, round = false) => gradientSpan('linear', box, angle, round).flat();
    near(span(0), [-100, 0, 100, 0]);
    near(span(90), [0, -50, 0, 50]);
    near(span(180), [100, 0, -100, 0]);
    // the corners of a rectangle are the ends of a slanted one
    const [x0, y0, x1, y1] = span(45);
    near([x0, y0, x1, y1], [-75, -75, 75, 75]);
    // up and to the right stays up and to the right
    const up = span(-45);
    expect(up[2]).toBeGreaterThan(up[0]);
    expect(up[3]).toBeLessThan(up[1]);
    near(span(90, true), [0, -50, 0, 50]);
    expect(Math.hypot(span(45, true)[0], span(45, true)[1])).toBeLessThan(Math.hypot(x0, y0));
  });

  it('run from the middle to the rim when they are radial, also off the origin', () => {
    near(gradientSpan('radial', { x: 10, y: 20, width: 60, height: 40 }).flat(), [40, 40, 70, 40]);
  });

  it('spread their colours evenly', () => {
    const colors = ['#ff0000', '#00ff00', '#0000ff'].map((c) => parseColor(c));
    near(gradientColor(colors, 0), [1, 0, 0, 1]);
    near(gradientColor(colors, 0.25), [0.5, 0.5, 0, 1]);
    near(gradientColor(colors, 0.5), [0, 1, 0, 1]);
    near(gradientColor(colors, 1), [0, 0, 1, 1]);
    near(gradientColor(colors, 7), [0, 0, 1, 1]);
  });

  it('come back mirrored when their colours are moved along, and 2 is a full round', () => {
    const colors: RGBA[] = [[0, 0, 0, 1], [1, 1, 1, 1]];
    for (const t of [0, 0.2, 0.5, 0.9]) {
      const plain = gradientColor(colors, t)[0];
      expect(gradientColor(colors, t, 1)[0]).toBeCloseTo(1 - plain);
      expect(gradientColor(colors, t, 2)[0]).toBeCloseTo(plain);
      expect(gradientColor(colors, t, -4)[0]).toBeCloseTo(plain);
    }
    expect(gradientColor(colors, 0.5, 0.25)[0]).toBeCloseTo(0.25);
  });
});

describe('properties that depend on others', () => {
  it('are listed only when they matter, in effects as well', () => {
    const comp = createComposition({ name: 'C' });
    const l = createLayer('shape', comp, { props: { shape: 'ellipse' } });
    const fx = createEffect('gradientOverlay');
    l.effects.push(fx);
    const keys = () => shownLayerProps(l).map((e) => e.path.replace(fx.id, 'fx'));
    expect(keys()).not.toContain('props.cornerRadius');
    expect(keys()).not.toContain('props.gradientAngle');
    expect(keys()).toContain('effects.fx.color2');
    expect(keys()).not.toContain('effects.fx.color3');
    l.props.fillType = { value: 'linear' };
    l.props.gradientCount = { value: 4 };
    fx.params.count = { value: 3 };
    fx.params.kind = { value: 'radial' };
    expect(keys()).toEqual(expect.arrayContaining(['props.gradientAngle', 'props.fill4', 'effects.fx.color3']));
    expect(keys()).not.toContain('props.fill5');
    expect(keys()).not.toContain('props.gradientStart');
    expect(keys()).not.toContain('effects.fx.angle');
  });

  it('get their defaults when a project was saved before they existed', () => {
    const project = createProject({ name: 'Old' });
    const comp = project.compositions[0];
    const l = createLayer('shape', comp);
    const fx = createEffect('blur', { amount: 9 });
    delete l.props.gradientFit;
    delete fx.params.repeatEdges;
    l.effects.push(fx);
    comp.layers.push(l);
    const back = parseProject(serializeProject(project)).compositions[0].layers[0];
    expect(back.props.gradientFit.value).toBe(true);
    expect(back.effects[0].params.repeatEdges.value).toBe(false);
    expect(back.effects[0].params.amount.value).toBe(9);
  });
});
