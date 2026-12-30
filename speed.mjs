// node speed.mjs [preset] [--old folder]: is the engine fast enough for a phone? Switches to every preset, or just one, and fails if
// the sound would stop. With --old it takes turns with the version in that folder and shows the difference.
// Some phone browsers run without the optimising compiler, so this does too. All times are converted to those of a Fairphone 6:
// a fixed piece of work runs in between, and it's known how long the phone takes for that.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const FLAGS = ["--no-opt", "--no-maglev", "--always-sparkplug"];
if (!process.execArgv.includes(FLAGS[0])) process.exit(spawnSync(process.execPath, [...FLAGS, fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: "inherit" }).status ?? 1);

const PHONE = 5.8; // ms for `work` on the phone
const RESERVE = 0.8, RUNS = 3, START = 8, OUTPUT = 4, BEFORE = 30, CHANGE = 45, AFTER = 45; // reserve in seconds as in app.js, the rest in chunks; playing starts after START of them, the phone takes OUTPUT at once, a change takes 2 s
const { values: { old }, positionals: [only] } = parseArgs({ options: { old: { type: "string" } }, allowPositionals: true });

const load = (folder) => {
  const read = (name) => readFileSync(new URL(name, folder), "utf8");
  return { model: JSON.parse(read("model.json")), ...new Function(`${read("engine.js")}\n${read("mixer.js")}\n${read("presets.js")}\nreturn { Engine, Mixer, LAYERS, HOP, PRESETS, BASE };`)() };
};
let seed = 1;
Math.random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; }; // the same weather every time
const versions = [load(new URL("./", import.meta.url)), ...(old ? [load(pathToFileURL(`${old}/`))] : [])];
const { LAYERS, HOP, PRESETS, BASE } = versions[0], BLOCKS = 4, budget = (1000 * BLOCKS * HOP) / 44100, full = (Math.floor((1000 * RESERVE) / budget) - OUTPUT) * budget;

const numbers = new Float64Array(4096).fill(0.5);
function work() {
  for (let round = 0; round < 20; round++) for (let i = 1; i < 4095; i++) numbers[i] = 0.3 * numbers[i - 1] + 0.5 * numbers[i] + 0.2 * numbers[i + 1];
}
const time = (job) => { const from = performance.now(); job(); return performance.now() - from; };
const chunk = (mixer) => { for (let k = 0; k < BLOCKS; k++) mixer.next(); mixer.engine.look(BLOCKS); };
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
const choose = (mixer, name, fade) => {
  const values = { ...Object.fromEntries([...Object.values(LAYERS).flat(), "lightning"].map((layer) => [layer, 0])), ...BASE, ...PRESETS[name] };
  mixer.update({ values, free: Object.keys(values), auto: "off", style: "realistic", every: 300, preset: true, fade });
};

console.log(`Times on a Fairphone 6. A chunk is ${budget.toFixed(0)} ms of sound and has to take less than that.`);
let failed = false;
const sums = versions.map(() => 0);
for (const name of only ? [only] : Object.keys(PRESETS)) {
  const during = versions.map(() => []), after = versions.map(() => []), lowest = [];
  for (let run = 0; run < RUNS; run++) {
    const took = versions.map(() => []), works = [];
    const mixers = versions.map(({ Mixer, Engine, model }) => { seed = 1000 + run; return new Mixer(new Engine(model, 44100)); });
    for (const mixer of mixers) {
      mixer.engine.watched = true;
      choose(mixer, name === "Evening lake" ? "Whale song" : "Evening lake", 0.01);
    }
    for (let n = 0; n < BEFORE + CHANGE + AFTER; n++) {
      if (n % 4 === 0) works.push(time(work));
      mixers.forEach((mixer, v) => {
        if (n === BEFORE) choose(mixer, name, 2);
        took[v].push(time(() => chunk(mixer)));
      });
    }
    const slower = PHONE / median(works);
    took.forEach((list, v) => list.forEach((ms, n) => { if (n >= BEFORE) (n < BEFORE + CHANGE ? during : after)[v].push(slower * ms); }));
    // sound in reserve whenever a chunk is ready, just before it is added
    let left = (START - OUTPUT) * budget, least = full;
    for (const ms of took[0].slice(START)) {
      left -= slower * ms;
      least = Math.min(least, left);
      left = Math.min(full, Math.max(0, left) + budget);
    }
    lowest.push(least);
  }
  const reserve = median(lowest); // a single run can suffer from other programs on this computer
  const both = versions.map((_, v) => mean([...during[v], ...after[v]]));
  both.forEach((ms, v) => { sums[v] += ms; });
  const bad = reserve < 0 || mean(after[0]) > budget;
  failed ||= bad;
  console.log(`${bad ? "✗" : "✓"} ${name.padEnd(17)} while changing ${mean(during[0]).toFixed(0).padStart(3)} ms, afterwards ${mean(after[0]).toFixed(0).padStart(3)} ms, reserve ${reserve < 0 ? "RUNS DRY" : `down to ${reserve.toFixed(0)} ms`}${old ? `, ${((100 * both[0]) / both[1]).toFixed(0)}% of the old time` : ""}`);
}
if (old) console.log(`All together: ${((100 * sums[0]) / sums[1]).toFixed(0)}% of the old time`);
if (failed) { console.log("Too slow: the sound would stutter on a phone."); process.exit(1); }
