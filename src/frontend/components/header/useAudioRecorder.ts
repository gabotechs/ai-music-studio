/**
 * Microphone recording hook using MediaRecorder + Web Audio AnalyserNode.
 * Captures external audio, exposes a live RMS level meter and elapsed timer,
 * and resolves `stopRecording()` with an uncompressed 16-bit PCM WAV Blob.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { audioBufferToMono, encodeWavBuffer } from '../../../@common/wav';

export type RecordingState = 'idle' | 'recording' | 'processing';

export interface AudioRecorderState {
  state: RecordingState;
  /** Normalized microphone input level (`0..1`) while recording. */
  level: number;
  /** Elapsed recording time in milliseconds. */
  elapsedMs: number;
  /** Human-readable error message, if microphone capture or decoding failed. */
  error: string | null;
  startRecording: () => Promise<void>;
  /** Stops recording and resolves with the encoded 16-bit PCM WAV blob (or `null` on failure). */
  stopRecording: () => Promise<Blob | null>;
}

/** Manages browser microphone recording, live metering, and WAV encoding. */
export function useAudioRecorder(): AudioRecorderState {
  const [state, setState] = useState<RecordingState>('idle');
  const [level, setLevel] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const chunksRef = useRef<Blob[]>([]);
  const stopResolverRef = useRef<((blob: Blob | null) => void) | null>(null);

  const cleanupCapture = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close();
      audioCtxRef.current = null;
    }
    mediaRecorderRef.current = null;
    setLevel(0);
  }, []);

  useEffect(() => {
    return () => {
      cleanupCapture();
    };
  }, [cleanupCapture]);

  const startRecording = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Microphone recording is not supported in this browser.');
      return;
    }

    setError(null);
    setElapsedMs(0);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      streamRef.current = stream;

      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);

      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        setState('processing');
        const rawBlob = new Blob(chunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        cleanupCapture();

        let wav: Blob | null = null;
        try {
          const decodeCtx = new AudioContext();
          try {
            const arrayBuffer = await rawBlob.arrayBuffer();
            const audioBuffer = await decodeCtx.decodeAudioData(arrayBuffer);
            const mono = audioBufferToMono(audioBuffer);
            wav = new Blob([encodeWavBuffer(mono, audioBuffer.sampleRate)], {
              type: 'audio/wav',
            });
          } finally {
            await decodeCtx.close();
          }
        } catch (err) {
          setError(
            err instanceof Error
              ? err.message
              : 'Failed to decode recorded audio.',
          );
        }

        setState('idle');
        setElapsedMs(0);
        const resolve = stopResolverRef.current;
        stopResolverRef.current = null;
        resolve?.(wav);
      };

      recorder.start();
      startTimeRef.current = performance.now();
      setState('recording');

      const timeDomain = new Float32Array(analyser.fftSize);
      const tick = () => {
        analyser.getFloatTimeDomainData(timeDomain);
        let sum = 0;
        for (let i = 0; i < timeDomain.length; i++) {
          sum += timeDomain[i] * timeDomain[i];
        }
        const rms = Math.sqrt(sum / timeDomain.length);
        setLevel(Math.min(1, rms * 4));
        setElapsedMs(performance.now() - startTimeRef.current);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch (err) {
      cleanupCapture();
      setError(
        err instanceof Error ? err.message : 'Microphone access denied.',
      );
      setState('idle');
    }
  }, [cleanupCapture]);

  const stopRecording = useCallback((): Promise<Blob | null> => {
    const recorder = mediaRecorderRef.current;
    if (recorder?.state !== 'recording') {
      return Promise.resolve(null);
    }
    return new Promise<Blob | null>((resolve) => {
      stopResolverRef.current = resolve;
      recorder.stop();
    });
  }, []);

  return {
    state,
    level,
    elapsedMs,
    error,
    startRecording,
    stopRecording,
  };
}
