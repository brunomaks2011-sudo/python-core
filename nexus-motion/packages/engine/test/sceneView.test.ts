import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Space, type Vec2, type Vec3 } from '@nexus/core';
import { SceneView, placeOf } from '../src/three/SceneView';

const SIZE: Vec2 = [1280, 720];

function camera(at: Vec3, target: Vec3, roll = 0) {
  const c = new THREE.PerspectiveCamera(45, SIZE[0] / SIZE[1], 0.05, 2000);
  c.position.set(...at);
  c.lookAt(...target);
  c.rotateZ(roll);
  c.updateMatrixWorld();
  return { three: c, view: new SceneView({ matrix: c.matrixWorld.elements, fov: c.fov, size: SIZE, near: c.near }) };
}

const close = (a: number[] | null, b: number[], digits = 6) => {
  expect(a).not.toBeNull();
  a!.forEach((n, i) => expect(n).toBeCloseTo(b[i], digits));
};

describe('the view of a 3D scene', () => {
  const { three, view } = camera([3, 2.5, 7], [0.5, 0.2, -1], 0.3);

  it('finds the points where three.js draws them', () => {
    for (const p of [[0.5, 0.2, -1], [2, 1, 0], [-3, -1, 2], [0, 4, -20]] as Vec3[]) {
      const ndc = new THREE.Vector3(...p).project(three);
      close(view.project(p), [(ndc.x * SIZE[0]) / 2, (-ndc.y * SIZE[1]) / 2], 4);
    }
    close(view.project([0.5, 0.2, -1]), [0, 0], 4);
  });

  it('looks from a point of the picture back into the scene', () => {
    const p: Vec3 = [-1.2, 0.8, 1.5];
    const { from, along } = view.sight(view.project(p)!);
    close(from, [3, 2.5, 7]);
    const way = Space.sub(p, from);
    close(Space.cross(along, Space.normalize(way)), [0, 0, 0]);
    expect(Space.dot(along, way)).toBeGreaterThan(0);
  });

  it('knows how large a pixel is', () => {
    const p: Vec3 = [1, 0, 0];
    const right = Space.normalize(Space.column(three.matrixWorld.elements, 0));
    const [a, b] = [view.project(p)!, view.project(Space.add(p, Space.scale(right, view.pixel(p))))!];
    expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeCloseTo(1, 6);
  });

  it('cuts off what is behind the camera', () => {
    const front = view.sight([200, 100]);
    const seen = Space.add(front.from, Space.scale(front.along, 5));
    const behind = Space.sub(front.from, Space.scale(view.back, -3));
    expect(view.project(behind)).toBeNull();
    expect(view.line(behind, Space.add(behind, [1, 0, 0]))).toBeNull();
    close(view.line(seen, behind)![0], [200, 100], 4);
    const back = view.line(behind, seen)!;
    close(back[1], [200, 100], 4);
    expect(back[0].every(Number.isFinite)).toBe(true);
  });
});

describe('the place of an object', () => {
  const scene = new THREE.Scene();
  const group = new THREE.Group();
  group.position.set(1, 2, 3);
  group.rotation.set(0.4, -0.9, 0.2);
  group.scale.setScalar(2);
  const box = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 6));
  box.position.set(0.5, 0, 0);
  box.rotation.set(0.3, 2.2, -0.7);
  const other = new THREE.Mesh(new THREE.BoxGeometry(50, 50, 50));
  scene.add(group.add(box.add(other)));
  scene.updateMatrixWorld();

  it('measures the object itself, not what follows it', () => {
    const place = placeOf(THREE, box, (o) => o === other);
    close(place.box![0], [-1, -2, -3]);
    close(place.box![1], [1, 2, 3]);
    close(placeOf(THREE, box).box![1], [25, 25, 25]);
    close(Space.column(place.matrix, 3), new THREE.Vector3(0.5, 0, 0).applyMatrix4(group.matrixWorld).toArray());
    expect(placeOf(THREE, group, () => true).box).toBeNull();
  });

  it('knows the axis of each number of the rotation', () => {
    const { turns } = placeOf(THREE, box);
    const before = box.matrixWorld.clone();
    (['x', 'y', 'z'] as const).forEach((key, i) => {
      box.rotation[key] += 1e-4;
      scene.updateMatrixWorld();
      const turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(box.matrixWorld).multiply(new THREE.Matrix4().extractRotation(before).invert()));
      close([turn.x, turn.y, turn.z].map((n) => n / Math.sin(0.5e-4)), turns[i], 3);
      box.rotation[key] -= 1e-4;
    });
    scene.updateMatrixWorld();
  });

  it('tells where a light shines', () => {
    const light = new THREE.DirectionalLight();
    light.target.position.set(1, 0, -2);
    expect(placeOf(THREE, light)).toMatchObject({ target: [1, 0, -2], box: null });
    expect(placeOf(THREE, new THREE.PointLight()).target).toBeNull();
  });
});
