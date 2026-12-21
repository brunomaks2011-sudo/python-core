/**
 * Ready-made scene scripts (examples/scenes). They work without any AI service and are
 * ordinary scripts: run in the sandbox, editable, and a starting point for AI changes.
 */
import { metaComments } from '@nexus/ai';
import { ui } from '../../state/ui';
import { commitScene, planScene, showScene, tryScene } from './scene';

export interface Template {
  id: string;
  title: string;
  about: string;
  code: string;
}

const files = import.meta.glob<string>('../../../../../examples/scenes/*.js', { query: '?raw', import: 'default', eager: true });

export const TEMPLATES: Template[] = Object.entries(files)
  .map(([path, source]) => {
    const meta = metaComments(source);
    const id = path.split('/').pop()!.replace(/\.js$/, '');
    // the description is for the gallery, not for the script
    return { id, title: meta.title ?? id, about: meta.about ?? '', code: source.replace(/^\/\/ (title|about):.*\n/gm, '').trimStart() };
  })
  .sort((a, b) => a.title.localeCompare(b.title));

/** Build a template: into the open composition when it is empty, else into a new one. */
export async function buildTemplate(id: string): Promise<string | null> {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) return null;
  ui.status(`Building ${t.title}…`);
  const v = await tryScene(planScene('auto', { origin: 'template' }), t.code);
  if (!v.ok || !v.value) {
    ui.toast(`${t.title} could not be built`, 'error', { detail: v.ok ? undefined : v.label });
    return null;
  }
  const done = commitScene(v.value, { title: t.title, label: `Template: ${t.title}` });
  showScene(done.compId, done.scriptId);
  ui.status(`${t.title} added`);
  return done.compId;
}
