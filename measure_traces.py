# /// script
# requires-python = "==3.12.*"
# dependencies = ["numpy", "scipy", "pyworld", "setuptools<80"]
# ///
"""Learn what thunder, a roaring red deer stag and creaking trees are like from recordings, and write those numbers to model.json.

    uv run measure_traces.py ~/.cache/nature-sounds

Each strike and each roar is first traced: how much power each band of pitches holds over time, for a roar also its pitch
and how much of it is noise, the way a vocoder takes a voice apart. Of the strikes what goes into the model are typical
values, how widely they spread and how they change together, and the engine draws every strike from those. Of the roars the
traced courses go into the model, and the engine blends every roar it makes from two of them. Of creaking wood it is
the course of how fast it jumps and how loud it is; the engine takes the rate from one and mixes the loudness of two.
Recordings are under CC0 or CC BY.
"""

import json
import pathlib
import sys

import numpy as np
import pyworld
from scipy.ndimage import median_filter, uniform_filter1d
from scipy.signal import butter, find_peaks, sosfiltfilt

from measure_calls import audio

RATE = 32000
# Thunder: (recording, from, to in seconds, how far away in km, judged by ear and by how much of the high pitches is left)
STRIKES: list[tuple[str, float, float, float]] = [
    ("Simon%20Spiers/437243", 20.7, 44.0, 0.1),
    ("TRP/616992", 0.9, 30.0, 0.27),  # the flash clicks 0.8 s before the thunder
    ("csengeri/434359", 2.0, 30.0, 0.3),
    ("Spennnyyy/350506", 0.6, 11.8, 0.3),
    ("loganzsound/840628", 0.25, 13.5, 0.4),
    ("csengeri/161503", 0.15, 15.85, 0.6),
    ("Yoyodaman234/267551", 1.3, 30.0, 0.8),
    ("csengeri/39885", 1.8, 30.0, 1.0),
    ("TRP/717909", 0.95, 22.0, 1.0),
    ("TRP/717907", 0.3, 28.0, 1.2),
    ("klankbeeld/322210", 0.0, 11.6, 1.5),
    ("Fission9/534023", 0.25, 12.0, 1.6),
    ("Spennnyyy/350505", 1.4, 15.65, 2.0),
    ("TRP/574416", 1.2, 23.0, 2.5),
    ("BobVoldar/868957", 88.65, 118.0, 3.0),
    ("Robo9418/858322", 6.6, 18.0, 4.0),
    ("Robo9418/858322", 228.65, 243.5, 4.0),
    ("Robo9418/858322", 271.65, 283.0, 4.0),
    ("TRP/574386", 0.75, 30.0, 5.0),
    ("BobVoldar/868957", 29.5, 58.0, 5.0),
    ("richwise/361401", 231.1, 260.0, 7.0),
    ("richwise/361401", 317.75, 348.0, 7.0),
    ("xUMR/486557", 0.0, 16.4, 7.0),
]
# Whole roars whose pitch can be followed: (recording, from, to in seconds, the lowest and highest pitch it has in Hz).
# A recording is "user/number", an iNaturalist sound (number, type).
ROARS: list[tuple[str | tuple[int, str], float, float, int, int]] = [
    ("naturenotesuk/757773", 90.9, 92.55, 90, 260),
    ("naturenotesuk/757773", 93.1, 94.85, 100, 260),
    ("naturenotesuk/757773", 136.9, 138.35, 100, 250),
    ("Robert.Crosley/776204", 9.65, 11.9, 90, 260),
    ("Robert.Crosley/776204", 12.55, 13.8, 90, 260),
    ("Robert.Crosley/776204", 16.6, 20.05, 100, 260),
    ("Robert.Crosley/776204", 20.75, 21.75, 90, 240),
    ("Robert.Crosley/776204", 24.4, 27.25, 100, 270),
    ((548017, "mp3"), 52.15, 53.8, 110, 230),
    ((548017, "mp3"), 55.15, 58.7, 100, 230),
    ("Sadiquecat/826421", 26.15, 28.05, 95, 200),
    ("Sadiquecat/826421", 34.2, 36.05, 90, 180),
    ((1714554, "wav"), 28.15, 29.35, 100, 190),
    ((1714554, "wav"), 29.5, 30.6, 100, 190),
    ((1714554, "wav"), 52.5, 53.85, 100, 190),
    ((1714554, "wav"), 55.0, 56.35, 100, 200),
    ((1714554, "wav"), 56.4, 58.0, 90, 200),
    ("RobertMThomas/402808", 8.3, 9.65, 90, 220),
    ("RobertMThomas/402808", 16.85, 18.55, 90, 220),
    ("RobertMThomas/402808", 19.9, 22.9, 90, 200),
    ("RobertMThomas/402808", 56.7, 58.4, 90, 230),
    ("RobertMThomas/402808", 58.65, 60.3, 90, 230),
    ("RobertMThomas/402808", 162.15, 163.45, 90, 200),
]
# Both kinds of band overlap their neighbours so that the powers add up: (lowest and highest pitch, how many)
THUNDER_BANDS, ROAR_BANDS = (25, 8000, 18), (60, 8000, 24)
TICK = 0.005  # s
KNOTS = [0.0, 0.5, 1.0, 2.0, 3.0, 4.0, 6.0, 8.0, 12.0, 18.0, 26.0]  # s after the loudest second, where the loudness is told
NOISE_GROUP = 4  # bands of a roar that share one noise figure
# Spans of a strike in s after its start, over each of which its colour is measured
MOMENTS = [(0, 1), (1, 2.5), (2.5, 4), (4, 6), (6, 9), (9, 13), (13, 18), (18, 28)]
SILENT = -60.0  # dB, a band with nothing in it


def place(f: np.ndarray, low: float, high: float, count: int, mel: bool) -> np.ndarray:
    """Where the pitch `f` lies among the bands: 0 is the middle of the first, `count` - 1 of the last."""
    scale = (lambda x: np.log(1 + x / 300)) if mel else np.log
    return (scale(np.maximum(f, 1e-3)) - scale(low)) / (scale(high) - scale(low)) * count - 0.5


def hats(size: int, bands: tuple[int, int, int], mel: bool = False) -> np.ndarray:
    """The share of each band in every bin of a transform of `size` samples."""
    low, high, count = bands
    f = np.fft.rfftfreq(size, 1 / RATE)
    at = place(f, low, high, count, mel)
    share = np.maximum(0, 1 - np.abs(np.clip(at, 0, count - 1)[None] - np.arange(count)[:, None]))
    return share * ((f > 0.8 * low) & (f < 1.05 * high))


def floor(sound: np.ndarray, bands: tuple[int, int, int], mel: bool = False) -> np.ndarray:
    """What is always there in each band: rain, wind, the microphone. Twice the power of the quietest tenth."""
    size = 4096
    window = np.hanning(size)
    frames = np.lib.stride_tricks.sliding_window_view(sound, size)[::2048]
    power = np.concatenate([np.abs(np.fft.rfft(part * window)) ** 2 for part in np.array_split(frames, 1 + len(frames) // 500)])
    return 2 * np.percentile(2 * power @ hats(size, bands, mel).T / (size * (window**2).sum()), 10, axis=0)


def db(power: np.ndarray | float) -> np.ndarray:
    return 10 * np.log10(np.maximum(power, 10 ** (SILENT / 10)))


def components(rows: np.ndarray, count: int) -> tuple[np.ndarray, np.ndarray]:
    """The mean of the `rows` and the `count` directions in which they differ most, each as long as their spread along it,
    stretched so that together they spread as much as the rows do in all directions."""
    mean = rows.mean(0)
    _, sizes, directions = np.linalg.svd(rows - mean, full_matrices=False)
    rest = np.sqrt((sizes**2).sum() / (sizes[:count] ** 2).sum())
    return mean, directions[:count] * (sizes[:count] * rest / np.sqrt(len(rows) - 1))[:, None]


def spread(values: list[float] | np.ndarray) -> list[float]:
    """Typical value and spread."""
    return [float(np.mean(values)), float(np.std(values))]


def strike(folder: pathlib.Path, source: str, start: float, end: float, km: float) -> dict:
    """What one strike tells: its roll, its claps and how long it lasts."""
    whole = audio(folder, source, (0, 3600), RATE).astype(float)
    quiet = floor(whole, THUNDER_BANDS)
    sound = whole[round(start * RATE) : round(end * RATE)]
    spectrum = np.fft.rfft(sound)
    tick = round(TICK * RATE)
    count = len(sound) // tick
    power = np.empty((THUNDER_BANDS[2], count))
    for b, share in enumerate(hats(len(sound), THUNDER_BANDS)):
        band = np.fft.irfft(spectrum * np.sqrt(share), len(sound))[: count * tick]
        power[b] = np.maximum((band.reshape(count, tick) ** 2).mean(1) - quiet[b], 0)

    total = power.sum(0)
    smooth = uniform_filter1d(total, 10)
    onset = max(0, int(np.argmax(smooth > smooth.max() / 1000)) - 10)  # 30 dB under the loudest
    power, total = power[:, onset:], total[onset:]
    second = round(1 / TICK)
    reference = uniform_filter1d(total, second).max()  # the loudest second is 0 dB
    power, total = power / reference, total / reference
    level = db(uniform_filter1d(total, 6))
    seconds = min(28.0, (np.flatnonzero(level > -30)[-1] + 1) * TICK)
    level, power = level[: round(seconds / TICK)], power[:, : round(seconds / TICK)]

    # the roll under the claps: the middle level of the second and a half around
    coarse = level[::20]
    ground = np.interp(np.arange(len(level)), np.arange(len(coarse)) * 20, median_filter(coarse, 15, mode="nearest"))
    # how loud the second around each knot is
    mean = db(uniform_filter1d(total[: len(level)], second, mode="nearest"))
    top = int(mean.argmax())
    moments = top + (np.array(KNOTS) / TICK).astype(int)
    roll = np.where(moments < len(level), mean[np.minimum(moments, len(level) - 1)], np.nan)
    under = float(np.mean(mean - ground))
    shares = power / np.maximum(power.sum(0), 1e-12)

    # the colour moment by moment, with the length of the way that sound has come: what arrives later comes from farther off
    moments_km, colours = [], []
    for a, b in MOMENTS:
        part = power[:, round(a / TICK) : round(b / TICK)]
        # most of the span has to be there, and not as faint as what noise leaves
        if part.shape[1] * TICK >= 0.6 * min(b - a, 4) and part.sum(0).mean() > 10**-2.5:
            moments_km.append(float(np.clip(km, 0.3, 7)) + 0.343 * (a + part.shape[1] * TICK / 2))
            colours.append(db(part.sum(1) / part.sum()))

    peaks, _ = find_peaks(level, prominence=5, distance=30)
    claps = []
    for k in peaks:
        over = level[k] - ground[k]
        if over < 3 or level[k] < -30:
            continue
        # the time it takes over the last 6 dB, seen in moments of 10 ms
        sharp = db(uniform_filter1d(total[max(0, k - 200) : k + 4], 2))
        peak = max(0, len(sharp) - 8) + int(sharp[-8:].argmax())
        low = np.flatnonzero(sharp[:peak] < sharp[peak] - 6)
        rise = (peak - low[-1]) * TICK if len(low) else min(k, 200) * TICK
        # how fast each band falls after the clap, in dB per second
        fall = []
        for b in range(len(power)):
            tail = db(uniform_filter1d(power[b, max(0, k - 2) : k + 32], 8))[2:]
            if len(tail) > 15 and tail[:6].max() > SILENT + 15:
                slope = np.polyfit(np.arange(len(tail)) * TICK, np.maximum(tail, tail[:6].max() - 20), 1)[0]
                fall.append(float(np.clip(-slope, 6, 120)))
            else:
                fall.append(np.nan)
        part = power[:, max(0, k - 4) : k + 16]
        spot = shares[:, max(0, k - 200) : k + 200].mean(1)
        # how far the sharpest moment stands out of the 30 ms from there, in the pitches that carry a crack
        wave = sound[(onset + max(0, k - int(rise / TICK))) * tick :][: 30 * tick]
        front = np.fft.irfft(np.fft.rfft(wave) * (np.fft.rfftfreq(len(wave), 1 / RATE) > 150), len(wave))
        crest = np.abs(front).max() / (np.sqrt((front**2).mean()) + 1e-12)
        claps.append({
            "at": k * TICK, "level": float(level[k]), "over": float(over), "rise": float(np.clip(rise, TICK, 1)),
            "fall": fall, "shape": db(part.sum(1) / part.sum()) - db(spot), "hard": float(np.clip((crest - 2.8) / 3, 0, 1)),
        })
    # how unsteady the roll is beyond what noise itself does, and how long a swell of it lasts
    wiggle = coarse - uniform_filter1d(coarse, 15, mode="nearest")
    return {
        "km": km, "seconds": float(seconds), "roll": roll, "under": under, "path": moments_km, "colours": colours, "claps": claps,
        "wiggle": float(np.std(wiggle)), "memory": float(np.clip(np.corrcoef(wiggle[1:], wiggle[:-1])[0, 1], 0.05, 0.95)),
    }


def thunder(folder: pathlib.Path) -> dict:
    found = []
    for row in STRIKES:
        found.append(strike(folder, *row))
        f = found[-1]
        print(f"{row[0]} {row[3]} km: {f['seconds']:.1f} s, {len(f['claps'])} claps")
    # the engine takes strikes nearer than 300 m and farther than 7 km for those
    km = np.log(np.clip([f["km"] for f in found], 0.3, 7) / 2)

    def by_distance(rows: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Each column as mean + slope * ln(km / 2), and what is left over."""
        design = np.stack([np.ones_like(km), km], 1)
        fit = np.linalg.lstsq(design, rows, rcond=None)[0]
        return fit[0], fit[1], rows - design @ fit

    # the course of loudness: where a strike is over, it takes the mean of the others and its own offset
    roll = np.array([f["roll"] for f in found])
    mean = np.nanmedian(roll, 0)
    offset = np.nanmean(roll[:, 1:] - mean[1:], 1)
    filled = np.where(np.isnan(roll), mean + offset[:, None], roll)
    # near strikes fall off faster than far ones
    level, level_slope, _ = by_distance(filled)
    # The colour of each moment as straight lines in ln of the distance of its strike and in ln of how much longer than that
    # the path of the moment is: within a strike the high pitches sink more slowly than from a near strike to a far one.
    # Every strike counts alike however many moments it has. A bend is no better at telling a strike left out of the fit.
    moments = np.array([row for f in found for row in f["colours"]])
    far = np.array([np.clip(f["km"], 0.3, 7) for f in found for _ in f["path"]])
    way = np.log(np.array([v for f in found for v in f["path"]]) / far)
    weight = np.sqrt([1 / len(f["path"]) for f in found for _ in f["path"]])[:, None]
    design = np.stack([np.ones_like(far), np.log(far / 2), way], 1)
    colour, colour_slope, way_slope = np.linalg.lstsq(design * weight, moments * weight, rcond=None)[0]
    # smooth over neighbouring bands: the fit of one band alone is shaky
    colour_slope, way_slope = (uniform_filter1d(s, 3, mode="nearest") for s in (colour_slope, way_slope))
    left = np.split(moments - design @ np.stack([colour, colour_slope, way_slope]), np.cumsum([len(f["path"]) for f in found])[:-1])
    _, colour_parts = components(np.array([part.mean(0) for part in left]), 2)

    claps = [(f, c) for f in found for c in f["claps"]]
    firsts = [max(f["claps"], key=lambda c: c["level"]) for f in found if f["claps"]]
    others = [(f, c) for f, c in claps if c is not max(f["claps"], key=lambda x: x["level"])]
    after = np.log1p([c["at"] for _, c in others])
    over = np.array([c["over"] for _, c in others])
    slope, base = np.polyfit(after, over, 1)
    shapes = np.array([c["shape"] for _, c in claps])
    shape, shape_parts = components(np.clip(shapes, -20, 20), 2)
    falls = np.array([c["fall"] for _, c in claps])
    decay = uniform_filter1d(np.nanmedian(falls, 0), 3, mode="nearest")
    relative = np.log(falls / np.nanmedian(falls, 0))
    own = relative[np.isfinite(relative).any(1)]
    own = np.nanmean(own, 1)
    def by_km(of: list[tuple[dict, dict]]) -> list[float]:
        """ln of the rise time as base + slope * ln(km / 2), and what is left over."""
        x = np.log(np.clip([f["km"] for f, _ in of], 0.3, 7) / 2)
        y = np.log([c["rise"] for _, c in of])
        slope, base = np.polyfit(x, y, 1)
        return [base, slope, float(np.std(y - base - slope * x))]

    wiggle = float(np.mean([f["wiggle"] for f in found]))

    print(f"thunder: {len(found)} strikes, {len(moments)} moments of colour, {len(claps)} claps")
    return {
        "knots": KNOTS, "roll": level, "rollByKm": level_slope, "under": float(np.mean([f["under"] for f in found])),
        "colour": colour, "colourByKm": colour_slope, "colourByWay": way_slope, "colours": colour_parts,
        "wiggle": [wiggle, float(np.mean([f["memory"] for f in found]))],
        "first": spread([c["level"] for c in firsts]),
        "over": [base, slope, float(np.std(over - base - slope * after))],
        "strikes": by_km([(f, max(f["claps"], key=lambda c: c["level"])) for f in found]), "rise": by_km(others),
        "clap": shape, "claps": shape_parts,
        "decay": decay, "decays": float(np.std(own)),
        "hard": [float(np.mean([c["hard"] for c in firsts])), float(np.mean([c["hard"] for _, c in others]))],
    }


def follow(sound: np.ndarray, low: float, high: float) -> tuple[np.ndarray, np.ndarray]:
    """Pitch every 10 ms, and by how many dB the harmonics there stand over the gaps between them. Vocoder trackers lose a
    roar in echo and roughness; this one takes the path through the pitches whose harmonics up to 2.5 kHz fit best.
    """
    size, step = RATE * 64 // 1000, RATE // 100
    pad = np.pad(sound, size // 2)
    frames = np.stack([pad[n : n + size] for n in range(0, len(sound), step)]) * np.hanning(size)
    spectra = 10 * np.log10(np.abs(np.fft.rfft(frames, 4 * size)) ** 2 + 1e-12)
    spectra = np.clip(spectra - uniform_filter1d(spectra, round(400 * 4 * size / RATE), axis=1), -15, 25)
    f = np.fft.rfftfreq(4 * size, 1 / RATE)
    grid = low * 2 ** (np.arange(int(np.log2(high / low) * 72) + 1) / 72)
    score = np.empty((len(spectra), len(grid)))
    for i, f0 in enumerate(grid):
        k = np.arange(1, int(2500 / f0) + 1)
        over = np.stack([np.interp(k * f0, f, row) - np.interp((k - 0.5) * f0, f, row) for row in spectra])
        score[:, i] = over @ (1 / np.sqrt(k)) / (1 / np.sqrt(k)).sum()
    # a step costs by how far it goes, but a jump of any size the same, so that the voice can jump
    cost = np.minimum(24 * np.abs(np.log2(grid[:, None] / grid[None, :])), 12.0)
    best, back = score[0], np.zeros(score.shape, int)
    for n in range(1, len(score)):
        total = best[None, :] - cost
        back[n] = total.argmax(1)
        best = total.max(1) + score[n]
    path = [int(best.argmax())]
    for n in range(len(score) - 1, 0, -1):
        path.append(back[n, path[-1]])
    path = np.array(path[::-1])
    return grid[path], score[np.arange(len(score)), path]


def roar(folder: pathlib.Path, source: str | tuple[int, str], start: float, end: float, low: int, high: int) -> dict:
    """The course of one roar: every 20 ms its pitch in Hz and loudness in dB under its loudest, every 100 ms the colour of
    the throat (dB per band under the whole, about an octave wide above 2 kHz) and the share of noise in each group of four bands.
    """
    whole = audio(folder, source, (0, 3600), RATE).astype(float)
    quiet = floor(whole, ROAR_BANDS, mel=True).sum()
    sound = np.ascontiguousarray(whole[round(start * RATE) : round(end * RATE)])
    step = RATE // 50
    pad = np.pad(sound, step)
    power = np.array([(pad[n : n + 2 * step] ** 2).mean() for n in range(step // 2, len(sound) + step // 2 - step + 1, step)])
    level = 10 * np.log10(np.maximum(power - quiet, 1e-3 * power) + 1e-20)
    level -= np.percentile(level, 95)
    # from where it can first be heard to where it has all but gone: the echo after that is not the stag
    heard = np.flatnonzero(level > -24)
    first, last = heard[0], np.flatnonzero(level > -14)[-1] + 2
    pitch, clear = follow(sound, low, high)
    # where no harmonics show, the pitch goes straight on to where they show again
    seen = clear > 3
    pitch = np.exp(np.interp(np.arange(len(pitch)), np.flatnonzero(seen), np.log(pitch[seen])))
    at = np.arange(len(pitch)) * 0.01
    envelope = pyworld.cheaptrick(sound, pitch, at, RATE, f0_floor=75)
    noisy = pyworld.d4c(sound, pitch, at, RATE, threshold=0) ** 2  # share of the power that is noise
    share = hats(2 * (envelope.shape[1] - 1), ROAR_BANDS, mel=True)
    bands = envelope @ share.T
    parts = (envelope * noisy) @ share.T
    spans = [slice(n, n + 10) for n in range(2 * first, 2 * last - 5, 10)]
    colour = np.maximum(db(np.stack([bands[w].mean(0) / bands[w].mean(0).sum() for w in spans])), -45)
    # up to 2 kHz (the first 14 bands, each about a third of an octave) as traced, so that the loudness wanders between
    # groups of partials; above only the slow shape, about an octave wide: the engine rings the resonances itself
    weights = np.array([1, 2, 3, 4, 3, 2, 1]) / 16
    wide = np.stack([np.convolve(np.pad(row, 3, mode="edge"), weights, "valid") for row in colour])
    colour[:, 14:] = wide[:, 14:]
    noise = np.stack([
        [parts[w, g : g + NOISE_GROUP].sum() / bands[w, g : g + NOISE_GROUP].sum() for g in range(0, ROAR_BANDS[2], NOISE_GROUP)]
        for w in spans
    ])
    n = np.arange(first, min(last, len(level)))
    return {
        "pitch": np.round(pitch[np.minimum(2 * n + 1, len(pitch) - 1)]).astype(int).tolist(),
        "level": np.round(np.maximum(level[n], -30)).astype(int).tolist(),
        "colour": np.round(colour).astype(int).tolist(),
        "noise": np.round(100 * noise).astype(int).tolist(),
    }


def stag(folder: pathlib.Path) -> dict:
    roars = []
    for row in ROARS:
        roars.append(roar(folder, *row))
        r = roars[-1]
        print(
            f"{row[0]} {row[1]}: {len(r['pitch']) * 0.02:.2f} s, pitch {min(r['pitch'])} to {max(r['pitch'])} Hz, "
            f"noise {np.mean(r['noise']) / 100:.2f}, low noise {np.mean(np.array(r['noise'])[:, :3]) / 100:.2f}"
        )
    return {"roars": roars}

# Creaks of trees: (recording, from, how long, in seconds), single ones picked by how far they stand out
CREAKS: list[tuple[str, float, float]] = [
    ("felix.blume/414115", 97.67, 1.37),
    ("felix.blume/414115", 133.76, 1.33),
    ("felix.blume/414115", 127.64, 0.34),
    ("felix.blume/414115", 154.87, 0.73),
    ("felix.blume/414115", 82.56, 0.62),
    ("felix.blume/414115", 104.88, 0.45),
    ("felix.blume/414115", 90.22, 0.46),
    ("felix.blume/414115", 137.48, 0.57),
    ("felix.blume/414115", 145.45, 1.83),
    ("felix.blume/414115", 91.13, 0.4),
    ("felix.blume/414115", 110.83, 0.48),
    ("felix.blume/414115", 106.55, 0.29),
    ("felix.blume/414115", 152.77, 0.61),
    ("felix.blume/414115", 170.5, 0.39),
    ("felix.blume/414115", 173.69, 1.82),
    ("felix.blume/414115", 12.48, 0.53),
    ("felix.blume/414115", 88.23, 0.61),
    ("felix.blume/414115", 153.75, 0.35),
    ("Sacha.Julien/726217", 49.09, 1.34),
    ("Sacha.Julien/726217", 40.39, 1.31),
    ("Sacha.Julien/726217", 46.74, 1.12),
    ("Sacha.Julien/726217", 42.71, 0.66),
    ("Sacha.Julien/726217", 37.05, 1.5),
    ("Sacha.Julien/726217", 1.68, 0.84),
    ("Sacha.Julien/726217", 12.75, 0.72),
    ("Sacha.Julien/726217", 32.92, 1.88),
    ("Sacha.Julien/726217", 44.55, 0.56),
    ("Sacha.Julien/726217", 4.95, 1.32),
    ("Sacha.Julien/726217", 18.42, 1.15),
    ("Sacha.Julien/726217", 23.4, 0.5),
    ("vhio/811076", 216.31, 1.89),
    ("vhio/811076", 179.1, 1.14),
    ("vhio/811076", 356.37, 0.71),
    ("vhio/811076", 359.89, 1.22),
    ("vhio/811076", 363.35, 0.39),
    ("vhio/811076", 177.14, 0.38),
    ("vhio/811076", 46.78, 0.66),
    ("felix.blume/140047", 144.12, 0.33),
    ("felix.blume/140047", 146.66, 0.54),
    ("felix.blume/140047", 29.39, 0.39),
    ("felix.blume/140047", 12.75, 0.71),
    ("felix.blume/140047", 141.91, 0.53),
    ("felix.blume/140047", 55.05, 0.48),
    ("etienne.leplumey/553501", 58.95, 0.36),
    ("etienne.leplumey/553501", 62.68, 0.32),
    ("etienne.leplumey/553501", 56.93, 0.45),
    ("etienne.leplumey/553501", 55.41, 0.36),
    ("etienne.leplumey/553501", 53.48, 0.48),
    ("TRP/574557", 4.77, 0.43),
    ("TRP/574557", 51.26, 0.48),
    ("TRP/574557", 41.67, 0.58),
    ("TRP/574557", 56.15, 0.65),
    ("TRP/574557", 43.32, 0.62),
    ("TRP/574557", 20.84, 0.4),
]
CREAK_RATE, CREAK_STEP = 44100, 882  # 20 ms steps


GROAN = 60  # more jumps a second than this have a pitch


def semitones(a: float, b: float) -> float:
    return float(12 * np.log2(b / a))


def slip(rate: np.ndarray) -> tuple[int, int | None] | None:
    """
    The first slip of the tracing in the course of a groan, which no recording shows: a jump of more than 4 semitones
    that comes back within 0.16 s (returns where it starts and ends) or that lands near half or double (where it starts,
    and None). Changes between clicks and groan are no slips.
    """
    for i in range(1, len(rate)):
        before = rate[i - 1]
        if before <= GROAN or abs(semitones(before, rate[i])) <= 4:
            continue
        for k in range(i + 1, min(i + 9, len(rate))):
            if rate[k] > GROAN and abs(semitones(before, rate[k])) <= 4 and abs(semitones(rate[k - 1], rate[k])) > 4:
                return i, k
        if len(rate) > i + 2 and min(rate[i : i + 3]) > GROAN and abs(abs(semitones(before, rate[i])) - 12) < 2.5:
            return i, None
    # a V: down and up again within 0.16 s on either side, even where no single step is that large
    for j in range(1, len(rate) - 1):
        left, right = max(0, j - 8) + int(np.argmax(rate[max(0, j - 8) : j])), j + 1 + int(np.argmax(rate[j + 1 : j + 9]))
        lower = min(rate[left], rate[right])
        if lower > GROAN and semitones(lower, rate[j]) < -6:
            return left + 1, right
    return None


def unslipped(rate: np.ndarray) -> np.ndarray | None:
    """`rate` with its slips put back into line, or None if that does not settle them."""
    rate = rate.copy()
    for _ in range(10):
        found = slip(rate)
        if not found:
            return rate
        i, k = found
        if k:
            rate[i:k] = np.geomspace(rate[i - 1], rate[k], k - i + 2)[1:-1]
            continue
        # the shorter of the two stretches beside the leap is the slipped one
        leaps = [j for j in range(1, len(rate)) if abs(semitones(rate[j - 1], rate[j])) > 4]
        start = max((j for j in leaps if j < i), default=0)
        end = min((j for j in leaps if j > i), default=len(rate))
        times = 2.0 if rate[i - 1] > rate[i] else 0.5
        if end - i <= i - start:
            rate[i:end] *= times
        else:
            rate[start:i] /= times
    return None


def creak(folder: pathlib.Path, source: str, at: float, seconds: float) -> dict | None:
    """
    The course of one creak: how many jumps of the sliding wood there are a second, and how loud it is, in steps of 20 ms.
    A groan has a pitch, which is the rate; single clicks are counted one by one.
    """
    start = max(0.0, at - 2)
    sound = audio(folder, source, (start, at + seconds + 2), CREAK_RATE).astype(float)
    band = sosfiltfilt(butter(4, [150, 5000], "bandpass", fs=CREAK_RATE, output="sos"), sound)
    a, b = int(max(0.0, at - 0.1 - start) * CREAK_RATE), int((at + seconds + 0.1 - start) * CREAK_RATE)
    around = [np.sqrt(np.mean(band[i : i + CREAK_STEP] ** 2)) for i in range(0, len(band) - CREAK_STEP, CREAK_STEP)]
    quiet = np.percentile(around, 10)
    level = np.array([np.sqrt(np.mean(band[i : i + CREAK_STEP] ** 2)) for i in range(a, b - CREAK_STEP + 1, CREAK_STEP)])
    on = np.flatnonzero(level > max(3 * quiet, 0.07 * level.max()))
    first, last = on[0], on[-1] + 1
    clicks_of = uniform_filter1d(np.abs(sosfiltfilt(butter(2, 600, "highpass", fs=CREAK_RATE, output="sos"), sound)), 66)
    floor = np.percentile(clicks_of, 20)
    peaks, _ = find_peaks(clicks_of[a:b], distance=int(0.004 * CREAK_RATE), prominence=max(4 * floor, 0.12 * clicks_of[a:b].max()), wlen=int(0.03 * CREAK_RATE))
    clicks = peaks / CREAK_RATE
    rate = np.zeros(len(level))
    for i in range(len(level)):
        mid = a + i * CREAK_STEP + CREAK_STEP // 2
        window = band[mid - 1102 : mid + 1103] - band[mid - 1102 : mid + 1103].mean()
        repeats = np.fft.irfft(np.abs(np.fft.rfft(window, 8192)) ** 2)[: len(window) // 2 + 200]
        repeats /= (repeats[0] + 1e-20) * np.maximum(1 - np.arange(len(repeats)) / len(window), 0.3)
        lags, _ = find_peaks(repeats[: CREAK_RATE // 60])
        lags = lags[lags >= CREAK_RATE // 1000]
        best = repeats[lags].max() if len(lags) else 0
        t = (mid - a) / CREAK_RATE
        if best > 0.55:  # a groan
            rate[i] = CREAK_RATE / lags[repeats[lags] > 0.85 * best][0]
        elif len(clicks) > 1:
            k = min(max(np.searchsorted(clicks, t), 1), len(clicks) - 1)
            gap = clicks[k] - clicks[k - 1]
            if clicks[k - 1] - 0.1 < t < clicks[k] + 0.1 and gap < 0.25:
                rate[i] = 1 / gap
    rate, level = rate[first:last], level[first:last]
    known = np.flatnonzero(rate)
    rate = np.exp(np.interp(np.arange(len(rate)), known, np.log(rate[known])))
    rate = unslipped(np.exp(median_filter(np.log(np.clip(rate, 5, 800)), 5, mode="nearest")))
    if rate is None:
        return None
    # the engine lowers fast rates and moves each creak up or down by up to a fifth, which can turn another leap into one
    # of about an octave: drop those too
    heard = np.where(rate > GROAN, GROAN * (rate / GROAN) ** 0.65, rate)
    for moved in (heard * np.exp(higher) for higher in np.linspace(-0.2, 0.2, 21)):
        # a leap of more than an octave too: drawn longer, one of its two halves sounds like a leap of an octave
        leap = (np.minimum(moved[1:], moved[:-1]) > GROAN) & (np.abs(12 * np.log2(moved[1:] / moved[:-1])) > 9.5)
        if leap.any() or slip(moved):
            return None
    loud = np.maximum(20 * np.log10(level / level.max() + 1e-9), -30)
    return {"rate": np.round(rate).astype(int).tolist(), "level": np.round(loud).astype(int).tolist()}


def rounded(value: object) -> object:
    """Arrays as lists, numbers with two decimals."""
    if isinstance(value, dict):
        return {key: rounded(v) for key, v in value.items()}
    if isinstance(value, (list, tuple, np.ndarray)):
        return [rounded(v) for v in value]
    return round(float(value), 2)


if __name__ == "__main__":
    folder = pathlib.Path(sys.argv[1])
    goal = pathlib.Path(__file__).with_name("model.json")
    model = json.loads(goal.read_text())
    model["thunder"] = rounded(thunder(folder))
    model["stag"] = stag(folder)
    model["creak"] = [course for row in CREAKS if (course := creak(folder, *row))]
    model["calls"].pop("roar", None)
    print({name: f"{len(json.dumps(model[name], separators=(',', ':'))) / 1000:.1f} KB" for name in ("thunder", "stag", "creak")})
    goal.write_text(json.dumps(model, separators=(",", ":")))
