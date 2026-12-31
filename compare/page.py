"""The listening page: a quick round of A or B questions, and real recordings next to the engine.

`serve` shows it and keeps the answers in votes.jsonl; `export` writes the comparison as plain files.
"""
import base64
import hashlib
import json
import mimetypes
import re
import shutil
import struct
import subprocess
import threading
import zlib
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
from sounds import CACHE, RATE

HERE = Path(__file__).resolve().parent
MADE = CACHE / "page"
VOTES = HERE / "votes.jsonl"
LOUDNESS = -23.0  # LUFS, lower only where a peak would clip
FADE = int(0.02 * RATE)
FFT, ROWS, RANGE = 2048, 128, 60.0  # spectrogram: window, image height, dB shown
LOW, HIGH = 40.0, 12000.0  # Hz, the same two numbers place the labels in page.html
COLOURS = ((0, 0x081018), (0.35, 0x16404A), (0.6, 0x3D8A86), (0.8, 0xB9C79A), (1, 0xFDF0CC))


def faded(clip: np.ndarray) -> np.ndarray:
    out = np.array(clip, dtype=np.float32)
    n = min(FADE, len(out) // 2)
    ramp = np.sin(np.linspace(0, np.pi / 2, n, dtype=np.float32))[:, None] ** 2
    out[:n] *= ramp
    out[len(out) - n:] *= ramp[::-1]
    return out


def loudness(clip: np.ndarray) -> float:
    """Gated K-weighted level (ITU-R BS.1770) in LUFS; a clip under 400 ms counts as one block."""
    size = len(clip) + RATE // 4  # room for the filters to ring out
    z = np.exp(-2j * np.pi * np.fft.rfftfreq(size, 1 / RATE) / 48000)  # the standard gives 48 kHz filters
    shelf = np.polyval([1.19839281085285, -2.69169618940638, 1.53512485958697], z) / np.polyval(
        [0.73248077421585, -1.69065929318241, 1], z)
    highpass = np.polyval([1, -2, 1], z) / np.polyval([0.99007225036621, -1.99004745483398, 1], z)
    weighted = np.fft.irfft(np.fft.rfft(clip, size, axis=0) * (shelf * highpass)[:, None], size, axis=0)[:len(clip)]
    total = np.concatenate([[0], np.cumsum(np.sum(weighted**2, axis=1))])
    block = min(int(0.4 * RATE), len(clip))
    starts = np.arange(0, len(clip) - block + 1, RATE // 10)
    power = (total[starts + block] - total[starts]) / block
    heard = power[power > 10 ** ((-70 + 0.691) / 10)]
    if not len(heard):
        heard = power
    heard = heard[heard > heard.mean() / 10]
    return float(-0.691 + 10 * np.log10(heard.mean()))


def levelled(clips: list[np.ndarray], groups: list[str]) -> list[np.ndarray]:
    """Faded clips, equally loud. Clips of one group always share a level."""
    clips = [faded(c) for c in clips]
    levels = [loudness(c) for c in clips]
    target: dict[str, float] = {}
    for group, clip, level in zip(groups, clips, levels):
        headroom = level - 20 * np.log10(np.abs(clip).max()) - 1
        target[group] = min(target.get(group, LOUDNESS), float(headroom))
    for group, clip, level in zip(groups, clips, levels):
        clip *= 10 ** ((target[group] - level) / 20)
    return clips


def spectrum(clip: np.ndarray) -> np.ndarray:
    """Level in dB as (pitch rows, high first; time columns), about 100 columns a second."""
    columns = max(1, min(1200, len(clip) * 100 // RATE))
    starts = ((np.arange(columns) + 0.5) * len(clip) / columns).astype(int)
    padded = np.pad(clip, ((FFT // 2, FFT // 2), (0, 0)))
    window = np.hanning(FFT).astype(np.float32)[:, None]
    power = np.stack([np.sum(np.abs(np.fft.rfft(padded[s:s + FFT] * window, axis=0)) ** 2, axis=1) for s in starts])
    total = np.concatenate([np.zeros((columns, 1)), np.cumsum(power, axis=1)], axis=1)
    # Mean power between each row's edges, also where a row is narrower than one bin.
    edges = np.geomspace(LOW, HIGH, ROWS + 1) * FFT / RATE + 0.5
    index = edges.astype(int)
    at = total[:, index] + (total[:, index + 1] - total[:, index]) * (edges - index)
    band = np.diff(at, axis=1) / np.diff(edges)
    return 10 * np.log10(np.maximum(band, 1e-20)).T[::-1]


def png(pixels: np.ndarray) -> bytes:
    """A palette image of uint8 pixels."""
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    at = [p for p, _ in COLOURS]
    palette = np.stack([np.interp(np.linspace(0, 1, 256), at, [c >> shift & 255 for _, c in COLOURS])
                        for shift in (16, 8, 0)], axis=1)
    height, width = pixels.shape
    rows = np.concatenate([np.zeros((height, 1), np.uint8), pixels], axis=1)  # filter type 0 per row
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 3, 0, 0, 0))
            + chunk(b"PLTE", palette.round().astype(np.uint8).tobytes())
            + chunk(b"IDAT", zlib.compress(rows.tobytes())) + chunk(b"IEND", b""))


def encode(clip: np.ndarray) -> Path:
    """The clip as an Opus file, made only if it is not there yet."""
    data = clip.tobytes()
    path = MADE / f"{hashlib.sha1(data).hexdigest()[:16]}.opus"
    if not path.exists():
        part = path.with_suffix(f".{threading.get_ident()}.part")  # two questions may use the same clip
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(RATE), "-ac", "2", "-i", "-",
                        "-c:a", "libopus", "-b:a", "160k", "-f", "ogg", str(part)], input=data, check=True)
        part.replace(path)
    return path


def keep(data: bytes, suffix: str) -> Path:
    """The bytes as a file named after what is in it."""
    path = MADE / f"{hashlib.sha1(data).hexdigest()[:16]}{suffix}"
    if not path.exists():
        path.write_bytes(data)
    return path


def compared(entries: list[dict]) -> tuple[list[dict], list[Path]]:
    """What the page needs for the comparison view, and its files."""
    if not entries:
        return [], []
    clips = levelled([e["clip"] for e in entries], [e["sound"] for e in entries])
    with ThreadPoolExecutor(4) as pool:
        audio = list(pool.map(encode, clips))
    levels = [spectrum(c) for c in clips]
    top = max(float(np.percentile(s, 99.5)) for s in levels)
    files, shown = list(audio), []
    for entry, clip, sound_path, level in zip(entries, clips, audio, levels):
        image = keep(png((np.clip((level - top) / RANGE + 1, 0, 1) * 255).astype(np.uint8)), ".png")
        files.append(image)
        scores = entry["scores"]
        shown.append({
            "sound": entry["sound"], "name": entry["name"], "real": bool(entry["real"]), "info": entry["info"],
            "scores": None if scores is None else {k: round(float(v), 3) for k, v in scores.items()},
            "seconds": round(len(clip) / RATE, 3), "file": sound_path.name, "image": image.name,
        })
    return shown, files


def mean_score(examples: list[dict], name: str) -> float | None:
    scores = [example[name].get("score") for example in examples if example[name]]
    return None if not scores or None in scores else float(np.mean(scores))


def asked(questions: list[dict]) -> tuple[list[dict], list[Path], dict[str, dict]]:
    """The quick round as the page gets it, its files, and what only the votes file may know.

    Each example of a question has "old", "new" and "real". The page gets old and new as "a" and "b", in an order that
    looks random and is the same for all examples. Without "old", "a" is the new version and gets a rating.
    """
    heard = [(q["id"], item["clip"]) for q in questions for example in q["examples"]
             for item in example.values() if item and "clip" in item]
    clips = levelled([clip for _, clip in heard], [key for key, _ in heard])
    with ThreadPoolExecutor(4) as pool:
        made = iter(list(zip(clips, pool.map(encode, clips))))
    shown, files, truth = [], [], {}
    for question in questions:
        served = []
        for example in question["examples"]:
            items = {}
            for name, item in example.items():
                if item is None:
                    items[name] = None
                    continue
                if "clip" in item:
                    clip, path = next(made)
                    items[name] = {"file": path.name, "seconds": round(len(clip) / RATE, 3)}
                else:
                    source = Path(item["image"])
                    path = keep(source.read_bytes(), source.suffix.lower())
                    items[name] = {"file": path.name}
                files.append(path)
            served.append(items)
        single = served[0]["old"] is None
        # from what is heard, so that a restart or a reload keeps A and B, and notes stay understandable
        seed = question["id"] + "".join(items["new"]["file"] for items in served)
        names = ("old", "new") if hashlib.sha1(seed.encode()).digest()[0] & 1 else ("new", "old")
        order = None if single else dict(zip("ab", names))
        examples = question["examples"]
        truth[question["id"]] = {
            "order": order,
            "line": {
                "title": question["title"], "sound": question["sound"],
                "score_old": mean_score(examples, "old"), "score_new": mean_score(examples, "new"),
                "examples": [{name: item["made"] for name, item in example.items() if item} for example in examples],
            },
        }
        a, b = ("new", None) if single else names
        shown.append({"id": question["id"], "title": question["title"], "ask": question["ask"],
                      "image": "image" in examples[0]["new"],
                      "examples": [{"a": items[a], "b": items[b] if b else None, "real": items["real"]} for items in served]})
    return shown, files, truth


def script(value: object) -> str:
    return json.dumps(value).replace("<", "\\u003c")


def build(entries: list[dict], questions: list[dict]) -> tuple[str, dict[str, Path], dict[str, dict]]:
    """The page, the files it loads from clips/, and the truth about each question."""
    MADE.mkdir(parents=True, exist_ok=True)
    shown, files = compared(entries)
    quick, more, truth = asked(questions)
    font = base64.b64encode((HERE.parent / "font.woff2").read_bytes()).decode()
    html = (HERE / "page.html").read_text()
    html = html.replace("/*FONT*/", f"data:font/woff2;base64,{font}")
    html = html.replace("/*CLIPS*/[]", script(shown)).replace("/*QUESTIONS*/[]", script(quick))
    return html, {path.name: path for path in files + more}, truth


def export(entries: list[dict], folder: Path | str) -> None:
    html, files, _ = build(entries, [])
    folder = Path(folder)
    (folder / "clips").mkdir(parents=True, exist_ok=True)
    for name, path in files.items():
        shutil.copyfile(path, folder / "clips" / name)
    (folder / "index.html").write_text(html)


def latest(votes_path: Path) -> dict[str, dict]:
    """The votes by question; a later answer replaces an earlier one."""
    if not votes_path.exists():
        return {}
    return {vote["id"]: vote for vote in map(json.loads, votes_path.read_text().splitlines())}


def agreement(votes_path: Path = VOTES) -> str:
    """In how many decided votes the version with the lower score was also the preferred one, as "9 of 11"."""
    agreed = decided = 0
    for vote in latest(Path(votes_path)).values():
        old, new = vote["score_old"], vote["score_new"]
        if vote["chosen"] in ("old", "new") and old is not None and new is not None and old != new:
            decided += 1
            agreed += (vote["chosen"] == "new") == (new < old)
    return f"{agreed} of {decided}"


def progress(truth: dict[str, dict]) -> dict:
    """Which of these questions votes.jsonl already answers; once all are, the result in one line."""
    chosen = {key: vote["chosen"] for key, vote in latest(VOTES).items() if key in truth}
    summary = None
    if len(chosen) == len(truth):
        count = Counter(chosen.values())
        names = {"new": "new was closer", "old": "old was closer", "same": "no difference", "neither": "neither", "good": "good",
                 "okay": "okay", "bad": "not yet", "cant": "could not hear"}
        summary = ", ".join(f"{name} {count[key]}" for key, name in names.items() if count[key])
    return {"answered": list(chosen), "summary": summary}


def serve(entries: list[dict], questions: list[dict] = (), port: int = 8790, host: str = "127.0.0.1") -> None:
    html, files, truth = build(entries, list(questions))

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            path = self.path.split("?")[0]
            if path == "/":
                page = html.replace("/*STATE*/{}", script(progress(truth)))
                self.reply(page.encode(), "text/html; charset=utf-8")
            elif path.startswith("/clips/") and (file := files.get(path[7:])):
                kind = "audio/ogg" if file.suffix == ".opus" else mimetypes.guess_type(file.name)[0]
                self.reply(file.read_bytes(), kind)
            else:
                self.send_error(HTTPStatus.NOT_FOUND)

        def reply(self, body: bytes, kind: str) -> None:
            # Browsers can only jump within audio that is served in ranges.
            status, start, end = HTTPStatus.OK, 0, len(body) - 1
            if wanted := re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", "")):
                status, start = HTTPStatus.PARTIAL_CONTENT, int(wanted[1])
                end = min(end, int(wanted[2] or end))
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("Accept-Ranges", "bytes")
            if status == HTTPStatus.PARTIAL_CONTENT:
                self.send_header("Content-Range", f"bytes {start}-{end}/{len(body)}")
            self.end_headers()
            try:
                self.wfile.write(body[start:end + 1])
            except (BrokenPipeError, ConnectionResetError):
                pass  # the browser drops audio requests it no longer needs

        def do_POST(self) -> None:
            if self.path != "/answer":
                self.send_error(HTTPStatus.NOT_FOUND)
                return
            answer = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            known = truth[answer["id"]]
            order = known["order"] or {}
            # "chosen" says what is closer to the real one (or how believable a single sound is), "keep" what is nicer
            line = {"time": datetime.now(UTC).isoformat(timespec="seconds"), "id": answer["id"],
                    "chosen": order.get(answer["chosen"], answer["chosen"]),
                    "keep": order.get(answer["keep"], answer["keep"]),
                    "note": answer["note"], "order": known["order"], **known["line"]}
            with VOTES.open("a") as out:
                out.write(json.dumps(line) + "\n")
            self.reply(json.dumps(progress(truth)).encode(), "application/json")

        def log_message(self, format: str, *args: object) -> None:
            pass

    with ThreadingHTTPServer((host, port), Handler) as server:
        print(f"Listening page: http://{host}:{port}/  (answers go to {VOTES})", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print()
