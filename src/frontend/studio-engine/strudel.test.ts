import { afterEach, describe, expect, it, vi } from 'vitest';

const {
  initStrudelMock,
  initAudioMock,
  setAudioContextMock,
  getAudioContextMock,
  samplesMock,
} = vi.hoisted(() => ({
  initStrudelMock: vi.fn(),
  initAudioMock: vi.fn(),
  setAudioContextMock: vi.fn(),
  getAudioContextMock: vi.fn(),
  samplesMock: vi.fn(),
}));

vi.mock('@strudel/web', () => ({
  evaluate: vi.fn(),
  getAudioContext: getAudioContextMock,
  hush: vi.fn(),
  initAudio: initAudioMock,
  initStrudel: initStrudelMock,
  samples: samplesMock,
  setAudioContext: setAudioContextMock,
  webaudioOutput: vi.fn(),
}));

describe('bootStrudel concurrency', () => {
  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('creates only one AudioContext and Strudel REPL under concurrent StrictMode boots', async () => {
    let createdContexts = 0;
    let activeCtx: { state: string; resume: ReturnType<typeof vi.fn> } | null =
      null;

    class FakeAudioContext {
      state = 'running';
      resume = vi.fn(async () => {});
      constructor() {
        createdContexts++;
        activeCtx = this;
      }
    }

    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ _base: '/samples/' }),
      })),
    );

    getAudioContextMock.mockImplementation(() => activeCtx);
    initAudioMock.mockImplementation(
      () => new Promise((resolve) => setTimeout(resolve, 10)),
    );
    initStrudelMock.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ scheduler: { started: false } }), 10),
        ),
    );

    const { bootStrudel } = await import('./strudel');
    const [first, second] = await Promise.all([bootStrudel(), bootStrudel()]);

    expect(createdContexts).toBe(1);
    expect(initStrudelMock).toHaveBeenCalledTimes(1);
    expect(initAudioMock).toHaveBeenCalledTimes(1);
    expect(setAudioContextMock).toHaveBeenCalledTimes(1);
    expect(first.audioState).toBe('running');
    expect(second.audioState).toBe('running');
  });
});
