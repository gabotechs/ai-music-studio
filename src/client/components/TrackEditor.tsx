/**
 * Editable Monaco Editor for `.strudel` tracks with TypeScript-powered
 * IntelliSense (via `strudel.d.ts` stubs), inline JSDoc hover docs,
 * optional Vim mode, and `Cmd/Ctrl+Enter` live evaluation.
 */
import { type Ref, useEffect, useImperativeHandle, useRef } from 'react';
import { initVimMode, VimMode, type VimModeInstance } from 'monaco-vim';
import { errorToDiagnostics } from '../lib/diagnostics';
import { ensureMonacoConfigured, monaco, updateMonacoLocalSamples } from '../lib/monaco';
import { STRUDEL_CALLABLES } from '../lib/strudelTypes';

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
  VimMode.Vim.mapCommand(`${VIM_LEADER}s`, 'action', 'saveTrack', {}, { context: 'normal' });
}

export interface TrackEditorHandle {
  /** Returns the current document text in the editor. */
  getValue: () => string;
  /** Replaces the document text, optionally resetting undo history. */
  setValue: (code: string, options?: { clearHistory?: boolean }) => void;
  /** Displays an evaluation error as inline IDE diagnostics, or clears them when `null`. */
  setError: (err: unknown | null) => void;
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
  placeholderText,
  vimMode = false,
  localSamples = [],
  onChange,
  onSave,
  onTogglePlay,
}: TrackEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const vimInstanceRef = useRef<VimModeInstance | null>(null);
  const syncingRef = useRef(false);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const onTogglePlayRef = useRef(onTogglePlay);
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  onTogglePlayRef.current = onTogglePlay;

  useImperativeHandle(ref, () => ({
    getValue: () => editorRef.current?.getValue() ?? '',
    setValue: (code, options) => {
      const editor = editorRef.current;
      if (!editor) return;

      const model = editor.getModel();
      if (!model) return;

      const current = model.getValue();
      if (code === current && !options?.clearHistory) return;

      syncingRef.current = true;
      try {
        if (options?.clearHistory) {
          const newModel = monaco.editor.createModel(code, 'javascript');
          editor.setModel(newModel);
          model.dispose();
        } else {
          model.setValue(code);
        }
      } finally {
        syncingRef.current = false;
      }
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
  }));

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    ensureMonacoConfigured();
    installVimDefaults();

    const model = monaco.editor.createModel('', 'javascript');
    const editor = monaco.editor.create(container, {
      model,
      theme: 'vs-dark',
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

    const saveCurrent = () => {
      const currentEditor = editorRef.current;
      if (currentEditor) {
        onSaveRef.current(currentEditor.getValue());
      }
    };
    activeVimSaveHandler = saveCurrent;

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      onSaveRef.current(editor.getValue());
    });

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      onTogglePlayRef.current(editor.getValue());
    });

    const changeDisposable = editor.onDidChangeModelContent((event) => {
      if (syncingRef.current) return;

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
                editor.trigger('strudel', 'editor.action.triggerParameterHints', {});
              } finally {
                syncingRef.current = false;
              }
            }
          }
        }
      }

      onChangeRef.current(editor.getValue());
    });

    return () => {
      if (activeVimSaveHandler === saveCurrent) {
        activeVimSaveHandler = null;
      }
      vimInstanceRef.current?.dispose();
      vimInstanceRef.current = null;
      changeDisposable.dispose();
      const activeModel = editor.getModel();
      editor.dispose();
      activeModel?.dispose();
      editorRef.current = null;
    };
  }, [placeholderText]);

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

  return (
    <div ref={containerRef} className="h-full w-full overflow-hidden bg-zinc-900" />
  );
}
