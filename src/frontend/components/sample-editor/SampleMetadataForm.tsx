/**
 * Form for editing a sample's `.yaml` sidecar metadata (display name and
 * description).
 */

import { Check } from 'lucide-react';
import { useState } from 'react';
import type {
  ErrorResponse,
  SampleInfo,
  UpdateSampleMetadataRequest,
} from '../../../@common/protocol';

/** Creates or updates a sample's `.yaml` metadata sidecar via `POST /samples/metadata`. */
async function updateSampleMetadata(
  body: UpdateSampleMetadataRequest,
): Promise<void> {
  const res = await fetch('/samples/metadata', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as ErrorResponse | null;
    throw new Error(data?.error || 'Failed to update sample metadata');
  }
}

export interface SampleMetadataFormProps {
  sample: SampleInfo;
  onSaved: () => Promise<void> | void;
  onError: (message: string | null) => void;
}

export function SampleMetadataForm({
  sample,
  onSaved,
  onError,
}: SampleMetadataFormProps) {
  const [name, setName] = useState(sample.name);
  const [description, setDescription] = useState(sample.description);
  const [prevSampleMeta, setPrevSampleMeta] = useState({
    name: sample.name,
    description: sample.description,
  });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  if (
    prevSampleMeta.name !== sample.name ||
    prevSampleMeta.description !== sample.description
  ) {
    setPrevSampleMeta({ name: sample.name, description: sample.description });
    setName(sample.name);
    setDescription(sample.description);
  }

  async function handleSave() {
    setSaving(true);
    onError(null);
    try {
      await updateSampleMetadata({
        scope: sample.scope,
        id: sample.id,
        name: name.trim() || sample.id,
        description: description.trim(),
      });
      setSaved(true);
      await onSaved();
      setTimeout(() => setSaved(false), 1500);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save metadata');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
      <div className="mb-3 text-xs font-medium uppercase tracking-wider text-zinc-500">
        Metadata (.yaml)
      </div>
      <div className="flex flex-col gap-2.5">
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          Name
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          Description
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What is this sound? Root pitch, vibe, or mix notes..."
            className="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs leading-relaxed text-zinc-100 focus:border-emerald-500 focus:outline-none"
          />
        </label>
        <div className="flex justify-end">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1 rounded bg-emerald-500/25 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/35 disabled:opacity-40"
          >
            <Check className="h-3.5 w-3.5" />
            {saved ? 'Saved' : 'Save Metadata'}
          </button>
        </div>
      </div>
    </section>
  );
}
