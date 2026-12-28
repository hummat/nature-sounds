// node build.mjs: bundle everything into site/, which works from disk (open site/index.html) and as a website.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const at = (name) => new URL(name, import.meta.url);
const read = (name) => readFileSync(at(name), "utf8");
const processor = `
if (typeof registerProcessor !== "undefined") registerProcessor("nature", class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.mixer = new Mixer(new Engine(MODEL, sampleRate));
    this.used = HOP;
    this.sum = [0, 0];
    this.hops = 0;
    this.port.onmessage = ({ data }) => this.mixer.update(data);
  }
  process(_, [output]) {
    if (this.used === HOP) {
      const block = this.mixer.next();
      if (this.mixer.moved) this.port.postMessage({ values: this.mixer.values, path: this.mixer.path });
      this.used = 0;
      for (let ch = 0; ch < 2; ch++) for (const v of block[ch]) this.sum[ch] += v * v;
      if (++this.hops === 16) { // about five times a second
        this.port.postMessage({ levels: this.sum.map((s) => Math.min(1, 3 * Math.sqrt(s / (16 * HOP)))) });
        this.sum = [0, 0];
        this.hops = 0;
      }
    }
    for (let ch = 0; ch < 2; ch++) output[ch].set(this.mixer.engine.out[ch].subarray(this.used, this.used + 128));
    this.used += 128;
    return true;
  }
});`;
// the same code runs in the audio thread (live) and in a worker (recording)
const sound = `${read("engine.js")}\n${read("mixer.js")}\nconst MODEL = ${JSON.stringify(JSON.parse(read("model.json")))};\n${processor}\n${read("recorder.js")}`;
const page = read("page.html").replace('/*SOUND*/""', () => JSON.stringify(sound).replaceAll("</", "<\\/"));
mkdirSync(at("site/"), { recursive: true });
writeFileSync(at("site/index.html"), page);
for (const name of ["sw.js", "thumbnail.webp"]) copyFileSync(at(name), at(`site/${name}`));
console.log(`site/index.html ${(page.length / 1024).toFixed(0)} KB`);
