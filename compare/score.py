"""How close a clip is to real recordings of the same sound.

Statistics of the sound as the ear splits it up, after McDermott and Simoncelli 2011 (Neuron 71, 926): about 30
bands, the envelope of each, and what those do over time and with one another. Added to these: how peaky each band
signal is, how bands start together, how tonal the sound is, and for events their course in time.

Which of these matter is learned from all recordings in recordings.json, textures and events apart: a kernel ridge
regression from the statistics to the sound, with imitations of every recording as examples of no sound at all. The
imitations are noise with the clip's spectrum (textures), the clip backwards (events) and noise with the clip's
spectrogram. A clip's distance to a sound is 1 minus what the regression gives that sound.

A description maps each kind of statistic to its values and "w.<kind>" to how much each value can be heard (0..1).
A band that cannot be heard, or that drowns in the recording's background, counts as an average one. Loudness does
not change a description.
"""

import multiprocessing
import os
import pickle
import tempfile
import threading
from collections.abc import Callable
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from functools import cache, cached_property, lru_cache
from hashlib import blake2b, sha1
from pathlib import Path
from typing import IO

import numpy as np
import sounds
from scipy import fft, ndimage
from sounds import CACHE, Recording, clips, download, path, recordings

RATE = 44100
ENV_RATE = 400
EVENTS = frozenset(
    ["thunder", "bees", "blackbirds", "cuckoo", "pigeon", "woodpecker", "loon", "owl", "raven", "gulls", "crickets", "frogs", "toads", "wolves", "cowbells", "whales", "deer", "seals", "creak",
     "greattit", "chaffinch", "thrush", "chiffchaff", "oriole", "swift", "crane", "curlew", "nightjar", "nightingale", "robin", "wren", "skylark",
     "bellied", "snipe", "stork",
     "dove", "blackcap", "sparrows", "jackdaws", "bittern", "eagleowl", "hoopoe", "geese"]
)
CORES = min(8, len(os.sched_getaffinity(0)))
PARTS = 4  # parts of one recording that are used
NEAREST = 2  # the groups of a score compare with this many of the closest recordings
BANDS = 30
LOW, HIGH = 40.0, 12000.0
# level differences below the loudest band that no longer count, after weighting for hearing
RANGE = 10 ** (-45 / 10)
SILENCE = 1e-14  # -140 dB, only there so that silent clips give numbers
APART = 6.0  # one statistic never counts for more than this many scales


def _erb(f):
    return 21.4 * np.log10(1 + 0.00437 * f)


_ENDS = np.linspace(_erb(LOW), _erb(HIGH), BANDS + 2)
CENTRES = _ENDS[1:-1]  # in ERB units, where the ear is evenly spaced
_STEP = _ENDS[1] - _ENDS[0]


def _hearing(f):
    """A-weighting as a power factor."""
    f2 = f * f
    a = 12194**2 * f2 * f2 / ((f2 + 20.6**2) * np.sqrt((f2 + 107.7**2) * (f2 + 737.9**2)) * (f2 + 12194**2))
    return (a * 10 ** (2 / 20)) ** 2


HEARING = _hearing((10 ** (CENTRES / 21.4) - 1) / 0.00437)

# speeds of level changes, one octave apart, in Hz
SPEEDS = 0.25 * 2.0 ** np.arange(9)
TOGETHER = (1, 2, 3, 5, 8, 12)
_PAIRS = (
    np.concatenate([np.arange(BANDS - d) for d in TOGETHER]),
    np.concatenate([np.arange(d, BANDS) for d in TOGETHER]),
)
# time axis of an event in seconds from where it gets loud: fine near it, coarse away from it
COURSE = np.array(
    [-20, -10, -5, -2.5, -1.2, -0.6, -0.3, -0.15, -0.05, 0, 0.03, 0.06, 0.1, 0.15, 0.22, 0.32, 0.45, 0.65, 0.9,
     1.3, 1.8, 2.5, 3.5, 5, 7, 10, 14, 20, 30]
)

# Each kind of statistic: the group it is shown under and the smallest believable variation of its values.
KINDS: dict[str, tuple[str, float | list[float]]] = {
    "spectrum": ("spectrum", 3.0),  # dB
    "cv": ("spread", 0.1),  # coefficient of variation of each envelope
    "skew": ("spread", 0.4),
    "kurtosis": ("spread", 0.35),
    "peaks": ("spread", 0.3),  # log kurtosis of each band signal itself
    "grain": ("spread", 0.2),  # the same within a tenth of a second: crackle against noise
    "attack": ("spread", 0.4),  # skewness of the envelope's changes: sharp starts and slow ends
    "slow": ("speed", 0.08),  # square root of the share of each envelope's variation up to 2 Hz
    "mid": ("speed", 0.08),
    "fast": ("speed", 0.06),
    "together": ("together", 0.12),  # correlation of envelopes of different bands
    "onsets": ("together", 0.1),  # correlation of their sudden rises
    "tone": ("tone", [0.08, 3.0, 0.5, 0.25, 0.08]),
    "fine": ("tone", 5.0),  # the spectrum in sixths of an octave, dB
    "pulse": ("speed", 0.08),  # how the level of the whole sound repeats, half octaves from 1 to 128 Hz
    "stereo": ("stereo", 0.1),
    "course": ("course", 4.0),  # dB
    "shape": ("course", [0.25, 0.25, 0.25, 0.3, 0.3, 0.3, 0.12]),
    "colour": ("colour", 1.5),  # centre and width of the spectrum, ERB
}
TEXTURE_KINDS = ("spectrum", "cv", "skew", "kurtosis", "peaks", "grain", "attack", "slow", "mid", "fast", "together", "onsets", "tone", "fine", "pulse", "stereo")
EVENT_KINDS = TEXTURE_KINDS[:-1] + ("course", "shape", "colour")


def _bands(clip: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Power and squared power of each band at ENV_RATE (bands, frames), mean of both channels, and coherence."""
    blocks = fft.next_fast_len((len(clip) + RATE // 10) // 441 + 1)
    size, frames = 441 * blocks, 4 * blocks
    spectrum = fft.rfft(np.asarray(clip, np.float32), size, axis=0)
    erb = _erb(np.arange(len(spectrum)) * (RATE / size))
    keep = max(1, len(clip) * ENV_RATE // RATE)
    power, fourth = np.empty((BANDS, keep)), np.empty((BANDS, keep))
    coherence = np.empty(BANDS)
    for band, centre in enumerate(CENTRES):
        lo, hi = np.searchsorted(erb, (centre - _STEP, centre + _STEP))
        gain = np.cos(np.pi / 2 * (erb[lo:hi] - centre) / _STEP).astype(np.float32)
        # the band moved down to 0 Hz: its magnitude is the envelope, at 8 * ENV_RATE
        z = fft.ifft(spectrum[lo:hi] * gain[:, None], 8 * frames, axis=0, norm="forward")[: 8 * keep]
        z *= 2 / size
        left, right = z[:, 0].reshape(keep, 8), z[:, 1].reshape(keep, 8)
        a, b = left.real**2 + left.imag**2, right.real**2 + right.imag**2
        pl, pr = a.mean(axis=1), b.mean(axis=1)
        power[band] = (pl + pr) / 2
        fourth[band] = (np.mean(a * a, axis=1) + np.mean(b * b, axis=1)) / 2
        cross = np.mean(left * right.conj(), axis=1)
        # over stretches of 0.1 s
        starts = np.arange(0, keep, ENV_RATE // 10)
        both = np.sqrt(np.add.reduceat(pl, starts) * np.add.reduceat(pr, starts))
        coherence[band] = np.abs(np.add.reduceat(cross, starts)).sum() / (both.sum() + 1e-30)
    return power, fourth, coherence


def _db(x):
    return 10 * np.log10(x + 1e-30)


def _floor_power(level: np.ndarray) -> np.ndarray:
    """Power per band below which nothing is heard, next to the loudest of these band levels."""
    return max((level * HEARING).max() * RANGE, SILENCE) / HEARING


def _skew(x: np.ndarray) -> np.ndarray:
    d = x - x.mean(axis=1, keepdims=True)
    return (d**3).mean(axis=1) / ((d * d).mean(axis=1) + 1e-20) ** 1.5


def _unit_rows(x: np.ndarray) -> np.ndarray:
    z = x - x.mean(axis=1, keepdims=True)
    return z / (np.sqrt((z * z).mean(axis=1, keepdims=True)) + 1e-20)


def _inner(env: np.ndarray, power: np.ndarray, fourth: np.ndarray, level_floor: np.ndarray) -> dict[str, np.ndarray]:
    """The statistics of a stretch of sound: envelopes (bands, frames), compressed, and the power they came from."""
    mean = env.mean(axis=1)
    d = env - mean[:, None]
    d2 = d * d
    var = d2.mean(axis=1) + 1e-20

    size = fft.next_fast_len(max(env.shape[1], ENV_RATE), real=True)
    s = np.abs(fft.rfft(d, size, axis=1)) ** 2
    f = np.arange(s.shape[1]) * (ENV_RATE / size)
    octave = np.log2(np.maximum(f, 1e-9))[None, :] - np.log2(SPEEDS)[:, None]
    near = np.where(np.abs(octave) < 1, np.cos(np.pi / 2 * octave) ** 2, 0)
    speeds = np.sqrt(near @ s.T / (s[:, f >= SPEEDS[0] / 2].sum(axis=1) + 1e-20))

    # peakiness of the band signals: overall and within stretches of 0.1 s
    floored = power + level_floor[:, None]
    fourth = fourth + 2 * level_floor[:, None] * power + 2 * level_floor[:, None] ** 2
    starts = np.arange(0, env.shape[1], ENV_RATE // 10)
    length = np.diff(np.append(starts, env.shape[1]))
    second = np.add.reduceat(floored, starts, axis=1) / length
    local = np.add.reduceat(fourth, starts, axis=1) / length / second**2
    grain = (local * second * length).sum(axis=1) / floored.sum(axis=1)

    whole = (HEARING @ floored) ** 0.15
    total_size = fft.next_fast_len(max(len(whole), 2 * ENV_RATE), real=True)
    p = np.abs(fft.rfft(whole - whole.mean(), total_size)) ** 2
    pf = np.log2(np.maximum(np.arange(len(p)) * (ENV_RATE / total_size), 1e-9))
    halves = 2 * (pf[None, :] - np.arange(0, 7.5, 0.5)[:, None])
    pulse = np.where(np.abs(halves) < 1, np.cos(np.pi / 2 * halves) ** 2, 0) @ p

    change = np.diff(env, axis=1, prepend=env[:, :1])
    z, rises = _unit_rows(env), _unit_rows(np.maximum(change, 0))
    return {
        "cv": np.sqrt(var) / (mean + 1e-20),
        "skew": (d2 * d).mean(axis=1) / var**1.5,
        "kurtosis": np.log((d2 * d2).mean(axis=1) / var**2 + 1),
        "peaks": np.log(1.5 * fourth.mean(axis=1) / floored.mean(axis=1) ** 2),
        "grain": np.log(1.5 * grain),
        "attack": _skew(change),
        "slow": speeds[:4].ravel(),
        "mid": speeds[4:7].ravel(),
        "fast": speeds[7:].ravel(),
        "pulse": np.sqrt(pulse / (p[pf >= -1].sum() + 1e-20)),
        "together": (z @ z.T / z.shape[1])[_PAIRS],
        "onsets": (rises @ rises.T / rises.shape[1])[_PAIRS],
    }


def _tone(clip: np.ndarray, background: bool) -> tuple[np.ndarray, np.ndarray]:
    """Share of the strongest pitch, flatness, mean pitch, its spread and how fast it moves, in loud stretches,
    and their spectrum in sixths of an octave."""
    mono = np.asarray(clip, np.float32).mean(axis=1)
    mono = np.pad(mono, (0, max(0, 2048 - len(mono))))
    starts = np.arange(0, len(mono) - 2047, 1024)
    frames = mono[starts[:, None] + np.arange(2048)] * np.hanning(2048).astype(np.float32)
    f = np.arange(1025) * (RATE / 2048)
    lo, hi = np.searchsorted(f, (100, HIGH))
    s = np.abs(fft.rfft(frames, axis=1)[:, lo:hi]) ** 2
    if background:
        s = np.maximum(s - np.percentile(s, 10, axis=0), 0)
    s += 1e-12
    total = s.sum(axis=1)
    weight = total**0.3
    weight[total < total.max() * 1e-3] = 0
    weight /= weight.sum()
    top = np.argmax(s, axis=1)
    pitch = np.log2(f[lo:hi])[top]
    close = np.abs(f[lo:hi][None, :] / f[lo:hi][top][:, None] - 1) < 0.05
    share = (s * close).sum(axis=1) / total
    flat = 10 * np.log10(np.exp(np.log(s).mean(axis=1)) / s.mean(axis=1))
    mean = weight @ pitch
    moves = np.minimum(np.abs(np.diff(pitch, prepend=pitch[:1])), 0.5)
    tone = np.array([weight @ share, weight @ flat, mean, np.sqrt(weight @ (pitch - mean) ** 2), weight @ moves])
    sixth = np.log2(f[lo:hi] / 100) * 6
    near = np.maximum(1 - np.abs(sixth[None, :] - np.arange(42)[:, None]), 0)
    fine = near @ (weight @ (s / total[:, None])) / near.sum(axis=1).clip(1e-9)
    return tone, np.maximum(10 * np.log10(fine / fine.max() + 1e-12), -40)


def _texture(clip: np.ndarray) -> dict[str, np.ndarray]:
    power, fourth, coherence = _bands(clip)
    level = power.mean(axis=1)
    loud = max(float(level @ HEARING), SILENCE)
    floor = _floor_power(level)
    env = (power + floor[:, None]) ** 0.15  # amplitude to the power 0.3
    heard = np.clip(_db(level / floor) / 10, 0, 1)
    values = _inner(env, power, fourth, floor)
    values |= {"spectrum": np.maximum(_db(level / loud), _db(floor / loud)), "stereo": coherence}
    values["tone"], values["fine"] = _tone(clip, False)
    return _weighted(values, heard)


def _weighted(values: dict[str, np.ndarray], heard: np.ndarray) -> dict[str, np.ndarray]:
    """Adds to each kind how much each of its values can be heard."""
    pairs = np.minimum(heard[_PAIRS[0]], heard[_PAIRS[1]])
    out = dict(values)
    for kind, value in values.items():
        if kind in ("together", "onsets"):
            weight = pairs
        elif kind in ("tone", "fine", "pulse"):
            weight = np.full(len(value), heard.max())
        else:
            weight = np.tile(heard, len(value) // BANDS)
        out[f"w.{kind}"] = weight
    return out


def _event(clip: np.ndarray) -> dict[str, np.ndarray]:
    power, fourth, _ = _bands(clip)
    frames = power.shape[1]
    # the background: what comes before the event, or the quietest stretches
    starts = np.arange(0, frames, ENV_RATE // 5)
    blocks = np.add.reduceat(power, starts, axis=1) / np.diff(np.append(starts, frames))
    noise = np.minimum(power[:, : ENV_RATE // 4].mean(axis=1), np.percentile(blocks, 10, axis=1))
    excess = np.maximum(power - noise[:, None], 0)
    total = HEARING @ power
    noise_total = float(HEARING @ noise)
    above = HEARING @ excess

    # the running sums can round to a hair below zero
    smooth = np.maximum(ndimage.uniform_filter1d(above, ENV_RATE // 20, mode="constant"), 0)
    top = max(float(smooth.max()), SILENCE)
    onset = int(np.argmax(smooth >= smooth.max() * 0.1))
    active = smooth > smooth.max() * 10**-2.5
    if not active.any():
        active[:] = True
    ref = max(float(above[active].mean()), SILENCE)
    level = excess[:, active].mean(axis=1)
    floor = np.maximum(noise, _floor_power(level))
    heard = np.clip(_db(level / floor) / 10, 0, 1)

    # level and spectrum in the stretches of the time axis that the clip reaches
    edges = np.clip(onset + np.round(COURSE * ENV_RATE).astype(int), 0, frames)
    inside = np.flatnonzero(np.diff(edges) > 0)
    begins, lengths = edges[inside], np.diff(edges)[inside]
    span = slice(begins[0], begins[-1] + lengths[-1])
    cuts = begins - begins[0]
    course = np.maximum(np.add.reduceat(total[span], cuts) / lengths - noise_total, 0)
    bins = np.add.reduceat(excess[:, span], cuts, axis=1) / lengths
    colour = (bins * HEARING[:, None]) ** 0.3
    weight = colour.sum(axis=0) + 1e-20
    centre = CENTRES @ colour / weight
    width = np.sqrt(np.maximum(CENTRES**2 @ colour / weight - centre**2, 0))
    # stretches before the clip begins or after it ends repeat its first or last one
    nearest = np.clip(np.arange(len(COURSE) - 1) - inside[0], 0, len(inside) - 1)
    course_floor = max(noise_total, float(course.max()) * RANGE, SILENCE)
    audible = np.clip(_db(course / course_floor) / 10, 0, 1)[nearest]

    # how long it is loud, whatever the alignment
    first, last = np.flatnonzero(active)[[0, -1]]
    peak = int(np.argmax(smooth))
    loud = np.flatnonzero(smooth > top * 0.01)
    rise, fall = (peak - loud[0], loud[-1] - peak) if len(loud) else (0, 0)
    crossings = np.count_nonzero(np.diff((smooth > top * 0.1).astype(np.int8)) > 0)
    energy = above[first : last + 1]
    shape = [np.log10(np.count_nonzero(smooth > top * share) / ENV_RATE + 0.02) for share in (0.5, 0.1, 0.01)]
    shape += [np.log10(rise / ENV_RATE + 0.02), np.log10(fall / ENV_RATE + 0.02), np.log10(crossings + 1)]
    shape.append(float(np.arange(len(energy)) @ energy / (energy.sum() + 1e-30) / len(energy)))

    # inside the event, with its rise and fall divided out: crackle against smooth roar
    stretch = slice(first, last + 1)
    slow = ndimage.uniform_filter1d(total, ENV_RATE // 5, mode="nearest")[stretch]
    env = (power[:, stretch] + floor[:, None]) ** 0.15 / (slow + float(HEARING @ floor)) ** 0.15
    values = _inner(env, power[:, stretch], fourth[:, stretch], floor)
    values["tone"], values["fine"] = _tone(clip, True)
    out = _weighted(values, heard)

    out["spectrum"], out["w.spectrum"] = _db(np.maximum(level, floor) / ref), heard
    out["course"], out["w.course"] = _db(np.maximum(course, course_floor) / ref)[nearest], audible
    out["shape"], out["w.shape"] = np.array(shape), np.ones(len(shape))
    out["colour"], out["w.colour"] = np.concatenate((centre[nearest], width[nearest])), np.tile(audible, 2)
    return out


def describe(clip: np.ndarray, sound: str) -> dict[str, np.ndarray]:
    """The statistics of one clip."""
    return _event(clip) if sound in EVENTS else _texture(clip)


def fake(clip: np.ndarray, sound: str) -> np.ndarray:
    """An event played backwards, or steady noise with exactly the spectrum of a texture."""
    if sound in EVENTS:
        return clip[::-1].copy()
    spectrum = fft.rfft(clip, axis=0)
    turns = np.exp(2j * np.pi * np.random.default_rng(1).random(len(spectrum)))
    return fft.irfft(spectrum * turns[:, None], len(clip), axis=0).astype(np.float32)


def shaped_noise(clip: np.ndarray) -> np.ndarray:
    """Noise with the spectrogram of the clip at 100 ms and a third of an octave: what shaped noise can reach."""
    size, hop = RATE // 5, RATE // 10
    window = np.sin(np.pi * np.arange(size) / size).astype(np.float32)  # squares of half-overlapping ones add to 1
    f = np.arange(size // 2 + 1) * (RATE / size)
    band = np.round(3 * np.log2(np.maximum(f, 20) / 20)).astype(int)
    edges = np.flatnonzero(np.diff(band, prepend=-1))
    band = np.repeat(np.arange(len(edges)), np.diff(np.append(edges, len(f))))
    padded = np.pad(np.asarray(clip, np.float32), ((hop, size), (0, 0)))
    noise = np.random.default_rng(2).standard_normal(padded.shape).astype(np.float32)
    at = np.arange(0, len(padded) - size + 1, hop)[:, None] + np.arange(size)
    out = np.zeros_like(padded)
    for channel in range(2):
        wanted = fft.rfft(padded[:, channel][at] * window, axis=1)
        made = fft.rfft(noise[:, channel][at] * window, axis=1)
        gain = np.add.reduceat(np.abs(wanted) ** 2, edges, axis=1) / np.add.reduceat(np.abs(made) ** 2, edges, axis=1)
        frames = fft.irfft(made * np.sqrt(gain)[:, band], size, axis=1) * window
        np.add.at(out[:, channel], at, frames.astype(np.float32))
    return out[hop : hop + len(clip)]


def _digest(clip: np.ndarray) -> bytes:
    return sha1(np.ascontiguousarray(clip), usedforsecurity=False).digest()


def spread_out(items: list) -> list:
    """At most PARTS of them, evenly spaced."""
    if len(items) <= PARTS:
        return items
    return [items[i] for i in np.round(np.linspace(0, len(items) - 1, PARTS)).astype(int)]


def keep(path: Path, write: Callable[[IO[bytes]], object]) -> None:
    """Writes a file of the cache; there is never half a file under the final name."""
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=path.parent, suffix=".part")
    with os.fdopen(handle, "wb") as file:
        write(file)
    os.replace(temporary, path)


def _key(recording: Recording) -> Path:
    content = blake2b(path(recording).read_bytes(), digest_size=16)
    content.update(repr((recording.parts, recording.sound in EVENTS)).encode())
    return CACHE / "descriptions" / f"{CODE}-{content.hexdigest()}.npz"


def _describe_recording(recording: Recording) -> None:
    """Descriptions of the parts of a recording and of their two imitations, written to disk."""
    out = {}
    for i, clip in enumerate(spread_out(clips(recording))):
        for which, made in enumerate((clip, fake(clip, recording.sound), shaped_noise(clip))):
            out |= {f"{i}/{which}/{name}": value.astype(np.float32) for name, value in describe(made, recording.sound).items()}
            out[f"{i}/{which}/#"] = np.frombuffer(_digest(made), np.uint8)
    keep(_key(recording), lambda file: np.savez(file, **out))


# --- what is kept on disk is made above this line ---

# names what descriptions are made with: decoding and the code above
CODE = blake2b(
    Path(sounds.__file__).read_bytes() + Path(__file__).read_bytes().split(b"# --- what is kept on disk is made above")[0], digest_size=8
).hexdigest()

# sounds the score cannot be trusted for, with the reason; the command line prints them
UNSURE: dict[str, str] = {
    "distant": "rain far off is mostly taken for other rain (1 of 4 recognised)",
    "drops": "too few recordings to tell it from other rain and water (1 of 3 recognised)",
    "plinks": "rain on water is taken for leaves or waves (0 of 6 recognised)",
    "roof": "taken for other rain surfaces (2 of 7 recognised)",
    "owl": "taken for loons and gulls (1 of 4 recognised)",
    "crickets": "a chirp played backwards passes (1 of 4 rejected)",
    "whales": "a call played backwards passes (3 of 8 rejected)",
}

# descriptions of the recordings and their imitations by clip, filled from disk
_KNOWN: dict[tuple[bool, bytes], dict[str, np.ndarray]] = {}
_RECENT: dict[tuple[bool, bytes], dict[str, np.ndarray]] = {}
# a clip, or what describe() made of it
Clip = np.ndarray | dict[str, np.ndarray]


def _described(clip: Clip, sound: str) -> dict[str, np.ndarray]:
    """describe(), remembering the recordings and the last few other clips."""
    if isinstance(clip, dict):
        return clip
    key = (sound in EVENTS, _digest(clip))
    found = _KNOWN.get(key) or _RECENT.get(key)
    if found is None:
        found = _RECENT[key] = describe(clip, sound)
        while len(_RECENT) > 16:
            _RECENT.pop(next(iter(_RECENT)), None)
    return found

_LOCK = threading.Lock()


@cache
def _everything(events: bool) -> list[tuple[str, int, list[list[dict]]]]:
    """(sound, id, [for each part: description, of its fake, of its shaped noise]) of every recording of one class."""
    wanted = [r for r in recordings() if (r.sound in EVENTS) == events]
    download(wanted)
    with ThreadPoolExecutor(CORES) as pool:
        keys = list(pool.map(_key, wanted))
    # all of them in one file, which loads much faster than one per recording
    named = repr([(r.sound, r.id, key.name) for r, key in zip(wanted, keys)])
    together = CACHE / "descriptions" / f"all-{blake2b(named.encode(), digest_size=16).hexdigest()}.pickle"
    if together.exists():
        found, known = pickle.loads(together.read_bytes())
    else:
        missing = [r for r, key in zip(wanted, keys) if not key.exists()]
        if missing:
            with ProcessPoolExecutor(min(CORES, len(missing)), mp_context=multiprocessing.get_context("spawn")) as pool:
                list(pool.map(_describe_recording, missing))
        found, known = [], {}
        for r, key in zip(wanted, keys):
            with np.load(key) as stored:
                parts: dict[str, list[dict]] = {}
                for name in stored.files:
                    part, which, kind = name.split("/")
                    parts.setdefault(part, [{}, {}, {}])[int(which)][kind] = stored[name]
            for variants in parts.values():
                for d in variants:
                    known[events, d.pop("#").tobytes()] = d
            found.append((r.sound, r.id, list(parts.values())))
        keep(together, lambda file: pickle.dump((found, known), file, pickle.HIGHEST_PROTOCOL))
    _KNOWN.update(known)
    return found


def recorded(sound: str) -> dict[int, list[list[dict]]]:
    """By id, the descriptions of every part of the recordings of a sound, of its fake and of its shaped noise."""
    return {number: parts for name, number, parts in _everything(sound in EVENTS) if name == sound}


# --- the learned distance ---

LINEAR = 0.5  # share of the linear part in the kernel
RIDGE = 1.0


class _Table:
    """Many descriptions side by side: per kind values and weights, (clips, values)."""

    def __init__(self, descriptions: list[dict], kinds: tuple[str, ...]):
        self.values = {k: np.stack([d[k] for d in descriptions]).astype(np.float32) for k in kinds}
        self.weights = {k: np.stack([d["w." + k] for d in descriptions]).astype(np.float32) for k in kinds}


class _Model:
    """Learned from the recordings of one class without those in `leave`."""

    def __init__(self, events: bool, leave: frozenset[int]):
        self.kinds = EVENT_KINDS if events else TEXTURE_KINDS
        kept = [(sound, number, parts) for sound, number, parts in _everything(events) if number not in leave]
        variants = [_Table([part[which] for *_, parts in kept for part in parts], self.kinds) for which in range(3)]
        sound_of = np.array([sound for sound, _, parts in kept for _ in parts])
        number_of = np.array([number for _, number, parts in kept for _ in parts])
        self.sounds = sorted(set(sound_of))

        self.neutral, self.scale = {}, {}
        for kind in self.kinds:
            v, w = variants[0].values[kind], variants[0].weights[kind]
            neutral = (v * w).sum(axis=0) / (w.sum(axis=0) + 1e-9)
            x = w * (v - neutral)
            within = np.mean([x[sound_of == s].var(axis=0) for s in self.sounds], axis=0)
            floor = np.asarray(KINDS[kind][1], np.float32)
            if floor.ndim:
                floor = np.repeat(floor, len(neutral) // len(floor))
            self.neutral[kind] = neutral
            # a single value's spread is uncertain, so lean on the mean of its kind
            self.scale[kind] = np.sqrt(0.5 * within + 0.5 * within.mean() + floor**2).astype(np.float32)

        # ridge regression in the kernel: one output per sound, 0 for the imitations
        x = np.concatenate([self.features(table) for table in variants])
        n = len(sound_of)
        self.spread = float(np.median(self._squared(x[:n], x[:n])))
        target = np.zeros((len(x), len(self.sounds)))
        target[:n] = sound_of[:, None] == np.array(self.sounds)[None]
        share = 1 / target[:n].sum(axis=0)[target[:n].argmax(axis=1)]
        root = np.sqrt(np.concatenate((share / share.mean(), np.full(len(x) - n, 0.5))))
        system = self._kernel(x, x) * root[:, None] * root[None]
        system[np.diag_indices_from(system)] += RIDGE
        self.examples, self.root, self.target = x, root, target
        self.inverse = np.linalg.inv(system)
        self.solution = self.inverse @ (target * root[:, None])
        self.dual = self.solution * root[:, None]
        self.rows = {
            (sound, number): np.flatnonzero((sound_of == sound) & (number_of == number)) for sound, number, _ in kept
        }
        self.number_of = np.tile(number_of, 3)

    def features(self, table: _Table) -> np.ndarray:
        """(clips, values): every value in its scale, values that cannot be heard at 0, every kind weighing the same."""
        out = []
        for kind in self.kinds:
            if kind == "stereo":  # depends on the microphones
                continue
            x = table.weights[kind] * (table.values[kind] - self.neutral[kind]) / self.scale[kind]
            out.append(np.clip(x, -APART, APART) / np.sqrt(x.shape[1]))
        return np.concatenate(out, axis=1).astype(np.float64)

    @staticmethod
    def _squared(a: np.ndarray, b: np.ndarray) -> np.ndarray:
        return np.maximum((a * a).sum(axis=1)[:, None] + (b * b).sum(axis=1)[None] - 2 * a @ b.T, 0)

    def _kernel(self, a: np.ndarray, b: np.ndarray) -> np.ndarray:
        return (1 - LINEAR) * np.exp(-self._squared(a, b) / self.spread) + 2 * LINEAR * (a @ b.T) / self.spread + LINEAR

    def likeness(self, table: _Table, sound: str) -> np.ndarray:
        """About 1 for clips like the recordings of the sound, about 0 for others."""
        return self._kernel(self.features(table), self.examples) @ self.dual[:, self.sounds.index(sound)]

    def held_out(self, sound: str) -> np.ndarray:
        """Per recording of the sound, 1 - likeness as if it had not been learned from."""
        column = self.sounds.index(sound)
        out = []
        for (name, number), real in self.rows.items():
            if name != sound:
                continue
            block = np.flatnonzero(self.number_of == number)  # it and its imitations
            residual = np.linalg.solve(self.inverse[np.ix_(block, block)], self.solution[block, column])
            left = self.target[block, column] - residual / self.root[block]
            out.append(1 - left[np.isin(block, real)].mean())
        return np.array(out)


@lru_cache(maxsize=8)
def _model(events: bool, leave: frozenset[int]) -> _Model:
    return _Model(events, leave)


class Judge:
    """Compares clips with the recordings of one sound. 1.0 is how far a recording typically is from the others.

    `real` are the recordings' clips, or their descriptions, by id. What is learned comes from recordings.json,
    without the recordings of this sound that are not in `real` and without the ids in `leave`.
    """

    def __init__(self, sound: str, real: dict[int, list], leave: frozenset[int] = frozenset()):
        self.sound = sound
        missing = {r.id for r in recordings(sound)} - set(real)
        with _LOCK:
            self.model = _model(sound in EVENTS, frozenset(leave) | missing)
        self.real = [spread_out(parts) for parts in real.values() if parts]
        self.groups = list(dict.fromkeys(KINDS[k][0] for k in self.model.kinds))
        self._targets: dict[bytes, tuple[_Table, float]] = {}

    @cached_property
    def refs(self) -> _Table:
        return _Table([_described(clip, self.sound) for parts in self.real for clip in parts], self.model.kinds)

    @cached_property
    def unit(self) -> float:
        return max(float(np.median(self.model.held_out(self.sound))), 0.2)

    @cached_property
    def group_units(self) -> np.ndarray:
        """Typical distance per group, then over all, between a recording and the nearest others."""
        among = self._squares(self.refs, self.refs)
        ends = np.cumsum([len(parts) for parts in self.real])
        slices = [slice(end - len(parts), end) for end, parts in zip(ends, self.real)]
        held = [
            np.mean([self._nearest(among[q], slices[:i] + slices[i + 1 :]) for q in range(own.start, own.stop)], axis=0)
            for i, own in enumerate(slices)
            if len(slices) > 1
        ]
        return np.maximum(np.median(np.sqrt(held), axis=0), 0.3) if held else np.ones(len(self.groups) + 1)

    def _squares(self, queries: _Table, refs: _Table) -> np.ndarray:
        """Mean squared difference in scales per group, then over all kinds (queries, refs, groups + 1)."""
        per_kind = []
        for kind in self.model.kinds:
            neutral, scale = self.model.neutral[kind], self.model.scale[kind]
            a = queries.weights[kind] * (queries.values[kind] - neutral) / scale
            b = refs.weights[kind] * (refs.values[kind] - neutral) / scale
            per_kind.append(np.stack([np.mean(np.minimum((row - b) ** 2, APART**2), axis=1) for row in a]))
        stacked = np.stack(per_kind, axis=2)
        groups = [stacked[..., [KINDS[k][0] == g for k in self.model.kinds]].mean(axis=2) for g in self.groups]
        counted = stacked[..., [k != "stereo" for k in self.model.kinds]].mean(axis=2)
        return np.stack(groups + [counted], axis=2)

    def _nearest(self, squares: np.ndarray, slices: list[slice]) -> np.ndarray:
        """Over the NEAREST closest recordings, from one query's (refs, groups + 1)."""
        each = np.stack([squares[s].mean(axis=0) for s in slices])
        return each[np.argsort(each[:, -1])[:NEAREST]].mean(axis=0)

    def _query(self, clip: Clip) -> tuple[_Table, bool]:
        d = _described(clip, self.sound)
        silent = not d["w.spectrum"].any() or (not isinstance(clip, dict) and not np.any(clip))
        return _Table([d], self.model.kinds), silent

    def apart(self, clip: Clip) -> float:
        """1 - likeness: comparable between the sounds of one class, for asking which a clip is closest to."""
        table, silent = self._query(clip)
        return APART if silent else float(1 - self.model.likeness(table, self.sound)[0])

    def score(self, clip: Clip) -> dict[str, float]:
        """Distance to the recordings, lower is closer. "all" is the learned one and what counts; the groups say
        how the clip differs from the nearest recordings."""
        table, silent = self._query(clip)
        if silent:
            return dict.fromkeys(self.groups + ["all"], APART)
        squares = self._squares(table, self.refs)[0]
        ends = np.cumsum([len(parts) for parts in self.real])
        near = self._nearest(squares, [slice(end - len(parts), end) for end, parts in zip(ends, self.real)])
        out = dict(zip(self.groups, (np.sqrt(near) / self.group_units)[:-1].tolist()))
        out["all"] = max(float(1 - self.model.likeness(table, self.sound)[0]), 0.0) / self.unit
        return out

    def distance(self, clip: np.ndarray, target_clip: np.ndarray) -> dict[str, float]:
        """Distance to one clip. "all" is half the difference of the statistics and half how much less the clip
        is like the sound than the target is."""
        key = _digest(target_clip)
        if key not in self._targets:
            target, _ = self._query(target_clip)
            self._targets[key] = target, float(self.model.likeness(target, self.sound)[0])
        target, liked = self._targets[key]
        table, silent = self._query(clip)
        if silent:
            return dict.fromkeys(self.groups + ["all"], APART)
        values = np.sqrt(self._squares(table, target)[0, 0]) / self.group_units
        out = dict(zip(self.groups, values[:-1].tolist()))
        less = max(liked - float(self.model.likeness(table, self.sound)[0]), 0.0)
        out["all"] = float(values[-1] + less / self.unit) / 2
        return out
