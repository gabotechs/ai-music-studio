/**
 * Configures Monaco Editor with Strudel's TypeScript `.d.ts` stubs and
 * official VS Code TextMate highlighting + `one-dark-pro` theme via Shiki.
 */

import { shikiToMonaco } from '@shikijs/monaco';
import { Pattern } from '@strudel/web';
import * as monaco from 'monaco-editor';
import { createHighlighter } from 'shiki';
import { buildLocalSamplesDts, STRUDEL_BASE_DTS } from './strudelTypes';

let initialized = false;
let shikiReady: Promise<void> | null = null;
let localSamplesLibDisposable: monaco.IDisposable | null = null;

/**
 * Reflects all methods on Strudel's `Pattern.prototype` into a merged
 * `interface Pattern` declaration so every real Strudel method is recognized
 * by Monaco's TypeScript checker while preserving rich JSDoc from `STRUDEL_BASE_DTS`.
 */
function buildRuntimePatternDts(): string {
  const documented = new Set<string>();
  for (const match of STRUDEL_BASE_DTS.matchAll(/^\s+([A-Za-z_]\w*)\s*\(/gm)) {
    documented.add(match[1]);
  }

  const proto = (Pattern as { prototype?: Record<string, unknown> } | undefined)
    ?.prototype;
  if (!proto) return '';

  const extraMethods = Object.getOwnPropertyNames(proto)
    .filter(
      (name) =>
        /^[A-Za-z_$][\w$]*$/.test(name) &&
        name !== 'constructor' &&
        !documented.has(name),
    )
    .sort()
    .map((name) => `  ${name}(...args: any[]): Pattern;`)
    .join('\n');

  return `interface Pattern {\n${extraMethods}\n}\n`;
}

/** One-time Monaco JavaScript/TypeScript language service + Shiki theme setup. */
export function ensureMonacoConfigured(): void {
  if (initialized) return;
  initialized = true;

  const jsDefaults = monaco.typescript.javascriptDefaults;

  jsDefaults.setCompilerOptions({
    target: monaco.typescript.ScriptTarget.ES2020,
    allowNonTsExtensions: true,
    allowJs: true,
    checkJs: true,
    allowUnusedLabels: true,
    noEmit: true,
  });

  jsDefaults.setDiagnosticsOptions({
    noSemanticValidation: false,
    noSyntaxValidation: false,
  });

  jsDefaults.addExtraLib(STRUDEL_BASE_DTS, 'ts:strudel.d.ts');
  const runtimePatternDts = buildRuntimePatternDts();
  if (runtimePatternDts) {
    jsDefaults.addExtraLib(runtimePatternDts, 'ts:strudel-runtime.d.ts');
  }
  updateMonacoLocalSamples([]);

  shikiReady = createHighlighter({
    themes: ['one-dark-pro'],
    langs: ['javascript'],
  }).then((highlighter) => {
    shikiToMonaco(highlighter, monaco);
    monaco.editor.setTheme('one-dark-pro');
  });
}

/** Resolves once Shiki's `one-dark-pro` TextMate grammar and theme are registered. */
export function waitForMonacoTheme(): Promise<void> {
  ensureMonacoConfigured();
  return shikiReady ?? Promise.resolve();
}

/** Updates the dynamic `ts:strudel-samples.d.ts` extra lib with loaded sample names. */
export function updateMonacoLocalSamples(localSamples: string[]): void {
  localSamplesLibDisposable?.dispose();
  localSamplesLibDisposable = monaco.typescript.javascriptDefaults.addExtraLib(
    buildLocalSamplesDts(localSamples),
    'ts:strudel-samples.d.ts',
  );
}

export { monaco };
