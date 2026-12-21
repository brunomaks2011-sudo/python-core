/** Compare the current code with a proposal before accepting it. The proposal can be edited. */
import { useEffect, useRef, useState } from 'react';
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { ui, type DialogId } from '../state/ui';
import { Modal } from './Dialogs';

export function DiffDialog({ d }: { d: Extract<DialogId, { id: 'diff' }> }) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<Monaco.editor.IStandaloneDiffEditor | null>(null);
  const [counts, setCounts] = useState<string>('');
  useEffect(() => {
    let gone = false;
    let models: Monaco.editor.ITextModel[] = [];
    void import('../code/monaco').then(({ setupMonaco }) => {
      if (gone || !host.current) return;
      const m = setupMonaco();
      const e = m.editor.createDiffEditor(host.current, {
        theme: 'nexus-dark',
        automaticLayout: true,
        fontFamily: '"JetBrains Mono", ui-monospace, monospace',
        fontSize: 12,
        lineHeight: 18,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        originalEditable: false,
        renderSideBySide: true,
        useInlineViewWhenSpaceIsLimited: true,
        hideUnchangedRegions: { enabled: true },
      });
      // plain-text neighbours of the real files: the language service must not see duplicates
      models = [m.editor.createModel(d.before, d.language), m.editor.createModel(d.after, d.language)];
      e.setModel({ original: models[0], modified: models[1] });
      e.onDidUpdateDiff(() => {
        const changes = e.getLineChanges() ?? [];
        const span = (a: number, b: number) => (b ? b - a + 1 : 0);
        const added = changes.reduce((n, c) => n + span(c.modifiedStartLineNumber, c.modifiedEndLineNumber), 0);
        const removed = changes.reduce((n, c) => n + span(c.originalStartLineNumber, c.originalEndLineNumber), 0);
        setCounts(changes.length ? `+${added} −${removed} lines` : 'No differences');
      });
      editor.current = e;
    });
    return () => {
      gone = true;
      editor.current?.dispose();
      for (const x of models) x.dispose();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => ui.close('diff');
  return (
    <Modal
      id="diff"
      title={d.title}
      width={1100}
      footer={
        <>
          <span className="faint grow">{counts} · You can edit the new version on the right before applying it.</span>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button
            className="btn primary"
            data-testid="diff-apply"
            onClick={() => {
              const code = editor.current?.getModifiedEditor().getValue() ?? d.after;
              close();
              d.apply(code);
            }}
          >
            Apply
          </button>
        </>
      }
    >
      <div ref={host} className="diff-host" />
    </Modal>
  );
}
