// node profiles.mjs: listen to every sound for a while and save its typical profile, which the page shows before playing.
// profiles.json holds for each layer the loudness (dB, at level 1) at the pitches of a sound profile.
import { readFileSync, writeFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const { Engine, LAYERS, POINTS } = new Function(`${read("engine.js")}\nreturn { Engine, LAYERS, POINTS };`)();
const model = JSON.parse(read("model.json")), layers = Object.values(LAYERS).flat(), profiles = {};
layers.forEach((layer, n) => {
  const engine = new Engine(model, 44100), looks = [];
  Object.assign(engine.params, { [layer]: 1, strength: 0.35, strikes: 12, distance: 3 });
  engine.watched = true;
  for (let block = 1; block < 12000; block++) {
    engine.next();
    if (block % 4 === 0 && block > 200) looks.push(engine.look(4).slice(n * POINTS, (n + 1) * POINTS));
  }
  // calls and thunder have long pauses: only the louder moments count
  const loud = looks.map((look) => [look.reduce((a, b) => a + b, 0), look]).sort((a, b) => b[0] - a[0]).slice(0, Math.ceil(looks.length / 5));
  profiles[layer] = Array.from({ length: POINTS }, (_, p) => Math.max(-99, Math.round(10 * Math.log10(loud.reduce((sum, [, look]) => sum + look[p], 0) / loud.length + 1e-12))));
});
writeFileSync(new URL("profiles.json", import.meta.url), `{\n${layers.map((layer) => `  "${layer}": ${JSON.stringify(profiles[layer])}`).join(",\n")}\n}\n`);
