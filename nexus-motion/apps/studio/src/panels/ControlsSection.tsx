/** Values that a scene script offers with controls(). Changing one runs the script again. */
import { Fragment } from 'react';
import { Code2, RotateCcw } from 'lucide-react';
import type { Script } from '@nexus/core';
import { editor } from '../state/editor';
import { useUI } from '../state/ui';
import { layout } from '../services/layout';
import { scripts } from '../services/scripts';
import { Section } from '../components/fields';
import { ValueEditor } from '../components/PropEditor';

export function ControlsSection({ script }: { script: Script }) {
  const error = useUI((s) => s.scripts[script.id]?.error);
  if (!script.controls?.length) return null;
  const show = () => {
    editor.openTab(script.id);
    layout.show('code');
  };
  return (
    <Section
      id="insp.controls"
      title={
        <span data-testid="controls">
          Controls <span className="faint">{script.name}</span>
        </span>
      }
      actions={
        <button className="icon-btn sm" title="Show the script" onClick={(e) => (e.stopPropagation(), show())}>
          <Code2 />
        </button>
      }
    >
      {script.controls.map((c, i, all) => (
        <Fragment key={c.key}>
          {c.group && c.group !== all[i - 1]?.group ? <div className="list-group">{c.group}</div> : null}
          <div className="prop-row" title={c.description} data-control={c.key}>
            <span />
            <span className="label">
              <span className="ellipsis">{c.label}</span>
            </span>
            <span className="value">
              <ValueEditor d={c} value={c.value ?? c.default} onEdit={(v, phase) => scripts.editControl(script.id, c, v, phase)} />
            </span>
            {c.value !== undefined ? (
              <button className="icon-btn sm" title="Back to the value in the code" onClick={() => scripts.editControl(script.id, c, undefined, 'set')}>
                <RotateCcw />
              </button>
            ) : (
              <span />
            )}
          </div>
        </Fragment>
      ))}
      {error ? <div className="expr-error">{error.message}</div> : null}
    </Section>
  );
}
