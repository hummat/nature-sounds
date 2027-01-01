// The mountain lake: every sound is a mountain ridge in the shape of its frequencies, the trees on the shore are the finished
// mix, and the lake holds what was heard in the last half minute. Low tones are on the left, high tones on the right.
{
const FINE = 512, TREES = 96, SHOWERS = 7;

/** Two passes: LAND is everything above the shoreline, WATER puts it on the screen and mirrors it in the lake. */
const LAKE = `
uniform float waves, trees;
uniform float scale;        // of firs, spurs and crest: 1, and smaller on a narrow screen
uniform float stand[${SOUNDS}]; // 0 far to 1 near
uniform sampler2D heights, wood, sight, usual, twigs, forests, slopes;
uniform vec4 lake;          // wind speed in m/s, how much of it is a gust (0 to 1), roughness from rain, how far the wind has pushed the water
uniform vec2 shower;        // share of places hit by a drop, how much the drops differ in size (mm)
uniform vec4 turn[${SHOWERS}]; // drops fall in turns, each time on a shifted grid: shift, age (0 to 1), number

/** Four smooth random patterns at once; they repeat after ${GRAIN} steps, so the water can drift for hours without a jump. */
vec4 swirl(vec2 p) { vec2 i = floor(p), f = fract(p); return texture(grain, (i + .5 + f * f * (3. - 2. * f)) / ${GRAIN}.); }
`;
// Its own sky instead of SKY, with more depth at night, and noise that is read instead of computed.
const LAND = `${COMMON}${LAKE}
float billow(vec2 p) {
  const mat2 turn = mat2(1.6, 1.2, -1.2, 1.6);
  float sum = .5 * swirl(p).r; p = turn * p; sum += .27 * swirl(p).g; p = turn * p; sum += .15 * swirl(p).b;
  return sum + .08 * swirl(turn * p).a;
}

vec3 sky(float y) {
  vec3 day = mix(vec3(1., .87, .67), vec3(.72, .85, .86), smoothstep(0., .42, y));
  day = mix(day, vec3(.27, .53, .70), smoothstep(.25, 1.1, y));
  vec3 dark = mix(vec3(.085, .215, .330), vec3(.022, .080, .175), smoothstep(-.05, .50, y));
  dark = mix(dark, vec3(.006, .020, .066), smoothstep(.35, 1.05, y));
  return mix(day, dark, night);
}

/** Sky with sun, moon, stars, clouds and lightning. */
vec3 heaven(vec2 p, float wide, float edge) {
  float y = p.y;
  vec3 c = sky(y);
  vec2 q = vec2(p.x * wide, y), sun = sunAt(wide), moon = moonAt(wide);
  float s = length(q - sun), m = length(q - moon);
  c += (1. - night) * (vec3(1., .80, .52) * (.42 * exp(-s * 5.) + .5 * exp(-s * 22.)) + vec3(1., .95, .82) * (1. - smoothstep(.034, .034 + 3. * edge, s))) * (1. - .75 * cloud);
  c += night * vec3(.46, .56, .60) * (.17 * exp(-m * 2.6) + .30 * exp(-m * 15.)) * (1. - .8 * cloud);
  float disc = night * (1. - smoothstep(.044, .044 + 2.5 * edge, m));
  if (disc > 0.) { // its seas are dark
    float sea = swirl((q - moon) * 38. + 3.).g, face = .68 + .25 * sea + .50 * sea * swirl((q - moon) * 110.).b;
    c = mix(c, vec3(1.02, .99, .89) * min(1., face) * (1. - 110. * m * m), disc * (1. - .85 * cloud));
  }
  float dark = night * smoothstep(.15, .7, y) * (1. - cloud) * step(.05, m);
  if (dark > .02) { // most stars are faint, and they crowd in the Milky Way
    float across = dot(q - vec2(.50 * wide, .62), vec2(-.55, .835)), dust = .6 * swirl(q * vec2(5., 7.)).r + .4 * swirl(q * 15. + 9.).g;
    float way = exp(-across * across * 26.) * smoothstep(.13, .68, dust) * smoothstep(.1, .5, m);
    c += dark * way * (vec3(.10, .15, .22) + vec3(.14, .07, .09) * smoothstep(.5, .9, dust));
    vec2 cell = q * 46., id = floor(cell); float seed = hash(id);
    if (seed > .74 - .42 * way) {
      float size = pow(fract(seed * 57.), 6.), d = length(fract(cell) - .2 - .6 * vec2(hash(id + 3.), hash(id + 8.))) / 46.;
      c += dark * mix(vec3(1., .86, .70), vec3(.78, .88, 1.), fract(seed * 23.)) * (.26 + .95 * size) * (1. - smoothstep(0., 1.1 * edge + .0004 + .0022 * size, d)) * (.72 + .28 * sin(time * (.5 + 1.6 * fract(seed * 91.)) + seed * 40.));
    }
  }
  // clouds, lit from inside by lightning
  float puff = billow(vec2(q.x * 1.3 + time * (.004 + .016 * wind), y * 3.4 - .8)), veil = smoothstep(.50 - .32 * cloud, .88 - .20 * cloud, puff) * smoothstep(.12, .5, y);
  vec3 lit = mix(vec3(.98, .93, .86), vec3(.13, .20, .24), night), heavy = mix(vec3(.45, .52, .55), vec3(.045, .075, .10), night);
  lit += mix(vec3(.10, .03, -.06) * exp(-s * 3.), vec3(.34, .40, .42) * exp(-m * 4.5), night); // they shine near the sun or the moon
  c = mix(c, mix(lit, heavy, smoothstep(.1, .75, cloud) * (.55 + .45 * puff)), veil * (.45 + .5 * cloud));
  float beside = (p.x - flash.x) * wide;
  c += SPARK * flash.y * (.10 + (.25 + .9 * puff) * exp(-beside * beside * mix(9., 1.4, flash.w)) * smoothstep(-.1, .6 - .3 * flash.w, y));
  if (flash.z > .004 && y < 1.) { vec4 b = texture(bolt, vec2(p.x, y)); c += flash.z * (vec3(1., .97, 1.) * b.r * 1.5 + SPARK * b.g); }
  return c;
}

/** One row of conifers; how much of the pixel they cover. */
float forest(vec2 p, float unit, float edge) {
  float cover = 0., x = p.x * trees;
  for (float d = -2.; d <= 2.; d++) {
    float n = floor(x) + d;
    if (n < 0. || n >= trees) continue;
    float tall = texelFetch(wood, ivec2(int(n), 0), 0).r, t = p.y / tall;
    if (t < 0. || t > 1.) continue;
    float grow = hash(vec2(n, 3.));
    float bend = wind * t * t * tall * (.05 * sin(time * (1.1 + grow) + n * .7) + .035);
    float off = (x - n - .13 - .74 * grow) / trees * unit - bend, side = sign(off);
    float tier = t * (10. + 7. * grow) + .32 * side + .57 * grow; // the branches of both sides don't meet
    float half_ = tall * (.076 + .054 * grow) * (1. - t) * (1.06 - .43 * fract(tier)) * (.63 + .64 * hash(vec2(n, floor(tier) + 9. * side))) + .0009;
    cover = max(cover, 1. - smoothstep(-edge, edge, abs(off) - half_));
  }
  return cover;
}

/** Sunbeams: light that falls between the clouds and fans out from the sun, more of it in hazy air. */
float beams(vec2 q, vec2 sun) {
  vec2 off = q - sun; float round_ = atan(off.x, -off.y), far = length(off);
  float fan = swirl(vec2(round_ * 4. + time * .018, 3.)).r * .5 + swirl(vec2(round_ * 11. - time * .027, 17.)).g * .3 + swirl(vec2(round_ * 27. + time * .02, 31.)).b * .2;
  return smoothstep(.30, .90, fan) * exp(-far * 1.1) * smoothstep(.0, .55, far) * smoothstep(1.9, .5, abs(round_));
}
/** Single calls light up the land: a glow where the call is, which runs outwards. */
vec3 lanterns(vec2 q, float wide) {
  vec3 sum = vec3(0);
  for (int i = 0; i < calling; i++) {
    float age = calls[i].y, lasts = .5 + min(2.5, calls[i].z), off = length((q - vec2(calls[i].x * wide, .10 + .10 * callers[i].a)) * vec2(1., 1.2));
    if (age > lasts + 2.) continue;
    float ring = (off - .16 * age) / .07, near = off / .15;
    sum += callers[i].rgb * (.3 + .7 * calls[i].w) * (exp(-ring * ring) * .55 * exp(-age * .9) + exp(-near * near) * smoothstep(0., .15, age) * smoothstep(lasts + 1., .2 * lasts, age));
  }
  return sum;
}

/** Everything above the shoreline; p.x from 0 to 1, p.y in heights of the sky. Only what can be seen is worked out. */
vec3 land(vec2 p, float blur) {
  float wide = size.x / (size.y * shore), y = p.y, edge = blur / (size.y * shore);
  vec2 q = vec2(p.x * wide, y);
  vec3 haze = mix(sky(.02), vec3(.62, .68, .70) * mix(1., .24, night), .5 * cloud) + SPARK * flash.y * .10;
  // the shore and its trees
  vec3 bark = mix(vec3(.075, .150, .125), vec3(.004, .014, .026), night) + SPARK * flash.y * .03;
  bark = mix(bark, haze, .10 + .22 * exp(-y * 22.));
  float cover = max(y < .47 ? forest(vec2(p.x, y - .006), wide, edge * .8) : 0., 1. - smoothstep(-edge, edge, y - .017 - .007 * swirl(vec2(q.x * 7., 1.)).r - .011 * swirl(vec2(q.x * 46., 5.)).r));
  if (cover > .99) return bark;
  vec2 lamp = mix(sunAt(wide), moonAt(wide), night);
  float side = clamp((lamp.x - q.x) * 2., -1., 1.); // where the light comes from: -1 left, 1 right
  vec3 shine = mix(vec3(1., .90, .62), vec3(.70, .86, 1.), night), lamps = night > .01 ? lanterns(q, wide) : vec3(0);
  // by day the shadows of clouds wander over the slopes, as fast as the wind blows
  float shade = .34 * (1. - night) * (1. - .8 * cloud) * smoothstep(.45, .75, swirl(vec2(q.x * 1.7 - 1.5 * gusts.z, y * 2.6 + 4.)).g);
  // ridges, from the near one to the far one, until nothing shines through any more
  vec3 c = vec3(0); float open = 1.;
  for (int i = count - 1; i >= 0 && open > .01; i--) {
    vec4 rise = texture(heights, vec2((p.x * ${FINE - 1}. + .5) / ${FINE}., (float(i) + .5) / ${SOUNDS}.)); // smooth crest, rough crest, loudness, how far the whole ridge is lifted
    float near = stand[i], k = float(i), tree = scale * mix(.009, .0145, near), top = rise.g - y;
    if (top < -tree) continue;
    // firs stand on the crest and all over the slope; they move with the ridge as a whole
    vec2 at = vec2(q.x + .377 * k, rise.a - y);
    float across = ${TREE} / tree, lod = max(0., log2(${WOOD}. * across * edge) - .7);
    if (top < edge) top += tree * smoothstep(.02, .07, rise.r) * textureLod(twigs, vec2(at.x * across, .5), lod + 1.).r;
    float inside = smoothstep(-edge, edge, top) * smoothstep(0., .25, tint[i].a) * smoothstep(0., .02, rise.r); // no land where the sound is silent
    if (inside <= 0.) continue;
    vec4 rock = textureLod(slopes, vec2(at.x + (mod(k, 2.) * 1.3 - .65) * at.y, at.y) * (.9 / scale) + .37 * k, 0.); // spurs run obliquely
    float down = max(0., rise.r - y), h = rise.b, firs = textureLod(forests, vec2(at.x * across, (at.y + .05 * rock.b) / tree / ${DEPTH}.), lod).r;
    vec3 hue = tint[i].rgb;
    // what faces the sun or the moon is lit, the whole flank and the spurs on it; clouds soften it
    float lean = 4. * (rise.r - texture(heights, vec2(p.x + .02 * side, (k + .5) / ${SOUNDS}.)).r);
    float relief = side * (rock.r - .5) + .5 * (rock.g - .5), lit = mix(clamp(.44 + .30 * lean / (1. + abs(lean)) + 1.4 * relief, 0., 1.), .45, .35 * cloud);
    vec3 body = mix(mix(hue * vec3(.44, .52, .66), mix(hue * 1.22, shine, .30), lit) * (1. - shade), hue * mix(vec3(.05, .09, .17), vec3(.36, .46, .58), lit), night);
    body *= (1.12 - .28 * rock.b) * mix(1., .40 + 1.45 * firs, (.8 + .2 * near) * (.5 + .5 * smoothstep(.22, .50, rock.b))); // the wood has clearings
    // farther ridges are paler, and mist stands in the valleys, more of it in the rain
    body = mix(body, mix(haze, hue, .16 - .08 * night), .30 * (1. - near) + .54 * (1. - .35 * near) * smoothstep(.04, .42 - .14 * cloud, down + .16 * (rock.a - .5)));
    body += mix(hue, shine, .45 - .25 * night) * mix(.26 + .24 * cloud, (.42 + .75 * h * h) * (1. + .3 * cloud), night) * exp(-max(0., top) * mix(45., 34., night)) * (.35 + .65 * lit) * smoothstep(0., .5, h); // light along the crest, at night the louder the brighter
    body += lamps * (.25 + firs) * (.4 + .6 * near) * night;
    float off = (p.x - flash.x) * wide;
    body += SPARK * flash.y * exp(-down * 18.) * exp(-off * off * mix(6., 1., flash.w)) * .55; // lightning behind it
    c += open * inside * body;
    open *= 1. - inside;
  }
  if (open > .01) c += open * heaven(p, wide, edge);
  // mist over the shore
  float bank = swirl(vec2(q.x * 2.4 - 2. * gusts.z, y * 9. + time * .02)).r;
  if (y < .45) c = mix(c, haze * mix(1.04, 1.10, night), mix(exp(-y * 9.) * smoothstep(.15, .85, bank + .35 * exp(-y * 14.)), exp(-y * 16.) * (.55 + .4 * bank), night) * .78);
  if (night < .99) c += (1. - night) * (1. - .55 * cloud) * vec3(.40, .29, .12) * beams(q, lamp) * (.55 + .9 * bank);
  return mix(c, bark, cover);
}

void main() {
  float above = shore * size.y, y = (above - full + gl_FragCoord.y) / above;
  color = vec4(land(vec2(gl_FragCoord.x / size.x, max(y, 0.)), 1.) + (hash(gl_FragCoord.xy) - .5) / 220., 1);
}`;

const WATER = `${COMMON}${LAKE}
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

/** Every call sends a ring over the water, from where its pitch is: how the ring tilts the surface, and its light. */
vec4 echoes(float x, float v, float tall) {
  vec4 sum = vec4(0); vec2 here = vec2((x - .5) * size.x / tall, .40) / v;
  for (int i = 0; i < calling; i++) {
    float age = calls[i].y, start = .20 + .30 * callers[i].a; if (age > 7.) continue;
    vec2 off = here - vec2((calls[i].x - .5) * size.x / tall, .40) / start;
    float far = length(off), front = .30 * age, broad = .035 + .016 * age, e = (far - front) / broad, f = (far - .62 * front) / broad;
    float fade = exp(-age * .55) * smoothstep(7., 5., age) * (.35 + .65 * calls[i].w), ring = exp(-e * e) + .5 * exp(-f * f), heart = exp(-far * far * 30.) * exp(-age * 1.6);
    sum += fade * vec4(callers[i].rgb * (ring + 1.2 * heart), e * exp(-e * e) * off.y / max(far, .001));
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
  float storm = smoothstep(4., 13., blow), heap = .44;
  if (storm > 0.) {
    float crest = 1. - abs(2. * swirl(at * vec2(1.1, 3.8) + vec2(.5 * a, .8 * b) - vec2(2. * drift, -time * .22)).a - 1.);
    heap = .62 * crest * crest + .38 * large.g;
  }
  float chop = storm * (heap - .44);
  vec3 drop = shower.x > 0. ? rings(at.x * v, v, fine) : vec3(0);
  float swell = waves > .001 ? waves * (swirl(at * vec2(.8, 3.) + vec2(0, time * .35)).b - .5) : 0.;
  vec4 echo = calling > 0 ? echoes(x, v, tall) : vec4(0);
  float slope = rough * (.8 * a * smoothstep(1., 6., blow) + b * (1. - .5 * storm) + 1.2 * chop) + .10 * swell + .10 * drop.x + .16 * echo.a;
  // each slope mirrors another part of the sky, and those too small to see blur it; tilted towards the viewer they show more of the higher, darker sky
  float mirror = depth * tall / above, spread = .55 * rough;
  mirror += .9 * slope + .45 * spread;
  float level = log2(max(1., .5 * spread * above));
  vec3 c = vec3(0);
  for (float k = -1.; k <= 1.; k++) {
    float up = clamp(abs(mirror + 1.05 * k * spread), .002, .98);
    c += textureLod(sight, vec2(x + rough * b * .10 * v, 1. - (1. - up) * above / full), level).rgb * (k == 0. ? .38 : .31);
  }
  c *= mix(.92, .78, night);
  vec3 deep = mix(ground, mix(vec3(.50, .63, .64), vec3(.045, .095, .115), night), near);
  c = mix(c, deep, (.10 + .60 * smoothstep(.05, .85, depth)) * mix(.55, 1., ripple));
  // waves hide the mirror: one looks into the water, which is dark in the troughs and lets light through at the crests
  c = mix(c, mix(vec3(.20, .37, .40), vec3(.075, .150, .190), night) * (1. + 1.5 * (heap - .44)) + mix(vec3(.10, .24, .20), vec3(.045, .095, .100), night) * smoothstep(.5, .95, heap), .68 * storm);
  // sparkle: the share of ripples tilted just so that they mirror the sun or the moon
  vec2 lamp = mix(sunAt(wide), moonAt(wide), night);
  lamp.y = min(lamp.y, .30); // as if it stood lower: the path of the real height would end below the picture
  vec2 tilt = vec2((x * wide - lamp.x) / v * 2.2, lamp.y - depth * tall / above) * above / (4.4 * tall);
  float share = exp(-dot(tilt, tilt) / max(slopes, .001)) * min(1., .012 / max(slopes, .001)) * ripple * (1. - .8 * cloud);
  float sparkle = share * (.16 + 1.25 * smoothstep(.74 - .42 * share, .92 - .25 * share, .5 * small.g + .5 * large.g + .25 * b));
  float beside = (x * wide - lamp.x) / (.035 + .16 * v + .5 * rough); beside *= beside; // calm water has no sparkle, but still a column of light
  float column = (exp(-beside) + 1.1 * exp(-9. * beside)) * smoothstep(0., .25, depth) * (1. - .85 * cloud) * mix(.75 + .5 * b, 1.7 * smoothstep(-.12, .30, .5 * a + .5 * b), storm);
  c = mix(c, mix(vec3(1., .91, .70), vec3(.86, .92, .90), night), min(.95, sparkle + mix(.32, .17, night) * column));
  // the past drifts towards the viewer, as light on the ripples
  float back = pow(depth, .82), row = newest - max(0., back * ${PAST - 6}. - (4. + 9. * ripple) * (a + .5 * b)); // ripples fray the edges
  vec2 then = vec2((clamp(x + slope * .10, 0., 1.) * ${POINTS - 1}. + .5) / ${POINTS}., fract((row + .5) / ${PAST}.));
  vec4 sound = texture(past, then);
  sound.a = clamp(1.5 * (sound.a - texture(usual, then).r), 0., 1.); // what lasts is faint, what comes and goes shines
  float glint = smoothstep(.30, .85, .5 + ripple * (.35 * a + .45 * b) + .8 * chop + .55 * (sound.a - .35));
  float loud = smoothstep(.12, .95, sound.a) * alive * smoothstep(0., .03, depth) * smoothstep(1., .72, depth) * (1. - .75 * smoothstep(.045, .08, slopes));
  vec3 tint = sound.rgb / max(.001, max(sound.r, max(sound.g, sound.b)));
  c = mix(c, night > .5 ? c + tint * (.13 + .55 * glint) * loud : c * mix(vec3(1), tint, .42 * loud) + (.35 + tint * .4) * .34 * glint * loud, smoothstep(0., .1, abs(night - .5)));
  float seen = smoothstep(.01, .08, depth) * smoothstep(1., .7, depth) * (.72 + .9 * ripple * b + .5 * a);
  c = mix(c + echo.rgb * vec3(.62, .70, .80) * seen, c * (1. - .35 * min(1., max(echo.r, max(echo.g, echo.b)))) + (.25 + .75 * echo.rgb) * .30 * min(1., 1.3 * max(echo.r, max(echo.g, echo.b))) * seen, 1. - night);
  // steeper water shows less sky: gusts and the far sides of waves are dark
  c *= 1. - mix(.34, .45, night) * gust * smoothstep(.8, 3.5, blow) - .10 * storm - .55 * chop;
  // foam gets more with the wind speed to the power of 3.4 (Monahan and O'Muircheartaigh 1980); where it lies and how much
  // of the water it covers is set by eye: torn patches on the crests only, and none below 4 m/s
  float foam = min(.12, 3.84e-6 * pow(blow, 3.41)), white = heap - .83 + 1.4 * foam;
  if (storm > 0. && white > -.25) {
    float torn = .6 * small.a + .4 * large.b;
    c = mix(c, mix(vec3(.90, .94, .92), vec3(.36, .45, .48), night), .8 * smoothstep(0., .24, white + .55 * (torn - .55)) * smoothstep(4., 8., blow));
  }
  c += mix(vec3(.31, .31, .28), vec3(.27, .33, .35), night) * drop.y;
  c = mix(c, mix(vec3(.97), vec3(.55, .65, .69), night), .8 * min(1., drop.z));
  return mix(c, ground, smoothstep(.62, 1., depth));
}

void main() {
  float down = full - gl_FragCoord.y;
  if (down > size.y) { color = vec4(ground, 1); return; }
  float above = shore * size.y, x = gl_FragCoord.x / size.x;
  vec3 c = down <= above ? texelFetch(sight, ivec2(gl_FragCoord.xy), 0).rgb
    : water(x, (down - above) / (size.y - above), above) + (hash(gl_FragCoord.xy) - .5) / 220.;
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
    const { gl } = view, samplers = { heights: 4, wood: 5, sight: 6, usual: 7, twigs: 8, forests: 9, slopes: 10 };
    Object.assign(this, { view, drift: 0, row: view.row });
    this.passes = [LAND, WATER].map((fragment) => view.program(fragment, { samplers }));
    this.crests = new Float32Array(4 * FINE * SOUNDS); // smooth crest, rough crest, loudness, how far the ridge is lifted
    this.wood = new Float32Array(TREES);
    this.spread = Float32Array.from({ length: TREES }, (_, n) => 0.55 + 0.6 * (Math.sin(n * 12.9898) * 43758.5453 % 1 + 1) % 1);
    this.lasting = Float32Array.from(view.power, height); // how high every pitch was on average in the last seconds
    for (const layer of view.layers) Object.assign(layer, { foot: 0, depth: 0, lift: 0 });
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
    // what to take off the heights in past; a new lake takes the sounds of now for the usual ones
    view.texture(7, { inner: gl.R8, width: POINTS, tall: PAST, up: gl.REPEAT, data: Uint8Array.from({ length: POINTS * PAST }, (_, n) => this.hidden(n % POINTS, 1)) });
    const row = conifers(), smaller = () => { gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.generateMipmap(gl.TEXTURE_2D); };
    view.texture(8, { inner: gl.R8, width: TWIGS, tall: 1, across: gl.REPEAT, data: Uint8Array.from(row.high, (v) => 255 * v) });
    smaller();
    view.texture(9, { inner: gl.R8, width: WOOD, tall: WOOD / 2, across: gl.REPEAT, up: gl.REPEAT, data: woods(row) });
    smaller();
    view.texture(10, { inner: gl.RGBA8, width: GRAIN, tall: GRAIN, across: gl.REPEAT, up: gl.REPEAT, data: this.slopes() });
    this.swarm = new Swarm(view);
  }
  /** A piece of mountains that repeats: how much it rises to the left and upwards, patches, mist. */
  slopes() {
    const [bend, sway, broad, small, tiny, patch, mist] = [[3], [4], [3, 2], [7, 5], [15, 11], [6], [7]].map((cells) => pattern(...cells)), high = new Float32Array(GRAIN * GRAIN), dots = new Uint8Array(4 * GRAIN * GRAIN);
    const spur = (v) => 1 - Math.abs(2 * v - 1);
    for (let n = 0; n < GRAIN * GRAIN; n++) {
      const x = (n % GRAIN) / GRAIN, y = Math.floor(n / GRAIN) / GRAIN, u = x + 0.22 * bend(x, y) + 0.05 * tiny(y, x), v = y + 0.22 * sway(x, y), first = spur(broad(u, v)), second = spur(small(u, v));
      high[n] = first + first * second * (0.55 + 0.45 * spur(tiny(u, v))); // spurs branch off from bigger ones
    }
    for (let n = 0; n < GRAIN * GRAIN; n++) {
      const x = n % GRAIN, y = n - x, left = high[y + ((x + 2) % GRAIN)] - high[y + ((x + GRAIN - 2) % GRAIN)], up = high[(n + 2 * GRAIN) % high.length] - high[(n + high.length - 2 * GRAIN) % high.length];
      dots.set([left, up].map((rise) => 255 * Math.min(1, Math.max(0, 0.5 - 1.8 * rise))), 4 * n);
      dots.set([patch, mist].map((some) => 255 * some(x / GRAIN, y / GRAIN / GRAIN)), 4 * n + 2);
    }
    return dots;
  }
  resize(W, H) {
    const { gl } = this.view;
    gl.activeTexture(gl.TEXTURE6);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }

  draw(frame) {
    const { view, wood, spread } = this, { gl, mix } = view, { standing, toward, gone, width, tall, H, high, level } = frame;
    if (this.wide !== width) { this.wide = width; this.scale = width > 600 ? 1 : 0.5; this.terrain(width / (0.57 * tall)); }
    standing.forEach((layer, n) => {
      const near = standing.length > 1 ? n / (standing.length - 1) : 0.6, foot = 0.05 + (width < 700 ? 0.14 : 0.24) * (1 - near) * Math.min(1, standing.length / 5);
      const settle = layer.presence < 0.1 ? 1 : toward(0.5);
      layer.foot += (foot - layer.foot) * settle;
      layer.depth += (near - layer.depth) * settle;
      layer.start = 4 * FINE * n;
      this.rise(layer, toward);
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
    this.remember();
    const surf = view.ease("surf", level("swell", "breakers"), toward(1.2)), { lake, turns } = this.ruffle(gone);
    this.passes.forEach((pass, n) => {
      const { uniforms: u } = pass, land = n === 0;
      view.common(pass, frame);
      gl.uniform1f(u.waves, surf);
      gl.uniform1f(u.trees, trees);
      gl.uniform1f(u.scale, this.scale);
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
    const line = view.bottom * view.shore, calm = Math.exp(-frame.blow / 3);
    this.swarm.draw(frame, { sky: [0.08 * line, 0.72 * line], ground: [0.70 * line, 1.03 * line], mirror: [line, 0.5 * calm] });
  }
  /** What the lake doesn't show of the height at the pitch p: a part of the usual height, and everything right after the start, so that it begins softly. */
  hidden(p, alive) { return 255 * Math.min(1, 1 - alive * (1 - 0.5 * this.lasting[p])); }
  /** Keep that for every new row of `past`. */
  remember() {
    const { view, lasting } = this, { gl, alive } = view;
    gl.activeTexture(gl.TEXTURE7);
    while (this.row !== view.row) {
      this.row = (this.row + 1) % PAST;
      for (let p = 0; p < POINTS; p++) lasting[p] += (height(view.power[p]) - lasting[p]) * (0.016 + 0.5 * (1 - alive)); // about six seconds
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, this.row, POINTS, 1, gl.RED, gl.UNSIGNED_BYTE, Uint8Array.from(lasting, (_, p) => this.hidden(p, alive)));
    }
  }
  /** What wind and rain do to the lake at this moment. */
  ruffle(gone) {
    const { view } = this, { wind, rain } = view.weather, still = view.calm.matches, ease = (key, goal, seconds) => (this[key] = (this[key] ?? goal) + (goal - (this[key] ?? goal)) * (1 - Math.exp(-gone / seconds)));
    const speed = ease("speed", wind, still ? 3 : 0.3), usual = ease("usual", wind, 20), fall = ease("fall", rain, 1);
    if (!still) this.drift = (this.drift + gone * (0.02 + 0.022 * Math.min(speed, 7))) % GRAIN;
    // Marshall and Palmer (1948): drops get rarer with their size (mm), by this factor per mm; only those above 1 mm make rings one can see
    const rarer = 4.1 * Math.max(fall, 1e-3) ** -0.21;
    this.shower = [Math.min(1, 6 * Math.exp(-rarer)), 1 / rarer];
    const turns = Array.from({ length: SHOWERS }, (_, k) => {
      const at = 0.75 * view.time + k / SHOWERS, n = Math.floor(at);
      return [(0.755 * n + 0.41 * k) % 1, (0.57 * n + 0.29 * k) % 1, at - n, n];
    }).flat();
    return { lake: [speed, Math.min(1, Math.max(0, (speed - usual) / (1.5 + 0.6 * usual))), 0.0006 * fall, this.drift], turns };
  }
  /** The crest of a ridge: a curve through the loudness of its pitches on rolling land, with a foot that runs out on both sides, plus some rock. */
  rise(layer, toward) {
    const { foot, presence, now, ground, start } = layer, { crests, view } = this, last = start + 4 * (FINE - 1);
    const room = view.room * (layer.group === "rain" && this.scale < 1 ? 0.7 : 1); // on a narrow screen rain would hide the wind
    for (let i = 0; i < FINE; i++) {
      const h = presence * Math.max(0, course(now, (i / (FINE - 1)) * (POINTS - 1))), up = Math.min(1, h / 0.3), n = start + 4 * i;
      crests[n] = (foot + ground[4 * i]) * up * up * (3 - 2 * up) + h * room;
      crests[n + 2] = h;
    }
    for (const way of [4, -4]) for (let n = way > 0 ? start + 4 : last - 4; n >= start && n <= last; n += way) {
      const fall = ground[n - start + 3];
      crests[n] = Math.max(crests[n], crests[n - way] * fall);
      crests[n + 2] = Math.max(crests[n + 2], crests[n + 2 - way] * fall);
    }
    let sum = 0, squares = 0;
    for (let i = 0; i < FINE; i++) {
      const n = start + 4 * i, smooth = crests[n];
      crests[n + 1] = smooth * (1 + ground[4 * i + 2]) + ground[4 * i + 1] * Math.min(1, 8 * smooth);
      sum += smooth;
      squares += smooth * smooth;
    }
    layer.lift += ((sum && squares / sum) - layer.lift) * toward(1.2); // slowly, or the woods would tremble
    for (let n = start + 3; n <= last + 3; n += 4) crests[n] = layer.lift;
  }
  /** The land itself keeps its shape on every screen width; a narrow screen squeezes the curves of the sounds to domes, so its crests are finer and more rugged. */
  terrain(wide) {
    const { scale } = this, rugged = 1.5 - 0.5 * scale;
    const jag = (x, seed) => Math.abs(2 * rolling(x, seed) - 1);
    for (const layer of this.view.layers) {
      const seed = layer.index;
      layer.ground = new Float32Array(4 * FINE);
      for (let i = 0; i < FINE; i++) {
        const x = ((i / FINE) * wide) / scale + 8 * (1 - scale); // a narrow screen shows another section, without needles
        layer.ground.set([
          0.022 * rolling(3.1 * x, seed + 7) + 0.010 * rolling(9 * x, seed + 20), // hills
          0.008 * (rolling(60 * x, seed) - 0.5), // rock
          rugged * (0.12 * (rolling(4.3 * x, seed + 60) - 0.5) + 0.07 - 0.17 * jag(7 * x, seed + 30) * rolling(5 * x, seed + 70) - 0.13 * jag(19 * x, seed + 40) * rolling(11 * x, seed + 80)), // peaks, as a share of the height
          Math.exp((-9 * (0.6 + 1.5 * rolling(15 * x, seed + 90) ** 2) * wide) / FINE), // what is left of a height one step farther on
        ], 4 * i);
      }
    }
  }
  /** The names stand on the highest point of their ridge; while a sound is silent and has none, they wait faintly where they were. */
  spot(layer) {
    const { view, crests } = this, top = view.peak(layer) / (POINTS - 1), n = layer.start + 4 * Math.round(top * (FINE - 1)), faint = crests[n + 2] < 0.12;
    if (!faint) layer.crown = crests[n + 1];
    return { x: top * view.canvas.clientWidth, y: view.bottom * view.shore * (1 - (layer.crown ?? layer.foot)) - 16, faint };
  }
};
}
