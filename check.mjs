// node check.mjs [sound or preset ...]: does the built page contain valid code, and does every sound and preset, or just the
// named ones, play without errors? Run build.mjs first.
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { Script } from "node:vm";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const scripts = [...read("site/index.html").matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, code]) => code);
for (const code of scripts) new Script(code, { filename: "site/index.html" }); // throws if the syntax is wrong
// the code for the audio thread and the workers is a string within the page
const sound = JSON.parse(scripts.join("\n").match(/^const SOUND = (".*");$/m)[1]);
const { Engine, MODEL, LAYERS, HOP, PRESETS, BASE, rounded } = new Function(`${sound}\n${read("presets.js")}\nreturn { Engine, MODEL, LAYERS, HOP, PRESETS, BASE, rounded };`)();
for (let v = 0; v < 10; v += 0.001) if (Math.abs(rounded(v + 0.001) - rounded(v)) > 0.00101) throw new Error(`thunder crackles: its ceiling jumps at ${v.toFixed(2)}`);
const RATE = 44100, second = Math.ceil(RATE / HOP);
/** Loudest second (dB) and peak within a minute. */
function listen(params) {
  const engine = new Engine(MODEL, RATE);
  Object.assign(engine.params, params);
  let loudest = 0, peak = 0;
  for (let s = 0; s < 60; s++) {
    let power = 0;
    for (let n = 0; n < second; n++) {
      for (const channel of engine.next()) for (const v of channel) { power += v * v; peak = Math.max(peak, Math.abs(v)); }
    }
    if (!Number.isFinite(power)) return { problem: "broken samples" };
    loudest = Math.max(loudest, power / (2 * second * HOP));
  }
  const db = 10 * Math.log10(loudest + 1e-12);
  return { problem: db < -60 ? "silent" : peak > 0.95 ? "too loud" : "", db, peak };
}
const all = [
  ...Object.values(LAYERS).flat().map((layer) => [layer, { [layer]: 0.7, strikes: 6 }]),
  ...Object.entries(PRESETS).map(([name, preset]) => { const mix = { ...BASE, ...preset }; return [name, { ...mix, pace: 2 ** mix.pace, strikes: 2 ** mix.strikes, distance: 2 ** mix.distance }]; }),
];
const names = process.argv.slice(2);
for (const name of names) if (!all.some(([known]) => known === name)) throw new Error(`no sound or preset "${name}"`);
const sounds = names.length ? all.filter(([name]) => names.includes(name)) : all;
const threads = Math.min(8, availableParallelism(), sounds.length);

if (isMainThread) {
  const results = [];
  let printed = 0;
  for (let first = 0; first < threads; first++) {
    new Worker(new URL(import.meta.url), { argv: names, workerData: first }).on("message", ([i, result]) => {
      results[i] = result;
      for (; results[printed]; printed++) { // in the order of the list
        const { problem, db, peak } = results[printed];
        if (problem) process.exitCode = 1;
        console.log(`${problem ? "✗" : "✓"} ${sounds[printed][0].padEnd(17)} ${problem || "plays"}${db === undefined ? "" : `, loudest second ${db.toFixed(0)} dB, peak ${peak.toFixed(2)}`}`);
      }
    });
  }
} else {
  for (let i = workerData; i < sounds.length; i += threads) parentPort.postMessage([i, listen(sounds[i][1])]);
}
