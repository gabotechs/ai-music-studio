/**
 * IDE-like left project pane displaying `.strudel` tracks and local samples
 * (project-local + shared) with `.yaml` metadata, audio auditioning, and
 * inline metadata editing.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioWaveform,
  Check,
  FileCode2,
  FolderOpen,
  Pencil,
  Play,
  RefreshCw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { ProjectTreeResponse, SampleInfo } from '../../shared/protocol';
import { useStudio } from '../context/StudioContext';
import { deleteSample, fetchProjectTree, updateSampleMetadata } from '../lib/api';

interface SampleRowProps {
  sample: SampleInfo;
  isPlaying: boolean;
  onTogglePlay: (sample: SampleInfo) => void;
  onDelete: (sample: SampleInfo) => Promise<void>;
  onUpdated: () => Promise<void>;
}

function SampleRow({ sample, isPlaying, onTogglePlay, onDelete, onUpdated }: SampleRowProps) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(sample.name);
  const [description, setDescription] = useState(sample.description);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function handleSave() {
    setSaving(true);
    try {
      await updateSampleMetadata({
        scope: sample.scope,
        id: sample.id,
        name: name.trim() || sample.id,
        description: description.trim(),
      });
      setEditing(false);
      await onUpdated();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-md border border-zinc-800/80 bg-zinc-900/60 p-2 text-xs">
      <div className="flex items-start justify-between gap-1.5">
        <div className="flex min-w-0 items-start gap-1.5">
          <button
            type="button"
            onClick={() => onTogglePlay(sample)}
            title={isPlaying ? 'Stop preview' : `Preview ${sample.name}`}
            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded ${
              isPlaying
                ? 'bg-emerald-500/25 text-emerald-300'
                : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
            }`}
          >
            {isPlaying ? <Square className="h-2.5 w-2.5 fill-current" /> : <Play className="h-2.5 w-2.5 fill-current" />}
          </button>
          <div className="min-w-0">
            <div className="truncate font-medium text-zinc-200">{sample.name}</div>
            <div className="font-mono text-[10px] text-sky-400">s(&quot;{sample.id}&quot;)</div>
          </div>
        </div>
        {!editing && (
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => {
                setName(sample.name);
                setDescription(sample.description);
                setEditing(true);
              }}
              title="Edit sample metadata (.yaml)"
              className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
            >
              <Pencil className="h-3 w-3" />
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={async () => {
                setDeleting(true);
                try {
                  await onDelete(sample);
                } finally {
                  setDeleting(false);
                }
              }}
              title={`Delete ${sample.name}`}
              className="rounded p-1 text-zinc-500 hover:bg-rose-500/20 hover:text-rose-300 disabled:opacity-40"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>

      {!editing ? (
        <p className="mt-1.5 text-[11px] leading-snug text-zinc-400">
          {sample.description || <span className="italic text-zinc-600">No description — click pencil to add</span>}
        </p>
      ) : (
        <div className="mt-2 flex flex-col gap-1.5">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Friendly name"
            className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100 focus:border-emerald-500 focus:outline-none"
          />
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What is this sound? What is it good for?"
            className="w-full resize-none rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100 focus:border-emerald-500 focus:outline-none"
          />
          <div className="flex items-center justify-end gap-1">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="inline-flex items-center gap-0.5 rounded bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-zinc-700"
            >
              <X className="h-3 w-3" />
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-0.5 rounded bg-emerald-500/25 px-2 py-0.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/35 disabled:opacity-40"
            >
              <Check className="h-3 w-3" />
              Save
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Renders the collapsible left project explorer pane. */
export function ProjectSidebar() {
  const { activeFile, localSamples, handleOpenFile, handleRefreshSamples } = useStudio();
  const [tree, setTree] = useState<ProjectTreeResponse | null>(null);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const reloadTree = useCallback(async () => {
    const data = await fetchProjectTree();
    if (data) setTree(data);
  }, []);

  useEffect(() => {
    void reloadTree();
  }, [activeFile, localSamples, reloadTree]);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  function handleTogglePlay(sample: SampleInfo) {
    const key = `${sample.scope}:${sample.id}`;
    if (playingKey === key) {
      audioRef.current?.pause();
      audioRef.current = null;
      setPlayingKey(null);
      return;
    }

    audioRef.current?.pause();
    const audio = new Audio(`${sample.url}?t=${Date.now()}`);
    audioRef.current = audio;
    setPlayingKey(key);
    audio.onended = () => setPlayingKey(null);
    audio.onerror = () => setPlayingKey(null);
    void audio.play();
  }

  async function handleDeleteSample(sample: SampleInfo) {
    const key = `${sample.scope}:${sample.id}`;
    if (playingKey === key) {
      audioRef.current?.pause();
      audioRef.current = null;
      setPlayingKey(null);
    }
    await deleteSample({ scope: sample.scope, id: sample.id });
    await handleRefreshSamples();
    await reloadTree();
  }

  return (
    <aside className="flex w-64 shrink-0 flex-col gap-4 overflow-y-auto border-r border-zinc-800 bg-zinc-900/40 p-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
          <FolderOpen className="h-3.5 w-3.5 text-emerald-400" />
          <span className="truncate">{tree?.projectName ?? 'Workspace'}</span>
        </div>
        <button
          type="button"
          onClick={() => void reloadTree()}
          title="Refresh project files & samples"
          className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
        >
          <RefreshCw className="h-3 w-3" />
        </button>
      </div>

      {/* Tracks */}
      <div className="flex flex-col gap-1">
        <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
          Tracks
        </div>
        {tree && tree.tracks.length > 0 ? (
          tree.tracks.map((track) => {
            const isActive = activeFile === track.file;
            return (
              <button
                key={track.file}
                type="button"
                onClick={() => void handleOpenFile(track.file)}
                className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-left font-mono text-xs transition-colors ${
                  isActive
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'text-zinc-300 hover:bg-zinc-800/80'
                }`}
              >
                <FileCode2 className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{track.name}</span>
              </button>
            );
          })
        ) : (
          <div className="px-2 py-1 text-xs italic text-zinc-600">No .strudel files</div>
        )}
      </div>

      {/* Project Samples */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
          <AudioWaveform className="h-3 w-3" />
          Project Samples ({tree?.projectSamples.length ?? 0})
        </div>
        {tree && tree.projectSamples.length > 0 ? (
          tree.projectSamples.map((sample) => (
            <SampleRow
              key={`project:${sample.id}`}
              sample={sample}
              isPlaying={playingKey === `project:${sample.id}`}
              onTogglePlay={handleTogglePlay}
              onDelete={handleDeleteSample}
              onUpdated={reloadTree}
            />
          ))
        ) : (
          <div className="px-2 py-1 text-xs italic text-zinc-600">No project samples yet</div>
        )}
      </div>

      {/* Shared Samples */}
      {tree && tree.sharedSamples.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            <AudioWaveform className="h-3 w-3" />
            Shared Samples ({tree.sharedSamples.length})
          </div>
          {tree.sharedSamples.map((sample) => (
            <SampleRow
              key={`shared:${sample.id}`}
              sample={sample}
              isPlaying={playingKey === `shared:${sample.id}`}
              onTogglePlay={handleTogglePlay}
              onDelete={handleDeleteSample}
              onUpdated={reloadTree}
            />
          ))}
        </div>
      )}
    </aside>
  );
}
