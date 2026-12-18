/**
 * Main AI Music Studio monitor UI.
 * Connects to the Hono server over SSE (`/events`), evaluates incoming
 * `.strudel` patches via `@strudel/web`, renders live CodeMirror diffs,
 * and shows transport, Web Audio, and local sample status.
 */
import { useEffect, useRef, useState } from 'react';
import { Play, Square, Volume2, VolumeX, Disc3, AlertCircle } from 'lucide-react';
import { TrackEditor, type TrackEditorHandle } from './components/TrackEditor';
import {
  bootStrudel,
  ensureAudio,
  getAudioState,
  playPatch,
  stopPlayback,
} from './lib/strudel';
import type {
  EngineAck,
  FileResponse,
  PlayCommand,
  SaveRequest,
  StopCommand,
} from '../shared/protocol';

async function sendAck(payload: EngineAck) {
  await fetch('/ack', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/** Root studio monitor component. */
export function App() {
  const [status, setStatus] = useState<'initializing' | 'ready' | 'playing' | 'stopped' | 'error'>('initializing');
  const [audioState, setAudioState] = useState('uninitialized');
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [localSamples, setLocalSamples] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const editorRef = useRef<TrackEditorHandle | null>(null);
  const savedCodeRef = useRef('');
  const activeFileRef = useRef<string | null>(null);
  const revRef = useRef(0);

  useEffect(() => {
    let events: EventSource | null = null;
    let cancelled = false;

    async function start() {
      const boot = await bootStrudel();
      if (cancelled) return;

      setAudioState(boot.audioState);
      setLocalSamples(boot.localSamples);
      setStatus('ready');

      const initialFile = new URLSearchParams(window.location.search).get('file');
      if (initialFile) {
        try {
          const res = await fetch(`/file?path=${encodeURIComponent(initialFile)}`);
          if (res.ok) {
            const data = (await res.json()) as FileResponse;
            activeFileRef.current = data.file;
            setActiveFile(data.file);
            savedCodeRef.current = data.code;
            editorRef.current?.setValue(data.code, { clearHistory: true });
            setDirty(false);
          }
        } catch {}
      }

      await sendAck({
        id: 'hello',
        ok: true,
        audioState: boot.audioState,
        playing: false,
        localSamples: boot.localSamples,
      });

      events = new EventSource('/events');

      events.addEventListener('play', async (ev) => {
        const { id, code, file } = JSON.parse(ev.data) as PlayCommand;
        setError(null);
        try {
          const result = await playPatch(code);
          const nextFile = file || '(inline)';
          const fileChanged = activeFileRef.current !== nextFile;
          activeFileRef.current = nextFile;

          revRef.current += 1;
          savedCodeRef.current = code;
          editorRef.current?.setValue(code, { clearHistory: fileChanged });
          setDirty(false);

          setRevision(revRef.current);
          setUpdatedAt(new Date().toLocaleTimeString());
          setActiveFile(nextFile);
          if (file) {
            window.history.replaceState(null, '', `/?file=${encodeURIComponent(file)}`);
          }
          setAudioState(result.audioState);
          setLocalSamples(result.localSamples);
          setStatus('playing');

          await sendAck({
            id,
            ok: true,
            audioState: result.audioState,
            playing: true,
            activeFile: file || null,
            revision: revRef.current,
            localSamples: result.localSamples,
          });
        } catch (err) {
          const message = err instanceof Error ? err.stack || err.message : String(err);
          setError(message);
          setStatus('error');
          await sendAck({
            id,
            ok: false,
            audioState: getAudioState(),
            playing: false,
            error: message,
          });
        }
      });

      events.addEventListener('stop', async (ev) => {
        const { id } = JSON.parse(ev.data) as StopCommand;
        try {
          const state = stopPlayback();
          setAudioState(state);
          setStatus('stopped');
          await sendAck({ id, ok: true, audioState: state, playing: false });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          setError(message);
          await sendAck({ id, ok: false, audioState: getAudioState(), playing: false, error: message });
        }
      });
    }

    start().catch((err) => {
      setStatus('error');
      setError(err instanceof Error ? err.stack || err.message : String(err));
    });

    return () => {
      cancelled = true;
      events?.close();
    };
  }, []);

  async function handleUnlock() {
    const state = await ensureAudio();
    setAudioState(state);
    await sendAck({ id: 'hello', ok: true, audioState: state, playing: status === 'playing' });
  }

  async function handleEvaluate(code: string) {
    setError(null);
    try {
      const result = await playPatch(code);
      revRef.current += 1;
      savedCodeRef.current = code;
      setDirty(false);
      setRevision(revRef.current);
      setUpdatedAt(new Date().toLocaleTimeString());
      setAudioState(result.audioState);
      setLocalSamples(result.localSamples);
      setStatus('playing');

      if (activeFile && activeFile !== '(inline)') {
        const body: SaveRequest = { file: activeFile, code };
        await fetch('/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      }

      await sendAck({
        id: 'ui-play',
        ok: true,
        audioState: result.audioState,
        playing: true,
        activeFile,
        revision: revRef.current,
        localSamples: result.localSamples,
      });
    } catch (err) {
      const message = err instanceof Error ? err.stack || err.message : String(err);
      setError(message);
      setStatus('error');
    }
  }

  async function handleStop() {
    const state = stopPlayback();
    setAudioState(state);
    setStatus('stopped');
    await sendAck({ id: 'ui-stop', ok: true, audioState: state, playing: false });
  }

  const handleEvaluateRef = useRef(handleEvaluate);
  handleEvaluateRef.current = handleEvaluate;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleEvaluateRef.current(editorRef.current?.getValue() ?? '');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-zinc-950 text-zinc-100">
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
          <button
            onClick={() => handleEvaluate(editorRef.current?.getValue() ?? '')}
            className={`inline-flex items-center gap-1 rounded-md px-3 py-1 text-xs font-medium ${
              dirty
                ? 'bg-emerald-500/25 text-emerald-200 hover:bg-emerald-500/35'
                : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
            }`}
          >
            <Play className="h-3 w-3" />
            {dirty ? 'Save & Play (⌘S)' : 'Play (⌘S)'}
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

      <main className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
          <div className="flex items-center gap-3">
            <span>
              Track: <strong className="font-mono text-zinc-200">{activeFile ?? 'none'}</strong>
            </span>
            {revision > 0 && (
              <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-zinc-300">
                rev #{revision} · {updatedAt}
              </span>
            )}
          </div>
          <div>
            Local samples:{' '}
            <span className="font-mono text-sky-400">
              {localSamples.length > 0 ? localSamples.join(', ') : 'none'}
            </span>
          </div>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-950/40 p-3 text-xs text-red-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <pre className="whitespace-pre-wrap font-mono">{error}</pre>
          </div>
        )}

        <div className="flex-1">
          <TrackEditor
            ref={editorRef}
            placeholderText="// Waiting for a .strudel track..."
            onChange={(val) => setDirty(val !== savedCodeRef.current)}
            onEvaluate={handleEvaluate}
          />
        </div>
      </main>
    </div>
  );
}
