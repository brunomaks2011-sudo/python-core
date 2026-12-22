/**
 * The code assistant's file blocks: "// file: name" proposes new content for an open file,
 * "// new: name (kind)" a new script. Every proposal is tried in the sandbox before it is
 * shown, and nothing changes until it is accepted.
 */
import { createScript, uid, type Project, type ScriptKind } from '@nexus/core';
import { codeBlocks, errorReport, type Verdict } from '@nexus/ai';
import * as A from '../../state/actions';
import { doc } from '../../state/doc';
import { applyTabCode, checkScript, checkTabCode, tabCode, tabInfo } from '../codeTabs';
import { scripts } from '../scripts';
import { problemLabel } from './scene';
import type { CodeChange } from './threads';

const HEAD = /^\s*(?:\/\/|\/\*|#)\s*(file|new)\s*:\s*(.+?)\s*(?:\*\/)?\s*$/i;

const same = (a: string, b: string) => a.trim().replace(/\.(m?[jt]s|glsl)$/i, '').toLowerCase() === b.trim().replace(/\.(m?[jt]s|glsl)$/i, '').toLowerCase();

/** Name and action of a block that belongs to a file, or null for a plain snippet. */
export function fileHeader(code: string): { action: 'file' | 'new'; name: string; kind: ScriptKind; code: string } | null {
  const nl = code.indexOf('\n');
  const m = HEAD.exec(nl < 0 ? code : code.slice(0, nl));
  if (!m) return null;
  const k = /\((scene|macro|module|plugin)(?: script)?\)\s*$/i.exec(m[2]);
  return {
    action: m[1].toLowerCase() as 'file' | 'new',
    name: m[2].replace(/\((scene|macro|module|plugin)(?: script)?\)\s*$/i, '').replace(/^["“”'`]|["“”'`]$/g, '').trim().slice(0, 80) || 'Script',
    kind: (k?.[1].toLowerCase() as ScriptKind | undefined) ?? 'scene',
    code: nl < 0 ? '' : code.slice(nl + 1).replace(/^\n+/, ''),
  };
}

/** File blocks of an answer. `attached` is the tab that was sent with the request. */
export function changesIn(answer: string, attached: string | null, project: Project): CodeChange[] {
  const out: CodeChange[] = [];
  for (const b of codeBlocks(answer)) {
    if (!b.closed) continue;
    const h = fileHeader(b.code);
    if (!h || !h.code.trim()) continue;
    let tab: string | null = null;
    if (h.action === 'file') {
      const open = attached ? tabInfo(project, attached) : null;
      if (open && same(open.title, h.name)) tab = open.id;
      else tab = project.scripts.find((s) => same(s.name, h.name))?.id ?? open?.id ?? null;
    }
    const info = tab ? tabInfo(project, tab) : null;
    // the last version of a file wins
    if (tab) {
      const i = out.findIndex((c) => c.tab === tab);
      if (i >= 0) out.splice(i, 1);
    }
    out.push({ id: uid('chg'), name: info?.title ?? h.name, code: h.code, tab: info ? tab : null, kind: info?.kind === 'script' ? info.script.kind : h.kind, before: info ? tabCode(info) : '', state: 'open' });
  }
  return out;
}

/** Try every proposal. */
export async function tryChanges(answer: string, attached: string | null, signal?: AbortSignal): Promise<Verdict<CodeChange[]>> {
  const changes = changesIn(answer, attached, doc.project);
  if (!changes.length) return { ok: true, value: null };
  for (const c of changes) {
    const info = c.tab ? tabInfo(doc.project, c.tab) : null;
    const problem = info ? await checkTabCode(info, c.code, signal) : await checkScript(createScript({ name: c.name, kind: c.kind, code: c.code }), signal);
    signal?.throwIfAborted();
    if (problem) {
      return { ok: false, report: `${JSON.stringify(c.name)}: ${errorReport(problem.message, c.code, problem.line, problem.column)}`, label: `${c.name}: ${problemLabel(problem)}`.slice(0, 200) };
    }
  }
  return { ok: true, value: changes };
}

/** Accept a proposal. Returns false when there is nowhere to put it any more. */
export function applyChange(c: CodeChange): boolean {
  if (!c.tab) {
    const key = uid('change');
    const id = A.newScript(c.kind, { name: c.name, code: c.code, origin: 'ai' }, { merge: key });
    if (c.kind === 'scene') void scripts.runScene(id, { joins: key });
    return true;
  }
  const info = tabInfo(doc.project, c.tab);
  if (!info) return false;
  applyTabCode(info, c.code, `AI: edit ${info.title}`);
  return true;
}
