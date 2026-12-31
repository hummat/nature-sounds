"""The recordings in recordings.json: downloaded once from Freesound, or from their `url`, decoded and cut to their clean parts."""

import json
import os
import re
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np

RATE = 44100
CACHE = Path.home() / ".cache" / "nature-sounds"
LIST = Path(__file__).with_name("recordings.json")
SLOTS = threading.Semaphore(4)  # at most this many requests to Freesound at once
# Wind and traffic fill many bird recordings below the bird. It is cut off under this pitch in Hz, before scoring and
# before anyone listens.
LOWEST = {
    "greattit": 1800, "chaffinch": 1400, "thrush": 1000, "chiffchaff": 1800, "oriole": 600, "swift": 2000,
    "crane": 300, "curlew": 700, "nightjar": 700, "nightingale": 900, "robin": 1800, "wren": 1800, "skylark": 1600, "creak": 150, "bellied": 300, "snipe": 220, "stork": 300, "dove": 300, "blackcap": 1200, "sparrows": 1200, "jackdaws": 700,
    "bittern": 90, "eagleowl": 200, "hoopoe": 350, "geese": 200,
}


@dataclass
class Recording:
    id: int
    user: str
    sound: str
    parts: list[list[float]]  # [from, to] in seconds
    labels: dict
    note: str
    url: str = ""  # the file itself, for recordings that are not on Freesound
    licence: str = ""
    page: str = ""


def recordings(sound: str | None = None) -> list[Recording]:
    found = [Recording(**entry) for entry in json.loads(LIST.read_text())]
    return [r for r in found if sound in (None, r.sound)]


def _get(url: str, attempt: int = 1) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "nature-sounds (https://github.com/hummat/nature-sounds)"})
    try:
        with SLOTS, urllib.request.urlopen(request, timeout=120) as response:
            return response.read()
    except urllib.error.HTTPError as error:
        if error.code != 429 or attempt == 6:  # 429: too many requests, so wait and ask again
            raise
    time.sleep(15 * attempt)
    return _get(url, attempt + 1)


def path(recording: Recording) -> Path:
    """Where the file of a recording is cached. Those with a `url` are iNaturalist's, whose numbers overlap with Freesound's."""
    if recording.url:
        return CACHE / f"inat{recording.id}{Path(recording.url).suffix}"
    return CACHE / f"{recording.id}.mp3"


def _path(recording: Recording) -> Path:
    """The file of a recording (on Freesound its preview MP3), downloaded if it isn't cached yet."""
    cached = path(recording)
    if cached.exists():
        return cached
    page = recording.page or f"https://freesound.org/people/{urllib.parse.quote(recording.user)}/sounds/{recording.id}/"
    gone = f"recording {recording.id} by {recording.user} ({recording.sound}) has vanished: {page}"
    try:
        if recording.url:
            data = _get(recording.url)
        else:
            found = re.search(r'https://cdn\.freesound\.org/previews/[^"\']+-hq\.mp3', _get(page).decode("utf8", "replace"))
            if not found:
                raise FileNotFoundError(gone)
            data = _get(found[0])
    except urllib.error.HTTPError as error:
        if error.code in (404, 410):
            raise FileNotFoundError(gone) from error
        raise
    CACHE.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=CACHE, suffix=".part")
    with os.fdopen(handle, "wb") as file:
        file.write(data)
    os.replace(temporary, cached)  # never leave half a file under the final name
    return cached


def download(wanted: list[Recording]) -> None:
    """Fetch several recordings ahead of time, four at once."""
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(_path, {r.id: r for r in wanted}.values()))


def clips(recording: Recording) -> list[np.ndarray]:
    """One float32 array (samples, 2) per part."""
    end = max(to for _, to in recording.parts)
    low = LOWEST.get(recording.sound)
    cut = ["-af", f"highpass=f={low},highpass=f={low}"] if low else []  # 24 dB per octave
    command = ["ffmpeg", "-v", "error", "-i", str(_path(recording)), "-t", str(end), *cut, "-f", "f32le", "-ac", "2", "-ar", str(RATE), "-"]
    raw = subprocess.run(command, capture_output=True, check=True).stdout
    sound = np.frombuffer(raw, np.float32).reshape(-1, 2)
    return [sound[round(start * RATE) : round(to * RATE)].copy() for start, to in recording.parts]
