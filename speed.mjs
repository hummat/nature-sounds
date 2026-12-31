// node speed.mjs [preset] [--old folder]: is the engine fast enough for a phone? Switches to every preset, or just one, and fails if
// the sound would stop. With --old it takes turns with the version in that folder and shows the difference.
// Some phone browsers run without the optimising compiler, so this does too. All times are converted to those of a Fairphone 6:
// a fixed piece of work runs in between, and it's known how long the phone takes for that.
// The difference to the old version counts processor time, which other programs on this computer disturb much less.
// Every preset and run has a process of its own, several of them side by side.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";

const FLAGS = ["--no-opt", "--no-maglev", "--always-sparkplug"];
const PHONE = 5.8; // ms for `work` on the phone
const RESERVE = 0.8, RUNS = 3, START = 8, OUTPUT = 4, BEFORE = 30, CHANGE = 45, AFTER = 45; // reserve in seconds as in app.js, the rest in chunks; playing starts after START of them, the phone takes OUTPUT at once, a change takes 2 s
const BLOCKS = 4;
const { values: { old, run: job }, positionals: [only] } = parseArgs({ options: { old: { type: "string" }, run: { type: "string" } }, allowPositionals: true }); // --run is for the processes this starts

let seed = 1;
Math.random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; }; // the same weather every time
const load = (folder) => {
  const read = (name) => readFileSync(new URL(name, folder), "utf8");
  seed = 1;
  const { headOf, ...engine } = new Function(`${read("engine.js")}\n${read("mixer.js")}\n${read("presets.js")}\nreturn { Engine, Mixer, LAYERS, HOP, PRESETS, BASE, headOf: typeof headOf === "function" ? headOf : undefined };`)();
  // older versions have no measured head
  return { model: { ...JSON.parse(read("model.json")), ...(headOf && { head: headOf(JSON.parse(read("heads.json"))) }) }, ...engine };
};
const versions = [load(new URL("./", import.meta.url)), ...(old ? [load(pathToFileURL(`${old}/`))] : [])];
const { LAYERS, HOP, PRESETS, BASE } = versions[0], budget = (1000 * BLOCKS * HOP) / 44100, full = (Math.floor((1000 * RESERVE) / budget) - OUTPUT) * budget;
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

/** One switch to the preset `name`: mean times per version while changing and afterwards, the least reserve, and processor time. */
function measure(name, run) {
  const numbers = new Float64Array(4096).fill(0.5);
  const work = () => {
    for (let round = 0; round < 20; round++) for (let i = 1; i < 4095; i++) numbers[i] = 0.3 * numbers[i - 1] + 0.5 * numbers[i] + 0.2 * numbers[i + 1];
  };
  const time = (task) => { const from = performance.now(); task(); return performance.now() - from; };
  const processor = () => { const { user, system } = process.threadCpuUsage?.() ?? process.cpuUsage(); return user + system; };
  const chunk = (mixer) => { for (let k = 0; k < BLOCKS; k++) mixer.next(); mixer.engine.look(BLOCKS); };
  const choose = (mixer, preset, fade) => {
    const values = { ...Object.fromEntries([...Object.values(LAYERS).flat(), "lightning"].map((layer) => [layer, 0])), ...BASE, ...PRESETS[preset] };
    // for headphones, as the page starts
    mixer.update({ values: { ...values, ears: 1, place: 1 }, free: Object.keys(values), auto: "off", style: "realistic", every: 300, preset: true, fade });
  };

  // each version draws its own random numbers, so that both get the same weather
  const seeds = versions.map(() => 1000 + run), mixers = [], used = versions.map(() => 0);
  // taking turns at who comes first
  const turns = (n) => versions.map((_, v) => ((n + run) % 2 ? versions.length - 1 - v : v));
  for (const v of turns(0)) {
    const { Mixer, Engine, model } = versions[v];
    seed = seeds[v];
    mixers[v] = new Mixer(new Engine(model, 44100));
    mixers[v].engine.watched = true;
    choose(mixers[v], name === "Evening lake" ? "Whale song" : "Evening lake", 0.01);
    seeds[v] = seed;
  }
  const took = versions.map(() => []), works = [];
  for (let n = 0; n < BEFORE + CHANGE + AFTER; n++) {
    if (n % 4 === 0) works.push(time(work));
    for (const v of turns(n)) {
      seed = seeds[v];
      if (n === BEFORE) choose(mixers[v], name, 2);
      const from = processor();
      took[v].push(time(() => chunk(mixers[v])));
      if (n >= BEFORE) used[v] += processor() - from;
      seeds[v] = seed;
    }
  }
  const slower = PHONE / median(works);
  const part = (from, to) => took.map((list) => slower * mean(list.slice(from, to)));
  // sound in reserve whenever a chunk is ready, just before it is added
  let left = (START - OUTPUT) * budget, least = full;
  for (const ms of took[0].slice(START)) {
    left -= slower * ms;
    least = Math.min(least, left);
    left = Math.min(full, Math.max(0, left) + budget);
  }
  return { during: part(BEFORE, BEFORE + CHANGE), after: part(BEFORE + CHANGE), least, used };
}

if (job !== undefined) {
  console.log(JSON.stringify(measure(only, Number(job))));
} else {
  if (only && !PRESETS[only]) throw new Error(`no preset "${only}", only: ${Object.keys(PRESETS).join(", ")}`);
  const names = only ? [only] : Object.keys(PRESETS);
  const inProcess = async (name, run) => JSON.parse((await promisify(execFile)(process.execPath, [...FLAGS, fileURLToPath(import.meta.url), name, "--run", String(run), ...(old ? ["--old", old] : [])])).stdout);
  const lanes = Array(Math.min(8, availableParallelism())).fill(Promise.resolve());
  let count = 0;
  const all = names.map((name) => Array.from({ length: RUNS }, (_, run) => { const lane = count++ % lanes.length; return (lanes[lane] = lanes[lane].then(() => inProcess(name, run))); }));

  console.log(`Times on a Fairphone 6. A chunk is ${budget.toFixed(0)} ms of sound and has to take less than that.`);
  let failed = false;
  const sums = versions.map(() => 0);
  const share = ([now, before]) => `${((100 * now) / before).toFixed(0)}% of the old time`;
  const results = all.map((runs) => Promise.all(runs));
  results.forEach((result) => result.catch(() => {})); // reported when its turn comes
  for (const [i, name] of names.entries()) {
    const runs = await results[i];
    const during = mean(runs.map((r) => r.during[0])), after = mean(runs.map((r) => r.after[0]));
    const reserve = median(runs.map((r) => r.least)); // a single run can suffer from other programs on this computer
    const used = versions.map((_, v) => runs.reduce((sum, r) => sum + r.used[v], 0));
    used.forEach((time, v) => { sums[v] += time; });
    const bad = reserve < 0 || after > budget;
    failed ||= bad;
    console.log(`${bad ? "✗" : "✓"} ${name.padEnd(17)} while changing ${during.toFixed(0).padStart(3)} ms, afterwards ${after.toFixed(0).padStart(3)} ms, reserve ${reserve < 0 ? "RUNS DRY" : `down to ${reserve.toFixed(0)} ms`}${old ? `, ${share(used)}` : ""}`);
  }
  if (old) console.log(`All together: ${share(sums)}`);
  if (failed) { console.log("Too slow: the sound would stutter on a phone."); process.exit(1); }
}
