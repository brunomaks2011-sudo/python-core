/**
 * The documentation inside the app. The Documentation panel shows the pages of docPages.ts;
 * everything else opens a place in them with `openDocs`.
 */
import { create } from 'zustand';
import * as A from '../state/actions';
import { ui } from '../state/ui';
import { commitScene, planScene, showScene, tryScene } from './ai/scene';
import { GUIDES, type DocBlock } from './docPages';
import { layout } from './layout';

/* ------------------------------------------------------------------ where the reader is */

export interface DocPlace {
  file: string;
  /** A heading, or null for `scroll`. */
  slug: string | null;
  /** Kept up to date by the panel, for the way back. */
  scroll: number;
}

export const useDocs = create<{ at: DocPlace; back: DocPlace[] }>(() => ({ at: { file: GUIDES[0].file, slug: null, scroll: 0 }, back: [] }));

/** Where a link in a page leads: a place in the documentation, or null. */
export function resolveDocLink(href: string, from: string): Pick<DocPlace, 'file' | 'slug'> | null {
  const [path, slug] = href.split('#');
  const file = path === '' ? from : path;
  return GUIDES.some((g) => g.file === file) ? { file, slug: slug || null } : null;
}

/** Open the documentation, at `SCRIPTING.md#sound` for example. */
export function openDocs(target = ''): void {
  const s = useDocs.getState();
  const place = target ? resolveDocLink(target, s.at.file) : null;
  if (place) useDocs.setState({ at: { ...place, scroll: 0 }, back: [...s.back, s.at].slice(-50) });
  layout.show('docs');
}

export function docsBack(): void {
  const { back } = useDocs.getState();
  const last = back.at(-1);
  if (last) useDocs.setState({ at: { ...last, slug: null }, back: back.slice(0, -1) });
}

/* ------------------------------------------------------------------ examples */

/** What can be done with a listing besides copying it. Sounds and modules are not at hand here. */
export function exampleAction(b: Extract<DocBlock, { kind: 'code' }>, title: string): { label: string; run: () => Promise<void> | void } | null {
  if (b.role === 'scene' && !/\baudio\(|^import\b/m.test(b.code)) {
    return {
      label: 'Try It',
      run: async () => {
        const v = await tryScene(planScene('auto', { origin: 'template' }), b.code);
        if (!v.ok) return ui.toast('The example did not run', 'error', { detail: v.label });
        if (!v.value) return;
        const done = commitScene(v.value, { title, label: `Example: ${title}` });
        showScene(done.compId, done.scriptId);
      },
    };
  }
  if (b.role === 'macro' || b.role === 'plugin') return { label: `Open as ${b.role === 'macro' ? 'Macro' : 'Plugin'}`, run: () => void A.newScript(b.role as 'macro' | 'plugin', { name: title, code: b.code, origin: 'template' }) };
  return null;
}
