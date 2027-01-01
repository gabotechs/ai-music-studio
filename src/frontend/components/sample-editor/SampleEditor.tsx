/**
 * Dedicated Sample Editor view composing the waveform viewer, Strudel audition
 * strip, metadata editor, and Git history timeline for a selected sample.
 */

import { useAtom, useSetAtom, useStore } from 'jotai';
import { ArrowLeft, AudioWaveform, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  DeleteSampleRequest,
  ErrorResponse,
  GitCommitEntry,
  GitFileChangeStatus,
  ProjectGitStatus,
  SampleInfo,
} from '../../../@common/protocol';
import {
  gitRevisionAtom,
  projectTreeAtom,
  samplesRevisionAtom,
  selectedSampleAtom,
} from '../../@common/atoms';
import { useStudio } from '../../studio-engine/StudioContext';
import {
  commitProjectChanges,
  fetchProjectGitHistory,
  fetchProjectTree,
  restoreProjectFiles,
} from '../@common/api';
import { SampleMetadataForm } from './SampleMetadataForm';
import { SampleVersionTimeline } from './SampleVersionTimeline';
import { StrudelAuditionStrip } from './StrudelAuditionStrip';
import { WaveformViewer } from './WaveformViewer';

/** Deletes a sample audio file and its `.yaml` sidecar via `POST /samples/delete`. */
async function deleteSample(body: DeleteSampleRequest): Promise<void> {
  const res = await fetch('/samples/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as ErrorResponse | null;
    throw new Error(data?.error || 'Failed to delete sample');
  }
}

interface SampleGitState {
  gitStatus?: GitFileChangeStatus;
  audioChanged: boolean;
  yamlChanged: boolean;
}

/** Extracts working-tree Git status for a sample's audio and metadata files. */
function inspectSampleGitState(
  status: ProjectGitStatus | null,
  audioRelPath: string,
  yamlRelPath: string,
): SampleGitState {
  const audioChange = status?.changes.find((c) => c.path === audioRelPath);
  const yamlChange = status?.changes.find((c) => c.path === yamlRelPath);
  return {
    gitStatus: audioChange?.status ?? yamlChange?.status,
    audioChanged: Boolean(audioChange),
    yamlChanged: Boolean(yamlChange),
  };
}

interface SampleEditorProps {
  sample: SampleInfo;
  onClose: () => void;
}

export function SampleEditor({ sample, onClose }: SampleEditorProps) {
  const { handleRefreshSamples } = useStudio();
  const store = useStore();
  const setProjectTree = useSetAtom(projectTreeAtom);
  const setSelectedSample = useSetAtom(selectedSampleAtom);
  const setGitRevision = useSetAtom(gitRevisionAtom);
  const [samplesRevision, setSamplesRevision] = useAtom(samplesRevisionAtom);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingSample, setDeletingSample] = useState(false);
  const [gitBusy, setGitBusy] = useState(false);
  const [restoringHash, setRestoringHash] = useState<string | null>(null);
  const [commits, setCommits] = useState<GitCommitEntry[]>([]);
  const [historyGitState, setHistoryGitState] = useState<SampleGitState | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const audioFileName = decodeURIComponent(
    sample.url.split('/').pop() ?? `${sample.id}.wav`,
  );
  const audioRelPath = `samples/${audioFileName}`;
  const yamlRelPath = `samples/${sample.id}.yaml`;
  const sampleRelPaths = [audioRelPath, yamlRelPath];

  useEffect(() => {
    if (sample.scope !== 'project') return;
    let cancelled = false;
    let requestId = 0;

    const loadHistory = () => {
      const id = ++requestId;
      void fetchProjectGitHistory({
        paths: [audioRelPath, yamlRelPath],
        limit: 30,
      }).then((res) => {
        if (!cancelled && requestId === id && res) {
          setCommits(res.commits);
          setHistoryGitState(
            inspectSampleGitState(res.status, audioRelPath, yamlRelPath),
          );
        }
      });
    };

    loadHistory();
    const unsubscribeGit = store.sub(gitRevisionAtom, loadHistory);
    const unsubscribeSamples = store.sub(samplesRevisionAtom, loadHistory);
    return () => {
      cancelled = true;
      unsubscribeGit();
      unsubscribeSamples();
    };
  }, [store, sample.scope, audioRelPath, yamlRelPath]);

  const effectiveGitStatus = historyGitState
    ? historyGitState.gitStatus
    : sample.gitStatus;

  const dirtySummary =
    commits.length === 0
      ? 'Not committed yet — commit above to save to project history'
      : historyGitState?.audioChanged && historyGitState?.yamlChanged
        ? 'Audio & metadata updated — not yet committed'
        : historyGitState?.audioChanged
          ? 'Audio updated — not yet committed'
          : historyGitState?.yamlChanged
            ? 'Metadata updated — not yet committed'
            : 'Working copy differs from last commit';

  async function syncProjectTree() {
    const tree = await fetchProjectTree();
    if (tree) setProjectTree(tree);
  }

  async function handleCommitSample(commitMessage: string) {
    setGitBusy(true);
    setError(null);
    try {
      await commitProjectChanges({
        message: commitMessage,
        paths: sampleRelPaths,
      });
      setGitRevision((n) => n + 1);
      await syncProjectTree();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to commit sample');
    } finally {
      setGitBusy(false);
    }
  }

  async function handleRestoreCommit(hash: string) {
    setRestoringHash(hash);
    setError(null);
    try {
      await restoreProjectFiles({ paths: sampleRelPaths, ref: hash });
      await handleRefreshSamples();
      setSamplesRevision((n) => n + 1);
      setGitRevision((n) => n + 1);
      await syncProjectTree();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore sample');
    } finally {
      setRestoringHash(null);
    }
  }

  async function handleDiscardSample() {
    setGitBusy(true);
    setError(null);
    try {
      await restoreProjectFiles({ paths: sampleRelPaths });
      await handleRefreshSamples();
      setSamplesRevision((n) => n + 1);
      setGitRevision((n) => n + 1);
      await syncProjectTree();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to discard sample changes',
      );
    } finally {
      setGitBusy(false);
    }
  }

  async function handleDeleteSample() {
    setDeletingSample(true);
    setError(null);
    try {
      await deleteSample({ scope: sample.scope, id: sample.id });
      await handleRefreshSamples();
      setSamplesRevision((n) => n + 1);
      setGitRevision((n) => n + 1);
      setSelectedSample(null);
      await syncProjectTree();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete sample');
      setDeletingSample(false);
    }
  }

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto bg-zinc-950 p-5 text-zinc-100">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Track
          </button>
          <div className="flex items-center gap-2">
            <AudioWaveform className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              {sample.name}
            </h2>
            <code className="rounded bg-zinc-900 px-2 py-0.5 font-mono text-xs text-sky-400">
              s(&quot;{sample.id}&quot;)
            </code>
            <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-zinc-400">
              {sample.scope}
            </span>
          </div>
        </div>

        <button
          type="button"
          disabled={deletingSample}
          onClick={() => setConfirmDelete(true)}
          className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-40"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Delete
        </button>
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      <WaveformViewer
        url={`${sample.url}?v=${samplesRevision}`}
        onError={setError}
      />

      <StrudelAuditionStrip sampleId={sample.id} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SampleMetadataForm
          sample={sample}
          onSaved={async () => {
            setGitRevision((n) => n + 1);
            await syncProjectTree();
          }}
          onError={setError}
        />
        <SampleVersionTimeline
          sampleId={sample.id}
          scope={sample.scope}
          audioFileName={audioFileName}
          workingUrl={sample.url}
          gitStatus={effectiveGitStatus}
          dirtySummary={dirtySummary}
          commits={commits}
          busy={gitBusy}
          restoringHash={restoringHash}
          onCommitSample={(msg) => void handleCommitSample(msg)}
          onRestoreCommit={(hash) => void handleRestoreCommit(hash)}
          onDiscardSample={() => void handleDiscardSample()}
        />
      </div>

      {confirmDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-sample-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingSample) {
              setConfirmDelete(false);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !deletingSample) {
              setConfirmDelete(false);
            }
          }}
        >
          <div className="w-full max-w-sm rounded-lg border border-zinc-800 bg-zinc-900 p-5 shadow-xl">
            <h3
              id="delete-sample-title"
              className="text-sm font-semibold text-zinc-100"
            >
              Delete sample?
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              Are you sure you want to delete{' '}
              <span className="font-medium text-zinc-200">{sample.name}</span> (
              <code className="font-mono text-zinc-300">{sample.id}</code>)?
              This removes the sample file and its metadata from the working
              tree.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={deletingSample}
                onClick={() => setConfirmDelete(false)}
                className="rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingSample}
                onClick={() => void handleDeleteSample()}
                className="inline-flex items-center gap-1.5 rounded-md bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deletingSample ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
