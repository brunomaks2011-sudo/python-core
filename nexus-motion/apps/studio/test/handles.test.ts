import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Mat, Space, degToRad, type Vec2, type Vec3 } from '@nexus/core';
import { SceneView, placeOf } from '../../../packages/engine/src/three/SceneView';
import { ARROW, RING, SQUARE, axisOf, middle, panned, pixelAt, pull, type Handle } from '../src/viewer/handles';

const SIZE: Vec2 = [1280, 720];
const camera = new THREE.PerspectiveCamera(45, SIZE[0] / SIZE[1], 0.05, 2000);
camera.position.set(2.5, 2.4, 7);
camera.lookAt(0, 0, 0);
camera.updateMatrixWorld();
const view = new SceneView({ matrix: camera.matrixWorld.elements, fov: 45, size: SIZE, near: 0.05 });

interface Values extends Record<string, unknown> {
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
}

/** An object as the engine makes it. */
function thing(values: Values, parent = new THREE.Group()) {
  const object = new THREE.Object3D();
  const set = (v: Values) => {
    object.position.set(...v.position);
    object.rotation.set(...(v.rotation.map(degToRad) as Vec3));
    object.scale.set(...v.scale);
    parent.updateMatrixWorld(true);
    return placeOf(THREE, object);
  };
  parent.add(object);
  return { set, place: set(values) };
}

const turnedParent = () => {
  const g = new THREE.Group();
  g.position.set(-0.6, 0.3, 0.2);
  g.rotation.set(0.5, -0.7, 0.25);
  g.scale.setScalar(1.4);
  return g;
};
const mirroredParent = () => {
  const g = new THREE.Group();
  g.scale.set(-1, 1, 1);
  g.rotation.set(0, 0.3, 0);
  return g;
};

const VALUES: Values = { position: [0.8, -0.4, 0.5], rotation: [25, 200, -40], scale: [1.2, 0.8, 1] };

/** What was grabbed of the object has to stay under the pointer, give or take some pixels. */
function follows(values: Values, parent: THREE.Group, handle: Handle, grab: Vec3, to: Vec3, off = 0.1): Vec3 {
  const { set, place } = thing(values, parent);
  const px = pixelAt(view, place, Mat.identity(), 1);
  const drag = pull(handle, view, place, values, view.project(grab)!, px, handle.move === 'free' ? grab : undefined)!;
  // a pointer comes in steps
  let value: Vec3 | null = null;
  for (let i = 1; i <= 8; i++) value = drag.at(view.project(between(grab, to, i / 8, handle, place))!, false);
  const matrix = (p: typeof place) => new THREE.Matrix4().fromArray(p.matrix as number[]);
  const own = new THREE.Vector3(...grab).applyMatrix4(matrix(place).invert());
  const after = own.applyMatrix4(matrix(set({ ...values, [drag.prop]: value })));
  const [a, b] = [view.project(after.toArray())!, view.project(to)!];
  expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(off);
  return value!;
}

/** Points on the way: straight, or around the axis of a ring. */
function between(a: Vec3, b: Vec3, t: number, handle: Handle, place: ReturnType<typeof placeOf>): Vec3 {
  if (handle.move !== 'rotation') return Space.add(a, Space.scale(Space.sub(b, a), t));
  const at = middle(place);
  const [u, v] = [Space.sub(a, at), Space.sub(b, at)];
  const n = place.turns[handle.axis];
  const angle = Math.atan2(Space.dot(n, Space.cross(u, v)), Space.dot(u, v));
  return around(a, at, n, angle * t);
}

const around = (p: Vec3, at: Vec3, axis: Vec3, angle: number): Vec3 =>
  Space.add(at, new THREE.Vector3(...Space.sub(p, at)).applyAxisAngle(new THREE.Vector3(...axis), angle).toArray() as Vec3);

describe.each([
  ['in the scene', () => new THREE.Group()],
  ['in a turned group', turnedParent],
  ['in a mirrored group', mirroredParent],
])('handles of a 3D object %s', (_, parent) => {
  const { place } = thing(VALUES, parent());
  const px = pixelAt(view, place, Mat.identity(), 1);
  const at = middle(place);
  const others = (now: Vec3, before: Vec3, i: number) => now.forEach((n, j) => j !== i && expect(n).toBe(before[j]));

  it.each([0, 1, 2] as const)('arrow %i changes one number of the position', (axis) => {
    const grab = Space.add(at, Space.scale(axisOf(place, 'position', axis), ARROW * px));
    const to = Space.add(grab, Space.scale(axisOf(place, 'position', axis), 0.9));
    const v = follows(VALUES, parent(), { move: 'position', axis }, grab, to);
    others(v, VALUES.position, axis);
    expect(v[axis]).toBeGreaterThan(VALUES.position[axis]);
  });

  it.each([0, 1, 2] as const)('square %i changes one number of the scale', (axis) => {
    const way = Space.scale(axisOf(place, 'scale', axis), SQUARE * px);
    const v = follows(VALUES, parent(), { move: 'scale', axis }, Space.add(at, way), Space.add(at, Space.scale(way, 1.6)));
    others(v, VALUES.scale, axis);
    expect(v[axis]).toBeCloseTo(VALUES.scale[axis] * 1.6, 2);
  });

  it.each([0, 1, 2] as const)('ring %i changes one number of the rotation', (axis) => {
    const n = place.turns[axis];
    const look = Space.normalize(Space.sub(view.at, at));
    const front = Space.normalize(Space.sub(look, Space.scale(n, Space.dot(look, n))));
    const grab = Space.add(at, Space.scale(front, RING * px));
    // a ring that is seen from the side is a line: there the way along it counts
    const flat = Math.abs(Space.dot(look, n)) < 0.2;
    const v = follows(VALUES, parent(), { move: 'rotation', axis }, grab, around(grab, at, n, 0.9), flat ? 4 : 0.5);
    others(v, VALUES.rotation, axis);
    expect(Math.abs(Math.abs(v[axis] - VALUES.rotation[axis]) - (0.9 * 180) / Math.PI)).toBeLessThan(flat ? 10 : 0.5);
  });

  it('follows the pointer when it is dragged itself', () => {
    const grab = Space.add(at, [0.2, 0.1, 0.4]);
    const [right, up] = [Space.column(camera.matrixWorld.elements, 0), Space.column(camera.matrixWorld.elements, 1)];
    follows(VALUES, parent(), { move: 'free' }, grab, Space.add(grab, Space.add(Space.scale(right, 1.1), Space.scale(up, -0.6))));
  });
});

describe('handles of 3D objects', () => {
  const start: Values = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 2, 3] };
  const { place } = thing(start);
  const px = pixelAt(view, place, Mat.identity(), 1);

  it('turns more than once around', () => {
    const grab: Vec3 = [0, 0, RING * px];
    const drag = pull({ move: 'rotation', axis: 1 }, view, place, start, view.project(grab)!, px)!;
    let v: Vec3 | null = null;
    for (let i = 1; i <= 50; i++) v = drag.at(view.project(around(grab, [0, 0, 0], [0, 1, 0], (i / 50) * Math.PI * 5))!, false);
    expect(v).toEqual([0, 900, 0]);
  });

  it('turns by the way along a ring that is seen from the side', () => {
    // the camera looks along the x axis: the ring around y is a line
    const side = new THREE.PerspectiveCamera(45, SIZE[0] / SIZE[1], 0.05, 2000);
    side.position.set(8, 0, 0);
    side.lookAt(0, 0, 0);
    side.updateMatrixWorld();
    const flat = new SceneView({ matrix: side.matrixWorld.elements, fov: 45, size: SIZE, near: 0.05 });
    const drag = pull({ move: 'rotation', axis: 1 }, flat, place, start, [0, 0], pixelAt(flat, place, Mat.identity(), 1))!;
    const v = drag.at([RING, 0], false)!;
    expect(Math.abs(v[1])).toBeCloseTo(180 / Math.PI, 0);
    // its front moves to the right, like the pointer: +y turns z towards x, and x away from us to -z, which is right
    expect(v[1]).toBeGreaterThan(0);
  });

  it('snaps to steps of 15 degrees, and scales all three numbers together', () => {
    const turn = pull({ move: 'rotation', axis: 2 }, view, place, { ...start, rotation: [0, 0, 8] }, view.project([RING * px, 0, 0])!, px)!;
    expect(turn.at(view.project(around([RING * px, 0, 0], [0, 0, 0], [0, 0, 1], degToRad(41)))!, true)).toEqual([0, 0, 45]);
    const grab: Vec3 = [SQUARE * px, 0, 0];
    const scale = pull({ move: 'scale', axis: 0 }, view, place, start, view.project(grab)!, px)!;
    expect(scale.at(view.project([SQUARE * px * 1.5, 0, 0])!, true)).toEqual([1.5, 3, 4.5]);
    expect(scale.at(view.project([-SQUARE * px * 3, 0, 0])!, false)).toEqual([0.01, 2, 3]);
  });

  it('keeps to one direction with Shift', () => {
    const drag = pull({ move: 'free' }, view, place, start, [0, 0], px)!;
    const right = Space.column(camera.matrixWorld.elements, 0);
    const v = drag.at([80, 30], true)!;
    expect(Space.length(Space.cross(Space.normalize(v), right))).toBeLessThan(0.01);
  });

  it('does not offer an arrow that points at the viewer', () => {
    const along = thing({ ...start, position: [2.5, 2.4, 5] });
    const front = new THREE.PerspectiveCamera(45, SIZE[0] / SIZE[1], 0.05, 2000);
    front.position.set(2.5, 2.4, 10);
    front.updateMatrixWorld();
    const straight = new SceneView({ matrix: front.matrixWorld.elements, fov: 45, size: SIZE, near: 0.05 });
    expect(pull({ move: 'position', axis: 2 }, straight, along.place, start, [0, 0], 0.01)).toBeNull();
  });

  it('aims a light, and moves the camera with what it looks at', () => {
    const light = new THREE.DirectionalLight();
    light.position.set(2, 3, 1);
    light.target.position.set(0, 0, 0);
    light.updateMatrixWorld();
    const drag = pull({ move: 'target' }, view, placeOf(THREE, light), { target: [0, 0, 0] }, [0, 0], px)!;
    expect(drag.prop).toBe('target');
    const [x, y] = view.project(drag.at([120, -40], false)!)!;
    expect([Math.round(x), Math.round(y)]).toEqual([120, -40]);

    const moved = panned(view, [2.5, 2.4, 7], [0, 0, 0], [0, 0])([100, 50])!;
    const way = Space.sub(moved[1], [0, 0, 0]);
    Space.sub(moved[0], [2.5, 2.4, 7]).forEach((n, i) => expect(n).toBeCloseTo(way[i], 2));
    // what was in the middle of the picture is now under the pointer
    const after = camera.clone();
    after.position.set(...moved[0]);
    after.updateMatrixWorld();
    const seen = new SceneView({ matrix: after.matrixWorld.elements, fov: 45, size: SIZE, near: 0.05 }).project([0, 0, 0])!;
    expect(seen[0]).toBeCloseTo(100, 0);
    expect(seen[1]).toBeCloseTo(50, 0);
  });
});
