/**
 * Collapsible bottom song timeline panel coordinating the toolbar, left TRACK
 * column (sample navigation + per-lane Mute/Solo), 60fps plot canvas, and
 * full-song overview navigator bar.
 */
import { useAtom, useSetAtom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { SampleInfo } from '../../../@common/protocol';
import { selectedSampleKeyAtom } from '../../@common/atoms';
import { useProjectTreeQuery } from '../../@common/queries';
import { useStudio } from '../../studio-engine/StudioContext';
import { getPlaybackSnapshot, seekPlayback } from '../../studio-engine/strudel';
import {
  getTimelineSnapshot,
  subscribeTimeline,
} from '../../studio-engine/timelineStore';
import {
  DEFAULT_TIMELINE_HEIGHT,
  MAX_TIMELINE_HEIGHT,
  MIN_LANE_HEIGHT,
  MIN_TIMELINE_HEIGHT,
  RULER_HEIGHT,
  type ViewWindowOption,
} from './constants';
import {
  getMixerSnapshot,
  resetActiveMixer,
  setActiveMixerFile,
  subscribeMixer,
  toggleLaneMute,
  toggleLaneSolo,
} from './mixerStore';
import { TimelineCanvas } from './TimelineCanvas';
import { TimelineOverviewBar } from './TimelineOverviewBar';
import { TimelineToolbar } from './TimelineToolbar';
import { TimelineTrackColumn } from './TimelineTrackColumn';
import { computeTimelineWindow } from './timelineHelpers';
import {
  clampTimelineViewStart,
  computeVisibleTimelineRange,
  getEffectiveViewWindow,
  stepTimelineViewStart,
} from './timelineRenderer';

/** Whether the bottom song timeline visualizer is expanded. */
const timelineVisibleAtom = atomWithStorage(
  'ai-music-studio:timeline-visible',
  true,
);

/** Height of the bottom timeline canvas in pixels. */
const timelineHeightAtom = atomWithStorage(
  'ai-music-studio:timeline-height',
  DEFAULT_TIMELINE_HEIGHT,
);

/** Renders the collapsible bottom timeline panel with a live vertical playhead. */
export function TimelineVisualizer() {
  const {
    status,
    activeFile,
    editorRef,
    evaluateCurrent,
    handlePause,
    handleResume,
    handleStop,
  } = useStudio();
  const timeline = useSyncExternalStore(subscribeTimeline, getTimelineSnapshot);
  const mixer = useSyncExternalStore(subscribeMixer, getMixerSnapshot);

  useEffect(() => {
    if (activeFile !== undefined) {
      setActiveMixerFile(activeFile);
    }
  }, [activeFile]);
  const { data: projectTree = null } = useProjectTreeQuery(activeFile ?? null);
  const setSelectedSample = useSetAtom(selectedSampleKeyAtom);
  const [visible, setVisible] = useAtom(timelineVisibleAtom);
  const [height, setHeight] = useAtom(timelineHeightAtom);
  const [isResizing, setIsResizing] = useState(false);
  const [viewWindow, setViewWindow] = useState<ViewWindowOption>(16);
  const [manualViewStart, setManualViewStart] = useState<number | null>(null);
  const [followedViewStart, setFollowedViewStart] = useState(0);
  const [redrawSignal, setRedrawSignal] = useState(0);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const readoutRef = useRef<HTMLSpanElement | null>(null);
  const overviewPlayheadRef = useRef<HTMLDivElement | null>(null);

  const effectiveWindow = getEffectiveViewWindow(
    timeline.loopCycles,
    viewWindow,
  );
  const isZoomedIn = effectiveWindow < timeline.loopCycles;
  const followPlayhead = manualViewStart === null;
  const activeViewStart = clampTimelineViewStart(
    manualViewStart ?? followedViewStart,
    timeline.loopCycles,
    viewWindow,
  );
  const activeViewEnd = Math.min(
    timeline.loopCycles,
    activeViewStart + effectiveWindow,
  );

  const sampleById = useMemo(() => {
    const map = new Map<string, SampleInfo>();
    if (!projectTree) return map;
    for (const sample of projectTree.sharedSamples) {
      map.set(sample.id, sample);
    }
    for (const sample of projectTree.projectSamples) {
      map.set(sample.id, sample);
    }
    return map;
  }, [projectTree]);

  const contentHeight = Math.max(
    viewportSize.height > 0 ? viewportSize.height : height,
    RULER_HEIGHT + timeline.lanes.length * MIN_LANE_HEIGHT,
  );

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || !visible) return;

    const update = () => {
      setViewportSize({
        width: Math.max(0, Math.floor(el.clientWidth)),
        height: Math.max(0, Math.floor(el.clientHeight)),
      });
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  const handleManualViewStart = useCallback(
    (nextStart: number) => {
      setManualViewStart(
        clampTimelineViewStart(nextStart, timeline.loopCycles, viewWindow),
      );
    },
    [timeline.loopCycles, viewWindow],
  );

  const handleStepView = useCallback(
    (direction: -1 | 1) => {
      setManualViewStart(
        stepTimelineViewStart(
          activeViewStart,
          direction,
          timeline.loopCycles,
          viewWindow,
        ),
      );
    },
    [activeViewStart, timeline.loopCycles, viewWindow],
  );

  const handleToggleFollow = useCallback(() => {
    if (manualViewStart !== null) {
      const { loopPos } = computeTimelineWindow(
        getPlaybackSnapshot().now,
        timeline.loopCycles,
      );
      const range = computeVisibleTimelineRange(
        loopPos,
        timeline.loopCycles,
        viewWindow,
        null,
      );
      setFollowedViewStart(range.viewStart);
      setManualViewStart(null);
      return;
    }
    setManualViewStart(activeViewStart);
  }, [activeViewStart, manualViewStart, timeline.loopCycles, viewWindow]);

  function handleChangeViewWindow(nextWindow: ViewWindowOption) {
    setViewWindow(nextWindow);
    if (nextWindow === 'all' || nextWindow >= timeline.loopCycles) {
      setManualViewStart(null);
      setFollowedViewStart(0);
      return;
    }
    if (manualViewStart !== null) {
      setManualViewStart(
        clampTimelineViewStart(
          manualViewStart,
          timeline.loopCycles,
          nextWindow,
        ),
      );
    } else {
      const { loopPos } = computeTimelineWindow(
        getPlaybackSnapshot().now,
        timeline.loopCycles,
      );
      const range = computeVisibleTimelineRange(
        loopPos,
        timeline.loopCycles,
        nextWindow,
        null,
      );
      setFollowedViewStart(range.viewStart);
    }
  }

  async function handleTogglePlayPause() {
    if (status === 'playing') {
      await handlePause();
      return;
    }
    if (getPlaybackSnapshot().pattern) {
      await handleResume();
    } else {
      await evaluateCurrent();
    }
  }

  async function handleRewind() {
    if (status === 'playing') {
      await handleStop();
    } else {
      seekPlayback(0);
    }
    setManualViewStart(null);
    setFollowedViewStart(0);
    setRedrawSignal((n) => n + 1);
  }

  function handleResizeStart(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = height;
    setIsResizing(true);
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';

    const onMove = (moveEvent: PointerEvent) => {
      const maxHeight = Math.min(MAX_TIMELINE_HEIGHT, window.innerHeight - 200);
      const clamped = Math.min(
        Math.max(MIN_TIMELINE_HEIGHT, maxHeight),
        Math.max(
          MIN_TIMELINE_HEIGHT,
          startHeight + (startY - moveEvent.clientY),
        ),
      );
      setHeight(clamped);
    };

    const onUp = () => {
      setIsResizing(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  return (
    <section
      aria-label="Song timeline"
      className="flex shrink-0 flex-col bg-zinc-950"
    >
      {visible ? (
        <hr
          aria-orientation="horizontal"
          aria-label="Resize timeline"
          onPointerDown={handleResizeStart}
          onDoubleClick={() => setHeight(DEFAULT_TIMELINE_HEIGHT)}
          title="Drag to resize timeline (double-click to reset)"
          className={`h-1 shrink-0 cursor-row-resize select-none transition-colors ${
            isResizing
              ? 'bg-emerald-500/70'
              : 'bg-zinc-800 hover:bg-emerald-500/50'
          }`}
        />
      ) : (
        <div className="h-px shrink-0 bg-zinc-800" />
      )}

      <TimelineToolbar
        visible={visible}
        isPlaying={status === 'playing'}
        loopCycles={timeline.loopCycles}
        viewWindow={viewWindow}
        viewStart={activeViewStart}
        viewEnd={activeViewEnd}
        followPlayhead={followPlayhead}
        readoutRef={readoutRef}
        onToggleVisible={() => setVisible((prev) => !prev)}
        onTogglePlayPause={() => void handleTogglePlayPause()}
        onRewind={() => void handleRewind()}
        onChangeViewWindow={handleChangeViewWindow}
        onStepView={handleStepView}
        onToggleFollow={handleToggleFollow}
      />

      {visible && (
        <>
          <div
            ref={scrollContainerRef}
            style={{ height }}
            className="flex w-full overflow-x-hidden overflow-y-auto bg-zinc-950"
          >
            <TimelineTrackColumn
              lanes={timeline.lanes}
              sampleById={sampleById}
              mixer={mixer}
              contentHeight={contentHeight}
              onSelectSample={(sample) =>
                setSelectedSample({ scope: sample.scope, id: sample.id })
              }
              onToggleMute={toggleLaneMute}
              onToggleSolo={toggleLaneSolo}
              onResetMixer={resetActiveMixer}
            />

            <TimelineCanvas
              timeline={timeline}
              mixer={mixer}
              isPlaying={status === 'playing'}
              viewWindow={viewWindow}
              manualViewStart={manualViewStart}
              viewportSize={viewportSize}
              contentHeight={contentHeight}
              redrawSignal={redrawSignal}
              scrollContainerRef={scrollContainerRef}
              readoutRef={readoutRef}
              overviewPlayheadRef={overviewPlayheadRef}
              onFollowedViewStartChange={setFollowedViewStart}
              onPanViewStart={handleManualViewStart}
              onSelectLocation={(loc) =>
                editorRef?.current?.revealRange(loc.start, loc.end)
              }
            />
          </div>

          {isZoomedIn && (
            <TimelineOverviewBar
              loopCycles={timeline.loopCycles}
              viewStart={activeViewStart}
              viewSpan={effectiveWindow}
              followPlayhead={followPlayhead}
              playheadRef={overviewPlayheadRef}
              onChangeViewStart={handleManualViewStart}
              onStepView={handleStepView}
            />
          )}
        </>
      )}
    </section>
  );
}
