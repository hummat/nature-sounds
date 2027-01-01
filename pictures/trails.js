// Star trails: the sky turns around the pole star as in a photograph exposed for half a minute. High tones are near the pole,
// low tones far out. Trails begin at a line that leads away from the pole: there is the present, and the names stand there.
// From it the past turns away over the top and sets behind the trees. By day it is a star chart in ink.
{
const RINGS = 512, SPAN = 29, ROWS = 10.75; // stars from the pole outwards; seconds on show; moments per second
const SWEEP = 3.5; // radians the sky turns in that time, a little more than half a turn
const CORE = 0.075; // distance of the highest tone from the pole, as a share of that of the lowest
const HORIZON = 0.79; // from the top of the visible part

/**
 * What is known about a star, in two rows of four:
 * 0: how far out it is between its neighbours (0 to 1), width of its trail in CSS pixels, brightness in a steady sound, in a call
 * 1: where its faint arc begins, how bright that is, how far it is ahead of its neighbours in moments, own colour from warm to cold
 */
const STAR = `
uniform float gap, reach; // mean distance of two trails and distance of the lowest tone from the pole, in CSS pixels
uniform sampler2D stars;
`;

/** One row per moment, one column per star: the colour it had in that moment times its brightness, and the brightness. */
const PAINT = `${COMMON}${STAR}
uniform sampler2D shapes; // what the sounds look like when nothing is recorded
uniform float real, still; // number of recorded moments; 1 if only the present is shown
uniform vec3 kind[${SOUNDS}]; // 1 for single calls, 1 for thunder, its loudest pitch

float shape(int i, float p) { return texture(shapes, (vec2(clamp(p, 0., ${POINTS - 1}.), i) + .5) / vec2(${POINTS}, ${SOUNDS})).r; }
float roll(float a, float b) { return texelFetch(grain, ivec2(mod(vec2(a, 100. + b), ${GRAIN}.)), 0).g; }
/** A made-up half minute in the typical shape of a sound. */
float guess(int i, float p, float row) {
  float h = shape(i, p), own = slot[i], at = row + 37. * own;
  if (kind[i].x > .5) { // a few notes, then a pause
    float long_ = 46. + 34. * roll(own, 0.), n = floor(at / long_), t = at - n * long_, note = floor(t / 6.);
    float off = p - kind[i].z - 5. * (roll(own + note, n + 1.) - .5);
    return h * exp(-off * off * .3) * step(fract(t / 6.), .5) * step(note, 1. + 3. * roll(own, n + 9.));
  }
  if (kind[i].y > .5) { // claps hard, then the high tones die first
    float t = mod(at, 170.) / 120.;
    return t > 1. ? 0. : h - t * (.15 + 1.1 * p / ${POINTS}.);
  }
  float a = at / 23., k = floor(a), t = a - k;
  return h * (.84 + .26 * mix(roll(own, k), roll(own, k + 1.), t * t * (3. - 2. * t)));
}
float known(int i, float p, float row) {
  return texture(heard, vec2((slot[i] * ${POINTS}. + clamp(p, 0., ${POINTS - 1}.) + .5) / float(textureSize(heard, 0).x), (row + .5) / ${PAST}.)).r;
}
/** Height at pitch p in one row; rows before the first count from the last. */
float loud(int i, float p, float row, float ago) {
  return still > .5 ? shape(i, p) : ago < real ? known(i, p, row) : guess(i, p, row);
}

void main() {
  int star = int(gl_FragCoord.x);
  float row = floor(gl_FragCoord.y), ago = mod(floor(newest + 1.5) - row, ${PAST}.);
  float r = (float(star) + texelFetch(stars, ivec2(star, 0), 0).x) * gap, p = ${POINTS - 1}. * (1. - (r / reach - ${CORE}) / ${1 - CORE});
  float best = 0., glow = 0.; vec3 hue = vec3(0);
  vec4 luck[3]; for (int k = 0; k < 3; k++) luck[k] = texelFetch(grain, ivec2(star & 255, 2 * k + (star >> 8)), 0);
  for (int i = 0; i < count; i++) {
    float h = loud(i, p, row, ago), bright;
    if (kind[i].x > .5) {
      // a call counts only where it is louder than beside, and burns into the plate a little, so that even a short one shows
      bright = 0.;
      for (float k = 0.; k < (still > .5 ? 1. : 4.); k++) {
        float then = mod(row - k, ${PAST}.), one = loud(i, p, then, ago + k);
        if (one > .2) bright = max(bright, (1. - .27 * k) * smoothstep(.16, .78, one - .9 * max(0., max(loud(i, p - 2.5, then, ago + k), loud(i, p + 2.5, then, ago + k)) - one)));
      }
      h = bright > .03 ? .45 + .9 * bright : 0.;
    } else bright = (.62 + .2 * kind[i].y) * pow(smoothstep(.08, 1., h), mix(1.05, 1.4, kind[i].y)); // the brightest light is kept for calls
    // each star belongs to one sound, and loud ones have more of them
    float score = (h + .42 * luck[i >> 2][i & 3]) * smoothstep(0., .1, h) * tint[i].a;
    if (score > best) { best = score; hue = tint[i].rgb; glow = bright * tint[i].a; }
  }
  glow *= smoothstep(-20., -1., p) * smoothstep(50., 47., p);
  color = vec4(hue * glow, glow);
}`;

const SHOW = `${COMMON}${STAR}
uniform sampler2D trails, land;
uniform vec2 pole;     // in device pixels from the lower left
uniform vec3 look;     // direction of the present, turn of the sky so far, row of the present in trails
uniform vec4 frame;    // device pixels per CSS pixel; top of the land, its height; how far the wind bends the trees
uniform vec2 head;     // corner with the title
uniform float flow;    // drift of the clouds

vec4 swirl(vec2 p) { vec2 i = floor(p), f = fract(p); return texture(grain, (i + .5 + f * f * (3. - 2. * f)) / ${GRAIN}.); }
float bell(float x) { return exp(-.5 * x * x); }
/** A line of the chart; x in half widths. */
float stroke(float x) { return max(0., 1. - abs(x) * .55); }
/** The colour of a trail, purer than that of the name, since it is thin. */
vec3 deep(vec4 trail) { vec3 c = trail.rgb / max(trail.a, .004); return c * mix(vec3(1), c / max(.004, max(c.r, max(c.g, c.b))), mix(.4, .95, night)); }

void main() {
  float down = full - gl_FragCoord.y, scale = frame.x;
  if (down > size.y) { color = vec4(ground, 1); return; }
  float line_ = size.y * ${HORIZON}, y = 1. - down / line_, wide = size.x / line_, low = max(y, 0.);
  vec2 q = vec2(gl_FragCoord.x / line_, y);
  // trees and hills: near, middle, far
  vec3 wood = vec3(0);
  if (down > frame.y) wood = textureLod(land, vec2((gl_FragCoord.x - frame.w * low * low * line_) / size.x, (down - frame.y) / frame.z), 0.).rgb;
  vec3 mist = mix(vec3(.90, .885, .83), vec3(.088, .118, .138), night) + SPARK * flash.y * .16;
  vec3 c = vec3(0);
  if (max(wood.r, max(wood.g, wood.b)) < .996) {
    vec2 d = gl_FragCoord.xy - pole;
    float far = length(d) / scale, round_ = atan(d.y, d.x), a = mod(round_ - look.x + .35, 6.2831853) - .35;
    float along = a * far, ago = max(0., a) * ${(SPAN / SWEEP).toFixed(4)}, age = ago / ${SPAN}.;
    float fade = smoothstep(1., .55, age) * mix(1., .55, smoothstep(0., .8, age)), hot = exp(-ago * .8), row = look.z - ago * ${ROWS} + .5;
    float fixed_ = fract((round_ - look.y) / 6.2831853); // turns with the sky
    float quiet = 1. - mix(.78, .6, night) * smoothstep(1.3, .9, max((gl_FragCoord.x / scale) / head.x, down / scale / head.y)); // behind the title
    float begun = smoothstep(-.6, .6, along) * fade, pixel = .58 / scale;
    vec3 light = vec3(0), ink = vec3(0); float cover = 0.;
    int middle = int(far / gap);
    for (int k = max(0, middle - 1); k <= min(${RINGS - 1}, middle + 1); k++) {
      vec4 one = texelFetch(stars, ivec2(k, 0), 0);
      float off = far - (float(k) + one.x) * gap;
      if (abs(off) > 3. * max(one.y + .2, pixel)) continue;
      vec4 two = texelFetch(stars, ivec2(k, 1), 0), trail = vec4(0);
      // no two stars stand quite side by side
      if (fade > 0.) trail = textureLod(trails, vec2((float(k) + .5) / ${RINGS}., (row + two.z * smoothstep(.1, 1.5, ago)) / ${PAST}.), 0.);
      // never thinner than a pixel: what is thinner gets paler
      float call = smoothstep(.60, .85, trail.a), thin = one.y + .2 * call, broad = max(thin, pixel), line = bell(off / broad) * thin / broad;
      float own = mix(one.z, one.w, call), shine = trail.a * begun;
      // stars without a sound: faint arcs, all equally long
      float arc = fract(fixed_ + two.x), faint = smoothstep(0., .004, arc) * smoothstep(.60, .594, arc) * two.y;
      // the star itself, where its trail begins
      float now = trail.a * (.35 + .65 * own), fat = .55 + 1.15 * now, dot_ = abs(along) < 6. ? bell(length(vec2(off, along)) / fat) * smoothstep(.04, .4, now) : 0.;
      vec3 hue = deep(trail);
      if (night > .002) {
        vec3 star = mix(vec3(1., .80, .60), vec3(.68, .82, 1.), two.w);
        light += line * (star * faint * .15 * (1. - .8 * shine) + mix(hue, star, .03 + .30 * one.z * one.z) * shine * own * (2.9 + 1.1 * hot)) + dot_ * mix(hue, vec3(1), .45) * 1.1;
      }
      if (night < .998) {
        float strong = min(1., line * shine * (.65 + 1.1 * own) * (1.9 + .6 * hot) + dot_), weak = line * faint * .18 * (1. - shine);
        ink += (1. - cover) * (strong * hue * mix(.78, 1.12, two.w) + weak * vec3(.25, .36, .42));
        cover += (1. - cover) * (strong + weak);
      }
    }
    // light spills over where many trails are bright, most of all around what is heard now
    vec4 haze = vec4(0);
    if (fade > 0. && along > -16.) { haze = textureLod(trails, vec2(far / gap / ${RINGS}., row / ${PAST}.), 3.); haze = vec4(deep(haze), haze.a * fade * smoothstep(-16., 12., along) * quiet); }
    // the line where the trails begin
    float ray = abs(along) < 3. ? stroke(along / max(.6, pixel)) * step(abs(a), 1.) * smoothstep(7., 20., far) * smoothstep(reach * 1.10, reach * .95, far) : 0.;
    vec3 spark = vec3(0);
    float puff = 0., bank = 0.;
    if (cloud * night + flash.y > .15) {
      puff = .65 * swirl(q * vec2(2.1, 7.) + vec2(flow, 0)).r + .35 * swirl(q * vec2(5.3, 19.) + vec2(2. * flow, 3)).r;
      bank = smoothstep(.62 - .35 * cloud, 1., puff + .22 * exp(-y * 4.) - .25 * y) * cloud * smoothstep(.1, .3, cloud);
    }
    if (flash.y > .001) {
      float beside = (gl_FragCoord.x / size.x - flash.x) * wide;
      spark = SPARK * flash.y * (.07 + (.20 + .75 * puff) * exp(-beside * beside * mix(7., 1.4, flash.w)) * smoothstep(1.25, .0, y));
    }
    if (flash.z > .004 && y > 0.) { vec4 b = texture(bolt, vec2(gl_FragCoord.x / size.x, y)); spark += flash.z * (vec3(1., .97, 1.) * b.r * 1.4 + SPARK * b.g); }
    if (night > .002) { // a photograph: dark above, a last glow at the horizon
      float side = q.x / wide - .22;
      vec3 dark = mix(vec3(.045, .100, .150), vec3(.013, .026, .056), smoothstep(-.05, .9, y)) + vec3(.012, .060, .070) * exp(-low * 2.8);
      dark = mix(dark, vec3(.50, .285, .145), .80 * exp(-low * 7.) * (.30 + .70 * exp(-side * side * 7.)));
      light = light * quiet * mix(.35, 1., smoothstep(-.02, .12, y)) + haze.rgb * haze.a * (.30 + .42 * hot) + vec3(.55, .68, .72) * ray * .13;
      light += vec3(1., .96, .88) * (bell(far / 1.25) + .16 * exp(-far * .22)); // the pole star
      light *= 1.12 / (1. + .28 * max(light.r, max(light.g, light.b))); // strong light keeps its colour
      c = mix(dark, mist, .25 * bank) + light * (1. - .30 * bank) * (1. - .35 * min(1., flash.y)) + spark;
    }
    if (night < .998) { // a star chart: paper with a wash of blue, its circles and hours turn with the sky
      vec3 paper = mix(vec3(.955, .920, .845), vec3(.800, .868, .872), smoothstep(.0, 1.05, y + .16 * (swirl(q * vec2(2.1, 7.) + vec2(flow, 0)).b - .5)));
      paper *= 1. + .022 * (texelFetch(grain, ivec2(gl_FragCoord.xy) & 255, 0).a - .5);
      paper = mix(paper, paper * (haze.rgb * .75 + .45), haze.a * .62);
      vec3 pen = vec3(.30, .40, .44);
      float apart = reach / 5., fine = max(.45, pixel), net = 0.;
      if (far < reach * 1.05) {
        float hour = (fract(fixed_ * 24. + .5) - .5) / 24. * 6.2831853 * far, degree = (fract(fixed_ * 180. + .5) - .5) / 180. * 6.2831853 * far;
        net = max(stroke((fract(far / apart + .5) - .5) * apart / fine) * step(.5, far / apart), stroke(hour / fine) * step(.3 * apart, far) * step(far, reach));
        net = max(net, stroke(degree / fine) * step(reach, far) * step(far, reach * (1.014 + .012 * step(abs(fract(fixed_ * 36. + .5) - .5), .1))));
        net = max(net, stroke((far - reach * 1.03) / fine));
      }
      paper = mix(paper, pen, net * .15 * quiet);
      paper = mix(paper, ink / max(cover, .004), cover * .94 * quiet);
      paper = mix(paper, pen * .6, max(ray * .55, smoothstep(2.6, 1.8, far) + .8 * stroke((far - 4.6) / .55)));
      c = mix(paper + spark * .8 * (1. - paper * .6), c, night);
    }
  }
  // hills in mist, and the trees in front; below they melt into the page
  if (wood.r + wood.g + wood.b > 0.) {
    float foot = smoothstep(.02, -.14, y), root = smoothstep(${((0.865 - HORIZON) / -HORIZON).toFixed(3)}, ${((0.99 - HORIZON) / -HORIZON).toFixed(3)}, y);
    vec3 hill = mix(mix(vec3(.60, .69, .69), mist, .30 + .5 * foot), mix(vec3(.046, .078, .100), mist, .36 + .3 * foot), night);
    vec3 grove = mix(mix(vec3(.33, .45, .45), mist, .12 + .62 * foot), mix(vec3(.022, .042, .050), mist, .06 + .34 * foot), night);
    vec3 near = mix(mix(vec3(.105, .190, .195), vec3(.42, .52, .51), smoothstep(-.02, -.16, y)), vec3(.007, .015, .019), night) + SPARK * flash.y * .015;
    c = mix(mix(mix(mix(c, hill, wood.b), grove, wood.g), near, wood.r), ground, root);
  }
  color = vec4(c + (hash(gl_FragCoord.xy + fract(time)) - .5) / 128., 1);
}`;

/** Random numbers that are the same every time. */
const dice = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

/** Hills and conifers in black and one colour each: near red, middle green, far blue. */
function plant(W, H, line, unit, scale) {
  const brush = new OffscreenCanvas(W, H).getContext("2d");
  brush.fillStyle = "#000";
  brush.fillRect(0, 0, W, H);
  brush.globalCompositeOperation = "lighter";
  const wave = (x, seed) => Math.sin(x * 1.7 + seed) * 0.5 + Math.sin(x * 4.1 + seed * 2.3) * 0.25 + Math.sin(x * 9.7 + seed * 3.1) * 0.1 + Math.sin(x * 23 + seed * 5.7) * 0.035;
  const hill = (color, crest) => {
    brush.fillStyle = color;
    brush.beginPath();
    brush.moveTo(0, H);
    for (let x = 0; x <= W + 3; x += 3) brush.lineTo(x, crest(x));
    brush.lineTo(W + 3, H);
    brush.fill();
  };
  /** One conifer: tiers of ragged, slightly hanging branches, thinner towards the top. */
  const conifer = (path, x, ground, tall, chance) => {
    const y = ground + tall * 0.07; // the lowest branches touch the ground
    const tiers = Math.max(5, Math.round(tall / (2.6 * scale + tall * 0.024))), slim = 0.125 + 0.06 * chance(), lean = (chance() - 0.5) * 0.03 * tall;
    const edge = (side) => Array.from({ length: tiers }, (_, n) => {
      const t = (n + 0.5 + 0.7 * chance()) / tiers, out = tall * slim * t ** 0.75 * (0.5 + 0.62 * chance()) * (n === tiers - 1 ? 0.75 : 1);
      return [[side * out * (0.38 + 0.25 * chance()), t - 0.6 / tiers], [side * out, t + 0.25 / tiers], [side * out * 0.8, t + 0.35 / tiers]];
    }).flat().map(([dx, t]) => [x + dx + lean * (1 - t), y - tall * (1 - 0.93 * t)]);
    const left = edge(-1), right = edge(1);
    path.moveTo(x + lean - 0.3 * scale, y - tall);
    path.lineTo(x + lean + 0.3 * scale, y - tall);
    for (const [a, b] of right) path.lineTo(a, b);
    path.lineTo(x + tall * 0.014, y - tall * 0.06);
    path.lineTo(x + tall * 0.016, y + tall * 0.05);
    path.lineTo(x - tall * 0.016, y + tall * 0.05);
    path.lineTo(x - tall * 0.014, y - tall * 0.06);
    for (const [a, b] of left.reverse()) path.lineTo(a, b);
    path.closePath();
  };
  const far = (x) => line - unit * (0.045 + 0.055 * wave(x / unit * 0.9, 1.3));
  const middle = (x) => line + unit * (0.012 - 0.030 * wave(x / unit * 1.3, 4.1));
  const near = (x) => line + unit * (0.085 - 0.032 * wave(x / unit * 0.8, 2.2) - 0.03 * Math.cos((x / W) * 2 * Math.PI));
  hill("#00f", far);
  hill("#0f0", middle);
  let chance = dice(77), trees = new Path2D();
  for (let x = -5; x < W + 5; x += unit * (0.006 + 0.012 * chance())) conifer(trees, x, middle(x) + unit * 0.006, unit * (0.022 + 0.030 * chance() ** 1.5 + 0.010 * wave(x / unit * 6, 1)), chance);
  brush.fillStyle = "#0f0";
  brush.fill(trees);
  // the near ones stand in groups, tall at the sides, and leave the view under the pole open
  hill("#f00", near);
  chance = dice(4242);
  trees = new Path2D();
  for (let x = -10; x < W + 10; x += unit * (0.014 + 0.05 * chance() ** 2)) {
    const at = x / W, side = Math.min(1, Math.abs(at - 0.56) * 2.1) ** 1.3, group = Math.max(0, 0.55 + 0.9 * wave(x / unit * 2.4, 7.7));
    if (chance() > 0.25 + group) continue;
    conifer(trees, x, near(x) + unit * 0.01, unit * (0.045 + (0.05 + 0.17 * side) * group * (0.45 + 0.75 * chance())), chance);
  }
  brush.fillStyle = "#f00";
  brush.fill(trees);
  return brush.canvas;
}

PICTURES.trails = class {
  static label = "Star trails";
  constructor(view) {
    const { gl } = view, samplers = { trails: 4, shapes: 5, land: 6, stars: 7 };
    Object.assign(this, { view, row: view.row, laps: 0, real: view.alive > 0.5 ? PAST : 0, flow: 0, sway: 0 });
    for (const layer of view.layers) layer.usual = layer.typical.indexOf(Math.max(...layer.typical)); // its loudest pitch on average
    this.paint = view.program(PAINT, { samplers });
    this.show = view.program(SHOW, { samplers });
    this.shapes = new Float32Array(POINTS * SOUNDS);
    // smaller and smaller copies give the soft light around the trails
    const trails = view.texture(4, { inner: gl.RGBA8, width: RINGS, tall: PAST, up: gl.REPEAT });
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 3);
    view.texture(5, { inner: gl.R16F, width: POINTS, tall: SOUNDS });
    view.texture(6, { inner: gl.RGBA8, width: 1, tall: 1 });
    const chance = dice(20), stars = new Float32Array(8 * RINGS);
    for (let k = 0; k < RINGS; k++) {
      const bright = chance(), rare = bright ** 3; // many faint ones, a few strong ones
      stars.set([chance(), 0.32 + 0.3 * chance() + 0.5 * chance() ** 7, 0.22 + 0.78 * rare, 0.35 + 0.65 * bright], 4 * k);
      stars.set([chance(), 0.25 + 0.75 * rare, 2.2 * (chance() - 0.5), chance()], 4 * (RINGS + k));
    }
    view.texture(7, { inner: gl.RGBA16F, width: RINGS, tall: 2, filter: gl.NEAREST, data: stars });
    this.plate = gl.createFramebuffer();
    view.made.push(() => gl.deleteFramebuffer(this.plate));
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.plate);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, trails, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  resize(W, H) {
    const { gl, canvas } = this.view, scale = W / canvas.clientWidth, unit = Math.min(canvas.clientHeight, 300 + canvas.clientWidth * 0.5) * scale;
    this.above = Math.round(unit * 0.32);
    this.land = this.above + Math.round(unit * 0.16);
    gl.activeTexture(gl.TEXTURE6);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, plant(W, this.land, this.above, unit, scale));
  }
  /** Where the pole is, where the present points to, and how far out the lowest tone is. */
  place(width) {
    const { title, bottom } = this.view, narrow = 1 - Math.min(1, Math.max(0, (width / bottom - 0.6) / 0.9));
    const x = width * (0.655 - 0.095 * narrow), y = bottom * (0.56 + 0.055 * narrow), look = 0.42 + 0.76 * narrow;
    const top = title.right > x && title.bottom > 0 ? title.bottom - 20 : 14; // the lowest tones may begin behind the title, or the circles get too tight
    const reach = Math.max(60, Math.min((width - x - 80 + 68 * narrow) / Math.cos(look), (y - top) / Math.sin(look)));
    Object.assign(this, { x, y, look, reach, gap: Math.max(3.5 - 0.5 * narrow, Math.hypot(Math.max(x, width - x), y) / (RINGS - 2)) });
  }

  draw(frame) {
    const { view } = this, { gl } = view, { standing, gone, width, W, H, scale, wind } = frame, still = view.calm.matches;
    this.place(width);
    if (!still) {
      this.flow = (this.flow + gone * (0.004 + 0.02 * wind)) % GRAIN;
      this.sway = (0.02 + 0.16 * wind) * (0.6 + 0.4 * Math.sin(view.time * 1.3) * Math.sin(view.time * 0.47 + 1));
    }
    const past = this.record(frame, still);
    if (past) this.expose(frame, past, still);
    const { uniforms: u } = this.show, newest = view.row + Math.min(1, (frame.now - (view.since ?? frame.now)) / 93) - 1;
    view.common(this.show, frame);
    gl.uniform1f(u.gap, this.gap);
    gl.uniform1f(u.reach, this.reach);
    gl.uniform2f(u.pole, this.x * scale, H - this.y * scale);
    gl.uniform3f(u.look, this.look, still ? 0 : ((this.laps * PAST + newest) * SWEEP / SPAN / ROWS) % (2 * Math.PI), still ? 0 : newest);
    gl.uniform4f(u.frame, scale, frame.high * HORIZON - this.above, this.land, this.sway);
    gl.uniform2f(u.head, Math.max(1, view.title.right), Math.max(1, view.title.bottom));
    gl.uniform1f(u.flow, this.flow);
    view.fill();
  }
  /** How many moments have to be painted: the new ones, or all if something else has changed. */
  record({ standing }, still) {
    const { view } = this, steps = (view.row - this.row + PAST) % PAST;
    if (view.row < this.row) this.laps++;
    this.row = view.row;
    if (view.playing && !this.playing && view.alive < 0.5) this.real = 0;
    this.playing = view.playing;
    this.real = Math.min(PAST, this.real + steps);
    // what has been heard stays as it was, also after the end, until somebody moves a slider
    const state = [view.layers[0].color, this.gap.toFixed(2), this.reach.toFixed(0), still].join();
    const mix = standing.map((l) => [l.index, (5 * l.presence).toFixed(0), l.level, l.gain]).join(), moved = mix !== this.mix && (!view.playing || view.alive < 0.3);
    if (moved && !view.playing) this.real = 0;
    const changed = state !== this.state || moved;
    Object.assign(this, { state, mix });
    return changed || (still && steps) ? PAST : steps;
  }
  /** Paint the newest moments. */
  expose(frame, rows, still) {
    const { view, shapes, paint } = this, { gl } = view, { uniforms: u } = paint, { standing, W, H } = frame, kinds = [];
    shapes.fill(0);
    standing.forEach((layer, i) => {
      for (let p = 0; p < POINTS; p++) shapes[i * POINTS + p] = still && view.playing ? layer.now[p] : height(layer.typical[p] * layer.level ** 2 * layer.gain);
      kinds.push(layer.group === "birds" || layer.group === "animals" ? 1 : 0, layer.group === "storm" ? 1 : 0, layer.usual);
    });
    gl.activeTexture(gl.TEXTURE5);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, POINTS, SOUNDS, gl.RED, gl.FLOAT, shapes);
    view.common(paint, frame);
    gl.uniform1f(u.newest, view.row - 1);
    gl.uniform1f(u.gap, this.gap);
    gl.uniform1f(u.reach, this.reach);
    gl.uniform1f(u.real, this.real);
    gl.uniform1f(u.still, still && view.playing ? 1 : 0);
    if (standing.length) gl.uniform3fv(u["kind[0]"], kinds);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.plate);
    gl.viewport(0, 0, RINGS, PAST);
    const used = Math.min(RINGS, Math.ceil(Math.hypot(Math.max(this.x, frame.width - this.x), this.y) / this.gap) + 2);
    gl.enable(gl.SCISSOR_TEST);
    const first = view.row - rows + 1; // may lie before the seam
    for (const [from, to] of rows >= PAST ? [[0, PAST]] : [[Math.max(0, first), view.row + 1], [first + PAST, PAST]]) {
      if (from >= to || from < 0) continue;
      gl.scissor(0, from, used, to - from);
      view.fill();
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, W, H);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE4);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  /**
   * The names stand beside the present, as far from the pole as their sound is high. Those that would cover each other make
   * room downwards, away from the trails, always in the same order, and move up again where the buttons begin.
   */
  spot(layer) {
    const { view, look } = this, width = view.canvas.clientWidth, placed = [], apart = 19.5;
    const meet = (a, b) => Math.abs(a.x - b.x) < (a.wide + b.wide) / 2;
    for (const one of view.layers.filter((l) => l.presence > 0.01).sort((a, b) => a.usual - b.usual)) {
      const far = this.reach * (CORE + (1 - CORE) * (1 - view.peak(one) / (POINTS - 1))), wide = one.label.length * 7.5 + 28;
      const name = { one, wide, x: Math.min(width - wide / 2 - 8, this.x + far * Math.cos(look) + 10 * Math.sin(look) + wide / 2 - 4), y: this.y - far * Math.sin(look) + 10 * Math.cos(look) };
      for (const other of placed) if (meet(name, other)) name.y = Math.max(name.y, other.y + apart);
      placed.push(name);
    }
    for (let n = placed.length - 1; n >= 0; n--) {
      placed[n].y = Math.min(placed[n].y, view.bottom - 145);
      for (const other of placed.slice(n + 1)) if (meet(placed[n], other)) placed[n].y = Math.min(placed[n].y, other.y - apart);
    }
    return placed.find((name) => name.one === layer);
  }
};
}
