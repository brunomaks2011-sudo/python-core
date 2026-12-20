/** Math for viewer manipulation: converting screen drags into property values. */
import { CompositionEvaluator, Mat, findLayer, type Composition, type Layer, type Mat2D, type Vec2 } from '@nexus/core';
import { engineHost } from '../services/engineHost';
import { useDoc } from '../state/doc';

export interface LayerDragState {
  id: string;
  layer: Layer;
  /** Layer render matrix (layer space → comp space). */
  matrix: Mat2D;
  inverse: Mat2D;
  /** Comp space → parent space (vectors). */
  parentInverse: Mat2D;
  position: Vec2;
  anchor: Vec2;
  scale: Vec2;
  rotation: number;
  anchorComp: Vec2;
  separate: boolean;
}

export function evaluator(comp: Composition): CompositionEvaluator {
  return new CompositionEvaluator(useDoc.getState().project, comp, { expressions: engineHost.expressions.resolver });
}

export function dragState(comp: Composition, layerId: string, time: number): LayerDragState | null {
  const layer = findLayer(comp, layerId);
  if (!layer) return null;
  const ev = evaluator(comp);
  const tr = ev.transform(layer, time);
  const matrix = ev.renderMatrix(layer, time);
  const local = ev.localMatrix(layer, time, tr);
  const parent = Mat.multiply(matrix, Mat.invert(local));
  return {
    id: layerId,
    layer,
    matrix,
    inverse: Mat.invert(matrix),
    parentInverse: Mat.invert(parent),
    position: [...tr.position] as Vec2,
    anchor: [...tr.anchor] as Vec2,
    scale: [...tr.scale] as Vec2,
    rotation: tr.rotation,
    anchorComp: Mat.apply(matrix, tr.anchor),
    separate: !!layer.separatePosition,
  };
}

/** Values to write for moving a layer by a comp-space delta. */
export function movedPosition(s: LayerDragState, delta: Vec2): Array<[string, number | Vec2]> {
  const d = Mat.applyVector(s.parentInverse, delta);
  const pos: Vec2 = [round(s.position[0] + d[0]), round(s.position[1] + d[1])];
  return s.separate ? [['transform.positionX', pos[0]], ['transform.positionY', pos[1]]] : [['transform.position', pos]];
}

/** Scale so that `startPt` (comp) follows `pt`, around the anchor. axis: 'x' | 'y' | 'xy'. */
export function scaledValue(s: LayerDragState, startPt: Vec2, pt: Vec2, axis: 'x' | 'y' | 'xy', uniform: boolean): Vec2 {
  const ls = Mat.apply(s.inverse, startPt);
  const lp = Mat.apply(s.inverse, pt);
  const a = s.anchor;
  const ratio = (i: 0 | 1) => {
    const den = ls[i] - a[i];
    return Math.abs(den) < 1e-6 ? 1 : (lp[i] - a[i]) / den;
  };
  let rx = axis === 'y' ? 1 : ratio(0);
  let ry = axis === 'x' ? 1 : ratio(1);
  if (uniform) {
    const r = axis === 'x' ? rx : axis === 'y' ? ry : Math.abs(rx - 1) > Math.abs(ry - 1) ? rx : ry;
    rx = r;
    ry = r;
  }
  return [round(s.scale[0] * rx, 1e4), round(s.scale[1] * ry, 1e4)];
}

export function rotatedValue(s: LayerDragState, startPt: Vec2, pt: Vec2, snap: boolean): number {
  const a0 = Math.atan2(startPt[1] - s.anchorComp[1], startPt[0] - s.anchorComp[0]);
  const a1 = Math.atan2(pt[1] - s.anchorComp[1], pt[0] - s.anchorComp[0]);
  let deg = s.rotation + ((a1 - a0) * 180) / Math.PI;
  // keep continuity across the ±180 wrap
  if (snap) deg = Math.round(deg / 15) * 15;
  return round(deg, 100);
}

/** Move the anchor point without moving the content. */
export function anchorMoved(s: LayerDragState, delta: Vec2): Array<[string, number | Vec2]> {
  const dl = Mat.applyVector(s.inverse, delta);
  const anchor: Vec2 = [round(s.anchor[0] + dl[0]), round(s.anchor[1] + dl[1])];
  return [['transform.anchor', anchor], ...movedPosition(s, delta)];
}

export function round(v: number, k = 100): number {
  return Math.round(v * k) / k;
}

export function quadCenter(q: Vec2[]): Vec2 {
  return [(q[0][0] + q[2][0]) / 2, (q[0][1] + q[2][1]) / 2];
}

export function lerpV(a: Vec2, b: Vec2, t: number): Vec2 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
