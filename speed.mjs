// node speed.mjs [preset]: is the engine fast enough for a slow phone? Plays every preset, or just one, right after another one.
// Some phone browsers run without the optimising compiler, so this does too. SLOWER is how much longer the phone takes than this computer.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FLAGS = ["--no-opt", "--no-maglev", "--always-sparkplug"];
if (!process.execArgv.includes(FLAGS[0])) process.exit(spawnSync(process.execPath, [...FLAGS, fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: "inherit" }).status);

const SLOWER = Number(process.env.SLOWER ?? 1.5), RESERVE = 0.8, RUNS = 4, BEFORE = 50, AFTER = 80; // reserve in seconds as in app.js, the rest in chunks
const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const { Engine, Mixer, LAYERS, HOP, PRESETS, BASE } = new Function(`${read("engine.js")}\n${read("mixer.js")}\n${read("presets.js")}\nreturn { Engine, Mixer, LAYERS, HOP, PRESETS, BASE };`)();
const model = JSON.parse(read("model.json")), blocks = 4, budget = (1000 * blocks * HOP) / 44100, full = Math.floor((1000 * RESERVE) / budget) * budget;
const choose = (mixer, name, fade) => {
  const values = { ...Object.fromEntries([...Object.values(LAYERS).flat(), "lightning"].map((layer) => [layer, 0])), ...BASE, ...PRESETS[name] };
  mixer.update({ values, free: Object.keys(values), auto: "off", style: "realistic", every: 300, preset: true, fade });
};
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

console.log(`Times are for a phone ${SLOWER}x slower than this computer. A chunk is ${budget.toFixed(0)} ms of sound and has to take less than that.`);
for (const name of process.argv[2] ? [process.argv[2]] : Object.keys(PRESETS)) {
  let lowest = full;
  const during = [], after = [];
  for (let run = 0; run < RUNS; run++) {
    const mixer = new Mixer(new Engine(model, 44100));
    mixer.engine.watched = true;
    choose(mixer, name === "Evening lake" ? "Whale song" : "Evening lake", 0.01);
    for (let n = 0, left = full; n < BEFORE + AFTER; n++) {
      if (n === BEFORE) choose(mixer, name, 2);
      const from = performance.now();
      for (let k = 0; k < blocks; k++) mixer.next();
      mixer.engine.look(blocks);
      const took = SLOWER * (performance.now() - from);
      if (n < BEFORE) continue;
      (n < BEFORE + 45 ? during : after).push(took); // the change takes 2 s
      left = Math.min(full, left - took + budget);
      lowest = Math.min(lowest, left - budget);
    }
  }
  console.log(`${name.padEnd(18)} while changing ${mean(during).toFixed(0).padStart(3)} ms, afterwards ${mean(after).toFixed(0).padStart(3)} ms, reserve ${lowest < 0 ? "RUNS DRY" : `never below ${lowest.toFixed(0)} ms`}`);
}
