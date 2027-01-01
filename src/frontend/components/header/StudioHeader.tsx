/**
 * Top studio header bar showing transport status, Web Audio state,
 * one-click microphone sample recording, and playback/unlock controls.
 */

import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import {
  Disc3,
  GitBranch,
  GitCommitHorizontal,
  Mic,
  Play,
  Save,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useState } from 'react';
import type {
  ErrorResponse,
  SampleScope,
  SaveSampleResponse,
} from '../../../@common/protocol';
import {
  gitPanelOpenAtom,
  projectGitStatusAtom,
  vimModeAtom,
} from '../../@common/atoms';
import { useStudio } from '../../studio-engine/StudioContext';
import { commitPromptRequestAtom } from '../@common/atoms';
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

/** Renders the studio monitor header with status badges, one-click recorder, and transport buttons. */
export function StudioHeader() {
  const {
    status,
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
  const gitStatus = useAtomValue(projectGitStatusAtom);
  const setCommitPromptRequest = useSetAtom(commitPromptRequestAtom);

  const hasProjectGit = gitStatus !== null;
  const hasUncommittedChanges = dirty || Boolean(gitStatus?.hasChanges);
  const changeCount = gitStatus?.changes.length ?? 0;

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
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-900/80 px-4 py-3">
      <div className="flex items-center gap-3">
        <Disc3
          className={`h-5 w-5 text-emerald-400 ${status === 'playing' ? 'animate-spin' : ''}`}
        />
        <span className="font-semibold tracking-tight">AI Music Studio</span>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
            status === 'playing'
              ? 'bg-emerald-500/15 text-emerald-300'
              : status === 'error'
                ? 'bg-red-500/15 text-red-300'
                : 'bg-zinc-800 text-zinc-300'
          }`}
        >
          {status === 'playing' ? (
            <Play className="h-3 w-3" />
          ) : (
            <Square className="h-3 w-3" />
          )}
          {status}
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-zinc-800 px-2.5 py-0.5 text-xs text-zinc-300">
          {audioState === 'running' ? (
            <Volume2 className="h-3 w-3 text-emerald-400" />
          ) : (
            <VolumeX className="h-3 w-3 text-amber-400" />
          )}
          audio: {audioState}
        </span>
      </div>

      <div className="flex items-center gap-2">
        {displayError && (
          <span className="text-xs text-rose-400" title={displayError}>
            {displayError}
          </span>
        )}

        <button
          type="button"
          onClick={() => setVimMode((prev) => !prev)}
          aria-pressed={vimMode}
          title="Toggle Vim motions in the editor"
          className={`rounded px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
            vimMode
              ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40 hover:bg-emerald-500/30'
              : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200'
          }`}
        >
          VIM
        </button>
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
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium disabled:opacity-50 ${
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

        {audioState !== 'running' && (
          <button
            type="button"
            onClick={handleUnlock}
            className="rounded-md bg-amber-500/20 px-3 py-1 text-xs font-medium text-amber-300 hover:bg-amber-500/30"
          >
            Unlock Audio
          </button>
        )}
        {dirty && (
          <button
            type="button"
            onClick={saveCurrent}
            className="inline-flex items-center gap-1 rounded-md bg-emerald-500/25 px-3 py-1 text-xs font-medium text-emerald-200 hover:bg-emerald-500/35"
          >
            <Save className="h-3 w-3" />
            Save (⌘S)
          </button>
        )}
        {hasProjectGit && hasUncommittedChanges && (
          <button
            type="button"
            onClick={() => {
              setGitPanelOpen(true);
              setCommitPromptRequest((n) => n + 1);
            }}
            title="Commit project changes with Git"
            className="inline-flex items-center gap-1 rounded-md bg-sky-500/20 px-3 py-1 text-xs font-medium text-sky-200 hover:bg-sky-500/30"
          >
            <GitCommitHorizontal className="h-3.5 w-3.5" />
            Commit
          </button>
        )}
        {hasProjectGit && (
          <button
            type="button"
            onClick={() => setGitPanelOpen((prev) => !prev)}
            aria-pressed={gitPanelOpen}
            title="Toggle project Git history"
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              gitPanelOpen
                ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/40 hover:bg-emerald-500/30'
                : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700 hover:text-zinc-100'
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
        <button
          type="button"
          onClick={evaluateCurrent}
          className="inline-flex items-center gap-1 rounded-md bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
        >
          <Play className="h-3 w-3" />
          Play (⌘↵)
        </button>
        {status === 'playing' && (
          <button
            type="button"
            onClick={handleStop}
            className="inline-flex items-center gap-1 rounded-md bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
          >
            <Square className="h-3 w-3" />
            Stop
          </button>
        )}
      </div>
    </header>
  );
}
