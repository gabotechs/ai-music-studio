/**
 * Compact Strudel audition strip for testing a sample with pitch, transpose,
 * or pattern snippets inside the Sample Editor using an isolated audition
 * scheduler completely independent of the active song.
 */

import { Play, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  createStrudelAuditionPlayer,
  type StrudelAuditionPlayer,
} from '../lib/audition';

export interface StrudelAuditionStripProps {
  /** Sample ID used to seed the default Strudel audition snippet. */
  sampleId: string;
}

export function StrudelAuditionStrip({ sampleId }: StrudelAuditionStripProps) {
  const [snippet, setSnippet] = useState(
    `note("c4 d4 e4 g4").s("${sampleId}")`,
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const playerRef = useRef<StrudelAuditionPlayer | null>(null);

  useEffect(() => {
    const player = createStrudelAuditionPlayer({
      onStateChange: setIsPlaying,
    });
    playerRef.current = player;
    return () => {
      player.stop();
      playerRef.current = null;
    };
  }, []);

  useEffect(() => {
    playerRef.current?.stop();
    setSnippet(`note("c4 d4 e4 g4").s("${sampleId}")`);
    setError(null);
  }, [sampleId]);

  async function runSnippet() {
    setError(null);
    try {
      await playerRef.current?.play(snippet);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function stopSnippet() {
    playerRef.current?.stop();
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
          {isPlaying && (
            <button
              type="button"
              onClick={stopSnippet}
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
