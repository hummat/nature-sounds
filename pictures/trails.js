// Star trails. Pitch is the distance from a middle, high tones close to it, and time is the angle: a line leads away from the
// middle, there is the present, and the names stand there. From it the past turns away over the top, for half a minute.
// At night this is the sky around the pole star over a lake, as in a photograph exposed that long. By day one looks down into
// the same water: an eddy carries petals round its middle, every moment of sound drops new ones, and the old ones sink.
// In between, the view rises from the water to the sky, and the far shore comes up from below.
{
const RINGS = 512, SPAN = 29, ROWS = 10.75; // stars from the pole outwards; seconds on show; moments per second
const SWEEP = 3.5, TURN = SWEEP / SPAN; // radians the sky turns in that time, a little more than half a turn; radians per second
const CORE = 0.075; // distance of the highest tone from the pole, as a share of that of the lowest
const HORIZON = 0.64, FLAT = 2.2; // shoreline from the top of the visible part; how much the lake squeezes what it mirrors
const SHOWERS = 4, PETALS = 460, FISH = 14, PADS = 34;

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
  if (real > ${PAST - 1}.) { // the recording itself begins softly
    float since = 0.;
    for (float k = 1.; k <= 8.; k++) { float then = (mod(row - 5. * k, ${PAST}.) + .5) / ${PAST}.; since += step(.01, max(texture(past, vec2(.2, then)).a, max(texture(past, vec2(.5, then)).a, texture(past, vec2(.8, then)).a))) / 8.; }
    glow *= since;
  }
  color = vec4(hue * glow, glow);
}`;

/** What the sky and the water share. */
const SCENE = `${COMMON}${STAR}
uniform sampler2D trails, land, sight, stones, net, leaves;
uniform vec2 pole;     // in device pixels from the lower left
uniform vec3 look;     // direction of the present, turn of the sky so far, row of the present in trails
uniform vec4 frame;    // device pixels per CSS pixel; top of the land, its height, the shoreline: device pixels from the top
uniform vec2 head;     // corner with the title
uniform float big;     // CSS pixels per step on the water: smaller on a small screen
uniform vec4 fell[${CALLS}]; // where a call came down and drifts since: in the sky and the pond, and on the lake

vec4 swirl(vec2 p) { vec2 i = floor(p), f = fract(p); return texture(grain, (i + .5 + f * f * (3. - 2. * f)) / ${GRAIN}.); }
float bell(float x) { return exp(-.5 * x * x); }
vec2 rotate(vec2 p, float a) { float s = sin(a), c = cos(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
/** The colour of a trail, purer than that of the name, since it is thin. */
vec3 deep(vec4 trail) { vec3 c = trail.rgb / max(trail.a, .004); return c * mix(vec3(1), c / max(.004, max(c.r, max(c.g, c.b))), mix(.4, .95, night)); }
/** 1, and less behind the title. */
float quiet(float down) { return smoothstep(.9, 1.3, max(gl_FragCoord.x / head.x, down / head.y) / frame.x); }
`;

/** The night above the shoreline; alpha is what stands in front of the sky. */
const HEAVEN = `${SCENE}
uniform float flow;    // drift of the clouds

/** Trails of the stars, and the faint arcs of those without a sound. */
vec3 circles(float far, float round_, float a, float pixel, float hush) {
  float along = a * far, ago = max(0., a) / ${TURN.toFixed(5)}, age = ago / ${SPAN}.;
  float fade = smoothstep(1., .55, age) * mix(1., .6, smoothstep(0., .8, age)), hot = exp(-ago * .8), row = look.z - ago * ${ROWS} + .5;
  float fixed_ = fract((round_ - look.y) / 6.2831853), begun = smoothstep(-.6, .6, along) * fade; // fixed_ turns with the sky
  vec3 light = vec3(0);
  int middle = int(far / gap);
  for (int k = max(0, middle - 1); k <= min(${RINGS - 1}, middle + 1); k++) {
    vec4 one = texelFetch(stars, ivec2(k, 0), 0);
    float off = far - (float(k) + one.x) * gap;
    if (abs(off) > 3. * max(one.y + .9, pixel)) continue;
    vec4 two = texelFetch(stars, ivec2(k, 1), 0), trail = vec4(0);
    // no two stars stand quite side by side
    if (fade > 0.) trail = textureLod(trails, vec2((float(k) + .5) / ${RINGS}., (row + two.z * smoothstep(.1, 1.5, ago)) / ${PAST}.), 0.);
    // the air makes a star flicker, and the trail keeps that as beads, which turn with the sky
    float beads = texture(grain, vec2(fixed_ * ${GRAIN}., k & 255) / ${GRAIN}. + .5 / ${GRAIN}.).b;
    // never thinner than a pixel: what is thinner gets paler
    float call = smoothstep(.60, .85, trail.a), thin = one.y + .25 * call, broad = max(thin, pixel), line = bell(off / broad) * thin / broad;
    float own = mix(one.z, one.w, call), shine = trail.a * begun * (.45 + 1.1 * beads);
    float arc = fract(fixed_ + two.x), faint = smoothstep(0., .25, arc) * smoothstep(.60, .594, arc) * two.y; // brighter towards its end, where the star is
    vec3 hue = deep(trail), star = mix(vec3(1., .80, .60), vec3(.62, .80, 1.), two.w);
    light += line * (star * faint * .26 * (.6 + .8 * beads) * (1. - .8 * shine) + mix(hue, star, .03 + .30 * one.z * one.z) * shine * own * (3.6 + 2.2 * hot));
    // the star itself sparkles where its trail begins, as loud as the sound of now
    if (abs(along) < 16.) {
      float now = trail.a * (.35 + .65 * own) * (.8 + .2 * sin(time * (3. + 5. * two.x) + 40. * two.w)), far_ = length(vec2(off, along)), fat = .6 + 1.5 * now;
      light += mix(hue, vec3(1), .5) * smoothstep(.04, .4, now) * (1.5 * bell(far_ / fat) + .30 * now * exp(-far_ / 3.2));
    }
  }
  return light * hush;
}

/** A call is a star that flares up at the line of now and throws a meteor along its circle. */
vec3 meteors(vec2 d, float far, float a) {
  vec3 sum = vec3(0); float small = min(1., reach / 250.);
  for (int i = 0; i < calling; i++) {
    float age = calls[i].y, loud = .35 + .65 * calls[i].w; if (age > 7.) continue;
    float near = length(d - fell[i].xy) * big, off = far - length(fell[i].xy) * big, lasts = max(.5, min(3., calls[i].z));
    float flare = smoothstep(0., .12, age) * exp(-max(0., age - .6 * lasts) * .8);
    vec3 hue = callers[i].rgb * callers[i].rgb * 1.5;
    sum += loud * flare * (mix(hue, vec3(1), .6) * 1.6 * bell(near / (1. + 1.5 * loud * small)) + hue * (.60 * exp(-near / (9. * small)) + .10 * exp(-near / (70. * small))));
    if (abs(off) > 14. || age > 5.) continue;
    float born = age * ${TURN.toFixed(5)}, ahead = (.35 + .95 * loud) * small * (1. - exp(-1.7 * age)), t = (a - born) / max(ahead, .001);
    if (t < 0.) continue;
    float thin = .7 + 1.3 * min(1., t) * loud, fade = exp(-age * .75), tip = length(vec2(off, (t - 1.) * ahead * far));
    sum += mix(hue, vec3(1), .35 * min(1., t * t)) * loud * fade * (2.4 * step(t, 1.) * t * (bell(off / thin) + .22 * exp(-abs(off) / 4.)) + 1.8 * bell(tip / 2.) + .7 * exp(-tip / 7.));
  }
  return sum;
}

void main() {
  float down = full - gl_FragCoord.y, scale = frame.x, line_ = frame.w, y = 1. - down / line_, low = max(y, 0.), wide = size.x / line_;
  vec2 q = vec2(gl_FragCoord.x / line_, low);
  // trees and hills: near, middle, far. Gusts run through the trees from left to right
  vec3 wood = vec3(0);
  if (down > frame.y) {
    float high = clamp((frame.y + frame.z - down) / frame.z, 0., 1.), push = swirl(vec2(q.x * 2.4 - 6. * gusts.z, 5.)).r;
    float bend = high * sqrt(high) * frame.z * (.006 * sin(time * 1.1 + q.x * 9.) * (.4 + wind) + .010 * min(gusts.x, 9.) * (.3 + push) + .07 * gusts.y * push);
    wood = textureLod(land, vec2((gl_FragCoord.x - bend) / size.x, (down - frame.y) / frame.z), 0.).rgb;
  }
  float cover = max(wood.r, max(wood.g, wood.b));
  vec3 c = vec3(0), mist = vec3(.060, .125, .185) + SPARK * flash.y * .16;
  vec2 d = gl_FragCoord.xy - pole;
  float far = length(d) / scale, round_ = atan(d.y, d.x), a = mod(round_ - look.x + .35, 6.2831853) - .35, along = a * far;
  // light spills over where many trails are bright, most of all around what is heard now
  float ago = max(0., a) / ${TURN.toFixed(5)}, hush = mix(.35, 1., quiet(down));
  vec4 haze = textureLod(trails, vec2(far / gap / ${RINGS}., (look.z - ago * ${ROWS} + .5) / ${PAST}.), 3.);
  haze = vec4(deep(haze), haze.a * smoothstep(${SPAN}., ${SPAN * 0.5}, ago) * smoothstep(-22., 16., along) * hush);
  if (cover < .996) {
    float side = q.x / wide - .22;
    c = mix(vec3(.026, .100, .190), vec3(.006, .022, .072), smoothstep(-.05, .75, y));
    c = mix(c, vec3(.46, .235, .125), .72 * exp(-low * 8.) * (.18 + .82 * exp(-side * side * 7.))); // a last glow at the horizon
    // the Milky Way turns with the stars
    vec2 r = rotate(d, -look.y) / scale / big;
    float across = dot(r, vec2(.34, .94)) + 105. + 34. * (swirl(r * .006).b - .5), dust = .55 * swirl(r * .016).r + .30 * swirl(r * .041 + 9.).g + .15 * swirl(r * .11).b;
    float way = exp(-across * across / 15000.), lane = smoothstep(.34, .68, dust) * (1. - .75 * bell((across - 12.) / 17.) * smoothstep(.35, .6, swirl(r * .03 + 5.).a));
    c += way * lane * hush * (1. - cloud) * mix(vec3(.10, .17, .29), vec3(.21, .16, .22), smoothstep(.4, .8, swirl(r * .012 + 20.).g)) * (1. + 1.6 * smoothstep(.62, 1., swirl(r * .55).r)); // and is made of stars
    c += haze.rgb * haze.a * (.20 + .55 * exp(-ago * .8));
    float ray = abs(along) < 3. ? max(0., 1. - abs(along) * .8) * step(abs(a), 1.) * smoothstep(7., 20., far) * smoothstep(reach * 1.10, reach * .8, far) : 0.;
    vec3 light = circles(far, round_, a, .58 / scale, hush) + vec3(.55, .68, .72) * ray * .15;
    if (calling > 0) light += meteors(d / scale / big, far, a);
    light += vec3(1., .96, .88) * (1.2 * bell(far / 1.5) + .30 * exp(-far * .16)); // the pole star
    light *= 1.15 / (1. + .26 * max(light.r, max(light.g, light.b))); // strong light keeps its colour
    float puff = .65 * swirl(q * vec2(2.1, 7.) + vec2(flow, 0)).r + .35 * swirl(q * vec2(5.3, 19.) + vec2(2. * flow, 3)).r;
    float bank = smoothstep(.66 - .42 * cloud, 1. - .1 * cloud, puff + .22 * exp(-y * 4.) - .18 * y) * smoothstep(.05, .35, cloud) * (.45 + .5 * cloud);
    c = mix(c, mist * .8 + haze.rgb * haze.a * .16, bank) + light * (1. - .72 * bank) * (1. - .35 * min(1., flash.y));
    float beside = (gl_FragCoord.x / size.x - flash.x) * wide;
    c += SPARK * flash.y * (.07 + (.20 + .75 * puff) * exp(-beside * beside * mix(7., 1.4, flash.w)) * smoothstep(1.25, .0, y));
    if (flash.z > .004 && y > 0.) { vec4 b = texture(bolt, vec2(gl_FragCoord.x / size.x, y)); c += flash.z * (vec3(1., .97, 1.) * b.r * 1.4 + SPARK * b.g); }
  }
  if (cover > 0.) { // hills in mist, and the trees in front
    vec3 hill = mix(vec3(.018, .058, .105), mist, .25 + .5 * exp(-low * 14.)), grove = mix(vec3(.007, .028, .050), mist, .05 + .35 * exp(-low * 26.));
    c = mix(mix(mix(c, hill, wood.b), grove, wood.g), vec3(.003, .010, .018) + SPARK * flash.y * .02, wood.r);
  }
  // mist lies on the water, drifts with the wind and takes the colour of the sky above
  float fog = exp(-low * 30.) * smoothstep(.25, .8, swirl(vec2(q.x * 2.6 - 2. * gusts.z, y * 12. + time * .02)).r + .25 * exp(-low * 60.));
  c = mix(c, mist * 1.25 + haze.rgb * haze.a * .22, .6 * fog);
  color = vec4(c + (hash(gl_FragCoord.xy + fract(time)) - .5) / 128., cover);
}`;

/** Puts both on the screen: the pond from above by day, the sky and the lake that mirrors it at night. */
const WATER = `${SCENE}
uniform vec4 turn[${SHOWERS}]; // drops fall in turns, each time on a shifted grid: shift, age (0 to 1), number

/** Rings of the drops: how they tilt the surface, and their light. Places and the size of a pixel are in steps on the water. */
vec3 rings(vec2 p, float pixel) {
  vec3 sum = vec3(0);
  for (int k = 0; k < ${SHOWERS}; k++) {
    float cell = 46. + 13. * float(k); vec2 q = p / cell + turn[k].xy, id = floor(q) + 17. * turn[k].w;
    vec4 dice = texelFetch(grain, ivec2(mod(id, ${GRAIN}.)), 0);
    float t = turn[k].z * 1.5 - .5 * dice.a; if (dice.b > 1.15 * sqrt(gusts.w) || t <= 0. || t >= 1.) continue;
    float room = cell * (.22 + .22 * dice.g), edge = room / cell; vec2 off = (fract(q) - mix(vec2(edge), vec2(1. - edge), dice.rg)) * cell;
    float d = length(off), broad = max(1.3, pixel), e = (d - room * t) / broad, f = (d - .5 * room * t) / broad, fade = (1. - t) * (1. - t) * 1.3 / broad;
    sum += fade * vec3(off / max(d, 1.) * e * exp(-e * e), exp(-e * e) + .5 * exp(-f * f));
  }
  return sum;
}
/** Every call sends rings over the water from where it came down: tilt and light; their colour goes to hue. */
vec3 echoes(vec2 p, bool lake, out vec3 hue) {
  vec3 sum = vec3(0); hue = vec3(0);
  for (int i = 0; i < calling; i++) {
    float age = calls[i].y; if (age > 7.) continue;
    vec2 off = p - (lake ? fell[i].zw : fell[i].xy);
    float d = length(off), front = 46. * age, broad = 4.5 + 2.2 * age; if (d > front + 3. * broad) continue;
    float e = (d - front) / broad, f = (d - .68 * front) / broad, g = (d - .42 * front) / broad, fade = exp(-age * .5) * smoothstep(7., 5., age) * (.4 + .6 * calls[i].w);
    float crest = exp(-e * e) + .65 * exp(-f * f) + .4 * exp(-g * g);
    sum += fade * vec3(off / max(d, 1.) * (e * exp(-e * e) + .65 * f * exp(-f * f) + .4 * g * exp(-g * g)), crest);
    hue += fade * crest * callers[i].rgb;
  }
  float much = 1. / (1. + .9 * sum.z); hue *= much; // many at once stay as bright as a few
  return sum * much;
}

/** The pond from above; p counts from the middle of the eddy, y upwards, in steps. Three depths: bottom, what floats, and what the surface mirrors. */
vec3 pond(vec2 p, float down) {
  float far = length(p), y = down / size.y, drift = gusts.z, sun = 1. - .85 * cloud, page = step(2., head.x);
  // behind the title, the buttons and the names beside the twig, the water mirrors nothing but bright sky
  vec2 twig = rotate(p, -look.x), line_ = twig * big;
  float names = smoothstep(-310., -130., line_.y) * smoothstep(80., -12., line_.y) * smoothstep(-130., 30., line_.x);
  float upper = page * max(smoothstep(1.9, 1.05, max(gl_FragCoord.x / head.x * .8, down / head.y) / frame.x), smoothstep(150., 50., down / frame.x));
  float plain = mix(.50 * max(names, smoothstep(.50, .0, y)), max(names, upper), page), heart = exp(-far * far / 42000.), busy = 1. - .85 * plain;
  // gusts are patches of ruffled water that run to the right
  float spot = .6 * swirl(p * vec2(.005, .008) - vec2(2. * drift, 0)).r + .4 * swirl(p * vec2(.014, .022) - vec2(5. * drift, 7)).g;
  float gust = smoothstep(.62 - .42 * gusts.y, .90 - .38 * gusts.y, spot) * (.10 + .90 * gusts.y) * smoothstep(.5, 4., gusts.x) * busy;
  vec4 slow = swirl(rotate(p, -look.y) * .011 + vec2(0, time * .03)), quick = swirl(p * vec2(.022, .034) - vec2(4. * drift, time * .14)); // the first turns with the eddy
  float phase = dot(p, vec2(.30, .09)) + 13. * swirl(p * vec2(.011, .018) - vec2(3. * drift, 0)).b - 4. * time, comb = sin(phase + 2. * quick.r), cross = sin(1.63 * phase - .25 * p.y + 3. * quick.b); // little waves, one behind the other
  vec2 tilt = .20 * (slow.rg - .5) + (quick.rg - .5) * (.05 + .012 * min(gusts.x, 8.) + .3 * gust) + vec2(comb, .5 * cross) * (.08 * gust);
  vec3 hue = vec3(0), ring = calling > 0 ? echoes(p, false, hue) : vec3(0), drop = gusts.w > .01 ? rings(p, 1. / frame.x / big) : vec3(0);
  tilt += 1.5 * ring.xy + .7 * drop.xy;

  // the bottom: stones in the shallows along the banks, hardly to be seen in the deep middle
  float edge = min(min(gl_FragCoord.x, size.x - gl_FragCoord.x) / frame.x / big, (1. - y) * 420. + 20.);
  float bank = smoothstep(150., 0., edge + 170. * (swirl(p * .0075 + 3.).r - .45)), depth = mix(.42 + .58 * exp(-far * far / 70000.), .06, bank);
  vec2 under = p + tilt * (6. + 34. * depth);
  vec3 stone = textureLod(stones, under / 700., 2.6 * depth).rgb;
  float moss = smoothstep(.40, .66, .7 * swirl(under * .010 + 40.).g + .3 * swirl(under * .05).b);
  stone *= mix(vec3(.80, .74, .58), vec3(.34, .46, .24), .85 * moss);
  // the sun falls through gaps between the leaves, which the wind moves, and only there the waves bundle it to a net
  vec2 sway = vec2(8. * sin(time * .22) + 16. * gusts.y, 5. * sin(time * .17));
  float gaps = smoothstep(.47, .66, .16 * heart + .62 * swirl((p + sway) * .0062 + 11.).r + .38 * swirl((p + 1.6 * sway) * .019).g), lit = gaps * sun * busy;
  vec3 knot = textureLod(net, under / 760. + .012 * slow.ba + time * vec2(.0022, .0015), 1.8).rgb;
  vec3 c = stone * (vec3(.46, .56, .50) + lit * (vec3(.95, .82, .46) + vec3(1.7, 1.5, 1.05) * knot));
  // the water swallows the red first, and is itself turquoise where the sun gets in
  c = c * exp(-depth * vec3(2.9, .80, .95)) + mix(vec3(.010, .165, .165), vec3(.030, .50, .53), (.28 + .62 * gaps + .34 * heart) * (.45 + .55 * sun)) * (1. - exp(-depth * 1.9));
  float a = mod(atan(p.y, p.x) - look.x + .35, 6.2831853) - .35, ago = max(0., a) / ${TURN.toFixed(5)};
  vec4 dye = textureLod(trails, vec2(far * big / gap / ${RINGS}., (look.z - ago * ${ROWS} + .5) / ${PAST}.), 3.);
  c += deep(dye) * dye.a * smoothstep(${SPAN}., ${SPAN * 0.3}, ago) * smoothstep(-22., 40., a * far) * .16; // what is heard gives the water a breath of its colour

  // the surface: crowns of trees from the banks, and the sky between them. One sees more of it farther away, at the top
  vec2 above = p + 48. * tilt + .2 * sway;
  float crown = .6 * textureLod(leaves, above / 760., 2.).r + .4 * textureLod(leaves, above / 420., 3.).r, sky_ = .50 + 1.3 * (swirl(above * .0052 + 60.).b - .5) + .40 * (swirl(above * .017 + 30.).r - .5) + .50 * heart - .28 * smoothstep(170., 20., edge) + 1.2 * plain;
  float open = smoothstep(-.20, .20, sky_ - crown), much = mix((.12 + .30 * smoothstep(.72, .05, y)) * (1. - .75 * heart), .86, plain);
  vec3 heaven = mix(mix(vec3(.46, .76, .92), vec3(.86, .94, .95), smoothstep(.35, .75, swirl(above * .0045 + vec2(time * .006, 9.)).a)), vec3(.66, .73, .76), cloud);
  heaven = mix(heaven, vec3(.80, .89, .89), .75 * plain);
  c = mix(c * (1. - .42 * (1. - open)), heaven + SPARK * flash.y * .5, clamp(much * open + .25 * dot(tilt, vec2(-.55, .83)) + .5 * flash.y * open, 0., .9));
  c *= 1. + gust * (.13 * (.6 * comb + .4 * cross) + .20 * max(0., comb) * smoothstep(.35, .8, quick.a));
  c += ((.34 * ring.z + 1.3 * (ring.x * -.55 + ring.y * .83)) * mix(vec3(.85, 1., 1.), 1.3 * hue / max(ring.z, .01), .40) * .8 + .30 * drop.z + .6 * dot(drop.xy, vec2(-.55, .83))) * (1. - .6 * plain);
  // the middle of the eddy is a small dent
  c *= 1. - .35 * exp(-far * far / 90.) * (1. + dot(p, vec2(-.05, .08)));
  // a twig hangs over the water: from it the petals fall
  if (twig.x > 10. && abs(twig.y) < 50.) {
    vec2 shade = rotate(p - vec2(14., -24.), -look.x);
    float bow = 1.6 * sin(twig.x * .021) + .8 * sin(twig.x * .067 + 1.), thick = .6 + .0045 * twig.x, soft = .6 / frame.x / big;
    c *= 1. - .30 * (.4 + .6 * lit) * smoothstep(14., 40., shade.x) * smoothstep(thick + 4., 0., abs(shade.y + 1.6 * sin(shade.x * .021)));
    c = mix(c, mix(vec3(.13, .09, .07), vec3(.52, .41, .29), smoothstep(-thick, thick, twig.y - bow)), .95 * (1. - .65 * upper) * smoothstep(12., 16., twig.x) * smoothstep(thick + soft, thick - soft, abs(twig.y - bow)));
  }
  return mix(c, ground, smoothstep(.84, 1., y + .03 * (slow.r - .5)));
}

/** The lake at night: below counts from the shoreline to 1 at the bottom. */
vec3 lake(float below, float tall) {
  float x = gl_FragCoord.x / size.x, v = below + .09, drift = gusts.z, ratio = size.x / tall;
  vec2 at = vec2((x - .5) * ratio / v, 2.6 * log(v) - .3 / v), plane = vec2((x - .5) * ratio, .55) / v * 200.;
  float spot = .65 * swirl(at * vec2(.5, 1.1) - vec2(2. * drift, 0)).r + .35 * swirl(at * vec2(1.5, 3.) - vec2(5. * drift, 7)).g;
  float gust = smoothstep(.62 - .5 * gusts.y, .86 - .45 * gusts.y, spot) * (.4 + .6 * gusts.y) * smoothstep(.3, 3., gusts.x), blow = gusts.x * (.8 + .5 * gust);
  float rough = sqrt((.0010 + .0042 * blow) * smoothstep(.0, 3., blow + .5) + .010 * gusts.w);
  vec4 small = swirl(at * vec2(13., 26.) - vec2(12. * drift, time * .5)), large = swirl(at * vec2(4., 8.) - vec2(5. * drift, time * .3));
  float pixel = max(200. / (v * tall), 110. / (v * v * tall));
  vec3 hue = vec3(0), ring = calling > 0 ? echoes(plane, true, hue) : vec3(0), drop = gusts.w > .01 ? rings(plane, pixel) : vec3(0);
  float slope = rough * ((small.r - .5) * 1.1 + (large.r - .5) * .9) + .006 * (large.g - .5) + .05 * ring.y + .05 * drop.y;
  // each slope mirrors another part of the sky, and those too small to see blur it
  float up = below * tall * ${FLAT} + size.y * .75 * slope * smoothstep(0., .12, below), spread = (.13 * rough + .0012) * size.y, level = log2(max(1.3, .6 * spread));
  vec3 c = vec3(0);
  for (float k = -1.; k <= 1.; k++) {
    float high = clamp(abs(up + k * spread), 2., frame.w - 2.);
    c += textureLod(sight, vec2(x + (rough * (small.g - .5) * .05 + .03 * ring.x + .02 * drop.x) * min(1., 2. * v), (full - frame.w + high) / full), level).rgb * (k == 0. ? .40 : .30);
  }
  c = c * mix(1.35, 1.1, below) * (1. - .42 * gust) + vec3(.004, .014, .026);
  c += .30 * hue * ring.z * (.25 + .75 * smoothstep(0., .2, below)) + vec3(.16, .22, .28) * drop.z * smoothstep(.02, .15, below);
  c += c * 1.4 * gust * smoothstep(.55, .85, small.b * .6 + large.b * .4); // gusts break the light of the sky into glints
  c += SPARK * flash.y * .05;
  return mix(c, ground, smoothstep(.70, 1., below));
}

void main() {
  float down = full - gl_FragCoord.y;
  if (down > size.y) { color = vec4(ground, 1); return; }
  vec3 c = vec3(0); float dark = smoothstep(.08, .92, night);
  if (night < .995) c = pond((gl_FragCoord.xy - pole) / frame.x / big, down) * mix(vec3(1), vec3(.16, .34, .52), smoothstep(0., .7, night)); // dusk falls on it
  if (night > .005) {
    float below = (down - frame.w) / (size.y * ${(1 - HORIZON).toFixed(3)}), shore_ = smoothstep(.25, .6, night);
    vec4 over = below < 0. ? texelFetch(sight, ivec2(gl_FragCoord.xy), 0) : vec4(lake(below, size.y * ${(1 - HORIZON).toFixed(3)}), 1);
    c = mix(c, over.rgb, mix(dark, max(dark, shore_), over.a)) + (1. - dark) * dark * over.rgb * (1. - over.a) * 1.6; // the first stars
  }
  color = vec4(c + (hash(gl_FragCoord.xy + fract(time)) - .5) / 200., 1);
}`;

/** Petals, leaves, blossoms, water lilies and fish, first their shadows on the bottom. */
const FLOATING = `#version 300 es
layout(location = 0) in vec4 at;   // place in CSS pixels from the upper left, half its length, direction
layout(location = 1) in vec4 dye;  // colour, how visible
layout(location = 2) in vec4 kind; // shape, how deep it is (0 to 1), how high above the water, a random number
uniform vec3 screen;               // width, height of the canvas in CSS pixels; device pixels per CSS pixel
uniform vec2 middle;               // of the eddy, where it is deep
uniform vec3 now;                  // direction of the twig, 1 if names stand beside it, where the water mirrors the sky and hides the bottom
uniform vec2 shade;                // 1 for the shadows; steps in CSS pixels
flat out vec4 tone, own;
flat out vec2 way;
flat out float dots, blur;
void main() {
  tone = dye; own = kind; way = vec2(cos(at.w), sin(at.w));
  vec2 off = (at.xy - middle) / shade.y;
  float deep = (.45 + .75 * exp(-dot(off, off) / 70000.)) * (1. - .7 * kind.y) + 1.6 * kind.z; // the farther down the bottom, the farther away and the softer the shadow
  vec2 p = at.xy + shade.x * shade.y * vec2(15., 25.) * deep;
  off = p - middle;
  tone.a *= 1. - .85 * shade.x * now.z * smoothstep(-25., 5., off.x * now.y + off.y * now.x) * smoothstep(-60., 0., off.x * now.x - off.y * now.y);
  blur = shade.x * min(.45, 5. * deep / at.z);
  dots = max(3., 2.2 * at.z * (1. + .6 * kind.z + blur) * screen.z);
  gl_PointSize = dots;
  gl_Position = dye.a > .01 ? vec4(p.x / screen.x * 2. - 1., 1. - p.y / screen.y * 2., 0, 1) : vec4(2, 2, 0, 1);
}`;
const PETAL = `#version 300 es
precision highp float;
uniform vec2 shade;
uniform vec4 light; // colour of the light, how clear the shadows are
flat in vec4 tone, own;
flat in vec2 way; // its direction
flat in float dots, blur;
out vec4 color;
/** A thin line, x in widths of it. */
float vein(float x) { return max(0., 1. - abs(x)); }
void main() {
  vec2 p = (gl_PointCoord * 2. - 1.) * 1.1 * (1. + blur), q = vec2(dot(p, way), p.y * way.x - p.x * way.y);
  if (own.x > 4.5) q *= 1.25; // room for its soft outline
  float t = clamp(q.x * .5 + .5, 0., 1.), edge = 2.2 / dots + .22 * own.y + blur, px = 2.2 / dots;
  float d, tint = 1., pale = 0., curl = 0.; // distance from the rim, lightness, how white, how much it bends up to the light
  if (own.x < .5) { // a petal like a little bowl: narrow where it grew, with a notch at the tip
    float half_ = (.80 + .25 * own.w) * pow(t, .70) * pow(1. - t, .34), u = q.y + .16 * (own.w - .5) * sin(3. * t);
    d = max(abs(u) - half_, q.x - .84 + .20 * max(0., 1. - abs(u) * 5.));
    float v = u / max(half_, .05);
    curl = -.55 * v * (.5 + t); tint = .78 + .30 * t; pale = .16 + .42 * t * t * smoothstep(1., .2, abs(v)) + .16 * vein(fract(v * 3.5) * 5. - 2.5) * t;
  } else if (own.x < 1.5) { // a leaf with ribs, bent along the middle one
    float u = q.y - .26 * (own.w - .5) * (1. - q.x * q.x), half_ = (.27 + .12 * fract(own.w * 7.)) * pow(max(0., 4. * t * (1. - t)), .75) * (1.15 - .35 * t);
    d = min(abs(u) - half_, max(abs(u) - .022, abs(q.x + .96) - .10)); // and its stalk
    float ribs = vein((fract(q.x * 4.2 - abs(u) * 3.4) - .5) * .24 / max(.05, 1.6 * px)) * smoothstep(0., .08, abs(u));
    curl = (u > 0. ? .42 : -.34) * (.6 + .8 * abs(u) / max(half_, .05)); tint = .98 - .20 * smoothstep(-.10, .0, d); pale = .50 * vein(u / max(.035, px)) + .20 * ribs;
  } else if (own.x < 2.5) { // a round floating leaf with a cut
    float far = length(q), a = abs(atan(q.y, q.x));
    d = max(far - .90 - .03 * sin(a * 5. + own.w * 9.), (.20 - a) * far);
    float ribs = vein(sin(a * 7. + .5) * far / max(.10, 3.5 * px)) * smoothstep(.06, .3, far) * smoothstep(.95, .7, far);
    tint = .84 + .20 * far + .10 * sin(own.w * 40. + 3. * q.x); pale = .20 * ribs + .22 * smoothstep(.10, .03, abs(far - .88)); curl = .30 * q.y * far;
  } else if (own.x < 4.5) { // a blossom, or a water lily with more and slimmer petals in two rings
    float lily = step(3.5, own.x), far = length(q), a = atan(q.y, q.x), lobe = abs(cos((2.5 + 2. * lily) * a)), back = abs(sin((2.5 + 2. * lily) * a));
    float front = far - .30 - .50 * pow(lobe, mix(.5, .8, lily)), rear = far - .34 - .60 * pow(back, .7);
    d = min(front, rear);
    float top = smoothstep(px, -px, front);
    tint = mix(.66, .80 + .30 * far, top) - .22 * smoothstep(.10, .0, front) * (1. - top); pale = mix(.10, .10 + .42 * smoothstep(.35, .85, far), top) + .10 * vein((lobe - 1.) * 9.) * top; curl = .22 * dot(p, vec2(-.55, -.83));
    if (far < .17) { tint = 1.05 - 1.5 * far; pale = .55; }
  } else { // a fish, seen from above: the swing runs towards the tail
    float bend = .13 * (1. - t) * (1. - t) * sin(own.w + 2. * q.x), u = q.y - bend, body = .52 * pow(max(0., t - .12), .9) * pow(1. - t, .42);
    float tail = .025 + .95 * max(0., .20 - t) * smoothstep(.0, .05, t - .12 + .5 * abs(u)), fin = .24 * smoothstep(.10, .0, abs(t - .62 + .5 * abs(u)));
    d = max(abs(u) - max(max(body, tail), fin), abs(q.x) - .98); tint = .8 + 1.1 * smoothstep(.07, .0, abs(u)) * t; edge += .05;
  }
  float cover = smoothstep(edge, -edge, d) * tone.a;
  if (cover < .004) discard;
  if (shade.x > .5) { color = vec4(vec3(.0, .025, .03), 1) * cover * light.a * (1. - .5 * min(1., own.z)); return; }
  // the sun stands at the upper left: what bends towards it is bright, and the rim that touches the water shines
  float up = dot(vec2(-way.y, way.x), vec2(-.55, -.83)), floats = step(own.x, 4.5) * (1. - own.y);
  float shine = tint * (1. + curl * (own.x < 1.5 ? up : 1.)) + .20 * smoothstep(-2.5 * px, -.5 * px, d) * floats;
  vec3 c = mix(tone.rgb * shine, vec3(1., .98, .90), clamp(pale, 0., 1.) * (1. - .6 * own.y)) * light.rgb;
  color = vec4(mix(c, vec3(.03, .27, .27) * light.rgb, .70 * own.y), 1) * cover;
}`;

/** Random numbers that are the same every time. */
const dice = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

/** Hills and conifers on the far shore in black and one colour each: near red, middle green, far blue. */
function plant(W, H, unit, scale) {
  const line = H - 1, brush = new OffscreenCanvas(W, H).getContext("2d");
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
  const side = (x) => Math.min(1, Math.abs(x / W - 0.56) * 2.1);
  const far = (x) => line - unit * (0.050 + 0.045 * wave((x / unit) * 0.9, 1.3));
  const middle = (x) => line - unit * (0.010 + 0.010 * wave((x / unit) * 1.3, 4.1));
  const near = (x) => line + unit * (0.014 - 0.050 * side(x) ** 2 - 0.010 * wave((x / unit) * 2.1, 2.2));
  hill("#00f", far);
  hill("#0f0", middle);
  let chance = dice(77), trees = new Path2D();
  for (let x = -5; x < W + 5; x += unit * (0.006 + 0.012 * chance())) conifer(trees, x, middle(x) + unit * 0.004, unit * (0.022 + 0.030 * chance() ** 1.5 + 0.010 * wave((x / unit) * 6, 1)), chance);
  brush.fillStyle = "#0f0";
  brush.fill(trees);
  // the near ones stand in groups, tall at the sides, and leave the view under the pole open
  hill("#f00", near);
  chance = dice(4242);
  trees = new Path2D();
  for (let x = -10; x < W + 10; x += unit * (0.012 + 0.045 * chance() ** 2)) {
    const group = Math.max(0, 0.55 + 0.9 * wave((x / unit) * 2.4, 7.7));
    if (chance() > 0.25 + group || side(x) < 0.3) continue;
    conifer(trees, x, near(x) + unit * 0.006, unit * (0.030 + (0.03 + 0.20 * side(x) ** 1.3) * group * (0.45 + 0.75 * chance())), chance);
  }
  brush.fillStyle = "#f00";
  brush.fill(trees);
  return brush.canvas;
}

/** The bottom of the pond: pebbles of all sizes that lie on each other. The piece repeats. */
function pebbles(size) {
  const brush = new OffscreenCanvas(size, size).getContext("2d"), chance = dice(99);
  brush.fillStyle = "#6f6553";
  brush.fillRect(0, 0, size, size);
  const stone = (x, y, r, flat, turn, [red, green, blue], light) => {
    const tone = (by) => `rgb(${red * by} ${green * by} ${blue * by})`, oval = (dx, dy, by, fill) => {
      brush.fillStyle = fill;
      brush.beginPath();
      brush.ellipse(x + dx * r, y + dy * r, r * by, r * flat * by, turn, 0, 7);
      brush.fill();
    };
    oval(0.10, 0.17, 1.06, "rgb(30 38 30 / .38)");
    oval(0, 0, 1, tone(0.80 * light));
    oval(-0.05, -0.08, 0.86, tone(0.93 * light));
    oval(-0.11, -0.17, 0.62, tone(1.03 * light));
    oval(-0.17, -0.26, 0.32, tone(1.12 * light));
  };
  const kinds = [[206, 196, 170], [178, 172, 152], [150, 156, 146], [214, 186, 142], [168, 140, 112], [226, 220, 204], [128, 138, 132]];
  for (let n = 0; n < 7600; n++) {
    const big = 1 - n / 7600, r = (size / 1024) * (4 + 5 * chance() + (chance() < 0.05 ? 20 * chance() * big : 0) + 5 * chance() ** 3), x = size * chance(), y = size * chance();
    const rest = [r, 0.62 + 0.34 * chance(), 3.2 * chance(), kinds[Math.floor(kinds.length * chance())], 0.82 + 0.26 * chance()];
    for (const dx of x < 2 * r ? [0, size] : x > size - 2 * r ? [0, -size] : [0]) for (const dy of y < 2 * r ? [0, size] : y > size - 2 * r ? [0, -size] : [0]) stone(x + dx, y + dy, ...rest);
  }
  return brush.canvas;
}

/** Leaves of a tree crown against the sky, each in its own grey: the higher the limit, the fewer of them are seen. The piece repeats. */
function foliage(size) {
  const brush = new OffscreenCanvas(size, size).getContext("2d"), chance = dice(31);
  brush.fillStyle = "#777";
  brush.fillRect(0, 0, size, size);
  for (let n = 0; n < 2600; n++) {
    const x = size * chance(), y = size * chance(), r = 7 + 9 * chance(), turn = 6.3 * chance(), grey = 255 * chance();
    brush.fillStyle = `rgb(${grey} ${grey} ${grey})`;
    for (const dx of x < r ? [0, size] : x > size - r ? [0, -size] : [0]) for (const dy of y < r ? [0, size] : y > size - r ? [0, -size] : [0]) {
      brush.beginPath();
      brush.ellipse(x + dx, y + dy, r, r * 0.45, turn, 0, 7);
      brush.fill();
    }
  }
  return brush.canvas;
}

/** Sunlight on the bottom under small waves: each ray is refracted, and where many meet it is bright. Blue is bent a little more than red. The piece repeats. */
function caustics(size) {
  const chance = dice(5), waves = Array.from({ length: 16 }, () => { const a = 6.283 * chance(), k = 3 + 7 * chance(); return [Math.round(k * Math.cos(a)), Math.round(k * Math.sin(a)), 6.283 * chance()]; }).filter(([u, v]) => u || v);
  const sum = new Float32Array(3 * size * size), dots = new Uint8Array(4 * size * size), rays = 2 * size;
  const table = Float32Array.from({ length: 4096 }, (_, n) => Math.sin((n / 4096) * 2 * Math.PI));
  for (let j = 0; j < rays; j++) for (let i = 0; i < rays; i++) {
    const x = i / rays, y = j / rays;
    let u = 0, v = 0;
    for (const [a, b, phase] of waves) { const slope = table[((a * x + b * y + phase) * 4096) & 4095] / Math.hypot(a, b); u += a * slope; v += b * slope; }
    for (let c = 0; c < 3; c++) {
      const far = 0.006 * (1 + 0.06 * c), px = (x + far * u + 1) * size, py = (y + far * v + 1) * size, k = Math.floor(px), l = Math.floor(py), s = px - k, t = py - l;
      const put = (k, l, part) => { sum[3 * ((l % size) * size + (k % size)) + c] += part; };
      put(k, l, (1 - s) * (1 - t)); put(k + 1, l, s * (1 - t)); put(k, l + 1, (1 - s) * t); put(k + 1, l + 1, s * t);
    }
  }
  for (let n = 0; n < size * size; n++) for (let c = 0; c < 3; c++) dots[4 * n + c] = 255 * Math.min(1, Math.max(0, sum[3 * n + c] / 4 - 0.45) / 3.2);
  return dots;
}

/** Everything that floats on the pond or swims in it. Places count from the middle of the eddy in steps, y downwards. */
class Drift {
  constructor(view) {
    const { gl } = view, any = (from, to) => from + (to - from) * Math.random();
    this.view = view;
    this.pass = view.program(PETAL, { vertex: FLOATING });
    this.data = new Float32Array(12 * (PETALS + FISH + PADS + 2));
    this.petals = [];
    this.next = 0; // the oldest one, whose place the next one takes
    this.owed = new Map(); // parts of petals that a sound still has to drop
    this.seen = new WeakSet(); // calls whose blossom has fallen
    this.fish = Array.from({ length: FISH }, () => ({ x: any(-400, 300), y: any(-250, 250), way: any(0, 6.3), speed: 20, size: any(15, 25), beat: any(0, 6), seed: any(0, 99), dart: 0 }));
    // water lilies grow in groups along both banks: steps from the side, height as a share of the picture
    this.pads = [];
    const chance = dice(12), groups = [[-1, 60, 0.80, 130], [-1, 10, 0.50, 60], [1, 50, 0.86, 120]];
    for (let n = 0; n < 900 && this.pads.length < PADS; n++) {
      const [side, x, y, wide] = groups[Math.floor(groups.length * chance() ** 1.4)], a = 6.3 * chance(), far = wide * Math.sqrt(chance()), size = (12 + 30 * chance() ** 1.5) * (1.15 - (0.5 * far) / wide);
      const pad = { side, far: x + far * Math.cos(a), high: y + (0.7 * far * Math.sin(a)) / 600, size, turn: 6.3 * chance(), seed: chance(), lily: false, x: 0, y: 0, u: 0, v: 0 };
      if (this.pads.every((o) => o.side !== side || Math.hypot(o.far - pad.far, 600 * (o.high - pad.high)) > 0.86 * (o.size + size))) this.pads.push(pad);
    }
    const bed = this.pads.filter((pad) => pad.side < 0 && pad.high < 0.8).sort((a, b) => b.size - a.size);
    this.pads.push({ ...bed[0], size: 20, turn: 1, far: bed[0].far + 20, high: bed[0].high - 0.02, lily: true }, { ...bed[1], size: 14, turn: 2, far: bed[1].far + 14, high: bed[1].high + 0.01, lily: true });
    const shape = (this.shape = gl.createVertexArray()), buffer = (this.buffer = gl.createBuffer());
    gl.bindVertexArray(shape);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    for (const n of [0, 1, 2]) { gl.enableVertexAttribArray(n); gl.vertexAttribPointer(n, 4, gl.FLOAT, false, 48, 16 * n); }
    view.made.push(() => { gl.deleteVertexArray(shape); gl.deleteBuffer(buffer); });
  }
  /** One more petal at the pitch p (0 to 47), which fell some seconds ago. With reduced motion it comes and goes at one place, `rest` seconds behind now. */
  drop(layer, p, age, loud, whole = false) {
    const call = loud > 0, shape = whole ? (layer.group === "animals" ? 2 : 3) : { wind: 1, storm: 1, fire: 1 }[layer.group] ?? 0;
    this.petals[this.next] = {
      layer, p, age, shape, rest: this.view.calm.matches && SPAN * 0.9 * Math.random(), turn: 6.3 * Math.random(), spin: 0.35 * (Math.random() - 0.5), seed: Math.random(), x: 0, y: 0, u: 0, v: 0,
      ahead: 0.05 * (Math.random() - 0.5), size: whole ? 19 + 9 * loud : call ? 6 + 5 * loud * Math.random() : 6.5 + 7 * Math.random() ** 2 + (shape === 1 ? 4 : 0),
      pace: 0.78 + 0.40 * Math.random(), light: 0.75 + 0.5 * Math.random(), lasts: SPAN * (0.72 + 0.28 * Math.random()),
    };
    this.next = (this.next + 1) % PETALS;
  }
  /** Every sound drops petals at its pitches, the more the louder it is there. */
  shed(standing, big, seconds, age) {
    const { view, owed } = this, { time } = view, kinds = new Map();
    let sum = 0;
    for (const layer of standing) {
      const single = layer.group === "birds" || layer.group === "animals", top = Math.max(...layer.now);
      if (top < 0.06) continue;
      // while nothing plays, those that call do so now and then
      if (single && view.alive < 0.5 && (((time - age) * 0.21 + layer.index * 0.37) % 1 + 1) % 1 > 0.35) continue;
      const mean = layer.now.reduce((all, h) => all + h * h, 0) / POINTS, rate = layer.presence * (single ? 2.5 * top ** 2 : 2 + 26 * mean);
      kinds.set(layer, { single, top, rate });
      sum += rate;
    }
    for (const [layer, { single, top, rate }] of kinds) {
      let due = (owed.get(layer) ?? 0) + seconds * rate * Math.min(1, (PETALS * Math.min(1, big)) / SPAN / sum);
      for (; due >= 1; due--) for (let n = 0; n < 40; n++) {
        const p = (POINTS - 1) * Math.random(), h = Math.max(0, course(layer.now, p)) / top;
        if (Math.random() > h ** (single ? 5 : 2.2) * (1 - 0.75 * (p / POINTS))) continue; // far out there is more room
        this.drop(layer, p, age, single ? top * 0.7 : 0);
        break;
      }
      owed.set(layer, due);
    }
  }
  /** Gusts push what floats, rings of calls rock it, and the eddy pulls it back to its circle. */
  move({ standing, calls, gone, gust, blow, shine: [, glow] }, place, fell) {
    const { view, petals, fish } = this, { time } = view, still = view.calm.matches;
    if (!petals.length || this.away) for (let age = SPAN; age > 0; age -= 0.2) this.shed(standing, place.big, 0.2, age); // half a minute that nobody saw
    this.away = false;
    this.shed(standing, place.big, gone, 0);
    for (const call of calls) if (!this.seen.has(call)) {
      this.seen.add(call);
      if (call.age > 1) continue;
      // a pond full of frogs would cover the water
      if (calls.some((other) => other !== call && other.layer.group === call.layer.group && other.age < 1.4)) { if (call.seed < 0.5) this.drop(call.layer, call.at * (POINTS - 1), 0, call.loud); continue; }
      this.drop(call.layer, call.at * (POINTS - 1), 0, call.loud, true);
      for (let n = 0; n < 1 + 4 * call.loud; n++) this.drop(call.layer, call.at * (POINTS - 1) + 3 * (Math.random() - 0.5), -0.5 * Math.random(), 0.3 + 0.7 * call.loud);
    }
    const waves = calls.map((call, n) => ({ x: fell[4 * n], y: -fell[4 * n + 1], front: 46 * call.age, push: 60 * (0.3 + 0.7 * call.loud) * Math.exp(-call.age * 0.6) })).filter(({ push }) => push > 2);
    const push = (one, x, y, hold) => {
      let ax = gust * 70 * (0.5 + 0.5 * Math.sin(x * 0.011 - time * 1.9 + y * 0.004)) + blow * 1.2, ay = -gust * 22 * Math.sin(y * 0.02 + time);
      for (const wave of waves) {
        const dx = x - wave.x, dy = y - wave.y, d = Math.hypot(dx, dy) || 1, off = (d - wave.front) / 14;
        if (Math.abs(off) < 2) { const much = (wave.push * 4 * Math.exp(-off * off)) / d; ax += dx * much; ay += dy * much; }
      }
      const light = Math.min(1, 9 / one.size); // big ones are slow to move
      one.u += (ax * light - hold * one.x - 1.5 * one.u) * gone;
      one.v += (ay * light - hold * one.y - 1.5 * one.v) * gone;
      one.x += one.u * gone;
      one.y += one.v * gone;
      one.turn += 0.012 * (one.u + one.v) * gone * (hold < 2);
    };
    for (const one of petals) {
      one.age += gone;
      if (still || one.age < 0 || one.age > one.lasts) continue;
      one.turn += one.spin * gone;
      const a = place.look + TURN * one.pace * one.age + one.ahead, far = place.far(one.p) / place.big, x = far * Math.cos(a) + one.x, y = -far * Math.sin(a) + one.y;
      push(one, x, y, 1.1);
    }
    if (still) return;
    for (const pad of this.pads) { const [x, y] = place.bank(pad); push(pad, (x - place.x) / place.big, (y - place.y) / place.big, 7); } // stalks hold them
    for (const f of fish) { // they wander, keep clear of the edges and dart away from what falls into the water
      const [left, right, top, bottom] = place.room;
      let wish = f.way + 0.9 * Math.sin(time * 0.31 + f.seed) * Math.sin(time * 0.17 + 2 * f.seed), scare = glow > 0.1 ? 0.6 : 0;
      const turn = (x, y, force) => { const to = Math.atan2(y, x); wish += force * Math.atan2(Math.sin(to - f.way), Math.cos(to - f.way)); };
      if (f.x < left || f.x > right || f.y < top || f.y > bottom) turn((left + right) / 2 - f.x, (top + bottom) / 2 - f.y, 0.8);
      for (const wave of waves) {
        const dx = f.x - wave.x, dy = f.y - wave.y, d = Math.hypot(dx, dy);
        if (d < 190 && Math.abs(d - wave.front) < 45) { turn(dx, dy, 2.2); scare = Math.max(scare, 1 - d / 260); }
      }
      f.dart = Math.max(f.dart * Math.exp(-gone * 1.3), scare);
      f.way += (wish - f.way) * Math.min(1, gone * (0.9 + 4 * f.dart));
      f.speed += (13 + 9 * Math.sin(time * 0.23 + f.seed) + 150 * f.dart - f.speed) * Math.min(1, gone * 4);
      f.x += Math.cos(f.way) * f.speed * gone;
      f.y += Math.sin(f.way) * f.speed * gone;
      f.beat += gone * (3 + 0.12 * f.speed);
    }
  }
  draw(frame, place, fell) {
    const { view, data, pass: { program, uniforms: u } } = this, { gl, night } = view, { width, tall, scale, cloud, shine: [, glow] } = frame, { big } = place;
    const dusk = Math.min(1, Math.max(0, (0.72 - night) / 0.5)), clear = Math.min(1, 0.5 + width / 2000);
    if (!dusk) { this.away = true; return; }
    this.move(frame, place, fell);
    let n = 0;
    const put = (...values) => data.set(values, 12 * n++);
    for (const f of this.fish) put(place.x + f.x * big, place.y + f.y * big, f.size * big * 1.45, f.way, 0.06, 0.12, 0.10, 0.92 * dusk * clear * (1 - 0.8 * place.plain(place.x + f.x * big, place.y + f.y * big, true)), 5, 0.3, 0, f.beat);
    for (const pad of this.pads) {
      const [x, y] = place.bank(pad), young = 0.8 + 0.5 * pad.seed, seen = Math.min(1, Math.max(0, (0.42 - night) / 0.3)) * Math.min(1, Math.max(0, (0.97 - y / view.bottom) / 0.1)); // gone before the trees come up, and where the water ends
      put(x + pad.x * big, y + pad.y * big, pad.size * big, pad.turn, ...(pad.lily ? [1, 0.93, 0.90] : [0.20 * young + 0.05, 0.40 * young, 0.15 * young]), seen, pad.lily ? 4 : 2, 0, 0.02, pad.seed);
    }
    for (const one of this.petals) {
      const { age, lasts, layer } = one;
      if (age < 0 || age > lasts) { put(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0); continue; }
      const a = place.look + TURN * (one.rest || one.pace * age) + one.ahead, far = place.far(one.p), air = one.rest ? 0 : Math.max(0, 1 - age / 0.7) ** 2, sink = Math.min(1, Math.max(0, age / lasts - 0.55) / 0.45);
      const seen = Math.min(1, age / 0.18) * Math.min(1, 3 * (1 - sink)) * layer.presence * dusk, light = 1.45 * one.light, white = one.shape === 3 || one.size > 18 ? 0.10 : 0.05;
      const x = place.x + far * Math.cos(a) + one.x * big, y = place.y - far * Math.sin(a) + one.y * big;
      put(x, y, one.size * Math.sqrt(big) * place.fine * (1 - 0.15 * sink), one.turn, ...layer.color.map((part) => part * light * (1 - white) + white), seen * (1 - 0.35 * sink) * (1 - 0.75 * place.plain(x, y)), one.shape, sink, air, one.seed);
    }
    gl.useProgram(program);
    gl.uniform3f(u.screen, width, tall, scale);
    gl.uniform2f(u.middle, place.x, place.y);
    gl.uniform3f(u.now, Math.cos(place.look), Math.sin(place.look), view.bare ? 0 : 1);
    const day = (1 - 0.30 * cloud + 0.3 * glow) * (1 - 0.35 * night);
    gl.uniform4f(u.light, day, day, day * (1 + 0.1 * night), 0.62 * (1 - 0.55 * cloud));
    gl.bindVertexArray(this.shape);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, 12 * n);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const shadow of [1, 0]) { gl.uniform2f(u.shade, shadow, big); gl.drawArrays(gl.POINTS, 0, n); }
    gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ZERO);
  }
}

PICTURES.trails = class {
  static label = "Star trails";
  constructor(view) {
    const { gl } = view, samplers = { trails: 4, shapes: 5, land: 6, stars: 7, sight: 8, stones: 9, net: 10, leaves: 11 };
    Object.assign(this, { view, row: view.row, real: view.alive > 0.5 ? PAST : 0, flow: 0, turned: 0 });
    for (const layer of view.layers) layer.usual = layer.typical.indexOf(Math.max(...layer.typical)); // its loudest pitch on average
    this.paint = view.program(PAINT, { samplers });
    this.heaven = view.program(HEAVEN, { samplers });
    this.water = view.program(WATER, { samplers });
    this.shapes = new Float32Array(POINTS * SOUNDS);
    const smaller = (filter, most) => { gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, most); };
    const target = (texture) => {
      const made = gl.createFramebuffer();
      view.made.push(() => gl.deleteFramebuffer(made));
      gl.bindFramebuffer(gl.FRAMEBUFFER, made);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return made;
    };
    // smaller and smaller copies give the soft light around the trails
    const trails = view.texture(4, { inner: gl.RGBA8, width: RINGS, tall: PAST, up: gl.REPEAT });
    smaller(gl.LINEAR_MIPMAP_NEAREST, 3);
    this.plate = target(trails);
    view.texture(5, { inner: gl.R16F, width: POINTS, tall: SOUNDS });
    view.texture(6, { inner: gl.RGBA8, width: 1, tall: 1 });
    const chance = dice(20), stars = new Float32Array(8 * RINGS);
    for (let k = 0; k < RINGS; k++) {
      const bright = chance(), rare = bright ** 3; // many faint ones, a few strong ones
      stars.set([chance(), 0.32 + 0.3 * chance() + 0.5 * chance() ** 7, 0.22 + 0.78 * rare, 0.35 + 0.65 * bright], 4 * k);
      stars.set([chance(), 0.25 + 0.75 * rare, 2.2 * (chance() - 0.5), chance()], 4 * (RINGS + k));
    }
    view.texture(7, { inner: gl.RGBA16F, width: RINGS, tall: 2, filter: gl.NEAREST, data: stars });
    // the sky as the lake sees it, with smaller copies for blurred reflections
    const seen = view.texture(8, { inner: gl.RGBA8, width: 1, tall: 1 });
    smaller(gl.LINEAR_MIPMAP_LINEAR, 6);
    this.sight = target(seen);
    view.texture(9, { inner: gl.RGBA8, width: 1, tall: 1, across: gl.REPEAT, up: gl.REPEAT });
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, pebbles(1024));
    smaller(gl.LINEAR_MIPMAP_NEAREST, 6);
    gl.generateMipmap(gl.TEXTURE_2D);
    view.texture(10, { inner: gl.RGBA8, width: 512, tall: 512, across: gl.REPEAT, up: gl.REPEAT, data: caustics(512) });
    smaller(gl.LINEAR_MIPMAP_NEAREST, 4);
    gl.generateMipmap(gl.TEXTURE_2D);
    view.texture(11, { inner: gl.RGBA8, width: 1, tall: 1, across: gl.REPEAT, up: gl.REPEAT });
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, foliage(512));
    smaller(gl.LINEAR_MIPMAP_NEAREST, 5);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.drift = new Drift(view);
    this.swarm = new Swarm(view);
  }
  resize(W, H) {
    const { gl, canvas } = this.view, scale = W / canvas.clientWidth, unit = Math.min(canvas.clientHeight, 300 + canvas.clientWidth * 0.5) * scale;
    this.land = Math.round(unit * 0.34);
    gl.activeTexture(gl.TEXTURE6);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, plant(W, this.land, unit, scale));
    gl.activeTexture(gl.TEXTURE8);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.generateMipmap(gl.TEXTURE_2D); // or it counts as unfinished all day
  }
  /** Where the pole is, where the present points to, and how far out the lowest tone is. */
  place(width) {
    const { title, bottom } = this.view, narrow = 1 - Math.min(1, Math.max(0, (width / bottom - 0.6) / 0.9));
    const x = width * (0.655 - 0.095 * narrow), y = bottom * (0.475 + 0.06 * narrow), look = 0.42 + 0.76 * narrow;
    const top = title.right > x && title.bottom > 0 ? title.bottom - 20 : 14; // the lowest tones may begin behind the title, or the circles get too tight
    const reach = Math.max(60, Math.min((width - x - 80 + 68 * narrow) / Math.cos(look), (y - top) / Math.sin(look))), big = Math.min(1.5, Math.max(0.6, reach / 400)), fine = Math.min(1, 0.3 + reach / 300);
    Object.assign(this, { x, y, look, reach, big, fine, gap: Math.max(3.5 - 0.5 * narrow, Math.hypot(Math.max(x, width - x), y) / (RINGS - 2)), room: [(30 - x) / big, (width - 30 - x) / big, (30 - y) / big, (0.88 * bottom - y) / big] });
  }
  /** Distance of a pitch (0 to 47) from the pole in CSS pixels. */
  far(p) { return this.reach * (CORE + (1 - CORE) * (1 - p / (POINTS - 1))); }

  /** Where a water lily grows, in CSS pixels. */
  bank({ side, far, high }) { return [side < 0 ? far * this.big : this.view.canvas.clientWidth - far * this.big, high * this.view.bottom]; }
  /** 1 behind the title and the buttons at the top, if asked also beside the twig, where the names stand; as in the shader. */
  plain(x, y, names = false) {
    const { title, bare } = this.view;
    if (bare) return 0;
    const near = Math.max(0, 1 - Math.max(0, x - title.right, y - title.bottom) / 30, 1 - Math.max(0, y - 50) / 30);
    if (!names) return near;
    const c = Math.cos(this.look), s = Math.sin(this.look), dx = x - this.x, dy = y - this.y, along = dx * c - dy * s, beside = dx * s + dy * c;
    return along > -10 && along < 1.2 * this.reach && beside > -6 && beside < 165 ? 1 : near;
  }

  draw(frame) {
    const { view } = this, { gl, night, time } = view, { gone, width, W, H, scale, wind, calls, high } = frame, still = view.calm.matches;
    this.place(width);
    if (!still) {
      this.flow = (this.flow + gone * (0.006 + 0.03 * wind)) % GRAIN;
      this.turned = (this.turned + gone * TURN) % (2 * Math.PI);
    }
    const past = this.record(frame, still);
    if (past) this.expose(frame, past, still);
    const newest = view.row + Math.min(1, (frame.now - (view.since ?? frame.now)) / 93) - 1;
    // the shore comes up from below when it gets dark
    const rise = still ? 1 : Math.min(1, Math.max(0, (night - 0.1) / 0.88)), line = high * (HORIZON + 0.5 * (1 - rise * rise * (3 - 2 * rise)));
    const fell = calls.flatMap((call) => {
      const a = this.look + TURN * call.age, far = this.far(call.at * (POINTS - 1)) / this.big, x = far * Math.cos(a), v = 0.24 + 0.4 * call.seed;
      return [x, far * Math.sin(a), ((((this.x + x * this.big) / width - 0.5) * W) / (high * (1 - HORIZON)) / v) * 200, 110 / v];
    });
    const turns = Array.from({ length: SHOWERS }, (_, k) => { const at = 0.8 * time + k / SHOWERS, n = Math.floor(at); return [(0.755 * n + 0.41 * k) % 1, (0.57 * n + 0.29 * k) % 1, at - n, n % 97]; }).flat();
    const show = (pass) => {
      const { uniforms: u } = pass;
      view.common(pass, frame);
      gl.uniform1f(u.gap, this.gap);
      gl.uniform1f(u.reach, this.reach);
      gl.uniform2f(u.pole, this.x * scale, H - this.y * scale);
      gl.uniform3f(u.look, this.look, this.turned, still ? 0 : newest);
      gl.uniform4f(u.frame, scale, line - this.land, this.land, line);
      gl.uniform2f(u.head, view.bare ? 1 : Math.max(3, view.title.right), Math.max(1, view.title.bottom));
      gl.uniform1f(u.big, this.big);
      gl.uniform1f(u.flow, this.flow);
      gl.uniform4fv(u["turn[0]"], turns);
      if (fell.length) gl.uniform4fv(u["fell[0]"], fell);
      view.fill();
    };
    if (night > 0.005) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.sight);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, Math.max(0, Math.floor(H - line)), W, H);
      show(this.heaven);
      gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.activeTexture(gl.TEXTURE8);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    show(this.water);
    this.drift.draw(frame, this, fell);
    const shore = line / scale, deep = view.bottom * 0.13;
    if (night > 0.5) this.swarm.draw(frame, { sky: [0, shore], ground: [shore - deep, shore + 0.1 * deep], mirror: [shore, 0.7 * Math.exp(-frame.blow / 4)] });
  }
  /** How many moments have to be painted: the new ones, or all if something else has changed. */
  record({ standing }, still) {
    const { view } = this, steps = (view.row - this.row + PAST) % PAST;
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
      const far = this.far(view.peak(one)), wide = one.label.length * 7.5 + 28;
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
