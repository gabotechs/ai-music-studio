/**
 * Reusable `<canvas>` waveform viewer with built-in audio decoding, live
 * playhead animation, audio stats (duration, sample rate, peak dBFS), and
 * play/stop preview controls.
 */

import { Play, Square } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface WaveformViewerProps {
  /** Audio URL to fetch, decode, and play. */
  url: string;
  /** Optional heading label (defaults to "Waveform"). */
  label?: string;
  /** Optional error callback if fetching or decoding fails. */
  onError?: (message: string) => void;
}

interface AudioStats {
  duration: number;
  sampleRate: number;
  peakDb: number;
}

/** Draws a mono peak-envelope waveform with optional playhead progress (0..1). */
function drawWaveform(
  canvas: HTMLCanvasElement,
  samples: Float32Array,
  progress: number | null,
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width === 0 || height === 0) return;

  if (
    canvas.width !== Math.floor(width * dpr) ||
    canvas.height !== Math.floor(height * dpr)
  ) {
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
  }

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, width, height);

  // Center baseline
  const midY = height / 2;
  ctx.strokeStyle = 'rgba(113, 113, 122, 0.25)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, midY);
  ctx.lineTo(width, midY);
  ctx.stroke();

  // Waveform bars
  const step = Math.max(1, Math.floor(samples.length / width));
  const amp = height * 0.44;
  ctx.fillStyle = '#34d399'; // emerald-400

  for (let x = 0; x < width; x++) {
    const start = x * step;
    const end = Math.min(samples.length, start + step);
    let min = 1;
    let max = -1;
    for (let i = start; i < end; i++) {
      const v = samples[i];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (min > max) {
      min = 0;
      max = 0;
    }
    const yTop = midY - max * amp;
    const yBot = midY - min * amp;
    const barH = Math.max(1, yBot - yTop);
    ctx.fillRect(x, yTop, 1, barH);
  }

  // Playhead
  if (progress !== null && progress >= 0 && progress <= 1) {
    const px = progress * width;
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, height);
    ctx.stroke();
  }

  ctx.restore();
}

export function WaveformViewer({
  url,
  label = 'Waveform',
  onError,
}: WaveformViewerProps) {
  const [stats, setStats] = useState<AudioStats | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pcmRef = useRef<Float32Array | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const stop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setIsPlaying(false);
    if (canvasRef.current && pcmRef.current) {
      drawWaveform(canvasRef.current, pcmRef.current, null);
    }
  }, []);

  // Load and decode audio for waveform rendering
  useEffect(() => {
    let cancelled = false;
    stop();

    async function loadWaveform() {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (cancelled) return;
        if (!res.ok) throw new Error('Failed to load sample audio');
        const arrayBuffer = await res.arrayBuffer();
        if (cancelled) return;
        const audioCtx = new AudioContext();
        try {
          const decoded = await audioCtx.decodeAudioData(arrayBuffer);
          if (cancelled) return;
          const channel = decoded.getChannelData(0);
          let peak = 0;
          for (let i = 0; i < channel.length; i++) {
            const abs = Math.abs(channel[i]);
            if (abs > peak) peak = abs;
          }
          const peakDb = peak > 0 ? 20 * Math.log10(peak) : -Infinity;
          pcmRef.current = channel;
          setStats({
            duration: decoded.duration,
            sampleRate: decoded.sampleRate,
            peakDb,
          });
          if (canvasRef.current) {
            drawWaveform(canvasRef.current, channel, null);
          }
        } finally {
          await audioCtx.close();
        }
      } catch (err) {
        if (!cancelled) {
          onErrorRef.current?.(
            err instanceof Error ? err.message : 'Failed to decode waveform',
          );
        }
      }
    }

    void loadWaveform();
    return () => {
      cancelled = true;
      stop();
    };
  }, [url, stop]);

  // Redraw waveform on resize
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (pcmRef.current && canvasRef.current) {
        drawWaveform(canvasRef.current, pcmRef.current, null);
      }
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  function handleTogglePlay() {
    if (isPlaying) {
      stop();
      return;
    }

    const audio = new Audio(url);
    audioRef.current = audio;
    setIsPlaying(true);

    const tick = () => {
      if (!audioRef.current) return;
      const dur = audioRef.current.duration || stats?.duration || 0;
      const prog =
        dur > 0 ? Math.min(1, audioRef.current.currentTime / dur) : 0;
      if (canvasRef.current && pcmRef.current) {
        drawWaveform(canvasRef.current, pcmRef.current, prog);
      }
      if (!audioRef.current.paused && !audioRef.current.ended) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    audio.onplay = () => {
      rafRef.current = requestAnimationFrame(tick);
    };
    audio.onended = () => {
      if (audioRef.current === audio) stop();
    };
    audio.onerror = () => {
      if (audioRef.current === audio) stop();
    };
    void audio.play().catch(() => {
      if (audioRef.current === audio) stop();
    });
  }

  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
        <div className="flex items-center gap-2.5">
          <span className="font-medium uppercase tracking-wider text-zinc-500">
            {label}
          </span>
          <button
            type="button"
            onClick={handleTogglePlay}
            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
              isPlaying
                ? 'bg-emerald-500/25 text-emerald-200'
                : 'bg-emerald-600 text-white hover:bg-emerald-500'
            }`}
          >
            {isPlaying ? (
              <>
                <Square className="h-3 w-3 fill-current" />
                Stop
              </>
            ) : (
              <>
                <Play className="h-3 w-3 fill-current" />
                Play
              </>
            )}
          </button>
        </div>

        {stats && (
          <div className="flex items-center gap-3 font-mono text-[11px] text-zinc-400">
            <span>{stats.duration.toFixed(3)}s</span>
            <span>{stats.sampleRate} Hz</span>
            <span>
              Peak{' '}
              {Number.isFinite(stats.peakDb)
                ? `${stats.peakDb.toFixed(1)} dBFS`
                : '-∞'}
            </span>
          </div>
        )}
      </div>

      <canvas
        ref={canvasRef}
        onClick={handleTogglePlay}
        title="Click to play/stop sample"
        className="h-32 w-full cursor-pointer rounded bg-zinc-950/90"
      />
    </section>
  );
}
