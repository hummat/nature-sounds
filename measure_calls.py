# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy", "scipy"]
# ///
"""Measure single animal calls: how pitch and loudness move, and how strong the overtones are.

uv run measure_calls.py <directory for the downloads> [animals]   updates "calls" in model.json

The page rebuilds the calls from these numbers alone, with new variations every time.
"""

import json
import pathlib
import re
import subprocess
import sys
import urllib.request

import numpy as np
from scipy.ndimage import median_filter
from scipy.signal import find_peaks

POINTS = 16
# recording, lowest and highest pitch, shortest and longest call in seconds, how many calls, overtones, part of the recording, dB from the peak to the ends of a call
SOURCES = {
    "pigeon": ("Garuda1982/556323", 330, 620, 0.12, 0.9, 11, 2, (0, 12), 18),
    "toad": ("acclivity/13543", 900, 1500, 0.05, 0.4, 6, 2, (0, 60), 18),
    "raven": ("EcosuMaia/790261", 180, 420, 0.12, 0.7, 6, 10, (0, 17), 18),
    "gull": ("Sandy-Ogilvie/818829", 480, 860, 0.2, 1.0, 12, 8, (0, 139), 14),
}
RATE, HOP, SIZE = 16000, 80, 1024
# Whales sing many kinds of calls, often close to other sounds, so each was picked by eye from the spectrogram: recording,
# from and to in seconds, lowest and highest pitch, window (short for fast calls).
WHALE_POINTS, WHALE_OVERTONES = 24, 12
WHALES: dict[str, list[tuple[str, float, float, int, int, int]]] = {
    "grunt": [
        ("listeningtowhales/325289", 4.25, 4.7, 50, 120, 1024),
        ("listeningtowhales/325289", 7.6, 8.15, 60, 130, 1024),
        ("listeningtowhales/325289", 20.6, 21.05, 50, 110, 1024),
        ("listeningtowhales/322000", 72.28, 72.75, 80, 135, 1024),
    ],
    "moan": [
        ("MBARI_MARS/448984", 182.9, 183.95, 170, 270, 2048),
        ("MBARI_MARS/448984", 162.7, 163.3, 170, 290, 2048),
        ("listeningtowhales/325289", 33.19, 33.85, 110, 420, 1024),
        ("listeningtowhales/325289", 4.72, 5.45, 110, 420, 1024),
    ],
    "whoop": [
        ("MBARI_MARS/448984", 136.45, 137.35, 90, 450, 1024),
        ("listeningtowhales/322000", 16.4, 16.98, 90, 450, 1024),
        ("listeningtowhales/325289", 11.8, 12.55, 110, 420, 1024),
        ("MBARI_MARS/448984", 335.95, 336.25, 170, 420, 1024),
    ],
    "glide": [
        ("listeningtowhales/322000", 106.7, 109.25, 300, 600, 2048),
        ("listeningtowhales/322000", 31.1, 33.4, 320, 600, 2048),
        ("listeningtowhales/321386", 79.2, 81.7, 330, 620, 2048),
        ("listeningtowhales/321497", 289.9, 291.3, 190, 450, 2048),
    ],
    "cry": [
        ("listeningtowhales/324386", 372.95, 373.9, 220, 500, 1024),
        ("listeningtowhales/324386", 461.45, 462.35, 220, 950, 1024),
        ("listeningtowhales/324386", 520.8, 522.73, 230, 650, 1024),
        ("listeningtowhales/326532", 159.45, 160.3, 450, 800, 1024),
    ],
}
# One more kind: wails, long held tones with a quick rise and a fall, picked automatically like the calls in SOURCES.
WAILS = ("listeningtowhales/321497", 90, 900, 0.5, 4.0, 14, WHALE_OVERTONES, (120, 277), 18)


def audio(folder: pathlib.Path, source: str, part: tuple[float, float]) -> np.ndarray:
    user, number = source.split("/")
    path = folder / f"{number}.mp3"
    if not path.exists():
        head = {"User-Agent": "Mozilla/5.0"}
        page = urllib.request.urlopen(urllib.request.Request(f"https://freesound.org/people/{user}/sounds/{number}/", headers=head)).read().decode("utf8", "replace")
        link = re.findall(r"https://cdn\.freesound\.org/previews/[^\"']+-hq\.mp3", page)[0]
        path.write_bytes(urllib.request.urlopen(urllib.request.Request(link, headers=head)).read())
    cut = ["-ss", str(part[0]), "-t", str(part[1] - part[0])]
    raw = subprocess.run(["ffmpeg", "-v", "error", *cut, "-i", str(path), "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"], capture_output=True, check=True)
    return np.frombuffer(raw.stdout, np.float32)


def trace(sound: np.ndarray, low: float, high: float, overtones: int, size: int | None = None) -> tuple[np.ndarray, np.ndarray]:
    """Pitch and power of each overtone for every 5 ms, from windows of `size` samples."""
    size = size or (SIZE if low > 300 else 2 * SIZE)
    pad = 4 * size
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(sound, size // 2), size)[::HOP]
    power = np.abs(np.fft.rfft(frames * np.hanning(size), pad)) ** 2 / size**2
    power = np.maximum(power - np.percentile(power, 20, axis=0), 1e-14)  # what is always there is not the animal
    width = RATE / pad
    pitches = np.geomspace(low, high, 120)
    at = lambda f: power[:, np.minimum(np.round(f / width).astype(int), power.shape[1] - 1)]
    score = np.sum([np.log(at(pitches * k) + 1e-9) / k**0.7 for k in range(1, min(overtones, 5) + 1)], axis=0)
    # the best path that does not jump
    jump = 12 * np.abs(np.subtract.outer(np.arange(120), np.arange(120)) / 120) ** 1.0
    best, back = score[0], []
    for row in score[1:]:
        options = best[:, None] - 4 * jump
        back.append(options.argmax(0))
        best = options.max(0) + row
    path = [int(best.argmax())]
    for step in reversed(back):
        path.append(int(step[path[-1]]))
    pitch = median_filter(pitches[np.array(path[::-1])], 5)
    reach = max(1, round(0.03 * low / width))
    rows = np.arange(len(pitch))
    tone = np.stack([sum(power[rows, np.minimum(np.round(pitch * k / width).astype(int) + d, power.shape[1] - 1)] for d in range(-reach, reach + 1)) for k in range(1, overtones + 1)], 1)
    return pitch, tone


def loudness(tone: np.ndarray) -> np.ndarray:
    """dB of all overtones together, smoothed over 35 ms."""
    return 10 * np.log10(np.convolve(tone.sum(1), np.ones(7) / 7, "same") + 1e-13)


def curves(pitch: np.ndarray, tone: np.ndarray, loud: np.ndarray, a: int, b: int, points: int) -> dict:
    """What the page needs of the call from frame `a` to `b`."""
    x = np.linspace(a, b, points)
    parts = 10 * np.log10(tone[a : b + 1].sum(0) / tone[a : b + 1].sum(0).max() + 1e-6)
    return {
        "seconds": round((b - a) * HOP / RATE, 3),
        "pitch": [round(float(v)) for v in np.interp(x, np.arange(len(pitch)), pitch)],
        "level": [round(float(v)) for v in np.maximum(-30, np.interp(x, np.arange(len(loud)), loud) - loud[a : b + 1].max())],
        "overtones": [round(float(v)) for v in parts],
    }


def picked(folder: pathlib.Path, source: str, start: float, end: float, low: float, high: float, size: int) -> dict:
    """The call between `start` and `end`, down to 18 dB under its peak. Three seconds around it show what is always there."""
    pitch, tone = trace(audio(folder, source, (start - 3, end + 3)), low, high, WHALE_OVERTONES, size)
    loud = loudness(tone)
    first = round(3 * RATE / HOP)
    inside = loud[first : first + round((end - start) * RATE / HOP)]
    heard = first + np.flatnonzero(inside > inside.max() - 18)
    call = curves(pitch, tone, loud, int(heard[0]), int(heard[-1]), WHALE_POINTS)
    return {"at": round(start - 3 + heard[0] * HOP / RATE, 2), **call, "overtones": audible(call["overtones"])}


def audible(overtones: list[int]) -> list[int]:
    """Without the last ones 40 dB under the strongest: they can't be heard, and each costs the page time."""
    return overtones[: max(n for n, db in enumerate(overtones) if db > -40) + 1]


def calls(sound: np.ndarray, low: float, high: float, shortest: float, longest: float, count: int, overtones: int, depth: float) -> list[dict]:
    pitch, tone = trace(sound, low, high, overtones)
    loud = loudness(tone)
    found = []
    for peak in find_peaks(loud, distance=int(shortest * RATE / HOP))[0]:
        a = b = peak
        while a > 0 and loud[a - 1] > loud[peak] - depth:
            a -= 1
        while b < len(loud) - 1 and loud[b + 1] > loud[peak] - depth:
            b += 1
        span = (b - a) * HOP / RATE
        if shortest <= span <= longest and loud[peak] == loud[a : b + 1].max() and not any(a < e and b > s for s, e, _ in found):
            found.append((a, b, loud[peak]))
    found = sorted(sorted(found, key=lambda c: -c[2])[:count])
    most = max(c[2] for c in found)
    return [{"at": round(a * HOP / RATE, 2), **curves(pitch, tone, loud, a, b, POINTS), "loud": round(float(top - most))} for a, b, top in found]


if __name__ == "__main__":
    folder = pathlib.Path(sys.argv[1])
    only = sys.argv[2:]
    goal = pathlib.Path(__file__).with_name("model.json")
    model = json.loads(goal.read_text())
    table = {kind: found for kind, found in model.get("calls", {}).items() if kind in SOURCES or kind == "whale"}
    for kind, (source, low, high, shortest, longest, count, overtones, part, depth) in SOURCES.items():
        if only and kind not in only:
            continue
        table[kind] = calls(audio(folder, source, part), low, high, shortest, longest, count, overtones, depth)
        print(kind)
        for c in table[kind]:
            print(f"  {c['at']:6.2f} s {c['seconds']:.2f} s  {c['pitch']}  {c['level']}  over {c['overtones']}  {c['loud']} dB")
    if not only or "whale" in only:
        table["whale"] = {kind: [picked(folder, *row) for row in rows] for kind, rows in WHALES.items()}
        source, low, high, shortest, longest, count, overtones, part, depth = WAILS
        table["whale"]["wail"] = [c | {"overtones": audible(c["overtones"])} for c in calls(audio(folder, source, part), low, high, shortest, longest, count, overtones, depth)]
        for kind, found in table["whale"].items():
            for c in found:
                print(f"{kind} {c['at']:7.2f} s {c['seconds']:.2f} s  {c['pitch']}  {c['level']}  over {c['overtones']}")
    goal.write_text(json.dumps(model | {"calls": table}, separators=(",", ":")))
