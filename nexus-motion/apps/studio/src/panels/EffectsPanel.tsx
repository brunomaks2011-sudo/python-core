/**
 * Effects & Presets browser: every registered effect (built-in and plugin) by category,
 * plus animation presets. Double-click applies to the selected layers; effects can also
 * be dragged onto a layer in the viewer or timeline.
 */
import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Search, Sparkles, Wand2 } from 'lucide-react';
import { EFFECT_CATEGORIES, effectRegistry, type EffectDescriptor } from '@nexus/core';
import * as A from '../state/actions';
import { useEditor } from '../state/editor';
import { ui } from '../state/ui';
import { ANIMATION_PRESETS, applyPreset, type PresetCategory } from '../services/presets';

function useEffectList(): EffectDescriptor[] {
  const [list, setList] = useState(() => effectRegistry.all() as EffectDescriptor[]);
  useEffect(() => effectRegistry.subscribe(() => setList(effectRegistry.all() as EffectDescriptor[])), []);
  return list;
}

export function EffectsPanel() {
  const effects = useEffectList();
  const selected = useEditor((s) => s.selection.layers);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>(() => JSON.parse(sessionStorage.getItem('nexus:fx-open') ?? '{}'));
  const f = filter.trim().toLowerCase();

  useEffect(() => sessionStorage.setItem('nexus:fx-open', JSON.stringify(open)), [open]);

  const byCat = useMemo(() => {
    const m = new Map<string, EffectDescriptor[]>();
    const cats = [...EFFECT_CATEGORIES, ...new Set(effects.map((e) => e.category).filter((c) => !EFFECT_CATEGORIES.includes(c)))];
    for (const c of cats) m.set(c, []);
    for (const e of effects) {
      const hay = `${e.name} ${e.type} ${e.category} ${(e.keywords ?? []).join(' ')} ${e.description ?? ''}`.toLowerCase();
      if (f && !hay.includes(f)) continue;
      m.get(e.category)!.push(e);
    }
    return [...m.entries()].filter(([, l]) => l.length);
  }, [effects, f]);

  const presets = useMemo(() => {
    const m = new Map<PresetCategory, typeof ANIMATION_PRESETS>();
    for (const p of ANIMATION_PRESETS) {
      if (f && !`${p.name} ${p.description} ${p.category}`.toLowerCase().includes(f)) continue;
      if (!m.has(p.category)) m.set(p.category, []);
      m.get(p.category)!.push(p);
    }
    return [...m.entries()];
  }, [f]);

  const applyEffect = (type: string, name: string) => {
    if (!selected.length) {
      ui.toast('Select a layer first', 'warn', { detail: `Then double-click “${name}” or drag it onto a layer.` });
      return;
    }
    A.addEffect(type);
  };
  const runPreset = (id: string, name: string) => {
    const n = applyPreset(id);
    if (!n) ui.toast(selected.length ? `“${name}” does not apply to the selected layers` : 'Select a layer first', 'warn');
    else ui.status(`Applied ${name} to ${n} layer${n > 1 ? 's' : ''} at the playhead`);
  };
  const isOpen = (k: string) => open[k] ?? !!f;

  return (
    <div className="panel" data-panel="effects">
      <div className="panel-toolbar">
        <div className="search grow">
          <Search />
          <input className="input" placeholder="Search effects & presets" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.stopPropagation()} data-testid="fx-search" />
        </div>
      </div>
      <div className="panel-body" style={{ padding: 0 }}>
        <div className="list-group" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <Sparkles size={11} /> Effects
        </div>
        {byCat.map(([cat, list]) => (
          <div key={cat}>
            <div className="list-item" style={{ fontWeight: 500 }} onClick={() => setOpen({ ...open, [cat]: !isOpen(cat) })}>
              <ChevronRight size={12} style={{ transform: isOpen(cat) ? 'rotate(90deg)' : undefined, transition: 'transform .12s' }} />
              <span className="grow">{cat}</span>
              <span className="faint">{list.length}</span>
            </div>
            {isOpen(cat)
              ? list.map((e) => (
                  <div
                    key={e.type}
                    className="list-item"
                    style={{ paddingLeft: 28 }}
                    draggable
                    onDragStart={(ev) => {
                      ev.dataTransfer.setData('application/x-nexus-effect', e.type);
                      ev.dataTransfer.effectAllowed = 'copy';
                    }}
                    onDoubleClick={() => applyEffect(e.type, e.name)}
                    title={`${e.description ?? e.name}\nDouble-click to apply to the selected layers, or drag onto a layer.`}
                    data-effect={e.type}
                  >
                    <span className="ellipsis grow">{e.name}</span>
                    <button className="btn small ghost" onClick={() => applyEffect(e.type, e.name)} title="Apply to selected layers">
                      Apply
                    </button>
                  </div>
                ))
              : null}
          </div>
        ))}
        <div className="list-group" style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 6 }}>
          <Wand2 size={11} /> Animation Presets
        </div>
        {presets.map(([cat, list]) => (
          <div key={cat}>
            <div className="list-item" style={{ fontWeight: 500 }} onClick={() => setOpen({ ...open, [`p:${cat}`]: !isOpen(`p:${cat}`) })}>
              <ChevronRight size={12} style={{ transform: isOpen(`p:${cat}`) ? 'rotate(90deg)' : undefined, transition: 'transform .12s' }} />
              <span className="grow">{cat}</span>
              <span className="faint">{list.length}</span>
            </div>
            {isOpen(`p:${cat}`)
              ? list.map((p) => (
                  <div key={p.id} className="list-item" style={{ paddingLeft: 28 }} onDoubleClick={() => runPreset(p.id, p.name)} title={`${p.description}\nApplied at the playhead to the selected layers.`} data-preset={p.id}>
                    <span className="ellipsis grow">{p.name}</span>
                    <button className="btn small ghost" onClick={() => runPreset(p.id, p.name)}>
                      Apply
                    </button>
                  </div>
                ))
              : null}
          </div>
        ))}
        {!byCat.length && !presets.length ? <div className="empty">Nothing matches “{filter}”.</div> : null}
      </div>
    </div>
  );
}
