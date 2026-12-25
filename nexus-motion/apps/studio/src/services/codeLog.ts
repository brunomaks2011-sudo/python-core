/** What code says while it runs, and what goes wrong in it, for the console. */
import type { RunLog, ScriptDiagnostic } from '@nexus/scripting';
import { doc } from '../state/doc';
import { ui, type ConsoleLevel } from '../state/ui';

/** Log a message about the code of a tab in the code panel. A click leads to the line, which can be in a module. */
export function logCode(level: ConsoleLevel, { message, line, column, script }: ScriptDiagnostic, source: string, tab?: string): void {
  const all = doc.project.scripts;
  const main = all.find((s) => s.id === tab)?.name ?? source;
  const other = script && script !== main ? all.find((s) => s.name === script) : undefined;
  // the code of an installed plugin cannot be shown
  const at = !script || script === main || other ? { line, column } : {};
  ui.log(level, message, source, { tab: other?.id ?? tab, inside: other?.name, ...at });
}

/** Log what the code itself writes to the console. */
export const logLine = ({ level, text, line, column, script }: RunLog, source: string, tab?: string): void => logCode(level, { message: text, line, column, script }, source, tab);
