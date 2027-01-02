/**
 * Top studio header bar with brand mark, editor/Git controls,
 * one-click microphone sample recording, and a unified transport button.
 */

import { useAtom } from 'jotai';
import {
  AlertCircle,
  AppWindow,
  Disc3,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  Mic,
  Play,
  Save,
  ServerOff,
  Square,
  VolumeX,
} from 'lucide-react';
import { useState } from 'react';
import type {
  ErrorResponse,
  SampleScope,
  SaveSampleResponse,
} from '../../../@common/protocol';
import { gitPanelOpenAtom, vimModeAtom } from '../../@common/atoms';
import { useProjectGitStatusQuery } from '../../@common/queries';
import { useStudio } from '../../studio-engine/StudioContext';
import { useAudioRecorder } from './useAudioRecorder';

/** Uploads a recorded `.wav` sample and its metadata to `POST /samples/record`. */
async function uploadRecordedSample(
  wavBlob: Blob,
  name: string,
  scope: SampleScope,
  friendlyName?: string,
  description?: string,
): Promise<SaveSampleResponse> {
  const formData = new FormData();
  formData.append('audio', wavBlob, `${name}.wav`);
  formData.append('name', name);
  formData.append('scope', scope);
  if (friendlyName) formData.append('friendlyName', friendlyName);
  if (description) formData.append('description', description);

  const res = await fetch('/samples/record', {
    method: 'POST',
    body: formData,
  });
  const data = (await res.json()) as SaveSampleResponse | ErrorResponse;
  if (!res.ok || !data.ok) {
    throw new Error(!data.ok ? data.error : 'Failed to save recorded sample');
  }
  return data;
}

function formatElapsed(ms: number): string {
  const totalSec = ms / 1000;
  const mins = Math.floor(totalSec / 60);
  const secs = (totalSec % 60).toFixed(1).padStart(4, '0');
  return `${String(mins).padStart(2, '0')}:${secs}`;
}

function nextRecordingName(existingSamples: string[]): string {
  const existing = new Set(existingSamples);
  let idx = 1;
  while (existing.has(`rec-${idx}`)) {
    idx++;
  }
  return `rec-${idx}`;
}

export interface StudioHeaderProps {
  onCommitClick?: () => void;
}

/** Renders the studio header with brand mark, editor/Git controls, recorder, and unified transport button. */
export function StudioHeader({ onCommitClick }: StudioHeaderProps = {}) {
  const {
    status,
    serverConnection,
    audioState,
    activeFile,
    localSamples,
    dirty,
    handleUnlock,
    saveCurrent,
    evaluateCurrent,
    handleStop,
    handleRefreshSamples,
  } = useStudio();
  const recorder = useAudioRecorder();
  const [savingSample, setSavingSample] = useState(false);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [vimMode, setVimMode] = useAtom(vimModeAtom);
  const [gitPanelOpen, setGitPanelOpen] = useAtom(gitPanelOpenAtom);
  const { data: gitStatus = null } = useProjectGitStatusQuery(activeFile);

  const isPlaying = status === 'playing';
  const isInitializing = status === 'initializing';
  const isServerOffline =
    serverConnection === 'disconnected' || serverConnection === 'reconnecting';
  const isReplacedTab = serverConnection === 'replaced';
  const hasProjectGit = gitStatus !== null;
  const hasUncommittedChanges = dirty || Boolean(gitStatus?.hasChanges);
  const changeCount = gitStatus?.changes.length ?? 0;

  function handleToggleTransport() {
    if (isPlaying) {
      void handleStop();
    } else {
      void evaluateCurrent();
    }
  }

  async function handleToggleRecord() {
    setRecordError(null);
    if (recorder.state === 'idle') {
      await recorder.startRecording();
      return;
    }
    if (recorder.state === 'recording') {
      const wavBlob = await recorder.stopRecording();
      if (!wavBlob) return;

      setSavingSample(true);
      try {
        const hasProject = Boolean(
          activeFile && /[\\/]projects[\\/]/.test(activeFile),
        );
        const scope: SampleScope = hasProject ? 'project' : 'shared';
        const name = nextRecordingName(localSamples);
        await uploadRecordedSample(wavBlob, name, scope, name, '');
        await handleRefreshSamples();
      } catch (err) {
        setRecordError(
          err instanceof Error ? err.message : 'Failed to save recording',
        );
      } finally {
        setSavingSample(false);
      }
    }
  }

  const displayError = recorder.error || recordError;

  return (
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900/80 px-3 py-1.5">
      <div className="flex items-center gap-2">
        <Disc3
          className={`h-4 w-4 text-emerald-400 ${isPlaying ? 'animate-[spin_3s_linear_infinite]' : ''}`}
        />
        <span className="text-[13px] font-semibold tracking-tight text-zinc-100">
          AI Music Studio
        </span>
        {isServerOffline && (
          <span
            role="status"
            className="inline-flex h-5 items-center gap-1 rounded-full bg-rose-500/15 px-2 text-xs font-medium text-rose-300 ring-1 ring-rose-500/30"
          >
            <ServerOff className="h-3 w-3" />
            Server offline
          </span>
        )}
        {isReplacedTab && (
          <span
            role="status"
            className="inline-flex h-5 items-center gap-1 rounded-full bg-amber-500/15 px-2 text-xs font-medium text-amber-300 ring-1 ring-amber-500/30"
          >
            <AppWindow className="h-3 w-3" />
            Inactive tab
          </span>
        )}
        {status === 'error' && (
          <span
            role="status"
            className="inline-flex h-5 items-center gap-1 rounded-full bg-red-500/15 px-2 text-xs font-medium text-red-300 ring-1 ring-red-500/30"
          >
            <AlertCircle className="h-3 w-3" />
            Error
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {displayError && (
          <span
            role="alert"
            className="max-w-xs truncate text-xs text-rose-400"
            title={displayError}
          >
            {displayError}
          </span>
        )}

        {!isInitializing && audioState !== 'running' && (
          <button
            type="button"
            onClick={handleUnlock}
            className="inline-flex h-6 items-center gap-1.5 rounded-md bg-amber-500/15 px-2 text-xs font-medium text-amber-300 ring-1 ring-amber-500/30 transition-colors hover:bg-amber-500/25"
          >
            <VolumeX className="h-3 w-3" />
            Unlock Audio
          </button>
        )}

        <button
          type="button"
          onClick={() => setVimMode((prev) => !prev)}
          aria-pressed={vimMode}
          title="Toggle Vim motions in the editor"
          className={`inline-flex h-6 items-center rounded-md px-2 font-mono text-[11px] font-medium transition-colors ${
            vimMode
              ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40 hover:bg-emerald-500/30'
              : 'bg-zinc-800/80 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200'
          }`}
        >
          VIM
        </button>

        {dirty && (
          <button
            type="button"
            onClick={saveCurrent}
            title="Save current track (⌘S)"
            className="inline-flex h-6 items-center gap-1.5 rounded-md bg-emerald-500/20 px-2 text-xs font-medium text-emerald-200 ring-1 ring-emerald-500/30 transition-colors hover:bg-emerald-500/30"
          >
            <Save className="h-3 w-3" />
            <span>Save</span>
            <kbd className="font-sans text-xs text-emerald-300/85">⌘S</kbd>
          </button>
        )}

        {hasProjectGit && hasUncommittedChanges && (
          <button
            type="button"
            onClick={() => {
              if (onCommitClick) {
                onCommitClick();
              } else {
                setGitPanelOpen(true);
              }
            }}
            title="Commit project changes with Git"
            className="inline-flex h-6 items-center gap-1.5 rounded-md bg-sky-500/20 px-2 text-xs font-medium text-sky-200 ring-1 ring-sky-500/30 transition-colors hover:bg-sky-500/30"
          >
            <GitCommitHorizontal className="h-3 w-3" />
            Commit
          </button>
        )}

        {hasProjectGit && (
          <button
            type="button"
            onClick={() => setGitPanelOpen((prev) => !prev)}
            aria-pressed={gitPanelOpen}
            title="Toggle project Git history"
            className={`inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors ${
              gitPanelOpen
                ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/40 hover:bg-emerald-500/30'
                : 'bg-zinc-800/80 text-zinc-300 hover:bg-zinc-700 hover:text-zinc-100'
            }`}
          >
            <GitBranch className="h-3 w-3" />
            <span className="font-mono">
              {gitStatus.branch ?? gitStatus.headShort ?? 'git'}
            </span>
            {hasUncommittedChanges && (
              <span
                aria-hidden="true"
                className="inline-flex items-center gap-1"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                {changeCount > 0 && (
                  <span className="font-mono text-[10px] text-amber-300">
                    {changeCount}
                  </span>
                )}
              </span>
            )}
          </button>
        )}

        <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-zinc-800" />

        {recorder.state === 'recording' && (
          // biome-ignore lint/a11y/useSemanticElements: custom-styled gradient level bar
          <div
            role="meter"
            aria-label="Microphone input level"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(recorder.level * 100)}
            className="h-2 w-20 overflow-hidden rounded-full bg-zinc-800"
          >
            <div
              className="h-full bg-gradient-to-r from-emerald-400 via-amber-400 to-rose-500 transition-[width] duration-75"
              style={{ width: `${Math.round(recorder.level * 100)}%` }}
            />
          </div>
        )}

        <button
          type="button"
          disabled={recorder.state === 'processing' || savingSample}
          onClick={() => void handleToggleRecord()}
          aria-pressed={recorder.state === 'recording'}
          className={`inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors disabled:opacity-50 ${
            recorder.state === 'recording'
              ? 'bg-rose-600 text-white hover:bg-rose-500'
              : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
          }`}
        >
          {recorder.state === 'recording' ? (
            <>
              <span className="h-2 w-2 animate-pulse rounded-full bg-white" />
              <span className="font-mono">
                {formatElapsed(recorder.elapsedMs)}
              </span>
            </>
          ) : recorder.state === 'processing' || savingSample ? (
            <>
              <Mic className="h-3 w-3" />
              Saving...
            </>
          ) : (
            <>
              <Mic className="h-3 w-3 text-rose-400" />
              Record
            </>
          )}
        </button>

        <button
          type="button"
          disabled={isInitializing}
          onClick={handleToggleTransport}
          aria-pressed={isPlaying}
          aria-label={
            isInitializing
              ? 'Loading audio engine'
              : isPlaying
                ? 'Stop playback'
                : 'Play track'
          }
          title={
            isInitializing
              ? 'Initializing audio engine…'
              : isPlaying
                ? 'Playing — click to stop (⌘↵)'
                : 'Play current track (⌘↵)'
          }
          className={`group inline-flex h-6 min-w-[6.75rem] items-center justify-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
            isPlaying
              ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-500/20 hover:bg-rose-600 hover:shadow-rose-500/20 focus-visible:bg-rose-600'
              : 'bg-zinc-800 text-zinc-100 hover:bg-zinc-700'
          }`}
        >
          {isInitializing ? (
            <>
              <Loader2 className="h-3 w-3 animate-spin text-zinc-400" />
              <span>Loading…</span>
            </>
          ) : isPlaying ? (
            <>
              <span className="inline-grid items-center justify-items-start">
                <span
                  aria-hidden="true"
                  className="col-start-1 row-start-1 inline-flex items-center gap-1.5 group-hover:invisible group-focus-visible:invisible"
                >
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white/75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-white" />
                  </span>
                  <span>Playing</span>
                </span>
                <span
                  aria-hidden="true"
                  className="invisible col-start-1 row-start-1 inline-flex items-center gap-1.5 group-hover:visible group-focus-visible:visible"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  <span>Stop</span>
                </span>
              </span>
              <kbd className="font-sans text-xs text-white/80">⌘↵</kbd>
            </>
          ) : (
            <>
              <Play className="h-3 w-3 fill-current text-emerald-400" />
              <span>Play</span>
              <kbd className="font-sans text-xs text-zinc-400">⌘↵</kbd>
            </>
          )}
        </button>
      </div>
    </header>
  );
}
