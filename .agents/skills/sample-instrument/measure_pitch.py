#!/usr/bin/env python3
"""
Measure fundamental pitch (f0) and top harmonic peaks of a one-shot WAV via zero-padded FFT.

Usage:
    python3 .agents/skills/sample-instrument/measure_pitch.py <path/to/sample.wav> [...]
"""

import argparse
import sys
import wave
import numpy as np

NOTES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]


def load_mono_wav(path: str) -> tuple[np.ndarray, int]:
    with wave.open(path, "rb") as w:
        sr = w.getframerate()
        ch = w.getnchannels()
        sw = w.getsampwidth()
        nframes = w.getnframes()
        raw = w.readframes(nframes)

    if nframes == 0:
        return np.array([], dtype=np.float64), sr

    if sw == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float64)
    elif sw == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float64)
    elif sw == 1:
        data = np.frombuffer(raw, dtype=np.uint8).astype(np.float64) - 128.0
    else:
        raise ValueError(f"Unsupported sample width: {sw * 8}-bit")

    if ch > 1:
        data = data.reshape(-1, ch).mean(axis=1)
    return data, sr


def measure_pitch(path: str, top: int = 5, min_hz: float = 30.0, max_hz: float = 2000.0) -> None:
    x, sr = load_mono_wav(path)
    if len(x) == 0:
        print(f"{path}: empty audio file", file=sys.stderr)
        return

    nfft = 1 << 18
    spec = np.abs(np.fft.rfft(x * np.hanning(len(x)), n=nfft))
    freqs = np.fft.rfftfreq(nfft, 1 / sr)

    mask = (freqs >= min_hz) & (freqs <= max_hz)
    f_sub, s_sub = freqs[mask], spec[mask]

    peaks = [
        i
        for i in range(1, len(s_sub) - 1)
        if s_sub[i] > s_sub[i - 1] and s_sub[i] > s_sub[i + 1]
    ]
    peaks.sort(key=lambda i: s_sub[i], reverse=True)

    for i in peaks[:top]:
        f = f_sub[i]
        m = 69 + 12 * np.log2(f / 440.0)
        mi = round(m)
        print(
            f"{f:7.2f} Hz | {NOTES[mi % 12]}{mi // 12 - 1:2d} "
            f"(MIDI {mi}, {(m - mi) * 100:+5.1f}c) | transpose={36 - mi:+d}"
        )


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Measure fundamental pitch (f0) of a WAV file via zero-padded FFT."
    )
    parser.add_argument("files", nargs="+", help="Path(s) to WAV file(s)")
    parser.add_argument("--top", type=int, default=5, help="Number of top peaks to display (default: 5)")
    parser.add_argument("--min-hz", type=float, default=30.0, help="Minimum frequency in Hz (default: 30)")
    parser.add_argument("--max-hz", type=float, default=2000.0, help="Maximum frequency in Hz (default: 2000)")
    args = parser.parse_args()

    for idx, path in enumerate(args.files):
        if len(args.files) > 1:
            if idx > 0:
                print()
            print(f"=== {path} ===")
        measure_pitch(path, top=args.top, min_hz=args.min_hz, max_hz=args.max_hz)


if __name__ == "__main__":
    main()
