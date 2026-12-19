/**
 * Top studio header bar showing transport status, Web Audio state,
 * and playback/unlock controls.
 */
import { Disc3, Play, Save, Square, Volume2, VolumeX } from 'lucide-react';
import { useStudio } from '../context/StudioContext';

/** Renders the studio monitor header with status badges and transport buttons. */
export function StudioHeader() {
  const { status, audioState, dirty, handleUnlock, saveCurrent, evaluateCurrent, handleStop } =
    useStudio();

  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-900/80 px-4 py-3">
      <div className="flex items-center gap-3">
        <Disc3 className={`h-5 w-5 text-emerald-400 ${status === 'playing' ? 'animate-spin' : ''}`} />
        <span className="font-semibold tracking-tight">AI Music Studio</span>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
            status === 'playing'
              ? 'bg-emerald-500/15 text-emerald-300'
              : status === 'error'
                ? 'bg-red-500/15 text-red-300'
                : 'bg-zinc-800 text-zinc-300'
          }`}
        >
          {status === 'playing' ? <Play className="h-3 w-3" /> : <Square className="h-3 w-3" />}
          {status}
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-zinc-800 px-2.5 py-0.5 text-xs text-zinc-300">
          {audioState === 'running' ? (
            <Volume2 className="h-3 w-3 text-emerald-400" />
          ) : (
            <VolumeX className="h-3 w-3 text-amber-400" />
          )}
          audio: {audioState}
        </span>
      </div>

      <div className="flex items-center gap-2">
        {audioState !== 'running' && (
          <button
            onClick={handleUnlock}
            className="rounded-md bg-amber-500/20 px-3 py-1 text-xs font-medium text-amber-300 hover:bg-amber-500/30"
          >
            Unlock Audio
          </button>
        )}
        {dirty && (
          <button
            onClick={saveCurrent}
            className="inline-flex items-center gap-1 rounded-md bg-emerald-500/25 px-3 py-1 text-xs font-medium text-emerald-200 hover:bg-emerald-500/35"
          >
            <Save className="h-3 w-3" />
            Save (⌘S)
          </button>
        )}
        <button
          onClick={evaluateCurrent}
          className="inline-flex items-center gap-1 rounded-md bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
        >
          <Play className="h-3 w-3" />
          Play (⌘↵)
        </button>
        {status === 'playing' && (
          <button
            onClick={handleStop}
            className="inline-flex items-center gap-1 rounded-md bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
          >
            <Square className="h-3 w-3" />
            Stop
          </button>
        )}
      </div>
    </header>
  );
}
