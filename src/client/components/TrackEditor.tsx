/**
 * Editable CodeMirror 6 editor for `.strudel` tracks with JavaScript syntax
 * highlighting, undo/redo history, and `Cmd/Ctrl+Enter` live evaluation.
 */
import { type Ref, useEffect, useImperativeHandle, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { lintGutter, lintKeymap, setDiagnostics } from '@codemirror/lint';
import { oneDark } from '@codemirror/theme-one-dark';
import { errorToDiagnostics } from '../lib/diagnostics';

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
  /** Called whenever the user edits the document. */
  onChange: (value: string) => void;
  /** Called when the user triggers live evaluation (`Cmd/Ctrl+Enter`). */
  onEvaluate: (value: string) => void;
}

/** Renders an editable CodeMirror 6 Strudel code editor. */
export function TrackEditor({ ref, placeholderText, onChange, onEvaluate }: TrackEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const syncingRef = useRef(false);
  const onChangeRef = useRef(onChange);
  const onEvaluateRef = useRef(onEvaluate);
  onChangeRef.current = onChange;
  onEvaluateRef.current = onEvaluate;

  const createState = (doc: string) =>
    EditorState.create({
      doc,
      extensions: [
        lineNumbers(),
        lintGutter(),
        history(),
        javascript(),
        oneDark,
        ...(placeholderText ? [placeholder(placeholderText)] : []),
        keymap.of([
          {
            key: 'Mod-s',
            preventDefault: true,
            run: (v) => {
              onEvaluateRef.current(v.state.doc.toString());
              return true;
            },
          },
          {
            key: 'Mod-Enter',
            run: (v) => {
              onEvaluateRef.current(v.state.doc.toString());
              return true;
            },
          },
          ...lintKeymap,
          ...historyKeymap,
          ...defaultKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !syncingRef.current) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
        EditorView.theme({
          '&': { height: '100%', fontSize: '13px' },
          '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
        }),
      ],
    });

  useImperativeHandle(ref, () => ({
    getValue: () => viewRef.current?.state.doc.toString() ?? '',
    setValue: (code, options) => {
      const view = viewRef.current;
      if (!view) return;

      if (options?.clearHistory) {
        view.setState(createState(code));
        return;
      }

      const current = view.state.doc.toString();
      if (code === current) return;

      syncingRef.current = true;
      try {
        view.dispatch({
          changes: { from: 0, to: current.length, insert: code },
        });
      } finally {
        syncingRef.current = false;
      }
    },
    setError: (err) => {
      const view = viewRef.current;
      if (!view) return;
      const diagnostics = err ? errorToDiagnostics(err, view.state.doc) : [];
      view.dispatch(setDiagnostics(view.state, diagnostics));
    },
  }));

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const view = new EditorView({
      state: createState(''),
      parent: container,
    });

    viewRef.current = view;

    return () => {
      viewRef.current = null;
      view.destroy();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className="h-full min-h-[320px] w-full overflow-hidden rounded-lg border border-zinc-800 bg-[#282c34]"
    />
  );
}
