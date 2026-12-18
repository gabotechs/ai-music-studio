/**
 * Read-only CodeMirror 6 view with JavaScript syntax highlighting and
 * `@codemirror/merge` unified diff highlighting for live LLM edits.
 */
import { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { javascript } from '@codemirror/lang-javascript';
import { oneDark } from '@codemirror/theme-one-dark';
import { unifiedMergeView } from '@codemirror/merge';

interface LiveDiffEditorProps {
  original: string | null;
  current: string;
}

export function LiveDiffEditor({ original, current }: LiveDiffEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const extensions = [
      lineNumbers(),
      javascript(),
      oneDark,
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      EditorView.theme({
        '&': { height: '100%', fontSize: '13px' },
        '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
      }),
    ];

    if (original !== null && original !== current) {
      extensions.push(
        unifiedMergeView({
          original,
          highlightChanges: true,
          gutter: true,
          mergeControls: false,
        }),
      );
    }

    const view = new EditorView({
      state: EditorState.create({ doc: current, extensions }),
      parent: container,
    });

    return () => view.destroy();
  }, [original, current]);

  return (
    <div
      ref={containerRef}
      className="h-full min-h-[320px] w-full overflow-hidden rounded-lg border border-zinc-800 bg-[#282c34]"
    />
  );
}
