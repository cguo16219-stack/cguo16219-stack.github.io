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
    items["bgm_menu"] = build_bgm(122, ["C", "Am", "F", "G", "C", "Am", "Dm", "G",
                                         "F", "C", "Dm", "G", "F", "G", "C", "G"],
                                   [PAT_A, PAT_B, PAT_C, PAT_D])
    items["bgm_game"] = build_bgm(110, ["F", "Dm", "Bb", "C", "F", "Dm", "Bb", "C",
                                         "Bb", "F", "Dm", "C", "Bb", "C", "F", "C"],
                                   [PAT_C, PAT_A, PAT_D, PAT_B])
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
        with sf.SoundFile(path, mode="w", samplerate=SR, channels=1, format="OGG", subtype="VORBIS") as f:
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