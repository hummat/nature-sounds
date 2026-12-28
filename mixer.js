// Chooses the settings of the engine: random mixes, on demand or on their own, with or without weather rules.
const near = (lo, hi) => lo + ((hi - lo) * (Math.random() + Math.random())) / 2; // mostly near the middle
const chance = (p) => Math.random() < p;
/** Pick a key of `weights`, in proportion to its weight. */
function pick(weights) {
  let at = Math.random() * Object.values(weights).reduce((sum, w) => sum + w, 0);
  return Object.keys(weights).find((key) => (at -= weights[key]) < 0) ?? Object.keys(weights)[0];
}
const blend = (a, b, t) => Object.fromEntries(Object.keys(b).map((key) => [key, a[key] + (b[key] - a[key]) * t]));
/** 0 below `lo`, 1 above `hi`. */
const above = (x, lo, hi) => smoothstep(clamp((x - lo) / (hi - lo), 0, 1));

/** Any sounds together: one leads, others may join more quietly. Only harsh and extreme settings are avoided. */
function anyMix(free) {
  const mix = Object.fromEntries(Object.values(LAYERS).flat().map((layer) => [layer, 0]));
  const favour = { original: 2, open: 1, mountain: 0.8, forest: 1, drops: 3, distant: 1, plinks: 0.3, heavy: 0.3, leaves: 2, tent: 2, roof: 2, metal: 1 };
  const groups = {};
  for (const [group, weight] of [["wind", 4], ["waves", 3], ["rain", 3]]) if (LAYERS[group].some((layer) => free.has(layer))) groups[group] = weight;
  const add = (level) => {
    const group = pick(groups), layers = Object.fromEntries(LAYERS[group].filter((layer) => free.has(layer)).map((layer) => [layer, favour[layer] ?? 1]));
    delete groups[group];
    for (let share = 1; Object.keys(layers).length && (share === 1 || chance(0.45)); share = near(0.15, 0.7)) {
      const layer = pick(layers);
      mix[layer] = level * share;
      delete layers[layer];
    }
  };
  const only = !Object.keys(groups).length && LAYERS.animals.filter((animal) => free.has(animal));
  if (Object.keys(groups).length) add(near(0.55, 0.9));
  if (Object.keys(groups).length && chance(0.55)) add(near(0.15, 0.5));
  if (Object.keys(groups).length && chance(0.15)) add(near(0.1, 0.3));
  for (const animal of LAYERS.animals) if (chance(0.13)) mix[animal] = near(0.15, 0.5);
  if (only.length) mix[only[Math.floor(Math.random() * only.length)]] = near(0.3, 0.6);
  return { ...mix, strength: near(0.1, 0.45), swing: near(1, 1.9), pace: near(-0.8, 0.8), spacing: near(5, 11), hoot: near(-9, 0), brightness: near(-0.65, 0.1), width: near(0.8, 1) };
}

/** Weather at some place and time, following on from `last` or unrelated to it. Everything runs from 0 to 1, except `hour`. */
function weather(last) {
  const place = last && chance(0.65) ? PLACES.find((name) => last[name] === 1) : pick({ coast: 3, forest: 3, mountain: 2, pond: 2.5 });
  const wind = last ? 0.4 * last.wind + 0.6 * near(0, 1) : near(0, 1);
  const raining = chance(!last ? 0.35 : last.rain ? 0.55 : 0.25);
  const rain = raining ? clamp(near(0.05, 0.75) + 0.4 * (wind - 0.4), 0.08, 1) : 0; // storms bring the heavy rain
  // out in the open, or listening from below something
  const shelter = last && last[place] === 1 ? SHELTERS.find((name) => last[name] === 1) : pick({ open: 3, tent: 2, roof: 2, metal: 1 });
  const visits = (p) => (chance(p) ? 1 : 0);
  return {
    ...Object.fromEntries(PLACES.map((name) => [name, name === place ? 1 : 0])),
    ...Object.fromEntries(SHELTERS.map((name) => [name, name === shelter ? 1 : 0])),
    wind, rain,
    hour: last ? last.hour + uniform(2, 4) : chance(0.7) ? uniform(18, 30) : uniform(6, 18), // most animals call between dusk and dawn
    sea: last ? 0.5 * (last.wind + wind) : clamp(wind + near(-0.2, 0.2), 0, 1), // waves build up and calm down later than the wind
    wet: Math.max(rain, last ? 0.8 * last.rain : chance(0.3) ? near(0.3, 0.8) : 0), // it stays wet for a while after rain
    warm: last ? 0.7 * last.warm + 0.3 * Math.random() : near(0.1, 1),
    blackbirds: visits(0.85), woodpecker: visits(0.6), crickets: visits(0.85), frogs: visits(0.8), owl: visits(0.55), wolves: visits(0.35),
    hoot: near(-9, 0), swing: near(1.1, 1.8), tone: near(-0.15, 0.1), width: near(0.85, 1),
  };
}
const PLACES = ["coast", "forest", "mountain", "pond"], SHELTERS = ["open", "tent", "roof", "metal"];

/** What one would hear in weather `w`; `lively` is how often each animal calls compared to normal. */
function scene(w) {
  const { coast, forest, mountain, pond, open, wind, sea, rain, wet, warm } = w, hour = ((w.hour % 24) + 24) % 24;
  const around = (time, width) => Math.exp(-(((((hour - time + 36) % 24) - 12) / width) ** 2));
  const dawn = around(5.5, 1.8), dusk = around(20, 1.8), day = above(hour, 5, 7) * (1 - above(hour, 19, 21)), night = 1 - day;
  const calm = 1 - above(wind, 0.35, 0.8), dry = (limit) => 1 - above(rain, 0.4 * limit, limit);
  const blow = 0.3 + 0.55 * wind, surf = coast * (0.35 + 0.5 * sea), pours = Math.sqrt(rain);
  return {
    original: blow * (pond + 0.35 * coast), open: blow * (0.3 * mountain + 0.35 * coast + 0.3 * pond),
    mountain: 0.9 * blow * mountain, forest: blow * forest,
    // light wind leaves a soft swell, strong wind makes the waves break
    swell: surf * (1 - 0.6 * sea), breakers: surf * (0.15 + 0.85 * sea), spacing: 5.5 + 5 * sea,
    distant: 0.6 * rain, drops: 0.75 * pours * (0.15 + 0.85 * open) * (1 - 0.6 * forest), heavy: 0.6 * above(rain, 0.45, 1) * open,
    tent: 0.75 * pours * w.tent, roof: 0.75 * pours * w.roof, metal: 0.6 * pours * w.metal,
    leaves: (0.75 * pours + 0.2 * above(wet, 0.1, 0.6) * (1 - pours)) * (forest + 0.3 * pond) * (0.4 + 0.6 * open),
    plinks: 0.35 * pours * (1 - rain) + 0.25 * above(wet, 0.1, 0.6) * (1 - pours) * (forest + pond), // trees keep dripping
    blackbirds: 0.5 * w.blackbirds * Math.max(dawn, dusk, 0.5 * day) * calm * dry(0.5) * (forest + pond + 0.4 * mountain),
    woodpecker: 0.45 * w.woodpecker * Math.max(0.8 * day, around(8, 2.5)) * calm * dry(0.3) * (forest + 0.5 * mountain + 0.4 * pond),
    crickets: 0.32 * w.crickets * night * above(warm, 0.3, 0.6) * calm * (1 - above(wet, 0.05, 0.4)) * (pond + 0.5 * forest + 0.4 * coast),
    frogs: 0.5 * w.frogs * night * above(warm, 0.15, 0.45) * calm * dry(0.9) * (0.75 + 0.25 * wet) * pond,
    owl: 0.45 * w.owl * night * calm * dry(0.25) * (forest + 0.3 * pond),
    wolves: 0.45 * w.wolves * night * calm * dry(0.4) * (mountain + 0.6 * forest),
    hoot: w.hoot, strength: 0.08 + 0.42 * wind, swing: w.swing, pace: -0.5 + 0.9 * wind, brightness: -0.45 + 0.35 * wind + w.tone, width: w.width,
    // birds sing most in light rain and right after it; crickets chirp faster when it is warm
    lively: { blackbirds: 0.7 + 0.8 * above(wet, 0.05, 0.4), crickets: 0.7 + 0.6 * warm, frogs: 0.7 + 0.5 * wet },
  };
}

/** Runs an engine and moves its `free` settings; the others stay where the user put them. */
class Mixer {
  constructor(engine) {
    Object.assign(this, { engine, values: {}, free: new Set(), auto: "off", style: "realistic", every: 300, clock: 0, hops: 0, ease: 1, fade: 1 });
  }

  /** Take over what the page sends: values, free, auto ("off", "mixes" or "drift"), style ("realistic" or "any"), every (seconds). */
  update({ free, shuffle, fade = 2, path, ...data }) {
    const { auto, style } = this, added = free?.some((name) => !this.free.has(name));
    Object.assign(this, data);
    if (free) this.free = new Set(free);
    if (path) Object.assign(this, path);
    const drifts = this.auto === "drift", slow = Math.min(20, this.every / 3);
    if (shuffle || (drifts && (!this.from || auto !== "drift" || style !== this.style) && !path)) {
      this.draw();
      this.glide(shuffle ? fade : slow);
    } else if (path) this.glide(fade);
    else if (added && drifts) this.glide(5);
    else if (this.auto !== auto) {
      this.clock = 0;
      this.ease = 1; // stay with what is playing now
    }
    this.apply();
  }
  /** Choose a new mix, and where to go from there. */
  draw() {
    this.scenic = this.style === "realistic";
    this.from = this.point();
    this.to = this.point(this.from);
    this.clock = 0;
  }
  /** Weather if realistic, otherwise a mix. Settings the user holds are part of the weather. */
  point(last) {
    if (!this.scenic) return anyMix(this.free);
    const w = weather(last), { values, free } = this;
    const held = (name) => (free.has(name) ? 0 : values[name] ?? 0), heard = (group) => LAYERS[group].some((layer) => free.has(layer) || held(layer) > 0);
    if (!free.has("strength")) w.wind = clamp((held("strength") - 0.08) / 0.42, 0, 1);
    w.rain = Math.max(w.rain, ...LAYERS.rain.map(held));
    if (!heard("wind")) { // something has to be audible
      if (heard("waves")) for (const name of PLACES) w[name] = name === "coast" ? 1 : 0;
      else w.rain = Math.max(w.rain, 0.3);
    }
    w.wet = Math.max(w.wet, w.rain);
    if (!["wind", "waves", "rain"].some(heard)) { // animals alone: a place and time where they call
      const forest = chance(0.6);
      Object.assign(w, { coast: 0, mountain: 0, forest: forest ? 1 : 0, pond: forest ? 0 : 1, wind: 0.2, rain: 0, wet: 0.05, warm: 0.8 });
      if (!last) w.hour = uniform(20, 30);
      for (const animal of LAYERS.animals) w[animal] = 1;
    }
    return w;
  }
  /** Leave the current settings gently, within `seconds`. */
  glide(seconds) {
    this.start = { ...this.values };
    this.fade = seconds;
    this.ease = 0;
  }
  /** Everything another mixer needs to continue the drift from here. */
  get path() {
    const { from, to, clock, scenic } = this;
    return this.auto === "drift" ? { from, to, clock, scenic } : undefined;
  }

  move(seconds) {
    const drifts = this.auto === "drift";
    if (this.auto !== "off" && (this.clock += seconds / this.every) >= 1) {
      if (drifts) {
        this.from = this.to;
        this.to = this.point(this.from);
        this.clock = 0;
      } else {
        this.draw();
        this.glide(Math.min(20, this.every / 3));
      }
    }
    if (!drifts && this.ease >= 1) return false;
    this.ease = Math.min(1, this.ease + seconds / this.fade);
    const now = drifts ? blend(this.from, this.to, this.clock) : this.from;
    const { lively = {}, ...goal } = this.scenic ? scene(now) : now;
    this.lively = lively;
    const share = smoothstep(this.ease);
    for (const name of this.free) this.values[name] = this.start[name] + (goal[name] - this.start[name]) * share;
    this.apply();
    return true;
  }
  apply() {
    const { params } = this.engine;
    Object.assign(params, this.values, { pace: 2 ** this.values.pace });
    for (const animal of LAYERS.animals) params.lively[animal] = (this.free.has(animal) && this.lively?.[animal]) || 1;
  }

  /** The next block of sound; `moved` tells whether the settings changed. */
  next() {
    this.moved = this.hops++ % 16 === 0 && this.move(16 * this.engine.dt);
    return this.engine.next();
  }
}
