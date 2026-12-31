# /// script
# requires-python = "==3.12.*"
# dependencies = ["numpy", "scipy"]
# ///
"""Take single crackles of small wood fires apart and write them to model.json.

    uv run measure_fire.py ~/.cache/nature-sounds

Every crackle that stands out in the recordings is found. The clear ones that stand alone are sorted into six kinds by
their spectrum, length and onset, and of each kind the clearest are taken apart into short tones that die away
(matching pursuit), against the noise heard just before. The engine draws every crackle anew as a blend of two of a kind.
Recordings are under CC0.
"""

import itertools
import json
import pathlib
import sys

import numpy as np
from scipy import fft, signal
from scipy.cluster.vq import kmeans2
from scipy.ndimage import percentile_filter

from measure_calls import audio

RATE = 44100
HOP = 44  # 1 ms
# (recording, clean parts in seconds)
FIRES: list[tuple[str, list[tuple[float, float]]]] = [
    ("SKrafft/681366", [(3, 15), (20, 32), (45, 57), (65, 77)]),
    ("RyanKingArt/695769", [(2, 14), (18, 30), (36, 48), (55, 67)]),
    ("Spandau/40699", [(20, 32), (60, 72), (100, 112), (120, 132)]),
    ("ghosting11/721816", [(19, 31), (31, 43), (47, 59)]),
    ("KVV_Audio/714776", [(1, 13), (20, 32), (36, 48)]),
    ("europa143/548142", [(1, 13), (13, 25)]),
    ("Sauron974/204348", [(0, 60)]),
    ("SamuelGremaud/459391", [(0, 50)]),
    ("SamuelGremaud/459392", [(0, 45)]),
]
KINDS = ["tick", "click", "knock", "snap", "crunch", "spit"]
# clearest events taken of each kind, at most a third of them from one recording
EACH = 34
# the longest crackle in samples and the most tones kept of one
LONGEST, MOST = 2048, 30
# what the tones are picked from: pitches, and how long they take to die away to 1/e, in samples
FREQS = np.geomspace(150, 14000, 60)
TAUS = np.array([0.1, 0.2, 0.4, 0.8, 1.6, 3.2, 6.4, 12.8]) * RATE / 1000
# a tone lasts between a third of a swing and seven swings: wood swallows high tones sooner than low ones
ATOMS = [(f, tau, soft) for f in FREQS for tau in TAUS for soft in (0, 1) if 0.35 / f <= tau / RATE <= 7 / f or (f > 3500 and tau == TAUS[0])]


def shape(f: float, tau: float, soft: int, phase: float) -> np.ndarray:
    """A tone as the engine makes it: it starts at once, or within 0.4 tau, and dies away in tau samples."""
    n = np.arange(min(LONGEST, int(5 * tau) + 4))
    return (1 - np.exp(-(n + 0.5) / (0.4 * tau if soft else 1.3))) * np.exp(-n / tau) * np.cos(2 * np.pi * f * n / RATE + phase)


def onsets(x: np.ndarray) -> list[tuple[int, int, float, float]]:
    """Crackles in x as (first sample, end, peak, noise floor), found in its envelope of 1 ms steps."""
    frames = len(x) // HOP
    cut = x[: frames * HOP].reshape(frames, HOP)
    env, rms = np.abs(cut).max(1), np.sqrt((cut**2).mean(1)) + 1e-9
    floor, crest = percentile_filter(rms, 20, size=600), percentile_filter(env, 50, size=600)
    found = []
    k = 4
    while k < frames - 60:
        if rms[k] <= 3.2 * max(np.mean(rms[k - 4 : k - 1]), floor[k]) or env[k] <= 3.5 * crest[k]:
            k += 1
            continue
        top = k + int(np.argmax(env[k : k + 4]))
        peak = env[top]
        start = max(0, (k - 1) * HOP)
        first = start + int(np.argmax(np.abs(x[start : (top + 1) * HOP]) > max(0.15 * peak, 2.5 * floor[k])))
        end = top + 1  # until 26 dB below its loudest or down in the noise, or until the next one
        while end < min(frames, top + 80) and np.mean(rms[end : end + 3]) > max(0.05 * rms[k : top + 1].max(), 1.6 * floor[k]):
            if rms[end] > 2.5 * np.mean(rms[end - 3 : end]) and env[end] > 0.25 * peak:
                break
            end += 1
        found.append((first, end * HOP, float(peak), float(floor[k])))
        k = max(end, k + 3)
    return found


def features(x: np.ndarray, found: list[tuple[int, int, float, float]], i: int) -> dict:
    """What tells the crackle `i` of `found` in `x` apart."""
    a, b, peak, floor = found[i]
    before = x[max(0, a - 450) : max(1, a - 20)]
    body = x[a : min(b, a + LONGEST)]
    energy = np.cumsum(body**2) / np.sum(body**2)
    spectrum = np.abs(np.fft.rfft(body, 4096)) ** 2
    f = np.fft.rfftfreq(4096, 1 / RATE)
    bands = np.array([spectrum[(f >= low) & (f < high)].sum() for low, high in itertools.pairwise(EDGES)])
    return {
        "snr": 20 * np.log10(peak / (floor * 3 + 1e-9)),
        "single": bool(np.sqrt(np.mean(before**2)) < 0.07 * peak and (i == 0 or a - found[i - 1][0] > 0.015 * RATE) and b - a > 2 * HOP),
        "length": (b - a) / RATE,
        "rise": int(np.argmax(np.abs(body[:300]))) / RATE,
        "t50": float(np.searchsorted(energy, 0.5)) / RATE,
        "t90": float(np.searchsorted(energy, 0.9)) / RATE,
        "bands": bands / bands.sum(),
        "centroid": float((spectrum * f).sum() / spectrum.sum()),
    }


EDGES = [150, 300, 600, 1200, 2400, 4800, 9600, 16000]


def sort(events: list[dict]) -> None:
    """Give every event its kind (k-means on spectrum, length and onset) and how far it is from the middle of its kind."""
    table = np.array([
        np.r_[np.log10(e["bands"] + 0.01) * 1.6, np.log10(e["t50"] + 2e-4) * 1.2, np.log10(e["t90"] + 5e-4) * 1.5, np.log10(e["rise"] + 2e-4) * 0.7]
        for e in events
    ])
    table -= table.mean(0)
    runs = [kmeans2(table, len(KINDS), rng=seed, minit="++", iter=60) for seed in range(20)]
    centres, labels = min(runs, key=lambda run: float(((table - run[0][run[1]]) ** 2).sum()))
    middle = {k: {key: np.median([e[key] for e, label in zip(events, labels) if label == k]) for key in ("centroid", "t90")} for k in range(len(KINDS))}
    # named by what sets them apart: the lowest, the highest, the two longest, and the lower of the two left
    rest = sorted(middle, key=lambda k: middle[k]["centroid"])
    names = {rest.pop(0): "knock", rest.pop(): "tick"}
    rest.sort(key=lambda k: -middle[k]["t90"])
    names[rest.pop(0)], names[rest.pop(0)] = "spit", "crunch"
    rest.sort(key=lambda k: middle[k]["centroid"])
    names[rest[0]], names[rest[1]] = "click", "snap"
    for e, label, row in zip(events, labels, table):
        e["kind"], e["dist"] = names[int(label)], float(((row - centres[label]) ** 2).sum())


def choose(events: list[dict]) -> list[dict]:
    """The clearest crackles of each kind, from as many recordings as have them."""
    rng = np.random.default_rng(3)
    chosen = []
    for kind in KINDS:
        own = [e for e in events if e["kind"] == kind]
        near = np.percentile([e["dist"] for e in own], 85)
        own = [e for e in own if e["snr"] > (26 if kind == "spit" else 22) and e["dist"] < near]
        order = np.argsort([-(e["snr"] + rng.uniform(0, 25)) for e in own])
        count: dict[str, int] = {}
        taken = []
        for i in order:
            source = own[i]["source"]
            if count.get(source, 0) < EACH // 3 and len(taken) < EACH:
                count[source] = count.get(source, 0) + 1
                taken.append(own[i])
        chosen += taken
    return chosen


class Pursuit:
    """Takes a crackle apart: again and again the tone that explains the most of what is left, above the noise."""

    def __init__(self) -> None:
        self.spectra = np.empty((2, len(ATOMS), 4096 // 2 + 1), np.complex64)
        self.inverse = np.empty((len(ATOMS), 3), np.float32)
        for k, (f, tau, soft) in enumerate(ATOMS):
            c, s = shape(f, tau, soft, 0), shape(f, tau, soft, -np.pi / 2)
            i = np.linalg.inv([[c @ c, c @ s], [c @ s, s @ s]])
            self.inverse[k] = i[0, 0], i[0, 1], i[1, 1]
            self.spectra[:, k] = np.conj(fft.rfft(c, 4096)), np.conj(fft.rfft(s, 4096))

    def fit(self, x: np.ndarray, noise: np.ndarray) -> list[tuple[int, float, float, int, float, float]]:
        """Tones (start, pitch, tau, soft, amplitude, phase) of `x`, given the noise power around each tone's pitch."""
        left, total, n = x.copy(), x @ x, len(x)
        found = []
        for _ in range(40):
            spectrum = fft.rfft(left, 4096).astype(np.complex64)
            gain, best = 0.0, None
            for a in range(0, len(ATOMS), 128):
                u, v = (fft.irfft(half[a : a + 128] * spectrum, 4096, workers=2)[:, :n] for half in self.spectra)
                i = self.inverse[a : a + 128, :, None]
                energy = i[:, 0] * u * u + 2 * i[:, 1] * u * v + i[:, 2] * v * v - 5 * noise[a : a + 128, None]
                k, t = divmod(int(np.argmax(energy)), n)
                if energy[k, t] > gain:
                    gain, best = float(energy[k, t]), (a + k, t, float(u[k, t]), float(v[k, t]))
            if best is None or gain < 0.002 * total:
                break
            k, t, u, v = best
            i00, i01, i11 = self.inverse[k]
            cos, sin = i00 * u + i01 * v, i01 * u + i11 * v
            f, tau, soft = ATOMS[k]
            amp, phase = float(np.hypot(cos, sin)), float(np.arctan2(-sin, cos))
            tone = amp * shape(f, tau, soft, phase)[: n - t]
            left[t : t + len(tone)] -= tone
            found.append((t, f, tau, soft, amp, phase))
            if left @ left < 0.04 * total:
                break
        return found


def cut(sound: np.ndarray, event: dict, events: list[dict]) -> tuple[np.ndarray, np.ndarray]:
    """The samples of `event` in the raw `sound` around it, and the noise heard before it at each tone's pitch."""
    x = signal.sosfilt(signal.butter(4, 90 if event["kind"] == "knock" else 180, "high", fs=RATE, output="sos"), sound)
    a = RATE // 10
    end = a + min(LONGEST - 22, int(event["length"] * RATE) + 660)
    for other in events:  # up to the next crackle that is no follower of this one
        gap = other["at"] - event["at"]
        if other["source"] == event["source"] and 0.004 < gap < 0.05 and other["peak"] > 0.8 * event["peak"]:
            end = min(end, a + int(gap * RATE) - 20)
    piece = x[a - 22 : end].copy()
    fade = min(64, len(piece) // 4)
    piece[-fade:] *= np.linspace(1, 0, fade)
    f, power = signal.welch(x[a - 2048 : a - 44], RATE, nperseg=512, average="median")
    return piece, np.interp([atom[0] for atom in ATOMS], f, power * RATE / 2).astype(np.float32)


def packed(found: list[tuple[int, float, float, int, float, float]]) -> list[int]:
    """The strongest tones of a crackle as whole numbers, five each: start in samples, pitch in Hz, tau in samples
    (negative for a soft start), amplitude in thousandths of the crackle's peak and phase in 64ths of a turn."""
    tones = [amp * shape(f, tau, soft, phase) for _, f, tau, soft, amp, phase in found]
    order = sorted(range(len(found)), key=lambda i: -float(tones[i] @ tones[i]))
    kept = [i for i in order[:MOST] if tones[i] @ tones[i] > 0.0025 * (tones[order[0]] @ tones[order[0]])]
    whole = np.zeros(2 * LONGEST)
    for i in kept:
        whole[found[i][0] : found[i][0] + len(tones[i])] += tones[i]
    peak = np.abs(whole).max()
    numbers: list[int] = []
    for i in kept:
        t, f, tau, soft, amp, phase = found[i]
        numbers += [t, round(f), max(1, round(tau)) * (-1 if soft else 1), round(1000 * amp / peak), round(phase * 32 / np.pi) % 64]
    return numbers


def fire(folder: pathlib.Path) -> dict[str, list[list[int]]]:
    events: list[dict] = []
    for source, parts in FIRES:
        for part in parts:
            x = audio(folder, source, part, RATE).astype(np.float64)
            x = signal.sosfilt(signal.butter(2, 150, "high", fs=RATE, output="sos"), x)
            found = onsets(x)
            events += [
                dict(features(x, found, i), source=source, part=part, at=part[0] + a / RATE, peak=peak)
                for i, (a, _, peak, _) in enumerate(found)
            ]
        print(f"{source}: {sum(e['source'] == source for e in events)} crackles")
    clear = [e for e in events if e["single"] and e["snr"] > 20 and e["length"] > 0.0025]
    sort(clear)
    pursuit = Pursuit()
    kinds: dict[str, list[tuple[float, list[int]]]] = {kind: [] for kind in KINDS}
    for event in choose(clear):
        sound = audio(folder, event["source"], (event["at"] - 0.1, event["at"] + 0.06), RATE).astype(np.float64)
        found = pursuit.fit(*cut(sound, event, events))
        if len(found) >= 3:
            kinds[event["kind"]].append((event["centroid"], packed(found)))
    print(f"{len(events)} crackles, {len(clear)} clear and single; taken apart:", {kind: len(own) for kind, own in kinds.items()})
    # sorted by colour, so that the engine can blend neighbours
    return {kind: [numbers for _, numbers in sorted(own)] for kind, own in kinds.items()}


if __name__ == "__main__":
    goal = pathlib.Path(__file__).with_name("model.json")
    model = json.loads(goal.read_text())
    model["fire"] = fire(pathlib.Path(sys.argv[1]))
    print(f"{len(json.dumps(model['fire'], separators=(',', ':'))) / 1000:.1f} KB")
    goal.write_text(json.dumps(model, separators=(",", ":")))
