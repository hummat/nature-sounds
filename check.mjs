// node check.mjs: does the built page contain valid code, and does every sound and preset play without errors? Run build.mjs first.
import { readFileSync } from "node:fs";
import { Script } from "node:vm";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const scripts = [...read("site/index.html").matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, code]) => code);
for (const code of scripts) new Script(code, { filename: "site/index.html" }); // throws if the syntax is wrong
// the code for the audio thread and the workers is a string within the page
const sound = JSON.parse(scripts.join("\n").match(/^const SOUND = (".*");$/m)[1]);
const { Engine, MODEL, LAYERS, HOP, PRESETS, BASE } = new Function(`${sound}\n${read("presets.js")}\nreturn { Engine, MODEL, LAYERS, HOP, PRESETS, BASE };`)();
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
const sounds = [
  ...Object.values(LAYERS).flat().map((layer) => [layer, { [layer]: 0.7, strikes: 6 }]),
  ...Object.entries(PRESETS).map(([name, preset]) => { const all = { ...BASE, ...preset }; return [name, { ...all, pace: 2 ** all.pace, strikes: 2 ** all.strikes, distance: 2 ** all.distance }]; }),
];
let failed = false;
for (const [name, params] of sounds) {
  const { problem, db, peak } = listen(params);
  failed ||= problem !== "";
  console.log(`${problem ? "✗" : "✓"} ${name.padEnd(17)} ${problem || "plays"}${db === undefined ? "" : `, loudest second ${db.toFixed(0)} dB, peak ${peak.toFixed(2)}`}`);
}
if (failed) process.exit(1);
