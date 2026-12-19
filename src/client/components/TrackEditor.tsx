/**
 * Editable CodeMirror 6 editor for `.strudel` tracks with JavaScript syntax
 * highlighting, undo/redo history, and `Cmd/Ctrl+Enter` live evaluation.
 */
import { type Ref, useEffect, useImperativeHandle, useRef } from 'react';
import { Compartment, EditorState } from '@codemirror/state';
import { drawSelection, EditorView, keymap, lineNumbers, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { lintGutter, lintKeymap, setDiagnostics } from '@codemirror/lint';
import { oneDark } from '@codemirror/theme-one-dark';
import { Vim, vim } from '@replit/codemirror-vim';
import { errorToDiagnostics } from '../lib/diagnostics';

const VIM_LEADER = '<Space>';

let vimDefaultsInstalled = false;
let activeVimSaveHandler: (() => void) | null = null;

function installVimDefaults() {
  if (vimDefaultsInstalled) return;
  vimDefaultsInstalled = true;

  const registerController = Vim.getRegisterController();
  const originalPushText = registerController.pushText.bind(registerController);

  registerController.pushText = (registerName, operator, text, linewise, blockwise) => {
    originalPushText(registerName, operator, text, linewise, blockwise);
    if (operator === 'yank' && text && typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {
        // Ignore clipboard permission errors in restricted contexts.
      });
    }
  };

  Vim.defineEx('write', 'w', () => {
    activeVimSaveHandler?.();
  });

  Vim.defineAction('saveTrack', () => {
    activeVimSaveHandler?.();
  });

  Vim.map('jk', '<Esc>', 'insert');
  Vim.mapCommand(`${VIM_LEADER}s`, 'action', 'saveTrack', {}, { context: 'normal' });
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
  /** Called whenever the user edits the document. */
  onChange: (value: string) => void;
  /** Called when the user triggers save (`Cmd/Ctrl+S`, `:w`, `<leader>s`). */
  onSave: (value: string) => void;
  /** Called when the user presses `Cmd/Ctrl+Enter`. */
  onTogglePlay: (value: string) => void;
}

/** Renders an editable CodeMirror 6 Strudel code editor. */
export function TrackEditor({
  ref,
  placeholderText,
  vimMode = false,
  onChange,
  onSave,
  onTogglePlay,
}: TrackEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const vimCompartmentRef = useRef(new Compartment());
  const vimModeRef = useRef(vimMode);
  const syncingRef = useRef(false);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const onTogglePlayRef = useRef(onTogglePlay);
  vimModeRef.current = vimMode;
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  onTogglePlayRef.current = onTogglePlay;

  const createState = (doc: string) =>
    EditorState.create({
      doc,
      extensions: [
        vimCompartmentRef.current.of(vimModeRef.current ? vim() : []),
        drawSelection(),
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
              onSaveRef.current(v.state.doc.toString());
              return true;
            },
          },
          {
            key: 'Mod-Enter',
            run: (v) => {
              onTogglePlayRef.current(v.state.doc.toString());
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

    installVimDefaults();

    const saveCurrent = () => {
      const currentView = viewRef.current;
      if (currentView) {
        onSaveRef.current(currentView.state.doc.toString());
      }
    };
    activeVimSaveHandler = saveCurrent;

    const view = new EditorView({
      state: createState(''),
      parent: container,
    });

    viewRef.current = view;

    return () => {
      if (activeVimSaveHandler === saveCurrent) {
        activeVimSaveHandler = null;
      }
      viewRef.current = null;
      view.destroy();
    };
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: vimCompartmentRef.current.reconfigure(vimMode ? vim() : []),
    });
  }, [vimMode]);

  return (
    <div
      ref={containerRef}
      className="h-full min-h-[320px] w-full overflow-hidden rounded-lg border border-zinc-800 bg-[#282c34]"
    />
  );
}
