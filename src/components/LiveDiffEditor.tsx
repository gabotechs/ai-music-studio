/**
 * Editable CodeMirror 6 view with JavaScript syntax highlighting
 * and `Cmd/Ctrl+Enter` to evaluate & save live.
 */
import { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { javascript } from '@codemirror/lang-javascript';
import { oneDark } from '@codemirror/theme-one-dark';

interface LiveDiffEditorProps {
  current: string;
  onChange: (value: string) => void;
  onEvaluate: (value: string) => void;
}

export function LiveDiffEditor({ current, onChange, onEvaluate }: LiveDiffEditorProps) {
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
        doc: current,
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
  }, [current]);

  return (
    <div
      ref={containerRef}
      className="h-full min-h-[320px] w-full overflow-hidden rounded-lg border border-zinc-800 bg-[#282c34]"
    />
  );
}
