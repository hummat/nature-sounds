// The landscape: every sound is a mountain ridge in the shape of its frequencies, the trees on the shore are the finished
// mix, and the lake holds what was heard in the last half minute. Low tones are on the left, high tones on the right.
const POINTS = 48, FINE = 512, RIDGES = 12, PAST = 320, TREES = 96, SHOWERS = 7, GRAIN = 256;
/** Loudness (power) as a height from 0 to 1. */
const height = (power) => Math.min(1.1, Math.max(0, (10 * Math.log10(power + 1e-12) + 74) / 46));

const VERTEX = `#version 300 es
in vec2 at; void main() { gl_Position = vec4(at, 0, 1); }`;

/** Two pictures: LAND is everything above the shoreline, WATER puts it on the screen and mirrors it in the lake. */
const SHARED = `#version 300 es
precision highp float;
precision highp int; // the dice for the drops need all 32 bits
uniform vec2 size;          // visible part in pixels
uniform float full, shore, scale; // canvas height, height of the shoreline from the top (0 to 1), device pixels per CSS pixel
uniform float time, night, wind, waves, rain, cloud, newest, trees, alive;
uniform vec4 flash;         // position, brightness of the sky, brightness of the bolt, closeness
uniform int count;
uniform vec4 ridge[${RIDGES}]; // colour, presence
uniform float stand[${RIDGES}]; // 0 far to 1 near
uniform vec3 ground;
uniform sampler2D heights, wood, past, bolt, sight, grain;
uniform vec4 lake;          // wind speed in m/s, how much of it is a gust (0 to 1), roughness from rain, how far the wind has pushed the water
uniform vec2 shower;        // share of places hit by a drop, how much the drops differ in size (mm)
uniform vec4 turn[${SHOWERS}]; // drops fall in turns, each time on a shifted grid: shift, age (0 to 1), number
out vec4 color;
const vec3 SPARK = vec3(.80, .84, 1.);

vec2 sunAt(float wide) { return vec2(.74 * wide, mix(.74, -.3, night)); }
vec2 moonAt(float wide) { return vec2((wide < 1.2 ? .87 : .76) * wide, mix(-.35, .78, night)); }
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
`;
const LAND = `${SHARED}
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

/** One row of conifers; how much of the pixel they cover. */
float forest(vec2 p, float unit, float edge) {
  float cover = 0., x = p.x * trees;
  for (float d = -2.; d <= 2.; d++) {
    float n = floor(x) + d;
    if (n < 0. || n >= trees) continue;
    float grow = hash(vec2(n, 3.)), tall = texelFetch(wood, ivec2(int(n), 0), 0).r;
    float t = p.y / tall;
    if (t < 0. || t > 1.) continue;
    float bend = wind * t * t * tall * (.05 * sin(time * (1.1 + grow) + n * .7) + .035);
    float off = (x - n - .3 - .4 * grow) / trees * unit - bend;
    float tier = t * (7. + 6. * grow) + .35 * sign(off), saw = fract(tier);
    float half_ = tall * (.085 + .05 * grow) * (1. - t) * (1.12 - .62 * saw) * (.8 + .4 * hash(vec2(n, floor(tier) + 9. * sign(off)))) + .0012;
    if (t < .035) half_ = tall * .010;
    cover = max(cover, 1. - smoothstep(-edge, edge, abs(off) - half_));
  }
  return cover;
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

/** Everything above the shoreline; p.x from 0 to 1, p.y in heights of the sky. Only what can be seen is worked out. */
vec3 land(vec2 p, float blur) {
  float wide = size.x / (size.y * shore), y = p.y, edge = blur / (size.y * shore);
  vec2 q = vec2(p.x * wide, y);
  vec3 haze = mix(sky(.02), vec3(.62, .68, .70) * mix(1., .28, night), .5 * cloud) + SPARK * flash.y * .10;
  // the shore and its trees
  vec3 bark = mix(vec3(.105, .165, .150), vec3(.018, .034, .036), night) + SPARK * flash.y * .03;
  bark = mix(bark, haze, .10 + .22 * exp(-y * 22.));
  float cover = max(y < .47 ? forest(vec2(p.x, y - .006), wide, edge * .8) : 0., smoothstep(edge, -edge, y - .013 - .007 * noise(vec2(q.x * 7., 1.))));
  if (cover > .99) return bark;
  // ridges, from the near one to the far one, until nothing shines through any more
  vec3 c = vec3(0); float open = 1.;
  for (int i = count - 1; i >= 0 && open > .01; i--) {
    vec4 rise = texture(heights, vec2((p.x * ${FINE - 1}. + .5) / ${FINE}., (float(i) + .5) / ${RIDGES}.)); // smooth crest, rough crest, loudness
    float inside = smoothstep(-edge, edge, rise.g - y) * smoothstep(0., .25, ridge[i].a);
    if (inside <= 0.) continue;
    float near = stand[i], slope = max(0., rise.r - y), h = rise.b;
    vec3 hue = ridge[i].rgb, body = mix(mix(haze, hue, mix(.50, .34, night)), hue * mix(.52, .24, night), .20 + .5 * near);
    // gullies run down from the crest and fade into the haze
    float gully = slope < .5 ? billow(vec2(q.x * 15. + float(i) * 11. + 2.5 * noise(vec2(q.x * 5., y * 5.)), y * 7. - float(i))) : .5;
    body *= 1. + (gully - .5) * mix(.34, .75, night) * exp(-slope * 7.);
    body = mix(body, haze * mix(1., .82, night), .8 * smoothstep(.0, .30, slope) * (1. - .4 * near));
    body += hue * mix(.06, .24, night) * exp(-slope * 22.) * (.3 + .7 * smoothstep(0., .3, h)); // light along the crest
    body += mix(hue, vec3(1), .3) * .55 * (1. - smoothstep(0., 2.2 * edge, rise.g - y)) * smoothstep(.02, .15, h);
    c += open * inside * body;
    open *= 1. - inside;
  }
  if (open > .01) c += open * heaven(p, wide, edge);
  // mist over the shore
  if (y < .3) c = mix(c, haze * mix(1.02, 1.10, night), exp(-y * 16.) * (.55 + .4 * noise(vec2(q.x * 2.4 - time * .03, y * 9. + time * .02))) * .7);
  return mix(c, bark, cover);
}

void main() {
  float above = shore * size.y, y = (above - full + gl_FragCoord.y) / above;
  color = vec4(land(vec2(gl_FragCoord.x / size.x, max(y, 0.)), 1.) + (hash(gl_FragCoord.xy + fract(time)) - .5) / 160., 1);
}`;

const WATER = `${SHARED}
/** Four smooth random patterns at once; they repeat after ${GRAIN} steps, so the water can drift for hours without a jump. */
vec4 swirl(vec2 p) { vec2 i = floor(p), f = fract(p); return texture(grain, (i + .5 + f * f * (3. - 2. * f)) / ${GRAIN}.); }

/** Falling streaks; each ends at the water, up to deep heights of the sky below the shoreline. */
float drops(vec2 p, float grid, float speed, float n, float deep) {
  float under = p.y - 1.;
  p.x -= p.y * (.03 + .16 * wind); // y points down; the wind blows to the right, like in the trees
  vec2 cell = vec2(p.x * grid, p.y * grid * .10 - time * speed + 13. * hash(vec2(floor(p.x * grid), n)));
  float seed = hash(floor(cell) + n), on = step(1. - .75 * rain, seed), x = fract(cell.x) - .5, y = 1. - fract(cell.y);
  return on * smoothstep(.09, .0, abs(x)) * smoothstep(0., .2, y) * smoothstep(.75, .3, y) * step(under, deep * fract(seed * 37.));
}

uvec3 scramble(uvec3 v) {
  v = v * 1664525u + 1013904223u; v += v.yzx * v.zxy; v ^= v >> 16; return v + v.yzx * v.zxy;
}
/** Rings of the drops: tilt of the surface, crest, splash. side and v count from the vanishing point, fine is the size of a pixel, across and along the view. */
vec3 rings(float side, float v, vec2 fine) {
  vec3 sum = vec3(0);
  for (int k = 0; k < ${SHOWERS}; k++) {
    float grid = 1.4 + .42 * float(k);
    // rows get lower towards the shore, with all places in a row equally far away
    float y = 2.6 * grid * log(v) + turn[k].y, row = floor(y), away = exp((row + .5 - turn[k].y) / (2.6 * grid));
    vec2 q = vec2(side / away * grid + turn[k].x + .618 * row, y); ivec2 id = ivec2(floor(q));
    uvec3 dice = scramble(uvec3(id, int(turn[k].w) * 8 + k));
    vec3 one = vec3(dice >> 16) / 65536., two = vec3(dice & 65535u) / 65536.;
    float on = clamp((shower.x - one.x) * 8., 0., 1.), t = turn[k].z * 1.6 - .6 * one.y; // not all at the same moment
    if (on <= 0. || t <= 0. || t >= 1.) continue;
    float drop = 1. - shower.y * log(1. - two.x); // mm; big ones are rarer
    float reach = min(.3, (.035 + .075 * drop) * grid); // smaller than half a cell, or the grid would show
    vec2 flatter = vec2(1., 1. + .115 / away), room = reach / flatter; // in the distance
    vec2 seen = (fract(q) - mix(room, 1. - room, vec2(one.z, two.y))) * flatter / grid;
    float d = length(seen), r = reach / grid * t, thin = .008 + .003 * drop;
    float pixel = d > 0. ? length(seen * fine) / d : fine.x, broad = max(thin, .8 * pixel), e = (d - r) / broad, f = (d - .55 * r) / broad;
    float fade = on * (1. - t * t) * smoothstep(1., .6, t) * min(1.4, .45 + .35 * drop) * sqrt(thin / broad), ring = exp(-e * e);
    sum.x += fade * e * ring * seen.y / max(d, .001);
    sum.y += fade * (ring - .55 * exp(-(e + 1.6) * (e + 1.6)) + .5 * exp(-f * f));
    if (drop > 2. && t < .4) { // a little column of water jumps up
      float up = .028 * drop * sin(t * 7.85), high = -seen.y / 2.6; // the view is flat, so height counts more than depth
      sum.z += on * smoothstep(.012 + fine.x, .004, abs(seen.x)) * smoothstep(up + .01, up - .01, high) * smoothstep(-.012, .0, high);
    }
  }
  return sum;
}

/** The lake; depth from 0 at the shoreline to 1 at the bottom. */
vec3 water(float x, float depth, float above) {
  float tall = size.y - above, near = 1. - depth, wide = size.x / above, v = depth + .10; // the horizon lies behind the shore
  // a place on the water: everything shrinks and flattens with the distance
  vec2 at = vec2((x - .5) * size.x / tall / v, 2.6 * log(v) - .3 / v), fine = vec2(1., 2.6 + .3 / v) / (v * tall);
  // gusts are patches that drift to the right
  float drift = lake.w, spot = .65 * swirl(at * vec2(.5, 1.1) - vec2(drift, 0)).r + .35 * swirl(at * vec2(1.5, 3.) - vec2(2. * drift, 7)).g;
  float gust = smoothstep(.62 - .5 * lake.y, .86 - .45 * lake.y, spot) * (.5 + .5 * lake.y), blow = lake.x * (.85 + .4 * gust);
  // mean square slope after Cox and Munk (1954), for clean water; below about 1 m/s no ripples form
  float slopes = (.003 + .00512 * blow) * smoothstep(.4, 2.5, blow) + lake.z, rough = sqrt(slopes);
  vec4 small = swirl(at * vec2(13., 26.) - vec2(6. * drift, time * .5)), large = swirl(at * vec2(5., 10.) - vec2(3. * drift, time * .3));
  float a = large.r - .5, b = small.r - .5, ripple = smoothstep(.0, .16, rough);
  // strong wind heaps the ripples up to short waves with a light and a dark side
  float storm = smoothstep(4., 14., blow), chop = storm * (.6 * swirl(at * vec2(1.7, 5.) - vec2(2. * drift, time * .2)).a + .4 * large.a - .5);
  vec3 drop = shower.x > 0. ? rings(at.x * v, v, fine) : vec3(0);
  float swell = waves * (swirl(at * vec2(.8, 3.) + vec2(0, time * .35)).b - .5);
  float slope = rough * (.8 * a * smoothstep(1., 6., blow) + b + 2. * chop) + .10 * swell + .10 * drop.x;
  // each slope mirrors another part of the sky, and those too small to see blur it; tilted towards the viewer they show more of the higher, darker sky
  float mirror = depth * tall / above, spread = .55 * rough;
  mirror += .9 * slope + .45 * spread;
  float level = log2(max(1., .35 * spread * above));
  vec3 c = vec3(0);
  for (float k = -2.; k <= 2.; k++) {
    float up = clamp(abs(mirror + .7 * k * spread), .002, .98);
    c += textureLod(sight, vec2(x + rough * b * .10 * v, 1. - (1. - up) * above / full), level).rgb * (k == 0. ? .30 : abs(k) == 1. ? .235 : .115);
  }
  c *= mix(.92, .78, night);
  vec3 deep = mix(ground, mix(vec3(.50, .63, .64), vec3(.045, .095, .115), night), near);
  c = mix(c, deep, (.10 + .60 * smoothstep(.05, .85, depth)) * mix(.55, 1., ripple));
  // sparkle: the share of ripples tilted just so that they mirror the sun or the moon
  vec2 lamp = mix(sunAt(wide), moonAt(wide), night), tilt = vec2((x * wide - lamp.x) / v * 2.2, lamp.y - depth * tall / above) * above / (4.4 * tall);
  float share = exp(-dot(tilt, tilt) / max(slopes, .001)) * min(1., .012 / max(slopes, .001)) * ripple * (1. - .8 * cloud);
  c += mix(vec3(1., .93, .78), vec3(.72, .78, .74), night) * share * smoothstep(.80 - .35 * share, .98 - .25 * share, .5 * small.g + .5 * large.g + .25 * b) * 1.1;
  // the past drifts towards the viewer, as light on the ripples
  float back = pow(depth, .82), row = newest - back * ${PAST - 6}.;
  vec4 sound = texture(past, vec2((clamp(x + slope * .10, 0., 1.) * ${POINTS - 1}. + .5) / ${POINTS}., fract((row + .5) / ${PAST}.)));
  float glint = smoothstep(.30, .85, .5 + ripple * (.35 * a + .45 * b) + .8 * chop + .55 * (sound.a - .35));
  float loud = smoothstep(.12, .95, sound.a) * alive * smoothstep(0., .03, depth) * smoothstep(1., .72, depth) * (1. - .75 * smoothstep(.045, .08, slopes));
  vec3 tint = sound.rgb / max(.001, max(sound.r, max(sound.g, sound.b)));
  c = mix(c, night > .5 ? c + tint * (.13 + .55 * glint) * loud : c * mix(vec3(1), tint, .42 * loud) + (.35 + tint * .4) * .34 * glint * loud, smoothstep(0., .1, abs(night - .5)));
  // steeper water shows less sky: gusts and the far sides of waves are dark
  c *= 1. - mix(.34, .45, night) * gust * smoothstep(.8, 3.5, blow) - .16 * storm + .85 * chop;
  // foam covers a share that grows with the wind speed to the power of 3.4 (Monahan and O'Muircheartaigh 1980)
  float foam = min(.12, 3.84e-6 * pow(blow, 3.41));
  c = mix(c, mix(vec3(.93, .95, .93), vec3(.34, .42, .45), night), .8 * smoothstep(0., .10, .55 * swirl(at * vec2(4., 24.) - vec2(3. * drift, 5)).b + .45 * small.b + .5 * chop - .82 + 2.6 * foam) * step(.001, foam));
  c += mix(vec3(.31, .31, .28), vec3(.27, .33, .35), night) * drop.y;
  c = mix(c, mix(vec3(.97), vec3(.55, .65, .69), night), .8 * min(1., drop.z));
  return mix(c, ground, smoothstep(.62, 1., depth));
}

void main() {
  float down = full - gl_FragCoord.y;
  if (down > size.y) { color = vec4(ground, 1); return; }
  float above = shore * size.y, x = gl_FragCoord.x / size.x;
  vec3 c = down <= above ? texelFetch(sight, ivec2(gl_FragCoord.xy), 0).rgb
    : water(x, (down - above) / (size.y - above), above) + (hash(gl_FragCoord.xy + fract(time)) - .5) / 160.;
  if (rain > .02 && down < 1.4 * above) {
    vec2 p = vec2(x * size.x, down) / above;
    float fall = drops(p, 46., 2.2, 1., .15) * .55 + drops(p + vec2(3.1, 0), 80., 1.7, 2., .05) * .35;
    c = mix(c, mix(vec3(.96), vec3(.62, .72, .78), night), fall * .42 * smoothstep(0., .3, rain));
  }
  color = vec4(c, 1);
}`;

/** Smooth random curve through a new value at every whole `x`. */
function rolling(x, seed) {
  const n = Math.floor(x), t = x - n, at = (i) => { const v = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453; return v - Math.floor(v); };
  return at(n) + (at(n + 1) - at(n)) * t * t * (3 - 2 * t);
}

class View {
  /** `layers`: name, label and colour ([r, g, b] from 0 to 1) of each sound in the order of the profiles; `typical`: dB at full level. */
  constructor(canvas, labels, layers, typical) {
    Object.assign(this, { canvas, labels, time: 0, night: 0, target: 0, drift: 0, bottom: innerHeight, title: { bottom: 0, right: 0 }, shore: 0.62, room: 0.42, ground: [0, 0, 0], alive: 0, playing: false, row: 0, quality: 1, slow: 0, flashes: [], coming: [], calm: matchMedia("(prefers-reduced-motion: reduce)") });
    // far to near
    const order = ["storm", "wind", "rain", "water", "fire", "birds", "animals"];
    this.layers = layers.map((layer, index) => ({ ...layer, index, level: 0, presence: 0, foot: 0, depth: 0, typical: typical[layer.name].map((db) => 10 ** (db / 10)), shape: typical[layer.name].map((db) => height(10 ** (db / 10) * 0.5)), goal: new Float32Array(POINTS), now: new Float32Array(POINTS) }))
      .sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
    for (const layer of this.layers) {
      layer.tag = document.createElement("span");
      layer.tag.textContent = layer.label;
      layer.tag.style.setProperty("--hue", `var(--${layer.group})`);
      labels.append(layer.tag);
    }
    this.mix = new Float32Array(POINTS); // heights of the finished sound
    this.power = new Float32Array(POINTS);
    this.crests = new Float32Array(4 * FINE * RIDGES); // smooth crest, rough crest, loudness, unused
    this.wood = new Float32Array(TREES);
    this.tall = Float32Array.from({ length: TREES }, () => 0);
    this.spread = Float32Array.from({ length: TREES }, (_, n) => 0.55 + 0.6 * (Math.sin(n * 12.9898) * 43758.5453 % 1 + 1) % 1);
    const gl = (this.gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "low-power" }));
    if (!gl) return;
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener("webglcontextrestored", () => { this.lost = false; this.setup(); });
    this.setup();
  }
  setup() {
    const { gl } = this;
    this.passes = [LAND, WATER].map((fragment) => {
      const program = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
      }
      gl.bindAttribLocation(program, 0, "at");
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || gl.getAttachedShaders(program).map((s) => gl.getShaderInfoLog(s)).join("\n"));
      return { program, uniforms: new Proxy({}, { get: (known, name) => (known[name] ??= gl.getUniformLocation(program, name)) }) };
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const texture = (unit, name, inner, width, tall, format, type, filter, wrap = gl.CLAMP_TO_EDGE, data = null) => {
      const made = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, made);
      gl.texImage2D(gl.TEXTURE_2D, 0, inner, width, tall, 0, format, type, data);
      for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      for (const { program, uniforms } of this.passes) { gl.useProgram(program); gl.uniform1i(uniforms[name], unit); }
      return made;
    };
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    texture(0, "heights", gl.RGBA16F, FINE, RIDGES, gl.RGBA, gl.FLOAT, gl.LINEAR);
    texture(1, "wood", gl.R16F, TREES, 1, gl.RED, gl.FLOAT, gl.NEAREST);
    texture(2, "past", gl.RGBA8, POINTS, PAST, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR, gl.REPEAT);
    texture(3, "bolt", gl.RGBA8, 1024, 512, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    texture(4, "grain", gl.RGBA8, GRAIN, GRAIN, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR, gl.REPEAT, Uint8Array.from({ length: 4 * GRAIN * GRAIN }, () => 256 * Math.random()));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    // the land as the lake sees it, with smaller and smaller copies for blurred reflections; it gets its size in draw()
    this.seen = texture(5, "sight", gl.RGBA8, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 6); // 64 pixels in one are the most any wind asks for
    this.sight = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sight);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.seen, 0);
    this.canvas.width = 0;
  }

  /** Levels from the sliders decide which ridges exist; without sound they show their typical shape. */
  levels(values) {
    for (const layer of this.layers) {
      layer.level = values[layer.name];
      layer.gain = layer.steady ? 10 ** (values.background / 10) : 1; // only how high a ridge is; which ones stand and the weather don't depend on it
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
    const dots = new Uint8Array(POINTS * 4);
    this.power.fill(1e-12);
    const tint = Array.from({ length: POINTS }, () => [0, 0, 0]);
    for (const layer of this.layers) {
      for (let p = 0; p < POINTS; p++) {
        const power = powers[layer.index * POINTS + p];
        layer.goal[p] = height(power);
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
  }

  /** The finished sound as it leaves the page, for the trees. */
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
    gl.activeTexture(gl.TEXTURE3);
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

  /** `bottom`: visible height in CSS pixels. */
  draw(now) {
    const gone = Math.min(0.1, (now - (this.before ?? now)) / 1000), toward = (seconds) => 1 - Math.exp(-gone / seconds);
    this.before = now;
    if (!this.calm.matches) this.time += gone;
    this.night += (this.target - this.night) * toward(0.9);
    this.alive += ((this.playing ? 1 : 0) - this.alive) * toward(1.2);
    // which ridges stand, and where
    const shown = this.layers.filter((l) => l.level > 0.004).sort((a, b) => b.level - a.level).slice(0, RIDGES).map((l) => l.name);
    for (const layer of this.layers) layer.presence += ((shown.includes(layer.name) ? 1 : 0) - layer.presence) * toward(0.5);
    const standing = this.layers.filter((l) => l.presence > 0.01).slice(-RIDGES);
    const { canvas } = this;
    if (this.wide !== canvas.clientWidth) { this.wide = canvas.clientWidth; this.terrain(this.wide / (0.57 * canvas.clientHeight)); }
    const up = toward(0.09), fall = toward(0.55);
    standing.forEach((layer, n) => {
      const near = standing.length > 1 ? n / (standing.length - 1) : 0.6, foot = 0.05 + (canvas.clientWidth < 700 ? 0.14 : 0.24) * (1 - near) * Math.min(1, standing.length / 5);
      const settle = layer.presence < 0.1 ? 1 : toward(0.5);
      layer.foot += (foot - layer.foot) * settle;
      layer.depth += (near - layer.depth) * settle;
      for (let p = 0; p < POINTS; p++) layer.now[p] += (layer.goal[p] - layer.now[p]) * (layer.goal[p] > layer.now[p] ? up : fall);
      this.rise(layer, 4 * FINE * n);
    });
    const { gl, uniforms: u } = this;
    if (!gl || this.lost) return;
    this.announce(now);
    if (now - (this.tagged ?? -1e9) > 900) { this.tagged = now; this.tag(standing); }
    const width = canvas.clientWidth, tall = canvas.clientHeight, most = (width < 700 ? 0.9e6 : 1.8e6) * this.quality;
    const scale = Math.min(devicePixelRatio, 2, Math.sqrt(most / (width * tall)));
    const W = Math.round(width * scale), H = Math.round(tall * scale);
    if (canvas.width !== W || canvas.height !== H) { 
      canvas.width = W; canvas.height = H;
      gl.viewport(0, 0, W, H);
      gl.activeTexture(gl.TEXTURE5);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    const trees = Math.min(TREES, Math.max(30, Math.round(width / 17)));
    for (let n = 0; n < trees; n++) {
      const at = ((n + 0.5) / trees) * (POINTS - 1), k = Math.floor(at), h = this.mix[k] + (this.mix[Math.min(POINTS - 1, k + 1)] - this.mix[k]) * (at - k);
      const goal = 0.026 + 0.030 * this.spread[n] + 0.29 * h * this.spread[n] ** 0.8;
      this.tall[n] += (goal - this.tall[n]) * (goal > this.tall[n] ? toward(0.07) : toward(0.35));
      this.wood[n] = this.tall[n];
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, FINE, RIDGES, gl.RGBA, gl.FLOAT, this.crests);
    gl.activeTexture(gl.TEXTURE1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TREES, 1, gl.RED, gl.FLOAT, this.wood);
    const level = (...names) => Math.max(...this.layers.filter((l) => names.includes(l.group) || names.includes(l.name)).map((l) => l.level * l.presence));
    const ease = (key, goal) => (this[key] = (this[key] ?? goal) + (goal - (this[key] ?? goal)) * toward(1.2));
    const rain = ease("rain", Math.min(1, 1.1 * level("rain"))), blow = ease("blow", level("wind") * this.strength), surf = ease("surf", level("swell", "breakers"));
    const cloud = ease("cloud", Math.min(1, 0.10 + 0.55 * level("rain") + 0.75 * level("thunder")));
    const [place, glow, bolt, close] = this.shine(now), high = Math.min(tall, this.bottom) * scale;
    const { lake, turns } = this.ruffle(gone);
    const colours = standing.flatMap((l) => [...l.color, l.presence]), depths = standing.map((l) => l.depth);
    for (const { program, uniforms: u } of this.passes) {
      gl.useProgram(program);
      gl.uniform2f(u.size, W, high);
      gl.uniform1f(u.full, H);
      gl.uniform1f(u.shore, this.shore);
      gl.uniform1f(u.time, this.time);
      gl.uniform1f(u.night, this.night);
      gl.uniform1f(u.wind, blow);
      gl.uniform1f(u.waves, surf);
      gl.uniform1f(u.rain, this.calm.matches ? 0 : rain);
      gl.uniform1f(u.cloud, cloud);
      gl.uniform1f(u.newest, this.row + Math.min(1, (now - (this.since ?? now)) / 93) - 1);
      gl.uniform1f(u.trees, trees);
      gl.uniform1f(u.alive, this.alive);
      gl.uniform4f(u.flash, place, glow * (0.4 + 0.6 * this.night), bolt, close); // daylight outshines it
      gl.uniform3f(u.ground, ...this.ground);
      gl.uniform4f(u.lake, ...lake);
      gl.uniform2f(u.shower, ...this.shower);
      gl.uniform4fv(u["turn[0]"], turns);
      gl.uniform1i(u.count, standing.length);
      if (standing.length) gl.uniform4fv(u["ridge[0]"], colours);
      if (standing.length) gl.uniform1fv(u["stand[0]"], depths);
      const land = program === this.passes[0].program;
      gl.bindFramebuffer(gl.FRAMEBUFFER, land ? this.sight : null);
      if (land) { // the sky and a strip below the shoreline, which the smaller copies mix in
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(0, Math.max(0, Math.floor(H - high * this.shore - 64)), W, H);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (land) {
        gl.disable(gl.SCISSOR_TEST);
        gl.activeTexture(gl.TEXTURE5);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
    }
    this.pace(gone);
  }
  /** What wind and rain do to the lake at this moment. */
  ruffle(gone) {
    const { wind, rain } = this.weather, still = this.calm.matches, ease = (key, goal, seconds) => (this[key] = (this[key] ?? goal) + (goal - (this[key] ?? goal)) * (1 - Math.exp(-gone / seconds)));
    const speed = ease("speed", wind, still ? 3 : 0.3), usual = ease("usual", wind, 20), fall = ease("fall", rain, 1);
    if (!still) this.drift = (this.drift + gone * (0.02 + 0.022 * speed)) % GRAIN;
    // Marshall and Palmer (1948): drops get rarer with their size (mm), by this factor per mm; only those above 1 mm make rings one can see
    const rarer = 4.1 * Math.max(fall, 1e-3) ** -0.21;
    this.shower = [Math.min(1, 6 * Math.exp(-rarer)), 1 / rarer];
    const turns = Array.from({ length: SHOWERS }, (_, k) => {
      const at = 0.75 * this.time + k / SHOWERS, n = Math.floor(at);
      return [(0.755 * n + 0.41 * k) % 1, (0.57 * n + 0.29 * k) % 1, at - n, n];
    }).flat();
    return { lake: [speed, Math.min(1, Math.max(0, (speed - usual) / (1.5 + 0.6 * usual))), 0.0006 * fall, this.drift], turns };
  }
  /** The crest of a ridge: a curve through the loudness of its pitches on rolling land, plus some rock. */
  rise({ index, foot, presence, now, ground }, start) {
    const { crests, room } = this;
    for (let i = 0; i < FINE; i++) {
      const at = (i / (FINE - 1)) * (POINTS - 1), k = Math.min(POINTS - 2, Math.floor(at)), t = at - k;
      const a = now[Math.max(0, k - 1)], b = now[k], c = now[k + 1], d = now[Math.min(POINTS - 1, k + 2)];
      const h = presence * Math.max(0, b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))), up = Math.min(1, h / 0.3);
      const smooth = foot * (0.45 + 0.55 * up * up * (3 - 2 * up)) + ground[2 * i] + h * room, n = start + 4 * i;
      crests[n] = smooth;
      crests[n + 1] = smooth + ground[2 * i + 1] * (0.3 + h);
      crests[n + 2] = h;
    }
  }
  /** The land itself keeps its shape on every screen width. */
  terrain(wide) {
    for (const layer of this.layers) {
      layer.ground = Float32Array.from({ length: 2 * FINE }, (_, n) => {
        const x = ((n >> 1) / FINE) * wide, seed = layer.index;
        return n % 2 ? 0.010 * (rolling(60 * x, seed) - 0.5) + 0.006 * (rolling(170 * x, seed + 50) - 0.5) : 0.022 * rolling(3.1 * x, seed + 7) + 0.010 * rolling(9 * x, seed + 20);
      });
    }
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

  /** Put the names at the highest point of their ridge, without covering each other. */
  tag(standing) {
    const width = this.canvas.clientWidth, sky = this.bottom * this.shore, placed = [];
    for (const layer of this.layers) if (!standing.includes(layer)) layer.tag.style.opacity = 0;
    for (const layer of [...standing].reverse()) {
      let top = 3;
      for (let p = 3; p < POINTS - 4; p++) if (layer.now[p] > layer.now[top] + (p === layer.peak ? -0.04 : 0)) top = p; // stay on the same peak if in doubt
      layer.peak = top;
      const wide = layer.label.length * 7.5 + 28, x = Math.min(width - wide / 2 - 8, Math.max(wide / 2 + 8, (top / (POINTS - 1)) * width));
      let y = sky * (1 - layer.foot - this.room * layer.now[top] * layer.presence) - 16;
      const under = y < this.title.bottom + 8 && x - wide / 2 < this.title.right; // the title covers the crest: the name moves down into the hill
      if (under) y = this.title.bottom + 20;
      for (let turn = 0; turn < placed.length; turn++) for (const other of placed) if (Math.abs(other.x - x) < (other.wide + wide) / 2 && Math.abs(other.y - y) < 19) y = other.y + (under ? 19.5 : -19.5);
      placed.push({ x, y, wide });
      layer.tag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      layer.tag.style.opacity = layer.presence > 0.5 && y > 12 && !(y < this.title.bottom + 8 && x - wide / 2 < this.title.right) ? 1 : 0;
    }
  }
}
