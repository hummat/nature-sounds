// Northern lights: every sound is a curtain of light over the hills. Low tones are on the left, high tones on the right; the
// louder a pitch, the higher and brighter the curtain is there. By day the curtains are veils of coloured haze.
{
const HORIZON = 0.7; // from the top of the visible part
const COLUMNS = 320; // of a curtain

/** Height of a hem above where it hangs: a wide sweep that stays in place. In heights of the sky, like everything here. */
const SWEEP = 0.022;
const sweep = (at, seed) => SWEEP * (Math.sin(seed * 2.4 + at * 3.3) + 0.5 * Math.sin(seed * 5.1 - at * 7.1));

/** Two passes at half size: the sky, then the curtains on it. They are soft, so that is enough. */
const AIR = `${COMMON}${SKY}
void main() {
  float above = ${HORIZON} * size.y, y = (gl_FragCoord.y * 2. - full + above) / above, x = gl_FragCoord.x * 2. / size.x, wide = size.x / above;
  vec3 day = mix(vec3(.99, .925, .80), vec3(.83, .895, .885), smoothstep(-.02, .42, y));
  day = mix(day, vec3(.60, .765, .835), smoothstep(.3, 1.1, y));
  vec3 dark = mix(vec3(.075, .165, .190), vec3(.026, .066, .104), smoothstep(-.05, .42, y));
  dark = mix(dark, vec3(.012, .026, .052), smoothstep(.3, 1., y));
  vec3 c = mix(day, dark, night);
  vec2 q = vec2(x * wide, y);
  float s = length(q - sunAt(wide));
  c = mix(c, vec3(1., .98, .91), (1. - night) * (1. - .7 * cloud) * min(1., .45 * exp(-s * 2.6) + .55 * exp(-s * 8.) + .5 * smoothstep(.065, .010, s)));
  float puff = billow(vec2(q.x * 1.1 + time * (.003 + .012 * wind), y * 3.2 - .8)), veil = smoothstep(.62 - .40 * cloud, 1. - .25 * cloud, puff) * smoothstep(.05, .5, y);
  c = mix(c, mix(mix(vec3(1., .98, .94), vec3(.58, .66, .70), cloud), vec3(.050, .078, .105), night), veil * (.35 + .4 * cloud));
  float beside = (x - flash.x) * wide;
  c += SPARK * flash.y * (.10 + (.25 + .9 * puff) * exp(-beside * beside * mix(9., 1.4, flash.w)) * smoothstep(-.3, .5 - .3 * flash.w, y));
  color = vec4(c, 1);
}`;

const HANG = `#version 300 es
uniform vec2 size;
uniform float full, drift;
uniform vec4 hang[${SOUNDS}]; // hem, height of the loudest, seed, folds
uniform sampler2D heights;
out float along, up, loud, reach, edgeOn, lying;
flat out int who;
float at(int p) { return texelFetch(heights, ivec2(clamp(p, 0, ${POINTS - 1}), gl_InstanceID), 0).r; }
/** How far the cloth is from a straight line: sideways, and up because it is nearer or farther. */
vec2 fold(float s, float seed) {
  float wide = s * 4.3 - drift * .55 + seed * 3.7, a = s * 15. - drift + seed * 9. + 1.5 * sin(wide), b = s * 29. - drift * 1.7 + seed * 5.;
  float much = .6 + .5 * sin(wide * .83 + seed), turned = 1.5 + 1.3 * sin(wide * .57 - seed * 2.); // or all folds would hang like swags
  return vec2(.050 * much * sin(a) + .008 * sin(b), .015 * much * cos(a + turned) + .0025 * cos(b + turned) + .020 * sin(wide));
}
void main() {
  who = gl_InstanceID;
  vec4 h = hang[who];
  float x = mix(-.06, 1.06, float(gl_VertexID >> 1) / ${COLUMNS - 1}.), above = ${HORIZON} * size.y, wide = size.x / above;
  float p = clamp(x, 0., 1.) * ${POINTS - 1}., t = fract(p); int k = int(p);
  float a = at(k - 1), b = at(k), c = at(k + 1), d = at(k + 2);
  loud = max(0., b + .5 * t * (c - a + t * (2. * a - 5. * b + 4. * c - d + t * (3. * (b - c) + d - a))));
  reach = h.y * loud;
  along = x * wide;
  vec2 off = h.w * fold(along, h.z), step = vec2(.004, 0) + h.w * fold(along + .004, h.z) - off;
  edgeOn = min(2., length(step) / max(abs(step.x), .0014));
  lying = min(1., 1.6 * abs(step.x) / length(step)); // no needles where the hem runs up a fold
  up = float(gl_VertexID & 1) * (1.25 * reach + .004) - .004;
  // the rays run apart upwards, and the folds get weaker
  vec2 place = vec2(along + off.x * (1. - .9 * max(0., up)) + (x - .5) * .22 * up, h.x + off.y + up);
  place.y += ${SWEEP} * (sin(h.z * 2.4 + x * 3.3) + .5 * sin(h.z * 5.1 - x * 7.1));
  gl_Position = vec4(place.x / wide * 2. - 1., (full - above + place.y * above) / full * 2. - 1., 0, 1);
}`;
const LIGHT = `${COMMON}
uniform float drift;
uniform vec4 look[${SOUNDS}]; // brightness, shimmer, seed, width of the rays
uniform vec2 title;           // corner with the title: right and bottom, in device pixels
in float along, up, loud, reach, edgeOn, lying;
flat in int who;
/** Four smooth random patterns at once. */
vec4 swirl(vec2 p) { vec2 i = floor(p), f = fract(p); return texture(grain, (i + .5 + f * f * (3. - 2. * f)) / ${GRAIN}.); }
void main() {
  vec4 l = look[who];
  float row = l.z * 37.;
  vec4 broad = swirl(vec2(along * 6. - drift * .35, row + time * .06)), rays = swirl(vec2(along * 38. * l.w - drift * .8, row + 90. + time * .22));
  float fine = swirl(vec2(along * 120. * l.w - drift * 1.5, row + 170. + time * .9)).b - .5;
  float ray = smoothstep(.12, .88, .5 * broad.r + .5 * rays.g + .22 * fine);
  float v = up / max(.001, reach * (.80 + .36 * mix(ray, broad.b, .4)));
  if (v > 1.) discard;
  // a sharp lower edge, then a long fading
  float hem = exp(-max(0., up) / .011), body = mix(exp(-3.2 * v), 1. - v * v, mix(.75, .48, night)) * smoothstep(1., .6, v);
  float drops = l.y * (swirl(vec2(along * 150., up * 26. + time * 2.6 + row)).a - .5) * smoothstep(0., .03, up);
  float strong = smoothstep(.03, .22, loud) * (.35 + .75 * loud) * l.x * tint[who].a * smoothstep(-.004, .003, up);
  float light = strong * (edgeOn * body * mix(.55 + .6 * ray, .22 + 1.05 * ray, night) * (1. + drops) + .5 * lying * hem * (.55 + .45 * ray));
  vec2 from = vec2(gl_FragCoord.x * 2. - title.x, full - gl_FragCoord.y * 2. - title.y) / size.y;
  light *= 1. - .62 * smoothstep(.06, -.05, max(from.x, from.y));
  vec3 hue = tint[who].rgb; float most = max(hue.r, max(hue.g, hue.b)), grey = dot(hue, vec3(.3, .59, .11));
  vec3 glow = max(vec3(0), mix(vec3(grey), hue, 1.55));
  glow = mix(glow * mix(vec3(1), vec3(.78, .74, 1.05), smoothstep(.1, .9, v)), vec3(1), .30 * hem);
  // by day the cloth has lit and shaded rays instead of bright and dark ones
  vec3 haze = mix(mix(hue, hue / most, .25), vec3(1, .985, .94), .58 - .46 * min(1., ray * (.55 + .45 * edgeOn)) + .22 * v - .30 * lying * hem);
  float thick = .85 * (1. - exp(-1.7 * light)), shine = 1. - exp(-1.15 * light);
  color = mix(vec4(haze * thick, thick), vec4(glow * shine, .62 * shine), night);
}`;

/** The finished picture: the sky enlarged, and in full size the stars, lightning and the hills. */
const LAND = `${COMMON}${SKY}
uniform sampler2D air;
float firs(vec2 p, float ground, float grid, float edge) {
  float cover = 0., x = p.x * grid;
  for (float d = -1.; d <= 1.; d++) {
    float n = floor(x) + d, grow = hash(vec2(n, 7.)), wood = noise(vec2(n * .09, 4.));
    float tall = (.010 + .034 * grow) * smoothstep(.35, .7, wood), t = (p.y - ground + .004) / tall;
    if (tall < .004 || t < 0. || t > 1.) continue;
    float off = abs(x - n - .3 - .4 * grow) / grid, saw = fract(t * 6.);
    cover = max(cover, smoothstep(edge, -edge, off - tall * .17 * (1. - t) * (1.15 - .6 * saw)));
  }
  return cover;
}
void main() {
  float down = full - gl_FragCoord.y;
  if (down > size.y) { color = vec4(ground, 1); return; }
  float above = ${HORIZON} * size.y, y = 1. - down / above, x = gl_FragCoord.x / size.x, wide = size.x / above, edge = 1. / above;
  vec2 q = vec2(x * wide, y), at = gl_FragCoord.xy / vec2(size.x, full);
  vec3 c = vec3(0);
  float far = -1., near = -1.;
  if (y < .16) {
    far = .020 + .070 * noise(vec2(q.x * 1.9 + 5., 1.)) + .026 * noise(vec2(q.x * 6.1, 2.)) + .007 * noise(vec2(q.x * 21., 3.)) + .002 * noise(vec2(q.x * 70., 3.));
    near = -.085 + .075 * noise(vec2(q.x * 1.1 + 40., 5.)) + .012 * noise(vec2(q.x * 5., 6.));
  }
  if (y > far - edge) {
    vec2 texel = .5 / vec2(textureSize(air, 0));
    c = .5 * (textureLod(air, at + texel * vec2(1, -.5), 0.).rgb + textureLod(air, at - texel * vec2(1, -.5), 0.).rgb);
    vec2 cell = q * 30., id = floor(cell); float seed = hash(id);
    if (night > .05 && seed > .84) {
      float d = length(fract(cell) - .25 - .5 * vec2(hash(id + 3.), hash(id + 8.))) / 30., big = fract(seed * 57.);
      c += night * (1. - cloud) * smoothstep(.05, .5, y) * smoothstep(1.1 * edge + .0003 + .0018 * big * big * big, 0., d) * (.25 + .6 * big + .15 * sin(time * (.5 + fract(seed * 91.)) + seed * 40.)) * mix(vec3(1., .93, .84), vec3(.82, .91, 1.), fract(seed * 31.));
    }
    if (flash.z > .004 && y < 1.) { vec4 b = texture(bolt, vec2(x, y)); c += flash.z * (vec3(1., .97, 1.) * b.r * 1.5 + SPARK * b.g); }
  }
  if (y < .16) {
    // the hills take on the light above them
    vec3 glow = textureLod(air, vec2(x, (full - above * .80) / full), 5.).rgb;
    float slope = far - y, snow = noise(vec2(q.x * 26. + slope * 60., slope * 34.)) * .6 + .4 * noise(vec2(q.x * 60. - slope * 90., slope * 80.));
    vec3 hill = mix(mix(vec3(.60, .70, .71), glow, .35), vec3(.022, .052, .066) + glow * .16, night);
    hill *= 1. + (snow - .5) * mix(.10, .55, night) * exp(-slope * 14.);
    vec3 mist = mix(mix(vec3(.90, .92, .88), glow, .3), vec3(.030, .068, .082) + glow * .22, night);
    hill = mix(hill, mist, smoothstep(.0, .13, slope) * .85);
    c = mix(c, hill, smoothstep(-edge, edge, slope));
    // a frosted meadow in front
    vec3 bark = mix(vec3(.24, .36, .35), vec3(.008, .020, .026), night);
    float depth = near - y, frost = noise(vec2(q.x * 7., depth * 60. + 3. * noise(q * 5.))) * .6 + .4 * noise(vec2(q.x * 30., depth * 190.));
    vec3 front = mix(mix(vec3(.60, .72, .67), glow, .25) * (.97 + .06 * frost), vec3(.014, .034, .044) + glow * (.12 + .26 * frost), night);
    front = mix(mix(bark, front, max(.7 - .7 * night, smoothstep(-.008, .024, depth))), ground, smoothstep(.03, .21, depth));
    c = mix(c, front, smoothstep(-edge, edge, depth));
    if (y < near + .05) c = mix(c, bark, firs(q, near, 62., edge));
  }
  color = vec4(c + (hash(gl_FragCoord.xy + fract(time)) - .5) / 160., 1);
}`;

PICTURES.aurora = class {
  static label = "Northern lights";
  constructor(view) {
    const { gl } = view, samplers = { heights: 4, air: 5 };
    Object.assign(this, { view, drift: 0, heights: new Float32Array(POINTS * SOUNDS) });
    this.air = view.program(AIR);
    this.curtains = view.program(LIGHT, { vertex: HANG, samplers });
    this.land = view.program(LAND, { samplers });
    for (const layer of view.layers) layer.hem = layer.room = 0;
    view.texture(4, { inner: gl.R16F, width: POINTS, tall: SOUNDS, filter: gl.NEAREST });
    this.seen = view.texture(5, { inner: gl.RGBA8, width: 1, tall: 1 });
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 5);
    this.half = gl.createFramebuffer();
    this.none = gl.createVertexArray(); // the curtains need no points, only their number
    view.made.push(() => { gl.deleteFramebuffer(this.half); gl.deleteVertexArray(this.none); });
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.half);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.seen, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  resize(W, H) {
    const { gl } = this.view;
    gl.activeTexture(gl.TEXTURE5);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB10_A2, W + 1 >> 1, H + 1 >> 1, 0, gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV, null); // 10 bits, or the dark sky would show steps
  }

  draw(frame) {
    const { view, heights } = this, { gl } = view, { standing, toward, gone, W, H, high, scale, wind, rain } = frame, count = standing.length;
    if (!view.calm.matches) this.drift += gone * (0.10 + 0.9 * wind);
    const free = Math.min(0.75, Math.max(0.4, 1 - view.title.bottom / (view.bottom * HORIZON))), hang = [], look = []; // sky below the title
    standing.forEach((layer, n) => {
      const near = count > 1 ? n / (count - 1) : 0.45, call = layer.group === "birds" || layer.group === "animals", storm = layer.group === "storm";
      const settle = layer.presence < 0.1 ? 1 : toward(0.5), seed = (layer.index * 0.618) % 1;
      layer.hem += (0.10 + (call ? 0.18 : 0.38) * free * (1 - near) - layer.hem) * settle;
      layer.room += (free * (storm ? 1 : call ? 0.55 : 0.85) - layer.room) * settle;
      for (let p = 0; p < POINTS; p++) heights[n * POINTS + p] = layer.now[p] * layer.presence;
      hang.push(layer.hem, layer.room, seed * 6, call ? 0.45 : 1);
      look.push((call ? 1.5 : 1) * (call ? 1 : Math.min(1, 1.25 - 0.06 * count)), layer.group === "rain" ? 1.1 * rain : 0.35 * rain, seed, call ? 1.5 : 1);
    });
    gl.activeTexture(gl.TEXTURE4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, POINTS, SOUNDS, gl.RED, gl.FLOAT, heights);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.half);
    gl.viewport(0, 0, W + 1 >> 1, H + 1 >> 1);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, Math.max(0, Math.floor((H - high * HORIZON) / 2)), W, H); // below are only hills
    view.common(this.air, frame);
    view.fill();
    if (count) {
      const { uniforms: u } = this.curtains;
      view.common(this.curtains, frame);
      gl.uniform1f(u.drift, this.drift);
      gl.uniform2f(u.title, view.title.right * scale, view.title.bottom * scale);
      gl.uniform4fv(u["hang[0]"], hang);
      gl.uniform4fv(u["look[0]"], look);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(this.none);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * COLUMNS, count);
      gl.disable(gl.BLEND);
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.activeTexture(gl.TEXTURE5);
    gl.generateMipmap(gl.TEXTURE_2D);
    view.common(this.land, frame);
    view.fill();
  }
  /** The names stand on the highest point of their curtain. */
  spot(layer) {
    const { view } = this, top = view.peak(layer), at = top / (POINTS - 1);
    return { x: at * view.canvas.clientWidth, y: view.bottom * HORIZON * (1 - layer.hem - sweep(at, layer.index * 0.618 % 1 * 6) - 0.85 * layer.room * layer.now[top] * layer.presence) - 10 };
  }
};
}
