// node render.mjs [--engine <folder>]: renders sounds for the comparison, one JSON job per line on stdin, one JSON answer
// per line on stdout. The same job always gives the same samples.
//   {"settings": {engine params}, "model": {"rain.colour.7.3": -20}, "seconds": 12, "warmup": 3, "seed": 1, "out": "/path.f32"}
// `out` gets interleaved stereo float32. With "event": "thunder" (or an animal) it is one strike (or one call) from 0.3 s
// before its first sound, however long it lasts (`seconds` is not used then).
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { join } from "node:path";

const RATE = 44100, HOP = 512, LEAD = 0.3;
// where the engine keeps the animals of each sound, and the sounds that line up several calls at once, of which one is kept
const ANIMALS = { blackbirds: "blackbirds", cuckoo: "cuckoos", pigeon: "pigeons", woodpecker: "woodpeckers", loon: "loons", owl: "owls", raven: "ravens", gulls: "gulls", crickets: "crickets", frogs: "frogs", toads: "toads", wolves: "pack", cowbells: "cows", bees: "bee", whales: "whales", deer: "deer", seals: "seals",
  greattit: "greattit", chaffinch: "chaffinch", thrush: "thrush", chiffchaff: "chiffchaff", oriole: "oriole", swift: "swift", crane: "crane", curlew: "curlew", nightjar: "nightjar", nightingale: "nightingale", robin: "robin", wren: "wren", skylark: "skylark",
  bellied: "bellied", snipe: "snipe", stork: "stork",
  dove: "dove", blackcap: "blackcap", sparrows: "sparrows", jackdaws: "jackdaws",
  bittern: "bittern", eagleowl: "eagleowl", hoopoe: "hoopoe", geese: "geese" };
const FIRST = { raven: (v, i) => !i, gulls: (v, i) => !i, wolves: (v, i) => !i, whales: (v, i) => !i, deer: (v, i) => !i, pigeon: (v) => v.note.wait < 2.8 };
const { values: args } = parseArgs({ options: { engine: { type: "string", default: join(import.meta.dirname, "..") } } });
const read = (name) => readFileSync(join(args.engine, name), "utf8");

/** Small seeded generator (mulberry32) to stand in for Math.random. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

// Loaded once, so that the compiled code stays warm. The engine fills its tables of random numbers while loading, hence
// the fixed seed here; each job then restarts both Math.random and the engine's own generator (`state`).
Math.random = seeded(1);
const { Engine, reseed, headOf } = new Function(`${read("engine.js")}\nreturn { Engine, reseed: (s) => { state = s; }, headOf: typeof headOf === "function" ? headOf : undefined };`)();
// older engines have no measured head
const MODEL = { ...JSON.parse(read("model.json")), ...(headOf && { head: headOf(JSON.parse(read("heads.json"))) }) };

function changed(changes) {
  const model = structuredClone(MODEL);
  for (const [path, value] of Object.entries(changes)) {
    const keys = path.split("."), last = keys.pop(), at = keys.reduce((o, key) => o?.[key], model);
    if (typeof at?.[last] !== "number") throw new Error(`no number at ${path} in model.json`);
    at[last] = value;
  }
  return model;
}

/** Keep the engine from starting strikes and calls; the returned function starts one of `sound`. */
function hold(engine, sound) {
  if (sound === "thunder") {
    const storm = engine.kinds.storm;
    // `heard` keeps newer engines from adding a strike that belongs to an earlier flash
    Object.assign(storm, { heard: true, wait: Infinity });
    return () => {
      storm.wait = 0;
      engine.params.strikes = 1e-9; // at this rate the next one is never due
      return { done: () => !storm.strikes.length, settle() {} };
    };
  }
  if (sound === "creak") {
    const wind = engine.kinds.wind, rest = () => { wind.greet = Infinity; for (const tree of wind.creaks) tree.wait = Infinity; };
    rest();
    return () => {
      engine.stroke(wind, wind.creaks[Math.floor(Math.random() * wind.creaks.length)], 0.5);
      return { done: () => !wind.voices.length, settle: rest };
    };
  }
  const kind = engine.kinds.animals, all = Object.values(ANIMALS).flatMap((name) => kind[name] ?? []);
  const rest = () => { for (const animal of all) Object.assign(animal, { wait: Infinity, singing: Infinity }); };
  rest();
  return () => {
    const own = [kind[ANIMALS[sound]] ?? []].flat();
    if (own.length) own[Math.floor(Math.random() * own.length)].wait = 0;
    return {
      done: () => !kind.voices.length,
      settle() { // after the first block: nobody calls again
        rest();
        if (FIRST[sound]) kind.voices = kind.voices.filter(FIRST[sound]);
      },
    };
  };
}

function render({ settings = {}, model, seconds = 12, warmup = 3, seed = 1, event }) {
  Math.random = seeded(seed);
  reseed((Math.random() * 2 ** 32) | 1);
  const engine = new Engine(model ? changed(model) : MODEL, RATE), { lively, ...params } = settings;
  Object.assign(engine.params, params);
  Object.assign(engine.params.lively ?? {}, lively);
  const start = event && hold(engine, event);
  for (let n = Math.round((warmup * RATE) / HOP); n > 0; n--) engine.next();
  const flashes = [], blocks = [];
  if (engine.flashes) engine.flashes.length = 0;
  const one = start?.();
  const count = Math.ceil(((event ? 150 : seconds) * RATE) / HOP), tail = Math.ceil((2.5 * RATE) / HOP); // the lake echoes for 2.2 s
  for (let k = 0, after = 0; k < count && after < tail; k++) {
    const [left, right] = engine.next();
    if (k === 0) one?.settle();
    const block = new Float32Array(2 * HOP);
    for (let i = 0; i < HOP; i++) { block[2 * i] = left[i]; block[2 * i + 1] = right[i]; }
    blocks.push(block);
    for (const { lines, ...flash } of engine.flashes?.splice(0) ?? []) flashes.push({ at: (k * HOP) / RATE, ...flash });
    if (one?.done()) after++;
  }
  let samples = new Float32Array(2 * HOP * blocks.length);
  blocks.forEach((block, k) => samples.set(block, 2 * HOP * k));
  if (!event) return { samples: samples.subarray(0, 2 * Math.round(seconds * RATE)), flashes };
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  if (!peak) throw new Error(`no ${event} could be heard`);
  const first = samples.findIndex((v) => Math.abs(v) > 0.01 * peak) >> 1, last = samples.findLastIndex((v) => Math.abs(v) > 1e-4 * peak) >> 1;
  const from = first - Math.round(LEAD * RATE);
  // the warm-up is silent, so one that starts at once still gets its full lead
  const cut = new Float32Array(2 * (last + 1 - from));
  cut.set(samples.subarray(2 * Math.max(0, from), 2 * (last + 1)), 2 * Math.max(0, -from));
  for (const flash of flashes) flash.at -= from / RATE;
  return { samples: cut, flashes };
}

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  let answer;
  try {
    const job = JSON.parse(line), start = performance.now(), { samples, flashes } = render(job);
    writeFileSync(job.out, new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength));
    answer = { out: job.out, flashes, took: performance.now() - start };
  } catch (error) {
    answer = { error: String(error?.stack ?? error) };
  }
  process.stdout.write(`${JSON.stringify(answer)}\n`);
}
