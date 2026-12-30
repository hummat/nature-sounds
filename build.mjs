// node build.mjs: bundle everything into site/, which works from disk (open site/index.html) and as a website.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const at = (name) => new URL(name, import.meta.url);
const read = (name) => readFileSync(at(name), "utf8");
const json = (name) => JSON.stringify(JSON.parse(read(name)));
// the same code runs in the audio thread and in the workers for playing and recording
const sound = `${read("engine.js")}\n${read("mixer.js")}\nconst MODEL = ${json("model.json")};\n${read("player.js")}\n${read("recorder.js")}`;
const app = `const SOUND = ${JSON.stringify(sound)};\nconst PROFILES = ${json("profiles.json")};\n${read("presets.js")}\n${read("view.js")}\n${read("map.js")}\n${read("app.js")}`;
const style = read("style.css").replace("/*FONT*/", `data:font/woff2;base64,${readFileSync(at("font.woff2")).toString("base64")}`);
const page = read("page.html").replace("/*STYLE*/", () => style).replace("/*APP*/", () => app.replaceAll("</script", "<\\/script"));
mkdirSync(at("site/"), { recursive: true });
writeFileSync(at("site/index.html"), page);
for (const name of ["sw.js", "thumbnail.webp", "manifest.webmanifest", "icon.svg", "icon-180.png", "icon-192.png", "icon-512.png"]) copyFileSync(at(name), at(`site/${name}`));
console.log(`site/index.html ${(page.length / 1024).toFixed(0)} KB`);
