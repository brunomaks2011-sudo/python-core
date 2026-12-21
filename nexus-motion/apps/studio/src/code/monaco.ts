/**
 * Monaco editor setup: workers, the NEXUS dark theme, a GLSL language, and the
 * TypeScript language service configured with the scripting API typings so scene
 * scripts, macros and composition code get autocomplete, hover docs and type errors.
 */
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import 'monaco-editor/esm/vs/editor/edcore.main';
import 'monaco-editor/esm/vs/language/typescript/monaco.contribution';
import 'monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution';
import 'monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import TsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';
import { declarativeTypings, expressionTypings, macroTypings, sceneTypings } from '@nexus/scripting';

export { monaco };

export type TypingsKind = 'scene' | 'module' | 'macro' | 'declarative' | 'expression' | 'none';

let ready = false;
let currentTypings: TypingsKind | null = null;

/** Diagnostics that make no sense for sandbox scripts (top-level return/await, imports of project modules). */
const IGNORED_DIAGNOSTICS = [1108, 1375, 1378, 2307, 7016, 2792, 1208];

type TsLanguages = {
  javascriptDefaults: TsDefaults;
  typescriptDefaults: TsDefaults;
  ScriptTarget: Record<string, number>;
  ModuleKind: Record<string, number>;
  ModuleResolutionKind: Record<string, number>;
};
type TsDefaults = {
  setCompilerOptions(o: Record<string, unknown>): void;
  setDiagnosticsOptions(o: Record<string, unknown>): void;
  setExtraLibs(libs: Array<{ content: string; filePath?: string }>): void;
  setEagerModelSync(v: boolean): void;
};

function ts(): TsLanguages {
  return (monaco.languages as unknown as { typescript: TsLanguages }).typescript;
}

export function setupMonaco(): typeof monaco {
  if (ready) return monaco;
  ready = true;
  // closing an editor cancels its pending work, which Monaco reports as a rejected promise
  window.addEventListener('unhandledrejection', (e) => {
    if ((e.reason as Error | undefined)?.name === 'Canceled') e.preventDefault();
  });
  (self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = {
    getWorker(_: string, label: string) {
      if (label === 'typescript' || label === 'javascript') return new TsWorker();
      return new EditorWorker();
    },
  };

  monaco.editor.defineTheme('nexus-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '5b6375', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'c792ea' },
      { token: 'string', foreground: 'c3e88d' },
      { token: 'number', foreground: 'f78c6c' },
      { token: 'type', foreground: '82aaff' },
      { token: 'type.identifier', foreground: '82aaff' },
      { token: 'identifier', foreground: 'd9dee8' },
      { token: 'delimiter', foreground: '8d96a8' },
      { token: 'predefined', foreground: '00e5ff' },
      { token: 'keyword.directive', foreground: 'ff6bd6' },
    ],
    colors: {
      'editor.background': '#0b0d12',
      'editor.foreground': '#d9dee8',
      'editorLineNumber.foreground': '#3a4152',
      'editorLineNumber.activeForeground': '#8d96a8',
      'editor.lineHighlightBackground': '#11141b',
      'editor.selectionBackground': '#1f3b4d',
      'editor.inactiveSelectionBackground': '#18232d',
      'editorCursor.foreground': '#00e5ff',
      'editorIndentGuide.background1': '#1a1e27',
      'editorIndentGuide.activeBackground1': '#2b3140',
      'editorWidget.background': '#12151c',
      'editorWidget.border': '#232835',
      'editorSuggestWidget.background': '#12151c',
      'editorSuggestWidget.selectedBackground': '#1b2a36',
      'editorHoverWidget.background': '#12151c',
      'scrollbarSlider.background': '#2b314080',
      'scrollbarSlider.hoverBackground': '#3a425580',
      'minimap.background': '#0b0d12',
    },
  });

  registerGlsl();

  const t = ts();
  for (const d of [t.javascriptDefaults, t.typescriptDefaults]) {
    d.setCompilerOptions({
      target: t.ScriptTarget.ES2020,
      module: t.ModuleKind.ESNext,
      moduleResolution: t.ModuleResolutionKind.NodeJs,
      allowNonTsExtensions: true,
      allowJs: true,
      checkJs: true,
      strict: false,
      noImplicitAny: false,
      lib: ['es2022'],
    });
    d.setDiagnosticsOptions({ noSemanticValidation: false, noSyntaxValidation: false, diagnosticCodesToIgnore: IGNORED_DIAGNOSTICS });
    d.setEagerModelSync(true);
  }
  return monaco;
}

/** Swap the global declarations to match the kind of code being edited. */
export function applyTypings(kind: TypingsKind): void {
  if (kind === currentTypings) return;
  currentTypings = kind;
  const content =
    kind === 'scene' || kind === 'module'
      ? sceneTypings()
      : kind === 'macro'
        ? macroTypings()
        : kind === 'declarative'
          ? declarativeTypings()
          : kind === 'expression'
            ? expressionTypings()
            : '';
  const libs = content ? [{ content, filePath: `file:///nexus-${kind}.d.ts` }] : [];
  const t = ts();
  t.javascriptDefaults.setExtraLibs(libs);
  t.typescriptDefaults.setExtraLibs(libs);
}

function registerGlsl() {
  monaco.languages.register({ id: 'glsl', extensions: ['.glsl', '.frag', '.vert'], aliases: ['GLSL'] });
  monaco.languages.setLanguageConfiguration('glsl', {
    comments: { lineComment: '//', blockComment: ['/*', '*/'] },
    brackets: [
      ['{', '}'],
      ['[', ']'],
      ['(', ')'],
    ],
    autoClosingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
    ],
  });
  monaco.languages.setMonarchTokensProvider('glsl', {
    keywords: ['attribute', 'const', 'uniform', 'varying', 'break', 'continue', 'do', 'for', 'while', 'if', 'else', 'in', 'out', 'inout', 'return', 'discard', 'struct', 'precision', 'highp', 'mediump', 'lowp', 'true', 'false', 'layout', 'flat', 'smooth'],
    typeKeywords: ['float', 'int', 'uint', 'void', 'bool', 'vec2', 'vec3', 'vec4', 'ivec2', 'ivec3', 'ivec4', 'bvec2', 'bvec3', 'bvec4', 'mat2', 'mat3', 'mat4', 'sampler2D', 'samplerCube'],
    builtins: [
      'radians', 'degrees', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'pow', 'exp', 'log', 'exp2', 'log2', 'sqrt', 'inversesqrt', 'abs', 'sign', 'floor', 'ceil', 'fract', 'mod', 'min', 'max',
      'clamp', 'mix', 'step', 'smoothstep', 'length', 'distance', 'dot', 'cross', 'normalize', 'reflect', 'refract', 'texture', 'texture2D', 'dFdx', 'dFdy', 'fwidth',
      'sampleTexture', 'uTime', 'uResolution', 'effect', 'mainImage', 'iTime', 'iResolution', 'fragCoord', 'fragColor',
    ],
    tokenizer: {
      root: [
        [/#\s*\w+/, 'keyword.directive'],
        [/\/\/.*$/, 'comment'],
        [/\/\*/, 'comment', '@comment'],
        [/\d*\.\d+([eE][-+]?\d+)?[fF]?/, 'number'],
        [/\d+[uU]?/, 'number'],
        [
          /[a-zA-Z_]\w*/,
          {
            cases: {
              '@keywords': 'keyword',
              '@typeKeywords': 'type',
              '@builtins': 'predefined',
              '@default': 'identifier',
            },
          },
        ],
        [/[{}()[\]]/, '@brackets'],
        [/[;,.]/, 'delimiter'],
      ],
      comment: [
        [/[^/*]+/, 'comment'],
        [/\*\//, 'comment', '@pop'],
        [/[/*]/, 'comment'],
      ],
    },
  } as monaco.languages.IMonarchLanguage);
}
