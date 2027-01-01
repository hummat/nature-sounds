// The mountain lake: every sound is a mountain ridge in the shape of its frequencies, the trees on the shore are the finished
// mix, and the lake holds what was heard in the last half minute. Low tones are on the left, high tones on the right.
{
const FINE = 512, TREES = 96, SHOWERS = 7;

/** Two passes: LAND is everything above the shoreline, WATER puts it on the screen and mirrors it in the lake. */
const LAKE = `
uniform float waves, trees;
uniform float stand[${SOUNDS}]; // 0 far to 1 near
uniform sampler2D heights, wood, sight;
uniform vec4 lake;          // wind speed in m/s, how much of it is a gust (0 to 1), roughness from rain, how far the wind has pushed the water
uniform vec2 shower;        // share of places hit by a drop, how much the drops differ in size (mm)
uniform vec4 turn[${SHOWERS}]; // drops fall in turns, each time on a shifted grid: shift, age (0 to 1), number
`;
const LAND = `${COMMON}${SKY}${LAKE}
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
    vec4 rise = texture(heights, vec2((p.x * ${FINE - 1}. + .5) / ${FINE}., (float(i) + .5) / ${SOUNDS}.)); // smooth crest, rough crest, loudness
    float inside = smoothstep(-edge, edge, rise.g - y) * smoothstep(0., .25, tint[i].a);
    if (inside <= 0.) continue;
    float near = stand[i], slope = max(0., rise.r - y), h = rise.b;
    vec3 hue = tint[i].rgb, body = mix(mix(haze, hue, mix(.50, .34, night)), hue * mix(.52, .24, night), .20 + .5 * near);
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

const WATER = `${COMMON}${LAKE}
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

PICTURES.lake = class {
  static label = "Mountain lake";
  constructor(view) {
    const { gl } = view, samplers = { heights: 4, wood: 5, sight: 6 };
    Object.assign(this, { view, drift: 0 });
    this.passes = [LAND, WATER].map((fragment) => view.program(fragment, { samplers }));
    this.crests = new Float32Array(4 * FINE * SOUNDS); // smooth crest, rough crest, loudness, unused
    this.wood = new Float32Array(TREES);
    this.spread = Float32Array.from({ length: TREES }, (_, n) => 0.55 + 0.6 * (Math.sin(n * 12.9898) * 43758.5453 % 1 + 1) % 1);
    for (const layer of view.layers) Object.assign(layer, { foot: 0, depth: 0 });
    view.texture(4, { inner: gl.RGBA16F, width: FINE, tall: SOUNDS });
    view.texture(5, { inner: gl.R16F, width: TREES, tall: 1, filter: gl.NEAREST });
    // the land as the lake sees it, with smaller and smaller copies for blurred reflections
    const seen = view.texture(6, { inner: gl.RGBA8, width: 1, tall: 1 });
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 6); // 64 pixels in one are the most any wind asks for
    this.sight = gl.createFramebuffer();
    view.made.push(() => gl.deleteFramebuffer(this.sight));
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sight);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, seen, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  resize(W, H) {
    const { gl } = this.view;
    gl.activeTexture(gl.TEXTURE6);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }

  draw(frame) {
    const { view, wood, spread } = this, { gl, mix } = view, { standing, toward, gone, width, tall, H, high, level } = frame;
    if (this.wide !== width) { this.wide = width; this.terrain(width / (0.57 * tall)); }
    standing.forEach((layer, n) => {
      const near = standing.length > 1 ? n / (standing.length - 1) : 0.6, foot = 0.05 + (width < 700 ? 0.14 : 0.24) * (1 - near) * Math.min(1, standing.length / 5);
      const settle = layer.presence < 0.1 ? 1 : toward(0.5);
      layer.foot += (foot - layer.foot) * settle;
      layer.depth += (near - layer.depth) * settle;
      this.rise(layer, 4 * FINE * n);
    });
    const trees = Math.min(TREES, Math.max(30, Math.round(width / 17)));
    for (let n = 0; n < trees; n++) {
      const at = ((n + 0.5) / trees) * (POINTS - 1), k = Math.floor(at), h = mix[k] + (mix[Math.min(POINTS - 1, k + 1)] - mix[k]) * (at - k);
      const goal = 0.026 + 0.030 * spread[n] + 0.29 * h * spread[n] ** 0.8;
      wood[n] += (goal - wood[n]) * (goal > wood[n] ? toward(0.07) : toward(0.35));
    }
    gl.activeTexture(gl.TEXTURE4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, FINE, SOUNDS, gl.RGBA, gl.FLOAT, this.crests);
    gl.activeTexture(gl.TEXTURE5);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TREES, 1, gl.RED, gl.FLOAT, wood);
    const surf = view.ease("surf", level("swell", "breakers"), toward(1.2)), { lake, turns } = this.ruffle(gone);
    this.passes.forEach((pass, n) => {
      const { uniforms: u } = pass, land = n === 0;
      view.common(pass, frame);
      gl.uniform1f(u.waves, surf);
      gl.uniform1f(u.trees, trees);
      gl.uniform4f(u.lake, ...lake);
      gl.uniform2f(u.shower, ...this.shower);
      gl.uniform4fv(u["turn[0]"], turns);
      if (standing.length) gl.uniform1fv(u["stand[0]"], standing.map((l) => l.depth));
      gl.bindFramebuffer(gl.FRAMEBUFFER, land ? this.sight : null);
      if (land) { // the sky and a strip below the shoreline, which the smaller copies mix in
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(0, Math.max(0, Math.floor(H - high * view.shore - 64)), frame.W, H);
      }
      view.fill();
      if (land) {
        gl.disable(gl.SCISSOR_TEST);
        gl.activeTexture(gl.TEXTURE6);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
    });
  }
  /** What wind and rain do to the lake at this moment. */
  ruffle(gone) {
    const { view } = this, { wind, rain } = view.weather, still = view.calm.matches, ease = (key, goal, seconds) => (this[key] = (this[key] ?? goal) + (goal - (this[key] ?? goal)) * (1 - Math.exp(-gone / seconds)));
    const speed = ease("speed", wind, still ? 3 : 0.3), usual = ease("usual", wind, 20), fall = ease("fall", rain, 1);
    if (!still) this.drift = (this.drift + gone * (0.02 + 0.022 * speed)) % GRAIN;
    // Marshall and Palmer (1948): drops get rarer with their size (mm), by this factor per mm; only those above 1 mm make rings one can see
    const rarer = 4.1 * Math.max(fall, 1e-3) ** -0.21;
    this.shower = [Math.min(1, 6 * Math.exp(-rarer)), 1 / rarer];
    const turns = Array.from({ length: SHOWERS }, (_, k) => {
      const at = 0.75 * view.time + k / SHOWERS, n = Math.floor(at);
      return [(0.755 * n + 0.41 * k) % 1, (0.57 * n + 0.29 * k) % 1, at - n, n];
    }).flat();
    return { lake: [speed, Math.min(1, Math.max(0, (speed - usual) / (1.5 + 0.6 * usual))), 0.0006 * fall, this.drift], turns };
  }
  /** The crest of a ridge: a curve through the loudness of its pitches on rolling land, plus some rock. */
  rise({ foot, presence, now, ground }, start) {
    const { crests, view: { room } } = this;
    for (let i = 0; i < FINE; i++) {
      const h = presence * Math.max(0, course(now, (i / (FINE - 1)) * (POINTS - 1))), up = Math.min(1, h / 0.3);
      const smooth = foot * (0.45 + 0.55 * up * up * (3 - 2 * up)) + ground[2 * i] + h * room, n = start + 4 * i;
      crests[n] = smooth;
      crests[n + 1] = smooth + ground[2 * i + 1] * (0.3 + h);
      crests[n + 2] = h;
    }
  }
  /** The land itself keeps its shape on every screen width. */
  terrain(wide) {
    for (const layer of this.view.layers) {
      layer.ground = Float32Array.from({ length: 2 * FINE }, (_, n) => {
        const x = ((n >> 1) / FINE) * wide, seed = layer.index;
        return n % 2 ? 0.010 * (rolling(60 * x, seed) - 0.5) + 0.006 * (rolling(170 * x, seed + 50) - 0.5) : 0.022 * rolling(3.1 * x, seed + 7) + 0.010 * rolling(9 * x, seed + 20);
      });
    }
  }
  /** The names stand on the highest point of their ridge. */
  spot(layer) {
    const { view } = this, top = view.peak(layer);
    return { x: (top / (POINTS - 1)) * view.canvas.clientWidth, y: view.bottom * view.shore * (1 - layer.foot - view.room * layer.now[top] * layer.presence) - 16 };
  }
};
}
