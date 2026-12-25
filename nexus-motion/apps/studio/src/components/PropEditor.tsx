/**
 * Property editing shared by the Inspector and the Timeline: a value editor for any
 * descriptor type, and a full property row (stopwatch, keyframe navigation, expression).
 */
import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Code2, Diamond, Timer } from 'lucide-react';
import {
  evaluateProp,
  findKeyframeAt,
  fontRegistry,
  getPropDescriptor,
  hasExpression,
  isAnimatableDescriptor,
  isAnimated,
  pathBounds,
  type AnimProp,
  type Layer,
  type PathValue,
  type PropValue,
  type PropertyDescriptor,
} from '@nexus/core';
import * as A from '../state/actions';
import { doc, useDoc } from '../state/doc';
import { editor, useEditor } from '../state/editor';
import { ui, useUI } from '../state/ui';
import { expressionTab, showLine } from '../services/codeTabs';
import { engineHost } from '../services/engineHost';
import { scripts } from '../services/scripts';
import { propMenu } from '../timeline/menus';
import { openMenu } from './Menu';
import { ColorField, NumberField, Select, TextField, Toggle, VectorField, type EditPhase } from './fields';

const OTHER_FONT = '\u0000other';

export function displayValue(layer: Layer, path: string, prop: AnimProp, compTime: number, descriptorType: string): PropValue {
  const compId = useEditor.getState().compId;
  if (compId && hasExpression(prop)) {
    const v = engineHost.expressions.resolver(compId, layer.id, path, compTime);
    if (v !== undefined) return v;
  }
  return evaluateProp(prop, (compTime - layer.startTime) / (layer.stretch || 1), descriptorType as never);
}

/** Editor for one value; `onEdit` receives transaction phases. */
export function ValueEditor({ d, value, onEdit, layer, path }: { d: PropertyDescriptor; value: PropValue; onEdit: (v: PropValue, phase: EditPhase) => void; layer?: Layer; path?: string }) {
  const project = useDoc((s) => s.project);
  const percent = d.display === 'percent';
  switch (d.type) {
    case 'number':
    case 'angle':
    case 'percent':
      return <NumberField value={Number(value)} onEdit={onEdit} percent={percent || d.type === 'percent'} unit={d.unit} step={d.step} min={d.min} max={d.max} />;
    case 'vec2':
    case 'vec3':
      return <VectorField value={(value as number[]).slice()} onEdit={onEdit as (v: number[], p: EditPhase) => void} percent={percent} step={d.step} labels={d.type === 'vec2' ? ['X', 'Y'] : ['X', 'Y', 'Z']} />;
    case 'color':
      return <ColorField value={String(value)} onEdit={onEdit} />;
    case 'boolean':
      return <Toggle value={!!value} onChange={(v) => onEdit(v, 'set')} />;
    case 'enum':
      return <Select value={String(value)} options={d.options ?? []} onChange={(v) => onEdit(v, 'set')} />;
    case 'string':
      return <TextField value={String(value)} onCommit={(v) => onEdit(v, 'set')} />;
    case 'text':
      return <TextField value={String(value)} onCommit={(v) => onEdit(v, 'set')} multiline rows={2} />;
    case 'font': {
      const bundled = fontRegistry.all().filter((f) => !d.outlineFont || f.outlines?.length);
      const imported = project.assets.filter((a) => a.kind === 'font');
      const options = [
        ...bundled.map((f) => ({ value: f.name, label: f.name })),
        ...imported.map((a) => ({ value: a.id, label: `${a.name.replace(/\.[^.]+$/, '')} (project)` })),
        // 3D text is built from outline files, which installed fonts do not expose
        ...(d.outlineFont ? [] : [{ value: OTHER_FONT, label: 'Installed font…' }]),
      ];
      if (!options.some((o) => o.value === value)) options.unshift({ value: String(value), label: String(value) });
      const choose = (v: string) => {
        if (v !== OTHER_FONT) onEdit(v, 'set');
        else void ui.prompt('Installed font', 'Font family, as named on this computer', '').then((n) => n?.trim() && onEdit(n.trim(), 'set'));
      };
      return <Select value={String(value)} options={options} onChange={choose} />;
    }
    case 'asset': {
      const assets = project.assets.filter((a) => !d.assetKinds || d.assetKinds.includes(a.kind));
      return <Select value={String(value ?? '')} options={[{ value: '', label: '— none —' }, ...assets.map((a) => ({ value: a.id, label: a.name }))]} onChange={(v) => onEdit(v, 'set')} />;
    }
    case 'layer': {
      const comp = editor.comp();
      const layers = comp?.layers.filter((l) => l.id !== layer?.id) ?? [];
      return <Select value={String(value ?? '')} options={[{ value: '', label: '— none —' }, ...layers.map((l) => ({ value: l.id, label: l.name }))]} onChange={(v) => onEdit(v, 'set')} />;
    }
    case 'code':
      return (
        <button className="btn small" disabled={!layer} onClick={() => layer && editor.openTab(`prop:${layer.id}|${path ?? `props.${d.key}`}`)}>
          Edit code…
        </button>
      );
    case 'path': {
      const p = value as PathValue;
      const b = p?.vertices?.length ? pathBounds(p) : null;
      return (
        <span className="muted" style={{ fontSize: 11 }}>
          {p?.vertices?.length ?? 0} vertices{p?.closed ? ', closed' : ''}
          {b ? ` · ${Math.round(b.width)}×${Math.round(b.height)}` : ''}
        </span>
      );
    }
    default:
      return <span className="muted">{JSON.stringify(value)}</span>;
  }
}

/** Hook-free edit handler: values go through a transaction while scrubbing. */
export function propEditHandler(layerIds: string[], path: string, label: string) {
  return (v: PropValue, phase: EditPhase) => {
    if (phase === 'begin') doc.begin(label);
    else if (phase === 'preview') A.previewProps(layerIds, () => [[path, v]]);
    else if (phase === 'commit') doc.commit();
    else if (phase === 'cancel') doc.cancel();
    else A.setProp(layerIds, path, v, { label, merge: `${layerIds.join(',')}:${path}` });
  };
}

export function PropRow({ layer, path, prop, d, extraLayers = [], label, compact }: { layer: Layer; path: string; prop: AnimProp; d: PropertyDescriptor; extraLayers?: string[]; label?: string; compact?: boolean }) {
  const time = useEditor((s) => (s.compId ? (s.times[s.compId] ?? 0) : 0));
  const expr = hasExpression(prop);
  useUI((s) => (expr ? s.exprTick : 0));
  const exprError = useUI((s) => s.exprErrors[`${useEditor.getState().compId}|${layer.id}|${path}`]);
  const [exprOpen, setExprOpen] = useState(false);
  const animated = isAnimated(prop);
  const animatable = isAnimatableDescriptor(d);
  const lt = (time - layer.startTime) / (layer.stretch || 1);
  const value = displayValue(layer, path, prop, time, d.type);
  const onKey = animated && !!findKeyframeAt(prop, lt, 0.5 / (editor.comp()?.fps ?? 30));
  const ids = [layer.id, ...extraLayers.filter((x) => x !== layer.id)];
  const onEdit = propEditHandler(ids, path, `Change ${d.label}`);
  const kfs = prop.keyframes ?? [];
  const prevKey = [...kfs].reverse().find((k) => k.time < lt - 1e-4);
  const nextKey = kfs.find((k) => k.time > lt + 1e-4);
  const toComp = (t: number) => layer.startTime + t * (layer.stretch || 1);
  const overridden = !!layer.script?.overrides.includes(path);

  return (
    <>
      <div
        className={`prop-row${d.type === 'vec2' || d.type === 'vec3' ? ' numbers' : ''}`}
        title={d.description}
        data-prop={path}
        onContextMenu={(e) => {
          if ((e.target as Element).closest('input, textarea')) return;
          e.preventDefault();
          openMenu(e.clientX, e.clientY, propMenu(editor.comp()!, layer, path, ids));
        }}
      >
        {animatable ? (
          <button className={`stopwatch${animated ? ' on' : ''}`} title={animated ? 'Stop animating (keeps current value)' : 'Animate this property (keyframe at playhead)'} onClick={() => A.toggleStopwatch(layer.id, path)}>
            <Timer />
          </button>
        ) : (
          <span />
        )}
        <span className={`label${animated && !compact ? ' animated' : ''}`} title={overridden ? `${d.label} — edited visually (kept when the script re-runs)` : d.label}>
          <span className="ellipsis" style={overridden ? { color: '#ffb0ea' } : undefined}>
            {label ?? d.label}
          </span>
          {animated && !compact ? (
            <span className="keys">
              <button className="icon-btn sm step" disabled={!prevKey} title="Previous keyframe" onClick={() => prevKey && editor.setFrameTime(toComp(prevKey.time))}>
                <ChevronLeft />
              </button>
              <button className="icon-btn sm step" disabled={!nextKey} title="Next keyframe" onClick={() => nextKey && editor.setFrameTime(toComp(nextKey.time))}>
                <ChevronRight />
              </button>
              <button className={`icon-btn sm${onKey ? ' on' : ''}`} title={onKey ? 'Keyframe at playhead' : 'Add keyframe at playhead'} onClick={() => A.addKeyframeAtPlayhead(layer.id, path)} style={onKey ? { color: 'var(--key)' } : undefined}>
                <Diamond />
              </button>
            </span>
          ) : null}
        </span>
        <span className={`value${animated ? ' animated' : ''}${expr ? ' expr' : ''}`}>
          <ValueEditor d={d} value={value} onEdit={onEdit} layer={layer} path={path} />
        </span>
        {animatable ? (
          <button className={`expr-toggle${expr ? ' on' : ''}`} title={expr ? 'Edit expression' : 'Add expression (JavaScript)'} onClick={() => setExprOpen(!exprOpen)}>
            ƒ
          </button>
        ) : (
          <span />
        )}
      </div>
      {(exprOpen || (expr && !compact)) && animatable ? <ExpressionBox layer={layer} path={path} prop={prop} error={exprError} onClose={() => setExprOpen(false)} /> : null}
    </>
  );
}

function ExpressionBox({ layer, path, prop, error, onClose }: { layer: Layer; path: string; prop: AnimProp; error?: string; onClose: () => void }) {
  const [code, setCode] = useState(prop.expression ?? '');
  const [syntax, setSyntax] = useState<string | null>(null);
  // changed in the code panel, by undo or by a script
  useEffect(() => setCode(prop.expression ?? ''), [prop.expression]);
  const enabled = prop.expressionEnabled !== false;
  const apply = async (text: string) => {
    const err = text.trim() ? await scripts.runtime.checkExpression(text) : null;
    setSyntax(err);
    if (!err) A.setExpression(layer.id, path, text.trim() ? text : null);
  };
  return (
    <div className="expr-box">
      <textarea
        className="input"
        spellCheck={false}
        placeholder="e.g. wiggle(2, 30)   ·   time * 90   ·   thisComp.layer('Null').transform.position"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        onBlur={() => code !== (prop.expression ?? '') && void apply(code)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void apply(code);
          if (e.key === 'Escape') onClose();
        }}
      />
      <div className="row" style={{ marginTop: 3 }}>
        <button className="btn small" onClick={() => void apply(code)} title="Ctrl/Cmd+Enter">
          Apply
        </button>
        {prop.expression ? (
          <>
            <button className="btn small ghost" onClick={() => A.toggleExpressionEnabled(layer.id, path)}>
              {enabled ? 'Disable' : 'Enable'}
            </button>
            <button
              className="btn small ghost danger"
              onClick={() => {
                setCode('');
                A.setExpression(layer.id, path, null);
                onClose();
              }}
            >
              Remove
            </button>
          </>
        ) : null}
        <span className="grow" />
        <button className="icon-btn sm" title="Edit in the code panel" onClick={() => showLine(expressionTab(layer.id, path), 1)} data-testid="expr-in-code">
          <Code2 />
        </button>
      </div>
      {syntax || error ? <div className="expr-error">{syntax ?? error}</div> : null}
    </div>
  );
}
