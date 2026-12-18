/**
 * Editable CodeMirror 6 editor for `.strudel` tracks with JavaScript syntax
 * highlighting and `Cmd/Ctrl+Enter` live evaluation.
 */
import { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { javascript } from '@codemirror/lang-javascript';
import { oneDark } from '@codemirror/theme-one-dark';

export interface TrackEditorProps {
  /** Current saved/evaluated track source loaded into the editor. */
  value: string;
  /** Called whenever the user edits the document. */
  onChange: (value: string) => void;
  /** Called when the user triggers live evaluation (`Cmd/Ctrl+Enter`). */
  onEvaluate: (value: string) => void;
}

/** Renders an editable CodeMirror 6 Strudel code editor. */
export function TrackEditor({ value, onChange, onEvaluate }: TrackEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onChangeRef = useRef(onChange);
  const onEvaluateRef = useRef(onEvaluate);
  onChangeRef.current = onChange;
  onEvaluateRef.current = onEvaluate;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const view = new EditorView({
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          javascript(),
          oneDark,
          keymap.of([
            {
              key: 'Mod-Enter',
              run: (v) => {
                onEvaluateRef.current(v.state.doc.toString());
                return true;
              },
            },
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              onChangeRef.current(update.state.doc.toString());
            }
          }),
          EditorView.theme({
            '&': { height: '100%', fontSize: '13px' },
            '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
          }),
        ],
      }),
      parent: container,
    });

    return () => view.destroy();
  }, [value]);

  return (
    <div
      ref={containerRef}
      className="h-full min-h-[320px] w-full overflow-hidden rounded-lg border border-zinc-800 bg-[#282c34]"
    />
  );
}
