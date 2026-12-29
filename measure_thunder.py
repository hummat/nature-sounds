# /// script
# dependencies = ["numpy", "scipy"]
# ///
"""Download recordings of near and distant thunder and measure single claps.

Usage: uv run measure_thunder.py <folder for the downloads>
Prints for the loudest clap of each recording: spectrum in its first moment and later, how fast it starts, how long it
lasts and how strongly its loudness jumps around.
"""
import concurrent.futures as cf
import itertools
import pathlib
import re
import subprocess
import sys
import urllib.request

import numpy as np
from scipy.signal import butter, sosfilt

D = pathlib.Path(sys.argv[1])
SR, STEP = 44100, 441  # 10 ms steps
EDGES = [20, 40, 80, 160, 320, 640, 1280, 2560, 5120, 10240]
REFS = {
    "near": [("loganzsound", 840628), ("Fission9", 534023), ("TRP", 574412), ("csengeri", 39885), ("foad", 243614)],
    "far": [("Shuhmi", 855569), ("Robo9418", 858322), ("TRP", 574386), ("dobroide", 352574), ("BlueDelta", 367702)],
}


def get(url: str, limit: int | None = None) -> bytes:
    headers = {"User-Agent": "Mozilla/5.0"} | ({"Range": f"bytes=0-{limit - 1}"} if limit else {})
    return urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60).read()


def fetch(user: str, sid: int) -> pathlib.Path:
    path = D / f"{sid}.mp3"
    if not path.exists():
        page = get(f"https://freesound.org/people/{user}/sounds/{sid}/").decode("utf8", "replace")
        path.write_bytes(get(re.findall(r'https://cdn\.freesound\.org/previews/[^"\']+-hq\.mp3', page)[0], 3_000_000))
    return path


def row(values) -> str:
    return " ".join(f"{v:5.0f}" for v in values)


def measure(path: pathlib.Path) -> str:
    raw = subprocess.run(["ffmpeg", "-v", "error", "-t", "120", "-i", str(path), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    x = np.frombuffer(raw, np.float32).astype(float)
    power = []  # per band and 10 ms
    for lo, hi in itertools.pairwise(EDGES):
        y = sosfilt(butter(2, [lo, hi], "bandpass", fs=SR, output="sos"), x) ** 2
        power.append(y[: len(y) // STEP * STEP].reshape(-1, STEP).mean(1))
    p = np.array(power)
    p = np.maximum(p - np.percentile(p, 10, axis=1, keepdims=True), 0) + 1e-14  # without the rain
    total = p.sum(0)
    level = 10 * np.log10(np.convolve(total, np.ones(10) / 10, "same"))
    top = int(level.argmax())
    start = top
    while start > 0 and level[max(0, start - 40):start].max() > level[top] - 25:  # the clap begins after 0.4 s of quiet
        start -= 1
    after = level[top:]
    last = [int(np.flatnonzero(after > level[top] - drop).max()) / 100 for drop in (10, 20, 30)]
    centre = np.cumsum(total[start:start + 1500])
    half = np.searchsorted(centre, [0.5 * centre[-1], 0.9 * centre[-1]]) / 100
    spectrum = [10 * np.log10(p[:, a:b].mean(1)) for a, b in ((top - 5, top + 25), (top + 200, top + 500))]
    fine = 10 * np.log10(total[top:top + 300] + 1e-14)
    return (f"start to loudest {(top - start) / 100:.2f} s, above -10/-20/-30 dB until {last} s, half/90% of the energy after {half} s, "
            f"jumps {np.std(fine - np.convolve(fine, np.ones(50) / 50, 'same')):.1f} dB\n"
            f"   loudest moment {row(spectrum[0] - spectrum[0].max())}\n   2-5 s later    {row(spectrum[1] - spectrum[0].max())}")


print("band edges Hz      ", " ".join(f"{e:5d}" for e in EDGES))
with cf.ThreadPoolExecutor(4) as pool:
    jobs = [(kind, sid, pool.submit(fetch, user, sid)) for kind, refs in REFS.items() for user, sid in refs]
for kind, sid, job in jobs:
    try:
        print(f"{kind} {sid}: {measure(job.result())}", flush=True)
    except (OSError, IndexError, ValueError, subprocess.CalledProcessError) as error:
        print(f"{kind} {sid}: {error!r}", flush=True)
