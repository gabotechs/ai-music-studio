#!/usr/bin/env python3
"""
Verify an audio sample (.wav): volume, audibility, spectral character, envelope, and pitch.
Usage: python3 skills/verify-sample/inspect.py <path/to/sample.wav> [...]
"""
import sys
import os
import wave
import math
import numpy as np

NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
BARS = ' ▁▂▃▄▅▆▇█'


def db(val: float) -> float:
    return 20.0 * math.log10(max(val, 1e-10))


def load_wav(path: str):
    with wave.open(path, 'rb') as w:
        sr = w.getframerate()
        ch = w.getnchannels()
        sw = w.getsampwidth()
        nframes = w.getnframes()
        raw = w.readframes(nframes)
    if nframes == 0:
        return np.array([], dtype=np.float64), sr, ch, sw
    if sw == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    elif sw == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float64) / 2147483648.0
    elif sw == 1:
        data = (np.frombuffer(raw, dtype=np.uint8).astype(np.float64) - 128.0) / 128.0
    else:
        raise ValueError(f'Unsupported sample width: {sw * 8}-bit')
    if ch > 1:
        data = data.reshape(-1, ch).mean(axis=1)
    return data, sr, ch, sw


def ascii_envelope(x: np.ndarray, width: int = 40) -> str:
    if len(x) == 0:
        return '(empty)'
    chunks = np.array_split(np.abs(x), min(width, len(x)))
    peaks = np.array([c.max() if len(c) else 0.0 for c in chunks])
    m = peaks.max()
    if m < 1e-9:
        return ' ' * len(peaks)
    norm = peaks / m
    return ''.join(BARS[min(len(BARS) - 1, int(round(v * (len(BARS) - 1))))] for v in norm)


def inspect(path: str) -> int:
    print(f'=== {path} ===')
    if not os.path.exists(path):
        print('STATUS: FAIL — File does not exist\n')
        return 1

    try:
        x, sr, ch, sw = load_wav(path)
    except Exception as e:
        print(f'STATUS: FAIL — Could not read WAV: {e}\n')
        return 1

    dur = len(x) / sr if sr > 0 else 0.0
    if len(x) == 0 or dur < 0.005:
        print(f'Duration: {dur*1000:.1f} ms | SR: {sr} Hz | Ch: {ch} | {sw*8}-bit')
        print('STATUS: FAIL — Sample is empty or severely truncated (< 5 ms)\n')
        return 1

    peak = float(np.max(np.abs(x)))
    rms = float(np.sqrt(np.mean(x ** 2)))
    peak_db = db(peak)
    rms_db = db(rms)
    crest_db = peak_db - rms_db

    # Spectral analysis
    nfft = 1 << max(12, min(18, int(math.ceil(math.log2(len(x)))) + 2))
    windowed = x * np.hanning(len(x))
    spec = np.abs(np.fft.rfft(windowed, n=nfft))
    freqs = np.fft.rfftfreq(nfft, 1.0 / sr)
    power = spec ** 2
    total_power = float(np.sum(power)) + 1e-20

    def band_pct(lo, hi):
        m = (freqs >= lo) & (freqs < hi)
        return 100.0 * float(np.sum(power[m])) / total_power

    sub = band_pct(20, 80)
    low = band_pct(80, 300)
    mid = band_pct(300, 2000)
    high = band_pct(2000, 8000)
    air = band_pct(8000, sr / 2)
    centroid = float(np.sum(freqs * power) / total_power)
    zcr = float(np.mean(np.abs(np.diff(np.signbit(x))))) * sr / 2.0

    # Pitch detection (30 Hz – 2000 Hz)
    pmask = (freqs >= 30) & (freqs <= 2000)
    pf, ps = freqs[pmask], spec[pmask]
    tonality = 0.0
    pitch_line = 'Unpitched / noisy'
    if len(ps) > 3 and np.max(ps) > 0:
        peak_idx = int(np.argmax(ps))
        f0 = float(pf[peak_idx])
        # Simple spectral peakiness / tonality ratio
        median_mag = float(np.median(ps)) + 1e-12
        tonality = float(ps[peak_idx] / median_mag)
        midi_f = 69.0 + 12.0 * math.log2(f0 / 440.0)
        midi_i = int(round(midi_f))
        cents = (midi_f - midi_i) * 100.0
        note_name = f'{NOTES[midi_i % 12]}{midi_i // 12 - 1}'
        transpose = 36 - midi_i
        conf = 'HIGH (tonal)' if tonality > 25 else ('MEDIUM' if tonality > 10 else 'LOW (percussive/noisy)')
        pitch_line = (
            f'{f0:.1f} Hz | {note_name} (MIDI {midi_i}, {cents:+.0f}c) '
            f'| Strudel .transpose({transpose:+d}) | Confidence: {conf}'
        )

    # Warnings & status
    warnings = []
    status = 'PASS'
    if dur < 0.02:
        warnings.append(f'Very short duration ({dur*1000:.1f} ms) — likely over-cropped')
        status = 'FAIL'
    if peak_db < -45.0:
        warnings.append(f'Effectively silent (peak {peak_db:.1f} dBFS)')
        status = 'FAIL'
    elif peak_db < -20.0:
        warnings.append(f'Too quiet (peak {peak_db:.1f} dBFS) — normalize before use')
        status = 'WARN' if status == 'PASS' else status
    if peak_db >= -0.3:
        warnings.append(f'Clipping / near-0 dBFS (peak {peak_db:.1f} dBFS)')
        status = 'WARN' if status == 'PASS' else status

    print(f'Duration: {dur:.3f} s ({dur*1000:.0f} ms) | SR: {sr} Hz | Ch: {ch} | {sw*8}-bit')
    print(f'Volume:   Peak {peak_db:+.1f} dBFS | RMS {rms_db:+.1f} dBFS | Crest {crest_db:.1f} dB')
    print(f'Envelope: |{ascii_envelope(x)}|')
    print(
        f'Spectrum: Sub {sub:4.1f}% | Low {low:4.1f}% | Mid {mid:4.1f}% '
        f'| High {high:4.1f}% | Air {air:4.1f}% | Centroid {centroid:.0f} Hz | ZCR {zcr:.0f} Hz'
    )
    print(f'Pitch:    {pitch_line}')
    if warnings:
        for w in warnings:
            print(f'WARNING:  {w}')
    print(f'STATUS:   {status}\n')
    return 1 if status == 'FAIL' else 0


if __name__ == '__main__':
    if len(sys.argv) < 2:
        print('Usage: python3 skills/verify-sample/inspect.py <sample.wav> [...]')
        sys.exit(2)
    rc = 0
    for p in sys.argv[1:]:
        rc |= inspect(p)
    sys.exit(rc)
