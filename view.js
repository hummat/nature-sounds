// What all pictures share: the canvas, what every sound is doing at each pitch, lightning, and the names. The pictures
// themselves are in pictures/, one file each. Low tones are always at one end of a picture and high tones at the other.
const POINTS = 48, PAST = 320, SOUNDS = 12, GRAIN = 256;
const CALLS = 10; // as many single calls are shown at once
/** Loudness (power) as a height from 0 to 1. */
const height = (power) => Math.min(1.1, Math.max(0, (10 * Math.log10(power + 1e-12) + 74) / 46));
/** A smooth curve through `values` at the place `at`, which may lie between two of them. */
function course(values, at) {
  const last = values.length - 1, k = Math.min(last - 1, Math.floor(at)), t = at - k;
  const a = values[Math.max(0, k - 1)], b = values[k], c = values[k + 1], d = values[Math.min(last, k + 2)];
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}

/**
 * The pictures to choose from, in the order of the list on the page. Each is a class with a `label`, made anew whenever it
 * is shown:
 *   constructor(view)  makes its programs and textures with `view.program` and `view.texture`, which are dropped with it
 *   resize(W, H)       optional: the canvas has a new size in device pixels
 *   draw(frame)        once per frame, see `View.draw`
 *   spot(layer)        where the name of a sound goes: { x, y } in CSS pixels, or nothing to hide it; `faint: true` while
 *                      the picture shows nothing of the sound
 */
const PICTURES = {};

const VERTEX = `#version 300 es
in vec2 at; void main() { gl_Position = vec4(at, 0, 1); }`;

/** Start of every fragment shader; `View.common` fills it in. */
const COMMON = `#version 300 es
precision highp float;
precision highp int; // the dice for the drops need all 32 bits
uniform vec2 size;          // visible part in device pixels
uniform float full, shore;  // canvas height in device pixels, height of the horizon from the top of the visible part (0 to 1)
uniform float time, night, wind, rain, cloud, newest, alive; // newest: row of past and heard with the present; alive: 1 while playing
uniform vec4 flash;         // position, brightness of the sky, brightness of the bolt, closeness
uniform vec3 ground;        // colour of the page below
uniform vec4 gusts;         // wind at this moment: speed in m/s, how much of it is a gust (0 to 1), how far it has blown, rain now (0 to 1)
uniform int calling;        // number of calls, the newest last
uniform vec4 calls[${CALLS}]; // pitch (0 to 1, as everywhere), seconds since it began, how long it lasts, loudness (0 to 1)
uniform vec4 callers[${CALLS}]; // colour, a random number
uniform int count;          // sounds heard, far to near
uniform vec4 tint[${SOUNDS}]; // colour, presence (0 to 1 while a sound comes or goes)
uniform float slot[${SOUNDS}]; // where the sound is in heard
uniform sampler2D bolt;     // the channel of the last lightning: red the core, green the glow
uniform sampler2D grain;    // ${GRAIN} x ${GRAIN} random dots in four colours, repeating
uniform sampler2D past;     // ${POINTS} pitches x ${PAST} moments (11 per second): blended colour and height of the whole mix
uniform sampler2D heard;    // the same for every sound alone, side by side: its height at pitch p is at slot * ${POINTS} + p
out vec4 color;
const vec3 SPARK = vec3(.80, .84, 1.);

vec2 sunAt(float wide) { return vec2(.74 * wide, mix(.74, -.3, night)); }
vec2 moonAt(float wide) { return vec2((wide < 1.2 ? .87 : .76) * wide, mix(-.35, .78, night)); }
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
/** Height of sound i at the pitch p (0 to ${POINTS - 1}) some seconds ago, up to 29. */
float was(int i, float p, float ago) {
  return texture(heard, vec2((slot[i] * ${POINTS}. + clamp(p, 0., ${POINTS - 1}.) + .5) / float(textureSize(heard, 0).x), fract((newest - ago * 10.75 + .5) / ${PAST}.))).r;
}
`;

/** Noise and the sky of every picture that has one. */
const SKY = `
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float billow(vec2 p) {
  const mat2 turn = mat2(1.6, 1.2, -1.2, 1.6);
  float sum = .5 * noise(p); p = turn * p; sum += .27 * noise(p); p = turn * p; sum += .15 * noise(p);
  return sum + .08 * noise(turn * p);
}

vec3 sky(float y) {
  vec3 day = mix(vec3(.965, .855, .70), vec3(.74, .815, .80), smoothstep(0., .5, y));
  day = mix(day, vec3(.42, .60, .67), smoothstep(.35, 1.15, y));
  vec3 dark = mix(vec3(.27, .37, .40), vec3(.085, .165, .215), smoothstep(-.05, .55, y));
  dark = mix(dark, vec3(.028, .062, .098), smoothstep(.4, 1.1, y));
  dark += vec3(.20, .11, .03) * exp(-y * 7.);
  return mix(day, dark, night);
}

/** Sky with sun, moon, stars, clouds and lightning. */
vec3 heaven(vec2 p, float wide, float edge) {
  float y = p.y;
  vec3 c = sky(y);
  vec2 q = vec2(p.x * wide, y);
  vec2 sun = sunAt(wide), moon = moonAt(wide);
  float s = length(q - sun), m = length(q - moon);
  c += (1. - night) * (vec3(1., .80, .52) * (.42 * exp(-s * 5.) + .5 * exp(-s * 22.)) + vec3(1., .95, .82) * (1. - smoothstep(.034, .034 + 3. * edge, s))) * (1. - .75 * cloud);
  float craters = m < .05 ? .82 + .3 * noise((q - moon) * 70.) : 0.;
  c += night * (vec3(.50, .56, .55) * (.20 * exp(-m * 4.) + .22 * exp(-m * 16.)) + vec3(.93, .90, .80) * craters * (1. - smoothstep(.040, .040 + 3. * edge, m))) * (1. - .8 * cloud);
  vec2 cell = q * 34., id = floor(cell); float seed = hash(id);
  if (night > .05 && seed > .84) {
    float d = length(fract(cell) - .25 - .5 * vec2(hash(id + 3.), hash(id + 8.))) / 34.;
    c += night * smoothstep(.18, .7, y) * (1. - cloud) * smoothstep(1.2 * edge + .0006 + .0014 * fract(seed * 57.), 0., d) * (.55 + .45 * sin(time * (.6 + 2. * fract(seed * 91.)) + seed * 40.));
  }
  // clouds, lit from inside by lightning
  float puff = billow(vec2(q.x * 1.3 + time * (.004 + .016 * wind), y * 3.4 - .8)), veil = smoothstep(.62 - .42 * cloud, .95 - .25 * cloud, puff) * smoothstep(.12, .5, y);
  vec3 lit = mix(vec3(.98, .93, .86), vec3(.13, .20, .24), night), heavy = mix(vec3(.45, .52, .55), vec3(.045, .075, .10), night);
  c = mix(c, mix(lit, heavy, smoothstep(.1, .75, cloud) * (.55 + .45 * puff)), veil * (.45 + .5 * cloud));
  float beside = (p.x - flash.x) * wide;
  c += SPARK * flash.y * (.10 + (.25 + .9 * puff) * exp(-beside * beside * mix(9., 1.4, flash.w)) * smoothstep(-.1, .6 - .3 * flash.w, y));
  if (flash.z > .004 && y < 1.) { vec4 b = texture(bolt, vec2(p.x, y)); c += flash.z * (vec3(1., .97, 1.) * b.r * 1.5 + SPARK * b.g); }
  return c;
}
`;

const TWIGS = 2048, TREE = 0.024; // points of a row of trees, and how high a tree is if the row is 1 wide
const WOOD = 1024, TIERS = 36, DEPTH = TIERS / 1.8; // a piece of wood that repeats: points across, rows of trees, height in trees
/** A row of conifers that goes on at its other end: how high it is, how light the tree is. */
function conifers() {
  const high = new Float32Array(TWIGS).fill(0.22), light = new Float32Array(TWIGS).fill(0.5);
  for (let at = 0; at < TWIGS; at += 7 + 13 * Math.random()) {
    const tall = 0.4 + 0.6 * Math.random(), shade = Math.random(), half = TWIGS * TREE * (0.13 + 0.09 * Math.random()) * (0.5 + 0.5 * tall);
    for (let d = -Math.ceil(half); d <= half; d++) {
      const t = 1 - Math.abs(d) / half, n = (Math.round(at) + d + TWIGS) % TWIGS, h = Math.min(1, tall * (t + 0.05 * Math.sin(t * 30)));
      if (h > high[n]) { high[n] = h; light[n] = shade; }
    }
  }
  return { high, light };
}
/** Rows of these trees from above, each before the last: light at the top of a tree, dark between them. */
function woods({ high, light }) {
  const tall = WOOD / 2, dots = new Uint8Array(WOOD * tall), moved = Array.from({ length: TIERS }, () => Math.floor(TWIGS * Math.random())), size = moved.map(() => 0.75 + 0.5 * Math.random());
  for (let y = 0; y < tall; y++) for (let x = 0; x < WOOD; x++) {
    const at = ((y + 0.5) / tall) * TIERS;
    let into = 0, n = 0;
    for (let row = Math.floor(at) + 2; row > at - 1; row--) {
      const r = row % TIERS;
      n = (x * (TWIGS / WOOD) + moved[r]) % TWIGS;
      into = (at - row) / 1.8 + high[n] * size[r];
      if (into > 0) break;
    }
    dots[y * WOOD + x] = 175 * Math.exp(-2.6 * Math.max(0, into)) * (0.55 + 0.9 * light[n]);
  }
  return dots;
}
/** A smooth random pattern over x and y from 0 to 1 that repeats. */
function pattern(cells, tall = cells) {
  const knots = Float32Array.from({ length: cells * tall }, () => Math.random()), ease = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    x = ((x % 1) + 1) % 1 * cells; y = ((y % 1) + 1) % 1 * tall;
    const i = Math.floor(x) % cells, j = Math.floor(y) % tall, u = ease(x % 1), v = ease(y % 1), at = (i, j) => knots[(j % tall) * cells + (i % cells)];
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
  };
}

/** Whether two names touch while both move straight from one place to another in the same time. */
function meet(a, b) {
  let start = 0, end = 1;
  for (const [axis, reach] of [["x", (a.wide + b.wide) / 2 - 8], ["y", 17]]) {
    const gap = a.from[axis] - b.from[axis], way = a.to[axis] - b.to[axis] - gap;
    if (!way) { if (Math.abs(gap) >= reach) return false; continue; }
    const [first, last] = [(-reach - gap) / way, (reach - gap) / way].sort((p, q) => p - q);
    start = Math.max(start, first);
    end = Math.min(end, last);
  }
  return start < end;
}

class View {
  /** `layers`: name, label and colour ([r, g, b] from 0 to 1) of each sound in the order of the profiles; `typical`: dB at full level; `shown`: the first picture. */
  constructor(canvas, labels, layers, typical, shown) {
    Object.assign(this, { canvas, labels, shown, time: 0, night: 0, target: 0, bottom: innerHeight, title: { bottom: 0, right: 0 }, shore: 0.62, room: 0.42, ground: [0, 0, 0], alive: 0, playing: false, row: 0, quality: 1, slow: 0, flashes: [], coming: [], calls: [], made: [], calm: matchMedia("(prefers-reduced-motion: reduce)") });
    // far to near
    const order = ["storm", "wind", "rain", "water", "fire", "birds", "animals"];
    this.layers = layers.map((layer, index) => ({ ...layer, index, level: 0, presence: 0, typical: typical[layer.name].map((db) => 10 ** (db / 10)), shape: typical[layer.name].map((db) => height(10 ** (db / 10) * 0.5)), goal: new Float32Array(POINTS), now: new Float32Array(POINTS) }))
      .sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
    for (const layer of this.layers) {
      layer.tag = document.createElement("span");
      layer.tag.textContent = layer.label;
      layer.tag.style.setProperty("--hue", `var(--${layer.group})`);
      labels.append(layer.tag);
    }
    this.mix = new Float32Array(POINTS); // heights of the finished sound
    this.power = new Float32Array(POINTS);
    const gl = (this.gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "low-power" }));
    if (!gl) return;
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener("webglcontextrestored", () => { this.lost = false; this.setup(); });
    this.setup();
  }
  setup() {
    const { gl } = this;
    this.screen = gl.createVertexArray();
    gl.bindVertexArray(this.screen);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.texture(0, { inner: gl.RGBA8, width: 1024, tall: 512 });
    this.texture(1, { inner: gl.RGBA8, width: GRAIN, tall: GRAIN, across: gl.REPEAT, up: gl.REPEAT, data: Uint8Array.from({ length: 4 * GRAIN * GRAIN }, () => 256 * Math.random()) });
    this.texture(2, { inner: gl.RGBA8, width: POINTS, tall: PAST, up: gl.REPEAT });
    this.texture(3, { inner: gl.R8, width: POINTS * this.layers.length, tall: PAST, up: gl.REPEAT });
    this.begin();
  }
  /** Make the picture that is to be shown. */
  begin() {
    this.made = []; // how to drop what it makes
    this.picture = new PICTURES[this.shown](this);
    this.canvas.width = 0; // it still has to learn its size
    this.tagged = -1e9;
    for (const layer of this.layers) layer.named = null; // where its name stands while it can be seen
  }
  /** Change to another picture: the old one fades away first. */
  show(name) {
    if (name === this.shown) return;
    this.shown = name;
    if (!this.gl || this.lost) return;
    clearTimeout(this.change);
    const { style } = this.canvas, names = this.labels.style;
    style.opacity = names.opacity = 0;
    this.change = setTimeout(() => {
      for (const drop of this.made) drop();
      this.begin();
      style.opacity = names.opacity = 1;
    }, this.calm.matches ? 0 : 700);
  }

  // ---- for the pictures ----
  /** A program and its uniforms by name; `samplers`: the units of the picture's own textures, from 4 on. */
  program(fragment, { vertex = VERTEX, samplers = {} } = {}) {
    const { gl } = this, program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader); // goes with the program
    }
    gl.bindAttribLocation(program, 0, "at");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || gl.getAttachedShaders(program).map((s) => gl.getShaderInfoLog(s)).join("\n"));
    const uniforms = new Proxy({}, { get: (known, name) => (known[name] ??= gl.getUniformLocation(program, name)) });
    gl.useProgram(program);
    for (const [name, unit] of Object.entries({ bolt: 0, grain: 1, past: 2, heard: 3, ...samplers })) gl.uniform1i(uniforms[name], unit);
    this.made.push(() => gl.deleteProgram(program));
    return { program, uniforms };
  }
  /** A texture that stays bound to its unit. */
  texture(unit, { inner, width, tall, filter = this.gl.LINEAR, across = this.gl.CLAMP_TO_EDGE, up = this.gl.CLAMP_TO_EDGE, data = null }) {
    const { gl } = this, made = gl.createTexture(), [format, type] = { [gl.RGBA8]: [gl.RGBA, gl.UNSIGNED_BYTE], [gl.R8]: [gl.RED, gl.UNSIGNED_BYTE], [gl.RGBA16F]: [gl.RGBA, gl.FLOAT], [gl.R16F]: [gl.RED, gl.FLOAT] }[inner];
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, made);
    gl.texImage2D(gl.TEXTURE_2D, 0, inner, width, tall, 0, format, type, data);
    for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, across], [gl.TEXTURE_WRAP_T, up]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
    this.made.push(() => gl.deleteTexture(made));
    return made;
  }
  /** Use a program and tell it everything in `COMMON`. */
  common({ program, uniforms: u }, { standing, calls, W, H, high, wind, rain, cloud, now, blow, gust, blown, wet, shine: [place, glow, bolt, close] }) {
    const { gl } = this;
    gl.useProgram(program);
    gl.uniform2f(u.size, W, high);
    gl.uniform1f(u.full, H);
    gl.uniform1f(u.shore, this.shore);
    gl.uniform1f(u.time, this.time);
    gl.uniform1f(u.night, this.night);
    gl.uniform1f(u.wind, wind);
    gl.uniform1f(u.rain, rain);
    gl.uniform1f(u.cloud, cloud);
    gl.uniform1f(u.newest, this.row + Math.min(1, (now - (this.since ?? now)) / 93) - 1);
    gl.uniform1f(u.alive, this.alive);
    gl.uniform4f(u.flash, place, glow * (0.4 + 0.6 * this.night), bolt, close); // daylight outshines it
    gl.uniform3f(u.ground, ...this.ground);
    gl.uniform4f(u.gusts, blow, gust, blown, wet);
    gl.uniform1i(u.calling, calls.length);
    if (calls.length) {
      gl.uniform4fv(u["calls[0]"], calls.flatMap((c) => [c.at, c.age, c.seconds, c.loud]));
      gl.uniform4fv(u["callers[0]"], calls.flatMap((c) => [...c.layer.color, c.seed]));
    }
    gl.uniform1i(u.count, standing.length);
    if (!standing.length) return;
    gl.uniform4fv(u["tint[0]"], standing.flatMap((l) => [...l.color, l.presence]));
    gl.uniform1fv(u["slot[0]"], standing.map((l) => l.index));
  }
  /** Run the fragment shader of the current program for the whole canvas. */
  fill() {
    const { gl } = this;
    gl.bindVertexArray(this.screen);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  /** Where a sound is loudest right now (0 to 47); stays on the same peak if in doubt. */
  peak(layer) {
    let top = 3;
    for (let p = 3; p < POINTS - 4; p++) if (layer.now[p] > layer.now[top] + (p === layer.peak ? -0.04 : 0)) top = p;
    return (layer.peak = top);
  }
  /** Follow `goal` smoothly, within about `seconds`. */
  ease(key, goal, toward) {
    return (this[key] = (this[key] ?? goal) + (goal - (this[key] ?? goal)) * toward);
  }

  // ---- what is heard ----
  /** Levels from the sliders decide which sounds are in the picture; when nothing plays they show their typical shape. */
  levels(values) {
    for (const layer of this.layers) {
      layer.level = values[layer.name];
      layer.gain = layer.steady ? 10 ** (values.background / 10) : 1; // only how high a sound is; which ones stand and the weather don't depend on it
    }
    const all = (group) => this.layers.filter((l) => l.group === group).map((l) => l.level);
    // about the average of what the engine will report as `weather`
    this.still = { wind: 16 * values.strength * Math.min(1, 5 * Math.max(...all("wind"))), rain: 65 * (0.05 + 0.95 * values.strength) * Math.hypot(...all("rain")) ** 1.5 };
    if (!this.playing) this.rest();
  }
  rest() {
    this.weather = this.still;
    this.power.fill(0);
    for (const layer of this.layers) {
      for (let p = 0; p < POINTS; p++) {
        const power = layer.typical[p] * layer.level ** 2 * layer.gain;
        layer.goal[p] = height(power);
        this.power[p] += power;
      }
    }
    for (let p = 0; p < POINTS; p++) this.mix[p] = height(this.power[p]);
  }
  /** The profiles of all layers that are heard right now. */
  profile(powers) {
    const dots = new Uint8Array(POINTS * 4), alone = new Uint8Array(POINTS * this.layers.length);
    this.power.fill(1e-12);
    const tint = Array.from({ length: POINTS }, () => [0, 0, 0]);
    for (const layer of this.layers) {
      for (let p = 0; p < POINTS; p++) {
        const power = powers[layer.index * POINTS + p];
        layer.goal[p] = height(power);
        alone[layer.index * POINTS + p] = 255 * Math.min(1, layer.goal[p]);
        this.power[p] += power;
        for (let c = 0; c < 3; c++) tint[p][c] += power * layer.color[c];
      }
    }
    for (let p = 0; p < POINTS; p++) {
      for (let c = 0; c < 3; c++) dots[4 * p + c] = (255 * tint[p][c]) / this.power[p];
      dots[4 * p + 3] = 255 * Math.min(1, height(this.power[p]));
    }
    if ((this.odd = !this.odd) || !this.gl || this.lost) return; // eleven rows per second
    const { gl } = this;
    this.row = (this.row + 1) % PAST;
    this.since = performance.now();
    gl.activeTexture(gl.TEXTURE2);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, this.row, POINTS, 1, gl.RGBA, gl.UNSIGNED_BYTE, dots);
    gl.activeTexture(gl.TEXTURE3);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, this.row, alone.length, 1, gl.RED, gl.UNSIGNED_BYTE, alone);
  }

  /** Single calls of birds and animals, creaking trees and breaking waves, as the engine reports them. */
  hear(calls) {
    const now = performance.now();
    for (const { layer: name, seconds, loud } of calls) {
      const layer = this.layers.find((l) => l.name === name);
      if (!layer || layer.group === "fire") continue;
      // a pond full of frogs would leave no room for the others
      if (this.calls.some((c) => c.layer === layer && now - c.start < 350)) continue;
      const top = layer.shape.indexOf(Math.max(...layer.shape));
      this.calls.push({ layer, start: now, seconds, loud: Math.min(1, 1.6 * loud), seed: Math.random(), at: Math.min(0.97, Math.max(0.03, (top + 7 * (Math.random() - 0.5)) / (POINTS - 1))) });
    }
  }

  /** The finished sound as it leaves the page. */
  listen(analyser) {
    const bins = analyser.frequencyBinCount, found = (this.found ??= new Float32Array(bins)), sums = (this.sums ??= new Float64Array(bins + 1));
    analyser.getFloatFrequencyData(found);
    // 2 / 0.305 undoes the analyser's window, 1.5 its mix of left and right
    for (let k = 0; k < bins; k++) sums[k + 1] = sums[k] + (found[k] > -150 ? 10 ** (found[k] / 10) * 9.8 : 0);
    const until = (pitch) => { const at = Math.min(bins - 1, (pitch * 2 * bins) / analyser.context.sampleRate + 0.5), k = Math.floor(at); return sums[k] + (sums[k + 1] - sums[k]) * (at - k); };
    const pitch = (p) => 35 * (12000 / 35) ** (p / (POINTS - 1)); // as in the engine
    for (let p = 0; p < POINTS; p++) this.mix[p] = height(until(pitch(p + 0.5)) - until(pitch(p - 0.5)));
  }

  /** Lightning: the very channel that the thunder is computed from. */
  flash({ distance, power, pan, inCloud, strokes, lines, light, delay, heard }) {
    if (heard) this.coming.push(performance.now() + 1000 * delay);
    if (!light) return;
    const close = 1 / (1 + distance / 3), x = 0.5 + 0.42 * pan;
    // three flickers per second at most, for the sake of people who can't stand more
    this.flashes.push({ x, close, inCloud, start: performance.now(), strokes: strokes.slice(0, 3), light: light * (0.55 + 0.45 * power) * (0.35 + 0.65 * close) });
    if (this.flashes.length > 3) this.flashes.shift();
    if (!this.gl || this.lost || inCloud) return;
    const W = 1024, H = 512, brush = (this.brush ??= new OffscreenCanvas(W, H).getContext("2d", { willReadFrequently: true }));
    const wide = this.canvas.clientWidth / (this.bottom * this.shore), high = Math.min(0.3, 0.36 / (1 + distance / 7)); // heights of the sky per km
    brush.globalCompositeOperation = "source-over";
    brush.fillStyle = "#000";
    brush.fillRect(0, 0, W, H);
    brush.globalCompositeOperation = "lighter";
    brush.lineJoin = brush.lineCap = "round";
    for (const { points, loud } of lines) {
      const path = new Path2D();
      points.forEach(([px, pz], i) => path[i ? "lineTo" : "moveTo"]((x + (px * high) / wide) * W, (pz * high + 0.02) * H));
      const thick = (loud === 1 ? 1 : 0.5) * (0.5 + 0.9 * close + 0.5 * power);
      for (const [width, glow] of [[26, 9], [13, 16], [6, 38]]) { brush.strokeStyle = `rgb(0 ${glow * (loud === 1 ? 1 : 0.55)} 0)`; brush.lineWidth = width * thick; brush.stroke(path); }
      brush.strokeStyle = `rgb(${loud === 1 ? 255 : 120} 0 0)`;
      brush.lineWidth = 1.5 * thick;
      brush.stroke(path);
    }
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, brush.canvas);
  }

  /** Light of the running flashes: position, sky, bolt, closeness. */
  shine(now) {
    let best = [0.5, 0, 0, 0];
    this.flashes = this.flashes.filter((f) => now - f.start < 2500);
    for (const { x, close, inCloud, start, strokes, light } of this.flashes) {
      const t = (now - start) / 1000;
      let glow = 0, bolt = 0;
      if (this.calm.matches) glow = 0.35 * Math.sin(Math.min(1, t / 1.6) * Math.PI) ** 2;
      else for (const [at, loud] of strokes) if (t >= at) { glow += 0.6 * loud * Math.exp(-(t - at) / 0.09) + 0.16 * loud * Math.exp(-(t - at) / 0.45); bolt = Math.max(bolt, loud * Math.exp(-(t - at) / 0.14)); }
      const sum = light * Math.min(0.9, glow);
      if (sum > best[1]) best = [x, sum, inCloud ? 0 : Math.min(1, light * 1.6 * bolt), close];
    }
    return best;
  }

  // ---- every frame ----
  /**
   * Draw the picture. It gets
   *   standing           the sounds that are heard, far to near, at most 12, each with `now` (48 heights, smoothed), `level`,
   *                      `presence`, `color`, `group` and `index`
   *   now, gone          time in ms, seconds since the last frame; `toward(s)` is the share of a way to go that takes s seconds
   *   W, H, high, scale  size of the canvas and height of its visible part in device pixels, device pixels per CSS pixel
   *   width, tall        size of the canvas in CSS pixels; `view.bottom` is the visible height and `view.title` the corner to keep free
   *   wind, rain, cloud  from 0 to 1, as set by the sliders
   *   blow, gust, blown  the wind at this moment: m/s, how much of it is a gust (0 to 1), how far it has blown (goes round at GRAIN)
   *   wet                the rain at this moment, from 0 to 1
   *   calls              single calls of the last seconds, oldest first, at most 10: { layer, at: pitch from 0 to 1, age, seconds,
   *                      loud and seed from 0 to 1 }. Shaders find them in `calls` and `callers`, the wind in `gusts`
   *   level(...names)    the highest level among groups or sounds
   */
  draw(now) {
    const gone = Math.min(0.1, (now - (this.before ?? now)) / 1000), toward = (seconds) => 1 - Math.exp(-gone / seconds);
    this.before = now;
    if (!this.calm.matches) this.time += gone;
    this.night += (this.target - this.night) * toward(0.9);
    this.alive += ((this.playing ? 1 : 0) - this.alive) * toward(1.2);
    const shown = this.layers.filter((l) => l.level > 0.004).sort((a, b) => b.level - a.level).slice(0, SOUNDS).map((l) => l.name);
    for (const layer of this.layers) layer.presence += ((shown.includes(layer.name) ? 1 : 0) - layer.presence) * toward(0.5);
    const standing = this.layers.filter((l) => l.presence > 0.01).slice(-SOUNDS), up = toward(0.09), fall = toward(0.55);
    for (const layer of standing) for (let p = 0; p < POINTS; p++) layer.now[p] += (layer.goal[p] - layer.now[p]) * (layer.goal[p] > layer.now[p] ? up : fall);
    const { gl, canvas } = this;
    if (!gl || this.lost) return;
    this.announce(now);
    const width = canvas.clientWidth, tall = canvas.clientHeight, most = (width < 700 ? 0.9e6 : 1.8e6) * this.quality;
    const scale = Math.min(devicePixelRatio, 2, Math.sqrt(most / (width * tall))), W = Math.round(width * scale), H = Math.round(tall * scale);
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W; canvas.height = H;
      gl.viewport(0, 0, W, H);
      this.picture.resize?.(W, H);
    }
    const level = (...names) => Math.max(...this.layers.filter((l) => names.includes(l.group) || names.includes(l.name)).map((l) => l.level * l.presence));
    const rain = this.ease("rain", Math.min(1, 1.1 * level("rain")), toward(1.2)), wind = this.ease("wind", level("wind") * this.strength, toward(1.2));
    const cloud = this.ease("cloud", Math.min(1, 0.10 + 0.55 * level("rain") + 0.75 * level("thunder")), toward(1.2));
    const still = this.calm.matches, blow = this.ease("blow", this.weather.wind, toward(still ? 3 : 0.35)), usual = this.ease("breeze", this.weather.wind, toward(20));
    const gust = Math.min(1, Math.max(0, (blow - usual) / (1.5 + 0.6 * usual))), wet = this.ease("wet", Math.min(1, this.weather.rain / 40), toward(0.8));
    if (!still) this.blown = ((this.blown ?? 0) + gone * (0.02 + 0.022 * Math.min(blow, 7))) % GRAIN;
    this.calls = this.calls.filter((c) => now - c.start < 1000 * (8 + c.seconds)).slice(-CALLS);
    for (const c of this.calls) c.age = Math.max(0, (now - c.start) / 1000);
    this.picture.draw({ standing, calls: still ? [] : this.calls, now, gone, toward, width, tall, W, H, scale, high: Math.min(tall, this.bottom) * scale, wind, rain: still ? 0 : rain, cloud, blow, gust, blown: this.blown ?? 0, wet: still ? 0 : wet, level, shine: this.shine(now) });
    if (now - this.tagged > 900) { this.tagged = now; this.tag(this.bare ? [] : standing); }
    this.pace(gone);
  }
  /** Fewer pixels when the device can't keep up. */
  pace(gone) {
    this.slow = 0.95 * this.slow + 0.05 * gone;
    if (this.slow > 0.06 && this.quality > 0.2) { this.quality *= 0.7; this.slow = 0.033; }
  }

  /** After a flash, count down to its thunder. */
  announce(now) {
    this.coming = this.playing ? this.coming.filter((due) => due > now + 500) : [];
    const layer = this.layers.find((l) => l.name === "thunder"), wait = Math.round((Math.min(...this.coming) - now) / 1000);
    const text = this.coming.length ? `Thunder in ${wait} s` : "Thunder";
    if (layer.label !== text) layer.tag.textContent = layer.label = text;
  }

  /**
   * Put the names near where the picture wants them, without covering each other or the title. A name rests for at least
   * four seconds and then glides, if nothing is in its way; only one that is far off for long fades out and comes back.
   */
  tag(standing) {
    const width = this.canvas.clientWidth, now = this.tagged, { title, bottom } = this, stage = `${width} ${Math.round(bottom)}`, settled = [], waiting = [];
    const same = stage === this.stage; // or everything is somewhere else
    this.stage = stage;
    const hide = (layer) => { layer.tag.style.opacity = 0; layer.named = null; };
    const fits = ({ x, y }, wide) => y > 12 && !(y < title.bottom + 8 && x - wide / 2 < title.right);
    const free = (from, to, wide, others) => fits(to, wide) && !others.some((other) => meet({ from: this.calm.matches ? to : from, to, wide }, other));
    const settle = ({ layer, wide, faint, before }, to, since) => {
      const { style } = layer.tag;
      settled.push({ from: before && !this.calm.matches ? before : to, to, wide });
      style.transition = before ? "" : "opacity .5s"; // what can't be seen needn't glide
      style.transform = `translate(${to.x.toFixed(1)}px, ${to.y.toFixed(1)}px) translate(-50%, -50%)`;
      style.opacity = faint ? 0.6 : 1;
      layer.named = { x: to.x, y: to.y, since };
    };
    for (const layer of this.layers) if (!standing.includes(layer)) hide(layer);
    for (const layer of [...standing].reverse()) {
      const spot = layer.presence > 0.5 && this.picture.spot(layer);
      if (!spot) { hide(layer); continue; }
      const wide = layer.label.length * 7.5 + 28, before = layer.named, x = Math.min(width - wide / 2 - 8, Math.max(wide / 2 + 8, spot.x));
      const goal = { x, y: fits({ x, y: spot.y }, wide) ? spot.y : title.bottom + 20 }; // below the title if that is in the way
      const name = { layer, wide, before, goal, faint: spot.faint, off: before && Math.hypot(before.x - x, before.y - goal.y) };
      if (before && (name.off < 40 || (same && now - before.since < 4000)) && free(before, before, wide, settled)) settle(name, before, before.since);
      else waiting.push(name);
    }
    waiting.forEach((name, n) => {
      const { wide, before, goal } = name, others = [...settled, ...waiting.slice(n + 1).filter((other) => other.before).map((other) => ({ from: other.before, to: other.before, wide: other.wide }))];
      for (let step = 0; step < 15; step++) {
        const to = { x: goal.x, y: goal.y + 10 * Math.ceil(step / 2) * (step % 2 ? -1 : 1) };
        if (free(before ?? to, to, wide, others)) return settle(name, to, now);
      }
      if (before && (name.off < 90 || now - before.since < 9000) && free(before, before, wide, settled)) settle(name, before, before.since);
      else hide(name.layer);
    });
  }
}
