// Endless wind, waves, rain, thunder and animals, synthesised from random numbers.
//
// Every 512 samples the engine sums the left/right power of all active sources at about 100 frequencies. For every
// second sum it draws random numbers with that stereo covariance and transforms them to audio. `model` holds the
// spectra (dB, by intensity and band), band fluctuations and stereo coherence measured from recordings.
const N = 2048, HOP = 512, HALF = N / 2, BANDS = 32, LEVELS = 10, COMPS = 6, MODS = 12;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const uniform = (lo, hi) => lo + (hi - lo) * Math.random();
const logUniform = ([lo, hi]) => lo * (hi / lo) ** Math.random();
const smoothstep = (x) => x * x * (3 - 2 * x);

const GAUSS = Float32Array.from({ length: 65536 }, () =>
  Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random()));
let state = (Math.random() * 2 ** 32) | 1;
function gauss() {
  state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
  return GAUSS[state & 65535];
}

const SINE = Float32Array.from({ length: 4097 }, (_, i) => Math.sin((2 * Math.PI * i) / 4096));
/** Sine of an angle in turns (at least 0); much faster than Math.sin, above all on phones. */
function sine(turns) {
  const at = turns * 4096, i = Math.floor(at), low = SINE[i & 4095];
  return low + (SINE[(i & 4095) + 1] - low) * (at - i);
}

/** Random walk that is pulled back to 0, with unit spread and a memory of `seconds`. */
class Drift {
  constructor(seconds, dt) {
    this.keep = Math.exp(-dt / seconds);
    this.kick = Math.sqrt(1 - this.keep ** 2);
    this.value = gauss();
  }
  next() { return (this.value = this.value * this.keep + this.kick * gauss()); }
}

/** Like Drift but without jitter: a curve that changes smoothly over about `seconds`. */
class Smooth {
  constructor(seconds, dt) {
    this.drift = new Drift(0.35 * seconds, dt);
    this.follow = 1 - Math.exp(-dt / (0.35 * seconds));
    this.value = this.drift.value / Math.SQRT2;
  }
  next() {
    this.value += (this.drift.next() - this.value) * this.follow;
    return this.value * Math.SQRT2;
  }
}

/** Calm, ramp up, strong, ramp down, forever; every length and height is random. */
class Tide {
  constructor(calm, strong, ramp) {
    Object.assign(this, { calm, strong, ramp, from: uniform(0.1, 0.8), rising: Math.random() < 0.5, age: 0 });
    this.plan();
    this.age = Math.random() * (this.hold + this.move);
  }
  plan() {
    this.hold = logUniform(this.rising ? this.calm : this.strong);
    this.move = logUniform(this.ramp);
    this.to = this.rising ? uniform(0.6, 1) : uniform(0, 0.3);
  }
  next(dt) {
    this.age += dt;
    if (this.age >= this.hold + this.move) {
      this.from = this.to;
      this.rising = !this.rising;
      this.age = 0;
      this.plan();
    }
    return this.from + (this.to - this.from) * smoothstep(clamp((this.age - this.hold) / this.move, 0, 1));
  }
}

/** Band fluctuations with the measured strength per speed, in dB. */
class Flutter {
  constructor(mods, dt) {
    this.parts = [];
    for (let m = 0; m < MODS; m++) {
      const lo = 0.1 * 120 ** (m / MODS), hi = 0.1 * 120 ** ((m + 1) / MODS);
      const keep = Math.exp(-Math.PI * (hi - lo) * dt), turn = Math.PI * (lo + hi) * dt;
      const kick = Math.sqrt(1 - keep * keep);
      for (let c = 0; c < COMPS; c++) {
        this.parts.push({ c, amp: Math.sqrt(mods[m][c]), cos: keep * Math.cos(turn), sin: keep * Math.sin(turn), kick, x: gauss(), y: gauss() });
      }
    }
    this.out = new Float64Array(BANDS);
    this.sum = new Float64Array(COMPS);
  }
  next(basis) {
    this.sum.fill(0);
    for (const p of this.parts) {
      const x = p.x * p.cos - p.y * p.sin + p.kick * gauss();
      p.y = p.x * p.sin + p.y * p.cos + p.kick * gauss();
      p.x = x;
      this.sum[p.c] += p.amp * x;
    }
    for (let b = 0; b < BANDS; b++) {
      let v = 0;
      for (let c = 0; c < COMPS; c++) v += basis[b][c] * this.sum[c];
      this.out[b] = v;
    }
    return this.out;
  }
}

const unit = (grain) => {
  let energy = 0;
  for (let i = 0; i < grain.length; i++) energy += grain[i] * grain[i];
  const scale = 1 / Math.sqrt(energy);
  for (let i = 0; i < grain.length; i++) grain[i] *= scale;
  return grain;
};

/** Different versions of a short sound. They're made one by one while they are needed, so that playing can start at once. */
class Bank {
  constructor(make, count = 150) { Object.assign(this, { make, count, grains: [], shape: undefined, shaped: 0 }); }
  /** Add one version: often while there are only a few, then over several seconds. Tells whether it did. */
  grow() {
    const { length } = this.grains, due = length < 6 || (length < this.count && Math.random() < 0.2);
    if (due) this.grains.push(this.make());
    return due;
  }
  pick() { return this.grains[Math.floor(Math.random() * this.grains.length)]; }
}

/** Makes soft-edged drops: noise between `low` and `high` Hz that fades within `length` seconds, plus a faint `echo`. */
function taps(rate, low, high, length, attack = 0.0008, echo = 0) {
  const pole = (f) => 1 - Math.exp((-2 * Math.PI * f) / rate), up = pole(high), down = pole(low);
  return () => {
    const fade = uniform(...length), out = new Float32Array(Math.min(N + HOP, Math.ceil((echo ? 0.09 : 7 * fade) * rate)));
    const rise = Math.exp(-1 / rate / attack), fall = Math.exp(-1 / rate / fade), linger = Math.exp(-1 / rate / 0.02);
    let a = 0, b = 0, c = 0, late = 1, loud = 1, rest = echo;
    for (let i = 0; i < out.length; i++) {
      a += up * (gauss() - a);
      b += up * (a - b);
      c += down * (b - c);
      out[i] = (b - c) * (1 - late) * (loud + rest);
      late *= rise;
      loud *= fall;
      rest *= linger;
    }
    return unit(out);
  };
}

/** Makes drops on something that sounds itself: a dull tap plus `body` times a short ring of a few of the pitches `modes`. */
function hits(rate, tap, modes, ring, body) {
  const single = taps(rate, ...tap);
  return () => {
    const dull = single(), fade = uniform(...ring), out = new Float32Array(Math.min(N + HOP, Math.ceil(6 * fade * rate)));
    for (let n = 0; n < 3; n++) {
      const step = (2 * Math.PI * modes[Math.floor(Math.random() * modes.length)] * uniform(0.98, 1.02)) / rate, rise = Math.exp(-1 / rate / 0.0012), fall = Math.exp(-1 / rate / (fade * uniform(0.6, 1)));
      let late = 1, loud = uniform(0.3, 1);
      for (let i = 0; i < out.length; i++) {
        out[i] += loud * Math.sin(step * i) * (1 - late) * (1 - i / out.length);
        late *= rise;
        loud *= fall;
      }
    }
    const ringing = unit(out), long = ringing.length > dull.length ? ringing : dull;
    const sum = new Float32Array(long.length);
    for (let i = 0; i < dull.length; i++) sum[i] = dull[i];
    for (let i = 0; i < ringing.length; i++) sum[i] += body * ringing[i];
    return unit(sum);
  };
}

/** Makes drops on leaves: a soft tap, often followed by smaller ones from the leaves below. */
function patter(rate, high) {
  const single = taps(rate, 380, high, [0.002, 0.0045], 0.0016, 0.1);
  return () => {
    const out = new Float32Array(N + HOP);
    out.set(single());
    for (let n = Math.floor(3 * Math.random()); n > 0; n--) {
      const at = Math.floor(uniform(0.012, 0.045) * rate), loud = uniform(0.15, 0.5), next = single();
      for (let i = 0; i < next.length && at + i < out.length; i++) out[at + i] += loud * next[i];
    }
    return unit(out);
  };
}

/** Makes drops falling into water: short rings of fixed pitch; low ones are longer and louder. */
function bubbles(rate, low, high) {
  return () => {
    const pitch = logUniform([low, high]), fade = 0.005 * (800 / pitch) ** 0.6 * uniform(0.6, 1.5);
    const out = new Float32Array(Math.min(N, Math.ceil(6 * fade * rate)));
    for (let i = 0; i < out.length; i++) {
      const t = i / rate;
      out[i] = Math.sin(2 * Math.PI * pitch * t) * (1 - Math.exp(-t / 0.001)) * Math.exp(-t / fade);
    }
    const weight = (800 / pitch) ** 0.4;
    return unit(out).map((v) => v * weight);
  };
}

/** Random crooked line from `a` to `b` (points in km), made by shifting the middle of ever shorter pieces. */
function crooked(a, b, rough = 0.16) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  if (length < 0.04) return [a];
  const middle = a.map((v, i) => (v + b[i]) / 2 + rough * length * 0.6 * gauss());
  return [...crooked(a, middle, rough), ...crooked(middle, b, rough)];
}

/** Shock waves of lightning (a jump up, a slide down, a jump back), from short and sharp to long and dull. */
function shocks(rate) {
  return Array.from({ length: 24 }, (_, n) => {
    const long = 0.0036 * 2 ** (n / 7), soft = 0.00012 * 2 ** (n / 4), edge = (t) => 1 / (1 + Math.exp((-1.7 * t) / soft));
    const wave = Float32Array.from({ length: Math.ceil((long + 6 * soft) * rate) }, (_, i) => {
      const t = i / rate - 3 * soft;
      return (1 - 2 * clamp(t / long, 0, 1)) * edge(t) * edge(long - t);
    });
    const mean = wave.reduce((a, b) => a + b, 0) / wave.length;
    return unit(wave.map((v) => v - mean));
  });
}

/**
 * One flash and its thunder. Every piece of the channel sends out its own shock wave, which arrives as late as its distance
 * demands: many at once are a clap, one after another they roll. Trees, ground and air scatter each of them into many small
 * ones; without that it sounds like wind hitting a microphone. Hills and clouds throw them back, ever duller. Lengths in km.
 */
class Strike {
  /** `waves`: the `shocks` at `rate`, which is also the sample rate of the finished `sound`. */
  constructor({ waves, rate, distance, power, pan, brightness }) {
    const inCloud = Math.random() < 0.25 + 0.02 * distance; // never reaches the ground: a glow and a soft roll
    const top = [uniform(-1, 1) * (0.3 + 0.6 * power), distance + uniform(-0.4, 0.4), uniform(2.2, 3.6)];
    const lines = []; // [points, loudness]
    if (!inCloud) {
      const trunk = crooked(top, [0, distance, 0]);
      lines.push([trunk, 1]);
      for (let n = Math.round(uniform(1, 3) + 5 * power); n > 0; n--) {
        const from = trunk[Math.floor(uniform(0.1, 0.75) * trunk.length)], long = uniform(0.3, 1.3) * (0.5 + 0.7 * power), side = uniform(0.4, 1.1) * (Math.random() < 0.5 ? -1 : 1);
        lines.push([crooked(from, [from[0] + side * long, from[1] + uniform(-0.4, 0.4) * long, Math.max(0.15, from[2] - 0.75 * long)]), 0.35]);
      }
    }
    for (let n = inCloud ? 3 : 2; n > 0; n--) {
      const long = uniform(1, 3) * (0.5 + power), turn = uniform(0, 2 * Math.PI);
      lines.push([crooked(top, [top[0] + long * Math.cos(turn), Math.max(0.3, top[1] + long * Math.sin(turn)), top[2] + uniform(-0.3, 0.6)]), 0.45]);
    }
    const strokes = [[0, 1]]; // the same channel often lights up again
    while (strokes.length < 4 && Math.random() < 0.35 + 0.25 * power) strokes.push([strokes.at(-1)[0] + uniform(0.04, 0.13), uniform(0.3, 0.8)]);
    const delay = Math.min(...lines.flatMap(([points]) => points.map((point) => Math.hypot(...point)))) / 0.343; // seconds until it is heard
    this.flash = { distance, power, pan, inCloud, strokes, delay, lines: lines.map(([points, loud]) => ({ loud, points: points.map(([x, , z]) => [x, z]) })) };

    // the air swallows high tones on the way
    const dull = 1.5 * Math.log2(1 + distance) - 3 * brightness, hits = []; // [seconds after the first, loudness, pan, dullness]
    let energy = 0;
    for (const [points, loud] of lines) {
      for (let n = 1; n < points.length; n++) {
        const from = points[n - 1], step = points[n].map((v, i) => v - from[i]), long = Math.hypot(...step);
        for (let k = 0; k < 3; k++) {
          const point = from.map((v, i) => v + step[i] * Math.random()), far = Math.hypot(...point);
          const along = point.reduce((sum, v, i) => sum + v * step[i], 0) / (far * long); // loudest at right angles to the channel
          const level = (loud * (1.15 - along * along) * Math.exp(0.5 * gauss())) / far;
          energy += level * level;
          hits.push([Math.max(0, far / 0.343 - delay), level, pan + (0.7 * point[0]) / far, dull + 0.8 * (far - distance)]);
        }
      }
    }
    // far thunder is quieter, but by less than in reality, or one would never hear it next to the rain
    this.loud = (inCloud ? 0.8 : 1) * (0.4 + 0.6 * power) * (1 + distance / 1.5) ** -0.3;
    Object.assign(this, { rate, dull, wait: delay, at: 0, work: this.build(waves, rate, dull, hits, energy) });
  }
  /** Compute the `sound` in small steps, one per `work.next()`, so that slow phones can do it while the thunder is on its way. */
  *build(waves, rate, dull, hits, energy) {
    const count = Math.floor(26 * rate), sound = [new Float32Array(count), new Float32Array(count)];
    const add = (seconds, loud, side, dullness) => {
      const wave = waves[clamp(Math.round(dullness + uniform(-2.5, 2.5)), 0, waves.length - 1)], start = Math.floor(seconds * rate);
      const angle = ((clamp(side, -1, 1) + 1) * Math.PI) / 4, end = Math.min(wave.length, count - start);
      const l = loud * Math.cos(angle), r = loud * Math.sin(angle);
      for (let i = 0; i < end; i++) { sound[0][start + i] += l * wave[i]; sound[1][start + i] += r * wave[i]; }
    };
    // big strikes have thousands of pieces: beyond a certain density, fewer but louder ones sound the same
    const small = clamp(Math.round(6000 / hits.length), 3, 8), every = Math.max(1, Math.floor(hits.length / 700));
    for (const [n, [at, loud, side, dullness]] of hits.entries()) {
      if (n % 100 === 99) yield;
      const level = loud * 10 ** (-at / 8); // the first crack stays the loudest: what swells up again later sounds like a gust
      add(at, 0.5 * level, side, dullness);
      for (let n = 0; n < small; n++) {
        const late = -0.09 * Math.log(1 - Math.random());
        add(at + late, 0.33 * Math.sqrt(8 / small) * level, side + uniform(-0.4, 0.4), dullness + 1 + 6 * late);
      }
    }
    for (let late = 0.25; late < 21; late += uniform(0.4, 2.2)) { // one echo after another
      yield;
      const loud = 1.1 * Math.sqrt(every) * 10 ** ((-19 - 0.8 * late + 6 * clamp(gauss(), -2, 1.5)) / 20), side = uniform(-0.9, 0.9);
      for (let n = Math.floor(every * Math.random()); n < hits.length; n += every) {
        const [at, level] = hits[n];
        add(at + late + 0.4 * (1 + late) * Math.random() ** 2, level * loud, side + uniform(-0.3, 0.3), dull + 2 + 0.35 * late);
      }
    }
    for (let at = 0.1, n = 1; at < 23; at += uniform(0, 0.006), n++) { // and from everywhere
      add(at, Math.sqrt(energy) * 10 ** ((-46 - 0.8 * at) / 20), uniform(-1, 1), dull + 3 + 0.35 * at);
      if (n % 400 === 0) yield;
    }
    yield;
    this.even(sound, rate);
    this.sound = sound;
  }
  /** Bring the loudest moment to 1 and the long tail closer to it, slowly enough to leave every clap its punch. */
  even([left, right], rate) {
    const size = Math.round(0.1 * rate), power = [];
    for (let i = 0; i < left.length; i += size) {
      let sum = 0;
      for (let k = i; k < Math.min(left.length, i + size); k++) sum += left[k] ** 2 + right[k] ** 2;
      power.push(sum / (2 * size));
    }
    const around = (reach) => power.map((_, n) => { let sum = 0; for (let k = -reach; k <= reach; k++) sum += power[n + k] ?? 0; return sum / (2 * reach + 1); });
    const top = Math.sqrt(Math.max(...around(1))), slow = around(5), most = Math.max(...slow);
    const gain = slow.map((v, n) => (Math.max(v / most, 1e-4) ** -0.08 * Math.min(1, (slow.length - 1 - n) / 40)) / top); // the last 4 s fade out
    for (let i = 0; i < left.length; i++) {
      const n = Math.floor(i / size), g = gain[n] + ((gain[n + 1] ?? 0) - gain[n]) * (i / size - n);
      left[i] *= g; right[i] *= g;
    }
  }
  /** Seconds until the loud part is over. */
  get left() { return this.wait + Math.max(0, 10 - this.at / this.rate); }
}

/** The mixable layers of each sound; every layer has its own level from 0 to 1. */
const LAYERS = { wind: ["original", "open", "mountain", "forest"], waves: ["swell", "breakers"], rain: ["distant", "drops", "plinks", "heavy", "leaves", "tent", "roof", "metal"], storm: ["thunder"], animals: ["blackbirds", "cuckoo", "pigeon", "woodpecker", "loon", "owl", "raven", "gulls", "crickets", "frogs", "toads", "wolves", "cowbells", "bees", "whales"] };
/** Makes equal levels about equally loud to the ear, in dB. */
const BALANCE = {
  original: -6, open: -5, mountain: -9, forest: -6, swell: 0, breakers: 0, distant: -1, drops: 4, plinks: 6, heavy: 3, leaves: 3, tent: 3, roof: 4, metal: 4,
  thunder: 1, blackbirds: 5, cuckoo: 6, pigeon: 2, woodpecker: 10, loon: 3, owl: 5, crickets: -3, frogs: 2, wolves: 7,
  raven: 4, gulls: 8, toads: 4, cowbells: 1, bees: -2, whales: 2,
};
const AUDIBLE = 0.003, MASTER = 0.17;
/** Sound profiles hold the power of a layer at this many pitches, evenly spaced by ear between 35 and 12000 Hz. */
const POINTS = 48, pointPitch = (p) => 35 * (12000 / 35) ** (p / (POINTS - 1));

/** Air, friction or a rough throat: random loudness changes, too fast to follow, up to `width` Hz. */
class Breath {
  constructor(rate, width) {
    this.skip = width < 600 ? 4 : 1; // slow changes need fewer random numbers, with straight lines in between
    this.follow = 1 - Math.exp((-2 * Math.PI * width * this.skip) / rate);
    this.scale = Math.sqrt((4 - 2 * this.follow) / this.follow);
    this.first = this.low = 0;
    this.out = new Float32Array(HOP);
  }
  /** One value for each sample of the next block. */
  next() {
    const { skip, follow, scale, out } = this;
    let { first, low } = this;
    for (let i = 0; i < HOP;) {
      let value = low * scale;
      first += follow * (gauss() - first);
      low += follow * (first - low);
      const slope = (low * scale - value) / skip;
      for (const until = i + skip; i < until; i++) out[i] = value += slope;
    }
    this.first = first;
    this.low = low;
    return out;
  }
}

/** Sum of overtones, the first one at the angle `turns`, with the loudness `levels` (Clenshaw's method: only two sines for any number). */
function overtones(levels, turns) {
  const twice = 2 * sine(turns + 0.25);
  let a = 0, b = 0;
  for (let n = levels.length - 1; n >= 0; n--) {
    const next = levels[n] + twice * a - b;
    b = a;
    a = next;
  }
  return a * sine(turns);
}

/**
 * One gliding whistle. Times in seconds, `glide` and `arch` in semitones, `trill` as [depth in semitones, per second],
 * `throb` as [depth, per second] of uneven dips in loudness and pitch, `rough` as [amount, Hz] of breath,
 * `alive` how much pitch (semitones), loudness and overtones waver on their own.
 */
class Note {
  constructor(options) {
    Object.assign(this, { wait: 0, glide: 0, arch: 0, trill: [0, 1], throb: [0, 1], attack: 0.02, release: 0.04, overtone: 0.04, rough: [0.08, 120], alive: 0 }, options);
    this.phase = 0;
    this.beat = 0;
    this.low = 0;
    this.age = 0;
  }
  /** Add one block to `block`; returns false once the note is over. */
  play(block, rate) {
    let i = 0;
    if (this.wait > 0) {
      i = Math.min(block.length, Math.ceil(this.wait * rate));
      this.wait -= i / rate;
    }
    this.breath ??= new Breath(rate, this.rough[1]);
    if (this.alive) this.waver ??= [0.07, 0.05, 0.09].map((seconds) => new Smooth(seconds, 16 / rate));
    const breath = this.breath.next(), rough = this.rough[0], end = Math.ceil(this.length * rate);
    while (i < block.length) {
      if (this.age >= end) return false;
      const t = this.age / rate, u = t / this.length;
      this.beat += (2 * Math.PI * this.throb[1] * uniform(0.3, 1.7) * 16) / rate;
      const dip = this.throb[0] * (0.5 + 0.5 * Math.cos(this.beat)) * (1 - 0.7 * u);
      const bend = this.glide * u + this.arch * 4 * u * (1 - u) + this.trill[0] * Math.sin(2 * Math.PI * this.trill[1] * t) - 1.3 * dip;
      const [pitch, loud, tone] = this.waver?.map((w) => clamp(w.next(), -2, 2)) ?? [0, 0, 0];
      const step = (this.pitch * 2 ** ((bend + this.alive * pitch) / 12)) / rate, level = this.loud * (1 - dip) * (1 + 1.2 * this.alive * loud);
      const color = this.overtone * (1 + 3 * this.alive * tone), third = 0.35 * color;
      const size = Math.min(16, block.length - i, end - this.age), until = i + size, slope = (this.edge(t + size / rate) - this.edge(t)) / size;
      let edge = this.edge(t), { phase } = this;
      if (this.scrape && t < 0.01) { // friction as the wings catch
        for (let k = 0; k < size; k++) {
          const late = t + k / rate;
          this.low += 0.45 * (gauss() - this.low);
          block[i + k] += this.loud * this.scrape * this.low * Math.min(1, late / 0.0006) * Math.exp(-late / 0.0018);
        }
      }
      for (; i < until; i++) {
        phase += step;
        const s = sine(phase);
        // more air than voice at both ends; the overtones follow from the first sine and cosine
        block[i] += level * edge * (1 + rough * (2 - edge) * breath[i]) * s * (1 + 2 * color * sine(phase + 0.25) + third * (3 - 4 * s * s));
        edge += slope;
      }
      this.phase = phase;
      this.age += size;
    }
    return true;
  }
  /** Soft start and end, from 0 to 1. */
  edge(t) { return smoothstep(Math.min(1, t / this.attack)) * smoothstep(clamp((this.length - t) / this.release, 0, 1)); }
}

/**
 * A call that follows measured curves: `call` holds its length, pitch (Hz) and loudness (dB) at evenly spaced moments and
 * the loudness of its overtones. Every time it is stretched, shifted and bent a little differently.
 * `shift` as factor, `bright` in dB per overtone, `growl` as [depth, per second] of uneven dips, `rough` as in Note, `path` as pan from and to,
 * `air` as [loudness, width in Hz, pitch in Hz] of the breath one hears besides the voice.
 */
class Call {
  constructor({ call, wait = 0, loud, shift = 1, stretch = uniform(0.88, 1.15), bright = 0, growl = [0, 1], rough = [0.1, 120], air = [0.1, 900, 0], path }) {
    const last = call.pitch.length - 1, bend = uniform(-0.03, 0.03), arch = uniform(-0.02, 0.02);
    this.pitch = call.pitch.map((f, n) => Math.log2(f * shift) + bend * (n / last - 0.5) + arch * Math.sin((Math.PI * n) / last));
    this.level = call.level.map((db) => db + uniform(-1.5, 1.5));
    this.partials = call.overtones.map((db, n) => 10 ** ((db + bright * n) / 20));
    Object.assign(this, { wait, loud: loud * 10 ** ((call.loud ?? 0) / 20), length: call.seconds * stretch, growl, rough, air, path, last, age: 0, phase: 0, turn: 0.25, beat: Math.random(), u: 0, now: 0 });
  }
  play(block, rate) {
    this.breath ??= new Breath(rate, this.rough[1]);
    this.wind ??= new Breath(rate, this.air[1]);
    this.waver ??= this.partials.map(() => new Smooth(0.09, block.length / rate));
    let first = 0;
    if (this.wait > 0) {
      first = Math.min(block.length, Math.ceil(this.wait * rate));
      this.wait -= first / rate;
    }
    const { pitch, level, last, partials, growl } = this, whirl = this.air[2] / rate, waves = this.waver.map((w, n) => partials[n] * 10 ** ((n ? 3 : 1) * clamp(w.next(), -2, 1.5) / 20));
    const breath = this.breath.next(), wind = this.wind.next(), rough = this.rough[0], air = this.air[0];
    for (let i = first; i < block.length;) {
      const t = this.age / rate, u = (this.u = t / this.length);
      if (u >= 1) return false;
      const at = u * last, k = Math.min(last - 1, Math.floor(at)), x = at - k, a = pitch[Math.max(0, k - 1)], b = pitch[k], c = pitch[k + 1], d = pitch[Math.min(last, k + 2)];
      const step = 2 ** (b + 0.5 * x * (c - a + x * (2 * a - 5 * b + 4 * c - d + x * (3 * (b - c) + d - a)))) / rate;
      this.beat += (growl[1] * uniform(0.4, 1.6) * 16) / rate;
      const goal = this.loud * 10 ** ((level[k] + (level[k + 1] - level[k]) * x) / 20) * (1 - growl[0] * (0.5 + 0.5 * sine(this.beat))) * smoothstep(Math.min(1, 20 * u, 14 * (1 - u)));
      const until = Math.min(block.length, i + 16), slope = (goal - this.now) / 16;
      let { now, phase, turn } = this;
      this.age += until - i;
      for (; i < until; i++) {
        now += slope;
        block[i] += now * (overtones(waves, (phase += step)) * (1 + rough * breath[i]) + air * wind[i] * sine((turn += whirl)));
      }
      Object.assign(this, { now, phase, turn });
    }
    return true;
  }
}

const RINGING = new Float32Array(HOP); // room for all Knocks to work in
/**
 * Knocks that ring at the pitches `modes` ([Hz, loudness, seconds]); `strikes` holds the time and loudness of each.
 * `click` is the noise of the contact itself, `rough` as in Note, `loose` how much pitch and balance differ between strikes.
 */
class Knocks {
  constructor(options) {
    Object.assign(this, { attack: 0.001, loose: 0, click: 0, rough: [0, 500] }, options, { next: 0, since: Infinity, hit: 0, low: 0 });
    this.modes = this.modes.map(([pitch, loud, fade]) => ({ pitch, loud, fade, x: 0, y: 0, cos: 0, sin: 0 }));
  }
  play(block, rate) {
    const { modes, strikes } = this;
    this.breath ??= new Breath(rate, this.rough[1]);
    this.age ??= -Math.round(this.wait * rate); // in samples, like `since` and `longest`
    this.longest ??= 7 * rate * Math.max(...modes.map((m) => m.fade));
    const rise = Math.exp(-1 / rate / this.attack), snap = Math.exp(-1 / rate / 0.0012), rough = this.rough[0];
    let breath;
    for (let i = 0; i < block.length;) { // from one strike to the next
      if (this.next < strikes.length && this.age >= strikes[this.next].at * rate) {
        this.hit = this.loud * strikes[this.next++].loud;
        this.since = 0;
        this.late = this.contact = 1;
        for (const m of modes) { // each mode is a pointer that turns and shrinks
          const turn = (2 * Math.PI * m.pitch * (1 + uniform(-this.loose, this.loose))) / rate, fall = Math.exp(-1 / rate / m.fade);
          m.cos = fall * Math.cos(turn);
          m.sin = fall * Math.sin(turn);
          m.x = 0;
          m.y = m.loud * uniform(1 - 5 * this.loose, 1 + 5 * this.loose);
        }
      }
      const more = this.next < strikes.length, until = more ? Math.min(block.length, i + Math.max(1, Math.ceil(strikes[this.next].at * rate - this.age))) : block.length, size = until - i;
      if (this.since <= this.longest) {
        RINGING.fill(0, i, until);
        for (const m of modes) {
          if (this.since > 7 * rate * m.fade) continue; // short ones are over long before the others
          const { cos, sin } = m;
          let { x, y } = m;
          for (let k = i; k < until; k++) {
            RINGING[k] += x;
            const before = x;
            x = before * cos + y * sin;
            y = y * cos - before * sin;
          }
          m.x = x;
          m.y = y;
        }
        if (rough) breath ??= this.breath.next();
        const { hit } = this;
        let { late } = this;
        for (let k = i; k < until; k++) {
          block[k] += hit * RINGING[k] * (1 - late) * (rough ? 1 + rough * breath[k] : 1);
          late *= rise;
        }
        this.late = late;
        for (let k = i; this.click && this.contact > 0.001 && k < until; k++) {
          this.low += 0.35 * (gauss() - this.low); // bright, but not hissing
          block[k] += hit * this.click * this.low * this.contact;
          this.contact *= snap;
        }
      } else if (!more) return false;
      i = until;
      this.age += size;
      this.since += size;
    }
    return this.next < strikes.length || this.since < this.longest;
  }
}

/**
 * A howl: jumps up by `rise` semitones, or breaks into the high note after `crack` seconds, then sinks by `sag`, faster at the end.
 */
class Howl {
  constructor(options) {
    Object.assign(this, options, { age: 0, phase: 0 });
  }
  play(block, rate) {
    if (!this.waver) { // voice, pitch and overtones never hold still
      const dt = block.length / rate;
      this.waver = [new Smooth(1.8, dt), new Smooth(0.12, dt), ...this.partials.map(() => new Smooth(uniform(0.25, 0.6), dt))];
      this.now = this.partials.map(() => 0);
      this.breath = new Breath(rate, 70);
    }
    const breath = this.breath.next(), [slow, fast, ...levels] = this.waver.map((w) => w.next()), from = this.now;
    this.now = levels.map((x, n) => this.partials[n] * 10 ** (((n ? 5 : 2.5) * clamp(x, -2, 1.5)) / 20));
    const now = from.map(() => 0), sway = 0.25 * slow + 0.08 * fast, before = this.sway ?? sway;
    this.sway = sway;
    let step = 0, unsteady = 0;
    for (let i = 0; i < block.length; i++) {
      if (this.wait > 0) { this.wait -= 1 / rate; continue; }
      const t = this.age++ / rate, u = t / this.length;
      if (u >= 1) return false;
      if (step === 0 || (i & 15) === 0) {
        const share = i / block.length;
        const bend = before + (sway - before) * share - this.rise * Math.exp(-t / this.climb) - this.sag * u - this.drop * smoothstep(clamp((u - 0.8) / 0.2, 0, 1))
          - (this.crack ? this.jump / (1 + Math.exp((t - this.crack) / 0.015)) : 0);
        step = (this.pitch * 2 ** (bend / 12)) / rate;
        // the voice only settles after a moment and falls apart at the end
        unsteady = 0.02 + 0.2 * Math.exp(-t / 0.12) + 0.2 * smoothstep(clamp((u - 0.8) / 0.2, 0, 1)) + (this.crack ? 0.25 * Math.exp(-(((t - this.crack) / 0.05) ** 2)) : 0);
        const voice = this.loud * smoothstep(Math.min(1, t / this.attack)) * smoothstep(Math.min(1, (1 - u) / 0.3));
        for (let n = 0; n < now.length; n++) now[n] = voice * (from[n] + (this.now[n] - from[n]) * share);
      }
      block[i] += overtones(now, (this.phase += step)) * (1 + unsteady * breath[i]);
    }
    return true;
  }
}

/**
 * Echo of a forest: over a hundred faint reflections at random times, dense at first; unlike delay loops it can't ring.
 * Each of `near` first reflections is thrown back `far` times on its way to each ear, which takes far less work than
 * near * far separate ones. It's dull anyway, so half the sample rate is enough.
 */
class Woods {
  constructor(rate, seconds = 0.6, near = 9, far = 14) {
    const size = 2 ** Math.ceil(Math.log2((seconds * rate) / 2 + HOP));
    // everything is stored twice in a row, so that no reading has to wrap around
    Object.assign(this, { data: new Float32Array(2 * size), first: new Float32Array(2 * size), size, mask: size - 1, at: 0, low: 0, damp: 1 - Math.exp((-2 * Math.PI * 2800) / rate), quiet: 0, tail: Math.ceil((seconds * rate) / HOP) + 1 });
    this.wet = new Float32Array(HOP / 2);
    this.last = [0, 0];
    const echoes = (count, time) => {
      const all = Array.from({ length: count }, () => {
        const t = time();
        return { delay: Math.round((t * rate) / 2), loud: 10 ** ((-2.2 * t) / seconds) * (Math.random() < 0.5 ? -1 : 1) };
      });
      const energy = Math.sqrt(all.reduce((sum, e) => sum + e.loud ** 2, 0));
      const even = all.map((e) => ({ ...e, loud: e.loud / energy }));
      while (even.length % 4) even.push({ delay: 0, loud: 0 }); // `gather` takes four at once
      return even;
    };
    this.near = echoes(near, () => 0.25 * seconds * Math.random() ** 2.5);
    this.ears = [0, 1].map(() => echoes(far, () => 0.012 + (0.75 * seconds - 0.02) * Math.random() ** 1.6));
  }
  /** Collect the `echoes` of `data` in `wet`. */
  gather(data, echoes) {
    const { wet, at, mask } = this;
    wet.fill(0);
    for (let n = 0; n < echoes.length; n += 4) {
      const [{ loud: a }, { loud: b }, { loud: c }, { loud: d }] = [echoes[n], echoes[n + 1], echoes[n + 2], echoes[n + 3]];
      let p = (at - echoes[n].delay) & mask, q = (at - echoes[n + 1].delay) & mask, r = (at - echoes[n + 2].delay) & mask, s = (at - echoes[n + 3].delay) & mask;
      for (let i = 0; i < wet.length; i++) wet[i] += a * data[p++] + b * data[q++] + c * data[r++] + d * data[s++];
    }
  }
  /** Echo `input` into both channels, as loud as the input itself. */
  play(input, left, right) {
    const { data, first, mask, at, wet, damp } = this, size = wet.length;
    let loudest = 0;
    for (let i = 0; i < size; i++) {
      const before = (this.low += damp * (input[2 * i] - this.low));
      this.low += damp * (input[2 * i + 1] - this.low);
      data[at + i] = data[at + this.size + i] = 0.5 * (before + this.low);
      loudest = Math.max(loudest, Math.abs(this.low));
    }
    this.quiet = loudest > 1e-6 ? 0 : this.quiet + 1;
    if (this.quiet > this.tail) { // the last echo is over
      first.fill(0, at, at + size);
      first.fill(0, at + this.size, at + this.size + size);
      this.at = (at + size) & mask;
      return;
    }
    this.gather(data, this.near);
    first.set(wet, at);
    first.set(wet, at + this.size);
    for (let ear = 0; ear < 2; ear++) {
      const out = ear ? right : left;
      this.gather(first, this.ears[ear]);
      let last = this.last[ear];
      for (let i = 0; i < size; i++) {
        out[2 * i] += 0.5 * (last + wet[i]);
        out[2 * i + 1] += last = wet[i];
      }
      this.last[ear] = last;
    }
    this.at = (at + size) & mask;
  }
}

/** Power passed between the pitches `low` and `high`; all pitches are logarithms of Hz. */
const between = (x, low, high, steep) => 1 / ((1 + Math.exp(2 * steep * (low - x))) * (1 + Math.exp(2 * steep * (x - high))));

class Engine {
  constructor({ calls, ...model }, sampleRate) {
    this.calls = calls; // measured animal calls
    this.rate = sampleRate;
    this.dt = HOP / sampleRate;
    const silent = () => Object.fromEntries(Object.values(LAYERS).flat().map((layer) => [layer, 0]));
    this.params = {
      ...silent(),
      strength: 0.25, swing: 1.4, pace: 1, spacing: 6.5, hoot: -6, brightness: -0.25, width: 1, // hoot: owl pitch in semitones from the real one
      lightning: 0, strikes: 2, distance: 4, power: 0.5, // strikes per minute, distance in km; lightning is only seen, never heard
      lively: Object.fromEntries(LAYERS.animals.map((animal) => [animal, 1])), // calls per time, compared to normal
    };
    this.volume = silent(); // follows the levels in `params` smoothly
    this.centres = Array.from({ length: BANDS }, (_, b) => 50 * 300 ** ((b + 0.5) / BANDS));
    this.basis = this.centres.map((_, b) => Array.from({ length: COMPS }, (_, c) =>
      Math.cos((Math.PI * (b + 0.5) * c) / BANDS) * Math.sqrt((c ? 2 : 1) / BANDS)));
    this.binBand = new Int32Array(HALF);
    this.binFrac = new Float32Array(HALF);
    this.binRoll = new Float32Array(HALF);
    this.binFreq = Float64Array.from({ length: HALF }, (_, k) => (k * sampleRate) / N);
    this.held = [new Float32Array(HOP), new Float32Array(HOP)];
    this.heldPeak = 0;
    this.limit = 1;
    for (let k = 1; k < HALF; k++) {
      const f = (k * sampleRate) / N;
      const pos = clamp((Math.log(f / 50) / Math.log(300)) * BANDS - 0.5, 0, BANDS - 1.001);
      this.binBand[k] = Math.floor(pos);
      this.binFrac[k] = pos % 1;
      this.binRoll[k] = (1 / (1 + (70 / f) ** 4)) * (f > 14000 ? (14000 / f) ** 4 : 1);
    }
    // Spectra are smooth: they're worked out and added up at these bins, about 5% apart, with straight lines in between.
    const knots = [1];
    while (knots.at(-1) < HALF - 1) knots.push(Math.min(HALF - 1, knots.at(-1) + Math.max(1, Math.floor(knots.at(-1) / 20))));
    this.knots = Int32Array.from(knots);
    this.knotPitch = Float64Array.from(knots, (k) => Math.log(this.binFreq[k]));
    this.knotRoll = Float64Array.from(knots, (k) => this.binRoll[k]);
    this.knotWall = Float64Array.from(knots, (k) => 0.5 / (1 + (this.binFreq[k] / 1500) ** 2) ** 2); // rock swallows high sounds
    this.knotTint = new Float64Array(knots.length); // tone balance for the `tintedFor` brightness
    this.tintedFor = NaN;
    this.knotPower = new Float64Array(knots.length);
    this.knotShared = new Float64Array(knots.length);
    this.echo = new Float64Array(knots.length);
    // sound profiles, only worked out while someone looks at them
    this.watched = false;
    this.profile = Object.fromEntries(Object.keys(this.volume).map((layer) => [layer, new Float32Array(POINTS)]));
    this.tap = undefined; // the profile that the noise being added belongs to
    this.tracks = {}; // the last N samples of layers made without noise shaping
    this.points = Array.from({ length: POINTS }, (_, p) => {
      const pitch = pointPitch(p), low = (pointPitch(p - 0.5) * N) / sampleRate, high = (pointPitch(p + 0.5) * N) / sampleRate;
      const knot = clamp(knots.findIndex((k) => k > (pitch * N) / sampleRate), 1, knots.length - 1);
      return { low, high, knot, share: clamp(((pitch * N) / sampleRate - knots[knot - 1]) / (knots[knot] - knots[knot - 1]), 0, 1), bins: high - low };
    });
    this.flashes = []; // lightning since the last look
    this.weather = { wind: 0, rain: 0 }; // now at the lake, in m/s and mm per hour
    this.window = Float32Array.from({ length: N }, (_, i) => Math.sin((Math.PI * i) / N));
    this.cos = Float64Array.from({ length: N }, (_, i) => Math.cos((2 * Math.PI * i) / N));
    this.sin = Float64Array.from({ length: N }, (_, i) => Math.sin((2 * Math.PI * i) / N));
    const swaps = []; // pairs of places whose bits are in reverse order
    for (let i = 1, j = 0; i < N; i++) {
      let bit = N >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) swaps.push(i, j);
    }
    this.swaps = Uint16Array.from(swaps);
    this.re = new Float64Array(N);
    this.im = new Float64Array(N);
    this.ll = new Float64Array(knots.length); // power in the left ear, in the right one, and what both share
    this.rr = new Float64Array(knots.length);
    this.lr = new Float64Array(knots.length);
    this.db = new Float64Array(BANDS);
    this.tail = [new Float32Array(2 * N), new Float32Array(2 * N)];
    this.out = [new Float32Array(HOP), new Float32Array(HOP)];
    this.kinds = {};
    for (const [name, stats] of Object.entries(model)) this.kinds[name] = this.prepare(stats);
    this.kinds.animals = { tint: [], tone: new Float64Array(BANDS), voices: [], block: new Float32Array(HOP), woods: new Woods(sampleRate), send: new Float32Array(HOP), lake: new Woods(sampleRate, 2.2, 13, 20), over: new Float32Array(HOP) };
    this.kinds.storm = {
      tint: [], tone: new Float64Array(BANDS), strikes: [], wait: 0, cell: new Smooth(200, this.dt), heard: false, near: [0, 1].map(() => new Float32Array(HOP / 8 + 3)),
      waves: shocks(sampleRate / 8), shapes: [], // thunder is so dull that an eighth of the samples will do
    };
    this.setupScene();
    this.setupAnimals();
  }

  /** Add running state: the tone colour wanders around the average by the typical `spread`. */
  prepare(stats) {
    const kind = { ...stats, tint: stats.spread.map(() => new Drift(150, this.dt)), tone: new Float64Array(BANDS) };
    // unit loudness at three quarters intensity
    let power = 0;
    for (let k = 1; k < HALF; k++) {
      const b = this.binBand[k];
      power += this.binRoll[k] * 10 ** (kind.colour[7][b] / 10);
    }
    kind.offset = -10 * Math.log10(power);
    // single waves are modelled as events, so keep only flutter faster than about 2 Hz
    kind.quick = kind.mods.map((row, m) => row.map((v) => (m < 7 ? 0 : 0.4 * v)));
    return kind;
  }

  setupScene() {
    const slow = [[10, 150], [8, 90], [6, 40]];
    const { wind, waves, rain } = this.kinds;
    const source = (kind, pan, tilt, gain, local, mods = kind.mods) => ({
      pan, tilt, gain, local: new Tide(...local), wander: new Drift(4, this.dt), roar: new Drift(9, this.dt), rustle: new Drift(3, this.dt), sway: new Drift(25, this.dt), flutter: new Flutter(mods, this.dt),
    });
    const gusts = [[4, 25], [3, 12], [2, 7]], showers = [[10, 60], [8, 40], [5, 20]];
    wind.tide = new Tide(...slow);
    wind.direction = new Drift(60, this.dt);
    wind.past = new Float32Array(Math.ceil(12 / this.dt)); // gusts reach each group of trees at a different time
    wind.at = 0;
    wind.past.fill(wind.tide.next(0));
    wind.sources = [source(wind, -0.85, 0, -4, gusts), source(wind, -0.3, -5, -5, gusts), source(wind, 0.35, -2, -4, gusts), source(wind, 0.9, -4, -4, gusts)];
    const place = (pan, more = {}) => ({
      pan, ...more, local: new Tide(...gusts), gust: new Smooth(2.5, this.dt), flurry: new Smooth(0.6, this.dt), eddy: new Smooth(1.2, this.dt),
      wobble: new Smooth(0.8, this.dt), turn: new Smooth(5, this.dt), swish: new Smooth(0.12, this.dt), brush: new Smooth(0.4, this.dt), moving: 0,
    });
    wind.open = [place(-0.7), place(0), place(0.7)];
    wind.gaps = [[-0.9, 210], [-0.5, 340], [0.1, 270], [0.5, 460], [0.9, 610]].map(([pan, pitch]) => place(pan, { pitch, narrow: uniform(0.09, 0.14) }));
    wind.trees = [[-0.95, 1], [-0.55, 0.7], [-0.15, 1.2], [0.25, 0.8], [0.6, 1.1], [0.95, 0.75]].map(([pan, size]) => place(pan, { size }));
    waves.tide = new Tide(...slow);
    waves.far = source(waves, 0, -6, -23, showers, waves.quick);
    waves.wait = 0;
    waves.period = new Smooth(60, this.dt); // the beat itself slowly speeds up and slows down
    waves.groups = new Smooth(50, this.dt); // several bigger waves in a row, then smaller ones
    waves.breakers = [];
    rain.tide = new Tide(...slow);
    rain.local = new Tide(...showers);
    rain.sides = [[-0.6, new Smooth(4, this.dt)], [0.6, new Smooth(4, this.dt)]];
    rain.dark = new Bank(taps(this.rate, 180, 900, [0.004, 0.011], 0.002, 0.12));
    rain.bright = new Bank(taps(this.rate, 300, 2200, [0.003, 0.008], 0.0015, 0.12));
    rain.heavy = new Bank(taps(this.rate, 120, 1200, [0.006, 0.014], 0.002, 0.15));
    rain.plinks = new Bank(bubbles(this.rate, 700, 2600));
    waves.foam = new Bank(bubbles(this.rate, 700, 2400)); // bursting foam and gurgling water, which no wind ever does
    waves.gurgle = new Bank(bubbles(this.rate, 260, 900));
    // What the drops hit, after the measured recordings. `bed`: countless drops as noise between two pitches and its share,
    // `each`: drops per second in light and heavy rain, `variety`: how much their loudness differs.
    const sheet = Array.from({ length: 14 }, () => logUniform([620, 2300])); // one piece of metal keeps its pitches
    const surface = (bed, share, each, variety, make) => {
      const [low, high] = bed.map(Math.log);
      let sum = 0;
      for (let k = 1; k < HALF; k++) sum += this.binRoll[k] * between(Math.log(this.binFreq[k]), low, high, 0.9);
      return { low, high, share: share / sum, each, variety, dark: new Bank(make(0.75)), bright: new Bank(make(1.5)) };
    };
    rain.surfaces = {
      leaves: surface([500, 2600], 1.2, [8, 60], 0.7, (tone) => patter(this.rate, 2600 * tone)),
      tent: surface([200, 1500], 0.8, [10, 70], 0.65, (tone) => hits(this.rate, [220, 1500 * tone, [0.0025, 0.005], 0.001], [130, 165, 210, 260, 330], [0.006, 0.011], 0.6)),
      roof: surface([110, 900], 1.6, [10, 60], 0.6, (tone) => hits(this.rate, [150, 950 * tone, [0.003, 0.006], 0.002], [95, 130, 180, 240], [0.006, 0.012], 0.5)),
      metal: surface([600, 1900], 1, [8, 45], 0.7, (tone) => hits(this.rate, [500, 1700 * tone, [0.002, 0.004], 0.001], sheet, [0.008, 0.018], 1.1)),
    };
  }

  /** Pitches and rhythms follow the measured recordings; which animal sings what is drawn at random. */
  setupAnimals() {
    const animals = this.kinds.animals;
    // `far` from 0 (close) to 1 (distant) makes an animal quieter, duller and more echoing
    // one species, so all crickets sing at nearly the same pitch; different ones would form chords
    const chirp = logUniform([3700, 4200]);
    animals.crickets = [[0.3, 0.35], [-0.6, 0.8], [0.85, 1.2], [-0.95, 1.4], [-0.2, 1.6], [0.6, 1.8]].map(([pan, far]) => ({
      pan, far, pitch: chirp * uniform(0.975, 1.025), pulses: 3 + Math.floor(2 * Math.random()),
      beat: uniform(0.04, 0.05), every: uniform(0.45, 0.8), wait: uniform(0, 3), singing: uniform(10, 40),
    }));
    animals.blackbirds = [[-0.45, 0.4], [0.75, 0.9]].map(([pan, far], i) => ({
      pan, far, songs: Array.from({ length: 12 }, () => this.motif()), last: -1, wait: 1 + 4 * i, singing: uniform(60, 180),
    }));
    animals.woodpeckers = [{ pan: -0.5, far: 0.5, pitch: logUniform([820, 1000]), wait: 1.5 }, { pan: 0.7, far: 0.95, pitch: logUniform([780, 1050]), wait: uniform(8, 25) }];
    animals.frogs = [[-0.85, 0.8], [-0.45, 0.35], [-0.1, 0.9], [0.25, 0.55], [0.55, 1], [0.9, 0.7]].map(([pan, far]) => ({
      pan, far, pitch: logUniform([680, 880]), mouth: [uniform(1.7, 2.4), uniform(0.3, 0.7), uniform(2.9, 3.7), uniform(0.05, 0.15)], beat: uniform(70, 105), every: uniform(0.17, 0.23), wait: uniform(0, 5), singing: uniform(15, 60),
    }));
    animals.pack = { wait: 2 };
    animals.wolves = [-0.6, 0.1, 0.5, -0.2].map((pan, i) => ({ pan, far: [0.75, 1, 0.9, 1][i], pitch: [390, 460, 330, 540][i] * uniform(0.94, 1.06),
      voice: [1, uniform(0.22, 0.34), uniform(0.16, 0.28), uniform(0.03, 0.06)] }));
    animals.cuckoos = [{ pan: 0.5, far: 0.65, wait: 2 }, { pan: -0.8, far: 1, wait: uniform(20, 60) }].map((bird) => ({ ...bird, pitch: uniform(0.97, 1.04), step: uniform(3.7, 4.9), every: uniform(1.25, 1.6), singing: uniform(15, 40) }));
    animals.pigeons = [{ pan: -0.35, far: 0.4, wait: 1 }, { pan: 0.75, far: 0.85, wait: uniform(10, 30) }].map((bird) => ({ ...bird, pitch: uniform(0.95, 1.12) }));
    animals.ravens = [{ pan: 0.3, far: 0.7, wait: 1.5 }, { pan: -0.7, far: 1, wait: uniform(10, 30) }].map((bird) => ({ ...bird, pitch: uniform(0.85, 1) }));
    animals.gulls = [{ pan: -0.4, far: 0.95, wait: 2 }, { pan: 0.6, far: 1.15, wait: uniform(8, 30) }, { pan: 0.1, far: 1.3, wait: uniform(15, 60) }].map((bird) => ({ ...bird, pitch: uniform(0.86, 1) }));
    animals.toads = [[-0.7, 0.5], [0.15, 0.3], [0.6, 0.8], [-0.25, 1], [0.95, 0.7]].map(([pan, far], n) => ({ pan, far, pitch: [0.92, 1.03, 1.16, 0.97, 1.09][n] * uniform(0.98, 1.02), every: uniform(1.9, 3.6), wait: uniform(0, 3), singing: uniform(20, 70) }));
    animals.cows = [[-0.6, 0.6], [0.2, 0.35], [0.7, 0.8], [-0.2, 1]].map(([pan, far], n) => ({ pan, far, pitch: [410, 345, 520, 465][n] * uniform(0.95, 1.05), ring: [1.018, 1.52, 2.55, 3.41, 4.75, 7.28].map((ratio) => ratio * uniform(0.94, 1.06)), wait: uniform(0, 3), singing: uniform(20, 60) }));
    animals.bee = { far: 0.5, wait: 0.5 };
    animals.whales = [{ pan: -0.3, far: 0.5, wait: 1 }, { pan: 0.6, far: 1, wait: uniform(10, 25) }];
    animals.loons = [{ pan: -0.25, far: 0.65, wait: 2 }, { pan: 0.7, far: 1, wait: uniform(20, 50) }].map((bird) => ({ ...bird, pitch: uniform(0.93, 1.04) }));
    animals.owls = [{ pan: 0.4, far: 0.75, pitch: uniform(0.96, 1.04), wait: 2 }, { pan: -0.8, far: 1, pitch: uniform(0.96, 1.04), wait: uniform(15, 40) }];
  }

  /** A blackbird phrase: a few fluted, sliding notes, sometimes with a faint squeaky end. */
  motif() {
    const notes = [];
    let at = 0, pitch = logUniform([1700, 2700]);
    for (let n = 3 + Math.floor(5 * Math.random()); n > 0; n--) {
      const length = logUniform([0.09, 0.32]);
      notes.push({
        at, length, pitch, glide: uniform(-4, 1.5), arch: uniform(-1.5, 2), loud: uniform(0.5, 1),
        trill: Math.random() < 0.2 ? [uniform(0.4, 1.2), uniform(18, 30)] : [0, 1],
      });
      at += length + uniform(0.015, 0.13);
      const step = uniform(2, 7) * (Math.random() < 0.5 ? -1 : 1);
      pitch *= 2 ** (step / 12);
      if (pitch < 1500 || pitch > 3000) pitch *= 2 ** ((-2 * step) / 12);
    }
    if (Math.random() < 0.4) {
      for (let n = 3 + Math.floor(4 * Math.random()); n > 0; n--) {
        const length = uniform(0.03, 0.09);
        notes.push({ at, length, pitch: logUniform([2900, 4300]), glide: uniform(-4, 3), arch: uniform(-1.5, 1.5), loud: uniform(0.08, 0.16), trill: [0, 1], rough: [0.25, 250] });
        at += length + uniform(0.01, 0.06);
      }
    }
    return { notes, length: at };
  }

  /** Every animal rests, sings for a while and moves on; `pace` stretches the pauses, never the calls. */
  animals(kind, dt) {
    const { crickets, blackbirds, cuckoo, pigeon, loon, woodpecker, frogs, owl, wolves, raven, gulls, toads, cowbells, bees, whales } = this.volume, { brightness, lively } = this.params;
    const call = (layer, animal, note, Voice = Note) => {
      const { far } = animal;
      const loud = 10 ** ((-14 * far) / 20) * (note.pitch / 1500) ** (brightness / 2) * note.loud;
      kind.voices.push({ layer, pan: animal.pan, wet: note.wet ?? 0.12 + 0.45 * far, send: note.water ? kind.over : kind.send, note: new Voice({ overtone: 0.05 * (1 - far), ...note, loud }) });
    };
    const any = (list) => list[Math.floor(list.length * Math.random())];
    /** A measured call, or one of a list, with everything Call understands. */
    const voice = (layer, animal, calls, more) => {
      const measured = Array.isArray(calls) ? any(calls) : calls;
      call(layer, animal, { call: measured, shift: animal.pitch * uniform(0.985, 1.015), bright: -2.5 * animal.far, pitch: measured.pitch[measured.pitch.length >> 1], ...more }, Call);
    };
    /** Count down to the next call; between bouts the animal stays silent for `rest` seconds. */
    const due = (layer, animal, song, rest) => {
      animal.wait -= dt * lively[layer];
      if (animal.singing !== undefined && (animal.singing -= dt) <= 0) {
        animal.singing = logUniform(song);
        animal.wait = logUniform(rest);
        animal.moved = true;
      }
      return animal.wait <= 0;
    };
    if (crickets > AUDIBLE) {
      for (const c of kind.crickets) {
        if (!due("crickets", c, [15, 90], [4, 45])) continue;
        const pitch = c.pitch * 2 ** (uniform(-0.1, 0.1) / 12), effort = uniform(0.8, 1), pulses = c.pulses - (Math.random() < 0.15 ? 1 : 0);
        for (let p = 0; p < pulses; p++) {
          const length = c.beat * uniform(0.42, 0.55) * (p ? 1 : 0.8);
          call("crickets", c, {
            wait: 0.002 + p * c.beat * uniform(0.97, 1.03), length, pitch: pitch * uniform(0.997, 1.003), glide: uniform(-1.6, -1),
            loud: 1.8 * effort * (p ? uniform(0.85, 1) : uniform(0.45, 0.65)), attack: 0.2 * length, release: 0.7 * length, overtone: 0.05, rough: [0.1, 120], scrape: 0.35 * Math.max(0, 1 - c.far), wet: 0.1,
          });
        }
        c.wait = c.pulses * c.beat + c.every * uniform(0.88, 1.16) * (Math.random() < 0.06 ? uniform(2, 5) : 1);
      }
    }
    if (blackbirds > AUDIBLE) {
      for (const bird of kind.blackbirds) {
        if (!due("blackbirds", bird, [60, 240], [15, 90])) continue;
        if (bird.moved) { bird.moved = false; bird.pan = uniform(-0.9, 0.9); bird.far = uniform(0.3, 1); }
        let pick = Math.floor(Math.random() * (bird.songs.length - 1));
        if (pick >= bird.last) pick++; // never the same phrase twice in a row
        if (Math.random() < 0.08) bird.songs[pick] = this.motif();
        bird.last = pick;
        const { notes, length } = bird.songs[pick], shift = 2 ** (uniform(-0.3, 0.3) / 12);
        const until = notes.length - (Math.random() < 0.3 ? 1 : 0);
        let late = 0; // the phrase stays recognisable, but is never sung the same way twice
        for (const n of notes.slice(0, until)) {
          const own = n.length * uniform(0.9, 1.1);
          call("blackbirds", bird, {
            rough: [uniform(0.02, 0.06), 90], ...n, wait: 0.002 + n.at + late, length: own, pitch: n.pitch * shift * uniform(0.985, 1.015), loud: 0.9 * n.loud * uniform(0.75, 1),
            attack: Math.min(uniform(0.015, 0.035), 0.35 * own), release: Math.min(0.08, 0.55 * own),
          });
          late += own - n.length + uniform(-0.008, 0.015);
        }
        bird.wait = length + logUniform([3, 8]);
      }
    }
    if (cuckoo > AUDIBLE) {
      for (const bird of kind.cuckoos) {
        if (!due("cuckoo", bird, [12, 50], [15, 70])) continue;
        if (bird.moved) { bird.moved = false; bird.pan = uniform(-0.9, 0.9); bird.far = uniform(0.5, 1); }
        const high = 705 * bird.pitch * uniform(0.995, 1.005), note = { overtone: 0.03, rough: [0.1, 110], alive: 0.12, wet: 0.35 + 0.4 * bird.far }, effort = uniform(0.75, 1);
        call("cuckoo", bird, { ...note, wait: 0.002, length: uniform(0.13, 0.16), pitch: high, glide: uniform(-1.4, -0.6), arch: uniform(1.2, 2.2), loud: 1.3 * effort, attack: 0.05, release: 0.06 });
        call("cuckoo", bird, { ...note, wait: uniform(0.26, 0.3), length: uniform(0.18, 0.24), pitch: 1.035 * high * 2 ** (-(bird.step + uniform(-0.15, 0.15)) / 12), glide: uniform(0, 0.4), loud: 1.15 * effort * uniform(0.85, 1.1), attack: 0.045, release: 0.1 });
        bird.wait = bird.every * uniform(0.88, 1.2) * (Math.random() < 0.08 ? 2 : 1);
      }
    }
    if (pigeon > AUDIBLE) {
      for (const bird of kind.pigeons) {
        if (!due("pigeon", bird)) continue;
        if (Math.random() < 0.2) { bird.pan = uniform(-0.9, 0.9); bird.far = uniform(0.35, 1); }
        // the same phrase again and again, cut short at the end; three of them were measured
        const coos = this.calls.pigeon, times = 2 + Math.floor(4 * Math.random());
        const coo = (n, at) => voice("pigeon", bird, coos[n], { wait: 0.002 + at + uniform(0, 0.08), shift: bird.pitch * uniform(0.96, 1.04), stretch: uniform(0.88, 1.1), loud: 1.7 * uniform(0.75, 1), rough: [0.14, 45], air: [0.12, 90, 430], wet: 0.2 + 0.3 * bird.far });
        for (let n = 0; n < times; n++) {
          const phrase = any([[0, 1, 2, 3], [0, 1, 2, 3], [5, 6, 7], [8, 9, 10]]);
          for (const k of phrase) coo(k, 2.9 * n + coos[k].at - coos[phrase[0]].at);
        }
        coo(6, 2.9 * times);
        bird.wait = 2.9 * times + logUniform([8, 40]);
      }
    }
    if (loon > AUDIBLE) {
      kind.loons.forEach((bird, i) => {
        if (!due("loon", bird)) return;
        // a wail: slides up, leaps to a long high note and often falls back
        const first = uniform(0.4, 0.7), long = uniform(1.1, 1.8), wail = (wait, length, pitch, more) => call("loon", bird, { wait, length, pitch: pitch * bird.pitch * uniform(0.99, 1.01), overtone: 0.05, rough: [0.1, 80], alive: 0.14, wet: 1.1, water: true, ...more });
        wail(0.002, first + 0.05, 690, { glide: 1.2, loud: 0.8, attack: 0.18, release: 0.06 });
        wail(0.002 + first, long, 925, { glide: -0.8, arch: 0.2, loud: 1.4, attack: 0.06, release: 0.3 });
        if (Math.random() < 0.6) wail(first + long - 0.12, uniform(0.35, 0.55), 700, { glide: -0.5, loud: 0.7, attack: 0.06, release: 0.28 });
        bird.wait = first + long + logUniform([12, 50]);
        if (Math.random() < 0.4) kind.loons[1 - i].wait = first + long + uniform(0.8, 3); // the other one answers
      });
    }
    if (frogs > AUDIBLE) {
      for (const f of kind.frogs) {
        if (!due("frogs", f, [20, 90], [6, 40])) continue;
        // mostly a quick "rak-rak-rak", sometimes a few longer croaks that rise a little
        const long = Math.random() < 0.25, strikes = [], beat = f.beat * uniform(0.95, 1.05);
        let at = 0;
        for (let n = long ? 1 + Math.floor(2.5 * Math.random()) : 3 + Math.floor(8 * Math.random()); n > 0; n--) {
          const length = long ? uniform(0.2, 0.32) : uniform(0.09, 0.13);
          for (let t = 0; t < length; t += uniform(0.88, 1.12) / (beat * (long ? 1 + 0.3 * (t / length) : 1))) {
            const u = t / length;
            strikes.push({ at: at + t, loud: uniform(0.55, 1) * Math.min(1, 0.25 + 2 * u) * Math.min(1, 4 * (1 - u) + 0.2) });
          }
          at += long ? length + uniform(0.2, 0.45) : f.every * uniform(0.93, 1.08);
        }
        const pitch = f.pitch * uniform(0.96, 1.04);
        call("frogs", f, { wait: 0.002, strikes, pitch, 
          modes: [[pitch, 1, 0.003], [f.mouth[0] * pitch, f.mouth[1] * (1.2 - 0.6 * f.far), 0.0025], [f.mouth[2] * pitch, f.mouth[3] * (1 - 0.8 * f.far), 0.002], [0.55 * pitch, 0.35, 0.004]],
          loose: 0.09, attack: 0.0008, rough: [0.4, 350], loud: 1.9 }, Knocks);
        f.wait = at + logUniform([0.8, 5]);
      }
    }
    if (woodpecker > AUDIBLE) {
      for (const w of kind.woodpeckers) {
        if (!due("woodpecker", w)) continue;
        if (Math.random() < 0.15) { w.pitch = logUniform([780, 1050]); w.pan = uniform(-0.9, 0.9); } // on to another tree
        // the strikes come faster and faster, swell quickly and fade away
        const count = 10 + Math.floor(5 * Math.random()), speed = uniform(0.92, 1.08), strikes = [];
        for (let n = 0, at = 0; n < count; n++) {
          const u = n / (count - 1);
          strikes.push({ at, loud: 10 ** ((-8 * (1 - Math.min(1, n / 1.5)) - 12 * Math.max(0, u - 0.3) ** 1.3 * 1.6 + uniform(-0.7, 0.7)) / 20) });
          at += speed * (0.038 + 0.022 * (1 - u) ** 1.4) * uniform(0.97, 1.03);
        }
        const { pitch } = w;
        call("woodpecker", w, { wait: 0.002, strikes, pitch, 
          modes: [[pitch, 1, 0.007], [1.07 * pitch, 0.5, 0.009], [1.38 * pitch, 0.5, 0.005], [1.9 * pitch, 0.25, 0.003], [0.55 * pitch, 0.15, 0.008]],
          loose: 0.03, attack: 0.0007, click: 0.7 * (1.2 - w.far), wet: 0.6, loud: 1.6 }, Knocks);
        w.wait = 1 + logUniform([5, 30]);
      }
    }
    if (wolves > AUDIBLE && due("wolves", kind.pack)) {
      // often a single wolf; otherwise a few join in one after the other, never in step
      const count = Math.random() < 0.5 ? 1 : 2 + Math.floor(1.5 * Math.random()), first = Math.floor(4 * Math.random());
      let at = 0.002, last = 0;
      for (let n = 0; n < count + (Math.random() < 0.5 ? 1 : 0); n++) {
        const w = kind.wolves[(first + (n % count)) % 4], length = logUniform(Math.random() < 0.12 ? [5.5, 7] : [2, 5.5]), crack = Math.random() < 0.45 ? uniform(0.35, 1) : 0;
        call("wolves", w, {
          wait: at, length, pitch: w.pitch * uniform(0.93, 1.07), rise: uniform(3, 7), climb: uniform(0.07, 0.22), sag: uniform(1.5, 4.5), drop: uniform(1, 5),
          crack, jump: uniform(3, 6), attack: uniform(0.12, 0.35), partials: w.voice.map((v, n) => (n ? v * (1.1 - 0.5 * w.far) : v)), loud: 1.7 * uniform(0.7, 1),
        }, Howl);
        last = at + length;
        at += count === 1 ? length + uniform(2, 5) : uniform(2.5, 7);
      }
      kind.pack.wait = last + logUniform([25, 120]);
    }
    if (owl > AUDIBLE) {
      for (const o of kind.owls) {
        if (!due("owl", o)) continue;
        const height = o.pitch * 2 ** (this.params.hoot / 12), pause = uniform(3.2, 4.6), hoot = (wait, length, pitch, more) => call("owl", o, { wait, length, pitch: pitch * height, attack: 0.06, release: 0.18, loud: 1.4, overtone: 0.16, rough: [0.09, 80], ...more });
        hoot(0.002, uniform(0.8, 0.95), 915, { glide: -3.4, arch: 1.1 });
        hoot(0.9 + pause, 0.13, 750, { glide: -1.5, arch: 0.8, loud: 0.8, attack: 0.03, release: 0.06 });
        hoot(1.65 + pause, uniform(1.15, 1.4), 850, { glide: -2.2, arch: 1, throb: [0.7, uniform(4.5, 7)] });
        o.wait = 3 + pause + logUniform([7, 30]);
      }
    }
    if (raven > AUDIBLE) {
      for (const bird of kind.ravens) {
        if (!due("raven", bird)) continue;
        if (Math.random() < 0.4) { bird.pan = uniform(-0.9, 0.9); bird.far = uniform(0.6, 1.1); }
        const every = uniform(0.6, 1);
        let at = 0.002;
        for (let n = 1 + Math.floor(3.4 * Math.random()); n > 0; n--) {
          voice("raven", bird, this.calls.raven, { wait: at, loud: 1.3 * uniform(0.7, 1), shift: bird.pitch * uniform(0.94, 1.06), bright: -1 - bird.far, growl: [0.4, 55], rough: [0.5, 140], air: [1.3, 260, 930], wet: 0.8 });
          at += every * uniform(0.8, 1.25);
        }
        bird.wait = at + logUniform([7, 35]);
      }
    }
    if (gulls > AUDIBLE) {
      for (const bird of kind.gulls) {
        if (!due("gulls", bird)) continue;
        bird.pan = clamp(bird.pan + uniform(-0.4, 0.4), -0.9, 0.9);
        bird.far = uniform(0.85, 1.4); // always some way off
        let at = 0.002; // long, drawn-out calls only: the short laughing ones sounded like a small dog
        for (let n = 1 + Math.floor(2.5 * Math.random()); n > 0; n--) {
          voice("gulls", bird, this.calls.gull, { wait: at, loud: 1.7, stretch: uniform(0.95, 1.3), bright: -4, growl: [0.5, 55], rough: [0.45, 260], air: [0.2, 1500, 0], wet: 0.8 });
          at += uniform(1, 2);
        }
        bird.wait = at + logUniform([14, 70]);
      }
    }
    if (toads > AUDIBLE) {
      for (const toad of kind.toads) {
        if (!due("toads", toad, [30, 120], [8, 50])) continue;
        voice("toads", toad, this.calls.toad, { wait: 0.002, loud: uniform(0.7, 1.1), air: [0.05, 900, 0], stretch: uniform(1.15, 1.45), rough: [0.04, 90], water: true, wet: 0.3 });
        toad.wait = toad.every * uniform(0.85, 1.2);
      }
    }
    if (cowbells > AUDIBLE) {
      for (const cow of kind.cows) {
        if (!due("cowbells", cow, [30, 120], [5, 40])) continue;
        // the clapper swings when the cow pulls at the grass or takes a step
        let at = 0.002;
        for (let n = 1 + Math.floor(6 * Math.random() ** 1.5); n > 0; n--) {
          const { pitch, far, ring } = cow, loud = 0.95 * Math.exp(0.5 * clamp(gauss(), -2, 1));
          call("cowbells", cow, { wait: at, pitch, strikes: [{ at: 0, loud }], modes: [[pitch, 0.75, 0.24], ...[[0.4, 0.2], [0.25, 0.1], [0.4, 0.13], [0.3 * (1.2 - far), 0.09], [0.4 * (1.2 - far), 0.12], [0.25 * (1.2 - far), 0.1]].map(([loud, fade], n) => [ring[n] * pitch, loud, fade])], loose: 0.006, attack: 0.0008, click: 0.4 * (1.1 - far), loud: 1.1, wet: 0.6 }, Knocks);
          at += Math.random() < 0.5 ? uniform(0.13, 0.3) : uniform(0.35, 0.7);
        }
        cow.wait = at + logUniform([0.8, 7]);
      }
    }
    if (bees > AUDIBLE && due("bees", kind.bee)) {
      // one bumblebee flies by, sometimes with a stop at a flower
      const long = uniform(6, 13), side = Math.random() < 0.5 ? -1 : 1, stop = Math.random() < 0.6 ? 6 + Math.floor(12 * Math.random()) : -9, points = Array.from({ length: 24 }, (_, n) => n / 23);
      let hum = uniform(165, 200);
      const flight = {
        seconds: long, overtones: [-12, -4, 0, -12, -13, -14, -20, -20, -25, -26],
        pitch: points.map((_, n) => (hum += uniform(-11, 11) + 0.25 * (182 - hum)) * (Math.abs(n - stop) < 2 ? 1.12 : 1)),
        level: points.map((u, n) => -26 * (1 - Math.sin(Math.PI * u)) ** 1.5 - (Math.abs(n - stop) < 2 ? 16 : 0) + uniform(-1.5, 1.5)),
      };
      voice("bees", { pan: 0, far: kind.bee.far, pitch: 1 }, flight, { stretch: 1, loud: 1.5, rough: [0.35, 35], air: [0.3, 250, 550], path: [-side * uniform(0.5, 0.95), side * uniform(0.3, 0.95)], wet: 0.03 });
      kind.bee.wait = long + logUniform([5, 40]);
    }
    if (whales > AUDIBLE) {
      for (const whale of kind.whales) {
        if (!due("whales", whale)) continue;
        // a theme of two or three calls, sung again and again
        const theme = Array.from({ length: 2 + Math.floor(2 * Math.random()) }, () => [any(this.calls.whale), uniform(1, 3.2)]);
        let at = 0.002;
        for (let n = 2 + Math.floor(2 * Math.random()); n > 0; n--) {
          for (const [measured, pause] of theme) {
            const stretch = uniform(1.1, 1.6);
            voice("whales", { ...whale, pitch: 0.92 }, measured, { wait: at, loud: 1.4, stretch, bright: -0.5, growl: [0.3, 33], rough: [0.3, 60], air: [0.06, 900, 0], water: true, wet: 0.8 });
            at += measured.seconds * stretch + pause * uniform(0.8, 1.2);
          }
        }
        whale.wait = at + logUniform([5, 25]);
      }
    }
    const [left, right] = this.tail, { block } = kind;
    kind.send.fill(0);
    kind.over.fill(0);
    kind.voices = kind.voices.filter((v) => {
      if (v.note.wait > this.dt) { v.note.wait -= this.dt; return true; }
      block.fill(0);
      const alive = v.note.play(block, this.rate);
      const { path, u } = v.note, pan = path ? path[0] + (path[1] - path[0]) * u : v.pan;
      const angle = ((clamp(pan * this.params.width, -1, 1) + 1) * Math.PI) / 4, gain = Math.SQRT2 * this.volume[v.layer];
      const l = gain * Math.cos(angle), r = gain * Math.sin(angle), wet = this.volume[v.layer] * v.wet, { send } = v;
      for (let i = 0; i < HOP; i++) {
        const x = block[i];
        left[i] += x * l;
        right[i] += x * r;
        send[i] += x * wet;
      }
      if (this.watched) this.track(v.layer, block, this.volume[v.layer]);
      return alive;
    });
    kind.woods.play(kind.send, left, right);
    kind.lake.play(kind.over, left, right);
  }

  level(raw) {
    const { strength, swing } = this.params;
    // soft floor: quiet stretches keep moving instead of sticking at the minimum
    return Math.min(1, 0.08 * Math.log1p(Math.exp((strength + (raw - 0.5) * swing) / 0.08)));
  }

  /** Add one source; `low` and `high` are its intensities below and above about 1.5 kHz, `cut` removes what lies below it. */
  add(kind, low, high, extraDb, tilt, pan, flutter, cut = 0) {
    const { brightness, width } = this.params;
    for (let b = 0; b < BANDS; b++) {
      const f = this.centres[b], up = 1 / (1 + (1500 / f) ** 2);
      const at = clamp(low + (high - low) * up, 0, 1) * (LEVELS - 1.001), i = Math.floor(at), frac = at - i;
      const v = kind.colour[i][b] * (1 - frac) + kind.colour[i + 1][b] * frac;
      this.db[b] = v + kind.tone[b] + flutter[b] + tilt * up + 3 * brightness * Math.log2(f / 700) + extraDb + kind.offset - 10 * Math.log10(1 + (cut / f) ** 4);
    }
    const angle = ((clamp(pan * width, -1, 1) + 1) * Math.PI) / 4;
    const left = Math.SQRT2 * Math.cos(angle), right = Math.SQRT2 * Math.sin(angle);
    const { knots, knotPower, knotShared, knotRoll } = this;
    for (let n = 0; n < knots.length; n++) {
      const b = this.binBand[knots[n]], t = this.binFrac[knots[n]];
      knotPower[n] = knotRoll[n] * Math.exp((this.db[b] * (1 - t) + this.db[b + 1] * t) * 0.2302585);
      knotShared[n] = left * right * (1 - (1 - kind.coherence[b]) * Math.min(1, width));
    }
    this.lay(left * left, right * right);
  }

  /** Remember what a layer without noise shaping adds, for its profile. */
  track(layer, block, gain) {
    const track = (this.tracks[layer] ??= new Float32Array(N));
    for (let i = 0; i < HOP; i++) track[N - HOP + i] += gain * block[i];
  }

  /** The average profile of every layer since the last call, one after the other in the order of LAYERS. */
  look(blocks) {
    const out = new Float32Array(Object.keys(this.profile).length * POINTS), waiting = Object.keys(this.tracks);
    const { re, im, window } = this;
    while (waiting.length) { // two layers fit into one transform
      const pair = waiting.splice(0, 2), [a, b] = pair.map((layer) => this.tracks[layer]);
      for (let i = 0; i < N; i++) { re[i] = a[i] * window[i]; im[i] = b ? b[i] * window[i] : 0; }
      this.transform();
      pair.forEach((layer, second) => {
        if (this.spectrum(this.profile[layer], second, blocks / (N * N)) < 1e-12 * blocks) delete this.tracks[layer]; // silent again
      });
    }
    Object.values(this.profile).forEach((profile, n) => {
      for (let p = 0; p < POINTS; p++) out[n * POINTS + p] = (MASTER ** 2 * profile[p]) / blocks;
      profile.fill(0);
    });
    return out;
  }

  /**
   * After a transform, write the power of the signal that was in `re` (or in `im`, as the `second` one) at the pitches of a profile
   * into `target`, times `scale`. `zoom` is how much lower than usual its sample rate is. Returns the whole power.
   */
  spectrum(target, second, scale, zoom = 1) {
    const { re, im } = this, sums = (this.sums ??= new Float64Array(HALF + 1));
    for (let k = 1; k < HALF; k++) {
      const x = second ? im[k] + im[N - k] : re[k] + re[N - k], y = second ? re[N - k] - re[k] : im[k] - im[N - k];
      sums[k + 1] = sums[k] + scale * (x * x + y * y);
    }
    const until = (bin) => { const at = Math.min(HALF - 0.5, bin + 0.5), k = Math.min(HALF - 1, Math.floor(at)); return sums[k] + (sums[k + 1] - sums[k]) * (at - k); };
    this.points.forEach(({ low, high }, p) => { target[p] = Math.max(0, until(zoom * high) - until(zoom * low)); });
    return sums[HALF];
  }

  /** Add noise with the power `knotPower`, of which `knotShared` is the same in both ears. */
  lay(left, right) {
    const { knotPower, knotShared, ll, rr, lr, tap } = this;
    if (tap) {
      for (let p = 0; p < POINTS; p++) {
        const { knot, share, bins } = this.points[p];
        tap[p] += 0.5 * (left + right) * bins * (knotPower[knot - 1] * (1 - share) + knotPower[knot] * share);
      }
    }
    for (let n = 0; n < knotPower.length; n++) {
      const p = knotPower[n];
      ll[n] += p * left;
      rr[n] += p * right;
      lr[n] += p * knotShared[n];
    }
  }

  /** Add noise whose power at the pitch x (logarithm of Hz) is `power(x)`; `echo` also sends it to the rock walls. */
  paint(power, gain, pan, echo = false) {
    const { width, brightness } = this.params, { knotTint, knotPower, knotPitch } = this;
    if (brightness !== this.tintedFor) {
      this.tintedFor = brightness;
      for (let n = 0; n < knotTint.length; n++) knotTint[n] = this.knotRoll[n] * Math.exp(brightness * (knotPitch[n] - Math.log(700)));
    }
    const angle = ((clamp(pan * width, -1, 1) + 1) * Math.PI) / 4;
    const left = 2 * Math.cos(angle) ** 2, right = 2 * Math.sin(angle) ** 2;
    for (let n = 0; n < knotPower.length; n++) knotPower[n] = gain * knotTint[n] * power(knotPitch[n]);
    if (echo) for (let n = 0; n < knotPower.length; n++) this.echo[n] += knotPower[n] * 0.0567; // steady level equals the direct sound at the decay in `mountainWind`
    this.knotShared.fill(Math.sqrt(left * right) * (1 - 0.75 * width));
    this.lay(left, right);
  }

  /** Wind speed at one place, about 0.5 (calm) to 2 (gale). */
  speed(kind, s, direction, dt) {
    const delay = Math.round((4 + 2.5 * direction * s.pan) / this.dt);
    const shared = kind.past[(kind.at - delay + kind.past.length) % kind.past.length];
    const i = this.level(0.6 * shared + 0.4 * s.local.next(dt));
    return (0.5 + 1.2 * i) * Math.exp(0.15 * s.gust.next() + 0.07 * s.flurry.next() + 0.1 * s.eddy.next());
  }

  /** Turbulence around the ears: stronger wind carries smaller eddies, so its cutoff rises. */
  openWind(kind, gain, direction, dt) {
    for (const s of kind.open) {
      const v = this.speed(kind, s, direction, dt), low = Math.log(45), cutoff = Math.log(260 * v ** 1.3);
      this.paint((x) => between(x, low, cutoff, 1.2), gain * v ** 4, s.pan);
    }
  }

  /** Gaps between rocks: hollow tones whose pitch follows the wind speed, with a long echo. */
  mountainWind(kind, gain, direction, dt) {
    const keep = 1 - 0.0567; // power falls 60 dB in about 2.8 s
    for (let n = 0; n < this.echo.length; n++) this.echo[n] *= keep;
    for (const s of kind.gaps) {
      const v = this.speed(kind, s, direction, dt);
      const pitch = Math.log(s.pitch * v ** 0.6) + 0.03 * s.wobble.next(), second = pitch + Math.log(2.1), low = Math.log(150), high = Math.log(900);
      const blows = clamp(0.6 + 0.5 * s.turn.next(), 0.05, 1.5) / (1 + Math.exp(-(v - 0.95) / 0.12));
      const tone = 1.7 * blows * blows;
      this.paint((x) => {
        const a = (x - pitch) / s.narrow, b = (x - second) / s.narrow;
        return tone * (Math.exp(-a * a) + 0.06 * Math.exp(-b * b)) + 0.0144 * between(x, low, high, 1);
      }, gain * v ** 5, s.pan, true);
    }
    for (let n = 0; n < this.echo.length; n++) this.knotPower[n] = this.echo[n] * this.knotWall[n];
    this.knotShared.fill(1 - this.params.width);
    this.lay(1, 1);
  }

  /** Leaves start moving above a certain speed, keep moving a little after a gust and brush in swishes. */
  forestWind(kind, gain, direction, dt) {
    for (const s of kind.trees) {
      const v = this.speed(kind, s, direction, dt);
      s.moving += (Math.max(v - 0.45, 0) - s.moving) * Math.min(1, this.dt / 0.5);
      const swish = Math.exp(2 * (0.22 * s.swish.next() + 0.2 * s.brush.next()));
      const wood = Math.log(220), crown = Math.log(900 * Math.sqrt(v / s.size)), low = Math.log(900), leaves = Math.log(2600 / Math.sqrt(s.size));
      this.paint((x) => 0.64 * between(x, wood, crown, 1) + 0.2 * between(x, low, leaves, 1.5), gain * s.moving ** 2.8 * swish, s.pan);
    }
  }

  /** Noise added from now on belongs to `layer`. */
  tapInto(layer) { this.tap = this.watched ? this.profile[layer] : undefined; }

  /** Flashes at random times; the thunder of each arrives as late as its distance demands. */
  storm(kind) {
    const { strikes, distance, power, lightning } = this.params;
    const cell = kind.cell.next();
    kind.wait -= (this.dt * strikes) / 60; // counted in flashes, so a new rate applies at once
    // whoever turns the thunder on hears some right away: it belongs to a flash from before
    const audible = this.volume.thunder > AUDIBLE, before = audible && !kind.heard;
    kind.heard = audible;
    if ((before || kind.wait <= 0) && (audible || lightning > 0)) {
      kind.wait = before ? uniform(0.1, 0.4) : clamp(-Math.log(1 - Math.random()), 0.1, 1.8);
      const strike = kind.ready ?? new Strike({
        waves: kind.waves, rate: this.rate / 8, brightness: this.params.brightness, distance: clamp(distance * 2 ** uniform(-0.6, 0.6), 0.25, 25), power: clamp(power * uniform(0.5, 1.4), 0.05, 1),
        pan: clamp(0.35 * cell + uniform(-0.45, 0.45), -0.9, 0.9),
      });
      if (!before && kind.strikes.some((s) => s.left > strike.wait)) { // two claps at once sound like surf: keep it for later
        Object.assign(kind, { ready: strike, wait: 0.04 });
        return this.roll(kind, audible);
      }
      kind.ready = undefined;
      kind.strikes.push(strike);
      if (before) strike.wait = Math.min(strike.wait, uniform(1.3, 2)); // time enough to compute it
      else this.flashes.push({ ...strike.flash, light: lightning, heard: audible });
    }
    this.roll(kind, audible);
  }

  /** Add the thunder of all strikes on their way. */
  roll(kind, audible) {
    const { width, brightness } = this.params, [left, right] = this.tail, size = HOP / 8, [nearLeft, nearRight] = kind.near;
    let rolling = false;
    this.tapInto("thunder");
    kind.strikes = kind.strikes.filter((strike) => {
      strike.pause = !strike.pause && strike.wait > 0.6; // while there's time, only work in every other block
      if (!strike.pause) strike.work.next();
      if (strike.wait > 0) { strike.wait -= this.dt; return true; }
      while (!strike.sound) strike.work.next();
      const { sound: [l, r], at } = strike;
      strike.at += size;
      if (strike.at + 2 >= l.length) return false;
      if (!audible) return true;
      const gain = 1.7 * this.volume.thunder * strike.loud * 2 ** (0.3 * brightness), same = (gain * (1 + width)) / 2, other = (gain * (1 - width)) / 2;
      if (!rolling) { nearLeft.fill(0); nearRight.fill(0); }
      rolling = true;
      let power = 0;
      for (let k = at ? 0 : 1; k < size + 3; k++) { // one sample before and two after are for the curve below
        const x = l[at + k - 1], y = r[at + k - 1];
        nearLeft[k] += same * x + other * y;
        nearRight[k] += same * y + other * x;
        if (k > 0 && k <= size) power += x * x + y * y;
      }
      if (this.tap) {
        const n = clamp(Math.round(strike.dull + (0.35 * at) / strike.rate), 0, kind.waves.length - 1), shape = (kind.shapes[n] ??= this.shape(kind.waves[n], strike.rate));
        for (let p = 0; p < POINTS; p++) this.tap[p] += ((gain * gain * power) / (2 * size)) * shape[p];
      }
      return true;
    });
    if (rolling) for (const [x, out] of [[nearLeft, left], [nearRight, right]]) {
      for (let k = 0; k < size; k++) { // smooth curve through the samples
        const a = x[k], b = x[k + 1], c = x[k + 2], d = x[k + 3], one = 0.5 * (c - a), two = a - 2.5 * b + 2 * c - 0.5 * d, three = 0.5 * (3 * (b - c) + d - a);
        for (let i = 0; i < 8; i++) {
          const t = i / 8;
          out[8 * k + i] += b + t * (one + t * (two + t * three));
        }
      }
    }
  }

  wind(kind, dt) {
    const { original, open, mountain, forest } = this.volume;
    kind.at = (kind.at + 1) % kind.past.length;
    kind.past[kind.at] = kind.tide.next(dt);
    const direction = clamp(kind.direction.next(), -1.5, 1.5);
    this.tapInto("mountain");
    if (mountain > AUDIBLE) this.mountainWind(kind, 0.012 * mountain ** 2, direction, dt);
    this.tapInto("forest");
    if (forest > AUDIBLE) this.forestWind(kind, 0.005 * forest ** 2, direction, dt);
    // mountains and forest carry a little open wind of their own
    const air = 0.006 * open ** 2 + 0.001 * (mountain ** 2 + forest ** 2);
    this.tapInto(open > AUDIBLE ? "open" : mountain > forest ? "mountain" : "forest");
    if (air > 0.006 * AUDIBLE ** 2) this.openWind(kind, air, direction, dt);
    // The wind speed at the lake for the picture, in m/s: the average of the gusts that are heard. The speed used for the sound never
    // drops below a floor, or calm air would be silent; without that floor, level 1 is a gale of 16 m/s. Wind too quiet to hear leaves the lake
    // alone. next(0) reads a tide without moving it.
    let gusts = 0, heard = 0;
    for (const [places, volume] of [[kind.trees, forest], [kind.gaps, mountain], [kind.open, open], [kind.sources, original]]) {
      if (volume <= AUDIBLE) continue;
      for (const s of places) {
        const delay = Math.round((4 + 2.5 * direction * s.pan) / this.dt), share = volume ** 2 / places.length;
        gusts += share * this.level(0.6 * kind.past[(kind.at - delay + kind.past.length) % kind.past.length] + 0.4 * s.local.next(0));
        heard += share;
      }
    }
    this.weather.wind = heard ? (16 * gusts * Math.min(1, 10 * Math.sqrt(heard))) / heard : 0;
    if (original <= AUDIBLE) return;
    this.tapInto("original");
    const gainDb = 20 * Math.log10(original);
    for (const s of kind.sources) {
      const delay = Math.round((4 + 2.5 * direction * s.pan) / this.dt);
      const shared = kind.past[(kind.at - delay + kind.past.length) % kind.past.length];
      const i = this.level(0.6 * shared + 0.4 * s.local.next(dt) + 0.05 * s.wander.next());
      const low = i + 0.1 * s.roar.next(), high = i + 0.12 * s.rustle.next();
      this.add(kind, low, high, gainDb + s.gain + 8 * (i - 0.75), s.tilt, s.pan + 0.15 * s.sway.next(), s.flutter.next(this.basis));
    }
  }

  /** The louder of the two levels sets the loudness, their ratio how many waves are of each type. */
  waves(kind, dt) {
    const { swell, breakers } = this.params;
    const gainDb = 20 * Math.log10(Math.max(this.volume.swell, this.volume.breakers));
    // pace stretches the calm and strong periods; single waves keep their real speed
    const tide = this.level(kind.tide.next(dt * this.params.pace));
    const far = kind.far, bed = 0.25 + 0.35 * tide;
    this.tapInto(swell > breakers ? "swell" : "breakers");
    this.add(kind, bed, bed, gainDb + far.gain, far.tilt, 0.3 * far.sway.next(), far.flutter.next(this.basis));
    const group = kind.groups.next();
    kind.beat = kind.period.next();
    kind.wait -= dt / this.params.spacing; // counted in waves, so a new spacing applies at once
    if (kind.wait <= 0) {
      const size = clamp(0.9 + 0.12 * group, 0.65, 1.1);
      const start = uniform(-0.8, 0.8);
      // a steady beat with small deviations
      kind.wait = clamp(1 + 0.08 * kind.beat + 0.07 * gauss(), 0.75, 1.3);
      kind.breakers.push({
        soft: Math.random() * (swell + breakers) < swell,
        age: 0, up: uniform(1.4, 2), crash: logUniform([0.25, 0.7]), down: logUniform([0.45, 0.9]), foam: logUniform([0.9, 1.9]),
        height: (0.5 + 0.5 * tide) * uniform(0.7, 1) * size, pan: start, travel: uniform(-0.12, 0.12),
        tilt: uniform(-3, 1), wash: uniform(-10, -5), flutter: new Flutter(kind.quick, this.dt),
      });
    }
    kind.breakers = kind.breakers.filter((w) => w.age < w.up + 6 * w.foam);
    for (const w of kind.breakers) {
      w.age += dt;
      const after = w.age - w.up, pan = w.pan + w.travel * w.age, flutter = w.flutter.next(this.basis);
      const loud = gainDb + 4 + 8 * (w.height - 0.75), h = w.height;
      // low build-up that tips over into the crash
      const hit = smoothstep(clamp(after / w.crash, 0, 1));
      this.tapInto(w.soft ? "swell" : "breakers");
      if (!w.soft) {
        this.breaker(kind, w, hit, after, loud, pan, flutter);
        continue;
      }
      const body = 0.4 * clamp(w.age / w.up, 0, 1) ** 2 * (1 - hit) + hit * Math.exp(-Math.max(0, after - w.crash) / w.down);
      this.add(kind, h, h, loud - 2 + 20 * Math.log10(body + 1e-3), w.tilt - 3 + 7 * hit, pan, flutter);
      if (after <= 0) continue;
      // water running back
      const wash = hit * Math.exp(-after / w.foam);
      this.add(kind, 0.6 * h, 0.6 * h, loud + w.wash + 20 * Math.log10(wash + 1e-3), w.tilt + 4, 0.7 * pan, flutter, 250 + 400 * after);
      this.bubble(kind, wash, after, 10 ** (loud / 20), pan, 0.7);
    }
  }

  /** Foam bursts all along the beach while the water runs back, and gurgles between the stones towards the end. */
  bubble(kind, wash, after, level, pan, foam) {
    const late = smoothstep(clamp(after / 1.5, 0, 1));
    this.scatter(kind.foam, 260 * wash, 0.036 * foam * level * wash, 0.7 * pan, 0.6, 0.5);
    this.scatter(kind.gurgle, 30 * Math.sqrt(wash) * late, 0.027 * level * Math.sqrt(wash) * late, 0.7 * pan, 0.5, 0.5);
  }

  /** One wave in clear stages: dark build-up, thump, bright crash, then water hissing back down the beach. */
  breaker(kind, w, hit, after, loud, pan, flutter) {
    const h = w.height, db = (x) => 20 * Math.log10(x + 1e-3);
    const rising = 0.35 * clamp(w.age / w.up, 0, 1) ** 3 * (1 - hit);
    this.add(kind, h, h, loud - 2 + db(rising), -14, pan, flutter);
    if (after <= 0) return;
    const crash = hit * Math.exp(-Math.max(0, after - w.crash) / (0.8 * w.down));
    const thump = hit * Math.exp(-Math.max(0, after - 0.5 * w.crash) / 0.35);
    const back = hit * Math.exp(-after / w.foam);
    this.add(kind, h, h, loud - 1 + db(crash), w.tilt + 3, pan, flutter);
    this.add(kind, 0.6 * h, 0.6 * h, loud + w.wash + db(back), w.tilt + 2, 0.7 * pan, flutter, 300 + 400 * after);
    this.bubble(kind, back, after, 10 ** (loud / 20), pan, 1);
    this.paint((x) => Math.exp(-(((x - Math.log(110)) / 0.7) ** 2)) / 6, 0.6 * h * thump * thump * 10 ** (loud / 10), 0.5 * pan);
  }

  /** Light rain is a few separate drops; the hiss of countless distant ones only builds up as it gets heavier. */
  rain(kind, dt) {
    // never stops completely
    const i = 0.05 + 0.95 * this.level(0.8 * kind.tide.next(dt) + 0.2 * kind.local.next(dt));
    // The rain rate for the picture, in mm per hour: about 2 for a few drops, 10 for steady rain and more than 50 for a cloudburst.
    this.weather.rain = 40 * i * LAYERS.rain.reduce((sum, layer) => sum + this.volume[layer] ** 2, 0) ** 0.75;
    const { distant } = this.volume;
    const bright = clamp((1 + this.params.brightness) / 2, 0, 1);
    this.tapInto("distant");
    if (distant > AUDIBLE) {
      // steadier than any wind, and made of drops even far away
      const low = Math.log(420), top = Math.log(2600 * (0.7 + 0.6 * i)), power = 0.0035 * distant ** 2 * i ** 1.5;
      for (const [pan, shimmer] of kind.sides) this.paint((x) => between(x, low, top, 0.9), power * Math.exp(0.12 * shimmer.next()), pan);
      this.scatter(kind.bright, 60 + 260 * i, 0.2 * distant * i ** 0.75, 0, 0.95, 0.75);
    }
    // more rain means more and louder drops; `size` is the loudness of a single drop
    const fall = (layer, bank, rate, size, variety) => {
      this.tapInto(layer);
      if (this.volume[layer] > AUDIBLE) this.scatter(bank, rate, this.volume[layer] * size * (0.4 + 0.6 * i) * Math.sqrt(rate), 0, 0.95, variety);
    };
    const rate = 12 + 140 * i;
    this.tapInto("drops");
    if (this.volume.drops > AUDIBLE) for (const [pan, shimmer] of kind.sides) this.paint((x) => between(x, Math.log(350), Math.log(2000), 0.9), 0.0006 * this.volume.drops ** 2 * i * Math.exp(0.12 * shimmer.next()), pan);
    fall("drops", kind.dark, rate * (1 - bright), 0.036, 0.6);
    fall("drops", kind.bright, rate * bright, 0.036, 0.6);
    fall("plinks", kind.plinks, 2 + 6 * i, 0.11, 0.4);
    fall("heavy", kind.heavy, 3 + 9 * i, 0.11, 0.4);
    for (const [layer, { low, high, share, each, variety, dark, bright: light }] of Object.entries(kind.surfaces)) {
      const level = this.volume[layer];
      if (level <= AUDIBLE) continue;
      this.tapInto(layer);
      const drum = each[0] + (each[1] - each[0]) * i, loudness = level * 0.23 * (0.4 + 0.6 * i);
      for (const [pan, shimmer] of kind.sides) this.paint((x) => between(x, low, high, 0.9), share * loudness ** 2 * Math.sqrt(i) * Math.exp(0.25 * shimmer.next()), pan);
      this.scatter(dark, drum * (1 - bright), loudness * Math.sqrt(1 - bright), 0, 0.95, variety);
      this.scatter(light, drum * bright, loudness * Math.sqrt(bright), 0, 0.95, variety);
    }
  }

  /** How the energy of `grain` is spread over the pitches of a profile. */
  shape(grain, rate = this.rate) {
    const { re, im } = this, shape = new Float32Array(POINTS);
    re.fill(0); im.fill(0);
    for (let i = 0; i < grain.length; i++) re[i & (N - 1)] += grain[i]; // folding what is longer keeps the values at whole bins
    this.transform();
    this.spectrum(shape, 0, 1, this.rate / rate);
    const sum = shape.reduce((a, b) => a + b, 0);
    return shape.map((v) => v / sum);
  }

  /** Scatter `rate` random grains per second around `pan`; `loudness` is their combined RMS level. */
  scatter(bank, rate, loudness, pan, spread, variety = 0.4) {
    if (rate < 0.5) return;
    const each = loudness * Math.sqrt(this.rate / rate) * 0.85, [left, right] = this.tail, { tap } = this;
    let n = Math.floor(rate * this.dt + Math.random());
    if (!n) return;
    // one of these jobs per block at most, or the start of a rainy mix would take slow phones too long
    if (!bank.grains.length || this.spare) this.spare = !bank.grow() && this.spare;
    if (tap && this.spare && bank.shaped < Math.min(6, bank.grains.length) && Math.random() < 0.1) { // the average of a few
      const shape = this.shape(bank.grains[bank.shaped++]);
      bank.shape = bank.shape?.map((v, p) => v + (shape[p] - v) / bank.shaped) ?? shape;
      this.spare = false;
    }
    let energy = 0;
    for (; n > 0; n--) {
      const grain = bank.pick();
      const amp = each * Math.exp(variety * clamp(gauss(), -2, 2));
      const angle = ((clamp((pan + uniform(-spread, spread)) * this.params.width, -1, 1) + 1) * Math.PI) / 4;
      const l = Math.SQRT2 * amp * Math.cos(angle), r = Math.SQRT2 * amp * Math.sin(angle);
      const start = Math.floor(Math.random() * HOP);
      energy += amp * amp;
      for (let i = 0; i < grain.length; i++) {
        const x = grain[i];
        left[start + i] += x * l;
        right[start + i] += x * r;
      }
    }
    if (tap && bank.shape) for (let p = 0; p < POINTS; p++) tap[p] += (energy / HOP) * bank.shape[p];
  }

  /**
   * Turn the collected power into noise. Left is `a` times a random number, right is `b` times the same one plus `c` times another
   * one: that gives both their power and what they share. The three are worked out at the knots, with straight lines in between.
   */
  hiss() {
    const { ll, rr, lr, re, im, knots, window, tail: [left, right] } = this;
    re.fill(0); im.fill(0);
    let a = 0, b = 0, c = 0, silent = true;
    gauss();
    let random = state; // from here on through the table in equal steps, which is faster
    const skip = (state >>> 16) | 1;
    for (let n = 0, k = 1; n < knots.length; n++) {
      const some = ll[n] > 0, a1 = some ? Math.sqrt(ll[n] / 2) : 0, b1 = some ? (lr[n] / ll[n]) * a1 : 0, c1 = some ? Math.sqrt(Math.max(0, rr[n] - (lr[n] * lr[n]) / ll[n]) / 2) : 0;
      const to = knots[n], size = to - k, da = (a1 - a) / size, db = (b1 - b) / size, dc = (c1 - c) / size;
      if (!some && a === 0) k = to;
      else silent = false;
      for (; k < to; k++) {
        const x = GAUSS[random & 65535], y = GAUSS[(random += skip) & 65535], u = GAUSS[(random += skip) & 65535], v = GAUSS[(random += skip) & 65535];
        random = (random + skip) & 65535;
        const lx = a * x, ly = a * y, rx = b * x + c * u, ry = b * y + c * v;
        re[k] = lx - ry; im[k] = ly + rx;
        re[N - k] = lx + ry; im[N - k] = rx - ly;
        a += da; b += db; c += dc;
      }
      a = a1; b = b1; c = c1;
    }
    ll.fill(0); rr.fill(0); lr.fill(0);
    if (silent) return;
    this.transform();
    for (let i = 0; i < N; i++) {
      const w = 0.5 * window[i];
      left[i] += re[i] * w;
      right[i] += im[i] * w;
    }
  }

  /** Compute the next 512 stereo samples into `this.out`. */
  next() {
    const { tail, out } = this;
    this.spare = true;
    for (const track of Object.values(this.tracks)) { track.copyWithin(0, HOP); track.fill(0, N - HOP); }
    const dt = this.dt * this.params.pace;
    for (const [name, layers] of Object.entries(LAYERS)) {
      const kind = this.kinds[name];
      for (const layer of layers) this.volume[layer] += (this.params[layer] * 10 ** ((BALANCE[layer] ?? 0) / 20) - this.volume[layer]) * Math.min(1, this.dt / 0.4);
      kind.tone.fill(0);
      kind.tint.forEach((drift, c) => {
        const amount = clamp(drift.next(), -2, 2) * kind.spread[c];
        for (let b = 0; b < BANDS; b++) kind.tone[b] += amount * this.basis[b][c];
      });
      if (name === "storm" && this.volume.thunder <= AUDIBLE) kind.heard = false;
      if (layers.some((layer) => this.volume[layer] > AUDIBLE) || (name === "storm" && (this.params.lightning > 0 || kind.strikes.length))) this[name](kind, name === "waves" ? this.dt : dt);
    }
    this.pause = !this.pause; // the windows overlap by half, so every other block brings new noise, with the power of both
    if (this.pause) this.hiss();
    // Limiter: one block of look-ahead, so the gain is already down when a loud drop arrives.
    let peak = 0;
    for (const channel of tail) {
      for (let i = 0; i < HOP; i++) {
        const v = channel[i];
        if (v > peak) peak = v;
        else if (-v > peak) peak = -v;
      }
    }
    peak *= MASTER;
    const from = this.limit;
    this.limit = Math.min(0.9 / Math.max(0.9, peak, this.heldPeak), from + (1 - from) * this.dt * 2);
    this.heldPeak = peak;
    for (let ch = 0; ch < 2; ch++) {
      const held = this.held[ch], now = out[ch], coming = tail[ch], slope = (this.limit - from) / HOP;
      for (let i = 0; i < HOP; i++) {
        now[i] = held[i] * (from + slope * i);
        held[i] = MASTER * coming[i];
      }
      coming.copyWithin(0, HOP);
      coming.fill(0, coming.length - HOP);
    }
    return out;
  }

  /** In-place inverse FFT (unscaled): left ends up in `re`, right in `im`. */
  transform() {
    const { re, im, cos, sin, swaps } = this;
    for (let n = 0; n < swaps.length; n += 2) {
      const i = swaps[n], j = swaps[n + 1];
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
    for (let a = 0; a < N; a += 4) { // the first two rounds need no multiplication
      const b = a + 1, c = a + 2, d = a + 3;
      const sr = re[a] + re[b], si = im[a] + im[b], dr = re[a] - re[b], di = im[a] - im[b];
      const tr = re[c] + re[d], ti = im[c] + im[d], er = re[c] - re[d], ei = im[c] - im[d];
      re[a] = sr + tr; im[a] = si + ti;
      re[b] = dr - ei; im[b] = di + er;
      re[c] = sr - tr; im[c] = si - ti;
      re[d] = dr + ei; im[d] = di - er;
    }
    for (let j = 0; j < 4; j++) { // one round on its own, because the number of rounds is odd
      const wr = cos[(j * N) / 8], wi = sin[(j * N) / 8];
      for (let a = j; a < N; a += 8) {
        const b = a + 4, xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
    for (let size = 32; size <= N; size <<= 2) { // two rounds at once save a quarter of the multiplications and half of the memory access
      const part = size >> 2, step = N / size;
      for (let j = 0; j < part; j++) {
        const at = j * step, wr = cos[at], wi = sin[at], vr = cos[2 * at], vi = sin[2 * at], ur = cos[3 * at], ui = sin[3 * at];
        for (let a = j; a < N; a += size) {
          const b = a + part, c = b + part, d = c + part;
          const ar = re[a], ai = im[a], bx = re[b], by = im[b], cx = re[c], cy = im[c], dx = re[d], dy = im[d];
          const br = bx * vr - by * vi, bi = bx * vi + by * vr, cr = cx * wr - cy * wi, ci = cx * wi + cy * wr, dr = dx * ur - dy * ui, di = dx * ui + dy * ur;
          const pr = ar + br, pi = ai + bi, mr = ar - br, mi = ai - bi, sr = cr + dr, si = ci + di, tr = cr - dr, ti = ci - di;
          re[a] = pr + sr; im[a] = pi + si;
          re[b] = mr - ti; im[b] = mi + tr;
          re[c] = pr - sr; im[c] = pi - si;
          re[d] = mr + ti; im[d] = mi - tr;
        }
      }
    }
  }
}
