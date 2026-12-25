/**
 * What can be taken hold of in a 3D layer: icons of the lights and groups, which have no
 * picture of their own, and the box and the handles of the selected object.
 */
import type { ReactNode } from 'react';
import { Mat, Space, type Layer, type Mat2D, type Vec2, type Vec3 } from '@nexus/core';
import type { ObjectPlace, SceneTools } from '@nexus/engine';
import { OBJECT_ICONS } from '../components/icons';
import { ARROW, RING, SQUARE, axisOf, middle, pixelAt, type Handle } from './handles';

const COLORS = ['#ff5c6c', '#3ddc97', '#4f8bff'];
const AXES = ['X', 'Y', 'Z'];
const EDGES = [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]];

interface Props {
  layer: Layer;
  scene: SceneTools;
  /** From the layer to the composition. */
  matrix: Mat2D;
  toScreen: (p: Vec2) => Vec2;
  zoom: number;
  /** The selected object. */
  selected: string | null;
  tool: 'select' | 'rotate';
  /** The handle that is being pulled. */
  held: Handle | null;
}

export function SceneOverlay({ layer, scene, matrix, toScreen, zoom, selected, tool, held }: Props) {
  const { view } = scene;
  const onScreen = (p: Vec2) => toScreen(Mat.apply(matrix, p));
  const show = (p: Vec3): Vec2 | null => {
    const q = view.project(p);
    return q && onScreen(q);
  };
  const line = (a: Vec3, b: Vec3): [Vec2, Vec2] | null => {
    const q = view.line(a, b);
    return q && [onScreen(q[0]), onScreen(q[1])];
  };

  const icons = (layer.objects ?? [])
    .filter((o) => o.kind === 'group' || o.kind.endsWith('Light'))
    .map((o) => {
      const place = scene.place(o.id);
      const at = place && show(middle(place));
      if (!at) return null;
      const Icon = OBJECT_ICONS[o.kind];
      const on = o.id === selected;
      return (
        <g key={o.id} className="handle" data-handle={`object:${layer.id}:${o.id}:free`} style={{ cursor: 'pointer' }} opacity={o.visible ? 1 : 0.45}>
          <title>{o.name}</title>
          <circle cx={at[0]} cy={at[1]} r={11} fill="#0b0d12" fillOpacity={0.8} stroke={on ? '#00e5ff' : 'rgba(255,255,255,0.35)'} strokeWidth={1.2} />
          <Icon x={at[0] - 7} y={at[1] - 7} width={14} height={14} color={on ? '#00e5ff' : '#d9dee8'} />
        </g>
      );
    });

  const object = layer.objects?.find((o) => o.id === selected);
  const place = object ? scene.place(object.id) : null;
  if (!object || !place) return <g>{icons}</g>;

  const at = middle(place);
  const c = show(at);
  const px = pixelAt(view, place, matrix, zoom);
  const isLight = object.kind.endsWith('Light');
  const name = (h: Handle) => `object:${layer.id}:${object.id}:${h.move}${'axis' in h ? `:${h.axis}` : ''}`;
  const grip = (h: Handle, title: string, cursor: string, children: ReactNode) => {
    const other = held && (held.move !== h.move || ('axis' in held && 'axis' in h && held.axis !== h.axis));
    return (
      <g key={name(h)} className="grip" data-handle={name(h)} style={{ cursor }} opacity={other ? 0.25 : undefined}>
        <title>{title}</title>
        {children}
      </g>
    );
  };

  const handles: ReactNode[] = [];
  if (c && !layer.locked) {
    if (!isLight) {
      ([0, 1, 2] as const).forEach((i) => {
        const pts = ring(place, i, view.at, RING * px).map(show).filter((p): p is Vec2 => !!p);
        const d = `M${pts.map((p) => p.join(',')).join('L')}`;
        // from the side it is a line, which lies across the arrows
        const flat = Math.abs(Space.dot(place.turns[i], Space.normalize(Space.sub(view.at, at)))) < 0.1;
        handles.push(
          grip({ move: 'rotation', axis: i }, `${AXES[i]} rotation (Shift: steps of 15°)`, 'grab', (
            <>
              <path className="shown" d={d} stroke={COLORS[i]} strokeOpacity={flat ? 0.35 : undefined} />
              <path className="reach" d={d} />
            </>
          )),
        );
      });
    }
    if (tool === 'select') {
      ([0, 1, 2] as const).forEach((i) => {
        const tip = show(Space.add(at, Space.scale(axisOf(place, 'position', i), ARROW * px)));
        const [dx, dy] = tip ? [tip[0] - c[0], tip[1] - c[1]] : [0, 0];
        const len = Math.hypot(dx, dy);
        // it points at the viewer or away
        if (!tip || len < 16) return;
        const [ux, uy] = [dx / len, dy / len];
        handles.push(
          grip({ move: 'position', axis: i }, `${AXES[i]} position`, 'move', (
            <>
              <path className="shown" d={`M${c[0]},${c[1]}L${tip[0] - ux * 9},${tip[1] - uy * 9}`} stroke={COLORS[i]} />
              <polygon points={`${tip} ${tip[0] - ux * 12 - uy * 5},${tip[1] - uy * 12 + ux * 5} ${tip[0] - ux * 12 + uy * 5},${tip[1] - uy * 12 - ux * 5}`} fill={COLORS[i]} pointerEvents="all" />
              <path className="reach" d={`M${c[0] + ux * 12},${c[1] + uy * 12}L${tip}`} />
            </>
          )),
        );
      });
      if (!isLight) {
        ([0, 1, 2] as const).forEach((i) => {
          const p = show(Space.add(at, Space.scale(axisOf(place, 'scale', i), SQUARE * px)));
          if (!p || Math.hypot(p[0] - c[0], p[1] - c[1]) < 12) return;
          handles.push(
            grip({ move: 'scale', axis: i }, `${AXES[i]} scale (Shift: all three)`, 'nwse-resize', (
              <>
                <path className="shown" d={`M${c[0]},${c[1]}L${p}`} stroke={COLORS[i]} strokeDasharray="2 3" />
                <rect x={p[0] - 5} y={p[1] - 5} width={10} height={10} fill="#0b0d12" stroke={COLORS[i]} strokeWidth={2} pointerEvents="all" />
              </>
            )),
          );
        });
        handles.push(grip({ move: 'free' }, `${object.name}: drag to move`, 'move', <circle cx={c[0]} cy={c[1]} r={5} fill="#fff" fillOpacity={0.9} stroke="#0b0d12" pointerEvents="all" />));
      }
    }
  }

  const corners: Vec3[] = place.box
    ? Array.from({ length: 8 }, (_, k) => Space.point(place.matrix, [place.box![k & 1][0], place.box![(k >> 1) & 1][1], place.box![(k >> 2) & 1][2]]))
    : [];
  const box = corners.length ? EDGES.map(([a, b]) => line(corners[a], corners[b])).filter((l) => !!l) : [];
  const target = place.target && show(place.target);
  const beam = place.target && line(at, place.target);

  return (
    <g data-object={object.id}>
      <path d={box.map(([a, b]) => `M${a}L${b}`).join('')} fill="none" stroke="#00e5ff" strokeOpacity={0.55} strokeWidth={1} />
      {beam ? <path d={`M${beam[0]}L${beam[1]}`} stroke="#ffc94a" strokeOpacity={0.8} strokeDasharray="4 4" /> : null}
      {isLight ? handles : icons}
      {isLight ? icons : handles}
      {target && !layer.locked
        ? grip({ move: 'target' }, 'Where the light points at', 'move', (
            <>
              <circle cx={target[0]} cy={target[1]} r={6} fill="#0b0d12" stroke="#ffc94a" strokeWidth={1.5} pointerEvents="all" />
              <circle cx={target[0]} cy={target[1]} r={1.5} fill="#ffc94a" />
            </>
          ))
        : null}
    </g>
  );
}

/** The half of a ring that is turned to the viewer, or all of it when it is seen from above. */
function ring(place: ObjectPlace, i: 0 | 1 | 2, eye: Vec3, radius: number): Vec3[] {
  const at = middle(place);
  const n = place.turns[i];
  const look = Space.normalize(Space.sub(eye, at));
  const facing = Space.dot(look, n);
  const whole = Math.abs(facing) > 0.985;
  const front = Space.normalize(whole ? Space.cross(n, Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]) : Space.sub(look, Space.scale(n, facing)));
  const side = Space.cross(n, front);
  const [from, to] = whole ? [0, Math.PI * 2] : [-Math.PI / 2, Math.PI / 2];
  return Array.from({ length: 49 }, (_, k) => {
    const a = from + ((to - from) * k) / 48;
    return Space.add(at, Space.add(Space.scale(front, Math.cos(a) * radius), Space.scale(side, Math.sin(a) * radius)));
  });
}

/** The floor of the scene: ten units in every direction. */
export function FloorGrid({ scene, matrix, toScreen, clip }: { scene: SceneTools; matrix: Mat2D; toScreen: (p: Vec2) => Vec2; clip: string }) {
  const path = (lines: Array<[Vec3, Vec3]>) =>
    lines
      .map(([a, b]) => scene.view.line(a, b))
      .map((l) => (l ? `M${toScreen(Mat.apply(matrix, l[0]))}L${toScreen(Mat.apply(matrix, l[1]))}` : ''))
      .join('');
  const alongX = (z: number): [Vec3, Vec3] => [[-10, 0, z], [10, 0, z]];
  const alongZ = (x: number): [Vec3, Vec3] => [[x, 0, -10], [x, 0, 10]];
  const steps = Array.from({ length: 21 }, (_, i) => i - 10).filter((i) => i);
  return (
    <g fill="none" pointerEvents="none" data-floor="">
      <clipPath id="floor-clip">
        <polygon points={clip} />
      </clipPath>
      <g clipPath="url(#floor-clip)">
        <path d={path(steps.flatMap((i) => [alongX(i), alongZ(i)]))} stroke="rgba(255,255,255,0.13)" />
        <path d={path([alongX(0)])} stroke={COLORS[0]} strokeOpacity={0.6} />
        <path d={path([alongZ(0)])} stroke={COLORS[2]} strokeOpacity={0.6} />
      </g>
    </g>
  );
}
