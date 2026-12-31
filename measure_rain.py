# /// script
# dependencies = ["numpy", "scipy"]
# ///
"""Download recordings of rain on different surfaces and measure the sound of single drops.

Usage: uv run measure_rain.py <folder for the downloads>
Prints the spectrum of the whole rain and of drops that stand out, how fast drops fade per band and how many there are.
"""
import concurrent.futures as cf
import itertools
import pathlib
import re
import subprocess
import sys
import urllib.request

import numpy as np
from scipy.signal import butter, find_peaks, sosfilt

D = pathlib.Path(sys.argv[1])
SR, STEP = 44100, 44  # 1 ms steps
EDGES = [100, 200, 400, 700, 1100, 1700, 2600, 4000, 6500, 11000]
REFS = {
    "tent": [("pulswelle", 251233), ("Eelke", 462850), ("dr19", 457594)],
    "metal": [("digifishmusic", 23087), ("cocaine", 611424), ("Sassaby", 771981), ("GregorQuendel", 239939)],
    "car": [("designerschoice", 810478), ("gsparrysound", 752219), ("RoofDog", 79872), ("Filmscore", 516044), ("Borgory", 650775)],
    "window": [("fluctuating_frequency", 752101), ("Cleron", 654435), ("cb9382", 872403)],
    "sill": [("softwalls", 385159), ("fastson", 102684)],
    "roof": [("richwise", 466241), ("shawnjamesseymour", 107187), ("o_ciz", 475468)],
    "leaves": [("acclivity", 28283), ("Borgory", 678435), ("TRP", 715698)],
}


def get(url: str, limit: int | None = None) -> bytes:
    headers = {"User-Agent": "nature-sounds (https://github.com/hummat/nature-sounds)"} | ({"Range": f"bytes=0-{limit - 1}"} if limit else {})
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
    raw = subprocess.run(["ffmpeg", "-v", "error", "-t", "60", "-i", str(path), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    x = np.frombuffer(raw, np.float32).astype(float)
    power = []  # per band and millisecond
    for lo, hi in itertools.pairwise(EDGES):
        y = sosfilt(butter(2, [lo, hi], "bandpass", fs=SR, output="sos"), x) ** 2
        power.append(y[: len(y) // STEP * STEP].reshape(-1, STEP).mean(1))
    p = np.array(power)
    total = 10 * np.log10(p[1:].sum(0) + 1e-14)
    peaks, _ = find_peaks(total, prominence=8, distance=8)
    loud = peaks[(peaks > 20) & (peaks < p.shape[1] - 130)]
    loud = loud[np.argsort(total[loud])[-150:]]
    whole = 10 * np.log10(p.mean(1))
    drops = np.median([p[:, k - 1:k + 4].mean(1) for k in loud], 0)
    floor = np.median(p, 1)
    shape = np.mean([p[:, k - 5:k + 120] / p[:, k - 1:k + 3].mean() for k in loud], 0)
    base = shape[:, 90:].mean(1, keepdims=True)
    course = np.maximum(shape - base, 0)
    fade = []  # ms until a band has lost 10 dB, from its own maximum
    for c in course:
        top = c.argmax()
        below = np.flatnonzero(c[top:] < 0.1 * c[top])
        fade.append(below[0] if len(below) else 99)
    return (f"{len(peaks) / (p.shape[1] / 1000):.0f} distinct drops/s, level spread of peaks 10/50/90 % {row(np.percentile(total[peaks] - np.median(total), [10, 50, 90]))} dB over the median\n"
            f"   whole rain dB  {row(whole - whole.max())}\n   single drop dB {row(10 * np.log10(drops / drops.max()))}\n"
            f"   above floor dB {row(10 * np.log10(drops / floor))}\n   -10 dB after ms{row(fade)}")


print("band edges Hz   ", " ".join(f"{e:5d}" for e in EDGES))
with cf.ThreadPoolExecutor(4) as pool:
    jobs = [(kind, sid, pool.submit(fetch, user, sid)) for kind, refs in REFS.items() for user, sid in refs]
for kind, sid, job in jobs:
    try:
        print(f"{kind} {sid}: {measure(job.result())}", flush=True)
    except (OSError, IndexError, subprocess.CalledProcessError) as error:
        print(f"{kind} {sid}: {error!r}", flush=True)
