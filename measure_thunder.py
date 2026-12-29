# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy"]
# ///
"""Download recordings of near and distant thunder and measure how the loudness of single peals moves.

Usage: uv run measure_thunder.py <folder for the downloads>   updates "peals" in model.json
Each peal becomes one string per frequency band, with one character for every 30 ms: "#" is silence, each further
character 1 dB louder. The page rolls new thunder from random pieces of them.
"""
import json
import pathlib
import re
import subprocess
import sys
import urllib.request

import numpy as np

SR, STEP, BANDS, LOW, HIGH = 44100, 0.03, 7, 30, 8000
SILENT, LONGEST = 60, 16  # dB, seconds
# only peals that are still recognised as thunder when noise follows their loudness; the last number is the peal in the recording
REFS = {
    "near": [
        ("loganzsound", 840628, 0), ("Fission9", 534023, 0), ("csengeri", 39885, 1), ("TRP", 574416, 0), ("TRP", 717907, 0),
        ("TRP", 717909, 0), ("inchadney", 160770, 0), ("Spennnyyy", 350505, 0), ("BobVoldar", 868957, 0),
    ],
    "far": [
        ("Shuhmi", 855569, 0), ("Shuhmi", 855569, 1), ("Robo9418", 858322, 0), ("Robo9418", 858322, 1), ("TRP", 574386, 0), ("TRP", 574386, 1), ("klankbeeld", 322210, 0),
    ],
}


def get(url: str, limit: int | None = None) -> bytes:
    headers = {"User-Agent": "Mozilla/5.0"} | ({"Range": f"bytes=0-{limit - 1}"} if limit else {})
    return urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60).read()


def load(folder: pathlib.Path, user: str, sid: int) -> np.ndarray:
    path = folder / f"{sid}.mp3"
    if not path.exists():
        page = get(f"https://freesound.org/people/{user}/sounds/{sid}/").decode("utf8", "replace")
        path.write_bytes(get(re.findall(r'https://cdn\.freesound\.org/previews/[^"\']+-hq\.mp3', page)[0], 3_000_000))
    raw = subprocess.run(["ffmpeg", "-v", "error", "-t", "120", "-i", str(path), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True)
    return np.frombuffer(raw.stdout, np.float32)


def powers(x: np.ndarray) -> np.ndarray:
    """Power in every band and step, without the rain and hiss that is always there."""
    n, hop = len(x), round(STEP * SR)
    spectrum, pitch = np.fft.rfft(x), np.log(np.maximum(np.fft.rfftfreq(n, 1 / SR), 1))
    edges = np.log(np.geomspace(LOW, HIGH, BANDS + 1))
    result = []
    for a, b in zip(edges[:-1], edges[1:]):
        band = np.fft.irfft(spectrum * np.cos(np.clip((pitch - (a + b) / 2) / (b - a), -1, 1) * np.pi / 2), n)
        power = (band[: n // hop * hop].reshape(-1, hop) ** 2).mean(1)
        result.append(np.maximum(power - 1.5 * np.percentile(power, 8), 1e-14))
    return np.array(result)


def peals(x: np.ndarray, count: int) -> list[np.ndarray]:
    """The loudest peals in dB, each from its first sound to where it dies away."""
    p = powers(x)
    level = 10 * np.log10(np.convolve(p.sum(0), np.ones(10) / 10, "same"))
    top, found = level.max(), []
    while len(found) < count and level.max() > top - 14:
        peak = int(level.argmax())
        start = peak
        while start > 0 and level[max(0, start - 20) : start].max(initial=-99) > level[peak] - 22 and peak - start < 5 / STEP:
            start -= 1
        end = peak
        while end < len(level) - 1 and level[end : end + 60].max() > level[peak] - 34 and end - start < LONGEST / STEP:
            end += 1
        if end - start > 3 / STEP:
            found.append(10 * np.log10(p[:, start:end]) - level[peak])
        level[start:end] = -200
    return found


if __name__ == "__main__":
    folder = pathlib.Path(sys.argv[1])
    table = {}
    for kind, refs in REFS.items():
        table[kind] = []
        for user, sid, which in refs:
            peal = peals(load(folder, user, sid), which + 1)[which]
            print(f"{kind} {sid}: {peal.shape[1] * STEP:4.1f} s, loudest per band {' '.join(f'{v:4.0f}' for v in peal.max(1))}")
            table[kind].append(["".join(chr(35 + round(v)) for v in np.clip(band + SILENT, 0, SILENT + 12)) for band in peal])
    path = pathlib.Path(__file__).with_name("model.json")
    model = json.loads(path.read_text())
    model["peals"] = table
    path.write_text(json.dumps(model, separators=(",", ":")))
    print(f"{path.stat().st_size / 1024:.0f} KB")
