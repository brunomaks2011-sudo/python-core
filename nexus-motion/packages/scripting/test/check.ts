import ts from 'typescript';
import { SCRIPT_CHECK_IGNORED, SCRIPT_CHECK_OPTIONS } from '../src/typings';

/** Check scripts together, like tabs that are open in the code editor. */
export function check(typings: string, scripts: Record<string, string>): string[] {
  const files = new Map([['/api.d.ts', typings], ...Object.entries(scripts).map(([name, code]) => [`/${name}`, code] as const)]);
  const options = { ...SCRIPT_CHECK_OPTIONS, lib: SCRIPT_CHECK_OPTIONS.lib.map((l) => `lib.${l}.d.ts`), noEmit: true, types: [] } as ts.CompilerOptions;
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists, readFile } = host;
  host.getSourceFile = (name, version) => (files.has(name) ? ts.createSourceFile(name, files.get(name)!, version) : getSourceFile(name, version));
  host.fileExists = (name) => files.has(name) || fileExists(name);
  host.readFile = (name) => files.get(name) ?? readFile(name);
  return ts
    .getPreEmitDiagnostics(ts.createProgram([...files.keys()], options, host))
    .filter((d) => !SCRIPT_CHECK_IGNORED.includes(d.code))
    .map((d) => {
      const line = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : 0;
      return `${d.file?.fileName ?? ''}:${line} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`.slice(0, 400);
    });
}
