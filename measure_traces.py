# /// script
# requires-python = "==3.12.*"
# dependencies = ["numpy", "scipy", "pyworld", "setuptools<80"]
# ///
"""Learn what thunder and a roaring red deer stag are like from recordings, and write those numbers to model.json.

    uv run measure_traces.py ~/.cache/nature-sounds

Each strike and each roar is first traced: how much power each band of pitches holds over time, for a roar also its pitch
and how much of it is noise, the way a vocoder takes a voice apart. No trace is kept. What goes into the model are typical
values, how widely they spread and how they change together, and the engine draws every strike and roar from those.
Recordings are under CC0 or CC BY.
"""

import json
import pathlib
import sys

import numpy as np
import pyworld
from scipy.ndimage import median_filter, uniform_filter1d
from scipy.signal import find_peaks

from measure_calls import audio, download

RATE = 32000
# Thunder: (recording, from, to in seconds, how far away in km, judged by ear and by how much of the high pitches is left)
STRIKES: list[tuple[str, float, float, float]] = [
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
    ("Shuhmi/855569", 0.0, 9.4, 3.0),
    ("Robo9418/858322", 6.6, 18.0, 4.0),
    ("Robo9418/858322", 228.65, 243.5, 4.0),
    ("Robo9418/858322", 271.65, 283.0, 4.0),
    ("TRP/574386", 0.75, 30.0, 5.0),
    ("bastipictures/243782", 3.8, 15.2, 5.0),
    ("Soojay/319568", 43.75, 60.0, 5.0),
    ("BobVoldar/868957", 29.5, 58.0, 5.0),
    ("richwise/361401", 231.1, 260.0, 7.0),
    ("richwise/361401", 317.75, 348.0, 7.0),
    ("xUMR/486557", 0.0, 16.4, 7.0),
]
# Whole roars: (recording, from, to in seconds). A recording is "user/number", an iNaturalist sound (number, type). Those
# of one recording are in the order they were roared, so that the pauses within a bout show.
ROARS: list[tuple[str | tuple[int, str], float, float]] = [
    ("naturenotesuk/757773", 90.9, 92.55),
    ("naturenotesuk/757773", 93.1, 94.85),
    ("naturenotesuk/757773", 134.55, 136.45),
    ("naturenotesuk/757773", 136.9, 138.35),
    ("Robert.Crosley/776204", 9.65, 11.9),
    ("Robert.Crosley/776204", 12.55, 13.8),
    ("Robert.Crosley/776204", 16.6, 20.05),
    ("Robert.Crosley/776204", 20.75, 21.75),
    ("Robert.Crosley/776204", 24.4, 27.25),
    ((548017, "mp3"), 52.15, 53.8),
    ((548017, "mp3"), 55.15, 58.7),
    ("Sadiquecat/826421", 26.15, 28.05),
    ("Sadiquecat/826421", 34.2, 36.05),
]
# Both kinds of band overlap their neighbours so that the powers add up: (lowest and highest pitch, how many)
THUNDER_BANDS, ROAR_BANDS = (25, 8000, 18), (60, 8000, 24)
TICK = 0.005  # s
KNOTS = [0.0, 0.5, 1.0, 2.0, 3.0, 4.0, 6.0, 8.0, 12.0, 18.0, 26.0]  # s after the loudest second, where the loudness is told
PITCH_POINTS, SHAPE_POINTS = 12, 8  # moments of a roar, from its start to its end
NOISE_GROUP = 4  # bands of a roar that share one noise figure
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
    # how much the seconds of the roll swell and fade about the five around them
    later = (mean - db(uniform_filter1d(total[: len(level)], 5 * second, mode="nearest")))[top + second : top + 12 * second]
    swell = float(np.std(later)) if len(later) > 2 * second else np.nan
    shares = power / np.maximum(power.sum(0), 1e-12)

    def shape(a: float, b: float) -> np.ndarray | None:
        part = power[:, round(a / TICK) : round(b / TICK)]
        return db(part.sum(1) / part.sum()) if part.size and part.sum() else None

    early, late = shape(0, min(4.0, seconds)), shape(6.0, seconds)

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
        "km": km, "seconds": float(seconds), "top": top * TICK, "roll": roll, "under": under, "swell": swell, "early": early, "late": late, "claps": claps,
        "wiggle": float(np.std(wiggle)), "memory": float(np.clip(np.corrcoef(wiggle[1:], wiggle[:-1])[0, 1], 0.05, 0.95)),
    }


def thunder(folder: pathlib.Path) -> dict:
    found = []
    for row in STRIKES:
        found.append(strike(folder, *row))
        f = found[-1]
        print(f"{row[0]} {row[3]} km: {f['seconds']:.1f} s, {len(f['claps'])} claps")
    km = np.log(np.array([f["km"] for f in found]) / 2)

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
    level, level_slope, over_distance = by_distance(filled)
    _, level_parts = components(over_distance, 2)
    early = np.array([f["early"] for f in found])
    late = np.array([f["late"] for f in found if f["late"] is not None])
    colour, colour_slope, left = by_distance(early)
    # smooth over neighbouring bands: the fit of one band alone is shaky
    colour_slope = uniform_filter1d(colour_slope, 3, mode="nearest")
    _, colour_parts = components(left, 2)
    drift = np.mean([f["late"] - f["early"] for f in found if f["late"] is not None], 0)

    claps = [(f, c) for f in found for c in f["claps"]]
    firsts = [max(f["claps"], key=lambda c: c["level"]) for f in found if f["claps"]]
    others = [(f, c) for f, c in claps if c is not max(f["claps"], key=lambda x: x["level"])]
    gaps = [np.log(np.diff([c["at"] for c in f["claps"]])) for f in found if len(f["claps"]) > 1]
    gaps = np.concatenate(gaps)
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
        x = np.log([f["km"] / 2 for f, _ in of])
        y = np.log([c["rise"] for _, c in of])
        slope, base = np.polyfit(x, y, 1)
        return [base, slope, float(np.std(y - base - slope * x))]

    lead = np.log([max(f["top"], 0.02) for f in found])
    lead_slope, lead_base = np.polyfit(km, lead, 1)
    seconds = np.log([f["seconds"] for f in found])
    wiggle = float(np.mean([f["wiggle"] for f in found]))

    print(f"thunder: {len(found)} strikes ({len(late)} last past 6 s), {len(claps)} claps, {len(gaps)} gaps")
    return {
        "seconds": spread(seconds),
        "knots": KNOTS, "roll": level, "rollByKm": level_slope, "rolls": level_parts, "under": float(np.mean([f["under"] for f in found])),
        "colour": colour, "colourByKm": colour_slope, "colours": colour_parts, "drift": drift,
        "wiggle": [wiggle, float(np.mean([f["memory"] for f in found]))],
        "swell": float(np.nanmedian([f["swell"] for f in found])),
        "lead": [lead_base, lead_slope, float(np.std(lead - lead_base - lead_slope * km))],
        "first": spread([c["level"] for c in firsts]),
        "gap": spread(gaps),
        "over": [base, slope, float(np.std(over - base - slope * after))],
        "strikes": by_km([(f, max(f["claps"], key=lambda c: c["level"])) for f in found]), "rise": by_km(others),
        "clap": shape, "claps": shape_parts,
        "decay": decay, "decays": float(np.std(own)),
        "hard": [float(np.mean([c["hard"] for c in firsts])), float(np.mean([c["hard"] for _, c in others]))],
    }


def roar(folder: pathlib.Path, source: str | tuple[int, str], start: float, end: float) -> dict:
    """Pitch, spectral envelope and share of noise every 20 ms, measured with the vocoder WORLD."""
    whole = audio(folder, source if isinstance(source, str) else download(folder, *source), (0, 3600), RATE).astype(float)
    quiet = floor(whole, ROAR_BANDS, mel=True)
    sound = np.ascontiguousarray(whole[round(start * RATE) : round(end * RATE)])
    f0, at = pyworld.harvest(sound, RATE, f0_floor=75, f0_ceil=260, frame_period=10)
    voiced = f0 > 0
    # a rough roar loses its pitch for moments, but not its voice: the pitch goes on straight through them
    pitch = np.interp(np.arange(len(f0)), np.flatnonzero(voiced), f0[voiced])
    envelope = pyworld.cheaptrick(sound, pitch, at, RATE, f0_floor=75)
    noisy = pyworld.d4c(sound, pitch, at, RATE, threshold=0) ** 2  # share of the power that is noise
    noisy[~voiced] = np.maximum(noisy[~voiced], 0.4)
    share = hats(2 * (envelope.shape[1] - 1), ROAR_BANDS, mel=True)
    step = round(0.02 * RATE)
    count = len(sound) // step
    loud, mix, tone = [], [], []
    for n in range(count):
        frames = slice(2 * n, 2 * n + 2)
        power = (np.pad(sound, step // 2)[n * step : (n + 2) * step] ** 2).mean()
        spectrum = share @ envelope[frames].mean(0)
        loud.append(np.maximum(power * spectrum / spectrum.sum() - quiet, 0))
        part = (share @ (envelope[frames] * noisy[frames]).mean(0)) / spectrum
        mix.append([part[i : i + NOISE_GROUP] @ spectrum[i : i + NOISE_GROUP] / spectrum[i : i + NOISE_GROUP].sum() for i in range(0, len(part), NOISE_GROUP)])
        tone.append(float(np.median(pitch[frames])))
    table = np.array(loud)
    table /= np.percentile(table.sum(1), 90)
    return {"seconds": count * 0.02, "pitch": np.array(tone), "power": table, "noise": np.array(mix)}


def resample(rows: np.ndarray, points: int) -> np.ndarray:
    """`rows` over time at `points` evenly spaced moments, each the mean of the rows around it."""
    wide = max(1, round(len(rows) / points))
    smooth = uniform_filter1d(rows.astype(float), wide, axis=0, mode="nearest")
    at = np.linspace(0, len(rows) - 1, points)
    if rows.ndim == 1:
        return np.interp(at, np.arange(len(rows)), smooth)
    return np.stack([np.interp(at, np.arange(len(rows)), column) for column in smooth.T], 1)


def stag(folder: pathlib.Path) -> dict:
    found = []
    for row in ROARS:
        found.append(roar(folder, *row))
        f = found[-1]
        print(f"{row[0]} {row[1]}: {f['seconds']:.2f} s, pitch {f['pitch'].min():.0f} to {f['pitch'].max():.0f} Hz, noise {f['noise'].mean():.2f}")

    # pitch: its level, its course from start to end, and the moments where it jumps away from that course
    notes = [np.log(f["pitch"]) for f in found]
    levels = [float(np.median(p)) for p in notes]
    courses = np.array([resample(median_filter(p, 25, mode="nearest") - m, PITCH_POINTS) for p, m in zip(notes, levels)])
    course, course_parts = components(courses, 2)
    jumps, sizes, longs, wiggles = 0, [], [], []
    for p in notes:
        away = p - median_filter(p, 25, mode="nearest")
        far = np.abs(away) > np.log(2) / 6  # two semitones
        edges = np.flatnonzero(np.diff(np.concatenate([[False], far, [False]]).astype(int)))
        for a, b in zip(edges[::2], edges[1::2]):
            jumps += 1
            sizes.append(float(away[a:b].mean()))
            longs.append((b - a) * 0.02)
        wiggles.append(float(np.std(away[~far])))

    # envelope: its mean course, how one roar's colour differs from another's, and how it moves within a roar
    shapes = [np.maximum(db(f["power"]), -45) for f in found]  # what lies deeper can't be heard, and would sway the fit
    course_db = np.array([resample(s, SHAPE_POINTS) for s in shapes])
    envelope = course_db.mean(0)
    _, colour_parts = components(np.array([(c - envelope).mean(0) for c in course_db]), 4)
    rest = []
    for s, c in zip(shapes, course_db):
        own = (c - envelope).mean(0)
        u = np.linspace(0, 1, len(s))
        base = np.stack([np.interp(u, np.linspace(0, 1, SHAPE_POINTS), envelope[:, b]) for b in range(s.shape[1])], 1)
        rest.append(np.clip(s - base - own, -20, 20))
    _, _, directions = np.linalg.svd(np.concatenate(rest), full_matrices=False)
    directions = directions[:4]
    scores = [r @ directions.T for r in rest]
    size = np.concatenate(scores).std(0)
    memory = [float(np.mean([np.corrcoef(s[1:, i], s[:-1, i])[0, 1] for s in scores])) for i in range(len(directions))]

    # averaging over roars blurs the resonances: how much sharper one roar's are than those of their mean
    def detail(spectrum: np.ndarray) -> float:
        return float(np.std(spectrum - uniform_filter1d(spectrum, 5, mode="nearest")))

    sharper = np.mean([detail(c.mean(0)) for c in course_db]) / detail(envelope.mean(0))
    mixes = np.array([resample(f["noise"], SHAPE_POINTS) for f in found])
    pauses = [b[1] - a[2] for a, b in zip(ROARS, ROARS[1:]) if a[0] == b[0] and b[1] - a[2] < 8]
    print(f"stag: {len(found)} roars, {len(pauses)} pauses, {jumps} jumps in {sum(f['seconds'] for f in found):.0f} s")
    return {
        "seconds": spread(np.log([f["seconds"] for f in found])),
        "level": spread(levels), "course": course, "courses": course_parts,
        "jumps": [jumps / sum(f["seconds"] for f in found), spread(np.abs(sizes))[0], float(np.mean(np.array(sizes) > 0)), float(np.mean(longs))],
        "wiggle": float(np.mean(wiggles)),
        "envelope": envelope, "sharper": sharper, "colours": colour_parts,
        "moves": directions * size[:, None], "memory": memory,
        "noise": mixes.mean(0), "noises": float(np.std(mixes.mean((1, 2)))),
        "pause": spread(np.log(pauses)),
    }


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
    model["stag"] = rounded(stag(folder))
    model["calls"].pop("roar", None)
    print({name: f"{len(json.dumps(model[name], separators=(',', ':'))) / 1000:.1f} KB" for name in ("thunder", "stag")})
    goal.write_text(json.dumps(model, separators=(",", ":")))
