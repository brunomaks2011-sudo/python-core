/**
 * Code panel: Monaco editor with tabs for scripts, the active composition as declarative
 * code, code-valued properties (GLSL shaders) and the expressions of properties.
 *
 *  - Scene scripts run in the sandbox (Ctrl/Cmd+Enter, or live on every edit) and merge
 *    their layers into the target composition without destroying visual edits.
 *  - "Composition as code" is regenerated from the project while untouched; Apply
 *    rebuilds the composition from the edited code.
 *  - GLSL properties and expressions take effect as you type.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Code2, Download, FileCode2, Play, Plus, Puzzle, Radio, Sparkles, Square, Wand2, X } from 'lucide-react';
import * as A from '../state/actions';
import { doc, useDoc } from '../state/doc';
import { editor as ed, useEditor } from '../state/editor';
import { ui, useUI } from '../state/ui';
import { openHub } from '../services/ai/hub';
import { setOptions } from '../services/ai/threads';
import { run } from '../services/commands';
import { expressionKey, problemsIn, shaderProblems, showLine, tabCode, tabInfo, tabProblem, type CodeProblem, type TabInfo } from '../services/codeTabs';
import { openDocs } from '../services/docs';
import { engineHost } from '../services/engineHost';
import { layout } from '../services/layout';
import { plugins, usePlugins } from '../services/plugins';
import { contents, installPlugin } from '../services/pluginTools';
import { scripts } from '../services/scripts';
import { openMenu } from '../components/Menu';
import { Select } from '../components/fields';
import { CODE_ACTIONS } from './ai/examples';
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api';
import type { Script } from '@nexus/core';
import type { ScriptDiagnostic } from '@nexus/scripting';
import { counted } from '../services/format';

type MonacoNS = typeof Monaco;

interface ModelEntry {
  model: Monaco.editor.ITextModel;
  view: Monaco.editor.ICodeEditorViewState | null;
  /** Comp-code tabs: the user edited the generated code (stop regenerating). */
  dirty: boolean;
}

const models = new Map<string, ModelEntry>();
let monacoNS: MonacoNS | null = null;
let externalEdit = false;

function setModelText(entry: ModelEntry, text: string) {
  if (entry.model.getValue() === text) return;
  externalEdit = true;
  try {
    entry.model.pushEditOperations([], [{ range: entry.model.getFullModelRange(), text }], () => null);
  } finally {
    externalEdit = false;
  }
}

/** Underline a problem: the name that it is about, or what follows on its line. */
function marker(m: MonacoNS, model: Monaco.editor.ITextModel, { message, line = 1, column = 1, severe = true }: CodeProblem & { severe?: boolean }): Monaco.editor.IMarkerData {
  const start = Math.min(line, model.getLineCount());
  const name = /"([^"\n]{1,60})"/.exec(message)?.[1].replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  const hit = name && model.findNextMatch(`(?<![\\w$])${name}(?![\\w$])`, { lineNumber: start, column }, true, true, null, false)?.range;
  const range = hit && hit.startLineNumber >= start && hit.startLineNumber < start + 40 ? hit : { startLineNumber: start, startColumn: column, endLineNumber: start, endColumn: column + 200 };
  const { startLineNumber, startColumn, endLineNumber, endColumn } = range;
  return { severity: severe ? m.MarkerSeverity.Error : m.MarkerSeverity.Warning, message, startLineNumber, startColumn, endLineNumber, endColumn };
}

export function CodePanel() {
  const project = useDoc((s) => s.project);
  const tabs = useEditor((s) => s.openTabs);
  const active = useEditor((s) => s.activeTab);
  const compId = useEditor((s) => s.compId);
  const [showHelp, setShowHelp] = useState(false);
  const infos = useMemo(() => tabs.map((t) => tabInfo(project, t)).filter((x): x is TabInfo => !!x), [project, tabs]);
  const info = active ? infos.find((i) => i.id === active) ?? null : null;

  // the open tab is always in sight, also when there are more than fit
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, infos.length]);

  // open something useful on first show
  useEffect(() => {
    if (tabs.length) return;
    const scene = project.scripts.find((s) => s.kind === 'scene' && s.compositionId === compId) ?? project.scripts[0];
    if (scene) ed.openTab(scene.id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="panel" data-panel="code">
      <div className="code-tabs" ref={strip}>
        {infos.map((t) => (
          <div key={t.id} className={`code-tab${t.id === active ? ' active' : ''}`} onClick={() => ed.openTab(t.id)} onAuxClick={(e) => e.button === 1 && ed.closeTab(t.id)} title={t.title} data-tab={t.id}>
            {t.kind === 'comp' ? <FileCode2 size={12} /> : t.kind === 'expr' ? <i style={{ color: 'var(--expr)' }}>ƒ</i> : t.kind === 'prop' ? <Code2 size={12} /> : t.script.kind === 'macro' ? <Wand2 size={12} /> : t.script.kind === 'plugin' ? <Puzzle size={12} /> : <Code2 size={12} style={{ color: t.script.kind === 'scene' ? 'var(--accent-2)' : undefined }} />}
            <span className="ellipsis">{t.title}</span>
            <StatusDot tab={t} />
            <button
              className="close"
              onClick={(e) => {
                e.stopPropagation();
                ed.closeTab(t.id);
              }}
            >
              <X size={11} />
            </button>
          </div>
        ))}
        <button
          className="icon-btn sm add"
          title="New script or view"
          onClick={(e) =>
            openMenu(e.clientX, e.clientY, [
              { label: 'New Scene Script', run: () => ed.openTab(A.newScript('scene')) },
              { label: 'New Module', run: () => ed.openTab(A.newScript('module')) },
              { label: 'New Macro', run: () => ed.openTab(A.newScript('macro')) },
              { label: 'New Plugin', run: () => ed.openTab(A.newScript('plugin')) },
              { separator: true },
              { label: 'Active Composition as Code', disabled: !compId, run: () => compId && ed.openTab(`comp-code:${compId}`) },
              ...(project.scripts.length ? [{ separator: true }, ...project.scripts.map((s) => ({ label: `Open ${s.name}`, run: () => ed.openTab(s.id) }))] : []),
            ])
          }
        >
          <Plus />
        </button>
      </div>
      {info ? <Toolbar info={info} showHelp={showHelp} setShowHelp={setShowHelp} /> : null}
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <div style={{ flex: 1, minWidth: 0, position: 'relative' }}>
          {info ? <EditorHost info={info} /> : <NoTab />}
        </div>
        {showHelp && info ? <ApiHelp kind={info.kind === 'script' ? info.script.kind : info.kind} /> : null}
      </div>
      {info ? <StatusLine info={info} /> : null}
    </div>
  );
}

function NoTab() {
  return (
    <div className="empty" style={{ padding: 24 }}>
      <Code2 size={28} style={{ opacity: 0.4 }} />
      <div style={{ marginTop: 8 }}>Everything in NEXUS MOTION is code.</div>
      <div className="faint" style={{ maxWidth: 360, margin: '6px auto 12px' }}>
        Create a scene script to build animated compositions with the scene API, or open the active composition as declarative code.
      </div>
      <div className="row" style={{ justifyContent: 'center', gap: 6 }}>
        <button className="btn primary" onClick={() => ed.openTab(A.newScript('scene'))}>
          New scene script
        </button>
        <button className="btn" onClick={() => useEditor.getState().compId && ed.openTab(`comp-code:${useEditor.getState().compId}`)}>
          Composition as code
        </button>
      </div>
    </div>
  );
}

function StatusDot({ tab }: { tab: TabInfo }) {
  const s = useUI((st) => st.scripts[tab.id]);
  const exprError = useUI((st) => (tab.kind === 'expr' ? st.exprErrors[expressionKey(tab)] : null));
  if (!s && !exprError) return null;
  const color = s?.running ? 'var(--warn)' : s?.error || exprError ? 'var(--danger)' : s?.ok ? 'var(--ok)' : 'transparent';
  return <span style={{ width: 6, height: 6, borderRadius: 3, background: color, flexShrink: 0 }} />;
}

/** Ask the code assistant about the open file; `prompt` is sent straight away. */
function askAbout(prompt?: string) {
  setOptions('code', { attachCode: true });
  openHub('code', prompt ? { text: prompt, send: true } : {});
}

const Hint = ({ text }: { text: string }) => (
  <span className="hint" title={text}>
    {text}
  </span>
);

function Toolbar({ info, showHelp, setShowHelp }: { info: TabInfo; showHelp: boolean; setShowHelp: (v: boolean) => void }) {
  const project = useDoc((s) => s.project);
  const status = useUI((s) => s.scripts[info.id]);
  const run = () => window.dispatchEvent(new CustomEvent('nexus:run-tab', { detail: info.id }));
  return (
    <div className="panel-toolbar wraps">
      {info.kind === 'script' && info.script.kind === 'scene' ? (
        <>
          <button className="btn small primary" onClick={run} title="Run (Ctrl/Cmd+Enter)" data-testid="run-script">
            {status?.running ? <Square size={12} /> : <Play size={12} />} {status?.running ? 'Stop' : 'Run'}
          </button>
          <button className={`btn small${info.script.live ? ' primary' : ''}`} onClick={() => A.updateScript(info.id, { live: !info.script.live }, { label: info.script.live ? 'Disable live run' : 'Enable live run' })} title="Re-run on every edit">
            <Radio size={12} /> Live
          </button>
          <ArrowRight size={12} className="faint wide-only" />
          <Select
            value={info.script.compositionId ?? ''}
            options={[{ value: '', label: '— choose —' }, ...project.compositions.map((c) => ({ value: c.id, label: c.name }))]}
            onChange={(v) => A.updateScript(info.id, { compositionId: v || null }, { label: 'Script target' })}
            style={{ maxWidth: 160 }}
            title="The composition this script builds"
          />
        </>
      ) : null}
      {info.kind === 'script' && info.script.kind === 'macro' ? (
        <button className="btn small primary" onClick={run} title="Run macro on the project (Ctrl/Cmd+Enter) — one undo step">
          <Play size={12} /> Run macro
        </button>
      ) : null}
      {info.kind === 'script' && info.script.kind === 'plugin' ? (
        <button
          className="btn small primary"
          disabled={!status?.ok}
          onClick={() => void installPlugin(info.script, info.script.name)}
          title="Keep a copy of this plugin on this computer, to have it in every project"
          data-testid="install-plugin"
        >
          <Download size={12} /> Install…
        </button>
      ) : null}
      {info.kind === 'comp' ? (
        <>
          <button className="btn small primary" onClick={run} title="Rebuild the composition from this code (Ctrl/Cmd+Enter)" data-testid="apply-comp-code">
            <Play size={12} /> Apply
          </button>
          <button
            className="btn small"
            onClick={() => {
              const entry = models.get(info.id);
              if (entry) {
                entry.dirty = false;
                setModelText(entry, scripts.compositionCode(info.comp.id));
              }
            }}
            title="Discard edits and regenerate from the project"
          >
            Regenerate
          </button>
        </>
      ) : null}
      {info.kind === 'expr' ? (
        <>
          <button className={`btn small${info.on && info.code ? ' primary' : ''}`} disabled={!info.code} onClick={() => A.toggleExpressionEnabled(info.layer.id, info.path)} title={info.on ? 'Switch the expression off and use the value of the property' : 'Switch the expression on'} data-testid="expr-on">
            <Radio size={12} /> {info.on ? 'On' : 'Off'}
          </button>
          <Hint text="Calculated on every frame. The last value is the result." />
        </>
      ) : null}
      {info.kind === 'prop' ? <Hint text="Live — the shader recompiles as you type. Tag uniforms with // @param to expose them as animatable properties." /> : null}
      {info.kind === 'script' ? (
        <Select value={info.script.language} options={[{ value: 'javascript', label: 'JS' }, { value: 'typescript', label: 'TS' }]} onChange={(v) => A.updateScript(info.id, { language: v }, { label: 'Script language' })} style={{ flex: 'none', width: 50 }} title="Language: JavaScript or TypeScript" />
      ) : null}
      <span className="grow" />
      <button
        className="btn small ghost"
        title="Explain, fix or change this code with AI"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          openMenu(r.left, r.bottom + 2, [
            { label: 'Ask About This Code…', run: () => askAbout() },
            { separator: true },
            ...CODE_ACTIONS.map((a) => ({ label: a.label, disabled: a.needsProblem && !tabProblem(info), run: () => askAbout(a.prompt) })),
          ]);
        }}
        data-testid="code-ai"
      >
        <Sparkles size={12} /> <span className="wide-only">AI</span>
      </button>
      <button className={`icon-btn${showHelp ? ' on' : ''}`} title="API reference" onClick={() => setShowHelp(!showHelp)}>
        <BookOpen />
      </button>
    </div>
  );
}

/** Layers that were deleted or detached by hand: the script makes them, but they are left out. */
function LeftOut({ script }: { script: Script }) {
  const keys = Object.keys(script.released ?? {});
  if (!keys.length) return null;
  const shown = keys.slice(0, 40);
  return (
    <button
      className="btn small ghost"
      title={`Deleted or detached by hand, so the script leaves them out: ${shown.join(', ')}${keys.length > shown.length ? '…' : ''}\nClick to bring them back`}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        openMenu(r.left, r.bottom + 2, [
          { title: 'Bring back' },
          ...(keys.length > 1 ? [{ label: keys.length > 2 ? `All ${keys.length} Layers` : 'Both Layers', run: () => scripts.giveBack(script.id, keys) }, { separator: true as const }] : []),
          ...shown.map((key) => ({ label: key, run: () => scripts.giveBack(script.id, [key]) })),
        ]);
      }}
      data-testid="left-out"
    >
      {keys.length} left out
    </button>
  );
}

function StatusLine({ info }: { info: TabInfo }) {
  const status = useUI((s) => s.scripts[info.id]);
  const diags = useUI((s) => s.engineDiagnostics);
  const plugin = usePlugins((s) => s.copies.find((c) => c.scriptId === info.id)?.manifest);
  useUI((s) => (info.kind === 'expr' ? s.exprErrors[expressionKey(info)] : null));
  let text: React.ReactNode = null;
  let cls = '';
  let hint: string | undefined;
  let show: (() => void) | undefined;
  if (info.kind === 'script') {
    const told = ({ message, line, column, script }: ScriptDiagnostic): string => {
      // it can be in a module that this script imports
      const other = script && script !== info.script.name ? doc.project.scripts.find((s) => s.name === script) : undefined;
      if (line && (other || !script || script === info.script.name)) show ??= () => showLine(other?.id ?? info.id, line, column);
      return `${other ? `${other.name}, ` : ''}${line ? `line ${line}: ` : ''}${message}`;
    };
    if (status?.running) text = 'Running in sandbox…';
    else if (status?.error) {
      cls = 'err';
      text = told(status.error);
    } else if (info.script.kind === 'module') text = `For other scripts: import { … } from "./${info.script.name}"`;
    else if (info.script.kind === 'plugin') text = plugin ? `✓ ${plugin.id} ${plugin.version} · adds ${contents(plugin)}` : 'Plugins run isolated in a sandbox worker (no network, no file access)';
    else if (status?.ok) {
      const { warnings } = status;
      text = `✓ ${counted(status.layers ?? 0, 'layer')} · ${Math.round(status.durationMs)} ms${warnings.length ? ` · ${counted(warnings.length, 'warning')}` : ''}`;
      if (warnings.length) hint = warnings.slice(0, 8).map(told).join('\n');
    } else text = info.script.kind === 'scene' ? 'Ctrl/Cmd+Enter to run · scripts run isolated in a sandbox worker (no network, no file access)' : 'Ctrl/Cmd+Enter to run';
  } else if (info.kind === 'prop') {
    const found = shaderProblems(info.path, info.code);
    const problem = found.map((x) => (x.line ? `line ${x.line}: ${x.message}` : x.message)).join(' · ') || diags[`layer:${info.layer.id}`];
    if (problem) {
      cls = 'err';
      text = problem;
      if (found[0]?.line) show = () => showLine(info.id, found[0].line);
    } else text = '✓ Shader compiled';
  } else if (info.kind === 'expr') {
    const problem = tabProblem(info);
    if (problem) {
      cls = 'err';
      text = `${info.code.includes('\n') ? `line ${problem.line}: ` : ''}${problem.message}`;
      show = () => showLine(info.id, problem.line);
    } else if (!info.code.trim()) text = 'JavaScript for one property, for example: wiggle(2, 30)';
    else text = info.on ? <ExpressionValue info={info} /> : 'Off: the property has its own value';
  } else text = 'Declarative composition code — edits are applied with Apply (Ctrl/Cmd+Enter)';
  return (
    <div className={`code-status ${cls}`}>
      {show ? (
        <button className="ellipsis grow" title={`${hint ?? text}\nClick to go there`} onClick={show} data-testid="show-problem">
          {text}
        </button>
      ) : (
        <span className="ellipsis grow" title={hint ?? (typeof text === 'string' ? text : undefined)}>
          {text}
        </span>
      )}
      {info.kind === 'script' && info.script.released ? <LeftOut script={info.script} /> : null}
      {cls === 'err' ? (
        <button className="btn small ghost" onClick={() => askAbout(CODE_ACTIONS.find((a) => a.needsProblem)!.prompt)} data-testid="fix-with-ai">
          <Sparkles size={11} /> Fix with AI
        </button>
      ) : null}
    </div>
  );
}

/** What the expression gives at the playhead. */
function ExpressionValue({ info }: { info: Extract<TabInfo, { kind: 'expr' }> }) {
  const time = useEditor((s) => s.times[info.comp.id] ?? 0);
  useUI((s) => s.exprTick);
  const value = engineHost.expressions.resolver(info.comp.id, info.layer.id, info.path, time);
  const round = (v: unknown): unknown => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : Array.isArray(v) ? v.map(round) : v);
  return <>{value === undefined ? '…' : `✓ ${JSON.stringify(round(value))} at ${time.toFixed(2)} s`}</>;
}

/* ------------------------------------------------------------------ editor */

/** Below this the minimap costs more code than it helps. */
const MINIMAP_MIN_WIDTH = 620;

function EditorHost({ info }: { info: TabInfo }) {
  const host = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  /** This mount has its editor; Monaco itself may have been loaded by an earlier one. */
  const [loaded, setLoaded] = useState(false);
  const infoRef = useRef(info);
  infoRef.current = info;
  const syntaxTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The edit waiting for its debounce; flushed early when the tab changes or unmounts. */
  const pending = useRef<{ entry: ModelEntry; timer: ReturnType<typeof setTimeout> } | null>(null);
  const openedOnce = useRef(false);

  // load Monaco lazily (large bundle) and create the editor once
  useEffect(() => {
    let disposed = false;
    void import('../code/monaco').then(({ setupMonaco }) => {
      if (disposed || !host.current) return;
      monacoNS = setupMonaco();
      const m = monacoNS;
      const e = m.editor.create(host.current, {
        theme: 'nexus-dark',
        automaticLayout: true,
        fontFamily: '"JetBrains Mono", ui-monospace, monospace',
        fontSize: 13,
        lineHeight: 20,
        minimap: { enabled: host.current.clientWidth >= MINIMAP_MIN_WIDTH, scale: 1, renderCharacters: false },
        scrollBeyondLastLine: false,
        tabSize: 2,
        smoothScrolling: true,
        cursorBlinking: 'smooth',
        renderLineHighlight: 'all',
        padding: { top: 8 },
        fixedOverflowWidgets: true,
        // files are for the project, see fileDrops.ts
        dropIntoEditor: { enabled: false },
        model: null,
      });
      e.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Enter, () => window.dispatchEvent(new CustomEvent('nexus:run-tab', { detail: infoRef.current.id })));
      e.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => run('file.save'));
      e.onDidLayoutChange((l) => e.updateOptions({ minimap: { enabled: l.width >= MINIMAP_MIN_WIDTH } }));
      editorRef.current = e;
      setLoaded(true);
    });
    return () => {
      disposed = true;
      flushPending();
      const e = editorRef.current;
      if (e) {
        const cur = [...models.entries()].find(([, v]) => v.model === e.getModel());
        if (cur) cur[1].view = e.saveViewState();
        e.dispose();
      }
      editorRef.current = null;
    };
  }, []);

  // switch model when the tab changes
  useEffect(() => {
    const e = editorRef.current;
    const m = monacoNS;
    if (!e || !m) return;
    flushPending();
    const prev = [...models.values()].find((v) => v.model === e.getModel());
    if (prev) prev.view = e.saveViewState();
    let entry = models.get(info.id);
    const initial = tabCode(info);
    if (!entry || entry.model.isDisposed()) {
      const ext = info.language === 'typescript' ? 'ts' : info.language === 'glsl' ? 'glsl' : 'js';
      const uri = m.Uri.parse(`file:///nexus/${encodeURIComponent(info.id)}.${ext}`);
      m.editor.getModel(uri)?.dispose();
      entry = { model: m.editor.createModel(initial, info.language, uri), view: null, dirty: false };
      models.set(info.id, entry);
      const ent = entry;
      ent.model.onDidChangeContent(() => {
        if (externalEdit) return;
        onUserEdit(ent);
      });
    } else if (entry.model.getLanguageId() !== info.language) {
      m.editor.setModelLanguage(entry.model, info.language);
    }
    void import('../code/monaco').then(({ applyTypings }) => applyTypings(info.typings));
    e.setModel(entry.model);
    if (entry.view) e.restoreViewState(entry.view);
    // Take focus when the user switches tabs, but not at startup: Space should play.
    if (openedOnce.current) e.focus();
    openedOnce.current = true;
    checkSyntax(entry);
  }, [info.id, loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  // a place that the status line or the console wants to show
  const reveal = useUI((s) => s.reveal);
  useEffect(() => {
    const e = editorRef.current;
    if (!loaded || !e || reveal?.tab !== info.id) return;
    const at = { lineNumber: Math.min(reveal.line, e.getModel()?.getLineCount() ?? 1), column: reveal.column };
    e.setPosition(at);
    e.revealPositionInCenter(at);
    e.focus();
    useUI.setState({ reveal: null });
  }, [reveal, info.id, loaded]);

  // plugins add names that scripts can use
  const pluginVersion = usePlugins((s) => s.version);
  useEffect(() => {
    if (loaded) void import('../code/monaco').then(({ applyTypings }) => applyTypings(infoRef.current.typings));
  }, [pluginVersion, loaded]);

  // external changes (undo, AI edits, visual edits regenerating comp code)
  useEffect(() => {
    const entry = models.get(info.id);
    if (!entry) return;
    if (info.kind !== 'comp' || !entry.dirty) setModelText(entry, tabCode(info));
  }, [info]);

  // what went wrong the last time it ran
  const runs = useUI((s) => s.scripts);
  const exprError = useUI((s) => (info.kind === 'expr' ? s.exprErrors[expressionKey(info)] : null));
  useEffect(() => {
    const entry = models.get(info.id);
    const m = monacoNS;
    if (!entry || !m) return;
    const found = info.kind === 'script' ? problemsIn(info.script, runs) : info.kind === 'expr' ? [tabProblem(info)] : [];
    m.editor.setModelMarkers(entry.model, 'nexus-runtime', found.flatMap((p) => (p?.line ? [marker(m, entry.model, p)] : [])));
  }, [runs, exprError, info.id, loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  // run / apply requests (toolbar button, Ctrl+Enter, command palette)
  useEffect(() => {
    const onRun = (ev: Event) => {
      const id = (ev as CustomEvent<string>).detail ?? useEditor.getState().activeTab;
      const cur = infoRef.current;
      if (id !== cur.id) return;
      const entry = models.get(cur.id);
      if (entry) flushCommit(entry);
      if (cur.kind === 'script') {
        const st = useUI.getState().scripts[cur.id];
        if (cur.script.kind === 'scene') {
          if (st?.running) scripts.cancel(cur.id);
          else void scripts.runScene(cur.id);
        } else if (cur.script.kind === 'macro') void scripts.runMacro(entry?.model.getValue() ?? cur.script.code, { name: cur.script.name, language: cur.script.language, scriptId: cur.id });
        else if (cur.script.kind === 'plugin') void plugins.ready().then(() => layout.show('plugins'));
        else ui.toast('Modules run when a scene script or macro imports them', 'info');
      } else if (cur.kind === 'comp' && entry) {
        void scripts.applyCompositionCode(cur.comp.id, entry.model.getValue()).then((ok) => {
          if (ok) {
            entry.dirty = false;
            setModelText(entry, scripts.compositionCode(cur.comp.id));
          }
        });
      }
    };
    const onApplyComp = () => onRun(new CustomEvent('nexus:run-tab', { detail: useEditor.getState().activeTab }));
    window.addEventListener('nexus:run-tab', onRun);
    window.addEventListener('nexus:apply-comp-code', onApplyComp);
    return () => {
      window.removeEventListener('nexus:run-tab', onRun);
      window.removeEventListener('nexus:apply-comp-code', onApplyComp);
    };
  }, []);

  function onUserEdit(entry: ModelEntry) {
    const id = [...models.entries()].find(([, v]) => v === entry)?.[0];
    if (!id) return;
    if (id.startsWith('comp-code:')) {
      entry.dirty = true;
      return;
    }
    if (pending.current && pending.current.entry !== entry) flushPending();
    clearTimeout(pending.current?.timer);
    pending.current = { entry, timer: setTimeout(() => flushCommit(entry), 250) };
    clearTimeout(syntaxTimer.current);
    syntaxTimer.current = setTimeout(() => checkSyntax(entry), 500);
  }

  function flushPending() {
    if (pending.current) flushCommit(pending.current.entry);
  }

  function flushCommit(entry: ModelEntry) {
    if (pending.current?.entry === entry) {
      clearTimeout(pending.current.timer);
      pending.current = null;
    }
    const id = [...models.entries()].find(([, v]) => v === entry)?.[0];
    if (!id) return;
    const text = entry.model.getValue();
    const project = useDoc.getState().project;
    if (id.startsWith('prop:')) {
      const cur = tabInfo(project, id);
      if (cur?.kind !== 'prop' || cur.code === text) return;
      A.setProp([cur.layer.id], cur.path, text, { merge: `code:${id}`, label: 'Edit shader code' });
      return;
    }
    if (id.startsWith('expr:')) {
      const cur = tabInfo(project, id);
      if (cur?.kind === 'expr' && cur.code !== text) A.setExpression(cur.layer.id, cur.path, text, { typing: true });
      return;
    }
    const script = project.scripts.find((s) => s.id === id);
    if (!script || script.code === text) return;
    A.updateScript(id, { code: text }, { merge: `script:${id}`, label: 'Edit script' });
    scripts.codeChanged(id);
  }

  function checkSyntax(entry: ModelEntry) {
    const m = monacoNS;
    const id = [...models.entries()].find(([, v]) => v === entry)?.[0];
    if (!m || !id) return;
    if (id.startsWith('prop:')) {
      const found = shaderProblems(id.slice(id.indexOf('|') + 1), entry.model.getValue());
      m.editor.setModelMarkers(entry.model, 'nexus-syntax', found.flatMap((d) => (d.line ? [marker(m, entry.model, d)] : [])));
      return;
    }
    const script = useDoc.getState().project.scripts.find((s) => s.id === id);
    const language = script?.language ?? 'javascript';
    void scripts.runtime.check(entry.model.getValue(), language, script?.name ?? 'code').then((d) => {
      if (entry.model.isDisposed()) return;
      m.editor.setModelMarkers(entry.model, 'nexus-syntax', d?.line ? [marker(m, entry.model, d)] : []);
    });
  }

  return (
    <>
      <div ref={host} className="code-host" data-testid="code-editor" />
      {!loaded ? <div className="empty" style={{ position: 'absolute', inset: 0 }}>Loading editor…</div> : null}
    </>
  );
}

/* ------------------------------------------------------------------ help */

const HELP: Record<string, Array<[string, string]>> = {
  scene: [
    ['scene.create(type, props)', 'Create a layer: circle, rect, star, path, text, image, video, particles, shader, scene3d, null, camera…'],
    ['animate(layer, { x, rotation, scale, duration, easing })', 'Tween any properties; also delay, at, yoyo/repeat. Returns a tween.'],
    ['layer.key(prop, t, value, easing) · layer.keys(prop, [[t, v, e], …])', 'Explicit keyframes for any property'],
    ['timeline(start).to(layer, opts).with(…).wait(s)', 'Sequence animations'],
    ['layer.expression(prop, code)', 'Per-frame expression, e.g. layer.expression("rotation", "time * 90")'],
    ['layer.effect(type, params)', 'Effects: blur, glow, bloom, chromaticAberration, noise, glitch, customShader…'],
    ['layer.mask({ rect | ellipse | points | d }) · layer.matte(src, mode) · layer.parent(p)', 'Masks, track mattes and parenting'],
    ['layer.object(kind, props)', '3D objects inside scene3d layers (box, sphere, text3d, model, lights…)'],
    ['controls({ count: 12, color: "#00E5FF" })', 'Values to change in the Properties panel, without touching the code'],
    ['audio("song.mp3").beats · .hits · .level("bass", t) · .pulse(0.3, t)', 'What is heard in a sound, to move things with it'],
    ['scene.background(c) · scene.setDuration(s) · scene.setFps(n) · scene.marker(t, label)', 'Composition settings from code'],
    ['random() · noise(x, y) · stagger(i, step) · lerp · map · hsl()', 'Deterministic helpers (Math.random is seeded too)'],
  ],
  macro: [
    ['comp · selection · time', 'Active composition, selected layers and the playhead'],
    ['project.comp(name) · project.createComposition(opts)', 'Find or create compositions'],
    ['comp.add(type, props) · comp.layer(name)', 'Add or find layers'],
    ['layer.set(prop, value, time?) · layer.key(prop, t, v, e)', 'Edit values and keyframes (with time → keyframe)'],
    ['layer.expression(prop, code | null) · layer.effect(type, params)', 'Expressions and effects'],
    ['layer.duplicate() · layer.remove() · layer.moveTo(i)', 'Arrange layers — the whole macro is one undo step'],
  ],
  comp: [
    ['composition({ … layers: [ … ] })', 'The whole composition as one declarative value'],
    ['layer(type, { name, transform, props, effects, masks })', 'One layer; values can be static or { keyframes: [[t, v, easing]] }'],
    ['Apply (Ctrl/Cmd+Enter)', 'Rebuilds the composition; untouched code regenerates from visual edits'],
  ],
  plugin: [
    ['export default definePlugin({ id, name, version, … })', 'One file, one plugin. Its id is part of every name it adds: "my.plugin/burst"'],
    ['generators: { burst: { name, params, create(scene, params) } }', 'New kinds of layers, for Layer ▸ New and scene.create()'],
    ['effects: { stripes: { name, category, glsl } }', 'vec4 effect(vec2 uv), with // @param uniforms. passes: [glsl, …] runs several in a row'],
    ['commands: { cascade: { name, needs, params, file, run(ctx) } }', 'Tools that edit the project like macros do: ctx.comp, ctx.selection, ctx.time, ctx.params, ctx.file'],
    ['presets: { pop: { name, category, run(ctx) } }', 'Like commands, listed under Animation Presets'],
    ['easings: { snap: (t) => … }', 'Curves for keyframes: easing: "my.plugin/snap"'],
    ['expressions: { orbit(radius, speed) { … } }', 'Functions for expressions. They see time, value, frame…'],
    ['{ value: 12, min: 0, max: 60, label, unit, options, group }', 'A parameter. A plain value works too: count: 12'],
  ],
  expr: [
    ['time · value · index', 'Seconds, the value without the expression, the place of the layer in the stack'],
    ['wiggle(freq, amount) · loopOut("cycle" | "pingpong")', 'Shake the value, or repeat its keyframes'],
    ['linear(t, t1, t2, from, to) · ease(…)', 'Turn a range of time into a range of values'],
    ['thisComp.layer("Name").rotation', 'Any property of another layer; .valueAtTime(time - 0.2) follows it later'],
    ['….effect("Glow")("outerStrength") · ….props.fontSize', 'Parameters of effects, and what a layer is made of'],
    ['key(n).time · key(n).value · numKeys', 'Its keyframes, the first is number 1'],
    ['audio().pulse(0.3) · audio().level("bass") · audio().beat()', 'The music: 1 on every beat, how loud it is (0 to 1), the number of the beat'],
    ['random() · noise(v) · posterizeTime(fps)', 'Chance that repeats exactly, and motion in steps'],
    ['[x, y] · 1 = 100 % · [r, g, b, a]', 'Points, scale and opacity, colors from 0 to 1'],
  ],
  module: [['export function …', 'Shared helpers. Scene scripts import them with import { fn } from "./ModuleName"']],
  prop: [
    ['vec4 effect(vec2 uv)', 'Effect shaders: return the color for uv; sampleTexture(uv) reads the layer'],
    ['void mainImage(out vec4 c, in vec2 fragCoord)', 'Shader layers (Shadertoy style): iTime, iResolution'],
    ['uniform float uX; // @param min=0 max=1', 'Expose uniforms as animatable properties (type=color for vec3/vec4)'],
    ['uniform sampler2D uX; // @param', 'An image, a video or a composition of the project. texture(uX, uv) reads it. Shadertoy code finds its channels by itself'],
  ],
};

/** Where the documentation has more about it. */
const GUIDE: Record<string, string> = {
  scene: 'SCRIPTING.md',
  macro: 'SCRIPTING.md#macros',
  module: 'SCRIPTING.md#modules',
  comp: 'SCRIPTING.md#composition-as-code',
  prop: 'SCRIPTING.md#effects',
  plugin: 'PLUGIN_SDK.md',
  expr: 'EXPRESSIONS.md',
};

function ApiHelp({ kind }: { kind: string }) {
  const rows = HELP[kind] ?? HELP.scene;
  return (
    <div style={{ width: 280, borderLeft: '1px solid var(--line)', overflow: 'auto', padding: 10, fontSize: 11.5, flexShrink: 0 }}>
      <div className="row" style={{ marginBottom: 8 }}>
        <b className="grow">API reference</b>
        <button className="btn small" onClick={() => openDocs(GUIDE[kind] ?? GUIDE.scene)} data-testid="api-guide">
          <BookOpen size={11} /> Guide
        </button>
      </div>
      {rows.map(([sig, doc]) => (
        <div key={sig} style={{ marginBottom: 8 }}>
          <div className="mono" style={{ color: 'var(--accent)', fontSize: 11 }}>
            {sig}
          </div>
          <div className="faint">{doc}</div>
        </div>
      ))}
      <div className="faint" style={{ marginTop: 10 }}>
        Autocomplete (Ctrl+Space) and hover docs cover the full API. Scripts run in an isolated worker without DOM, network or file access.
      </div>
    </div>
  );
}
