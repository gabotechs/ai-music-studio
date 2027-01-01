/**
 * Dev-only browser performance & Web Audio telemetry collector.
 *
 * Injected exclusively by Vite's `serve` middleware (`scripts/devPerfPlugin.ts`)
 * before application modules load, so zero instrumentation lives in `src/` or
 * production bundles.
 *
 * Exposes `window.__STUDIO_PERF__` (`getSnapshot()`, `reset()`) and publishes
 * rolling JSON snapshots to `POST /__dev/perf`.
 */
(() => {
  if (typeof window === 'undefined' || window.__STUDIO_PERF__) return;

  const MAX_FRAME_DELTAS = 120;
  const MAX_LOAF_ENTRIES = 20;
  const MAX_ERRORS = 10;
  const MAX_WARNINGS = 20;
  const DROPPED_FRAME_MS = 25;
  const LONG_FRAME_MS = 50;
  const RAF_STALL_MS = 250;
  const RECENT_CLIP_MS = 2000;
  const CLIP_THRESHOLD = 0.999;
  const AUDIO_SAMPLE_INTERVAL_MS = 50;
  const PUBLISH_INTERVAL_MS = 1000;

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function linearToDbfs(linear) {
    if (!Number.isFinite(linear) || linear <= 1e-5) return -100;
    return round2(20 * Math.log10(linear));
  }

  function percentile(sorted, p) {
    if (sorted.length === 0) return 0;
    const idx = Math.min(
      sorted.length - 1,
      Math.max(0, Math.ceil(sorted.length * p) - 1),
    );
    return sorted[idx];
  }

  const state = {
    startedAtMs: performance.now(),
    frameDeltas: [],
    frameCount: 0,
    droppedFrames: 0,
    longFrames: 0,
    maxFrameMs: 0,
    lastFrameAtMs: 0,
    loafCount: 0,
    maxLoafDurationMs: 0,
    recentLoafs: [],
    errors: [],
    warnings: [],
    warningCount: 0,
    lateStartCount: 0,
    worstLateStartMs: 0,
    renderLoadAvg: null,
    renderLoadPeak: null,
    underrunRatio: null,
    peakLinear: 0,
    maxPeakLinear: 0,
    rmsLinear: 0,
    clipCount: 0,
    lastClipAtMs: 0,
    destinationTapCount: 0,
    offlineContextCount: 0,
  };

  function reset() {
    state.startedAtMs = performance.now();
    state.frameDeltas = [];
    state.frameCount = 0;
    state.droppedFrames = 0;
    state.longFrames = 0;
    state.maxFrameMs = 0;
    state.lastFrameAtMs = 0;
    state.loafCount = 0;
    state.maxLoafDurationMs = 0;
    state.recentLoafs = [];
    state.errors = [];
    state.warnings = [];
    state.warningCount = 0;
    state.lateStartCount = 0;
    state.worstLateStartMs = 0;
    state.renderLoadAvg = null;
    state.renderLoadPeak = null;
    state.underrunRatio = null;
    state.peakLinear = 0;
    state.maxPeakLinear = 0;
    state.rmsLinear = 0;
    state.clipCount = 0;
    state.lastClipAtMs = 0;
    state.offlineContextCount = 0;
  }

  // --- 1. Wrap AudioContext & AudioNode.prototype.connect (read-only tap) ---

  const trackedContexts = new Set();
  const contextAnalysers = new WeakMap();
  const contextBuffers = new WeakMap();
  const contextStats = new WeakMap();
  const tappedSources = new WeakSet();

  function isRealtimeAudioContext(ctx) {
    if (!ctx) return false;
    if (
      typeof OfflineAudioContext !== 'undefined' &&
      ctx instanceof OfflineAudioContext
    ) {
      return false;
    }
    return true;
  }

  function attachContext(ctx) {
    if (!isRealtimeAudioContext(ctx) || trackedContexts.has(ctx)) return;
    trackedContexts.add(ctx);
    contextStats.set(ctx, { peakLinear: 0, rmsLinear: 0, clipCount: 0 });

    try {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      contextAnalysers.set(ctx, analyser);
      contextBuffers.set(ctx, new Float32Array(analyser.fftSize));
    } catch {
      // Ignore if context is already closed or restricted.
    }

    if (ctx.renderCapacity && typeof ctx.renderCapacity.start === 'function') {
      try {
        ctx.renderCapacity.addEventListener('update', (ev) => {
          if (typeof ev.averageLoad === 'number') {
            state.renderLoadAvg = round2(ev.averageLoad);
          }
          if (typeof ev.peakLoad === 'number') {
            state.renderLoadPeak = round2(ev.peakLoad);
          }
          if (typeof ev.underrunRatio === 'number') {
            state.underrunRatio = round2(ev.underrunRatio);
          }
        });
        ctx.renderCapacity.start({ updateInterval: 0.5 });
      } catch {
        // Ignore if browser rejects renderCapacity start.
      }
    }
  }

  const NativeAudioContext =
    window.AudioContext || window.webkitAudioContext || null;
  if (NativeAudioContext) {
    class DevPerfAudioContext extends NativeAudioContext {
      constructor(...args) {
        super(...args);
        attachContext(this);
      }
    }
    window.AudioContext = DevPerfAudioContext;
    if (window.webkitAudioContext) {
      window.webkitAudioContext = DevPerfAudioContext;
    }
  }

  const NativeOfflineAudioContext =
    window.OfflineAudioContext || window.webkitOfflineAudioContext || null;
  if (NativeOfflineAudioContext) {
    class DevPerfOfflineAudioContext extends NativeOfflineAudioContext {
      constructor(...args) {
        super(...args);
        state.offlineContextCount++;
      }
    }
    window.OfflineAudioContext = DevPerfOfflineAudioContext;
    if (window.webkitOfflineAudioContext) {
      window.webkitOfflineAudioContext = DevPerfOfflineAudioContext;
    }
  }

  if (typeof AudioNode !== 'undefined' && AudioNode.prototype.connect) {
    const nativeConnect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function devPerfConnect(...args) {
      const result = nativeConnect.apply(this, args);
      const dest = args[0];
      const ctx = this.context;
      if (ctx && dest === ctx.destination && isRealtimeAudioContext(ctx)) {
        attachContext(ctx);
        const analyser = contextAnalysers.get(ctx);
        if (analyser && this !== analyser && !tappedSources.has(this)) {
          tappedSources.add(this);
          state.destinationTapCount++;
          try {
            nativeConnect.call(this, analyser);
          } catch {
            // Never disrupt real audio graph connections.
          }
        }
      }
      return result;
    };
  }

  if (
    typeof AudioScheduledSourceNode !== 'undefined' &&
    AudioScheduledSourceNode.prototype.start
  ) {
    const nativeStart = AudioScheduledSourceNode.prototype.start;
    AudioScheduledSourceNode.prototype.start = function devPerfStart(...args) {
      const when = args[0];
      const ctx = this.context;
      if (
        typeof when === 'number' &&
        when > 0 &&
        ctx &&
        isRealtimeAudioContext(ctx)
      ) {
        const lagMs = (ctx.currentTime - when) * 1000;
        if (lagMs > 1) {
          state.lateStartCount++;
          if (lagMs > state.worstLateStartMs) {
            state.worstLateStartMs = lagMs;
          }
        }
      }
      return nativeStart.apply(this, args);
    };
  }

  function pickActiveAudioContext() {
    let loudest = null;
    let loudestPeak = -1;
    let fallback = null;
    for (const ctx of trackedContexts) {
      if (ctx.state === 'closed') {
        trackedContexts.delete(ctx);
        continue;
      }
      if (ctx.state === 'running') {
        const stats = contextStats.get(ctx);
        const peak = stats ? stats.peakLinear : 0;
        if (peak > loudestPeak) {
          loudestPeak = peak;
          loudest = ctx;
        }
      }
      fallback = ctx;
    }
    return loudest || fallback;
  }

  // Sample all running realtime AnalyserNodes at 20Hz on a timer (still catches clipping if rAF stalls).
  window.setInterval(() => {
    let maxPeak = 0;
    let maxRms = 0;
    let clippedNow = false;
    for (const ctx of trackedContexts) {
      if (ctx.state === 'closed') {
        trackedContexts.delete(ctx);
        continue;
      }
      if (ctx.state !== 'running') continue;
      const analyser = contextAnalysers.get(ctx);
      const buf = contextBuffers.get(ctx);
      if (!analyser || !buf) continue;

      analyser.getFloatTimeDomainData(buf);
      let peak = 0;
      let sumSq = 0;
      for (let i = 0; i < buf.length; i++) {
        const abs = Math.abs(buf[i]);
        if (abs > peak) peak = abs;
        sumSq += abs * abs;
      }
      const rms = Math.sqrt(sumSq / buf.length);
      const stats = contextStats.get(ctx);
      if (stats) {
        stats.peakLinear = peak;
        stats.rmsLinear = rms;
        if (peak >= CLIP_THRESHOLD) stats.clipCount++;
      }
      if (peak > maxPeak) maxPeak = peak;
      if (rms > maxRms) maxRms = rms;
      if (peak >= CLIP_THRESHOLD) clippedNow = true;
    }
    state.peakLinear = maxPeak;
    if (maxPeak > state.maxPeakLinear) {
      state.maxPeakLinear = maxPeak;
    }
    state.rmsLinear = maxRms;
    if (clippedNow) {
      state.clipCount++;
      state.lastClipAtMs = performance.now();
    }
  }, AUDIO_SAMPLE_INTERVAL_MS);

  // --- 2. Main-thread rAF cadence monitor ---

  function onFrame(now) {
    if (state.lastFrameAtMs > 0 && document.visibilityState === 'visible') {
      const delta = now - state.lastFrameAtMs;
      if (delta > 0 && delta < 60_000) {
        state.frameDeltas.push(delta);
        if (state.frameDeltas.length > MAX_FRAME_DELTAS) {
          state.frameDeltas.shift();
        }
        if (delta > DROPPED_FRAME_MS) state.droppedFrames++;
        if (delta > LONG_FRAME_MS) state.longFrames++;
        if (delta > state.maxFrameMs) state.maxFrameMs = delta;
      }
    }
    state.frameCount++;
    state.lastFrameAtMs = now;
    window.requestAnimationFrame(onFrame);
  }
  window.requestAnimationFrame(onFrame);

  // --- 3. Long Animation Frames (LoAF) / Long Tasks observer ---

  if (typeof PerformanceObserver !== 'undefined') {
    const supported = PerformanceObserver.supportedEntryTypes || [];
    const entryType = supported.includes('long-animation-frame')
      ? 'long-animation-frame'
      : supported.includes('longtask')
        ? 'longtask'
        : null;
    if (entryType) {
      try {
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const rawScripts = Array.isArray(entry.scripts)
              ? entry.scripts
              : [];
            const scripts = [...rawScripts]
              .sort((a, b) => (b.duration || 0) - (a.duration || 0))
              .slice(0, 3)
              .map((s) => ({
                invoker: s.invoker || '',
                sourceURL: s.sourceURL || '',
                sourceFunctionName: s.sourceFunctionName || '',
                durationMs: round2(s.duration || 0),
              }));
            const record = {
              startTimeMs: Math.round(entry.startTime),
              durationMs: round2(entry.duration),
              blockingMs: round2(
                typeof entry.blockingDuration === 'number'
                  ? entry.blockingDuration
                  : Math.max(0, entry.duration - 50),
              ),
              scripts,
            };
            state.loafCount++;
            if (record.durationMs > state.maxLoafDurationMs) {
              state.maxLoafDurationMs = record.durationMs;
            }
            state.recentLoafs.push(record);
            if (state.recentLoafs.length > MAX_LOAF_ENTRIES) {
              state.recentLoafs.shift();
            }
          }
        });
        observer.observe({ type: entryType, buffered: true });
      } catch {
        // Ignore unsupported observer options.
      }
    }
  }

  // --- 4. Runtime errors / unhandled rejections ---

  function pushError(kind, message) {
    state.errors.push({
      ts: Date.now(),
      kind,
      message: String(message || 'Unknown error').slice(0, 300),
    });
    if (state.errors.length > MAX_ERRORS) {
      state.errors.shift();
    }
  }

  function pushWarning(source, message) {
    state.warningCount++;
    state.warnings.push({
      ts: Date.now(),
      source,
      message: String(message || '').slice(0, 300),
    });
    if (state.warnings.length > MAX_WARNINGS) {
      state.warnings.shift();
    }
  }

  const nativeWarn = console.warn.bind(console);
  console.warn = (...args) => {
    const text = args
      .map((a) => (typeof a === 'string' ? a : String(a)))
      .join(' ');
    if (text) pushWarning('console.warn', text);
    return nativeWarn(...args);
  };

  document.addEventListener('strudel.log', (ev) => {
    const msg = ev?.detail?.message;
    const type = ev?.detail?.type;
    if (
      typeof msg === 'string' &&
      (/skip|past|too long|could not load|error|warn/i.test(msg) ||
        type === 'error' ||
        type === 'highlight')
    ) {
      pushWarning(`strudel.log:${type || 'info'}`, msg);
    }
  });

  window.addEventListener('error', (ev) => {
    pushError('error', ev.message || ev.error?.message || 'Script error');
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const reason = ev.reason;
    pushError(
      'unhandledrejection',
      reason instanceof Error ? reason.message : String(reason),
    );
  });

  // --- 5. Snapshot builder & dev server publisher ---

  function readMemory() {
    const mem = performance.memory;
    if (!mem) return null;
    const mb = 1024 * 1024;
    return {
      usedJsHeapMb: round2(mem.usedJSHeapSize / mb),
      totalJsHeapMb: round2(mem.totalJSHeapSize / mb),
      jsHeapLimitMb: round2(mem.jsHeapSizeLimit / mb),
    };
  }

  function getSnapshot() {
    const now = performance.now();
    const sorted = [...state.frameDeltas].sort((a, b) => a - b);
    const avgFrameMs =
      state.frameDeltas.length > 0
        ? state.frameDeltas.reduce((acc, d) => acc + d, 0) /
          state.frameDeltas.length
        : 0;
    const rafIdleMs =
      state.lastFrameAtMs > 0 ? Math.max(0, now - state.lastFrameAtMs) : 0;
    const ctx = pickActiveAudioContext();

    return {
      capturedAt: Date.now(),
      uptimeMs: Math.max(0, Math.round(now - state.startedAtMs)),
      visibility: document.visibilityState,
      url: window.location.pathname + window.location.search,
      raf: {
        fps: avgFrameMs > 0 ? round2(1000 / avgFrameMs) : 0,
        frameCount: state.frameCount,
        avgFrameMs: round2(avgFrameMs),
        p95FrameMs: round2(percentile(sorted, 0.95)),
        maxFrameMs: round2(state.maxFrameMs),
        droppedFrames: state.droppedFrames,
        longFrames: state.longFrames,
        rafIdleMs: Math.round(rafIdleMs),
        stalled:
          document.visibilityState === 'visible' && rafIdleMs > RAF_STALL_MS,
      },
      loaf: {
        count: state.loafCount,
        maxDurationMs: round2(state.maxLoafDurationMs),
        recent: [...state.recentLoafs],
      },
      audio: {
        contextCount: trackedContexts.size,
        contexts: [...trackedContexts].map((c) => {
          const st = contextStats.get(c);
          return {
            state: c.state,
            currentTimeSec: round2(c.currentTime),
            peakDbfs: linearToDbfs(st ? st.peakLinear : 0),
          };
        }),
        state: ctx ? ctx.state : 'uninitialized',
        currentTimeSec: ctx ? round2(ctx.currentTime) : null,
        sampleRate: ctx ? ctx.sampleRate : null,
        baseLatencyMs:
          ctx && typeof ctx.baseLatency === 'number'
            ? round2(ctx.baseLatency * 1000)
            : null,
        outputLatencyMs:
          ctx && typeof ctx.outputLatency === 'number'
            ? round2(ctx.outputLatency * 1000)
            : null,
        renderLoadAvg: state.renderLoadAvg,
        renderLoadPeak: state.renderLoadPeak,
        underrunRatio: state.underrunRatio,
        peakLinear: round2(state.peakLinear),
        peakDbfs: linearToDbfs(state.peakLinear),
        maxPeakLinear: round2(state.maxPeakLinear),
        maxPeakDbfs: linearToDbfs(state.maxPeakLinear),
        rmsDbfs: linearToDbfs(state.rmsLinear),
        clipCount: state.clipCount,
        clippedRecently:
          state.lastClipAtMs > 0 && now - state.lastClipAtMs <= RECENT_CLIP_MS,
        destinationTapCount: state.destinationTapCount,
        offlineContextCount: state.offlineContextCount,
        lateStartCount: state.lateStartCount,
        worstLateStartMs: round2(state.worstLateStartMs),
      },
      memory: readMemory(),
      errors: [...state.errors],
      warnings: {
        count: state.warningCount,
        recent: [...state.warnings],
      },
    };
  }

  window.__STUDIO_PERF__ = { getSnapshot, reset };

  let lastResetToken = 0;
  let inFlight = false;

  function publish() {
    if (inFlight) return;
    inFlight = true;
    fetch('/__dev/perf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(getSnapshot()),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (
          body &&
          typeof body.resetToken === 'number' &&
          body.resetToken !== lastResetToken
        ) {
          lastResetToken = body.resetToken;
          reset();
        }
      })
      .catch(() => {
        // Ignore transient dev server restarts.
      })
      .finally(() => {
        inFlight = false;
      });
  }

  publish();
  window.setInterval(publish, PUBLISH_INTERVAL_MS);
})();
