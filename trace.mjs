// node trace.mjs: serve site/ with a stopwatch and print how long the browser takes. Run it on the phone itself: browsers only allow
// the audio thread on https or localhost. Then open http://localhost:8765 there.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const inside = (code) => JSON.stringify(code).slice(1, -1); // the sound code is a string within the page
const swaps = [
  [inside("const mixer = new Mixer(new Engine(MODEL, rate));"), inside(`const begun = performance.now(), mixer = new Mixer(new Engine(MODEL, rate)), times = [];
  const tell = (text) => fetch(self.origin + "/log", { method: "POST", body: text });
  tell("engine ready after " + Math.round(performance.now() - begun) + " ms");`)],
  [inside("const { watched } = engine, chunk ="), inside("const from = performance.now(), { watched } = engine, chunk =")],
  [inside("port.postMessage({ sound: chunk,"), inside(`times.push(performance.now() - from);
    if (times.length === 100) tell("a chunk of " + Math.round(1000 * CHUNK / rate) + " ms takes " + Math.round(times.reduce((a, b) => a + b) / 100) + " ms, at most " + Math.round(Math.max(...times.splice(0))) + " ms");
    port.postMessage({ sound: chunk,`)],
  ["if (data.dry && !document.hidden)", 'if (data.dry) fetch("/log", { method: "POST", body: `GAP: ran dry, reserve is now ${data.dry} s` });\n      if (data.dry && !document.hidden)'],
  // gaps after the queue: the audio thread itself was late. Only Chrome counts them, once per second.
  ['await audio.audioWorklet.addModule(soundUrl);', `let gaps = 0, lost = 0;
    const tell = (text) => fetch("/log", { method: "POST", body: text }), counted = audio;
    tell("output buffer " + Math.round(1000 * audio.baseLatency) + " ms" + (audio.playbackStats ? "" : ", this browser doesn't count output gaps"));
    const counter = setInterval(() => {
      if (counted.state === "closed") return clearInterval(counter);
      const { underrunEvents = 0, underrunDuration = 0 } = counted.playbackStats ?? {};
      if (underrunEvents > gaps) tell("GAP in the output: " + (underrunEvents - gaps) + " times, " + Math.round(1000 * (underrunDuration - lost)) + " ms, screen " + (document.hidden ? "off" : "on"));
      gaps = underrunEvents; lost = underrunDuration;
    }, 1000);
    document.addEventListener("visibilitychange", () => tell("-- screen " + (document.hidden ? "off" : "on")));
    await audio.audioWorklet.addModule(soundUrl);`],
  ['navigator.serviceWorker?.register("sw.js");', ""],
  ["const mark = (chosen) => {", 'const mark = (chosen) => { fetch("/log", { method: "POST", body: `-- ${chosen?.textContent ?? "own mix"}` });'],
];
let page = readFileSync(new URL("site/index.html", import.meta.url), "utf8");
for (const [from, to] of swaps) {
  if (page.split(from).length !== 2) throw new Error(`trace.mjs no longer fits the code, expected once: ${from}`);
  page = page.replace(from, () => to);
}
const start = Date.now();
createServer((request, response) => {
  if (request.method !== "POST") return response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(page);
  let text = "";
  request.on("data", (part) => (text += part)).on("end", () => { console.log(`${((Date.now() - start) / 1000).toFixed(1).padStart(6)} s  ${text}`); response.end(); });
}).listen(8765, "127.0.0.1", () => console.log("open http://localhost:8765"));
