import type * as THREE_NS from 'three';
import { Space, degToRad, type Mat4, type Vec2, type Vec3 } from '@nexus/core';

export interface SceneCamera {
  /** From the camera to the scene: x to the right, y up, looking along -z. */
  matrix: Mat4;
  /** Angle of view from top to bottom, in degrees. */
  fov: number;
  /** Size of the picture in pixels of the layer. */
  size: Vec2;
  /** What is closer than this cannot be seen. */
  near: number;
}

/** What is seen at a point of the picture lies on this line. */
export interface Sight {
  from: Vec3;
  /** Length 1. */
  along: Vec3;
}

/** Where an object of the scene is. */
export interface ObjectPlace {
  /** From the object to the scene. */
  matrix: Mat4;
  /** From the space that its position is given in to the scene. */
  parent: Mat4;
  /** The axes in the scene around which each of the three numbers of its rotation turns it. */
  turns: [Vec3, Vec3, Vec3];
  /** Its smallest and largest corner, in its own space. Lights and groups have none. */
  box: [Vec3, Vec3] | null;
  /** Lights that shine at something: where that is in the scene. */
  target: Vec3 | null;
}

/** For tools that work on the picture of a 3D scene. Everything is as it was drawn last. */
export interface SceneTools {
  view: SceneView;
  /** The object that is in front at a point of the layer, and the point of the scene that is seen there. */
  pick(point: Vec2): { id: string; at: Vec3 } | null;
  place(objectId: string): ObjectPlace | null;
}

/** Where the points of a 3D scene are in its picture. Points of the picture are layer points: [0, 0] is its center. */
export class SceneView {
  readonly at: Vec3;
  private readonly right: Vec3;
  private readonly up: Vec3;
  /** Points at who is looking. */
  readonly back: Vec3;
  private readonly near: number;
  /** Size in layer pixels of something that is 1 large and 1 away. */
  private readonly focus: number;

  constructor({ matrix, fov, size, near }: SceneCamera) {
    this.right = Space.normalize(Space.column(matrix, 0));
    this.up = Space.normalize(Space.column(matrix, 1));
    this.back = Space.normalize(Space.column(matrix, 2));
    this.at = Space.column(matrix, 3);
    this.near = near;
    this.focus = size[1] / 2 / Math.tan(degToRad(fov) / 2);
  }

  /** How far a point is in front of the camera. */
  depth(p: Vec3): number {
    return -Space.dot(Space.sub(p, this.at), this.back);
  }

  /** Null for what is behind the camera. */
  project(p: Vec3): Vec2 | null {
    const depth = this.depth(p);
    return depth < this.near ? null : this.shown(p, depth);
  }

  /** The part of a line that is in front of the camera. */
  line(a: Vec3, b: Vec3): [Vec2, Vec2] | null {
    const [da, db] = [this.depth(a), this.depth(b)];
    if (da < this.near && db < this.near) return null;
    const cut = (): Vec3 => Space.add(a, Space.scale(Space.sub(b, a), (this.near - da) / (db - da)));
    return [da < this.near ? this.shown(cut(), this.near) : this.shown(a, da), db < this.near ? this.shown(cut(), this.near) : this.shown(b, db)];
  }

  sight([x, y]: Vec2): Sight {
    const side = Space.add(Space.scale(this.right, x / this.focus), Space.scale(this.up, -y / this.focus));
    return { from: this.at, along: Space.normalize(Space.sub(side, this.back)) };
  }

  /** How large a pixel of the layer is at a point of the scene. */
  pixel(p: Vec3): number {
    return Math.max(this.near, this.depth(p)) / this.focus;
  }

  private shown(p: Vec3, depth: number): Vec2 {
    const v = Space.sub(p, this.at);
    return [(Space.dot(v, this.right) * this.focus) / depth, (-Space.dot(v, this.up) * this.focus) / depth];
  }
}

/** `isOther`: objects that follow this one, but stand for themselves. */
export function placeOf(T: typeof THREE_NS, object: THREE_NS.Object3D, isOther: (o: THREE_NS.Object3D) => boolean = () => false): ObjectPlace {
  const parent = [...(object.parent?.matrixWorld ?? new T.Matrix4()).elements];
  // three.js turns around z first, then around y, then around x
  const { x, y } = object.rotation;
  const axes: Vec3[] = [
    [1, 0, 0],
    [0, Math.cos(x), Math.sin(x)],
    [Math.sin(y), -Math.sin(x) * Math.cos(y), Math.cos(x) * Math.cos(y)],
  ];
  const box = new T.Box3();
  const toObject = new T.Matrix4().copy(object.matrixWorld).invert();
  const add = (o: THREE_NS.Object3D) => {
    const { geometry } = o as THREE_NS.Mesh;
    if (geometry) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      box.union(geometry.boundingBox!.clone().applyMatrix4(new T.Matrix4().multiplyMatrices(toObject, o.matrixWorld)));
    }
    for (const c of o.children) if (!isOther(c)) add(c);
  };
  add(object);
  const target = (object as THREE_NS.DirectionalLight).target as THREE_NS.Object3D | undefined;
  return {
    matrix: [...object.matrixWorld.elements],
    parent,
    turns: axes.map((a) => Space.normalize(Space.vector(parent, a))) as ObjectPlace['turns'],
    box: box.isEmpty() ? null : [box.min.toArray(), box.max.toArray()],
    target: target ? target.position.toArray() : null,
  };
}
