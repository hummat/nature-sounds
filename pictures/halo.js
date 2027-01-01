// Halo: a low sun or moon over calm water, and around it a ring of light for every sound, like ice crystals make them. Along a
// ring pitch runs clockwise, low tones on the left and high ones on the right, at the same angle on every ring. The louder a
// pitch, the farther its light reaches outwards from the fine inner edge. The farthest sounds have the widest rings.
{
const FINE = 256;

// all lengths are in device pixels, heights count from the horizon
const HALO = `${COMMON}
uniform float css, horizon, room; // one CSS pixel, height of the sky, most that the light of a ring can reach
uniform vec3 fan;            // middle of the rings, angle from the top to the last pitch
uniform vec3 lamp;           // sun or moon: place, radius
uniform vec3 drift;          // how far the clouds and the water have moved, how rough the water is
uniform float ring[${SOUNDS}]; // radius of the inner edge
uniform vec2 reach;          // radius of the smallest ring and of all rings together
uniform sampler2D shape;     // for every ring along its angle: height, how much louder than usual, height smoothed

/** Four smooth random patterns at once; they repeat after ${GRAIN} steps, so they can drift for hours without a jump. */
vec4 swirl(vec2 p) { vec2 i = floor(p), f = fract(p); return texture(grain, (i + .5 + f * f * (3. - 2. * f)) / ${GRAIN}.); }

/** Thin high cloud, drawn out to long fibres; p in heights of the sky. */
float cirrus(vec2 p, bool sharp) {
  p = vec2(p.x + .5 * p.y, p.y - .20 * p.x);
  vec4 broad = swirl(p * vec2(1.1, 2.4) + vec2(drift.x, 3.));
  if (!sharp) return .50 * broad.r + .25;
  vec4 fine = swirl(p * vec2(2.6, 11.) + vec2(2. * drift.x + 1.5 * broad.g, 2.5 * broad.b));
  return .50 * broad.r + .30 * fine.r + .20 * swirl(p * vec2(6., 37.) + vec2(4. * drift.x + 2. * fine.g, 4. * broad.b)).r;
}

/** The light of all rings at q, seen from their middle, and its strength. soft: width of the edges; rim: light of the fine inner edges. */
vec4 rings(vec2 q, float soft, float ice, out float rim) {
  rim = 0.;
  float far = length(q);
  if (far > reach.y + room || far < reach.x - room) return vec4(0);
  float angle = atan(q.x, q.y), u = .5 + .5 * angle / fan.z;
  float beyond = max(0., abs(angle) - fan.z) * far / room, ends = exp(-.3 * beyond * beyond), fine = min(1., 1.3 * css / soft);
  vec4 sum = vec4(0);
  for (int i = 0; i < count; i++) {
    float d = far - ring[i];
    if (d < -room || d > 1.5 * room) continue;
    vec4 s = texture(shape, vec2(u, (float(i) + .5) / ${SOUNDS}.)) * ends;
    float h = s.r, t = max(d, 0.) / (room * (.03 + .97 * h)), there = smoothstep(.0, .14, h);
    float body = smoothstep(-.7 * soft, .9 * soft, d) * smoothstep(1.03, .60, t) * (.34 + .66 * exp(-3.2 * t)) * there * (.55 + .8 * ice) * (1. + 1.2 * s.g);
    float line = exp(-d * d / (soft * soft)) * (.055 + there * (.10 + .32 * smoothstep(0., .6, h)) + .5 * s.g) * fine;
    float around = max(0., 1. - abs(d / room - .35 * h)), glow = s.b * around * around * around * (.14 + 1.2 * s.g);
    // redder inside and bluer outside, as the ice bends the light
    vec3 hue = tint[i].rgb;
    vec3 shade = mix(mix(hue, mix(vec3(.95, .45, .20), vec3(1., .60, .42), night), .36 * exp(-7. * t)), mix(vec3(.35, .55, .85), vec3(.66, .80, 1.), night), .26 * smoothstep(.3, 1., t));
    rim += tint[i].a * line;
    sum += tint[i].a * vec4(shade * body + mix(hue, vec3(1., .94, .86), .45) * line + hue * glow, body + line + glow);
  }
  return sum;
}

/** Everything above the horizon. */
vec3 scene(vec2 p, float soft, bool mirrored) {
  vec2 q = p - lamp.xy, from = p - fan.xy;
  float v = p.y / horizon, s = length(q) / lamp.z, far = length(from), heavy = smoothstep(.15, .9, cloud);
  vec3 day = mix(mix(vec3(.93, .84, .74), vec3(.72, .80, .85), smoothstep(0., .42, v)), vec3(.57, .71, .81), smoothstep(.3, 1.1, v));
  vec3 dark = mix(mix(vec3(.17, .20, .27), vec3(.060, .090, .150), smoothstep(0., .5, v)), vec3(.022, .038, .072), smoothstep(.35, 1.1, v));
  day = mix(day, vec3(.66, .71, .74), .55 * heavy);
  vec3 c = mix(day, dark, night);
  // inside the rings the sky is darker
  float within = 1. - smoothstep(.45 * reach.x, 1.08 * reach.y, far);
  c *= mix(vec3(1), mix(vec3(.62, .76, .87), vec3(.55, .62, .72), night), within);
  float ice = cirrus(p / horizon, !mirrored), veil = smoothstep(.50 - .2 * heavy, .80, ice) * smoothstep(.02, .3, v);
  c = mix(c, mix(mix(vec3(.97, .95, .92), vec3(.80, .83, .85), heavy), mix(vec3(.13, .17, .24), vec3(.105, .130, .175), heavy), night), veil * mix(.5, .55, night));
  // stars
  if (night > .05 && !mirrored) {
    vec2 cell = p / (24. * css), id = floor(cell); float seed = hash(id);
    if (seed > .84) {
      float d = length(fract(cell) - .2 - .6 * vec2(hash(id + 3.), hash(id + 8.))) * 24., big = fract(seed * 57.);
      c += night * vec3(.80, .87, 1.) * smoothstep(.10, .7, v) * (1. - .9 * heavy) * (1. - .7 * veil) * smoothstep(.7 + .9 * big * big, .0, d) * (.75 + .25 * sin(time * (.4 + big) + seed * 40.));
    }
  }
  // the lamp and its light in the haze
  float dim = 1. - .55 * heavy;
  c += dim * mix(vec3(.34, .23, .09), vec3(.22, .23, .24), night) * (.40 * exp(-.22 * s) + .40 * exp(-.6 * max(0., s - 1.)) + .9 * exp(-2. * max(0., s - 1.)));
  // rings
  float rim; vec4 light = rings(from, soft, ice, rim);
  if (light.a > .002) {
    // at night it adds to the dark sky, by day it colours the bright one
    float cover = 1. - exp(-1.9 * light.a);
    vec3 hue = light.rgb / light.a, clear = mix(hue, hue / max(hue.r, max(hue.g, hue.b)), .38);
    c = mix(mix(mix(c, clear, .92 * cover), vec3(1., .97, .88), min(.9, 1.9 * rim)), c * (1. - .35 * cover) + light.rgb, night);
    // single crystals glitter in it
    vec2 cell = p / (6. * css), id = floor(cell); float seed = hash(id);
    if (seed > .86 && !mirrored) {
      float d = length(fract(cell) - .2 - .6 * vec2(hash(id + 5.), hash(id + 11.))) * 6.;
      c += mix(vec3(.3), hue + .25, night) * min(.8, light.a) * smoothstep(1.1, .1, d) * (.5 + .4 * sin(time * (.3 + fract(seed * 77.)) + seed * 90.));
    }
  }
  float face = 1. - smoothstep(-1., 1., (length(q) - lamp.z) / max(soft, css));
  if (face > 0.) {
    vec2 on = q / lamp.z;
    float seas = swirl(on * 1.5 + 9.).r * .55 + swirl(on * 3.7 + 31.).g * .28 + swirl(on * 9. + 50.).b * .17, limb = sqrt(max(0., 1. - dot(on, on)));
    vec3 moon = vec3(1., .96, .86) * (.80 + .20 * smoothstep(.30, .62, seas)) * (.84 + .16 * limb);
    c = mix(c, mix(vec3(1., .965, .86), moon, night) * mix(1., mix(.96, .62, night), heavy), face);
  }
  // lightning
  if (flash.y > .002) {
    float beside = (p.x - flash.x * size.x) / horizon;
    c += SPARK * flash.y * (.08 + (.20 + .8 * ice) * exp(-beside * beside * mix(7., 1.4, flash.w)) * smoothstep(-.1, .7, v));
  }
  if (flash.z > .004 && v < 1.) { vec4 b = texture(bolt, vec2(p.x / size.x, v)); c += flash.z * (vec3(1., .97, 1.) * b.r * 1.4 + SPARK * b.g); }
  // haze and a far shore
  vec3 haze = mix(mix(vec3(.90, .86, .81), vec3(.70, .74, .76), heavy), vec3(.15, .18, .235) * (1. - .4 * heavy), night);
  haze += (1. - night * .55) * dim * vec3(.16, .11, .05) * exp(-abs(q.x) / (4. * lamp.z));
  c = mix(c, haze, .75 * exp(-v * 26.));
  if (v > .06) return c;
  float x = p.x / horizon, apart = q.x / (4.5 * lamp.z), low = 1. - exp(-apart * apart); // the land opens below the lamp
  float hills = horizon * (low * (.036 * smoothstep(.3, .95, swirl(vec2(x * 1.3 + 4., 7.)).r) + .009 * swirl(vec2(x * 9., 2.)).g + .004 * swirl(vec2(x * 34., 5.)).b) - .003);
  vec3 land = mix(haze, mix(vec3(.36, .46, .52), vec3(.025, .040, .062), night), mix(.52, .80, night) * (.6 + .4 * smoothstep(0., .05, v)));
  return mix(c, land, smoothstep(.8 * soft, -.8 * soft, p.y - hills));
}

/** Calm water; depth from 0 at the horizon to 1 at the bottom. */
vec3 water(float x, float under) {
  float tall = size.y - horizon, depth = under / tall, v = depth + .05;
  // everything shrinks and flattens with the distance
  vec2 at = vec2((x - lamp.x) / tall / v, 2.6 * log(v) - .25 / v);
  vec4 large = swirl(at * vec2(1.1, 3.4) + vec2(-drift.y, 2.)), small = swirl(at * vec2(4.2, 13.) + vec2(-2. * drift.y, .6 * drift.y));
  float rough = drift.z, a = large.r - .5, b = small.r - .5;
  float tilt = (a * .8 + b * (.35 + rough)) * (.3 + rough);
  float away = smoothstep(0., .12, depth);
  vec2 p = vec2(x + (large.g - .5 + .8 * (small.g - .5)) * rough * 26. * css * away, under * 1.02 + abs(tilt) * tall * (.10 + .34 * depth) * away);
  vec3 c = scene(p, css * (1.6 + (5. + 22. * rough) * depth), true);
  c *= mix(vec3(.90, .94, .96), vec3(.74, .80, .86), night);
  c *= 1. + tilt * mix(.22, .9, night) * away;
  // the glade of light below the lamp: small slopes that mirror it
  float side = (x - lamp.x) / (lamp.z * (.55 + 1.6 * depth + 1.8 * rough * depth)), share = exp(-side * side);
  float glint = smoothstep(.72 - .42 * share, .95 - .30 * share, .55 * small.b + .45 * large.b + .1 * small.a);
  c += mix(vec3(.62, .50, .30), vec3(.60, .60, .54), night) * share * glint * (1. - .65 * cloud) * smoothstep(1., .25, depth);
  return mix(c, ground, smoothstep(.38, 1., depth));
}

void main() {
  float down = full - gl_FragCoord.y, y = horizon - down;
  if (down > size.y) { color = vec4(ground, 1); return; }
  vec3 c = y >= 0. ? scene(vec2(gl_FragCoord.x, y), 1.1 * css, false) : water(gl_FragCoord.x, -y);
  color = vec4(c + (hash(gl_FragCoord.xy + fract(time)) - .5) / 128., 1);
}`;

PICTURES.halo = class {
  static label = "Halo";
  constructor(view) {
    const { gl } = view;
    Object.assign(this, { view, clouds: 0, stream: 0, even: new Float32Array(POINTS), soft: new Float32Array(POINTS), more: new Float32Array(POINTS) });
    this.pass = view.program(HALO, { samplers: { shape: 4 } });
    this.shapes = new Float32Array(4 * FINE * SOUNDS);
    view.texture(4, { inner: gl.RGBA16F, width: FINE, tall: SOUNDS });
    for (const layer of view.layers) Object.assign(layer, { place: 0, usual: Float32Array.from(layer.now) });
  }

  draw(frame) {
    const { view, pass } = this, { gl } = view, { standing, toward, gone, scale, width, wind } = frame;
    // the nearest sound has the innermost ring; those on their way out no longer count
    const staying = standing.filter((layer) => layer.level > 0.004), settle = toward(0.9);
    this.crowd = this.crowd === undefined ? staying.length : this.crowd + (staying.length - this.crowd) * settle;
    standing.forEach((layer, n) => {
      const place = staying.filter((other) => standing.indexOf(other) > n).length;
      if (layer.presence < 0.1) {
        layer.place = Math.min(place, Math.max(0, this.crowd - 1)); // a new one starts inside the others' circle
        layer.usual.set(layer.shape); // so that it doesn't begin with a flash
      } else layer.place += (place - layer.place) * settle;
      this.bend(layer, 4 * FINE * n, toward(5));
    });
    const sky = this.layout(width, Math.max(1, this.crowd));
    if (!view.calm.matches) {
      this.clouds = (this.clouds + gone * (0.003 + 0.02 * wind)) % GRAIN;
      this.stream = (this.stream + gone * (0.05 + 0.12 * wind)) % GRAIN;
    }
    view.common(pass, frame);
    const { uniforms: u } = pass, radii = standing.map((layer) => this.radius(layer) * scale);
    gl.activeTexture(gl.TEXTURE4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, FINE, SOUNDS, gl.RGBA, gl.FLOAT, this.shapes);
    gl.uniform1f(u.css, scale);
    gl.uniform1f(u.horizon, sky.horizon * scale);
    gl.uniform1f(u.room, sky.band * 1.1 * scale);
    gl.uniform3f(u.fan, sky.x * scale, sky.y * scale, sky.angle);
    gl.uniform3f(u.lamp, sky.x * scale, sky.lamp * 1.12 * scale, sky.lamp * scale);
    gl.uniform3f(u.drift, this.clouds, this.stream, Math.min(1, 0.12 + 0.6 * wind + 0.3 * frame.rain));
    gl.uniform2f(u.reach, sky.inner * scale, sky.outer * scale);
    if (radii.length) gl.uniform1fv(u["ring[0]"], radii);
    view.fill();
  }

  /** Where everything is, in CSS pixels: as large as the title, the edges and the number of rings allow. */
  layout(width, crowd) {
    const { view: { bottom, shore, title } } = this, open = Math.min(1, Math.max(0, (0.84 - shore) / 0.22));
    const horizon = bottom - (0.2 * bottom + open * Math.max(0, Math.min(190, 0.28 * bottom) - 0.2 * bottom)), edge = 10, top = Math.min(56, Math.max(14, title.bottom));
    // the largest half circle that keeps clear of the title and the edges
    let x = width / 2, half = 0;
    for (let k = 0; k <= 100; k++) {
      const at = width * (0.5 + 0.0025 * k), beside = Math.max(0, at - title.right - 12), under = horizon - Math.max(0, title.bottom) - 14;
      const free = Math.min(width - edge - at, beside ? 0.95 * Math.hypot(beside, under) : 0.93 * under, 0.93 * (horizon - top)); // less, as the middle lies a little above the horizon
      if (free > half + 0.1) { half = free; x = at; }
    }
    const beside = Math.max(0, x - title.right - 12), under = horizon - Math.max(0, title.bottom) - 14, high = horizon - (beside ? top : Math.max(top, title.bottom + 14));
    // too many rings for it: a larger circle that the edges cut off, its middle below the horizon
    const tight = Math.min(1, Math.max(0, (crowd * 42 - 0.7 * half) / 240)), extra = Math.max(0, high - half);
    const sink = -0.07 * half + tight * 0.5 * Math.min(extra, half), outer = Math.min(half + tight * (extra + Math.max(0, sink)), Math.hypot(beside, under + sink));
    const lamp = Math.max(11, half > 250 ? 0.085 * half : 0.055 * half + 7.5), least = Math.max(0.30 * half, sink + 3.8 * lamp);
    const band = Math.min(0.23 * outer, (outer - least) / crowd), inner = outer - band * crowd;
    const angle = Math.asin(Math.min(0.9994, (Math.min(x, width - x) - 6) / outer));
    return (this.sky = { horizon, x, y: -sink, outer, band, inner, angle, lamp });
  }
  radius(layer) { return this.sky.inner + this.sky.band * layer.place; }

  /** The light along a ring: a curve through the loudness of its pitches. */
  bend({ now, usual, presence }, start, slowly) {
    const { shapes, even, soft, more } = this;
    for (let p = 0; p < POINTS; p++) {
      const at = (k) => now[Math.min(POINTS - 1, Math.max(0, p + k))];
      usual[p] += (now[p] - usual[p]) * slowly;
      more[p] = Math.min(0.45, Math.max(0, now[p] - usual[p] - 0.05));
      even[p] = 0.64 * at(0) + 0.18 * (at(-1) + at(1));
      soft[p] = 0.3 * at(0) + 0.22 * (at(-1) + at(1)) + 0.13 * (at(-2) + at(2));
    }
    for (let i = 0; i < FINE; i++) {
      const at = (i / (FINE - 1)) * (POINTS - 1), n = start + 4 * i;
      shapes[n] = presence * Math.max(0, course(even, at));
      shapes[n + 1] = presence * Math.max(0, course(more, at));
      shapes[n + 2] = presence * Math.max(0, course(soft, at));
    }
  }

  /** The names stand at the loudest pitch of their ring, just inside it, where they don't cover its light. */
  spot(layer) {
    const { sky, view } = this;
    if (!sky) return;
    const top = view.peak(layer), turn = ((2 * top) / (POINTS - 1) - 1) * sky.angle;
    const far = this.radius(layer) - 11 * Math.cos(turn) - (1.5 * layer.label.length + 5) * Math.sin(turn) ** 2;
    return { x: sky.x + far * Math.sin(turn), y: sky.horizon - sky.y - far * Math.cos(turn) };
  }
};
}
