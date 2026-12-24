/**
 * Compact Strudel audition strip for testing a sample with pitch, transpose,
 * or pattern snippets directly inside the studio.
 */

import { Play, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useStudio } from '../context/StudioContext';

export interface StrudelAuditionStripProps {
  /** Sample ID used to seed the default Strudel audition snippet. */
  sampleId: string;
}

export function StrudelAuditionStrip({ sampleId }: StrudelAuditionStripProps) {
  const { status, handleAudition, handleStop } = useStudio();
  const [snippet, setSnippet] = useState(
    `note("c4 d4 e4 g4").s("${sampleId}")`,
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSnippet(`note("c4 d4 e4 g4").s("${sampleId}")`);
    setError(null);
  }, [sampleId]);

  async function runSnippet() {
    setError(null);
    try {
      await handleAudition(snippet);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wider text-zinc-500">
          Strudel Audition (Pitch / Transpose / Pattern)
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void runSnippet()}
            className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2.5 py-1 text-xs font-medium text-emerald-200 hover:bg-emerald-500/30"
          >
            <Play className="h-3 w-3 fill-current" />
            Run (⌘↵)
          </button>
          {status === 'playing' && (
            <button
              type="button"
              onClick={() => void handleStop()}
              className="inline-flex items-center gap-1 rounded bg-zinc-800 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-700"
            >
              <Square className="h-3 w-3 fill-current" />
              Stop
            </button>
          )}
        </div>
      </div>
      <textarea
        rows={2}
        value={snippet}
        onChange={(e) => setSnippet(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            void runSnippet();
          }
        }}
        className="w-full rounded border border-zinc-800 bg-zinc-950 p-2.5 font-mono text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
      />
      {error && (
        <div className="mt-2 rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 font-mono text-[11px] text-rose-200">
          {error}
        </div>
      )}
    </section>
  );
}
