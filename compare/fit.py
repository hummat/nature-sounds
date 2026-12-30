"""Find the engine settings that bring the render of a sound closest to one recording."""

import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from queue import Queue

import numpy as np
from engine import Renderer
from score import Judge

SETTINGS = Path(__file__).with_name("settings.json")
LOG = frozenset({"distance", "pace"})  # searched as factors, not as differences
CHECK_SEEDS = range(1_000_001, 1_000_005)  # never used while searching


@dataclass
class Fit:
    settings: dict[str, float]  # engine params, the fixed ones included
    model: dict[str, float]  # numbers in model.json by dotted path
    score: float  # distance to the target on seeds that were not used for searching
    history: list[dict]  # per generation: evaluations so far, best and median distance, settings and model at the centre


class CmaEs:
    """Small CMA-ES (Hansen's tutorial) in the unit cube. It only ranks values, so it bears noisy ones."""

    def __init__(self, start: np.ndarray, sigma: float, size: int, random: np.random.Generator) -> None:
        n = len(start)
        self.mean, self.sigma, self.size, self.random = start, sigma, size, random
        weights = np.log(size / 2 + 0.5) - np.log(np.arange(1, size // 2 + 1))
        self.weights = weights / weights.sum()
        mass = self.mass = 1 / np.sum(self.weights**2)
        self.c_sigma = (mass + 2) / (n + mass + 5)
        self.d_sigma = 1 + 2 * max(0.0, np.sqrt((mass - 1) / (n + 1)) - 1) + self.c_sigma
        self.c_path = (4 + mass / n) / (n + 4 + 2 * mass / n)
        self.c_one = 2 / ((n + 1.3) ** 2 + mass)
        self.c_mu = min(1 - self.c_one, 2 * (mass - 2 + 1 / mass) / ((n + 2) ** 2 + mass))
        self.expected = np.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n))
        self.spread = np.eye(n)
        self.path_sigma, self.path = np.zeros(n), np.zeros(n)
        self.generation = 0

    def ask(self) -> np.ndarray:
        values, vectors = np.linalg.eigh(self.spread)
        self.root = vectors * np.sqrt(np.maximum(values, 1e-20)) @ vectors.T
        steps = self.random.standard_normal((self.size, len(self.mean))) @ self.root
        self.points = np.clip(self.mean + self.sigma * steps, 0, 1)
        return self.points

    def tell(self, distances: np.ndarray) -> None:
        n = len(self.mean)
        self.generation += 1
        steps = (self.points[np.argsort(distances)[: len(self.weights)]] - self.mean) / self.sigma
        step = self.weights @ steps
        self.mean = self.mean + self.sigma * step
        whitened = np.linalg.solve(self.root, step)
        self.path_sigma = (1 - self.c_sigma) * self.path_sigma + np.sqrt(self.c_sigma * (2 - self.c_sigma) * self.mass) * whitened
        length = np.linalg.norm(self.path_sigma)
        stalled = length / np.sqrt(1 - (1 - self.c_sigma) ** (2 * self.generation)) >= (1.4 + 2 / (n + 1)) * self.expected
        self.path *= 1 - self.c_path
        if not stalled:
            self.path += np.sqrt(self.c_path * (2 - self.c_path) * self.mass) * step
        keep = 1 - self.c_one - self.c_mu + (self.c_one * self.c_path * (2 - self.c_path) if stalled else 0)
        self.spread = keep * self.spread + self.c_one * np.outer(self.path, self.path) + self.c_mu * (steps.T * self.weights) @ steps
        self.sigma *= np.exp(self.c_sigma / self.d_sigma * (length / self.expected - 1))


def fit(
    sound: str,
    target_clip: np.ndarray,
    judge: Judge,
    renderer_count: int = 8,
    budget: int = 300,
    model_paths: dict[str, tuple[float, float]] | None = None,
    seeds: int = 2,
) -> Fit:
    """Search the free settings of `sound` (settings.json) and the numbers in model.json at `model_paths`, each with limits.

    Each of the about `budget` candidates is rendered with `seeds` seeds. A generation shares its seeds, so that its
    candidates are compared fairly; the next one has new ones, so that the result does not lean on a few strikes or gusts.
    """
    setup = json.loads(SETTINGS.read_text())[sound]
    fixed, free = setup["fixed"], setup["free"]
    limits = free | (model_paths or {})
    low, high = np.array(list(limits.values()), dtype=float).T
    logs = np.array([name in LOG for name in limits])
    low[logs], high[logs] = np.log(low[logs]), np.log(high[logs])

    def split(point: np.ndarray) -> tuple[dict[str, float], dict[str, float]]:
        values = low + point * (high - low)
        values[logs] = np.exp(values[logs])
        named = dict(zip(limits, values.tolist()))
        return fixed | {name: named[name] for name in free}, {name: named[name] for name in model_paths or {}}

    idle: Queue[Renderer] = Queue()
    for _ in range(renderer_count):
        idle.put(Renderer())

    def distance(job: tuple[np.ndarray, int]) -> float:
        point, seed = job
        settings, model = split(point)
        renderer = idle.get()
        try:
            clip = renderer.render(sound, settings, model or None, seed=seed)
        finally:
            idle.put(renderer)
        return judge.distance(clip, target_clip)["all"]

    size = max(8, 4 + int(3 * np.log(len(limits))))
    search = CmaEs(np.full(len(limits), 0.5), 0.25, size, np.random.default_rng(0))
    history, centres = [], []
    try:
        with ThreadPoolExecutor(renderer_count) as pool:
            for generation in range(max(1, round(budget / size))):
                jobs = [(point, generation * seeds + 1 + k) for point in search.ask() for k in range(seeds)]
                distances = np.array(list(pool.map(distance, jobs))).reshape(size, seeds).mean(axis=1)
                search.tell(distances)
                centres.append(search.mean)
                settings, model = split(search.mean)
                history.append(
                    {"evaluations": (generation + 1) * size, "best": float(distances.min()), "median": float(np.median(distances)), "settings": settings, "model": model}
                )
            # noise keeps moving the centre around the best place, so take the average over the last third
            result = np.stack(centres[-max(1, len(centres) // 3) :]).mean(axis=0)
            settings, model = split(result)
            score = float(np.mean(list(pool.map(distance, [(result, seed) for seed in CHECK_SEEDS]))))
    finally:
        while not idle.empty():
            idle.get().close()
    return Fit(settings, model, score, history)
