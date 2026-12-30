"""Render sounds with the engine through one long-lived Node process (render.mjs)."""

import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Self

import numpy as np
from score import EVENTS

SCRIPT = Path(__file__).with_name("render.mjs")


class Renderer:
    """One engine process; use one per thread. `engine` is a folder with another version's engine.js, model.json and heads.json."""

    def __init__(self, engine: Path | None = None) -> None:
        self.folder = Path(tempfile.mkdtemp(prefix="nature-render-", dir="/dev/shm"))
        command = ["node", str(SCRIPT)] + (["--engine", str(engine)] if engine else [])
        self.process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        self.flashes: list[dict] = []  # of the last render

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def close(self) -> None:
        assert self.process.stdin
        self.process.stdin.close()
        self.process.wait()
        shutil.rmtree(self.folder, ignore_errors=True)

    def render(
        self,
        sound: str,
        settings: dict[str, float] | None = None,
        model: dict[str, float] | None = None,
        seconds: float = 12,
        seed: int = 1,
        whole: bool = False,
    ) -> np.ndarray:
        """Samples (frames, 2) of the layer `sound` alone.

        `settings` are engine params as the engine takes them (pace as a factor, strikes per minute, distance in km);
        `model` sets numbers in model.json by dotted path. For thunder and the animals (score.EVENTS) it is one whole
        strike or call starting 0.3 s before its first sound, and `seconds` does not apply, unless `whole` asks for the
        sound as it goes on, with its pauses.
        """
        level = {"thunder": 1, "lightning": 1} if sound == "thunder" else {sound: 0.7}
        out = self.folder / "render.f32"
        assert self.process.stdin and self.process.stdout
        job = {"settings": level | (settings or {}), "model": model, "seconds": seconds, "seed": seed, "out": str(out), "event": sound if sound in EVENTS and not whole else None}
        self.process.stdin.write(json.dumps(job) + "\n")
        self.process.stdin.flush()
        line = self.process.stdout.readline()
        if not line:
            raise RuntimeError(f"render.mjs stopped with exit code {self.process.wait()}")
        answer = json.loads(line)
        if "error" in answer:
            raise RuntimeError(answer["error"])
        self.flashes = answer["flashes"]
        samples = np.fromfile(out, dtype=np.float32).reshape(-1, 2)
        out.unlink()
        return samples
