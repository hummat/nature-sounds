# /// script
# requires-python = ">=3.12"
# dependencies = ["h5py", "numpy", "scipy"]
# ///
"""Which measured head lets a listener hear best where a sound is?

uv run compare/ears.py [--host 0.0.0.0] [--port 8791]   the listening test; answers go to compare/ears.jsonl
uv run compare/ears.py result                           per head: how many right, how many front-back swaps
uv run compare/ears.py make                             heads.json from the HUTUBS measurements (downloaded once)
uv run compare/ears.py check                            how close heads.json is to the measurements

The heads are five sets of the HUTUBS HRTF database (Brinkmann and others, TU Berlin, CC BY 4.0,
https://doi.org/10.14279/depositonce-8487), and the sphere that engine.js uses now.
"""

import argparse
import base64
import io
import json
import mimetypes
import random
import urllib.request
import wave
from datetime import UTC, datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
from page import levelled
from sounds import CACHE, RATE

HERE = Path(__file__).resolve().parent
HEADS = HERE.parent / "heads.json"
ANSWERS = HERE / "ears.jsonl"
MEASURED = CACHE / "hutubs"
SOURCE = "https://sofacoustics.org/data/database/hutubs/pp{}_HRIRs_measured.sofa"

# Subject, name, and height and width of the outer ear in cm (mean of both, from AntrhopometricMeasures.csv).
CHOSEN = (
    (1, "Dummy head", (6.00, 3.20)),
    (14, "Small ears", (5.33, 2.68)),
    (25, "Large ears", (6.89, 3.34)),
    (54, "Low notch", (6.40, 3.36)),
    (78, "High notch", (5.67, 2.93)),
)
POINTS = np.geomspace(100, 18000, 40)  # Hz
ELEVATIONS = (-30, 0, 30, 60)  # degrees, rings of the grid; a single direction at 90 follows them
AZIMUTH = 15  # degrees between the directions of a ring
AZIMUTHS = np.arange(0, 360, AZIMUTH)
STEP_DB = 0.5

SIZE, TAPS = 2048, 512  # FFT and length of a rebuilt filter
BINS = np.fft.rfftfreq(SIZE, 1 / RATE)

ANSWERABLE = range(0, 360, 45)  # degrees clockwise from ahead
FRONT, BACK = (315, 0, 45), (135, 180, 225)
SPHERE = "Sphere (now)"
NAMES = [name for _, name, _ in CHOSEN] + [SPHERE]
LEAD = 0.25  # seconds of silence before a sound, so that two sounds don't run into each other
SPEED, HEAD_RADIUS = 343, 0.0875  # m/s, m, as in engine.js


# Rebuilding filters

def minimum_phase(db: np.ndarray) -> np.ndarray:
    """Impulse responses (..., TAPS) with the magnitude `db` (..., len(POINTS)) and minimum phase.

    Between the points the level is linear in the logarithm of the pitch; outside them it stays at the end value.
    """
    at = np.log(np.maximum(BINS, 1))
    flat = db.reshape(-1, db.shape[-1])
    level = np.stack([np.interp(at, np.log(POINTS), row) for row in flat]) * np.log(10) / 20
    cepstrum = np.fft.irfft(level, SIZE)
    cepstrum[:, 1:SIZE // 2] *= 2
    cepstrum[:, SIZE // 2 + 1:] = 0
    response = np.fft.irfft(np.exp(np.fft.rfft(cepstrum)), SIZE)[:, :TAPS]
    return response.reshape(*db.shape[:-1], TAPS)


# The compact form

def load() -> list[dict]:
    """The heads of heads.json, each as {"name", "db" (directions, ears, points), "itd" (directions)}.

    heads.json: {"points": [lowest Hz, highest Hz, count], "elevations": [deg], "azimuth": deg between directions,
    "db_step": dB, "heads": [{"name", "subject", "pinna_cm", "db", "itd_us"}]}.

    Directions: for each elevation in `elevations` (up is positive) a ring of azimuths 0, azimuth, ... clockwise seen from
    above (0 ahead, 90 right), then one direction straight up. With the values here that is 4 * 24 + 1 = 97.

    "db" is base64 of signed bytes, ordered direction, ear (left, right), point; times `db_step` it is the magnitude in dB
    at `count` pitches spaced evenly on a log scale from the lowest to the highest, relative to the ear's average over all
    directions (diffuse field). "itd_us" holds per direction the microseconds by which the left ear is later than the
    right one: positive for a source on the right, negative on the left.

    To rebuild: give each ear a minimum phase filter with that magnitude, then delay the left ear by max(itd, 0) and the
    right one by max(-itd, 0). The delay is what has to be added after the minimum phase filters, not the time between
    their first peaks. Between directions, take dB and itd linearly in azimuth and elevation.
    """
    data = json.loads(HEADS.read_text())
    low, high, count = data["points"]
    assert np.allclose(np.geomspace(low, high, count), POINTS) and tuple(data["elevations"]) == ELEVATIONS
    out = []
    for head in data["heads"]:
        db = np.frombuffer(base64.b64decode(head["db"]), np.int8).reshape(-1, 2, count) * data["db_step"]
        out.append({"name": head["name"], "db": db, "itd": np.array(head["itd_us"], float)})
    return out


def between(values: np.ndarray, azimuth: float, elevation: float) -> np.ndarray:
    """Values of the grid (directions, ...) at any direction."""
    at = azimuth % 360 / AZIMUTH
    left = int(at)
    share = at - left
    rings = []
    for ring in range(len(ELEVATIONS)):
        row = values[ring * len(AZIMUTHS):(ring + 1) * len(AZIMUTHS)]
        rings.append(row[left] * (1 - share) + row[(left + 1) % len(AZIMUTHS)] * share)
    heights = (*ELEVATIONS, 90)
    rings.append(values[-1])
    elevation = float(np.clip(elevation, heights[0], heights[-1]))
    upper = max(1, int(np.searchsorted(heights, elevation)))
    share = (elevation - heights[upper - 1]) / (heights[upper] - heights[upper - 1])
    return rings[upper - 1] * (1 - share) + rings[upper] * share


# The measurements

def measured(subject: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Impulse responses (directions, ears, samples), azimuths clockwise from ahead and elevations in degrees."""
    import h5py

    path = MEASURED / f"pp{subject}_HRIRs_measured.sofa"
    if not path.exists():
        MEASURED.mkdir(parents=True, exist_ok=True)
        part = path.with_suffix(".part")
        urllib.request.urlretrieve(SOURCE.format(subject), part)
        part.replace(path)
    with h5py.File(path) as file:
        responses, place = file["Data.IR"][()], file["SourcePosition"][()]
        assert file["Data.SamplingRate"][0] == RATE
    # SOFA counts azimuth counterclockwise, with the left ear first
    return responses, -np.round(place[:, 0], 3) % 360, np.round(place[:, 1], 3)


def weights(elevations: np.ndarray) -> np.ndarray:
    """Share of the sphere around each measured direction; the rings are 10 degrees apart."""
    out = np.array([(np.sin(np.radians(min(e + 5, 90))) - np.sin(np.radians(max(e - 5, -90)))) / np.sum(elevations == e)
                    for e in elevations])
    return out / out.sum()


def diffuse_power(responses: np.ndarray, elevations: np.ndarray, size: int) -> np.ndarray:
    """Power per pitch of each response relative to the ear's average over all directions."""
    power = np.abs(np.fft.rfft(responses, size)) ** 2
    return power / np.tensordot(weights(elevations), power, 1)


def smoothed(power: np.ndarray, pitches: np.ndarray, size: int) -> np.ndarray:
    """dB of the mean power in a band around each pitch, as wide as the points are apart."""
    bins = np.fft.rfftfreq(size, 1 / RATE)
    half = (POINTS[1] / POINTS[0]) ** 0.5
    bands = []
    for pitch in pitches:
        inside = (bins >= pitch / half) & (bins < pitch * half)
        if not inside.any():
            inside = np.arange(len(bins)) == np.argmin(np.abs(bins - pitch))
        bands.append(power[..., inside].mean(axis=-1))
    return 10 * np.log10(np.stack(bands, axis=-1))


def onset_delay(responses: np.ndarray) -> np.ndarray:
    """Microseconds by which the left ear is later, from the first time each response passes a tenth of its peak below 3 kHz."""
    from scipy.signal import butter, resample_poly, sosfilt

    low = sosfilt(butter(4, 3000, fs=RATE, output="sos"), np.pad(responses, ((0, 0), (0, 0), (64, 0))))
    fine = np.abs(resample_poly(low, 10, 1, axis=-1))
    first = np.argmax(fine >= 0.1 * fine.max(axis=-1, keepdims=True), axis=-1)
    return (first[:, 0] - first[:, 1]) / (10 * RATE) * 1e6


def correlation_delay(responses: np.ndarray) -> np.ndarray:
    """The same from where the two ears below 1.5 kHz match best, as a second opinion."""
    from scipy.signal import butter, resample_poly, sosfilt

    low = resample_poly(sosfilt(butter(4, 1500, fs=RATE, output="sos"), np.pad(responses, ((0, 0), (0, 0), (64, 64)))), 10, 1, axis=-1)
    size = 2 * low.shape[-1]
    spectrum = np.fft.rfft(low, size)
    match = np.fft.irfft(spectrum[:, 0] * np.conj(spectrum[:, 1]), size)
    reach = int(1.2e-3 * RATE * 10)
    lags = np.arange(-reach, reach + 1)
    return lags[np.argmax(match[:, lags], axis=1)] / (10 * RATE) * 1e6


def grid_values(values: np.ndarray, azimuths: np.ndarray, elevations: np.ndarray) -> np.ndarray:
    """Measured values (directions, ...) at the directions of the compact grid."""
    flat = values.reshape(len(values), -1)
    rings = []
    for elevation in ELEVATIONS:
        ring = elevations == elevation
        rings.append(np.stack([np.interp(AZIMUTHS, azimuths[ring], column, period=360) for column in flat[ring].T], axis=1))
    return np.concatenate([*rings, flat[elevations == 90]]).reshape(-1, *values.shape[1:])


def make() -> None:
    heads = []
    for subject, name, pinna in CHOSEN:
        responses, azimuths, elevations = measured(subject)
        power = diffuse_power(responses, elevations, 4 * SIZE)
        db = grid_values(smoothed(power, POINTS, 4 * SIZE), azimuths, elevations)
        stored = np.clip(np.round(db / STEP_DB), -127, 127).astype(np.int8)
        # what the minimum phase filters don't already hold of the delay
        own = onset_delay(minimum_phase(stored * STEP_DB))
        itd = grid_values(onset_delay(responses), azimuths, elevations) - own
        heads.append({"name": name, "subject": f"pp{subject}", "pinna_cm": pinna,
                      "db": base64.b64encode(stored.tobytes()).decode(), "itd_us": [round(x) for x in itd]})
    data = {"source": "HUTUBS HRTF database, https://doi.org/10.14279/depositonce-8487, CC BY 4.0, Brinkmann and others, "
                      "TU Berlin. Changed: diffuse field equalised, smoothed, resampled to fewer directions and pitches.",
            "points": [100, 18000, len(POINTS)], "elevations": list(ELEVATIONS), "azimuth": AZIMUTH, "db_step": STEP_DB, "heads": heads}
    HEADS.write_text(json.dumps(data, separators=(",", ":")) + "\n")
    for head in heads:
        print(f"{head['name']:12} {len(json.dumps(head, separators=(',', ':'))) / 1000:.1f} KB")


def check() -> None:
    heads = load()
    audible = (BINS >= 200) & (BINS <= 12000)
    of_pitch = 1 / BINS[audible]  # so that every octave counts the same
    of_pitch /= of_pitch.sum()
    print("Magnitude: mean error in dB from 200 Hz to 12 kHz, against the measurement as it is (raw) and smoothed like the")
    print("compact form. Delay: mean error in microseconds, by first arrival and by best match. grid: directions that are")
    print("in both grids; all: every measured direction from -30 up, between grid directions interpolated.")
    for (subject, _, _), head in zip(CHOSEN, heads):
        responses, azimuths, elevations = measured(subject)
        above = elevations >= -30
        on = above & (np.isin(elevations, ELEVATIONS) & (azimuths % AZIMUTH == 0) | (elevations == 90))
        power = diffuse_power(responses, elevations, SIZE)
        raw = 10 * np.log10(power[above][..., audible])
        smooth = smoothed(diffuse_power(responses, elevations, 4 * SIZE)[above], BINS[audible], 4 * SIZE)
        places = list(zip(azimuths[above], elevations[above]))
        filters = minimum_phase(np.stack([between(head["db"], a, e) for a, e in places]))
        built = 20 * np.log10(np.abs(np.fft.rfft(filters, SIZE))[..., audible])
        itd = np.array([between(head["itd"], a, e) for a, e in places])
        delayed = np.fft.irfft(np.fft.rfft(filters, SIZE) * np.exp(-2j * np.pi * BINS * 1e-6 * np.stack(
            [np.maximum(itd, 0), np.maximum(-itd, 0)], axis=1)[..., None]), SIZE)[..., :TAPS]
        line = f"{head['name']:12}"
        for name, chosen in (("grid", on[above]), ("all", np.ones(len(places), bool))):
            errors = [np.abs(built - reference)[chosen] @ of_pitch for reference in (raw, smooth)]
            times = [np.abs(method(delayed[chosen]) - method(responses[above][chosen])).mean()
                     for method in (onset_delay, correlation_delay)]
            line += f"  {name}: {errors[0].mean():.2f} raw {errors[1].mean():.2f} smoothed dB, {times[0]:.0f} {times[1]:.0f} us"
        print(line)

    print("\nLeft and right: mean difference between a direction and its mirror image with the ears swapped")
    mirror = np.arange(len(AZIMUTHS) * len(ELEVATIONS) + 1)
    for ring in range(len(ELEVATIONS)):
        mirror[ring * len(AZIMUTHS):(ring + 1) * len(AZIMUTHS)] = ring * len(AZIMUTHS) + (-np.arange(len(AZIMUTHS))) % len(AZIMUTHS)
    heard = (POINTS >= 200) & (POINTS <= 12000)
    for head in heads:
        apart = np.abs(head["db"] - head["db"][mirror][:, ::-1])[..., heard]
        print(f"{head['name']:12}  {apart.mean():.2f} dB  {np.abs(head['itd'] + head['itd'][mirror]).mean():.0f} us")

    print("\nAhead against behind at ear height: mean difference in dB, both ears (level ahead minus behind in brackets)")
    bands = {"1 kHz": (700, 1400), "4 kHz": (2800, 5600), "8 kHz": (5600, 11200)}
    for head in heads:
        ahead, behind = between(head["db"], 0, 0), between(head["db"], 180, 0)
        line = f"{head['name']:12}"
        for name, (low, high) in bands.items():
            inside = (POINTS >= low) & (POINTS <= high)
            difference = ahead[:, inside] - behind[:, inside]
            level = 10 * np.log10(np.mean(10 ** (ahead[:, inside] / 10)) / np.mean(10 ** (behind[:, inside] / 10)))
            line += f"  {name}: {np.abs(difference).mean():4.1f} ({level:+.1f})"
        print(line)


# The sounds

def source(rng: np.random.Generator) -> np.ndarray:
    """Rustling like leaves in rain and a knock on wood, with a slightly different colour every time."""
    out = np.zeros(int(1.5 * RATE))
    for start, seconds in ((0.0, 0.36), (0.62, 0.3), (1.08, 0.4)):
        n = int(seconds * RATE)
        # many small impacts: the loudness jumps every 4 ms
        grain = int(0.004 * RATE)
        loud = np.repeat(rng.exponential(1, n // grain + 1) ** 1.5, grain)[:n]
        attack = np.minimum(1, np.arange(n) / (0.01 * RATE)) * np.minimum(1, (n - np.arange(n)) / (0.08 * RATE))
        at = int(start * RATE)
        out[at:at + n] += 0.1 * rng.standard_normal(n) * loud * attack
    t = np.arange(int(0.15 * RATE)) / RATE
    knock = 1.2 * rng.standard_normal(len(t)) * np.exp(-t / 0.002)
    for pitch, level, decay in ((430, 1.0, 0.035), (1150, 0.7, 0.018), (2700, 0.5, 0.009)):
        knock += level * np.sin(2 * np.pi * pitch * rng.uniform(0.9, 1.1) * t) * np.exp(-t / decay)
    at = int(0.45 * RATE)
    out[at:at + len(t)] += knock
    # a random smooth colour, so that the colour of the sound alone does not tell the direction
    spectrum = np.fft.rfft(out, 1 << 17)
    pitches = np.maximum(np.fft.rfftfreq(1 << 17, 1 / RATE), 1)
    knots = np.geomspace(150, 16000, 8)
    colour = np.interp(np.log(pitches), np.log(knots), rng.uniform(-3, 3, len(knots)))
    colour -= 10 * np.log10(1 + (200 / pitches) ** 4)
    return np.fft.irfft(spectrum * 10 ** (colour / 20))[:len(out)]


def sphere(azimuth: float) -> np.ndarray:
    """Both ears of the sphere in engine.js (see `earAt` there) as responses on an FFT of 1 << 17."""
    pitches = np.fft.rfftfreq(1 << 17, 1 / RATE)
    right = np.arccos(np.clip(np.sin(np.radians(azimuth)), -1, 1))  # from the axis of the right ear
    z = np.exp(-2j * np.pi * pitches / RATE)
    beta, k = 2 * SPEED / HEAD_RADIUS, 2 * RATE
    ears = []
    for angle in (np.pi - right, right):
        gain = 1.05 + 0.95 * np.cos(angle * 1.2)
        late = HEAD_RADIUS / SPEED * (1 - np.cos(angle) if angle < np.pi / 2 else 1 + angle - np.pi / 2)
        shadow = (beta + gain * k + (beta - gain * k) * z) / (beta + k + (beta - k) * z)
        ears.append(shadow * np.exp(-2j * np.pi * pitches * late))
    return np.stack(ears)


def heard(head: dict | None, azimuth: float, sound: np.ndarray) -> np.ndarray:
    """The sound from `azimuth` at ear height as a stereo clip, through a head of `load` or else the sphere."""
    size = 1 << 17
    if head is None:
        ears = sphere(azimuth)
    else:
        itd = between(head["itd"], azimuth, 0) * 1e-6
        late = np.array([max(itd, 0), max(-itd, 0)])
        ears = np.fft.rfft(minimum_phase(between(head["db"], azimuth, 0)), size)
        ears *= np.exp(-2j * np.pi * np.fft.rfftfreq(size, 1 / RATE) * late[:, None])
    out = np.fft.irfft(np.fft.rfft(sound, size) * ears, size)[:, :len(sound) + int(0.05 * RATE)].T
    return np.concatenate([np.zeros((int(LEAD * RATE), 2)), out]).astype(np.float32)


def as_wav(clip: np.ndarray) -> bytes:
    data = io.BytesIO()
    with wave.open(data, "wb") as file:
        file.setnchannels(2)
        file.setsampwidth(2)
        file.setframerate(RATE)
        file.writeframes((np.clip(clip, -1, 1) * 32767).astype("<i2").tobytes())
    return data.getvalue()


# The test

def answers() -> list[dict]:
    return [json.loads(line) for line in ANSWERS.read_text().splitlines()] if ANSWERS.exists() else []


def planned(seed: int) -> list[tuple[str, int]]:
    """(head, azimuth) of every trial, in the order of the test."""
    trials = [(name, azimuth) for name in NAMES for azimuth in ANSWERABLE]
    random.Random(seed).shuffle(trials)
    return trials


def table(given: list[dict]) -> list[dict]:
    """Per head: how many answers there are, how many were right and how often front and back were swapped."""
    rows = []
    for name in NAMES:
        mine = [a for a in given if a["head"] == name]
        off = [abs((a["answer"] - a["azimuth"] + 180) % 360 - 180) for a in mine]
        rows.append({
            "head": name, "answered": len(mine), "right": off.count(0),
            "swaps": sum((a["azimuth"] in FRONT and a["answer"] in BACK) or (a["azimuth"] in BACK and a["answer"] in FRONT) for a in mine),
            "front_back": sum(a["azimuth"] in FRONT + BACK for a in mine),
            "off": round(float(np.mean(off))) if off else 0,
        })
    return rows


def result() -> None:
    given = answers()
    print(f"{len(given)} of {len(NAMES) * len(ANSWERABLE)} answers in {ANSWERS}")
    print(f"{'head':14}{'right':>10}{'front-back swaps':>20}{'mean miss':>12}")
    for row in table(given):
        right = f"{row['right']} of {row['answered']}"
        swaps = f"{row['swaps']} of {row['front_back']}"
        print(f"{row['head']:14}{right:>10}{swaps:>20}{row['off']:>10} °")


def serve(host: str, port: int) -> None:
    heads = {head["name"]: head for head in load()} | {SPHERE: None}
    given = answers()
    seed = given[0]["seed"] if given else random.randrange(1 << 30)
    trials = planned(seed)
    clips = [heard(heads[name], azimuth, source(np.random.default_rng([seed, i]))) for i, (name, azimuth) in enumerate(trials)]
    practice = [heard(None, azimuth, source(np.random.default_rng(seed))) for azimuth in (270, 90)]
    clips = levelled(clips + practice, ["all"] * (len(clips) + 2))
    files = {f"{i}.wav": as_wav(clip) for i, clip in enumerate(clips[:len(trials)])}
    files |= {"left.wav": as_wav(clips[-2]), "right.wav": as_wav(clips[-1])}
    font = base64.b64encode((HERE.parent / "font.woff2").read_bytes()).decode()
    html = (HERE / "ears.html").read_text().replace("/*FONT*/", f"data:font/woff2;base64,{font}")

    def state() -> dict:
        given = answers()
        done = len(given) == len(trials)
        return {"done": len(given), "total": len(trials), "result": table(given) if done else None}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            path = self.path.split("?")[0]
            if path == "/":
                self.reply(html.replace("/*STATE*/{}", json.dumps(state())).encode(), "text/html; charset=utf-8")
            elif path.startswith("/clips/") and (body := files.get(path[7:])):
                self.reply(body, mimetypes.types_map[".wav"])
            else:
                self.send_error(HTTPStatus.NOT_FOUND)

        def do_POST(self) -> None:
            if self.path != "/answer":
                self.send_error(HTTPStatus.NOT_FOUND)
                return
            answer = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            trial = answer["trial"]
            if trial == len(answers()) and trial < len(trials):  # a repeated or late request changes nothing
                name, azimuth = trials[trial]
                line = {"time": datetime.now(UTC).isoformat(timespec="seconds"), "seed": seed, "trial": trial, "head": name,
                        "azimuth": azimuth, "answer": answer["azimuth"], "replays": answer["replays"]}
                with ANSWERS.open("a") as out:
                    out.write(json.dumps(line) + "\n")
            self.reply(json.dumps(state()).encode(), "application/json")

        def reply(self, body: bytes, kind: str) -> None:
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass  # the browser drops audio requests it no longer needs

        def log_message(self, format: str, *args: object) -> None:
            pass

    with ThreadingHTTPServer((host, port), Handler) as server:
        print(f"Ear test: http://{host}:{port}/  (answers go to {ANSWERS})", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("task", nargs="?", default="serve", choices=["serve", "result", "make", "check"])
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8791)
    given = parser.parse_args()
    match given.task:
        case "serve":
            serve(given.host, given.port)
        case "result":
            result()
        case "make":
            make()
        case "check":
            check()
