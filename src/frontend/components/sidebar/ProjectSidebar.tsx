/**
 * IDE-like left project pane displaying `.strudel` tracks and local samples
 * (project-local + shared) with quick audio preview and click-to-edit in the
 * dedicated Sample Editor.
 */

import { useAtom, useAtomValue } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import {
  AudioWaveform,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Play,
  RefreshCw,
  Square,
} from 'lucide-react';
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { SampleInfo } from '../../../@common/protocol';
import {
  gitRevisionAtom,
  samplesRevisionAtom,
  selectedSampleAtom,
} from '../../@common/atoms';
import { useStudio } from '../../studio-engine/StudioContext';
import {
  getTimelineSnapshot,
  subscribeTimeline,
} from '../../studio-engine/timelineStore';
import { fetchProjectTree } from '../@common/api';
import { projectTreeAtom } from '../@common/atoms';
import { ProjectSelector } from './ProjectSelector';

const DEFAULT_SIDEBAR_WIDTH = 256;
const MIN_SIDEBAR_WIDTH = 180;
const MAX_SIDEBAR_WIDTH = 640;

/** Width of the left project sidebar in pixels. */
const sidebarWidthAtom = atomWithStorage(
  'ai-music-studio:sidebar-width',
  DEFAULT_SIDEBAR_WIDTH,
);

interface SampleRowProps {
  sample: SampleInfo;
  isPlaying: boolean;
  isSelected: boolean;
  laneColor?: string;
  onTogglePlay: (sample: SampleInfo) => void;
  onSelect: (sample: SampleInfo) => void;
}

function SampleRow({
  sample,
  isPlaying,
  isSelected,
  laneColor,
  onTogglePlay,
  onSelect,
}: SampleRowProps) {
  const rowStyle = laneColor
    ? ({ '--sample-color': laneColor } as CSSProperties)
    : undefined;

  return (
    // biome-ignore lint/a11y/useSemanticElements: row contains a nested play preview button
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(sample)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(sample);
        }
      }}
      style={rowStyle}
      data-selected={isSelected ? 'true' : undefined}
      data-lane-color={laneColor}
      title={`Open ${sample.name} in Sample Editor — s("${sample.id}")`}
      className={`flex cursor-pointer items-center justify-between gap-1.5 rounded-md border px-2 py-1.5 text-xs transition-colors ${
        laneColor
          ? isSelected
            ? 'sample-row-active text-zinc-50'
            : 'sample-row-active text-zinc-100'
          : isSelected
            ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
            : 'border-zinc-800/80 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700 hover:bg-zinc-800/70 hover:text-zinc-200'
      }`}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onTogglePlay(sample);
          }}
          data-playing={isPlaying ? 'true' : undefined}
          title={isPlaying ? 'Stop preview' : `Preview ${sample.name}`}
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors ${
            laneColor
              ? 'sample-play-active'
              : isPlaying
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
        <span className="truncate font-medium">{sample.name}</span>
      </div>
      {(sample.gitStatus || laneColor) && (
        <div className="flex shrink-0 items-center gap-1.5">
          {sample.gitStatus && (
            <span
              title={`Uncommitted (${sample.gitStatus})`}
              className="font-mono text-[10px] font-semibold uppercase text-amber-400"
            >
              {sample.gitStatus === 'untracked'
                ? 'U'
                : sample.gitStatus[0].toUpperCase()}
            </span>
          )}
          {laneColor && (
            <span
              aria-hidden="true"
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: laneColor }}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** Renders the resizable left project explorer pane. */
export function ProjectSidebar() {
  const { activeFile, dirty, localSamples, handleOpenFile } = useStudio();
  const samplesRevision = useAtomValue(samplesRevisionAtom);
  const gitRevision = useAtomValue(gitRevisionAtom);
  const timeline = useSyncExternalStore(subscribeTimeline, getTimelineSnapshot);
  const [tree, setTree] = useAtom(projectTreeAtom);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [sharedExpanded, setSharedExpanded] = useState(false);
  const [width, setWidth] = useAtom(sidebarWidthAtom);
  const [selectedSample, setSelectedSample] = useAtom(selectedSampleAtom);
  const [isResizing, setIsResizing] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const laneColorByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const lane of timeline.lanes) {
      map.set(lane.name, lane.color);
    }
    return map;
  }, [timeline.lanes]);

  const projectSampleIds = useMemo(
    () => new Set((tree?.projectSamples ?? []).map((s) => s.id)),
    [tree?.projectSamples],
  );

  const reloadTree = useCallback(async () => {
    const data = await fetchProjectTree();
    if (data) setTree(data);
  }, [setTree]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reload project tree when active file, samples, or git state change
  useEffect(() => {
    void reloadTree();
  }, [
    activeFile,
    localSamples,
    samplesRevision,
    gitRevision,
    selectedSample,
    reloadTree,
  ]);

  useEffect(() => {
    if (tree && selectedSample?.scope === 'project' && !tree.projectName) {
      setSelectedSample(null);
    }
  }, [tree, selectedSample, setSelectedSample]);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  function handleResizeStart(e: React.PointerEvent<HTMLElement>) {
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

  return (
    <>
      <aside
        style={{ width }}
        className="flex shrink-0 flex-col gap-4 overflow-y-auto bg-zinc-900/40 p-3"
      >
        <div className="flex items-center gap-1.5">
          <ProjectSelector activeProject={tree?.projectName ?? null} />
          <button
            type="button"
            onClick={() => void reloadTree()}
            title="Refresh project files & samples"
            className="shrink-0 rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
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
              const isActive = !selectedSample && activeFile === track.file;
              const isModified =
                Boolean(track.gitStatus) || (isActive && dirty);
              const badgeLetter =
                track.gitStatus === 'untracked'
                  ? 'U'
                  : track.gitStatus
                    ? track.gitStatus[0].toUpperCase()
                    : 'M';
              return (
                <button
                  key={track.file}
                  type="button"
                  onClick={() => {
                    setSelectedSample(null);
                    void handleOpenFile(track.file);
                  }}
                  className={`flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left font-mono text-xs transition-colors ${
                    isActive
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'text-zinc-300 hover:bg-zinc-800/80'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <FileCode2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{track.name}</span>
                  </span>
                  {isModified && (
                    <span
                      title={
                        track.gitStatus
                          ? `Uncommitted (${track.gitStatus})`
                          : 'Unsaved edits'
                      }
                      className="shrink-0 font-mono text-[10px] font-semibold text-amber-400"
                    >
                      {badgeLetter}
                    </span>
                  )}
                </button>
              );
            })
          ) : (
            <div className="px-2 py-1 text-xs italic text-zinc-600">
              No .strudel files
            </div>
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
                isSelected={
                  selectedSample?.scope === 'project' &&
                  selectedSample.id === sample.id
                }
                laneColor={laneColorByName.get(sample.id)}
                onTogglePlay={handleTogglePlay}
                onSelect={setSelectedSample}
              />
            ))
          ) : (
            <div className="px-2 py-1 text-xs italic text-zinc-600">
              No project samples yet
            </div>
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
                  isSelected={
                    selectedSample?.scope === 'shared' &&
                    selectedSample.id === sample.id
                  }
                  laneColor={
                    projectSampleIds.has(sample.id)
                      ? undefined
                      : laneColorByName.get(sample.id)
                  }
                  onTogglePlay={handleTogglePlay}
                  onSelect={setSelectedSample}
                />
              ))}
          </div>
        )}
      </aside>

      <hr
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        onPointerDown={handleResizeStart}
        onDoubleClick={() => setWidth(DEFAULT_SIDEBAR_WIDTH)}
        title="Drag to resize sidebar (double-click to reset)"
        className={`h-auto w-1 shrink-0 cursor-col-resize select-none border-0 transition-colors ${
          isResizing
            ? 'bg-emerald-500/70'
            : 'bg-zinc-800 hover:bg-emerald-500/50'
        }`}
      />
    </>
  );
}
