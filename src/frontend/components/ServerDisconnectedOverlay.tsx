/**
 * Full-workspace overlay shown whenever the local studio server SSE connection
 * is lost or superseded by another browser tab. Keeps the underlying editor
 * mounted so unsaved edits remain intact until the tab reconnects.
 */
import { AppWindow, RefreshCw, ServerOff } from 'lucide-react';
import { useRef } from 'react';
import { useStudio } from '../studio-engine/StudioContext';

/** Renders a blocking disconnected or superseded-tab dialog until this tab is connected. */
export function ServerDisconnectedOverlay() {
  const { serverConnection, handleReconnectServer } = useStudio();
  const lastReasonRef = useRef<'disconnected' | 'replaced'>('disconnected');

  if (serverConnection === 'disconnected' || serverConnection === 'replaced') {
    lastReasonRef.current = serverConnection;
  }

  if (serverConnection === 'connecting' || serverConnection === 'connected') {
    return null;
  }

  const isReconnecting = serverConnection === 'reconnecting';
  const isReplaced =
    serverConnection === 'replaced' ||
    (isReconnecting && lastReasonRef.current === 'replaced');

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="server-disconnected-title"
      aria-describedby="server-disconnected-description"
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/80 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl">
        <div className="flex items-start gap-3.5">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ring-1 ${
              isReplaced
                ? 'bg-amber-500/15 text-amber-400 ring-amber-500/30'
                : 'bg-rose-500/15 text-rose-400 ring-rose-500/30'
            }`}
          >
            {isReplaced ? (
              <AppWindow className="h-5 w-5" />
            ) : (
              <ServerOff className="h-5 w-5" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h2
              id="server-disconnected-title"
              className="text-sm font-semibold text-zinc-100"
            >
              {isReplaced
                ? 'Opened in another tab'
                : 'Studio server disconnected'}
            </h2>
            <p
              id="server-disconnected-description"
              className="mt-1 text-xs leading-relaxed text-zinc-400"
            >
              {isReplaced
                ? 'Another AI Music Studio tab is currently connected to the local server. Only one tab can control audio playback at a time.'
                : 'No local studio server is responding. Projects, samples, saving, and live playback sync require a running backend server.'}
            </p>
          </div>
        </div>

        {!isReplaced && (
          <div className="mt-4 rounded-lg border border-zinc-800 bg-zinc-950/80 px-3 py-2.5 text-xs text-zinc-400">
            <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              Start the server
            </p>
            <p className="mt-1.5 font-mono text-xs text-zinc-200">
              ai-music-studio play
            </p>
            <p className="mt-1 text-[11px] text-zinc-500">
              Or run{' '}
              <code className="rounded bg-zinc-800/80 px-1 py-0.5 font-mono text-zinc-300">
                npm run dev
              </code>{' '}
              when developing locally.
            </p>
          </div>
        )}

        <div className="mt-5 flex items-center justify-between gap-3">
          {isReplaced ? (
            <span className="text-xs text-zinc-500">
              {isReconnecting
                ? 'Connecting this tab…'
                : 'This tab is paused to avoid duplicate audio.'}
            </span>
          ) : (
            <span className="inline-flex items-center gap-2 text-xs text-zinc-400">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400/75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-rose-500" />
              </span>
              {isReconnecting
                ? 'Reconnecting to server…'
                : 'Waiting for server…'}
            </span>
          )}

          <button
            type="button"
            disabled={isReconnecting}
            onClick={handleReconnectServer}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-zinc-800 px-3 text-xs font-medium text-zinc-100 ring-1 ring-zinc-700 transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3 w-3 ${isReconnecting ? 'animate-spin' : ''}`}
            />
            {isReconnecting
              ? 'Reconnecting…'
              : isReplaced
                ? 'Take over here'
                : 'Retry now'}
          </button>
        </div>
      </div>
    </div>
  );
}
