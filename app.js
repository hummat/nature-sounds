// a page opened from disk may not load blobs into the audio thread, only data addresses
const WEB = location.protocol.startsWith("http"); // from disk, recordings cannot be stored either
const soundUrl = WEB ? URL.createObjectURL(new Blob([SOUND], { type: "text/javascript" })) : `data:text/javascript;charset=utf-8,${encodeURIComponent(SOUND)}`;
const $ = (id) => document.getElementById(id);
const FADE = 60; // seconds

/** All sliders by category: name, label, start value, then the range and the shown value if it isn't a level from 0 to 1. */
const km = (x) => { const d = 2 ** x, wait = d / 0.343; return `${d < 2 ? d.toFixed(1) : Math.round(d)} km, ${wait < 10 ? wait.toFixed(1) : Math.round(wait)} s`; };
const SECTIONS = {
  wind: ["Wind", [["original", "Original", 0.8], ["open", "Open"], ["mountain", "Mountains"], ["forest", "Forest"], ["creak", "Creaking trees"]]],
  water: ["Water", [["swell", "Soft swell"], ["breakers", "Breakers"], ["spacing", "Spacing", 6.5, 4, 15, 0.1, (x) => `${x.toFixed(1)} s`], ["brook", "Brook"]]],
  rain: ["Rain", [["distant", "Distant rain"], ["drops", "Soft drops"], ["plinks", "On water"], ["heavy", "Heavy drops"], ["leaves", "On leaves"], ["tent", "On a tent"], ["roof", "On a roof"], ["metal", "On metal"], ["car", "On a car"], ["window", "On a window sill"], ["street", "On a street"]]],
  storm: ["Storm", [
    ["thunder", "Thunder"], ["lightning", "Lightning"], ["power", "Strength", 0.5], ["bangs", "Loud bangs"],
    ["distance", "Distance", 2, -1.5, 4.3, 0.05, km], ["strikes", "Flashes", 1, -2, 3, 0.05, (x) => `${(2 ** x).toFixed(x < 2 ? 1 : 0)} per min`],
  ]],
  fire: ["Fire", [["campfire", "Campfire"]]],
  birds: ["Birds", [ // by name
    ["bittern", "Bittern"], ["blackbirds", "Blackbirds"], ["blackcap", "Blackcap"], ["chaffinch", "Chaffinch"], ["chiffchaff", "Chiffchaff"], ["dove", "Collared doves"], ["crane", "Cranes"], ["cuckoo", "Cuckoo"], ["curlew", "Curlew"],
    ["eagleowl", "Eagle owl"], ["oriole", "Golden oriole"], ["greattit", "Great tit"], ["geese", "Greylag geese"], ["gulls", "Gulls"], ["hoopoe", "Hoopoe"], ["sparrows", "House sparrows"], ["loon", "Loon"], ["nightingale", "Nightingale"], ["nightjar", "Nightjar"], ["raven", "Raven"],
    ["robin", "Robin"], ["skylark", "Skylark"], ["thrush", "Song thrush"], ["swift", "Swifts"], ["owl", "Tawny owl"], ["hoot", "Owl pitch", -6, -12, 3, 0.1], ["stork", "White storks"], ["pigeon", "Wood pigeon"], ["woodpecker", "Woodpecker"], ["wren", "Wren"],
  ]],
  animals: ["Animals", [["crickets", "Crickets"], ["frogs", "Frogs"], ["toads", "Midwife toads"], ["bellied", "Fire-bellied toads"], ["wolves", "Wolves"], ["cowbells", "Cow bells"], ["bees", "Bumblebee"], ["whales", "Whales"], ["seals", "Grey seals"]]],
  overall: ["Overall", [["volume", "Volume", 0.7], ["background", "Background noise", 0.5], ["strength", "Wind and water strength", 0.25, 0, 0.8], ["swing", "Ebb and swell", 1.4, 0, 2], ["pace", "Pace", 0, -1.5, 1.5], ["brightness", "Brightness", -0.25, -1, 1], ["width", "Stereo width", 1]]],
};
const LAYERS = Object.keys(PROFILES), shownValue = {}, live = {}; // live: the small profile above the slider of each sound
const LISTENER = { volume: "loudness", background: "steady" }; // these belong to the listener, so no mix or preset touches them
const STEADY = ["original", "open", "mountain", "forest", "distant", "brook"]; // what `background` changes, as in the engine
const controls = $("controls");
for (const [group, [title, rows]] of Object.entries(SECTIONS)) {
  const made = rows.map(([name, label, value = 0, min = 0, max = 1, step = 0.01, text]) =>
    `<div class="row"><label for="${name}">${label}</label><output for="${name}">${text ? " " : ""}</output>${name in LISTENER ? "" : `<label class="pick" title="Open: random mixes may change it. Closed: it stays as it is."><input type="checkbox" value="${name}" aria-label="Random mixes may change ${label}" checked><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 11h13v9.5h-13z"/><path class="open" d="M8.5 11V7a3.5 3.5 0 0 1 6.8-1.2"/><path class="shut" d="M8.5 11V7a3.5 3.5 0 0 1 7 0v4"/></svg></label>`}
    <div class="track${LAYERS.includes(name) ? "" : " plain"}">${LAYERS.includes(name) ? "<canvas></canvas>" : ""}<input type="range" id="${name}" name="${name}" min="${min}" max="${max}" step="${step}" value="${value}"></div></div>`);
  if (group === "overall") rows.forEach(([name], n) => $(LISTENER[name] ?? "rest").insertAdjacentHTML(name in LISTENER ? "afterbegin" : "beforeend", made[n]));
  else {
    const section = document.createElement("section");
    section.id = `group-${group}`;
    section.style.setProperty("--hue", `var(--${group})`);
    section.innerHTML = `<button type="button" class="link power" aria-pressed="true" aria-label="${title} on or off">On</button>
      <details><summary><h2>${title}</h2><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg><span></span></summary><div class="rows">${made.join("")}</div></details>`;
    controls.append(section);
  }
  for (const [name, , , , , , text] of rows) if (text) shownValue[name] = text;
}
$("background").setAttribute("aria-describedby", "covers");
const ticks = [...controls.querySelectorAll("input[type=checkbox]")], sliders = [...document.querySelectorAll("input[type=range]")];
for (const name of LAYERS) live[name] = $(name).previousElementSibling;
const groupOf = (name) => $(name).closest("section").id.slice(6);
const mixing = $("mix").elements; // the settings of random mixes
const recall = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const remember = (key, value) => { try { localStorage.setItem(key, value); } catch { /* blocked: it just isn't remembered */ } };
const { ears } = controls.elements; // loudspeakers or headphones: belongs to the device, so no mix or preset touches it
ears.value = recall("ears") ?? "1";
const standing = controls.elements.place; // where the listener is: belongs to the listener like the headphones
// the direction for each device: loudspeakers stand in front, headphones can do more. A single `place` for both is from older versions.
if (recall("place") !== null) {
  if (recall(`place-${ears.value}`) === null) remember(`place-${ears.value}`, recall("place"));
  localStorage.removeItem("place");
}
const directions = { 0: recall("place-0") ?? "0", 1: recall("place-1") ?? "1" };
standing.value = directions[ears.value];
$("background").value = recall("background") ?? 0.5;
/** What the slider for the background noise means in dB: 0 in the middle, -20 on the left, 8 on the right. */
const background = (at) => -20 + 52 * at - 24 * at * at;
const AROUND = ["Everything is spread out ahead of you.", "Woods, animals and weather are around you. Waves stay ahead, as on a beach.", "Everything is around you, even the waves."];
const chips = Object.entries(SECTIONS).map(([group, [title]]) => {
  const chip = document.createElement("button"), section = $(`group-${group}`), own = ticks.filter((tick) => section.contains(tick));
  chip.type = "button";
  chip.textContent = title;
  chip.style.setProperty("--hue", `var(--${group})`);
  chip.addEventListener("click", () => {
    const open = chip.ariaPressed !== "true";
    for (const tick of own) tick.checked = open;
    if (open && section.classList.contains("off")) turn(section, true);
    apply();
  });
  $("groups").append(chip);
  return { chip, section, own };
});
/** Show what random mixes may change: all, some or nothing of each category. */
function showRules() {
  for (const { chip, section, own } of chips) {
    const open = section.classList.contains("off") ? 0 : own.filter((tick) => tick.checked).length;
    chip.ariaPressed = open === own.length ? "true" : open ? "mixed" : "false";
  }
  const locked = ticks.filter((tick) => !tick.checked).length, alone = mixing.auto.value !== "off";
  $("all").hidden = !locked;
  $("all").textContent = `Unlock ${locked === 1 ? "it" : `all ${locked}`}`;
  $("manual").hidden = alone;
  $("often").hidden = !alone;
}

/** Move a slider without a hand on it. */
function set(name, value) {
  $(name).value = value;
  if (touches.has($(name))) touches.get($(name)).value = value;
  paint($(name));
}
function paint(slider) {
  slider.style.setProperty("--at", `${(100 * (slider.value - slider.min)) / (slider.max - slider.min)}%`);
  const text = shownValue[slider.id];
  if (!text) return;
  slider.closest(".row").querySelector("output").textContent = text(Number(slider.value));
  slider.ariaValueText = text(Number(slider.value));
}

const coarse = matchMedia("(pointer: coarse)").matches;
let audio, node, engine, gain, analyser, playing = false, stopAt = 0, path, reserve = coarse ? 0.8 : 0.4; // phones need more while two presets overlap

/**
 * Phones put a page to sleep once the screen is off, unless it plays a media file. So an endless one runs along, which
 * also puts a play button on the lock screen: 20 Hz at -57 dB, impossible to hear. Firefox ignores anything below about -75 dB.
 */
const awake = new Audio();
awake.loop = true;
function hush() {
  const rate = 8000, frames = 20 * rate, bytes = new DataView(new ArrayBuffer(44 + 2 * frames));
  const text = (at, s) => [...s].forEach((c, i) => bytes.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); bytes.setUint32(4, 36 + 2 * frames, true); text(8, "WAVEfmt "); bytes.setUint32(16, 16, true);
  bytes.setUint16(20, 1, true); bytes.setUint16(22, 1, true); bytes.setUint32(24, rate, true); bytes.setUint32(28, 2 * rate, true);
  bytes.setUint16(32, 2, true); bytes.setUint16(34, 16, true); text(36, "data"); bytes.setUint32(40, 2 * frames, true);
  for (let i = 0; i < frames; i++) bytes.setInt16(44 + 2 * i, 48 * Math.sin((2 * Math.PI * 20 * i) / rate), true);
  return new Blob([bytes], { type: "audio/wav" });
}
if (navigator.mediaSession) {
  navigator.mediaSession.metadata = new MediaMetadata({ title: "Nature sounds", artist: "hummat.com" });
  navigator.mediaSession.setActionHandler("play", () => { if (!playing) start(); });
  for (const action of ["pause", "stop"]) navigator.mediaSession.setActionHandler(action, () => { if (playing) stop(); });
}

// Long categories show a slider only for the sounds in them; the others wait below as names, one tap away.
const waiting = ["birds", "animals"].flatMap((group) => {
  const [title, rows] = SECTIONS[group], list = document.createElement("div");
  list.className = "names";
  list.role = "group";
  list.ariaLabel = `More ${title.toLowerCase()}`;
  const hint = document.createElement("p");
  hint.className = "hint";
  hint.textContent = "Tap a name to add it.";
  $(`group-${group}`).querySelector(".rows").append(hint, list);
  return rows.filter(([name]) => LAYERS.includes(name)).map(([name, label]) => {
    const slider = $(name), row = slider.closest(".row"), tick = ticks.find((t) => t.value === name);
    const add = document.createElement("button"), drop = document.createElement("button");
    add.type = drop.type = "button";
    add.innerHTML = `${row.querySelector(".pick svg").outerHTML}${label}`;
    drop.className = "drop";
    drop.ariaLabel = `Remove ${label}`;
    drop.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg>`;
    row.querySelector("output").replaceWith(drop); // a level shows no number
    row.hidden = true;
    list.append(add);
    // both count as moving the slider; a keyboard goes along to what takes their place
    add.addEventListener("click", ({ detail }) => {
      set(name, 0.35);
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      slider.focus({ preventScroll: detail > 0 });
    });
    drop.addEventListener("click", ({ detail }) => {
      set(name, 0);
      tick.checked = false;
      row.hidden = true;
      mark();
      apply();
      add.focus({ preventScroll: detail > 0 });
    });
    return { slider, row, tick, add, label };
  });
});
/** A slider stays while its sound plays, and while a locked one is pulled to zero; removing it is up to its button. */
function tidy() {
  for (const { slider, row, tick, add, label } of waiting) {
    row.hidden = !(slider.value > 0 || (!row.hidden && (!tick.checked || slider === document.activeElement)));
    add.hidden = !row.hidden;
    add.classList.toggle("locked", !tick.checked);
    add.ariaLabel = tick.checked ? `Add ${label}` : `Add ${label}, locked off`;
  }
  $("hoot").closest(".row").hidden = $("owl").closest(".row").hidden;
}

/** Is this a sound with a level, and not a setting of one? */
const level = (name) => LAYERS.includes(name) || name === "lightning";
const heads = Object.entries(SECTIONS).filter(([group]) => group !== "overall").map(([group, [, rows]]) => {
  const section = $(`group-${group}`);
  return { section, line: section.querySelector("summary span"), sounds: rows.filter(([name]) => level(name)).map(([name, label]) => [$(name), label]), said: "" };
});
/** Name what plays in each category next to its heading, as many as fit there. */
function announce() {
  for (const head of heads) {
    const { section, line, sounds } = head, playing = section.classList.contains("off") ? [] : sounds.filter(([slider]) => slider.value > 0).map(([, label]) => label), all = playing.join(", ");
    if (all === head.said) continue;
    head.said = all;
    line.textContent = all;
    for (let n = playing.length - 1; n > 0 && line.scrollWidth > line.clientWidth; n--) line.textContent = `${playing.slice(0, n).join(", ")} +${playing.length - n}`;
  }
}
/** After the width of the headings has changed. */
function reannounce() {
  for (const head of heads) head.said = undefined;
  announce();
}

/** Is the category of this setting switched off? */
const off = (name) => $(name).closest("section").classList.contains("off");
function turn(section, on) {
  section.classList.toggle("off", !on);
  const button = section.querySelector(".power");
  button.textContent = on ? "On" : "Off";
  button.ariaPressed = on;
}
/** What the mixer needs to know, see Mixer.update. */
function settings() {
  const values = Object.fromEntries(ticks.map(({ value: name }) => [name, off(name) && level(name) ? 0 : Number($(name).value)]));
  values.ears = Number(ears.value);
  values.place = Number(standing.value);
  values.background = background($("background").value);
  return { values, free: ticks.filter((t) => t.checked && !off(t.value)).map((t) => t.value), auto: mixing.auto.value, style: mixing.style.value, every: 30 * 60 ** $("every").value };
}
function apply(more) {
  const mix = settings(), { every } = mix;
  $("pause").textContent = every < 60 ? `${Math.round(every)} s` : `${Math.round(every / 60)} min`;
  look(mix.values);
  behind.headphones = ears.value === "1";
  behind.where = Number(standing.value);
  $("around").textContent = AROUND[standing.value];
  behind.still();
  showRules();
  if (!engine) return; // still starting; start() applies the settings itself
  engine.postMessage({ ...mix, ...more });
  if (playing) ramp($("volume").value ** 2, 0.3);
}
function ramp(value, seconds) {
  gain.gain.cancelScheduledValues(audio.currentTime);
  gain.gain.setTargetAtTime(value, audio.currentTime, seconds / 3);
}
async function start(more) {
  const mix = settings(); // `more` belongs to these, even if somebody moves on while the sound is still starting
  awake.src ||= URL.createObjectURL(hush());
  awake.play().catch(() => {}); // the sound itself doesn't depend on it
  if (!audio) {
    audio = new AudioContext({ sampleRate: 44100, latencyHint: coarse ? 0.18 : "playback" }); // "playback" is only 23 ms in Chrome on Android, too short when the phone is busy
    await audio.audioWorklet.addModule(soundUrl);
    node = new AudioWorkletNode(audio, "nature", { numberOfInputs: 0, outputChannelCount: [2] });
    gain = new GainNode(audio, { gain: 0 });
    analyser = new AnalyserNode(audio, { fftSize: 4096, smoothingTimeConstant: 0 });
    behind.analyser = analyser;
    node.connect(analyser).connect(gain).connect(audio.destination);
    node.port.onmessage = ({ data }) => {
      if (data.dry && !document.hidden) reserve = data.dry; // this device needs more
      if (data.flash) { view.flash(data.flash); behind.flash(data.flash); }
      if (data.calls) { behind.hear(data.calls, data.places); view.hear(data.calls); }
      if (data.played) heard(data.played.subarray(data.from), data.weather);
    };
    const { port1, port2 } = new MessageChannel();
    engine = new Worker(soundUrl);
    engine.onmessage = ({ data }) => {
      for (const { checked, value: name } of ticks) if (checked && !off(name)) set(name, data.values[name]);
      look(settings().values);
      path = data.path;
    };
    engine.postMessage({ port: port1, rate: audio.sampleRate }, [port1]);
    node.port.postMessage({ worker: port2 }, [port2]);
    watch();
  }
  $("take").pause();
  if (audio.state === "suspended") node.port.postMessage({ flush: true }); // still holds the sound from before
  playing = true;
  engine.postMessage({ ...mix, ...more });
  apply();
  await audio.resume();
  setTimer();
  show();
}
async function stop() {
  playing = false;
  stopAt = 0;
  awake.pause();
  show();
  ramp(0, 0.6);
  await new Promise((done) => setTimeout(done, 700));
  if (!playing) await audio.suspend();
}
function setTimer() {
  const minutes = Number($("timer").value);
  stopAt = playing && minutes ? audio.currentTime + minutes * 60 : 0;
  apply();
  show();
}
function show() {
  $("play").classList.toggle("playing", playing);
  $("play").querySelector("span").textContent = playing ? "Stop" : "Play";
  view.playing = playing;
  behind.run(playing);
  if (!playing) { view.rest(); small(); }
  const left = Math.ceil((stopAt - (audio?.currentTime ?? 0)) / 60);
  $("status").textContent = !playing ? "Stopped" : stopAt ? `Playing, silent in ${left} min` : "Playing until you stop it";
}
setInterval(() => {
  if (!playing || !stopAt) return;
  const left = stopAt - audio.currentTime;
  if (left <= 0) stop();
  else { if (left < FADE) ramp($("volume").value ** 2 * (left / FADE) ** 2, 1.5); show(); }
}, 1000);

// ---- presets ----
const presets = Object.entries(PRESETS).map(([name, values]) => {
  const button = document.createElement("button"), picture = document.createElement("canvas"), text = document.createElement("span");
  button.type = "button";
  button.ariaPressed = false;
  text.textContent = name;
  button.append(picture, text);
  button.addEventListener("click", () => {
    mixing.auto.value = "off"; // or the preset wouldn't last
    path = undefined;
    for (const section of controls.querySelectorAll("section:not(#group-overall)")) turn(section, true);
    const mix = { ...Object.fromEntries([...LAYERS, "lightning"].map((layer) => [layer, 0])), ...BASE, ...values };
    for (const [key, value] of Object.entries(mix)) set(key, value);
    if (playing) apply({ preset: true, fade: 2 });
    else start({ preset: true, fade: 0.01 });
    mark(button);
  });
  $("presets").append(button);
  return { button, picture, values };
});
let own = false; // is this a mix of one's own?
const mark = (chosen) => { own = !chosen; for (const { button } of presets) button.ariaPressed = button === chosen; };

// ---- picture ----
const TURN = 10; // minutes until the next picture when they take turns
for (const [name, { label }] of Object.entries(PICTURES)) $("picture").append(new Option(label, name));
$("picture").append(new Option(`Another one every ${TURN} minutes`, "turns"));
if (recall("picture")) $("picture").value = recall("picture");
if (!$("picture").value) $("picture").value = "lake"; // what was chosen is gone
/** The chosen picture, or one that isn't shown now. */
function choice(shown) {
  const { value } = $("picture"), others = Object.keys(PICTURES).filter((name) => name !== shown);
  return value === "turns" ? others[Math.floor(Math.random() * others.length)] : value;
}
$("picture").addEventListener("input", (e) => {
  e.stopPropagation(); // the sound stays as it is
  remember("picture", $("picture").value);
  view.show(choice(view.shown));
});
setInterval(() => { if ($("picture").value === "turns" && !document.hidden) view.show(choice(view.shown)); }, TURN * 60e3);
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
const labels = Object.fromEntries(Object.values(SECTIONS).flatMap(([, rows]) => rows.map(([name, label]) => [name, label])));
const view = new View($("view"), $("tags"), LAYERS.map((name) => ({ name, group: groupOf(name), label: { original: "Wind", open: "Open wind", mountain: "Mountain wind", forest: "Forest wind", plinks: "Rain on water", leaves: "Rain on leaves", tent: "Rain on a tent", roof: "Rain on a roof", metal: "Rain on metal", car: "Rain on a car", window: "Rain on a window sill", street: "Rain on a street" }[name] ?? labels[name], color: [0, 0, 0], steady: STEADY.includes(name) })), PROFILES, choice());

const behind = new Behind({ box: $("behind"), map: $("map"), spectrum: $("spectrum"), spotted: $("spotted"), layers: view.layers });
function look(values) {
  tidy();
  announce();
  view.levels(values);
  view.strength = 0.3 + values.strength;
  if (!playing) small();
}
let turnOf = 0;
function heard(powers, weather) {
  if (!playing) return;
  view.weather = weather;
  view.profile(powers);
  behind.profile(powers);
  if (++turnOf % 2) small();
}
/** Draw a ridge in the shape of `heights` along the bottom of `canvas`. */
function ridge(canvas, heights, fill, line) {
  const scale = Math.min(2, devicePixelRatio), w = Math.round(canvas.clientWidth * scale), h = Math.round(canvas.clientHeight * scale), g = canvas.getContext("2d");
  if (!w) return;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  g.beginPath();
  heights.forEach((v, p) => g.lineTo((p / (POINTS - 1)) * w, h - Math.min(1, v) * (h - 2 * scale)));
  if (line) { g.globalAlpha = line[1]; g.strokeStyle = line[0]; g.lineWidth = 1.25 * scale; g.stroke(); }
  g.lineTo(w, h);
  g.lineTo(0, h);
  if (fill) { g.globalAlpha = fill[1]; g.fillStyle = fill[0]; g.fill(); }
  g.globalAlpha = 1;
}
/** The little profile above every slider: pale outline what the sound is like, filled what is heard now. Only for what is open and in view. */
function small() {
  const area = { top: $("bar").getBoundingClientRect().bottom, bottom: innerHeight };
  const open = new Set(heads.filter(({ section }) => section.querySelector("details").open).map(({ section }) => section.id));
  for (const layer of view.layers) {
    if (!open.has(`group-${layer.group}`)) continue;
    const canvas = live[layer.name], box = canvas.getBoundingClientRect(), color = colors[layer.group];
    if (box.bottom < area.top || box.top > area.bottom) continue;
    canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
    ridge(canvas, layer.shape, null, [color, layer.level > 0.004 ? 0.4 : 0.55]);
    if (layer.level > 0.004) ridge(canvas, playing ? layer.now : layer.goal, [color, 0.75], null);
  }
}
let colors = {};
function pictures() {
  for (const { picture, values } of presets) {
    const g = picture.getContext("2d"), sounds = view.layers.filter((l) => values[l.name]);
    picture.width = 0; // clears it
    sounds.forEach((layer, n) => {
      const heights = Array.from(layer.typical, (power) => 0.12 + 0.26 * (1 - (n + 1) / sounds.length) + 0.75 * height(power * values[layer.name] ** 2));
      ridge(picture, heights, [colors[layer.group], 0.5 + (0.45 * (n + 1)) / sounds.length], null);
    });
  }
}
function dress(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector("meta[name=theme-color]").content = css("--ground");
  $("theme").ariaLabel = theme === "day" ? "Switch to night" : "Switch to day";
  $("theme").title = $("theme").ariaLabel;
  colors = Object.fromEntries(Object.keys(SECTIONS).map((group) => [group, css(`--${group}`)]));
  for (const layer of view.layers) layer.color = rgb(colors[layer.group]);
  view.ground = rgb(css("--ground"));
  view.target = theme === "day" ? 0 : 1;
  behind.dress({ ...colors, light: Object.fromEntries(Object.entries(colors).map(([group, color]) => [group, rgb(color)])), night: theme !== "day", text: css("--text"), quiet: css("--quiet"), line: css("--line"), field: css("--field"), main: css("--main"), bolt: theme === "day" ? css("--text") : "#ffffff" });
  pictures();
  small();
}
// Day and night follow the device, which may change them at sunset. The button overrules it until the device changes again.
const light = matchMedia("(prefers-color-scheme: light)"), device = () => (light.matches ? "day" : "night");
function choose(theme) {
  dress(theme);
  try { theme === device() ? localStorage.removeItem("look") : localStorage.setItem("look", theme); } catch { /* blocked: it just isn't remembered */ }
}
$("theme").addEventListener("click", () => choose(document.documentElement.dataset.theme === "day" ? "night" : "day"));
light.addEventListener("change", () => choose(device()));

let last = 0;
/** Draw often enough to look smooth, but no more: this may run for hours. */
function frame(now) {
  if (document.hidden) return;
  requestAnimationFrame(frame);
  const settled = Math.abs(view.night - view.target) < 0.01;
  if (now - last < (!settled ? 14 : playing ? (coarse ? 30 : 14) : 45)) return;
  last = now;
  const { top, bottom: under } = $("bar").getBoundingClientRect(), edge = view.bare ? innerHeight : top, open = Math.min(1, Math.max(0, (edge - innerHeight * 0.4) / (innerHeight * 0.45)));
  view.bottom = view.bare ? 1.15 * edge : edge; // in full screen, the part that fades into the page is below the edge
  view.shore = 0.84 - 0.22 * open; // scrolled down, the lake makes room for the ridges
  $("scene").style.height = `${Math.max(0, edge)}px`;
  document.querySelector(".hero").style.opacity = Math.max(0, 1 - scrollY / (innerHeight * 0.28));
  // ridges stay below the title, as long as it's there
  const { bottom, right } = document.querySelector(".title p").getBoundingClientRect(), free = view.bare ? 1 : 1 - Math.max(0, bottom) / (edge * view.shore);
  view.title = view.bare ? { bottom: 0, right: 0 } : { bottom, right };
  view.room = innerWidth < 700 ? Math.min(0.5, Math.max(0.24, free - 0.2)) : Math.min(0.5, Math.max(0.36, free - 0.14));
  if (playing) view.listen(analyser);
  view.draw(now);
  if (playing && !view.bare) behind.draw(under);
}

/** Profiles are only computed while the page is seen. */
function watch() {
  const seen = !document.hidden;
  engine?.postMessage({ watch: seen });
  // with the screen off the phone slows down and nobody moves a slider, so compute further ahead
  node?.port.postMessage({ reserve: seen ? reserve : 6, watch: seen });
  if (seen) { last = 0; requestAnimationFrame(frame); }
}
document.addEventListener("visibilitychange", watch);
addEventListener("resize", () => { pictures(); reannounce(); small(); behind.still(); });
addEventListener("scroll", () => { if (!playing) small(); }, { passive: true });

// ---- controls ----
const toggle = () => (playing ? stop() : start());
$("play").addEventListener("click", toggle);
// so does the picture, unless the click hits a link or button on it or only ends the selection of some text
const places = [$("scene"), document.querySelector(".hero")];
for (const place of places) place.addEventListener("click", ({ target }) => { if (!view.bare && !swiped && !target.closest("a, button") && getSelection().isCollapsed) toggle(); });
$("random").addEventListener("click", () => { mark(); return playing ? apply({ shuffle: true, fade: 2 }) : start({ shuffle: true, fade: 0.01 }); });
for (const { section } of heads) {
  section.querySelector(".power").addEventListener("click", () => { turn(section, section.classList.contains("off")); apply(); });
  section.querySelector("details").addEventListener("toggle", small);
}
$("all").addEventListener("click", () => { for (const tick of ticks) tick.checked = true; apply(); });
// opens the settings and goes down to them, and from there closes them and goes back up
$("rules").addEventListener("click", () => {
  const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", box = $("mixes");
  const there = box.open && box.getBoundingClientRect().top < 0.8 * innerHeight;
  box.open = !there;
  if (there) scrollTo({ top: 0, behavior });
  else box.scrollIntoView({ behavior });
});
$("mixes").addEventListener("toggle", () => { $("rules").ariaExpanded = $("mixes").open; });
$("mix").addEventListener("input", () => { path = undefined; if (mixing.auto.value !== "off") mark(); apply(); });
$("mix").addEventListener("submit", (e) => e.preventDefault());
$("timer").addEventListener("change", setTimer);

// ---- swipes and full screen ----
// A swipe sideways over the picture brings another scene, one up or down another picture. In full screen there is nothing
// but the picture, and the arrow keys do the same.
const page = document.documentElement, pictured = () => PICTURES[view.shown].label;
let calming, touch, swiped = false, pull, lit;
/** Tell for a moment what plays, with `line` below it, and show the way back. */
function stir(line = playing ? pictured() : `Stopped. ${coarse ? "Tap" : "Click"} to play.`) {
  $("here").textContent = presets.find(({ button }) => button.ariaPressed === "true")?.button.textContent ?? "Your mix";
  $("line").textContent = line;
  page.classList.remove("calm");
  clearTimeout(calming);
  calming = setTimeout(() => page.classList.add("calm"), $("how").hidden ? 2500 : 6000);
}
/** Without this, phones switch the screen off after half a minute. */
async function keepLit() {
  if (!view.bare || document.hidden) return;
  const lock = await navigator.wakeLock?.request("screen").catch(() => undefined); // refused when the battery is low
  if (view.bare) lit = lock;
  else lock?.release();
}
const reveal = () => presets.find(({ button }) => button.ariaPressed === "true")?.button.scrollIntoView({ block: "nearest", inline: "center" });
function immerse(on) {
  if (on === Boolean(view.bare)) return;
  view.bare = on;
  view.tagged = 0; // the names go or come back at once
  page.classList.toggle("full", on);
  if (on) { stir(); keepLit(); return; }
  clearTimeout(calming);
  lit?.release();
  reveal();
}
const leave = () => (document.fullscreenElement ? document.exitFullscreen() : immerse(false));
/** Go to the next scene or picture, or to the one before if `by` is -1. */
function turnTo(what, by) {
  const other = (list, now) => list[now < 0 && by < 0 ? list.length - 1 : (now + by + list.length) % list.length];
  if (what === "scene") other(presets, presets.findIndex(({ button }) => button.ariaPressed === "true")).button.click();
  else {
    const names = Object.keys(PICTURES), name = other(names, names.indexOf(view.shown));
    if ($("picture").value !== "turns") { $("picture").value = name; remember("picture", name); }
    view.show(name);
  }
  if (!view.bare) return reveal();
  $("how").hidden = true;
  remember("swiped", "yes");
  stir(pictured());
}
$("how").textContent = coarse ? "Swipe left or right for another scene, up or down for another picture." : "Left and right arrow keys change the scene, up and down the picture.";
$("how").hidden = recall("swiped") !== null;
$("enter").addEventListener("click", async () => {
  try { await page.requestFullscreen({ navigationUI: "hide" }); } catch { immerse(true); } // iPhones can't do it: there the picture fills the browser's window
});
$("leave").addEventListener("click", leave);
document.addEventListener("fullscreenchange", () => immerse(Boolean(document.fullscreenElement)));
matchMedia("(display-mode: fullscreen)").addEventListener("change", ({ matches }) => immerse(matches)); // the browser's own full screen, like F11
document.addEventListener("visibilitychange", keepLit);
addEventListener("keydown", (e) => {
  if (!view.bare || e.ctrlKey || e.metaKey || e.altKey) return;
  const go = { ArrowRight: ["scene", 1], ArrowLeft: ["scene", -1], ArrowDown: ["picture", 1], ArrowUp: ["picture", -1] }[e.key];
  if (go) { e.preventDefault(); turnTo(...go); }
  else if (e.key === "Escape") leave();
  else if (e.key === " " && e.target === document.body) tap();
});
/** Start or stop, as a tap on the picture does. */
function tap() {
  const line = playing ? undefined : pictured();
  toggle();
  stir(line);
}
const onPicture = ({ target }) => !target.closest("a, button, .presets");
for (const place of places) {
  place.addEventListener("pointerdown", (e) => {
    swiped = false;
    touch = e.isPrimary && e.button === 0 && onPicture(e) ? { x: e.clientX, y: e.clientY, calm: page.classList.contains("calm") } : undefined;
  });
  // On the page, a finger going up or down scrolls. Only at the very top there is nothing further up, so pulling down
  // there brings another picture. Pointer events end as soon as the browser takes over, touch events don't.
  place.addEventListener("touchstart", (e) => {
    const [{ clientX: x, clientY: y }] = e.touches;
    pull = !view.bare && e.touches.length === 1 && scrollY <= 0 && onPicture(e) ? { x, y } : undefined;
  }, { passive: true });
}
addEventListener("touchend", ({ changedTouches: [end] }) => {
  if (pull && scrollY <= 0 && end.clientY - pull.y > Math.max(80, 2 * Math.abs(end.clientX - pull.x))) turnTo("picture", -1);
  pull = undefined;
}, { passive: true });
$("scene").addEventListener("pointermove", (e) => { if (view.bare && e.pointerType === "mouse" && (e.movementX || e.movementY)) stir(); });
addEventListener("pointercancel", () => { touch = undefined; });
addEventListener("pointerup", (e) => {
  if (!touch) return;
  const x = e.clientX - touch.x, y = e.clientY - touch.y, { calm } = touch;
  touch = undefined;
  swiped = Math.hypot(x, y) > 40;
  if (swiped && getSelection().isCollapsed) Math.abs(x) > Math.abs(y) ? turnTo("scene", x < 0 ? 1 : -1) : turnTo("picture", y < 0 ? 1 : -1);
  else if (!view.bare || swiped) return; // a tap on the page is a click, see above
  else if (playing && calm && e.pointerType !== "mouse") stir("Tap again to stop."); // so that nobody stops it by accident
  else tap();
});

// A touch on a slider may be the start of scrolling. So nothing moves until it goes sideways or ends as a tap.
const touches = new Map(); // for each touched slider, how everything was before
const sideways = ({ x, y }, e) => Math.abs(e.clientX - x) > 8 && Math.abs(e.clientX - x) > Math.abs(e.clientY - y);
for (const slider of sliders) {
  const tick = ticks.find((t) => t.value === slider.id), section = slider.closest("section");
  slider.addEventListener("pointerdown", (e) => {
    touches.delete(slider);
    if (e.pointerType === "mouse") return;
    touches.set(slider, { x: e.clientX, y: e.clientY, value: slider.value, open: tick?.checked, silent: section?.classList.contains("off"), chosen: presets.find(({ button }) => button.ariaPressed === "true")?.button, own, path });
  });
  slider.addEventListener("pointermove", (e) => {
    const touch = touches.get(slider);
    if (touch && !touch.over && sideways(touch, e)) touch.moving = true;
  });
  slider.addEventListener("pointerup", (e) => {
    const touch = touches.get(slider);
    if (touch && !touch.moving && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) > 12) return void (touch.over = true); // neither a tap nor sideways
    touches.delete(slider);
    if (!touch || touch.moving || touch.wanted === undefined) return;
    slider.value = touch.wanted;
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  });
  // the page scrolls after all; the browser may still try to move the slider until the finger is gone
  slider.addEventListener("pointercancel", () => {
    const touch = touches.get(slider);
    if (!touch) return;
    touch.over = true;
    if (!touch.moving) return;
    touch.moving = false;
    slider.value = touch.value;
    if (tick) tick.checked = touch.open;
    if (touch.silent) turn(section, false);
    if (slider.id === "background") remember("background", slider.value);
    mark(touch.chosen);
    ({ own, path } = touch);
    paint(slider);
    apply();
  });
  for (const end of ["touchend", "touchcancel"]) slider.addEventListener(end, () => setTimeout(() => { if (touches.get(slider)?.over) touches.delete(slider); }), { passive: true });
}
addEventListener("input", (e) => {
  const touch = touches.get(e.target);
  if (!touch || touch.moving) return;
  touch.wanted = e.target.value;
  e.target.value = touch.value;
  e.stopImmediatePropagation();
}, true);
for (const slider of sliders) { paint(slider); slider.addEventListener("input", () => paint(slider)); }
controls.addEventListener("input", ({ target }) => {
  const tick = ticks.find((t) => t.value === target.name);
  if (tick) tick.checked = false;
  if (tick && off(tick.value)) turn(target.closest("section"), true); // moving a slider of a silent category switches it on
  if (tick) mark();
  apply();
});
controls.addEventListener("submit", (e) => e.preventDefault());
$("listening").addEventListener("input", () => {
  remember("ears", ears.value);
  standing.value = directions[ears.value];
});
$("standing").addEventListener("input", () => {
  directions[ears.value] = standing.value;
  remember(`place-${ears.value}`, standing.value);
});
$("background").addEventListener("input", () => remember("background", $("background").value));

const STORE = "nature-recording"; // the last recording survives a reload on the web version
let worker;
function showRecording(blob, minutes) {
  const url = URL.createObjectURL(blob);
  URL.revokeObjectURL($("take").src);
  $("take").src = url;
  Object.assign($("save"), { href: url, download: `nature-${minutes}min.${blob.type.includes("ogg") ? "ogg" : "wav"}` });
  $("save").textContent = `Download ${minutes} min (${Math.round(blob.size / 1e6)} MB)`;
  $("recording").hidden = false;
}
function endRecording(message) {
  worker.terminate();
  worker = undefined;
  $("record").textContent = "Record";
  $("progress").textContent = message;
}
async function keep(blob, minutes) {
  if (!WEB) return "Ready. Download it to keep it.";
  try {
    const store = await caches.open(STORE);
    await store.put("recording", new Response(blob, { headers: { "content-type": blob.type, "x-minutes": minutes } }));
    return "Ready, and kept in this browser for offline use.";
  } catch {
    return "Ready, but too big to keep in this browser. Download it to keep it.";
  }
}
$("record").addEventListener("click", () => {
  if (worker) return endRecording("Cancelled");
  const minutes = Number($("minutes").value);
  worker = new Worker(soundUrl);
  $("record").textContent = "Cancel";
  $("progress").textContent = "Recording, 0%";
  worker.onerror = (e) => endRecording(`Recording failed: ${e.message}`);
  worker.onmessage = async ({ data }) => {
    if (data.error) return endRecording(`Recording failed: ${data.error}`);
    if (!data.blob) return ($("progress").textContent = `Recording, ${data.percent}%`);
    showRecording(data.blob, minutes);
    endRecording("Ready");
    $("progress").textContent = await keep(data.blob, minutes);
  };
  worker.postMessage({ mix: { ...settings(), path }, minutes });
});
$("take").addEventListener("play", () => { if (playing) stop(); });
$("repeat").addEventListener("change", (e) => { $("take").loop = e.target.checked; });
if (WEB) {
  navigator.serviceWorker?.register("sw.js");
  // An installed app can stay open for days. Whoever comes back to it gets the newest version, unless that would stop the sound or lose a mix.
  document.addEventListener("visibilitychange", async () => {
    const idle = () => !document.hidden && !playing && !worker && !own;
    if (!idle()) return;
    const page = await fetch("./", { method: "HEAD", cache: "no-cache" }).catch(() => undefined);
    if (page?.ok && Date.parse(page.headers.get("last-modified")) > Date.parse(document.lastModified) && idle()) location.reload();
  });
  caches.open(STORE).then((store) => store.match("recording")).then(async (saved) => {
    if (saved) showRecording(await saved.blob(), saved.headers.get("x-minutes"));
  });
}
view.night = document.documentElement.dataset.theme === "day" ? 0 : 1;
apply();
choose(document.documentElement.dataset.theme);
watch();
document.fonts.ready.then(() => { pictures(); reannounce(); behind.still(); });
