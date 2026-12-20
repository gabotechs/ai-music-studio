/**
 * IDE-like left project pane displaying `.strudel` tracks and local samples
 * (project-local + shared) with `.yaml` metadata, audio auditioning, and
 * inline metadata editing.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAtom } from 'jotai';
import {
  AudioWaveform,
  Check,
  ChevronDown,
  ChevronRight,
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
import { sidebarWidthAtom } from '../state/editorAtoms';

const DEFAULT_SIDEBAR_WIDTH = 256;
const MIN_SIDEBAR_WIDTH = 180;
const MAX_SIDEBAR_WIDTH = 640;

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
  const rowRef = useRef<HTMLDivElement | null>(null);
  const descriptionRef = useRef<HTMLTextAreaElement | null>(null);

  const resizeDescription = useCallback(() => {
    const el = descriptionRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  useLayoutEffect(() => {
    if (!editing) return;
    resizeDescription();
  }, [editing, description, resizeDescription]);

  useEffect(() => {
    if (!editing) return;
    const el = descriptionRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => resizeDescription());
    observer.observe(el);
    return () => observer.disconnect();
  }, [editing, resizeDescription]);

  useEffect(() => {
    if (!editing || saving) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (rowRef.current && !rowRef.current.contains(event.target as Node)) {
        setEditing(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setEditing(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [editing, saving]);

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
    <div ref={rowRef} className="rounded-md border border-zinc-800/80 bg-zinc-900/60 px-2 py-1.5 text-xs">
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => onTogglePlay(sample)}
            title={isPlaying ? 'Stop preview' : `Preview ${sample.name}`}
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded ${
              isPlaying
                ? 'bg-emerald-500/25 text-emerald-300'
                : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
            }`}
          >
            {isPlaying ? <Square className="h-2.5 w-2.5 fill-current" /> : <Play className="h-2.5 w-2.5 fill-current" />}
          </button>
          <span
            title={`${sample.name} — s("${sample.id}")`}
            className="truncate font-medium text-zinc-200"
          >
            {sample.name}
          </span>
        </div>
        {!editing && (
          <div className="flex shrink-0 items-center gap-0.5">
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

      {editing && (
        <div className="mt-2 flex flex-col gap-1.5">
          <div className="font-mono text-[10px] text-sky-400">s(&quot;{sample.id}&quot;)</div>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Friendly name"
            className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-100 focus:border-emerald-500 focus:outline-none"
          />
          <textarea
            ref={descriptionRef}
            rows={1}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What is this sound? What is it good for?"
            className="w-full resize-none overflow-hidden rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] leading-relaxed text-zinc-100 focus:border-emerald-500 focus:outline-none"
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

/** Renders the resizable left project explorer pane. */
export function ProjectSidebar() {
  const { activeFile, localSamples, handleOpenFile, handleRefreshSamples } = useStudio();
  const [tree, setTree] = useState<ProjectTreeResponse | null>(null);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [sharedExpanded, setSharedExpanded] = useState(false);
  const [width, setWidth] = useAtom(sidebarWidthAtom);
  const [isResizing, setIsResizing] = useState(false);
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

  function handleResizeStart(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    setIsResizing(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    function handlePointerMove(moveEvent: PointerEvent) {
      const maxWidth = Math.min(MAX_SIDEBAR_WIDTH, window.innerWidth - 280);
      const nextWidth = Math.min(
        Math.max(MIN_SIDEBAR_WIDTH, maxWidth),
        Math.max(MIN_SIDEBAR_WIDTH, startWidth + (moveEvent.clientX - startX)),
      );
      setWidth(nextWidth);
    }

    function handlePointerUp() {
      setIsResizing(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    }

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
  }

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
    <>
      <aside
        style={{ width }}
        className="flex shrink-0 flex-col gap-4 overflow-y-auto bg-zinc-900/40 p-3"
      >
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
            <button
              type="button"
              onClick={() => setSharedExpanded((prev) => !prev)}
              aria-expanded={sharedExpanded}
              className="flex items-center gap-1 text-left text-[11px] font-medium uppercase tracking-wider text-zinc-500 hover:text-zinc-300"
            >
              {sharedExpanded ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
              )}
              <AudioWaveform className="h-3 w-3 shrink-0" />
              <span>Shared Samples ({tree.sharedSamples.length})</span>
            </button>
            {sharedExpanded &&
              tree.sharedSamples.map((sample) => (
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

      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        onPointerDown={handleResizeStart}
        onDoubleClick={() => setWidth(DEFAULT_SIDEBAR_WIDTH)}
        title="Drag to resize sidebar (double-click to reset)"
        className={`w-1 shrink-0 cursor-col-resize select-none transition-colors ${
          isResizing ? 'bg-emerald-500/70' : 'bg-zinc-800 hover:bg-emerald-500/50'
        }`}
      />
    </>
  );
}
