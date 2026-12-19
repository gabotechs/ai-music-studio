/**
 * Studio engine lifecycle hook.
 * Boots `@strudel/web`, loads any initial `?file=` query parameter, subscribes
 * to server-sent events (`/events`), and exposes transport & evaluation actions.
 */
import { type RefObject, useEffect, useRef, useState } from 'react';
import type { TrackEditorHandle } from '../components/TrackEditor';
import { fetchTrackFile, saveTrackFile, sendAck } from '../lib/api';
import {
  bootStrudel,
  ensureAudio,
  getAudioState,
  playPatch,
  stopPlayback,
} from '../lib/strudel';
import type { PlayCommand, StopCommand } from '../../shared/protocol';

export type StudioEngineStatus = 'initializing' | 'ready' | 'playing' | 'stopped' | 'error';

export interface StudioEngineState {
  status: StudioEngineStatus;
  audioState: string;
  activeFile: string | null;
  localSamples: string[];
  error: string | null;
  dirty: boolean;
  handleUnlock: () => Promise<void>;
  handleEvaluate: (code: string) => Promise<void>;
  handleStop: () => Promise<void>;
  handleEditorChange: (value: string) => void;
}

/** Manages Strudel playback state, SSE commands, and editor synchronization. */
export function useStudioEngine(
  editorRef: RefObject<TrackEditorHandle | null>,
): StudioEngineState {
  const [status, setStatus] = useState<StudioEngineStatus>('initializing');
  const [audioState, setAudioState] = useState('uninitialized');
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [localSamples, setLocalSamples] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const savedCodeRef = useRef('');
  const activeFileRef = useRef<string | null>(null);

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
        const data = await fetchTrackFile(initialFile);
        if (data && !cancelled) {
          activeFileRef.current = data.file;
          setActiveFile(data.file);
          savedCodeRef.current = data.code;
          editorRef.current?.setValue(data.code, { clearHistory: true });
          setDirty(false);
        }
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
        editorRef.current?.setError(null);
        try {
          const result = await playPatch(code);
          const nextFile = file || '(inline)';
          const fileChanged = activeFileRef.current !== nextFile;
          activeFileRef.current = nextFile;

          savedCodeRef.current = code;
          editorRef.current?.setValue(code, { clearHistory: fileChanged });
          setDirty(false);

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
            localSamples: result.localSamples,
          });
        } catch (err) {
          const nextFile = file || '(inline)';
          const fileChanged = activeFileRef.current !== nextFile;
          activeFileRef.current = nextFile;
          savedCodeRef.current = code;
          editorRef.current?.setValue(code, { clearHistory: fileChanged });
          editorRef.current?.setError(err);
          setDirty(false);
          setActiveFile(nextFile);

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
  }, [editorRef]);

  async function handleUnlock() {
    const state = await ensureAudio();
    setAudioState(state);
    await sendAck({ id: 'hello', ok: true, audioState: state, playing: status === 'playing' });
  }

  async function handleEvaluate(code: string) {
    setError(null);
    editorRef.current?.setError(null);
    try {
      const result = await playPatch(code);
      savedCodeRef.current = code;
      setDirty(false);
      setAudioState(result.audioState);
      setLocalSamples(result.localSamples);
      setStatus('playing');

      if (activeFile && activeFile !== '(inline)') {
        await saveTrackFile({ file: activeFile, code });
      }

      await sendAck({
        id: 'ui-play',
        ok: true,
        audioState: result.audioState,
        playing: true,
        activeFile,
        localSamples: result.localSamples,
      });
    } catch (err) {
      const message = err instanceof Error ? err.stack || err.message : String(err);
      setError(message);
      setStatus('error');
      editorRef.current?.setError(err);
    }
  }

  async function handleStop() {
    const state = stopPlayback();
    setAudioState(state);
    setStatus('stopped');
    await sendAck({ id: 'ui-stop', ok: true, audioState: state, playing: false });
  }

  function handleEditorChange(value: string) {
    setDirty(value !== savedCodeRef.current);
  }

  return {
    status,
    audioState,
    activeFile,
    localSamples,
    error,
    dirty,
    handleUnlock,
    handleEvaluate,
    handleStop,
    handleEditorChange,
  };
}
