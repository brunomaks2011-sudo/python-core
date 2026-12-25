/**
 * Plugins: those written in this project, installed on this computer, carried by the project
 * and included with the app, and everything they add, ready to use from here.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight, CircleAlert, Download, MoreHorizontal, Plus, Puzzle } from 'lucide-react';
import { compareVersions, pluginType, type CommandKind, type PluginManifest, type PluginSource } from '@nexus/scripting';
import * as A from '../state/actions';
import { editor, useEditor } from '../state/editor';
import { ui } from '../state/ui';
import { openDocs } from '../services/docs';
import { layout } from '../services/layout';
import { plugins, usePlugins, type PluginCopy } from '../services/plugins';
import {
  addBundled,
  bundledPlugins,
  contents,
  editPlugin,
  insertGenerator,
  installPlugin,
  installPluginFiles,
  newPlugin,
  removePlugin,
  savePluginFile,
  startTool,
  toolLabel,
  type BundledPlugin,
} from '../services/pluginTools';
import { openMenu, SEP, type MenuItem } from '../components/Menu';
import { Toggle } from '../components/fields';

const GROUPS: Array<{ from: PluginCopy['from']; title: string }> = [
  { from: 'script', title: 'Written in this project' },
  { from: 'library', title: 'Installed' },
  { from: 'project', title: 'Comes with this project' },
];

export function PluginsPanel() {
  const copies = usePlugins((s) => s.copies);
  const [bundled, setBundled] = useState<BundledPlugin[]>([]);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {
    void bundledPlugins().then(setBundled, () => {});
  }, []);
  const toggle = (key: string) => setOpen((o) => ({ ...o, [key]: !o[key] }));
  // the copy in the project says nothing new while the same version is installed
  const shown = copies.filter((c) => c.from !== 'project' || c.active || !copies.some((o) => o.from !== 'project' && o.manifest && o.manifest.id === c.manifest?.id));
  const more = bundled.filter((b) => {
    const installed = copies.find((c) => c.from === 'library' && c.manifest?.id === b.manifest.id)?.manifest;
    return !installed || compareVersions(b.manifest.version, installed.version) > 0;
  });
  return (
    <div className="panel" data-panel="plugins">
      <div className="panel-toolbar">
        <button className="btn small" onClick={newPlugin} title="Write a plugin in this project" data-testid="plugin-new">
          <Plus size={12} /> New plugin
        </button>
        <button className="btn small" onClick={() => void installPluginFiles()} title="Install a plugin from a .js or .ts file" data-testid="plugin-install">
          <Download size={12} /> Install from file…
        </button>
      </div>
      <div className="panel-body" style={{ padding: '0 0 8px' }}>
        {GROUPS.map(({ from, title }) => {
          const list = shown.filter((c) => c.from === from);
          return list.length ? (
            <div key={from}>
              <div className="list-group">{title}</div>
              {list.map((c) => (
                <Item key={c.key} id={c.key} name={c.manifest?.name ?? c.name} manifest={c.manifest} error={c.error?.message} open={!!open[c.key]} onToggle={() => toggle(c.key)} usable={c.active} badge={<State copy={c} copies={copies} />} actions={<Actions copy={c} />} />
              ))}
            </div>
          ) : null;
        })}
        {more.length ? <div className="list-group">Included with NEXUS MOTION</div> : null}
        {more.map((b) => {
          const key = `bundled:${b.manifest.id}`;
          const update = copies.some((c) => c.from === 'library' && c.manifest?.id === b.manifest.id);
          return (
            <Item
              key={key}
              id={key}
              name={b.manifest.name}
              manifest={b.manifest}
              open={!!open[key]}
              onToggle={() => toggle(key)}
              actions={
                <button className="btn small" onClick={() => void addBundled(b)} title={update ? 'Replace the installed version' : 'Install for all projects'} data-testid="plugin-add">
                  {update ? 'Update' : 'Add'}
                </button>
              }
            />
          );
        })}
        <div className="faint" style={{ padding: '12px 12px 4px', fontSize: 11, lineHeight: 1.5 }}>
          Plugins run in a sandbox without access to files, keys or the internet. Projects carry a copy of the plugins they use.{' '}
          <button className="text-link" onClick={() => openDocs('PLUGIN_SDK.md')}>
            How to write one
          </button>
        </div>
      </div>
    </div>
  );
}

function Item({ id, name, manifest: m, error, open, onToggle, usable, badge, actions }: { id: string; name: string; manifest: PluginManifest | null; error?: string; open: boolean; onToggle: () => void; usable?: boolean; badge?: ReactNode; actions: ReactNode }) {
  return (
    <div className="card" style={{ margin: '4px 8px' }} data-plugin={m?.id ?? name} data-copy={id}>
      <div className="card-head" style={{ borderBottom: open ? undefined : 0, cursor: 'default' }} onClick={onToggle}>
        <ChevronRight size={12} className="faint" style={{ transform: open ? 'rotate(90deg)' : undefined, transition: 'transform .12s', flex: 'none' }} />
        {error ? <CircleAlert size={14} style={{ color: 'var(--danger)', flex: 'none' }} /> : <Puzzle size={14} style={{ color: usable ? 'var(--accent)' : 'var(--text-dim)', flex: 'none' }} />}
        <span className="ellipsis" style={{ fontWeight: 600 }} title={name}>
          {name}
        </span>
        <span className="faint mono" style={{ fontSize: 10.5 }}>
          {m?.version}
        </span>
        {badge}
        <span className="grow" />
        <span className="row" style={{ gap: 4 }} onClick={(e) => e.stopPropagation()}>
          {actions}
        </span>
      </div>
      {open ? (
        <div className="card-body" style={{ fontSize: 11.5, lineHeight: 1.5 }}>
          {error ? <div style={{ color: 'var(--danger)', padding: '4px 2px' }}>{error}</div> : null}
          {m ? (
            <>
              <div className="muted" style={{ padding: '4px 2px 2px' }}>
                {m.description ?? `Adds ${contents(m)}.`}
                {m.author ? ` By ${m.author}.` : ''}
              </div>
              <Contents m={m} usable={!!usable} />
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Why a copy is not the one in use, if it is not. */
function State({ copy, copies }: { copy: PluginCopy; copies: PluginCopy[] }) {
  if (copy.active || copy.error || !copy.enabled) return copy.enabled ? null : <span className="badge">off</span>;
  const used = copies.find((c) => c.active && c.manifest?.id === copy.manifest?.id);
  return used ? (
    <span className="badge" title={used.from === 'script' ? 'The script in this project is used instead' : `Version ${used.manifest?.version} is used instead`}>
      not in use
    </span>
  ) : null;
}

function Actions({ copy: c }: { copy: PluginCopy }) {
  const source: PluginSource = { code: c.code, language: c.language };
  const m = c.manifest;
  const menu = (): MenuItem[] => {
    const install = { label: 'Install for All Projects…', disabled: !m, run: () => void installPlugin(source, c.name) };
    const edit = { label: 'Edit a Copy in This Project', disabled: !m, run: () => m && editPlugin(source, m) };
    const save = { label: 'Save as File…', disabled: !m, run: () => m && void savePluginFile(source, m.id) };
    if (c.from === 'script') return [{ label: 'Show Code', run: () => (editor.openTab(c.scriptId!), layout.show('code')) }, install, save];
    if (c.from === 'project') return [install, edit, save];
    return [edit, save, SEP, { label: 'Remove…', run: () => m && void removePlugin(m) }];
  };
  return (
    <>
      {c.from === 'library' && m ? <Toggle value={c.enabled} onChange={(on) => void plugins.setEnabled(m.id, on)} title={c.enabled ? 'Switch off' : 'Switch on'} /> : null}
      <button className="icon-btn sm" title="More" onClick={(e) => openMenu(e.clientX, e.clientY, menu())} data-testid="plugin-more">
        <MoreHorizontal />
      </button>
    </>
  );
}

function Contents({ m, usable }: { m: PluginManifest; usable: boolean }) {
  const hasComp = useEditor((s) => !!s.compId);
  const applyEffect = (type: string, name: string) => {
    if (useEditor.getState().selection.layers.length) A.addEffect(type);
    else ui.toast('Select a layer first', 'warn', { detail: `“${name}” is applied to the selected layers.` });
  };
  const tools = (kind: CommandKind, verb: string) => m[kind].map((t) => <Row key={`${kind}/${t.key}`} name={toolLabel(t)} description={t.description} usable={usable} verb={verb} run={() => void startTool({ plugin: m.id, kind, key: t.key })} />);
  return (
    <>
      <Group title="Layers" list={m.generators.map((g) => <Row key={g.key} name={g.name} description={g.description} usable={usable && hasComp} verb="Add" run={() => void insertGenerator(pluginType(m.id, g.key))} />)} />
      <Group title="Effects" list={m.effects.map((e) => <Row key={e.key} name={e.name} description={e.description} usable={usable} verb="Apply" run={() => applyEffect(pluginType(m.id, e.key), e.name)} />)} />
      <Group title="Tools" list={tools('commands', 'Run')} />
      <Group title="Animation presets" list={tools('presets', 'Apply')} />
      <Group title="Easings" list={m.easings.map((e) => <Row key={e.key} name={e.name} code={`"${pluginType(m.id, e.key)}"`} />)} />
      <Group title="In expressions" list={m.functions.map((f) => <Row key={f} name={`${f}()`} mono />)} />
    </>
  );
}

function Group({ title, list }: { title: string; list: ReactNode[] }) {
  if (!list.length) return null;
  return (
    <>
      <div className="list-group" style={{ padding: '6px 2px 2px' }}>
        {title}
      </div>
      {list}
    </>
  );
}

function Row({ name, description, code, mono, usable, verb, run }: { name: string; description?: string; code?: string; mono?: boolean; usable?: boolean; verb?: string; run?: () => void }) {
  return (
    <div className="row" style={{ minHeight: 24, padding: '0 2px' }} title={description}>
      <span className={`ellipsis grow${mono ? ' mono' : ''}`}>{name}</span>
      {code ? <span className="faint mono ellipsis" style={{ fontSize: 10.5, userSelect: 'text' }}>{code}</span> : null}
      {run && usable ? (
        <button className="btn small ghost" onClick={run}>
          {verb}
        </button>
      ) : null}
    </div>
  );
}
