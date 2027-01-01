/**
 * Collapsible bottom song timeline panel coordinating the toolbar, left TRACK
 * column (sample navigation + per-lane Mute/Solo), and 60fps plot canvas.
 */
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { SampleInfo } from '../../shared/protocol';
import { useStudio } from '../context/StudioContext';
import {
  getMixerSnapshot,
  resetActiveMixer,
  subscribeMixer,
  toggleLaneMute,
  toggleLaneSolo,
} from '../lib/mixerStore';
import { getPlaybackSnapshot, seekPlayback } from '../lib/strudel';
import { getTimelineSnapshot, subscribeTimeline } from '../lib/timelineStore';
import {
  projectTreeAtom,
  selectedSampleAtom,
  timelineHeightAtom,
  timelineVisibleAtom,
} from '../state/editorAtoms';
import {
  DEFAULT_TIMELINE_HEIGHT,
  MAX_TIMELINE_HEIGHT,
  MIN_LANE_HEIGHT,
  MIN_TIMELINE_HEIGHT,
  RULER_HEIGHT,
  type ViewWindowOption,
} from './timeline/constants';
import { TimelineCanvas } from './timeline/TimelineCanvas';
import { TimelineToolbar } from './timeline/TimelineToolbar';
import { TimelineTrackColumn } from './timeline/TimelineTrackColumn';

/** Renders the collapsible bottom timeline panel with a live vertical playhead. */
export function TimelineVisualizer() {
  const {
    status,
    editorRef,
    evaluateCurrent,
    handlePause,
    handleResume,
    handleStop,
  } = useStudio();
  const timeline = useSyncExternalStore(subscribeTimeline, getTimelineSnapshot);
  const mixer = useSyncExternalStore(subscribeMixer, getMixerSnapshot);
  const projectTree = useAtomValue(projectTreeAtom);
  const setSelectedSample = useSetAtom(selectedSampleAtom);
  const [visible, setVisible] = useAtom(timelineVisibleAtom);
  const [height, setHeight] = useAtom(timelineHeightAtom);
  const [isResizing, setIsResizing] = useState(false);
  const [viewWindow, setViewWindow] = useState<ViewWindowOption>(16);
  const [redrawSignal, setRedrawSignal] = useState(0);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const readoutRef = useRef<HTMLSpanElement | null>(null);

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
        readoutRef={readoutRef}
        onToggleVisible={() => setVisible((prev) => !prev)}
        onTogglePlayPause={() => void handleTogglePlayPause()}
        onRewind={() => void handleRewind()}
        onChangeViewWindow={setViewWindow}
      />

      {visible && (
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
            onSelectSample={setSelectedSample}
            onToggleMute={toggleLaneMute}
            onToggleSolo={toggleLaneSolo}
            onResetMixer={resetActiveMixer}
          />

          <TimelineCanvas
            timeline={timeline}
            mixer={mixer}
            isPlaying={status === 'playing'}
            viewWindow={viewWindow}
            viewportSize={viewportSize}
            contentHeight={contentHeight}
            redrawSignal={redrawSignal}
            scrollContainerRef={scrollContainerRef}
            readoutRef={readoutRef}
            onSelectLocation={(loc) =>
              editorRef?.current?.revealRange(loc.start, loc.end)
            }
          />
        </div>
      )}
    </section>
  );
}
