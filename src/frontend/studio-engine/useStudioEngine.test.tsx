import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { samplesRevisionAtom } from '../@common/atoms';
import { createStudioQueryClient, queryKeys } from '../@common/queries';
import type { TrackEditorHandle } from '../@common/types';
import { useStudioEngine } from './useStudioEngine';

vi.mock('./strudel', () => ({
  bootStrudel: vi.fn().mockResolvedValue({
    audioState: 'running',
    localSamples: ['kick'],
  }),
  clearActivePattern: vi.fn(),
  ensureAudio: vi.fn().mockResolvedValue('running'),
  getAudioState: vi.fn().mockReturnValue('running'),
  pausePlayback: vi.fn().mockReturnValue('running'),
  playPatch: vi.fn().mockResolvedValue({
    audioState: 'running',
    localSamples: ['kick'],
  }),
  refreshLocalSamples: vi.fn().mockResolvedValue(['kick', 'snare']),
  resumePlayback: vi.fn().mockResolvedValue('running'),
  setActiveAudioFile: vi.fn(),
  stopPlayback: vi.fn().mockReturnValue('running'),
  validatePatch: vi.fn().mockResolvedValue(undefined),
}));

class MockEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: MockEventSource[] = [];

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSED = 2;

  readonly url: string;
  readyState = MockEventSource.CONNECTING;
  closed = false;
  private listeners = new Map<string, Set<(ev: Event) => void>>();

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (ev: Event) => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  close() {
    this.closed = true;
    this.readyState = MockEventSource.CLOSED;
  }

  emit(type: string, data?: string) {
    if (type === 'open' || type === 'connected') {
      this.readyState = MockEventSource.OPEN;
    }
    const event =
      data !== undefined ? new MessageEvent(type, { data }) : new Event(type);
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }

  emitClosedError() {
    this.readyState = MockEventSource.CLOSED;
    this.emit('error');
  }
}

describe('useStudioEngine server connection lifecycle', () => {
  const originalEventSource = globalThis.EventSource;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.useFakeTimers();
    MockEventSource.instances = [];
    globalThis.EventSource = MockEventSource as unknown as typeof EventSource;
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('{}'));
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.EventSource = originalEventSource;
    globalThis.fetch = originalFetch;
    vi.clearAllMocks();
  });

  function mountEngine() {
    const store = createStore();
    const queryClient = createStudioQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const editorRef = { current: null as TrackEditorHandle | null };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <Provider store={store}>{children}</Provider>
      </QueryClientProvider>
    );
    const hook = renderHook(() => useStudioEngine(editorRef), { wrapper });
    return { ...hook, store, queryClient, invalidateSpy };
  }

  it('tracks connecting -> connected -> disconnected -> connected and resyncs on reconnect', async () => {
    const { result, store, invalidateSpy } = mountEngine();
    expect(result.current.serverConnection).toBe('connecting');

    await act(async () => {
      await Promise.resolve();
    });

    expect(MockEventSource.instances).toHaveLength(1);
    const first = MockEventSource.instances[0];
    expect(first.url).toBe('/events');

    await act(async () => {
      first.emit('connected', '{}');
      await Promise.resolve();
    });
    expect(result.current.serverConnection).toBe('connected');
    expect(store.get(samplesRevisionAtom)).toBe(0);
    expect(invalidateSpy).not.toHaveBeenCalled();

    // Server goes down and EventSource transitions to CLOSED (e.g. proxy 500)
    await act(async () => {
      first.emitClosedError();
    });
    expect(result.current.serverConnection).toBe('disconnected');
    expect(first.closed).toBe(true);

    // Automatic reconnect opens a fresh EventSource after the retry delay
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(MockEventSource.instances).toHaveLength(2);
    const second = MockEventSource.instances[1];

    await act(async () => {
      second.emit('connected', '{}');
      await Promise.resolve();
    });
    expect(result.current.serverConnection).toBe('connected');
    expect(store.get(samplesRevisionAtom)).toBe(1);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.gitAll });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: queryKeys.projectTreeAll,
    });
  });

  it('transitions to reconnecting on manual retry and connects immediately when server responds', async () => {
    const { result } = mountEngine();

    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      MockEventSource.instances[0].emitClosedError();
    });
    expect(result.current.serverConnection).toBe('disconnected');

    await act(async () => {
      result.current.handleReconnectServer();
    });
    expect(result.current.serverConnection).toBe('reconnecting');
    expect(MockEventSource.instances).toHaveLength(2);

    await act(async () => {
      MockEventSource.instances[1].emit('connected', '{}');
      await Promise.resolve();
    });
    expect(result.current.serverConnection).toBe('connected');
  });

  it('stops auto-reconnecting when superseded by another tab and allows explicit takeover', async () => {
    const { result, store, invalidateSpy } = mountEngine();

    await act(async () => {
      await Promise.resolve();
    });

    const first = MockEventSource.instances[0];
    await act(async () => {
      first.emit('connected', '{}');
      await Promise.resolve();
    });
    expect(result.current.serverConnection).toBe('connected');

    // Server sends `replaced` and closes the stream (which may also trigger `error`)
    await act(async () => {
      first.emit('replaced', '{}');
      first.emitClosedError();
    });
    expect(result.current.serverConnection).toBe('replaced');
    expect(first.closed).toBe(true);

    // Must NOT auto-reconnect and fight the other tab
    await act(async () => {
      vi.advanceTimersByTime(10000);
    });
    expect(MockEventSource.instances).toHaveLength(1);
    expect(result.current.serverConnection).toBe('replaced');

    // Explicit takeover reconnects and resyncs samples/git
    await act(async () => {
      result.current.handleReconnectServer();
    });
    expect(result.current.serverConnection).toBe('reconnecting');
    expect(MockEventSource.instances).toHaveLength(2);

    await act(async () => {
      MockEventSource.instances[1].emit('connected', '{}');
      await Promise.resolve();
    });
    expect(result.current.serverConnection).toBe('connected');
    expect(store.get(samplesRevisionAtom)).toBe(1);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.gitAll });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: queryKeys.projectTreeAll,
    });
  });
});
