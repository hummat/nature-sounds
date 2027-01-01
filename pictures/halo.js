// Halo: a ring of light for every sound around a low sun or moon, and the sea below it. By day ice crystals in drifting veils make
// the rings, at night thin clouds before the moon do, and plankton glows where the sea is stirred. Along a ring pitch runs
// clockwise, low tones on the left and high ones on the right, at the same angle on every ring. The louder a pitch, the farther its
// light reaches outwards. The farthest sounds have the widest rings. What was heard rolls in with the waves, low tones on the left.
{
const FINE = 256;
const PACE = 0.17, FARTHEST = 5.6; // waves that arrive per second; how many waves away from the viewer the sound of now enters the sea

// all lengths are in device pixels, heights count from the horizon
const HALO = `
uniform float css, horizon, sailed, storm; // one CSS pixel, height of the sky, how far the clouds have sailed, 1 in a thunderstorm
uniform vec3 lamp;           // sun or moon: place, radius
uniform vec3 spots[${CALLS}]; // where a call is on its ring, 1 for a wave that breaks

/** Four smooth random patterns at once; they repeat after ${GRAIN} steps, so they can drift for hours without a jump. */
vec4 swirl(vec2 p) { vec2 i = floor(p), f = fract(p); return texture(grain, (i + .5 + f * f * (3. - 2. * f)) / ${GRAIN}.); }
`;
const SKIES = `${COMMON}${HALO}
uniform float room;          // most that the light of an ordinary ring can reach
uniform vec3 fan;            // middle of the rings, angle from the top to the last pitch
uniform float ring[${SOUNDS}]; // radius of the inner edge
uniform vec3 own[${SOUNDS}]; // what sets a ring apart: how far its light can reach, how soft its inner edge is, how bright it is
uniform vec2 reach;          // radius of the smallest ring and of all rings together
uniform vec3 arcs[${CALLS}]; // of every call: angle on its ring, radius, width of the arc
uniform vec2 title;          // right and lower edge of the title, in heights of the sky
uniform sampler2D shape;     // for every ring along its angle: height, how much louder than usual, height smoothed

/** Thin high cloud: long fibres of ice by day, rows of small puffs at night. Gusts tear it; p in heights of the sky. */
float veils(vec2 p) {
  p = vec2(p.x + .5 * p.y, p.y - .22 * p.x);
  float blown = sailed;
  vec4 broad = swirl(p * vec2(1.3, 2.3) + vec2(-blown, 3.));
  vec4 fine = swirl(mix(p * vec2(2.6, 11.), vec2(4.5 * p.x - 5.5 * p.y, 5. * p.x + 7. * p.y), night) + vec2(1.5 * broad.g - 2. * blown, 2.5 * broad.b - 2. * night * blown)); // askew at night, or the grid of the noise shows
  float hair = swirl(p * mix(vec2(6., 39.), vec2(13., 24.), night) + vec2(2. * fine.g - 4. * blown, 4. * broad.b)).r;
  float ice = mix(.54, .46, night) * broad.r + .28 * fine.r + mix(.18, .26, night) * hair;
  return ice - (.10 + .34 * gusts.y) * smoothstep(.42, .75, fine.a * .6 + broad.a * .4);
}

/** Towering clouds, with smaller and smaller puffs. */
float tower(vec2 p) {
  p += .07 * swirl(p * 2.3 + 40.).ba;
  return .52 * swirl(p * vec2(1.7, 2.4) - vec2(sailed, 0)).r + .29 * swirl(vec2(3.6 * p.x - 2.1 * p.y - 2. * sailed, 1.9 * p.x + 4.2 * p.y)).g + .13 * swirl(vec2(8.1 * p.x + 3.7 * p.y - 5. * sailed, 9. * p.y - 3. * p.x)).b + .06 * swirl(vec2(21. * p.x - 8. * p.y - 12. * sailed, 20. * p.y + 7. * p.x)).a;
}

/** The light of all rings at q, seen from their middle, and its strength. flare: how much a call lights them up. */
vec4 rings(vec2 q, float ice, float flare) {
  float far = length(q);
  if (far > reach.y + 1.5 * room || far < reach.x - 1.5 * room) return vec4(0);
  float angle = atan(q.x, q.y), beyond = max(0., abs(angle) - fan.z) * far / room, ends = exp(-.35 * beyond * beyond);
  // crystals stand in fine rays, which makes the light fibrous
  float rays = swirl(vec2(angle * 46. + 3. * ice, far / horizon * 5. - time * .05)).g * .6 + swirl(vec2(angle * 120., far / horizon * 7. + time * .07)).b * .4;
  float u = .5 + .5 * angle / fan.z + .010 * (rays - .5), grain_ = mix(.50 + 1. * rays, .88 + .24 * rays, night);
  vec4 sum = vec4(0);
  for (int i = 0; i < count; i++) {
    float room = own[i].x, soft_ = own[i].y, d = far - ring[i] + room * .07 * (ice - .5);
    if (d < -room || d > 1.5 * room) continue;
    vec4 s = texture(shape, vec2(u, (float(i) + .5) / ${SOUNDS}.)) * ends;
    if (s.b < .01 && abs(d) > .25 * room) continue; // silent at this pitch
    float h = s.r, t = d / (room * (.14 + 1.15 * h)), there = smoothstep(0., .28, h);
    // by day dense at the inner edge, at night a soft band
    float lit = smoothstep(-soft_ * room, .7 * soft_ * room, d) * exp(-1.7 * max(0., t) * max(.35, t)), soft = exp(-2.2 * (t - .45) * (t - .45)) * smoothstep(-2.8 * soft_ * room, 2.8 * soft_ * room, d);
    float body = mix(lit, soft, night) * there * (.45 + .75 * h);
    float veil = exp(-d * d / (room * room * .012)) * .10; // where a sound is silent, its ring is only just there
    float around = max(0., 1. - abs(d / room - .35 * h)), glow = s.b * around * around * (.10 + .35 * s.g);
    // red inside and blue outside, as ice bends the light, and a play of colours where the cloud is thin
    vec3 hue = tint[i].rgb, play = .5 + .5 * cos(6.28 * (1.1 * t + 1.6 * ice + vec3(0., .33, .67)));
    hue = mix(hue, hue * (.60 + .8 * play), .24);
    hue = mix(hue, vec3(1., .56, .30), .50 * smoothstep(.16, -.10, t) * there);
    hue = mix(hue, vec3(.55, .70, 1.), .30 * smoothstep(.45, 1.2, t));
    float light = tint[i].a * ((body * own[i].z * (1. + .6 * s.g) + veil) * grain_ + glow) * smoothstep(1.5, .8, d / room);
    sum += vec4(hue * light, light);
  }
  return sum * (1. + 1.3 * flare);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, horizon - full + gl_FragCoord.y);
  float v = max(p.y, 0.) / horizon, heavy = smoothstep(.15, .9, cloud), dim = 1. - .6 * heavy * (1. - .75 * storm);
  vec2 q = p - lamp.xy, from = p - fan.xy;
  float s = length(q) / lamp.z, far = length(from);
  // a clear winter's day is deep blue above and milky below; the night is nearly black
  vec3 day = mix(mix(vec3(.92, .90, .86), vec3(.62, .78, .87), smoothstep(0., .36, v)), vec3(.31, .53, .74), smoothstep(.20, 1.05, v));
  day = mix(day, mix(vec3(.72, .76, .78), vec3(.50, .58, .64), v), .72 * heavy);
  vec3 dark = mix(mix(vec3(.030, .110, .215), vec3(.010, .050, .135), smoothstep(0., .45, v)), vec3(.004, .018, .068), smoothstep(.3, 1.05, v));
  vec3 c = mix(day, dark, night);
  c *= 1. - mix(.22, .30, night) * (1. - smoothstep(.45 * reach.x, 1.02 * reach.y, far)) * smoothstep(0., .25, v); // the sky is darker inside the rings
  // calls: each lights up its ring from its pitch on, and the rings that its light crosses on its way outwards flare up
  vec4 arc = vec4(0); float flare = 0.;
  for (int i = 0; i < calling; i++) {
    float age = calls[i].y, lasts = .5 + min(2.5, calls[i].z), loud = .35 + .65 * calls[i].w; if (age > lasts + 2.2) continue;
    float e = (length(p - spots[i].xy) / horizon - .26 * age) / (.05 + .025 * age), d = (far - arcs[i].y) / arcs[i].z;
    if (abs(e) < 2.) flare += loud * exp(-e * e - .75 * age) * smoothstep(0., .25, age);
    if (abs(d) > 2.2) continue;
    float along = abs(atan(from.x, from.y) - arcs[i].x) * arcs[i].y / horizon, run = .03 + .24 * age, head = (along - run) / .045;
    if (head > 2.) continue;
    arc += loud * exp(-d * d) * smoothstep(0., .25, age) * smoothstep(lasts + 2.2, .4 * lasts, age) * (smoothstep(run + .03, run - .06, along) * exp(-4.6 * along) + .30 * exp(-head * head - along)) * vec4(callers[i].rgb, 1);
  }
  float ice = veils(p / horizon), veil = smoothstep(.36 - .14 * heavy - .06 * night, mix(.72, .80, night), ice) * smoothstep(.0, .22, v);
  // a thunderstorm towers up around the sun or the moon, which still shines through a torn opening
  float puff = .5, open_ = 1.;
  if (storm > .01) {
    vec2 at = p / horizon, to = -q / max(length(q), 1.);
    puff = tower(at);
    float lit = clamp(.5 + 3. * (puff - tower(at + .05 * to)), 0., 1.), o = length(q / reach.y * vec2(.66, 1.)) + 1.5 * (puff - .5);
    open_ = smoothstep(.46, .31, o);
    float corner = smoothstep(.35, 0., at.x - title.x) * smoothstep(-.16, .02, v - title.y); // paler behind the title
    vec3 wall = mix(mix(vec3(.17, .215, .285), vec3(.36, .43, .50), smoothstep(.35, 1.05, v)), vec3(.63, .69, .73), .9 * corner) * (.66 + .68 * lit);
    wall += vec3(.19, .185, .175) * (1. - smoothstep(.85, 1.30, far / reach.y)); // haze in the light of the rings, on which their names can be read
    wall += vec3(.44, .30, .13) * exp(-3.2 * max(0., o - .30)) * lit;
    vec3 black = mix(vec3(.016, .040, .088), vec3(.038, .068, .118), v) * (.25 + 2.1 * lit * lit) + vec3(.42, .56, .70) * exp(-4. * max(0., o - .34)) * lit;
    c = mix(c, mix(wall, black, night), storm * (1. - open_));
    c = mix(c, mix(mix(vec3(1., .86, .58), vec3(.66, .76, .82), smoothstep(.04, .46, o + .25 * ice)), vec3(.040, .120, .240), night), storm * open_ * .75);
  }
  // stars
  float clear = night * smoothstep(.08, .6, v) * (1. - heavy) * (1. - .85 * veil) * smoothstep(1., 1.3, s);
  if (clear > .02) {
    vec2 cell = p / (17. * css), id = floor(cell); float seed = hash(id);
    if (seed > .74) {
      float d = length(fract(cell) - .2 - .6 * vec2(hash(id + 3.), hash(id + 8.))) * 17., big = pow(fract(seed * 57.), 5.);
      c += clear * mix(vec3(1., .86, .72), vec3(.76, .87, 1.), fract(seed * 23.)) * (.22 + .8 * big) * smoothstep(.75 + 1.1 * big, 0., d) * (.72 + .28 * sin(time * (.5 + 1.6 * fract(seed * 91.)) + seed * 40.));
    }
  }
  // the cloud, lit by the sun or the moon behind it
  vec3 fleece = mix(mix(vec3(.93, .95, .97), vec3(.62, .67, .71), heavy), mix(vec3(.060, .115, .200), vec3(.062, .092, .140), heavy), night);
  fleece *= mix(1., .62 + .75 * ice, heavy);
  fleece += dim * mix(vec3(.16, .11, .02) * exp(-.20 * s), vec3(.46, .54, .60) * exp(-.20 * s) + vec3(.13, .07, .01) * exp(-.9 * abs(s - 3.4)), night);
  c = mix(c, fleece, veil * mix(.62, .72, night) * (1. - storm * (1. - .55 * open_)));
  c += dim * mix(vec3(.40, .30, .14) * (.55 * exp(-.34 * s) + 1.9 * exp(-2.2 * max(0., s - .6))), vec3(.24, .30, .36) * (.35 * exp(-.30 * s) + .8 * exp(-1.5 * max(0., s - 1.))), night);
  // falling plates of ice stand over the sun as a pillar
  c += (1. - night) * dim * vec3(.34, .25, .13) * exp(-abs(q.x) / (.55 * lamp.z)) * exp(-abs(q.y) / (4.5 * lamp.z)) * (.4 + ice);
  // lightning
  if (flash.y > .002) {
    float beside = (p.x - flash.x * size.x) / horizon;
    float behind = mix(ice, 1.7 * smoothstep(.66, .36, puff), storm); // it lights the cloud from behind, where that is thin
    c += SPARK * flash.y * (.08 + (.20 + .8 * behind) * exp(-beside * beside * mix(7., 1.4, flash.w)) * smoothstep(-.1, mix(.7, .3, storm), v));
  }
  if (flash.z > .004 && v < 1.) { vec4 b = texture(bolt, vec2(p.x / size.x, v)); c += flash.z * (vec3(1., .97, 1.) * b.r * 1.4 + SPARK * b.g); }
  // rings: bright where a veil passes
  float thick = mix(smoothstep(.33, .68, ice), smoothstep(.34, .58, puff), .8 * storm);
  vec4 light = rings(from, ice, min(flare, 1.2)) * mix(.34 + 1.30 * thick, .62 + .62 * thick, night);
  vec3 bright = light.rgb / max(light.a, .001); bright /= max(.35, max(bright.r, max(bright.g, bright.b)));
  float strong = 1. - exp(-1.25 * light.a); // it gets denser, never glaring
  c = mix(mix(c, mix(bright, vec3(1., .98, .94), .28), .70 * strong) + .10 * strong, c * (1. - .4 * strong) + .74 * mix(bright, vec3(.80, .90, 1.), .06) * strong * (.45 + .55 * strong) * (1. + .32 * storm), night);
  vec3 call = arc.rgb / max(.001, arc.a); call /= max(.35, max(call.r, max(call.g, call.b)));
  c = mix(c, mix(call, mix(call, call * call, .45) * .95, night), .80 * (1. - exp(-.95 * arc.a)) * (.50 + .50 * thick));
  // diamond dust sails on the wind and lights up in the colour of a ring
  vec2 cell = p / (14. * css) + vec2(-16. * gusts.z, time * .24); float seed = hash(mod(floor(cell), 256.));
  if (night < .97 && seed > .55) {
    float d = length(fract(cell) - .2 - .6 * vec2(fract(seed * 631.), fract(seed * 173.))) * 14., turn_ = .5 + .5 * sin(time * (1.2 + 2.5 * fract(seed * 77.)) + seed * 90.);
    float glint = pow(turn_, 5.) * smoothstep(1.5, .2, d);
    c += (1. - night) * glint * (vec3(1., .97, .90) * (.16 + .5 * exp(-.25 * s)) + (.35 + bright) * min(1.1, 1.3 * light.a)) * dim;
  }
  float face = 1. - smoothstep(-1., 1., (length(q) - lamp.z * mix(.62, 1., night)) / css);
  if (face > 0.) {
    vec2 on = q / lamp.z;
    float seas = swirl(on * 1.9 + .4 * on.yx + 9.).r * .46 + swirl(on * 4.1 - 1.6 * on.yx + 31.).g * .32 + swirl(on * 11. + 50.).b * .22;
    vec3 moon = vec3(1., .97, .88) * (.70 + .30 * smoothstep(.30, .62, seas)) * (.84 + .16 * sqrt(max(0., 1. - dot(on, on))));
    c = mix(c, mix(max(c, vec3(1., .985, .93)), mix(moon, fleece, .35 * veil), night) * mix(1., mix(.94, .50 + .42 * storm, night), heavy), face);
  }
  // haze over the sea and a far shore, with snow on it
  vec3 haze = mix(mix(vec3(.88, .88, .86), mix(vec3(.63, .68, .71), vec3(.34, .40, .47), storm), heavy), vec3(.026, .070, .125) * (1. - .4 * heavy), night);
  haze += dim * mix(vec3(.22, .13, .03), vec3(.06, .08, .09), night) * exp(-abs(q.x) / (4. * lamp.z));
  c = mix(c, haze, .8 * exp(-v * 24.));
  if (v < .09) {
    float x = p.x / horizon, apart = q.x / (4.5 * lamp.z), low = 1. - exp(-apart * apart); // the land opens below the lamp
    vec4 rock = swirl(vec2(x * 11., 2.));
    float hills = horizon * (low * (.058 * smoothstep(.25, .95, swirl(vec2(x * 1.6 + 4., 7.)).r) + .013 * rock.g + .005 * swirl(vec2(x * 41., 5.)).b) - .003);
    float snow = smoothstep(.15, .75, swirl(vec2(x * 17. + v * 25. + 2. * rock.b, v * 75.)).r + .3 * (rock.r - .5));
    vec3 land = mix(mix(haze, mix(vec3(.50, .62, .73), vec3(.93, .95, .97), snow), .60), vec3(.003, .010, .022), night);
    c = mix(c, land, smoothstep(.8 * css, -.8 * css, p.y - hills));
  }
  color = vec4(c + (hash(gl_FragCoord.xy) - .5) / 220., 1);
}`;

const SEA = `${COMMON}${HALO}
uniform sampler2D sight;     // the sky, with smaller and smaller copies for blurred reflections
uniform vec4 swell;          // how many waves have rolled in, how high they are, how steep the wind makes them; pixels from the middle to the last pitch

/** Height of the sea at a place w, in heights of the eye above it. A wave is 1 long, steep in front and long behind. */
float rise(vec2 w, float size_) {
  float s = w.y + swell.x; vec4 n = swirl(vec2(w.x * .42, s));
  float f = fract(s + .75 * (n.r - .5)), up = f > .68 ? (f - .68) / .32 : 1. - f / .68;
  up *= up * (3. - 2. * up);
  return size_ * up * up * (.25 + 1.05 * n.g);
}

/** Streaks of rain, which the wind blows to the right; p in heights of the sky, downwards. */
float streaks(vec2 p, float grid, float speed, float n) {
  p.x -= p.y * (.04 + .020 * min(gusts.x, 12.));
  vec2 cell = vec2(p.x * grid, p.y * grid * .09 - time * speed + 13. * hash(vec2(mod(floor(p.x * grid), 991.), n)));
  float on = step(1. - .7 * gusts.w, hash(floor(cell) + n)), y = 1. - fract(cell.y);
  return on * smoothstep(.10, 0., abs(fract(cell.x) - .5)) * smoothstep(0., .25, y) * smoothstep(.8, .3, y);
}

/** The sea below the horizon; under in pixels. */
vec3 sea(float x, float under) {
  float tall = size.y - horizon, depth = under / tall, v = depth + .004, flat_ = 1. / v, side = (x - lamp.x) / tall, pixel = 1.2 * flat_ * flat_ / tall;
  // waves that break, as they are heard: each rolls in with the sea and gets wider
  float breaking = 0.;
  for (int i = 0; i < calling; i++) if (spots[i].z > .5) {
    float age = calls[i].y, lasts = 2.5 + min(6., calls[i].z), at = 3.9 - ${PACE} * age + .5 * callers[i].a;
    float wide = (.55 + .22 * age) * (.5 + calls[i].w), off = ((callers[i].a - .5) * 1.5 * size.x / tall * .8 - side) * flat_, on = (flat_ - at) / .62;
    breaking = max(breaking, smoothstep(wide, .1 * wide, abs(off)) * exp(-on * on) * smoothstep(0., .9, age) * smoothstep(lasts + 1.5, lasts - .8, age) * (.55 + .45 * calls[i].w));
  }
  // where the line of sight meets the waves
  float most = swell.y * (1. + .35 * breaking) * (1. - smoothstep(.08, .42, pixel)), z = flat_, high = 0., spray = 0.;
  if (most > .002) {
    float steps = storm > .01 ? 15. : 9., step_ = 1.3 * most * flat_ / steps, near = flat_ - steps * step_, far = flat_, last = 1. - near / flat_, above = 0., before = 9.;
    for (float k = 1.; k <= steps; k++) {
      z = flat_ - (steps - k) * step_;
      above = 1. - z / flat_ - rise(vec2(side * z, z), most);
      if (above <= 0.) { far = z; break; }
      if (last < before && last < above) { // a crest may lie between the steps
        float top = near + .5 * step_ * (before - above) / (before - 2. * last + above), there = 1. - top / flat_ - rise(vec2(side * top, top), most);
        if (there <= 0.) { near -= step_; last = before; far = top; above = there; break; }
        // the line of sight just misses it: there the wind blows spray off the crest
        if (storm > .01) spray = max(spray, exp(-there * 16.) * smoothstep(.45, .95, (1. - top / flat_ - there) / most) * smoothstep(.30, .75, swirl(vec2(side * top * 5. - 7. * gusts.z + 9. * there, there * 22. + top * 3. - time * .4)).g));
      }
      before = last; near = z; last = above;
    }
    for (int k = 0; k < (storm > .01 ? 4 : 2); k++) {
      z = mix(near, far, clamp(last / max(1e-5, last - above), .08, .92));
      float now = 1. - z / flat_ - rise(vec2(side * z, z), most);
      if (now > 0.) { near = z; last = now; } else { far = z; above = now; }
    }
  }
  vec2 w = vec2(side * z, z); float s = z + swell.x;
  high = rise(w, most);
  float lean = (high - rise(w - vec2(0, .05), most)) / .05, crest = most > .002 ? clamp(high / most, 0., 1.3) : 0.;
  // gusts are patches that run over the water to the right
  float blast = min(1., gusts.y + .35 * storm), gust = smoothstep(.66 - .42 * blast, .90 - .36 * blast, swirl(vec2(w.x * .55 - 3. * gusts.z, z * .9)).r) * (.35 + .65 * blast), rough = swell.z + .5 * gust;
  pixel = z / tall / max(.03, v + lean); // along the slope; what is finer than that is left out
  float broad = 1. - smoothstep(.03, .16, pixel), fine = 1. - smoothstep(.008, .045, pixel), along = s * 5. + 6. * high;
  vec4 chop = swirl(vec2(w.x * 2.6 - 2. * gusts.z + .3 * along, along - .9 * w.x + time * .12)); // askew, so that the grid of the noise doesn't show
  vec4 small = swirl(vec2(w.x * 8. + 1.3 * along - 5. * gusts.z + 1.5 * chop.g, 4. * along - 3.1 * w.x + 1.2 * chop.b - time * .5));
  float a = chop.r - .5, b = small.r - .5, slope = lean * .9 + broad * (.20 + .8 * rough) * a + fine * (.12 + .6 * rough) * b;
  // a slope towards the viewer shows the depth of the water, one that leans away the sky above the horizon
  float facing = clamp(.5 + 1.15 * slope, 0., 1.), up = clamp(horizon * (.9 * depth + .75 * abs(slope) + .1 * rough), 2., .97 * horizon);
  vec3 c = textureLod(sight, vec2((x + (chop.g - .5 + b) * (.06 + .2 * rough) * tall * depth) / size.x, (full - horizon + up) / full), 1.5 + 3. * min(1., rough + depth)).rgb;
  c *= mix(.94, .80, night);
  vec3 deep = mix(mix(vec3(.030, .175, .265), vec3(.20, .30, .35), .6 * cloud), vec3(.001, .009, .024), night);
  c = mix(c, deep, clamp(.16 + .72 * facing * smoothstep(0., .25, depth), 0., .93));
  c += (1. - night) * (1. - .6 * cloud + .5 * storm) * vec3(.07, .34, .33) * pow(crest, 2.2) * facing * broad; // light shines through the crests
  c *= 1. - .30 * gust * broad;
  // the path of sunlight or moonlight: small slopes that mirror it
  float beside = (x - lamp.x) / (lamp.z * (.7 + 2.3 * depth + 2.2 * rough * depth)), share = exp(-beside * beside);
  float glint = smoothstep(.80 - .46 * share, .98 - .36 * share, .50 * small.b + .32 * chop.b + .18 * small.a + .22 * (.5 - facing) );
  c += mix(vec3(1., .82, .52), vec3(.50, .56, .56), night) * share * (.10 + glint * 1.1) * (1. - .8 * cloud) * (1. - .5 * depth);
  // the sound of the last half minute comes in with the waves
  float ago = max(0., (${FARTHEST} - z) / ${PACE});
  vec2 then = vec2((clamp(.5 + .5 * (x - lamp.x) / swell.w, 0., 1.) * ${POINTS - 1}. + .5) / ${POINTS}., fract((newest - min(ago * 10.75, ${PAST - 8}.) + .5) / ${PAST}.));
  vec4 sound = texture(past, then);
  vec3 hue = sound.rgb / max(.001, max(sound.r, max(sound.g, sound.b)));
  float loud = smoothstep(.10, .95, sound.a) * alive, foam = mix(.5, smoothstep(.30, .72, .5 * mix(.5, small.g, fine) + .5 * chop.a), broad);
  float front = smoothstep(.25, 1., crest); front *= front * smoothstep(.35, .9, facing);
  // at night plankton glows where the water is stirred: in the crests, in gusts and under drops
  vec3 glow = mix(vec3(.04, .44, 1.), hue * hue * vec3(.85, .95, 1.05), .80 * smoothstep(.05, .5, loud));
  float stirred = (front * (.16 + 1.05 * foam) + .13 * crest * crest + .30 * pow(crest, 6.)) * (.30 + 1.1 * loud + .5 * rough) * (1. + 1.6 * storm) * mix(.34, 1., broad) + .22 * gust * foam * broad;
  float speck = smoothstep(.80, .93, small.a) * (.25 * loud + .5 * gust + .6 * front) * fine;
  vec3 shine = (glow + .18 * front * front) * (stirred + speck) + breaking * (.25 + foam) * (.35 + 1.4 * front + .35 * crest) * mix(vec3(.10, .55, 1.), hue, .25);
  shine /= 1. + .45 * max(shine.r, max(shine.g, shine.b));
  float cap = smoothstep(.55 - .15 * storm, .95 - .15 * storm, crest) * mix(foam, (.35 + .8 * foam) * smoothstep(.12, .62, .6 * small.a + .4 * small.b), storm * fine) * smoothstep(.34, .72, swell.z + .2 * gust), surf = clamp(max((.75 + .2 * storm) * cap, breaking * (.25 + 1.2 * foam) * (.35 * crest + 1.3 * front + .15)), 0., 1.);
  vec3 lit = mix(mix(c, c * .6 + hue * .5, .62 * loud * smoothstep(.15, .9, crest) * (.45 + .55 * foam)), vec3(.97, .98, .98) * (1. - .25 * cloud), .92 * surf);
  // every call sends a ring over the water
  vec4 echo = vec4(0);
  for (int i = 0; i < calling; i++) {
    float age = calls[i].y, start = 1.7 + 1.5 * callers[i].a; if (spots[i].z > .5) continue;
    vec2 off = vec2(side * flat_ - (spots[i].x - lamp.x) / tall * start, flat_ - start);
    float away = length(off); if (away > .44 * age + .25) continue;
    float e = (away - .36 * age) / (.045 + .030 * age), g = (away - .20 * age) / (.05 + .02 * age);
    echo += (.35 + .65 * calls[i].w) * exp(-age * .55) * smoothstep(4.8, 3.2, age) * (exp(-e * e) + .5 * exp(-g * g) + .6 * exp(-away * away * 24.) * exp(-age)) * vec4(callers[i].rgb, 1);
  }
  echo *= .55 + .9 * foam * broad;
  lit = mix(lit, .35 + .75 * echo.rgb / max(.001, echo.a), .55 * min(1., echo.a));
  c = mix(lit, c + shine + .52 * echo.rgb / max(.001, echo.a) * (1. - exp(-echo.a)), night);
  c = mix(c, mix(vec3(.86, .90, .92), vec3(.13, .40, .72), night), .80 * storm * spray);
  // drops: each one is a small splash, and a spark at night
  if (gusts.w > .01) for (float k = 0.; k < 2.; k++) {
    float beat = time * 1.3 + .5 * k, t = fract(beat);
    vec2 at = vec2(side / v * 7., 9. * log(v)) * (1. + .6 * k) + 17. * hash(vec2(mod(floor(beat), 91.), k)), id = floor(at);
    if (hash(id + k) > .04 + .7 * gusts.w) continue;
    vec2 off = (fract(at) - .5 - .5 * (vec2(hash(id + 4.), hash(id + 9.)) - .5)) * vec2(1., .9);
    float e = (length(off) - .22 * t) / .05;
    c += mix(vec3(.38), vec3(.10, .42, .80), night) * exp(-e * e) * (1. - t) * (1. - t) * smoothstep(.02, .12, depth);
  }
  float bolted = (x - flash.x * size.x) / horizon;
  c += SPARK * flash.y * (.22 * (1. - facing) + (.15 + .75 * storm) * crest * crest * exp(-bolted * bolted * 1.6)); // lightning shines through the crests
  c = mix(c, textureLod(sight, vec2(x / size.x, (full - horizon + .02 * horizon) / full), 3.).rgb, .75 * exp(-depth * 38.)); // haze far out
  return mix(c, ground, smoothstep(.62, 1., depth)) + (hash(gl_FragCoord.xy) - .5) / 220.;
}

void main() {
  float down = full - gl_FragCoord.y, x = gl_FragCoord.x;
  if (down > size.y) { color = vec4(ground, 1); return; }
  vec3 c = down <= horizon ? texelFetch(sight, ivec2(gl_FragCoord.xy), 0).rgb : sea(x, down - horizon);
  if (gusts.w > .01) {
    vec2 p = vec2(x, down) / horizon;
    float fall = .55 * streaks(p, 42., 2.0, 1.) + .35 * streaks(p + 3.1, 76., 1.6, 2.);
    c = mix(c, mix(vec3(.95), vec3(.42, .58, .74), night), .34 * fall * smoothstep(1.35, 1., p.y) * smoothstep(0., .25, gusts.w));
  }
  color = vec4(c, 1);
}`;

PICTURES.halo = class {
  static label = "Halo";
  constructor(view) {
    const { gl } = view, samplers = { shape: 4, sight: 5 };
    Object.assign(this, { view, rolled: 0, sailed: 0, even: new Float32Array(POINTS), soft: new Float32Array(POINTS), more: new Float32Array(POINTS) });
    this.passes = [SKIES, SEA].map((fragment) => view.program(fragment, { samplers }));
    this.shapes = new Float32Array(4 * FINE * SOUNDS);
    view.texture(4, { inner: gl.RGBA16F, width: FINE, tall: SOUNDS });
    const seen = view.texture(5, { inner: gl.RGBA8, width: 1, tall: 1 });
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 5);
    this.sight = gl.createFramebuffer();
    view.made.push(() => gl.deleteFramebuffer(this.sight));
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sight);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, seen, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (const layer of view.layers) Object.assign(layer, { place: 0, share: 1, body: 0, middle: 0.5, usual: Float32Array.from(layer.now) });
    this.swarm = new Swarm(view);
  }
  resize(W, H) {
    const { gl } = this.view;
    gl.activeTexture(gl.TEXTURE5);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }

  draw(moment) {
    // calls that no longer show would only cost time
    const frame = { ...moment, calls: moment.calls.filter(({ layer, age }) => age < 4.8 || layer.group === "water") };
    const { view } = this, { gl, night } = view, { standing, toward, gone, scale, width, blow, calls, level, W, H } = frame;
    // the nearest sound has the innermost ring; those on their way out no longer count
    const staying = standing.filter((layer) => layer.level > 0.004), settle = toward(0.9);
    this.crowd = this.crowd === undefined ? staying.length : this.crowd + (staying.length - this.crowd) * settle;
    for (const layer of standing) this.weigh(layer, toward(layer.presence < 0.1 ? 0.01 : 6));
    // the louder a sound is compared with the others, the more room it gets
    const most = Math.max(0.05, ...staying.map((layer) => layer.body)), rank = (layer) => Math.min(1, layer.body / most) ** 2.2;
    const shares = staying.map((layer) => 0.55 + rank(layer)), sum = shares.reduce((a, b) => a + b, 0);
    staying.forEach((layer, n) => { layer.share += ((shares[n] * staying.length) / sum - layer.share) * settle; });
    standing.forEach((layer, n) => {
      const place = staying.reduce((sum, other) => sum + (standing.indexOf(other) > n ? other.share : 0), 0);
      if (layer.presence < 0.1) {
        layer.place = Math.min(place, Math.max(0, this.crowd - 1)); // a new one starts inside the others' circle
        layer.usual.set(layer.shape); // so that it doesn't begin with a flash
      } else layer.place += (place - layer.place) * settle;
      this.bend(layer, 4 * FINE * n, toward(5));
    });
    const sky = this.layout(width, Math.max(1, this.crowd));
    if (!view.calm.matches) {
      this.rolled = (this.rolled + gone * PACE) % GRAIN;
      this.sailed = (this.sailed + gone * (0.010 + 0.012 * Math.min(blow, 7))) % GRAIN;
    }
    const storm = view.ease("storm", level("thunder") * Math.min(1, 0.45 + 1.6 * level("rain")), toward(1.5));
    const surf = view.ease("surf", level("swell", "breakers"), toward(1.2)), { horizon, lamp } = sky;
    const high = Math.min(0.44, 0.10 + 0.13 * surf + 0.018 * Math.min(blow, 10) + 0.24 * storm), rough = Math.min(1, 0.06 + 0.075 * blow + 0.15 * frame.wet + 0.2 * storm);
    const wide = (layer) => sky.band * 1.1 * layer.share, arcs = [];
    const spots = calls.flatMap(({ layer, at }) => {
      const turn = (2 * at - 1) * sky.angle, width = Math.max(5, Math.min(13, 0.2 * wide(layer))), far = this.radius(layer) + width;
      arcs.push(turn, far * scale, width * scale);
      return [(sky.x + far * Math.sin(turn)) * scale, (sky.y + far * Math.cos(turn)) * scale, layer.group === "water" ? 1 : 0];
    });
    gl.activeTexture(gl.TEXTURE4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, FINE, SOUNDS, gl.RGBA, gl.FLOAT, this.shapes);
    for (const pass of this.passes) {
      const { uniforms: u } = pass, above = pass === this.passes[0];
      view.common(pass, frame);
      gl.uniform1f(u.css, scale);
      gl.uniform1f(u.horizon, horizon * scale);
      gl.uniform1f(u.sailed, this.sailed);
      gl.uniform1f(u.storm, storm);
      gl.uniform3f(u.lamp, sky.x * scale, sky.high * scale, lamp * scale);
      if (spots.length) gl.uniform3fv(u["spots[0]"], spots);
      gl.bindFramebuffer(gl.FRAMEBUFFER, above ? this.sight : null);
      if (above) { // the sky and a strip below the horizon, which the smaller copies mix in
        gl.uniform1f(u.room, sky.band * 1.1 * scale);
        gl.uniform3f(u.fan, sky.x * scale, sky.y * scale, sky.angle);
        gl.uniform2f(u.reach, sky.inner * scale, sky.outer * scale);
        if (standing.length) {
          gl.uniform1fv(u["ring[0]"], standing.map((layer) => this.radius(layer) * scale));
          gl.uniform3fv(u["own[0]"], standing.flatMap((layer) => [wide(layer) * scale, 0.21 - 0.15 * Math.min(1, Math.max(0, 2.4 * layer.middle - 0.75)), 0.62 + 0.85 * rank(layer)]));
        }
        if (arcs.length) gl.uniform3fv(u["arcs[0]"], arcs);
        gl.uniform2f(u.title, (view.bare ? -9999 : view.title.right) / sky.horizon, 1 - view.title.bottom / sky.horizon);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(0, Math.max(0, Math.floor(H - horizon * scale - 32)), W, H);
      } else gl.uniform4f(u.swell, this.rolled, high, rough, sky.outer * scale);
      view.fill();
      if (above) {
        gl.disable(gl.SCISSOR_TEST);
        gl.activeTexture(gl.TEXTURE5);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
    }
    // gulls by day; the floating specks are ice in the sun by day and plankton that answers the calls at night
    this.swarm.draw(frame, { sky: [0.10 * horizon, 1.02 * horizon], ground: night > 0.5 ? [1.03 * horizon, horizon + 0.7 * (view.bottom - horizon)] : [0.3 * horizon, horizon], feather: [0.90, 0.93, 0.96], glow: [0.20, 0.66, 1], size: 13 });
  }

  /** Where everything is, in CSS pixels: as large as the title, the edges and the number of rings allow. */
  layout(width, crowd) {
    const { view: { bottom, shore, title } } = this, open = Math.min(1, Math.max(0, (0.84 - shore) / 0.22));
    const horizon = bottom * (1 - 0.22 - 0.14 * open), edge = 10, top = Math.min(56, Math.max(14, title.bottom));
    // the largest half circle that keeps clear of the title and the edges
    let x = width / 2, half = 0;
    for (let k = 0; k <= 100; k++) {
      const at = width * (0.5 + 0.0025 * k), beside = Math.max(0, at - title.right - 12), under = horizon - Math.max(0, title.bottom) - 14;
      const free = Math.min(width - edge - at, beside ? 0.90 * Math.hypot(beside, under) : 0.87 * under, 0.87 * (horizon - top)); // less, as the middle lies above the horizon
      if (free > half + 0.1) { half = free; x = at; }
    }
    const beside = Math.max(0, x - title.right - 12), under = horizon - Math.max(0, title.bottom) - 14, high = horizon - (beside ? top : Math.max(top, title.bottom + 14));
    // too many rings for it: a larger circle that the edges cut off, its middle below the horizon
    const tight = Math.min(1, Math.max(0, (crowd * 42 - 0.7 * half) / 240)), extra = Math.max(0, high - half);
    const sink = -0.14 * half + tight * 0.5 * Math.min(extra, half), outer = Math.min(half + tight * (extra + Math.max(0, sink)), Math.hypot(beside, under + sink));
    const lamp = Math.max(11, half > 250 ? 0.085 * half : 0.055 * half + 7.5), least = Math.max(0.30 * half, sink + 3.8 * lamp);
    const band = Math.min(0.23 * outer, (outer - least) / crowd), inner = outer - band * crowd;
    const angle = Math.asin(Math.min(0.9994, (Math.min(x, width - x) - 6) / outer));
    return (this.sky = { horizon, x, y: -sink, high: Math.max(1.5 * lamp, -sink), outer, band, inner, angle, lamp });
  }
  radius(layer) { return this.sky.inner + this.sky.band * layer.place; }

  /** How loud a sound is over all pitches and how high, both over the last seconds. */
  weigh(layer, slowly) {
    let sum = 0, squares = 0, middle = 0;
    for (let p = 0; p < POINTS; p++) { const h = layer.now[p]; sum += h; squares += h * h; middle += h * p; }
    layer.body += (Math.sqrt(squares / POINTS) - layer.body) * slowly;
    if (sum > 1) layer.middle += (middle / sum / (POINTS - 1) - layer.middle) * slowly;
  }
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
    const peak = Math.max(0.01, ...even);
    for (let i = 0; i < FINE; i++) {
      const at = (i / (FINE - 1)) * (POINTS - 1), n = start + 4 * i;
      const h = Math.max(0, course(even, at));
      shapes[n] = presence * h * Math.min(1, h / peak) ** 0.8; // the ring swells where the sound is loudest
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
