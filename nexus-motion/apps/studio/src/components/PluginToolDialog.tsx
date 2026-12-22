/** Settings of a plugin's tool, asked for before it runs. They are kept until the app is closed. */
import { useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { PropValue } from '@nexus/core';
import { ui, type DialogId } from '../state/ui';
import { findTool, runTool } from '../services/pluginTools';
import type { EditPhase } from './fields';
import { Modal } from './Dialogs';
import { ValueEditor } from './PropEditor';

type Values = Record<string, PropValue>;
const remembered = new Map<string, Values>();

export function PluginToolDialog({ d }: { d: Extract<DialogId, { id: 'plugin-tool' }> }) {
  const found = findTool(d);
  const key = `${d.plugin}/${d.kind}/${d.key}`;
  const [values, setValues] = useState<Values>(() => remembered.get(key) ?? {});
  const before = useRef(values);
  const close = () => ui.close('plugin-tool');
  if (!found) return null;
  const { tool, manifest } = found;

  const edit = (name: string, v: PropValue | undefined, phase: EditPhase) => {
    if (phase === 'begin') before.current = values;
    else if (phase === 'cancel') setValues(before.current);
    else setValues(({ [name]: _old, ...rest }) => (v === undefined ? rest : { ...rest, [name]: v }));
  };
  const start = () => {
    // values of an older version of the plugin that no longer exist are left out
    const params = Object.fromEntries(tool.params.flatMap((p) => (values[p.key] === undefined ? [] : [[p.key, values[p.key]]])));
    remembered.set(key, params);
    close();
    void runTool(d, params, d.file);
  };
  return (
    <Modal
      id="plugin-tool"
      title={tool.name}
      width={440}
      footer={
        <>
          <span className="faint ellipsis" style={{ fontSize: 11 }}>
            {manifest.name}
          </span>
          <span className="grow" />
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" autoFocus onClick={start} data-testid="tool-run">
            {d.kind === 'presets' ? 'Apply' : 'Run'}
          </button>
        </>
      }
    >
      {tool.description ? <p style={{ margin: '0 0 10px', lineHeight: 1.5 }}>{tool.description}</p> : null}
      {d.file ? (
        <p className="muted" style={{ margin: '0 0 10px' }}>
          File: {d.file.name}
        </p>
      ) : null}
      {tool.params.map((p) => (
        <div key={p.key} className="prop-row" title={p.description} data-param={p.key}>
          <span />
          <span className="label">{p.label}</span>
          <span className="value">
            <ValueEditor d={p} value={values[p.key] ?? p.default} onEdit={(v, phase) => edit(p.key, v, phase)} />
          </span>
          {values[p.key] !== undefined ? (
            <button className="icon-btn sm" title="Back to the default" onClick={() => edit(p.key, undefined, 'set')}>
              <RotateCcw />
            </button>
          ) : (
            <span />
          )}
        </div>
      ))}
    </Modal>
  );
}
