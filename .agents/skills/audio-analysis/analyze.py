#!/usr/bin/env python3
"""
Audio analysis toolkit for AI Music Studio.
Zero external dependencies beyond numpy (uses Python stdlib for WAV/PNG).

Subcommands:
  structure <wav>                  Scan a track timeline (BPM, key, sections, energy, pitch)
  compare <ref.wav> <render.wav>   A/B compare a render against a reference (EQ, chroma, BPM, punch)
  melody <wav>                     Time-series onset + pitch tracker (note-by-note, optional beat grid)
  spectrogram <wav> -o <png>       Waveform + log-frequency spectrogram PNG (supports --compare A/B)
  mix <stem1.wav> ...              Compare stems for loudness balance, headroom & frequency masking
"""

import argparse
import math
import os
import struct
import sys
import wave
import zlib
import numpy as np

NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

EQ_BANDS = [
    ('Sub',       20,    60),
    ('Bass',      60,   120),
    ('Low-Mid',  120,   250),
    ('Mid',      250,   500),
    ('Up-Mid',   500,  1000),
    ('Presence', 1000, 2000),
    ('Brill',    2000, 4000),
    ('High',     4000, 8000),
    ('Air',      8000, 16000),
]

SIMPLE_BANDS = [
    ('Sub',  20,    80),
    ('Low',  80,   300),
    ('Mid',  300,  2000),
    ('High', 2000, 6000),
    ('Air',  6000, 20000),
]


def load_wav(path: str, start: float = 0.0, dur: float | None = None):
    """Load a PCM WAV file as mono float64 in [-1, 1], optional slice [start, start+dur]."""
    with wave.open(path, 'rb') as wf:
        ch = wf.getnchannels()
        sr = wf.getframerate()
        sw = wf.getsampwidth()
        n = wf.getnframes()
        start_frame = max(0, min(n, int(round(start * sr))))
        if dur is not None:
            want_frames = max(1, min(n - start_frame, int(round(dur * sr))))
        else:
            want_frames = max(0, n - start_frame)
        wf.setpos(start_frame)
        raw = wf.readframes(want_frames)

    if sw == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    elif sw == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float64) / 2147483648.0
    elif sw == 1:
        data = (np.frombuffer(raw, dtype=np.uint8).astype(np.float64) - 128.0) / 128.0
    elif sw == 3:
        arr = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3)
        vals = (
            arr[:, 0].astype(np.int32)
            | (arr[:, 1].astype(np.int32) << 8)
            | (arr[:, 2].astype(np.int32) << 16)
        )
        vals = np.where(vals >= 0x800000, vals - 0x1000000, vals)
        data = vals.astype(np.float64) / 8388608.0
    else:
        raise ValueError(f'Unsupported sample width: {sw} bytes')

    if ch > 1:
        stereo = data.reshape(-1, ch)
        mono = stereo.mean(axis=1)
    else:
        mono = data
    return mono, sr, n / sr


def freq_to_note(freq: float):
    if freq <= 0:
        return None, None, 0.0
    midi_f = 69.0 + 12.0 * math.log2(freq / 440.0)
    midi = int(round(midi_f))
    cents = (midi_f - midi) * 100.0
    name = f'{NOTE_NAMES[midi % 12]}{(midi // 12) - 1}'
    return name, midi, cents


def stft_mag(data: np.ndarray, n_fft: int = 2048, hop: int = 512):
    """Compute magnitude STFT matrix (n_bins, n_frames)."""
    if len(data) < n_fft:
        data = np.pad(data, (0, n_fft - len(data)))
    n_frames = 1 + (len(data) - n_fft) // hop
    window = np.hanning(n_fft)
    idx = np.arange(n_fft)[None, :] + (np.arange(n_frames) * hop)[:, None]
    frames = data[idx] * window[None, :]
    return np.abs(np.fft.rfft(frames, axis=1)).T  # (n_bins, n_frames)


def compute_onset_env(data: np.ndarray, sr: int, n_fft: int = 1024, hop: int = 256):
    """Positive spectral flux onset envelope."""
    mag = stft_mag(data, n_fft=n_fft, hop=hop)
    log_mag = np.log1p(10.0 * mag)
    diff = np.diff(log_mag, axis=1)
    flux = np.maximum(0.0, diff).mean(axis=0)
    return flux, sr / hop


def estimate_bpm(data: np.ndarray, sr: int, bpm_min: float = 75.0, bpm_max: float = 175.0):
    """Estimate tempo via autocorrelation of the spectral-flux onset envelope."""
    flux, fps = compute_onset_env(data, sr)
    if len(flux) < int(fps * 2):
        return 0.0, 0.0
    flux = flux - np.mean(flux)
    n = len(flux)
    fft_size = 1 << (2 * n - 1).bit_length()
    spec = np.fft.rfft(flux, n=fft_size)
    ac = np.fft.irfft(spec * np.conj(spec), n=fft_size)[:n]
    if ac[0] <= 1e-12:
        return 0.0, 0.0
    ac = ac / ac[0]

    min_lag = max(1, int(round(fps * 60.0 / bpm_max)))
    max_lag = min(n - 1, int(round(fps * 60.0 / bpm_min)))
    if max_lag <= min_lag:
        return 0.0, 0.0

    # Weight slightly toward musical beat range (100-150 BPM) to avoid half/double errors
    lags = np.arange(min_lag, max_lag + 1)
    bpms = 60.0 * fps / lags
    prior = np.exp(-0.5 * ((np.log2(bpms / 125.0)) / 0.45) ** 2)
    # Include harmonic reinforcement (2x lag = half-time beat)
    scores = np.zeros(len(lags))
    for i, lag in enumerate(lags):
        s = ac[lag]
        if lag * 2 < n:
            s += 0.5 * ac[lag * 2]
        if lag // 2 >= 1:
            s += 0.25 * ac[lag // 2]
        scores[i] = s * (0.7 + 0.3 * prior[i])

    best_i = int(np.argmax(scores))
    lag = float(lags[best_i])
    # Parabolic refinement on raw ac
    li = int(lags[best_i])
    if 1 <= li < n - 1:
        s0, s1, s2 = ac[li - 1], ac[li], ac[li + 1]
        denom = 2.0 * (2.0 * s1 - s2 - s0)
        if abs(denom) > 1e-12:
            lag = li + (s2 - s0) / denom
    bpm = 60.0 * fps / lag
    conf = float(np.clip(ac[li], 0.0, 1.0))
    return bpm, conf


def compute_chroma(data: np.ndarray, sr: int, fmin: float = 160.0, fmax: float = 2400.0):
    """Compute normalized 12-bin pitch-class chromagram vector (above kick fundamental)."""
    n_fft = 4096
    mag = stft_mag(data, n_fft=n_fft, hop=1024)
    power = (mag ** 2).mean(axis=1)
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    chroma = np.zeros(12, dtype=np.float64)
    mask = (freqs >= fmin) & (freqs <= fmax)
    for f, p in zip(freqs[mask], power[mask]):
        midi = 69.0 + 12.0 * math.log2(f / 440.0)
        pc = int(round(midi)) % 12
        chroma[pc] += p
    s = float(np.sum(chroma))
    if s > 1e-12:
        chroma /= s
    return chroma


def estimate_key(chroma: np.ndarray):
    """Krumhansl-Schmuckler major/minor key correlation."""
    maj = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
    min_ = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
    best = ('?', -1.0)
    c = chroma - chroma.mean()
    c_norm = np.linalg.norm(c) + 1e-12
    for shift in range(12):
        for name, prof in (('maj', maj), ('min', min_)):
            p = np.roll(prof, shift)
            p = p - p.mean()
            corr = float(np.dot(c, p) / (c_norm * (np.linalg.norm(p) + 1e-12)))
            if corr > best[1]:
                best = (f'{NOTE_NAMES[shift]} {name}', corr)
    return best


def spectral_features(data: np.ndarray, sr: int):
    """Compute RMS, Peak, Crest, Centroid, Rolloff-85%, Flatness, ZCR, and 9-band relative dB."""
    peak = float(np.max(np.abs(data))) if len(data) else 0.0
    rms = float(np.sqrt(np.mean(data * data))) if len(data) else 0.0
    peak_db = 20.0 * math.log10(max(1e-9, peak))
    rms_db = 20.0 * math.log10(max(1e-9, rms))
    crest = peak_db - rms_db

    n_fft = 4096
    mag = stft_mag(data, n_fft=n_fft, hop=1024)
    mean_mag = mag.mean(axis=1)
    power = (mag ** 2).mean(axis=1)
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    total_power = float(np.sum(power)) + 1e-18

    centroid = float(np.sum(freqs * mean_mag) / (np.sum(mean_mag) + 1e-12))
    cum = np.cumsum(power)
    rolloff_idx = int(np.searchsorted(cum, 0.85 * total_power))
    rolloff = float(freqs[min(rolloff_idx, len(freqs) - 1)])

    # Spectral flatness (geometric / arithmetic mean of power in 100-8000 Hz)
    fmask = (freqs >= 100) & (freqs <= 8000)
    p_band = power[fmask] + 1e-18
    flatness = float(np.exp(np.mean(np.log(p_band))) / np.mean(p_band))

    zcr = float(np.mean(np.abs(np.diff(np.signbit(data)))) * sr / 2.0) if len(data) > 1 else 0.0

    # Relative dB per EQ band (percentage of total power converted to dB)
    eq_db = {}
    for name, lo, hi in EQ_BANDS:
        m = (freqs >= lo) & (freqs < hi)
        frac = float(np.sum(power[m])) / total_power
        eq_db[name] = 10.0 * math.log10(max(1e-9, frac))

    # Transient punch from onset flux
    flux, fps = compute_onset_env(data, sr)
    if len(flux) > 4:
        med = float(np.median(flux)) + 1e-9
        p95 = float(np.percentile(flux, 95))
        punch = p95 / med
        thresh = med + 1.8 * float(np.std(flux))
        peaks = (flux[1:-1] > flux[:-2]) & (flux[1:-1] >= flux[2:]) & (flux[1:-1] > thresh)
        onset_rate = float(np.sum(peaks)) / max(0.1, len(data) / sr)
    else:
        punch = 1.0
        onset_rate = 0.0

    return {
        'peak_db': peak_db,
        'rms_db': rms_db,
        'crest': crest,
        'centroid': centroid,
        'rolloff': rolloff,
        'flatness': flatness,
        'zcr': zcr,
        'eq_db': eq_db,
        'punch': punch,
        'onset_rate': onset_rate,
    }


def detect_pitch_yin(frame: np.ndarray, sr: int, fmin=65.0, fmax=2000.0, threshold=0.18):
    """Vectorized YIN pitch estimator with octave-error resistance."""
    n = len(frame)
    max_lag = min(n // 2, int(sr / fmin))
    min_lag = max(2, int(sr / fmax))
    if max_lag <= min_lag:
        return 0.0, 0.0

    # Remove DC and apply gentle Hann taper only to avoid edge artifacts? No, raw frame is best for YIN.
    x = frame - np.mean(frame)
    fft_size = 1 << (2 * n - 1).bit_length()
    spec = np.fft.rfft(x, n=fft_size)
    acf = np.fft.irfft(spec * np.conj(spec), n=fft_size)[: max_lag + 1]

    sq = x * x
    csq = np.concatenate(([0.0], np.cumsum(sq)))
    taus = np.arange(1, max_lag + 1)
    d = np.zeros(max_lag + 1)
    d[1:] = csq[n - taus] + (csq[n] - csq[taus]) - 2.0 * acf[1:]
    d = np.maximum(0.0, d)

    cmnd = np.ones(max_lag + 1)
    running = np.cumsum(d[1:])
    cmnd[1:] = np.where(running > 1e-12, d[1:] * taus / np.maximum(running, 1e-12), 1.0)

    # First local minimum below threshold (naturally prefers highest/true fundamental over subharmonics)
    tau = min_lag
    found = False
    while tau < max_lag:
        if cmnd[tau] < threshold:
            while tau + 1 < max_lag and cmnd[tau + 1] < cmnd[tau]:
                tau += 1
            found = True
            break
        tau += 1

    if not found:
        tau = int(min_lag + np.argmin(cmnd[min_lag:max_lag]))
        if cmnd[tau] > 0.35:
            return 0.0, 0.0

    # Guard against octave-down subharmonic: if tau/2 is also a strong dip, prefer tau/2
    half_tau = int(round(tau / 2.0))
    if half_tau >= min_lag:
        lo = max(min_lag, half_tau - 2)
        hi = min(max_lag, half_tau + 3)
        sub_best = int(lo + np.argmin(cmnd[lo:hi]))
        if cmnd[sub_best] < max(threshold * 1.15, cmnd[tau] + 0.08):
            tau = sub_best

    # Parabolic interpolation
    t_f = float(tau)
    if 1 <= tau < max_lag:
        s0, s1, s2 = cmnd[tau - 1], cmnd[tau], cmnd[tau + 1]
        denom = 2.0 * (2.0 * s1 - s2 - s0)
        if abs(denom) > 1e-12:
            t_f = tau + (s2 - s0) / denom

    freq = sr / t_f if t_f > 0 else 0.0
    conf = max(0.0, 1.0 - cmnd[tau])
    return freq, conf


def cmd_structure(args):
    data, sr, total_dur = load_wav(args.wav, start=args.start, dur=args.dur)
    bpm, bpm_conf = estimate_bpm(data, sr)
    chroma = compute_chroma(data, sr)
    key_name, key_corr = estimate_key(chroma)
    feats = spectral_features(data, sr)

    print(f'=== Structure Analysis: {args.wav} ===')
    print(f'Slice: {args.start:.2f}s .. {args.start + len(data)/sr:.2f}s (total {total_dur:.2f}s, {sr} Hz)')
    print(f'Estimated BPM: {bpm:.1f} (conf {bpm_conf:.2f}) | Key: {key_name} (corr {key_corr:.2f})')
    print(
        f'Global: Peak {feats["peak_db"]:.1f} dBFS | RMS {feats["rms_db"]:.1f} dBFS | '
        f'Crest {feats["crest"]:.1f} dB | Centroid {feats["centroid"]:.0f} Hz | Rolloff {feats["rolloff"]:.0f} Hz\n'
    )

    win_s = args.win
    hop_s = args.hop if args.hop is not None else win_s
    win_n = int(round(win_s * sr))
    hop_n = int(round(hop_s * sr))

    print(f'{"Time":<13} {"RMS":>6} {"Peak":>6} {"Crest":>6} {"Cent":>6} {"Onset/s":>7}  {"Top Pitch Classes":<20} {"Profile"}')
    print('-' * 92)
    pos = 0
    while pos < len(data):
        seg = data[pos : pos + win_n]
        if len(seg) < int(0.25 * sr):
            break
        t0 = args.start + pos / sr
        t1 = t0 + len(seg) / sr
        sf = spectral_features(seg, sr)
        ch = compute_chroma(seg, sr)
        top_pcs = np.argsort(ch)[::-1][:3]
        pc_str = ' '.join(f'{NOTE_NAMES[i]}({int(ch[i]*100)}%)' for i in top_pcs if ch[i] >= 0.08)

        # Compact energy bar
        bar_len = int(np.clip((sf['rms_db'] + 45.0) / 3.0, 0, 12))
        bar = '█' * bar_len + '░' * (12 - bar_len)
        print(
            f'{t0:5.1f}-{t1:5.1f}s  {sf["rms_db"]:6.1f} {sf["peak_db"]:6.1f} '
            f'{sf["crest"]:5.1f} {sf["centroid"]:5.0f}Hz {sf["onset_rate"]:6.1f}  {pc_str:<20} {bar}'
        )
        pos += hop_n


def cmd_compare(args):
    ref, sr_r, _ = load_wav(args.ref, start=args.ref_start, dur=args.dur)
    ren, sr_n, _ = load_wav(args.render, start=args.render_start, dur=args.dur)

    bpm_r, _ = estimate_bpm(ref, sr_r)
    bpm_n, _ = estimate_bpm(ren, sr_n)
    ch_r = compute_chroma(ref, sr_r)
    ch_n = compute_chroma(ren, sr_n)
    key_r, _ = estimate_key(ch_r)
    key_n, _ = estimate_key(ch_n)
    fr = spectral_features(ref, sr_r)
    fn = spectral_features(ren, sr_n)

    chroma_sim = float(np.dot(ch_r, ch_n) / ((np.linalg.norm(ch_r) * np.linalg.norm(ch_n)) + 1e-12))

    print('=== Reference vs Render A/B Comparison ===')
    print(f'REF:    {args.ref} ({args.ref_start:.1f}s..{args.ref_start + len(ref)/sr_r:.1f}s)')
    print(f'RENDER: {args.render} ({args.render_start:.1f}s..{args.render_start + len(ren)/sr_n:.1f}s)\n')

    print(f'{"Metric":<22} {"Reference":>12} {"Render":>12} {"Delta":>12}')
    print('-' * 62)
    print(f'{"BPM":<22} {bpm_r:12.1f} {bpm_n:12.1f} {bpm_n - bpm_r:+12.1f}')
    print(f'{"Key":<22} {key_r:>12} {key_n:>12} {"":>12}')
    print(f'{"Peak (dBFS)":<22} {fr["peak_db"]:12.1f} {fn["peak_db"]:12.1f} {fn["peak_db"] - fr["peak_db"]:+12.1f}')
    print(f'{"RMS (dBFS)":<22} {fr["rms_db"]:12.1f} {fn["rms_db"]:12.1f} {fn["rms_db"] - fr["rms_db"]:+12.1f}')
    print(f'{"Crest Factor (dB)":<22} {fr["crest"]:12.1f} {fn["crest"]:12.1f} {fn["crest"] - fr["crest"]:+12.1f}')
    print(f'{"Centroid (Hz)":<22} {fr["centroid"]:12.0f} {fn["centroid"]:12.0f} {fn["centroid"] - fr["centroid"]:+12.0f}')
    print(f'{"Rolloff 85% (Hz)":<22} {fr["rolloff"]:12.0f} {fn["rolloff"]:12.0f} {fn["rolloff"] - fr["rolloff"]:+12.0f}')
    print(f'{"Flatness (0..1)":<22} {fr["flatness"]:12.3f} {fn["flatness"]:12.3f} {fn["flatness"] - fr["flatness"]:+12.3f}')
    print(f'{"Transient Punch":<22} {fr["punch"]:12.2f} {fn["punch"]:12.2f} {fn["punch"] - fr["punch"]:+12.2f}')
    print(f'{"Onset Rate (/s)":<22} {fr["onset_rate"]:12.1f} {fn["onset_rate"]:12.1f} {fn["onset_rate"] - fr["onset_rate"]:+12.1f}')

    print('\n9-Band Relative Spectral Balance (dB relative to own total energy; Delta = Render - Ref):')
    print(f'{"Band":<18} {"Ref":>7} {"Render":>7} {"Delta":>8}  {"Assessment"}')
    print('-' * 66)
    abs_deltas = []
    for name, lo, hi in EQ_BANDS:
        dr = fr['eq_db'][name]
        dn = fn['eq_db'][name]
        delta = dn - dr
        abs_deltas.append(abs(delta))
        if delta > 4.0:
            tag = f'+++ TOO HOT (+{delta:.1f} dB)'
        elif delta < -4.0:
            tag = f'--- TOO QUIET ({delta:.1f} dB)'
        elif abs(delta) > 2.0:
            tag = 'slightly ' + ('hot' if delta > 0 else 'quiet')
        else:
            tag = 'match'
        label = f'{name} ({lo}-{hi}Hz)'
        print(f'{label:<18} {dr:6.1f}  {dn:6.1f}  {delta:+7.1f}  {tag}')

    print(f'\nPitch-Class Chromagram (Cosine Similarity: {chroma_sim * 100:.1f}%):')
    hdr = ' '.join(f'{n:>4}' for n in NOTE_NAMES)
    r_row = ' '.join(f'{int(round(v*100)):3d}%' for v in ch_r)
    n_row = ' '.join(f'{int(round(v*100)):3d}%' for v in ch_n)
    print(f'  Note:   {hdr}')
    print(f'  Ref:    {r_row}')
    print(f'  Render: {n_row}')

    eq_score = max(0.0, 100.0 - float(np.mean(abs_deltas)) * 6.5)
    overall = 0.55 * eq_score + 0.45 * (chroma_sim * 100.0)
    print(f'\nMatch Summary: Spectral {eq_score:.0f}% | Harmonic/Chroma {chroma_sim*100:.0f}% | Overall {overall:.0f}%')


def cmd_melody(args):
    data, sr, _ = load_wav(args.wav, start=args.start, dur=args.dur)
    hop = int(sr * (args.hop_ms / 1000.0))
    win = int(sr * 0.055)  # 55ms window
    rms_thresh = 10.0 ** (args.min_db / 20.0)

    frames = []
    for start in range(0, max(1, len(data) - win), hop):
        seg = data[start : start + win]
        rms = float(np.sqrt(np.mean(seg * seg)))
        t = args.start + start / sr
        if rms < rms_thresh:
            frames.append((t, None, 0.0, rms))
            continue
        freq, conf = detect_pitch_yin(seg, sr, fmin=args.fmin, fmax=args.fmax)
        if freq > 0 and conf >= 0.50:
            name, midi, cents = freq_to_note(freq)
            frames.append((t, (name, midi, cents, freq), conf, rms))
        else:
            frames.append((t, None, 0.0, rms))

    # Median-filter 1-frame pitch blips
    midis = [f[1][1] if f[1] is not None else None for f in frames]
    for i in range(1, len(frames) - 1):
        if midis[i - 1] is not None and midis[i - 1] == midis[i + 1] and midis[i] != midis[i - 1]:
            frames[i] = (frames[i][0], frames[i - 1][1], frames[i - 1][2], frames[i][3])

    events = []
    cur = None
    for t, pitch, conf, rms in frames:
        if pitch is None:
            if cur is not None:
                events.append(cur)
                cur = None
            continue
        name, midi, cents, freq = pitch
        if cur is not None and cur['midi'] == midi:
            cur['end'] = t + args.hop_ms / 1000.0
            cur['cents'].append(cents)
            cur['rms'].append(rms)
        else:
            if cur is not None:
                events.append(cur)
            cur = {
                'start': t,
                'end': t + args.hop_ms / 1000.0,
                'name': name,
                'midi': midi,
                'cents': [cents],
                'rms': [rms],
            }
    if cur is not None:
        events.append(cur)

    min_dur = args.min_dur_ms / 1000.0
    events = [e for e in events if (e['end'] - e['start']) >= min_dur]

    print(f'=== Melody Analysis: {args.wav} ({args.start:.2f}s..{args.start + len(data)/sr:.2f}s) ===')
    print(f'Detected {len(events)} note events:\n')
    if args.bpm:
        print(f'{"Start":>7}  {"Beat":>7}  {"Dur":>6}  {"Note":<5}  {"Cents":>6}  {"Level":>8}')
        print('-' * 52)
    else:
        print(f'{"Start":>7}  {"Dur":>6}  {"Note":<5}  {"Cents":>6}  {"Level":>8}')
        print('-' * 42)
    for e in events:
        dur = e['end'] - e['start']
        med_cents = float(np.median(e['cents']))
        db = 20.0 * math.log10(max(1e-9, float(np.mean(e['rms']))))
        if args.bpm:
            beat = (e['start'] - args.start) * (args.bpm / 60.0) + 1.0
            print(f'{e["start"]:6.2f}s  {beat:6.2f}b  {dur:5.2f}s  {e["name"]:<5}  {med_cents:+5.0f}c  {db:6.1f} dB')
        else:
            print(f'{e["start"]:6.2f}s  {dur:5.2f}s  {e["name"]:<5}  {med_cents:+5.0f}c  {db:6.1f} dB')

    if events:
        seq = ' '.join(e['name'] for e in events)
        print(f'\nSequence: {seq}')


def write_png(path: str, rgb: np.ndarray):
    """Write an HxWx3 uint8 numpy array to a PNG file using stdlib zlib."""
    h, w, _ = rgb.shape

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', crc)

    raw = b''.join(b'\x00' + rgb[y].tobytes() for y in range(h))
    ihdr = struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)
    png = (
        b'\x89PNG\r\n\x1a\n'
        + chunk(b'IHDR', ihdr)
        + chunk(b'IDAT', zlib.compress(raw, level=6))
        + chunk(b'IEND', b'')
    )
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, 'wb') as f:
        f.write(png)


def inferno_colormap(v: np.ndarray) -> np.ndarray:
    """Map normalized [0, 1] float array to HxWx3 uint8 inferno-like RGB."""
    stops = np.array([
        [0.0, 0, 0, 4],
        [0.25, 87, 16, 110],
        [0.5, 188, 55, 84],
        [0.75, 249, 142, 9],
        [1.0, 252, 255, 164],
    ])
    v = np.clip(v, 0.0, 1.0)
    out = np.zeros((*v.shape, 3), dtype=np.uint8)
    for c in range(3):
        out[..., c] = np.interp(v, stops[:, 0], stops[:, c + 1]).astype(np.uint8)
    return out


def render_spec_panel(data: np.ndarray, sr: int, width: int, spec_h: int, wave_h: int = 72):
    n_fft = 2048
    window = np.hanning(n_fft)
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    fmin, fmax = 40.0, min(12000.0, sr / 2.0)
    log_bins = np.geomspace(fmax, fmin, spec_h)

    spec_img = np.zeros((spec_h, width), dtype=np.float64)
    hop = max(1, (len(data) - n_fft) // max(1, width))
    for x in range(width):
        start = min(max(0, len(data) - n_fft), x * hop)
        seg = data[start : start + n_fft]
        if len(seg) < n_fft:
            seg = np.pad(seg, (0, n_fft - len(seg)))
        mag = np.abs(np.fft.rfft(seg * window))
        db = 20.0 * np.log10(mag + 1e-9)
        spec_img[:, x] = np.interp(log_bins, freqs, db)

    vmax = float(np.max(spec_img))
    vmin = vmax - 75.0
    norm = (spec_img - vmin) / max(1e-6, vmax - vmin)
    spec_rgb = inferno_colormap(norm)

    # Subtle horizontal frequency gridlines (100, 250, 500, 1k, 2k, 4k, 8k Hz)
    for gf in (100, 250, 500, 1000, 2000, 4000, 8000):
        if fmin < gf < fmax:
            y = int(np.argmin(np.abs(log_bins - gf)))
            spec_rgb[y, ::6, :] = np.clip(spec_rgb[y, ::6, :].astype(np.int32) + 70, 0, 255).astype(np.uint8)

    # Vertical 1-second time ticks
    dur_s = len(data) / sr
    if dur_s > 0:
        for sec in range(1, int(dur_s) + 1):
            x = int(round((sec / dur_s) * width))
            if 0 <= x < width:
                spec_rgb[::8, x, :] = np.clip(spec_rgb[::8, x, :].astype(np.int32) + 60, 0, 255).astype(np.uint8)

    # Waveform panel on top
    wave_rgb = np.full((wave_h, width, 3), 18, dtype=np.uint8)
    mid = wave_h // 2
    wave_rgb[mid, :, :] = [50, 50, 60]
    samples_per_px = max(1, len(data) // width)
    for x in range(width):
        seg = data[x * samples_per_px : (x + 1) * samples_per_px]
        if len(seg) == 0:
            continue
        hi = int(mid - np.max(seg) * (mid - 4))
        lo = int(mid - np.min(seg) * (mid - 4))
        hi = max(0, min(wave_h - 1, hi))
        lo = max(0, min(wave_h - 1, lo))
        wave_rgb[min(hi, lo) : max(hi, lo) + 1, x, :] = [110, 220, 255]

    return np.vstack([wave_rgb, spec_rgb])


def cmd_spectrogram(args):
    data, sr, _ = load_wav(args.wav, start=args.start, dur=args.dur)
    panel1 = render_spec_panel(data, sr, args.width, args.height)
    if args.compare:
        data2, sr2, _ = load_wav(args.compare, start=args.compare_start, dur=args.dur)
        panel2 = render_spec_panel(data2, sr2, args.width, args.height)
        divider = np.full((6, args.width, 3), 200, dtype=np.uint8)
        canvas = np.vstack([panel1, divider, panel2])
    else:
        canvas = panel1
    write_png(args.out, canvas)
    print(f'Saved spectrogram ({canvas.shape[1]}x{canvas.shape[0]}) to {args.out}')


def simple_band_energies(data: np.ndarray, sr: int):
    spec = np.abs(np.fft.rfft(data)) ** 2
    freqs = np.fft.rfftfreq(len(data), 1.0 / sr)
    total = float(np.sum(spec)) + 1e-12
    res = {}
    for k, lo, hi in SIMPLE_BANDS:
        mask = (freqs >= lo) & (freqs < hi)
        res[k] = 100.0 * float(np.sum(spec[mask])) / total
    return res


def cmd_mix(args):
    rows = []
    for path in args.wavs:
        data, sr, _ = load_wav(path, start=args.start, dur=args.dur)
        sf = spectral_features(data, sr)
        bands = simple_band_energies(data, sr)
        rows.append({
            'name': os.path.basename(path),
            'peak_db': sf['peak_db'],
            'rms_db': sf['rms_db'],
            'crest': sf['crest'],
            'centroid': sf['centroid'],
            'bands': bands,
        })

    print(f'{"Stem":<24} {"Peak":>6} {"RMS":>6} {"Crest":>5} {"Cent":>6} {"Sub":>4} {"Low":>4} {"Mid":>4} {"Hi":>4} {"Air":>4}')
    print('-' * 80)
    for r in rows:
        b = r['bands']
        print(
            f'{r["name"]:<24} {r["peak_db"]:6.1f} {r["rms_db"]:6.1f} {r["crest"]:5.1f} {r["centroid"]:5.0f} '
            f'{b["Sub"]:3.0f}% {b["Low"]:3.0f}% {b["Mid"]:3.0f}% {b["High"]:3.0f}% {b["Air"]:3.0f}%'
        )

    print('\nDiagnostics:')
    issues = 0
    for r in rows:
        if r['peak_db'] >= -0.3:
            print(f'  [CLIP] {r["name"]} peaks at {r["peak_db"]:.1f} dBFS')
            issues += 1
    if len(rows) >= 2:
        rms_vals = [r['rms_db'] for r in rows]
        spread = max(rms_vals) - min(rms_vals)
        if spread > 12.0:
            loudest = max(rows, key=lambda r: r['rms_db'])['name']
            quietest = min(rows, key=lambda r: r['rms_db'])['name']
            print(f'  [BALANCE] {quietest} is {spread:.1f} dB quieter (RMS) than {loudest}')
            issues += 1
        low_heavy = [r['name'] for r in rows if r['bands']['Low'] > 35.0]
        if len(low_heavy) >= 2:
            print(f'  [MASKING] Multiple stems have >35% Low (80-300 Hz) energy: {", ".join(low_heavy)}')
            issues += 1
    if issues == 0:
        print('  All stems look balanced with clean headroom.')


def main():
    p = argparse.ArgumentParser(description='Audio analysis toolkit for AI Music Studio')
    sub = p.add_subparsers(dest='cmd', required=True)

    pst = sub.add_parser('structure', help='Scan track timeline, BPM, key, and sections')
    pst.add_argument('wav', help='Input WAV file')
    pst.add_argument('--start', type=float, default=0.0)
    pst.add_argument('--dur', type=float, default=None)
    pst.add_argument('--win', type=float, default=2.0, help='Window size in seconds')
    pst.add_argument('--hop', type=float, default=None, help='Hop size in seconds')
    pst.set_defaults(func=cmd_structure)

    pc = sub.add_parser('compare', help='A/B compare a render against a reference track')
    pc.add_argument('ref', help='Reference WAV file')
    pc.add_argument('render', help='Rendered WAV file')
    pc.add_argument('--ref-start', type=float, default=0.0)
    pc.add_argument('--render-start', type=float, default=0.0)
    pc.add_argument('--dur', type=float, default=8.0)
    pc.set_defaults(func=cmd_compare)

    pm = sub.add_parser('melody', help='Time-series pitch and onset tracker')
    pm.add_argument('wav', help='Input WAV file')
    pm.add_argument('--start', type=float, default=0.0)
    pm.add_argument('--dur', type=float, default=None)
    pm.add_argument('--bpm', type=float, default=None, help='Optional BPM to show beat grid positions')
    pm.add_argument('--hop-ms', type=float, default=20.0)
    pm.add_argument('--min-db', type=float, default=-38.0)
    pm.add_argument('--min-dur-ms', type=float, default=55.0)
    pm.add_argument('--fmin', type=float, default=65.0)
    pm.add_argument('--fmax', type=float, default=1600.0)
    pm.set_defaults(func=cmd_melody)

    ps = sub.add_parser('spectrogram', help='Render waveform + spectrogram PNG (optional A/B compare)')
    ps.add_argument('wav', help='Input WAV file')
    ps.add_argument('-o', '--out', required=True, help='Output PNG path')
    ps.add_argument('--start', type=float, default=0.0)
    ps.add_argument('--dur', type=float, default=None)
    ps.add_argument('--compare', default=None, help='Optional second WAV stacked below for A/B comparison')
    ps.add_argument('--compare-start', type=float, default=0.0)
    ps.add_argument('--width', type=int, default=800)
    ps.add_argument('--height', type=int, default=280)
    ps.set_defaults(func=cmd_spectrogram)

    px = sub.add_parser('mix', help='Compare stems for balance and masking')
    px.add_argument('wavs', nargs='+', help='One or more WAV files')
    px.add_argument('--start', type=float, default=0.0)
    px.add_argument('--dur', type=float, default=None)
    px.set_defaults(func=cmd_mix)

    args = p.parse_args()
    args.func(args)


if __name__ == '__main__':
    main()
