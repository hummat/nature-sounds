// Receding land: a view from high up over ridge behind ridge. The front ridge is what is heard now, every ridge behind it is
// some seconds older, back to half a minute ago at the horizon. Low tones are on the left, high tones on the right. Steady
// sounds make the land, calls of birds and animals stand on it as peaks in their own colour. Early in the morning fog flows
// through the valleys; at night it is a sea in the moonlight, and every call is a light that is carried away with its ridge.
{
const RIDGES = 11, STEP = 3; // seconds from one ridge to the next
const FINE = 384, ASIDE = 0.4; // points of a crest, and how far it goes on beside the picture on both sides, in widths of the picture
const STEADY = 0.66, CALL = 0.56; // share of the height for land and for calls
const COLUMNS = 192; // into which the picture is cut to find out what can be seen
const GROUPS = ["storm", "wind", "rain", "water", "fire", "birds", "animals"], CALLS = 5; // from the sixth on they are calls
const KINDS = GROUPS.length;
const PATCH = 64; // points of the mist around the names, across and down
const TALL = 0.36; // height of the front ridge for the loudest sound, in heights of the picture
const LIGHTS = 128, FLIES = 8, GLOW = 256; // calls that are remembered, fireflies of each, points of their light along a ridge

/** Sun, moon, air and fog. */
const LIGHT = `${COMMON}
uniform vec2 lamps;          // heights of the sun by day and the moon by night
uniform float skyline;       // height of the horizon; heights count from 0 at the bottom to 1 at the top of the visible part
uniform sampler2D relief;    // light on spurs, fog, light on the fog, broad patches
vec2 lowSun(float wide) { return vec2(.74 * wide, mix(lamps.x, -.3, night)); }
vec2 lowMoon(float wide) { return vec2(.77 * wide, mix(-.3, lamps.y, night)); }
/** A place seen from sun or moon, in heights of the sky. */
vec2 fromLamp(vec2 p) {
  float side = size.x / size.y / shore;
  return vec2(p.x * side, (p.y - skyline) / shore) - mix(lowSun(side), lowMoon(side), night);
}
/** The air over the horizon is warm near the sun and lilac farther away; at night it is deep blue and pale below the moon. */
vec3 airAt(vec2 p) {
  vec2 off = fromLamp(vec2(p.x, max(p.y, skyline - .1)));
  float glow = exp(-length(off * vec2(1., 1.2)) * mix(1.9, 2.3, night)) * (1. - .75 * cloud);
  vec3 clear = mix(mix(vec3(.70, .71, .83), vec3(1.16, .82, .52), min(1., 1.35 * glow)), mix(vec3(.030, .105, .245), vec3(.23, .41, .56), glow), night);
  return mix(clear, mix(vec3(.55, .62, .66), vec3(.045, .085, .135), night), .8 * cloud);
}
/** Lightning in the air. */
vec3 spark(vec2 p) {
  if (flash.y < .002) return vec3(0);
  float beside = (p.x - flash.x) * size.x / size.y / shore;
  return SPARK * flash.y * (.10 + .30 * exp(-beside * beside * 2.));
}
/** Beams that fan out downwards from the sun, and at night from the moon when it shines through gaps in the clouds. */
float beams(vec2 p) {
  vec2 off = fromLamp(p);
  float lean = off.x / (max(-off.y, 0.) + .22), far = length(off);
  float fan = .62 * textureLod(relief, vec2(lean * .30 + time * .0016, .21), 0.).a + .38 * textureLod(relief, vec2(lean * .62 - time * .0025, .67), 0.).a;
  return smoothstep(.38, .80, fan) * exp(-far * 1.1) * smoothstep(.02, .45, far) * smoothstep(.10, -.12, off.y) * mix(1. - .45 * cloud, .15 + .85 * cloud, night);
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
out vec2 sways;              // how hard a gust blows here, shadow of a cloud
void main() {
  int k = min(gl_VertexID / ${2 * COLUMNS + 2}, ${RIDGES - 1}), column = gl_VertexID % ${2 * COLUMNS + 2} / 2;
  lies = lie[k]; far = away[k]; front = int(k == 0); lod = less - log2(lies.z);
  vec2 p = vec2(float(column) / ${COLUMNS}., at);
  air = airAt(p); bolts = spark(p);
  // seen from above, gusts and shadows lie across several ridges, and both run to the right with the wind
  vec2 spot = vec2((p.x - .5) * size.x / size.y * (1. + .16 * far.w), .17 * far.w);
  float gale = smoothstep(.36, .70, textureLod(relief, spot * vec2(.42, .5) - vec2(gusts.z, 0), 0.).a);
  float shade = smoothstep(.46, .66, textureLod(relief, spot * vec2(.27, .9) - vec2(.25 * gusts.z + time * .002, .4), 0.).a);
  sways = vec2(gale * min(1., .10 + .05 * gusts.x + .9 * gusts.y), shade);
  gl_Position = vec4(2. * p.x - 1., 1. - 2. * (1. - at) * size.y / full, 0, 1);
}`;

/** What the sky and the ridges share. */
const AIR = `${LIGHT}
uniform float low;           // foot of the front ridge

vec2 place() { return vec2(gl_FragCoord.x / size.x, 1. - (full - gl_FragCoord.y) / size.y); }
/** What lies before everything: the page below. */
vec3 before(vec3 c, vec2 p) {
  return mix(c, ground, smoothstep(low + .02, .0, p.y)) + (hash(gl_FragCoord.xy + fract(time)) - .5) / 160.;
}
/** Streaks of rain, which comes in showers that the wind drives along; far is how small they are, away in ridges. */
float streaks(vec2 p, float far, float away) {
  float wide = size.x / size.y, slant = .16 * (.3 + wind) * p.y;
  float fall = textureLod(grain, vec2((p.x * wide + slant) * .9, p.y * .030 + time * .030) / sqrt(far), 0.).r;
  float shower = smoothstep(.34, .66, textureLod(relief, vec2((p.x * wide + 1.5 * slant) * .45 - .5 * gusts.z, .13 * away), 0.).a);
  return rain * (.20 * night * shower + smoothstep(.80 - .30 * gusts.w, 1.1 - .12 * night, fall) * (.45 + .55 * shower));
}
/** Colour of the rain: at night it stands out pale against the fog. */
vec3 drops(vec3 air) { return air * 1.1 + .04 + night * vec3(.15, .20, .25); }
/** Light of the beams. */
vec3 shine() { return mix(vec3(.62, .40, .16), vec3(.17, .27, .34), night); }
`;

const HEAVEN = `${AIR}
void main() {
  vec2 p = place();
  float side = size.x / size.y / shore, y = max((p.y - skyline) / shore, 0.), edge = .75 / size.y / shore;
  vec2 q = vec2(p.x * side, y), sun = lowSun(side), moon = lowMoon(side);
  float s = length(q - sun), m = length(q - moon), clear = 1. - .85 * cloud;
  vec3 air = airAt(p);
  vec3 day = mix(mix(air, vec3(.63, .78, .86), smoothstep(0., .34, y)), vec3(.20, .46, .70), smoothstep(.16, .85, y));
  vec3 dark = mix(mix(air, vec3(.018, .075, .215), smoothstep(0., .34, y)), vec3(.004, .016, .075), smoothstep(.18, .80, y));
  vec3 c = mix(mix(day, vec3(.52, .63, .70), .6 * cloud), dark, night);
  c += (1. - night) * clear * (vec3(1., .74, .40) * (.34 * exp(-s * 4.5) + .5 * exp(-s * 20.)) + vec3(1., .95, .80) * (1. - smoothstep(.034, .034 + 3. * edge, s)));
  c += night * clear * vec3(.36, .50, .60) * (.20 * exp(-m * 3.) + .34 * exp(-m * 14.));
  float stars = night * smoothstep(.06, .45, y) * (1. - cloud) * smoothstep(.05, .16, m);
  if (stars > .02) { // most are faint, and they crowd in the Milky Way
    float across = dot(q - vec2(.33 * side, .48), vec2(.62, .785)), dust = textureLod(relief, q * .55, 0.).g, way = exp(-across * across * 30.) * smoothstep(.22, .70, dust);
    c += stars * way * vec3(.085, .115, .20);
    vec2 cell = q * 46., id = floor(cell); float seed = hash(id);
    if (seed > .76 - .40 * way) {
      float big = pow(fract(seed * 57.), 6.), d = length(fract(cell) - .2 - .6 * vec2(hash(id + 3.), hash(id + 8.))) / 46.;
      c += stars * mix(vec3(1., .86, .70), vec3(.78, .88, 1.), fract(seed * 23.)) * (.28 + .9 * big) * (1. - smoothstep(0., 1.1 * edge + .0004 + .0022 * big, d)) * (.74 + .26 * sin(time * (.5 + 1.4 * fract(seed * 91.)) + seed * 40.));
    }
  }
  float disc = night * (1. - smoothstep(.046, .046 + 2.5 * edge, m));
  if (disc > 0.) { // its seas are dark
    vec2 face = (q - moon) * 1.9 + .3;
    c = mix(c, vec3(1.04, .95, .76) * (.52 + .80 * textureLod(relief, face, 0.).g - 60. * m * m), disc * clear);
  }
  // long clouds, lit from below by the sun, and dark ones that fill the sky when it rains
  vec2 drift = vec2(.0625 * gusts.z + time * .0012, 0), at = vec2(q.x * .36 + y * .22, y * .95 - q.x * .09);
  vec4 puff = textureLod(relief, at - drift, 0.), wisp = textureLod(relief, mat2(2.0, -.5, .8, 2.3) * at - 2. * drift + .37, 0.), fray = textureLod(relief, mat2(4.1, 1.6, -1.2, 4.9) * at - 4. * drift, 0.);
  float thick = .54 * puff.g + .30 * wisp.g + .16 * fray.g, veil = smoothstep(.50 - .32 * cloud, .76 - .20 * cloud, thick) * smoothstep(.02, .22, y), lit = .40 * puff.b + .35 * wisp.b + .25 * fray.b;
  vec3 pale = mix(mix(vec3(.96, .90, .90), vec3(1.18, .78, .58), exp(-s * 1.7)), vec3(.055, .13, .24) + vec3(.34, .46, .50) * exp(-m * 4.), night);
  vec3 heavy = mix(mix(vec3(.16, .22, .29), vec3(.66, .68, .67) + vec3(.28, .20, .08) * exp(-s * 2.4), lit), mix(vec3(.010, .022, .045), vec3(.07, .12, .17) + .30 * exp(-m * 3.5), lit), night);
  c = mix(c, mix(pale * (.72 + .5 * lit), heavy, smoothstep(.15, .7, cloud)), veil * (.62 + .36 * cloud));
  c = mix(c, air, exp(-9. * y) * (.5 + .5 * cloud)); // haze over the horizon
  c += spark(p) * (.6 + 1.9 * thick);
  if (flash.z > .004 && y < 1.) { vec4 b = texture(bolt, vec2(p.x, y)); c += flash.z * (vec3(1., .97, 1.) * b.r * 1.5 + SPARK * b.g); }
  c += .7 * shine() * beams(p);
  if (rain > .02) c = mix(c, drops(air) + spark(p), mix(.30, .50, night) * streaks(p, .4, 9.));
  color = vec4(before(c, p), 1);
}`;

const LAND = `${AIR}
flat in vec4 lies; // foot, size, width, shift to the right
flat in vec4 far;  // row in the textures, haze (0 to 1), mean height of the land, age in ridges
flat in int front; // 1 for the front ridge
flat in float lod;
in vec3 air, bolts;
in vec2 sways;
uniform int hills;           // steady sounds
uniform vec4 stain[${SOUNDS}]; // their colour and presence
uniform float force[${SOUNDS}]; // how brightly each shines at night
uniform sampler2D crests;    // one row per ridge: height of the land, height of the calls on it, how dense the trees are, slope to the right
uniform sampler2D paint;     // two rows per ridge: colour of the land and how brightly it shines at night, colour of the calls
uniform sampler2D twigs;     // the top of a row of conifers
uniform sampler2D fields;    // height of every steady sound alone in the front ridge, four in a row
uniform sampler2D wood;      // light on a wood seen from above
uniform sampler2D breath;    // around the names: mist by day, shade at night
uniform sampler2D lanterns;  // one row per ridge: light of single calls, and how much they push the fog away

vec4 along(sampler2D rows, float u, float row, float all) { return textureLod(rows, vec2((u + ${ASIDE}) / ${1 + 2 * ASIDE}, (row + .5) / all), 0.); }
vec4 hueAt(float u, float row) { return textureLod(paint, vec2((clamp(u, 0., 1.) * ${POINTS - 1}. + .5) / ${POINTS}., (row + .5) / ${2 * RIDGES}.), 0.); }

void main() {
  vec2 p = place();
  float wide = size.x / size.y, edge = .75 / size.y, foot = lies.x, tall = lies.y, row = far.x, tree = tall * ${TREE / TALL};
  float u = (p.x - lies.w) / lies.z, x = u * wide;
  vec4 h = along(crests, u, row, ${RIDGES}.);
  float land = foot + tall * h.r, deep = land + tall * h.g - p.y; // below the crest
  // a gust bends the tops of the trees, one after the other
  float bend = (.10 * wind + .55 * sways.x) * (.6 + .4 * sin(time * 2.1 - x * 34. + far.w * 2.)), up = clamp(-deep / tree, 0., 1.);
  float tip = x - bend * ${TREE} * up * up;
  float inside = deep > edge ? 1. : smoothstep(-edge, edge, deep + tree * h.b * textureLod(twigs, vec2(tip, .5), lod).r);
  if (inside <= 0.) { color = vec4(0); return; }

  float s = max(deep, 0.) / tall, call = smoothstep(.02, .14, h.g) * smoothstep(-.10 - .30 * h.g, .45 * h.g, (p.y - land) / tall);
  vec4 steady = hueAt(u, 2. * row);
  vec3 hue = steady.rgb; float power = steady.a;
  if (call > 0.) hue = mix(hue, hueAt(u, 2. * row + 1.).rgb, call);
  // quiet sounds are lower hills before the front ridge; each place has the colour of the hills right above it
  float below = deep;
  if (front == 1) {
    float weight = exp(-90. * max(deep, 0.)), crown = deep > 0. ? tree * h.b * textureLod(twigs, vec2(x + .377, .5), lod).r : 0.;
    vec3 mixed = hue * weight; power *= weight;
    for (int i = 0; i < hills; i += 4) {
      vec4 own = along(fields, u, float(i / 4), ${SOUNDS / 4}.), under = foot + tall * own - p.y, seen = smoothstep(0., 2. * edge, under + crown);
      vec4 share = seen * exp(-90. * max(under, 0.));
      for (int j = 0; j < 4 && i + j < hills; j++) {
        vec4 one = stain[i + j];
        mixed += share[j] * one.a * one.rgb; weight += share[j] * one.a; power += share[j] * one.a * force[i + j];
        below = mix(below, min(below, under[j] + crown), seen[j]);
      }
    }
    hue = mixed / weight; power /= weight;
  }
  // at night loud sounds shine, and light their slopes and the fog; less so while nothing plays
  vec3 blaze = night * (.35 + .65 * alive) * power * (1. - .6 * call) * hue * (.30 + .80 * hue);

  // light comes from the right: that flank of a peak is lit, and so are the spurs that run down from the crest
  vec4 rock = textureLod(relief, vec2(x * .875, s * .275 + far.w * .06), 0.);
  float lean = h.a * tall / wide, lit = clamp(.42 + .7 * lean / (1. + abs(lean)) * exp(-3. * s) + 1.5 * (rock.r - .5), 0., 1.);
  float fine = smoothstep(.35, .8, tree / ${TREE}), crowns = .38; // trees are seen one by one only in front
  if (fine > 0.) crowns = mix(.38, textureLod(wood, vec2(x - .5 * bend * ${TREE}, deep / tree / ${DEPTH}.), lod - ${Math.log2(TWIGS / WOOD)}.).r, fine);
  float leaves = (.50 + 1.3 * crowns) * (1. + .65 * sways.x * (1. - .5 * cloud)), shade = .62 * sways.y * (1. - cloud), wet = .35 * rain;
  vec3 flash_ = SPARK * flash.y * (1. - far.y);
  // by day sunlit woods with blue shadows, at night hardly more than an outline
  vec3 day = mix(hue * vec3(.34, .48, .62), hue * vec3(1.20, 1.00, .66) + vec3(.085, .045, .0), lit * (1. - shade) * (1. - .5 * cloud)) * leaves * (1. - wet) * (1. - .3 * shade);
  vec3 dark = (hue * vec3(.020, .030, .045) + mix(vec3(.002, .007, .018), vec3(.030, .060, .105) * (1. - .6 * cloud), lit * lit)) * leaves;
  vec3 body = mix(day, dark, night) + flash_ * (.06 + .8 * lit * crowns);
  // the crest: by day light from behind, at night the glow of the steady sounds, the louder the brighter
  float crest = max(below, 0.), loud = clamp(2.6 * h.r - .35, .12, 1.1) * exp(min(below, 0.) / (.3 * tree)); // the tips stay dark
  body += mix(mix(hue, air, .6) * (.45 - .3 * shade) * exp(-crest / (.004 + .008 * tall)) * (.3 + .7 * lit),
    hue * mix(vec3(.55, .62, .78), hue, .35) * loud * (.44 * exp(-crest / (.005 + .010 * tall)) + (.28 + .14 * cloud) * exp(-crest / (.07 * tall))) * (1. - .6 * call), night);
  body += blaze * (.70 * exp(-crest / (.006 + .012 * tall)) * exp(min(below, 0.) / (.5 * tree)) + (.16 + 1.5 * crowns) * (.35 + .9 * lit) * .62 * exp(-crest / (.24 * tall)));

  // light of single calls: on the trees around it at night, and a little by day, when it makes their colour glow
  vec4 lamp = along(lanterns, u, row, ${RIDGES}.);
  float pool = exp(-max(deep, 0.) / (.16 * tall));
  body += lamp.rgb * pool * mix(.16, .16 + 1.1 * crowns * crowns, night);

  // fog fills the valleys up to some height, flows through them with the wind, and a gust tears it up
  float mild = smoothstep(0., 1.2, far.w), rise = (p.y - foot) / tall, grow = 1. + .04 * far.w;
  vec2 flow = vec2((x - .5 * wide) * .52 * grow - .125 * gusts.z - time * .003, rise * .62 - far.w * .09); // it hardly moves against its ridge, apart from the wind
  vec4 bank = textureLod(relief, flow, 0.), wisp = textureLod(relief, flow * vec2(2., 2.6) - vec2(.125 * gusts.z + time * .003, .3), 0.);
  float puff = mix(bank.g, wisp.g, .34 + .25 * sways.x), level = mix(far.z, h.r, .6) + mix(-.36, mix(-.07, .03, night), mild) + .04 * cloud;
  float over = level - rise + (.62 + .25 * sways.x) * (puff - .5) - .22 * lamp.a - .10 * sways.x;
  float fog = smoothstep(-.10, .17, over) * .96;
  fog = max(fog, (1. - exp(-s * mix(1.3, .8, night) * (.5 + puff + rain))) * .75) * (1. - .45 * call * (1. - fog));
  float glow = .55 * bank.b + .45 * wisp.b, top = smoothstep(.55, .0, over);
  vec3 mist = mix(mix(vec3(.50, .59, .74), air * 1.04 + .07, clamp(.15 + .95 * glow + .25 * top, 0., 1.)) * (1. - .30 * shade) * (1. - .22 * cloud),
    mix(air * .7, air * 1.9 + vec3(.11, .165, .19) * (1. - .6 * cloud), clamp(1.6 * glow - .22 + .35 * top, 0., 1.)), night);
  mist *= 1. + .8 * night * sways.x * sways.x; // where a gust stirs it, it catches more moonlight
  mist += (lamp.rgb * exp(-max(deep, 0.) / (.30 * tall)) * night + .70 * blaze * exp(-crest / (.34 * tall))) * (.25 + .9 * glow) + bolts * (.4 + 1.6 * glow);
  // ridges at the back turn blue and fade into the air over the horizon
  body = mix(body, mix(mix(vec3(.36, .50, .72), vec3(.018, .060, .135), night), air, far.y * far.y), far.y);
  mist = mix(mist, air + bolts, far.y * far.y);
  float near = textureLod(breath, p, 0.).r;
  fog = 1. - (1. - fog) * (1. - (1. - night) * min(1., near * (.68 + .5 * puff)));
  mist += .10 * near * (1. - night);
  vec3 c = mix(body, mist, fog) * (1. - (.66 - .22 * power) * night * near);
  c += shine() * beams(p) * (.22 + .9 * fog) * (1. - .5 * shade) * (1. - .5 * near);
  if (rain > .02) c = mix(c, drops(air) + bolts + .5 * blaze, mix(.55, .80, night) * streaks(p, tall / ${TALL}, far.w) * (1. - .6 * far.y) * (1. - near));
  color = vec4(before(c, p), inside);
}`;

/** The calls at night: each is a lantern with fireflies around it, in the wood of its ridge. */
const LANTERNS = [`#version 300 es
layout(location = 0) in vec4 at;    // place from 0 to 1 from the lower left, size in device pixels, size of its core in them
layout(location = 1) in vec3 light;
flat out vec3 hue;
flat out float core;
void main() {
  hue = light; core = at.z / at.w;
  gl_PointSize = at.z;
  gl_Position = vec4(2. * at.xy - 1., 0, 1);
}`, `#version 300 es
precision highp float;
flat in vec3 hue;
flat in float core;
out vec4 color;
void main() {
  float d = length(2. * gl_PointCoord - 1.), heart = exp(-d * d * core * core);
  if (d > 1.) discard;
  color = vec4(mix(hue, vec3(1., .95, .80) * max(hue.r, max(hue.g, hue.b)), .45 * heart) * 1.6 * heart + hue * .6 * exp(-d * 4.) * (1. - d), 1);
}`];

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
/** How brightly a crest of this height shines at night: hardly in a quiet mix, where only few pitches are loud, and the more the louder all of it is. */
const shining = (high, mean) => { const t = Math.min(1, Math.max(0, (0.7 * mean + 0.3 * high - 0.47) / 0.20)); return t * t * (3 - 2 * t); };
/** Powers add up, heights don't. */
const power = (h) => 10 ** (4.6 * h) - 1, back = (sum) => Math.log10(sum + 1) / 4.6;

PICTURES.land = class {
  static label = "Receding land";
  constructor(view) {
    const { gl } = view;
    Object.assign(this, { view, march: 0, age: 0, turn: 0, crest: new Float32Array(4 * FINE), colors: new Uint8Array(4 * POINTS * 2), fields: new Float32Array(FINE * SOUNDS), lights: [], pools: new Float32Array(4 * GLOW * RIDGES), sparks: new Float32Array(7 * LIGHTS * (FLIES + 1)) });
    this.passes = [HEAVEN, LAND].map((fragment) => view.program(fragment, { vertex: STRIPS, samplers: { crests: 4, paint: 5, twigs: 6, fields: 7, wood: 8, relief: 9, breath: 10, lanterns: 11 } }));
    this.lamps = view.program(LANTERNS[1], { vertex: LANTERNS[0] });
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
    const points = (this.points = gl.createVertexArray()), flies = (this.flies = gl.createBuffer());
    gl.bindVertexArray(points);
    gl.bindBuffer(gl.ARRAY_BUFFER, flies);
    gl.bufferData(gl.ARRAY_BUFFER, this.sparks.byteLength, gl.DYNAMIC_DRAW);
    for (const n of [0, 1]) { gl.enableVertexAttribArray(n); gl.vertexAttribPointer(n, 4 - n, gl.FLOAT, false, 28, 16 * n); }
    view.made.push(() => { for (const one of [shape, points]) gl.deleteVertexArray(one); for (const buffer of [...buffers.map(([, buffer]) => buffer), flies]) gl.deleteBuffer(buffer); });
    const twigs = conifers(), smaller = () => { gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.generateMipmap(gl.TEXTURE_2D); };
    view.texture(4, { inner: gl.RGBA16F, width: FINE, tall: RIDGES, data: new Float32Array(4 * FINE * RIDGES) });
    view.texture(5, { inner: gl.RGBA8, width: POINTS, tall: 2 * RIDGES, data: new Uint8Array(8 * POINTS * RIDGES) });
    view.texture(6, { inner: gl.R8, width: TWIGS, tall: 1, across: gl.REPEAT, data: Uint8Array.from(twigs.high, (v) => 255 * v) });
    smaller();
    view.texture(7, { inner: gl.RGBA16F, width: FINE, tall: SOUNDS / 4 });
    view.texture(8, { inner: gl.R8, width: WOOD, tall: WOOD / 2, across: gl.REPEAT, up: gl.REPEAT, data: woods(twigs) });
    smaller();
    view.texture(9, { inner: gl.RGBA8, width: GRAIN, tall: GRAIN, across: gl.REPEAT, up: gl.REPEAT, data: this.relief() });
    view.texture(10, { inner: gl.R8, width: PATCH, tall: PATCH });
    this.breath = new Uint8Array(PATCH * PATCH);
    view.texture(11, { inner: gl.RGBA16F, width: GLOW, tall: RIDGES });
    // front to back; `heights`: 48 for each group of sounds
    this.ridges = Array.from({ length: RIDGES }, (_, row) => ({ row, mean: 0.3, loud: 0, heights: new Float32Array(POINTS * KINDS), ground: new Float32Array(2 * FINE), line: new Float32Array(FINE) }));
    this.swarm = new Swarm(view);
  }
  /** Smooth random patterns that repeat: light from the right on spurs, fog, how the light from the upper right falls on it, broad patches. */
  relief() {
    const [bend, broad, small, big, mid, tiny, curl, patch, patches] = [[5], [8], [21, 16], [4, 6], [9, 13], [20, 29], [6], [4], [9]].map((cells) => pattern(...cells)), dots = new Uint8Array(4 * GRAIN * GRAIN), fog = new Float32Array(GRAIN * GRAIN);
    for (let n = 0; n < fog.length; n++) {
      const x = (n % GRAIN) / GRAIN, y = Math.floor(n / GRAIN) / GRAIN, u = x + 0.13 * curl(x, y), v = y + 0.09 * curl(y, x);
      fog[n] = 0.52 * big(u, v) + 0.30 * mid(u, v) + 0.18 * tiny(u, v);
    }
    for (let n = 0; n < fog.length; n++) {
      const x = (n % GRAIN) / GRAIN, y = Math.floor(n / GRAIN) / GRAIN, w = x + 0.16 * bend(x, y);
      const slope = broad(w, y) - broad(w + 0.044, y) + 0.5 * (small(w, y) - small(w + 0.016, y));
      const shade = fog[n] - fog[((Math.floor(n / GRAIN) + 6) % GRAIN) * GRAIN + ((n + 5) % GRAIN)];
      dots.set([0.5 + 0.5 * slope, 1.6 * fog[n] - 0.3, 0.5 + 2.2 * shade, 0.65 * patch(x, y) + 0.35 * patches(x, y)].map((v) => 255 * Math.min(1, Math.max(0, v))), 4 * n);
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
  /** Bring a ridge to the textures. Its light outlasts short lulls: `loud` rises at once and sinks slowly. */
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
    ridge.loud = Math.max(land.reduce((sum, h) => sum + h) / POINTS, ridge.loud - this.sink);
    for (let p = 0; p < POINTS; p++) colors[4 * p + 3] = 255 * shining(land[p], ridge.loud);
    for (let i = 0; i < FINE; i++) {
      const { pitch, fade } = PLACES[i], n = 4 * i;
      crest[n] = STEADY * fade * Math.max(0, course(land, pitch)) + ground[2 * i];
      crest[n + 1] = CALL * slim * fade * Math.max(0, course(calls, pitch));
      crest[n + 2] = ground[2 * i + 1];
      ridge.line[i] = crest[n] + crest[n + 1];
    }
    const inner = PLACES.reduce((sum, { fade }, i) => (fade === 1 ? [sum[0] + crest[4 * i], sum[1] + 1] : sum), [0, 0]);
    ridge.mean = inner[0] / inner[1];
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
  cut(lie, edge) {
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
        strips[start + 2 * j] = Math.max(low, k < RIDGES ? Math.max(crest[a], crest[j], crest[b]) + (lie[4 * k + 1] * TREE) / TALL + 2 * edge : 1);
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
      ridge.loud = front.loud;
      ridges.splice(1, 0, ridge);
      this.lights = this.lights.filter((light) => light.ridge !== ridge);
      for (const light of this.lights) if (light.ridge === front && light.stays) light.ridge = ridge;
    }
    this.kindle(frame, late);
    if (!still || late) this.terrain(front, wide);
    if (!playing) ridges.forEach((ridge, k) => k && this.follow(ridge, front.heights, toward(0.4 + 0.12 * k), this.chance(ridge)));
    else if (still) for (let k = RIDGES - 1; k > 0; k--) this.follow(ridges[k], ridges[k - 1].heights, toward(STEP));
    else { // the ridge that left last still collects the calls
      const { heights } = ridges[1], land = toward(1.5);
      for (let n = 0; n < heights.length; n++) heights[n] = n < POINTS * CALLS ? heights[n] + (front.heights[n] - heights[n]) * land : Math.max(heights[n], front.heights[n]);
    }
    this.sink = 0.025 * gone;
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
    const skyline = 0.61, foot = (this.foot = 0.07 + 0.11 * open), lie = [], away = [];
    ridges.forEach((ridge, k) => {
      const a = k ? k - 1 + (still ? 1 : this.march) : 0, z = 1 + 0.28 * a + 0.03 * a * a, slim = z ** -0.2;
      // they wind their way towards the light
      const shift = 0.72 * (1 - slim) + 0.072 * Math.sin(0.75 * a) * (1 - 1 / z), low = skyline - (skyline - foot) / z;
      const haze = 1 - Math.exp(-0.34 * (z - 1)) * Math.min(1, RIDGES - 1 - a);
      lie.push(low, TALL / z, slim, shift);
      away.push(ridge.row, haze, ridge.mean, a);
    });
    this.breathe(standing, width, toward(0.4));
    this.cut(lie, 1 / frame.high);
    const lit = this.shine(frame, lie, away);
    gl.bindVertexArray(this.shape);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.heights);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.strips);
    gl.clearColor(...view.ground, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    // on a phone, sun and moon stay below the title
    const free = view.title.right > 0.7 * width ? (1 - (view.title.bottom + 24) / view.bottom - skyline + 0.05) / view.shore : 1;
    const lamps = [Math.min(0.19, free), Math.min(width / view.bottom / view.shore < 1.2 ? 0.2 : 0.34, free)];
    this.passes.forEach((pass, n) => {
      const { uniforms: u } = pass;
      view.common(pass, frame);
      gl.uniform1f(u.skyline, skyline - 0.05); // where the last ridge dissolves
      gl.uniform2f(u.lamps, ...lamps);
      gl.uniform1f(u.low, foot);
      if (n) {
        gl.uniform4fv(u["lie[0]"], lie);
        gl.uniform4fv(u["away[0]"], away);
        gl.uniform1f(u.less, Math.log2(TWIGS / frame.high));
        gl.uniform1i(u.hills, steady.length);
        if (steady.length) {
          gl.uniform4fv(u["stain[0]"], steady.flatMap((l) => [...l.color.map((c) => c * l.shade), l.presence]));
          gl.uniform1fv(u["force[0]"], steady.map((l) => shining(Math.max(...l.now), front.loud)));
        }
      } else gl.drawElements(gl.TRIANGLES, 6 * COLUMNS, gl.UNSIGNED_SHORT, 0);
    });
    // from back to front, so that the lights and the flock are hidden by what is nearer
    gl.enable(gl.BLEND);
    for (let k = RIDGES - 1; k >= 0; k--) {
      if (k === 0 && view.night < 0.99) {
        const unseen = 2 * frame.tall; // the seeds in the sun would be fireflies at night, but here the calls are
        this.swarm.draw(frame, { sky: [0.16 * view.bottom, 0.74 * view.bottom], ground: view.night > 0.5 ? [unseen, unseen + 99] : [0.42 * view.bottom, 0.86 * view.bottom], feather: [0.09, 0.13, 0.19], size: 10 });
        gl.enable(gl.BLEND);
      }
      gl.useProgram(this.passes[1].program);
      gl.bindVertexArray(this.shape);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawElements(gl.TRIANGLES, 6 * COLUMNS, gl.UNSIGNED_SHORT, (RIDGES - k) * 12 * COLUMNS);
      const [start, many] = lit[k];
      if (!many) continue;
      gl.useProgram(this.lamps.program);
      gl.bindVertexArray(this.points);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.drawArrays(gl.POINTS, start, many);
    }
    gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ZERO);
  }
  /**
   * Light up what is called. Like its peak, the light of a call sinks on the front ridge when it is over and stays on the
   * ridge that left last, which carries it to the horizon. A peak that no single call was reported for gets a light too. In
   * reduced motion, in silence and before the picture began, peaks are all there is.
   */
  kindle({ calls, gone, toward }, late) {
    const { view, ridges, lights } = this, [front, last] = ridges, known = view.playing && !view.calm.matches;
    const add = (light) => { if (lights.length === LIGHTS) lights.shift(); lights.push({ lit: 0, heard: 0, age: 0, seed: Math.random(), ...light }); };
    if (late) { lights.length = 0; this.until = view.before; }
    if (known) for (const { layer, at, start, seconds, loud } of calls) {
      if (start <= this.until) continue;
      this.until = start;
      for (const ridge of [front, last]) {
        const same = lights.find((l) => l.ridge === ridge && l.group === layer.group && Math.abs(l.at - at) < 0.02); // it calls again
        if (same) Object.assign(same, { age: 0, seconds, loud: Math.max(loud, same.loud) }); else add({ ridge, group: layer.group, color: layer.color, at, seconds, loud });
      }
    }
    for (const light of lights) light.stays = known && (light.ridge !== front || light.age < light.seconds);
    for (const ridge of known && !late ? [front, last] : ridges) {
      for (let g = CALLS; g < KINDS; g++) for (let p = 2, row = ridge.heights.subarray(g * POINTS, (g + 1) * POINTS); p < POINTS - 2; p++) {
        if (row[p] < 0.25 || row[p] < row[p - 1] || row[p] <= row[p + 1]) continue;
        const at = p / (POINTS - 1), old = lights.find((l) => l.ridge === ridge && l.group === GROUPS[g] && Math.abs(l.at - at) < 0.06);
        if (old) old.stays = true; else add({ ridge, group: GROUPS[g], color: this.hues[g], at, seconds: 0.3, loud: Math.min(1, 1.2 * row[p]), stays: true });
      }
    }
    for (const light of lights) {
      light.age += gone;
      light.heard += light.age < light.seconds ? (1 - light.heard) * toward(0.15) : -light.heard * toward(1.3);
      light.lit += ((light.stays ? 1 : 0) - light.lit) * (late ? 1 : toward(0.16));
    }
    this.lights = lights.filter((light) => light.stays || light.lit > 0.01);
  }
  /** Bring the lights to the graphics card: the glow along every ridge, and points, of which it returns first and number for each ridge. */
  shine({ high, H, W, width }, lie, away) {
    const { view, ridges, lights, pools, sparks } = this, { gl, night, time } = view, unit = Math.min(high, 0.7 * W) * Math.min(1, 0.6 + width / 2600), groups = [];
    let n = 0;
    pools.fill(0);
    ridges.forEach((ridge, k) => {
      const [foot, tall, slim, shift] = lie.slice(4 * k, 4 * k + 4), haze = away[4 * k + 1], near = tall / TALL, first = n;
      const crowd = 1 / Math.sqrt(1 + lights.reduce((sum, light) => sum + (light.ridge === ridge && light.lit), 0) / 5); // many together don't dazzle
      for (const { ridge: own, at, loud, color, lit, heard, age, seed } of lights) {
        if (own !== ridge) continue;
        const strong = lit * (0.35 + 0.65 * loud) * (0.55 + 0.45 * heard), top = Math.max(...color);
        const ring = 0.03 + 0.07 * Math.min(age, 4), push = heard * strong, reach = 0.035 + 0.03 * loud;
        for (let i = Math.max(0, Math.floor(((at - 0.2 + ASIDE) / (1 + 2 * ASIDE)) * GLOW)), end = ((at + 0.2 + ASIDE) / (1 + 2 * ASIDE)) * GLOW; i < end; i++) {
          const off = Math.abs(((i + 0.5) / GLOW) * (1 + 2 * ASIDE) - ASIDE - at), glow = strong * Math.exp(-((off / reach) ** 2)), to = 4 * (ridge.row * GLOW + i);
          for (let c = 0; c < 3; c++) pools[to + c] += crowd * glow * color[c];
          pools[to + 3] += push * (Math.exp(-((off / 0.04) ** 2)) + Math.exp(-(((off - ring) / 0.025) ** 2)));
        }
        if (night < 0.02) continue;
        const bright = (1.15 * crowd * strong * night * (1 - 0.35 * haze ** 2)) / top;
        for (let f = 0; f <= Math.round((0.35 + 0.65 * loud) * FLIES); f++) { // the first is the lantern itself
          const dice = (m) => { const v = Math.sin((seed * 91 + f) * 12.9898 + m * 78.233) * 43758.5453; return v - Math.floor(v); };
          const u = at + (f ? 0.055 * (dice(1) - 0.5) + 0.003 * Math.sin(time * 0.5 + 9 * dice(3)) : 0), i = Math.round(((u + ASIDE) / (1 + 2 * ASIDE)) * (FINE - 1));
          const y = foot + tall * (ridge.line[Math.min(FINE - 1, Math.max(0, i))] + (f ? 0.10 - 0.30 * dice(2) + 0.008 * Math.sin(time * 0.7 + 9 * dice(4)) : 0.02));
          const pulse = f ? 0.15 + 0.6 * (0.5 + 0.5 * Math.sin(time * (0.7 + dice(5)) + 9 * dice(6))) ** 2 + 0.35 * heard : 1, light = bright * pulse;
          const size = unit * near ** 0.6 * (f ? 0.026 : 0.22 + 0.14 * loud), core = Math.max(f ? 1.2 : 2, unit * near ** 0.6 * (f ? 0.0019 : 0.0052 + 0.0025 * loud));
          sparks.set([shift + slim * u, 1 - ((1 - y) * high) / H, Math.max(6, size), 2 * core, light * color[0], light * color[1], light * color[2]], 7 * n++);
        }
      }
      groups.push([first, n - first]);
    });
    gl.activeTexture(gl.TEXTURE11);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GLOW, RIDGES, gl.RGBA, gl.FLOAT, pools);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.flies);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, sparks, 0, 7 * n);
    return groups;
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
    return { x: at * view.canvas.clientWidth, y: Math.min(view.bottom - 15 - 100 * this.open, view.bottom * (1 - this.foot - TALL * (high + ground) - TREE) - 10) };
  }
};
}
