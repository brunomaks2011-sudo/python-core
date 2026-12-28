/** What an object of a 3D scene does with a texture that it gets. */
import { roundTo } from '../math/vec';
import type { ID, Object3D, Project, PropValue, Vec2 } from '../model/types';
import { object3DDescriptors } from '../registry/objects3d';

/** The size of a plane that shows a file or composition as it is: as large as planes are, in its proportions. */
function planeFor(project: Project, id: ID, usual: Vec2): Vec2 {
  const { width, height } = [...project.assets, ...project.compositions].find((x) => x.id === id) ?? {};
  if (!width || !height) return usual;
  const k = usual[0] / Math.max(width, height);
  return [roundTo(width * k, 1000), roundTo(height * k, 1000)];
}

/**
 * Let the texture be seen as it is: the object turns white, because its color tints the
 * texture, and a plane gets the proportions of the picture. What was given a value of its own
 * keeps it. `before` is the texture until now. Returns the properties that have changed.
 */
export function adaptToTexture(project: Project, o: Object3D, before: ID = ''): string[] {
  const id = String(o.props.map?.value ?? '');
  if (!id) return [];
  const usual = (key: string) => object3DDescriptors(o.kind).find((d) => d.key === key)?.default;
  const change = (key: string, untouched: PropValue | undefined, value: PropValue): string[] => {
    const p = o.props[key];
    if (!p || p.keyframes?.length || p.expression || JSON.stringify(p.value) !== JSON.stringify(untouched)) return [];
    if (JSON.stringify(value) === JSON.stringify(untouched)) return [];
    p.value = value;
    return [key];
  };
  const size = usual('size') as Vec2;
  return [...change('color', usual('color'), '#FFFFFF'), ...(o.kind === 'plane' ? change('size', planeFor(project, before, size), planeFor(project, id, size)) : [])];
}
