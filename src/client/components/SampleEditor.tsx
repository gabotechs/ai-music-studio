/**
 * Dedicated Sample Editor view composing the waveform viewer, Strudel audition
 * strip, metadata editor, and version timeline for a selected sample.
 */
import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, AudioWaveform, Trash2 } from 'lucide-react';
import type { SampleInfo } from '../../shared/protocol';
import { useStudio } from '../context/StudioContext';
import { deleteSample, fetchProjectTree } from '../lib/api';
import { SampleMetadataForm } from './SampleMetadataForm';
import { SampleVersionTimeline } from './SampleVersionTimeline';
import { StrudelAuditionStrip } from './StrudelAuditionStrip';
import { WaveformViewer } from './WaveformViewer';

interface SampleEditorProps {
  sample: SampleInfo;
  onClose: () => void;
  onSampleUpdated: (next: SampleInfo | null) => void;
}

export function SampleEditor({ sample, onClose, onSampleUpdated }: SampleEditorProps) {
  const { handleRefreshSamples } = useStudio();
  const [deletingSample, setDeletingSample] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cacheBust, setCacheBust] = useState(() => Date.now());

  useEffect(() => {
    setError(null);
    setCacheBust(Date.now());
  }, [sample.id, sample.scope]);

  const refreshSampleFromServer = useCallback(async () => {
    const tree = await fetchProjectTree();
    if (!tree) return;
    const list = sample.scope === 'project' ? tree.projectSamples : tree.sharedSamples;
    const found = list.find((s) => s.id === sample.id) ?? null;
    onSampleUpdated(found);
  }, [sample.id, sample.scope, onSampleUpdated]);

  async function handleDeleteSample() {
    setDeletingSample(true);
    setError(null);
    try {
      await deleteSample({ scope: sample.scope, id: sample.id });
      await handleRefreshSamples();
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
            <h2 className="text-sm font-semibold text-zinc-100">{sample.name}</h2>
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
          onClick={() => void handleDeleteSample()}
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
          onSaved={refreshSampleFromServer}
          onError={setError}
        />
        <SampleVersionTimeline version={sample.version} versions={sample.versions} />
      </div>
    </div>
  );
}
