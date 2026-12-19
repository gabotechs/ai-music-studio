/**
 * Metadata bar displaying the active `.strudel` track path and loaded local samples.
 */
import { useAtom } from 'jotai';
import { useStudio } from '../context/StudioContext';
import { vimModeAtom } from '../state/editorAtoms';

/** Renders the active track filename, loaded local sample list, and Vim mode toggle. */
export function TrackStatusBar() {
  const { activeFile, localSamples } = useStudio();
  const [vimMode, setVimMode] = useAtom(vimModeAtom);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
      <span>
        Track: <strong className="font-mono text-zinc-200">{activeFile ?? 'none'}</strong>
      </span>
      <div className="flex items-center gap-3">
        <div>
          Local samples:{' '}
          <span className="font-mono text-sky-400">
            {localSamples.length > 0 ? localSamples.join(', ') : 'none'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setVimMode((prev) => !prev)}
          aria-pressed={vimMode}
          title="Toggle Vim motions in the editor"
          className={`rounded px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
            vimMode
              ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40 hover:bg-emerald-500/30'
              : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200'
          }`}
        >
          VIM
        </button>
      </div>
    </div>
  );
}
