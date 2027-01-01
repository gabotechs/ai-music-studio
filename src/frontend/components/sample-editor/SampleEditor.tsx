/**
 * Dedicated Sample Editor view composing the waveform viewer, Strudel audition
 * strip, metadata editor, and Git history timeline for a selected sample.
 */

import { useAtom, useAtomValue } from 'jotai';
import { ArrowLeft, AudioWaveform, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type {
  DeleteSampleRequest,
  ErrorResponse,
  GitCommitEntry,
  SampleInfo,
} from '../../../@common/protocol';
import { gitRevisionAtom, samplesRevisionAtom } from '../../@common/atoms';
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

interface SampleEditorProps {
  sample: SampleInfo;
  onClose: () => void;
  onSampleUpdated: (next: SampleInfo | null) => void;
}

export function SampleEditor({
  sample,
  onClose,
  onSampleUpdated,
}: SampleEditorProps) {
  const { handleRefreshSamples } = useStudio();
  const [gitRevision, setGitRevision] = useAtom(gitRevisionAtom);
  const samplesRevision = useAtomValue(samplesRevisionAtom);
  const notifyGitChanged = () => setGitRevision((n) => n + 1);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingSample, setDeletingSample] = useState(false);
  const [gitBusy, setGitBusy] = useState(false);
  const [restoringHash, setRestoringHash] = useState<string | null>(null);
  const [commits, setCommits] = useState<GitCommitEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [cacheBust, setCacheBust] = useState(() => Date.now());

  const audioFileName = decodeURIComponent(
    sample.url.split('/').pop() ?? `${sample.id}.wav`,
  );
  const sampleRelPaths = [
    `samples/${audioFileName}`,
    `samples/${sample.id}.yaml`,
  ];

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset editor state and bust audio cache when sample changes
  useEffect(() => {
    setConfirmDelete(false);
    setError(null);
    setCacheBust(Date.now());
  }, [sample.id, sample.scope, sample.url]);

  const refreshSampleFromServer = useCallback(async () => {
    const tree = await fetchProjectTree();
    if (!tree) return;
    const list =
      sample.scope === 'project' ? tree.projectSamples : tree.sharedSamples;
    const found = list.find((s) => s.id === sample.id) ?? null;
    onSampleUpdated(found);
  }, [sample.id, sample.scope, onSampleUpdated]);

  const refreshSampleGitHistory = useCallback(async () => {
    if (sample.scope !== 'project') {
      setCommits([]);
      return;
    }
    const res = await fetchProjectGitHistory({
      paths: [`samples/${audioFileName}`, `samples/${sample.id}.yaml`],
      limit: 30,
    });
    if (res) {
      setCommits(res.commits);
    }
  }, [sample.scope, sample.id, audioFileName]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh git history when samples or git revision change
  useEffect(() => {
    void refreshSampleGitHistory();
  }, [refreshSampleGitHistory, samplesRevision, gitRevision]);

  useEffect(() => {
    if (samplesRevision === 0 && gitRevision === 0) return;
    void refreshSampleFromServer();
    setCacheBust(Date.now());
  }, [samplesRevision, gitRevision, refreshSampleFromServer]);

  async function handleCommitSample(commitMessage: string) {
    setGitBusy(true);
    setError(null);
    try {
      await commitProjectChanges({
        message: commitMessage,
        paths: sampleRelPaths,
      });
      notifyGitChanged();
      await Promise.all([refreshSampleFromServer(), refreshSampleGitHistory()]);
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
      notifyGitChanged();
      await Promise.all([refreshSampleFromServer(), refreshSampleGitHistory()]);
      setCacheBust(Date.now());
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
      notifyGitChanged();
      await Promise.all([refreshSampleFromServer(), refreshSampleGitHistory()]);
      setCacheBust(Date.now());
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
      notifyGitChanged();
      onSampleUpdated(null);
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

      <WaveformViewer url={`${sample.url}?t=${cacheBust}`} onError={setError} />

      <StrudelAuditionStrip sampleId={sample.id} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SampleMetadataForm
          sample={sample}
          onSaved={async () => {
            notifyGitChanged();
            await refreshSampleFromServer();
          }}
          onError={setError}
        />
        <SampleVersionTimeline
          sampleId={sample.id}
          scope={sample.scope}
          audioFileName={audioFileName}
          gitStatus={sample.gitStatus}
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
