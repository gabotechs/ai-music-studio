/**
 * Studio engine lifecycle hook.
 * Boots `@strudel/web`, loads any initial `?file=` query parameter, subscribes
 * to server-sent events (`/events`), and exposes transport & evaluation actions.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useSetAtom } from 'jotai';
import {
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  EngineAck,
  FileResponse,
  PlayCommand,
  SaveRequest,
  StopCommand,
} from '../../@common/protocol';
import { samplesRevisionAtom } from '../@common/atoms';
import {
  invalidateGitQueries,
  invalidateSampleQueries,
} from '../@common/queries';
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

const RECONNECT_DELAY_MS = 2000;

/** Sends an engine acknowledgement to `POST /ack`, ignoring transient network failures. */
async function sendAck(payload: EngineAck): Promise<void> {
  try {
    await fetch('/ack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // Ignore transient network errors when the studio server is unreachable.
  }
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

export type ServerConnectionState =
  'connecting' | 'connected' | 'disconnected' | 'reconnecting' | 'replaced';

export interface StudioEngineState {
  status: StudioEngineStatus;
  serverConnection: ServerConnectionState;
  audioState: string;
  activeFile: string | null;
  localSamples: string[];
  dirty: boolean;
  handleReconnectServer: () => void;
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
  const [serverConnection, setServerConnection] =
    useState<ServerConnectionState>('connecting');
  const [audioState, setAudioState] = useState('uninitialized');
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [localSamples, setLocalSamples] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const queryClient = useQueryClient();
  const setSamplesRevision = useSetAtom(samplesRevisionAtom);

  const savedCodeRef = useRef('');
  const activeFileRef = useRef<string | null>(null);
  const statusRef = useRef<StudioEngineStatus>('initializing');
  statusRef.current = status;
  const localSamplesRef = useRef<string[]>([]);
  localSamplesRef.current = localSamples;
  const connectEventsRef = useRef<((isManualRetry: boolean) => void) | null>(
    null,
  );

  useEffect(() => {
    setActiveAudioFile(activeFile);
  }, [activeFile]);

  useEffect(() => {
    let events: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let needsResync = false;
    let cancelled = false;

    const initialFile = new URLSearchParams(window.location.search).get('file');

    async function loadInitialFileIfNeeded() {
      if (!initialFile || activeFileRef.current) return;
      const data = await fetchTrackFile(initialFile);
      if (data && !cancelled && !activeFileRef.current) {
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

    function clearReconnectTimer() {
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    }

    function connectEvents(isManualRetry = false) {
      if (cancelled) return;
      clearReconnectTimer();
      events?.close();
      if (isManualRetry) {
        setServerConnection('reconnecting');
      }

      const source = new EventSource('/events');
      events = source;
      let didMarkConnected = false;
      let superseded = false;

      const handleConnected = () => {
        if (cancelled || events !== source || didMarkConnected || superseded) {
          return;
        }
        didMarkConnected = true;
        clearReconnectTimer();
        setServerConnection('connected');

        const shouldResync = needsResync;
        needsResync = false;

        void (async () => {
          if (shouldResync || (initialFile && !activeFileRef.current)) {
            await loadInitialFileIfNeeded();
          }
          let samples = localSamplesRef.current;
          if (shouldResync) {
            samples = await refreshLocalSamples();
            if (!cancelled) {
              setLocalSamples(samples);
              setSamplesRevision((n) => n + 1);
              void invalidateSampleQueries(queryClient);
            }
          }
          if (cancelled) return;
          await sendAck({
            id: 'hello',
            ok: true,
            audioState: getAudioState(),
            playing: statusRef.current === 'playing',
            activeFile: activeFileRef.current,
            localSamples: samples,
          });
        })();
      };

      source.addEventListener('open', handleConnected);
      source.addEventListener('connected', handleConnected);

      source.addEventListener('replaced', () => {
        if (cancelled || events !== source) return;
        superseded = true;
        didMarkConnected = false;
        needsResync = true;
        clearReconnectTimer();
        source.close();
        if (statusRef.current === 'playing') {
          const state = stopPlayback();
          setAudioState(state);
          setStatus('stopped');
        }
        setServerConnection('replaced');
      });

      source.addEventListener('error', () => {
        if (cancelled || events !== source || superseded) return;
        didMarkConnected = false;
        needsResync = true;
        setServerConnection('disconnected');

        // When a proxy or server returns a non-200 HTTP response (e.g. 500/502),
        // EventSource transitions to CLOSED and stops retrying on its own.
        if (source.readyState === EventSource.CLOSED) {
          source.close();
          clearReconnectTimer();
          reconnectTimer = setTimeout(() => {
            connectEvents(false);
          }, RECONNECT_DELAY_MS);
        }
      });

      source.addEventListener('play', async (ev) => {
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

      source.addEventListener('stop', async (ev) => {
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

      source.addEventListener('samples-changed', async () => {
        try {
          const samples = await refreshLocalSamples();
          setLocalSamples(samples);
          setSamplesRevision((n) => n + 1);
          void invalidateSampleQueries(queryClient);
        } catch {
          // Ignore transient refresh errors
        }
      });

      source.addEventListener('git-changed', () => {
        void invalidateGitQueries(queryClient);
      });
    }

    connectEventsRef.current = connectEvents;

    async function start() {
      const boot = await bootStrudel();
      if (cancelled) return;

      setAudioState(boot.audioState);
      setLocalSamples(boot.localSamples);
      setStatus('ready');

      await loadInitialFileIfNeeded();
      if (cancelled) return;

      connectEvents(false);
    }

    start().catch(() => {
      setStatus('error');
    });

    return () => {
      cancelled = true;
      connectEventsRef.current = null;
      clearReconnectTimer();
      events?.close();
    };
  }, [editorRef, queryClient, setSamplesRevision]);

  const handleReconnectServer = useCallback(() => {
    connectEventsRef.current?.(true);
  }, []);

  const handleUnlock = useCallback(async () => {
    const state = await ensureAudio();
    setAudioState(state);
    await sendAck({
      id: 'hello',
      ok: true,
      audioState: state,
      playing: statusRef.current === 'playing',
    });
  }, []);

  const handleEvaluate = useCallback(
    async (code: string) => {
      editorRef.current?.setError(null);
      try {
        const result = await playPatch(code);
        savedCodeRef.current = code;
        setDirty(false);
        setAudioState(result.audioState);
        setLocalSamples(result.localSamples);
        setStatus('playing');

        const currentFile = activeFileRef.current;
        if (currentFile && currentFile !== '(inline)') {
          await saveTrackFile({ file: currentFile, code });
          void invalidateGitQueries(queryClient);
        }

        await sendAck({
          id: 'ui-play',
          ok: true,
          audioState: result.audioState,
          playing: true,
          activeFile: currentFile,
          localSamples: result.localSamples,
        });
      } catch (err) {
        setStatus('error');
        editorRef.current?.setError(err);
      }
    },
    [editorRef, queryClient],
  );

  const handleSave = useCallback(
    async (code: string) => {
      if (statusRef.current === 'playing') {
        await handleEvaluate(code);
        return;
      }

      const currentFile = activeFileRef.current;
      if (currentFile && currentFile !== '(inline)') {
        await saveTrackFile({ file: currentFile, code });
        void invalidateGitQueries(queryClient);
      }
      savedCodeRef.current = code;
      setDirty(false);

      try {
        await validatePatch(code);
        editorRef.current?.setError(null);
        if (statusRef.current === 'error') {
          setStatus('stopped');
        }
      } catch (err) {
        editorRef.current?.setError(err);
      }
    },
    [editorRef, handleEvaluate, queryClient],
  );

  const handlePause = useCallback(async () => {
    const state = pausePlayback();
    setAudioState(state);
    setStatus('stopped');
    await sendAck({
      id: 'ui-pause',
      ok: true,
      audioState: state,
      playing: false,
    });
  }, []);

  const handleResume = useCallback(async () => {
    const state = await resumePlayback();
    setAudioState(state);
    setStatus('playing');
    await sendAck({
      id: 'ui-resume',
      ok: true,
      audioState: state,
      playing: true,
      activeFile: activeFileRef.current,
    });
  }, []);

  const handleStop = useCallback(async () => {
    const state = stopPlayback();
    setAudioState(state);
    setStatus('stopped');
    await sendAck({
      id: 'ui-stop',
      ok: true,
      audioState: state,
      playing: false,
    });
  }, []);

  const handleOpenFile = useCallback(
    async (filePath: string) => {
      if (filePath === activeFileRef.current) return;

      const wasPlaying = statusRef.current === 'playing';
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
    },
    [editorRef],
  );

  const handleRelocateActiveFile = useCallback(async (nextFilePath: string) => {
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
      playing: statusRef.current === 'playing',
      activeFile: nextFilePath,
      localSamples: samples,
    });
  }, []);

  const handleCloseFile = useCallback(async () => {
    if (statusRef.current === 'playing') {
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
  }, [editorRef]);

  const handleRefreshSamples = useCallback(async () => {
    const samples = await refreshLocalSamples();
    setLocalSamples(samples);
    void invalidateSampleQueries(queryClient);
    await sendAck({
      id: 'ui-samples',
      ok: true,
      audioState: getAudioState(),
      playing: statusRef.current === 'playing',
      localSamples: samples,
    });
    return samples;
  }, [queryClient]);

  const handleApplyTrackCode = useCallback(
    async (code: string) => {
      savedCodeRef.current = code;
      editorRef.current?.setValue(code);
      editorRef.current?.setError(null);
      setDirty(false);

      if (statusRef.current === 'playing') {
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
        if (statusRef.current === 'error') {
          setStatus('stopped');
        }
      } catch (err) {
        editorRef.current?.setError(err);
      }
    },
    [editorRef],
  );

  const markTrackSaved = useCallback((code: string) => {
    savedCodeRef.current = code;
    setDirty(false);
  }, []);

  const handleEditorChange = useCallback((value: string) => {
    setDirty(value !== savedCodeRef.current);
  }, []);

  return useMemo(
    () => ({
      status,
      serverConnection,
      audioState,
      activeFile,
      localSamples,
      dirty,
      handleReconnectServer,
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
    }),
    [
      status,
      serverConnection,
      audioState,
      activeFile,
      localSamples,
      dirty,
      handleReconnectServer,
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
    ],
  );
}
