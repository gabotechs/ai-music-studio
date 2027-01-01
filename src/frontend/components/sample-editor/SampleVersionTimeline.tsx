/**
 * Git commit history panel for a selected sample inside the Sample Editor.
 * Project samples display commits touching `samples/<id>.*` with audio preview,
 * per-sample commit, and one-click restore; shared samples remain untracked.
 */
import {
  Clock,
  GitCommitHorizontal,
  Play,
  RotateCcw,
  Square,
} from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import type {
  GitCommitEntry,
  GitFileChangeStatus,
  SampleScope,
} from '../../../@common/protocol';

/** Builds a browser-playable URL for a binary file at a specific Git ref (`GET /git/blob`). */
function getGitBlobUrl(ref: string, filePath: string): string {
  const params = new URLSearchParams({ ref, path: filePath });
  return `/git/blob?${params.toString()}`;
}

export interface SampleVersionTimelineProps {
  sampleId: string;
  scope: SampleScope;
  audioFileName: string;
  gitStatus?: GitFileChangeStatus;
  commits: GitCommitEntry[];
  busy?: boolean;
  restoringHash?: string | null;
  onCommitSample?: (message: string) => void;
  onRestoreCommit?: (hash: string) => void;
  onDiscardSample?: () => void;
}

export function SampleVersionTimeline({
  sampleId,
  scope,
  audioFileName,
  gitStatus,
  commits,
  busy = false,
  restoringHash = null,
  onCommitSample,
  onRestoreCommit,
  onDiscardSample,
}: SampleVersionTimelineProps) {
  const [message, setMessage] = useState('');
  const [playingHash, setPlayingHash] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      audioRef.current = null;
    };
  }, []);

  function handleTogglePreview(hash: string) {
    if (playingHash === hash) {
      audioRef.current?.pause();
      audioRef.current = null;
      setPlayingHash(null);
      return;
    }

    audioRef.current?.pause();
    const audio = new Audio(
      `${getGitBlobUrl(hash, `samples/${audioFileName}`)}&t=${Date.now()}`,
    );
    audioRef.current = audio;
    setPlayingHash(hash);
    audio.onended = () => setPlayingHash(null);
    audio.onerror = () => setPlayingHash(null);
    void audio.play();
  }

  function handleSubmitCommit(e: FormEvent) {
    e.preventDefault();
    const trimmed = message.trim();
    if (!trimmed || busy || !onCommitSample) return;
    onCommitSample(trimmed);
    setMessage('');
  }

  if (scope === 'shared') {
    return (
      <section className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
        <div className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-zinc-500">
          <Clock className="h-3.5 w-3.5" />
          Git History
        </div>
        <p className="text-xs leading-relaxed text-zinc-500">
          Shared samples live outside project repositories and are untracked by
          Git.
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-zinc-500">
          <Clock className="h-3.5 w-3.5" />
          Git History
        </div>
        {gitStatus ? (
          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium capitalize text-amber-300">
            {gitStatus}
          </span>
        ) : commits.length > 0 ? (
          <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
            Clean
          </span>
        ) : null}
      </div>

      {gitStatus && onCommitSample && (
        <form
          onSubmit={handleSubmitCommit}
          className="mb-3 flex flex-wrap items-center gap-1.5"
        >
          <input
            type="text"
            aria-label={`Commit message for ${sampleId}`}
            placeholder={`Commit ${sampleId} changes...`}
            value={message}
            disabled={busy}
            onChange={(e) => setMessage(e.target.value)}
            className="min-w-0 flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !message.trim()}
            className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <GitCommitHorizontal className="h-3.5 w-3.5" />
            Commit
          </button>
          {commits.length > 0 && onDiscardSample && (
            <button
              type="button"
              disabled={busy}
              onClick={onDiscardSample}
              title="Discard uncommitted changes to this sample"
              className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-40"
            >
              <RotateCcw className="h-3 w-3" />
              Discard
            </button>
          )}
        </form>
      )}

      {commits.length === 0 ? (
        <p className="rounded-md border border-dashed border-zinc-800 px-3 py-3 text-xs leading-relaxed text-zinc-500">
          Not committed yet. Commit above (or in the Git panel) to save this
          sample to project history.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {commits.map((commit, idx) => {
            const isLatest = idx === 0 && !gitStatus;
            const isRestoring = restoringHash === commit.hash;
            const isPlaying = playingHash === commit.hash;

            return (
              <div
                key={commit.hash}
                className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs ${
                  isLatest
                    ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-100'
                    : 'border-zinc-800 bg-zinc-950/70 text-zinc-300'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleTogglePreview(commit.hash)}
                    title={
                      isPlaying
                        ? 'Stop preview'
                        : `Preview audio from ${commit.shortHash}`
                    }
                    aria-label={
                      isPlaying
                        ? `Stop preview of ${commit.shortHash}`
                        : `Preview ${commit.shortHash}`
                    }
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded transition-colors ${
                      isPlaying
                        ? 'bg-emerald-500/25 text-emerald-300'
                        : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
                    }`}
                  >
                    {isPlaying ? (
                      <Square className="h-2.5 w-2.5 fill-current" />
                    ) : (
                      <Play className="h-2.5 w-2.5 fill-current" />
                    )}
                  </button>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="font-mono font-semibold text-sky-400">
                        {commit.shortHash}
                      </code>
                      {isLatest && (
                        <span className="rounded bg-emerald-500/25 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200">
                          Current
                        </span>
                      )}
                      {commit.message && (
                        <span className="truncate text-zinc-200">
                          {commit.message}
                        </span>
                      )}
                    </div>
                    {commit.date && (
                      <div className="mt-0.5 text-[10px] text-zinc-500">
                        {new Date(commit.date).toLocaleString()}
                      </div>
                    )}
                  </div>
                </div>

                {!isLatest && onRestoreCommit && (
                  <button
                    type="button"
                    disabled={busy || restoringHash !== null}
                    onClick={() => onRestoreCommit(commit.hash)}
                    className="shrink-0 rounded border border-zinc-700 bg-zinc-800 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:border-emerald-500/50 hover:bg-zinc-700 disabled:opacity-40"
                  >
                    {isRestoring ? 'Restoring...' : 'Restore'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
