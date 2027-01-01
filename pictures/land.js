// Receding land: a view from high up over ridge behind ridge. The front ridge is what is heard now, every ridge behind it is
// some seconds older, back to half a minute ago at the horizon. Low tones are on the left, high tones on the right. Steady
// sounds make the land, calls of birds and animals stand on it as peaks in their own colour.
{
const RIDGES = 13, STEP = 2.4; // seconds from one ridge to the next
const FINE = 384, ASIDE = 0.4; // points of a crest, and how far it goes on beside the picture on both sides, in widths of the picture
const STEADY = 0.66, CALL = 0.72; // share of the height for land and for calls
const COLUMNS = 192; // into which the picture is cut to find out what can be seen
const TWIGS = 2048, TREE = 0.024; // points of the row of trees, height of a tree in front in heights of the picture
const WOOD = 1024, ROWS = 36, HIGH = ROWS / 1.8; // a piece of wood that repeats: points across, rows of trees, height in trees
const GROUPS = ["storm", "wind", "rain", "water", "fire", "birds", "animals"], CALLS = 5; // from the sixth on they are calls
const KINDS = GROUPS.length;
const PATCH = 64; // points of the mist around the names, across and down

/** Sun, moon and air. */
const LIGHT = `${COMMON}
vec2 lowSun(float wide) { return vec2(.74 * wide, mix(.17, -.3, night)); }
vec2 lowMoon(float wide) { return vec2(.77 * wide, mix(-.3, wide < 1.2 ? .2 : .32, night)); } // on a phone below the title
uniform float skyline;       // height of the horizon; heights count from 0 at the bottom to 1 at the top of the visible part
/** The air is cool and takes its warmth from the sun, or a pale light from the moon. */
vec3 airAt(vec2 p) {
  float side = size.x / size.y / shore;
  vec2 lamp = mix(lowSun(side), lowMoon(side), night);
  float glow = exp(-length((vec2(p.x * side, max((p.y - skyline) / shore, -.3)) - lamp) * vec2(1., 1.3)) * 2.1) * (1. - .7 * cloud);
  vec3 clear = mix(mix(vec3(.80, .855, .855), vec3(1.10, .92, .68), min(1., 1.25 * glow)), mix(vec3(.165, .255, .30), vec3(.41, .51, .54), glow), night);
  return mix(clear, mix(vec3(.66, .71, .73), vec3(.16, .21, .255), night), .6 * cloud);
}
/** Lightning in the air. */
vec3 spark(vec2 p) {
  if (flash.y < .002) return vec3(0);
  float beside = (p.x - flash.x) * size.x / size.y / shore;
  return SPARK * flash.y * (.10 + .30 * exp(-beside * beside * 2.));
}`;

/** Sky and ridges are strips of the picture from left to right, each only where it can be seen. */
const STRIPS = `${LIGHT}
in float at;                 // height, see skyline
uniform vec4 lie[${RIDGES}], away[${RIDGES}]; // front to back, see LAND
uniform float less;          // lod of the front ridge
flat out vec4 lies, far;
flat out int front;
flat out float lod;          // which smaller copy of the trees fits the pixels
out vec3 air, bolts;         // light of the air, and of lightning in it
void main() {
  int k = min(gl_VertexID / ${2 * COLUMNS + 2}, ${RIDGES - 1}), column = gl_VertexID % ${2 * COLUMNS + 2} / 2;
  lies = lie[k]; far = away[k]; front = int(k == 0); lod = less - log2(lies.z);
  vec2 p = vec2(float(column) / ${COLUMNS}., at);
  air = airAt(p); bolts = spark(p);
  gl_Position = vec4(2. * p.x - 1., 1. - 2. * (1. - at) * size.y / full, 0, 1);
}`;

/** What the sky and the ridges share. */
const AIR = `${LIGHT}
#define sunAt lowSun
#define moonAt lowMoon
${SKY}
uniform float low;           // foot of the front ridge
uniform vec3 beam;           // moonlight through the clouds: strength, height it comes from, lean
uniform sampler2D relief;    // light on spurs and gullies, patches, mist

vec2 place() { return vec2(gl_FragCoord.x / size.x, 1. - (full - gl_FragCoord.y) / size.y); }
/** At night the moon shines through a gap in heavy clouds: a shaft that widens downwards and wanders slowly over the land. */
float shaft(vec2 p) {
  float fall = beam.y - p.y, off = (p.x - .77 + fall * beam.z) / (.035 + .42 * max(fall, 0.));
  return beam.x < .01 || fall <= 0. ? 0. : beam.x * exp(-off * off) * min(1., 20. * fall) * smoothstep(.12, .36, p.y);
}
/** What lies before everything: the page below. */
vec3 before(vec3 c, vec2 p) {
  return mix(c, ground, smoothstep(low + .02, .0, p.y)) + (hash(gl_FragCoord.xy + fract(time)) - .5) / 160.;
}
`;

const HEAVEN = `${AIR}
void main() {
  vec2 p = place();
  float y = max((p.y - skyline) / shore, 0.);
  vec3 air = airAt(p) + spark(p);
  float side = size.x / size.y / shore, off = length(vec2(p.x * side, y) - lowMoon(side));
  vec3 c = mix(heaven(vec2(p.x, y), side, .75 / size.y / shore), air, exp(-mix(5., 3.5, night) * y));
  c = mix(c, air, .15 * rain);
  if (beam.x > .01) c += beam.x * vec3(.50, .58, .60) * (.9 * smoothstep(.0405, .039, off) + .34 * exp(-off * 9.) + .16 * exp(-off * 3.)) + vec3(.13, .165, .175) * shaft(p);
  color = vec4(before(c, p), 1);
}`;

const LAND = `${AIR}
flat in vec4 lies; // foot, size, width, shift to the right
flat in vec4 far;  // row in the textures, haze (0 to 1), height of the trees, age in ridges
flat in int front; // 1 for the front ridge
flat in float lod;
in vec3 air, bolts;
uniform int hills;           // steady sounds
uniform vec4 stain[${SOUNDS}]; // their colour and presence
uniform sampler2D crests;    // one row per ridge: height of the land, height of the calls on it, how dense the trees are, slope to the right
uniform sampler2D paint;     // two rows per ridge: colour of the land, colour of the calls
uniform sampler2D twigs;     // the top of a row of conifers
uniform sampler2D fields;    // height of every steady sound alone in the front ridge, four in a row
uniform sampler2D wood;      // light on a wood seen from above
uniform sampler2D breath;    // around the names: mist by day, shade at night

vec4 along(sampler2D rows, float u, float row, float all) { return textureLod(rows, vec2((u + ${ASIDE}) / ${1 + 2 * ASIDE}, (row + .5) / all), 0.); }
vec3 hueAt(float u, float row) { return textureLod(paint, vec2((clamp(u, 0., 1.) * ${POINTS - 1}. + .5) / ${POINTS}., (row + .5) / ${2 * RIDGES}.), 0.).rgb; }

void main() {
  vec2 p = place();
  float wide = size.x / size.y, edge = .75 / size.y, foot = lies.x, tall = lies.y, row = far.x, tree = far.z;
  float u = (p.x - lies.w) / lies.z, x = u * wide;
  vec4 h = along(crests, u, row, ${RIDGES}.);
  float land = foot + tall * h.r, deep = land + tall * h.g - p.y; // below the crest
  float inside = deep > edge ? 1. : smoothstep(-edge, edge, deep + tree * h.b * textureLod(twigs, vec2(x, .5), lod).r);
  if (inside <= 0.) { color = vec4(0); return; }

  float s = deep / tall, call = smoothstep(.02, .16, h.g) * smoothstep(-.06 - .30 * h.g, .45 * h.g, (p.y - land) / tall);
  vec3 hue = hueAt(u, 2. * row);
  if (call > 0.) hue = mix(hue, hueAt(u, 2. * row + 1.), call);
  // quiet sounds are lower hills before the front ridge; each place has the colour of the hills right above it
  float below = deep;
  if (front == 1) {
    float weight = exp(-90. * max(deep, 0.)), crown = deep > 0. ? tree * h.b * textureLod(twigs, vec2(x + .377, .5), lod).r : 0.;
    vec3 mixed = hue * weight;
    for (int i = 0; i < hills; i += 4) {
      vec4 own = along(fields, u, float(i / 4), ${SOUNDS / 4}.), under = foot + tall * own - p.y, seen = smoothstep(0., 2. * edge, under + crown);
      vec4 share = seen * exp(-90. * max(under, 0.));
      for (int j = 0; j < 4 && i + j < hills; j++) {
        vec4 one = stain[i + j];
        mixed += share[j] * one.a * one.rgb; weight += share[j] * one.a;
        below = mix(below, min(below, under[j] + crown), seen[j]);
      }
    }
    hue = mixed / weight;
  }

  // light comes from the right: that flank of a peak is lit, and so are the spurs that run down from the crest
  vec4 rock = textureLod(relief, vec2(x * .875, s * .275 + far.w * .06), 0.);
  float lean = h.a * tall / wide, lit = clamp(.42 + .6 * lean / (1. + abs(lean)) * exp(-4. * max(s, 0.)) + 1.2 * (rock.r - .5), 0., 1.);
  hue *= .82 + .36 * rock.g;
  float storm = rain * night; // wet land is darker, and its crests shine
  vec3 dark = hue * mix(.42, .23 - .12 * storm, night), bright = mix(hue * 1.12 + vec3(.16, .10, .01), hue * (.62 - .24 * storm) + vec3(.015, .03, .045), night);
  vec3 body = mix(dark, bright, lit);
  float fine = tree / ${TREE}, crowns = .38; // trees are seen one by one only in front
  if (fine > .35) { crowns = mix(.38, textureLod(wood, vec2(x, deep / tree / ${HIGH}.), lod - ${Math.log2(TWIGS / WOOD)}.).r, smoothstep(.35, .8, fine)); body *= .58 + 1.1 * crowns; }
  body += mix(hue, vec3(1., .93, .8), .35) * mix(.20, .30 + .45 * storm, night) * exp(-max(below, 0.) / (.006 + .012 * tall)) * (.35 + .65 * lit) * (1. + call); // rim of light
  body = mix(body, mix(hue, vec3(1), .12) * mix(1.05, .72, night), .25 * call);
  // moonlight through the clouds, and its shine on wet trees
  float moon = shaft(p), wet = storm * lit * crowns;
  body += moon * (hue * .45 + .05) * (.3 + 1.2 * lit) + vec3(.62, .74, .80) * wet * (.18 + .8 * moon);
  body += SPARK * flash.y * (.15 + 1.1 * lit * crowns) * (1. - far.y); // lightning falls on the near slopes

  // mist lies in the valleys, haze grows with the distance, and between the ridges it rains
  float drops = textureLod(relief, vec2((p.x + .25 * rain * p.y) * wide * mix(.28, .6, rain) - time * (.0015 + .004 * wind), p.y * mix(1.1, .25, rain) + (time * .006 + far.w * .13) * rain), 0.).b, vapour = .65 * drops + .35 * rock.a, shower = rain * drops;
  float mist = (1. - exp(-max(below, 0.) / tall * (1.1 + 1.6 * vapour + 3. * shower + float(front) * (1.5 + 7. * shower)))) * min(1., .45 + .75 * vapour) * (1. - .4 * call);
  float clear = (1. - mist) * (1. - far.y) * (1. - .30 * shower);
  float near = textureLod(breath, p, 0.).r;
  clear *= 1. - (1. - night) * near * (.45 + .75 * vapour) * (1. - .3 * call);
  body *= 1. - .62 * night * near;
  vec3 haze = air + vec3(.15, .19, .20) * moon * (1. - .6 * near) + bolts * smoothstep(.8, 1., far.y); // ridges at the back stay dark before a bright sky
  color = vec4(before(mix(haze, body, clear), p), inside);
}`;

/** A smooth random value for knot i of the land at the time t. */
function rolling(i, t) {
  const n = Math.floor(t), f = t - n, at = (n) => { const v = Math.sin(i * 127.1 + n * 311.7) * 43758.5453; return v - Math.floor(v); };
  return at(n) + (at(n + 1) - at(n)) * f * f * (3 - 2 * f);
}
/** For each point of a crest: its pitch, and how much of the sound is left of it beside the picture. */
const PLACES = Array.from({ length: FINE }, (_, i) => {
  const at = (i / (FINE - 1)) * (1 + 2 * ASIDE) - ASIDE;
  return { pitch: Math.min(1, Math.max(0, at)) * (POINTS - 1), fade: Math.exp(-3 * Math.max(0, -at, at - 1)) };
});
/** Powers add up, heights don't. */
const power = (h) => 10 ** (4.6 * h) - 1, back = (sum) => Math.log10(sum + 1) / 4.6;

PICTURES.land = class {
  static label = "Receding land";
  constructor(view) {
    const { gl } = view;
    Object.assign(this, { view, march: 0, age: 0, turn: 0, crest: new Float32Array(4 * FINE), colors: new Uint8Array(4 * POINTS * 2), fields: new Float32Array(FINE * SOUNDS) });
    this.passes = [HEAVEN, LAND].map((fragment) => view.program(fragment, { vertex: STRIPS, samplers: { crests: 4, paint: 5, twigs: 6, fields: 7, wood: 8, relief: 9, breath: 10 } }));
    // two heights at each cut, for the ridges from front to back and then for the sky; drawn from back to front
    this.strips = new Float32Array((RIDGES + 1) * (2 * COLUMNS + 2));
    const corners = Uint16Array.from({ length: 6 * COLUMNS * (RIDGES + 1) }, (_, n) => (RIDGES - Math.floor(n / 6 / COLUMNS)) * (2 * COLUMNS + 2) + 2 * (Math.floor(n / 6) % COLUMNS) + [0, 1, 2, 2, 1, 3][n % 6]);
    const shape = (this.shape = gl.createVertexArray()), buffers = [gl.ARRAY_BUFFER, gl.ELEMENT_ARRAY_BUFFER].map((kind) => [kind, gl.createBuffer()]);
    gl.bindVertexArray(shape);
    for (const [kind, buffer] of buffers) gl.bindBuffer(kind, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.strips.byteLength, gl.DYNAMIC_DRAW);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, corners, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 1, gl.FLOAT, false, 0, 0);
    this.heights = buffers[0][1];
    view.made.push(() => { gl.deleteVertexArray(shape); for (const [, buffer] of buffers) gl.deleteBuffer(buffer); });
    const twigs = this.trees(), smaller = () => { gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.generateMipmap(gl.TEXTURE_2D); };
    view.texture(4, { inner: gl.RGBA16F, width: FINE, tall: RIDGES, data: new Float32Array(4 * FINE * RIDGES) });
    view.texture(5, { inner: gl.RGBA8, width: POINTS, tall: 2 * RIDGES, data: new Uint8Array(8 * POINTS * RIDGES) });
    view.texture(6, { inner: gl.R8, width: TWIGS, tall: 1, across: gl.REPEAT, data: Uint8Array.from(twigs.high, (v) => 255 * v) });
    smaller();
    view.texture(7, { inner: gl.RGBA16F, width: FINE, tall: SOUNDS / 4 });
    view.texture(8, { inner: gl.R8, width: WOOD, tall: WOOD / 2, across: gl.REPEAT, up: gl.REPEAT, data: this.wood(twigs) });
    smaller();
    view.texture(9, { inner: gl.RGBA8, width: GRAIN, tall: GRAIN, across: gl.REPEAT, up: gl.REPEAT, data: this.relief() });
    view.texture(10, { inner: gl.R8, width: PATCH, tall: PATCH });
    this.breath = new Uint8Array(PATCH * PATCH);
    // front to back; `heights`: 48 for each group of sounds
    this.ridges = Array.from({ length: RIDGES }, (_, row) => ({ row, heights: new Float32Array(POINTS * KINDS), ground: new Float32Array(2 * FINE), line: new Float32Array(FINE) }));
  }
  /** A row of conifers that goes on at its other end: how high it is, how light the tree is. */
  trees() {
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
  /** Rows of trees from above, each before the last: light at the top of a tree, dark between them. */
  wood({ high, light }) {
    const tall = WOOD / 2, dots = new Uint8Array(WOOD * tall), moved = Array.from({ length: ROWS }, () => Math.floor(TWIGS * Math.random())), size = moved.map(() => 0.75 + 0.5 * Math.random());
    for (let y = 0; y < tall; y++) for (let x = 0; x < WOOD; x++) {
      const at = ((y + 0.5) / tall) * ROWS;
      let into = 0, n = 0;
      for (let row = Math.floor(at) + 2; row > at - 1; row--) {
        const r = row % ROWS;
        n = (x * (TWIGS / WOOD) + moved[r]) % TWIGS;
        into = (at - row) / 1.8 + high[n] * size[r];
        if (into > 0) break;
      }
      dots[y * WOOD + x] = 175 * Math.exp(-2.6 * Math.max(0, into)) * (0.55 + 0.9 * light[n]);
    }
    return dots;
  }
  /** Smooth random patterns that repeat: light from the right on spurs, patches, mist in two sizes. */
  relief() {
    const pattern = (cells, tall = cells) => {
      const knots = Float32Array.from({ length: cells * tall }, () => Math.random()), ease = (t) => t * t * (3 - 2 * t);
      return (x, y) => {
        x = ((x % 1) + 1) % 1 * cells; y = ((y % 1) + 1) % 1 * tall;
        const i = Math.floor(x) % cells, j = Math.floor(y) % tall, u = ease(x % 1), v = ease(y % 1), at = (i, j) => knots[(j % tall) * cells + (i % cells)];
        return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
      };
    };
    const [bend, broad, small, patch, mist, mists, wisps] = [[5], [8], [21, 16], [5], [8], [17], [19]].map((cells) => pattern(...cells)), dots = new Uint8Array(4 * GRAIN * GRAIN);
    for (let n = 0; n < GRAIN * GRAIN; n++) {
      const y = Math.floor(n / GRAIN) / GRAIN, x = (n % GRAIN) / GRAIN, w = x + 0.16 * bend(x, y);
      const slope = broad(w, y) - broad(w + 0.044, y) + 0.5 * (small(w, y) - small(w + 0.016, y));
      dots.set([255 * (0.5 + 0.5 * slope), 255 * patch(x, y), 255 * (0.65 * mist(x, y) + 0.35 * mists(x, y)), 255 * wisps(x, y)], 4 * n);
    }
    return dots;
  }

  // ---- what every ridge remembers ----
  /** What is heard now by groups, from `now` or `goal` of each sound. */
  gather(heights, key) {
    heights.fill(0);
    for (const layer of this.view.layers) {
      if (layer.presence <= 0.01 && !layer.level) continue;
      const start = POINTS * GROUPS.indexOf(layer.group), share = key === "now" ? layer.presence : 1;
      for (let p = 0; p < POINTS; p++) heights[start + p] += power(layer[key][p] * share);
    }
    for (let n = 0; n < heights.length; n++) heights[n] = back(heights[n]);
  }
  /** Fill all ridges with the last half minute, which the textures of the view still hold. */
  remember() {
    const { view, ridges } = this, { gl } = view, wide = POINTS * view.layers.length, rows = new Uint8Array(4 * wide * PAST), frame = gl.createFramebuffer();
    gl.activeTexture(gl.TEXTURE3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gl.getParameter(gl.TEXTURE_BINDING_2D), 0);
    gl.readPixels(0, 0, wide, PAST, gl.RGBA, gl.UNSIGNED_BYTE, rows);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(frame);
    const moments = Math.round(STEP * 10.75);
    ridges.forEach(({ heights }, k) => {
      if (k === 0) return;
      heights.fill(0);
      for (let m = 0; m < moments; m++) {
        const row = (view.row - Math.min(PAST - 2, (k - 1) * moments + m) + 2 * PAST) % PAST, sums = new Float32Array(heights.length);
        for (const layer of view.layers) {
          const start = POINTS * GROUPS.indexOf(layer.group);
          for (let p = 0; p < POINTS; p++) { const h = rows[4 * (row * wide + layer.index * POINTS + p)]; if (h) sums[start + p] += power(h / 255); }
        }
        for (let n = 0; n < sums.length; n++) { const h = back(sums[n]); heights[n] = n < POINTS * CALLS ? heights[n] + h / moments : Math.max(heights[n], h); }
      }
      for (let n = 0; n < 2 * k; n++) this.soften(heights, STEP / 2);
    });
  }
  /** Peaks get rounder with age. */
  soften(heights, seconds) {
    for (let g = 0; g < KINDS; g++) {
      let before = heights[g * POINTS];
      for (let p = 1; p < POINTS - 1; p++) {
        const n = g * POINTS + p, here = heights[n];
        heights[n] += 0.09 * seconds * (before + heights[n + 1] - 2 * here);
        before = here;
      }
    }
  }
  /** A ridge moves towards `heights`; `calls`: how strong the calls are on it. */
  follow(ridge, heights, toward, calls = 1) {
    for (let n = 0; n < heights.length; n++) ridge.heights[n] += (heights[n] * (n < POINTS * CALLS ? 1 : calls) - ridge.heights[n]) * toward;
  }

  // ---- from there to the textures ----
  /** The ground of the front ridge changes slowly, so every ridge that leaves it is a different one. */
  terrain({ ground }, wide) {
    const broad = 9, small = Math.round(18 + 22 * wide), t = this.age * 0.22;
    const one = Array.from({ length: broad + 1 }, (_, i) => rolling(i, t + i * 0.37)), two = Array.from({ length: small + 1 }, (_, i) => rolling(i + 50, 1.6 * t + i * 0.61)), three = Array.from({ length: broad + 1 }, (_, i) => rolling(i + 200, t + i * 0.53));
    for (let i = 0; i < FINE; i++) {
      const at = i / (FINE - 1);
      ground[2 * i] = 0.30 * (course(one, at * broad) - 0.5) + 0.075 * (course(two, at * small) - 0.5);
      ground[2 * i + 1] = Math.min(1, Math.max(0.25, 1.5 * course(three, at * broad)));
    }
  }
  /** Bring a ridge to the textures. */
  lay(ridge) {
    const { view: { gl }, crest, colors, slim } = this, { heights, ground, row } = ridge, land = new Float32Array(POINTS), calls = new Float32Array(POINTS);
    for (let p = 0; p < POINTS; p++) {
      const sums = [0, 0];
      const mixed = [[0.34, 0.42, 0.42, 1], [0, 0, 0, 1e-6]]; // silent land is grey
      for (let g = 0; g < KINDS; g++) {
        const h = heights[g * POINTS + p], own = g < CALLS ? 0 : 1, share = 10 ** (6.5 * h) - 1 + 1e-6, hue = this.hues[g];
        sums[own] += power(h);
        for (let c = 0; c < 3; c++) mixed[own][c] += share * hue[c];
        mixed[own][3] += share;
      }
      land[p] = back(sums[0]); calls[p] = back(sums[1]);
      for (const own of [0, 1]) for (let c = 0; c < 3; c++) colors[4 * (own * POINTS + p) + c] = (255 * mixed[own][c]) / mixed[own][3];
    }
    for (let i = 0; i < FINE; i++) {
      const { pitch, fade } = PLACES[i], n = 4 * i;
      crest[n] = STEADY * fade * Math.max(0, course(land, pitch)) + ground[2 * i];
      crest[n + 1] = CALL * slim * fade * Math.max(0, course(calls, pitch));
      crest[n + 2] = ground[2 * i + 1];
      ridge.line[i] = crest[n] + crest[n + 1];
    }
    for (let i = 0, reach = 3; i < FINE; i++) { // over some points, so that it has no steps
      const from = 4 * Math.max(0, i - reach), to = 4 * Math.min(FINE - 1, i + reach);
      crest[4 * i + 3] = ((crest[from] + crest[from + 1] - crest[to] - crest[to + 1]) * 4 * (FINE - 1)) / ((to - from) * (1 + 2 * ASIDE));
    }
    gl.activeTexture(gl.TEXTURE4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, row, FINE, 1, gl.RGBA, gl.FLOAT, crest);
    gl.activeTexture(gl.TEXTURE5);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 2 * row, POINTS, 2, gl.RGBA, gl.UNSIGNED_BYTE, colors);
  }

  /** Cut the picture into strips: each ridge from its crest down to where a nearer one covers it, and the sky above them. */
  cut(lie, away, edge) {
    const { strips, ridges } = this, covered = new Float32Array(COLUMNS + 1).fill(-1), crest = new Float32Array(COLUMNS + 1);
    for (let k = 0; k <= RIDGES; k++) {
      const start = k * (2 * COLUMNS + 2);
      if (k < RIDGES) {
        const [foot, tall, slim, shift] = lie.slice(4 * k), { line } = ridges[k];
        for (let j = 0; j <= COLUMNS; j++) {
          const at = Math.min(FINE - 1.001, Math.max(0, (((j / COLUMNS - shift) / slim + ASIDE) / (1 + 2 * ASIDE)) * (FINE - 1))), i = Math.floor(at);
          crest[j] = foot + tall * (line[i] + (line[i + 1] - line[i]) * (at - i));
        }
      } else crest.fill(1);
      // between two cuts a crest may be higher or lower, so look at the ones beside them too
      for (let j = 0; j <= COLUMNS; j++) {
        const a = Math.max(0, j - 1), b = Math.min(COLUMNS, j + 1), low = Math.max(0, Math.min(covered[a], covered[j], covered[b]) - 2 * edge);
        strips[start + 2 * j] = Math.max(low, k < RIDGES ? Math.max(crest[a], crest[j], crest[b]) + away[4 * k + 2] + 2 * edge : 1);
        strips[start + 2 * j + 1] = low;
      }
      for (let j = 0; j <= COLUMNS; j++) covered[j] = Math.max(covered[j], crest[j]);
    }
  }

  draw(frame) {
    const { view, ridges, fields } = this, { gl, calm, playing } = view, { standing, gone, toward, width, now } = frame;
    const still = calm.matches, wide = width / view.bottom, [front] = ridges;
    this.slim = Math.min(1, Math.max(0.62, width / 1000));
    this.hues = GROUPS.map((group) => view.layers.find((l) => l.group === group).color);
    const late = now - (this.last ?? -1e9) > 1000 * STEP; // new, or the page was hidden
    this.last = now;
    if (late) {
      for (const ridge of ridges) { this.age += STEP / 2; this.terrain(ridge, wide); }
      if (playing) this.remember();
      this.gather(front.heights, "goal");
      for (const ridge of ridges) if (!playing || Math.max(...ridge.heights) < 0.01) this.follow(ridge, front.heights, 1, this.chance(ridge)); // also for the time before it began
    }

    this.gather(front.heights, "now");
    if (!still) { this.age += gone * view.alive; this.march += (gone * view.alive) / STEP; }
    if (this.march >= 1) { // the front ridge leaves a copy behind, which sets off for the horizon
      this.march %= 1;
      const ridge = ridges.pop();
      ridge.heights.set(front.heights);
      ridge.ground.set(front.ground);
      ridges.splice(1, 0, ridge);
    }
    if (!still || late) this.terrain(front, wide);
    if (!playing) ridges.forEach((ridge, k) => k && this.follow(ridge, front.heights, toward(0.4 + 0.12 * k), this.chance(ridge)));
    else if (still) for (let k = RIDGES - 1; k > 0; k--) this.follow(ridges[k], ridges[k - 1].heights, toward(STEP));
    else { // the ridge that left last still collects the calls
      const { heights } = ridges[1], land = toward(1.5);
      for (let n = 0; n < heights.length; n++) heights[n] = n < POINTS * CALLS ? heights[n] + (front.heights[n] - heights[n]) * land : Math.max(heights[n], front.heights[n]);
    }
    const paint = this.hues.flat().join();
    if (late || !playing || still || paint !== this.painted) ridges.forEach((ridge) => this.lay(ridge));
    else {
      this.lay(front); this.lay(ridges[1]);
      const old = ridges[2 + (this.turn = (this.turn + 1) % (RIDGES - 2))];
      this.soften(old.heights, gone * (RIDGES - 2)); // it was its turn that many frames ago
      this.lay(old);
    }
    this.painted = paint;

    // every steady sound has a hill of its own, the quieter the nearer and lower; those of one group differ in how light they are
    const steady = standing.filter((l) => GROUPS.indexOf(l.group) < CALLS), loud = (l) => l.typical.reduce((sum, power) => sum + height(power * l.level ** 2 * l.gain), 0);
    const order = steady.map((l) => [loud(l), l]).sort((a, b) => b[0] - a[0]).map(([, l]) => l), seen = {};
    order.forEach((layer, n) => {
      const kin = (seen[layer.group] = (seen[layer.group] ?? -1) + 1), settle = layer.presence < 0.1 ? 1 : toward(1.5);
      layer.sink = (layer.sink ?? 0) + (Math.min(0.09, 0.3 / order.length) * n - (layer.sink ?? 0)) * settle;
      layer.shade = (layer.shade ?? 1) + ([1, 0.62, 1.35, 0.8][kin % 4] - (layer.shade ?? 1)) * settle;
    });
    fields.fill(0);
    steady.forEach((layer, n) => {
      for (let i = 0; i < FINE; i++) {
        const { pitch, fade } = PLACES[i], own = layer.presence * Math.max(0, course(layer.now, pitch));
        fields[4 * ((n >> 2) * FINE + i) + (n & 3)] = STEADY * fade * own + front.ground[2 * i] * (0.6 + 0.4 * own) - layer.sink;
      }
    });
    gl.activeTexture(gl.TEXTURE7);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, FINE, SOUNDS / 4, gl.RGBA, gl.FLOAT, fields);

    const open = (this.open = (0.84 - view.shore) / 0.22); // 0 when scrolled down: no buttons over the picture then
    const skyline = 0.61, foot = (this.foot = 0.07 + 0.13 * open), tall = (this.tall = 0.36), lie = [], away = [];
    ridges.forEach((ridge, k) => {
      const a = k ? k - 1 + (still ? 1 : this.march) : 0, z = 1 + 0.22 * a + 0.02 * a * a, slim = z ** -0.2;
      // they wind their way towards the light
      const shift = 0.72 * (1 - slim) + 0.072 * Math.sin(0.75 * a) * (1 - 1 / z), low = skyline - (skyline - foot) / z;
      const haze = 1 - Math.exp(-0.34 * (z - 1)) * Math.min(1, RIDGES - 1 - a);
      lie.push(low, tall / z, slim, shift);
      away.push(ridge.row, haze, TREE / z, a);
    });
    this.breathe(standing, width, toward(0.4));
    this.cut(lie, away, 1 / frame.high);
    gl.bindVertexArray(this.shape);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.heights);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.strips);
    gl.clearColor(...view.ground, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const thick = Math.min(1, Math.max(0, (frame.cloud - 0.3) / 0.45)), moon = (width / view.bottom / view.shore < 1.2 ? 0.2 : 0.32) * view.night - 0.3 * (1 - view.night); // as in lowMoon
    const beam = [view.night * thick * thick * (3 - 2 * thick), skyline - 0.05 + view.shore * moon, 0.42 + 0.22 * Math.sin(view.time * 0.03)];
    this.passes.forEach((pass, n) => {
      const { uniforms: u } = pass;
      view.common(pass, frame);
      gl.uniform1f(u.skyline, skyline - 0.05); // where the last ridge dissolves
      gl.uniform1f(u.low, foot);
      gl.uniform3f(u.beam, ...beam);
      if (n) {
        gl.uniform4fv(u["lie[0]"], lie);
        gl.uniform4fv(u["away[0]"], away);
        gl.uniform1f(u.less, Math.log2(TWIGS / frame.high));
        gl.uniform1i(u.hills, steady.length);
        if (steady.length) gl.uniform4fv(u["stain[0]"], steady.flatMap((l) => [...l.color.map((c) => c * l.shade), l.presence]));
        gl.enable(gl.BLEND);
      }
      gl.drawElements(gl.TRIANGLES, 6 * COLUMNS * (n ? RIDGES : 1), gl.UNSIGNED_SHORT, n * 12 * COLUMNS);
    });
    gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ZERO);
  }
  /** Around the names it is calm: mist by day, when they are dark, and shade at night. */
  breathe(standing, width, toward) {
    const { view: { gl, bottom }, breath } = this;
    breath.fill(0);
    for (const layer of standing) {
      const { transform, opacity } = layer.tag.style, goal = transform.match(/-?[\d.]+/g)?.map(Number);
      if (!goal) continue;
      const name = (layer.mist ??= { x: goal[0], y: goal[1], thick: 0 });
      name.x += (goal[0] - name.x) * toward; name.y += (goal[1] - name.y) * toward; name.thick += (opacity - name.thick) * toward;
      const half = layer.label.length * 3.6 + 8, across = PATCH / width, down = PATCH / bottom;
      for (let j = Math.max(0, Math.floor((name.y - 56) * down)); j <= Math.min(PATCH - 1, (name.y + 56) * down); j++) {
        for (let i = Math.max(0, Math.floor((name.x - half - 100) * across)); i <= Math.min(PATCH - 1, (name.x + half + 100) * across); i++) {
          const dx = Math.max(0, Math.abs((i + 0.5) / across - name.x) - half) / (48 * this.slim), dy = Math.max(0, Math.abs((j + 0.5) / down - name.y) - 4) / (26 * this.slim), n = (PATCH - 1 - j) * PATCH + i;
          breath[n] = Math.max(breath[n], 189 * name.thick * Math.exp(-dx * dx - dy * dy));
        }
      }
    }
    gl.activeTexture(gl.TEXTURE10);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, PATCH, PATCH, gl.RED, gl.UNSIGNED_BYTE, breath);
  }
  /** When nothing plays, calls are not equally loud on every ridge. */
  chance({ row }) { return 0.25 + 0.75 * ((row * 0.618 + 0.3) % 1); }

  /** Names stand where a sound rises most above the others: calls on top of the ridge, steady sounds on their own hill. */
  spot(layer) {
    const { view, ridges: [front] } = this, call = GROUPS.indexOf(layer.group) >= CALLS, others = view.layers.filter((l) => l !== layer && l.presence > 0.1);
    let best = -1e9, top = layer.stand;
    const silent = Math.max(...layer.now) < 0.08, shape = silent ? layer.shape : layer.now; // then it keeps its place, or takes the usual one
    if (!silent || top === undefined) for (let p = 3; p < POINTS - 4; p++) {
      const worth = shape[p] - 0.5 * Math.max(0, ...others.map((l) => l.now[p])) + (p === layer.stand ? 0.05 : 0);
      if (worth > best) { best = worth; top = p; }
    }
    layer.stand = top;
    let high = STEADY * layer.now[top] * layer.presence - (layer.sink ?? 0);
    if (call) {
      const sum = (from, to) => { let all = 0; for (let g = from; g < to; g++) all += power(front.heights[g * POINTS + top]); return back(all); };
      high = STEADY * sum(0, CALLS) + CALL * this.slim * sum(CALLS, KINDS);
    }
    const at = top / (POINTS - 1), ground = front.ground[2 * Math.round(((at + ASIDE) / (1 + 2 * ASIDE)) * (FINE - 1))];
    return { x: at * view.canvas.clientWidth, y: Math.min(view.bottom - 15 - 100 * this.open, view.bottom * (1 - this.foot - this.tall * (high + ground) - TREE) - 10) };
  }
};
}
