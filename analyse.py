# /// script
# dependencies = ["numpy"]
# ///
"""Reduce reference recordings to one general frequency description per sound: model.json.

Usage: uv run analyse.py <directory with <freesound id>.mp3>
Only averages and typical spreads over the recordings are written; no audio and no single recording's profile.
The table of the waves in model.json is from an earlier run: a new one shifts its colour by up to 1.4 dB.
"""
import itertools
import json
import pathlib
import subprocess
import sys

import numpy as np

D = pathlib.Path(sys.argv[1])
SR, N, HOP = 44100, 2048, 512
FPS = SR / HOP
BANDS, LEVELS, COMPS, MODS = 32, 10, 6, 12
# the recordings of each sound and their shares of the average; all CC0 or CC BY
REFS = {
    # in the shares that give the spectrum this sound has had from the start
    "wind": {724100: 0.35, 84735: 0.21, 463562: 0.19, 454092: 0.14, 215414: 0.11},
    "waves": dict.fromkeys([705548, 197714, 510236], 1),
    "rain": dict.fromkeys([169031, 416227, 825592], 1),
}
# These winds are gustier than the sound has always been: the strength of its flutter is scaled back to what it was.
FLUTTER = {"wind": 0.45}
SMOOTH = {"wind": 3.0, "waves": 1.0, "rain": 3.0}  # seconds

WIN = np.sqrt(np.hanning(N + 1)[:-1]).astype(np.float32)
FREQ = np.fft.rfftfreq(N, 1 / SR)
LOGF = np.log(np.maximum(FREQ, 1))
EDGES = np.geomspace(50, 15000, BANDS + 1)
CENTRES = np.sqrt(EDGES[1:] * EDGES[:-1])
MOD_EDGES = np.geomspace(0.1, 12, MODS + 1)
WEIGHTS = np.stack([np.interp(LOGF, np.log(CENTRES), row) for row in np.eye(BANDS)])
WEIGHTS[:, FREQ < 40] = 0
WEIGHTS /= WEIGHTS.sum(1, keepdims=True)
# shared smooth basis across bands, so tables from different recordings can be averaged
BASIS = np.cos(np.pi * (np.arange(BANDS)[:, None] + 0.5) * np.arange(COMPS) / BANDS)
BASIS /= np.linalg.norm(BASIS, axis=0)


def load(path):
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-ac", "2", "-ar", str(SR), "-f", "f32le", "-"],
        capture_output=True, check=True,
    ).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2)


def band_stats(x):
    """Band levels in dB (time x band) and left/right coherence per band."""
    n = (len(x) - N) // HOP
    power = np.empty((n, BANDS))
    cross, left, right = (np.zeros(len(FREQ)) for _ in range(3))
    for a in range(0, n, 2000):
        idx = np.arange(a, min(a + 2000, n))[:, None] * HOP + np.arange(N)
        s = np.fft.rfft(x[idx] * WIN[None, :, None], axis=1)
        p = np.abs(s) ** 2
        power[a : a + 2000] = p.mean(2) @ WEIGHTS.T
        cross += (s[..., 0] * s[..., 1].conj()).real.sum(0)
        left += p[..., 0].sum(0)
        right += p[..., 1].sum(0)
    power = np.apply_along_axis(np.convolve, 0, power, np.ones(8) / 8, "same")
    coherence = (WEIGHTS @ cross) / np.sqrt((WEIGHTS @ left) * (WEIGHTS @ right) + 1e-20)
    return 10 * np.log10(power + 1e-14), np.clip(coherence, 0, 1)


def slow(v, seconds):
    w = np.hanning(int(seconds * FPS) | 1)
    return np.convolve(np.pad(v, len(w) // 2, mode="edge"), w / w.sum(), "valid")


def intensity(db, kind):
    return slow(db[:, CENTRES > 150].mean(1), SMOOTH[kind])  # ignores microphone rumble


def mod_power(z):
    spec = np.abs(np.fft.rfft(z - z.mean(0), axis=0)) ** 2 * 2 / len(z) ** 2
    f = np.fft.rfftfreq(len(z), 1 / FPS)
    return np.stack([spec[(f >= lo) & (f < hi)].sum(0) for lo, hi in itertools.pairwise(MOD_EDGES)])


def analyse(x, kind, flicker):
    db, coherence = band_stats(x)
    level = intensity(db, kind)
    knots = np.quantile(level, np.linspace(0.03, 0.97, LEVELS))
    nearest = np.abs(level[:, None] - knots).argmin(1)
    colour = np.stack([db[nearest == k].mean(0) for k in range(LEVELS)])
    residual = db - np.stack([np.interp(level, knots, colour[:, b]) for b in range(BANDS)], 1)
    mods = np.maximum(mod_power(residual @ BASIS) - flicker, 0)
    return {
        "colour": colour - colour[:, CENTRES > 150].mean(),
        "mods": mods, "coherence": coherence,
    }


def generalise(tables, shares):
    """One description for the sound: averages, plus how far tone colour typically strays from them."""
    shares = np.array(shares) / np.sum(shares)
    mean = lambda key: np.average([t[key] for t in tables], 0, shares)
    shapes = np.array([t["colour"].mean(0) for t in tables]) @ BASIS
    spread = np.sqrt(shares @ (shapes - shares @ shapes) ** 2 / (1 - (shares**2).sum()))
    spread[0] = 0  # overall loudness, not colour
    return {"colour": mean("colour"), "spread": spread, "mods": mean("mods"), "coherence": mean("coherence")}


noise_db, _ = band_stats(np.random.default_rng(0).standard_normal((60 * SR, 2)).astype(np.float32))
flicker = mod_power((noise_db - noise_db.mean(0)) @ BASIS)
model = {}
for kind, ids in REFS.items():
    tables = [analyse(load(D / f"{sid}.mp3"), kind, flicker) for sid in ids]
    model[kind] = generalise(tables, list(ids.values()))
    model[kind]["mods"] *= FLUTTER.get(kind, 1)
    print(f"{kind}: {len(ids)} recordings, tone spread {np.round(model[kind]['spread'], 1)}")
path = pathlib.Path(__file__).with_name("model.json")
model |= {key: value for key, value in json.loads(path.read_text()).items() if key == "calls"}  # from measure_calls.py
path.write_text(json.dumps(model, separators=(",", ":"), default=lambda a: np.round(a, 2).tolist()))
print(f"{path}: {path.stat().st_size / 1024:.0f} KB")
