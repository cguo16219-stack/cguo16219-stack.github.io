# -*- coding: utf-8 -*-
"""Synthesize cartoon-style BGM + SFX for the 3D Monopoly game, export OGG + base64 JS."""
import os
import base64
import numpy as np
import soundfile as sf

SR = 32000
import tempfile
OUT = os.path.join(tempfile.gettempdir(), "monopoly3d_audio_build")
JS_OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "js", "audio-data.js")
os.makedirs(OUT, exist_ok=True)
os.makedirs(os.path.dirname(os.path.abspath(JS_OUT)), exist_ok=True)

rng = np.random.default_rng(11)


def hz(m):
    return 440.0 * (2.0 ** ((m - 69) / 12.0))


def osc(freq, dur, wave="sine", amp=0.3, attack=0.006, release=0.05,
        decay=None, vibrato=0.0, vib_rate=5.0):
    n = max(4, int(dur * SR))
    t = np.arange(n) / SR
    if vibrato > 0:
        fmod = freq * (1.0 + vibrato * np.sin(2 * np.pi * vib_rate * t))
        phase = np.cumsum(2 * np.pi * fmod / SR)
    else:
        phase = 2 * np.pi * freq * t
    if wave == "sine":
        w = np.sin(phase)
    elif wave == "tri":
        w = (2.0 / np.pi) * np.arcsin(np.sin(phase))
    elif wave == "square":
        w = np.tanh(2.6 * np.sin(phase))
    elif wave == "saw":
        w = 2.0 * ((phase / (2 * np.pi)) % 1.0) - 1.0
    else:
        w = np.sin(phase)
    env = np.ones(n, dtype=np.float64)
    na = min(n, max(1, int(attack * SR)))
    nr = min(n, max(1, int(release * SR)))
    env[:na] = np.linspace(0.0, 1.0, na)
    if decay:
        env *= np.exp(-t / decay)
    env[-nr:] *= np.linspace(1.0, 0.0, nr)
    return (w * env * amp).astype(np.float32)


def add_wrap(buf, start, snd, gain=1.0):
    n = len(buf)
    i0 = int(round(start * SR)) % n
    idx = (i0 + np.arange(len(snd))) % n
    np.add.at(buf, idx, snd * gain)


def kick(amp=0.32):
    dur = 0.16
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = 135.0 * np.exp(-t / 0.028) + 46.0
    phase = np.cumsum(2 * np.pi * f / SR)
    env = np.exp(-t / 0.075) * amp
    return (np.sin(phase) * env).astype(np.float32)


def snare(amp=0.13):
    dur = 0.14
    n = int(dur * SR)
    t = np.arange(n) / SR
    w = rng.standard_normal(n)
    w = np.diff(w, prepend=0.0)
    w = w / (np.max(np.abs(w)) + 1e-9)
    return ((w * np.exp(-t / 0.045) + 0.35 * np.sin(2 * np.pi * 185 * t) * np.exp(-t / 0.03)) * amp).astype(np.float32)


def hat(amp=0.045):
    dur = 0.05
    n = int(dur * SR)
    t = np.arange(n) / SR
    w = rng.standard_normal(n)
    w = np.diff(w, prepend=0.0)
    w = w / (np.max(np.abs(w)) + 1e-9)
    return (w * np.exp(-t / 0.014) * amp).astype(np.float32)


CH = {
    "C": dict(root=48, notes=[48, 52, 55], q="M"),
    "Am": dict(root=45, notes=[45, 48, 52], q="m"),
    "F": dict(root=41, notes=[41, 45, 48], q="M"),
    "G": dict(root=43, notes=[43, 47, 50], q="M"),
    "Dm": dict(root=38, notes=[38, 41, 45], q="m"),
    "Bb": dict(root=46, notes=[46, 50, 53], q="M"),
}

PAT_A = [(0, 2, 1), (1, 1, 1), (2, 2, 1), (3, 3, 1), (4, 4, 2), (6, 3, 1), (7, 2, 1)]
PAT_B = [(0, 4, 1), (1, 3, 1), (2, 2, 1), (3, 1, 1), (4, 2, 2), (6, 1, 1), (7, 0, 1)]
PAT_C = [(0, 1, 1), (1, 2, 1), (2, 3, 1), (3, 2, 1), (4, 1, 2), (6, 0, 2)]
PAT_D = [(0, 0, 2), (2, 1, 1), (3, 2, 1), (4, 3, 1), (5, 2, 1), (6, 1, 2)]


def build_bgm(bpm, prog, patterns):
    beat = 60.0 / bpm
    bars = len(prog)
    total_beats = bars * 4
    n = int(round(total_beats * beat * SR))
    buf = np.zeros(n, dtype=np.float32)
    for bi, name in enumerate(prog):
        ch = CH[name]
        root = ch["root"]
        q = ch["q"]
        b0 = bi * 4

        bass = root - 12 if root - 12 >= 36 else root
        add_wrap(buf, (b0 + 0.0) * beat, osc(hz(bass), beat * 0.9, "tri", 0.34, 0.01, 0.08, decay=0.36))
        add_wrap(buf, (b0 + 2.0) * beat, osc(hz(bass), beat * 0.8, "tri", 0.30, 0.01, 0.08, decay=0.32))
        add_wrap(buf, (b0 + 3.5) * beat, osc(hz(bass), beat * 0.4, "tri", 0.20, 0.01, 0.05, decay=0.20))

        for off in (0.5, 1.5, 2.5, 3.5):
            for nm in ch["notes"]:
                add_wrap(buf, (b0 + off) * beat, osc(hz(nm + 12), beat * 0.3, "sine", 0.075, 0.004, 0.04, decay=0.14))

        pat = patterns[bi % len(patterns)]
        scale = [0, 4, 7, 9, 12] if q == "M" else [0, 3, 7, 10, 12]
        for (e, si, d) in pat:
            m = root + 24 + scale[si]
            add_wrap(buf, (b0 + e * 0.5) * beat,
                     osc(hz(m), d * 0.5 * beat * 0.92, "tri", 0.20, 0.008, 0.06, decay=0.28, vibrato=0.004, vib_rate=5.2))

        for b in range(4):
            t = (b0 + b) * beat
            if b in (0, 2):
                add_wrap(buf, t, kick(0.32))
            if b in (1, 3):
                add_wrap(buf, t, snare(0.125))
            add_wrap(buf, t, hat(0.045))
            add_wrap(buf, t + 0.5 * beat, hat(0.028))

    peak = float(np.max(np.abs(buf)))
    if peak > 0.88:
        buf *= (0.88 / peak)
    # soft fade at both ends to avoid clicks on loop boundary
    f = int(0.006 * SR)
    buf[:f] *= np.linspace(0, 1, f)
    buf[-f:] *= np.linspace(1, 0, f)
    return buf


def smooth_env(n, attack, release):
    env = np.ones(n, dtype=np.float64)
    na = min(n, max(1, int(attack * SR)))
    nr = min(n, max(1, int(release * SR)))
    env[:na] *= 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, na))
    env[-nr:] *= 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, nr))
    return env


def pan_stereo(mono, pan=0.0):
    a = (float(pan) + 1.0) * np.pi / 4.0
    return np.stack([mono * np.cos(a), mono * np.sin(a)], axis=1).astype(np.float32)


def add_wrap(buf, start, snd, gain=1.0, pan=0.0):
    n = buf.shape[0]
    i0 = int(round(start * SR)) % n
    idx = (i0 + np.arange(len(snd))) % n
    if buf.ndim == 2:
        if snd.ndim == 1:
            a = (float(pan) + 1.0) * np.pi / 4.0
            np.add.at(buf[:, 0], idx, snd * (gain * np.cos(a)))
            np.add.at(buf[:, 1], idx, snd * (gain * np.sin(a)))
        else:
            np.add.at(buf[:, 0], idx, snd[:, 0] * gain)
            np.add.at(buf[:, 1], idx, snd[:, 1] * gain)
    else:
        if snd.ndim == 2:
            snd = snd.mean(axis=1)
        np.add.at(buf, idx, snd * gain)


# ------------------------------ Instruments ------------------------------

def string_note(midi, dur, amp=0.1, voices=3, attack=0.07, release=0.16,
                vib=0.0038, vib_rate=5.2, harm=7, decay=None, spread=0.55,
                detune=0.004, swell=0.0, phase_seed=0.0):
    """Bowed string ensemble: detuned additive saw-ish voices with slow vibrato, panned wide."""
    n = max(8, int(dur * SR))
    t = np.arange(n) / SR
    env = smooth_env(n, attack, release)
    if decay:
        env *= np.exp(-t / decay)
    if swell:
        env *= 1.0 + swell * np.sin(np.pi * np.clip(t / max(dur, 1e-3), 0, 1))
    L = np.zeros(n, dtype=np.float64)
    R = np.zeros(n, dtype=np.float64)
    base = hz(midi) if isinstance(midi, (int, float)) else float(midi)
    for v in range(voices):
        dt = 0.0 if voices == 1 else detune * (2.0 * v / (voices - 1) - 1.0)
        if voices == 1:
            dt = detune * 0.35
        f0 = base * (1.0 + dt)
        vib_env = np.clip(t / 0.28, 0.0, 1.0) * (0.65 + 0.35 * np.sin(2 * np.pi * (vib_rate * (1 + 0.02 * v)) * t + v * 1.3))
        f = f0 * (1.0 + vib * vib_env * np.sin(2 * np.pi * (vib_rate * (1 + 0.015 * v)) * t + v * 1.7 + phase_seed))
        phase = np.cumsum(2 * np.pi * f / SR) + 0.6 * v + phase_seed
        kmax = min(harm, max(1, int(0.42 * SR / max(f0, 20.0))))
        w = np.zeros(n, dtype=np.float64)
        for k in range(1, kmax + 1):
            w += (1.0 / (k ** 1.28)) * np.sin(k * phase + 0.35 * k * (v + 1))
        # gentle bow swell / hair noise is omitted for clean loops
        w *= amp / np.sqrt(voices) * 0.62
        pan = 0.0 if voices == 1 else spread * (2.0 * v / (voices - 1) - 1.0)
        a = (pan + 1.0) * np.pi / 4.0
        L += w * np.cos(a)
        R += w * np.sin(a)
    envf = env.astype(np.float64)
    return np.stack([L * envf, R * envf], axis=1).astype(np.float32)


def pluck_note(midi, dur, amp=0.08, pan=0.0, decay=0.32, bright=0.45):
    """Warm plucked harp/guitar-ish string."""
    n = max(8, int(dur * SR))
    t = np.arange(n) / SR
    f = hz(midi)
    ph = 2 * np.pi * f * t
    dec = max(0.04, decay)
    w = np.sin(ph) * np.exp(-t / dec)
    w += 0.40 * bright * 2.0 * np.sin(2.004 * ph + 0.4) * np.exp(-t / (dec * 0.55))
    w += 0.22 * bright * 2.0 * np.sin(3.012 * ph + 0.9) * np.exp(-t / (dec * 0.34))
    w += 0.10 * bright * 2.0 * np.sin(4.05 * ph + 1.4) * np.exp(-t / (dec * 0.22))
    env = smooth_env(n, 0.004, min(0.055, dur * 0.35))
    w = w * env * amp
    return pan_stereo(w, pan)


def bass_note(midi, dur, amp=0.24, decay=0.5):
    """Rounded plucked upright bass."""
    n = max(8, int(dur * SR))
    t = np.arange(n) / SR
    f = hz(midi)
    ph = 2 * np.pi * f * t
    w = np.sin(ph) * np.exp(-t / decay)
    w += 0.32 * np.sin(2 * ph + 0.25) * np.exp(-t / (decay * 0.62))
    w += 0.18 * np.sin(3 * ph + 0.5) * np.exp(-t / (decay * 0.4))
    env = smooth_env(n, 0.012, min(0.09, dur * 0.3))
    w = w * env * amp
    return pan_stereo(w, 0.0)


def bell_note(midi, dur=0.7, amp=0.05, pan=0.0):
    """Soft glockenspiel / music-box sparkle."""
    n = max(8, int(dur * SR))
    t = np.arange(n) / SR
    f = hz(midi)
    ph = 2 * np.pi * f * t
    w = np.sin(ph) * np.exp(-t / 0.34)
    w += 0.35 * np.sin(2.76 * ph + 0.2) * np.exp(-t / 0.14)
    w += 0.16 * np.sin(5.4 * ph + 0.6) * np.exp(-t / 0.07)
    env = smooth_env(n, 0.004, min(0.12, dur * 0.4))
    return pan_stereo(w * env * amp, pan)


def celesta_note(midi, dur=1.0, amp=0.13, pan=0.0):
    """Soft warm celesta / electric piano for the calm in-game melody."""
    n = max(8, int(dur * SR))
    t = np.arange(n) / SR
    f = hz(midi)
    ph = 2 * np.pi * f * t
    dec = max(0.55, dur * 0.75)
    w = np.sin(ph) * np.exp(-t / dec)
    w += 0.26 * np.sin(2 * ph + 0.3) * np.exp(-t / (dec * 0.5))
    w += 0.12 * np.sin(3 * ph + 0.6) * np.exp(-t / (dec * 0.32))
    w += 0.07 * np.sin(4.02 * ph + 0.2) * np.exp(-t / (dec * 0.22))
    # subtle tremolo for warmth
    w *= 1.0 + 0.025 * np.sin(2 * np.pi * 4.3 * t + 0.4)
    env = smooth_env(n, 0.006, min(0.18, dur * 0.35))
    return pan_stereo(w * env * amp, pan)


def piano_note(midi, dur=1.0, amp=0.10, pan=0.0, bright=0.5):
    """Light acoustic piano: quick hammer attack, warm decay, a few inharmonic partials."""
    n = max(8, int(dur * SR))
    t = np.arange(n) / SR
    f = hz(midi)
    dec = max(0.38, dur * 0.85)
    w = np.zeros(n, dtype=np.float64)
    # mild inharmonicity makes it read more like a real piano than a sine bell
    partials = [(1, 1.0, 1.0), (2, 0.36 * (0.65 + 0.7 * bright), 0.58),
                (3, 0.17 * bright, 0.40), (4, 0.08 * bright, 0.28),
                (5, 0.045 * bright, 0.20), (6, 0.022 * bright, 0.14)]
    for k, a, dscale in partials:
        inh = np.sqrt(1.0 + 0.00022 * k * k)
        w += a * np.sin(2 * np.pi * f * inh * t + 0.15 * k) * np.exp(-t / (dec * dscale))
    # soft hammer/body thump at the attack, keeps it light and rounded
    w += 0.045 * np.sin(2 * np.pi * min(180.0, f * 0.5) * t) * np.exp(-t / 0.035)
    env = smooth_env(n, 0.0035, min(0.085, dur * 0.28))
    return pan_stereo(w * env * amp, pan)


def warm_pad_note(midi, dur, amp=0.06, attack=0.28, release=0.45, pan=0.0, harm=5):
    n = max(8, int(dur * SR))
    t = np.arange(n) / SR
    f = hz(midi)
    vib = 1.0 + 0.0026 * np.clip(t / 0.5, 0, 1) * np.sin(2 * np.pi * 4.1 * t)
    ph = np.cumsum(2 * np.pi * f * vib / SR)
    w = np.zeros(n, dtype=np.float64)
    for k in range(1, harm + 1):
        w += (1.0 / (k ** 1.55)) * np.sin(k * ph + 0.25 * k)
    env = smooth_env(n, attack, release)
    env *= 0.88 + 0.12 * np.sin(np.pi * np.clip(t / max(dur, 1e-3), 0, 1))
    return pan_stereo(w * env * amp * 0.75, pan)


# ------------------------------ Percussion ------------------------------

def make_perc(seed=99):
    r = np.random.default_rng(seed)
    out = {}

    def _hp_noise(n, hp=2):
        w = r.standard_normal(n)
        for _ in range(hp):
            w = np.diff(w, prepend=0.0)
        return w / (np.max(np.abs(w)) + 1e-9)

    # kick: punchy rounded pop kick
    n = int(0.32 * SR)
    t = np.arange(n) / SR
    f = 48.0 + 150.0 * np.exp(-t / 0.026)
    ph = np.cumsum(2 * np.pi * f / SR)
    w = np.sin(ph) * np.exp(-t / 0.105)
    w += 0.16 * np.sin(2 * np.pi * 180 * t) * np.exp(-t / 0.008)
    w *= smooth_env(n, 0.0015, 0.04)
    out["kick"] = pan_stereo(w.astype(np.float32), 0.0)

    # menu snare: bright but controlled
    n = int(0.22 * SR)
    t = np.arange(n) / SR
    noise = _hp_noise(n, 1)
    w = noise * np.exp(-t / 0.06) * 0.75 + 0.38 * np.sin(2 * np.pi * 190 * t + 0.1) * np.exp(-t / 0.045)
    w += 0.18 * np.sin(2 * np.pi * 330 * t) * np.exp(-t / 0.025)
    w *= smooth_env(n, 0.001, 0.03)
    out["snare"] = pan_stereo(w.astype(np.float32) * 0.62, 0.0)

    # soft brush snare
    n = int(0.28 * SR)
    t = np.arange(n) / SR
    b = _hp_noise(n, 1)
    # soften highs a little with a small moving average
    k = np.ones(6) / 6.0
    b = np.convolve(b, k, mode="same")
    b = b / (np.max(np.abs(b)) + 1e-9)
    w = b * (0.5 - 0.5 * np.cos(np.pi * np.clip(t / 0.016, 0, 1))) * np.exp(-t / 0.085)
    out["brush"] = pan_stereo(w.astype(np.float32) * 0.55, -0.12)

    # closed / open hats
    n = int(0.07 * SR)
    t = np.arange(n) / SR
    w = _hp_noise(n, 2) * np.exp(-t / 0.016) * smooth_env(n, 0.001, 0.015)
    out["hat"] = pan_stereo(w.astype(np.float32), 0.28)
    n = int(0.30 * SR)
    t = np.arange(n) / SR
    w = _hp_noise(n, 2) * np.exp(-t / 0.085) * smooth_env(n, 0.001, 0.05)
    out["hat_open"] = pan_stereo(w.astype(np.float32), 0.28)

    # shaker: soft 16th/8th pulse
    n = int(0.10 * SR)
    t = np.arange(n) / SR
    w = _hp_noise(n, 1) * (0.5 - 0.5 * np.cos(np.pi * np.clip(t / 0.012, 0, 1))) * np.exp(-t / 0.032)
    out["shaker"] = pan_stereo(w.astype(np.float32), -0.33)

    # tambourine: jingle noise + high metallic ring
    n = int(0.22 * SR)
    t = np.arange(n) / SR
    w = _hp_noise(n, 1) * np.exp(-t / 0.048)
    w += 0.18 * np.sin(2 * np.pi * 5200 * t) * np.exp(-t / 0.03)
    w += 0.12 * np.sin(2 * np.pi * 7400 * t + 0.6) * np.exp(-t / 0.024)
    w *= smooth_env(n, 0.002, 0.04)
    out["tamb"] = pan_stereo(w.astype(np.float32) * 0.45, 0.42)

    # clap layer
    n = int(0.24 * SR)
    w = np.zeros(n, dtype=np.float64)
    for off, a in [(0.0, 1.0), (0.013, 0.8), (0.027, 0.65), (0.042, 0.48)]:
        i0 = int(off * SR)
        m = n - i0
        tt = np.arange(m) / SR
        seg = _hp_noise(m, 1) * np.exp(-tt / 0.036) * a
        w[i0:] += seg
    w *= smooth_env(n, 0.001, 0.03)
    out["clap"] = pan_stereo(w.astype(np.float32) * 0.38, -0.08)

    # toms for fills
    for name, f0, dec in [("tom_hi", 170.0, 0.12), ("tom_mid", 135.0, 0.15), ("tom_low", 102.0, 0.18)]:
        n = int(0.34 * SR)
        t = np.arange(n) / SR
        f = f0 * (0.72 + 0.28 * np.exp(-t / 0.05))
        ph = np.cumsum(2 * np.pi * f / SR)
        w = (np.sin(ph) + 0.18 * np.sin(2 * ph + 0.3)) * np.exp(-t / dec) * smooth_env(n, 0.002, 0.05)
        out[name] = pan_stereo(w.astype(np.float32), {"tom_hi": 0.22, "tom_mid": 0.0, "tom_low": -0.25}[name])

    # crash cymbal (uncorrelated stereo wash)
    n = int(1.7 * SR)
    t = np.arange(n) / SR
    L = _hp_noise(n, 1) * np.exp(-t / 0.46)
    R = _hp_noise(n, 1) * np.exp(-t / 0.48)
    env = smooth_env(n, 0.003, 0.2)
    out["crash"] = np.stack([L * env, R * env], axis=1).astype(np.float32) * 0.5
    return out


def make_ir(dur=1.65, decay=0.45, seed=777):
    n = int(dur * SR)
    t = np.arange(n) / SR
    r = np.random.default_rng(seed)
    L = r.standard_normal(n)
    R = r.standard_normal(n)
    k = np.ones(18) / 18.0
    L = np.convolve(L, k, mode="same")
    R = np.convolve(R, k, mode="same")
    # early reflections to give width and a sense of hall
    for d_ms, gl, gr in [(11, 0.65, 0.32), (19, 0.28, 0.55), (29, 0.22, 0.2), (43, 0.1, 0.2)]:
        idx = int(d_ms * 0.001 * SR)
        if idx < n:
            L[idx] += gl * 4.0
            R[idx] += gr * 4.0
    env = np.exp(-t / decay) * (1.0 - np.exp(-t / 0.012))
    ir = np.stack([L * env, R * env], axis=1).astype(np.float64)
    ir -= ir.mean(axis=0, keepdims=True)
    energy = np.sqrt(np.sum(ir ** 2, axis=0, keepdims=True))
    ir /= np.maximum(energy, 1e-9)
    return ir


def circular_reverb(buf, ir, wet=0.2):
    """Stereo convolution reverb folded circularly so note tails wrap seamlessly over the loop."""
    n = buf.shape[0]
    m = ir.shape[0]
    L = 1
    while L < n + m - 1:
        L <<= 1
    out = buf.astype(np.float64).copy()
    for ch in range(2):
        y = np.fft.irfft(np.fft.rfft(buf[:, ch].astype(np.float64), L) * np.fft.rfft(ir[:, ch], L), L)
        y = y[: n + m - 1]
        wetbuf = y[:n].copy()
        wetbuf[: m - 1] += y[n : n + m - 1]
        out[:, ch] += wet * wetbuf
    return out.astype(np.float32)


def soft_limit(buf, knee=0.82, ceiling=0.94):
    """Gentle soft-knee limiter then peak-normalize; keeps string ensemble warm, no hard clipping."""
    x = np.abs(buf).max()
    if x < 1e-6:
        return buf.astype(np.float32)
    # normalize to peak 1 then tanh shape with soft knee
    y = buf / x
    y = np.tanh(y * 1.15) / np.tanh(1.15)
    return (y * ceiling).astype(np.float32)


def loop_edge_fade(buf, ms=6.0):
    f = max(1, int(ms * 0.001 * SR))
    out = buf.copy()
    ramp = np.linspace(0.0, 1.0, f, dtype=np.float32)[:, None]
    out[:f] *= ramp
    out[-f:] *= ramp[::-1]
    return out


# ------------------------------ MENU BGM ------------------------------

MENU_CH = {
    "C": dict(bass=36, fifth=43, notes=[60, 64, 67]),
    "G/B": dict(bass=35, fifth=43, notes=[59, 62, 67]),
    "Am": dict(bass=33, fifth=40, notes=[57, 60, 64]),
    "F": dict(bass=41, fifth=48, notes=[57, 60, 65]),
    "G": dict(bass=43, fifth=50, notes=[59, 62, 67]),
    "Dm": dict(bass=38, fifth=45, notes=[57, 62, 65]),
}

MENU_PROG = ["C", "G/B", "Am", "F", "C", "G", "F", "G",
             "Am", "F", "C", "G", "F", "G", "F", "G"]

# (bar, beat, midi, beats) — lively, singable string melody
MENU_MELODY = [
    (0, 0.0, 76, 1.5), (0, 1.5, 79, 0.5), (0, 2.0, 84, 1.5), (0, 3.5, 79, 0.5),
    (1, 0.0, 74, 1.5), (1, 1.5, 79, 0.5), (1, 2.0, 83, 1.0), (1, 3.0, 81, 0.5), (1, 3.5, 79, 0.5),
    (2, 0.0, 76, 1.0), (2, 1.0, 81, 0.5), (2, 1.5, 84, 0.5), (2, 2.0, 83, 1.0), (2, 3.0, 81, 1.0),
    (3, 0.0, 77, 1.5), (3, 1.5, 81, 0.5), (3, 2.0, 84, 0.5), (3, 2.5, 81, 0.5), (3, 3.0, 79, 0.5), (3, 3.5, 77, 0.5),
    (4, 0.0, 79, 1.0), (4, 1.0, 76, 0.5), (4, 1.5, 79, 0.5), (4, 2.0, 84, 1.5), (4, 3.5, 86, 0.5),
    (5, 0.0, 83, 1.0), (5, 1.0, 79, 0.5), (5, 1.5, 81, 0.5), (5, 2.0, 83, 1.0), (5, 3.0, 86, 1.0),
    (6, 0.0, 84, 0.5), (6, 0.5, 81, 0.5), (6, 1.0, 77, 1.0), (6, 2.0, 81, 0.5), (6, 2.5, 84, 0.5), (6, 3.0, 81, 0.5), (6, 3.5, 79, 0.5),
    (7, 0.0, 79, 1.0), (7, 1.0, 81, 0.5), (7, 1.5, 83, 0.5), (7, 2.0, 86, 1.0), (7, 3.0, 83, 0.5), (7, 3.5, 81, 0.5),
    (8, 0.0, 81, 1.5), (8, 1.5, 84, 0.5), (8, 2.0, 88, 1.5), (8, 3.5, 86, 0.5),
    (9, 0.0, 84, 1.0), (9, 1.0, 81, 1.0), (9, 2.0, 79, 0.5), (9, 2.5, 81, 0.5), (9, 3.0, 84, 1.0),
    (10, 0.0, 88, 0.5), (10, 0.5, 86, 0.5), (10, 1.0, 84, 1.0), (10, 2.0, 79, 1.0), (10, 3.0, 76, 1.0),
    (11, 0.0, 74, 0.5), (11, 0.5, 79, 0.5), (11, 1.0, 83, 1.0), (11, 2.0, 81, 0.5), (11, 2.5, 79, 0.5), (11, 3.0, 86, 0.5), (11, 3.5, 83, 0.5),
    (12, 0.0, 81, 0.5), (12, 0.5, 84, 0.5), (12, 1.0, 89, 1.0), (12, 2.0, 88, 0.5), (12, 2.5, 86, 0.5), (12, 3.0, 84, 0.5), (12, 3.5, 81, 0.5),
    (13, 0.0, 83, 1.0), (13, 1.0, 86, 0.5), (13, 1.5, 83, 0.5), (13, 2.0, 79, 1.0), (13, 3.0, 81, 0.5), (13, 3.5, 83, 0.5),
    (14, 0.0, 84, 1.0), (14, 1.0, 81, 0.5), (14, 1.5, 77, 0.5), (14, 2.0, 79, 1.0), (14, 3.0, 81, 1.0),
    (15, 0.0, 79, 1.5), (15, 1.5, 83, 0.5), (15, 2.0, 86, 1.0), (15, 3.0, 83, 0.5), (15, 3.5, 79, 0.5),
]


def build_menu():
    bpm = 120.0
    beat = 60.0 / bpm
    bars = len(MENU_PROG)
    n = int(round(bars * 4 * beat * SR))
    buf = np.zeros((n, 2), dtype=np.float32)
    ir = make_ir(1.7, 0.48, 777)

    for bi, name in enumerate(MENU_PROG):
        ch = MENU_CH[name]
        b0 = bi * 4

        # 1) string pad: sustained mid-register chord, warm and wide
        for vi, m in enumerate(ch["notes"]):
            dur = 4 * beat * 1.04
            s = string_note(m, dur, amp=0.062, voices=3, attack=0.13, release=0.24,
                            vib=0.0034, vib_rate=5.0, harm=6, swell=0.08,
                            detune=0.004, spread=0.62, phase_seed=bi * 0.37 + vi * 0.6)
            add_wrap(buf, (b0 + 0.0) * beat, s, gain=1.0)

        # 2) rhythmic spiccato strings: eighth-note ostinato low-mid
        ost = [ch["notes"][0] - 12, ch["notes"][2] - 12, ch["notes"][1] - 12, ch["notes"][2] - 12,
               ch["notes"][0] - 12, ch["notes"][2] - 12, ch["notes"][1] - 12, ch["notes"][2] - 12]
        for i in range(8):
            m = ost[i]
            accent = 1.0 if i % 2 == 0 else 0.68
            s = string_note(m, 0.32 * beat, amp=0.092 * accent, voices=2, attack=0.010, release=0.035,
                            vib=0.0, harm=6, decay=0.11, detune=0.003, spread=0.3,
                            phase_seed=bi * 0.5 + i * 0.43)
            add_wrap(buf, (b0 + i * 0.5) * beat, s, gain=1.0)

        # 3) harp / plucked arpeggio (sparkle on eighth notes)
        arp = [ch["notes"][0] + 12, ch["notes"][1] + 12, ch["notes"][2] + 12, ch["notes"][0] + 24,
               ch["notes"][2] + 12, ch["notes"][1] + 12, ch["notes"][2] + 12, ch["notes"][0] + 24]
        for i, m in enumerate(arp):
            pan = -0.38 if i % 2 == 0 else 0.38
            s = pluck_note(m, dur=0.85, amp=0.044 if i % 2 else 0.052, pan=pan, decay=0.30, bright=0.48)
            add_wrap(buf, (b0 + i * 0.5) * beat, s, gain=1.0)

        # 4) bass: bouncy bass line
        bass = ch["bass"]
        fifth = ch["fifth"]
        for off, m, dur, amp in [(0.0, bass, 1.50, 0.18), (1.5, fifth, 0.48, 0.11),
                                  (2.0, bass, 1.45, 0.16), (3.5, fifth, 0.48, 0.10)]:
            s = bass_note(m, dur * beat, amp=amp, decay=0.55)
            add_wrap(buf, (b0 + off) * beat, s, gain=1.0)

        # 5) drums: section-dependent groove
        perc = PERC
        kick_beats = [0.0, 2.0]
        if bi in (3, 7, 11, 15):
            kick_beats.append(3.5)
        if 4 <= bi <= 7:
            kick_beats = [0.0, 1.5, 2.0]
        if 8 <= bi <= 11:
            kick_beats = [0.0, 1.5, 2.0, 3.5]
        if 12 <= bi <= 15:
            kick_beats = [0.0, 1.5, 2.0, 2.75, 3.5] if bi != 15 else [0.0, 1.5, 2.0]
        for kb in kick_beats:
            add_wrap(buf, (b0 + kb) * beat, perc["kick"], gain=0.27 * (1.0 if kb in (0.0, 2.0) else 0.78))
        # snare / clap on 2 and 4
        for sb in (1.0, 3.0):
            add_wrap(buf, (b0 + sb) * beat, perc["snare"], gain=0.24)
        if 8 <= bi <= 15:
            for sb in (1.0, 3.0):
                add_wrap(buf, (b0 + sb) * beat, perc["clap"], gain=0.15)
        # closed hats 16ths with gentle accents
        for step in range(16):
            if step % 4 == 0:
                g = 0.095
            elif step % 4 == 2:
                g = 0.082
            else:
                g = 0.050
            # open hat lift at beat 3.5 in second half
            if bi >= 4 and step == 14:
                add_wrap(buf, (b0 + step * 0.25) * beat, perc["hat_open"], gain=0.13)
            else:
                add_wrap(buf, (b0 + step * 0.25) * beat, perc["hat"], gain=g)
        # tambourine on backbeats plus light syncopation
        for tb, g in [(1.0, 0.105), (3.0, 0.105), (0.75, 0.050), (2.75, 0.055)]:
            add_wrap(buf, (b0 + tb) * beat, perc["tamb"], gain=g)
        # soft shaker on offbeat 16ths
        for step in range(16):
            if step % 4 in (1, 3):
                add_wrap(buf, (b0 + step * 0.25) * beat, perc["shaker"], gain=0.072)

        # crash at section starts
        if bi in (0, 4, 8, 12):
            add_wrap(buf, (b0 + 0.0) * beat, perc["crash"], gain=0.105 if bi == 0 else 0.085)

        # fills into next sections / loop
        if bi in (3, 7, 11, 15):
            if bi == 15:
                fill = [(2.75, "tom_hi", 0.12), (3.0, "tom_hi", 0.15), (3.25, "tom_mid", 0.17),
                        (3.5, "tom_mid", 0.18), (3.75, "tom_low", 0.22)]
            elif bi == 11:
                fill = [(3.0, "tom_hi", 0.14), (3.25, "tom_mid", 0.16), (3.5, "tom_mid", 0.17), (3.75, "tom_low", 0.2)]
            else:
                fill = [(3.25, "tom_mid", 0.13), (3.5, "tom_hi", 0.14), (3.75, "tom_low", 0.17)]
            for fb, tn, fg in fill:
                add_wrap(buf, (b0 + fb) * beat, perc[tn], gain=fg)

    # 6) melody: lead violin ensemble + octave-below viola + soft glock doubling
    for (bar, bt, midi, d) in MENU_MELODY:
        t0 = (bar * 4 + bt) * beat
        dur = d * beat * 0.98
        s = string_note(midi, dur + 0.09, amp=0.195, voices=2, attack=0.030, release=0.075,
                        vib=0.0050, vib_rate=5.4, harm=8, swell=0.05, detune=0.004,
                        spread=0.25, phase_seed=bar * 0.4 + bt)
        add_wrap(buf, t0, s, gain=1.0)
        s2 = string_note(midi - 12, dur + 0.11, amp=0.072, voices=1, attack=0.050, release=0.09,
                         vib=0.0040, vib_rate=5.0, harm=5, detune=0.0025, spread=0.0,
                         phase_seed=bar * 0.3 + bt + 0.8)
        add_wrap(buf, t0 + 0.004, s2, gain=1.0)
        if d >= 1.0:
            gl = bell_note(midi + 12, dur=0.65, amp=0.036, pan=0.22 if bt % 1 else -0.22)
            add_wrap(buf, t0 + 0.01, gl, gain=1.0)

    # high string counter line in the second half (adds lift)
    for bi in range(8, 16):
        ch = MENU_CH[MENU_PROG[bi]]
        top = ch["notes"][2] + 12
        s = string_note(top, 4 * beat * 1.02, amp=0.028, voices=2, attack=0.18, release=0.28,
                        vib=0.0038, vib_rate=5.1, harm=5, swell=0.16, spread=0.5,
                        phase_seed=bi * 0.41)
        add_wrap(buf, bi * 4 * beat, s, gain=1.0)

    # 7) stereo hall reverb + gentle limiting
    buf = circular_reverb(buf, ir, wet=0.21)
    buf = soft_limit(buf, ceiling=0.92)
    buf = loop_edge_fade(buf) * 0.86
    return buf


# ------------------------------ GAME BGM ------------------------------

GAME_CH = {
    "F": dict(bass=41, pad=[53, 57, 60, 64], arp=[65, 69, 72, 76]),     # Fmaj7
    "Dm": dict(bass=38, pad=[50, 53, 57, 60], arp=[62, 65, 69, 74]),    # Dm7
    "Bb": dict(bass=34, pad=[46, 50, 53, 57], arp=[58, 62, 65, 69]),    # Bbmaj7
    "C": dict(bass=36, pad=[48, 52, 55, 60], arp=[60, 64, 67, 72]),     # Cadd9-ish
    "Am": dict(bass=33, pad=[45, 48, 52, 55], arp=[57, 60, 64, 69]),    # Am7
    "Gm": dict(bass=43, pad=[43, 46, 50, 53], arp=[55, 58, 62, 67]),    # Gm7
}

GAME_PROG = ["F", "Dm", "Bb", "C", "Am", "Dm", "Bb", "C",
             "F", "Dm", "Bb", "C", "Dm", "Bb", "C", "F"]

GAME_MELODY = [
    (0, 0.0, 72, 1.0), (0, 1.0, 74, 0.5), (0, 1.5, 72, 0.5), (0, 2.0, 69, 1.0), (0, 3.0, 72, 1.0),
    (1, 0.0, 74, 1.0), (1, 1.0, 77, 0.5), (1, 1.5, 74, 0.5), (1, 2.0, 72, 1.0), (1, 3.0, 69, 1.0),
    (2, 0.0, 77, 1.0), (2, 1.0, 74, 0.5), (2, 1.5, 72, 0.5), (2, 2.0, 70, 1.0), (2, 3.0, 72, 1.0),
    (3, 0.0, 67, 1.0), (3, 1.0, 69, 0.5), (3, 1.5, 72, 0.5), (3, 2.0, 76, 1.0), (3, 3.0, 74, 1.0),
    (4, 0.0, 72, 0.5), (4, 0.5, 76, 0.5), (4, 1.0, 72, 1.0), (4, 2.0, 69, 1.0), (4, 3.0, 72, 1.0),
    (5, 0.0, 77, 0.5), (5, 0.5, 76, 0.5), (5, 1.0, 74, 1.0), (5, 2.0, 72, 1.0), (5, 3.0, 69, 0.5), (5, 3.5, 72, 0.5),
    (6, 0.0, 70, 0.5), (6, 0.5, 74, 0.5), (6, 1.0, 77, 1.0), (6, 2.0, 74, 1.0), (6, 3.0, 72, 1.0),
    (7, 0.0, 76, 1.0), (7, 1.0, 74, 0.5), (7, 1.5, 72, 0.5), (7, 2.0, 72, 1.0), (7, 3.0, 74, 1.0),
    (8, 0.0, 69, 0.5), (8, 0.5, 72, 0.5), (8, 1.0, 77, 1.0), (8, 2.0, 76, 0.5), (8, 2.5, 72, 0.5), (8, 3.0, 69, 1.0),
    (9, 0.0, 69, 0.5), (9, 0.5, 72, 0.5), (9, 1.0, 74, 1.0), (9, 2.0, 77, 1.0), (9, 3.0, 76, 1.0),
    (10, 0.0, 74, 1.0), (10, 1.0, 70, 0.5), (10, 1.5, 74, 0.5), (10, 2.0, 77, 1.0), (10, 3.0, 74, 1.0),
    (11, 0.0, 67, 1.0), (11, 1.0, 69, 0.5), (11, 1.5, 72, 0.5), (11, 2.0, 76, 1.0), (11, 3.0, 74, 1.0),
    (12, 0.0, 74, 0.5), (12, 0.5, 72, 0.5), (12, 1.0, 69, 1.0), (12, 2.0, 72, 0.5), (12, 2.5, 74, 0.5), (12, 3.0, 77, 1.0),
    (13, 0.0, 74, 0.5), (13, 0.5, 72, 0.5), (13, 1.0, 70, 1.0), (13, 2.0, 74, 1.0), (13, 3.0, 72, 0.5), (13, 3.5, 70, 0.5),
    (14, 0.0, 69, 0.5), (14, 0.5, 72, 0.5), (14, 1.0, 76, 1.0), (14, 2.0, 74, 0.5), (14, 2.5, 72, 0.5), (14, 3.0, 69, 1.0),
    (15, 0.0, 72, 0.5), (15, 0.5, 69, 0.5), (15, 1.0, 65, 1.0), (15, 2.0, 69, 0.5), (15, 2.5, 72, 0.5), (15, 3.0, 77, 1.0),
]


def build_game():
    # 轻快的小镇漫游感：108 BPM，拨弦八分律动 + 跳跃贝斯 + 轻巧鼓组，不做得沉重
    bpm = 108.0
    beat = 60.0 / bpm
    bars = len(GAME_PROG)
    n = int(round(bars * 4 * beat * SR))
    buf = np.zeros((n, 2), dtype=np.float32)
    ir = make_ir(1.75, 0.48, 888)

    perc = PERC
    # 小巧木鱼/木块音色，用在反拍点缀
    wt = np.arange(int(0.06 * SR)) / SR
    wd = (np.sin(2 * np.pi * 1180 * wt) * 0.72 + np.sin(2 * np.pi * 1940 * wt) * 0.24) * np.exp(-wt / 0.013)
    wd *= smooth_env(len(wt), 0.0008, 0.014)
    wood = pan_stereo((wd * 0.55).astype(np.float32), 0.22)

    for bi, name in enumerate(GAME_PROG):
        ch = GAME_CH[name]
        b0 = bi * 4

        # 清透的弦乐铺底，短一些、轻一些
        for vi, m in enumerate(ch["pad"]):
            dur = 4 * beat * 1.02
            s = string_note(m, dur, amp=0.018, voices=3, attack=0.20, release=0.30,
                            vib=0.0026, vib_rate=4.8, harm=5, swell=0.10,
                            detune=0.0032, spread=0.66, phase_seed=bi * 0.57 + vi * 0.8)
            add_wrap(buf, (b0 + 0.0) * beat, s, gain=1.0)

        # 少量暖垫胶水，不闷
        for vi, m in enumerate(ch["pad"][:2]):
            s = warm_pad_note(m, 4 * beat * 1.02, amp=0.014, attack=0.24, release=0.28,
                              pan=(-0.28 if vi % 2 else 0.28), harm=4)
            add_wrap(buf, (b0 + 0.0) * beat, s, gain=1.0)

        # 高音弦乐空气感，收薄
        top = ch["pad"][-1] + 12
        s = string_note(top, 4 * beat * 1.02, amp=0.011, voices=2, attack=0.22, release=0.28,
                        vib=0.0028, vib_rate=4.9, harm=5, swell=0.14, spread=0.70,
                        phase_seed=bi * 0.63 + 0.4)
        add_wrap(buf, bi * 4 * beat, s, gain=1.0)

        # 八分音符拨弦/竖琴分解，带一点左右跳动
        arp = ch["arp"]
        for i, idx in enumerate([0, 1, 2, 3, 2, 3, 2, 1]):
            m = arp[idx]
            pan = -0.36 + 0.72 * ((i * 3) % 8) / 7.0
            g = 0.033 if i % 2 == 0 else 0.022
            s = pluck_note(m, dur=0.85, amp=g, pan=pan, decay=0.38, bright=0.42)
            add_wrap(buf, (b0 + i * 0.5) * beat, s, gain=1.0)

        # 反拍轻拨和弦，带一点“小跑”的弹性
        for off, gain in [(1.5, 0.55), (3.5, 0.42)]:
            for ci, m in enumerate(ch["arp"][1:4]):
                s = pluck_note(m, dur=0.42, amp=0.017 * gain, pan=(-0.18 if ci % 2 else 0.18),
                               decay=0.16, bright=0.46)
                add_wrap(buf, (b0 + off) * beat, s, gain=1.0)

        # 远景小铃铛点缀
        s = bell_note(arp[3] + 12, dur=0.62, amp=0.015, pan=0.34)
        add_wrap(buf, (b0 + 2.5) * beat, s, gain=1.0)

        # 跳跃拨弦贝斯：根音—弱起—五度—反拍
        for off, dur_b, semi, amp_b, dec_b in [
            (0.0, 1.15, 0, 0.155, 0.52),
            (1.5, 0.46, 0, 0.088, 0.38),
            (2.0, 1.05, 7, 0.118, 0.48),
            (3.5, 0.46, 7, 0.072, 0.36),
        ]:
            s = bass_note(ch["bass"] + semi, dur_b * beat, amp=amp_b, decay=dec_b)
            add_wrap(buf, (b0 + off) * beat, s, gain=1.0)

        # 轻快鼓组：弹跳 kick + 轻 snare/clap + 沙锤八分 + 铃鼓/木块点缀
        add_wrap(buf, (b0 + 0.0) * beat, perc["kick"], gain=0.185)
        add_wrap(buf, (b0 + 1.5) * beat, perc["kick"], gain=0.080)
        add_wrap(buf, (b0 + 2.0) * beat, perc["kick"], gain=0.140)
        add_wrap(buf, (b0 + 3.5) * beat, perc["kick"], gain=0.062)
        for sb, sg in [(1.0, 0.105), (3.0, 0.115)]:
            add_wrap(buf, (b0 + sb) * beat, perc["snare"], gain=sg)
            add_wrap(buf, (b0 + sb) * beat, perc["clap"], gain=0.050)
        for step in range(8):
            g = 0.074 if step % 2 == 0 else 0.040
            add_wrap(buf, (b0 + step * 0.5) * beat, perc["shaker"], gain=g)
        for hb, hg in [(0.5, 0.042), (1.5, 0.036), (2.5, 0.042), (3.5, 0.036)]:
            add_wrap(buf, (b0 + hb) * beat, perc["hat"], gain=hg)
        add_wrap(buf, (b0 + 1.0) * beat, perc["tamb"], gain=0.042)
        add_wrap(buf, (b0 + 3.0) * beat, perc["tamb"], gain=0.052)
        add_wrap(buf, (b0 + 2.5) * beat, wood, gain=0.040)

        # 间歇性钢琴伴奏：每 4 小节只出现 2 小节，轻巧反拍和弦 + 少量左手根音，保持空气感
        if bi % 4 in (2, 3):
            # left hand: soft root on beats 1 and 3
            for off, dur_b, amp_p in [(0.0, 0.78, 0.052), (2.0, 0.66, 0.038)]:
                p = piano_note(ch["bass"] + 12, dur_b * beat, amp=amp_p, pan=-0.10, bright=0.36)
                add_wrap(buf, (b0 + off) * beat, p, gain=1.0)
            # right hand: short offbeat chords, like a light skipping comp
            for off in (0.5, 1.5, 2.5, 3.5):
                chord_notes = ch["pad"][1:4]
                for ci, m in enumerate(chord_notes):
                    p = piano_note(m, 0.34 * beat, amp=0.031, pan=0.08 + 0.04 * ci, bright=0.46)
                    add_wrap(buf, (b0 + off) * beat, p, gain=1.0)
            # every second piano bar adds a tiny descending pickup into the next phrase
            if bi % 4 == 3:
                for pi, m in enumerate(reversed(ch["arp"][1:4])):
                    p = piano_note(m + 12, 0.25 * beat, amp=0.027, pan=0.16, bright=0.44)
                    add_wrap(buf, (b0 + 3.0 + pi * 0.25) * beat, p, gain=1.0)

    # 钢片琴主旋律 + 轻弦乐影子，并把旋律做一点八度拨弦点缀
    for (bar, bt, midi, d) in GAME_MELODY:
        t0 = (bar * 4 + bt) * beat
        dur = d * beat * 1.02
        s = celesta_note(midi, dur=dur + 0.18, amp=0.140, pan=0.10)
        add_wrap(buf, t0, s, gain=1.0)
        sh = string_note(midi, dur + 0.10, amp=0.026, voices=1, attack=0.05, release=0.10,
                         vib=0.0032, vib_rate=5.0, harm=5, spread=0.0, phase_seed=bar * 0.4 + bt)
        add_wrap(buf, t0, sh, gain=1.0)
        if bt % 1.0 == 0.0:
            pd = pluck_note(midi - 12, dur=0.55, amp=0.021, pan=-0.16, decay=0.30, bright=0.40)
            add_wrap(buf, t0, pd, gain=1.0)

    buf = circular_reverb(buf, ir, wet=0.19)
    buf = soft_limit(buf, ceiling=0.90)
    buf = loop_edge_fade(buf) * 0.66
    return buf

PERC = make_perc(99)


def normalize(buf, peak_target=0.86):
    peak = float(np.max(np.abs(buf)))
    if peak > 1e-6:
        buf = buf * (peak_target / peak)
    return buf.astype(np.float32)


# ------------------------------ SFX ------------------------------

def sfx_click():
    dur = 0.085
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = 1550 * np.exp(-t / 0.025) + 760
    phase = np.cumsum(2 * np.pi * f / SR)
    w = np.sin(phase) * np.exp(-t / 0.016)
    w += 0.22 * np.sin(2.4 * phase) * np.exp(-t / 0.006)
    return normalize(w, 0.8)


def sfx_step():
    dur = 0.11
    n = int(dur * SR)
    t = np.arange(n) / SR
    p = 2 * np.pi * 640 * t
    w = (np.sin(p) + 0.35 * np.sin(2.01 * p) + 0.15 * np.sin(3.0 * p)) * np.exp(-t / 0.045)
    return normalize(w, 0.75)


def sfx_dice():
    """真实骰子落桌录音（sounddino 免费音效：2 枚骰子掷在桌面上的连续碰撞声）
    裁掉首尾静音，保持原始音高与节奏（清脆的真实骰子声，不变调、不拉伸），重采样到 32k。"""
    src = os.path.join(os.path.dirname(OUT), "dice_cand", "p_2cubes_15.mp3")
    raw, sr = sf.read(src, always_2d=True)
    mono = raw.mean(axis=1).astype(np.float64)
    a = int(0.132 * sr)      # 第一下碰撞在 0.15s，前面留 18ms 预卷
    b = int(1.040 * sr)      # 尾巴收到最后几下轻微弹跳
    seg = mono[a:b].copy()
    # 去直流 + 首尾淡入淡出
    seg -= np.mean(seg)
    na = int(0.003 * sr)
    nb = int(0.026 * sr)
    seg[:na] *= np.linspace(0.0, 1.0, na)
    seg[-nb:] *= np.linspace(1.0, 0.0, nb) ** 1.4
    # 44.1k -> 32k（直接重采样，不变速不变调）
    n3 = int(round(len(seg) * SR / float(sr)))
    out = np.interp(np.linspace(0.0, len(seg) - 1.0, n3), np.arange(len(seg)), seg).astype(np.float32)
    return normalize(out, 0.88)


def sfx_buy():
    dur = 0.72
    buf = np.zeros(int(dur * SR), dtype=np.float32)
    notes = [(84, 0.0), (88, 0.07), (91, 0.145), (96, 0.22)]
    for m, t0 in notes:
        s1 = osc(hz(m), 0.34, "sine", 0.34, 0.004, 0.05, decay=0.1)
        s2 = osc(hz(m * 2), 0.2, "sine", 0.08, 0.003, 0.04, decay=0.06)
        i0 = int(t0 * SR)
        for s in (s1, s2):
            i1 = min(len(buf), i0 + len(s))
            buf[i0:i1] += s[: i1 - i0]
    # 金币亮片感：用几颗很短的清脆高音代替噪声嘶声
    for k, (m, t0) in enumerate([(112, 0.02), (116, 0.10), (108, 0.17), (119, 0.24)]):
        s = osc(hz(m), 0.16, "sine", 0.16, 0.002, 0.05, decay=0.045)
        i0 = int(t0 * SR)
        i1 = min(len(buf), i0 + len(s))
        if i1 > i0:
            buf[i0:i1] += s[: i1 - i0]
    return normalize(buf, 0.82)


def sfx_rent():
    dur = 0.56
    buf = np.zeros(int(dur * SR), dtype=np.float32)
    notes = [(79, 0.0), (76, 0.09), (72, 0.18)]
    for m, t0 in notes:
        s = osc(hz(m), 0.28, "tri", 0.30, 0.004, 0.05, decay=0.1)
        i0 = int(t0 * SR)
        i1 = min(len(buf), i0 + len(s))
        buf[i0:i1] += s[: i1 - i0]
    thud = osc(95, 0.18, "sine", 0.3, 0.004, 0.03, decay=0.05)
    i1 = min(len(buf), len(thud))
    buf[:i1] += thud[:i1]
    return normalize(buf, 0.82)


def sfx_card():
    """抽卡：极短的一下纸牌弹响 + 上行小铃音（不用持续噪声）"""
    dur = 0.42
    n = int(dur * SR)
    buf = np.zeros(n, dtype=np.float32)
    t = np.arange(n) / SR
    # 纸牌弹响（很短的低通噪声脉冲，只 28ms）
    nb = int(0.028 * SR)
    tb = np.arange(nb) / SR
    ns = rng.standard_normal(nb)
    ns = np.convolve(ns, np.ones(10) / 10.0, mode="same")  # 低通变柔
    ns = ns / (np.max(np.abs(ns)) + 1e-9)
    buf[:nb] += (ns * np.exp(-tb / 0.006) * 0.5).astype(np.float32)
    # 上行铃音 C6 -> G6 -> C7
    for m, t0 in [(84, 0.03), (91, 0.115), (96, 0.19)]:
        s = osc(hz(m), 0.24, "sine", 0.26, 0.003, 0.06, decay=0.075)
        s2 = osc(hz(m * 2), 0.12, "sine", 0.06, 0.002, 0.04, decay=0.035)
        i0 = int(t0 * SR)
        for ss in (s, s2):
            i1 = min(n, i0 + len(ss))
            if i1 > i0:
                buf[i0:i1] += ss[: i1 - i0]
    return normalize(buf, 0.78)


def sfx_reveal():
    """抽卡揭示：翻牌瞬间的竖琴上行琶音 + 温暖底垫 + 星光铃音（纯正弦/tri，无噪声）"""
    dur = 1.08
    n = int(dur * SR)
    buf = np.zeros(n, dtype=np.float32)
    # 上行琶音 G5 C6 E6 G6 C7
    for m, t0 in [(79, 0.0), (84, 0.055), (88, 0.11), (91, 0.168), (96, 0.228)]:
        s1 = osc(hz(m), 0.46, "sine", 0.26, 0.003, 0.09, decay=0.15)
        s2 = osc(hz(m * 2), 0.22, "sine", 0.06, 0.002, 0.06, decay=0.065)
        i0 = int(t0 * SR)
        for s in (s1, s2):
            i1 = min(n, i0 + len(s))
            if i1 > i0:
                buf[i0:i1] += s[: i1 - i0]
    # 温暖和弦底垫（C add9）缓慢铺开
    for m, t0, d, a in [(60, 0.2, 0.8, 0.11), (64, 0.22, 0.76, 0.09), (67, 0.24, 0.74, 0.09), (74, 0.26, 0.7, 0.08)]:
        s = osc(hz(m), d, "tri", a, 0.06, 0.38, decay=0.5, vibrato=0.004, vib_rate=5.2)
        i0 = int(t0 * SR)
        i1 = min(n, i0 + len(s))
        if i1 > i0:
            buf[i0:i1] += s[: i1 - i0]
    # 星光点缀：短促清脆的高频小铃音
    for m, t0 in [(108, 0.30), (103, 0.40), (112, 0.50), (107, 0.62), (115, 0.74), (110, 0.87)]:
        s = osc(hz(m), 0.18, "sine", 0.11, 0.002, 0.06, decay=0.06)
        i0 = int(t0 * SR)
        i1 = min(n, i0 + len(s))
        if i1 > i0:
            buf[i0:i1] += s[: i1 - i0]
    return normalize(buf, 0.82)


def sfx_punish():
    """惩罚提示（柔和版）：温和的下行小提示音 + 柔软低八度垫音，不用刺耳方波"""
    dur = 0.60
    buf = np.zeros(int(dur * SR), dtype=np.float32)
    seq = [(76, 0.0, 0.20), (72, 0.17, 0.36)]   # E5 -> C5
    for m, t0, d in seq:
        s1 = osc(hz(m), d, "tri", 0.26, 0.014, 0.12, decay=0.15, vibrato=0.004, vib_rate=5.2)
        s2 = osc(hz(m - 12), d, "sine", 0.15, 0.014, 0.12, decay=0.20)
        i0 = int(t0 * SR)
        for s in (s1, s2):
            i1 = min(len(buf), i0 + len(s))
            if i1 > i0:
                buf[i0:i1] += s[: i1 - i0]
    return normalize(buf, 0.70)


def sfx_giveup():
    """放弃惩罚：圆润的两声下行『啵—啵』，无方波、无噪声，柔和低沉"""
    dur = 0.50
    buf = np.zeros(int(dur * SR), dtype=np.float32)
    for m, t0, d in [(67, 0.0, 0.18), (62, 0.14, 0.32)]:   # G4 -> D4
        s1 = osc(hz(m), d, "sine", 0.30, 0.012, 0.10, decay=0.12)
        s2 = osc(hz(m) * 2, d, "tri", 0.05, 0.012, 0.10, decay=0.07)
        i0 = int(t0 * SR)
        for s in (s1, s2):
            i1 = min(len(buf), i0 + len(s))
            if i1 > i0:
                buf[i0:i1] += s[: i1 - i0]
    return normalize(buf, 0.68)


def sfx_jail():
    """入狱：俏皮的『哇哇』下行小三音（三角波）+ 轻柔关门闷响，避免刺耳"""
    dur = 1.05
    buf = np.zeros(int(dur * SR), dtype=np.float32)
    for m, t0, d in [(64, 0.0, 0.22), (60, 0.20, 0.22), (55, 0.40, 0.48)]:   # E4 -> C4 -> G3
        s1 = osc(hz(m), d, "tri", 0.30, 0.020, 0.12, decay=0.24, vibrato=0.010, vib_rate=5.0)
        s2 = osc(hz(m - 12), d, "sine", 0.16, 0.020, 0.14, decay=0.24)
        i0 = int(t0 * SR)
        for s in (s1, s2):
            i1 = min(len(buf), i0 + len(s))
            if i1 > i0:
                buf[i0:i1] += s[: i1 - i0]
    thud = osc(116, 0.18, "sine", 0.26, 0.006, 0.06, decay=0.055)
    i0 = int(0.56 * SR)
    i1 = min(len(buf), i0 + len(thud))
    buf[i0:i1] += thud[: i1 - i0]
    return normalize(buf, 0.72)


def sfx_item():
    """获得道具卡：清脆的魔法水晶上行琶音（纯正弦，无噪声）"""
    dur = 0.86
    buf = np.zeros(int(dur * SR), dtype=np.float32)
    for m, t0 in [(88, 0.0), (92, 0.06), (95, 0.12), (100, 0.18), (104, 0.26)]:
        s1 = osc(hz(m), 0.36, "sine", 0.22, 0.003, 0.09, decay=0.11)
        s2 = osc(hz(m) * 2, 0.18, "sine", 0.05, 0.002, 0.06, decay=0.055)
        i0 = int(t0 * SR)
        for s in (s1, s2):
            i1 = min(len(buf), i0 + len(s))
            if i1 > i0:
                buf[i0:i1] += s[: i1 - i0]
    return normalize(buf, 0.78)


def sfx_bankrupt():
    dur = 1.45
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = 330 * np.exp(-t / 0.55) + 82
    phase = np.cumsum(2 * np.pi * f / SR)
    w = 2.0 * ((phase / (2 * np.pi)) % 1.0) - 1.0
    w = np.tanh(w * 1.4) * np.exp(-t / 0.7) * 0.55
    boom = np.sin(2 * np.pi * 55 * t) * np.exp(-t / 0.2) * 0.5
    return normalize(w + boom, 0.82)


def sfx_win():
    dur = 2.0
    buf = np.zeros(int(dur * SR), dtype=np.float32)
    seq = [(72, 0.0, 0.16), (76, 0.13, 0.16), (79, 0.26, 0.16), (84, 0.39, 0.3)]
    for m, t0, d in seq:
        s = osc(hz(m), d, "tri", 0.30, 0.005, 0.06, decay=0.2)
        i0 = int(t0 * SR)
        i1 = min(len(buf), i0 + len(s))
        buf[i0:i1] += s[: i1 - i0]
    chord_t = 0.62
    for m in (72, 76, 79, 84, 88):
        s = osc(hz(m), 1.3, "tri", 0.16, 0.01, 0.25, decay=0.55, vibrato=0.005, vib_rate=5.5)
        i0 = int(chord_t * SR)
        i1 = min(len(buf), i0 + len(s))
        buf[i0:i1] += s[: i1 - i0]
    # sparkle
    for k in range(10):
        tt = 0.5 + k * 0.11
        m = rng.choice([96, 100, 103, 108, 91, 98])
        s = osc(hz(m), 0.14, "sine", 0.09, 0.002, 0.04, decay=0.05)
        i0 = int(tt * SR)
        i1 = min(len(buf), i0 + len(s))
        if i1 > i0:
            buf[i0:i1] += s[: i1 - i0]
    return normalize(buf, 0.86)


def sfx_start():
    dur = 1.15
    buf = np.zeros(int(dur * SR), dtype=np.float32)
    seq = [(72, 0.0), (76, 0.085), (79, 0.17), (84, 0.255), (88, 0.34)]
    for m, t0 in seq:
        s = osc(hz(m), 0.3, "tri", 0.30, 0.004, 0.06, decay=0.12)
        i0 = int(t0 * SR)
        i1 = min(len(buf), i0 + len(s))
        buf[i0:i1] += s[: i1 - i0]
    # final ding
    ding = osc(hz(96), 0.62, "sine", 0.28, 0.004, 0.25, decay=0.22, vibrato=0.006, vib_rate=5.0)
    i0 = int(0.5 * SR)
    i1 = min(len(buf), i0 + len(ding))
    buf[i0:i1] += ding[: i1 - i0]
    return normalize(buf, 0.84)


def main():
    items = {}
    items["bgm_menu"] = build_menu()
    items["bgm_game"] = build_game()
    items["click"] = sfx_click()
    items["step"] = sfx_step()
    items["dice"] = sfx_dice()
    items["buy"] = sfx_buy()
    items["rent"] = sfx_rent()
    items["card"] = sfx_card()
    items["reveal"] = sfx_reveal()
    items["punish"] = sfx_punish()
    items["giveup"] = sfx_giveup()
    items["jail"] = sfx_jail()
    items["item"] = sfx_item()
    items["bankrupt"] = sfx_bankrupt()
    items["win"] = sfx_win()
    items["start"] = sfx_start()

    js_lines = ["// Auto-generated audio assets (base64 OGG, synthesized offline).\n",
                "window.AUDIO_DATA = {\n"]
    for name, data in items.items():
        path = os.path.join(OUT, name + ".ogg")
        channels = 1 if getattr(data, "ndim", 1) == 1 else int(data.shape[1])
        with sf.SoundFile(path, mode="w", samplerate=SR, channels=channels, format="OGG", subtype="VORBIS") as f:
            for i in range(0, len(data), 4096):
                f.write(data[i:i + 4096])
        with open(path, "rb") as f:
            raw = f.read()
        b64 = base64.b64encode(raw).decode("ascii")
        js_lines.append('  "%s": "data:audio/ogg;base64,%s",\n' % (name, b64))
        print("%-10s %.2fs  ogg=%6d bytes  peak=%.2f" % (name, len(data) / SR, len(raw), float(np.max(np.abs(data)))))
    js_lines.append("};\n")
    with open(JS_OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write("".join(js_lines))
    print("JS written:", JS_OUT, os.path.getsize(JS_OUT), "bytes")


if __name__ == "__main__":
    main()