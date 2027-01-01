/**
 * Studio engine lifecycle hook.
 * Boots `@strudel/web`, loads any initial `?file=` query parameter, subscribes
 * to server-sent events (`/events`), and exposes transport & evaluation actions.
 */
import { useSetAtom } from 'jotai';
import { type RefObject, useEffect, useRef, useState } from 'react';
import type {
  EngineAck,
  FileResponse,
  PlayCommand,
  SaveRequest,
  StopCommand,
} from '../../@common/protocol';
import { gitRevisionAtom, samplesRevisionAtom } from '../@common/atoms';
import type { TrackEditorHandle } from '../@common/types';
import {
  bootStrudel,
  clearActivePattern,
  ensureAudio,
  getAudioState,
  pausePlayback,
  playPatch,
  refreshLocalSamples,
  resumePlayback,
  setActiveAudioFile,
  stopPlayback,
  validatePatch,
} from './strudel';

/** Sends an engine acknowledgement to `POST /ack`. */
async function sendAck(payload: EngineAck): Promise<void> {
  await fetch('/ack', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/** Fetches a `.strudel` file from `GET /file?path=...`, or returns `null` if unavailable. */
async function fetchTrackFile(path: string): Promise<FileResponse | null> {
  try {
    const res = await fetch(`/file?path=${encodeURIComponent(path)}`);
    if (!res.ok) return null;
    return (await res.json()) as FileResponse;
  } catch {
    return null;
  }
}

/** Saves updated `.strudel` source code to disk via `POST /save`. */
async function saveTrackFile(body: SaveRequest): Promise<void> {
  await fetch('/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export type StudioEngineStatus =
  'initializing' | 'ready' | 'playing' | 'stopped' | 'error';

export interface StudioEngineState {
  status: StudioEngineStatus;
  audioState: string;
  activeFile: string | null;
  localSamples: string[];
  dirty: boolean;
  handleUnlock: () => Promise<void>;
  handleSave: (code: string) => Promise<void>;
  handleEvaluate: (code: string) => Promise<void>;
  handlePause: () => Promise<void>;
  handleResume: () => Promise<void>;
  handleStop: () => Promise<void>;
  handleOpenFile: (filePath: string) => Promise<void>;
  handleRelocateActiveFile: (filePath: string) => Promise<void>;
  handleCloseFile: () => Promise<void>;
  handleRefreshSamples: () => Promise<string[]>;
  handleApplyTrackCode: (code: string) => Promise<void>;
  markTrackSaved: (code: string) => void;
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
  const [dirty, setDirty] = useState(false);
  const setSamplesRevision = useSetAtom(samplesRevisionAtom);
  const setGitRevision = useSetAtom(gitRevisionAtom);

  const savedCodeRef = useRef('');
  const activeFileRef = useRef<string | null>(null);

  useEffect(() => {
    setActiveAudioFile(activeFile);
  }, [activeFile]);

  useEffect(() => {
    let events: EventSource | null = null;
    let cancelled = false;

    async function start() {
      const boot = await bootStrudel();
      if (cancelled) return;

      setAudioState(boot.audioState);
      setLocalSamples(boot.localSamples);
      setStatus('ready');

      const initialFile = new URLSearchParams(window.location.search).get(
        'file',
      );
      if (initialFile) {
        const data = await fetchTrackFile(initialFile);
        if (data && !cancelled) {
          activeFileRef.current = data.file;
          setActiveFile(data.file);
          savedCodeRef.current = data.code;
          editorRef.current?.setValue(data.code, { clearHistory: true });
          setDirty(false);
          try {
            await validatePatch(data.code);
            editorRef.current?.setError(null);
          } catch (err) {
            editorRef.current?.setError(err);
          }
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
        editorRef.current?.setError(null);
        const nextFile = file || '(inline)';
        setActiveAudioFile(nextFile);
        try {
          const result = await playPatch(code);
          const fileChanged = activeFileRef.current !== nextFile;
          activeFileRef.current = nextFile;

          savedCodeRef.current = code;
          editorRef.current?.setValue(code, { clearHistory: fileChanged });
          setDirty(false);

          setActiveFile(nextFile);
          if (file) {
            window.history.replaceState(
              null,
              '',
              `/?file=${encodeURIComponent(file)}`,
            );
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

          const message =
            err instanceof Error ? err.stack || err.message : String(err);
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
          await sendAck({
            id,
            ok: false,
            audioState: getAudioState(),
            playing: false,
            error: message,
          });
        }
      });

      events.addEventListener('samples-changed', async () => {
        try {
          const samples = await refreshLocalSamples();
          setLocalSamples(samples);
          setSamplesRevision((n) => n + 1);
        } catch {
          // Ignore transient refresh errors
        }
      });

      events.addEventListener('git-changed', () => {
        setGitRevision((n) => n + 1);
      });
    }

    start().catch(() => {
      setStatus('error');
    });

    return () => {
      cancelled = true;
      events?.close();
    };
  }, [editorRef, setGitRevision, setSamplesRevision]);

  async function handleUnlock() {
    const state = await ensureAudio();
    setAudioState(state);
    await sendAck({
      id: 'hello',
      ok: true,
      audioState: state,
      playing: status === 'playing',
    });
  }

  async function handleSave(code: string) {
    if (status === 'playing') {
      await handleEvaluate(code);
      return;
    }

    if (activeFile && activeFile !== '(inline)') {
      await saveTrackFile({ file: activeFile, code });
      setGitRevision((n) => n + 1);
    }
    savedCodeRef.current = code;
    setDirty(false);

    try {
      await validatePatch(code);
      editorRef.current?.setError(null);
      if (status === 'error') {
        setStatus('stopped');
      }
    } catch (err) {
      editorRef.current?.setError(err);
    }
  }

  async function handleEvaluate(code: string) {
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
        setGitRevision((n) => n + 1);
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
      setStatus('error');
      editorRef.current?.setError(err);
    }
  }

  async function handlePause() {
    const state = pausePlayback();
    setAudioState(state);
    setStatus('stopped');
    await sendAck({
      id: 'ui-pause',
      ok: true,
      audioState: state,
      playing: false,
    });
  }

  async function handleResume() {
    const state = await resumePlayback();
    setAudioState(state);
    setStatus('playing');
    await sendAck({
      id: 'ui-resume',
      ok: true,
      audioState: state,
      playing: true,
      activeFile,
    });
  }

  async function handleStop() {
    const state = stopPlayback();
    setAudioState(state);
    setStatus('stopped');
    await sendAck({
      id: 'ui-stop',
      ok: true,
      audioState: state,
      playing: false,
    });
  }

  async function handleOpenFile(filePath: string) {
    if (filePath === activeFileRef.current) return;

    const wasPlaying = status === 'playing';
    if (wasPlaying) {
      const audio = stopPlayback();
      setAudioState(audio);
      setStatus('stopped');
    }

    const data = await fetchTrackFile(filePath);
    if (!data) return;
    activeFileRef.current = data.file;
    setActiveFile(data.file);
    savedCodeRef.current = data.code;
    editorRef.current?.setValue(data.code, { clearHistory: true });
    editorRef.current?.setError(null);
    setDirty(false);
    window.history.replaceState(
      null,
      '',
      `/?file=${encodeURIComponent(data.file)}`,
    );
    const samples = await refreshLocalSamples();
    setLocalSamples(samples);
    try {
      await validatePatch(data.code);
      editorRef.current?.setError(null);
    } catch (err) {
      editorRef.current?.setError(err);
    }
    await sendAck({
      id: 'ui-open',
      ok: true,
      audioState: getAudioState(),
      playing: false,
      activeFile: data.file,
      localSamples: samples,
    });
  }

  async function handleRelocateActiveFile(nextFilePath: string) {
    activeFileRef.current = nextFilePath;
    setActiveFile(nextFilePath);
    window.history.replaceState(
      null,
      '',
      `/?file=${encodeURIComponent(nextFilePath)}`,
    );
    const samples = await refreshLocalSamples();
    setLocalSamples(samples);
    await sendAck({
      id: 'ui-rename',
      ok: true,
      audioState: getAudioState(),
      playing: status === 'playing',
      activeFile: nextFilePath,
      localSamples: samples,
    });
  }

  async function handleCloseFile() {
    if (status === 'playing') {
      const audio = stopPlayback();
      setAudioState(audio);
      setStatus('stopped');
    }
    activeFileRef.current = null;
    setActiveFile(null);
    savedCodeRef.current = '';
    editorRef.current?.setValue('', { clearHistory: true });
    editorRef.current?.setError(null);
    setDirty(false);
    clearActivePattern();
    window.history.replaceState(null, '', '/');
    const samples = await refreshLocalSamples();
    setLocalSamples(samples);
    await sendAck({
      id: 'ui-close',
      ok: true,
      audioState: getAudioState(),
      playing: false,
      activeFile: null,
      localSamples: samples,
    });
  }

  async function handleRefreshSamples() {
    const samples = await refreshLocalSamples();
    setLocalSamples(samples);
    await sendAck({
      id: 'ui-samples',
      ok: true,
      audioState: getAudioState(),
      playing: status === 'playing',
      localSamples: samples,
    });
    return samples;
  }

  async function handleApplyTrackCode(code: string) {
    savedCodeRef.current = code;
    editorRef.current?.setValue(code);
    editorRef.current?.setError(null);
    setDirty(false);

    if (status === 'playing') {
      try {
        const result = await playPatch(code);
        setAudioState(result.audioState);
        setLocalSamples(result.localSamples);
        setStatus('playing');
      } catch (err) {
        setStatus('error');
        editorRef.current?.setError(err);
      }
      return;
    }

    try {
      await validatePatch(code);
      editorRef.current?.setError(null);
      if (status === 'error') {
        setStatus('stopped');
      }
    } catch (err) {
      editorRef.current?.setError(err);
    }
  }

  function markTrackSaved(code: string) {
    savedCodeRef.current = code;
    setDirty(false);
  }

  function handleEditorChange(value: string) {
    setDirty(value !== savedCodeRef.current);
  }

  return {
    status,
    audioState,
    activeFile,
    localSamples,
    dirty,
    handleUnlock,
    handleSave,
    handleEvaluate,
    handlePause,
    handleResume,
    handleStop,
    handleOpenFile,
    handleRelocateActiveFile,
    handleCloseFile,
    handleRefreshSamples,
    handleApplyTrackCode,
    markTrackSaved,
    handleEditorChange,
  };
}
