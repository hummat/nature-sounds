// Northern lights: every sound is a curtain of light. Low tones are on the left, high tones on the right; the louder a pitch, the
// larger and brighter the curtain is there. At night they are northern lights over a fjord between snowy hills. By day it is
// summer in the same valley after a shower: the curtains are sunlit rain that hangs from a bank of clouds over a meadow in flower.
{
const HORIZON = 0.68; // from the top of the visible part
const SHARE = (1 - HORIZON).toFixed(2); // of the water or the meadow
const COLUMNS = 480; // of a curtain

/** Height of a hem above where it hangs: a wide sweep that stays in place. In heights of the sky, like everything here. */
const SWEEP = 0.022;
const sweep = (at, seed) => SWEEP * (Math.sin(seed * 2.4 + at * 3.3) + 0.5 * Math.sin(seed * 5.1 - at * 7.1));
/** How far a curtain of rain hangs down by day, as a share of the height of the clouds. */
const FALL = [0.22, 1.1];
/** How much the light fans out on its way down by day. */
const FAN = 0.3;

/** What curtains, land and water have in common. Everything that drifts does so by whole numbers, as `gusts.z` goes round at ${GRAIN}. */
const AIRY = `
/** Four smooth random patterns at once. */
vec4 swirl(vec2 p) { vec2 i = floor(p), f = fract(p); return texture(grain, (i + .5 + f * f * (3. - 2. * f)) / ${GRAIN}.); }
/** How far the clouds of the day hang below or above their usual height. */
float sag(float x) { return .11 * (swirl(vec2(x * 2. - gusts.z, 9.)).g - .5) + .05 * (swirl(vec2(x * 7. - 3. * gusts.z, 19.)).r - .5); }
/** The gust at a place across the picture (0 to 1): the same one runs through the curtains, over the water and through the grass. */
float gustAt(float x) {
  float some = .65 * swirl(vec2(x * 1.3 - 2. * gusts.z, 40.)).r + .35 * swirl(vec2(x * 3.1 - 4. * gusts.z, 47.)).g;
  return smoothstep(.58 - .36 * gusts.y, .84 - .36 * gusts.y, some) * (.35 + .65 * gusts.y) * smoothstep(.3, 3., gusts.x);
}
`;

/** At half size: the sky. The curtains come on top of it; both are soft, so that is enough. */
const AIR = `${COMMON}${AIRY}
uniform float deck; // height of the clouds by day
float billow(vec2 p) {
  const mat2 turn = mat2(2, 1, -1, 2);
  float sum = .52 * swirl(p).r; p = turn * p; sum += .26 * swirl(p).g; p = turn * p; sum += .13 * swirl(p).b; p = turn * p; sum += .07 * swirl(p).a;
  return sum + .04 * swirl(turn * p).r;
}
/** The sky after a shower: light under a bank of clouds, blue above it. */
vec3 daylight(vec2 q, float wide) {
  float y = q.y, gloom = smoothstep(.15, .9, cloud);
  vec3 c = mix(vec3(1., .885, .67), vec3(.50, .655, .755), smoothstep(-.02, .44, y));
  c = mix(c, vec3(.27, .53, .74), smoothstep(.40, 1.05, y)) * mix(vec3(1), vec3(.66, .69, .74), gloom);
  vec2 sun = vec2(.74 * wide, deck + .20), off = q - sun;
  c += vec3(1., .74, .40) * .22 * exp(-dot(off, off) * 3.) * (1. - .6 * gloom);
  vec2 p = vec2(q.x * 1.6 - gusts.z, (y - deck) * 3.4 + .006 * time);
  float thick = billow(p), lit = billow(p + .22 * normalize(vec2(sun.x - q.x, .30)));
  float over = y - deck - sag(q.x) - .16 * (thick - .5);
  float cover = smoothstep(-.02, .05, over) * smoothstep(.44 - .22 * gloom, .56 - .15 * gloom, thick + .30 - 1.35 * max(0., over - .08));
  float shade = clamp(.10 + 3.4 * (thick - lit) + 2.8 * over - .30 * gloom, 0., 1.);
  vec3 puff = mix(mix(vec3(.43, .49, .61), vec3(.33, .39, .48), gloom), mix(vec3(.985, .945, .875), vec3(.78, .80, .83), gloom), shade);
  puff += vec3(.9, .62, .30) * .22 * exp(-dot(off, off) * 9.) * (1. - .7 * gloom);
  return mix(c, puff, cover * .96);
}
vec3 darkness(vec2 q) {
  float y = q.y;
  vec3 c = mix(vec3(.024, .078, .130), vec3(.009, .030, .078), smoothstep(-.05, .42, y));
  c = mix(c, vec3(.003, .009, .034), smoothstep(.3, 1., y));
  float veil = smoothstep(.62 - .40 * cloud, 1. - .25 * cloud, billow(vec2(q.x * 1.1 - gusts.z, y * 3.2 - .8))) * smoothstep(.05, .5, y);
  return mix(c, vec3(.022, .040, .068), veil * (.25 + .5 * cloud));
}
void main() {
  float above = ${HORIZON} * size.y, y = (gl_FragCoord.y * 2. - full + above) / above, x = gl_FragCoord.x * 2. / size.x, wide = size.x / above;
  vec2 q = vec2(x * wide, y);
  vec3 c = vec3(0);
  if (night < .995) c += (1. - night) * daylight(q, wide);
  if (night > .005) c += night * darkness(q);
  if (flash.y > .002) {
    float beside = (x - flash.x) * wide, puff = billow(vec2(q.x * 1.6 - gusts.z, y * 3.4));
    c += SPARK * flash.y * (.10 + (.25 + .9 * puff) * exp(-beside * beside * mix(9., 1.4, flash.w)) * smoothstep(-.3, .5 - .3 * flash.w, y));
  }
  color = vec4(c, 1);
}`;

/** Start of both vertex shaders: how loud a curtain is at a place, and what single calls do to it. */
const CLOTH = `#version 300 es
uniform vec2 size;
uniform float full, drift, deck;
uniform vec4 gusts;
uniform int calling;
uniform vec4 calls[${CALLS}], callers[${CALLS}];
uniform float whose[${CALLS}]; // number of the curtain that a call belongs to
uniform vec4 hang[${SOUNDS}]; // hem, height of the loudest, seed, folds; by day first how loud the loudest pitch is
uniform sampler2D heights, grain;
flat out int who;
out vec3 lent; // light of calls
out float along, loud, shot;
${AIRY}
float at(int p) { return texelFetch(heights, ivec2(clamp(p, 0, ${POINTS - 1}), gl_InstanceID), 0).r; }
/** Place from 0 to 1 across the picture, and some margin beyond its sides. */
float across(float margin) {
  who = gl_InstanceID;
  float x = mix(-margin, 1. + margin, float(gl_VertexID >> 1) / ${COLUMNS - 1}.), p = clamp(x, 0., 1.) * ${POINTS - 1}., t = fract(p); int k = int(p);
  float a = at(k - 1), b = at(k), c = at(k + 1), d = at(k + 2);
  loud = max(0., b + .5 * t * (c - a + t * (2. * a - 5. * b + 4. * c - d + t * (3. * (b - c) + d - a))));
  return x;
}
/** A call is a bundle of rays at its pitch. Its light runs to both sides, along its own curtain and weaker along the others. */
void answer(float x, float wide) {
  shot = 0.; lent = vec3(0);
  for (int i = 0; i < calling; i++) {
    float age = calls[i].y, lasts = min(2., calls[i].z), far = abs(x - calls[i].x) * wide, own = abs(whose[i] - float(who)) < .5 ? 1. : 0.;
    if (age > lasts + 5.) continue;
    float rise = smoothstep(0., .22, age) * exp(-1.5 * max(0., age - .25 - lasts)), near = far / .048;
    float front = (far - .30 * age) / (.030 + .022 * age);
    shot += own * (.45 + .55 * calls[i].w) * rise * exp(-near * near);
    lent += callers[i].rgb * (.45 + .55 * calls[i].w) * (.35 + .65 * own) * exp(-front * front - .55 * age) * smoothstep(.05, .4, age);
  }
}
`;
const HANG = `${CLOTH}
out float up, reach, edgeOn, lying, blown;
/** How far the cloth is from a straight line: sideways, and up because it is nearer or farther. A gust runs along it as steeper folds. */
vec2 fold(float s, float seed) {
  float wide = s * 4.3 - drift * .55 + seed * 3.7, a = s * 15. - drift + seed * 9. + 1.5 * sin(wide), b = s * 29. - drift * 1.7 + seed * 5., e = s * 47. - drift * 5. + seed * 2.;
  float much = .6 + .5 * sin(wide * .83 + seed), turned = 1.5 + 1.3 * sin(wide * .57 - seed * 2.), gust = gustAt(s); // turned, or all folds would hang like swags
  return vec2(.050 * much * sin(a) + .008 * sin(b) + .013 * gust * sin(e), .015 * much * cos(a + turned) + .0025 * cos(b + turned) + .020 * sin(wide) + gust * (.016 + .010 * cos(e)));
}
void main() {
  vec4 h = hang[gl_InstanceID];
  float x = across(.06), above = ${HORIZON} * size.y, wide = size.x / above;
  answer(x, wide);
  reach = h.y * (loud + .75 * shot);
  along = x * wide;
  blown = gustAt(along);
  vec2 off = h.w * fold(along, h.z), step = vec2(.004, 0) + h.w * fold(along + .004, h.z) - off;
  edgeOn = min(1.8, length(step) / max(abs(step.x), .0014)) * smoothstep(.001, .004, abs(step.x)); // nothing of it is seen exactly from the side
  lying = min(1., 1.6 * abs(step.x) / length(step)); // no needles where the hem runs up a fold
  up = float(gl_VertexID & 1) * (1.25 * reach + .010) - .010;
  // the rays run apart upwards, and the folds get weaker
  vec2 place = vec2(along + off.x * (1. - .9 * max(0., up)) + (x - .5) * .22 * up, h.x + off.y + up);
  place.y += ${SWEEP} * (sin(h.z * 2.4 + x * 3.3) + .5 * sin(h.z * 5.1 - x * 7.1));
  gl_Position = vec4(place.x / wide * 2. - 1., (full - above + place.y * above) / full * 2. - 1., 0, 1);
}`;
const VEIL = `${COMMON}${AIRY}
uniform float drift;
uniform vec4 look[${SOUNDS}]; // brightness, shimmer, seed, width of the rays
uniform vec2 title;           // corner with the title: right and bottom, in device pixels
flat in int who;
in vec3 lent;
in float along, loud, shot;
/** Less light behind the title. */
float beside() {
  vec2 from = vec2(gl_FragCoord.x * 2. - title.x, full - gl_FragCoord.y * 2. - title.y) / size.y;
  return 1. - .62 * smoothstep(.06, -.05, max(from.x, from.y));
}
`;
const LIGHT = `${VEIL}
in float up, reach, edgeOn, lying, blown;
void main() {
  vec4 l = look[who];
  float row = l.z * 37.;
  vec4 broad = swirl(vec2(along * 6. - drift * .5, row + time * .09)), rays = swirl(vec2(along * 38. * l.w - drift * 1.1, row + 90. + time * .3));
  float fine = swirl(vec2(along * 120. * l.w - drift * 2., row + 170. + time * .9)).b - .5;
  float ray = smoothstep(.12, .88, .5 * broad.r + .5 * rays.g + .22 * fine);
  float v = up / max(.001, reach * (.74 + .46 * mix(ray, broad.b, .35)));
  if (v > 1.) discard;
  // a sharp lower edge, then a long fading
  float hem = exp(-max(0., up) / .011), body = mix(exp(-3.2 * v), 1. - v * v, .55) * smoothstep(1., .5, v);
  float drops = l.y * (swirl(vec2(along * 150., up * 26. + time * 2.6 + row)).a - .5) * smoothstep(0., .03, up);
  float soft = smoothstep(-.010, .005, up) * smoothstep(.04, .14, reach) * tint[who].a, strong = soft * smoothstep(.03, .22, loud + shot) * (.30 + .95 * loud) * l.x * beside();
  float cloth = edgeOn * body * (.16 + 1.25 * ray * ray + .25 * ray) * (1. + drops), line = lying * hem * (.55 + .45 * ray);
  float light = strong * (cloth * (1. + .5 * blown) + .7 * line) + 1.25 * shot * soft * (body * (.25 + 1.1 * ray) + line);
  vec3 hue = tint[who].rgb;
  vec3 glow = max(vec3(0), mix(vec3(dot(hue, vec3(.3, .59, .11))), hue, 1.7));
  // violet where the air is thin, nearly white at the hem
  glow = mix(mix(glow, glow * vec3(.72, .55, 1.15) + vec3(.05, .0, .10), smoothstep(.15, .95, v)), vec3(1), .20 * hem + .10 * min(1., shot) * (1. - v));
  glow /= max(1., max(glow.r, max(glow.g, glow.b))); // many loud curtains keep their colours
  float shine = 1. - exp(-1.35 * light);
  color = vec4(glow * shine + lent * strong * (.9 * cloth + 1.8 * line), .82 * shine) * night;
}`;

/** By day a curtain hangs from the clouds: sun that falls through a gap and lights up the rain. */
const POUR = `${CLOTH}
out float down, reach;
void main() {
  vec4 h = hang[gl_InstanceID];
  float x = across(.12), above = ${HORIZON} * size.y, wide = size.x / above;
  answer(x, wide);
  along = x * wide;
  float top = deck + .04 + sag(along);
  reach = top * min(1., ${FALL[0]} + ${FALL[1]} * mix(loud, h.x, .9) + .5 * sqrt(shot));
  down = float(gl_VertexID & 1);
  // it fans out from the sun behind the clouds, and a gust drives the rain along
  float gust = gustAt(along), sway = .012 * sin(along * 7. - drift + h.z) + .085 * gust + .004 * min(gusts.x, 12.);
  vec2 place = vec2(along + down * reach / top * ((along - .74 * wide) * ${FAN} + sway), top - down * reach);
  gl_Position = vec4(place.x / wide * 2. - 1., (full - above + place.y * above) / full * 2. - 1., 0, 1);
}`;
const SHOWER = `${VEIL}
in float down, reach;
void main() {
  vec4 l = look[who];
  float row = l.z * 37., far = down * reach;
  vec4 broad = swirl(vec2(along * 5. - drift * .22, row + time * .05)), rays = swirl(vec2(along * 21. * l.w - drift * .5, row + 90. + time * .16));
  float fine = swirl(vec2(along * 64. * l.w - drift * .8, row + 170. + time * .3)).b;
  float ray = smoothstep(.22, .80, .42 * broad.r + .40 * rays.g + .18 * fine);
  float v = down / (.72 + .28 * broad.b); if (v > 1.) discard;
  float streak = swirl(vec2(along * 130. + far * 20., far * -11. + time * 4.2 + row)).a - .5, sheet = swirl(vec2(along * 19., far * -3. + time * 1.1 + row)).r - .5;
  float body = smoothstep(.0, .12, far) * smoothstep(1., .25, v), gap = exp(-max(0., far - .045) / .03) * smoothstep(.0, .045, far);
  float strong = smoothstep(.03, .22, loud + shot) * (.28 + .95 * loud) * l.x * tint[who].a * beside();
  float light = strong * (body * (.20 + 1.45 * ray) * (1. + (.5 + l.y) * streak + 1.2 * sheet) + .5 * gap * ray * ray) + 1.1 * shot * tint[who].a * (body * (.35 + .8 * ray) + gap);
  vec3 hue = tint[who].rgb; hue *= mix(1. / max(hue.r, max(hue.g, hue.b)), 1., .22);
  hue = mix(hue, vec3(1., .95, .80), .20 + .42 * ray * ray + .30 * gap * ray);
  float thick = .74 * (1. - exp(-1.25 * light));
  color = vec4(hue * thick + lent * strong * body * .5, thick) * (1. - night);
}`;

/**
 * The valley, drawn only when its size changes. Above the shoreline: how much land covers the sky, light on it, distance, wood.
 * Below it the meadow: light on the grass, flower, its kind times that, water of a brook.
 */
const VALLEY = `${COMMON}
/** Dice from the grain: unlike hash they fall the same when a neighbour asks for them, or the hills would show cuts. */
float dice(vec2 cell) { return texelFetch(grain, ivec2(cell) & ${GRAIN - 1}, 0).r; }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(dice(i), dice(i + vec2(1, 0)), f.x), mix(dice(i + vec2(0, 1)), dice(i + 1.), f.x), f.y);
}
float spurs(vec2 p) {
  const mat2 turn = mat2(1.6, 1.2, -1.2, 1.6);
  float sum = 0., much = .5;
  for (int k = 0; k < 5; k++) { float r = 1. - abs(2. * noise(p) - 1.); sum += much * r * r; p = turn * p + 3.7; much *= .47; }
  return sum;
}
/** Conifers on a slope; how much of the pixel they cover. */
float firs(vec2 p, float ground, float grid, float most, float edge) {
  float cover = 0., x = p.x * grid;
  for (float d = -2.; d <= 2.; d++) {
    float n = floor(x) + d, grow = dice(vec2(n, 7.)), tall = most * (.35 + .65 * grow) * smoothstep(.30, .65, noise(vec2(n * .13 + 50., 4.))), t = (p.y - ground + .006) / tall;
    if (tall < .004 || t < 0. || t > 1.) continue;
    float off = abs(x - n - .2 - .6 * grow) / grid, saw = fract(t * (6. + 4. * grow));
    cover = max(cover, smoothstep(edge, -edge, off - tall * .19 * (1. - t) * (1.2 - .7 * saw)));
  }
  return cover;
}
vec4 hills(vec2 q, float x, float edge) {
  float y = q.y, open_ = abs(x - .55) * 2.;
  float far = .035 + .03 * open_ + .22 * spurs(vec2(q.x * 1.15 + 2., 1.)) + .004 * noise(vec2(q.x * 90., 3.));
  float slope = -.05 + .23 * smoothstep(.18, 1.15, open_ + .35 * (noise(vec2(q.x * 2.3, 8.)) - .5)) + .045 * spurs(vec2(q.x * 3., 5.)) + .003 * noise(vec2(q.x * 120., 6.));
  float shore_ = .006 + .030 * smoothstep(.45, 1., open_) + .008 * noise(vec2(q.x * 9., 2.));
  bool mid = y < slope;
  float under = (mid ? slope : far) - y, s = mid ? 7. : 5.;
  vec2 p = vec2(q.x * s + .6 * under * s, under * s * .9 + (mid ? 30. : 11.));
  float here = spurs(p), lean = here - spurs(p + vec2(.10, .05)), snow = clamp(.50 + 2.6 * lean + .35 * (here - .4), 0., 1.);
  float wood = smoothstep(.45, .62, noise(p * .8 + 5.) + .30 * smoothstep(.03, .14, under) - .1) * (mid ? 1. : .45) * (.55 + .45 * noise(vec2(q.x * 260., y * 150.)));
  float cover = mid ? 1. : smoothstep(-edge, edge, far - y);
  vec4 land = vec4(cover, snow, mid ? .42 : .88, wood);
  if (mid) land = mix(vec4(cover, snow, .88, wood), land, smoothstep(0., 2. * edge, under));
  float trees = firs(vec2(q.x, y), shore_, 52., .030 + .075 * smoothstep(.25, 1., open_), edge), bank = smoothstep(-edge, edge, shore_ - y);
  land = mix(land, vec4(1, .30 + .5 * noise(vec2(q.x * 70., y * 300.)), .05, 0), bank);
  return mix(land, vec4(1, .2, .05, 1), trees * (1. - bank * .6));
}
/** A brook that winds through the meadow: below 0 in the water. u is the place across in heights of the meadow, v the distance. */
float brook(float u, float v) {
  float middle = .5 * size.x / size.y / ${SHARE} * (.24 - .62 * v) + .50 * v * sin(3.6 * log(v) + .4);
  return abs(u - middle) / v - .15 - .07 * noise(vec2(u / v * 2.5, 7. * log(v) + 40.));
}
vec4 meadow(float x, float d, float tall) {
  const float STEP = .062; // rows of plants, each so much nearer than the last
  float v = d + .09, k0 = ceil(log(v) / STEP), side = (x - .5) * size.x / tall;
  vec4 c = vec4(.24, 0, 0, smoothstep(.02, -.02, brook(side, v)));
  for (float k = k0 + 5.; k >= k0 - .5; k--) { // from the nearest row that may reach up to here
    float foot = exp(k * STEP), u = side / foot, t = (foot - v) / foot, row = k + 90.; // t: height in sizes of this row
    if (brook(side, foot) < .012) continue;
    float pixel = 1. / (tall * foot);
    for (float e = -1.; e <= 1.; e++) { // flowers stand above the grass
      vec2 cell = vec2(floor(u * 12.) + e, row); float one = dice(cell), kind = noise(vec2(cell.x * .05 * foot + 60., k * .22)) + .30 * (dice(cell + 9.) - .5);
      float some = smoothstep(.30, .75, noise(vec2(cell.x * .09 * foot + 7., k * .26 + 50.)));
      if (one > .05 + .62 * some) continue;
      float high = .13 + .15 * dice(cell + 41.); vec2 off = vec2((u - (cell.x + .2 + .6 * dice(cell + 72.)) / 12.), t - high);
      float round_ = .014 + .013 * dice(cell + 63.), far = length(off * vec2(1., 1.35)) / round_;
      if (far < 1.) return vec4(.72 + .28 * smoothstep(1., .2, far) - .5 * smoothstep(.42, .25, far) * step(.5, dice(cell + 17.)), 1, clamp(kind, 0., 1.), 0);
      if (abs(off.x) < .0022 + .5 * pixel && off.y < 0.) c = vec4(.45, 0, 0, 0);
    }
    for (float e = -1.; e <= 1.; e++) {
      float n = floor(u * 46.) + e, one = dice(vec2(n, row + 30.)), up = t / (.07 + .17 * one * dice(vec2(n, row + 99.)));
      if (up > 1.) continue;
      float off = abs(u - (n + .5) / 46. - .030 * (dice(vec2(n, row + 150.)) - .5) * up * up);
      if (off < .0105 * (1. - up * up) + .3 * pixel) return vec4(.30 + .58 * up + .16 * (dice(vec2(row, 3.)) - .5) + .22 * (one - .5), 0, 0, 0);
    }
  }
  return c;
}
void main() {
  float above = ${HORIZON} * size.y, down = size.y * (1. - gl_FragCoord.y / full), x = gl_FragCoord.x / size.x;
  if (down < above) color = hills(vec2(x * size.x / above, 1. - down / above), x, 1. / above);
  else color = meadow(x, (down - above) / (size.y - above), size.y - above);
}`;

/** The finished picture: the sky enlarged, and in full size stars, lightning, the valley, and the fjord or the meadow. */
const LAND = `${COMMON}${AIRY}
uniform sampler2D air, valley, heights;
uniform float depth[${SOUNDS}]; // where on the ground the light of a sound falls by day
float above, tall, wide;

vec3 airAt(float x, float y, float lod) { return textureLod(air, vec2(x, (full - above + y * above) / full), lod).rgb; }
/** Most stars are faint. */
vec3 stars(vec2 q) {
  vec2 cell = q * 42., id = floor(cell); float seed = hash(id);
  if (seed < .70) return vec3(0);
  float size_ = pow(fract(seed * 57.), 6.), d = length(fract(cell) - .2 - .6 * vec2(hash(id + 3.), hash(id + 8.))) / 42.;
  return night * (1. - cloud) * smoothstep(.05, .5, q.y) * (1. - smoothstep(0., 1.1 / above + .0004 + .0022 * size_, d)) * (.24 + .9 * size_)
    * (.75 + .25 * sin(time * (.5 + 1.6 * fract(seed * 91.)) + seed * 40.)) * mix(vec3(1., .88, .74), vec3(.80, .90, 1.), fract(seed * 31.));
}
/** What is above the shoreline, more or less blurred: as it is, and as the water mirrors it. */
vec3 scene(float x, float y, float lod) {
  vec3 c = airAt(x, y, max(0., lod - 1.));
  if (night > .01) c += night * (1. - min(c, 1.)) * (.22 * airAt(x, y, 4.) + .20 * airAt(x, y, 6.)); // the air glows around strong light
  if (y > .36) return c;
  vec4 v = textureLod(valley, vec2(x, 1. - ${HORIZON} * (1. - y)), lod);
  if (v.r < .004) return c;
  vec3 land = vec3(0), over = airAt(x, .42, 5.), all = airAt(.5, .45, 8.);
  if (night > .005) { // snow takes on the light above it
    vec3 snow = vec3(.020, .058, .108) * (.25 + 2.1 * v.g) + (over * 1.1 + all * 2.2) * (.06 + 1.4 * v.g * v.g);
    snow = mix(snow, vec3(.003, .010, .019) + over * .07, v.a);
    land += night * mix(snow, vec3(.018, .050, .085) + over * .42, .62 * v.b * smoothstep(.30, .0, y));
  }
  if (night < .995) { // summer, with shadows of clouds and rain in front of the distance
    float sun = smoothstep(.35, .62, swirl(vec2(x * wide * 2.1 - 2. * gusts.z, y * 5. + 3.)).g + .12 - .3 * cloud);
    vec3 green = mix(mix(vec3(.13, .26, .20), vec3(.44, .55, .24), v.g), vec3(.075, .175, .135), v.a) * (.72 + .62 * sun);
    land += (1. - night) * mix(mix(green, airAt(x, max(.03, y), 1.) * vec3(.72, .83, .94), .06 + .66 * v.b), airAt(x, .05, 4.) * vec3(.93, .97, .96), .72 * exp(-y * 45.));
  }
  land += SPARK * flash.y * (.05 + .30 * v.g) * (1. - .8 * v.a);
  return mix(c, land, v.r);
}
/** Rings of raindrops: how they tilt the water. */
float rings(vec2 at) {
  float sum = 0.;
  for (float k = 0.; k < 3.; k++) {
    vec2 p = at * (5. + 2.3 * k) + 11. * k, id = floor(p);
    float turn = time * .9 + hash(id + k), n = floor(turn), t = fract(turn);
    if (hash(id + n * 1.7 + k) > .85 * gusts.w) continue;
    float d = length(fract(p) - .5 - .24 * (vec2(hash(id + n), hash(id + n + 5.)) - .5)), e = (d - .36 * t) / .035;
    sum += e * exp(-e * e) * (1. - t) * (1. - t);
  }
  return sum;
}
/** The fjord: d from 0 at the shoreline to 1 at the bottom. */
vec3 fjord(float x, float d) {
  float v = d + .09;
  vec2 at = vec2((x - .5) * size.x / tall / v, 2.6 * log(v) - .3 / v); // everything shrinks and flattens with the distance
  float gust = gustAt(x * wide + .22 * (swirl(at * vec2(.9, 1.7)).r - .5)), rough = min(1., smoothstep(.2, 11., gusts.x * (.55 + 1.1 * gust)) + .16 * gusts.w);
  vec4 small = swirl(at * vec2(11., 24.) - vec2(6. * gusts.z, time * .6)), large = swirl(at * vec2(4., 9.) - vec2(3. * gusts.z, time * .35));
  float a = large.r - .5, b = small.r - .5, tilt = (.012 + .17 * rough) * (a + .9 * b) + .006 * sin(at.y * 6. - time * .7 + 3. * a);
  if (gusts.w > .01) tilt += .07 * rings(at) * smoothstep(.02, .2, d);
  // every call sends a ring over the water, and its light with it
  vec3 echo = vec3(0);
  for (int i = 0; i < calling; i++) {
    float age = calls[i].y, start = .20 + .25 * callers[i].a; if (age > 7.) continue;
    vec2 off = vec2((x - .5) * size.x / tall, .42) / v - vec2((calls[i].x - .5) * size.x / tall, .42) / start;
    float far = length(off), e = (far - .34 * age) / (.04 + .02 * age), f = (far - .20 * age) / (.04 + .015 * age), ring = exp(-e * e) + .5 * exp(-f * f);
    float fade = (.35 + .65 * calls[i].w) * exp(-.5 * age) * smoothstep(7., 5., age);
    echo += fade * ring * callers[i].rgb;
    tilt += .07 * fade * e * exp(-e * e);
  }
  float mirror = d * tall / above * (1. + 8. * d * tall / above) + tilt + .25 * rough * .17, spread = .007 + .075 * rough + .02 * d, lod = log2(max(1., .45 * spread * above));
  float side = x + .05 * rough * b * v;
  vec3 c = vec3(0);
  for (float k = -1.; k <= 1.; k++) c += scene(side, clamp(abs(mirror + 1.1 * k * spread), .003, .98), lod) * (k == 0. ? .40 : .30);
  if (rough < .25 && mirror > .2) c += .7 * (1. - 4. * rough) * stars(vec2(x * wide, mirror));
  float shade = .92 - .30 * d - .30 * gust * smoothstep(.5, 4., gusts.x) + .9 * rough * (a + .7 * b);
  c = c * shade + vec3(.004, .016, .030);
  c += echo * (.5 + b + .7 * a) * smoothstep(.01, .08, d) * (.10 + .9 * max(c.r, max(c.g, c.b)) + .10 * rough);
  c += airAt(x, .42, 5.) * .40 * smoothstep(.62, .95, .5 * small.g + .5 * large.g + .5 * gust) * smoothstep(.02, .25, rough); // glints on the ripples of a gust
  return c;
}
/** The meadow: the grass bows to the same gusts, and every sound lights it up in its colour. */
vec3 meadow(float x, float d) {
  float v = d + .09, across = (x - .5) * size.x / tall / v;
  vec4 soft = swirl(vec2(across * 1.3, 1.5 * log(v)));
  float gust = gustAt(x * wide + .30 * (soft.r - .5) - .25 * d), breeze = smoothstep(0., 6., gusts.x);
  float wave = swirl(vec2(across * 2. - 4. * gusts.z, 1.7 * log(v))).b;
  float bow = v * (gust * (.030 + .016 * sin(across * 9. - time * 5.)) + breeze * .016 * (wave - .3) + .003 * sin(across * 5. + time * 1.1));
  vec4 s = textureLod(valley, vec2(x - bow * tall / size.x, ${SHARE} * (1. - d + .012 * gust * v)), clamp(log2(.26 / v), 0., 2.));
  if (s.a > .5) s = textureLod(valley, vec2(x, ${SHARE} * (1. - d)), 0.); // the water doesn't bow
  // light: the sun between shadows of clouds, and below each curtain a place in its colour
  float sun = smoothstep(.34, .64, swirl(vec2(x * wide * 1.5 - 2. * gusts.z, 2.2 * d + 20.)).b + .12 - .35 * cloud);
  float from = (x + .74 * ${FAN}) / ${1 + FAN};
  vec3 pool = vec3(0);
  for (int i = 0; i < count; i++) {
    float h = texture(heights, vec2((from * ${POINTS - 1}. + .5) / ${POINTS}., (float(i) + .5) / ${SOUNDS}.)).r, off = (d - depth[i] - .10 * (soft.b - .5)) / (.10 + .13 * h);
    float ray = swirl(vec2(from * wide * 7. - time * .07, float(i) * 7. + time * .05)).g;
    vec3 hue = mix(tint[i].rgb / max(tint[i].r, max(tint[i].g, tint[i].b)), vec3(1., .9, .7), .35);
    pool += .7 * tint[i].a * hue * smoothstep(.10, .75, h) * smoothstep(.25, .75, ray) * exp(-off * off);
  }
  float stir = 0.;
  for (int i = 0; i < calling; i++) { // the light of a call lands below it and runs through the flowers
    float age = calls[i].y, start = .18 + .30 * callers[i].a; if (age > 6.) continue;
    vec2 off = vec2((x - .5) * size.x / tall, .5) / v - vec2((calls[i].x * ${1 + FAN} - .74 * ${FAN} - .5) * size.x / tall, .5) / (start + .09);
    float far = length(off), e = (far - .45 * age) / (.07 + .04 * age), fade = (.4 + .6 * calls[i].w) * smoothstep(6., 3., age), spot = exp(-far * far * 7. - .7 * max(0., age - calls[i].z)) * smoothstep(0., .25, age);
    float ring = exp(-e * e - .5 * age);
    pool += callers[i].rgb * 1.5 * fade * (spot + .8 * ring);
    stir += fade * ring;
  }
  vec3 grass = mix(vec3(.065, .145, .085), mix(vec3(.42, .55, .20), vec3(.60, .61, .28), soft.a), s.r * s.r * .9 + .1 * s.r);
  grass = mix(grass, vec3(.74, .82, .54), .62 * clamp(gust + .45 * breeze * (wave - .45) + .5 * stir, 0., 1.) * smoothstep(.3, .9, s.r)); // it shows its pale side
  grass *= .78 + .44 * soft.b;
  float k = s.b / max(s.g, .01);
  vec3 petal = k < .36 ? vec3(.98, .97, .92) : k < .48 ? vec3(1., .80, .16) : k < .60 ? vec3(.90, .24, .14) : vec3(.50, .36, .82);
  vec3 c = mix(grass, petal * (.45 + .62 * s.r), s.g);
  c *= mix(vec3(.60, .70, .80), vec3(1.16, 1.08, .92), sun);
  c = c * (1. + .8 * pool) + pool * (.04 + .12 * s.r);
  if (s.a > .01) { // the brook mirrors clouds and curtains; gusts and calls ruffle it
    float b = swirl(vec2(across * 14. - 6. * gusts.z, 34. * log(v) - time * .8)).g - .5, mirror = d * tall / above * (1. + 3.2 * d * tall / above) + b * (.03 + .12 * gust + .10 * stir);
    c = mix(c, scene(x + .006 * b, clamp(abs(mirror), .003, .98), 1.5) * (1.02 - .25 * gust) + vec3(.02, .05, .09) + (vec3(.30, .27, .20) * sun + pool) * smoothstep(.10, .42, b), s.a);
  }
  return mix(c, airAt(x, .05, 4.) * vec3(.93, .97, .96), .72 * exp(-d * 11.)) + SPARK * flash.y * .2 * s.r; // haze where it is far
}
void main() {
  float down = full - gl_FragCoord.y;
  if (down > size.y) { color = vec4(ground, 1); return; }
  above = ${HORIZON} * size.y; tall = size.y - above; wide = size.x / above;
  float x = gl_FragCoord.x / size.x, y = 1. - down / above;
  vec3 c;
  if (y > 0.) {
    c = scene(x, y, 0.);
    if (y > .03) {
      if (night > .02) c += stars(vec2(x * wide, y)) * (1. - textureLod(valley, vec2(x, 1. - ${HORIZON} * (1. - y)), 0.).r);
      if (flash.z > .004 && y < 1.) { vec4 b = texture(bolt, vec2(x, y)); c += flash.z * (vec3(1., .97, 1.) * b.r * 1.5 + SPARK * b.g) * (1. - textureLod(valley, vec2(x, 1. - ${HORIZON} * (1. - y)), 0.).r); }
    }
  } else {
    float d = -y * above / tall, frost = smoothstep(.3, .7, night);
    c = vec3(0);
    if (frost < 1.) c += (1. - frost) * meadow(x, d);
    if (frost > 0.) c += frost * fjord(x, d);
    c = mix(c, ground, smoothstep(.72, 1., d));
  }
  if (gusts.w > .01) { // rain close by, driven by the gusts
    vec2 p = vec2(x * wide + y * (.05 + .020 * min(gusts.x, 12.)), y);
    float fall = smoothstep(.90, 1., swirl(vec2(p.x * 95., p.y * 4. + time * 11.)).r) + .6 * smoothstep(.86, 1., swirl(vec2(p.x * 160., p.y * 7. + time * 13.)).g);
    c += (airAt(x, .3, 5.) * .5 + .05) * fall * .55 * smoothstep(0., .5, gusts.w);
  }
  float mist = 4. * night * (1. - night); // one season goes into the other behind mist
  if (mist > .02) c = mix(c, airAt(x, .12, 6.), mist * .8 * exp(-abs(y) * 6.) * (.7 + .6 * swirl(vec2(x * wide * 3. - 2. * gusts.z, y * 9. + time * .1)).r));
  color = vec4(c + (hash(gl_FragCoord.xy + fract(time)) - .5) / 160., 1);
}`;

PICTURES.aurora = class {
  static label = "Northern lights";
  constructor(view) {
    const { gl } = view, samplers = { heights: 4, air: 5, valley: 6 };
    Object.assign(this, { view, drift: 0, heights: new Float32Array(POINTS * SOUNDS) });
    this.air = view.program(AIR);
    this.curtains = view.program(LIGHT, { vertex: HANG, samplers });
    this.showers = view.program(SHOWER, { vertex: POUR, samplers });
    this.scenery = view.program(VALLEY);
    this.land = view.program(LAND, { samplers });
    for (const layer of view.layers) layer.hem = layer.room = layer.depth = 0;
    view.texture(4, { inner: gl.R16F, width: POINTS, tall: SOUNDS });
    this.none = gl.createVertexArray(); // the curtains need no points, only their number
    view.made.push(() => gl.deleteVertexArray(this.none));
    [this.half, this.still] = [[5, 8, gl.LINEAR_MIPMAP_NEAREST], [6, 6, gl.LINEAR_MIPMAP_LINEAR]].map(([unit, smallest, filter]) => {
      const seen = view.texture(unit, { inner: gl.RGBA8, width: 1, tall: 1 }), frame = gl.createFramebuffer();
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, smallest);
      view.made.push(() => gl.deleteFramebuffer(frame));
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, seen, 0);
      return frame;
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.swarm = new Swarm(view);
  }
  resize(W, H) {
    const { gl } = this.view;
    gl.activeTexture(gl.TEXTURE5);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB10_A2, W + 1 >> 1, H + 1 >> 1, 0, gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV, null); // 10 bits, or the dark sky would show steps
    gl.activeTexture(gl.TEXTURE6);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    this.drawn = 0;
  }
  /** The valley fills its texture. While the page scrolls and the height changes all the time, it is only squeezed. */
  build(frame) {
    const { view } = this, { gl } = view, { high } = frame;
    if (!this.drawn || (high !== this.drawn && high === this.high)) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.still);
      view.common(this.scenery, frame);
      view.fill();
      gl.activeTexture(gl.TEXTURE6);
      gl.generateMipmap(gl.TEXTURE_2D);
      this.drawn = high;
    }
    this.high = high;
  }

  draw(frame) {
    const { view, heights } = this, { gl, night } = view, { standing, calls, toward, gone, W, H, high, scale, rain, blow } = frame, count = standing.length;
    if (!view.calm.matches) this.drift += gone * (0.20 + 0.07 * Math.min(blow, 9));
    const free = Math.min(0.75, Math.max(0.4, 1 - view.title.bottom / (view.bottom * HORIZON))), deck = (this.deck = Math.min(0.66, free + 0.02)), hang = [], pour = [], look = []; // free: sky below the title
    standing.forEach((layer, n) => {
      const near = count > 1 ? n / (count - 1) : 0.45, call = layer.group === "birds" || layer.group === "animals", storm = layer.group === "storm";
      const settle = layer.presence < 0.1 ? 1 : toward(0.5), seed = (layer.index * 0.618) % 1;
      layer.hem += (0.19 + (call ? 0.16 : 0.34) * free * (1 - near) - layer.hem) * settle;
      layer.room += (free * (storm ? 1 : call ? 0.60 : 0.88) - layer.room) * settle;
      layer.depth += (0.10 + 0.55 * near - layer.depth) * settle;
      for (let p = 0; p < POINTS; p++) heights[n * POINTS + p] = layer.now[p] * layer.presence;
      hang.push(layer.hem, layer.room, seed * 6, call ? 0.45 : 1);
      pour.push(Math.max(...layer.now) * layer.presence, 0, seed * 6, 0);
      look.push((call ? 1.5 : 1) * (call ? 1 : Math.min(1, 1.25 - 0.09 * count)), layer.group === "rain" ? 1.1 * rain : 0.35 * rain, seed, call ? 1.5 : 1);
    });
    gl.activeTexture(gl.TEXTURE4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, POINTS, SOUNDS, gl.RED, gl.FLOAT, heights);
    this.build(frame);
    const whose = calls.map((call) => standing.indexOf(call.layer));

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.half);
    gl.viewport(0, 0, W + 1 >> 1, H + 1 >> 1);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, Math.max(0, Math.floor((H - high * HORIZON) / 2)), W, H); // below is only land
    view.common(this.air, frame);
    gl.uniform1f(this.air.uniforms.deck, deck);
    view.fill();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const [pass, seen, where] of [[this.showers, 1 - night, pour], [this.curtains, night, hang]]) {
      if (!count || seen < 0.005) continue;
      const { uniforms: u } = pass;
      view.common(pass, frame);
      gl.uniform1f(u.drift, this.drift);
      gl.uniform1f(u.deck, deck);
      gl.uniform2f(u.title, view.title.right * scale, view.title.bottom * scale);
      gl.uniform4fv(u["hang[0]"], where);
      gl.uniform4fv(u["look[0]"], look);
      if (whose.length) gl.uniform1fv(u["whose[0]"], whose);
      gl.bindVertexArray(this.none);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * COLUMNS, count);
    }
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.activeTexture(gl.TEXTURE5);
    gl.generateMipmap(gl.TEXTURE_2D);
    view.common(this.land, frame);
    if (count) gl.uniform1fv(this.land.uniforms["depth[0]"], standing.map((l) => l.depth));
    view.fill();
    // birds and seeds belong to the summer
    const line = view.bottom * HORIZON;
    if (night < 0.5) this.swarm.draw(frame, { sky: [(1 - deck) * line, 0.86 * line], ground: [0.86 * line, line + 0.7 * (view.bottom - line)], feather: [0.13, 0.17, 0.24] });
  }
  /** The names stand on the highest point of their curtain, by day in the middle of the falling light. */
  spot(layer) {
    const { view, deck } = this, top = view.peak(layer), at = top / (POINTS - 1), loud = layer.now[top] * layer.presence;
    if (view.target) return { x: at * view.canvas.clientWidth, y: view.bottom * HORIZON * (1 - layer.hem - sweep(at, layer.index * 0.618 % 1 * 6) - 0.85 * layer.room * loud) - 10 };
    const down = 0.55 * Math.min(1, FALL[0] + FALL[1] * loud);
    return { x: (at + (at - 0.74) * FAN * down) * view.canvas.clientWidth, y: view.bottom * HORIZON * (1 - deck * (1 - down)) };
  }
};
}
