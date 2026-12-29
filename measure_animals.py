# /// script
# dependencies = ["numpy"]
# ///
"""Download animal references and measure their notes: pitch, length, gaps, sweeps and grouping.

Usage: uv run measure_animals.py <folder for the downloads>
Prints the 10th/50th/90th percentile of each value; the numbers in Engine.setupAnimals and Engine.animals follow them.
"""
import concurrent.futures as cf
import itertools
import pathlib
import re
import subprocess
import sys
import urllib.request

import numpy as np

D = pathlib.Path(sys.argv[1])
SR, N, HOP = 44100, 1024, 110  # 2.5 ms steps
REFS = {
    "cricket": ((2500, 9000), 0.012, [("Otterbahn", 253447), ("fran_marenco", 853972), ("TRP", 568820)]),
    "blackbird": ((1000, 8000), 0.06, [("Kinoton", 393517), ("richwise", 811988), ("reinsamba", 98741), ("Sacha.Julien", 725332)]),
    "cuckoo": ((450, 900), 0.1, [("Nordliecht", 855951), ("RTB45", 234921)]),
    "pigeon": ((300, 700), 0.15, [("acclivity", 20472), ("squashy555", 319512)]),
    "loon": ((600, 1100), 0.1, [("nicStage", 432603), ("laurent", 120325)]),
    "owl": ((400, 1400), 0.15, [("sean.townsend", 202917), ("Patrick_Corra", 745208)]),
    "woodpecker": ((400, 3500), 0.03, [("Walking.With.Microphones", 556136), ("naturenotesuk", 428146)]),
    "frog": ((200, 5000), 0.03, [("JanRou", 738078), ("reinsamba", 17970)]),
    "wolf": ((180, 1400), 0.3, [("Sacha.Julien", 762242), ("betchkal", 500646)]),
}


def get(url: str, limit: int | None = None) -> bytes:
    headers = {"User-Agent": "Mozilla/5.0"} | ({"Range": f"bytes=0-{limit - 1}"} if limit else {})
    return urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60).read()


def fetch(user: str, sid: int) -> pathlib.Path:
    path = D / f"{sid}.mp3"
    if not path.exists():
        page = get(f"https://freesound.org/people/{user}/sounds/{sid}/").decode("utf8", "replace")
        path.write_bytes(get(re.findall(r'https://cdn\.freesound\.org/previews/[^"\']+-hq\.mp3', page)[0], 4_000_000))
    return path


def q(x) -> str:
    return "/".join(f"{v:.3g}" for v in np.percentile(x, [10, 50, 90])) if len(x) else "-"


def measure(path: pathlib.Path, band: tuple[int, int], join: float) -> str:
    raw = subprocess.run(["ffmpeg", "-v", "error", "-t", "120", "-i", str(path), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=False).stdout
    x = np.frombuffer(raw, np.float32)
    frames = np.lib.stride_tricks.sliding_window_view(x, N)[::HOP]
    freq = np.fft.rfftfreq(4 * N, 1 / SR)
    keep = (freq > band[0]) & (freq < band[1])
    level, pitch = np.empty(len(frames)), np.empty(len(frames))
    for i in range(0, len(frames), 4000):
        s = np.abs(np.fft.rfft(frames[i:i + 4000] * np.hanning(N), 4 * N))[:, keep] ** 2
        level[i:i + 4000], pitch[i:i + 4000] = s.max(1), freq[keep][s.argmax(1)]
    db = 10 * np.log10(level + 1e-12)
    floor, top = np.percentile(db, 20), np.percentile(db, 99.5)
    on = db > max(floor + 8, top - 22)
    edges = np.flatnonzero(np.diff(np.r_[0, on, 0]))
    notes = [(a, b) for a, b in edges.reshape(-1, 2) if b - a >= 2]
    if len(notes) < 3:
        return f"too few notes (range {top - floor:.0f} dB)"
    step = HOP / SR
    a, b = np.array(notes).T
    length, gap = (b - a) * step, (a[1:] - b[:-1]) * step
    cut = np.r_[0, np.flatnonzero(gap > max(join * 3, 0.03)) + 1, len(a)]
    size = np.diff(cut)
    phrase = [(b[e - 1] - a[s]) * step for s, e in itertools.pairwise(cut)]
    rest = [(a[s] - b[s - 1]) * step for s in cut[1:-1]]
    mid = np.array([np.median(pitch[s:e]) for s, e in notes])
    sweep = np.array([12 * np.log2(np.median(pitch[e - 1 - (e - s) // 4:e]) / np.median(pitch[s:s + 1 + (e - s) // 4])) for s, e in notes])
    peak = np.array([db[s:e].max() for s, e in notes])
    return (f"{len(x) / SR:.0f}s, {len(notes)} notes, over background {top - floor:.0f} dB\n"
            f"   pitch Hz {q(mid)} | note ms {q(1000 * length)} | gap in group ms {q(1000 * gap[gap <= max(join * 3, 0.03)])}\n"
            f"   sweep semitones {q(sweep)} | step to next note st {q(np.abs(12 * np.log2(mid[1:] / mid[:-1])))} | level spread dB {q(peak - peak.max())}\n"
            f"   notes per group {q(size)} | group s {q(phrase)} | rest s {q(rest)}")


jobs = [(kind, user, sid) for kind, (_, _, refs) in REFS.items() for user, sid in refs]
with cf.ThreadPoolExecutor(4) as pool:
    paths = [pool.submit(fetch, user, sid) for _, user, sid in jobs]
for (kind, user, sid), job in zip(jobs, paths):
    try:
        print(f"{kind} {sid} {user}: {measure(job.result(), *REFS[kind][:2])}", flush=True)
    except (OSError, IndexError) as error:
        print(f"{kind} {sid} {user}: {error!r}", flush=True)
