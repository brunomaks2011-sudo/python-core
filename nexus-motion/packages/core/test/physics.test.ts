import { describe, expect, it } from 'vitest';
import {
  CompositionEvaluator, createComposition, createLayer, curvePath, evaluateProp, guessTextBox, layerBody, layerCourse, layerFrames, layerObstacle, simulate,
  type BodySpec, type Composition, type Layer, type PropValue, type Surroundings, type Track, type Vec2, type Wall,
} from '../src';

const FLOOR: Wall = { normal: [0, -1], at: -1000 };
const around: Surroundings = { project: null, text: guessTextBox };
const box = (w: number, h = w) => ({ points: [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]] as Vec2[] });

/** Where a body was at a time, between the moments that were recorded. */
function at(t: Track, time: number): { x: number; y: number; angle: number } {
  const k = t.times.findIndex((v) => v >= time);
  if (k < 0) return { x: t.x[t.x.length - 1], y: t.y[t.y.length - 1], angle: t.angle[t.angle.length - 1] };
  if (!k) return { x: t.x[0], y: t.y[0], angle: t.angle[0] };
  const u = (time - t.times[k - 1]) / (t.times[k] - t.times[k - 1]);
  const mix = (v: number[]) => v[k - 1] + (v[k] - v[k - 1]) * u;
  return { x: mix(t.x), y: mix(t.y), angle: mix(t.angle) };
}
const end = (t: Track) => at(t, Infinity);

describe('the simulation', () => {
  it('lets things fall like they should', () => {
    const { tracks, hits } = simulate({ bodies: [{ shape: { radius: 50 }, position: [100, 0], velocity: [200, 0] }], duration: 1 });
    expect(end(tracks[0]).x).toBeCloseTo(300, 1);
    expect(end(tracks[0]).y).toBeCloseTo(1000, 1);
    expect(hits).toEqual([]);
  });

  it('bounces to the height that is left', () => {
    const { tracks: [t], hits } = simulate({ bodies: [{ shape: { radius: 50 }, position: [100, 450], bounce: 0.5 }], walls: [FLOOR], duration: 4 });
    const first = Math.sqrt(0.5);
    expect(hits[0].time).toBeCloseTo(first, 3);
    expect(hits[0]).toMatchObject({ body: 0, other: null });
    expect(hits[0].y).toBeCloseTo(1000, 0);
    expect(hits[0].speed).toBeCloseTo(2000 * first, 0);
    // a quarter of the height each time
    expect(950 - at(t, first * 1.5).y).toBeCloseTo(125, 0);
    expect(950 - at(t, first * 2.25).y).toBeCloseTo(31.25, 0);
    expect(Math.max(...t.y)).toBeLessThan(950.2);
    expect(end(t).y).toBeCloseTo(950, 0);
  });

  it('throws a box that lands flat straight up again', () => {
    const { tracks: [t], hits } = simulate({ bodies: [{ shape: box(100), position: [500, 100], bounce: 0.5 }], walls: [FLOOR], duration: 4 });
    expect(hits.length).toBeGreaterThan(3);
    expect(Math.max(...t.angle.map(Math.abs))).toBeLessThan(0.005);
    expect(Math.max(...t.x.map((x) => Math.abs(x - 500)))).toBeLessThan(2);
  });

  it('slides until friction has stopped it, also over the seams of a line', () => {
    const push = { shape: box(60), position: [0, 970] as Vec2, velocity: [800, 0] as Vec2, friction: 0.2, bounce: 0 };
    const plain = simulate({ bodies: [push], walls: [FLOOR], duration: 4 });
    expect(end(plain.tracks[0]).x).toBeGreaterThan(780);
    expect(end(plain.tracks[0]).x).toBeLessThan(820);
    const pieces = Array.from({ length: 30 }, (_, k): BodySpec => ({ shape: box(50, 20), position: [k * 50 - 100, 1010], fixed: true, piece: { of: 1, along: [1, 0], before: k ? 0 : 1, after: k < 29 ? 0 : 1 } }));
    const line = simulate({ bodies: [push, ...pieces], duration: 4 });
    expect(end(line.tracks[0]).x).toBeCloseTo(end(plain.tracks[0]).x, -1);
    expect(line.hits).toEqual([]);
    expect(Math.abs(end(line.tracks[0]).angle)).toBeLessThan(0.01);
  });

  it('piles things up and brings them to rest', () => {
    const bodies = Array.from({ length: 8 }, (_, k): BodySpec => ({ shape: box(100), position: [500, 940 - k * 101] }));
    const { tracks } = simulate({ bodies, walls: [FLOOR], duration: 5 });
    tracks.forEach((t, k) => {
      expect(Math.abs(end(t).x - 500)).toBeLessThan(8);
      expect(Math.abs(end(t).y - (950 - k * 100))).toBeLessThan(8);
      // at rest nothing more is recorded
      expect(t.times[t.times.length - 1]).toBeLessThan(4);
    });
  });

  it('gives the same movement every time', () => {
    const world = () => simulate({ bodies: Array.from({ length: 20 }, (_, k) => ({ shape: k % 2 ? box(60) : { radius: 30 }, position: [500 + (k % 5) * 40, k * -50] as Vec2, spin: k })), walls: [FLOOR], duration: 3 });
    expect(world()).toEqual(world());
  });

  it('holds what is linked: stiff, on a string, on a spring', () => {
    const length = (t: Track, from: Vec2) => t.x.map((x, k) => Math.hypot(x - from[0], t.y[k] - from[1]));
    const stiff = simulate({ bodies: [{ shape: { radius: 20 }, position: [800, 100] }], links: [{ a: 0, b: [500, 100] }], duration: 4 }).tracks[0];
    expect(Math.max(...length(stiff, [500, 100]))).toBeLessThan(301);
    expect(Math.min(...length(stiff, [500, 100]))).toBeGreaterThan(299);
    const string = simulate({ bodies: [{ shape: { radius: 20 }, position: [500, 150] }], links: [{ a: 0, b: [500, 100], length: 200, slack: true }], duration: 3 }).tracks[0];
    expect(Math.max(...string.y)).toBeLessThan(301);
    expect(end(string).y).toBeCloseTo(300, 0);
    // a spring of 2 swings per second hangs through by g / (2 pi f)^2
    const spring = simulate({ bodies: [{ shape: { radius: 20 }, position: [500, 300] }], links: [{ a: 0, b: [500, 100], spring: 2 }], drag: 3, duration: 8 }).tracks[0];
    expect(end(spring).y).toBeCloseTo(300 + 2000 / (4 * Math.PI) ** 2, 0);
  });

  it('knows when bodies come, are let go and leave', () => {
    const { tracks, hits } = simulate({
      bodies: [
        { shape: box(200, 20), position: [500, 600], fixed: true, leaves: 1.5 },
        { shape: { radius: 20 }, position: [500, 570], bounce: 0 },
        { shape: { radius: 20 }, position: [900, 100], enters: 1 },
        { shape: { radius: 20 }, position: [100, 100], released: 1, course: (time) => ({ position: [100 + 300 * time, 100], angle: time }) },
      ],
      duration: 2,
    });
    expect(tracks[0].times).toEqual([]);
    expect(at(tracks[1], 1.5).y).toBeCloseTo(570, 0);
    expect(at(tracks[1], 2).y).toBeGreaterThan(800);
    expect(tracks[2].times[0]).toBeCloseTo(1, 5);
    expect(at(tracks[2], 1.5).y).toBeCloseTo(350, 0);
    // on with the speed of its own way
    expect(tracks[3].times[0]).toBeCloseTo(1, 5);
    expect(at(tracks[3], 1.5).x).toBeCloseTo(550, 0);
    expect(at(tracks[3], 1.5).angle).toBeCloseTo(1.5, 2);
    expect(hits.every((h) => h.body === 1 && h.other === 0)).toBe(true);
  });

  it('lets bodies out of each other that begin at the same place', () => {
    const drops = (when: (i: number) => Partial<BodySpec>) =>
      simulate({ bodies: Array.from({ length: 8 }, (_, i) => ({ shape: i % 2 ? { radius: 30 } : box(60, 60), position: [500, 100] as [number, number], ...when(i) })), duration: 0.6 }).tracks;
    // straight down, whether they wait there or appear there, and also when there is little time between them
    for (const gap of [0.02, 0.15]) {
      for (const tracks of [drops((i) => ({ released: i * gap })), drops((i) => ({ enters: i * gap }))]) {
        tracks.forEach((t, i) => {
          if (i * gap >= 0.6) return;
          expect(end(t).x).toBe(500);
          // up to one step late
          expect(Math.abs(end(t).y - 100 - 1000 * (0.6 - i * gap) ** 2)).toBeLessThan(5);
        });
      }
    }
    // let go at the same time they push each other away, and one that waits below holds what falls onto it
    const pair = simulate({ bodies: [{ shape: { radius: 30 }, position: [500, 100] }, { shape: { radius: 30 }, position: [510, 100] }], gravity: [0, 0], duration: 1 }).tracks;
    expect(end(pair[1]).x - end(pair[0]).x).toBeGreaterThan(59);
    const held = simulate({ bodies: [{ shape: box(60, 60), position: [500, 100] }, { shape: box(60, 60), position: [500, 160], released: 9 }], duration: 1 }).tracks[0];
    expect(end(held).y).toBeCloseTo(100, 0);
  });

  it('stops nothing in front of a wall, and nothing behind it', () => {
    const { tracks } = simulate({ bodies: [{ shape: { radius: 10 }, position: [0, 0], velocity: [20_000, 0], bounce: 0.5 }, { shape: box(4, 400), position: [1000, 0], fixed: true }], gravity: [0, 0], duration: 0.5 });
    expect(Math.max(...tracks[0].x)).toBeGreaterThan(987);
    expect(Math.max(...tracks[0].x)).toBeLessThan(989);
    expect(end(tracks[0]).x).toBeLessThan(0);
  });

  it('can be told to stop', () => {
    let left = 5;
    const alive = () => {
      if (!left--) throw new Error('enough');
    };
    expect(() => simulate({ bodies: [{ shape: { radius: 1 }, position: [0, 0] }], duration: 100, alive })).toThrow('enough');
  });
});

describe('layers as bodies', () => {
  const make = (props: Record<string, PropValue>, change: (l: Layer, comp: Composition) => void = () => {}, comp = createComposition({ width: 1920, height: 1080, duration: 5 })) => {
    const layer = createLayer('shape', comp);
    for (const [k, value] of Object.entries(props)) layer.props[k] = { value };
    change(layer, comp);
    comp.layers.push(layer);
    return { layer, comp, ev: new CompositionEvaluator(null, comp) };
  };

  it('keeps circles round and gives others their outline', () => {
    const { layer, ev } = make({ shape: 'ellipse', size: [100, 100] }, (l) => (l.transform.scale = { value: [2, 2] }));
    expect(layerBody(ev, layer, 0, 1, around)).toMatchObject({ shape: { radius: 100 }, center: [960, 540] });
    const flat = make({ shape: 'ellipse', size: [100, 40] });
    expect('points' in layerBody(flat.ev, flat.layer, 0, 1, around)!.shape).toBe(true);
    const star = make({ shape: 'star', points: 5, outerRadius: 100, innerRadius: 40 });
    const body = layerBody(star.ev, star.layer, 0, 1, around)!;
    expect('points' in body.shape && body.shape.points).toHaveLength(5);
    // as asked
    expect(layerBody(star.ev, star.layer, 0, 1, around, { shape: 'circle', size: 80 })!.shape).toEqual({ radius: 40 });
    const plate = layerBody(star.ev, star.layer, 0, 1, around, { size: [80, 20] })!.shape;
    expect('points' in plate && plate.points).toEqual([[-40, -10], [40, -10], [40, 10], [-40, 10]]);
    expect(layerBody(...((l) => [l.ev, l.layer] as const)(make({}, (l) => (l.type = 'null'))), 0, 1, around)).toBeNull();
  });

  it('is as large as it gets, wherever it is by then', () => {
    const { layer, ev } = make({ shape: 'rectangle', size: [100, 50] }, (l) => {
      l.transform.scale = { value: [0, 0], keyframes: [{ id: 'a', time: 0, value: [0, 0] }, { id: 'b', time: 1, value: [2, 2] }] };
      l.transform.rotation = { value: 0, keyframes: [{ id: 'a', time: 0, value: 90 }, { id: 'b', time: 1, value: 0 }] };
      l.transform.position = { value: [0, 0], keyframes: [{ id: 'a', time: 0, value: [300, 300] }, { id: 'b', time: 1, value: [900, 300] }] };
    });
    const { shape, center } = layerBody(ev, layer, 0, 2, around)!;
    expect(center[0]).toBeCloseTo(300);
    // it stands upright at the beginning
    const xs = 'points' in shape ? shape.points.map((p) => p[0]) : [];
    expect(Math.max(...xs)).toBeCloseTo(50);
  });

  it('follows lines, stays in rings and lands on stars', () => {
    const line = make({ shape: 'path', path: curvePath([[-800, -300], [-400, 100], [0, 200], [400, 100], [800, -300]]) as never, fillEnabled: false, strokeEnabled: true, strokeWidth: 10 });
    const pieces = layerObstacle(line.ev, line.layer, 0, 5, around);
    expect(pieces.length).toBeGreaterThan(50);
    expect(pieces[0].piece!.before).toBe(1);
    expect(pieces[1].piece!.before).toBeLessThan(0.1);
    const fixed = (l: ReturnType<typeof make>): BodySpec[] => layerObstacle(l.ev, l.layer, 0, 5, around).map((b) => ({ shape: b.shape, position: b.center, fixed: true, ...(b.piece && { piece: { ...b.piece, of: 1 } }) }));

    const ramp = simulate({ bodies: [{ shape: { radius: 40 }, position: [260, 260], friction: 0.6 }, ...fixed(line)], duration: 5 });
    // it bounces where it lands, and rolls from then on
    expect(ramp.hits.length).toBeLessThan(8);
    expect(Math.max(...ramp.hits.map((h) => h.time))).toBeLessThan(1);
    expect(Math.max(...ramp.tracks[0].x)).toBeGreaterThan(1450);

    const ring = make({ shape: 'ellipse', size: [800, 800], fillEnabled: false, strokeEnabled: true, strokeWidth: 12 });
    const balls = Array.from({ length: 6 }, (_, k): BodySpec => ({ shape: { radius: 45 }, position: [760 + (k % 3) * 130, 400 + Math.floor(k / 3) * 110] }));
    const inside = simulate({ bodies: [...balls, ...fixed(ring)], duration: 3 });
    for (const t of inside.tracks.slice(0, 6)) expect(Math.max(...t.x.map((x, k) => Math.hypot(x - 960, t.y[k] - 540)))).toBeLessThan(351);

    const star = make({ shape: 'star', points: 5, outerRadius: 300, innerRadius: 120 });
    const caught = simulate({ bodies: [{ shape: { radius: 15 }, position: [1080, 100], bounce: 0 }, ...fixed(star)], duration: 3 });
    // in the notch between two points, which its hull would cover
    expect(end(caught.tracks[0]).y).toBeGreaterThan(400);
    expect(end(caught.tracks[0]).y).toBeLessThan(460);
  });

  it('makes keyframes within a quarter of a pixel, also inside of something that turns and moves', () => {
    const comp = createComposition({ width: 1920, height: 1080, duration: 5 });
    const holder = createLayer('null', comp);
    holder.transform.rotation = { value: 0, keyframes: [{ id: 'a', time: 0, value: 0 }, { id: 'b', time: 3, value: 200 }] };
    holder.transform.scale = { value: [-0.5, 0.5] };
    holder.transform.position = { value: [0, 0], keyframes: [{ id: 'a', time: 0, value: [700, 300] }, { id: 'b', time: 3, value: [1200, 500] }] };
    comp.layers.push(holder);
    const { layer, ev } = make({ shape: 'rectangle', size: [120, 60] }, (l) => {
      l.parentId = holder.id;
      l.startTime = 0.25;
      l.stretch = 2;
      l.transform.anchor = { value: [30, -20] };
      l.transform.position = { value: [10, 20] };
    }, comp);
    const body = layerBody(ev, layer, 0.5, 3, around)!;
    const { tracks: [t] } = simulate({ bodies: [{ shape: body.shape, position: body.center, velocity: [300, -200], spin: 3, bounce: 0 }], walls: [FLOOR], duration: 2.5 });
    const frames = layerFrames(ev, ev, layer, body, t, 0.5, 3);
    layer.separatePosition = true;
    layer.transform.positionX = { value: 0, keyframes: frames.x };
    layer.transform.positionY = { value: 0, keyframes: frames.y };
    layer.transform.rotation = { value: 0, keyframes: frames.rotation };
    const now = new CompositionEvaluator(null, comp);
    const way = layerCourse(now, layer, body);
    // it comes to rest before the end, but what it is in goes on
    expect(t.times[t.times.length - 1]).toBeLessThan(2.3);
    for (let time = 0; time < 2.5; time += 0.037) {
      const { position, angle } = way(0.5 + time);
      const { x, y, angle: turned } = at(t, time);
      expect(Math.hypot(position[0] - x, position[1] - y)).toBeLessThan(0.8);
      expect(Math.abs(angle - turned)).toBeLessThan(0.02);
    }
    expect(frames.y.length).toBeLessThan(60);
    expect(evaluateProp(layer.transform.rotation, frames.rotation[0].time, 'number')).toBeCloseTo(0, 1);
  });
});
