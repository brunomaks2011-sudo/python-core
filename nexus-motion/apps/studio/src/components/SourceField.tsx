/**
 * Choosing a file or a composition of the project: for the source of a layer, a texture or a
 * map. Files can be imported on the spot or dropped here.
 */
import { useState } from 'react';
import { FolderInput, SquareArrowOutUpRight } from 'lucide-react';
import { compositionsAround, namesIn, type Asset, type Composition, type Layer, type Project, type SourceKind } from '@nexus/core';
import { importFiles, pickAndImport } from '../services/assets';
import { dragKind, dropped, take } from '../services/drags';
import { doc, useDoc } from '../state/doc';
import { editor, useEditor } from '../state/editor';
import { ui } from '../state/ui';
import { Select } from './fields';

/** Layers of the document are replaced when they change, so what they show is looked up once. */
const names = new WeakMap<Layer, string[]>();
const namesOf = (l: Layer): string[] => {
  let list = names.get(l);
  if (!list) names.set(l, (list = namesIn(l)));
  return list;
};
let last: { compositions: Composition[]; compId: string; around: Set<string> } | null = null;

/** The compositions that cannot be put into this one, because they would be inside of themselves. */
function around(project: Project, compId: string): Set<string> {
  if (last?.compositions !== project.compositions || last.compId !== compId) last = { compositions: project.compositions, compId, around: compositionsAround(project, compId, namesOf) };
  return last.around;
}

/** What there is to choose from. */
function choices(kinds: readonly SourceKind[] | undefined, fits: (a: Asset) => boolean): Array<Asset | Composition> {
  const { project } = doc;
  const { compId } = useEditor.getState();
  return [
    ...project.assets.filter((a) => (!kinds || kinds.includes(a.kind)) && fits(a)),
    ...(kinds?.includes('composition') ? project.compositions.filter((c) => !compId || !around(project, compId).has(c.id)) : []),
  ];
}

const any = () => true;

export function SourceField({ value, kinds, fits = any, none = '— none —', onChange }: { value: string; kinds?: readonly SourceKind[]; fits?: (a: Asset) => boolean; none?: string; onChange: (id: string) => void }) {
  const project = useDoc((s) => s.project);
  useEditor((s) => s.compId);
  const [over, setOver] = useState(false);
  const all = choices(kinds, fits);
  // code can say a name instead of an id
  const current = [...project.assets, ...project.compositions].find((x) => x.id === value) ?? all.find((x) => x.name === value);
  const options = [{ value: '', label: none }, ...all.map((x) => ({ value: x.id, label: x.name }))];
  const shown = current?.id ?? value;
  if (!options.some((o) => o.value === shown)) options.push({ value: shown, label: current?.name ?? '— missing —' });
  const comp = project.compositions.find((c) => c.id === shown);
  const files = !kinds || kinds.some((k) => k !== 'composition');

  /** Take the first of these that can be used here. */
  const use = (ids: string[]) => {
    const found = choices(kinds, fits).find((x) => ids.includes(x.id));
    if (found) onChange(found.id);
    else if (ids.length) ui.toast('That cannot be used here', 'warn', { detail: `Choose ${(kinds ?? ['file']).map((k) => (/^[aeiou]/.test(k) ? `an ${k}` : `a ${k}`)).join(' or ')}.` });
  };
  return (
    <span
      className={`source-field${over ? ' over' : ''}`}
      onDragOver={(e) => {
        const kind = dragKind(e);
        if (kind !== 'items' && !(kind === 'files' && files)) return;
        take(e);
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        const kind = dragKind(e);
        if (kind !== 'items' && !(kind === 'files' && files)) return;
        take(e);
        setOver(false);
        const { items, files: dragged } = dropped(e);
        if (items.length) use(items);
        else void importFiles(dragged).then(use);
      }}
    >
      <Select value={shown} options={options} onChange={onChange} />
      {comp ? (
        <button className="icon-btn sm" title={`Open ${comp.name}`} onClick={() => editor.openComp(comp.id, { trail: true })}>
          <SquareArrowOutUpRight />
        </button>
      ) : null}
      {files ? (
        <button className="icon-btn sm" title="Import a file for this" onClick={() => void pickAndImport(kinds).then(use)}>
          <FolderInput />
        </button>
      ) : null}
    </span>
  );
}
