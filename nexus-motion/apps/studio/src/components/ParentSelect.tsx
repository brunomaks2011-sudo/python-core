import { useMemo, useState } from 'react';
import { findLayer, transformDescendants, type Composition, type Layer } from '@nexus/core';
import * as A from '../state/actions';

/**
 * Choose the layer that `ids` follow. The list is filled when the menu opens, so a long
 * timeline does not hold every layer's name in every row; layers that already follow this
 * one are left out.
 */
export function ParentSelect({ comp, layer, ids, className = 'select' }: { comp: Composition; layer: Layer; ids: string[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const options = useMemo(() => {
    const option = (l: Layer, i: number) => ({ l, label: `${i + 1}. ${l.name}` });
    if (!open) {
      const parent = comp.layers.findIndex((l) => l.id === layer.parentId);
      return parent < 0 ? [] : [option(comp.layers[parent], parent)];
    }
    const followers = transformDescendants(comp, layer.id);
    return comp.layers.map(option).filter((o) => o.l.id !== layer.id && !followers.has(o.l.id));
  }, [comp, layer.id, layer.parentId, open]);
  return (
    <select
      className={className}
      value={findLayer(comp, layer.parentId) ? layer.parentId! : ''}
      title="Parent: follow the position, rotation and scale of another layer"
      onPointerDown={() => setOpen(true)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onChange={(e) => A.setParent(ids, e.target.value || null)}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <option value="">None</option>
      {options.map(({ l, label }) => (
        <option key={l.id} value={l.id}>
          {label}
        </option>
      ))}
    </select>
  );
}
