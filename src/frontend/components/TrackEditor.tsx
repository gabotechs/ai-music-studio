/**
 * Editable Monaco Editor for `.strudel` tracks with TypeScript-powered
 * IntelliSense (via `strudel.d.ts` stubs), inline JSDoc hover docs,
 * optional Vim mode, and `Cmd/Ctrl+Enter` live evaluation.
 */

import { initVimMode, VimMode, type VimModeInstance } from 'monaco-vim';
import { type Ref, useEffect, useImperativeHandle, useRef } from 'react';
import { errorToDiagnostics } from '../lib/diagnostics';
import { computeGitGutterChanges, type GitGutterKind } from '../lib/gitGutter';
import {
  ensureMonacoConfigured,
  monaco,
  updateMonacoLocalSamples,
  waitForMonacoTheme,
} from '../lib/monaco';
import { STRUDEL_CALLABLES } from '../lib/strudelTypes';

const GUTTER_DECORATION_STYLE: Record<
  GitGutterKind,
  { className: string; rulerColor: string }
> = {
  added: { className: 'git-gutter-added', rulerColor: '#34d399' },
  modified: { className: 'git-gutter-modified', rulerColor: '#38bdf8' },
  'deleted-below': {
    className: 'git-gutter-deleted-below',
    rulerColor: '#fb7185',
  },
  'deleted-above': {
    className: 'git-gutter-deleted-above',
    rulerColor: '#fb7185',
  },
};

const VIM_LEADER = '<Space>';

let vimDefaultsInstalled = false;
let activeVimSaveHandler: (() => void) | null = null;

function installVimDefaults() {
  if (vimDefaultsInstalled) return;
  vimDefaultsInstalled = true;

  VimMode.Vim.defineEx('write', 'w', () => {
    activeVimSaveHandler?.();
  });

  VimMode.Vim.defineAction('saveTrack', () => {
    activeVimSaveHandler?.();
  });

  VimMode.Vim.map('jk', '<Esc>', 'insert');
  VimMode.Vim.mapCommand(
    `${VIM_LEADER}s`,
    'action',
    'saveTrack',
    {},
    { context: 'normal' },
  );
}

export interface TrackEditorHandle {
  /** Returns the current document text in the editor. */
  getValue: () => string;
  /** Replaces the document text, optionally resetting undo history. */
  setValue: (code: string, options?: { clearHistory?: boolean }) => void;
  /** Displays an evaluation error as inline IDE diagnostics, or clears them when `null`. */
  setError: (err: unknown | null) => void;
  /** Selects, centers, and focuses a 0-based character offset range in the editor. */
  revealRange: (startOffset: number, endOffset: number) => void;
}

export interface TrackEditorProps {
  /** Imperative handle for reading/replacing the editor document. */
  ref?: Ref<TrackEditorHandle>;
  /** Placeholder text shown when the document is empty. */
  placeholderText?: string;
  /** Enables optional Vim keybindings and motions when `true`. */
  vimMode?: boolean;
  /** Loaded local/studio sample names for `s("...")` IntelliSense. */
  localSamples?: string[];
  /** Committed `HEAD` source code for live Git gutter indicators (`null` = untracked, `undefined` = disabled). */
  gitBaseCode?: string | null;
  /** Called whenever the user edits the document. */
  onChange: (value: string) => void;
  /** Called when the user triggers save (`Cmd/Ctrl+S`, `:w`, `<leader>s`). */
  onSave: (value: string) => void;
  /** Called when the user presses `Cmd/Ctrl+Enter`. */
  onTogglePlay: (value: string) => void;
}

/** Renders an editable Monaco Strudel code editor. */
export function TrackEditor({
  ref,
  placeholderText: _placeholderText,
  vimMode = false,
  localSamples = [],
  gitBaseCode,
  onChange,
  onSave,
  onTogglePlay,
}: TrackEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const gitDecorationsRef =
    useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const gitBaseCodeRef = useRef<string | null | undefined>(gitBaseCode);
  const gitDiffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const vimInstanceRef = useRef<VimModeInstance | null>(null);
  const vimModeRef = useRef(vimMode);
  const pendingValueRef = useRef<string | null>(null);
  const syncingRef = useRef(false);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const onTogglePlayRef = useRef(onTogglePlay);
  vimModeRef.current = vimMode;
  gitBaseCodeRef.current = gitBaseCode;
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  onTogglePlayRef.current = onTogglePlay;

  const applyGitGutterDecorations = useRef(() => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model) return;

    const changes = computeGitGutterChanges(
      gitBaseCodeRef.current,
      model.getValue(),
    );
    const decorations: monaco.editor.IModelDeltaDecoration[] = changes.map(
      (change) => {
        const style = GUTTER_DECORATION_STYLE[change.kind];
        return {
          range: new monaco.Range(change.startLine, 1, change.endLine, 1),
          options: {
            isWholeLine: true,
            linesDecorationsClassName: style.className,
            overviewRuler: {
              color: style.rulerColor,
              position: monaco.editor.OverviewRulerLane.Left,
            },
          },
        };
      },
    );

    if (!gitDecorationsRef.current) {
      gitDecorationsRef.current =
        editor.createDecorationsCollection(decorations);
    } else {
      gitDecorationsRef.current.set(decorations);
    }
  });

  const scheduleGitGutterUpdate = useRef(() => {
    if (gitDiffTimerRef.current) {
      clearTimeout(gitDiffTimerRef.current);
    }
    gitDiffTimerRef.current = setTimeout(() => {
      gitDiffTimerRef.current = null;
      applyGitGutterDecorations.current();
    }, 80);
  });

  useImperativeHandle(ref, () => ({
    getValue: () =>
      editorRef.current?.getValue() ?? pendingValueRef.current ?? '',
    setValue: (code, options) => {
      const editor = editorRef.current;
      if (!editor) {
        pendingValueRef.current = code;
        return;
      }

      const model = editor.getModel();
      if (!model) return;

      const current = model.getValue();
      if (code === current && !options?.clearHistory) return;

      syncingRef.current = true;
      try {
        if (options?.clearHistory) {
          gitDecorationsRef.current?.clear();
          gitDecorationsRef.current = null;
          const newModel = monaco.editor.createModel(code, 'javascript');
          editor.setModel(newModel);
          model.dispose();
        } else {
          model.pushStackElement();
          model.pushEditOperations(
            [],
            [{ range: model.getFullModelRange(), text: code }],
            () => null,
          );
          model.pushStackElement();
        }
      } finally {
        syncingRef.current = false;
      }
      applyGitGutterDecorations.current();
    },
    setError: (err) => {
      const editor = editorRef.current;
      const model = editor?.getModel();
      if (!model) return;

      const diagnostics = err ? errorToDiagnostics(err, model.getValue()) : [];
      const markers: monaco.editor.IMarkerData[] = diagnostics.map((d) => ({
        startLineNumber: d.startLine,
        startColumn: d.startColumn,
        endLineNumber: d.endLine,
        endColumn: Math.max(d.endColumn, d.startColumn + 1),
        severity: monaco.MarkerSeverity.Error,
        message: d.message,
        source: d.source,
      }));
      monaco.editor.setModelMarkers(model, 'strudel', markers);
    },
    revealRange: (startOffset, endOffset) => {
      const editor = editorRef.current;
      const model = editor?.getModel();
      if (!editor || !model) return;

      const docLen = model.getValueLength();
      const safeStart = Math.max(0, Math.min(startOffset, docLen));
      const safeEnd = Math.max(safeStart, Math.min(endOffset, docLen));
      const startPos = model.getPositionAt(safeStart);
      const endPos = model.getPositionAt(safeEnd);
      const range = new monaco.Range(
        startPos.lineNumber,
        startPos.column,
        endPos.lineNumber,
        endPos.column,
      );

      editor.setSelection(range);
      editor.revealRangeInCenterIfOutsideViewport(range);
      editor.focus();
    },
  }));

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let editor: monaco.editor.IStandaloneCodeEditor | null = null;
    let changeDisposable: monaco.IDisposable | null = null;

    const saveCurrent = () => {
      const currentEditor = editorRef.current;
      if (currentEditor) {
        onSaveRef.current(currentEditor.getValue());
      }
    };

    ensureMonacoConfigured();
    installVimDefaults();

    void waitForMonacoTheme().then(() => {
      if (disposed) return;

      const initialCode = pendingValueRef.current ?? '';
      pendingValueRef.current = null;

      const model = monaco.editor.createModel(initialCode, 'javascript');
      editor = monaco.editor.create(container, {
        model,
        theme: 'one-dark-pro',
        automaticLayout: true,
        fontSize: 13,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        tabSize: 2,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        padding: { top: 10, bottom: 10 },
        quickSuggestions: {
          other: true,
          comments: false,
          strings: true,
        },
        suggestOnTriggerCharacters: true,
      });

      editorRef.current = editor;
      activeVimSaveHandler = saveCurrent;
      applyGitGutterDecorations.current();

      if (vimModeRef.current) {
        vimInstanceRef.current = initVimMode(editor, null);
      }

      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
        if (editor) onSaveRef.current(editor.getValue());
      });

      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
        if (editor) onTogglePlayRef.current(editor.getValue());
      });

      changeDisposable = editor.onDidChangeModelContent((event) => {
        if (syncingRef.current || !editor) return;

        // Auto-insert `()` and open signature help when accepting a Strudel
        // function/method completion (Monaco's TS service omits parentheses by default).
        if (
          !event.isUndoing &&
          !event.isRedoing &&
          event.changes.length === 1
        ) {
          const change = event.changes[0];
          if (change.text.length > 1 && STRUDEL_CALLABLES.has(change.text)) {
            const activeModel = editor.getModel();
            if (activeModel) {
              const endOffset = change.rangeOffset + change.text.length;
              const endPos = activeModel.getPositionAt(endOffset);
              const lineContent = activeModel.getLineContent(endPos.lineNumber);
              const charAfter = lineContent[endPos.column - 1];
              if (charAfter !== '(') {
                syncingRef.current = true;
                try {
                  editor.executeEdits('strudel-auto-parens', [
                    {
                      range: new monaco.Range(
                        endPos.lineNumber,
                        endPos.column,
                        endPos.lineNumber,
                        endPos.column,
                      ),
                      text: '()',
                      forceMoveMarkers: true,
                    },
                  ]);
                  editor.setPosition({
                    lineNumber: endPos.lineNumber,
                    column: endPos.column + 1,
                  });
                  editor.trigger(
                    'strudel',
                    'editor.action.triggerParameterHints',
                    {},
                  );
                } finally {
                  syncingRef.current = false;
                }
              }
            }
          }
        }

        onChangeRef.current(editor.getValue());
        scheduleGitGutterUpdate.current();
      });
    });

    return () => {
      disposed = true;
      if (activeVimSaveHandler === saveCurrent) {
        activeVimSaveHandler = null;
      }
      if (gitDiffTimerRef.current) {
        clearTimeout(gitDiffTimerRef.current);
        gitDiffTimerRef.current = null;
      }
      gitDecorationsRef.current?.clear();
      gitDecorationsRef.current = null;
      vimInstanceRef.current?.dispose();
      vimInstanceRef.current = null;
      changeDisposable?.dispose();
      const activeModel = editor?.getModel();
      editor?.dispose();
      activeModel?.dispose();
      editorRef.current = null;
    };
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;

    if (vimMode) {
      if (!vimInstanceRef.current) {
        vimInstanceRef.current = initVimMode(editor, null);
      }
    } else if (vimInstanceRef.current) {
      vimInstanceRef.current.dispose();
      vimInstanceRef.current = null;
    }
  }, [vimMode]);

  useEffect(() => {
    ensureMonacoConfigured();
    updateMonacoLocalSamples(localSamples);
  }, [localSamples]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: recompute gutter decorations whenever HEAD baseline changes
  useEffect(() => {
    applyGitGutterDecorations.current();
  }, [gitBaseCode]);

  return (
    <div
      ref={containerRef}
      className="h-full w-full overflow-hidden bg-zinc-900"
    />
  );
}
