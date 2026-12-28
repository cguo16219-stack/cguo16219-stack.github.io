# -*- coding: utf-8 -*-
"""CI wrapper: synthesize BGM/SFX into js/audio-data.js, then overlay the real dice clip."""
import os
import re
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import numpy as np  # noqa: E402
import build_audio as ba  # noqa: E402

# The dice clip is sourced from a local recording, not synthesized; overlay it below.
ba.sfx_dice = lambda: np.zeros(2048, dtype=np.float32)
ba.OUT = os.path.join(tempfile.gettempdir(), 'monopoly3d_audio_build')
os.makedirs(ba.OUT, exist_ok=True)
ba.JS_OUT = os.path.join(ROOT, 'js', 'audio-data.js')
ba.main()

dice_path = os.path.join(HERE, 'dice.b64.txt')
with open(dice_path, 'r', encoding='ascii') as f:
    dice_b64 = ''.join(f.read().split())
with open(ba.JS_OUT, 'r', encoding='utf-8') as f:
    js = f.read()
js2, n = re.subn(
    r'("dice"\s*:\s*"data:audio/ogg;base64,)[A-Za-z0-9+/=]+(")',
    lambda m: m.group(1) + dice_b64 + m.group(2),
    js,
    count=1,
)
if n != 1:
    raise SystemExit('dice entry replacement failed')
with open(ba.JS_OUT, 'w', encoding='utf-8', newline='\n') as f:
    f.write(js2)
print('CI audio written:', ba.JS_OUT, os.path.getsize(ba.JS_OUT), 'bytes; dice b64', len(dice_b64))