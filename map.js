// Behind the sound: a map of where everything is heard from, and the last seconds of the sound sorted by pitch.
const FARTHEST = 25000, RATIO = 1; // m at the edge of the map; its height compared to its width (the same as in style.css)
const SHORE = 90; // m to the shore on the left of someone on the water, as in engine.js
const GRID = 64, SOUND_SPEED = 343; // cells across the map for the front of the thunder; m/s
const SPAN = 20, COLUMNS = 400, ROWS = 96; // seconds, and steps in time and pitch, of the sound picture
const DEEP = 35, HIGH = 12000; // Hz, as in the profiles
const PITCHES = [[60, "rumble"], [400, "voice"], [2200, "birdsong"], [7000, "hiss"]];
const ONE = { blackbirds: "Blackbird", gulls: "Gull", crickets: "Cricket", frogs: "Frog", toads: "Midwife toad", wolves: "Wolf", cowbells: "Cow bell", whales: "Whale", deer: "Stag", seals: "Grey seal", swift: "Swift", crane: "Crane", thunder: "Thunderstorm", swell: "Wave", breakers: "Breaking wave" };
const LAKE = ["swell", "breakers", "loon", "whales"], ROOFS = ["tent", "roof", "metal"], DROPS = ["distant", "drops", "plinks", "heavy"];

/** Distance from the middle of the map, from 0 to 1. Every ring is ten times as far away as the one before, so 2 m and 5 km both fit. */
const outward = (metres) => Math.log(1 + metres) / Math.log(1 + FARTHEST);
/** A place in metres on the map: right and up from the middle, from -1 to 1. */
const onMap = ({ x, y }) => { const far = Math.hypot(x, y), out = far && outward(far) / far; return [x * out, y * out]; };
const farText = (m) => (m < 10 ? `${+m.toFixed(1)} m` : m < 1000 ? `${Math.round(m)} m` : `${+(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);
const dice = (n) => { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); };
/** `color` as #rrggbb. */
const fade = (color, alpha) => color + Math.round(255 * Math.min(1, Math.max(0, alpha))).toString(16).padStart(2, "0");

/** Clear `canvas` and draw on it in CSS pixels. */
function sheet(canvas) {
  const scale = Math.min(2, devicePixelRatio), w = canvas.clientWidth, h = canvas.clientHeight, g = canvas.getContext("2d");
  const W = Math.round(w * scale), H = Math.round(h * scale);
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.clearRect(0, 0, w, h);
  g.font = '600 14px "National Park", system-ui, sans-serif';
  g.textBaseline = "middle";
  g.lineJoin = g.lineCap = "round";
  return { g, w, h, scale };
}

class Behind {
  /** `layers` as in the landscape. `box` is the part of the page that opens, `spotted` the line that names a mark. */
  constructor({ box, map, spectrum, spotted, layers }) {
    Object.assign(this, { box, map, spectrum, spotted, places: [], calls: [], strikes: [], named: {}, colors: {}, headphones: false, where: 0, skipped: 0, paused: 0, drawn: 0, column: 0, since: 0, calm: matchMedia("(prefers-reduced-motion: reduce)") });
    this.hint = spotted.textContent;
    this.layers = Object.fromEntries(layers.map((layer) => [layer.name, { ...layer, name: ONE[layer.name] ?? layer.label, top: layer.typical.indexOf(Math.max(...layer.typical)) / (POINTS - 1) }]));
    this.past = new OffscreenCanvas(COLUMNS, ROWS).getContext("2d");
    box.addEventListener("toggle", () => this.still());
    map.addEventListener("pointermove", (e) => this.point(e));
    map.addEventListener("pointerdown", (e) => this.point(e));
    map.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") this.choose(); });
    map.addEventListener("blur", () => this.choose());
    map.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key], { places } = this;
      if (e.key === "Escape") return this.choose();
      if (!step || !places.length) return;
      e.preventDefault();
      const at = places.findIndex((place) => place.key === this.chosen);
      this.choose(places[at < 0 ? (step > 0 ? 0 : places.length - 1) : (at + step + places.length) % places.length]);
    });
  }

  /** Seconds of playing; stands still while nothing plays. */
  get now() { return ((this.paused ?? performance.now()) - this.skipped) / 1000; }
  run(playing) {
    if (playing === (this.paused === undefined)) return;
    if (playing) this.skipped += performance.now() - this.paused;
    this.paused = playing ? undefined : performance.now();
    this.still();
  }

  // ---- what the engine reports, at the moment it is heard ----
  hear(calls, places) {
    const { now } = this;
    if (places) {
      const count = {}, before = this.places.find((place) => place.layer === "bees");
      this.places = places.map((place) => ({ ...place, key: `${place.layer} ${(count[place.layer] = (count[place.layer] ?? 0) + 1)}` }));
      const bee = this.places.find((place) => place.layer === "bees");
      if (bee) this.bee = { from: before && Math.hypot(before.x - bee.x, before.y - bee.y) < 10 ? this.beeAt(now) : bee, to: bee, start: now, long: 0.2 };
      this.describe();
    }
    this.calls = this.calls.filter((call) => now < call.start + call.seconds + SPAN);
    for (const { layer, ...call } of calls) this.call({ ...call, layer, start: now });
  }
  call(call) {
    const { layer, start, seconds } = call, held = (this.named[layer] ??= { until: 0, again: 0 });
    // one name at a time for each sound, or a pond full of frogs would be covered with them
    if (start > held.until) Object.assign(held, { call, until: start + Math.max(2, seconds) });
    call.titled = start > held.again;
    if (call.titled) held.again = start + 10;
    this.calls.push(call);
  }
  /** The bumblebee is reported a few times per second; in between it flies straight on. */
  beeAt(now) {
    const { from, to, start, long } = this.bee, t = Math.min(1, (now - start) / long);
    return { ...to, x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
  }
  flash({ delay, lines, heard, light }) {
    const { now } = this, ends = Math.max(...lines.flatMap(({ metres }) => metres.map((point) => Math.hypot(...point)))) / SOUND_SPEED;
    this.strikes = this.strikes.filter((strike) => now < strike.end);
    this.strikes.push({ start: now, delay, lines, heard, light, end: now + (heard ? ends + 1.5 : 2.5) });
    if (heard) this.calls.push({ layer: "thunder", start: now + delay, seconds: Math.max(1.5, ends - delay), titled: true });
  }
  /** Loudness of all layers by pitch, as in the landscape. */
  profile(powers) { this.powers = powers; }

  // ---- naming what is on the map ----
  point({ offsetX, offsetY, pointerType }) {
    const { map, now } = this, half = map.clientWidth / 2, reach = pointerType === "mouse" ? 18 : 28;
    let best, closest = reach;
    for (const place of this.places) {
      const [x, y] = this.spotOf(place, now, half), off = Math.hypot(x - offsetX, y - offsetY);
      if (off < closest) { closest = off; best = place; }
    }
    this.choose(best);
  }
  choose(place) {
    if (place?.key === this.chosen) return;
    this.chosen = place?.key;
    this.spotted.textContent = place ? this.tell(place) : this.hint;
    this.still();
  }
  tell(place) {
    const { layer, x, y } = place, far = Math.hypot(x, y), side = Math.abs(x) < 0.3 * far ? "" : x < 0 ? "left" : "right";
    if (far < 0.5) return `${this.layers[layer].name}, around your ears`;
    const where = Math.abs(y) < 0.3 * far ? `on your ${side}` : `${y > 0 ? "ahead of you" : "behind you"}${side && ` on the ${side}`}`;
    return `${this.layers[layer].name}, ${farText(far)} away, ${where}`;
  }
  /** The map in words. */
  describe() {
    const far = {};
    for (const { layer, x, y } of this.places) (far[layer] ??= []).push(Math.hypot(x, y));
    const list = Object.entries(far).map(([layer, all]) => { const [lo, hi] = [Math.min(...all), Math.max(...all)].map(farText); return `${this.layers[layer].label} ${lo === hi ? lo : `${lo} to ${hi}`}`; }).join(", ");
    const text = `Map of the sounds seen from above, with you in the middle. ${list ? `${list}. Arrow keys go from one to the next.` : "Nothing is playing."}`;
    if (this.map.ariaLabel !== text) this.map.ariaLabel = text;
  }

  // ---- drawing ----
  /** While playing: draw what can be seen below `top`, 30 times per second at most. */
  draw(top) {
    const time = performance.now();
    if (!this.box.open || time - this.drawn < (this.calm.matches ? 500 : 30)) return;
    this.drawn = time;
    const seen = (canvas) => { const { top: from, bottom } = canvas.getBoundingClientRect(); return bottom > top && from < innerHeight; };
    if (seen(this.map)) this.drawMap();
    if (seen(this.spectrum)) { this.listen(); this.drawSpectrum(); }
  }
  /** Once, for everything that changes while nothing plays. */
  still() {
    if (!this.box.open || this.paused === undefined) return;
    this.drawMap();
    this.drawSpectrum();
  }
  dress(colors) {
    this.colors = colors;
    this.past.clearRect(0, 0, COLUMNS, ROWS); // painted for the other light
    this.still();
  }

  spotOf(place, now, half) {
    const [x, y] = onMap(place.layer === "bees" && this.bee ? this.beeAt(now) : place), out = Math.hypot(x, y) * half, push = out && out < 15 ? 15 / out : 1; // next to the head, not on it
    return [half + x * half * push, half - y * half * push];
  }

  drawMap() {
    const { g, w } = sheet(this.map), { now, colors: c, places, layers } = this, half = w / 2, still = this.calm.matches, taken = [];
    const has = new Set(places.map((place) => place.layer)), hue = (layer) => c[layers[layer].group];
    const at = (place) => this.spotOf(place, now, half);
    /** Write `text` beside a place, unless something else is written there. */
    const write = (text, x, y, color, alpha = 1, force = false) => {
      const wide = g.measureText(text).width, right = x + 10 + wide < w - 6, from = Math.max(6, right ? x + 10 : x - 10 - wide), line = Math.min(Math.max(y, 12), w * RATIO - 12);
      if (!force && taken.some((box) => from < box.to + 6 && from + wide > box.from - 6 && Math.abs(box.y - line) < 17)) return;
      taken.push({ from, to: from + wide, y: line });
      g.globalAlpha = alpha;
      g.lineWidth = 4;
      g.strokeStyle = c.field;
      g.strokeText(text, from, line);
      g.fillStyle = color;
      g.fillText(text, from, line);
      g.globalAlpha = 1;
    };

    if (this.where === 2 || LAKE.some((layer) => has.has(layer))) this.drawWater(g, half, has, now);
    // how far away: ten times farther with every ring
    g.lineWidth = 1;
    for (const [metres, angle] of [[10, 1.2], [100, 1.1], [1000, 0.68], [10000, 0.48]]) {
      const r = outward(metres) * half, x = half + r * Math.cos(angle), y = half + r * Math.sin(angle), text = farText(metres);
      g.strokeStyle = fade(c.quiet, 0.35);
      g.beginPath();
      g.arc(half, half, r, 0, 2 * Math.PI);
      g.stroke();
      const wide = g.measureText(text).width;
      g.fillStyle = c.field;
      g.fillRect(x - wide / 2 - 4, y - 9, wide + 8, 18);
      g.fillStyle = c.quiet;
      g.fillText(text, x - wide / 2, y);
      taken.push({ from: x - wide / 2, to: x + wide / 2, y });
    }
    for (const layer of ROOFS) if (has.has(layer)) this.drawRoof(g, half, layer);
    for (const layer of DROPS) if (has.has(layer)) this.drawDrops(g, half, places.find((place) => place.layer === layer), now);
    for (const place of places) {
      const { layer } = place, [x, y] = at(place);
      if (layer === "swell" || layer === "breakers") continue; // the shore itself
      if (layer === "forest" || layer === "leaves") drawTree(g, x, y, 0.032 * half, hue(layer));
      else {
        g.fillStyle = fade(hue(layer), 0.75);
        g.beginPath();
        g.arc(x, y, 2.75, 0, 2 * Math.PI);
        g.fill();
      }
    }
    this.drawHead(g, half);
    this.strikes.filter((strike) => now < strike.end).forEach((strike, n) => {
      const age = now - strike.start, { delay, heard } = strike, far = farText(delay * SOUND_SPEED);
      this.drawStrike(g, half, strike, age);
      write(`Lightning ${far} away${!heard ? "" : age < delay ? `, thunder in ${Math.ceil(delay - age)} s` : `, thunder after ${delay.toFixed(1)} s`}`, 0, 16 + 20 * n, c.text, Math.min(1, strike.end - now), true);
    });

    const chosen = places.find((place) => place.key === this.chosen);
    if (chosen) {
      const [x, y] = at(chosen);
      g.strokeStyle = c.text;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(x, y, 9, 0, 2 * Math.PI);
      g.stroke();
      write(layers[chosen.layer].name, x + 3, y, c.text, 1, true);
    }
    for (const call of this.calls) {
      const age = now - call.start, { layer, seconds, loud } = call, every = 0.9, life = 1.5;
      if (!loud || age > seconds + life) continue; // thunder has its own picture
      if (layer === "swell" || layer === "breakers") { this.drawCrest(g, half, call, age); continue; }
      const [x, y] = at(call), bright = Math.min(1, 0.4 + loud), reach = (0.05 + 0.1 * Math.min(1, seconds)) * half;
      g.strokeStyle = hue(layer);
      g.lineWidth = 1.25 + 1.25 * bright;
      const ring = (r, alpha) => { g.globalAlpha = alpha; g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI); g.stroke(); };
      if (still) { if (age < Math.max(1, seconds)) ring(0.05 * half, bright); }
      else for (let born = every * Math.max(0, Math.ceil((age - life) / every)); born <= Math.min(age, seconds); born += every) ring(4 + (reach * (age - born)) / life, bright * (1 - (age - born) / life));
      if (age < Math.max(0.3, seconds)) {
        g.globalAlpha = 1;
        g.fillStyle = hue(layer);
        g.beginPath();
        g.arc(x, y, 4, 0, 2 * Math.PI);
        g.fill();
      }
      g.globalAlpha = 1;
    }
    for (const { call, until } of Object.values(this.named)) if (call && now < until) {
      const [x, y] = at(call);
      write(layers[call.layer].name, x, y, c.text, Math.min(1, 3 * (until - now)));
    }
  }

  /** The line `metres` ahead, from the left edge of the map to the right one or only around `x`: straight in the world, bent on the map. */
  line(half, metres, x = 0, wide = FARTHEST) {
    const path = new Path2D();
    for (let n = -40; n <= 40; n++) {
      const [right, up] = onMap({ x: x + wide * Math.sign(n) * (wide < FARTHEST ? Math.abs(n) / 40 : (metres / FARTHEST) * ((1 + FARTHEST / metres) ** (Math.abs(n) / 40) - 1)), y: metres });
      path.lineTo(half + right * half, half - up * half);
    }
    return path;
  }
  drawWater(g, half, has, now) {
    if (this.where === 2) return this.drawShore(g, half);
    const { water } = this.colors, sea = this.line(half, 30);
    g.strokeStyle = fade(water, 0.75);
    g.lineWidth = 1.5;
    g.stroke(sea);
    sea.lineTo(2 * half, 0);
    sea.lineTo(0, 0);
    g.fillStyle = fade(water, 0.13);
    g.fill(sea);
    if (!has.has("swell") && !has.has("breakers")) return;
    // the swell rolls in, slower and closer together on the way to the beach
    g.lineWidth = 1;
    const roll = this.calm.matches ? 0 : (now / 9) % 1;
    for (let n = 0; n < 6; n++) {
      const far = n + 1 - roll, strong = Math.min(1, far, 6 - far);
      g.strokeStyle = fade(water, 0.28 * strong);
      g.stroke(this.line(half, 30 * 2.1 ** far));
    }
  }
  /** The view from a boat: water all around, up to the shore on the left. */
  drawShore(g, half) {
    const { water } = this.colors, shore = this.upright(half, -SHORE, 0, FARTHEST);
    g.strokeStyle = fade(water, 0.75);
    g.lineWidth = 1.5;
    g.stroke(shore);
    shore.lineTo(2 * half, 0);
    shore.lineTo(2 * half, 2 * half);
    g.fillStyle = fade(water, 0.13);
    g.fill(shore);
  }
  /** The line `metres` to the right (under 0: left), `wide` metres to both sides of `y`, from bottom to top. */
  upright(half, metres, y, wide) {
    const path = new Path2D();
    for (let n = -40; n <= 40; n++) {
      const [right, up] = onMap({ x: metres, y: y + wide * Math.sign(n) * (Math.abs(n) / 40) ** 3 });
      path.lineTo(half + right * half, half - up * half);
    }
    return path;
  }
  /** A wave breaks and its foam runs up the beach. */
  drawCrest(g, half, { x, y, seconds, loud }, age) {
    const t = Math.min(1, age / seconds), strong = 0.35 + 0.65 * Math.min(1, loud);
    g.strokeStyle = fade(this.colors.water, strong * (1 - t));
    g.lineWidth = 2 + 4 * strong * (1 - t);
    g.stroke(this.where === 2 ? this.upright(half, x + 9 * (1 - Math.sqrt(t)), y, 16) : this.line(half, 30 - 9 * Math.sqrt(t), x, 16));
  }

  /** What one sits under, larger than on the scale of the map. */
  drawRoof(g, half, layer) {
    const { rain } = this.colors, wide = { tent: 0.1, roof: 0.14, metal: 0.17 }[layer] * half, tall = 0.8 * wide;
    const path = new Path2D(), bar = (x1, y1, x2, y2) => { path.moveTo(half + x1 * wide, half + y1 * tall); path.lineTo(half + x2 * wide, half + y2 * tall); };
    path.rect(half - wide, half - tall, 2 * wide, 2 * tall);
    if (layer === "tent") for (const side of [-1, 1]) { bar(0, side, 0, 1.35 * side); for (const end of [-1, 1]) bar(end, side, 1.3 * end, 1.3 * side); }
    if (layer === "roof") for (const row of [-0.5, 0, 0.5]) bar(-1, row, 1, row);
    if (layer === "metal") for (let n = -4; n <= 4; n++) bar(n / 5, -1, n / 5, 1);
    g.fillStyle = fade(rain, 0.1);
    g.strokeStyle = fade(rain, 0.55);
    g.lineWidth = 1.25;
    g.fill(path);
    g.stroke(path);
  }
  /** Drops around the listener, as far away as they are heard. */
  drawDrops(g, half, { layer, x, y }, now) {
    const { rain } = this.colors, far = Math.hypot(x, y), size = { distant: 2, drops: 4, plinks: 5, heavy: 7 }[layer], count = 14, seed = far + size;
    g.lineWidth = 1.25;
    for (let k = 0; k < count; k++) {
      const turn = this.calm.matches ? 0.5 : now / 1.1 + k / count, n = Math.floor(turn) + 97 * k, age = turn % 1, angle = 2 * Math.PI * dice(n + seed), out = far * (0.5 + 1.2 * dice(n + seed + 0.5));
      const [right, up] = onMap({ x: out * Math.sin(angle), y: out * Math.cos(angle) });
      g.strokeStyle = fade(rain, 0.8 * (1 - age));
      g.beginPath();
      g.arc(half + right * half, half - up * half, 1 + size * age, 0, 2 * Math.PI);
      g.stroke();
    }
  }
  /** You, looking up the page. */
  drawHead(g, half) {
    const { text, field, main } = this.colors;
    g.fillStyle = text;
    g.strokeStyle = field;
    g.lineWidth = 3;
    const head = new Path2D();
    head.ellipse(half, half, 6, 7.5, 0, 0, 2 * Math.PI);
    head.moveTo(half - 2.5, half - 6);
    head.lineTo(half, half - 10.5);
    head.lineTo(half + 2.5, half - 6);
    for (const side of [-1, 1]) { head.moveTo(half + 6.5 * side + 2, half); head.arc(half + 6.5 * side, half, 2, 0, 2 * Math.PI); }
    g.stroke(head);
    g.fill(head);
    if (!this.headphones) return;
    g.strokeStyle = main;
    g.beginPath();
    for (const side of [-1, 1]) { g.moveTo(half + 10 * side, half - 3); g.lineTo(half + 10 * side, half + 3); }
    g.moveTo(half + 10, half - 3);
    g.arc(half, half - 1, 10, -0.2, Math.PI + 0.2, true);
    g.stroke();
  }

  // ---- lightning ----
  /** Everything about a flash that stays the same: its channel on the map and when the thunder is where. */
  prepare(strike) {
    const path = new Path2D(), pieces = [], points = [];
    for (const { metres } of strike.lines) {
      let before;
      for (const [x, y, z] of metres) {
        const [right, up] = onMap({ x, y }), piece = [right, -up, Math.hypot(x, y, z) / SOUND_SPEED];
        before ? path.lineTo(right, -up) : path.moveTo(right, -up);
        if (before) pieces.push([...before, ...piece]);
        points.push({ x, y, high: z * z, late: piece[2] });
        before = piece;
      }
    }
    // the first place it reaches you from, and a share of the others
    const nearest = points.reduce((a, b) => (b.late < a.late ? b : a)), some = [nearest, ...points.filter((_, n) => n % Math.ceil(points.length / 100) === 0)];
    const xs = Float64Array.from(some, ({ x }) => x), ys = Float64Array.from(some, ({ y }) => y), highs = Float64Array.from(some, ({ high }) => high);
    const rows = Math.ceil(GRID * RATIO) + 1, front = new Float32Array((GRID + 1) * rows);
    for (let j = 0, n = 0; j < rows; j++) for (let i = 0; i <= GRID; i++, n++) {
      const right = (2 * i) / GRID - 1, up = 1 - (2 * j) / GRID, out = Math.hypot(right, up), scale = out && ((1 + FARTHEST) ** out - 1) / out;
      const x = right * scale, y = up * scale;
      let least = Infinity;
      for (let k = 0; k < xs.length; k++) { const dx = x - xs[k], dy = y - ys[k], far = dx * dx + dy * dy + highs[k]; if (far < least) least = far; }
      front[n] = Math.sqrt(least) / SOUND_SPEED;
    }
    return { path, pieces, front, rows };
  }
  /** Where the thunder is `age` seconds after the flash, as lines [x1, y1, x2, y2] from the middle of the map. */
  front({ front, rows }, age) {
    const lines = [], wide = GRID + 1;
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < GRID; i++) {
      const n = j * wide + i, corners = [front[n], front[n + 1], front[n + wide + 1], front[n + wide]], cut = [];
      for (let k = 0; k < 4; k++) {
        const a = corners[k], b = corners[(k + 1) % 4];
        if (a < age === b < age) continue;
        const t = (age - a) / (b - a), [x, y] = [[t, 0], [1, t], [1 - t, 1], [0, 1 - t]][k];
        cut.push((2 * (i + x)) / GRID - 1, (2 * (j + y)) / GRID - 1);
      }
      for (let k = 0; k < cut.length; k += 4) lines.push(cut.slice(k, k + 4));
    }
    return lines;
  }
  drawStrike(g, half, strike, age) {
    const { storm, bolt } = this.colors, { delay, heard, light, end, start } = strike, ready = (strike.ready ??= this.prepare(strike)), leaving = Math.min(1, end - start - age);
    const stroke = (path, color, width) => { g.strokeStyle = color; g.lineWidth = width / half; g.stroke(path); };
    g.save();
    g.translate(half, half);
    g.scale(half, half);
    const shine = leaving * (light ? 0.55 + 0.45 * Math.exp(-age / 0.5) : 0.35);
    stroke(ready.path, fade(storm, 0.4 * shine), 5);
    stroke(ready.path, fade(bolt, shine), 1.25);
    if (heard) {
      if (age < delay + 1.2) {
        const front = new Path2D(), strong = Math.min(1, delay + 1.2 - age);
        for (const [x1, y1, x2, y2] of this.front(ready, age)) { front.moveTo(x1, y1); front.lineTo(x2, y2); }
        stroke(front, fade(storm, 0.25 * strong), 7);
        stroke(front, fade(storm, strong), 2);
      }
      // the pieces of the channel whose thunder arrives now: the near ones first, that is why it rolls
      const now = new Path2D();
      for (const [x1, y1, , x2, y2, late] of ready.pieces) if (late <= age && late > age - 0.5) { now.moveTo(x1, y1); now.lineTo(x2, y2); }
      stroke(now, bolt, 3);
    }
    g.restore();
    if (heard && age > delay && age < delay + 1) {
      g.strokeStyle = fade(storm, 1 - age + delay);
      g.lineWidth = 3;
      g.beginPath();
      g.arc(half, half, this.calm.matches ? 16 : 13 + 14 * (age - delay), 0, 2 * Math.PI);
      g.stroke();
    }
  }

  // ---- the sound picture ----
  /** Add what is heard now on the right. */
  listen() {
    const { analyser, powers, past } = this, column = Math.floor((this.now * COLUMNS) / SPAN);
    if (column === this.column || !analyser) return;
    const bins = analyser.frequencyBinCount, found = (this.found ??= new Float32Array(bins)), sums = (this.sums ??= new Float64Array(bins + 1));
    analyser.getFloatFrequencyData(found);
    for (let k = 0; k < bins; k++) sums[k + 1] = sums[k] + (found[k] > -150 ? 10 ** (found[k] / 10) * 9.8 : 0); // as in View.listen
    const until = (row) => { const at = Math.min(bins - 1, (DEEP * (HIGH / DEEP) ** (row / ROWS) * 2 * bins) / analyser.context.sampleRate + 0.5), k = Math.floor(at); return sums[k] + (sums[k + 1] - sums[k]) * (at - k); };
    const image = (this.image ??= past.createImageData(1, ROWS)), layers = Object.values(this.layers), toward = this.colors.night ? 1 : 0;
    for (let row = 0; row < ROWS; row++) {
      const p = Math.min(POINTS - 1, Math.round((row / ROWS) * (POINTS - 1))), h = Math.min(1, height((ROWS / POINTS) * (until(row + 1) - until(row)))), n = 4 * (ROWS - 1 - row);
      let sum = 1e-12, r = 0, g = 0, b = 0;
      if (powers) for (const { index, group } of layers) { const power = powers[index * POINTS + p], [x, y, z] = this.colors.light[group]; sum += power; r += power * x; g += power * y; b += power * z; }
      const peak = 0.45 * h ** 4; // the loudest spots get lighter by night and darker by day
      [r, g, b].forEach((v, k) => { image.data[n + k] = 255 * ((v / sum) * (1 - peak) + toward * peak); });
      image.data[n + 3] = 255 * h ** 1.25;
    }
    const missed = Math.min(COLUMNS, column - this.column), away = missed > COLUMNS / SPAN; // more than a second out of view stays empty
    for (let k = missed - 1; k >= 0; k--) {
      if (away && k) past.clearRect((column - k) % COLUMNS, 0, 1, ROWS);
      else past.putImageData(image, (column - k) % COLUMNS, 0);
    }
    if (away) this.since = this.now;
    this.column = column;
  }
  drawSpectrum() {
    const { g, w, h, scale } = sheet(this.spectrum), { now, colors: c, layers, column } = this, left = 76, wide = w - left, tall = h - 26;
    const x = (time) => w - ((now - time) / SPAN) * wide, y = (share) => tall * (1 - share), pixel = (v) => Math.round(v * scale) / scale;
    g.save();
    g.beginPath();
    g.rect(left, 0, wide, tall);
    g.clip();
    // the oldest column follows the newest one
    const turn = (column + 1) % COLUMNS, time = ((column + 1) * SPAN) / COLUMNS, from = pixel(x(time - SPAN)), seam = pixel(x(time - (turn * SPAN) / COLUMNS)), to = pixel(x(time));
    if (turn < COLUMNS) g.drawImage(this.past.canvas, turn, 0, COLUMNS - turn, ROWS, from, 0, seam - from, tall);
    if (turn) g.drawImage(this.past.canvas, 0, 0, turn, ROWS, seam, 0, to - seam, tall);
    g.restore();
    g.lineWidth = 1;
    g.fillStyle = c.quiet;
    for (const [pitch, name] of PITCHES) {
      const at = pixel(y(Math.log(pitch / DEEP) / Math.log(HIGH / DEEP)));
      g.strokeStyle = fade(c.quiet, 0.25);
      g.beginPath();
      g.moveTo(left, at);
      g.lineTo(w, at);
      g.stroke();
      g.fillText(name, 10, at);
    }
    g.fillText(`${SPAN} s ago`, left, h - 11);
    g.fillText("now", w - g.measureText("now").width - 8, h - 11);
    // the names of the calls, each on a line as long as the call
    const taken = [];
    for (const { layer, start, seconds, titled } of this.calls) {
      if (!titled || start > now || start < this.since || x(start + seconds) < left) continue;
      const { name, group, top } = layers[layer], text = layer === "thunder" ? "Thunder" : name, size = g.measureText(text).width, begin = Math.max(left + 4, Math.min(x(start), w - size - 4));
      const at = Math.min(Math.max(y(top) - 14, 12), tall - 14);
      let line = at;
      for (const other of taken) if (Math.abs(other.line - line) < 21 && x(start) - size < other.x + other.size && x(start) + size > other.x - other.size) line = other.line > 32 ? other.line - 21 : other.line + 21;
      taken.push({ line, x: x(start), size });
      g.strokeStyle = c[group];
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(Math.max(left, x(start)), line + 10);
      g.lineTo(Math.min(w, x(start + seconds)), line + 10);
      g.stroke();
      g.lineWidth = 4;
      g.strokeStyle = c.field;
      g.strokeText(text, begin, line);
      g.fillStyle = c.text;
      g.fillText(text, begin, line);
    }
  }
}

/** A tree seen from above. */
function drawTree(g, x, y, r, color) {
  g.beginPath();
  for (let n = 0; n <= 28; n++) { const a = (n / 28) * 2 * Math.PI, out = r * (1 + 0.14 * Math.cos(7 * a)); g.lineTo(x + out * Math.cos(a), y + out * Math.sin(a)); }
  g.fillStyle = fade(color, 0.25);
  g.strokeStyle = fade(color, 0.8);
  g.lineWidth = 1.25;
  g.fill();
  g.stroke();
}
