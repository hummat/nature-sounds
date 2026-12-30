# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy", "scipy"]
# ///
"""Compare the engine with real recordings (downloaded once to ~/.cache/nature-sounds).

uv run compare/compare.py score [sound ...]    how close each sound is; 1.0 is as far as real recordings are from one another
uv run compare/compare.py fit <sound ...>      how close the engine can get to every single recording, and with which settings
uv run compare/compare.py page [sound ...]     local page: recordings next to the engine
uv run compare/compare.py look <sound ...>     one picture per sound: spectrograms of the engine (3 seeds) above up to 4 recordings
uv run compare/compare.py round <list.json>    quick round: which of two versions sounds better? Votes go to compare/votes.jsonl
uv run compare/compare.py prove                test the score itself with recordings, fakes and older versions of the thunder

--old <commit> uses the engine of that commit. --host 0.0.0.0 opens a page to the local network, for listening on a phone.
A list for `round` holds {"id", "title", "ask", "sound", "old": {"commit", "settings", "seed"}, "new": {...}}, or "old" and
"new" with an "image" instead. Without "old", the new one gets a rating. "seconds" plays that much of a sound with its
pauses instead of one call. Every round needs new ids.
"""

import argparse
import json
import multiprocessing
import os
import subprocess
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from functools import cache
from hashlib import blake2b
from multiprocessing.util import Finalize
from operator import methodcaller
from pathlib import Path

os.environ["OPENBLAS_NUM_THREADS"] = os.environ["OMP_NUM_THREADS"] = "1"  # the work is shared out here

import numpy as np
from engine import Renderer
from fit import fit
from page import agreement, serve
from score import CODE, CORES, EVENTS, UNSURE, Judge, describe, keep, recorded, spread_out
from sounds import CACHE, RATE, clips, recordings

ROOT = Path(__file__).resolve().parent.parent
FORK = multiprocessing.get_context("fork")  # the processes share what is loaded before they start
SETTINGS = json.loads(Path(__file__).with_name("settings.json").read_text())
SEEDS = range(1, 9)
THUNDERS = {"b804415": "first, shaped noise", "4f90460": "second, shaped noise", "1eb6255": "third, after real peals", "6859d12": "shock waves"}


def version(commit: str | None) -> Path | None:
    """Folder with the engine of an older commit."""
    if not commit:
        return None

    def git(*command: str) -> bytes:
        return subprocess.run(["git", *command], cwd=ROOT, capture_output=True, check=True).stdout

    # by hash, because names like HEAD move on
    folder = CACHE / "engines" / git("rev-parse", "--verify", f"{commit}^{{commit}}").decode().strip()
    files = git("ls-tree", "--name-only", folder.name).decode().split()
    for name in ("engine.js", "model.json", "heads.json"):
        if name in files and not (folder / name).exists():
            keep(folder / name, methodcaller("write", git("show", f"{folder.name}:{name}")))
    return folder


def real(sound: str) -> dict[int, list[np.ndarray]]:
    return {recording.id: clips(recording) for recording in recordings(sound)}


def row(name: str, scores: dict[str, float]) -> str:
    return f"{name:34}" + "".join(f"{group:>10} {value:4.1f}" for group, value in scores.items())


def middle(all_scores: list[dict[str, float]]) -> dict[str, float]:
    return {group: float(np.median([scores[group] for scores in all_scores])) for group in all_scores[0]}


def ours(sound: str, judge: Judge, engine: Path | None = None, settings: dict | None = None, seeds: range = SEEDS) -> list[tuple[np.ndarray, dict[str, float]]]:
    with Renderer(engine) as renderer:
        made = [renderer.render(sound, SETTINGS[sound]["fixed"] | (settings or {}), seed=seed) for seed in seeds]
    return [(clip, judge.score(clip)) for clip in made]


def doubt(sound: str) -> str:
    return f"  UNSURE: {UNSURE[sound]}" if sound in UNSURE else ""


@cache
def judge_of(sound: str) -> Judge:
    """Judge with all recordings of a sound; needs none of their audio."""
    return Judge(sound, {number: [part[0] for part in parts] for number, parts in recorded(sound).items()})


@cache
def fingerprint(engine: Path | None) -> bytes:
    """Of everything a render is made with."""
    folder = engine or ROOT
    files = (folder / "engine.js", folder / "model.json", folder / "heads.json", Path(__file__).with_name("render.mjs"), Path(__file__).with_name("engine.py"))
    return b"".join(blake2b(path.read_bytes()).digest() for path in files if path.exists())


@cache
def renderer_of(engine: Path | None) -> Renderer:
    """One per engine and process, closed when the process ends."""
    renderer = Renderer(engine)
    Finalize(renderer, renderer.close, exitpriority=1)
    return renderer


def score_render(job: tuple[str, Path | None, int]) -> dict[str, float]:
    """Score of one render. Its description is kept, so the same engine and settings are not rendered twice."""
    sound, engine, seed = job
    settings = SETTINGS[sound]["fixed"]
    named = repr((CODE, sound, settings, seed)).encode() + fingerprint(engine)
    path = CACHE / "renders" / f"{blake2b(named, digest_size=16).hexdigest()}.npz"
    if path.exists():
        with np.load(path) as stored:
            description = dict(stored)
    else:
        made = describe(renderer_of(engine).render(sound, settings, seed=seed), sound)
        description = {name: value.astype(np.float32) for name, value in made.items()}
        keep(path, lambda file: np.savez(file, **description))
    return judge_of(sound).score(description)


def measured(wanted: list[tuple[str, Path | None]]) -> list[dict[str, float]]:
    """For each (sound, engine) the middle of the scores over all seeds."""
    for sound, engine in wanted:
        judge_of(sound)
        fingerprint(engine)
    # events take longest, so they go first
    jobs = sorted(((sound, engine, seed) for sound, engine in wanted for seed in SEEDS), key=lambda job: job[0] not in EVENTS)
    with ProcessPoolExecutor(min(CORES, len(jobs)), mp_context=FORK) as pool:
        scores = dict(zip(jobs, pool.map(score_render, jobs)))
    return [middle([scores[sound, engine, seed] for seed in SEEDS]) for sound, engine in wanted]


def score(sounds: list[str], old: str | None) -> None:
    engine = version(old)
    found = measured([(sound, engine) for sound in sounds])
    for sound, scores in sorted(zip(sounds, found), key=lambda pair: -pair[1]["all"]):
        print(row(sound, scores) + doubt(sound))


def fits(sounds: list[str], budget: int) -> None:
    for sound in sounds:
        found, judge = real(sound), Judge(sound, real(sound))
        table = {}
        for number, parts in found.items():
            best = fit(sound, parts[0], judge, budget=budget)
            table[number] = {"score": best.score, "settings": best.settings, "model": best.model}
            print(f"{sound} {number}: {best.score:.2f}  " + "  ".join(f"{name} {value:.2f}" for name, value in best.settings.items()), flush=True)
        goal = CACHE / "fits" / f"{sound}.json"
        goal.parent.mkdir(parents=True, exist_ok=True)
        goal.write_text(json.dumps(table, indent=1))


def spectrogram(clip: np.ndarray, seconds: float, width: int = 900, height: int = 220) -> np.ndarray:
    """Colours (height, width, 3) from 20 Hz to 16 kHz on a log scale over `seconds`, 70 dB from black to white. The clip
    is made as loud as all others first."""
    mono = clip.mean(axis=1)
    mono = mono * (0.05 / (np.sqrt(np.mean(mono**2)) + 1e-12))
    size, window = 2048, np.hanning(2048)
    starts = (np.arange(width) * (seconds * RATE / width)).astype(int)
    padded = np.pad(mono, (size // 2, int(seconds * RATE) + size))
    power = np.abs(np.fft.rfft(padded[starts[:, None] + np.arange(size)] * window, axis=1)) ** 2 / (window**2).sum()
    # the mean power between the edges of each row, also where a row is narrower than a bin
    edges = np.geomspace(20, 16000, height + 1) * size / RATE
    total = np.pad(np.cumsum(power, axis=1), ((0, 0), (1, 0)))
    rows = np.stack([np.diff(np.interp(edges, np.arange(total.shape[1]) - 0.5, column)) for column in total], axis=1) / np.diff(edges)[:, None]
    level = np.clip((10 * np.log10(rows + 1e-20) + 72) / 70, 0, 1)
    colours = [(0, 0, 0), (60, 10, 100), (180, 40, 80), (245, 130, 20), (255, 255, 200)]
    picture = np.stack([np.interp(level, np.linspace(0, 1, len(colours)), channel) for channel in zip(*colours)], axis=2)
    return picture[::-1].astype(np.uint8)


def look(sounds: list[str], old: str | None) -> None:
    """Spectrograms one below the other, all with the same time and frequency axes and level range."""
    engine = version(old)
    for sound in sounds:
        with Renderer(engine) as renderer:
            rows = [(f"engine {old or 'now'}, seed {seed}", renderer.render(sound, SETTINGS[sound]["fixed"], seed=seed)) for seed in SEEDS[:3]]
        rows += [(f"{recording.user} {recording.id}", clips(recording)[0]) for recording in spread_out(recordings(sound))]
        seconds = max(len(clip) for _, clip in rows) / RATE
        pictures, texts, top = [], [], 0
        for name, clip in rows:
            picture = spectrogram(clip, seconds)
            height, width, _ = picture.shape
            pictures += [np.zeros((24, width, 3), np.uint8), picture]
            label = "".join(c for c in name if c.isalnum() or c in " _-")
            texts.append(f"drawtext=text='{label}':x=60:y={top + 4}:fontsize=16:fontcolor=white")
            top += 24
            for hz in (100, 1000, 10000):
                y = top + round(height * (1 - np.log(hz / 20) / np.log(800)))
                texts += [f"drawbox=x=50:y={y}:w=8:h=1:color=white", f"drawtext=text='{hz}':x=4:y={y - 7}:fontsize=13:fontcolor=white"]
            top += height
        for second in range(int(seconds) + 1):
            texts.append(f"drawtext=text='{second}s':x={60 + round(second / seconds * width)}:y={top + 4}:fontsize=13:fontcolor=white")
        image = np.pad(np.concatenate(pictures), ((0, 24), (60, 20), (0, 0)))
        goal = CACHE / "look" / f"{sound}.png"
        goal.parent.mkdir(parents=True, exist_ok=True)
        command = ["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{image.shape[1]}x{image.shape[0]}", "-i", "-"]
        subprocess.run([*command, "-vf", ",".join(texts), "-frames:v", "1", "-y", str(goal)], input=image.tobytes(), check=True)
        print(goal)


def page(sounds: list[str], old: str | None, host: str) -> None:
    entries = []
    for sound in sounds:
        found = real(sound)
        judge = Judge(sound, found)
        for recording in recordings(sound):
            others = {number: parts for number, parts in found.items() if number != recording.id}
            entries.append({"sound": sound, "name": f"{recording.user} {recording.id}", "real": True, "clip": found[recording.id][0], "scores": Judge(sound, others).score(found[recording.id][0]), "info": recording.note})
        entries += [{"sound": sound, "name": f"engine {seed}", "real": False, "clip": clip, "scores": scores, "info": old or ""} for seed, (clip, scores) in zip(SEEDS, ours(sound, judge, version(old), seeds=SEEDS[:3]))]
    serve(entries, host=host)


def ask(path: Path, host: str) -> None:
    questions = []
    for question in json.loads(path.read_text()):
        if "image" in question["new"]:
            questions.append(question | {"a": question["old"], "b": question["new"], "real": None})
            continue
        sound, found, seconds = question["sound"], real(question["sound"]), question.get("seconds")
        judge, items = Judge(sound, found), []
        for side in filter(None, (question.get("old"), question["new"])):
            seed, engine, settings = side.get("seed", 1), version(side.get("commit")), side.get("settings")
            if seconds:
                with Renderer(engine) as renderer:
                    clip = renderer.render(sound, SETTINGS[sound]["fixed"] | (settings or {}) | {"ears": 1}, seconds=seconds, seed=seed, whole=True)
                items.append({"clip": clip, "score": None})  # the score knows single calls only
            else:
                # people listen with headphones, while the score compares the sound for loudspeakers with the recordings
                [(_, scores)] = ours(sound, judge, engine, settings, range(seed, seed + 1))
                [(clip, _)] = ours(sound, judge, engine, (settings or {}) | {"ears": 1}, range(seed, seed + 1))
                items.append({"clip": clip, "score": scores["all"]})
        number = question.get("real", next(iter(found)))
        questions.append({key: question[key] for key in ("id", "title", "ask")} | {"seconds": seconds, "a": items[0], "b": items[1] if len(items) > 1 else None, "real": {"clip": found[number][0]}})
    serve([], questions, host=host)
    print("The score agreed in", agreement(), "decided votes.")


FAMILIES = {"wind": ("open", "mountain", "forest"), "waves": ("swell", "breakers"), "rain": ("distant", "drops", "plinks", "heavy", "leaves", "tent", "roof", "metal")}
EVERYTHING: dict[str, dict[int, list[list[dict]]]] = {}  # `recorded` of every sound, shared with the processes of `prove`


def held_out(number: int) -> list[tuple[str, str, float, float, float]]:
    """Judges one recording with everything learned without it: (sound, closest sound, distance to its own,
    distance of its fake, distance of its shaped noise), for each sound it is listed under."""
    out = []
    for sound, found in EVERYTHING.items():
        if number not in found:
            continue
        judges = {
            other: Judge(other, {n: [part[0] for part in parts] for n, parts in theirs.items() if n != number}, frozenset({number}))
            for other, theirs in EVERYTHING.items()
            if (other in EVENTS) == (sound in EVENTS)
        }
        parts = found[number]
        apart = {other: float(np.mean([judge.apart(part[0]) for part in parts])) for other, judge in judges.items()}
        bad = [float(np.mean([judges[sound].apart(part[which]) for part in parts])) for which in (1, 2)]  # fake, shaped noise
        out.append((sound, min(apart, key=apart.__getitem__), apart[sound], *bad))
    return out


def recognition() -> None:
    EVERYTHING.update({sound: recorded(sound) for sound in SETTINGS if len(recordings(sound)) > 2})
    numbers = list(dict.fromkeys(number for found in EVERYTHING.values() for number in found))
    results = defaultdict(list)
    with ProcessPoolExecutor(CORES, mp_context=FORK) as pool:
        for tests in pool.map(held_out, numbers):
            for sound, *result in tests:
                results[sound].append(result)

    print("Real recordings, each judged with nothing learned from it. Fake: an event backwards, or steady noise with")
    print("the same spectrum. Shaped: noise with the same spectrogram. Distances are in one unit for all sounds.")
    family = {sound: name for name, sounds in FAMILIES.items() for sound in sounds}
    totals = defaultdict(int)
    inside: dict[str, int] = defaultdict(int)
    for sound in EVERYTHING:
        tests = results[sound]
        best, mine, faked, shaped = (list(column) for column in zip(*tests))
        first = sum(found == sound for found in best)
        beaten = [sum(a < b for a, b in zip(mine, other)) for other in (faked, shaped)]
        wrong = [found for found in best if found != sound]
        print(
            f"{sound:12} recognised {first}/{len(tests)}, closer than fake {beaten[0]}/{len(tests)}, than shaped {beaten[1]}/{len(tests)}, "
            f"distance {np.median(mine):.2f}, fake {np.median(faked):.2f}, shaped {np.median(shaped):.2f}"
            + (f", mistaken for {', '.join(wrong)}" if wrong else "")
            + doubt(sound)
        )
        totals["count"] += len(tests)
        totals["right"] += first
        totals["fake"] += beaten[0]
        totals["shaped"] += beaten[1]
        for found in wrong:
            if family.get(sound) and family.get(found) == family[sound]:
                inside[family[sound]] += 1
    count = totals["count"]
    print(f"together: recognised {totals['right']}/{count} ({totals['right'] / count:.0%}), fakes rejected {totals['fake']}/{count} ({totals['fake'] / count:.0%}), shaped noise rejected {totals['shaped']}/{count} ({totals['shaped'] / count:.0%})")
    print("confusions within a family: " + ", ".join(f"{name} {inside[name]}" for name in FAMILIES) + f"; right sound or family {totals['right'] + sum(inside.values())}/{count}")
    for sound, reason in UNSURE.items():
        print(f"UNSURE {sound}: {reason}")


def prove() -> None:
    recognition()
    print("\nThunder over time; the last one was the first that sounded right")
    found = measured([("thunder", version(commit)) for commit in THUNDERS])
    for (commit, name), scores in zip(THUNDERS.items(), found):
        print(row(f"{commit} {name}", scores))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("task", choices=["score", "fit", "page", "look", "round", "prove"])
    parser.add_argument("what", nargs="*", help="sounds, or the list for a quick round")
    parser.add_argument("--old", metavar="commit")
    parser.add_argument("--budget", type=int, default=300, help="tries per recording for fit")
    parser.add_argument("--host", default="127.0.0.1")
    given = parser.parse_args()
    chosen = given.what or list(SETTINGS)
    match given.task:
        case "score":
            score(chosen, given.old)
        case "fit":
            fits(chosen, given.budget)
        case "page":
            page(chosen, given.old, given.host)
        case "look":
            look(chosen, given.old)
        case "round":
            ask(Path(given.what[0]), given.host)
        case "prove":
            prove()
