import { describe, expect, it } from 'vitest';
import {
  changeKeyframe, CompositionEvaluator, createComposition, createLayer, curvePath, dragVertex, easingFunction, easingLabel, easingToString, ellipsePath, evaluateProp, evenMotionSpeed, insertKeyframe, insertVertex, isSmooth, Mat,
  measuredHeading, measurePath, nearestOnPath, parseEasing, partOfEasing, pathHeading, pathKeyframes, pathLength, rectPath, removeVertex, setKeyframe, smoothMotionPath, spatialSegmentPoint,
  straightenMotionPath, toggleCorner, transformLayer, vertex, type AnimProp, type Easing, type Keyframe, type PathValue, type PropValue, type ValueType, type Vec2,
} from '../src';

const at = (keyframes: Keyframe[], t: number) => evaluateProp({ value: [0, 0], keyframes } as AnimProp, t, 'vec2') as Vec2;
const line = (...points: Vec2[]): PathValue => ({ closed: false, vertices: points.map((p) => vertex(...p)) });
const away = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The biggest distance between keyframes and the movement they stand for. */
function error(path: PathValue, easing: Easing, kfs: Keyframe[], from = 0, to = 1): number {
  const m = measurePath(path);
  const ease = easingFunction(easing);
  let worst = 0;
  for (let k = 0; k <= 700; k++) worst = Math.max(worst, away(at(kfs, 1 + (2 * k) / 700), m.at((from + (to - from) * ease(k / 700)) * m.length).point));
  return worst;
}

const wave: PathValue = curvePath([[0, 0], [100, -80], [220, 40], [300, 10], [420, 160]]);

describe('measured paths', () => {
  it('finds places by the way there', () => {
    const corner = measurePath(line([0, 0], [100, 0], [100, 50]));
    expect(corner.length).toBeCloseTo(150, 6);
    expect(corner.stops).toEqual([0, 100, 150]);
    expect(away(corner.at(120).point, [100, 20])).toBeLessThan(1e-6);
    expect(corner.at(120).angle).toBeCloseTo(Math.PI / 2, 6);
    // straight on beyond the ends
    expect(away(corner.at(-10).point, [-10, 0])).toBeLessThan(1e-6);
    expect(away(corner.at(170).point, [100, 70])).toBeLessThan(1e-6);
    // round and round
    const circle = measurePath(ellipsePath(200, 200));
    expect(circle.length).toBeCloseTo(Math.PI * 200, 0);
    expect(away(circle.at(circle.length * 1.25).point, circle.at(circle.length * 0.25).point)).toBeLessThan(1e-6);
    expect(away(circle.at(-circle.length * 0.25).point, circle.at(circle.length * 0.75).point)).toBeLessThan(1e-6);
  });

  it('moves at a steady speed on uneven curves', () => {
    const m = measurePath({ closed: false, vertices: [{ p: [0, 0], i: [0, 0], o: [300, 0] }, { p: [100, 100], i: [-10, 0], o: [0, 0] }] });
    expect(m.length).toBeCloseTo(pathLength({ closed: false, vertices: [{ p: [0, 0], i: [0, 0], o: [300, 0] }, { p: [100, 100], i: [-10, 0], o: [0, 0] }] }), 0);
    const steps = Array.from({ length: 200 }, (_, k) => away(m.at((m.length * k) / 200).point, m.at((m.length * (k + 1)) / 200).point));
    const usual = m.length / 200;
    expect(Math.max(...steps)).toBeLessThan(usual * 1.01);
    // at the tight bend the chord is shorter than the way
    expect(steps.filter((s) => s < usual * 0.97).length).toBeLessThan(12);
  });

  it('leads round curves through points', () => {
    // points of a circle give the circle
    const points = Array.from({ length: 8 }, (_, k): Vec2 => [100 * Math.cos((k * Math.PI) / 4), 100 * Math.sin((k * Math.PI) / 4)]);
    const m = measurePath(curvePath(points, true));
    for (let k = 0; k < 64; k++) expect(Math.hypot(...m.at((m.length * k) / 64).point)).toBeCloseTo(100, 1);
    // and an open arc bends to its ends
    const arc = measurePath(curvePath(points.slice(0, 5)));
    for (let k = 0; k <= 32; k++) expect(Math.hypot(...arc.at((arc.length * k) / 32).point)).toBeCloseTo(100, 1);
    // two points: a line; the same point twice does no harm
    expect(curvePath([[0, 0], [10, 0]]).vertices[0].o[1]).toBe(0);
    expect(curvePath([[0, 0], [0, 0], [10, 0]]).vertices.flatMap((v) => [...v.i, ...v.o]).every(Number.isFinite)).toBe(true);
  });

  it('adds, removes and rounds vertices', () => {
    const circle = ellipsePath(200, 200);
    const near = nearestOnPath(circle, [80, -80])!;
    expect(near.distance).toBeCloseTo(Math.hypot(80, 80) - 100, 1);
    const more = insertVertex(circle, near.segment, near.t);
    expect(more.vertices).toHaveLength(5);
    expect(pathLength(more)).toBeCloseTo(pathLength(circle), 1);
    expect(removeVertex(more, near.segment + 1).vertices).toHaveLength(4);
    const square = rectPath(100, 100);
    const corner = insertVertex(square, 0, 0.5);
    expect(corner.vertices[1]).toEqual({ p: [0, -50], i: [0, 0], o: [0, 0] });
    const round = toggleCorner(square, 1);
    expect(Math.hypot(...round.vertices[1].o)).toBeGreaterThan(20);
    expect(toggleCorner(round, 1)).toEqual(square);
  });
});

describe('parts of easings', () => {
  it('cuts out a part exactly', () => {
    for (const name of ['easeInOut', 'easeOutBack', 'easeInCubic', 'easeOutElastic', 'easeOutBounce', 'spring']) {
      const whole = parseEasing(name);
      const fn = easingFunction(whole);
      const [a, b] = [0.2, 0.65];
      const part = easingFunction(partOfEasing(whole, a, b));
      for (let u = 0; u <= 1; u += 0.05) expect(fn(a) + part(u) * (fn(b) - fn(a)), `${name} at ${u}`).toBeCloseTo(fn(a + (b - a) * u), 2.3);
    }
    for (const name of ['easeInOut', 'easeOutBack', 'easeInOutSine', 'easeOutQuart', 'easyEase']) expect(partOfEasing(parseEasing(name), 0.1, 0.4).type, name).toBe('bezier');
    expect(partOfEasing(parseEasing('linear'), 0.25, 0.75)).toEqual({ type: 'linear' });
  });
});

describe('keyframes from paths', () => {
  it('stays on the path with every easing', () => {
    const circle = ellipsePath(400, 400);
    for (const name of ['linear', 'easeInOut', 'easeOutBack', 'easeInBack', 'easeOutElastic', 'easeOutBounce', 'spring', 'springWobbly']) {
      const easing = parseEasing(name);
      for (const [label, path] of [['wave', wave], ['circle', circle], ['square', rectPath(300, 200)]] as const) {
        const kfs = pathKeyframes(path, easing, 1, 3);
        // a bounce has corners, which are cut a little
        expect(error(path, easing, kfs), `${name} on ${label}`).toBeLessThan(name.includes('Bounce') ? 5 : 1.5);
        expect(kfs[0].time).toBe(1);
        expect(kfs.at(-1)!.time).toBe(3);
        expect(kfs.every((k, i) => !i || k.time > kfs[i - 1].time)).toBe(true);
      }
    }
  });

  it('needs one keyframe for each vertex', () => {
    expect(pathKeyframes(wave, parseEasing('easeInOut'), 0, 2)).toHaveLength(5);
    expect(pathKeyframes(ellipsePath(100, 100), undefined, 0, 2)).toHaveLength(5);
    expect(pathKeyframes(ellipsePath(100, 100), undefined, 0, 2, 0, 2)).toHaveLength(9);
    // the easing stays as it is on a path with two points, also when it goes too far
    const two = curvePath([[0, 0], [100, 0]]);
    const back = parseEasing('easeOutElastic');
    expect(pathKeyframes(two, back, 0, 1).map((k) => k.easing)).toEqual([back, undefined]);
    // lines have no handles
    expect(pathKeyframes(rectPath(100, 60), undefined, 0, 1).some((k) => k.inTangent || k.outTangent)).toBe(false);
    // a wobble around the last vertex of a closed path does not leave a pile of keyframes
    expect(pathKeyframes(ellipsePath(400, 400), parseEasing('easeOutElastic'), 0, 1).length).toBeLessThan(17);
  });

  it('covers a part of a path, backwards too', () => {
    const easing = parseEasing('easeOutBack');
    for (const [from, to] of [[0.2, 0.7], [1, 0], [0.9, 0.1], [0, 0.35]]) expect(error(wave, easing, pathKeyframes(wave, easing, 1, 3, from, to), from, to)).toBeLessThan(0.5);
    const circle = ellipsePath(300, 300);
    for (const [from, to] of [[0.25, 1.25], [0, -1], [0.9, 2.3]]) expect(error(circle, easing, pathKeyframes(circle, easing, 1, 3, from, to), from, to)).toBeLessThan(0.5);
  });

  it('jumps where the easing does', () => {
    const ahead = line([0, 0], [100, 0]);
    expect(pathKeyframes(ahead, { type: 'steps', steps: 4 }, 0, 1).map((k) => (k.value as number[])[0])).toEqual([0, 25, 50, 75, 100]);
    const hold = pathKeyframes(ahead, { type: 'hold' }, 0, 1);
    expect([at(hold, 0.99), at(hold, 1)]).toEqual([[0, 0], [100, 0]]);
  });

  it('copes with paths that lead nowhere', () => {
    expect(pathKeyframes({ closed: false, vertices: [] }, undefined, 0, 1)).toHaveLength(1);
    expect(pathKeyframes(line([5, 6]), undefined, 0, 1)[0].value).toEqual([5, 6]);
    expect(pathKeyframes(line([5, 6], [5, 6]), undefined, 0, 1)).toHaveLength(1);
    expect(pathKeyframes(wave, undefined, 1, 1)).toHaveLength(1);
    expect(pathKeyframes(ellipsePath(10, 10), undefined, 0, 1, 0, 40).length).toBe(161);
  });
});

const key = (time: number, value: Vec2): Keyframe => ({ id: `k${time}`, time, value });

describe('the direction of a movement', () => {
  it('follows the curve and keeps its direction at rest', () => {
    const kfs = pathKeyframes(ellipsePath(200, 200), parseEasing('easeInOut'), 1, 3);
    // the ellipse starts at the top or the right; whatever it is, the direction is that of the tangent
    const m = measurePath(ellipsePath(200, 200));
    const ease = easingFunction(parseEasing('easeInOut'));
    const turn = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);
    for (let u = 0.01; u < 1; u += 0.07) expect(turn(pathHeading(kfs, 1 + 2 * u)!, (m.at(ease(u) * m.length).angle * 180) / Math.PI)).toBeLessThan(0.7);
    expect(turn(pathHeading(kfs, 0)!, (m.at(0).angle * 180) / Math.PI)).toBeLessThan(0.1);
    expect(turn(pathHeading(kfs, 9)!, (m.at(0).angle * 180) / Math.PI)).toBeLessThan(0.1);
    expect(pathHeading([key(0, [5, 5])], 0)).toBe(null);
    expect(pathHeading([key(0, [5, 5]), key(1, [5, 5])], 0.5)).toBe(null);
  });

  it('turns at corners, and waits in between', () => {
    const kfs = [key(0, [0, 0]), key(1, [100, 0]), key(2, [100, 0]), key(3, [100, 100])];
    expect([-1, 0.5, 1, 1.5, 2, 2.5, 9].map((t) => pathHeading(kfs, t))).toEqual([0, 0, 0, 0, 90, 90, 90]);
  });

  it('goes back in reverse gear', () => {
    const there = [key(0, [0, 0]), key(1, [100, 0]), key(2, [0, 0]), key(3, [0, 50]), key(4, [0, 0])];
    // 0, still 0 on the way back; then down, which turns the back to the front: -90 is up, seen from a car that drives backwards
    expect([0.5, 1.5].map((t) => pathHeading(there, t))).toEqual([0, 0]);
    // an easing that goes too far does not turn it around
    const circle = pathKeyframes(ellipsePath(400, 400), parseEasing('easeOutBack'), 0, 1);
    let before = pathHeading(circle, 0)!;
    for (let t = 0; t <= 1; t += 1 / 240) {
      const now = pathHeading(circle, t)!;
      expect(Math.abs(((((now - before) % 360) + 540) % 360) - 180)).toBeLessThan(12);
      before = now;
    }
  });

  it('can be measured where only places are known', () => {
    const circle = (t: number): Vec2 => [100 * Math.cos(t), 100 * Math.sin(t)];
    expect(measuredHeading(circle, 0, 1 / 240, [])).toBeCloseTo(90, 5);
    // a throw: up, over the top and down
    const thrown = (t: number): Vec2 => [30 * t, 200 * (t - 1) ** 2];
    expect(measuredHeading(thrown, 1, 1 / 240, [])).toBeCloseTo(0, 5);
    const up = (t: number): Vec2 => [0, 200 * (t - 1) ** 2];
    expect(measuredHeading(up, 0.5, 1 / 240, [])).toBeCloseTo(-90, 5);
    expect(measuredHeading(up, 1.5, 1 / 240, [])).toBeCloseTo(90, 5);
    // at rest: as it came, or as it will go
    const stops = (t: number): Vec2 => [100 * Math.min(1, Math.max(0, t - 1)), 100 * Math.min(1, Math.max(0, t - 1)) ** 2];
    expect(measuredHeading(stops, 5, 1 / 240, [0, 1, 2, 3])).toBeCloseTo(63.4, 0);
    expect(measuredHeading(stops, 0.2, 1 / 240, [0, 1, 2, 3])).toBeCloseTo(0, 0);
    expect(measuredHeading(() => [1, 1], 0, 1 / 240, [0, 1])).toBe(null);
    // a loop that jumps back to its beginning
    const loop = (t: number): Vec2 => [(((t % 1) + 1) % 1) * 1000, 0];
    for (const t of [0.5, 1 - 1e-3, 1, 1 + 1e-3]) expect(measuredHeading(loop, t, 1 / 60, [])).toBeCloseTo(0, 5);
  });
});

describe('layers that turn the way they move', () => {
  const setup = () => {
    const comp = createComposition({ width: 800, height: 600, duration: 10, fps: 30 });
    const layer = createLayer('shape', comp);
    layer.orient = true;
    comp.layers.push(layer);
    const heading = (t: number, expressions?: (path: string, t: number) => number | number[] | undefined) =>
      Math.round(new CompositionEvaluator(null, comp, expressions && { expressions: (_, __, path, at) => expressions(path, at) as never }).transform(layer, t).heading * 10) / 10 + 0;
    return { comp, layer, heading };
  };
  const keys = (...list: [number, number][]): AnimProp => ({ value: 0, keyframes: list.map(([time, value]) => ({ id: `k${time}`, time, value })) });

  it('adds the direction to the rotation', () => {
    const { comp, layer, heading } = setup();
    expect(heading(1)).toBe(0);
    layer.transform.position = { value: [0, 0], keyframes: [key(0, [100, 100]), key(1, [100, 300]), key(2, [300, 300])] };
    layer.transform.rotation = { value: 10 };
    expect([0, 0.5, 1.5, 5].map((t) => heading(t))).toEqual([90, 90, 0, 0]);
    const turn = (t: number) => (Mat.decompose(new CompositionEvaluator(null, comp).worldMatrix(layer, t)).rotation * 180) / Math.PI;
    expect(turn(0.5)).toBeCloseTo(100, 6);
    expect(turn(5)).toBeCloseTo(10, 6);
    // the layer's own time counts
    layer.startTime = 3;
    layer.stretch = 2;
    expect([3, 4.9, 5.1].map((t) => heading(t))).toEqual([90, 90, 0]);
    layer.orient = false;
    expect(heading(3)).toBe(0);
  });

  it('sees where separate X and Y lead', () => {
    const { layer, heading } = setup();
    layer.separatePosition = true;
    Object.assign(layer.transform, { positionX: keys([1, 0], [2, 100]), positionY: keys([1, 0], [2, 100], [3, 100], [4, 0]) });
    expect([0, 1.5, 2.5, 3.5, 9].map((t) => heading(t))).toEqual([45, 45, 45, -90, -90]);
    Object.assign(layer.transform, { positionX: { value: 5 }, positionY: { value: 5 } });
    expect(heading(1)).toBe(0);
  });

  it('follows expressions, and waits where they stop', () => {
    const { layer, heading } = setup();
    layer.transform.position = { value: [0, 0], expression: 'whatever' };
    const asked: number[] = [];
    // moves from 2 to 3 to the right, from 6 to 7 down
    const place = (_: string, t: number) => {
      asked.push(t);
      return [100 * Math.min(1, Math.max(0, t - 2)), 100 * Math.min(1, Math.max(0, t - 6))];
    };
    expect([0, 1.9, 2.5, 3, 5.9, 6.5, 7.5, 10].map((t) => heading(t, place))).toEqual([0, 0, 0, 0, 0, 90, 90, 90]);
    asked.length = 0;
    heading(6.5, place);
    // the frames next to it, nothing else
    expect(asked.map((t) => Math.round(t * 30))).toEqual([195, 195, 194, 196]);
    // one axis only
    layer.separatePosition = true;
    Object.assign(layer.transform, { positionX: { value: 0, expression: 'x' }, positionY: { value: 0 } });
    expect(heading(1, (path, t) => (path === 'transform.positionX' ? -t * 10 : undefined))).toBe(180);
    // without anybody who evaluates them the keyframes count
    expect(heading(1)).toBe(0);
  });

  it('keeps its direction when it gets a new parent', () => {
    const cases: [string, ReturnType<typeof Mat.identity>][] = [
      ['a turn', Mat.multiply(Mat.translate(40, -30), Mat.rotation(1.1))],
      ['a scale', Mat.scaling(2, 2)],
      ['a mirror', Mat.multiply(Mat.translate(300, 0), Mat.scaling(-1, 1))],
      ['a turned mirror', Mat.multiply(Mat.rotation(2.2), Mat.scaling(1.5, -1.5))],
    ];
    for (const [what, m] of cases) {
      const { comp, layer } = setup();
      layer.transform.position = { value: [0, 0], keyframes: pathKeyframes(wave, undefined, 0, 2) };
      layer.transform.rotation = { value: 25 };
      const world = (t: number) => new CompositionEvaluator(null, comp).worldMatrix(layer, t);
      const times = [0, 0.4, 1, 1.7, 2];
      const wanted = times.map((t) => Mat.multiply(m, world(t)));
      transformLayer(layer, m);
      times.forEach((t, i) => expect(Mat.equals(world(t), wanted[i], 1e-2), `${what} at ${t}`).toBe(true));
    }
    // nothing moves it: an ordinary turn
    const { layer } = setup();
    transformLayer(layer, Mat.rotation(Math.PI / 2));
    expect(layer.transform.rotation.value).toBe(90);
  });
});

describe('easings that go too far', () => {
  it('leave a curve straight on', () => {
    const [p, out, inn, q] = [[0, 0], [0, -100], [0, -100], [100, 0]];
    const end = spatialSegmentPoint(p, out, inn, q, 1.1);
    expect(end[0]).toBeCloseTo(100, 6);
    expect(end[1]).toBeGreaterThan(10);
    expect(spatialSegmentPoint(p, out, inn, q, -0.1)[1]).toBeGreaterThan(10);
  });
});

describe('keyframes between others', () => {
  const times = Array.from({ length: 81 }, (_, i) => i / 20);
  const near = (a: PropValue, b: PropValue) => Math.max(...[a].flat().map((v, i) => Math.abs((v as number) - ([b].flat()[i] as number))));

  it('leave the animation as it is', () => {
    const tracks: [string, ValueType, () => AnimProp, (t: number) => number][] = [];
    const easings = [undefined, 'linear', 'easeInOut', 'easeOutBack', 'easeOutBounce', 'easeOutElastic', 'spring', 'hold', [0.9, 0, 0.1, 1]];
    for (const easing of easings) {
      const e = easing === undefined ? {} : { easing: parseEasing(easing) };
      const name = JSON.stringify(easing) ?? 'none';
      const way = (t: number) => easingFunction(e.easing)(t / 4);
      tracks.push([`a number, ${name}`, 'number', () => ({ value: 0, keyframes: [{ id: 'a', time: 0, value: 10, ...e }, { id: 'b', time: 4, value: 110 }] }), way]);
      tracks.push([`a curve, ${name}`, 'vec2', () => ({ value: [0, 0], keyframes: [{ id: 'a', time: 0, value: [0, 0], outTangent: [80, 0], ...e }, { id: 'b', time: 4, value: [100, 100], inTangent: [0, -30] }] }), way]);
    }
    for (const [name, type, make, way] of tracks) {
      const before = make();
      const several = make();
      for (const t of [1, 2.6, 0.3]) insertKeyframe(several, t, type);
      expect(several.keyframes!.map((k) => k.time)).toEqual([0, 0.3, 1, 2.6, 4]);
      if (type === 'number') for (const t of times) expect(near(evaluateProp(several, t, type), evaluateProp(before, t, type)), `${name} at ${t}`).toBeLessThan(0.3);
      for (const division of [0.3, 1, 2.6]) {
        const after = make();
        insertKeyframe(after, division, type);
        for (const t of times) {
          const [a, b] = (t < division ? [0, way(division)] : [way(division), 1]).sort((x, y) => x - y);
          // the curve is 160 pixels long; what goes beyond an end or the new keyframe and comes back goes straight on there
          const beyond = type === 'vec2' ? Math.max(0, way(t) - b, a - way(t), b - 1) * 160 : 0;
          expect(near(evaluateProp(after, t, type), evaluateProp(before, t, type)), `${name}, divided at ${division}, at ${t}`).toBeLessThan(0.5 + beyond);
        }
      }
    }
    // the same place again
    const p = tracks[0][2]();
    expect(insertKeyframe(p, 4, 'number')).toBe(p.keyframes![1]);
  });

  it('stay calm when a value changes afterwards', () => {
    // where the spring crosses its goal, what follows is large compared to what is left of the way
    const make = (easing: string): AnimProp => ({ value: 0, keyframes: [{ id: 'a', time: 0, value: 0, easing: parseEasing(easing) }, { id: 'b', time: 1, value: 100 }] });
    for (const easing of ['easeOutElastic', 'easeOutBack', 'spring']) {
      const p = make(easing);
      let crossing = 0.02;
      while ((evaluateProp(p, crossing, 'number') as number) < 99.99) crossing += 0.0005;
      const reach = () => Math.max(...times.map((t) => Math.abs(evaluateProp(p, t / 4, 'number') as number)));
      const before = reach();
      const kf = insertKeyframe(p, crossing, 'number');
      expect(Math.abs(reach() - before), easing).toBeLessThan(0.5);
      changeKeyframe(p, kf, 60);
      expect(reach(), easing).toBeLessThan(200);
      expect(evaluateProp(p, 1, 'number')).toBe(100);
    }
  });

  it('write parts of easings as text', () => {
    const e = partOfEasing(parseEasing('easeOutExpo'), 0.25, 1);
    expect(e).toEqual({ type: 'part', of: { type: 'named', name: 'easeOutExpo' }, from: 0.25, to: 1 });
    expect(easingToString(e)).toBe('part(easeOutExpo, 0.25, 1)');
    expect(parseEasing('part(easeOutExpo, 0.25, 1)')).toEqual(e);
    expect(parseEasing(easingToString(partOfEasing(parseEasing('spring(200, 5, 1)'), 0.1, 0.6))!)).toEqual({ type: 'part', of: parseEasing('spring(200, 5, 1)'), from: 0.1, to: 0.6 });
    // a part of a part is one of the whole
    expect(partOfEasing(e, 0, 0.5)).toEqual({ type: 'part', of: { type: 'named', name: 'easeOutExpo' }, from: 0.25, to: 0.625 });
    expect(easingFunction(e)(0)).toBe(0);
    expect(easingFunction(e)(1)).toBe(1);
    expect(easingToString(partOfEasing({ type: 'sampled', values: [0, 0.8, 0.1, 1] }, 0, 0.5))).toBeNull();
    expect(easingLabel(e)).toBe('part of easeOutExpo');
  });

  it('pass through a new value without a stop', () => {
    const p: AnimProp = { value: 0, keyframes: [{ id: 'a', time: 0, value: 0, easing: parseEasing('easeInOut') }, { id: 'b', time: 2, value: 100 }] };
    setKeyframe(p, 1, 80);
    const at = (t: number) => evaluateProp(p, t, 'number') as number;
    expect(at(1)).toBe(80);
    expect(at(1) - at(0.95)).toBeGreaterThan(4);
    expect(at(1.05) - at(1)).toBeGreaterThan(1);
    expect(at(0.05)).toBeLessThan(1);
    expect(at(1.95)).toBeGreaterThan(99);
    // at the end the last easing goes on
    setKeyframe(p, 3, 0);
    expect(p.keyframes!.map((k) => k.time)).toEqual([0, 1, 2, 3]);
    setKeyframe(p, 5, 9, 'hold');
    setKeyframe(p, 6, 9);
    expect(p.keyframes![5].easing).toEqual({ type: 'hold' });
  });
});

describe('motion paths as a whole', () => {
  const make = (points: Vec2[], closed = false): AnimProp => ({ value: [0, 0], keyframes: [...points, ...(closed ? [points[0]] : [])].map((p, i) => key(i, p)) });

  it('become round and straight again', () => {
    const square: Vec2[] = [[0, 0], [100, 0], [100, 100], [0, 100]];
    const p = make(square, true);
    smoothMotionPath(p);
    // a round: the corners of a square lie on a circle, and the end meets the beginning
    const [r, c] = [Math.hypot(50, 50), 50];
    for (let t = 0; t <= 4; t += 0.1) {
      const [x, y] = evaluateProp(p, t, 'vec2') as Vec2;
      expect(Math.abs(Math.hypot(x - c, y - c) - r)).toBeLessThan(0.1);
    }
    expect(p.keyframes![0].inTangent).toBeUndefined();
    expect(p.keyframes![4].outTangent).toBeUndefined();
    straightenMotionPath(p, new Set(['k1']));
    expect(p.keyframes!.map((k) => !!(k.inTangent || k.outTangent))).toEqual([true, false, true, true, true]);
    straightenMotionPath(p);
    expect(p).toEqual(make(square, true));
    smoothMotionPath(p, new Set(['k2']));
    expect(p.keyframes!.map((k) => !!(k.inTangent || k.outTangent))).toEqual([false, false, true, false, false]);
    // where it rests it has a corner
    const rests = make([[0, 0], [100, 0], [100, 0], [100, 100]]);
    smoothMotionPath(rests);
    expect(rests.keyframes![1].inTangent).toEqual([0, 0]);
  });

  it('get the same speed everywhere', () => {
    const p = make([[0, 0], [10, 0], [10, 0], [110, 0], [110, 90]]);
    p.keyframes![1].outTangent = [0, 0];
    evenMotionSpeed(p);
    // nothing moved between the second and the third
    expect(p.keyframes!.map((k) => k.time)).toEqual([0, 0.2, 2.2, 4]);
    const round = make([[0, 0], [300, 20], [310, 200], [40, 210]]);
    smoothMotionPath(round);
    evenMotionSpeed(round);
    const steps = Array.from({ length: 30 }, (_, i) => {
      const [a, b] = [i / 10, (i + 1) / 10].map((t) => evaluateProp(round, t, 'vec2') as Vec2);
      return Math.hypot(b[0] - a[0], b[1] - a[1]);
    });
    expect(Math.max(...steps) / Math.min(...steps)).toBeLessThan(1.05);
    // only a part of it
    const part = make([[0, 0], [10, 0], [100, 0], [110, 0]]);
    evenMotionSpeed(part, new Set(['k1', 'k3']));
    expect(part.keyframes!.map((k) => k.time)).toEqual([0, 1, 2.8, 3]);
  });
});

describe('vertices that are dragged', () => {
  const path = (): PathValue => ({ closed: false, vertices: [vertex(0, 0), vertex(100, 0, -20, 0, 40, 0), vertex(200, 0, 0, 10, 10, 0)] });
  it('stay smooth unless they are broken', () => {
    expect(path().vertices.map(isSmooth)).toEqual([false, true, false]);
    expect(dragVertex(path(), 1, 'p', [5, 7]).vertices[1]).toEqual(vertex(105, 7, -20, 0, 40, 0));
    const turned = dragVertex(path(), 1, 'o', [-40, 60]).vertices[1];
    expect(turned.o).toEqual([0, 60]);
    turned.i.forEach((v, k) => expect(v).toBeCloseTo([0, -20][k], 6));
    expect(dragVertex(path(), 1, 'o', [-40, 60], { free: true }).vertices[1]).toEqual(vertex(100, 0, -20, 0, 0, 60));
    // a corner with two handles stays one
    expect(dragVertex(path(), 2, 'i', [5, 5]).vertices[2]).toEqual(vertex(200, 0, 5, 15, 10, 0));
    // handles come out of a corner
    expect(dragVertex(path(), 0, 'p', [10, 5], { free: true }).vertices[0]).toEqual(vertex(0, 0, -10, -5, 10, 5));
    expect(dragVertex(path(), 1, 'p', [5, 7], { snap: true }).vertices[1].p).toEqual([100, 7]);
    const snapped = dragVertex(path(), 1, 'o', [0, 38], { snap: true }).vertices[1].o;
    expect(snapped[0]).toBeCloseTo(snapped[1], 6);
    expect(dragVertex(path(), 9, 'p', [1, 1])).toEqual(path());
  });
});
