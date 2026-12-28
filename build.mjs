// node build.mjs: bundle everything into site/, which works from disk (open site/index.html) and as a website.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const at = (name) => new URL(name, import.meta.url);
const read = (name) => readFileSync(at(name), "utf8");
// the same code runs in the audio thread and in the workers for playing and recording
const sound = `${read("engine.js")}\n${read("mixer.js")}\nconst MODEL = ${JSON.stringify(JSON.parse(read("model.json")))};\n${read("player.js")}\n${read("recorder.js")}`;
const page = read("page.html").replace('/*SOUND*/""', () => JSON.stringify(sound).replaceAll("</", "<\\/"));
mkdirSync(at("site/"), { recursive: true });
writeFileSync(at("site/index.html"), page);
for (const name of ["sw.js", "thumbnail.webp"]) copyFileSync(at(name), at(`site/${name}`));
console.log(`site/index.html ${(page.length / 1024).toFixed(0)} KB`);
