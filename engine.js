// Endless wind, waves, rain, thunder and animals, synthesised from random numbers.
//
// Every 512 samples the engine sums the left/right power of all active sources at about 100 frequencies. For every
// second sum it draws random numbers with that stereo covariance and transforms them to audio. `model` holds the
// spectra (dB, by intensity and band), band fluctuations and stereo coherence measured from recordings.
//
// Every source has a place in metres: x to the right, y ahead, z up, the listener at the origin with the head `HEAD` above it.
// `way` tells what arrives from there. Two channels are made from it for loudspeakers (only loudness differs) or, with
// `params.ears`, for headphones: a measured head filters every direction (see `Ears`). `params.place` is where the listener
// is: 0 in front of everything, 1 in the middle with only the water ahead, 2 with everything around, the water too (see `at`).
// `params.background` makes what goes on without a pause louder or softer than the rest, in dB: the sounds in `STEADY` and the
// roar of the surf further off.
const N = 2048, HOP = 512, HALF = N / 2, BANDS = 32, LEVELS = 10, COMPS = 6, MODS = 12;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const uniform = (lo, hi) => lo + (hi - lo) * Math.random();
const any = (list) => list[Math.floor(list.length * Math.random())];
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

const HEAD = 1.6, SPEED = 343, HEAD_RADIUS = 0.0875; // m, m/s, m

/** The place `far` metres away over the ground at height `z`, seen from in front of it; `pan` is the sine of its direction (-1 left, 1 right). */
function spot(pan, far, z = 0) {
  return { x: far * pan, y: far * Math.sqrt(Math.max(0, 1 - pan * pan)), z, pan };
}

/**
 * Spreading takes 6 dB per doubling of the distance. From a cricket to a thunderstorm that would leave far sounds inaudible,
 * so this is the one compromise: the loss counted from 1 m is squeezed, the more the greater it is (`SOFT` dB sets how soon).
 * 1 means as loud as from `REFERENCE` metres.
 */
const SOFT = 30, REFERENCE = 30;
const squeezed = (metres) => SOFT * Math.log(1 + (20 * Math.log10(metres)) / SOFT);
const spread = (metres) => 10 ** ((squeezed(REFERENCE) - squeezed(Math.max(0.5, metres))) / 20);

// Absorption of sound by air after ISO 9613-1 at 15 °C, 70 % humidity and sea level.
const KELVIN = 288.15, WARMTH = KELVIN / 293.15;
const VAPOUR = 70 * 10 ** (-6.8346 * (273.16 / KELVIN) ** 1.261 + 4.6151); // water molecules in percent of all
const OXYGEN = 24 + (4.04e4 * VAPOUR * (0.02 + VAPOUR)) / (0.391 + VAPOUR); // relaxation pitches in Hz
const NITROGEN = WARMTH ** -0.5 * (9 + 280 * VAPOUR * Math.exp(-4.17 * (WARMTH ** (-1 / 3) - 1)));
const resonance = (strength, kelvin, relax, f) => (strength * Math.exp(-kelvin / KELVIN)) / (relax + (f * f) / relax);
/** dB per metre at the pitch `f`. */
const absorption = (f) => 8.686 * f * f * (1.84e-11 * Math.sqrt(WARMTH)
  + WARMTH ** -2.5 * (resonance(0.01275, 2239.1, OXYGEN, f) + resonance(0.1068, 3352, NITROGEN, f)));

// Absorption of sound by sea water after Francois and Garrison (1982) at 22 °C, salinity 35, pH 8 and 30 m depth, in dB
// per km: boric acid, magnesium sulfate and the water itself. That is next to nothing at these pitches. What dulls a far
// singer in shallow water is mostly the rough surface and the bottom, roughly more the higher the pitch: `ROUGH` dB per km
// and kHz, chosen by ear.
const SEA_SPEED = 1412 + 3.21 * 22 + 1.19 * 35 + 0.0167 * 30, ROUGH = 1;
const BORIC = 2.8 * 10 ** (4 - 1245 / 295), MAGNESIUM = 8.17 * 10 ** (8 - 1990 / 295); // relaxation pitches in kHz
const seaLoss = (f) => {
  const k = f / 1000, square = k * k;
  return ((8.86 / SEA_SPEED) * 10 ** (0.78 * 8 - 5) * BORIC * square) / (BORIC ** 2 + square)
    + (((21.44 * 35) / SEA_SPEED) * (1 + 0.025 * 22) * (1 - 1.37e-4 * 30) * MAGNESIUM * square) / (MAGNESIUM ** 2 + square)
    + (3.964e-4 - 1.146e-5 * 22 + 1.45e-7 * 22 ** 2 - 6.5e-10 * 22 ** 3) * square + ROUGH * k;
};

/**
 * The way from a place to the listener: how much arrives (`gain`), how late (`delay`, s), how much the ground and the things
 * around throw back on top, relative to the direct sound (`echo`), and what is left of the pitch `f` (`through`). Places
 * under ground level are in the sea (see `seaLoss`).
 */
function way({ x, y, z }) {
  const flat = Math.hypot(x, y), metres = Math.hypot(flat, z - HEAD);
  return {
    pan: flat ? x / flat : 0, turn: turnAt(Math.atan2(x, y), Math.atan2(z - HEAD, flat)), gain: spread(metres), delay: metres / SPEED, echo: Math.min(1.5, Math.sqrt(metres / 40)),
    through: z < 0 ? (f) => 10 ** ((-seaLoss(f) * metres) / 20000) : (f) => 10 ** ((-absorption(f) * metres) / 20),
  };
}

const COS = Float64Array.from({ length: N }, (_, i) => Math.cos((2 * Math.PI * i) / N));
const SIN = Float64Array.from({ length: N }, (_, i) => Math.sin((2 * Math.PI * i) / N));
const SWAPS = {};
/** Pairs of places whose bits are in reverse order, for a transform of `size`. */
function swapsFor(size) {
  const swaps = [];
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) swaps.push(i, j);
  }
  return Uint16Array.from(swaps);
}

/**
 * In-place inverse FFT (unscaled) of `re` and `im`, a power of two up to N long, and at least 16. With the two swapped,
 * `transform(im, re)`, it goes forwards.
 */
function transform(re, im) {
  const size = re.length, swaps = (SWAPS[size] ??= swapsFor(size));
  for (let n = 0; n < swaps.length; n += 2) {
    const i = swaps[n], j = swaps[n + 1];
    let t = re[i]; re[i] = re[j]; re[j] = t;
    t = im[i]; im[i] = im[j]; im[j] = t;
  }
  for (let a = 0; a < size; a += 4) { // the first two rounds need no multiplication
    const b = a + 1, c = a + 2, d = a + 3;
    const sr = re[a] + re[b], si = im[a] + im[b], dr = re[a] - re[b], di = im[a] - im[b];
    const tr = re[c] + re[d], ti = im[c] + im[d], er = re[c] - re[d], ei = im[c] - im[d];
    re[a] = sr + tr; im[a] = si + ti;
    re[b] = dr - ei; im[b] = di + er;
    re[c] = sr - tr; im[c] = si - ti;
    re[d] = dr + ei; im[d] = di - er;
  }
  const odd = Math.log2(size) % 2 === 1;
  for (let j = 0; odd && j < 4; j++) { // one round on its own, if the number of rounds is odd
    const wr = COS[(j * N) / 8], wi = SIN[(j * N) / 8];
    for (let a = j; a < size; a += 8) {
      const b = a + 4, xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
      re[b] = re[a] - xr; im[b] = im[a] - xi;
      re[a] += xr; im[a] += xi;
    }
  }
  for (let span = odd ? 32 : 16; span <= size; span <<= 2) { // two rounds at once save a quarter of the multiplications and half of the memory access
    const part = span >> 2, step = N / span;
    for (let j = 0; j < part; j++) {
      const at = j * step, wr = COS[at], wi = SIN[at], vr = COS[2 * at], vi = SIN[2 * at], ur = COS[3 * at], ui = SIN[3 * at];
      for (let a = j; a < size; a += span) {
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

// Directions from the head for headphones: every 7.5 degrees around (clockwise from ahead) and every 15 degrees up from 30
// below. A direction is one number, `turn`.
const AROUND = 48, RINGS = 9, RING = Math.PI / 12, LOWEST = -Math.PI / 6;
function turnAt(azimuth, elevation) {
  const ring = clamp(Math.round((elevation - LOWEST) / RING), 0, RINGS - 1);
  return ring * AROUND + (ring === RINGS - 1 ? 0 : (Math.round((azimuth * AROUND) / (2 * Math.PI)) % AROUND + AROUND) % AROUND);
}
/** Noise or drops at the ears' height or at `elevation`, from where `pan` is in front. */
const toward = (pan, elevation = 0) => ({ pan, turn: turnAt(Math.asin(clamp(pan, -1, 1)), elevation) });
/** An angle between -pi and pi. */
const wrap = (angle) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));

// The measured head that is worn, one of heads.json (see `load` in compare/ears.py for its format). Its levels are unpacked
// before they get here, because the audio thread of a browser has no `atob`.
const EAR = 0;
const headOf = ({ heads, ...grid }) => ({ ...grid, ...heads[EAR], db: Array.from(Int8Array.from(atob(heads[EAR].db), (c) => c.charCodeAt(0))) });
// Filters are designed on `DESIGN` points, `TAPS` of them are kept; `LATE` samples before both ears leave room for the delays.
const DESIGN = 512, TAPS = 96, LATE = 8, BLOCK = 2 * HOP;
/** Drops are filtered one by one and need less care, so only this much of each filter is used for them. */
const SHORT = 64;

/**
 * The measured head: each ear is minimum phase with the measured loudness, then delayed. For every `turn` there is that
 * `design` (all that noise needs), the impulse responses (`taps`, for drops) and their spectra on `BLOCK` points
 * (`spectrum`, for the buses). Each is made when first needed and kept.
 */
class Ears {
  constructor({ points: [low, high, count], elevations, azimuth, db_step: step, db, itd_us: itd }, rate) {
    Object.assign(this, { rate, elevations, azimuth, itd, points: count, designs: [], responses: [], spectra: [] });
    this.db = Float32Array.from(db, (v) => v * step);
    // between which of the points each bin lies; outside them the level stays at the end value
    this.at = Array.from({ length: DESIGN / 2 + 1 }, (_, k) => {
      const at = clamp((Math.log(Math.max(1, (k * rate) / DESIGN) / low) / Math.log(high / low)) * (count - 1), 0, count - 1.001);
      return [Math.floor(at), at % 1];
    });
    this.re = new Float64Array(DESIGN);
    this.im = new Float64Array(DESIGN);
    this.blockRe = new Float64Array(BLOCK);
    this.blockIm = new Float64Array(BLOCK);
  }
  /** The grid directions around `turn` and their shares. */
  around(turn) {
    const { elevations, azimuth } = this, ring = Math.round(360 / azimuth);
    const degrees = (turn % AROUND) * (360 / AROUND), up = clamp((Math.floor(turn / AROUND) * RING + LOWEST) * (180 / Math.PI), elevations[0], 90);
    const heights = [...elevations, 90], above = Math.max(1, heights.findIndex((h) => h >= up)), share = (up - heights[above - 1]) / (heights[above] - heights[above - 1]);
    const left = Math.floor(degrees / azimuth), turned = degrees / azimuth - left;
    return [[above - 1, 1 - share], [above, share]].flatMap(([row, part]) => (row === elevations.length
      ? [[row * ring, part]]
      : [[row * ring + left, part * (1 - turned)], [row * ring + ((left + 1) % ring), part * turned]]));
  }
  /** Level (natural logarithm) and minimum phase of each ear at the bins of `DESIGN`, and its delay in samples. */
  design(turn) {
    return (this.designs[turn] ??= this.make(turn));
  }
  make(turn) {
    const { re, im, at, points, rate } = this, n = DESIGN, half = n / 2;
    const level = [new Float32Array(points), new Float32Array(points)];
    let itd = 0;
    for (const [direction, share] of this.around(turn)) {
      if (!share) continue;
      itd += share * this.itd[direction];
      for (let ear = 0; ear < 2; ear++) for (let p = 0; p < points; p++) level[ear][p] += share * this.db[(2 * direction + ear) * points + p];
    }
    // minimum phase from the cepstrum of the levels; both ears share the transforms, as real and imaginary part
    for (let k = 0; k <= half; k++) {
      const [i, t] = at[k];
      for (let ear = 0; ear < 2; ear++) (ear ? im : re)[k] = (level[ear][i] + (level[ear][i + 1] - level[ear][i]) * t) * (Math.LN10 / 20) / n;
      re[(n - k) % n] = re[k];
      im[(n - k) % n] = im[k];
    }
    transform(re, im);
    for (let i = 1; i < half; i++) { re[i] *= 2; im[i] *= 2; }
    re.fill(0, half + 1);
    im.fill(0, half + 1);
    transform(im, re);
    const [ll, lp, rl, rp] = Array.from({ length: 4 }, () => new Float32Array(half + 1));
    for (let k = 0; k <= half; k++) {
      const j = (n - k) % n;
      ll[k] = (re[k] + re[j]) / 2; lp[k] = (im[k] - im[j]) / 2; rl[k] = (im[k] + im[j]) / 2; rp[k] = (re[j] - re[k]) / 2;
    }
    const [left, right] = [Math.max(itd, 0), Math.max(-itd, 0)].map((us) => LATE + us * 1e-6 * rate);
    return { ears: [{ level: ll, phase: lp, delay: left }, { level: rl, phase: rp, delay: right }] };
  }
  /** The impulse responses [left, right]. */
  taps(turn) {
    if (this.responses[turn]) return this.responses[turn];
    const { re, im } = this, n = DESIGN, half = n / 2, [l, r] = this.design(turn).ears;
    for (let k = 0; k <= half; k++) {
      const j = (n - k) % n, late = (-2 * Math.PI * k) / n, edge = k % half === 0; // at both ends the spectrum is real
      const left = Math.exp(l.level[k]) / n, right = Math.exp(r.level[k]) / n, x = l.phase[k] + late * l.delay, y = r.phase[k] + late * r.delay;
      const a = left * Math.cos(x), b = edge ? 0 : left * Math.sin(x), c = right * Math.cos(y), d = edge ? 0 : right * Math.sin(y);
      re[k] = a - d; im[k] = b + c;
      re[j] = a + d; im[j] = c - b;
    }
    transform(re, im);
    const taps = [new Float32Array(TAPS), new Float32Array(TAPS)];
    for (let i = 0; i < TAPS; i++) {
      const fade = i < TAPS - 32 ? 1 : 0.5 + 0.5 * Math.cos((Math.PI * (i - TAPS + 33)) / 33);
      taps[0][i] = fade * re[i];
      taps[1][i] = fade * im[i];
    }
    return (this.responses[turn] = taps);
  }
  /** Real and imaginary part of the left ear, then of the right one, at the bins of `BLOCK` up to half of it. */
  spectrum(turn) {
    if (this.spectra[turn]) return this.spectra[turn];
    const { blockRe: re, blockIm: im } = this, [left, right] = this.taps(turn);
    re.fill(0); im.fill(0);
    re.set(left); im.set(right);
    transform(im, re);
    const spectrum = Array.from({ length: 4 }, () => new Float64Array(HOP + 1)), [lr, li, rr, ri] = spectrum;
    for (let k = 0; k <= HOP; k++) {
      const j = (BLOCK - k) % BLOCK;
      lr[k] = (re[k] + re[j]) / 2; li[k] = (im[k] - im[j]) / 2;
      rr[k] = (im[k] + im[j]) / 2; ri[k] = (re[j] - re[k]) / 2;
    }
    return (this.spectra[turn] = spectrum);
  }
}

// The sphere as a head, which is enough for thunder: it has next to nothing above 2 kHz. Angles count from the axis of one
// ear (0: the source is right beside that ear).
const BETA = (2 * SPEED) / HEAD_RADIUS; // rad/s, the corner of the head's shadow
/** Gain at high pitches after Brown and Duda (1998): 2 beside the ear, 0.1 at 150 degrees. */
const alpha = (angle) => 1.05 + 0.95 * Math.cos(angle * 1.2);
/**
 * How alike the noise of a diffuse field is at ears 17.5 cm apart: sin(kd) / (kd) with the correction for the head in between
 * that Lindevald and Benade (1986) measured, as sin(2.2 kd) / (2.2 kd) / sqrt(1 + (0.5 kd)^4).
 */
function diffuse(pitch) {
  const kd = (2 * Math.PI * pitch * 2 * HEAD_RADIUS) / SPEED;
  return Math.sin(2.2 * kd) / (2.2 * kd) / Math.sqrt(1 + (0.5 * kd) ** 4);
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

/**
 * Gusts, with unit spread: three random walks which together have the measured spectrum of the wind near the ground (Kaimal
 * et al. 1972). Their memory goes with `seconds`, the height over the mean speed: strong wind changes faster, high up slower.
 */
class Gusts {
  constructor() { this.walks = [gauss(), gauss(), gauss()]; }
  next(seconds, dt) {
    let sum = 0;
    for (let n = 0; n < 3; n++) {
      const keep = Math.exp(-dt / (EDDIES[n][0] * seconds));
      this.walks[n] = this.walks[n] * keep + Math.sqrt(1 - keep * keep) * gauss();
      sum += EDDIES[n][1] * this.walks[n];
    }
    return sum;
  }
}
const EDDIES = [[0.15, 0.28], [1, 0.57], [7, 0.77]]; // memory in heights over speed, share
/** Mean wind in m/s by the level of the tide (0 to 1): from a gentle breeze to a near gale. */
const meanWind = (level) => 4 + 10 * level;
/**
 * Where the wind is heard: height of the eddies in m, turbulence intensity (spread of the speed over its mean, about
 * 1 / ln(height / roughness)). A gust reaches a whole wood bit by bit, so recordings swell and ebb far less than one point
 * does, but listeners prefer the livelier wind. `BOUGHS` is for what sways in it.
 */
const GRASS = [1.6, 0.2], CREST = [5, 0.15], CROWNS = [10, 0.3], BOUGHS = [10, 0.18];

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

/**
 * Different versions of a short sound. They're made one by one while they are needed, so that playing can start at once.
 * Later they are replaced one by one, with the chance `renew` whenever one could be, so that none is heard again and again.
 */
class Bank {
  constructor(make, count = 150, renew = 0.02) { Object.assign(this, { make, count, renew, grains: [], shape: undefined, shaped: 0 }); }
  /** Add one version: often while there are only a few, then over several seconds. Tells whether it did. */
  grow() {
    const { length } = this.grains, full = length >= this.count, due = length < 6 || Math.random() < (full ? this.renew : 0.2);
    if (due) this.grains[full ? Math.floor(Math.random() * length) : length] = this.make();
    return due;
  }
  pick() { return this.grains[Math.floor(Math.random() * this.grains.length)]; }
}

/** Fall speed (m/s) of a drop `d` mm across, after Atlas et al. (1973). */
const fallSpeed = (d) => 9.65 - 10.3 * Math.exp(-0.6 * d);

/** Drops between `from` and `to` mm that hit one m² in a second at `rain` mm/h: sizes after Marshall and Palmer (1948), times speed. */
function falling(rain, from, to) {
  const slope = 4.1 * rain ** -0.21, part = (s) => (Math.exp(-s * from) - Math.exp(-s * to)) / s;
  return 8000 * (9.65 * part(slope) - 10.3 * part(slope + 0.6));
}

/** A drop `size` mm across at `speed` m/s: the time it takes to hit (s, its size over its speed) and its energy of motion. */
const drop = (size, speed = fallSpeed(size)) => ({ size, contact: size / speed / 1000, energy: size ** 3 * speed ** 2 });
/** The sizes that are told apart. */
const DROPS = [[0.8, 1.4], [1.4, 2.2], [2.2, 3.4], [3.4, 5.5]].map(([from, to]) => ({ from, to, ...drop(Math.sqrt(from * to)) }));
/**
 * A big drop that gathered on a leaf higher up and fell 2 m: 4.5 mm. Air holds it back to 5.6 m/s, after
 * U = V sqrt(1 - exp(-2 g h / V²)) with V the speed of rain that size (Phillips and others 2018).
 */
const DRIP = drop(4.5, 5.6);

/**
 * Surfaces `a` by `b` metres, held at the edges. Mode (m, n) has r = hypot(m / a, n / b); a membrane rings at r times half the
 * speed of its waves (tension in N/m, mass in kg/m²), a plate at π / 2 r² sqrt(E h² / (12 (1 - 0.3²) density)).
 * `reach` is the r of a pitch.
 */
const membrane = (a, b, tension, mass) => {
  const half = Math.sqrt(tension / mass) / 2;
  return { a, b, pitch: (r) => half * r, reach: (f) => f / half };
};
const plate = (a, b, thickness, young, density) => {
  const k = (Math.PI / 2) * thickness * Math.sqrt(young / (10.92 * density));
  return { a, b, pitch: (r) => k * r * r, reach: (f) => Math.sqrt(f / k) };
};

/**
 * What drops hit. `knock`: the contact is noise up to `knock` / contact time Hz; it dies away within `fade` contact times.
 * `board` rings on with the loudness `body` between the pitches `heard`, each mode losing the share `loss` per radian.
 * `sizes`: how much boards differ. `bed`: countless drops further off as noise between two pitches and its share of the power.
 * `gain`: the loudness of the whole.
 *
 * A thin steel sheet instead loses 10 dB in about `ring` seconds at 1 kHz, sooner at higher pitches and at some places than at
 * others, but far later than wood or plastic would: that is what makes it sound like metal. The first touch of a drop is a
 * click up to high pitches, `snap` as loud as the knock. `faint`: how loud the countless drops further off are, which are
 * heard drop by drop, not as noise. `renew` as in `Bank`. `click` overrides the pitches of the click's upper edge. `attack`
 * is how many seconds the first contact takes to swell, if more than the contact itself. `spray`: how many small drops
 * follow within `span` seconds, as a drop runs apart and splashes back.
 */
const HIT = {
  ground: { knock: 0.65, fade: 9 },
  water: { knock: 0.3, fade: 6 },
  stone: { knock: 3, fade: 30 }, // hard and wet: a sharp splash
  tent: { gain: 0.222, knock: 0.8, fade: 8, board: membrane(1.2, 0.9, 120, 0.2), heard: [180, 1800], loss: 0.25, body: 0.8, bed: [280, 3000, 0.3] },
  roof: { gain: 0.225, knock: 0.42, fade: 10, board: plate(0.6, 1.5, 0.022, 1e10, 500), heard: [180, 1200], loss: 0.12, body: 0.9, bed: [200, 1400, 1.8] },
  metal: { gain: 0.181, knock: 0.48, fade: 7, board: plate(0.5, 0.4, 0.0006, 2e11, 7850), heard: [500, 7000], ring: 0.028, body: 1.5, snap: 0.9, faint: 5, renew: 0.003 },
  leaves: { gain: 0.178, knock: 1.1, fade: 8, board: plate(0.08, 0.05, 0.00025, 1e9, 900), sizes: [0.7, 1.4], heard: [300, 3000], loss: 0.3, body: 0.6, bed: [500, 3500, 3] },
  // A big drop moves the whole panel of the metal roof: a low thud that barely rings, 60 to 100 ms long, with a splash or
  // two after it. Recording 239939 has such thuds between 250 and 700 Hz; how hard they knock and ring is set by ear.
  panel: { knock: 0.45, fade: 24, attack: 0.001, spray: [1, 3], span: 0.06, board: plate(0.9, 0.7, 0.0006, 2e11, 7850), heard: [250, 700], ring: 0.02, body: 1.6, snap: 0.6, renew: 0.01 },
  // The thin, curved, damped steel of a car's roof and bonnet: a dull pock with hardly any ring. Single drops in recordings
  // 516044, 810478 and 79872 are strongest between 160 and 1250 Hz, with a short sharp first touch, and gone in 10 to 40 ms.
  car: { gain: 0.2, knock: 0.7, fade: 12, board: plate(0.9, 0.7, 0.0008, 2e11, 7850), heard: [130, 1500], ring: 0.014, body: 1.8, snap: 0.28, click: [3000, 7000], faint: 1.2, renew: 0.01 },
  // and its windows: a harder, higher, very short tick (recording 650775, and the window recordings below)
  carGlass: { knock: 1, fade: 9, board: plate(1.1, 0.7, 0.005, 7e10, 2500), heard: [700, 3800], ring: 0.006, body: 1.3, snap: 0.25, click: [4000, 8000], renew: 0.01 },
  // A window pane heard from inside: soft taps, strongest between 250 and 1500 Hz, each a first contact and a few small
  // splashes within 70 ms, over a dull low resonance of the pane (recordings 752101, 654435 and 872403)
  window: { gain: 0.2, knock: 0.5, fade: 22, attack: 0.0025, spray: [2, 6], span: 0.07, board: plate(0.6, 1.0, 0.004, 7e10, 2500), heard: [200, 1600], ring: 0.016, body: 1.3, faint: 1, renew: 0.01 },
  // the sheet metal sill under it, where big drops from the frame fall: a soft knock and its splashes that sound 50 to
  // 120 ms together, strongest between 250 and 1500 Hz (recordings 385159 and 102684)
  sill: { knock: 0.55, fade: 25, attack: 0.002, spray: [3, 7], span: 0.08, board: plate(0.2, 1.2, 0.0012, 7e10, 2700), heard: [250, 1800], ring: 0.028, body: 1.6, renew: 0.01 },
};

/** Noise between `low` and `high` Hz that rises within `attack` and dies away within `fade` seconds; 24 dB per octave above `high`, so no hiss. */
function splat(rate, low, high, fade, attack) {
  const pole = (f) => 1 - Math.exp((-2 * Math.PI * f) / rate), up = pole(high), down = pole(low);
  const out = new Float32Array(Math.min(N + HOP, Math.ceil(6 * fade * rate)));
  const rise = Math.exp(-1 / rate / attack), fall = Math.exp(-1 / rate / fade);
  let a = 0, b = 0, c = 0, d = 0, low1 = 0, late = 1, loud = 1;
  for (let i = 0; i < out.length; i++) {
    a += up * (gauss() - a);
    b += up * (a - b);
    c += up * (b - c);
    d += up * (c - d);
    low1 += down * (d - low1);
    out[i] = (d - low1) * (1 - late) * loud;
    late *= rise;
    loud *= fall;
  }
  return out;
}

/**
 * Makes a drop hitting `on` (see HIT): the knock of the contact, then what it sets ringing. The place decides which modes ring
 * (sin(π m x) sin(π n y)); a long contact leaves the high ones alone. `tone` shifts the knock, and what a sheet rings with. The
 * ring is cut off after `longest` samples.
 */
function struck(rate, on, { contact }, tone, longest = N + HOP) {
  const high = (on.knock * tone) / contact;
  const hit = () => {
    const knock = unit(splat(rate, high / 6, high, on.fade * contact * uniform(0.7, 1.4), contact));
    if (!on.board) return knock;
    const { a, b, pitch, reach } = on.board, size = on.sizes ? logUniform(on.sizes) : 1, x = Math.random(), y = Math.random();
    const ring = new Float32Array(longest), damped = on.ring && logUniform([0.6, 1.6]); // by this place
    let end = 0;
    for (let k = on.ring ? 24 : 10; k > 0; k--) { // some of the many modes, spread evenly by ear
      const r = reach(logUniform(on.heard) * size * size), angle = uniform(0, Math.PI / 2);
      const m = Math.max(1, Math.round(r * Math.cos(angle) * a)), n = Math.max(1, Math.round(r * Math.sin(angle) * b));
      const f = pitch(Math.hypot(m / a, n / b)) / (size * size);
      const decay = on.ring ? (1.15 * (f / 1000) ** 0.4) / (on.ring * damped * logUniform([0.6, 1.6])) : Math.PI * f * on.loss;
      const loud = (Math.sin(Math.PI * m * x) * Math.sin(Math.PI * n * y))
        / (1 + (on.ring ? ((f * contact) / (0.9 * tone)) ** 2 : (Math.PI * f * contact) ** 2));
      const step = (2 * Math.PI * f) / rate, die = Math.exp(-decay / rate), twice = 2 * die * Math.cos(step), square = die * die;
      const length = Math.min(ring.length, Math.ceil((5 / decay) * rate));
      let last = 0, now = loud * die * Math.sin(step);
      for (let i = 1; i < length; i++) {
        ring[i] += now;
        const next = twice * now - square * last;
        last = now;
        now = next;
      }
      end = Math.max(end, length);
    }
    if (end === ring.length) for (let i = 0, fade = end >> 2; i < fade; i++) ring[end - 1 - i] *= i / fade; // no click where it is cut off
    const sum = new Float32Array(Math.max(end, knock.length)), modes = unit(ring.subarray(0, end));
    sum.set(knock);
    for (let i = 0; i < end; i++) sum[i] += on.body * modes[i];
    if (on.snap) {
      const click = unit(splat(rate, 2500, logUniform(on.click ?? [6000, 16000]) * tone, logUniform([0.0008, 0.006]), 0.00003));
      for (let i = 0; i < click.length; i++) sum[i] += on.snap * click[i];
    }
    if (on.attack) for (let i = 0, late = 1, keep = Math.exp(-1 / rate / on.attack); i < sum.length; i++, late *= keep) sum[i] *= 1 - late;
    return unit(sum);
  };
  if (!on.spray) return hit;
  return () => {
    const out = new Float32Array(longest), first = hit(), [fewest, most] = on.spray;
    out.set(first.subarray(0, longest));
    let end = Math.min(first.length, longest);
    for (let k = fewest + Math.floor((most - fewest + 1) * Math.random()); k > 0; k--) { // each a short, soft splash of noise
      const one = unit(splat(rate, 250, logUniform([600, 1800]) * tone, logUniform([0.002, 0.008]), 0.001));
      const at = Math.round(rate * logUniform([0.008, on.span])), loud = logUniform([0.1, 0.4]), length = Math.min(one.length, longest - at);
      for (let i = 0; i < length; i++) out[at + i] += loud * one[i];
      end = Math.max(end, at + length);
    }
    if (end === longest) for (let i = 0; i < 400; i++) out[end - 1 - i] *= i / 400; // no click where it is cut off
    return unit(out.subarray(0, end));
  };
}

/** Samples of the longest grain, about 110 ms: the thuds of the metal roof and the drops on a window and its sill. */
const LONG = 5000;

/**
 * Makes a drop `size` mm across hitting wet asphalt or stone, after near drops of recordings in wet alleys and courtyards: a
 * faint first touch, a splash from about 0.7 to 5 kHz that swells within a few ms and trails off over 30 to 60 ms, and
 * the small droplets it throws up, which land one by one. The energy is spread over that time: a needle of a few ms would
 * make the limiter pull everything else down. `tone` shifts the pitches. The upper edges are set lower than recorded, by
 * hand, so that many drops don't hiss.
 */
function splashing(rate, { contact, size }, tone) {
  return () => {
    const out = new Float32Array(Math.ceil(0.07 * rate));
    const add = (at, loud, grain) => {
      for (let i = 0, from = Math.round(at * rate); i < grain.length && from + i < out.length; i++) out[from + i] += loud * grain[i];
    };
    add(0, 0.15, unit(splat(rate, 900, tone * Math.min(5000, 1.3 / contact), contact * uniform(1.5, 3), 0.0006)));
    // the water thrown up, and what trickles on
    const thrown = () => [tone * logUniform([400, 1100]), tone * logUniform([4000, 8000])];
    add(0.0005, 1, unit(splat(rate, ...thrown(), 0.005 * Math.sqrt(size) * logUniform([0.8, 1.4]), 0.003)));
    add(0.003, uniform(0.3, 0.55), unit(splat(rate, ...thrown(), uniform(0.008, 0.015), 0.005)));
    for (let n = Math.floor(uniform(2, 4 + 2 * size)); n > 0; n--) {
      add(uniform(0.008, 0.055), logUniform([0.08, 0.35]), unit(splat(rate, 1800, tone * logUniform([4500, 9000]), uniform(0.0004, 0.0012), 0.0002)));
    }
    // nothing solid rings here, so no thump: 12 dB per octave below 150 Hz
    const pole = 1 - Math.exp((-2 * Math.PI * 150) / rate);
    for (let n = 0; n < 2; n++) for (let i = 0, low = 0; i < out.length; i++) out[i] -= low += pole * (out[i] - low);
    return unit(out);
  };
}

/** Makes a faint drop further off on wet paving: only the splash is left of it. */
function patter(rate, tone) {
  return () => unit(splat(rate, tone * logUniform([300, 1000]), tone * logUniform([2000, 4500]), logUniform([0.0025, 0.007]), 0.0015));
}

/**
 * Makes the air bubbles that a drop `size` mm across drags under water. A bubble rings at Minnaert's pitch, 3.26 m/s over its
 * radius, and dies away and rises in pitch as van den Doel (2005) gives it. Only radii from 1.2 mm (up to 2.7 kHz) are kept,
 * set by hand: under water big drops also leave bubbles that ring at up to 10 kHz, and drops of about 1 mm at 15 kHz
 * (Medwin and others 1992).
 */
function plunk(rate, size) {
  return () => {
    const radius = logUniform([0.0012, 0.00075 * size]), pitch = 3.26 / radius, die = 0.13 / radius + 0.0072 * radius ** -1.5;
    const out = new Float32Array(Math.min(N + HOP, Math.ceil((6 / die) * rate)));
    for (let i = 0; i < out.length; i++) {
      const t = i / rate;
      out[i] = Math.sin(2 * Math.PI * pitch * t * (1 + 0.05 * die * t)) * (1 - Math.exp(-t / 0.0007)) * Math.exp(-die * t);
    }
    const weight = radius / 0.0015; // a bigger bubble is louder
    return unit(out).map((v) => v * weight);
  };
}

/**
 * Makes bursting foam: short rings of fixed pitch; low ones are longer and louder. They die away several times faster than
 * single bubbles would (van den Doel 2005): the softer highs are taste.
 */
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

/**
 * One bubble of a stream, its radius between `small` and `large` metres: it rings at Minnaert's pitch, 3.26 m/s over the
 * radius, and dies away 1.3 to 3 times as fast as van den Doel (2005) gives it. That is set by hand: the few single bubbles
 * that can be measured in recordings ring about 1.4 times as long, but long ringing sounds like lasers. A bigger one is
 * louder. In real streams the pitch of most bubbles stays within a tenth of an octave, and only a few close to the surface
 * rise. With every one rising it sounds like lasers, too.
 */
function babble(rate, [small, large]) {
  return () => {
    const radius = logUniform([small, large]), pitch = 3.26 / radius, die = uniform(1.3, 3) * (0.13 / radius + 0.0072 * radius ** -1.5);
    const rise = (Math.random() < 0.15 ? uniform(0.01, 0.05) : uniform(-0.012, 0.012)) * die, length = Math.min(N + HOP, Math.ceil((5 / die) * rate));
    const out = new Float32Array(length);
    const step = Math.exp(-die / rate), onset = Math.exp(-1 / rate / 0.0007);
    let loud = 1, late = 1;
    for (let i = 0; i < length; i++) {
      const t = i / rate, end = Math.min(1, (5 * (length - i)) / length); // no click where a long one is cut off
      out[i] = sine(pitch * t * (1 + rise * t)) * (1 - late) * loud * end;
      loud *= step;
      late *= onset;
    }
    const weight = (radius / 0.003) ** 1.2;
    return unit(out).map((v) => v * weight);
  };
}

/**
 * A new crackle of burning wood from the measured ones of one kind (measure_fire.py): short tones that die away, five
 * numbers each, sorted by colour. Every tone of one of them is drawn part of the way to the tone of a neighbour that is
 * closest in pitch and time, and the whole comes out a bit higher or lower (`pitch`) and longer or shorter (`stretch`).
 * Each tone varies a little on its own, so that no two crackles are alike. Above 9 kHz it is turned down, softer than
 * recorded, set by hand. The peak of the result is 1.
 */
function splinter(rate, events, pitch = 1, stretch = 1) {
  const i = Math.floor(Math.random() * events.length);
  const a = events[i], b = events[clamp(i + (Math.random() < 0.5 ? -1 : 1) * (1 + Math.floor(3 * Math.random())), 0, events.length - 1)];
  const part = 0.5 * Math.random(), higher = pitch * Math.exp(0.1 * gauss()), longer = stretch * Math.exp(0.15 * gauss());
  const perSample = rate / 44100; // the tones are measured at this rate
  const out = new Float32Array(N);
  let end = 0;
  for (let k = 0; k < a.length; k += 5) {
    let start = a[k], f = a[k + 1], tau = Math.abs(a[k + 2]), loud = a[k + 3];
    let near = 2, like = -1;
    for (let m = 0; m < b.length; m += 5) {
      const d = (Math.log(f / b[m + 1]) / 0.3) ** 2 + ((start - b[m]) / 130) ** 2;
      if (d < near) { near = d; like = m; }
    }
    if (like >= 0) {
      start += part * (b[like] - start);
      f *= (b[like + 1] / f) ** part;
      tau *= (Math.abs(b[like + 2]) / tau) ** part;
      loud *= (b[like + 3] / loud) ** part;
    }
    f *= higher * Math.exp(0.03 * gauss());
    const long = Math.max(1, tau * longer * perSample);
    // what follows the onset comes sooner or later, the onset itself stays as sharp as it is
    const from = Math.round((start > 50 ? 50 + (start - 50) * longer * Math.exp(0.08 * gauss()) : start) * perSample);
    const length = Math.min(Math.ceil(5 * long), N - from);
    if (length <= 0 || f > 0.45 * rate) continue;
    const step = (2 * Math.PI * f) / rate, die = Math.exp(-1 / long), cos = die * Math.cos(step), sin = die * Math.sin(step);
    const slow = Math.exp(-1 / (a[k + 2] < 0 ? 0.4 * long : 1.3 * perSample));
    const phase = (a[k + 4] * Math.PI) / 32 + 0.3 * gauss();
    const size = (loud * Math.exp(0.2 * gauss())) / Math.sqrt(1 + (f / 9000) ** 4);
    let x = size * Math.cos(phase), y = size * Math.sin(phase), late = Math.sqrt(slow);
    for (let n = 0; n < length; n++) {
      out[from + n] += x * (1 - late);
      const next = x * cos - y * sin;
      y = x * sin + y * cos;
      x = next;
      late *= slow;
    }
    end = Math.max(end, from + length);
  }
  let peak = 0;
  for (let n = 0; n < end; n++) peak = Math.max(peak, Math.abs(out[n]));
  const grain = out.subarray(0, end);
  for (let n = 0; n < end; n++) grain[n] /= peak;
  return grain;
}

/** How often each kind of crackle comes: as sorted from recordings, but with fewer of the bright ticks and more of the low knocks, set by hand. */
const CRACKLES = { tick: 0.2, click: 0.23, knock: 0.12, snap: 0.21, crunch: 0.19, spit: 0.05 };

/** How loud crackles are, in dB from all but the loudest hundredth: [share of them that is quieter, level] as in the recordings. */
const LOUDNESS = [[0, -34], [0.05, -28], [0.25, -24], [0.5, -19.5], [0.75, -13.5], [0.9, -6], [0.95, -2], [0.99, 0.5], [1, 3]];

/** Radius classes of the bubbles in a stream, in metres. The smallest ones, above 3 kHz, blur into the splashing. */
const BUBBLES = [[0.0012, 0.0018], [0.0018, 0.0027], [0.0027, 0.004], [0.004, 0.0058], [0.0058, 0.0085]];
const SPLASH = 0.01; // how loud the splashing between the bubbles is
const CRACK = 0.45; // the peak of a crackle that only a hundredth are louder than, at full level, set by hand
/** Where the water of the brook gurgles: pan and metres away. */
const BROOK = [[-0.75, 9], [-0.3, 4.5], [0.2, 4], [0.7, 7]];
const HEARTH = [0.3, 2.5, 0.3]; // the campfire: pan, metres away, height

/** How crooked a lightning channel is: its pieces turn by about 16 degrees from one to the next (Hill 1968). */
const ROUGH_BOLT = 0.08;

/** Random crooked line from `a` to `b` (points in km), made by shifting the middle of ever shorter pieces. */
function crooked(a, b, rough = 0.16) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  if (length < 0.04) return [a];
  const middle = a.map((v, i) => (v + b[i]) / 2 + rough * length * 0.6 * gauss());
  return [...crooked(a, middle, rough), ...crooked(middle, b, rough)];
}

// Thunder and the red deer are drawn anew every time from what recordings are like on the whole (see measure_traces.py):
// typical values, how widely they spread and how they change together. The sound of either is told by how much power each
// band of pitches holds over time. The bands overlap, so that their powers add up, and are spaced evenly on `scale`.
const THUNDER = { low: 25, high: 8000, count: 18, scale: Math.log };
const ROARS = { low: 60, high: 8000, count: 24, scale: (f) => Math.log(1 + f / 300) };
/** Where a stag's throat rings, as multiples of the spacing: the first six as measured (Fitch and Reby 2001), then a tube closed at one end. */
const TRACT = [0.74, 1.45, 2.0, 3.26, 4.6, 5.74, 6.5, 7.5, 8.5, 9.5, 10.5, 11.5, 12.5, 13.5];
// how much each resonance rings in dB, before `rings`
const PEAK = 16;
// how much more than traced the colour below 2 kHz wanders: the traces, a value every 100 ms, lose part of it
const WANDER = 1.6;
// the share of noise that trees and echo leave at least, in each group of four bands from the lowest, of a stag 500 m
// away or farther: the folds alone would leave the gaps between the partials far emptier than recordings have them
const AMONG_TREES = [0.008, 0.045, 0.1, 0.35, 0.45, 0.45];
const THUNDER_PITCHES = Array.from({ length: THUNDER.count }, (_, b) => THUNDER.low * (THUNDER.high / THUNDER.low) ** ((b + 0.5) / THUNDER.count));


/** The share of the band `band` in the pitch `f`. */
function share({ low, high, count, scale }, band, f) {
  if (f <= 0.8 * low || f >= 1.05 * high) return 0;
  const at = clamp(((scale(f) - scale(low)) / (scale(high) - scale(low))) * count - 0.5, 0, count - 1);
  return Math.max(0, 1 - Math.abs(at - band));
}

/** The bins of a transform of `size` at `rate` that belong to each band, with their shares. */
function binsOf(rate, bands, size) {
  return (bands[`${rate}/${size}`] ??= Array.from({ length: bands.count }, (_, b) => {
    const list = [];
    let sum = 0;
    for (let k = 1; k < size / 2; k++) {
      const part = share(bands, b, (k * rate) / size);
      if (part > 0) { list.push(k, part); sum += part; }
    }
    return { list, sum };
  }));
}

/**
 * What thunder is made of. Below about 1 kHz: many pressure jumps in clusters, each a part of the channel and its echoes, so
 * dense that they merge into a roll, with no noise under them, which sounded like wind. Above: smooth noise that sinks with
 * the claps, as single jumps sounded like crackling there. How the clusters come at 0.3 km and at 3 km and farther (between,
 * evenly in ln of the distance), set by ear: `clusters` per second and how far their strengths `spread` (ln); how `long`
 * one lasts in s and how far its echoes are apart, as a `gap` in parts of that; what a clap that starts suddenly adds, in
 * seconds of the sound at that moment (`burst`).
 */
const GRAIN = {
  near: { clusters: 150, spread: 0.5, long: 0.05, gap: 0.3, burst: 0.018 },
  far: { clusters: 200, spread: 0.5, long: 0.06, gap: 0.3, burst: 0.03 },
};
/** The share of noise in each band: none below 1 kHz, all above 1.5 kHz; the rest are jumps. */
const NOISY = (b) => clamp((THUNDER_PITCHES[b] - 800) / 500, 0, 1);
/** 0 within 1 km of a strike, 1 from 3 km on: how far the edges of claps are rounded by the air and its eddies on the way. */
const rounding = (km) => smoothstep(clamp((km - 1) / 2, 0, 1));
/** The corner of the low-pass that takes the highs off strikes from 3 km on, in Hz. A lower one also takes middle pitches that recordings have. */
const AIR = 1300;
/** A jump up and, this many seconds later at the middle of many, the jump back down (ln of the spread after it). */
const WIDTH = [0.0023, 0.7];
/**
 * A resonance that lets the band `b` through, run twice over: {b0, a1, a2} of each run, `gain` that brings noise or jumps of
 * unit power to unit power again, and its `response` to a single jump.
 */
function bandFilter(rate, b) {
  const w = (2 * Math.PI * THUNDER_PITCHES[b]) / rate, alpha = Math.sin(w) / 4; // Q = 2
  const b0 = alpha / (1 + alpha), a1 = (-2 * Math.cos(w)) / (1 + alpha), a2 = (1 - alpha) / (1 + alpha);
  const response = new Float32Array(N);
  let x2 = 0, x1 = 0, y1 = 0, y2 = 0, v1 = 0, v2 = 0, sum = 0;
  for (let i = 0; i < 8 * N; i++) {
    const x = i ? 0 : 1, y = b0 * (x - x2) - a1 * y1 - a2 * y2, v = b0 * (y - y2) - a1 * v1 - a2 * v2;
    x2 = x1; x1 = x; y2 = y1; y1 = y; v2 = v1; v1 = v;
    sum += v * v;
    if (i < N) response[i] = v;
  }
  return { b0, a1, a2, gain: 1 / Math.sqrt(sum), response };
}

/**
 * The shortest sound with `energy[b]` in every band: all of it as early as its spectrum allows (minimum phase), which is how
 * a shock front and the pulse of a voice arrive. Made with the cepstrum: the logarithm of the spectrum, folded to one side.
 */
function impulse(rate, bands, energy, size) {
  const re = new Float64Array(size), im = new Float64Array(size), half = size / 2, bins = binsOf(rate, bands, size);
  for (let b = 0; b < bands.count; b++) {
    const { list, sum } = bins[b];
    for (let n = 0; n < list.length; n += 2) re[list[n]] += (list[n + 1] * energy[b] * half) / sum;
  }
  let most = 1e-20;
  for (let k = 0; k <= half; k++) most = Math.max(most, re[k]);
  for (let k = 0; k <= half; k++) re[k] = 0.5 * Math.log(re[k] + 1e-6 * most);
  for (let k = 1; k < half; k++) re[size - k] = re[k];
  transform(re, im);
  for (let k = 0; k < size; k++) {
    re[k] *= (k === 0 || k === half ? 1 : k < half ? 2 : 0) / size;
    im[k] = 0;
  }
  transform(im, re);
  for (let k = 0; k < size; k++) {
    const gain = Math.exp(re[k]), angle = im[k];
    re[k] = gain * Math.cos(angle);
    im[k] = gain * Math.sin(angle);
  }
  transform(re, im);
  return Float32Array.from({ length: size }, (_, i) => (re[i] / size) * Math.min(1, (size - i) / half));
}

/** A random value around [typical, spread], at most two spreads off. */
const draw = ([typical, spread]) => typical + spread * clamp(gauss(), -2, 2);
/** `mean` with a random amount of each of the `ways` in which recordings differ from it, so that what goes together stays so. */
function varied(mean, ways) {
  const amounts = ways.map(() => clamp(gauss(), -1.7, 1.7));
  return mean.map((v, i) => ways.reduce((v, way, k) => v + amounts[k] * way[i], v));
}
/** The value at `x` on straight lines through `ys` at the rising `xs`. */
function along(xs, ys, x) {
  let k = 1;
  while (k < xs.length - 1 && xs[k] < x) k++;
  return ys[k - 1] + (ys[k] - ys[k - 1]) * clamp((x - xs[k - 1]) / (xs[k] - xs[k - 1]), 0, 1);
}
/** A slow random walk with unit spread: of every step the share `memory` is left in the next. */
function walk(memory) {
  let value = gauss();
  return () => (value = memory * value + Math.sqrt(1 - memory * memory) * gauss());
}

const BIN = 0.01, LONGEST = 28; // how finely the arrivals of a bolt are counted, and how long a strike can last, both in s
// How long the recorded strikes from 3 km on last, in s: five of nine roll on for the whole 28 s, the others 11 to 16 s.
const FAR_LASTING = [11, 11, 15, 16, 27, 28, 28, 28, 28];

/**
 * How long the sound of the bolt's `lines` ([points in km, loudness]) takes to arrive, and how much power of it comes in
 * every `BIN` after that. All of the bolt sounds at once, so each piece is heard after its distance; it is weaker the farther
 * it is, and weaker end on than from the side.
 */
function arrivals(lines) {
  const pieces = [];
  let nearest = Infinity;
  for (const [points, loud] of lines) {
    for (let i = 1; i < points.length; i++) {
      const [ax, ay, az] = points[i - 1], [bx, by, bz] = points[i];
      const x = (ax + bx) / 2, y = (ay + by) / 2, z = (az + bz) / 2, long = Math.hypot(bx - ax, by - ay, bz - az), far = Math.hypot(x, y, z);
      const end = (x * (bx - ax) + y * (by - ay) + z * (bz - az)) / (far * long);
      pieces.push(far, ((loud * (1.15 - end * end)) / far) ** 2 * long);
      nearest = Math.min(nearest, far);
    }
  }
  const delay = (1000 * nearest) / SPEED, heard = new Float64Array(Math.round(LONGEST / BIN));
  for (let i = 0; i < pieces.length; i += 2) {
    const n = Math.floor(((1000 * pieces[i]) / SPEED - delay) / BIN);
    if (n < heard.length) heard[n] += pieces[i + 1];
  }
  return { delay, heard };
}

/**
 * A strike that was never heard, as steps {from, to (s), power per band} and sharp rises {step, hard from 0 to 1}, with 0 dB
 * in its loudest second. `heard` are the arrivals of its bolt: they decide how long it lasts, when it is loudest, whether it
 * is over quickly or rolls on, and when the claps come. How loud strikes are on the whole that long after, how much the claps
 * stand out, their colours and how fast each pitch dies away are as in recordings.
 */
function compose(model, { distance, power, brightness, inCloud, heard }) {
  // the recordings are of strikes up to 7 km away; beyond that the air takes more high pitches, a fifth of what it would
  // take from a quiet sound, as loud sound keeps making them anew on its way
  const km = clamp(distance, 0.3, 7), near = Math.log(km / 2), deeper = clamp(2 * (power - 0.5), -1, 1), top = THUNDER.count - 1;
  const tilted = (levels) => THUNDER_PITCHES.map((f, b) => {
    const at = clamp(b + deeper, 0, top), low = Math.floor(at), part = at - low;
    // and a little more bass than the middle of the recordings has, many of which were made with small microphones
    const boost = f < 150 ? 5 : 0;
    return levels[low] * (1 - part) + levels[Math.min(top, low + 1)] * part + boost - 0.2 * absorption(f) * 1000 * Math.max(0, distance - 7) + 3 * brightness * Math.log2(f / 300);
  });

  // A far strike often rolls on longer than its bolt alone lets it, by echoes off hills and clouds: from 3 km on it is as
  // long as one of the recorded ones, the arrivals drawn out to that, and from 2 to 3 km now and then.
  if (Math.random() < km - 2) {
    let end = heard.length - 1;
    while (end > 0 && !heard[end]) end--;
    const stretch = (Math.min(LONGEST, any(FAR_LASTING) + uniform(-1, 1)) - 3) / (end * BIN);
    if (stretch > 1) {
      const drawn = new Float64Array(heard.length);
      for (let i = 0; i <= end; i++) drawn[Math.min(drawn.length - 1, Math.floor(i * stretch))] += heard[i];
      heard = drawn;
    }
  }

  // what arrives within `wide` bins around the bin `i`
  const sums = new Float64Array(heard.length + 1);
  for (let i = 0; i < heard.length; i++) sums[i + 1] = sums[i] + heard[i];
  const around = (i, wide) => sums[clamp(i + wide, 0, heard.length)] - sums[clamp(i - wide, 0, heard.length)];
  let last = heard.length - 1, peak = 0;
  while (last > 0 && !heard[last]) last--;
  for (let i = 1; i <= last; i++) if (around(i, 50) > around(peak, 50)) peak = i;
  const lead = Math.max(0.05, peak * BIN), most = around(peak, 50), seconds = Math.min(LONGEST, last * BIN + 3);

  const roll = model.roll.map((v, k) => Math.min(v + model.rollByKm[k] * near, -2.5 * Math.log(1 + 2 * model.knots[k])));
  // Recorded strikes fade on the whole as `roll` says. This one is louder or weaker by as much as its bolt is, against how a
  // second of a typical bolt that far away is heard that long after its loudest.
  const level = (t) => {
    const now = 10 * Math.log10(around(Math.round(t / BIN), 50) / most + 1e-9);
    if (t < lead) return Math.max(-25, now);
    const usual = -7 * Math.log1p((1.7 * (t - lead)) / Math.sqrt(km));
    // Stretched, and near strikes a little up, so that these come in the two recorded kinds in their recorded shares, over
    // in a few seconds or rolling on: the bolt decides which. It comes in over the first second.
    const more = 1 + 3 * clamp((1.6 - km) / 1.3, 0, 1);
    return along(model.knots, roll, t - lead) + Math.min(1, t - lead) * clamp(1.8 * (now - usual + more), -8, 16);
  };
  const background = (t) => level(t) - model.under - 3;

  // What arrives `t` seconds after the first sound has come that much farther, and is the duller for it, as measured moment by
  // moment in recordings. The way is told in steps of half a second.
  const own = varied(model.colour, model.colours).map((v, b) => v + model.colourByKm[b] * near), heres = [];
  const colourAt = (t) => (heres[Math.floor(2 * t)] ??= (() => {
    const way = Math.log(1 + (0.343 * (Math.floor(2 * t) / 2 + 0.25)) / km);
    const levels = own.map((v, b) => v + model.colourByWay[b] * way);
    return { levels, shares: unitPower(tilted(levels)) };
  })());
  // Claps fall off the faster the higher their pitch; in one strike all of them about alike, yet each in its own time. Twice
  // as fast as measured on each clap alone, which includes what the claps around it add: only then do they stand apart as in
  // recordings.
  const faster = 2 * Math.exp(model.decays * clamp(gauss(), -2, 2)), fades = model.decay.map((d) => (d * faster * Math.LN10) / 10);
  const clap = (at, rise) => ({
    at, rise: Math.max(clamp(rise, 0.005, 0.6) * (inCloud ? 5 : 1), 0.12 * rounding(distance)), quick: Math.exp(0.7 * gauss()),
    colour: tilted(varied(model.clap, model.claps).map((v, b) => v + colourAt(at).levels[b])),
  });
  const rise = ([base, slope, spread], z) => Math.exp(base + slope * near + spread * z);

  // Where the arrivals of 50 ms stand out of those around them there is a clap. The most prominent come first, none closer
  // than 0.12 s to another.
  const found = [];
  for (let i = 6; i <= last; i++) {
    const here = around(i, 3);
    let highest = here > 0;
    for (let k = -6; highest && k <= 6; k++) highest = around(i + k, 3) <= here;
    if (!highest) continue;
    const others = Array.from({ length: 15 }, (_, k) => around(i + 10 * (k - 7), 3)).sort((a, b) => a - b);
    found.push([i * BIN, 10 * Math.log10(here / Math.max(others[7], here / 1000))]);
  }
  found.sort((a, b) => b[1] - a[1]);
  const times = [[lead < 0.6 ? lead : 0.05, Infinity]];
  for (const [t, stands] of found) if (stands >= 1 && times.every(([u]) => Math.abs(t - u) >= 0.12)) times.push([t, stands]);
  times.sort((a, b) => a[0] - b[0]);
  // where the bolt leaves a gap, smaller claps fill it, as echoes and branches too small to count would
  for (let n = times.length - 1; n >= 0; n--) {
    const next = n + 1 < times.length ? times[n + 1][0] : seconds - 1.5;
    for (let t = times[n][0]; next - t > 0.38;) {
      t += clamp(Math.exp(Math.log(0.27) + 0.6 * gauss()), 0.12, 0.9);
      if (t < next - 0.12) times.push([t, uniform(-2, 1)]);
    }
  }
  times.sort((a, b) => b[1] - a[1]);
  // How loud they are is as in recordings, the more prominent in the bolt the louder; 3 dB more than measured, as many
  // faint ones lie under others and are not heard. The first is the hit: of what recordings have there, the harder half, and
  // 4 dB on top.
  const [base, slope, spread] = model.over;
  const strengths = times.slice(1).map(() => clamp(gauss(), -2, 2.5)).sort((a, b) => b - a);
  const claps = times.map(([t, stands], n) => {
    if (!n) return Object.assign(clap(t, rise(model.strikes, -Math.abs(clamp(gauss(), -2, 2)))), { level: model.first[0] + 4 + Math.abs(clamp(gauss(), -2, 2)) * model.first[1] - (inCloud ? 6 : 0) });
    return Object.assign(clap(t, rise(model.rise, clamp(gauss(), -2, 1))), { level: background(t) + base + 3 + slope * Math.log1p(t) + spread * strengths[n - 1] });
  });
  const first = claps[0];
  claps.sort((a, b) => a.at - b.at);
  for (const c of claps) Object.assign(c, { height: Math.max(0, 10 ** (Math.min(c.level, first.level) / 10) - 10 ** (background(c.at) / 10)), shares: unitPower(c.colour) });

  // steps: fine around the sharpest rises, which get a front, else longer the later
  // the claps with a sudden start break up: each adds clusters worth this many seconds of the sound at that moment
  const bursts = claps.filter((c) => !inCloud && (c === first || c.rise < 0.3)).map((c) => ({ at: c.at, strength: c === first ? 1 : 0.25 }));
  const sharp = inCloud ? [] : claps.filter((c) => c === first || c.rise < 0.25).sort((a, b) => b.level - a.level).slice(0, 24);
  if (!inCloud && !sharp.includes(first)) sharp.push(first);
  const fine = sharp.map((c) => [c.at - c.rise - 0.005, c.at + 0.04]).sort((a, b) => a[0] - b[0]);
  const edges = [0];
  for (let t = 0, k = 0; t < seconds;) {
    while (k < fine.length && fine[k][1] <= t) k++;
    const wide = t < 3 ? 0.02 : t < 8 ? 0.05 : 0.1, [from, to] = fine[k] ?? [Infinity, Infinity];
    t = t >= from && t < to ? t + 0.005 : Math.min(t + wide, from > t ? from : t + wide);
    edges.push(t);
  }
  // low, middle and high pitches swell and fade partly each on their own
  const [unsteady, memory] = model.wiggle, walks = Array.from({ length: 4 }, () => walk(memory)), points = Math.ceil(seconds * 10) + 2;
  const wiggle = Array.from({ length: points }, () => walks.map((next) => 0.55 * unsteady * next()));

  let k = 0, rising = 0;
  const tail = new Float64Array(top + 1); // what still sounds of the claps gone by
  const quick = new Float64Array(top + 1); // the same of the claps that die away sooner
  const steps = [], powers = new Float64Array(edges.length - 1), course = new Float64Array(edges.length - 1), under = 10 ** ((-model.under - 3) / 10);
  for (let n = 1, before = 0; n < edges.length; n++) {
    const from = edges[n - 1], to = edges[n], t = (from + to) / 2, at = Math.floor(t * 10), x = t * 10 - at;
    course[n - 1] = 10 ** (level(t) / 10);
    const ground = course[n - 1] * under, { shares } = colourAt(t), power = new Float64Array(top + 1);
    const swing = [1, 2, 3].map((g) => 10 ** (((wiggle[at][0] + wiggle[at][g]) * (1 - x) + (wiggle[at + 1][0] + wiggle[at + 1][g]) * x) / 10));
    for (let b = 0; b <= top; b++) {
      tail[b] *= Math.exp(-fades[b] * (t - before));
      quick[b] *= Math.exp(-3 * fades[b] * (t - before));
      power[b] = shares[b] * ground * swing[(b / 6) | 0];
    }
    before = t;
    // claps that have come by now, and those still rising
    for (; k < claps.length && claps[k].at <= t; k++) {
      const c = claps[k], into = c.quick > 1 ? quick : tail, die = c.quick > 1 ? 3 : 1;
      for (let b = 0; b <= top; b++) into[b] += c.height * c.shares[b] * Math.exp(-die * fades[b] * (t - c.at));
    }
    while (rising < claps.length && claps[rising].at <= t) rising++;
    for (let i = rising; i < claps.length && claps[i].at - 0.6 < t; i++) {
      const c = claps[i], up = 1 - (c.at - t) / c.rise;
      if (up > 0) for (let b = 0; b <= top; b++) power[b] += c.height * c.shares[b] * up * up;
    }
    for (let b = 0; b <= top; b++) powers[n - 1] += power[b] += tail[b] + quick[b];
    steps.push({ from, to, power, shares });
  }

  // Claps and roll add up to more than the course: every second is brought to it, as a gain that changes along the way.
  const gains = new Float64Array(steps.length).fill(1), sum = new Float64Array(steps.length + 1), wantedSum = new Float64Array(steps.length + 1);
  for (let n = 0; n < steps.length; n++) wantedSum[n + 1] = wantedSum[n] + course[n] * (edges[n + 1] - edges[n]);
  const settle = () => {
    for (let n = 0; n < steps.length; n++) sum[n + 1] = sum[n] + gains[n] * powers[n] * (edges[n + 1] - edges[n]);
    for (let n = 0, a = 0, b = 0; n < steps.length; n++) {
      const t = (edges[n] + edges[n + 1]) / 2;
      while (a < n && edges[a] + edges[a + 1] < 2 * t - 1) a++;
      while (b < steps.length && edges[b] + edges[b + 1] < 2 * t + 1) b++;
      gains[n] *= (wantedSum[b] - wantedSum[a]) / (sum[b] - sum[a]);
    }
  };
  settle();
  // The colour was measured with the claps of recordings dying away in it. Dying away here has made the high pitches weaker
  // once more, so each band gets back its share of the 3 s around every moment. `got` and `wanted` are running sums.
  const bands = top + 1, got = new Float64Array(bands * (steps.length + 1)), wanted = new Float64Array(bands * (steps.length + 1));
  for (let n = 0; n < steps.length; n++) {
    const { power, shares } = steps[n], wide = gains[n] * (edges[n + 1] - edges[n]);
    for (let b = 0, i = n * bands; b < bands; b++, i++) {
      got[i + bands] = got[i] + wide * power[b];
      wanted[i + bands] = wanted[i] + wide * powers[n] * shares[b];
    }
  }
  for (let n = 0, a = 0, z = 0; n < steps.length; n++) {
    const t = (edges[n] + edges[n + 1]) / 2, { power } = steps[n];
    while (a < n && edges[a] + edges[a + 1] < 2 * t - 3) a++;
    while (z < steps.length && edges[z] + edges[z + 1] < 2 * t + 3) z++;
    powers[n] = 0;
    for (let b = 0; b < bands; b++) powers[n] += power[b] *= clamp((wanted[z * bands + b] - wanted[a * bands + b]) / (got[z * bands + b] - got[a * bands + b]), 0.25, 4);
  }
  settle();
  // The hit is brighter than the rest of a recorded strike that is near: by 2 dB at 2 kHz, 3 dB at 4 and 4 dB at 8 kHz.
  const close = clamp((3.5 - km) / 1.5, 0, 1);
  const bright = THUNDER_PITCHES.map((f) => 10 ** ((close * clamp(f < 4000 ? Math.log2(f / 1000) * 2 : Math.log2(f / 1000) + 1, 0, 4)) / 10));
  for (let n = 0; n < steps.length; n++) {
    const gain = gains[n] * Math.min(1, (seconds - edges[n]) / 3) ** 3, { power } = steps[n]; // the last 3 s fade out
    const hit = edges[n + 1] > first.at - first.rise && edges[n] < first.at + 0.3;
    for (let b = 0; b <= top; b++) power[b] *= hit ? gain * bright[b] : gain;
  }
  const hits = sharp.map((c) => ({ step: steps.findIndex((s) => s.to > c.at), hard: clamp(c === first ? model.hard[0] * uniform(1, 1.5) : 2 * model.hard[1] * uniform(0.5, 1.5), 0, 1) }));
  return { steps, hits, bursts };
}

/** dB per band as shares of the power. */
function unitPower(levels) {
  const power = levels.map((v) => 10 ** (v / 10)), total = power.reduce((a, b) => a + b, 0);
  return power.map((p) => p / total);
}

/**
 * How much a resonance at `hz` rings of its `peak` dB, and how wide it is in Hz: the higher ones are weaker and broader,
 * full up to 1.5 kHz and a third from 2.5 kHz on, or they stand out as stripes that no recording shows.
 */
const rings = (hz, peak) => {
  const high = clamp((hz - 1500) / 1000, 0, 1);
  return { gain: peak * (1 - (2 / 3) * high), wide: (100 + 0.06 * hz) * (1 + high) };
};

/** Each value the mean of it and `half` of its neighbours on either side. */
const smoothed = (v, half) => v.map((_, i) => {
  const near = v.slice(Math.max(0, i - half), i + half + 1);
  return near.reduce((a, b) => a + b, 0) / near.length;
});

/**
 * The course of a traced roar in the parts that are blended differently. The pitch, in semitones, is its jumps (a voice
 * that leaps stays leapt), the smooth arch between them and the fine waver on that arch.
 */
function roarNote(trace) {
  const semitones = trace.pitch.map((f) => 12 * Math.log2(f));
  let leapt = 0;
  const jumps = semitones.map((p, i) => (leapt += i && Math.abs(p - semitones[i - 1]) > 1.5 ? p - semitones[i - 1] : 0));
  const steady = semitones.map((p, i) => p - jumps[i]), arch = smoothed(steady, 7);
  return { ...trace, seconds: trace.pitch.length * 0.02, jumps, arch, waver: steady.map((p, i) => p - arch[i]), soft: smoothed(trace.level, 7) };
}

/**
 * A roar that was never heard, for `Roar`: every 20 ms its pitch in Hz, the power of each band and the share of noise in
 * each group of four. It takes the course of one traced roar about as long and blends it with a related one (`kinship`):
 * the arches of the pitch, the swell of the loudness, the colour of the throat and the noise. The jumps and the waver of
 * the pitch and the quick changes of loudness stay those of the first, and it is stretched to `seconds`.
 */
function composeRoar(model, seconds, harsh = false, far = 300) {
  const notes = (model.notes ??= model.roars.map(roarNote));
  const off = (n) => Math.abs(Math.log(n.seconds / seconds));
  const close = notes.filter((n) => off(n) < 0.4);
  const note = any(close.length > 3 ? close : [...notes].sort((a, b) => off(a) - off(b)).slice(0, 4));
  const { partner, weight, shift, range } = kinship(note, notes);
  const n = note.pitch.length, keep = 1 - weight, frames = Math.round(seconds / 0.02);
  const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
  const jumped = mean(note.jumps), own = mean(note.arch), other = mean(partner.arch), arch = resample(partner.arch, n), soft = resample(partner.soft, n);
  const height = keep * (own + jumped) + weight * mean(partner.pitch.map((f) => 12 * Math.log2(f))) + shift;
  const mixed = note.arch.map((p, i) => keep * (p - own) + weight * (arch[i] - other));
  // two arches that run against each other would leave a flat one: give it back the range of the two (as `mixNote` does)
  const wide = (v, centre) => Math.sqrt(mean(v.map((p) => (p - centre) ** 2)));
  const full = range * Math.min(1.6, (keep * wide(note.arch, own) + weight * wide(arch, other) + 0.01) / (wide(mixed, mean(mixed)) + 0.01));
  const pitch = resample(mixed.map((p, i) => height + full * p + note.jumps[i] - jumped + note.waver[i]), frames).map((p) => 2 ** (p / 12));
  const level = resample(note.level.map((db, i) => db + weight * (soft[i] - note.soft[i])), frames);
  // the colour and the noise every 100 ms, at any time of the roar from 0 to 1
  const at = (rows, i, u) => {
    const x = u * (rows.length - 1), k = Math.max(0, Math.min(rows.length - 2, Math.floor(x))), next = Math.min(rows.length - 1, k + 1);
    return rows[k][i] + (rows[next][i] - rows[k][i]) * (x - k);
  };
  const groups = note.noise[0].length, power = new Float64Array(frames * ROARS.count), noise = new Float32Array(frames * groups);
  // a harsh roar is mostly breath and has no steady pitch (Frey et al. 2012: one roar in nine)
  const rasp = harsh ? uniform(0.7, 1) : 0;
  // the partner tints the throat as a whole; how its colour wanders stays that of the first, or it would be evened out
  const average = (rows, b) => mean(rows.map((row) => row[b]));
  const usual = Array.from({ length: ROARS.count }, (_, b) => average(note.colour, b));
  // the partner's tint, less what the stronger wandering would add to the mean power of a band
  const swing = (b, times) => 10 * Math.log10(mean(note.colour.map((row) => 10 ** ((times * (row[b] - usual[b])) / 10))));
  const tint = usual.map((db, b) => weight * (average(partner.colour, b) - db) - (b < 14 ? swing(b, WANDER) - swing(b, 1) : 0));
  // the haze grows with the way through the trees: nearly none of it 60 m away
  const haze = clamp((far - 60) / 440, 0, 1);
  for (let t = 0; t < frames; t++) {
    const u = t / (frames - 1), frame = power.subarray(t * ROARS.count, (t + 1) * ROARS.count);
    let total = 0;
    for (let b = 0; b < ROARS.count; b++) total += frame[b] = 10 ** ((at(note.colour, b, u) + (b < 14 ? (WANDER - 1) * (at(note.colour, b, u) - usual[b]) : 0) + tint[b]) / 10);
    for (let b = 0; b < ROARS.count; b++) frame[b] *= 10 ** (level[t] / 10) / total;
    for (let g = 0; g < groups; g++) noise[t * groups + g] = Math.max(rasp, haze * AMONG_TREES[g], (keep * at(note.noise, g, u) + weight * at(partner.noise, g, u)) / 100);
  }
  const totals = Array.from({ length: frames }, (_, t) => power.subarray(t * ROARS.count, (t + 1) * ROARS.count).reduce((a, b) => a + b, 0)).sort((a, b) => a - b);
  const loud = totals[Math.floor(0.9 * (frames - 1))];
  return { seconds: frames * 0.02, pitch: Float32Array.from(pitch), power: power.map((p) => p / loud), noise, harsh };
}

// A band is filtered at the sample rate divided by this: the low ones need far less, which saves much of the work. Below
// 540 Hz an eighth does, below 2 kHz half.
const SLOWER = Array.from({ length: THUNDER.count }, (_, b) => (b < 9 ? 8 : b < 13 ? 2 : 1));
const TIERS = [8, 2, 1].map((by) => ({ by, first: SLOWER.indexOf(by), end: SLOWER.lastIndexOf(by) + 1 }));

/**
 * The front of a sharp rise, as hard as the recording had it: a short pulse with a share of the energy of its first moment,
 * and after it a ragged string of weaker ones, up and down, at uneven times.
 */
function front(rate, power, hard) {
  const pulse = impulse(rate, THUNDER, power.map((p) => p * hard * rate * 0.006), N / 2), spread = [[0, 0.8]];
  for (let late = uniform(0.001, 0.006); late < 0.15; late += uniform(0.008, 0.035))
    spread.push([late, (Math.random() < 0.5 ? -0.6 : 0.6) * Math.exp(-late / 0.06) * uniform(0.3, 1.2)]);
  const out = new Float32Array(pulse.length + Math.round(spread.at(-1)[0] * rate));
  for (const [late, loud] of spread) {
    const at = Math.round(late * rate);
    for (let i = 0; i < pulse.length; i++) out[at + i] += loud * pulse[i];
  }
  return out;
}

/**
 * J per metre of a typical strike at `power` (the Strength slider). Acoustic measurements agree with 400 to 6000 J/m
 * (Lacroix et al. 2019); Few used 1e5. Only the ratio to `joulesOf(0.5)` counts here.
 */
const joulesOf = (power) => 1.2e4 * 12 ** power;

// How much of what arrives `t` s after the start comes straight from the bolt: the start all of it, the late roll little; the
// rest comes from all around.
const fromBolt = (t) => Math.max(0.3, Math.min(1, Math.exp((0.5 - t) / 1.5)));

/**
 * One flash and its thunder. A random crooked bolt gives the picture of the flash, how long the sound takes to arrive and
 * when its parts come (see `arrivals` and `compose`); the sound itself is clusters of pressure jumps and, high up, noise (see
 * `GRAIN`), drawn anew every time and filtered into bands, with a sharp front of pulses at each sudden rise. It begins where the bolt is, and the roll comes from all around. Lengths
 * in km.
 */
class Strike {
  /**
   * `model`: what strikes are like (model.json). `filters`: that of each band, at `rate` divided by `SLOWER`, the sample
   * rate of the finished `sound`, filled as they are needed. `pan` is the sine of the direction. `ears`: for headphones.
   */
  constructor({ model, filters, rate, distance, power, bangs = 0, pan, brightness, ears = false }) {
    // Each strike has its own energy, lognormal like the currents of lightning. Now and then, as often as `bangs` says, a very
    // strong one comes; that is a return stroke, so it reaches the ground.
    const bang = Math.random() < 0.3 * bangs;
    const joules = joulesOf(power) * (bang ? 4 * Math.exp(0.4 * gauss()) : Math.exp(clamp(gauss(), -2, 1.2)));
    if (bang) distance *= 0.3; // and it is a bang because it strikes close
    const inCloud = !bang && Math.random() < 0.25 + 0.02 * distance; // never reaches the ground: a glow and a soft roll
    // return strokes begin around 5 km up, and the channel runs on for kilometres inside the cloud
    const top = [uniform(-1, 1) * (0.3 + 0.6 * power), distance + uniform(-0.4, 0.4), uniform(4, 7)];
    const lines = []; // [points, loudness]
    if (!inCloud) {
      const trunk = crooked(top, [0, distance, 0], ROUGH_BOLT);
      lines.push([trunk, 1]);
      for (let n = Math.round(uniform(1, 3) + 5 * power); n > 0; n--) {
        const from = trunk[Math.floor(uniform(0.1, 0.75) * trunk.length)], long = uniform(0.3, 1.3) * (0.5 + 0.7 * power), side = uniform(0.4, 1.1) * (Math.random() < 0.5 ? -1 : 1);
        lines.push([crooked(from, [from[0] + side * long, from[1] + uniform(-0.4, 0.4) * long, Math.max(0.15, from[2] - 0.75 * long)], ROUGH_BOLT), 0.35]);
      }
    }
    for (let n = Math.floor(uniform(2, 5)) + (inCloud ? 1 : 0); n > 0; n--) {
      const long = clamp(3 * Math.exp(0.5 * gauss()), 1, 8) * (0.5 + power), turn = uniform(0, 2 * Math.PI);
      lines.push([crooked(top, [top[0] + long * Math.cos(turn), Math.max(0.3, top[1] + long * Math.sin(turn)), top[2] + uniform(-0.3, 0.6)], ROUGH_BOLT), 0.45]);
    }
    const strokes = [[0, 1]]; // the same channel often lights up again
    while (strokes.length < 4 && Math.random() < 0.35 + 0.25 * power) strokes.push([strokes.at(-1)[0] + uniform(0.04, 0.13), uniform(0.3, 0.8)]);
    const { delay, heard } = arrivals(lines); // seconds until it is heard, and what then arrives when
    const across = Math.sqrt(1 - pan * pan), world = lines.map(([points, loud]) => [points.map(([x, y, z]) => [x * across + y * pan, y * across - x * pan, z]), loud]);
    // `points` are seen from where the flash is, in km from the side; `metres` are places around the listener
    this.flash = { distance, power, pan, inCloud, strokes, delay, lines: lines.map(([points, loud], n) => ({ loud, points: points.map(([x, , z]) => [x, z]), metres: world[n][0].map((point) => point.map((v) => 1000 * v)) })) };

    // The shock from the channel has a jump that grows as E^(3/8) and lasts longer by the same (Jones, Goyer and Plooster
    // 1968), so its sound grows as about E^(9/16) over one pitch range.
    this.loud = (inCloud ? 0.8 : 1) * 0.82 * (joules / joulesOf(0.5)) ** (9 / 16) * spread(1000 * distance);
    const { steps, hits, bursts } = compose(model, { distance, power, brightness, inCloud, heard });
    // Both ears hear the start from the direction of the bolt: a ball for a head is enough, as thunder has little above
    // 2 kHz. Loudspeakers only pan it. The channels are the left and the right one.
    const angles = [Math.acos(-clamp(pan, -1, 1)), Math.acos(clamp(pan, -1, 1))], side = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
    const gains = angles.map((angle, ear) => Float32Array.from(THUNDER_PITCHES, (f) => Math.SQRT1_2 * (ears
      ? Math.sqrt((BETA ** 2 + (alpha(angle) * 2 * Math.PI * f) ** 2) / (BETA ** 2 + (2 * Math.PI * f) ** 2))
      : Math.SQRT2 * (ear ? Math.sin(side) : Math.cos(side)))));
    // at low pitches the far ear hears it 3 (a / c) sin(azimuth) later (Kuhn; Aaronson and Hartmann 2014)
    const lags = [1, -1].map((ear) => (ears ? Math.round(((3 * HEAD_RADIUS) / SPEED) * Math.max(0, ear * clamp(pan, -1, 1)) * rate) : 0));
    const times = Float64Array.from(steps, (s) => (s.from + s.to) / 2);
    const amps = Array.from({ length: THUNDER.count }, (_, b) => Float32Array.from(steps, (s) => Math.sqrt(s.power[b])));
    for (const { step, hard } of hits) for (const amp of amps) amp[step] *= Math.sqrt(1 - 0.6 * hard * (1 - rounding(distance)));
    const seconds = steps.at(-1).to, count = Math.ceil(seconds * rate);
    // far off, the air has taken the highs, also the thin skirts of the low bands: a low-pass of 6th order whose
    // corner comes down from above hearing to AIR Hz by 3 km
    const muffled = rounding(distance);
    if (muffled) {
      const w = (2 * Math.PI * Math.min(0.45 * rate, 20000 * (AIR / 20000) ** muffled)) / rate;
      this.air = [0.518, 0.707, 1.932].map((q) => {
        const alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha;
        return { b: (1 - Math.cos(w)) / 2 / a0, a1: (-2 * Math.cos(w)) / a0, a2: (1 - alpha) / a0, states: new Float64Array(2 * 4) };
      });
    }
    Object.assign(this, { rate, filters, steps, hits, bursts, seconds, distance, gains, lags, times, amps, fronts: [], wait: delay, at: 0, made: 0, peak: 4.7 });
    this.sound = [new Float32Array(count), new Float32Array(count)];
    this.work = this.build();
  }
  /** Compute the `sound` in small steps, one per `work.next()`, so that slow phones can do it while the thunder is on its way. */
  *build() {
    const { rate, filters, steps, hits, gains, lags, sound } = this, count = sound[0].length;
    for (let b = 0; b < THUNDER.count; b++) filters[b] ??= bandFilter(rate / SLOWER[b], b);
    const round = rounding(this.distance);
    for (const { step, hard } of round < 1 ? hits : []) {
      // the air takes the more of a sharp edge the higher its pitches
      const power = steps[step].power.map((p, b) => p * 10 ** (-3.5 * round * Math.max(0, Math.log2(THUNDER_PITCHES[b] / 500))));
      const data = front(rate, power, hard * (1 - round)), at = Math.round(steps[step].from * rate);
      const all = power.reduce((a, b) => a + b, 0);
      for (let ear = 0; ear < 2; ear++) {
        // the head changes a pulse as a whole about as much as it changes its bands together
        const loud = fromBolt(steps[step].from) * Math.sqrt(power.reduce((sum, p, b) => sum + p * gains[ear][b] ** 2, 0) / all);
        this.fronts.push({ ear, loud, at: at + lags[ear], data });
      }
      // the sharpest sample, where the loudest second is 0 dB: a front on top of the noise
      for (const v of data) this.peak = Math.max(this.peak, 4.7 + Math.abs(v) * Math.max(this.fronts.at(-1).loud, this.fronts.at(-2).loud));
      yield;
    }
    // The arrivals at the three rates of the bands, for both ears.
    const far = clamp(Math.log(this.distance / 0.3) / Math.log(10), 0, 1);
    const mix = (key) => GRAIN.near[key] * (1 - far) + GRAIN.far[key] * far;
    const clusters = mix("clusters"), spread = mix("spread"), lasting = mix("long"), apart = mix("gap"), burst = mix("burst") * (1 - round);
    // noise is each band's own, from the table of bell-curve numbers, each from its own place in it
    this.places = Uint16Array.from({ length: THUNDER.count * 4 }, () => Math.floor(uniform(0, GAUSS.length)));
    const half = (count >> 1) + 16, lengths = [(half >> 2) + 16, half, count], jumps = [];
    for (let k = 0; k < 3; k++) { // the bands at the full rate are all noise and have no jumps
      jumps.push({ rate: this.rate / TIERS[k].by, ears: k < 2 ? [new Float32Array(lengths[k]), new Float32Array(lengths[k])] : [] });
      yield;
    }
    // A jump of `size` (its square is power times seconds) at `t` s, each rate the same one; `mid` is what is left of it
    // above 540 Hz. It comes from the bolt, or from anywhere around: then not alike in the ears
    // and a little earlier in one.
    const jump = (t, size, direct, mid) => {
      const wide = WIDTH[0] * Math.exp(WIDTH[1] * gauss()), turn = direct ? Math.PI / 4 : uniform(0, Math.PI / 2);
      const sign = Math.random() < 0.5 ? -Math.SQRT2 * size : Math.SQRT2 * size, late = direct ? 0 : uniform(-0.0007, 0.0007);
      for (let ear = 0; ear < 2; ear++) {
        const loud = sign * (ear ? Math.sin(turn) : Math.cos(turn)), when = ear ? Math.max(0, t + late) : t;
        for (let k = 0; k < 2; k++) {
          const { rate, ears } = jumps[k], x = ears[ear], i = Math.floor(when * rate), j = i + Math.max(1, Math.round(wide * rate));
          if (j >= x.length) continue;
          const height = loud * (k ? mid : 1) * Math.sqrt(rate / 2);
          x[i] += height;
          x[j] -= height;
        }
      }
    };
    // A part of the channel and its echoes: jumps that come ever later and weaker, and the later the duller.
    const lates = new Float64Array(64), sizes = new Float64Array(64);
    const cluster = (t, energy) => {
      const long = lasting * uniform(0.5, 1.6);
      let n = 1, sum = 1;
      sizes[0] = 1;
      for (let late = 0; n < 64 && (late -= Math.log(1 - Math.random()) * long * apart) < 3 * long; n++) {
        const size = Math.exp(-late / long) * Math.abs(gauss());
        lates[n] = late;
        sizes[n] = size;
        sum += size * size;
      }
      const scale = Math.sqrt(energy / sum);
      for (let k = 0; k < n; k++) jump(t + lates[k], scale * sizes[k], !k && Math.random() < fromBolt(t), Math.exp(-lates[k] / 0.06));
    };
    const SPAN = 0.5;
    for (let start = 0; start < this.seconds; start += SPAN) {
      const long = Math.min(SPAN, this.seconds - start), mean = clusters * long;
      for (let n = Math.round(mean + Math.sqrt(mean) * gauss()); n > 0; n--) cluster(start + uniform(0, long), Math.exp(spread * gauss() - spread ** 2 / 2) / clusters);
      yield;
    }
    // a clap breaks into clusters, each weaker than the one before, that trail it
    for (const { at, strength } of this.bursts) {
      let t = at + uniform(0.03, 0.08); // after the front, not on top of it
      for (let n = Math.round(uniform(2, 6)), energy = strength * burst; n > 0; n--, energy *= uniform(0.3, 0.8)) {
        cluster(t, energy * Math.exp(0.5 * gauss()));
        t += uniform(0.02, 0.11);
      }
      yield;
    }
    this.jumps = jumps;
    this.tiers = [0, 1].map((k) => [new Float32Array(lengths[k]), new Float32Array(lengths[k])]); // the sound of the slower ones
    this.states = new Float64Array(THUNDER.count * 2 * 6);
    this.done = [0, 0, 0];
    yield;
    for (let from = 0; from < count; from = this.made) {
      const to = Math.min(count, from + 8 * Math.round(0.00625 * rate));
      this.render(to);
      this.made = to;
      yield;
    }
    this.jumps = this.tiers = undefined;
  }
  /**
   * Add the samples up to `to`: each band's filter run over the arrivals, as loud as the trace says, with straight lines
   * from the middle of one step to the next, and the fronts.
   */
  render(to) {
    const { sound, done } = this, [low, half] = this.tiers, [late, later] = this.lags, at = done[2];
    // The lower bands: the lowest at an eighth of the rate, raised to half of it along smooth curves, where the middle ones
    // join them, and all of these raised to the full rate and delayed for the far ear.
    const halfTo = Math.min(half[0].length, ((to >> 3) + 1) * 4), lowTo = Math.min(low[0].length, (halfTo >> 2) + 3);
    this.filter(low, 0, done[0], lowTo);
    this.filter(half, 1, done[1], halfTo);
    this.filter(sound, 2, at, to, late, later);
    for (let ear = 0; ear < 2; ear++) {
      const x = low[ear], y = half[ear], out = sound[ear], delay = this.lags[ear];
      for (let j = done[1]; j < halfTo; j += 4) {
        const n = j >> 2, a = x[n - 1] || 0, b = x[n], c = x[n + 1], d = x[n + 2];
        y[j] += b;
        y[j + 1] += -0.0703125 * a + 0.8671875 * b + 0.2265625 * c - 0.0234375 * d;
        y[j + 2] += 0.5625 * (b + c) - 0.0625 * (a + d);
        y[j + 3] += -0.0234375 * a + 0.2265625 * b + 0.8671875 * c - 0.0703125 * d;
      }
      for (let n = at >> 1; 2 * n < to; n++) {
        const i = 2 * n + delay;
        out[i] += y[n];
        out[i + 1] += 0.5625 * (y[n] + y[n + 1]) - 0.0625 * ((y[n - 1] || 0) + y[n + 2]);
      }
    }
    done[0] = lowTo; done[1] = halfTo; done[2] = to;
    for (const { ear, at: start, loud, data } of this.fronts) {
      const out = sound[ear];
      for (let i = Math.max(at, start); i < Math.min(to, start + data.length); i++) out[i] += loud * data[i - start];
    }
    if (this.air) this.muffle(at, to);
  }
  /** Takes the highs off the samples `from` to `to` of a far strike, three second-order low-passes one after the other. */
  muffle(from, to) {
    for (let ear = 0; ear < 2; ear++) {
      const out = this.sound[ear];
      for (const { b, a1, a2, states } of this.air) {
        let x1 = states[4 * ear], x2 = states[4 * ear + 1], y1 = states[4 * ear + 2], y2 = states[4 * ear + 3];
        for (let i = from; i < to; i++) {
          const x = out[i], y = b * (x + 2 * x1 + x2) - a1 * y1 - a2 * y2;
          x2 = x1; x1 = x; y2 = y1; y1 = y;
          out[i] = y;
        }
        states[4 * ear] = x1; states[4 * ear + 1] = x2; states[4 * ear + 2] = y1; states[4 * ear + 3] = y2;
      }
    }
  }
  /**
   * Add the samples `from` to `to` of the bands of tier `k` (counted at its rate) to the two channels of `out`, the left one
   * `late` samples later and the right one `later`.
   */
  filter(out, k, from, to, late = 0, later = 0) {
    if (to <= from) return;
    const { filters, times, amps, gains, states, places } = this, last = times.length - 1, { rate, ears } = this.jumps[k], { first, end } = TIERS[k];
    let step = 0;
    while (step < last && times[step + 1] * rate <= from) step++;
    for (let b = first; b < end; b++) {
      const amp = amps[b], { b0, a1, a2, gain } = filters[b];
      // what comes from all around is still alike at both ears at low pitches, whose waves are long against the head
      const alike = Math.sqrt(Math.max(0, diffuse(THUNDER_PITCHES[b]))), noisy = NOISY(b), jumping = Math.sqrt(1 - noisy);
      for (let ear = 0; ear < 2; ear++) {
        // neighbouring bands turn what passes both of them almost against each other: every other one is turned over
        const x = ears[ear], y = out[ear], side = (b & 1 ? -gain : gain) * gains[ear][b], shift = ear ? later : late, z = 6 * (2 * b + ear);
        const both = places[4 * b], own = places[4 * b + 1 + ear];
        let x1 = states[z], x2 = states[z + 1], y1 = states[z + 2], y2 = states[z + 3], v1 = states[z + 4], v2 = states[z + 5];
        for (let k = step, i = from; i < to; k++) {
          const here = times[k] * rate, next = k < last ? times[k + 1] * rate : Infinity, until = Math.min(to, Math.ceil(next));
          const a = amp[k], rest = k < last ? amp[k + 1] - a : 0;
          // more than 56 dB under the loudest second, a band can't be heard
          if (a > 0.0016 || a + rest > 0.0016) {
            const slope = k < last ? (rest / (next - here)) * side : 0;
            let now = a * side + slope * Math.max(0, i - here);
            const same = Math.max(fromBolt(times[k]), alike), common = Math.sqrt(noisy) * same, apart = Math.sqrt(noisy * (1 - same * same));
            for (; i < until; i++) {
              const u = (jumping && jumping * x[i]) + common * GAUSS[(both + i) & 65535] + apart * GAUSS[(own + i) & 65535], w = b0 * (u - x2) - a1 * y1 - a2 * y2, v = b0 * (w - y2) - a1 * v1 - a2 * v2;
              x2 = x1; x1 = u; y2 = y1; y1 = w; v2 = v1; v1 = v;
              y[i + shift] += now * v;
              now += slope;
            }
          } else x1 = x2 = y1 = y2 = v1 = v2 = 0;
          i = until;
        }
        states[z] = x1; states[z + 1] = x2; states[z + 2] = y1; states[z + 3] = y2; states[z + 4] = v1; states[z + 5] = v2;
      }
    }
  }
  /** The step that holds the sample `at`. */
  step(at) {
    let k = this.last ?? 0;
    while (k < this.steps.length - 1 && this.steps[k].to * this.rate <= at) k++;
    return (this.last = k);
  }
  /** Seconds until the loud part is over. */
  get left() { return this.wait + Math.max(0, 10 - this.at / this.rate); }
}

/** The mixable layers of each sound; every layer has its own level from 0 to 1. */
const LAYERS = { wind: ["original", "open", "mountain", "forest", "creak"], waves: ["swell", "breakers"], rain: ["distant", "drops", "plinks", "heavy", "leaves", "tent", "roof", "metal", "car", "window", "street"], storm: ["thunder"], animals: ["blackbirds", "cuckoo", "pigeon", "woodpecker", "loon", "owl", "raven", "gulls", "greattit", "chaffinch", "thrush", "chiffchaff", "oriole", "swift", "crane", "curlew", "nightjar", "nightingale", "robin", "wren", "skylark", "bittern", "eagleowl", "hoopoe", "geese", "crickets", "frogs", "toads", "wolves", "cowbells", "bees", "whales", "seals", "bellied", "snipe", "stork", "dove", "blackcap", "sparrows", "jackdaws"], brook: ["brook"], fire: ["campfire"] };
/** Makes equal levels about equally loud to the ear, in dB. It includes how far away each sound usually is. */
const BALANCE = {
  original: -6, open: -3, mountain: -7, forest: -4, swell: -3, breakers: -6.5, distant: 0, drops: 3.5, plinks: 5.5, heavy: 2.4, leaves: 3.5, tent: 6, roof: 3.7, metal: -2.6, car: 6, window: 6,
  thunder: 15, blackbirds: -6, cuckoo: 3, pigeon: -6.9, woodpecker: 2, loon: -1.7, owl: -4, crickets: -22.8, frogs: -12.7, wolves: 5,
  raven: 0.5, gulls: -7.6, toads: -9.5, cowbells: -8, bees: -21.5, whales: 3.5,
  greattit: -2.5, chaffinch: -3, thrush: -3.8, chiffchaff: 1, oriole: 5, swift: -4.3, crane: 4.5, curlew: -0.5, nightjar: 0.5, nightingale: -2.5, robin: -5, wren: -2, skylark: 1,
  deer: 1.5, seals: 3.8, bellied: -9, snipe: -4, stork: 2, bittern: 7, eagleowl: 4, hoopoe: 0, geese: 4,
  brook: 2.8, campfire: 13.5, creak: 10, street: 3.5,
  dove: -7, blackcap: -4, sparrows: -6, jackdaws: -4,
};
/** What the measured head adds to a sound in front or takes from it, made up for with headphones, in dB on top of `BALANCE`. */
const WORN = { swell: -1.2, breakers: -1.2, greattit: -3.2, chaffinch: -2.6, thrush: -3, chiffchaff: -3.6, swift: -3.5, curlew: -1.7, nightjar: -1.7, nightingale: -2, robin: -3.4, wren: -2.8, skylark: -2.5, crickets: -1.9, leaves: -1, metal: 1, campfire: 2 };
/** What goes on without a pause, and so covers everything else. */
const STEADY = ["original", "open", "mountain", "forest", "distant", "brook"];
/**
 * Cow bells of different size, the main pitch first: [Hz, dB, seconds until faded to 1/e, waves around the rim], after the
 * recordings. The first three are small and clatter.
 */
const BELLS = [
  [[490, -5, 0.2, 2], [295, -14, 0.1, 1], [1188, -14, 0.3, 3], [1249, -7, 0.14, 3], [2199, -9, 0.2, 4], [3460, -8, 0.12, 5], [5230, -21, 0.05, 6]],
  [[760, 0, 0.09, 2], [625, -14, 0.04, 1], [1484, -10, 0.07, 3], [1938, -5, 0.1, 3], [2857, -5, 0.14, 4], [3042, -9, 0.1, 4], [4762, -17, 0.05, 5]],
  [[1074, 0, 0.07, 2], [625, -14, 0.04, 1], [1966, -9, 0.17, 3], [2564, -5, 0.08, 3], [3486, -12, 0.11, 4], [3953, -17, 0.14, 5], [4992, -21, 0.05, 6]],
  [[450, 0, 0.24, 2], [595, -10, 0.1, 2], [1408, -7, 0.07, 3], [1951, -6, 0.09, 4], [2110, -12, 0.08, 4], [3222, -12, 0.13, 5], [3900, -19, 0.1, 6]],
  // the largest, at 390 Hz, rings round and long. It is not quite even: its main pitch is there twice, a little apart, so that the tone sways.
  [[390, 0, 0.24, 2], [397, -6, 0.2, 2], [593, -10, 0.12, 3], [995, -3, 0.18, 3], [1330, -7, 0.12, 4], [1853, -10, 0.12, 5], [2379, -14, 0.1, 5]],
];
/** From this bell on they are large: their heavy clappers swing slowly, stay longer on the metal and click less. */
const DEEP = 3;
/**
 * The birds that sing phrases. They make up their songs from the measured phrases in `calls` of model.json
 * (measure_calls.py), so that a new one is mostly a row here. Of each bird there is one close by and one or two farther
 * off, which answer each other.
 * `places` [pan, metres, height], the first one close; `bout` [seconds of singing, of silence];
 * `answer` how often another bird takes over, instead of the same one going on.
 * A bird knows `types` songs, makes up each when it first needs it and keeps it until a new bird takes its place after a
 * longer silence; it sings `strophes` of one type, then another. A strophe is its `stages` one after the other: a new
 * phrase `repeats` times, `gap` seconds apart, or `every` so many seconds from start to start. `slow` widens the gaps
 * towards the end (under 1: narrows them), `once` sings a trill within a phrase once, `notes` makes single notes instead
 * of phrases, `mixed` draws each repeat from that many of them. `single` phrases are put together note by note instead of
 * in their parts, `ending` is the share of a phrase from where on its parts stay in their order, `flourish` is how many
 * seconds the last part of a phrase lasts at least for it to give the plan (the others break off before the flourish),
 * `shorten` leaves up to that many notes out of the trill of a long one, `join` is how many of the types are built up to
 * at least three notes, `flip` starts every other two-note type with its second note; `loose` notes waver in pitch,
 * loudness and timing. `tune` is how many semitones a type may lie above or below the recordings, `shift` moves the
 * whole bird, `voice` goes to Call. A `pause` is near what papers give for one bird, else near the recordings, whose
 * birds sing with few breaks; bouts are rare enough that no more of them sing at once than the mix can take.
 */
const BIRDS = {
  // a fluted song, often with a soft twitter at its end; no fixed song types, only motifs put together anew (Hesler et al.
  // 2012), so there are too many songs to hear one twice. Sung a bit lower than measured: low and soft is liked better
  blackbirds: {
    places: [[-0.45, 18, 8], [0.75, 45, 12]], bout: [[40, 150], [25, 90]], answer: 0.15,
    types: [500, 800], strophes: [1, 1], pause: [2, 5], tune: 0.7, shift: -1.6,
    stages: [{ repeats: [1, 1] }],
  },
  greattit: {
    places: [[-0.6, 14, 6], [0.7, 45, 9], [0.15, 80, 12]], bout: [[40, 150], [55, 200]], answer: 0.5,
    // one song is kept up for minutes (Dhondt and Lambrechts 1991); here it changes sooner, so that it does not get monotonous
    types: [2, 6], strophes: [6, 16], pause: [2, 6], tune: 1, flip: true, voice: { rough: [0.15, 300] },
    stages: [{ repeats: [3, 8], gap: [0.07, 0.12], slow: 1.4, once: true }],
  },
  chaffinch: {
    places: [[0.55, 12, 7], [-0.75, 40, 10], [0.05, 75, 12]], bout: [[40, 120], [45, 150]], answer: 0.45,
    // buzzy notes, much of which the trees throw back
    types: [2, 3], strophes: [3, 8], pause: [5, 10], tune: 0.7, ending: 0.6, flourish: 0.12, voice: { rough: [0.35, 250], wet: 0.6 },
    stages: [{ repeats: [1, 1] }],
  },
  thrush: {
    places: [[-0.3, 22, 14], [0.8, 90, 16]], bout: [[60, 200], [45, 180]], answer: 0.07,
    types: [100, 200], strophes: [1, 1], pause: [0.9, 2.6], tune: 2.5, join: 0.75,
    stages: [{ repeats: [2, 3], gap: [0.12, 0.3], once: true }],
  },
  chiffchaff: {
    places: [[0.35, 16, 8], [-0.65, 55, 11]], bout: [[40, 150], [60, 220]], answer: 0.4,
    types: [6, 9], strophes: [1, 3], pause: [2.5, 6], tune: 0.5, voice: { rough: [0.25, 250] },
    stages: [{ notes: true, mixed: 4, repeats: [8, 22], every: [0.3, 0.42], loose: true }],
  },
  oriole: {
    places: [[-0.7, 60, 18], [0.5, 140, 20]], bout: [[45, 120], [120, 420]], answer: 0.5,
    types: [28, 50], strophes: [1, 2], pause: [4, 12], tune: 1.5, single: true, voice: { wet: 0.12 },
    stages: [{ repeats: [1, 1] }],
  },
  curlew: {
    places: [[0.4, 70, 8], [-0.6, 180, 15]], bout: [[60, 150], [30, 100]], answer: 0.3,
    types: [3, 5], strophes: [1, 2], pause: [18, 45], tune: 0.7, single: true, shorten: 3, voice: { wet: 0.3 },
    stages: [{ repeats: [1, 1] }],
  },
  nightingale: {
    places: [[-0.5, 22, 2], [0.7, 70, 3]], bout: [[90, 300], [20, 60]], answer: 0.3,
    types: [120, 200], strophes: [1, 1], pause: [0.8, 3.5], tune: 0.6, voice: { rough: [0.15, 250], wet: 0.12 },
    stages: [{ repeats: [1, 1] }],
  },
  robin: {
    places: [[0.45, 14, 3], [-0.6, 45, 6]], bout: [[60, 200], [20, 80]], answer: 0.3,
    types: [80, 120], strophes: [1, 1], pause: [2.5, 6], tune: 1, voice: { rough: [0.2, 300], wet: 0.1 },
    stages: [{ repeats: [1, 1] }],
  },
  wren: {
    places: [[-0.35, 13, 1.5], [0.65, 50, 2]], bout: [[40, 150], [30, 90]], answer: 0.4,
    types: [5, 9], strophes: [5, 15], pause: [4, 10], tune: 0.6, voice: { rough: [0.2, 300], wet: 0.1 },
    stages: [{ repeats: [1, 1] }],
  },
  // high up over open ground, where little throws the song back; one goes on for minutes
  skylark: {
    places: [[0.15, 30, 60], [-0.7, 90, 70]], bout: [[120, 400], [30, 90]], answer: 0.02,
    types: [60, 90], strophes: [1, 1], pause: [0.03, 0.15], tune: 0.5, voice: { rough: [0.2, 300], wet: 0.06 },
    stages: [{ repeats: [1, 1] }],
  },
  swift: { sing: "screamingParty", places: [[0, 18, 12]], bout: [[30, 100], [20, 90]], pause: [3, 18], shift: -4 },
  crane: { sing: "flock", places: [[0, 200, 130]], bout: [[200, 500], [60, 200]] },
  nightjar: { sing: "churr", places: [[-0.45, 90, 5], [0.65, 170, 8]], bout: [[60, 200], [20, 90]] },
  // circles high over its marsh and dives again and again, about every ten seconds (set by hand)
  snipe: { sing: "display", places: [[0.1, 45, 40]], bout: [[60, 180], [40, 150]], pause: [4, 11] },
  // on a nest on a roof, and another one farther off
  stork: { sing: "clatter", places: [[0.35, 35, 10], [-0.6, 100, 12]], bout: [[60, 200], [50, 200]], pause: [8, 35], answer: 0.35 },
  // on roofs and aerials
  dove: { sing: "cooing", places: [[-0.5, 16, 8], [0.55, 45, 10], [0.15, 90, 9]], bout: [[40, 150], [30, 120]], answer: 0.25, pause: [7, 35] },
  // a quiet chatter that runs up into full flute notes, never the same twice; sung a bit lower than measured
  blackcap: {
    places: [[0.3, 14, 4], [-0.65, 45, 7]], bout: [[50, 180], [30, 100]], answer: 0.2,
    types: [300, 500], strophes: [1, 1], pause: [2.5, 7], tune: 0.6, shift: -1.5, voice: { rough: [0.15, 300], wet: 0.12, fade: 0.006 },
    stages: [{ repeats: [1, 1] }],
  },
  // a hedge and a gutter, each with a group of its own
  sparrows: { sing: "chatter", places: [[0.45, 9, 1.5], [-0.55, 16, 4]], bout: [[40, 150], [20, 90]] },
  jackdaws: { sing: "roofFlock", places: [[0, 25, 14]], bout: [[40, 120], [30, 120]], pause: [2, 12] },
  // heard over kilometres: far off in the reeds, and on a cliff with the female farther off
  bittern: { sing: "booming", places: [[0.35, 400, 0.5]], bout: [[60, 200], [30, 120]] },
  eagleowl: { sing: "hooting", places: [[-0.4, 350, 30], [0.6, 550, 25]], bout: [[100, 300], [60, 240]] },
  hoopoe: { sing: "hooping", places: [[0.45, 40, 8], [-0.7, 130, 12]], bout: [[40, 150], [25, 100]], answer: 0.3 },
  geese: { sing: "skein", places: [[0, 90, 70]], bout: [[200, 500], [60, 200]] },
};
/** Points of a note's curves that are compared. */
const COMPARED = 8;

/** `values` at `n` evenly spaced moments. */
function resample(values, n) {
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * (values.length - 1)) / (n - 1), k = Math.min(values.length - 2, Math.floor(x));
    out[i] = values[k] + (values[k + 1] - values[k]) * (x - k);
  }
  return out;
}

/** What tells a note of a bird from another: height (semitones), length (octaves), course of pitch and loudness. */
function traits(note) {
  if (note.traits) return note.traits;
  const pitch = resample(note.pitch.map((f) => 12 * Math.log2(f)), COMPARED), height = pitch.reduce((a, b) => a + b, 0) / COMPARED;
  return (note.traits = { height, long: Math.log2(note.seconds), pitch: pitch.map((p) => p - height), level: resample(note.level, COMPARED) });
}

/** How different two notes are: 1 is 4 semitones higher, or 1.7 times as long, or a pitch curve 2 semitones off, or loudness 6 dB. */
function notesApart(a, b) {
  let pitch = 0, level = 0;
  for (let i = 0; i < COMPARED; i++) {
    pitch += (a.pitch[i] - b.pitch[i]) ** 2;
    level += (a.level[i] - b.level[i]) ** 2;
  }
  return Math.sqrt(((a.height - b.height) / 4) ** 2 + ((a.long - b.long) / 0.8) ** 2 + pitch / (4 * COMPARED) + level / (36 * COMPARED));
}

/** Whether a bird would take two notes for the same syllable. */
function alike(a, b) {
  if (Math.abs(a.long - b.long) > 0.7) return false;
  let apart = 0;
  for (let i = 0; i < COMPARED; i++) apart += Math.abs(a.height + a.pitch[i] - b.height - b.pitch[i]);
  return apart < 2 * COMPARED;
}

/** A part of a phrase: its notes, `times` over, `every` so many seconds. */
function songPart({ at, notes, times = 1, every = 0 }) {
  const span = Math.max(...notes.map((n) => n.at + n.seconds)), mean = (of) => notes.reduce((sum, n) => sum + of(n), 0) / notes.length;
  return { at, notes, times, every, span, end: at + (times - 1) * every + span, height: mean((n) => traits(n).height), loud: mean((n) => n.loud ?? 0) };
}

/** How badly the part `a` would stand in for `b`. */
const unitsApart = (a, b) => Math.abs(a.height - b.height) / 4 + Math.abs(Math.log2(a.span / b.span)) + 0.7 * Math.abs(Math.log2((a.notes.length * a.times) / (b.notes.length * b.times)));

const sameUnit = (a, b) => a.notes.length === b.notes.length && a.notes.every((n, i) => alike(traits(n), traits(b.notes[i])));

/**
 * How a kind of note is made new: the most similar of some other notes, how much of it, and how far to move it in height,
 * range and length. The same for every repeat of the note.
 */
function kinship(note, notes) {
  const own = traits(note), tries = Math.min(40, notes.length);
  let partner = note, least = Infinity;
  for (let k = 0; k < tries; k++) {
    const next = notes.length > tries ? any(notes) : notes[k], apart = notesApart(own, traits(next));
    // the same sound again would change nothing
    if (apart > 0.25 && apart < least) [partner, least] = [next, apart];
  }
  const between = Math.abs(traits(partner).height - own.height);
  return {
    partner, weight: uniform(0.25, 0.75) * Math.min(1, 1.2 / least),
    shift: uniform(-0.6, 0.6) * Math.min(3, between) + uniform(-0.5, 0.5), range: Math.exp(uniform(-0.15, 0.15)), stretch: Math.exp(uniform(-0.12, 0.12)),
  };
}

const blur = (v) => v.map((x, i) => (v[Math.max(0, i - 1)] + 2 * x + v[Math.min(v.length - 1, i + 1)]) / 4);

/**
 * A note between `note` and its partner. Only the smooth course of their curves is mixed: the fine irregularity stays
 * that of `note`, or the song sounds like a siren.
 */
function mixNote(note, { partner, weight, shift, range, stretch }) {
  const n = note.pitch.length, keep = 1 - weight;
  const own = note.pitch.map((f) => 12 * Math.log2(f)), other = resample(partner.pitch.map((f) => 12 * Math.log2(f)), n);
  const mean = (v) => v.reduce((a, b) => a + b, 0) / n, ownMean = mean(own), otherMean = mean(other);
  const coarse = blur(own), theirs = blur(other);
  const mixed = coarse.map((p, i) => keep * (p - ownMean) + weight * (theirs[i] - otherMean));
  // two curves that run against each other would leave a flat one: give it back the range of the two
  const width = (v, centre) => Math.sqrt(v.reduce((sum, p) => sum + (p - centre) ** 2, 0) / n);
  const full = range * Math.min(1.3, (keep * width(coarse, ownMean) + weight * width(theirs, otherMean) + 0.01) / (width(mixed, mean(mixed)) + 0.01));
  const height = keep * ownMean + weight * otherMean + shift;
  const soft = blur(note.level), softer = blur(resample(partner.level, n));
  const level = note.level.map((db, i) => db + weight * (softer[i] - soft[i]));
  const top = Math.max(...level);
  return {
    at: note.at, loud: note.loud,
    seconds: note.seconds * (partner.seconds / note.seconds) ** weight * stretch,
    pitch: own.map((p, i) => 2 ** ((height + full * mixed[i] + p - coarse[i]) / 12)),
    level: level.map((db) => db - top),
    overtones: note.overtones.map((db, k) => db + weight * ((partner.overtones[k] ?? db) - db)),
  };
}

/** Where the rain lands: metres away over the ground and height. */
const FALLS = { distant: [80, 0], drops: [3, 0], plinks: [10, 0], heavy: [4, 0], leaves: [4, 5], tent: [0.7, 2.2], roof: [1, 2.5], metal: [1.2, 2.4], car: [4, 1.3], window: [1.5, 1.6], street: [6, -3] }; // the street lies below the window
const BEACH = 30, SEA = 120; // the waves break along a line this far ahead, the rest of the sea is heard from farther out
/** Where the brook runs past in the middle of it: x and y in metres of its places, from one side to the other. */
const PAST = [[-8, -3], [-3, 1], [2, 3], [8, 5]];
const AUDIBLE = 0.003, MASTER = 0.17;
/** Thunder is rounded off above this, so that a bang does not make the limiter pull everything else down. */
const CEILING = 0.7 / MASTER;
const rounded = (v) => v / Math.sqrt(Math.sqrt(1 + (v / CEILING) ** 4)); // for every sample: starting only at a certain level makes a step, which crackles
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
 * One gliding whistle. Times in seconds, `glide` and `arch` in semitones, `throb` as [depth, per second] of uneven dips
 * in loudness and pitch, `rough` as [amount, Hz] of breath, `alive` how much pitch (semitones), loudness and overtones
 * waver on their own.
 */
class Note {
  constructor(options) {
    Object.assign(this, { wait: 0, glide: 0, arch: 0, throb: [0, 1], attack: 0.02, release: 0.04, overtone: 0.04, rough: [0.08, 120], alive: 0 }, options);
    if (this.through) this.overtone *= this.through(2 * this.pitch) / this.through(this.pitch);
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
      const bend = this.glide * u + this.arch * 4 * u * (1 - u) - 1.3 * dip;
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
 * `shift` as factor, `bright` in dB per overtone, `growl` as [depth, per second] of uneven dips, `rough` as in Note,
 * `through` as in `way`, `air` as [loudness, width in Hz, pitch in Hz] of the breath one hears besides the voice.
 */
class Call {
  constructor({ call, wait = 0, loud, shift = 1, stretch = uniform(0.88, 1.15), bright = 0, growl = [0, 1], rough = [0.1, 120], air = [0.1, 900, 0], through = () => 1, fade }) {
    const last = call.pitch.length - 1, bend = uniform(-0.03, 0.03), arch = uniform(-0.02, 0.02);
    this.pitch = call.pitch.map((f, n) => Math.log2(f * shift) + bend * (n / last - 0.5) + arch * Math.sin((Math.PI * n) / last));
    const shake = call.level.length > 24 ? 0 : 1.5; // on finely traced curves it would only rattle
    this.level = call.level.map((db) => db + uniform(-shake, shake));
    const main = call.pitch[call.pitch.length >> 1] * shift, ground = through(main);
    this.partials = call.overtones.map((db, n) => (10 ** ((db + bright * n) / 20) * through(main * (n + 1))) / ground);
    if (air[2]) air = [(air[0] * through(air[2])) / ground, air[1], air[2]];
    Object.assign(this, { wait, loud: loud * 10 ** ((call.loud ?? 0) / 20), length: call.seconds * stretch, growl, rough, air, last, age: 0, phase: 0, turn: 0.25, beat: Math.random(), now: 0 });
    // the start and end are rounded off over 5 and 7 % of the call, or over `fade` seconds
    this.rise = fade ? this.length / fade : 20;
    this.fall = fade ? this.length / fade : 14;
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
    const { pitch, level, last, partials, growl, waver } = this, whirl = this.air[2] / rate, count = partials.length;
    const goals = (this.goals ??= new Float64Array(count)), steps = (this.steps ??= new Float64Array(count));
    // a song of many short notes has all of them waiting: nothing to work out for those yet
    if (first === block.length) return true;
    for (let n = 0; n < count; n++) goals[n] = partials[n] * 10 ** ((n ? 3 : 1) * clamp(waver[n].next(), -2, 1.5) / 20);
    // the overtones glide to their new strengths over the block: a jump clicks
    const waves = (this.waves ??= goals.slice()), pieces = Math.ceil((block.length - first) / 16);
    for (let n = 0; n < count; n++) steps[n] = (goals[n] - waves[n]) / pieces;
    const air = this.air[0], breath = this.breath.next(), wind = air ? this.wind.next() : breath, rough = this.rough[0];
    for (let i = first; i < block.length;) {
      const t = this.age / rate, u = t / this.length;
      if (u >= 1) return false;
      const at = u * last, k = Math.min(last - 1, Math.floor(at)), x = at - k, a = pitch[Math.max(0, k - 1)], b = pitch[k], c = pitch[k + 1], d = pitch[Math.min(last, k + 2)];
      const step = 2 ** (b + 0.5 * x * (c - a + x * (2 * a - 5 * b + 4 * c - d + x * (3 * (b - c) + d - a)))) / rate;
      this.beat += (growl[1] * uniform(0.4, 1.6) * 16) / rate;
      const goal = this.loud * 10 ** ((level[k] + (level[k + 1] - level[k]) * x) / 20) * (1 - growl[0] * (0.5 + 0.5 * sine(this.beat))) * smoothstep(Math.min(1, this.rise * u, this.fall * (1 - u)));
      const until = Math.min(block.length, i + 16), slope = (goal - this.now) / 16;
      let { now, phase, turn } = this;
      this.age += until - i;
      for (let n = 0; n < count; n++) waves[n] += steps[n];
      for (; i < until; i++) {
        now += slope;
        block[i] += now * (overtones(waves, (phase += step)) * (1 + rough * breath[i]) + air * wind[i] * sine((turn += whirl)));
      }
      Object.assign(this, { now, phase, turn });
    }
    return true;
  }
}

/**
 * A goose honk, whose colour changes all the way through: one period of the voice is worked out beforehand for every 20 ms
 * of the measured syllable (see `honkTables`), and the voice glides from one to the next, at the measured pitch with its
 * jumps. Where the syllable is rough, every other period is softer and noise comes in. `variant` picks the colour of the
 * voice. This costs a fraction of what `Call` would with 22 overtones.
 */
class Honk {
  constructor({ call, wait, loud, shift, stretch, rough, variant }) {
    const bend = uniform(-0.04, 0.04), arch = uniform(-0.03, 0.03), last = call.pitch.length - 1;
    this.pitch = Float32Array.from(call.pitch, (f, n) => f * shift * (1 + bend * (n / last - 0.5) + arch * Math.sin((Math.PI * n) / last)));
    this.level = Float32Array.from(call.level, (db) => 10 ** ((db + uniform(-1.5, 1.5)) / 20));
    this.tables = honkTables(call, variant);
    Object.assign(this, {
      wait, loud: loud * 10 ** (call.loud / 20), length: call.seconds * stretch, rough: call.rough, noise: rough,
      warp: uniform(0.85, 1.2), split: uniform(0.2, 0.55), wobble: uniform(0.004, 0.015), rate: uniform(11, 24), turn: Math.random(), age: 0, phase: 0, drift: 0, now: 0,
    });
  }
  play(block, rate) {
    let i = 0;
    if (this.wait > 0) {
      i = Math.min(block.length, Math.ceil(this.wait * rate));
      this.wait -= i / rate;
    }
    if (i === block.length) return true;
    this.breath ??= new Breath(rate, this.noise[1]);
    const { pitch, level, tables, rough, split, length } = this, breath = this.breath.next(), size = HONK - 1;
    while (i < block.length) {
      const seconds = this.age / rate, u = seconds / length;
      if (u >= 1) return false;
      const at = u * (pitch.length - 1), k = Math.min(pitch.length - 2, Math.floor(at)), x = at - k;
      const f = u ** this.warp * (tables.length - 1), j = Math.min(tables.length - 1, Math.floor(f)), y = f - j;
      const a = tables[j], b = tables[Math.min(tables.length - 1, j + 1)], harsh = rough[j];
      // the pitch is never quite still
      this.drift = 0.8 * this.drift + uniform(-0.006, 0.006);
      const step = ((pitch[k] + (pitch[k + 1] - pitch[k]) * x) * (1 + this.drift + this.wobble * sine(this.turn + this.rate * seconds)) * HONK) / rate;
      const goal = this.loud * (level[k] + (level[k + 1] - level[k]) * x) * smoothstep(Math.min(1, seconds / 0.008, (length - seconds) / 0.015));
      const until = Math.min(block.length, i + 16), slope = (goal - this.now) / 16;
      const noise = this.noise[0] + 0.35 * harsh, half = split * Math.min(1, 2 * harsh);
      let { now, phase } = this;
      this.age += until - i;
      for (; i < until; i++) {
        now += slope;
        phase += step;
        const n = phase & size;
        block[i] += now * (a[n] + (b[n] - a[n]) * y) * (1 + noise * breath[i]) * (1 + half * sine(phase / (2 * HONK)));
      }
      this.now = now;
      this.phase = phase % (2 * HONK);
    }
    return true;
  }
}

const HONK = 512; // samples of one period in the tables of `Honk`
// How much louder or softer each overtone is in three geese, in dB; the last one is far off, where the air has taken some of
// the highs. Set by hand.
const GOOSE_COLOURS = [
  [0, 0, 2, 2, 1, 0, -1, -2, -2, -1, 0, 0, 0, -1, -2, -3, -4, -5, -5, -5, -6, -6],
  [0, 0, -2, -1, 1, 2, 2, 1, 0, -1, -2, -1, -1, -2, -3, -4, -5, -6, -6, -7, -7, -8],
  [0, 0, 0, 0, 0, 0, 0, -1, -2, -3, -4, -6, -8, -10, -12, -14, -16, -18, -20, -22, -24, -26],
];
const HONK_TABLES = new Map();

/** The periods of the measured goose syllable `call` in colour `variant`, one per 20 ms, all equally strong. */
function honkTables(call, variant) {
  let colours = HONK_TABLES.get(call);
  if (!colours) HONK_TABLES.set(call, (colours = []));
  return (colours[variant] ??= call.frames.map((frame) => {
    // the fundamental of a goose is weak: in windy recordings, what is measured there is mostly wind
    const levels = frame.map((db, k) => 10 ** ((Math.min(db, k ? 0 : -24) + GOOSE_COLOURS[variant][k]) / 20));
    const power = Math.sqrt(levels.reduce((sum, v) => sum + v * v, 0));
    for (let k = 0; k < levels.length; k++) levels[k] *= 0.8 / power;
    return Float32Array.from({ length: HONK }, (_, i) => overtones(levels, i / HONK));
  }));
}

/** A call of a bird on the wing, which flies straight past: `at(seconds into the call)` is where it is then. */
class Passing extends Call {
  constructor(options) {
    super(options);
    this.at = options.path;
    this.place = this.at(0);
  }
  play(block, rate) {
    const alive = super.play(block, rate);
    this.place = this.at(this.age / rate);
    return alive;
  }
}

/**
 * The roar of a red deer stag, built the way a vocoder speaks. Every 20 ms `call` (see `composeRoar`) has the pitch, how
 * loud each band is and how much of it is noise. The voice is a row of pulses, one per period, never quite even,
 * each the shortest sound with that spectrum, so that they ring like a throat does instead of buzzing. The noise has the
 * same spectrum with random phases and swells once a period. Both pass through the throat and mouth, a tube closed at one
 * end that rings at `TRACT` times `spacing` in Hz. The stag pulls his larynx down towards the breastbone as he starts to
 * roar, so the resonances begin a third further apart, fall over the first part of the roar and then stand still (Fitch and
 * Reby 2001; Reby et al. 2005). A longer neck, a smaller `spacing`, makes a larger stag. `shift` scales the pitch,
 * `through` as in `way`. All of it is made at half the sample rate.
 */
class Roar {
  constructor({ call, wait = 0, loud, shift, spacing, through = () => 1 }) {
    Object.assign(this, { call, wait, loud, shift, spacing, frames: call.pitch.length, age: 0, next: 0, phase: 0, period: 160, hop: 0, responses: [], past: [0, 0, 0] });
    this.lowering = call.seconds * uniform(0.35, 0.5);
    // one filter for each resonance, with its memory; no two roars have quite the same throat
    // the tongue and lips are never quite still: each resonance wavers by itself, slowly, by 2 to 4 %
    this.tract = TRACT.map((k) => ({
      k: k * uniform(0.9, 1.1), peak: PEAK * uniform(0.7, 1.2), waver: uniform(0.02, 0.04), pace: uniform(0.6, 1.6), from: Math.random(),
      b0: 1, b1: 0, b2: 0, a1: 0, a2: 0, s1: 0, s2: 0,
    }));
    const low = ROARS.scale(ROARS.low), width = (ROARS.scale(ROARS.high) - low) / ROARS.count;
    // The measured bands already tell how loud each octave is, so the resonances only shape what lies within one: their
    // mean gain in power over an octave around each band is taken out again
    this.loss = Float64Array.from({ length: ROARS.count }, (_, b) => {
      const centre = 300 * (Math.exp(low + (b + 0.5) * width) - 1);
      const gain = new Array(9).fill(1);
      for (let x = -4; x <= 4; x++) {
        const f = centre * 2 ** (x / 8);
        for (const { k, peak } of this.tract) {
          const hz = k * spacing, ring = rings(hz, peak), apart = (hz * hz - f * f) ** 2, wide = f * ring.wide, A = 10 ** (ring.gain / 40);
          gain[x + 4] *= (apart + (wide * A) ** 2) / (apart + (wide / A) ** 2);
        }
      }
      return (9 * through(centre) ** 2) / gain.reduce((a, b) => a + b, 0);
    });
    // pulses and noise that are still sounding, kept apart
    this.voice = new Float32Array(2048);
    this.breath = new Float32Array(2048);
    // two all-passes smear each pulse over a few milliseconds, as a throat and a forest do: the spectrum stays, the buzz goes
    this.smear = [31, 89].map((size) => ({ line: new Float32Array(size), at: 0 }));
    this.slow = [0, 0];
  }
  /** The power of each band in frame `n`: of the voice (`noisy` false) or of the noise. */
  power(n, noisy) {
    const { power, noise } = this.call, groups = noise.length / this.frames;
    return Float64Array.from({ length: ROARS.count }, (_, b) => {
      const part = noise[n * groups + (b >> 2)];
      return power[n * ROARS.count + b] * this.loss[b] * (noisy ? part : 1 - part);
    });
  }
  /** One stretch of noise from sample `at` on, which fades into the one before and the next. */
  rush(at, power, rate) {
    const size = 1024, re = new Float64Array(size), im = new Float64Array(size), bins = binsOf(rate, ROARS, size);
    for (let b = 0; b < ROARS.count; b++) {
      const { list, sum } = bins[b];
      for (let n = 0; n < list.length; n += 2) re[list[n]] += (list[n + 1] * power[b]) / sum;
    }
    for (let k = 1; k < size / 2; k++) {
      const amp = Math.sqrt(re[k]);
      re[k] = amp * gauss();
      im[k] = amp * gauss();
    }
    transform(re, im);
    for (let i = 0; i < size; i++) this.breath[(at + i) & 2047] += re[i] * Math.sin((Math.PI * i) / size);
  }
  /** Set the resonances to how long the neck is `seconds` into the roar. */
  tune(seconds, rate) {
    const spacing = this.spacing * (1 + 0.34 * (1 - Math.min(1, seconds / this.lowering)) ** 2);
    for (const f of this.tract) {
      const hz = f.k * spacing * (1 + f.waver * sine(f.from + f.pace * seconds)), ring = rings(hz, f.peak);
      // a resonance near the top of what is made at this rate is left out
      const gain = hz < 0.4 * rate ? ring.gain : 0;
      const angle = (2 * Math.PI * Math.min(hz, 0.4 * rate)) / rate, A = 10 ** (gain / 40), alpha = (Math.sin(angle) * ring.wide) / (2 * hz), a0 = 1 + alpha / A;
      f.b0 = (1 + alpha * A) / a0;
      f.b1 = f.a1 = (-2 * Math.cos(angle)) / a0;
      f.b2 = (1 - alpha * A) / a0;
      f.a2 = (1 - alpha / A) / a0;
    }
  }
  /** Fill `out` with the next samples at `rate`. */
  speak(out, rate) {
    const { voice, breath, frames, tract } = this, { pitch, harsh } = this.call, step = 0.02 * rate, from = this.age, to = from + out.length;
    for (; this.hop < to; this.hop += 512) {
      const n = Math.floor((this.hop + 512) / step);
      if (n < frames) this.rush(this.hop, this.power(n, true), rate);
    }
    while (this.next < to) {
      const at = this.next / step - 0.5;
      if (at >= frames - 0.5) { this.next = Infinity; break; }
      const part = clamp(at, 0, frames - 1), low = Math.floor(part), high = Math.min(frames - 1, low + 1);
      const hz = (pitch[low] + (pitch[high] - pitch[low]) * (part - low)) * this.shift;
      // in a harsh roar the folds lose their beat
      this.period = (rate / hz) * (1 + (harsh ? 0.12 : 0.004) * clamp(gauss(), -2.5, 2.5));
      const loud = Math.sqrt(this.period) * (1 + 0.05 * clamp(gauss(), -2, 2));
      // between two frames, the pulse of one or the other, as often as it is near
      const n = Math.random() < part - low ? high : low;
      const response = (this.responses[n] ??= impulse(rate, ROARS, this.power(n, false), 512));
      const start = Math.ceil(this.next);
      for (let i = 0, x = start - this.next; x < 511; i++, x++) {
        const k = x | 0;
        voice[(start + i) & 2047] += loud * (response[k] + (response[k + 1] - response[k]) * (x - k));
      }
      this.next += this.period;
    }
    // nothing to hear of him below his own pitch: that would only thump
    const follow = 1 - Math.exp((-2 * Math.PI * 80) / rate), slow = this.slow, end = frames * step, ramp = 0.04 * rate;
    for (let i = 0; i < out.length; i++) {
      const j = (from + i) & 2047;
      let x = voice[j];
      for (const pass of this.smear) {
        const late = pass.line[pass.at], next = x + 0.6 * late;
        x = late - 0.6 * next;
        pass.line[pass.at] = next;
        if (++pass.at === pass.line.length) pass.at = 0;
      }
      this.phase += 1 / this.period;
      x += breath[j] * (0.92 + 0.55 * sine(this.phase));
      voice[j] = breath[j] = 0;
      if (!((from + i) & 63)) this.tune((from + i) / rate, rate);
      for (const f of tract) {
        const y = f.b0 * x + f.s1;
        f.s1 = f.b1 * x - f.a1 * y + f.s2;
        f.s2 = f.b2 * x - f.a2 * y;
        x = y;
      }
      // the voice dies away over a fifth of a second: the recorded ones fall 14 dB in about 0.1 s
      x *= smoothstep(Math.min(1, (from + i) / ramp)) * smoothstep(clamp((end - from - i) / (5 * ramp), 0, 1));
      x -= slow[0] += follow * (x - slow[0]);
      out[i] = x - (slow[1] += follow * (x - slow[1]));
    }
    this.age = to;
    return to < end;
  }
  play(block, rate) {
    let first = 0;
    if (this.wait > 0) {
      first = Math.min(block.length, Math.ceil(this.wait * rate));
      this.wait -= first / rate;
    }
    if (first === block.length) return true;
    const low = (this.low ??= new Float32Array(block.length / 2)), alive = this.speak(low, rate / 2), loud = 0.3 * this.loud;
    let [a, b, c] = this.past; // twice the samples, on a smooth curve through them
    for (let i = 0; i < low.length; i++) {
      const d = low[i];
      block[2 * i] += loud * b;
      block[2 * i + 1] += loud * ((9 * (b + c) - a - d) / 16);
      a = b; b = c; c = d;
    }
    this.past = [a, b, c];
    return alive;
  }
}

/**
 * A churr, made of separate pulses, `rate` a second: each is a quick downward glide through `pitch` (Hz), rough and dry,
 * with silence before the next one. `swell` is how loud it starts compared with how loud it gets, so that the level moves
 * smoothly from one phrase to the next.
 */
class Churr {
  constructor({ wait = 0, loud, pitch, rate, length, swell = 1 }) {
    Object.assign(this, { wait, loud, pitch, rate, length, swell, age: 0, at: 0, span: 0, next: 0, phase: 0, step: 0, slope: 0, strength: 0, drift: 1 });
  }
  play(block, rate) {
    this.breath ??= new Breath(rate, 500);
    let i = 0;
    if (this.wait > 0) {
      i = Math.min(block.length, Math.ceil(this.wait * rate));
      this.wait -= i / rate;
    }
    const breath = this.breath.next(), end = Math.ceil(this.length * rate), rise = 0.003 * rate;
    let { age, at, span, next, phase, step, slope, strength } = this;
    for (; i < block.length; i++, age++, at++) {
      if (age >= end) return false;
      if (at >= next) { // a new pulse
        const t = age / rate, period = rate / (this.rate * uniform(0.96, 1.04));
        this.drift = clamp(this.drift * uniform(0.992, 1.008), 0.97, 1.03);
        const middle = (this.pitch * this.drift * uniform(0.98, 1.02)) / rate;
        at = 0;
        next = period;
        span = Math.min(0.02 * rate, 0.65 * period);
        step = 1.3 * middle;
        slope = (-0.65 * middle) / span;
        strength = this.loud * (1 + (this.swell - 1) * Math.max(0, 1 - t / 0.8)) * uniform(0.8, 1.2) * Math.min(1, t / 0.03, (this.length - t) / 0.03);
      }
      if (at >= span) continue;
      const left = 1 - at / span;
      phase += (step += slope);
      block[i] += strength * smoothstep(Math.min(1, at / rise)) * left * left * (1 + 0.5 * breath[i]) * sine(phase);
    }
    Object.assign(this, { age, at, span, next, phase: phase - Math.floor(phase), step, slope, strength });
    return true;
  }
}

/** Overtones of a snipe's drumming, from the drumming tone upwards, in dB; after the recordings, the upper ones set lower here. */
const FLUTTER = [0, -11, -10, -19, -21, -28].map((db) => 10 ** (db / 20));

/**
 * One dive of a drumming snipe. The two outer tail feathers, spread out, flutter like flags in the air rushing past, and
 * the faster the bird flies, the higher and louder they hum (van Casteren et al. 2010). The bird trembles its wings as it
 * dives, which shades the tail about eleven times a second, so that the hum bleats: in each beat the pitch arches and the
 * loudness swells and falls. Recorded dives last 1.3 to 2.4 s, begin near 260 to 320 Hz and rise by about a sixth, with
 * 9.5 to 13 beats a second. `path(seconds)` is where the bird is, `pitch` the hum at full speed.
 */
class Drumming {
  constructor({ wait = 0, loud, pitch, length, path }) {
    Object.assign(this, {
      wait, loud, pitch, length, path, place: path(0), age: 0, phase: 0, beat: Math.random(), pace: uniform(10, 12.5), strength: 1,
      arch: uniform(0.07, 0.11), dip: uniform(0.28, 0.44), peak: uniform(0.55, 0.75), now: 0, step: 0, low: 0,
    });
  }
  play(block, rate) {
    if (!this.waver) { // no two beats and no two overtones stay alike
      const dt = block.length / rate;
      this.waver = FLUTTER.map(() => new Smooth(0.15, dt));
      this.levels = new Float64Array(FLUTTER.length);
      this.breath = new Breath(rate, 180);
      this.air = new Breath(rate, 700);
    }
    let i = 0;
    if (this.wait > 0) {
      i = Math.min(block.length, Math.ceil(this.wait * rate));
      this.wait -= i / rate;
      if (i === block.length) return true;
    }
    const { waver, levels, peak } = this, breath = this.breath.next(), air = this.air.next();
    const tones = waver.map((w, n) => FLUTTER[n] * 10 ** ((3 * clamp(w.next(), -2, 1.5)) / 20));
    while (i < block.length) {
      const u = this.age / rate / this.length;
      if (u >= 1) return false;
      const size = Math.min(16, block.length - i), until = i + size;
      this.beat += (this.pace * (1 + 0.12 * u) * size) / rate;
      if (this.beat >= 1) { // a new beat of the wings, never quite like the last
        this.beat -= 1;
        this.strength = uniform(0.75, 1.1);
        this.pace *= uniform(0.96, 1.04);
        this.pace = clamp(this.pace, 9.5, 13);
      }
      // the speed rises as it dives and falls as it pulls out, and with it pitch and loudness
      const speed = u < peak ? smoothstep(u / peak) : 1 - 0.55 * smoothstep((u - peak) / (1 - peak));
      const wing = sine(0.5 * this.beat);
      const goal = this.pitch * (0.82 + 0.18 * speed) * (1 + this.arch * (wing - 0.64)) / rate;
      const level = this.loud * speed * Math.sqrt(speed) * smoothstep(Math.min(1, 6 * u, 5 * (1 - u))) * (this.dip + (1 - this.dip) * wing * wing * this.strength);
      const from = this.now, climb = (level - from) / size, glide = (goal - (this.step || goal)) / size;
      let { phase } = this, step = this.step || goal, loud = from;
      for (let n = 0; n < levels.length; n++) levels[n] = tones[n];
      for (; i < until; i++) {
        phase += (step += glide);
        loud += climb;
        // the fluttering vanes hum unsteadily, and the air rustles past them
        this.low += 0.04 * (air[i] - this.low);
        block[i] += loud * (overtones(levels, phase) * (1 + 0.55 * breath[i]) + 0.14 * (air[i] - this.low));
      }
      this.phase = phase - Math.floor(phase);
      this.step = step;
      this.now = loud;
      this.age += size;
    }
    this.place = this.path(this.age / rate);
    return true;
  }
}

/** A whole number from `lo` to `hi`, both included. */
const count = ([lo, hi]) => lo + Math.floor((hi - lo + 1) * Math.random());
const middlePitch = (note) => note.pitch[note.pitch.length >> 1];

/** Loudness in dB of the partials of a hovering bumblebee's wings, from the wingbeat upwards, after the recordings; their phases are spread so that they never add up to one sharp pulse per beat. */
const WING = [0, -3, -9, -13, -16, -20, -23, -26].map((db, n) => ({ level: 10 ** (db / 20), cos: Math.cos((-Math.PI * n * (n + 1)) / 8), sin: Math.sin((-Math.PI * n * (n + 1)) / 8) }));
/** Bumblebees buzz in a flower to shake the pollen out: flight muscles without wings, so higher (De Luca et al. 2013: 324 Hz) and muffled by the petals. */
const PETALS = [0.3, 0.1, 0.03], BUZZ = 2.1; // times the wingbeat

/**
 * A bumblebee on its way over a few flowers: it comes, hovers, lands, sits in silence or buzzes, takes off and leaves.
 * Its way is a chain of smooth moves, and how hard the wings push (`thrust`, in body weights: what it carries times gravity
 * and speeding up together) sets everything else. Pitch rises a little with thrust: stroke amplitude takes a load, and
 * the wingbeat rises at most about thrust ** 0.1 (means in Combes et al. 2020), here 0.2 to be heard. Loudness follows
 * the wing speed (thrust ** 1.5), higher partials gain on top with the longer stroke (amplitude ~ thrust ** 0.4, the n-th
 * partial ~ amplitude ** (n - 1)). The first partial radiates like a dipole, loudest ahead, the second all round, loudest
 * at the sides (measured on a tethered blowfly, Sueur et al. 2005); carrying this over to all odd and even partials of a
 * bee is our assumption. In fast flight that evens out, and the noise of the vortices grows (Bae and Moon 2008).
 */
class Bee {
  constructor({ bee, pitch, loud }) {
    let at, load = 0, seconds = 0;
    const legs = (this.legs = []), far = () => spot(uniform(-0.9, 0.9), uniform(9, 14), uniform(0.8, 2)), apart = (a, b) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    const near = ({ x, y, z }, reach, up) => ({ x: x + uniform(-reach, reach), y: y + uniform(-reach, reach), z: z + up + uniform(-reach, reach) / 2 });
    /** Move to `to`; `wings`: 1 flying, 0 still, 2 buzzing in a flower. */
    const go = (to, long, wings = 1) => {
      legs.push({ from: at, to, seconds: long, wings, load });
      at = to;
      seconds += long;
    };
    const start = (at = far());
    let flower = { x: uniform(-2.5, 2.5), y: uniform(0.8, 3), z: uniform(0.25, 0.7) };
    go(near(flower, 0.1, 0.25), apart(at, flower) / uniform(2, 3));
    for (let n = 2 + Math.floor(3 * Math.random()); n > 0; n--) {
      for (let k = Math.floor(3 * Math.random()); k >= 0; k--) go(near(flower, 0.08, 0.2), uniform(0.4, 0.9));
      go(flower, uniform(0.45, 0.7));
      go(flower, logUniform([0.5, 3]), 0);
      if (Math.random() < 0.25) {
        for (let k = Math.floor(3 * Math.random()); k >= 0; k--) {
          go(flower, logUniform([0.2, 1.2]), 2);
          go(flower, uniform(0.15, 0.6), 0);
        }
      }
      load += uniform(0.03, 0.09); // heavier with nectar, so every take-off hums a little higher
      go(near(flower, 0.05, 0.3), uniform(0.4, 0.55));
      if (n === 1) break;
      const next = { x: clamp(flower.x + uniform(-1.5, 1.5), -3, 3), y: clamp(flower.y + uniform(-1.2, 1.2), 0.6, 4), z: uniform(0.25, 0.7) };
      go(near(next, 0.1, 0.25), 0.4 + apart(flower, next) * uniform(0.6, 0.9));
      flower = next;
    }
    const away = far();
    go(away, apart(at, away) / uniform(2, 3));
    Object.assign(bee, { x: start.x, y: start.y, z: start.z });
    Object.assign(this, {
      bee, pitch, loud, seconds, place: { ...start }, wait: 0, leg: 0, age: 0, phase: 0, wings: 0, angle: Math.atan2(flower.y - start.y, flower.x - start.x),
      step: 0, hiss: 0, high: 0, low: 0, lower: 0, sin: new Float64Array(WING.length), cos: new Float64Array(WING.length), add: new Float64Array(2 * WING.length),
    });
  }
  play(block, rate) {
    const dt = block.length / rate;
    let leg = this.legs[this.leg];
    for (this.age += dt; leg && this.age >= leg.seconds; leg = this.legs[++this.leg]) this.age -= leg.seconds;
    if (!leg) return false;
    // where it is, how fast and how much it speeds up: a move without jerks
    const { from, to } = leg, long = leg.seconds, s = this.age / long, place = this.place;
    const done = s * s * s * (10 - 15 * s + 6 * s * s), speed = (30 * s * s * (1 - s) * (1 - s)) / long, speedUp = (60 * s * (1 - s) * (1 - 2 * s)) / (long * long);
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z, vx = dx * speed, vy = dy * speed, fast = Math.hypot(vx, vy, dz * speed);
    place.x = from.x + dx * done;
    place.y = from.y + dy * done;
    place.z = from.z + dz * done;
    this.shake ??= [0.08, 0.5, 0.15, 0.9, ...WING.map(() => 0.12)].map((seconds) => new Smooth(seconds, dt));
    const shake = this.shake.map((w) => clamp(w.next(), -2, 2)), [quick, slow, waver, turn] = shake;
    const thrust = clamp(((1 + leg.load) * Math.hypot(dx * speedUp, dy * speedUp, dz * speedUp + 9.81)) / 9.81 * (1 + 0.07 * quick + 0.05 * slow), 0.6, 1.8);
    // it heads where it flies, and turns about while it hovers
    if (fast > 0.3) this.angle += Math.atan2(Math.sin(Math.atan2(vy, vx) - this.angle), Math.cos(Math.atan2(vy, vx) - this.angle)) * Math.min(1, dt / 0.15);
    else this.angle += 2.5 * turn * dt;
    const buzzing = leg.wings === 2;
    this.wings += ((leg.wings ? 1 : 0) - this.wings) * (1 - Math.exp(-dt / 0.035));
    if (!leg.wings && this.wings < 0.001) {
      this.sin.fill(0);
      this.cos.fill(0);
      this.hiss = 0;
      return true;
    }
    const ahead = -(Math.cos(this.angle) * place.x + Math.sin(this.angle) * place.y) / Math.hypot(place.x, place.y, HEAD - place.z);
    const advance = fast / 7.8; // flight speed over the speed of the wing tips
    const round = Math.min(1, 0.2 + 1.6 * advance), odd = Math.sqrt(round + (1 - round) * ahead * ahead);
    const fade = (this.leg ? 1 : Math.min(1, this.age / 1.2)) * (this.leg < this.legs.length - 1 ? 1 : Math.min(1, (long - this.age) / 1.5));
    const loud = this.loud * this.wings * fade * (buzzing ? 1 : thrust ** 1.5), stroke = thrust ** 0.4;
    const step = (this.pitch * (buzzing ? BUZZ : thrust ** 0.2) * 2 ** ((0.25 * waver + 0.1 * quick) / 12)) / rate;
    const pieces = 8, size = block.length / pieces, { sin, cos, add } = this, count = WING.length;
    for (let n = 0, longer = 1; n < count; n++, longer *= stroke) {
      const partial = WING[n], level = buzzing ? (PETALS[n] ?? 0) * loud : partial.level * longer * (n & 1 ? 1 : odd) * loud * 10 ** (0.08 * shake[4 + n]);
      add[n] = (level * partial.cos - sin[n]) / pieces;
      add[count + n] = (level * partial.sin - cos[n]) / pieces;
    }
    // noise of the vortices, most of it as the wings turn at both ends of the stroke; behind the bee also their wind
    const hiss = buzzing ? 0 : 0.8 * this.loud * this.wings * fade * thrust ** 1.25 * (1 + 2 * advance) * (1 + Math.max(0, -ahead));
    const pole = (f) => 1 - Math.exp((-2 * Math.PI * f) / rate), up = pole(180), down = pole(450), top = pole(1800);
    const rise = (hiss - this.hiss) / block.length, turnUp = (step - (this.step || step)) / block.length;
    let { phase, high, low, lower } = this, hissing = this.hiss, pace = this.step || step;
    for (let i = 0; i < block.length;) {
      for (let n = 0; n < count; n++) {
        sin[n] += add[n];
        cos[n] += add[count + n];
      }
      for (const until = i + size; i < until; i++) {
        phase += (pace += turnUp);
        const half = sine(phase + 0.25), twice = 2 * half;
        let a = 0, b = 0, c = 0, d = 0;
        for (let n = count - 1; n >= 0; n--) {
          let next = sin[n] + twice * a - b;
          b = a;
          a = next;
          next = cos[n] + twice * c - d;
          d = c;
          c = next;
        }
        const white = gauss();
        high += up * (white - high);
        low += down * (white - high - low);
        lower += top * (low - lower);
        block[i] = a * sine(phase) + c * half - d + (hissing += rise) * lower * (1 + 0.6 * sine(2 * phase));
      }
    }
    Object.assign(this, { phase: phase - Math.floor(phase), high, low, lower, step, hiss });
    return true;
  }
}

/**
 * How far two swaying trees must have moved apart since they last slid before the contact gives way, as a share of how far
 * a steady wind of 8 m/s bends them, and the wind in m/s at the trees under which they stay quiet. Both set by hand, so
 * that wood creaks now and then in a fresh wind, a few times a minute, and not at all with the strength slider near calm.
 */
const BREAKAWAY = 0.5, FRESH = 8;

/**
 * A pair of trees that creak, at `place`: each sways at its own pace, and the wood at the contact passes on some pitches
 * better than others. Damp wood takes the energy out in a few milliseconds, so these are broad bands, not ringing tones.
 */
function creaker(place) {
  const hz = uniform(0.22, 0.4), sway = [hz, hz * uniform(1.15, 1.5)].map((f) => ({ hz: f, turn: 2 * Math.PI * f, damping: uniform(0.047, 0.088), x: 1, w: 0 }));
  const low = logUniform([220, 560]);
  // [Hz, share, seconds to fade to 1/e]
  const modes = [
    [low, 1, uniform(0.0025, 0.005)], [low * uniform(1.7, 2.4), 0.8, uniform(0.002, 0.004)],
    [low * uniform(3, 4.2), 0.5, uniform(0.0015, 0.003)], [uniform(2200, 3000), 0.25, uniform(0.001, 0.002)],
  ];
  return { ...place, sway, modes, held: 0, wait: uniform(0, 3) };
}

/**
 * One slide of wood over wood: a row of sharp little jumps. Few a second are heard as clicks, more as a rattle, and very
 * many even ones as a groan with all its overtones. The high ones of the recordings squeak, so these are lowered.
 */
class Creak {
  constructor(courses, modes, loud) {
    // The rate is that of one traced creak, a little higher or lower and slower: mixing two rates would make jumps that no
    // wood makes. The loudness goes some of the way to that of another.
    const course = any(courses), other = any(courses), weight = uniform(0.2, 0.8);
    // never shorter than traced, or a slow bend would turn into a sudden one
    const n = Math.max(8, Math.round(course.rate.length * uniform(1, 1.25)));
    const own = resample(course.level, n), theirs = resample(other.level, n);
    const higher = uniform(-0.2, 0.2), tune = uniform(0.94, 1.06), played = (r) => Math.log(r > 60 ? 60 * (r / 60) ** 0.65 : r) + higher;
    Object.assign(this, {
      wait: 0, seconds: 0.02 * n, loud, age: 0, phase: 0, next: Math.random(), carry: 0, low: 0, top: 0, in1: 0, in2: 0, out1: 0, out2: 0,
      // ln of the jumps a second, the fast ones lowered, and the loudness as an amplitude
      rate: resample(course.rate.map(played), n),
      level: own.map((db, i) => 10 ** (((1 - weight) * db + weight * theirs[i]) / 20)),
      modes: modes.map(([hz, share, fade]) => ({ hz: hz * tune, share, fade, y1: 0, y2: 0, x1: 0, x2: 0 })),
    });
  }

  play(block, rate) {
    const { modes, seconds } = this, dt = block.length / rate, last = this.rate.length - 1;
    const at = (values, age) => {
      const x = clamp(age / 0.02, 0, last), i = Math.min(last - 1, x | 0);
      return values[i] + (x - i) * (values[i + 1] - values[i]);
    };
    const on = this.age < seconds, jumps = Math.exp(at(this.rate, this.age)), then = Math.exp(at(this.rate, this.age + dt));
    // many small jumps carry each less than a few big ones; it starts and stops without a jolt
    const loud = (age) => this.loud * at(this.level, age) * Math.min(1, age / 0.02, Math.max(0, seconds - age) / 0.03 + 0.1) * Math.sqrt(40 / Math.max(40, jumps));
    const height = on ? loud(this.age) : 0, ends = on ? loud(this.age + dt) : 0;
    // even rows for a groan, ragged ones for single clicks
    const even = clamp((jumps - 25) / 60, 0, 1), wobble = 0.25 + (0.004 - 0.25) * even, spread = 0.35 + (0.06 - 0.35) * even;
    const rows = modes.map((m) => {
      const r = Math.exp(-1 / (m.fade * rate)), w = (2 * Math.PI * m.hz) / rate;
      return [2 * r * Math.cos(w), r * r, (m.share * (1 - r * r)) / 2];
    });
    // a sharp step in the force on the wood: overtones fall off above 700 Hz; nothing below 150 Hz gets out
    const soft = 1 - Math.exp((-2 * Math.PI * 700) / rate), k = Math.tan((Math.PI * 150) / rate), norm = 1 / (1 + Math.SQRT2 * k + k * k);
    const a1 = 2 * (k * k - 1) * norm, a2 = (1 - Math.SQRT2 * k + k * k) * norm;
    let { phase, next, carry, low, top, in1, in2, out1, out2 } = this;
    const dull = 1 - Math.exp((-2 * Math.PI * 3000) / rate);
    for (let i = 0; i < block.length; i++) {
      const share = i / block.length, step = (jumps + (then - jumps) * share) / rate;
      let x = carry;
      carry = 0;
      if (on && (phase += step) >= next) {
        const a = (height + (ends - height) * share) * Math.exp(spread * gauss()), late = Math.min(1, (phase - next) / step);
        // between two samples, so that the period of a groan stays exact
        x += a * late;
        carry = a * (1 - late);
        phase -= next;
        next = Math.max(0.3, 1 + wobble * gauss());
      }
      low += soft * (x - low);
      let out = 0.15 * low;
      for (let n = 0; n < 4; n++) {
        const m = modes[n], [c1, c2, gain] = rows[n];
        const y = c1 * m.y1 - c2 * m.y2 + gain * (low - m.x2);
        m.x2 = m.x1;
        m.x1 = low;
        m.y2 = m.y1;
        m.y1 = y;
        out += y;
      }
      const high = norm * (out - 2 * in1 + in2) - a1 * out1 - a2 * out2;
      in2 = in1;
      in1 = out;
      out2 = out1;
      out1 = high;
      // and it falls off softly above 3 kHz, for taste
      top += dull * (high - top);
      block[i] = 30 * top;
    }
    Object.assign(this, { phase, next, carry, low, top, in1, in2, out1, out2 });
    this.age += dt;
    return this.age < seconds + 0.05;
  }
}

const RINGING = new Float32Array(HOP); // room for all Knocks to work in
/**
 * Knocks that ring at the pitches `modes` ([Hz, loudness, seconds, hollow]); `strikes` holds the time and loudness of each,
 * with `tune` a factor on the pitches for that one and with `hollow` a further one on those of the modes marked so.
 * `click` is the noise of the contact itself, `rough` as in Note, `loose` how much pitch and balance differ between strikes.
 */
class Knocks {
  constructor(options) {
    Object.assign(this, { attack: 0.001, loose: 0, click: 0, rough: [0, 500], through: () => 1 }, options, { next: 0, since: Infinity, hit: 0, low: 0 });
    const ground = this.through(this.pitch);
    this.modes = this.modes.map(([pitch, loud, fade, hollow]) => ({ pitch, loud: (loud * this.through(pitch)) / ground, fade, hollow, x: 0, y: 0, cos: 0, sin: 0 }));
    this.click *= this.through(4000) / ground;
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
        const { loud, tune = 1, hollow = 1 } = strikes[this.next++];
        this.tune = tune;
        this.hit = this.loud * loud;
        this.since = 0;
        this.late = this.contact = 1;
        for (const m of modes) { // each mode is a pointer that turns and shrinks
          const turn = (2 * Math.PI * m.pitch * this.tune * (m.hollow ? hollow : 1) * (1 + uniform(-this.loose, this.loose))) / rate, fall = Math.exp(-1 / rate / m.fade);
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
 * The course of one howl of `length` seconds, as one of the four types of Palacios et al. (2007): flat, breaking (the pitch
 * jumps), wavy or both, about as often as in their wolves howling alone or, with `chorus`, in choruses (which start with
 * simple howls and grow more modulated, Harrington 1989: `late` from 0 to 1). Jumps up come early and jumps down late, so
 * that the howl is highest near its start. How far each type swings follows the ranges of their pitch.
 */
function howlShape(length, chorus, late = 0.5) {
  const r = Math.random(), [flat, breaking, wavy] = chorus ? [0.04, 0.62, 0.15] : [0.11, 0.61, 0.07];
  const simple = chorus && Math.random() > 0.4 + late;
  const type = r < flat || (simple && r > 0.7) ? "flat" : r < flat + breaking ? "breaking" : r < flat + breaking + wavy ? "wavy" : "both";
  const shape = type === "flat"
    ? { rise: uniform(1, 3), sag: uniform(0.3, 1.2), drop: uniform(0.5, 2) }
    : { rise: uniform(3, 7), sag: uniform(1.5, 4.5), drop: uniform(1, 5) };
  shape.climb = uniform(0.07, 0.22);
  shape.waves = (type === "wavy" || type === "both") && { depth: uniform(0.8, 2.3), rate: uniform(0.35, 1.1), phase: Math.random() };
  shape.breaks = [];
  if (type === "breaking" || type === "both") {
    for (let n = count(type === "both" ? [2, 4] : [1, 3]); n > 0; n--) {
      const up = Math.random() < 0.7;
      shape.breaks.push({ at: length * uniform(...(up ? [0.06, 0.35] : [0.4, 0.8])), by: uniform(2, 5) * (up ? 1 : -1) });
    }
  }
  return shape;
}

/**
 * A howl: rises by `rise` semitones at the start, then sinks by `sag`, faster at the end, where it drops by `drop`. `waves`
 * swing the pitch up and down, and at each of `breaks` it jumps, up by `by` semitones at `at` seconds or, below zero, down.
 */
class Howl {
  constructor(options) {
    Object.assign(this, options, { age: 0, phase: 0 });
    const { through, pitch } = this;
    if (through) this.partials = this.partials.map((v, n) => (v * through(pitch * (n + 1))) / through(pitch));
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
        const share = i / block.length, { waves } = this;
        let bend = before + (sway - before) * share - this.rise * Math.exp(-t / this.climb) - this.sag * u - this.drop * smoothstep(clamp((u - 0.8) / 0.2, 0, 1));
        let cracking = 0;
        for (const { at, by } of this.breaks) {
          bend -= by / (1 + Math.exp((t - at) / 0.015));
          cracking += 0.25 * Math.exp(-(((t - at) / 0.05) ** 2));
        }
        // the swings start gently and are never quite regular
        if (waves) bend += waves.depth * smoothstep(Math.min(1, t / 1.5)) * Math.sin(2 * Math.PI * (waves.rate * t + waves.phase) + 0.9 * Math.sin(2.3 * waves.rate * t));
        step = (this.pitch * 2 ** (bend / 12)) / rate;
        // the voice only settles after a moment and falls apart at the end
        unsteady = 0.02 + 0.2 * Math.exp(-t / 0.12) + 0.2 * smoothstep(clamp((u - 0.8) / 0.2, 0, 1)) + cracking;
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
  constructor(rate, seconds = 0.6, near = 9, far = 14, { first = 0, random = Math.random, upTo = 2800 } = {}) {
    const size = 2 ** Math.ceil(Math.log2((seconds * rate) / 2 + HOP));
    // everything is stored twice in a row, so that no reading has to wrap around
    Object.assign(this, { data: new Float32Array(2 * size), first: new Float32Array(2 * size), size, mask: size - 1, at: 0, low: 0, damp: 1 - Math.exp((-2 * Math.PI * upTo) / rate), quiet: 0, tail: Math.ceil((seconds * rate) / HOP) + 1 });
    this.wet = new Float32Array(HOP / 2);
    this.other = new Float32Array(HOP / 2);
    this.last = [0, 0];
    // for headphones: what differs between the ears fades below this pitch, as in a diffuse field (1 / (1 + 2 (f / 360 Hz)²))
    Object.assign(this, { both: 0, follow: 1 - Math.exp((-2 * Math.PI * 360) / rate) });
    const echoes = (count, time) => {
      const all = Array.from({ length: count }, () => {
        const t = time();
        return { delay: Math.round((t * rate) / 2), loud: 10 ** ((-2.2 * t) / seconds) * (random() < 0.5 ? -1 : 1) };
      });
      const energy = Math.sqrt(all.reduce((sum, e) => sum + e.loud ** 2, 0));
      const even = all.map((e) => ({ ...e, loud: e.loud / energy }));
      while (even.length % 4) even.push({ delay: 0, loud: 0 }); // `gather` takes four at once
      return even;
    };
    this.near = echoes(near, () => first + 0.25 * seconds * random() ** 2.5);
    this.ears = [0, 1].map(() => echoes(far, () => 0.012 + (0.75 * seconds - 0.02) * random() ** 1.6));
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
  /** Echo `input` into both channels, as loud as the input itself. `from` and `to` tell how much it is for headphones at both ends of the block. */
  play(input, left, right, from = 0, to = from) {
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
    if (from || to) {
      this.alike(left, right, from, (to - from) / HOP);
      this.at = (at + size) & mask;
      return;
    }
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
  /** Like the end of `play`, with the two ears alike at low pitches: `share` of that, changing by `slope` per sample. */
  alike(left, right, share, slope) {
    const { wet, other, first, follow } = this, size = wet.length;
    this.gather(first, this.ears[0]);
    other.set(wet);
    this.gather(first, this.ears[1]);
    let [lastLeft, lastRight] = this.last, { both } = this;
    for (let i = 0; i < 2 * size; i++) {
      const n = i >> 1, l = i & 1 ? other[n] : 0.5 * (lastLeft + other[n]), r = i & 1 ? wet[n] : 0.5 * (lastRight + wet[n]);
      if (i & 1) { lastLeft = other[n]; lastRight = wet[n]; }
      both += follow * (0.5 * (l - r) - both);
      const cut = (share + slope * i) * both;
      left[i] += l - cut;
      right[i] += r + cut;
    }
    this.last = [lastLeft, lastRight];
    this.both = both;
  }
}

/**
 * The echo of the house fronts along a street, for thunder. Measured in a street 8 m wide and 18 m high, sound fades by
 * 60 dB in 1.25 s at 5 kHz to 1.5 s at 500 Hz: the fronts swallow 3 to 9 % and scatter 15 to 80 % of what hits them, and
 * the rest leaves through the open top (Billon and Picaut 2010). The same estimate gives about 1.5 s for 18 m between
 * houses 18 m high. The first reflection comes from the house across, after 25 ms (4 to 5 m farther than the sound itself
 * has come). The rough fronts leave no regular flutter, so the reflections come at random times. These have their own dice,
 * so that the rest of the sound stays as it is without them.
 */
function facades(rate) {
  let seed = 1849;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  // `Woods` fades by 44 dB within its `seconds`, so 1.05 s for 60 dB in 1.4 s
  return new Woods(rate, 1.05, 14, 16, { first: 0.025, random, upTo: 1200 }); // softer highs are taste
}

/**
 * How loud the echoes are next to the thunder itself, as a gain, for a strike `km` away. Sound from above that reaches into
 * the street is thrown back and forth until it leaves at the top. For a street as wide as it is high, the echoes then carry
 * about 2.7 sin(elevation) times the energy of the sound itself (the balance of what comes in through the top and what is
 * lost, with 6 % swallowed at the fronts); the channel is heard around 2.5 km up. Capped at 1.6 times.
 */
const echoGain = (km) => Math.sqrt(Math.min(1.6, (2.7 * 2.5) / Math.hypot(2.5, km)));

/** Like `between` for the wind, from f^4 of the pitch and of both edges: no exponentials, so phones can afford it. */
const band = (q, low, high) => (q * high) / ((q + low) * (q + high));

/** Power passed between the pitches `low` and `high`; all pitches are logarithms of Hz. */
const between = (x, low, high, steep) => 1 / ((1 + Math.exp(2 * steep * (low - x))) * (1 + Math.exp(2 * steep * (x - high))));

class Engine {
  constructor({ calls, head, thunder, stag, creak, fire, ...model }, sampleRate) {
    this.measured = calls; // animal calls
    this.crackles = fire; // single crackles of burning wood, by kind
    this.stag = stag; // what roars are like
    this.creakCourses = creak; // the course of how fast and how loud creaks go
    this.calls = []; // {layer, x, y, z, seconds, loud} of every call and breaking wave since the caller last emptied it
    this.rate = sampleRate;
    this.dt = HOP / sampleRate;
    const silent = () => Object.fromEntries(Object.values(LAYERS).flat().map((layer) => [layer, 0]));
    this.params = {
      ...silent(),
      strength: 0.25, swing: 1.4, pace: 1, spacing: 6.5, hoot: -6, brightness: -0.25, width: 1, // hoot: owl pitch in semitones from the real one
      ears: 0, // 0: loudspeakers, where `width` sets how far apart the channels are; 1: headphones
      walls: 0, // how much of their echo the house fronts of a street add to thunder; 1 is all of it
      place: 0, // 0: everything is ahead, 1: around the listener, but the water ahead, 2: everything around
      background: 0, // dB on top for the layers in `STEADY` and the far surf; it changes how loud they are, but neither the creaking trees nor `weather`
      lightning: 0, strikes: 2, distance: 4, power: 0.5, bangs: 0, // strikes per minute, distance in km; lightning is only seen, never heard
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
    // for the wind, worked out once: f^4, f^1.7, and the 1/f rush of rock above 80 Hz
    this.knotF4 = Float64Array.from(knots, (k) => this.binFreq[k] ** 4);
    this.knotEar = Float64Array.from(knots, (k) => this.binFreq[k] ** 1.7);
    this.knotRock = Float64Array.from(knots, (k) => 300 / this.binFreq[k] / (1 + (80 / this.binFreq[k]) ** 4));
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
    this.re = new Float64Array(N);
    this.im = new Float64Array(N);
    this.ll = new Float64Array(knots.length); // power in the left ear, in the right one, and what both share
    this.rr = new Float64Array(knots.length);
    this.lr = new Float64Array(knots.length);
    this.db = new Float64Array(BANDS);
    // Headphones: `headphones` for noise, drops and new thunder; `worn` moves there over a few blocks, for what plays on.
    Object.assign(this, { headphones: false, worn: 0, before: 0, skewed: false });
    this.li = new Float64Array(knots.length); // imaginary part of what both ears share
    this.ears = new Ears(head, sampleRate);
    this.buses = []; // mono sound per direction in this block, on its way to the two ears
    this.sounding = []; // the directions whose bus holds some
    this.mixed = Array.from({ length: 4 }, () => new Float64Array(HOP + 1)); // the spectra of both ears, added up over the buses
    this.busRe = new Float64Array(BLOCK);
    this.busIm = new Float64Array(BLOCK);
    this.mono = new Float32Array(HOP);
    this.rest = 0; // blocks until the next drop may be filtered
    this.stance = undefined; // how much of each `place` the listener is in; follows `params.place`
    this.shifting = false; // is it on the way to another one?
    this.moves = 0; // counts the blocks on the way
    this.heads = []; // noise weights per direction, filled when needed
    this.everywhere = this.weights((k) => [1, 1, diffuse(this.binFreq[k]), 0]);
    this.airs = {}; // what air leaves of the power at each knot, for far noise
    this.tail = [new Float32Array(3 * N), new Float32Array(3 * N)]; // room for a grain of `LONG` samples that starts late in a block
    this.out = [new Float32Array(HOP), new Float32Array(HOP)];
    this.kinds = {};
    for (const [name, stats] of Object.entries(model)) this.kinds[name] = this.prepare(stats);
    this.kinds.rain = { tint: [], tone: new Float64Array(BANDS) };
    this.kinds.animals = { tint: [], tone: new Float64Array(BANDS), voices: [], block: new Float32Array(HOP), woods: new Woods(sampleRate), send: new Float32Array(HOP), lake: new Woods(sampleRate, 2.2, 13, 20), over: new Float32Array(HOP) };
    this.kinds.storm = {
      tint: [], tone: new Float64Array(BANDS), strikes: [], wait: 0, cell: new Smooth(200, this.dt), heard: false, near: [0, 1].map(() => new Float32Array(HOP / 2 + 3)),
      model: thunder, filters: [], shapes: [], place: spot(0, 4000, 2500), // no traced band needs more than half the samples
    };
    this.setupScene();
    this.setupAnimals();
    this.setupBrook();
    this.setupFire();
    this.setupPlaces();
  }

  /**
   * What the other places make of each source: `behind` mirrors it behind the listener and `up` raises it, `middle` is where
   * it is instead. What lives in the `sea` stays ahead with the waves, until those are all around too.
   */
  setupPlaces() {
    const { wind, rain } = this.kinds, { animals, brook } = this.kinds;
    const half = (list, more) => list.forEach((source, n) => Object.assign(source, { behind: n % 2 === 1, ...more }));
    for (const list of [wind.gaps, wind.trees]) half(list);
    wind.field.behind = true;
    for (const list of [animals.crickets, animals.frogs, animals.toads, animals.bellied, animals.wolves, animals.cows, animals.deer.stags]) half(list);
    for (const list of [animals.cuckoos, animals.pigeons, animals.woodpeckers, animals.owls, animals.ravens, animals.gulls]) half(list, { up: true });
    for (const name of Object.keys(BIRDS)) half(animals[name].birds, { up: true });
    animals.bee.behind = true;
    for (const list of [animals.loons, animals.whales, animals.seals.seals]) half(list, { sea: true });
    brook.places.forEach((place, n) => { place.middle = { x: PAST[n][0], y: PAST[n][1], z: 0 }; });
    rain.places = Object.fromEntries(Object.entries(FALLS).map(([layer, [far, z]]) => [layer, rain.sides.map(([pan], n) => ({ ...spot(pan, far, z), behind: n === 1 }))]));
  }

  /** `way` from a source that does not move about, worked out again only while the listener changes places. */
  seen(source) {
    if (source.moves !== this.moves) {
      source.moves = this.moves;
      source.seen = way(this.at(source));
    }
    return source.seen;
  }

  /**
   * Where a source is from where the listener is; `x`, `y` and `z` of `source` are its place seen from in front. On the way
   * from one place to another it goes around the listener, never through.
   */
  at(source) {
    const inside = source.sea ? this.stance[2] : 1 - this.stance[0];
    if (!inside) return source;
    const { x, y, z } = source, azimuth = Math.atan2(x, y), flat = Math.hypot(x, y);
    let turned = 0, far = flat, high = z;
    if (source.middle) {
      const { x, y } = source.middle;
      turned = wrap(Math.atan2(x, y) - azimuth);
      far = Math.hypot(x, y);
      high = source.middle.z;
    } else {
      if (source.behind) turned = wrap(Math.PI - 2 * azimuth);
      if (source.up) { // as far away, but twice as high in the sky and more
        const slant = Math.hypot(flat, z - HEAD), up = Math.min((70 * Math.PI) / 180, 2 * Math.atan2(z - HEAD, flat) + 0.17);
        far = slant * Math.cos(up);
        high = HEAD + slant * Math.sin(up);
      }
    }
    const around = azimuth + inside * turned, out = Math.max(0.01, flat) ** (1 - inside) * Math.max(0.01, far) ** inside;
    return { x: out * Math.sin(around), y: out * Math.cos(around), z: z + inside * (high - z) };
  }

  setupBrook() {
    const places = BROOK.map(([pan, far]) => {
      const radius = logUniform([0.0035, 0.0065]); // of the bubbles that one stone makes again and again
      return {
        ...spot(pan, far), gain: spread(far) / spread(6), radius: logUniform([0.0012, 0.0026]),
        slow: new Smooth(6, this.dt), quick: new Smooth(0.6, this.dt), run: new Smooth(1.5, this.dt),
        stone: new Bank(babble(this.rate, [0.94 * radius, 1.06 * radius]), 12), every: uniform(2, 6),
      };
    });
    this.kinds.brook = {
      tint: [], tone: new Float64Array(BANDS), places, rush: [-0.6, 0.6].map((pan) => { const home = spot(pan, 5); return { ...home, gain: way(home).gain }; }), banks: BUBBLES.map((radii) => new Bank(babble(this.rate, radii), 40)),
      shimmer: [new Smooth(1.5, this.dt), new Smooth(1.5, this.dt)],
    };
  }

  /**
   * A small stream: air is pulled under behind every stone and rings as bubbles (van den Doel 2005). Each place along the
   * brook has its own typical sizes and its own gurgle, which swells and ebbs, and one stone that repeats its note in runs.
   * The wind and surf strength sets how much water there is: more, larger bubbles and a low rush.
   */
  brook(kind) {
    const level = this.volume.brook, size = clamp(this.params.strength / 0.6, 0, 1);
    this.tapInto("brook");
    const rushing = level * (0.6 + 0.8 * size);
    kind.shimmer.forEach((shimmer, n) => {
      const home = kind.rush[n], from = this.seen(home);
      const power = 2e-5 * rushing ** 2 * Math.exp(0.3 * shimmer.next()) * (from.gain / home.gain) ** 2;
      this.paint((x) => between(x, Math.log(250), Math.log(1000), 2), power, from, true);
    });
    const splash = [0, 0]; // the water splashes evenly wherever it bubbles, left and right
    for (const place of kind.places) {
      // how busy the water is here: it swells over seconds and flickers within them
      const slow = place.slow.next(), quick = place.quick.next(), busy = Math.exp(clamp(0.2 * slow + 0.3 * quick, -1, 0.6));
      const now = this.at(place), flat = Math.hypot(now.x, now.y);
      // so many bubbles that none stands alone
      const rate = (60 + 180 * size) * busy, gain = 0.02 * level * place.gain * (now === place ? 1 : spread(flat) / spread(Math.hypot(place.x, place.y)));
      const from = { pan: now.x / flat, az: Math.atan2(now.x, now.y), el: Math.atan2(now.z - HEAD, flat) };
      const middle = Math.log(place.radius * (0.8 + 0.6 * size) * Math.exp(0.15 * slow));
      splash[from.pan < 0 ? 0 : 1] += gain ** 2;
      let sum = 0;
      const shares = BUBBLES.map(([lo, hi]) => {
        const share = Math.exp(-0.5 * ((Math.log(lo * hi) / 2 - middle) / 0.4) ** 2);
        sum += share;
        return share;
      });
      shares.forEach((share, c) => {
        const each = (rate * share) / sum;
        this.scatter(kind.banks[c], each, gain * Math.sqrt(each / 100), { ...from, width: 0.12 }, 1.2);
      });
      const run = place.run.next();
      if (run > 0.4) {
        const each = place.every * (run - 0.4) * 3;
        this.scatter(place.stone, each, 0.6 * gain * Math.sqrt(each / 100), { ...from, width: 0.03 }, 0.35);
      }
    }
    splash.forEach((power, n) => this.paint((x) => between(x, Math.log(1200), Math.log(3500), 1.3), SPLASH * power, this.seen(kind.rush[n]), true));
  }

  setupFire() {
    this.kinds.fire = {
      tint: [], tone: new Float64Array(BANDS), place: spot(...HEARTH),
      activity: new Smooth(8, this.dt), queue: [], wait: uniform(0.2, 1), popWait: uniform(8, 25), settle: uniform(30, 90),
      shape: undefined, shaped: 0,
    };
  }

  /**
   * A campfire 2.5 m away. What one hears is the wood: separate crackles, most of them quiet and a few far louder, alone and
   * in bunches, now and then a dull pop and, rarely, a log that settles. There are about 4 a second with the slider in the
   * middle, more or less from one stretch to the next, as in recordings (1 to 8 a second). The flame itself is left out:
   * recordings don't show it apart from the wind, and made noise for it is heard as wind. The pops, the settling log and
   * what follows it are set by hand: no recording has them clearly enough to measure.
   */
  fire(kind) {
    const level = this.volume.campfire, dt = this.dt, { place } = kind;
    this.tapInto("campfire");
    const from = this.seen(place), { x, y, z } = place;
    const more = clamp(2 * this.params.campfire, 0.4, 2); // a bigger fire snaps more often
    const lively = more * Math.exp(0.45 * kind.activity.next()), hearth = { pan: from.pan, width: 0.08, az: Math.atan2(x, y), el: Math.atan2(z - HEAD, Math.hypot(x, y)) };
    const later = (at, name, db, pitch, stretch) => kind.queue.push({ at, name, db, pitch, stretch });
    const strength = () => {
      const u = Math.random(), k = LOUDNESS.findIndex(([share]) => share > u), [below, quiet] = LOUDNESS[k - 1], [above, loud] = LOUDNESS[k];
      return quiet + ((u - below) / (above - below)) * (loud - quiet);
    };
    const any = () => {
      let which = Math.random();
      for (const name in CRACKLES) if ((which -= CRACKLES[name]) < 0) return name;
      return "click";
    };
    const one = (at) => {
      const db = strength();
      later(at, any(), db);
      // a hard crack crunches: splinters give way right behind it
      if (db > -8) for (let n = Math.floor(-Math.log(1 - Math.random()) * 0.8); n > 0; n--) later(at - Math.log(1 - Math.random()) * 0.02, "click", db - uniform(12, 22));
    };
    if ((kind.wait -= dt * lively) <= 0) {
      // a bunch: a split runs on through a piece of wood, one snap after the other
      kind.wait = -Math.log(1 - Math.random()) / 0.4;
      let at = 0;
      for (let n = 1 + Math.floor(-Math.log(1 - Math.random()) * 2); n > 0; n--) {
        one(at);
        at += -Math.log(1 - Math.random()) * 0.06;
      }
    }
    // the ones on their own
    if (Math.random() < 1.4 * lively * dt) one(Math.random() * dt);
    if ((kind.popWait -= dt) <= 0) {
      // a pocket of gas bursts deep in a log
      kind.popWait = logUniform([12, 50]);
      later(0, "knock", uniform(-2, 1), uniform(0.55, 0.8), uniform(1.2, 1.6));
      for (let n = Math.floor(4 * Math.random()); n > 0; n--) later(uniform(0.05, 0.4), any(), uniform(-24, -10));
      this.calls.push({ layer: "campfire", x, y, z, seconds: 0.4, loud: this.params.campfire * from.gain });
    }
    if ((kind.settle -= dt) <= 0) {
      // a log gives way: it drops with a few dull knocks and the embers crunch
      kind.settle = logUniform([60, 240]);
      let at = 0;
      for (let n = 0; n < 3; n++) {
        later(at, "knock", -3 - 5 * n + uniform(-2, 2), uniform(0.4, 0.55), uniform(1.6, 2.2));
        at += uniform(0.08, 0.25);
      }
      for (let n = 0; n < 24; n++) later(0.05 - Math.log(1 - Math.random()) * 0.45, Math.random() < 0.6 ? "crunch" : any(), strength() - 4);
      this.calls.push({ layer: "campfire", x, y, z, seconds: 1.5, loud: this.params.campfire * from.gain });
    }
    // every one that is due in this block, made now and heard once
    kind.queue = kind.queue.filter((c) => {
      if ((c.at -= dt) > 0) return true;
      const grain = splinter(this.rate, this.crackles[c.name], c.pitch, c.stretch);
      this.once(kind, grain, level * CRACK * 10 ** (Math.min(3, c.db) / 20), hearth);
      return false;
    });
  }

  /** Play `grain` of the `kind` once, `amp` times as loud, somewhere in this block and `from` around `pan` or `az`. */
  once(kind, grain, amp, from) {
    const [left, right] = this.tail, start = Math.floor(Math.random() * HOP), jitter = uniform(-from.width, from.width), { tap } = this;
    if (this.headphones) {
      const { rest } = this; // drops that wait to be filtered keep their turn
      const [l, r] = this.through(grain, turnAt(Math.round((from.az + jitter) / (Math.PI / 6)) * (Math.PI / 6), from.el));
      this.rest = rest;
      for (let i = 0; i < l.length; i++) {
        left[start + i] += amp * l[i];
        right[start + i] += amp * r[i];
      }
    } else {
      const angle = ((clamp((from.pan + jitter) * this.params.width, -1, 1) + 1) * Math.PI) / 4;
      const l = Math.SQRT2 * amp * Math.cos(angle), r = Math.SQRT2 * amp * Math.sin(angle);
      for (let i = 0; i < grain.length; i++) {
        left[start + i] += grain[i] * l;
        right[start + i] += grain[i] * r;
      }
    }
    if (!tap) return;
    if (kind.shaped < 8) { // the pitches of crackles, from the average of a few
      const shape = this.shape(grain);
      kind.shape = kind.shape?.map((v, p) => v + (shape[p] - v) / (kind.shaped + 1)) ?? shape;
      kind.shaped++;
    }
    let energy = 0;
    for (let i = 0; i < grain.length; i++) energy += grain[i] * grain[i];
    for (let p = 0; p < POINTS; p++) tap[p] += ((amp * amp * energy) / HOP) * kind.shape[p];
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
    const source = (kind, place, tilt, gain, local, mods = kind.mods) => ({
      ...place, tilt, gain, local: new Tide(...local), wander: new Drift(4, this.dt), roar: new Drift(9, this.dt), rustle: new Drift(3, this.dt), sway: new Drift(25, this.dt), flutter: new Flutter(mods, this.dt),
    });
    /** Give nearer sources of one layer more of its power, without changing the whole. */
    const share = (sources) => {
      for (const s of sources) s.gain = way(s).gain; // as seen from in front
      const powers = sources.map((s) => s.gain ** 2), mean = powers.reduce((a, b) => a + b) / powers.length;
      sources.forEach((s, n) => { s.near = powers[n] / mean; });
      return sources;
    };
    const gusts = [[4, 25], [3, 12], [2, 7]], showers = [[10, 60], [8, 40], [5, 20]];
    wind.tide = new Tide(...slow);
    wind.direction = new Drift(60, this.dt);
    wind.past = new Float32Array(Math.ceil(12 / this.dt)); // gusts reach each group of trees at a different time
    wind.at = 0;
    wind.past.fill(wind.tide.next(0));
    wind.gust = new Gusts(); // the largest eddies, which every place gets
    wind.gustPast = new Float32Array(wind.past.length);
    wind.sources = [[-0.85, 0, -4], [-0.3, -5, -5], [0.35, -2, -4], [0.9, -4, -4]].map(([pan, tilt, gain]) => source(wind, spot(pan, 10, 3), tilt, gain, gusts));
    for (const s of [wind.sources[0], wind.sources[3]]) s.y = -s.y; // the outer two blow from behind
    // `v`: the wind there now, in m/s
    const place = (where, more = {}) => ({ ...where, ...more, gusts: new Gusts(), v: 7 });
    wind.open = [-0.7, 0.7].map((pan) => place(spot(pan, 0.3, HEAD))); // at the ears
    wind.field = place(spot(0, 8)); // the grass around
    wind.field.gain = way(wind.field).gain;
    // gaps in the rock: how far the wind crosses each (m) and the speed at which its tone jumps a step
    wind.gaps = share([[-0.9, 25, 4, 0.032], [-0.5, 45, 12, 0.024], [0.1, 18, 2, 0.045], [0.5, 60, 20, 0.018], [0.9, 35, 8, 0.015]].map(([pan, far, z, width]) =>
      place(spot(pan, far, z), { width, jump: uniform(7, 11), mode: 1, narrow: uniform(0.09, 0.14), turn: new Smooth(5, this.dt) })));
    wind.trees = share([[-0.95, 12, 1], [-0.55, 25, 0.7], [-0.15, 30, 1.2], [0.25, 15, 0.8], [0.6, 10, 1.1], [0.95, 20, 0.75]].map(([pan, far, size]) => place(spot(pan, far, 7 * size), { size })));
    // pairs of trunks and boughs that lean on each other: [pan, metres away, metres up]
    wind.creaks = [[-0.8, 14, 4], [-0.3, 30, 6], [0.15, 10, 3], [0.55, 22, 5], [0.9, 34, 4]].map(([pan, far, z]) => creaker(place(spot(pan, far, z))));
    Object.assign(wind, { voices: [], block: new Float32Array(HOP), send: new Float32Array(HOP), woods: new Woods(this.rate), hush: 0, bout: 2 });
    waves.tide = new Tide(...slow);
    waves.far = source(waves, spot(0, SEA), -6, -23, showers, waves.quick);
    waves.wait = 0;
    waves.period = new Smooth(60, this.dt); // the beat itself slowly speeds up and slows down
    waves.groups = new Smooth(50, this.dt); // several bigger waves in a row, then smaller ones
    waves.breakers = [];
    // The beach goes on to both sides, and waves break all along it, each stretch of it at its own times. `x` is how far
    // along the beach, `bearing` the direction instead with the sea all around.
    const turn = uniform(-Math.PI, Math.PI);
    waves.shore = [-110, -50, 45, 100].map((x, n) => ({ x, bearing: wrap(turn + (n * Math.PI) / 2), wait: Math.random(), surf: [], flutter: new Flutter(waves.quick, this.dt) }));
    waves.bearing = turn; // of the last wave in front, with the sea all around
    rain.tide = new Tide(...slow);
    rain.local = new Tide(...showers);
    rain.sides = [[-0.6, new Smooth(4, this.dt)], [0.6, new Smooth(4, this.dt)]];
    rain.lean = [new Smooth(3, this.dt), new Smooth(20, this.dt)];
    // drops of each size on each thing, duller and brighter ones for the brightness setting
    rain.hit = Object.fromEntries(Object.entries(HIT).map(([name, on]) => [name, [0.75, 1.5].map((tone) => DROPS.map((d) => new Bank(struck(this.rate, on, d, tone, on.spray && LONG), 30, on.renew)))]));
    // the faint ones further off are cut short: they come by the hundred, and their tails are lost among one another
    rain.faint = Object.fromEntries(Object.entries(HIT).filter(([, { faint }]) => faint).map(([name, on]) => [name, DROPS.slice(0, 2).map((d) => [0.75, 1.5].map((tone) => new Bank(struck(this.rate, { ...on, snap: on.snap / 2, spray: undefined }, d, tone, HALF), 30, on.renew)))]));
    rain.drips = [0.75, 1.5].map((tone) => new Bank(struck(this.rate, HIT.leaves, DRIP, tone), 30));
    rain.thuds = [0.75, 1.5].map((tone) => new Bank(struck(this.rate, HIT.panel, DROPS[3], tone, LONG), 24, HIT.panel.renew));
    rain.paved = [0.75, 1.3].map((tone) => DROPS.map((d) => new Bank(splashing(this.rate, d, tone), 40)));
    rain.sill = [0.75, 1.5].map((tone) => new Bank(struck(this.rate, HIT.sill, DRIP, tone, LONG), 24, HIT.sill.renew));
    rain.thud = 0; // seconds until the next one on the metal roof
    rain.blow = new Gusts(); // on the window
    rain.puddles = new Bank(babble(this.rate, [0.0024, 0.0048]), 40); // bubbles that ring at 700 to 1400 Hz
    rain.patter = [0.75, 1.3].map((tone) => new Bank(patter(this.rate, tone), 60));
    rain.plunks = DROPS.map((d, c) => c > 1 && new Bank(plunk(this.rate, d.size), 40));
    // the noise of the countless drops further off, scaled so that its share of the power holds for any pitches
    rain.beds = Object.fromEntries(Object.entries(HIT).filter(([, { bed }]) => bed).map(([name, { bed: [from, to, share] }]) => {
      const low = Math.log(from), high = Math.log(to);
      let sum = 0;
      for (let k = 1; k < HALF; k++) sum += this.binRoll[k] * between(Math.log(this.binFreq[k]), low, high, 1.5);
      return [name, { low, high, share: share / sum }];
    }));
    waves.foam = new Bank(bubbles(this.rate, 700, 2400)); // bursting foam and gurgling water, which no wind ever does
    waves.gurgle = new Bank(bubbles(this.rate, 260, 900));
  }

  /** Pitches and rhythms follow the measured recordings; which animal sings what is drawn at random. */
  setupAnimals() {
    const animals = this.kinds.animals;
    // each `spot` is [pan, metres over the ground, height]
    // One species, so all crickets sing at nearly the same pitch; different ones would form chords. Real field crickets
    // sing at 4.4 to 5 kHz (Scheuber et al. 2004, and recordings); set lower here by hand, as high tones are what listeners
    // turn off first. Chirps, 2 to 4 a second, and pulses as in Scheuber et al. and the recordings.
    const chirp = logUniform([4200, 4400]);
    animals.crickets = [[0.3, 3], [-0.6, 7], [0.85, 14], [-0.95, 20], [-0.2, 28], [0.6, 40]].map(([pan, far]) => ({
      ...spot(pan, far, 0.1), pitch: chirp * uniform(0.98, 1.02), pulses: 3 + Math.floor(2 * Math.random()),
      beat: uniform(0.032, 0.042), every: uniform(0.27, 0.42), wait: uniform(0, 3), singing: uniform(10, 40),
    }));
    animals.woodpeckers = [{ ...spot(-0.5, 25, 7), pitch: logUniform([820, 1000]), wait: 1.5 }, { ...spot(0.7, 55, 10), pitch: logUniform([780, 1050]), wait: uniform(8, 25) }];
    animals.frogs = [[-0.85, 14], [-0.45, 6], [-0.1, 18], [0.25, 9], [0.55, 22], [0.9, 12]].map(([pan, far]) => ({ // along the shore
      ...spot(pan, far), pitch: logUniform([680, 880]), mouth: [uniform(1.8, 2.6), uniform(0.8, 1), uniform(2.9, 3.7), uniform(0.15, 0.3)], beat: uniform(70, 105), every: uniform(0.17, 0.23), wait: uniform(0, 5), singing: uniform(15, 60),
    }));
    animals.pack = { wait: 2 };
    animals.wolves = [[-0.6, 250, 20], [0.1, 600, 40], [0.5, 400, 30], [-0.2, 550, 35]].map(([pan, far, z], i) => ({ ...spot(pan, far, z), pitch: [390, 460, 330, 540][i] * uniform(0.94, 1.06),
      voice: [1, uniform(0.22, 0.34), uniform(0.16, 0.28), uniform(0.03, 0.06)] }));
    animals.cuckoos = [{ ...spot(0.5, 80, 12), wait: 2 }, { ...spot(-0.8, 180, 15), wait: uniform(20, 60) }].map((bird) => ({ ...bird, pitch: uniform(0.97, 1.04), step: uniform(2, 3.2), every: uniform(1.25, 1.6), singing: uniform(15, 40) }));
    // a little higher than traced, as most recordings are
    animals.pigeons = [{ ...spot(-0.35, 20, 9), wait: 1 }, { ...spot(0.75, 60, 11), wait: uniform(10, 30) }].map((bird) => ({ ...bird, pitch: uniform(1, 1.12) }));
    animals.ravens = [{ ...spot(0.3, 70, 30), wait: 1.5 }, { ...spot(-0.7, 180, 50), wait: uniform(10, 30) }].map((bird) => ({ ...bird, pitch: uniform(0.92, 1.05) }));
    // high calls get annoying, so the gulls cry about 3 semitones lower than real ones
    animals.gulls = [{ ...spot(-0.4, 60, 15), wait: 2 }, { ...spot(0.6, 100, 25), wait: uniform(8, 30) }, { ...spot(0.1, 150, 30), wait: uniform(15, 60) }].map((bird) => ({ ...bird, pitch: uniform(0.96, 1.04) * 2 ** (-3 / 12) }));
    // factors on the traced calls, so that they spread over 1.1 to 1.4 kHz, as measured (Bosch: 1.24 to 1.39 kHz)
    animals.toads = [[-0.7, 8], [0.15, 4], [0.6, 15], [-0.25, 25], [0.95, 12]].map(([pan, far], n) => ({ ...spot(pan, far), pitch: [1.03, 1.15, 1.28, 1.09, 1.21][n] * uniform(0.98, 1.02), every: uniform(1.9, 3.6), wait: uniform(0, 3), singing: uniform(20, 70) }));
    // in a pond: the pitches of four animals spread over 440 to 530 Hz and their beat over 1.6 to 2.4 s, as recorded; two
    // are close, the other two some 12 dB fainter (set by hand)
    animals.bellied = [[-0.55, 9, 1], [0.1, 7, 0.8], [0.65, 24, 0.35], [-0.2, 32, 0.35]].map(([pan, far, near], n) => ({
      ...spot(pan, far), near, pitch: [468, 452, 494, 522][n] * uniform(0.97, 1.02), long: uniform(0.9, 1.15), every: uniform(1.6, 2.4), wait: uniform(0, 3), singing: uniform(30, 120),
    }));
    animals.cows = [[-0.6, 25], [0.2, 12], [0.7, 20], [-0.2, 45], [0.4, 30]].map(([pan, far], n) => {
      const deep = n >= DEEP, bell = BELLS[n];
      // every herd has its own bells: the shape shifts each pitch a little on its own, less so on the large ones, whose tone would turn rough
      const size = uniform(0.95, 1.05), uneven = deep ? 0.004 : 0.03;
      return {
        ...spot(pan, far, 1.2), deep, pitch: bell[0][0] * size, wait: uniform(0, 3), singing: uniform(20, 60),
        bell: bell.map(([hz, level, fade, waves]) => ({ pitch: hz * size * uniform(1 - uneven, 1 + uneven), loud: 10 ** (level / 20), fade: fade * uniform(0.85, 1.15), waves, node: uniform(0, Math.PI) })),
      };
    });
    animals.bee = { ...spot(0.3, 3, 0.8), pitch: logUniform([140, 190]), wait: 0.5 }; // `pitch`: its wingbeat in Hz
    // two singers in the sea, the second one a few km off (z below 0: under water)
    animals.whales = [{ ...spot(-0.3, 400, -30), wait: 1, wet: 0.55 }, { ...spot(0.6, 5000, -50), wait: uniform(10, 25), wet: 1.1 }]
      .map((whale) => ({ ...whale, busy: 0, phrase: [], theme: 0, left: 0, dive: uniform(200, 900) }));
    animals.song = this.whaleSong();
    animals.cycles = 0; // how often a whale has been through the song
    animals.whales.forEach((whale) => (whale.cycle = 0));
    animals.whales[0].song = animals.whales[1].song = animals.song;
    animals.whales[0].theme = -1; // the first one starts at the beginning, the other one anywhere in the song
    animals.whales[1].theme = Math.floor(animals.song.length * Math.random()) - 1;
    animals.loons = [{ ...spot(-0.25, 60), wait: 2 }, { ...spot(0.7, 180), wait: uniform(20, 50) }].map((bird) => ({ ...bird, pitch: uniform(0.93, 1.04) })); // on the lake
    animals.owls = [{ ...spot(0.4, 40, 10), pitch: uniform(0.96, 1.04), wait: 2 }, { ...spot(-0.8, 120, 12), pitch: uniform(0.96, 1.04), wait: uniform(15, 40) }];
    this.setupBirds(animals);
    this.setupRut(animals);
    this.setupHaulout(animals);
  }

  /** Stags far off among the trees. `pitch` is a factor on the pitch of a roar, `spacing` of its resonances in Hz: a large stag has both low. */
  setupRut(animals) {
    const stags = [[-0.5, 300, 15, 0.72, 250], [0.65, 500, 35, 0.8, 265], [0.15, 750, 70, 0.64, 236]]
      .map(([pan, far, z, pitch, spacing]) => ({ ...spot(pan, far, z), far, pitch: pitch * uniform(0.97, 1.03), spacing: spacing * uniform(0.97, 1.03) }));
    animals.deer = { wait: uniform(1, 4), turn: 0, stags };
  }

  /**
   * One stag roars a bout: a few roars, the first one long, the rest shorter, now and then with grunts at the end. Often
   * another one answers; after that all are quiet for a while.
   */
  rut(kind, { call, tell, due }) {
    const herd = kind.deer;
    if (!due("deer", herd)) return;
    const stag = herd.stags[herd.turn], model = this.stag;
    let at = 0.002, first;
    const roar = (drawn, loud) => {
      // the stags' own factors on the traced pitch average 1, so that the herd roars as high as the recorded ones
      const shift = stag.pitch * uniform(1.28, 1.45);
      const voice = call("deer", stag, {
        wait: at, call: drawn, shift, pitch: middlePitch(drawn) * shift, spacing: stag.spacing * uniform(0.98, 1.02), loud, wet: 0.16,
      }, Roar);
      first ??= voice;
      // pauses within a bout, after the recordings: a median of 0.6 s
      at += drawn.seconds + clamp(Math.exp(draw([-0.5, 0.7])), 0.15, 2.5);
    };
    // one to five roars in a bout, as often as recorded (Frey et al. 2012 count one in a third of bouts, two in a quarter)
    const chance = Math.random(), roars = 1 + [0.33, 0.61, 0.85, 0.92].filter((below) => chance >= below).length;
    for (let n = 0; n < roars; n++) {
      // the first roar of a bout is the longest (Frey et al. 2012: 2.1 s against 1.65 s)
      // now and then one is drawn out to three or four seconds, as recorded
      const harsh = Math.random() < 1 / 9, long = Math.random() < 0.1 ? uniform(3, 4.2) : clamp(Math.exp(draw(n ? [0.45, 0.4] : [0.75, 0.35])), 0.8, 5);
      const seconds = long * (harsh ? 1.12 : 1);
      roar(composeRoar(model, seconds, harsh, stag.far), n ? uniform(0.55, 0.85) : uniform(0.9, 1.1));
    }
    if (Math.random() < 0.3) {
      // grunts are very short roars with a falling pitch
      for (let n = 1 + Math.floor(3 * Math.random()); n > 0; n--) {
        const grunt = composeRoar(model, uniform(0.25, 0.45), false, stag.far);
        grunt.pitch = grunt.pitch.map((hz, i) => hz * (1 - (0.2 * i) / grunt.pitch.length));
        roar(grunt, uniform(0.35, 0.6));
      }
    }
    tell(first, at);
    herd.turn = (herd.turn + 1 + Math.floor((herd.stags.length - 1) * Math.random())) % herd.stags.length;
    herd.wait = at + (Math.random() < 0.55 ? uniform(0.3, 6) : logUniform([18, 70]));
  }

  /** Grey seals of different size hauled out on a bank off to both sides; `pitch` is a factor on the recorded moans. */
  setupHaulout(animals) {
    const seals = [[-0.75, 70, 0.86], [-0.5, 95, 0.72], [-0.62, 130, 1.02], [0.35, 160, 0.8], [0.55, 110, 0.94]]
      .map(([pan, far, pitch]) => ({ ...spot(pan, far), pitch: pitch * uniform(0.97, 1.03) }));
    animals.seals = { wait: uniform(0.5, 3), singing: uniform(40, 100), last: 0, seals };
  }

  /** One seal moans, then another; often one takes it up before the last has finished. Now and then they all doze. */
  haulout(kind, { voice, tell, due }) {
    const bank = kind.seals;
    if (!due("seals", bank, [40, 150], [12, 50])) return;
    let next = Math.floor((bank.seals.length - 1) * Math.random());
    if (next >= bank.last) next++;
    bank.last = next;
    let call;
    do call = any(this.measured.seal); while (call === bank.call);
    bank.call = call;
    const moan = voice("seals", bank.seals[next], mixNote(call, kinship(call, this.measured.seal)), {
      wait: 0.002, stretch: uniform(0.85, 1.15), loud: uniform(0.6, 1.1), rough: [0.1, 70], growl: [uniform(0.1, 0.3), uniform(4, 9)], air: [0.08, 300, 600],
      fade: 0.15, water: true, wet: 0.1, // open water and sand throw little back
    });
    tell(moan, moan.note.length);
    bank.wait = Math.random() < 0.4 ? moan.note.length * uniform(0.35, 0.9) : moan.note.length + logUniform([1, 12]);
  }

  /** One row of state per bird of BIRDS: the whole species waits on one clock, so that its birds take turns. */
  setupBirds(animals) {
    for (const [name, { places, bout }] of Object.entries(BIRDS)) {
      const birds = places.map(([pan, far, z]) => ({ ...spot(pan, far, z), pitch: uniform(0.97, 1.03), songs: null, song: 0, left: 0 }));
      animals[name] = { wait: uniform(0.3, 3), busy: 0, singing: uniform(...bout[0]), turn: 0, birds, flight: null };
    }
  }

  /** The measured phrases of `pool`: each as its sections, or with `notes` every single note as a phrase of its own. */
  phrases(pool, notes) {
    const phrases = this.measured[pool];
    return notes ? phrases.flatMap((p) => p.sections.flatMap((s) => s.notes.map((n) => ({ sections: [{ at: 0, notes: [{ ...n, at: 0 }] }] })))) : phrases;
  }

  /** The measured phrases of a bird taken apart into what new ones are put together from, worked out once. */
  material(name, single) {
    const bank = ((this.banks ??= new Map()).get(`${name} ${!!single}`));
    if (bank) return bank;
    const def = BIRDS[name];
    const phrases = this.phrases(name, single).map(({ sections }) => {
      const units = def.single && !single ? sections.flatMap((s) => s.notes.map((n) => songPart({ at: n.at, notes: [{ ...n, at: 0 }] }))) : sections.map(songPart);
      return { units, seconds: units.at(-1).end };
    });
    const all = phrases.flatMap((p) => p.units), inner = phrases.flatMap((p) => p.units.slice(1, -1));
    const made = {
      plans: def.flourish ? phrases.filter((p) => p.units.at(-1).span >= def.flourish) : phrases, notes: all.flatMap((u) => u.notes),
      first: phrases.map((p) => p.units[0]), middle: inner.length ? inner : all, last: phrases.map((p) => p.units.at(-1)),
    };
    this.banks.set(`${name} ${!!single}`, made);
    return made;
  }

  /**
   * A new phrase of a bird. A measured one gives the plan: how many parts, how high and long each, the silences between
   * them and which are the same. Each part is filled with one like it from any phrase, and every kind of note in it is
   * blended with a similar one, moved in pitch and range within how far those two differ.
   */
  compose(name, single) {
    const def = BIRDS[name], bank = this.material(name, single);
    const plan = any(bank.plans);
    const kinds = [], sections = [];
    const change = (note) => {
      const trait = traits(note);
      let kind = kinds.find((k) => alike(k.trait, trait));
      if (!kind) kinds.push((kind = { trait, how: kinship(note, bank.notes) }));
      return mixNote(note, kind.how);
    };
    let end = 0, donor, before;
    plan.units.forEach((slot, i) => {
      if (before && sameUnit(slot, before)) {
        // a series goes on with the same part, as it was sung another time
        donor = any(bank.middle.filter((u) => sameUnit(u, donor))) ?? donor;
      } else if (plan.units.length === 1 || (def.ending && slot.at >= def.ending * plan.seconds)) donor = slot;
      else {
        const pool = i === 0 ? bank.first : i === plan.units.length - 1 ? bank.last : bank.middle;
        let fit = 1.4; // a part that is less like the planned one would change the song: then that one stays
        donor = slot;
        for (let tries = 0; tries < 5; tries++) {
          const next = any(pool);
          if (next !== slot && unitsApart(next, slot) < fit) [donor, fit] = [next, unitsApart(next, slot)];
        }
      }
      const at = before ? end + Math.max(0.004, slot.at - before.end) * uniform(0.85, 1.2) : 0;
      before = slot;
      // a quick run of the same note, one more or one fewer of them each time
      const source = donor.notes.slice();
      for (let k = 0, run = 1; k < source.length; k++) {
        if (k + 1 < source.length && alike(traits(source[k]), traits(source[k + 1]))) run++;
        else {
          const more = run >= 4 ? count([-1, 1]) : 0, mid = k - (run >> 1);
          if (more) {
            const step = source[mid + 1].at - source[mid].at;
            source.splice(mid, more < 0 ? 1 : 0, ...(more > 0 ? [source[mid]] : []));
            for (let j = mid + (more > 0 ? 1 : 0); j < source.length; j++) source[j] = { ...source[j], at: source[j].at + more * step };
            k += more;
          }
          run = 1;
        }
      }
      // the new notes keep the silences between the old ones; how loud the part is follows the plan
      let old = 0, now = 0, longest = 0;
      const notes = source.map((note) => {
        const made = change(note);
        made.at = Math.max(0, now + note.at - old);
        made.loud = clamp(note.loud + slot.loud - donor.loud, -20, 3);
        old = note.at + note.seconds;
        now = made.at + made.seconds;
        longest = Math.max(longest, now);
        return made;
      });
      const times = donor.times > 1 ? Math.max(2, donor.times + count([-1, 1])) : 1;
      const every = donor.times > 1 ? (donor.every * longest) / donor.span : 0;
      sections.push({ at, notes, times, every });
      end = at + (times - 1) * every + longest;
    });
    // `shorten` needs the whole song in one piece
    return { seconds: end, sections: def.single ? [{ at: 0, notes: sections.flatMap((s) => s.notes.map((n) => ({ ...n, at: s.at + n.at }))) }] : sections };
  }

  /** A new song of a bird: what it sings in each stage of a strophe. */
  song(name) {
    const def = BIRDS[name];
    return {
      key: uniform(-def.tune, def.tune), stretch: uniform(0.94, 1.06),
      stages: def.stages.map((stage) => {
        const draw = () => this.compose(name, stage.notes);
        if (stage.mixed) {
          // notes of clearly different pitch, such as a chiff and a chaff
          const chosen = [draw()];
          for (let tries = 0; tries < 30 && chosen.length < stage.mixed; tries++) {
            const next = draw();
            if (chosen.every((p) => Math.abs(Math.log2(middlePitch(p.sections[0].notes[0]) / middlePitch(next.sections[0].notes[0]))) > 1 / 12)) chosen.push(next);
          }
          return chosen;
        }
        let phrase = draw();
        if (Math.random() < (def.join ?? 0)) {
          // more notes, one after the other, each at its own height
          const notes = (p) => p.sections.flatMap((section) => section.notes);
          const height = (note) => 12 * Math.log2(middlePitch(note));
          const heights = () => notes(phrase).reduce((all, note) => (all.some((h) => Math.abs(h - height(note)) < 2) ? all : [...all, height(note)]), []);
          for (let tries = 0; tries < 20 && heights().length < 3; tries++) {
            const next = draw(), last = phrase.sections.at(-1);
            if (heights().some((h) => Math.abs(h - height(notes(next)[0])) < 2)) continue;
            const end = last.at + ((last.times ?? 1) - 1) * (last.every ?? 0) + Math.max(...last.notes.map((n) => n.at + n.seconds));
            phrase = { sections: [...phrase.sections, ...next.sections.map((p) => ({ ...p, at: end + uniform(0.04, 0.1) + p.at }))] };
          }
        }
        if (def.flip && phrase.sections.length === 2 && Math.random() < 0.5) {
          // "cher-tea" instead of "tea-cher", with the same silence in between
          const [a, b] = phrase.sections, long = (p) => ((p.times ?? 1) - 1) * (p.every ?? 0) + Math.max(...p.notes.map((n) => n.at + n.seconds));
          phrase = { sections: [{ ...b, at: 0 }, { ...a, at: long(b) + Math.max(0.01, b.at - a.at - long(a)) }] };
        }
        if (def.shorten) {
          // some of the bubbling notes in the second half are left out, and the rest moves up
          const [{ notes }] = phrase.sections, from = Math.floor(uniform(0.55, 0.75) * notes.length), gone = count([0, def.shorten]);
          const skipped = gone ? notes[from + gone].at - notes[from].at : 0;
          phrase = { sections: [{ at: 0, notes: [...notes.slice(0, from), ...notes.slice(from + gone).map((n) => ({ ...n, at: n.at - skipped }))] }] };
        }
        return [phrase];
      }),
    };
  }

  /**
   * What `bird` sings next: the notes of a strophe with the seconds from its start, the pitch in semitones from measured
   * and the stretch of each. Drawn here apart from the sound, so that it can be looked at.
   */
  strophe(name, bird) {
    const def = BIRDS[name];
    bird.songs ??= new Array(count(def.types)).fill(null);
    if (bird.left <= 0) { // on to another song
      const length = bird.songs.length;
      const next = Math.floor(Math.random() * (length - 1));
      bird.song = next < bird.song ? next : next + 1;
      bird.left = count(def.strophes);
    }
    bird.left--;
    const song = (bird.songs[bird.song] ??= this.song(name)), out = [];
    let at = 0;
    def.stages.forEach((stage, s) => {
      const choices = song.stages[s], repeats = count(stage.repeats);
      let previous = -1, run = 0;
      for (let r = 0; r < repeats; r++) {
        let pick = Math.floor(choices.length * Math.random());
        if (pick === previous && ++run > 1 && choices.length > 1) pick = (pick + 1) % choices.length;
        if (pick !== previous) { previous = pick; run = 0; }
        const key = (def.shift ?? 0) + song.key + uniform(-0.12, 0.12) + (stage.loose ? uniform(-0.6, 0.6) : 0);
        const loud = stage.loose ? 10 ** (uniform(-9, 2) / 20) : 1;
        let end = at;
        for (const section of choices[pick].sections) {
          for (let k = 0; k < (stage.once ? 1 : section.times ?? 1); k++) {
            for (const note of section.notes) {
              const start = at + (section.at + k * (section.every ?? 0) + note.at) * song.stretch, stretch = song.stretch * uniform(0.95, 1.05);
              out.push({ at: start, note, semitones: key + uniform(-0.06, 0.06), stretch, loud });
              end = Math.max(end, start + note.seconds * stretch);
            }
          }
        }
        if (r === repeats - 1) at = end + (stage.gap ? uniform(...stage.gap) : 0.3);
        // a loose singer now and then stumbles: a note comes early, or it hesitates
        else if (stage.every) at += uniform(...stage.every) * (stage.loose && Math.random() < 0.2 ? (Math.random() < 0.5 ? 0.6 : 1.7) : 1);
        else at = end + uniform(...(stage.gap ?? [0.1, 0.2])) * (stage.slow ?? 1) ** (r / Math.max(1, repeats - 1));
      }
    });
    return { notes: out, seconds: Math.max(0, ...out.map((n) => n.at + n.note.seconds * n.stretch)) };
  }

  /** The birds of BIRDS, as far as they can be heard. `tools` are the helpers of `animals`. */
  birdsong(kind, tools) {
    for (const [name, def] of Object.entries(BIRDS)) {
      if (this.volume[name] <= AUDIBLE) continue;
      const state = kind[name];
      if (state.flight) this.soar(state);
      // `busy` while a strophe lasts, however lively; only the silence after it gets shorter or longer
      if (state.busy > 0) {
        state.busy -= this.dt;
        state.singing -= tools.dt;
        continue;
      }
      const now = tools.due(name, state, ...def.bout);
      if (state.moved) { // a new bout has begun: the silence before it is no part of it
        state.moved = false;
        state.singing += state.wait;
        // after a longer silence it is another bird, which knows other songs
        const other = state.wait > Math.sqrt(def.bout[1][0] * def.bout[1][1]);
        if (!state.flight) state.birds.forEach((bird, i) => {
          const [pan, far, z] = def.places[i];
          Object.assign(bird, spot(clamp(pan + uniform(-0.25, 0.25), -0.9, 0.9), far * uniform(0.75, 1.35), z * uniform(0.8, 1.25)));
          if (other) Object.assign(bird, { songs: null, left: 0 });
        });
      }
      if (!now) continue;
      if (def.sing) this[def.sing](name, state, tools);
      else this.turn(name, state, tools);
    }
  }

  /** One strophe of one bird, then the pause before the same one goes on or another answers. */
  turn(name, state, { call, tell }) {
    const def = BIRDS[name], bird = state.birds[state.turn];
    const { notes, seconds } = this.strophe(name, bird);
    let first;
    for (const { at, note, semitones, stretch, loud } of notes) {
      const sung = this.chirp(call, name, bird, note, { wait: 0.002 + at, shift: bird.pitch * 2 ** (semitones / 12), stretch, ...def.voice });
      sung.note.loud *= loud;
      first ??= sung;
    }
    state.busy = seconds;
    if (first) tell(first, seconds);
    if (Math.random() < def.answer && state.birds.length > 1) {
      let next = Math.floor(Math.random() * (state.birds.length - 1));
      if (next >= state.turn) next++;
      const other = state.birds[next];
      // where each bird has only a few songs, neighbours share some and answer with the same one
      if (def.types[1] < 20 && Math.random() < 0.4) {
        other.songs ??= new Array(count(def.types)).fill(null);
        other.song %= other.songs.length;
        other.songs[other.song] = bird.songs[bird.song];
        other.left = count(def.strophes);
      }
      state.turn = next;
      state.wait = uniform(0.3, 1.6);
    } else state.wait = logUniform(def.pause);
  }

  /** A note of `bird`; high ones are turned down, since they get annoying quickly. */
  chirp(call, layer, bird, note, more, Voice = Call) {
    const pitch = middlePitch(note) * more.shift;
    return call(layer, bird, { call: note, pitch, loud: 1.4 * uniform(0.85, 1) * Math.min(1, 4500 / pitch) ** 2, bright: -1.5, rough: [0.05, 90], air: [0, 100, 0], wet: 0.45, ...more }, Voice);
  }

  /** A few swifts race past in a tight group, screaming: straight by at about 20 m/s. */
  screamingParty(name, state, { call, tell }) {
    const def = BIRDS[name], [[, far, z]] = def.places, pool = this.phrases(name, true);
    const way = Math.random() < 0.5 ? -1 : 1, seconds = uniform(2.4, 4), speed = uniform(17, 23), closest = far * uniform(0.6, 1.3), height = z * uniform(0.8, 1.4);
    // one object for all of them, which the map shows; at most 40 m to the side, so that the sound is never long on its way
    const group = { x: -way * Math.min(40, (speed * seconds) / 2), y: closest, z: height, behind: way > 0 };
    // all of one kind scream at about the same pitch, or they sound like a chord that is out of tune
    const usual = pool.map((p) => middlePitch(p.sections[0].notes[0])).sort((a, b) => a - b)[pool.length >> 1];
    let first;
    for (let bird = count([3, 6]); bird > 0; bird--) {
      const dx = uniform(-4, 4), dy = uniform(-3, 3), dz = uniform(-2, 2), voice = uniform(0.96, 1.04);
      for (let n = count([1, 3]), at = uniform(0, seconds - 1); n > 0 && at < seconds - 0.3; n--) {
        const note = any(pool).sections[0].notes[0], start = at;
        const path = (t) => ({ x: clamp(way * speed * (start + t - seconds / 2) + dx, -40, 40), y: closest + dy, z: height + dz });
        const scream = this.chirp(call, name, group, { ...note, overtones: [0] }, {
          wait: 0.002 + start, shift: voice * (usual / middlePitch(note)) ** 0.8 * 2 ** (def.shift / 12), stretch: uniform(0.8, 1.2), path, growl: [0.45, 120], rough: [0.75, 250], wet: 0.2,
        }, Passing);
        first ??= scream;
        at += note.seconds + uniform(0.05, 0.6);
      }
    }
    state.birds = [group];
    state.busy = seconds;
    if (first) tell(first, seconds);
    state.wait = logUniform(def.pause);
  }

  /**
   * A collared dove's "coo-COO-coo", phrase after phrase with barely a breath between, as recorded about every 1.7 s.
   * Each bird keeps the manner of one of the measured phrases and sings every coo new from it.
   */
  cooing(name, state, { call, tell }) {
    const def = BIRDS[name], bird = state.birds[state.turn], phrases = this.measured.dove;
    bird.own ??= any(phrases);
    const how = bird.own.map((note, k) => kinship(note, phrases.map((p) => p[k])));
    const every = uniform(1.55, 2.1), tempo = uniform(0.96, 1.05);
    // one set of overtones for all its coos, the mean of the three: the tracing's ups and downs between them are noise
    const overtones = [0, 1, 2].map((n) => bird.own.reduce((sum, note) => sum + (note.overtones[n] ?? -36), 0) / 3);
    let at = 0.002, first;
    for (let n = count([3, 9]); n > 0; n--) {
      bird.own.forEach((note, k) => {
        const coo = this.chirp(call, name, bird, { ...mixNote(note, how[k]), overtones }, {
          wait: at + note.at * tempo, shift: bird.pitch * uniform(0.96, 0.98), stretch: tempo * uniform(0.94, 1.06),
          loud: 1.5 * uniform(0.85, 1), bright: 0, rough: [0.08, 45], air: [0.03, 90, 480], wet: 0.35,
        });
        first ??= coo;
      });
      // now and then it holds back for a moment
      at += every * uniform(0.95, 1.06) * (Math.random() < 0.08 ? uniform(1.6, 2.4) : 1);
    }
    state.busy = at;
    tell(first, at);
    if (Math.random() < def.answer) {
      state.turn = (state.turn + 1 + Math.floor((state.birds.length - 1) * Math.random())) % state.birds.length;
      state.wait = uniform(0.3, 2);
    } else state.wait = logUniform(def.pause);
  }

  /**
   * A few house sparrows close together. Each has a chirp of its own, which it says again and again at uneven moments
   * (0.3 to 1.4 s apart), now and then twice in a hurry, and changes after a while. Seldom all of them chatter for a
   * moment. A chirp is a handful of lines with courses of their own, each roughened into a band. Pitched 2 semitones
   * down, set by hand, so that they don't pierce.
   */
  chatter(name, state, { call, tell }) {
    const group = state.birds[state.turn], chirps = this.measured.sparrows;
    group.members ??= Array.from({ length: 4 }, () => ({ dx: uniform(-1.5, 1.5), dy: uniform(-1, 1), dz: uniform(-0.4, 0.4), pitch: uniform(0.93, 1.06), chirp: null }));
    const all = Math.random() < 0.07, seconds = all ? uniform(0.7, 1.5) : uniform(3, 9);
    const speakers = [...group.members].sort(() => Math.random() - 0.5).slice(0, all ? 3 : count([1, 2]));
    // lines are never blended: those of two chirps don't correspond. Each singing bends and stretches them anew.
    let first;
    for (const member of speakers) {
      if (!member.chirp || Math.random() < 0.2) member.chirp = any(chirps);
      const own = member.chirp;
      const place = { ...group, members: undefined, x: group.x + member.dx, y: group.y + member.dy, z: group.z + member.dz };
      const gaps = all ? [0.2, 0.6] : [0.3, 1.4], effort = uniform(0.45, 1);
      for (let at = uniform(0.002, all ? 0.3 : seconds / 2); at < seconds;) {
        const more = { wait: at, shift: member.pitch * 0.89 * uniform(0.95, 1.05), stretch: uniform(0.85, 1.2), loud: 0.9 * effort * uniform(0.7, 1), bright: 0, rough: [0.3, 300], wet: 0.12 };
        for (const line of own.lines) {
          const sung = this.chirp(call, name, place, { ...line, overtones: [0] }, { ...more, wait: more.wait + line.at * more.stretch, loud: more.loud * uniform(0.75, 1.15), fade: 0.004 });
          first ??= sung;
        }
        at += Math.random() < 0.15 ? uniform(0.2, 0.26) : logUniform(gaps);
      }
    }
    state.busy = seconds;
    if (first) tell(first, seconds);
    state.turn = Math.floor(state.birds.length * Math.random());
    state.wait = logUniform([0.4, 6]);
  }

  /**
   * A few jackdaws on and over the roofs: they call "chack" in bursts of 2 to 4, one bird answering the other, with
   * faint ones from further back between them; now and then a longer "kyow". Mostly the flock is on its way past, at
   * about 9 m/s. Pitched half a semitone down, set by hand.
   */
  roofFlock(name, state, { call, tell }) {
    const def = BIRDS[name], [[, far, z]] = def.places, calls = this.measured.jackdaws;
    const long = calls.filter((c) => c.seconds >= 0.06), short = calls.filter((c) => c.seconds < 0.06);
    const flying = Math.random() < 0.65, seconds = flying ? uniform(9, 18) : uniform(4, 10);
    const way = Math.random() < 0.5 ? -1 : 1, speed = uniform(7, 11), closest = far * uniform(0.6, 1.5), height = z * uniform(0.7, 1.4);
    const group = { x: flying ? -way * Math.min(60, (speed * seconds) / 2) : uniform(-18, 18), y: closest, z: height, behind: Math.random() < 0.5, up: true };
    const birds = Array.from({ length: flying ? count([4, 8]) : count([2, 4]) }, () => ({
      dx: uniform(-12, 12), dy: uniform(-8, 8), dz: uniform(-3, 3), pitch: 0.97 * uniform(0.93, 1.07), chack: any(short), kyow: any(long),
    }));
    let first, last = -1;
    const say = (start, loud) => {
      let n = Math.floor((birds.length - 1) * Math.random());
      if (n >= last) n++;
      const bird = birds[(last = n % birds.length)], kyow = Math.random() < 0.22, own = kyow ? bird.kyow : bird.chack;
      const made = mixNote(own, kinship(own, kyow ? long : short));
      const more = {
        wait: start, shift: bird.pitch * uniform(0.94, 1.06), stretch: kyow ? uniform(1.3, 1.7) : uniform(1.2, 1.6),
        loud: 1.6 * loud, bright: 0, rough: [0.45, 220], air: [0.08, 900, 2600], fade: 0.016, wet: 0.03,
      };
      const sung = flying
        ? this.chirp(call, name, group, made, { ...more, path: (t) => ({ x: clamp(way * speed * (start + t - seconds / 2) + bird.dx, -60, 60), y: closest + bird.dy, z: height + bird.dz }) }, Passing)
        : this.chirp(call, name, { ...group, x: group.x + bird.dx / 3, y: group.y + bird.dy / 3 }, made, more);
      first ??= sung;
    };
    for (let at = uniform(0.002, 0.3); at < seconds; at += logUniform([0.4, 1.6])) {
      for (let times = count([2, 4]); times > 0 && at < seconds; times--) {
        say(at, uniform(0.55, 1));
        if (Math.random() < 0.35) say(at + uniform(0.08, 0.2), uniform(0.12, 0.3));
        at += uniform(0.18, 0.4);
      }
    }
    state.birds = [group];
    state.busy = seconds;
    if (first) tell(first, seconds);
    state.wait = logUniform(def.pause);
  }

  /** Keep the flock of `state` flying on; once it has passed, the next one takes a while. */
  soar(state) {
    const flight = state.flight, [flock] = state.birds;
    flight.t += this.dt;
    flock.x = flight.x + flight.speed * flight.t;
    if (flight.t <= flight.seconds) return;
    state.flight = null;
    state.wait = logUniform([25, 100]);
  }

  /**
   * Cranes pass high up, calling all the time, one of them well below the others: single trumpeting calls that start with
   * a rattle of about 18 pulses a second, and now and then a duet. She begins; then he answers in two-part notes, the
   * first ones short and soft, one for about three of her short higher ones (Johnsgard 1983).
   */
  flock(name, state, { call, tell }) {
    const pool = this.phrases(name, true).map((p) => p.sections[0].notes[0]), [[, far, z]] = BIRDS[name].places;
    if (!state.flight) {
      const way = Math.random() < 0.5 ? -1 : 1, x = -way * uniform(150, 300), speed = way * uniform(12, 17);
      // `near`: how much closer than the flock it flies
      state.flight = { t: 0, x, speed, seconds: (2 * Math.abs(x)) / Math.abs(speed), members: Array.from({ length: count([4, 7]) }, (_, n) => ({ voice: uniform(0.88, 1.04), near: n ? 1 : 0.35 })) };
      state.birds = [{ x, y: far * uniform(0.5, 1.2), z: z * uniform(0.7, 1.3), behind: way > 0 }];
    }
    const { flight } = state, [flock] = state.birds;
    let first, end = 0;
    const trumpet = (at, { voice, near }, note, long, loud, pulses = count([3, 6])) => {
      const place = { x: (flock.x + flight.speed * at + uniform(-12, 12)) * near, y: (flock.y + uniform(-15, 15)) * near, z: (flock.z + uniform(-8, 8)) * near, behind: flock.behind };
      // approaching it sounds higher, leaving lower
      const closing = (-place.x * flight.speed) / Math.hypot(place.x, place.y, place.z);
      const shift = voice * uniform(0.98, 1.02) * (SPEED / (SPEED - closing)), period = uniform(0.05, 0.062);
      const sing = (wait, part, stretch, strength, more) => {
        const sung = this.chirp(call, name, place, part, { wait: 0.002 + wait, shift, stretch, bright: 5, wet: 0.06, ...more });
        sung.note.loud *= loud * strength;
        first ??= sung;
      };
      note = mixNote(note, kinship(note, pool));
      // the rattle: short hoarse beats of the same throat, lower and growing
      const beat = { seconds: 0.03, pitch: [0.93, 0.9, 0.86].map((r) => r * middlePitch(note)), level: [-4, 0, -12], overtones: note.overtones };
      for (let k = 0; k < pulses; k++) sing(at + k * period, beat, 1, 0.3 + (0.3 * k) / pulses, { rough: [0.6, 350] });
      const start = at + pulses * period;
      sing(start, note, long / note.seconds, 1, { growl: [0.35, 1 / period], rough: [0.2, 200] });
      end = Math.max(end, start + long);
    };
    if (Math.random() < 0.2) {
      const sorted = [...pool].sort((a, b) => middlePitch(a) - middlePitch(b)), low = sorted[count([0, 1])], high = sorted[sorted.length - 1 - count([0, 1])];
      const [him, her] = [{ voice: 0.93, near: 1 }, { voice: 1.06, near: 1 }];
      trumpet(0, her, high, uniform(0.35, 0.5), 1);
      const from = end + uniform(0.05, 0.2), cycle = uniform(0.9, 1.1);
      for (let c = 0, cycles = count([3, 5]); c < cycles; c++) {
        const at = from + c * cycle, grown = Math.min(1, c / 2);
        for (let k = 0; k < 3; k++) trumpet(at + (k * cycle) / 3 + uniform(-0.02, 0.02), her, high, uniform(0.16, 0.22), uniform(0.8, 1), count([0, 2]));
        trumpet(at + uniform(0.05, 0.12), him, low, uniform(0.1, 0.15), 0.6 + 0.4 * grown, count([1, 2]));
        trumpet(at + uniform(0.28, 0.34), him, low, 0.25 + 0.2 * grown + uniform(0, 0.08), 0.8 + 0.5 * grown, 0);
      }
    } else {
      for (let n = count([2, 4]); n > 0; n--) trumpet(end + uniform(0, 0.45), any(flight.members), any(pool), uniform(0.35, 0.6), uniform(0.6, 1));
    }
    state.busy = end;
    if (first) tell(first, end);
    state.wait = logUniform([0.15, 1.2]);
  }

  /**
   * A bittern booms in series: a few short pumps of air, ever louder and closer together, then booms about 2.3 s apart,
   * each after a breath in, which is higher and far fainter. Booms and breaths follow measured ones. Real booms have next
   * to no overtones (50 dB or more below the tone in the cleanest recordings), which small loudspeakers can't play, so
   * faint ones are added by hand.
   */
  booming(name, state, { call, tell }) {
    const bird = state.birds[0], units = this.measured.bittern;
    const booms = units.map((u) => u.at(-1)), breaths = units.filter((u) => u.length > 1 && u[0].seconds > 0.2).map((u) => u[0]);
    const sing = (wait, pool, hz, loud, more) => {
      const note = any(pool), made = mixNote(note, kinship(note, pool));
      const sung = this.chirp(call, name, bird, { ...made, loud: 0, overtones: [0, -23, -30, -40] }, {
        wait: 0.002 + wait, shift: (hz * bird.pitch * uniform(0.99, 1.01)) / middlePitch(made), bright: 0, rough: [0.04, 60], growl: [uniform(0.05, 0.15), 5], wet: 0.2, ...more,
      });
      sung.note.loud *= loud;
      return sung;
    };
    // the breath in, with air to be heard in it
    const breathe = (wait, loud, stretch) => sing(wait, breaths, 178, loud, { stretch, air: [0.08, 150, 340] });
    let at = 0;
    for (let n = count([2, 4]), k = 0; k < n; k++) {
      breathe(at, 0.07 + 0.11 * (k / n) * uniform(0.8, 1.2), uniform(0.6, 0.8));
      at += 0.75 - 0.3 * (k / n) + uniform(-0.05, 0.05);
    }
    const beat = uniform(2.15, 2.45), series = count([3, 5]);
    let first, end = at;
    for (let k = 0; k < series; k++) {
      const start = at + k * beat * uniform(0.985, 1.015) + 0.45;
      breathe(start - uniform(0.36, 0.46), 0.12 * uniform(0.7, 1.2), uniform(0.9, 1.15));
      // the first boom of a series is the weakest
      const boom = sing(start, booms, 154, (k ? uniform(0.85, 1) : 0.65) * 1.3, { stretch: uniform(1.05, 1.3) });
      tell(boom, 0.6);
      first ??= boom;
      end = start + 0.7;
    }
    state.busy = end;
    state.wait = logUniform([18, 60]);
  }

  /**
   * An eagle owl calls "oo-hu" every few seconds. Now and then the female, higher and less even, answers for a while.
   * Each hoot is made new from measured ones.
   */
  hooting(name, state, { call, tell }) {
    const [male, female] = state.birds;
    if (Math.random() < 0.15) state.duet = !state.duet;
    const hoot = (bird, wait, pool, hz, loud) => {
      const note = any(pool), made = mixNote(note, kinship(note, pool)), shift = (hz * bird.pitch * uniform(0.99, 1.01)) / middlePitch(made);
      const sung = this.chirp(call, name, bird, made, { wait: 0.002 + wait, shift, stretch: uniform(0.92, 1.1), bright: -1, rough: [0.1, 90], air: [0.025, 150, 2 * hz], growl: [uniform(0.02, 0.08), 6], wet: 0.18 });
      sung.note.loud *= loud;
      tell(sung, sung.note.length);
      return wait + sung.note.length;
    };
    let end = hoot(male, 0, this.measured.eagleowl, 360, uniform(0.85, 1.05));
    if (state.duet ? Math.random() < 0.8 : Math.random() < 0.04) end = hoot(female, end + uniform(1, 3.5), this.measured.eagleowlher, 485, 0.75);
    state.busy = end;
    state.wait = logUniform([5.5, 10]);
  }

  /**
   * A hoopoe's "hoop-hoop-hoop": mostly three soft, hollow notes about a fifth of a second apart, then a second or two of
   * silence. Each bird has its own pitch, pace and number. Most of each note is its tone; the faint overtones and the breath
   * are what the cleaner recordings show (3rd about 40 dB below).
   */
  hooping(name, state, { call, tell }) {
    const def = BIRDS[name], bird = state.birds[state.turn], pool = this.phrases(name, true).map((p) => p.sections[0].notes[0]);
    bird.hz ??= uniform(540, 600);
    bird.beat ??= uniform(0.195, 0.225);
    bird.hoops ??= any([2, 3, 3, 3, 3, 3, 4]);
    const hoops = Math.max(2, bird.hoops + (Math.random() < 0.2 ? any([-1, 1]) : 0));
    let at = 0, first, end = 0;
    for (let k = 0; k < hoops; k++, at += bird.beat * uniform(0.96, 1.04)) {
      const note = any(pool), made = mixNote(note, kinship(note, pool));
      const sung = this.chirp(call, name, bird, { ...made, loud: 0, overtones: [0, -45, -38] }, {
        wait: 0.002 + at, shift: (bird.hz * bird.pitch * uniform(0.995, 1.005)) / middlePitch(made), stretch: uniform(0.95, 1.15), bright: 0, rough: [0.1, 150], air: [0.06, 90, bird.hz], wet: 0.15,
      });
      sung.note.loud *= k ? uniform(0.85, 1) : uniform(0.6, 0.8);
      first ??= sung;
      end = at + sung.note.length;
    }
    state.busy = end;
    tell(first, end);
    if (Math.random() < def.answer) {
      state.turn = (state.turn + 1) % state.birds.length;
      state.wait = uniform(0.5, 1.5);
    } else state.wait = Math.random() < 0.08 ? uniform(4, 12) : logUniform([1.1, 2.3]);
  }

  /**
   * A skein of greylag geese passes over, coming, overhead and gone: four or five birds close by and a few
   * more calling faintly from farther off, each with its own pitch, colour of voice, way of calling and pace. They answer
   * each other, and while the flock is there one of them is always calling. Their calls of one to three syllables are
   * measured ones, each sung a little differently.
   */
  skein(name, state, { call, tell }) {
    const calls = this.measured.goose;
    const [[, far, z]] = BIRDS[name].places;
    if (!state.flight) {
      const way = Math.random() < 0.5 ? -1 : 1, x = -way * uniform(180, 320), speed = way * uniform(13, 18), near = count([4, 5]);
      const members = Array.from({ length: near + count([3, 4]) }, (_, n) => {
        const off = n >= near;
        return {
          // how far away, as a multiple of the flock's distance: all in one direction, so that the ears have little to do
          range: off ? uniform(2, 3.2) : uniform(0.85, 1.2),
          voice: uniform(0.88, 1.13), colour: off ? 2 : n % 2, long: uniform(0.9, 1.12), loud: off ? uniform(0.2, 0.4) : uniform(0.55, 1),
          off, own: [any(calls), any(calls), any(calls)], every: off ? uniform(3, 7) : uniform(2.5, 5), next: uniform(0, 2.5),
        };
      });
      state.flight = { t: 0, x, speed, seconds: (2 * Math.abs(x)) / Math.abs(speed), members, heard: 0, close: [] };
      state.birds = [{ x, y: far * uniform(0.5, 1.6), z: z * uniform(0.7, 1.3), behind: way > 0 }];
    }
    const { flight } = state, [flock] = state.birds, window = 0.5;
    flight.close = flight.close.filter((end) => end > flight.t);
    const sing = (goose, at) => {
      const phrase = any(goose.own);
      const place = { x: (flock.x + flight.speed * at) * goose.range, y: flock.y * goose.range, z: flock.z * goose.range, behind: flock.behind };
      // coming it sounds higher, going lower
      const closing = (-place.x * flight.speed) / Math.hypot(place.x, place.y, place.z);
      const shift = goose.voice * uniform(0.96, 1.04) * (SPEED / (SPEED - closing)), loud = goose.loud * uniform(0.6, 1);
      let first;
      for (const syllable of phrase) {
        const sung = this.chirp(call, name, place, syllable, {
          wait: 0.002 + at + syllable.at * goose.long * uniform(0.95, 1.05), shift, stretch: goose.long * uniform(0.9, 1.12),
          // to save time there is no echo (up in the open sky there is nothing to throw the calls back) and, on headphones,
          // no filtering for the two ears: the flock is only panned
          rough: [0.1, 700], wet: 0, plain: true, variant: goose.colour,
        }, Honk);
        sung.note.loud *= loud;
        first ??= sung;
      }
      const end = flight.t + at + (phrase.at(-1).at + phrase.at(-1).seconds) * goose.long;
      flight.heard = Math.max(flight.heard, end);
      if (!goose.off) {
        flight.close.push(end);
        tell(first, end - flight.t - at);
      }
      goose.next = flight.t + at + goose.every * uniform(0.6, 1.5);
    };
    for (const goose of flight.members) {
      if (goose.next >= flight.t + window) continue;
      const at = Math.max(0, goose.next - flight.t);
      // never more than three of the near ones at once, which saves time
      if (!goose.off && flight.close.length >= 3) { goose.next += uniform(0.4, 0.9); continue; }
      sing(goose, at);
      // another one often answers at once
      const other = any(flight.members);
      if (other !== goose && Math.random() < 0.3) other.next = Math.min(other.next, flight.t + at + uniform(0.15, 0.5));
    }
    while (flight.heard < flight.t + window) {
      const goose = any(flight.members.filter((g) => g.off || flight.close.length < 3));
      sing(goose, Math.max(0, flight.heard - flight.t + uniform(-0.1, 0.35)));
    }
    state.busy = window - this.dt / 2;
    state.wait = 0;
  }

  /**
   * A nightjar churrs without a break for a minute or more, as the bout lasts: a longer phrase at about 2 kHz with 27
   * pulses a second, a shorter and softer one at about 1.8 kHz with 40, and so on. Turning its head, it gets louder or
   * softer. In the end it slows down. Each call here makes about six seconds of it.
   */
  churr(name, state, { call, tell }) {
    const bird = state.birds[state.turn];
    if (bird.gain === undefined || state.fresh) { bird.gain = bird.last = 1; bird.tilt = 0; bird.turns = 0; state.fresh = false; }
    let at = 0, first;
    const phrase = (seconds, pitch, rate, loud) => {
      const now = bird.gain * loud * 10 ** (uniform(-2, 0) / 20);
      // the swell only smooths the turns of the head, not the change from one phrase to the other
      const note = { wait: 0.002 + at, length: seconds, rate, pitch: pitch * bird.pitch * 2 ** (bird.tilt / 12), loud: 1.3 * now, swell: bird.last / bird.gain, wet: 0.25 };
      const sung = call(name, bird, note, Churr);
      bird.last = bird.gain;
      first ??= sung;
      at += seconds;
    };
    const ending = state.singing < 12;
    if (ending) {
      for (let k = 0; k < 10; k++) phrase(uniform(0.3, 0.4) + 0.05 * k, 1650 * uniform(0.99, 1.01), 27 * 0.88 ** k * uniform(0.93, 1.07), 1 - 0.07 * k);
    } else {
      while (at < 6) {
        if ((bird.turns -= 3) <= 0) { // the head turns
          bird.turns = uniform(3, 15);
          bird.gain = 10 ** (uniform(-8, 0) / 20);
          bird.tilt = uniform(-0.3, 0.3);
        }
        phrase(uniform(1.2, 3.2), 1700, uniform(26, 28), 1);
        phrase(uniform(0.3, 0.8), 1550, uniform(38, 41), 0.6);
      }
    }
    tell(first, at);
    state.busy = at - this.dt / 2;
    state.wait = 0;
    if (ending) { // another one takes over after a while
      state.singing = 0;
      state.turn = (state.turn + 1) % state.birds.length;
      state.fresh = true;
    }
  }

  /**
   * One dive of a snipe on its way round its patch of sky: it climbs unheard, turns over and comes down fast, about 25
   * degrees steep, so that the drumming comes closer, passes and leaves.
   */
  display(name, state, { call, tell }) {
    const def = BIRDS[name], [[pan, far, z]] = def.places;
    state.angle = (state.angle ?? uniform(0, 2 * Math.PI)) + uniform(1.2, 2.4);
    const centre = spot(pan, far, z), radius = uniform(15, 40), length = uniform(1.9, 2.8);
    const from = { x: centre.x + radius * Math.cos(state.angle), y: Math.max(10, centre.y + radius * Math.sin(state.angle)), z: centre.z * uniform(0.85, 1.3) };
    const heading = state.angle + Math.PI / 2 + uniform(-0.4, 0.4), dive = uniform(9, 14);
    const path = (t) => ({ x: from.x + 14 * Math.cos(heading) * t, y: from.y + 14 * Math.sin(heading) * t, z: from.z - (dive * t * t) / length, behind: false });
    const bird = path(0);
    state.birds = [bird];
    const drummed = call(name, bird, { wait: 0.002, pitch: 340 * uniform(0.93, 1.08), length, loud: 1.2 * uniform(0.75, 1), path, wet: 0.08 }, Drumming);
    tell(drummed, length);
    state.busy = length;
    state.wait = logUniform(def.pause);
  }

  /**
   * One stork clatters its bill, now and then together with its mate on the nest. In the recordings a bout starts with
   * about 7 claps a second, speeds up to 10 to 18, wavers and slows down again, so evenly that neighbouring claps differ by
   * a few percent only. A clap rings for a few milliseconds in the bill and the bone (1.8 to 3.3 kHz) and in the pouch of
   * the throat (near 800 Hz and 1.8 kHz), whose pitch follows the head as the stork throws it back and brings it forward.
   * Some stretches have a soft second clap 20 to 35 ms after each one.
   */
  clatter(name, state, { call, tell }) {
    const def = BIRDS[name], bird = state.birds[state.turn], length = uniform(4, 11);
    const bout = (place, start, seconds, size, strength) => {
      const slow = uniform(0.13, 0.15), quick = uniform(0.062, 0.1), sway = uniform(0, 1);
      // where the head is from one moment to the next
      let from = 0, until = 0, low = 1, high = uniform(0.88, 1.16);
      const rise = uniform(0.12, 0.3), back = uniform(0.65, 0.85), doubled = [uniform(0, 0.6), uniform(0.25, 0.6)];
      const strikes = [];
      for (let at = 0, n = 0; at < seconds; n++) {
        const u = at / seconds;
        const fast = smoothstep(clamp((u - rise + 0.08) / 0.16, 0, 1)) * smoothstep(clamp((back - u + 0.1) / 0.2, 0, 1));
        // the head goes back and forth, at no steady pace, and the pouch with it
        if (at >= until) {
          [from, until] = [until, at + uniform(0.4, 1.8)];
          [low, high] = [high, uniform(0.88, 1.16)];
        }
        const hollow = low + (high - low) * smoothstep(clamp((at - from) / (until - from), 0, 1));
        const loud = strength * 10 ** ((-9 * (1 - Math.min(1, at / 1.2)) - 4 * Math.max(0, u - 0.5) + uniform(-1.2, 1.2) - (n % 2 ? 1.5 : 0)) / 20);
        strikes.push({ at, loud, tune: uniform(0.985, 1.015), hollow });
        if (u > doubled[0] && u < doubled[0] + doubled[1]) strikes.push({ at: at + uniform(0.02, 0.034), loud: loud * uniform(0.18, 0.32), hollow });
        at += (slow - (slow - quick) * fast) * (1 + 0.14 * Math.sin(2 * Math.PI * (0.45 * at + sway)) * fast) * uniform(0.975, 1.025);
      }
      const modes = [
        [780, 0.75, 0.0048, true], [1760, 1, 0.0028, true], [2320, 0.45, 0.0033, true],
        [960, 0.3, 0.0036], [2760, 0.5, 0.0022], [3340, 0.28, 0.0018], [4300, 0.07, 0.0012],
      ].map(([pitch, loud, fade, hollow]) => [pitch * size * uniform(0.97, 1.03), loud * uniform(0.8, 1.2), fade, hollow]);
      return call(name, place, { wait: 0.002 + start, pitch: 1760, strikes, modes, loose: 0.035, attack: 0.0006, click: 0.14, loud: 1.4, wet: 0.25 }, Knocks);
    };
    const first = bout(bird, 0, length, uniform(0.95, 1.05), 1);
    let end = length;
    if (Math.random() < 0.3) { // the mate joins in, never in step
      const start = uniform(0.6, 2.5), seconds = (length - start) * uniform(0.75, 1.2);
      bout({ x: bird.x + 0.8, y: bird.y + 0.4, z: bird.z, behind: bird.behind, up: bird.up }, start, seconds, uniform(1.06, 1.14), 0.7);
      end = Math.max(end, start + seconds);
    }
    tell(first, end);
    state.busy = end;
    if (Math.random() < def.answer) {
      state.turn = 1 - state.turn;
      state.wait = uniform(1, 4);
    } else state.wait = logUniform(def.pause);
  }

  /**
   * A new humpback song: 4 to 7 themes in a fixed order, each a phrase of a few units that is sung again and again for
   * `seconds` and slowly changes on the way, by `bend` semitones and `grow` in length (Payne and McVay 1971: 6 themes,
   * songs of 7 to 30 minutes; Au et al. 2006: 4). The singers keep to it, and it changes bit by bit (see `evolve`;
   * Garland and McGregor 2020). Each theme leads with another kind of call, so that all kinds come up. Every other theme answers it
   * with a wail, the long held tone, so that any stretch of the song has both those and the short, bending calls.
   */
  whaleSong() {
    const kinds = Object.keys(this.measured.whale).sort(() => Math.random() - 0.5);
    return Array.from({ length: 4 + Math.floor(4 * Math.random()) }, (_, n) => {
      const lead = kinds[n % kinds.length], units = [this.whaleUnit(lead)];
      const other = this.whaleUnit(n % 2 && lead !== "wail" ? "wail" : any(kinds.filter((k) => k !== lead)));
      // a few calls of the leading kind, then another kind once or twice, sometimes a third
      for (let i = 1 + Math.floor(2 * Math.random()); i > 0; i--) units.push(this.whaleUnit(lead));
      for (let i = 1 + Math.floor(2 * Math.random()); i > 0; i--) units.push(other);
      if (Math.random() < 0.5) units.push(this.whaleUnit(any(kinds)));
      return { units, sung: [], seconds: uniform(90, 180), bend: (Math.random() < 0.5 ? -1 : 1) * uniform(1.5, 3), grow: uniform(-0.25, 0.4) };
    });
  }

  /** One sound of a theme: a call of this kind and how it is sung; `gap`: the silence after it, longer after the long wail. */
  whaleUnit(kind) {
    return { kind, call: any(this.measured.whale[kind]), stretch: uniform(0.9, 1.15), tune: uniform(-2, 2), gap: kind === "wail" ? uniform(1, 3.2) : uniform(0.6, 2) };
  }

  /** The song as all singers know it changes a little with every time through: one theme gets a new sound in place of one. */
  evolve(song) {
    const n = Math.floor(song.length * Math.random()), theme = song[n], old = any(theme.units);
    const kind = Math.random() < 0.7 ? old.kind : any(Object.keys(this.measured.whale)), unit = this.whaleUnit(kind);
    song[n] = { ...theme, units: theme.units.map((u) => (u === old ? unit : u)), sung: [], grow: uniform(-0.25, 0.4) };
  }

  /**
   * The next phrase of `whale`: the one of its theme as it has become by now, with one unit left out or swapped for another
   * call of its kind, and all of it a little slower or quicker, higher or lower. It is drawn again while it is too much like
   * one that either whale has sung before.
   */
  whalePhrase(animals, whale) {
    if (whale.left <= 0) {
      if (++whale.theme >= whale.song.length) { // the same song again without a break, changed a little by the first to get there
        if (whale.cycle === animals.cycles) {
          this.evolve(animals.song);
          animals.cycles++;
        }
        whale.cycle = animals.cycles;
        whale.theme = 0;
      }
      whale.lasts = whale.left = whale.song[whale.theme].seconds * uniform(0.75, 1.25);
    }
    const { units, sung, bend, grow } = whale.song[whale.theme], done = 1 - whale.left / whale.lasts;
    let phrase, pace, key;
    for (let tries = 0; tries < 20; tries++) {
      phrase = [...units];
      pace = (1 + grow * done) * uniform(0.88, 1.12);
      key = bend * done + uniform(-0.6, 0.6);
      const n = Math.floor(phrase.length * Math.random());
      if (Math.random() < 0.5) phrase.splice(n, 1);
      else {
        const { kind, call } = phrase[n];
        phrase[n] = { ...phrase[n], call: any(this.measured.whale[kind].filter((c) => c !== call)) };
      }
      if (!sung.some((old) => Math.abs(old.pace - pace) < 0.09 && Math.abs(old.key - key) < 0.45 && old.phrase.length === phrase.length && old.phrase.every((u, i) => u.call === phrase[i].call))) break;
    }
    sung.push({ phrase, pace, key });
    if (sung.length > 30) sung.shift();
    return phrase.map((u) => ({ ...u, stretch: u.stretch * pace * uniform(0.98, 1.02), tune: u.tune + key + uniform(-0.1, 0.1) }));
  }

  /**
   * A herring gull's long call: one or two longer, lower notes, then a run of short, even ones about every third of a
   * second, the last ones a little lower and softer. `cry` makes a note; returns the first one and how long it takes.
   */
  longCall(cry, bird) {
    const notes = any(this.measured.longcall), every = uniform(0.33, 0.35), run = count([8, 14]), from = count([0, notes.length - 8]);
    let at = 0.002, voice;
    for (let n = count([1, 2]); n > 0; n--) {
      const lead = cry(notes[from], notes, at, { shift: bird.pitch * 0.9, stretch: uniform(2, 2.6), loud: 1.1 });
      voice ??= lead;
      at += uniform(0.5, 0.65);
    }
    for (let k = 0; k < run; k++) {
      const late = Math.max(0, k - run + 3), note = notes[(from + k) % notes.length];
      cry(note, notes, at + uniform(-0.01, 0.01), { shift: bird.pitch * 2 ** (-0.4 * late / 12), stretch: uniform(0.95, 1.1) * (1 + 0.1 * late), loud: 1.7 * (1 - 0.15 * late) });
      at += every * (1 + 0.04 * late);
    }
    return { voice, seconds: at };
  }

  /**
   * A loon's wail, of one to three notes: a long held tone, or a slide up to it, and often a fall back after it.
   * Returns how long it takes.
   */
  loonWail(note, tell) {
    const form = Math.random();
    if (form < 0.3) { // one long note
      const long = uniform(1.2, 2.6);
      tell(note(0.002, long, 760, { glide: 0.6, arch: 0.3, loud: 1.2, attack: 0.25, release: 0.35 }), long);
      return long;
    }
    const first = uniform(0.4, 0.7), long = uniform(1.1, 1.8), rising = note(0.002, first + 0.05, 690, { glide: 1.2, loud: 0.8, attack: 0.18, release: 0.06 });
    tell(rising, first + long);
    note(0.002 + first, long, 925, { glide: -0.8, arch: 0.2, loud: 1.4, attack: 0.06, release: 0.3 });
    if (form > 0.6) note(first + long - 0.12, uniform(0.35, 0.55), 700, { glide: -0.5, loud: 0.7, attack: 0.06, release: 0.28 });
    return first + long;
  }

  /**
   * One to three tremolos, the loon's quavering laugh: a quick hop up, then one unbroken tone that quivers in pitch and
   * loudness, in some with a faint tone an octave below. Its course is blended from measured ones; how fast (12 to 14 a
   * second) and how far it quivers is drawn within what they show (Barklow 1979 measured about 10 a second). The pitch
   * spreads as in the recordings, 1.2 to 1.55 kHz between birds, a few percent within one laugh. Returns how long it takes.
   */
  loonTremolo(note, voice, tell, bird) {
    const traced = this.measured.tremolo, laugh = uniform(1300, 1500) * bird.pitch;
    let at = 0.002, first;
    for (let n = count([1, 3]); n > 0; n--) {
      const made = mixNote(any(traced), kinship(any(traced), traced)), aim = laugh * uniform(0.97, 1.03);
      const seconds = made.seconds * uniform(0.95, 1.3), points = Math.round(seconds * 80);
      const rate = uniform(11.5, 14.5), depth = uniform(0.3, 0.8), dip = uniform(2, 3.5), start = uniform(0, 2 * Math.PI);
      const swing = (i) => Math.sin(start + (2 * Math.PI * rate * i * seconds) / (points - 1));
      const call = {
        seconds, overtones: made.overtones,
        pitch: resample(made.pitch, points).map((f, i) => f * 2 ** ((depth * swing(i)) / 12)),
        level: resample(made.level, points).map((db, i) => db + dip * swing(i)),
      };
      const shift = aim / middlePitch(made);
      // the hop: from below the tone to above it
      const hop = note(at, 0.09, (0.68 * aim) / bird.pitch, { glide: 9, loud: 0.5, attack: 0.015, release: 0.02, wet: 0.12, water: false }); // the long echo of the lake, which suits the wail, makes a cave of the short laugh
      const sing = (factor, loud) => voice("loon", bird, call, { wait: at + 0.07, shift: shift * factor, stretch: 1, loud, air: [0.02, 600, 0], fade: 0.03, wet: 0.12 });
      sing(1, 1.2);
      if (Math.random() < 0.3) sing(0.5, 0.15);
      first ??= hop;
      at += 0.07 + seconds + uniform(0.3, 0.6);
    }
    tell(first, at);
    return at;
  }

  /**
   * Often a single wolf; otherwise a few join in one after the other, never in step. Now and then the pack howls together:
   * one starts, the others join sooner and sooner, and all of them howl on for up to a minute (Harrington 1989: choruses of
   * 33 to 123 s, a mean of 60 s).
   */
  howls(kind, { call, tell }) {
    let last = 0;
    const howl = (w, at, chorus, late, spread) => {
      const length = logUniform([3, 8]);
      const sung = call("wolves", w, {
        wait: at, length, pitch: w.pitch * uniform(1 - spread, 1 + spread), ...howlShape(length, chorus, late), attack: uniform(0.12, 0.35),
        partials: w.voice.map((v, n) => (n ? 0.65 * v : v)), loud: 1.7 * uniform(0.7, 1), wet: 0.35,
      }, Howl);
      tell(sung, length);
      last = Math.max(last, at + length);
      return at + length;
    };
    if (Math.random() < 0.08) {
      const seconds = uniform(35, 60), wolves = [...kind.wolves].sort(() => Math.random() - 0.5);
      let join = 0.002, gap = uniform(6, 11);
      for (const w of wolves) {
        for (let at = join; at < seconds; at += uniform(0.8, 6)) at = howl(w, at, true, at / seconds, 0.15);
        join += gap;
        gap *= uniform(0.5, 0.8);
      }
    } else {
      const wolves = Math.random() < 0.5 ? 1 : 2 + Math.floor(1.5 * Math.random()), first = Math.floor(4 * Math.random());
      let at = 0.002;
      for (let n = 0; n < wolves + (Math.random() < 0.5 ? 1 : 0); n++) {
        const end = howl(kind.wolves[(first + (n % wolves)) % 4], at, false, 0, 0.07);
        at = wolves === 1 ? end + uniform(2, 5) : at + uniform(2.5, 7);
      }
    }
    kind.pack.wait = last + logUniform([25, 120]);
  }

  /** Every animal rests, sings for a while and moves on; `pace` stretches the pauses, never the calls. */
  animals(kind, dt) {
    const { crickets, cuckoo, pigeon, loon, woodpecker, frogs, owl, wolves, raven, gulls, toads, cowbells, bees, whales, bellied } = this.volume, { brightness, lively } = this.params;
    // `wet` of a note is how much its surroundings throw back: open grass little, rock, forest and water much
    const call = (layer, animal, note, Voice = Note) => {
      const from = way(this.at(animal)), moving = Voice === Bee || Voice === Passing || Voice === Drumming, gain = moving ? 1 : from.gain * from.through(note.pitch); // a moving one gets its distance as it plays
      const loud = gain * (note.pitch / 1500) ** (brightness / 2) * note.loud;
      const voice = {
        layer, pan: from.pan, turn: from.turn, wet: (note.wet ?? 0.4) * from.echo, send: note.water ? kind.over : kind.send,
        place: animal, gain: from.gain, moving, plain: note.plain, note: new Voice({ overtone: 0.025, ...note, loud, through: from.through }),
      };
      kind.voices.push(voice);
      return voice;
    };
    /** Tell the page about the call that `voice` begins, as soon as it sounds. */
    const tell = (voice, seconds) => {
      const { place, gain, layer } = voice, { x, y, z } = this.at(place);
      voice.event = { layer, x, y, z, seconds, loud: this.params[layer] * gain };
    };
    /** A measured call, or one of a list, with everything Call understands. */
    const voice = (layer, animal, calls, more) => {
      const measured = Array.isArray(calls) ? any(calls) : calls;
      return call(layer, animal, { call: measured, shift: animal.pitch * uniform(0.985, 1.015), bright: -1.5, pitch: measured.pitch[measured.pitch.length >> 1], ...more }, Call);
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
    this.birdsong(kind, { call, tell, due, dt });
    if (this.volume.deer > AUDIBLE) this.rut(kind, { call, tell, due });
    if (this.volume.seals > AUDIBLE) this.haulout(kind, { voice, tell, due });
    if (crickets > AUDIBLE) {
      for (const c of kind.crickets) {
        if (!due("crickets", c, [15, 90], [4, 45])) continue;
        const pitch = c.pitch * 2 ** (uniform(-0.1, 0.1) / 12), effort = uniform(0.8, 1), pulses = c.pulses - (Math.random() < 0.15 ? 1 : 0);
        for (let p = 0; p < pulses; p++) {
          const length = c.beat * uniform(0.5, 0.6) * (p ? 1 : 0.8);
          const chirped = call("crickets", c, {
            wait: 0.002 + p * c.beat * uniform(0.97, 1.03), length, pitch: pitch * uniform(0.997, 1.003), glide: uniform(-1.6, -1),
            loud: 1.8 * effort * (p ? uniform(0.85, 1) : uniform(0.45, 0.65)), attack: 0.2 * length, release: 0.7 * length, overtone: 0.05, rough: [0.1, 120], scrape: 0.2, wet: 0.12,
          });
          if (!p) tell(chirped, pulses * c.beat);
        }
        c.wait = c.every * uniform(0.92, 1.1) * (Math.random() < 0.1 ? uniform(2, 5) : 1);
      }
    }
    if (cuckoo > AUDIBLE) {
      for (const bird of kind.cuckoos) {
        if (!due("cuckoo", bird, [12, 50], [15, 70])) continue;
        if (bird.moved) { bird.moved = false; Object.assign(bird, spot(uniform(-0.9, 0.9), logUniform([50, 200]), uniform(8, 18))); }
        const high = 610 * bird.pitch * uniform(0.995, 1.005), note = { overtone: 0.03, rough: [0.1, 110], alive: 0.12, wet: 0.45 }, effort = uniform(0.75, 1);
        const first = call("cuckoo", bird, { ...note, wait: 0.002, length: uniform(0.1, 0.13), pitch: high, glide: uniform(-1.4, -0.6), arch: uniform(1.2, 2.2), loud: 1.3 * effort, attack: 0.05, release: 0.06 });
        tell(first, 0.55);
        call("cuckoo", bird, { ...note, wait: uniform(0.26, 0.3), length: uniform(0.18, 0.24), pitch: 1.035 * high * 2 ** (-(bird.step + uniform(-0.15, 0.15)) / 12), glide: uniform(0, 0.4), loud: 1.15 * effort * uniform(0.85, 1.1), attack: 0.045, release: 0.1 });
        bird.wait = bird.every * uniform(0.88, 1.2) * (Math.random() < 0.08 ? 2 : 1);
      }
    }
    if (pigeon > AUDIBLE) {
      for (const bird of kind.pigeons) {
        if (!due("pigeon", bird)) continue;
        if (Math.random() < 0.2) Object.assign(bird, spot(uniform(-0.9, 0.9), logUniform([15, 70]), uniform(6, 14)));
        // phrases of five coos, each made new from the measured ones, again and again; one short coo ends the song
        const phrases = this.measured.pigeon, times = 2 + Math.floor(4 * Math.random()), every = uniform(2.7, 2.9), tempo = uniform(0.96, 1.04);
        const coo = (note, k, at) => {
          const made = mixNote(note, kinship(note, phrases.map((p) => p[k])));
          return voice("pigeon", bird, made, { wait: 0.002 + at, shift: bird.pitch * uniform(0.98, 1.02), stretch: tempo * uniform(0.92, 1.08), loud: 1.7 * uniform(0.8, 1), rough: [0.14, 45], air: [0.12, 90, 470], wet: 0.4 });
        };
        let first;
        for (let n = 0; n < times; n++) {
          any(phrases).forEach((note, k) => {
            const cooed = coo(note, k, every * n + note.at * tempo + uniform(0, 0.04));
            first ??= cooed;
          });
        }
        coo(any(phrases)[4], 4, every * times);
        tell(first, every * times + 1);
        bird.wait = every * times + logUniform([8, 40]);
      }
    }
    if (loon > AUDIBLE) {
      kind.loons.forEach((bird, i) => {
        if (!due("loon", bird)) return;
        const note = (wait, length, pitch, more) => call("loon", bird, { wait, length, pitch: pitch * bird.pitch * uniform(0.99, 1.01), overtone: 0.05, rough: [0.1, 80], alive: 0.14, wet: 0.75, water: true, ...more });
        // Loons give nearly two tremolos for each wail (Mennill 2014); here only 30 % of the calls are tremolos, a matter
        // of taste: he is there for a calm evening
        const seconds = Math.random() < 0.7 ? this.loonWail(note, tell) : this.loonTremolo(note, voice, tell, bird);
        bird.wait = seconds + logUniform([12, 50]);
        if (Math.random() < 0.4) kind.loons[1 - i].wait = seconds + uniform(0.8, 3); // the other one answers
      });
    }
    if (frogs > AUDIBLE) {
      for (const f of kind.frogs) {
        if (!due("frogs", f, [20, 90], [6, 40])) continue;
        // the long purring mating call of water frogs, groups of pulses at 18 to 25 a second that swell and climb in pitch
        // (Schneider 1996), or single croaks in between, now and then a few in a row
        const mating = Math.random() < 0.45, strikes = [], beat = f.beat * uniform(0.95, 1.05);
        let at = 0;
        if (mating) {
          const length = uniform(0.75, 1.5), groups = uniform(18, 25), climb = uniform(0.2, 0.28);
          for (; at < length; at += uniform(0.94, 1.06) / groups) {
            const u = at / length, swell = Math.min(1, 0.3 + 1.6 * u) * Math.min(1, 6 * (1 - u) + 0.25);
            for (let t = 0; t < 0.6 / groups; t += uniform(0.9, 1.1) / (1.7 * beat)) {
              strikes.push({ at: at + t, loud: uniform(0.7, 1) * swell, tune: 0.88 + climb * Math.sqrt(u) });
            }
          }
        } else {
          for (let n = Math.random() < 0.7 ? 1 : 2 + Math.floor(3 * Math.random()); n > 0; n--) {
            const length = uniform(0.09, 0.28);
            for (let t = 0; t < length; t += uniform(0.88, 1.12) / beat) {
              const u = t / length;
              strikes.push({ at: at + t, loud: uniform(0.55, 1) * Math.min(1, 0.25 + 2 * u) * Math.min(1, 4 * (1 - u) + 0.2) });
            }
            at += length + f.every * uniform(0.7, 1.3) - 0.08;
          }
        }
        const pitch = f.pitch * uniform(0.96, 1.04);
        const croak = call("frogs", f, { wait: 0.002, strikes, pitch,
          modes: [[pitch, 0.25, 0.003], [f.mouth[0] * pitch, f.mouth[1], 0.0025], [f.mouth[2] * pitch, f.mouth[3], 0.002], [0.55 * pitch, 0.15, 0.004]],
          loose: 0.09, attack: 0.0008, rough: [0.4, 350], loud: 1.9, wet: 0.6 }, Knocks);
        tell(croak, at);
        f.wait = at + (mating ? logUniform([1.2, 4]) : logUniform([0.8, 5]));
      }
    }
    if (woodpecker > AUDIBLE) {
      for (const w of kind.woodpeckers) {
        if (!due("woodpecker", w)) continue;
        if (Math.random() < 0.15) { w.pitch = logUniform([780, 1050]); Object.assign(w, spot(uniform(-0.9, 0.9), logUniform([20, 60]), uniform(4, 12))); } // on to another tree
        // the strikes come faster and faster, swell quickly and fade away
        const count = 10 + Math.floor(5 * Math.random()), speed = uniform(0.92, 1.08), strikes = [];
        for (let n = 0, at = 0; n < count; n++) {
          const u = n / (count - 1);
          strikes.push({ at, loud: 10 ** ((-8 * (1 - Math.min(1, n / 1.5)) - 12 * Math.max(0, u - 0.3) ** 1.3 * 1.6 + uniform(-0.7, 0.7)) / 20) });
          at += speed * (0.038 + 0.022 * (1 - u) ** 1.4) * uniform(0.97, 1.03);
        }
        const { pitch } = w;
        const drum = call("woodpecker", w, { wait: 0.002, strikes, pitch,
          modes: [[pitch, 1, 0.007], [1.07 * pitch, 0.5, 0.009], [1.38 * pitch, 0.5, 0.005], [1.9 * pitch, 0.25, 0.003], [0.55 * pitch, 0.15, 0.008]],
          loose: 0.03, attack: 0.0007, click: 0.35, wet: 0.6, loud: 1.6 }, Knocks);
        tell(drum, strikes.at(-1).at + 0.05);
        w.wait = 1 + logUniform([5, 30]);
      }
    }
    if (wolves > AUDIBLE && due("wolves", kind.pack)) this.howls(kind, { call, tell });
    if (owl > AUDIBLE) {
      // "ke-wick", mostly a female's call: a few in a row, each two notes made new from the measured ones
      const kewick = (bird, wait, times) => {
        const phrases = this.measured.kewick, every = uniform(2, 4);
        let first;
        for (let n = 0; n < times; n++) {
          const tempo = uniform(0.9, 1.12), shift = bird.pitch * 2 ** (this.params.hoot / 12) * uniform(0.97, 1.03);
          any(phrases).forEach((note, k) => {
            const made = mixNote(note, kinship(note, phrases.map((p) => p[k])));
            const sung = voice("owl", bird, made, { wait: 0.002 + wait + n * every + note.at * tempo, shift, stretch: tempo, loud: 1.1, rough: [0.1, 120], air: [0.02, 900, 0], fade: 0.025, wet: 0.4 });
            first ??= sung;
          });
        }
        tell(first, (times - 1) * every + 1);
        return wait + (times - 1) * every + 1;
      };
      kind.owls.forEach((o, i) => {
        if (!due("owl", o)) return;
        if (Math.random() < 0.12) {
          o.wait = kewick(o, 0, count([1, 3])) + logUniform([7, 30]);
          return;
        }
        const height = o.pitch * 2 ** (this.params.hoot / 12), pause = uniform(3.2, 4.6), hoot = (wait, length, pitch, more) => call("owl", o, { wait, length, pitch: pitch * height, attack: 0.06, release: 0.18, loud: 1.4, overtone: 0.16, rough: [0.09, 80], wet: 0.4, ...more });
        const first = hoot(0.002, uniform(0.8, 0.95), 915, { glide: -3.4, arch: 1.1 });
        tell(first, 3 + pause);
        hoot(0.9 + pause, 0.13, 750, { glide: -1.5, arch: 0.8, loud: 0.8, attack: 0.03, release: 0.06 });
        hoot(1.65 + pause, uniform(1.15, 1.4), 850, { glide: -2.2, arch: 1, throb: [0.7, uniform(4.5, 7)] });
        o.wait = 3 + pause + logUniform([7, 30]);
        // now and then she answers him
        if (Math.random() < 0.25) kewick(kind.owls[1 - i], 3 + pause + uniform(0.3, 2), count([1, 2]));
      });
    }
    if (raven > AUDIBLE) {
      for (const bird of kind.ravens) {
        if (!due("raven", bird)) continue;
        if (Math.random() < 0.4) Object.assign(bird, spot(uniform(-0.9, 0.9), logUniform([50, 250]), uniform(10, 60)));
        // mostly one to four of the same croak, now and then a long series of them, quicker
        const long = Math.random() < 0.15, every = long ? uniform(0.4, 0.65) : uniform(0.5, 1.1);
        const croaks = this.measured.raven, own = any(croaks);
        let at = 0.002, first;
        for (let n = long ? count([6, 12]) : count([1, 4]); n > 0; n--) {
          const croak = voice("raven", bird, mixNote(own, kinship(own, croaks)), { wait: at, loud: 1.3 * uniform(0.7, 1), shift: bird.pitch * uniform(0.97, 1.03), bright: -1.7, growl: [0.4, 55], rough: [0.35, 140], air: [0.6, 260, 1050], wet: 0.55 });
          first ??= croak;
          at += every * uniform(0.85, 1.2);
        }
        tell(first, at);
        bird.wait = at + logUniform([7, 35]);
      }
    }
    if (gulls > AUDIBLE) {
      for (const bird of kind.gulls) {
        if (!due("gulls", bird)) continue;
        const series = Math.random() < 0.12; // the long call, mostly from far away
        const away = series && Math.random() < 0.8 ? uniform(180, 350) : uniform(50, 180);
        Object.assign(bird, spot(clamp(bird.pan + uniform(-0.4, 0.4), -0.9, 0.9), away, uniform(8, 35))); // up in the air, always some way off
        const cry = (note, notes, wait, more) => voice("gulls", bird, mixNote(note, kinship(note, notes)), { wait, loud: 1.7, shift: bird.pitch * uniform(0.98, 1.02), bright: -2, growl: [0.4, 55], rough: [0.35, 260], air: [0.15, 1500, 0], wet: 0.5, ...more });
        let at = 0.002, first;
        if (series) ({ voice: first, seconds: at } = this.longCall(cry, bird));
        else {
          const cries = this.measured.gull;
          for (let n = 1 + Math.floor(2.5 * Math.random()); n > 0; n--) {
            const sung = cry(any(cries), cries, at, { stretch: uniform(0.95, 1.3) });
            first ??= sung;
            at += uniform(1, 2);
          }
        }
        tell(first, at);
        bird.wait = at + logUniform([14, 70]);
      }
    }
    if (toads > AUDIBLE) {
      for (const toad of kind.toads) {
        if (!due("toads", toad, [30, 120], [8, 50])) continue;
        const note = any(this.measured.toad);
        const trill = voice("toads", toad, mixNote(note, kinship(note, this.measured.toad)), { wait: 0.002, loud: uniform(0.7, 1.1), air: [0.005, 900, 0], stretch: uniform(0.9, 1.15), rough: [0.04, 90], water: true, wet: 0.5 });
        tell(trill, trill.note.length);
        toad.wait = toad.every * uniform(0.85, 1.2);
      }
    }
    if (bellied > AUDIBLE) {
      const calls = this.measured.bellied;
      for (const toad of kind.bellied) {
        if (!due("bellied", toad, [40, 180], [5, 30])) continue;
        const drawn = any(calls), mixed = mixNote(drawn, kinship(drawn, calls));
        // the recorded calls are smooth and nearly pure: 25 points, so that Call adds no jitter, and no third overtone
        const made = { ...mixed, pitch: resample(mixed.pitch, 25), level: resample(mixed.level, 25), overtones: [0, Math.min(-40, mixed.overtones[1] ?? -45)] };
        // each animal keeps its pitch, its length and its beat, none of them exactly
        const unk = voice("bellied", toad, made, {
          wait: 0.002, shift: (toad.pitch * uniform(0.99, 1.012)) / middlePitch(made), stretch: toad.long * uniform(0.9, 1.12),
          loud: toad.near * uniform(0.75, 1.05), bright: 0, air: [0, 900, 0], rough: [0.04, 60], wet: 0.08, // the long echo of the lake would make a cave of the short call
        });
        tell(unk, unk.note.length);
        toad.wait = toad.every * uniform(0.86, 1.16) * (Math.random() < 0.07 ? 2 : 1);
        // neighbours take turns: who is about to call while hearing this one waits, about half a beat at most, now and then not
        for (const other of kind.bellied) {
          if (other !== toad && other.wait < 0.25 * other.every && Math.random() > 0.1) other.wait = Math.max(unk.note.length + uniform(0.03, 0.15), other.every * uniform(0.25, 0.5));
        }
      }
    }
    if (cowbells > AUDIBLE) {
      for (const cow of kind.cows) {
        if (!due("cowbells", cow, [30, 120], [5, 40])) continue;
        // the clapper swings when the cow pulls at the grass, takes a step or shakes its head, and often bounces off.
        // That of a large bell seldom bounces or rubs.
        const { deep } = cow;
        let at = 0.002, first;
        const clank = (strength) => {
          // it swings to and fro and lands somewhere near either end: where it hits decides which pitches ring, and a
          // hard hit is a short one, which rings the high pitches more. Sometimes it only rubs along and damps the bell.
          const rub = !deep && Math.random() < 0.1, hit = rub ? 0.3 * strength : strength, angle = (Math.random() < 0.5 ? 0 : Math.PI) + 0.35 * gauss();
          const modes = cow.bell.map(({ pitch, loud, fade, waves, node }) => [pitch, loud * (0.15 + 0.85 * Math.abs(Math.cos(waves * (angle - node)))) * hit ** (0.25 * Math.log2(pitch / cow.pitch)), rub ? 0.35 * fade : fade]);
          return call("cowbells", cow, { wait: at, pitch: cow.pitch, strikes: [{ at: 0, loud: hit }], modes, loose: deep ? 0.001 : 0.004, attack: rub ? 0.006 : deep ? 0.002 : 0.0008, click: rub ? 0 : deep ? 0.08 : 0.2, loud: 1.1, wet: 0.6 }, Knocks);
        };
        for (let n = 1 + Math.floor((deep ? 4 : 6) * Math.random() ** 1.5); n > 0; n--) {
          const strength = Math.exp(0.6 * clamp(gauss(), -2, 1)), struck = clank(strength);
          first ??= struck;
          if (Math.random() < (deep ? 0.1 : 0.25)) {
            at += uniform(0.06, 0.11);
            clank(strength * uniform(0.25, 0.6));
          }
          at += logUniform(deep ? [0.45, 1.1] : [0.18, 0.6]);
        }
        tell(first, at);
        cow.wait = at + logUniform(deep ? [1.5, 9] : [0.8, 7]);
      }
    }
    if (bees > AUDIBLE && due("bees", kind.bee)) {
      // one bumblebee makes its way over a few flowers
      const bee = call("bees", kind.bee, { bee: kind.bee, pitch: kind.bee.pitch, loud: 0.67, wet: 0.1 }, Bee);
      tell(bee, bee.note.seconds);
      kind.bee.wait = bee.note.seconds + logUniform([8, 60]);
    }
    if (whales > AUDIBLE) {
      // recordings don't tell how loud one kind is next to another; these even them out, and keep the deep grunts from booming
      const louder = { grunt: 1.2, moan: 1.5, whoop: 1.6, glide: 1.4, cry: 1.6, wail: 1.4 };
      for (const whale of kind.whales) {
        whale.left -= dt;
        whale.dive -= dt;
        // `busy` while a call lasts, however lively; only the silence after it gets shorter or longer
        if ((whale.busy -= dt) > 0 || !due("whales", whale)) continue;
        if (!whale.phrase.length) whale.phrase = this.whalePhrase(kind, whale);
        const { kind: sort, call: measured, stretch, tune, gap } = whale.phrase.shift();
        const made = mixNote(measured, kinship(measured, this.measured.whale[sort]));
        const sung = voice("whales", { ...whale, pitch: 0.92 }, made, { wait: 0.002, loud: louder[sort], stretch, shift: 0.92 * 2 ** (tune / 12), bright: -0.5, growl: [0.3, 33], rough: [0.3, 60], air: [0.06, 900, 0], water: true, wet: whale.wet });
        whale.busy = made.seconds * stretch;
        tell(sung, whale.busy);
        whale.wait = gap * uniform(0.85, 1.15);
        if (whale.phrase.length) continue;
        whale.wait += uniform(2, 4);
        if (whale.dive > 0) continue;
        // up to breathe: every 8 to 15 minutes, set by hand
        whale.wait += uniform(20, 45);
        whale.dive = uniform(480, 900);
      }
    }
    this.mixVoices(kind);
    const [left, right] = this.tail;
    kind.woods.play(kind.send, left, right, this.before, this.worn);
    kind.lake.play(kind.over, left, right, this.before, this.worn);
  }

  /** Add the sounds of `kind.voices` to the two ears, and what their surroundings get of them to `kind.send` and `kind.over`. */
  mixVoices(kind) {
    const [left, right] = this.tail, { block } = kind;
    kind.send.fill(0);
    kind.over?.fill(0);
    const { worn, before } = this, turning = worn || before;
    kind.voices = kind.voices.filter((v) => {
      if (v.note.wait > this.dt) { v.note.wait -= this.dt; return true; }
      if (v.event) { this.calls.push(v.event); v.event = undefined; }
      block.fill(0);
      const alive = v.note.play(block, this.rate);
      if (this.watched) this.track(v.layer, block, this.volume[v.layer] * (v.moving ? v.gain : 1));
      if (v.moving) return this.fly(v, block, alive);
      const gain = Math.SQRT2 * this.volume[v.layer], sides = (pan) => {
        const angle = ((clamp(pan * this.params.width, -1, 1) + 1) * Math.PI) / 4;
        return [gain * Math.cos(angle), gain * Math.sin(angle)];
      };
      const [l, r] = sides(v.pan), last = v.turn, wet = this.volume[v.layer] * v.wet, { send } = v;
      let dl = 0, dr = 0;
      if (this.shifting) { // the listener is on the way to another place
        const from = way(this.at(v.place)), [toL, toR] = sides(from.pan);
        dl = (toL - l) / HOP;
        dr = (toR - r) / HOP;
        v.pan = from.pan;
        v.turn = from.turn;
      }
      if (!turning || v.plain) {
        for (let i = 0; i < HOP; i++) {
          const x = block[i];
          left[i] += x * (l + dl * i);
          right[i] += x * (r + dr * i);
          send[i] += x * wet;
        }
        return alive;
      }
      const volume = this.volume[v.layer], slope = (worn - before) / HOP;
      if (before === 1 && worn === 1) for (let i = 0; i < HOP; i++) send[i] += block[i] * wet; // all of it goes through the ears
      else for (let i = 0; i < HOP; i++) {
        const x = block[i], share = before + slope * i;
        left[i] += x * (l + dl * i) * (1 - share);
        right[i] += x * (r + dr * i) * (1 - share);
        send[i] += x * wet;
      }
      if (volume > AUDIBLE) this.toBuses(block, last, v.turn, volume * before, volume * worn);
      return alive;
    });
  }

  /**
   * A voice on its way, at `v.note.place`: what it sends now arrives after as long as the way takes, so its pitch shifts as it passes.
   * Writes into `block`; tells whether there is more to come.
   */
  fly(v, block, alive) {
    const { rate, worn, before, mono } = this, [left, right] = this.tail, size = 8192, mask = size - 1;
    Object.assign(v.place, v.note.place);
    const from = way(this.at(v.place)), late = from.delay * rate;
    const pan = ((clamp(from.pan * this.params.width, -1, 1) + 1) * Math.PI) / 4, volume = this.volume[v.layer];
    const goal = { gain: from.gain, late, turn: from.turn, l: Math.SQRT2 * volume * Math.cos(pan), r: Math.SQRT2 * volume * Math.sin(pan) };
    v.gain = from.gain;
    v.line ??= new Float32Array(size);
    v.now ??= goal;
    v.at ??= 0;
    const { line, now, at } = v;
    for (let i = 0; i < HOP; i++) line[(at + i) & mask] = block[i] * (now.gain + ((goal.gain - now.gain) * i) / HOP);
    const wet = volume * v.wet, { send } = v;
    for (let i = 0; i < HOP; i++) {
      const t = i / HOP, share = before + (worn - before) * t, back = at + i - (now.late + (goal.late - now.late) * t) + 2 * size;
      const whole = Math.floor(back), low = line[whole & mask], x = (mono[i] = low + (line[(whole + 1) & mask] - low) * (back - whole));
      left[i] += x * (now.l + (goal.l - now.l) * t) * (1 - share);
      right[i] += x * (now.r + (goal.r - now.r) * t) * (1 - share);
      send[i] += x * wet;
    }
    if ((worn || before) && volume > AUDIBLE) this.toBuses(mono, now.turn, goal.turn, volume * before, volume * worn);
    v.at = (at + HOP) & mask;
    v.now = goal;
    if (alive) return true;
    return (v.drain ??= Math.ceil(late / HOP) + 2) > 0 && --v.drain > 0; // until the last of it has arrived
  }

  /** The bus of one direction, which collects this block's sound from there. */
  bus(turn) {
    const bus = (this.buses[turn] ??= new Float32Array(HOP));
    if (!this.sounding.includes(turn)) {
      bus.fill(0);
      this.sounding.push(turn);
    }
    return bus;
  }

  /**
   * Add `block` to the bus of the direction `turn`, its loudness going from `from` to `to`. If the direction was `last`
   * before, it fades over from that bus on the way.
   */
  toBuses(block, last, turn, from, to) {
    const loudest = Math.max(from, to);
    let quiet = 0;
    while (quiet < HOP && loudest * Math.abs(block[quiet]) < 2e-4) quiet++;
    if (quiet === HOP) return; // a bus costs as much for silence as for sound
    const data = this.bus(turn), slope = (to - from) / HOP;
    if (last === turn) {
      for (let i = 0; i < HOP; i++) data[i] += block[i] * (from + slope * i);
      return;
    }
    const old = this.bus(last);
    for (let i = 0; i < HOP; i++) {
      const x = block[i] * (from + slope * i), share = i / HOP;
      data[i] += x * share;
      old[i] += x * (1 - share);
    }
  }

  /**
   * Bring the sound of every bus to the two ears: each is filtered for its direction on spectra, two buses to a transform,
   * and all are added up, so that one transform brings both ears back. What rings on past the block goes into `tail`.
   */
  arrive() {
    const { sounding, buses, busRe: re, busIm: im, mixed: [leftRe, leftIm, rightRe, rightIm], tail: [left, right] } = this;
    if (!sounding.length) return;
    for (const sum of this.mixed) sum.fill(0);
    for (let n = 0; n < sounding.length; n += 2) {
      const one = sounding[n], two = sounding[n + 1];
      re.fill(0); im.fill(0);
      re.set(buses[one]);
      if (two !== undefined) im.set(buses[two]);
      transform(im, re);
      // both spectra come out of one loop; without a second bus its part is zero, whatever filter it goes through
      const [lr, li, rr, ri] = this.ears.spectrum(one), [mr, mi, sr, si] = this.ears.spectrum(two ?? one);
      for (let k = 0; k <= HOP; k++) {
        const j = (BLOCK - k) & (BLOCK - 1), x = re[k], y = im[k], u = re[j], w = im[j];
        const a = 0.5 * (x + u), b = 0.5 * (y - w), c = 0.5 * (y + w), d = 0.5 * (u - x);
        leftRe[k] += a * lr[k] - b * li[k] + c * mr[k] - d * mi[k];
        leftIm[k] += a * li[k] + b * lr[k] + c * mi[k] + d * mr[k];
        rightRe[k] += a * rr[k] - b * ri[k] + c * sr[k] - d * si[k];
        rightIm[k] += a * ri[k] + b * rr[k] + c * si[k] + d * sr[k];
      }
    }
    sounding.length = 0;
    for (let k = 0; k <= HOP; k++) { // left as the real part of the result, right as the imaginary one
      const j = (BLOCK - k) & (BLOCK - 1);
      re[k] = leftRe[k] - rightIm[k]; im[k] = leftIm[k] + rightRe[k];
      re[j] = leftRe[k] + rightIm[k]; im[j] = rightRe[k] - leftIm[k];
    }
    transform(re, im);
    for (let i = 0; i < BLOCK; i++) {
      left[i] += re[i] / BLOCK;
      right[i] += im[i] / BLOCK;
    }
  }

  /** The gain that makes `layer` about as loud as the others at the same level, times what `params.background` adds. */
  balance(layer) { return 10 ** (((BALANCE[layer] ?? 0) + ((this.headphones && WORN[layer]) || 0)) / 20) * (STEADY.includes(layer) ? this.backdrop : 1); }

  /** Is `layer` turned up enough to be heard? A softer background doesn't count, so that the wind goes on blowing for the picture. */
  audible(layer) { return this.volume[layer] > AUDIBLE * (STEADY.includes(layer) ? this.backdrop : 1); }

  level(raw) {
    const { strength, swing } = this.params;
    // soft floor: quiet stretches keep moving instead of sticking at the minimum
    return Math.min(1, 0.08 * Math.log1p(Math.exp((strength + (raw - 0.5) * swing) / 0.08)));
  }

  /**
   * Add one source; `low` and `high` are its intensities below and above about 1.5 kHz, `cut` removes what lies below it. A `wide`
   * one comes from all over its side, and `air` is what the way leaves at each knot. `from` is as for `noise`.
   */
  add(kind, low, high, extraDb, tilt, from, flutter, cut = 0, wide = false, air) {
    const { brightness, width } = this.params;
    for (let b = 0; b < BANDS; b++) {
      const f = this.centres[b], up = 1 / (1 + (1500 / f) ** 2);
      const at = clamp(low + (high - low) * up, 0, 1) * (LEVELS - 1.001), i = Math.floor(at), frac = at - i;
      const v = kind.colour[i][b] * (1 - frac) + kind.colour[i + 1][b] * frac;
      this.db[b] = v + kind.tone[b] + flutter[b] + tilt * up + 3 * brightness * Math.log2(f / 700) + extraDb + kind.offset - 10 * Math.log10(1 + (cut / f) ** 4);
    }
    const angle = ((clamp(from.pan * width, -1, 1) + 1) * Math.PI) / 4;
    const left = Math.SQRT2 * Math.cos(angle), right = Math.SQRT2 * Math.sin(angle);
    const { knots, knotPower, knotShared, knotRoll } = this;
    for (let n = 0; n < knots.length; n++) {
      const b = this.binBand[knots[n]], t = this.binFrac[knots[n]];
      knotPower[n] = knotRoll[n] * Math.exp((this.db[b] * (1 - t) + this.db[b + 1] * t) * 0.2302585);
      knotShared[n] = left * right * (1 - (1 - kind.coherence[b]) * Math.min(1, width));
    }
    if (air) for (let n = 0; n < knots.length; n++) knotPower[n] *= air[n];
    if (this.headphones) this.noise(from, wide);
    else this.lay(left * left, right * right);
  }

  /**
   * Add the noise in `knotPower` as the headphones hear it `from` the direction `turn`, of which the share `around` comes
   * from all around instead, or from the direction `above`.
   */
  noise({ turn, around = 0, above }, wide) {
    if (around < 1) this.hear(this.head(turn, wide), 1 - around);
    if (around > 0) this.hear(above === undefined ? this.everywhere : this.head(above, true), around);
  }

  /** Weights of noise at each knot: `at(bin)` gives the power in the left and right ear and the real and imaginary part of what they share. */
  weights(at) {
    const head = { gl: new Float64Array(this.knots.length), gr: new Float64Array(this.knots.length), cr: new Float64Array(this.knots.length), ci: new Float64Array(this.knots.length) };
    this.knots.forEach((k, n) => { [head.gl[n], head.gr[n], head.cr[n], head.ci[n]] = at(k); });
    return head;
  }

  /** The weights for noise from the direction `turn`, from one point or (`wide`) from all over that side. */
  head(turn, wide) {
    return (this.heads[wide ? turn + AROUND * RINGS : turn] ??= this.weights((k) => {
      // the knots are bins of `N` points, which lie `N / DESIGN` to one of the filter's design
      const [left, right] = this.ears.design(turn).ears, at = (k * DESIGN) / N, i = Math.floor(at), t = at - i, j = Math.min(DESIGN / 2, i + 1);
      const between = (values) => values[i] + (values[j] - values[i]) * t;
      const l = Math.exp(2 * between(left.level)), r = Math.exp(2 * between(right.level)), both = Math.sqrt(l * r);
      if (wide) return [l, r, both * diffuse(this.binFreq[k]), 0];
      // how much later the left ear is, and by that its phase behind
      const behind = between(left.phase) - between(right.phase) - ((2 * Math.PI * k) / N) * (left.delay - right.delay);
      return [l, r, both * Math.cos(behind), both * Math.sin(behind)];
    }));
  }

  /** What air leaves of the power at each knot after `metres`. */
  air(metres) {
    return (this.airs[metres] ??= Float64Array.from(this.knots, (k) => 10 ** ((-absorption(this.binFreq[k]) * metres) / 10)));
  }

  /** Like `lay`, but for headphones. */
  hear({ gl, gr, cr, ci }, share = 1) {
    const { knotPower, ll, rr, lr, li, tap } = this;
    if (tap) {
      for (let p = 0; p < POINTS; p++) {
        const { knot, share: part, bins } = this.points[p];
        tap[p] += share * 0.5 * (gl[knot] + gr[knot]) * bins * (knotPower[knot - 1] * (1 - part) + knotPower[knot] * part);
      }
    }
    for (let n = 0; n < knotPower.length; n++) {
      const p = share * knotPower[n];
      ll[n] += p * gl[n];
      rr[n] += p * gr[n];
      lr[n] += p * cr[n];
      li[n] += p * ci[n];
    }
    this.skewed = true;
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
      transform(this.re, this.im);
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

  /** Add noise whose power at the pitch x (logarithm of Hz), which is knot n, is `power(x, n)`; `echo` also sends it to the rock walls, the rest is as in `add`. */
  paint(power, gain, from, wide = false, echo = false, air) {
    const { width, brightness } = this.params, { knotTint, knotPower, knotPitch } = this;
    if (brightness !== this.tintedFor) {
      this.tintedFor = brightness;
      for (let n = 0; n < knotTint.length; n++) knotTint[n] = this.knotRoll[n] * Math.exp(brightness * (knotPitch[n] - Math.log(700)));
    }
    const angle = ((clamp(from.pan * width, -1, 1) + 1) * Math.PI) / 4;
    const left = 2 * Math.cos(angle) ** 2, right = 2 * Math.sin(angle) ** 2;
    for (let n = 0; n < knotPower.length; n++) knotPower[n] = gain * knotTint[n] * power(knotPitch[n], n);
    if (air) for (let n = 0; n < knotPower.length; n++) knotPower[n] *= air[n];
    if (echo) for (let n = 0; n < knotPower.length; n++) this.echo[n] += knotPower[n] * 0.0567; // steady level equals the direct sound at the decay in `mountainWind`
    if (this.headphones) return this.noise(from, wide);
    this.knotShared.fill(Math.sqrt(left * right) * (1 - 0.75 * width));
    this.lay(left, right);
  }

  /**
   * Wind speed at one place in m/s: the mean, which swells and ebbs and reaches each place a little later, plus gusts. What
   * sounds over `span` m averages the eddies crossing it.
   */
  speed(kind, s, direction, dt, [height, intensity], span = 0) {
    const at = (kind.at - Math.round((4 + 2.5 * direction * s.pan) / this.dt) + kind.past.length) % kind.past.length;
    const mean = meanWind(this.level(kind.past[at])), gust = 0.7 * kind.gustPast[at] + 0.7 * s.gusts.next(height / mean, dt);
    const now = Math.max(1, mean * (1 + intensity * gust));
    s.v += (now - s.v) * Math.min(1, (dt * mean) / Math.max(span, dt * mean));
    return s.v;
  }

  /**
   * Turbulence at the ears, loosely after van den Berg (2006): its power at one pitch f grows with v ** 4.7 and falls with
   * f ** -1.7 from about v / (3 D) on, D = 2 cm for the folds of an ear. His law holds those exponents below that pitch and
   * falls faster above it; it was measured on screened microphones, and recordings and score fit better this way.
   * With `grass` the wind is also heard in the field around: every blade sheds vortices at 0.2 v / d (diameters d from 1 to
   * 5 mm), and their power grows with v ** 6.
   */
  openWind(kind, gain, grass, direction, dt) {
    const { knotEar, knotF4 } = this;
    for (const s of kind.open) {
      const v = this.speed(kind, s, direction, dt, GRASS), knee = (v / 0.06) ** -1.7, ears = gain * (v / 7) ** 3;
      this.paint((x, n) => ears / (1 + knee * knotEar[n]), 1, this.seen(s), true);
    }
    if (!grass) return;
    const s = kind.field, v = this.speed(kind, s, direction, dt, GRASS, 15), low = (40 * v) ** 4, high = (200 * v) ** 4; // Hz
    const from = this.seen(s);
    this.paint((x, n) => band(knotF4[n], low, high), 0.35 * grass * (v / 7) ** 5 * (from.gain / s.gain) ** 2, from, true);
  }

  /**
   * Wind over rock: a soft rush from its edges, and hollow tones from gaps. Their pitch is that of cavity tones after Rossiter,
   * 0.57 (mode - 1/4) v / width: it slides with the speed and jumps to the next mode in stronger wind, back only when the wind
   * has fallen well below.
   */
  mountainWind(kind, gain, direction, dt) {
    const keep = 1 - 0.0567; // power falls 60 dB in about 2.8 s
    for (let n = 0; n < this.echo.length; n++) this.echo[n] *= keep;
    const { knotRock, knotF4 } = this;
    for (const s of kind.gaps) {
      const v = this.speed(kind, s, direction, dt, CREST, 3);
      s.mode = v > (s.mode === 1 ? s.jump : 0.8 * s.jump) ? 2 : 1;
      const hz = (0.57 * (s.mode - 0.25) * v) / s.width, pitch = Math.log(hz), high = (140 * v) ** 4;
      const blows = clamp(0.6 + 0.5 * s.turn.next(), 0.05, 1.5);
      const tone = (2.5 * blows * blows * 300) / hz / (1 + (hz / 850) ** 12); // never a whistle
      const from = this.seen(s);
      this.paint((x, n) => {
        const a = (x - pitch) / s.narrow, rush = (knotRock[n] * high) / (knotF4[n] + high);
        return a > -3 && a < 3 ? rush + tone * Math.exp(-a * a) : rush;
      }, gain * (v / 7) ** 5 * s.near * (from.gain / s.gain) ** 2, from, false, true);
    }
    for (let n = 0; n < this.echo.length; n++) this.knotPower[n] = this.echo[n] * this.knotWall[n];
    if (this.headphones) return this.hear(this.everywhere);
    this.knotShared.fill(1 - this.params.width);
    this.lay(1, 1);
  }

  /**
   * Wood that rubs on wood in the wind. Two trees, or a trunk and the bough against it, sway at their own pace: damped
   * swings (damping 0.047 to 0.088 of critical for crowns that knock together, Gardiner 1989; 0.14 to 0.5 Hz for spruce and
   * pine of 14 to 34 m, Milne 1991, Jonsson et al. 2007) pushed by the drag of the wind, which grows with its square.
   * Friction holds the two until their swaying apart has loaded the contact enough; then it slides in small jumps, one for
   * each bit of way, so they come faster the faster the wood moves, and not at all where the sway turns around.
   */
  creaks(kind, direction, dt) {
    kind.hush -= this.dt;
    for (const tree of kind.creaks) {
      const force = (this.speed(kind, tree, direction, dt, BOUGHS, 10) / 8) ** 2;
      for (const s of tree.sway) {
        s.w += (s.turn * s.turn * (force - s.x) - 2 * s.damping * s.turn * s.w) * this.dt;
        s.x += s.w * this.dt;
      }
      const [a, b] = tree.sway, apart = a.x - b.x;
      if ((tree.wait -= this.dt) > 0) tree.held = apart;
      else if (kind.hush <= 0 && this.params.strength > 0.1 && tree.v > FRESH && Math.abs(apart - tree.held) > BREAKAWAY) {
        this.stroke(kind, tree, Math.abs(a.w - b.w));
        // a gust brings one to three creaks, then the wood is quiet for a good while; set by hand, as the recordings were
        // chosen for their creaks and don't tell how long one waits for them
        if (--kind.bout > 0) kind.hush = uniform(0.6, 2);
        else {
          kind.bout = 1 + ((Math.random() * 3) | 0);
          kind.hush = uniform(6, 18);
        }
      }
    }
    // one creak soon after the sound is turned on, unless the air is calm
    if ((kind.greet -= this.dt) <= 0) {
      kind.greet = Infinity;
      if (this.params.strength > 0.1) this.stroke(kind, any(kind.creaks), 0.5);
    }
  }

  /**
   * One creak: the contact of `tree` slides for a while, and `speed` is how fast the two move apart. How long it takes, how
   * fast the jumps come and how loud they are follows traced creaks, from single clicks through a rattle into a groan and
   * back.
   */
  stroke(kind, tree, speed) {
    const effort = clamp(speed / 0.5, 0.5, 1.6), from = this.seen(tree);
    const note = new Creak(this.creakCourses, tree.modes, effort * logUniform([0.6, 1.4]) * from.gain * (500 / 1500) ** (this.params.brightness / 2));
    tree.wait = note.seconds + 0.15; // and it sticks again
    const { x, y, z } = this.at(tree);
    kind.voices.push({ layer: "creak", pan: from.pan, turn: from.turn, wet: 0.3 * from.echo, send: kind.send, place: tree, moving: false, note, event: { layer: "creak", x, y, z, seconds: note.seconds, loud: this.params.creak * from.gain } });
  }

  /**
   * Many trees. Needles, twigs and branches shed vortices at 0.2 v / d; with diameters from 1 mm to 2 cm no single tone stands
   * out, and their power grows with v ** 6, as that of dipoles does. Whole trees were measured nearer to v ** 4 (Fégeant;
   * Bolin 2009), but listeners prefer the gusts this way.
   */
  forestWind(kind, gain, direction, dt) {
    const { knotF4, knotRock } = this;
    for (const s of kind.trees) {
      const v = this.speed(kind, s, direction, dt, CROWNS, 15 * s.size), pitch = (0.2 * v) / s.size; // Hz for a diameter of 1 m
      const low = (pitch / 0.0024) ** 4, high = (pitch / 0.0013) ** 4, thick = (pitch / 0.02) ** 4, thin = (pitch / 0.0025) ** 4;
      // needles, and twigs whose power falls with 1 / f
      const from = this.seen(s);
      this.paint((x, n) => 0.2 * band(knotF4[n], low, high) + band(knotF4[n], thick, thin) * knotRock[n],
        gain * (v / 7) ** 5 * s.near * (from.gain / s.gain) ** 2, from);
    }
  }

  /** Noise added from now on belongs to `layer`. */
  tapInto(layer) { this.tap = this.watched ? this.profile[layer] : undefined; }

  /** Flashes at random times; the thunder of each arrives as late as its distance demands. */
  storm(kind) {
    const { strikes, distance, power, bangs, lightning } = this.params;
    const cell = kind.cell.next();
    kind.place = spot(clamp(0.35 * cell, -0.9, 0.9), 1000 * distance, 2500);
    kind.wait -= (this.dt * strikes) / 60; // counted in flashes, so a new rate applies at once
    // whoever turns the thunder on hears some right away: it belongs to a flash from before
    const audible = this.volume.thunder > AUDIBLE, before = audible && !kind.heard;
    kind.heard = audible;
    if ((before || kind.wait <= 0) && (audible || lightning > 0)) {
      kind.wait = before ? uniform(0.1, 0.4) : clamp(-Math.log(1 - Math.random()), 0.1, 1.8);
      const strike = kind.ready ?? new Strike({
        model: kind.model, filters: kind.filters, rate: this.rate / 2, brightness: this.params.brightness, distance: clamp(distance * 2 ** uniform(-0.6, 0.6), 0.25, 25), power, bangs,
        pan: clamp(0.35 * cell + uniform(-0.45, 0.45), -0.9, 0.9), ears: this.headphones,
      });
      if (!before && kind.strikes.some((s) => s.left > strike.wait)) { // two claps at once sound like surf: keep it for later
        Object.assign(kind, { ready: strike, wait: 0.04 });
        return this.roll(kind, audible);
      }
      kind.ready = undefined;
      kind.strikes.push(strike);
      if (before) strike.wait = uniform(3, 3.5); // time enough to compute it
      else this.flashes.push({ ...strike.flash, light: lightning, heard: audible });
    }
    this.roll(kind, audible);
  }

  /** Add the thunder of all strikes on their way. */
  roll(kind, audible) {
    const { width, brightness, walls } = this.params, [left, right] = this.tail, size = HOP / 2, [nearLeft, nearRight] = kind.near;
    let rolling = false;
    if (walls > 0) {
      kind.street ??= { echo: facades(this.rate), send: new Float32Array(HOP) };
      kind.street.send.fill(0);
    }
    const street = walls > 0 ? kind.street.send : undefined;
    this.tapInto("thunder");
    kind.strikes = kind.strikes.filter((strike) => {
      strike.pause = !strike.pause && strike.wait > 0.6; // while there's time, only work in every other block
      if (!strike.pause) strike.work.next();
      if (strike.wait > 0) { strike.wait -= this.dt; return true; }
      const { sound: [l, r], at } = strike;
      strike.at += size;
      if (strike.at + 2 >= l.length) return false;
      if (!audible) return true;
      while (strike.made < Math.min(l.length, at + size + 3)) strike.work.next();
      // Full scale is the end: only the tips of a strong boom get rounded off, by 3 dB at most. More makes it louder, but it
      // sounds like an overdriven microphone.
      const gain = Math.min(1.7 * this.volume.thunder * strike.loud * 2 ** (0.3 * brightness), (1.2 * CEILING) / strike.peak), apart = this.headphones ? 1 : width, same = (gain * (1 + apart)) / 2, other = (gain * (1 - apart)) / 2;
      if (!rolling) { nearLeft.fill(0); nearRight.fill(0); }
      rolling = true;
      for (let k = at ? 0 : 1; k < size + 3; k++) { // one sample before and two after are for the curve below
        const x = l[at + k - 1], y = r[at + k - 1];
        nearLeft[k] += same * x + other * y;
        nearRight[k] += same * y + other * x;
      }
      if (street) {
        // all the house fronts hear the same, at half the sample rate like the strike itself
        // for headphones, `Woods` mixes the low pitches of the two ears, which halves their energy: thunder is mostly those
        const thrown = 0.5 * gain * walls * echoGain(strike.distance) * (1 + 0.41 * this.worn);
        for (let k = 0; k < size; k++) {
          const x = thrown * (l[at + k] + r[at + k]);
          street[2 * k] += x;
          street[2 * k + 1] += x;
        }
      }
      if (this.tap) {
        const step = strike.step(at);
        for (let b = 0; b < THUNDER.count; b++) {
          const power = 0.5 * gain * gain * strike.amps[b][step] ** 2, shape = (kind.shapes[b] ??= this.shape(kind.filters[b].response, strike.rate / SLOWER[b]));
          for (let p = 0; p < POINTS; p++) this.tap[p] += power * shape[p];
        }
      }
      return true;
    });
    if (rolling) for (const [x, out] of [[nearLeft, left], [nearRight, right]]) {
      for (let k = 0; k < size + 3; k++) x[k] = rounded(x[k]);
      for (let k = 0; k < size; k++) { // smooth curve through the samples
        const a = x[k], b = x[k + 1], c = x[k + 2], d = x[k + 3], one = 0.5 * (c - a), two = a - 2.5 * b + 2 * c - 0.5 * d, three = 0.5 * (3 * (b - c) + d - a);
        out[2 * k] += b;
        out[2 * k + 1] += b + 0.5 * (one + 0.5 * (two + 0.5 * three));
      }
    }
    // also without new thunder, until the last echo is over
    if (street) kind.street.echo.play(street, left, right, this.before, this.worn);
  }

  wind(kind, dt) {
    const { original, open, mountain, forest, creak } = this.volume, { backdrop } = this, quiet = AUDIBLE * backdrop; // see `audible`
    kind.at = (kind.at + 1) % kind.past.length;
    kind.past[kind.at] = kind.tide.next(dt);
    kind.gustPast[kind.at] = kind.gust.next(10 / meanWind(this.level(kind.past[kind.at])), dt);
    const direction = clamp(kind.direction.next(), -1.5, 1.5);
    this.tapInto("mountain");
    if (mountain > quiet) this.mountainWind(kind, 0.00046 * mountain ** 2, direction, dt);
    this.tapInto("forest");
    if (forest > quiet) this.forestWind(kind, 0.00038 * forest ** 2, direction, dt);
    // mountains and forest carry a little open wind of their own
    const air = 0.002 * open ** 2 + 0.0001 * (mountain ** 2 + forest ** 2);
    this.tapInto(open > quiet ? "open" : mountain > forest ? "mountain" : "forest");
    if (air > 0.0001 * quiet ** 2) this.openWind(kind, air, 0.002 * open ** 2, direction, dt);
    if (original > quiet) this.originalWind(kind, original, direction, dt);
    if (creak <= AUDIBLE) kind.greet = undefined;
    else {
      kind.greet ??= uniform(2, 5);
      this.tapInto("creak");
      this.creaks(kind, direction, dt);
      this.mixVoices(kind);
      kind.woods.play(kind.send, this.tail[0], this.tail[1], this.before, this.worn);
    }
    if (creak <= AUDIBLE) kind.voices.length = 0;
    // The wind speed at the lake for the picture, in m/s, from the average over the places that are heard. The lake lies in the
    // shelter of the trees: up to 4 m/s nothing reaches the water, a storm reaches it whole. Wind too quiet to hear leaves it alone.
    let speed = 0, heard = 0;
    for (const [places, volume] of [[kind.trees, forest / backdrop], [kind.creaks, creak], [kind.gaps, mountain / backdrop], [kind.open, open / backdrop], [kind.sources, original / backdrop]]) {
      if (volume <= AUDIBLE) continue;
      for (const s of places) {
        const share = volume ** 2 / places.length;
        speed += share * s.v;
        heard += share;
      }
    }
    this.weather.wind = heard ? 1.6 * Math.max(0, speed / heard - 4) * Math.min(1, 10 * Math.sqrt(heard)) : 0;
  }

  /** The spectrum of a recording, with its measured flutter. */
  originalWind(kind, original, direction, dt) {
    this.tapInto("original");
    const gainDb = 20 * Math.log10(original);
    for (const s of kind.sources) {
      const delay = Math.round((4 + 2.5 * direction * s.pan) / this.dt);
      const shared = kind.past[(kind.at - delay + kind.past.length) % kind.past.length];
      const i = this.level(0.6 * shared + 0.4 * s.local.next(dt) + 0.05 * s.wander.next());
      s.v = meanWind(i); // only for the picture
      const low = i + 0.1 * s.roar.next(), high = i + 0.12 * s.rustle.next();
      const { turn, pan } = this.seen(s), from = { turn, pan: pan + 0.15 * s.sway.next() };
      this.add(kind, low, high, gainDb + s.gain + 8 * (i - 0.75), s.tilt, from, s.flutter.next(this.basis), 0, true);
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
    // with the sea all around, the noise of the far surf comes from everywhere and the waves break on every side
    const around = this.stance[2];
    const out = { ...toward(0.3 * far.sway.next()), around };
    const roar = gainDb + 20 * Math.log10(this.backdrop); // unlike the waves close by, the surf further off never pauses
    this.add(kind, bed, bed, roar + far.gain, far.tilt, out, far.flutter.next(this.basis), 0, true, this.air(SEA));
    this.alongShore(kind, tide, roar);
    const group = kind.groups.next();
    kind.beat = kind.period.next();
    kind.wait -= dt / this.params.spacing; // counted in waves, so a new spacing applies at once
    if (kind.wait <= 0) {
      const size = clamp(0.9 + 0.12 * group, 0.65, 1.1);
      const start = uniform(-0.8, 0.8);
      // A steady beat with small deviations. On real beaches waves come far less regularly and vary more in height, but then
      // they run into each other and the calm between them is lost, which listeners like less.
      kind.wait = clamp(1 + 0.08 * kind.beat + 0.07 * gauss(), 0.75, 1.3);
      const height = (0.5 + 0.5 * tide) * uniform(0.7, 1) * size;
      // The crest closes over its tube of air piece by piece: when (s after it tips over), the pitch at which each plume of air
      // rings (lower from a bigger wave) and how strongly.
      const thuds = [[0.15, 1], [uniform(0.35, 0.9), uniform(0.4, 0.9)], [uniform(1, 1.8), uniform(0.25, 0.7)]]
        .map(([at, force]) => ({ at, force, pitch: clamp(75 / height, 70, 170) * logUniform([0.75, 1.3]) }));
      kind.bearing = wrap(kind.bearing + uniform(2, 4.3)); // well apart from the one before
      kind.breakers.push({
        bearing: kind.bearing,
        soft: Math.random() * (swell + breakers) < swell,
        age: 0, up: uniform(1.4, 2), crash: logUniform([0.25, 0.7]), down: logUniform([0.45, 0.9]), foam: logUniform([0.9, 1.9]),
        height, thuds, pan: start, travel: uniform(-0.12, 0.12), run: uniform(2, 3.2) * Math.sqrt(height), // s for the broken water to cross the surf zone
        drain: logUniform([2.2, 3.5]), // s: the foam sinks into the sand and between the stones long after it stops bursting
        tilt: uniform(-3, 1), wash: uniform(-10, -5), flutter: new Flutter(kind.quick, this.dt),
      });
    }
    kind.breakers = kind.breakers.filter((w) => w.age < w.up + 4 * w.drain);
    for (const w of kind.breakers) {
      w.age += dt;
      const after = w.age - w.up, pan = clamp(w.pan + w.travel * w.age, -0.9, 0.9), flutter = w.flutter.next(this.basis);
      const far = BEACH / Math.sqrt(1 - pan * pan); // along the beach, so farther to the sides
      const spot = this.surrounding(far * pan, w.bearing + w.travel * w.age), from = way(spot);
      const loud = gainDb + 4 + 8 * (w.height - 0.75) + 20 * Math.log10(spread(Math.hypot(spot.x, spot.y)) / spread(1.1 * BEACH)), h = w.height;
      const froth = { pan: 0.7 * from.pan, el: 0, az: around ? Math.atan2(spot.x, spot.y) : undefined };
      if (after > 0 && !w.told) {
        w.told = true;
        const layer = w.soft ? "swell" : "breakers";
        this.calls.push({ layer, x: spot.x, y: spot.y, z: 0, seconds: w.crash + w.down + w.foam, loud: this.params[layer] * h });
      }
      // low build-up that tips over into the crash
      const hit = smoothstep(clamp(after / w.crash, 0, 1));
      this.tapInto(w.soft ? "swell" : "breakers");
      if (!w.soft) {
        this.breaker(kind, w, hit, after, loud, from, flutter, froth);
        continue;
      }
      const body = 0.4 * clamp(w.age / w.up, 0, 1) ** 2 * (1 - hit) + hit * Math.exp(-Math.max(0, after - w.crash) / w.down);
      this.add(kind, h, h, loud - 2 + 20 * Math.log10(body + 1e-3), w.tilt - 3 + 7 * hit, from, flutter);
      if (after <= 0) continue;
      // a gentle wave only spills: little trapped air, which booms softly
      this.depth(w, after, 0.5 * body, 0.25, 0.15, loud - 2, from, flutter);
      this.backwash(kind, w, hit, after, loud, w.tilt, from, flutter);
      this.bubble(kind, hit * Math.exp(-after / w.foam), after, 10 ** (loud / 20), froth, 0.7);
    }
  }

  /**
   * Where a wave is that breaks `x` metres along the beach: there, or with the sea all around at `bearing`, as far off.
   * On the way between the two it swings around the listener.
   */
  surrounding(x, bearing) {
    const ahead = Math.atan2(x, BEACH), far = Math.hypot(x, BEACH), at = ahead + this.stance[2] * wrap(bearing - ahead);
    return { x: far * Math.sin(at), y: far * Math.cos(at), z: 0 };
  }

  /**
   * The waves farther along the beach. Each breaks a few seconds long as it peels along its stretch, and leaves its foam
   * behind. All of them together keep the sea from falling silent between two waves in front; being farther off, they are
   * softer and duller.
   */
  alongShore(kind, tide, gainDb) {
    const { swell, breakers, spacing } = this.params, soft = swell / (swell + breakers);
    const layer = swell > breakers ? "swell" : "breakers";
    for (const stretch of kind.shore) {
      if (stretch.moves !== this.moves) { // only while the listener changes places
        stretch.moves = this.moves;
        stretch.spot = this.surrounding(stretch.x, stretch.bearing);
        // half of what comes from so far along is thrown about, so with the sea all around it half fills the gaps everywhere
        stretch.from = { ...way(stretch.spot), around: 0.5 * this.stance[2] };
      }
      const { from, spot } = stretch, flutter = stretch.flutter.next(this.basis);
      if ((stretch.wait -= this.dt / spacing) <= 0) {
        stretch.wait = uniform(0.35, 0.75);
        const height = (0.5 + 0.5 * tide) * uniform(0.6, 1);
        const wave = { age: 0, height, up: uniform(1, 2.2), down: uniform(1.6, 3) };
        stretch.surf.push(wave);
        this.calls.push({ layer, x: spot.x, y: spot.y, z: 0, seconds: wave.up + 2 * wave.down, loud: this.params[layer] * height * from.gain });
      }
      stretch.surf = stretch.surf.filter((w) => w.age < w.up + 4 * w.down);
      let power = 0;
      for (const w of stretch.surf) {
        w.age += this.dt;
        const front = w.age < w.up ? smoothstep(w.age / w.up) : Math.exp((w.up - w.age) / w.down);
        power += (w.height * front) ** 2;
      }
      if (power < 1e-5) continue;
      const loud = gainDb - 1 - 2 * soft + 10 * Math.log10(power) + 20 * Math.log10(from.gain / spread(1.1 * BEACH));
      this.add(kind, 0.6, 0.6, loud, -3 - 3 * soft, from, flutter, 0, true, this.air(10 * Math.round(Math.hypot(stretch.x, BEACH) / 10)));
    }
  }

  /** The water running back over sand and pebbles with the foam on it: low and soft, and it lasts. */
  backwash(kind, w, hit, after, loud, tilt, from, flutter) {
    const back = hit * Math.exp(-after / w.drain), h = 0.6 * w.height;
    this.add(kind, h, h, loud + w.wash + 20 * Math.log10(back + 1e-3), tilt + 1, { ...from, pan: 0.7 * from.pan }, flutter, Math.min(700, 250 + 120 * after));
  }

  /** Foam bursts all along the beach while the water runs back, and gurgles between the stones towards the end. */
  bubble(kind, wash, after, level, froth, foam) {
    const late = smoothstep(clamp(after / 1.5, 0, 1));
    this.scatter(kind.foam, 260 * wash, 0.036 * foam * level * wash, { ...froth, width: 0.6 }, 0.5);
    this.scatter(kind.gurgle, 30 * Math.sqrt(wash) * late, 0.027 * level * Math.sqrt(wash) * late, { ...froth, width: 0.5 }, 0.5);
  }

  /**
   * The depth of one wave, which comes and goes with it. The air that the crest traps booms as each plume of it closes
   * (Loewen and Melville 1994: the plumes ring together, mostly below 200 Hz in a wave tank; in the air, Dallas and Tollefsen
   * 2015 measured the largest rise on breaking at 50 to 100 Hz), with a weaker ring an octave up, which small speakers can play.
   * The broken water rumbles as long as its front (`front`, 0 to 1) runs up the beach. `force` is how much air is trapped,
   * `attack` how fast a plume closes (s).
   */
  depth(w, after, front, force, attack, loud, from, flutter) {
    const power = w.height * 10 ** (loud / 10);
    for (const thud of w.thuds) {
      const t = after - thud.at, ring = t > 0 ? force * thud.force * Math.min(1, t / attack) * Math.exp(-t / (0.2 + 0.25 * w.height)) : 0;
      if (ring < 0.02) continue;
      const mid = Math.log(thud.pitch);
      this.paint((x) => (Math.exp(-(((x - mid) / 0.35) ** 2)) + 0.5 * Math.exp(-(((x - mid - Math.LN2) / 0.35) ** 2))) / (0.05 * thud.pitch), 1.35 * ring * ring * power, { ...from, pan: 0.5 * from.pan });
    }
    if (front < 0.02) return;
    const pitch = w.thuds[0].pitch, mid = Math.log(pitch);
    this.paint((x) => Math.exp(-(((x - mid) / 0.8) ** 2)) / (0.078 * pitch), 0.5 * front * front * power * 10 ** (flutter[4] / 10), { ...from, pan: 0.6 * from.pan });
  }

  /** One wave in clear stages: dark build-up, deep booms as it plunges, crash, then water hissing back down the beach. */
  breaker(kind, w, hit, after, loud, from, flutter, froth) {
    const h = w.height, db = (x) => 20 * Math.log10(x + 1e-3);
    const rising = 0.35 * clamp(w.age / w.up, 0, 1) ** 3 * (1 - hit);
    this.add(kind, h, h, loud - 2 + db(rising), -14, from, flutter);
    if (after <= 0) return;
    const crash = hit * Math.exp(-Math.max(0, after - w.crash) / (0.8 * w.down));
    // the front of broken water roars on while it runs up the beach, and fades when it gets there
    const front = hit * (after < w.run ? 1 - (0.35 * after) / w.run : 0.65 * Math.exp((w.run - after) / 0.7));
    const back = hit * Math.exp(-after / w.foam);
    this.add(kind, h, h, loud - 1 + db(Math.max(crash, 0.45 * front)), w.tilt, from, flutter);
    this.backwash(kind, w, hit, after, loud, w.tilt, from, flutter);
    this.bubble(kind, back, after, 10 ** (loud / 20), froth, 1);
    // only a big wave curls over far enough to trap much air
    const plunge = 0.3 + 0.7 * smoothstep(clamp((h - 0.45) / 0.4, 0, 1));
    this.depth(w, after, front, plunge, 0.05, loud, from, flutter);
  }

  /**
   * One rain rate gives how many drops of each size fall, their speed, impact and loudness: light rain is few small soft drops,
   * heavy rain many and bigger ones. The layers differ in what the drops hit, which sizes they are and how far away.
   */
  rain(kind, dt) {
    // never stops completely
    const i = 0.05 + 0.95 * this.level(0.8 * kind.tide.next(dt) + 0.2 * kind.local.next(dt));
    // The rain rate in mm per hour, for the sound and the picture: about 2 for a few drops, 10 for steady rain and more than 50
    // for a cloudburst. It comes from the levels as set, not from how loud the balance makes them.
    const rain = (this.weather.rain = 65 * i * LAYERS.rain.reduce((sum, layer) => sum + (this.volume[layer] / this.balance(layer)) ** 2, 0) ** 0.75);
    const mm = Math.max(rain, 0.5), flux = DROPS.map((d) => falling(mm, d.from, d.to)), power = DROPS.map((d, c) => flux[c] * d.energy);
    const total = power.reduce((sum, p) => sum + p, 0);
    const bright = clamp((1 + this.params.brightness) / 2, 0, 1);
    // How loud the drops are with the rate, unchanged at a middling rain (i 0.3). Natural rain on a roof gets 17 dB louder
    // when the rate grows tenfold (Griffin and Ballagh 2012, after Ballagh 1991): i ** 0.85 for the sheets. Nothing is
    // measured here for ground, water and leaves; over the sizes of Marshall and Palmer the energy of motion gives 12 dB and
    // the force on a plate 15 to 18, and i ** 0.7 (14 dB) takes the middle.
    const loud = i ** 0.7 * 0.3 ** -0.1, onSheets = i ** 0.85 * 0.3 ** -0.25;
    /** Where the drops of `layer` land for headphones: ahead or `around`, and on what one sits under, overhead. */
    const where = (layer) => {
      const [far, z] = FALLS[layer], el = Math.atan2(z - HEAD, far);
      // a car and a window are things off to one side, not all around
      const around = layer === "car" || layer === "window" ? 0 : 1 - this.stance[0];
      return { el, around, high: ["leaves", "tent", "roof", "metal"].includes(layer) ? Math.PI / 3 : el };
    };
    /** Drops of one size from a bank for dull and one for bright settings. */
    const both = ([dull, clear], rate, loudness, layer, variety = 0.5) => {
      const from = { pan: 0, width: layer === "car" ? 0.55 : layer === "window" ? 0.4 : 0.95, ...where(layer) };
      this.scatter(dull, rate * (1 - bright), loudness * Math.sqrt(1 - bright), from, variety, 0.05);
      this.scatter(clear, rate * bright, loudness * Math.sqrt(bright), from, variety, 0.05);
    };
    const lean = 0.08 * kind.lean[0].next() + 0.1 * kind.lean[1].next(); // rain gets a little duller and brighter all the time
    /**
     * The drops on `area` m² of `on`, which are near enough to be heard one by one. `most` caps how many of each size are
     * made per second; the energy of the rest is shared among those.
     */
    const fall = (layer, on, area, most, gain, gust = 1, variety) => {
      for (let c = 0; c < DROPS.length; c++) {
        if (most[c]) both([kind.hit[on][0][c], kind.hit[on][1][c]], Math.min(most[c], area * flux[c]) * gust, gain * Math.sqrt((gust * power[c]) / total), layer, variety);
      }
    };
    /** The countless drops further off on the sheet `layer`, small and faint each: up to `most` a second of the two smallest sizes. */
    const scattered = (layer, most, gain, gust = 1) => {
      for (let c = 0; c < 2; c++) both(kind.faint[layer][c], Math.min(most[c], 8 * flux[c]) * gust, gain * Math.sqrt(gust / 2), layer);
    };
    /** Noise of countless drops from both sides, `power` of it, between the pitches as `shaped`. */
    const beside = (layer, shaped, power, uneven, air) => {
      const { el, around, high } = where(layer), above = high === el ? undefined : turnAt(0, high);
      for (const [pan, shimmer] of kind.sides) this.paint((x) => shaped(x) * Math.exp(lean * (x - Math.log(700))), power * Math.exp(uneven * shimmer.next()), { pan, turn: turnAt(Math.asin(pan), el), around, above }, true, false, air);
    };
    /** Countless drops further off as noise between two pitches. */
    const bed = ({ low, high, share }, gain, layer) => beside(layer, (x) => between(x, low, high, 1.5), share * gain ** 2, 0.2);
    const { distant, drops, heavy, plinks, leaves, street } = this.volume;
    this.tapInto("distant");
    if (this.audible("distant")) {
      // All sizes, far away: mostly one even noise, up to about the pitch of the middle drop's contact time, dulled by the air
      const middle = power.reduce((sum, p, c) => sum + p * DROPS[c].contact, 0) / total, top = Math.log(1.3 / middle);
      beside("distant", (x) => between(x, Math.log(150), top, 1.5), 0.002 * (distant * loud) ** 2, 0.12, this.air(FALLS.distant[0]));
      fall("distant", "ground", 6, [24, 20, 10, 3], 0.186 * distant * loud);
    }
    this.tapInto("drops"); // the small ones on soft ground, close by
    if (drops > AUDIBLE) {
      beside("drops", (x) => between(x, Math.log(300), Math.log(2800), 1.5), 0.00085 * (drops * loud) ** 2, 0.12);
      fall("drops", "ground", 0.5, [40, 25, 0, 0], 0.44 * drops * loud);
    }
    this.tapInto("heavy"); // the big ones, few unless it pours
    if (heavy > AUDIBLE) {
      fall("heavy", "stone", 1, [0, 0, 25, 8], 0.141 * heavy * loud); // the nearest ones, on stones
      beside("heavy", (x) => between(x, Math.log(250), Math.log(2000), 1.2), 0.0005 * (heavy * loud) ** 2, 0.12); // the noise of all the rest
      fall("heavy", "ground", 20, [0, 30, 16, 0], 0.0816 * heavy * loud); // many more further off, which leave no silence between
    }
    this.tapInto("plinks"); // on water: a quiet tap, and from big drops often a ringing bubble
    if (plinks > AUDIBLE) {
      fall("plinks", "water", 0.5, [0, 14, 6, 3], 0.108 * plinks * loud);
      beside("plinks", (x) => between(x, Math.log(150), Math.log(1200), 3), 0.00048 * (plinks * loud) ** 2, 0.2); // taps too many to tell apart, low and soft
      fall("plinks", "water", 20, [50, 0, 0, 0], 0.181 * plinks * loud); // taps further off, which leave no silence between
      for (let c = 2; c < DROPS.length; c++) {
        // Set by hand: in wind fewer drops leave a bubble (measured only for 0.8 to 1 mm drops, Medwin and others 1990), and
        // so are the shares of drops that do, 0.5 and 0.8 for the biggest.
        const angle = Math.atan(this.weather.wind / fallSpeed(DROPS[c].size)), chance = (c > 2 ? 0.8 : 0.5) * Math.exp(-((angle / 0.52) ** 2));
        const { el, around } = where("plinks");
        this.scatter(kind.plunks[c], Math.min(c > 2 ? 3 : 7, 0.5 * flux[c] * chance), 0.137 * plinks * loud * Math.sqrt((chance * power[c]) / total), { pan: 0, width: 0.95, el, around }, 0.5, 0.05);
      }
    }
    this.tapInto("street");
    if (street > AUDIBLE) {
      // Wet asphalt and paving. How many drops stand out and by how much is set by hand within what recordings show (3 to 30
      // a second more than 8 dB over the rest). A heavier rain mostly brings more drops, so each grows only half as fast as
      // for the other layers, by hand: else the heaviest drops would reach the limiter.
      const swell = Math.sqrt(loud);
      for (let c = 0; c < DROPS.length; c++) {
        const bank = [kind.paved[0][c], kind.paved[1][c]], near = Math.min([7, 5, 3, 1.2][c], 8 * flux[c]), more = Math.min([10, 6, 2, 0][c], 40 * flux[c]);
        // Each drop about as loud as the others of its size, the big ones only a little louder, set by hand: by their energy
        // the few biggest would be needles far over the rest.
        const one = [0.75, 0.9, 1, 1.1][c] * street * swell;
        both(bank, near, 0.033 * one * Math.sqrt(near), "street", 0.5); // the nearest
        both(bank, more, 0.01 * one * Math.sqrt(more), "street", 0.55); // more along the street
      }
      // Faint drops further off, each on its own: as even noise they would sound like wind.
      const faint = Math.min(120, 30 + 5 * mm);
      both(kind.patter, faint, 0.009 * street * swell * Math.sqrt(faint), "street", 0.6);
      // puddles: here and there a drop pulls a bubble under
      const { el, around } = where("street"), plips = Math.min(2, 0.07 * mm);
      this.scatter(kind.puddles, plips, 0.018 * street * swell * Math.sqrt(plips), { pan: 0, width: 0.8, el, around }, 0.4, 0.05);
    }

    // Leaves hold water and let it fall in big drops, so those start later than the rain and go on when it eases.
    kind.held = kind.held === undefined ? mm : kind.held + (mm - kind.held) * Math.min(1, dt / 40);
    for (const layer of ["leaves", "tent", "roof", "metal"]) {
      const level = this.volume[layer];
      if (level <= AUDIBLE) continue;
      this.tapInto(layer);
      const gain = HIT[layer].gain * level * (layer === "leaves" ? loud : onSheets), { faint } = HIT[layer];
      // On the metal roof fewer and louder ones than would fall, so that the taps stay apart. They stay a little under
      // what they would be, to leave room for the thuds (set by ear).
      if (faint) scattered(layer, [300, 90], 0.55 * faint * gain);
      else bed(kind.beds[layer], gain, layer);
      fall(layer, layer, 0.3, faint ? [6, 4, 1.8, 0.6] : [18, 14, 8, 3], faint ? 1.1 * gain : gain); // those close by stand out
      if (layer === "metal") {
        // Big drops move the whole panel, 1.1 to 1.8 times a second in anything more than drizzle (recording 239939 has
        // about 1.5 that stand out). They come at uneven gaps, but never so far apart that they seem to be gone. How loud
        // they are is set by ear.
        const thuds = Math.min(1.8, 1.1 + 0.03 * flux[3]);
        if (mm > 1.5 && (kind.thud -= this.dt) <= 0) {
          kind.thud = uniform(0.3, 1.7) / thuds;
          const from = { pan: 0, width: 0.95, ...where(layer) };
          this.scatter(kind.thuds[Math.random() < bright ? 1 : 0], 1.0001 / this.dt, (1.5 * gain) / Math.sqrt(this.dt), from, 0.35);
        }
      }
    }
    const { car, window: pane } = this.volume;
    if (car > AUDIBLE) { // parked a few metres away
      this.tapInto("car");
      const gain = HIT.car.gain * car * onSheets;
      // two thirds of the power from the roof and the bonnet, one third from the windows (set by hand: the flat steel faces
      // the sky, the windows mostly stand steeply)
      scattered("car", [80, 35], 0.7 * HIT.car.faint * gain * Math.sqrt(2 / 3));
      fall("car", "car", 0.5, [10, 9, 5, 2], gain * Math.sqrt(2 / 3));
      fall("car", "carGlass", 0.3, [8, 6, 3, 1], gain * Math.sqrt(1 / 3));
    }
    if (pane > AUDIBLE) {
      this.tapInto("window");
      const gain = HIT.window.gain * pane * onSheets;
      // Rain is blown against the pane in gusts with lulls between them, the sharper the windier it is. The factor is about
      // 1 on average; its course is set by ear.
      const blown = 0.5 + 0.5 * kind.blow.next(1.5, dt) * (1 + 0.05 * this.weather.wind);
      const gust = 0.2 + 2.2 * smoothstep(clamp(blown, 0, 1));
      scattered("window", [70, 25], HIT.window.faint * gain, gust);
      fall("window", "window", 0.25, [5, 3.5, 2, 0.8], 1.4 * gain, gust, 0.36);
      // big drops from the frame and the gutter onto the sill, as long as water is up there (how many is set by hand)
      const drips = Math.min(1.4, 0.25 + 0.04 * kind.held);
      both(kind.sill, drips, 0.55 * gain * Math.sqrt(drips), "window", 0.36);
    }
    if (leaves > AUDIBLE) {
      this.tapInto("leaves");
      // a third of the water drips off the leaves: held / 3600 litres per m² and second, in drops of 48 mm³
      const drips = 1.75 * kind.held;
      both(kind.drips, Math.min(7, drips), HIT.leaves.gain * leaves * loud * Math.sqrt(Math.min(1, (drips * DRIP.energy) / total) / 2), "leaves");
    }
  }

  /** How the energy of `grain` is spread over the pitches of a profile. */
  shape(grain, rate = this.rate) {
    const { re, im } = this, shape = new Float32Array(POINTS);
    re.fill(0); im.fill(0);
    for (let i = 0; i < grain.length; i++) re[i & (N - 1)] += grain[i]; // folding what is longer keeps the values at whole bins
    transform(this.re, this.im);
    this.spectrum(shape, 0, 1, this.rate / rate);
    const sum = shape.reduce((a, b) => a + b, 0);
    return shape.map((v) => v / sum);
  }

  /**
   * Scatter `rate` random grains per second; `loudness` is their combined RMS level. Each falls at its own place: the random
   * loudness stands for how near, and they come `from` the directions within `width` around `pan` (or the angle `az`), `el`
   * up. For headphones the share `around` of them comes from all around instead, `high` up. Fewer than `least` a second are
   * left out.
   */
  scatter(bank, rate, loudness, from, variety = 0.4, least = 0.5) {
    if (rate < least) return;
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
      const grain = this.headphones ? undefined : bank.pick();
      const amp = each * Math.exp(variety * clamp(gauss(), -2, 2));
      const jitter = uniform(-from.width, from.width), start = Math.floor(Math.random() * HOP);
      energy += amp * amp;
      if (this.headphones) { // directions 30 degrees apart in front, 45 all around
        const around = from.around && Math.random() < from.around;
        const azimuth = around ? Math.floor(8 * Math.random()) * (Math.PI / 4)
          : Math.round((from.az === undefined ? Math.asin(clamp(from.pan + jitter, -1, 1)) : from.az + jitter) / (Math.PI / 6)) * (Math.PI / 6);
        const heard = this.heardFrom(bank, turnAt(azimuth, around ? from.high ?? from.el : from.el));
        if (!heard) continue;
        const [l, r] = heard;
        for (let i = 0; i < l.length; i++) {
          left[start + i] += amp * l[i];
          right[start + i] += amp * r[i];
        }
        continue;
      }
      const angle = ((clamp((from.pan + jitter) * this.params.width, -1, 1) + 1) * Math.PI) / 4;
      const l = Math.SQRT2 * amp * Math.cos(angle), r = Math.SQRT2 * amp * Math.sin(angle);
      for (let i = 0; i < grain.length; i++) {
        const x = grain[i];
        left[start + i] += x * l;
        right[start + i] += x * r;
      }
    }
    if (tap && bank.shape) for (let p = 0; p < POINTS; p++) tap[p] += (energy / HOP) * bank.shape[p];
  }

  /**
   * A version of `bank` as the two ears hear it from `turn`. These are filtered one by one while they are needed, up to three
   * of each direction; until the first one of a direction is done, one from elsewhere stands in. The first one of a bank does
   * not wait for its turn, or rare drops like the thuds of the metal roof would be silent while others are filtered.
   */
  heardFrom(bank, turn) {
    const list = ((bank.heard ??= [])[turn] ??= []), full = list.length >= Math.min(3, bank.grains.length);
    if (this.spare && (this.rest <= 0 || !bank.last) && (!list.length || Math.random() < (full ? bank.renew : 0.2))) {
      this.spare = false;
      list[full ? Math.floor(Math.random() * list.length) : list.length] = bank.last = this.through(bank.pick(), turn);
    }
    return list.length ? any(list) : bank.last;
  }

  /** `grain` through the ears from `turn`: [left, right]. */
  through(grain, turn) {
    let peak = 0, end = grain.length;
    for (let i = 0; i < end; i++) peak = Math.max(peak, Math.abs(grain[i]));
    while (end > 1 && Math.abs(grain[end - 1]) < 0.02 * peak) end--; // what has died away is not worth the work
    this.rest = Math.ceil(end / 80); // blocks without another one: long ones take several times as long
    const [l, r] = this.ears.taps(turn), length = end + SHORT - 1;
    const left = new Float32Array(length + 3), right = new Float32Array(length + 3);
    for (let i = 0; i < end; i++) {
      const x = grain[i];
      for (let t = 0; t < SHORT; t += 4) {
        const at = i + t;
        left[at] += x * l[t]; left[at + 1] += x * l[t + 1]; left[at + 2] += x * l[t + 2]; left[at + 3] += x * l[t + 3];
        right[at] += x * r[t]; right[at + 1] += x * r[t + 1]; right[at + 2] += x * r[t + 2]; right[at + 3] += x * r[t + 3];
      }
    }
    return [left.subarray(0, length), right.subarray(0, length)];
  }

  /**
   * Turn the collected power into noise. Left is `a` times a random number, right is `b` times the same one plus `c` times another
   * one: that gives both their power and what they share. The three are worked out at the knots, with straight lines in between.
   */
  hiss() {
    const { ll, rr, lr, li, re, im, knots, window, tail: [left, right] } = this;
    re.fill(0); im.fill(0);
    let a = 0, b = 0, c = 0, silent = true, turn = 0; // `turn`: the phase of the shared part
    gauss();
    let random = state; // from here on through the table in equal steps, which is faster
    const skip = (state >>> 16) | 1, skewed = this.skewed;
    for (let n = 0, k = 1; skewed && n < knots.length; n++) { // headphones: `b` turns, so that the right ear hears it later or earlier
      const some = ll[n] > 0, a1 = some ? Math.sqrt(ll[n] / 2) : 0, both = Math.hypot(lr[n], li[n]);
      const b1 = some ? (both / ll[n]) * a1 : 0, c1 = some ? Math.sqrt(Math.max(0, rr[n] - (both * both) / ll[n]) / 2) : 0;
      const to = knots[n], size = to - k, da = (a1 - a) / size, db = (b1 - b) / size, dc = (c1 - c) / size;
      let bend = (both > 0 ? Math.atan2(-li[n], lr[n]) : turn) - turn;
      bend -= 2 * Math.PI * Math.round(bend / (2 * Math.PI));
      const cos = Math.cos(bend / size), sin = Math.sin(bend / size);
      let p = Math.cos(turn), q = Math.sin(turn);
      if (!some && a === 0) k = to;
      else silent = false;
      for (; k < to; k++) {
        const x = GAUSS[random & 65535], y = GAUSS[(random += skip) & 65535], u = GAUSS[(random += skip) & 65535], v = GAUSS[(random += skip) & 65535];
        random = (random + skip) & 65535;
        const lx = a * x, ly = a * y, rx = b * (p * x - q * y) + c * u, ry = b * (p * y + q * x) + c * v;
        re[k] = lx - ry; im[k] = ly + rx;
        re[N - k] = lx + ry; im[N - k] = rx - ly;
        a += da; b += db; c += dc;
        const next = p * cos - q * sin;
        q = p * sin + q * cos;
        p = next;
      }
      turn += bend;
      a = a1; b = b1; c = c1;
    }
    for (let n = 0, k = 1; !skewed && n < knots.length; n++) {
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
    if (skewed) { li.fill(0); this.skewed = false; }
    if (silent) return;
    transform(this.re, this.im);
    for (let i = 0; i < N; i++) {
      const w = 0.5 * window[i];
      left[i] += re[i] * w;
      right[i] += im[i] * w;
    }
  }

  /** Follow `params.place` over a second or so; a new engine starts where it is told to. */
  move() {
    const place = Math.round(this.params.place), goal = [0, 1, 2].map((n) => (n === place ? 1 : 0));
    const stance = (this.stance ??= goal);
    this.shifting = stance.some((v, n) => v !== goal[n]);
    if (!this.shifting) return;
    this.moves++;
    const there = stance.every((v, n) => Math.abs(v - goal[n]) < 0.01);
    for (let n = 0; n < 3; n++) stance[n] = there ? goal[n] : stance[n] + (goal[n] - stance[n]) * Math.min(1, this.dt / 0.3);
  }

  /** Compute the next 512 stereo samples into `this.out`. */
  next() {
    const { tail, out } = this;
    this.spare = true;
    this.rest--;
    for (const track of Object.values(this.tracks)) { track.copyWithin(0, HOP); track.fill(0, N - HOP); }
    this.headphones = this.params.ears > 0.5;
    this.move();
    this.before = this.worn;
    this.worn = clamp(this.worn + (this.headphones ? 0.25 : -0.25), 0, 1);
    const dt = this.dt * this.params.pace;
    const goal = 10 ** (this.params.background / 20), last = (this.backdrop ??= goal);
    this.backdrop += (goal - last) * Math.min(1, this.dt / 0.4);
    for (const layer of STEADY) this.volume[layer] *= this.backdrop / last;
    for (const [name, layers] of Object.entries(LAYERS)) {
      const kind = this.kinds[name];
      for (const layer of layers) this.volume[layer] += (this.params[layer] * this.balance(layer) - this.volume[layer]) * Math.min(1, this.dt / 0.4);
      kind.tone.fill(0);
      kind.tint.forEach((drift, c) => {
        const amount = clamp(drift.next(), -2, 2) * kind.spread[c];
        for (let b = 0; b < BANDS; b++) kind.tone[b] += amount * this.basis[b][c];
      });
      if (name === "storm" && this.volume.thunder <= AUDIBLE) kind.heard = false;
      if (layers.some((layer) => this.audible(layer)) || (name === "storm" && (this.params.lightning > 0 || kind.strikes.length))) this[name](kind, name === "waves" ? this.dt : dt);
    }
    this.pause = !this.pause; // the windows overlap by half, so every other block brings new noise, with the power of both
    if (this.pause) this.hiss();
    this.arrive();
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

  /** The resting places {layer, x, y, z} of all sources of the audible layers. */
  places() {
    const out = [], { wind, waves, rain, storm, animals } = this.kinds;
    const put = (layer, ...spots) => {
      if (!this.audible(layer)) return; // campfire and deer have no volume
      for (const spot of spots) {
        const { x, y, z } = this.at(spot);
        out.push({ layer, x, y, z });
      }
    };
    put("original", ...wind.sources);
    put("open", ...wind.open);
    put("mountain", ...wind.gaps);
    put("forest", ...wind.trees);
    put("creak", ...wind.creaks);
    const shore = waves.shore.map((stretch) => stretch.spot);
    put("swell", waves.far, spot(0, BEACH), ...shore);
    put("breakers", spot(0, BEACH), ...shore);
    for (const layer of Object.keys(FALLS)) put(layer, ...rain.places[layer]);
    put("brook", ...this.kinds.brook.places);
    put("campfire", this.kinds.fire.place);
    put("thunder", storm.place);
    for (const [layer, list] of [["cuckoo", animals.cuckoos], ["pigeon", animals.pigeons], ["woodpecker", animals.woodpeckers], ["loon", animals.loons], ["owl", animals.owls], ["raven", animals.ravens], ["gulls", animals.gulls], ["crickets", animals.crickets], ["frogs", animals.frogs], ["toads", animals.toads], ["wolves", animals.wolves], ["cowbells", animals.cows], ["bees", [animals.bee]], ["whales", animals.whales], ["deer", animals.deer.stags], ["seals", animals.seals.seals], ["bellied", animals.bellied]]) put(layer, ...list);
    for (const name of Object.keys(BIRDS)) if (name !== "crane" || animals.crane.flight) put(name, ...animals[name].birds);
    return out;
  }

}
