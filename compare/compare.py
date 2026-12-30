# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy", "scipy"]
# ///
"""Compare the engine with real recordings (downloaded once to ~/.cache/nature-sounds).

uv run compare/compare.py score [sound ...]    how close each sound is; 1.0 is as far as real recordings are from one another
uv run compare/compare.py fit <sound ...>      how close the engine can get to every single recording, and with which settings
uv run compare/compare.py page [sound ...]     local page: recordings next to the engine
uv run compare/compare.py round <list.json>    quick round: which of two versions sounds better? Votes go to compare/votes.jsonl
uv run compare/compare.py prove                test the score itself with recordings, fakes and older versions of the thunder

--old <commit> uses the engine of that commit. --host 0.0.0.0 opens a page to the local network, for listening on a phone.
A list for `round` holds {"id", "title", "ask", "sound", "old": {"commit", "settings", "seed"}, "new": {...}}, or "old" and
"new" with an "image" instead. Every round needs new ids.
"""

import argparse
import json
import multiprocessing
import os
import subprocess
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

os.environ["OPENBLAS_NUM_THREADS"] = os.environ["OMP_NUM_THREADS"] = "1"  # the work is shared out here

import numpy as np
from engine import Renderer
from fit import fit
from page import agreement, serve
from score import CORES, EVENTS, UNSURE, Judge, fake, prepare, shaped_noise, spread_out
from sounds import CACHE, clips, recordings

ROOT = Path(__file__).resolve().parent.parent
SETTINGS = json.loads(Path(__file__).with_name("settings.json").read_text())
SEEDS = range(1, 9)
THUNDERS = {"b804415": "first, shaped noise", "4f90460": "second, shaped noise", "1eb6255": "third, after real peals", "6859d12": "shock waves"}


def version(commit: str | None) -> Path | None:
    """Folder with the engine of an older commit."""
    if not commit:
        return None
    folder = CACHE / "engines" / commit
    if not folder.exists():
        files = {name: subprocess.run(["git", "show", f"{commit}:{name}"], cwd=ROOT, capture_output=True, check=True).stdout for name in ("engine.js", "model.json")}
        folder.mkdir(parents=True)
        for name, content in files.items():
            (folder / name).write_bytes(content)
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


def score(sounds: list[str], old: str | None) -> None:
    engine = version(old)

    def one(sound: str) -> tuple[str, dict[str, float]]:
        return sound, middle([scores for _, scores in ours(sound, Judge(sound, real(sound)), engine)])

    with ThreadPoolExecutor(4) as pool:
        for sound, scores in sorted(pool.map(one, sounds), key=lambda found: -found[1]["all"]):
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
        sound, found = question["sound"], real(question["sound"])
        judge, items = Judge(sound, found), []
        for side in (question["old"], question["new"]):
            seed = side.get("seed", 1)
            [(clip, scores)] = ours(sound, judge, version(side.get("commit")), side.get("settings"), range(seed, seed + 1))
            items.append({"clip": clip, "score": scores["all"]})
        questions.append({key: question[key] for key in ("id", "title", "ask")} | {"a": items[0], "b": items[1], "real": {"clip": next(iter(found.values()))[0]}})
    serve([], questions, host=host)
    print("The score agreed in", agreement(), "decided votes.")


FAMILIES = {"wind": ("open", "mountain", "forest"), "waves": ("swell", "breakers"), "rain": ("distant", "drops", "plinks", "heavy", "leaves", "tent", "roof", "metal")}
EVERYTHING: dict[str, dict[int, list[np.ndarray]]] = {}  # the recordings of `prove`, shared with its processes


def held_out(number: int) -> list[tuple[str, str, float, float, float]]:
    """Judges one recording with everything learned without it: (sound, closest sound, distance to its own,
    distance of its fake, distance of its shaped noise), for each sound it is listed under."""
    out = []
    for sound, found in EVERYTHING.items():
        if number not in found:
            continue
        judges = {
            other: Judge(other, {n: parts for n, parts in theirs.items() if n != number}, frozenset({number}))
            for other, theirs in EVERYTHING.items()
            if (other in EVENTS) == (sound in EVENTS)
        }
        parts = spread_out(found[number])
        apart = {other: float(np.mean([judge.apart(part) for part in parts])) for other, judge in judges.items()}
        bad = [float(np.mean([judges[sound].apart(make(part)) for part in parts])) for make in (lambda part, sound=sound: fake(part, sound), shaped_noise)]
        out.append((sound, min(apart, key=apart.__getitem__), apart[sound], *bad))
    return out


def recognition() -> None:
    sounds = [sound for sound in SETTINGS if len(recordings(sound)) > 2]
    with ThreadPoolExecutor(CORES) as pool:  # decoding takes longer than judging
        EVERYTHING.update(zip(sounds, pool.map(real, sounds)))
    prepare()
    numbers = list(dict.fromkeys(number for found in EVERYTHING.values() for number in found))
    results = defaultdict(list)
    with ProcessPoolExecutor(CORES, mp_context=multiprocessing.get_context("fork")) as pool:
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
    judge = Judge("thunder", EVERYTHING["thunder"])
    for commit, name in THUNDERS.items():
        print(row(f"{commit} {name}", middle([scores for _, scores in ours("thunder", judge, version(commit))])))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("task", choices=["score", "fit", "page", "round", "prove"])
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
        case "round":
            ask(Path(given.what[0]), given.host)
        case "prove":
            prove()
