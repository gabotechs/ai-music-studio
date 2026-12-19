/**
 * Metadata bar displaying the active `.strudel` track path and loaded local samples.
 */
import { useStudio } from '../context/StudioContext';

/** Renders the active track filename and loaded local sample list. */
export function TrackStatusBar() {
  const { activeFile, localSamples } = useStudio();

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
      <span>
        Track: <strong className="font-mono text-zinc-200">{activeFile ?? 'none'}</strong>
      </span>
      <div>
        Local samples:{' '}
        <span className="font-mono text-sky-400">
          {localSamples.length > 0 ? localSamples.join(', ') : 'none'}
        </span>
      </div>
    </div>
  );
}
