// Small living things that several pictures share. By day a flock of birds, as long as birds are heard, and seeds that drift in
// the sun; at night the seeds are fireflies. They know the wind, the rain, thunder and every single call.
const FLOCK = 110, SPECKS = 90;

const FLYING = `#version 300 es
layout(location = 0) in vec4 at;   // place in CSS pixels from the upper left, size in CSS pixels, direction or brightness
layout(location = 1) in vec4 more; // phase of the wings, how visible, 1 for a bird, shade
uniform vec3 screen;               // width, height of the canvas in CSS pixels; device pixels per CSS pixel
uniform vec3 mirror;               // height of a waterline, how much is mirrored in it, 1 for the mirrored ones
flat out vec4 one, own;
flat out float dots;
void main() {
  one = at; own = more;
  vec2 p = at.xy;
  if (mirror.z > .5) { p.y = 2. * mirror.x - p.y; own.y *= p.y > mirror.x + 1. ? mirror.y : 0.; }
  gl_PointSize = dots = max(3., at.z * screen.z);
  gl_Position = own.y > .004 ? vec4(p.x / screen.x * 2. - 1., 1. - p.y / screen.y * 2., 0, 1) : vec4(2, 2, 0, 1);
}`;
const LIVING = `#version 300 es
precision highp float;
uniform float night;
uniform vec3 mirror, feather, seed, glow; // colours of birds, seeds by day and fireflies
flat in vec4 one, own;
flat in float dots;
out vec4 color;
void main() {
  vec2 p = gl_PointCoord * 2. - 1.;
  if (mirror.z > .5) p.y = -p.y;
  float edge = 2.5 / dots;
  if (own.z > .5) { // two bent wings on a slim body; the direction only tilts them, as one sees a flock from the side
    float tilt = one.w, x = p.x * cos(tilt) - p.y * sin(tilt), y = p.x * sin(tilt) + p.y * cos(tilt), a = abs(x);
    float wing = -own.x * (1.25 * a - 1.05 * a * a) + .10 * a, thick = .135 * (1. - a * a) + .02;
    float body = length(vec2(x * 3.4, (y - .03) * 5.)) - .62;
    float cover = max(smoothstep(edge, -edge, abs(y - wing) - thick) * step(a, .98), smoothstep(edge * 3., -edge * 3., body));
    color = vec4(feather * own.w, 1) * cover * own.y;
    return;
  }
  float d = min(1., length(p)), core = exp(-d * d * mix(26., 110., night)), halo = exp(-d * 4.2) * (1. - d);
  float light = own.y * (core + .42 * night * halo);
  color = vec4(mix(seed, mix(glow, vec3(1., 1., .86), core), night) * light, light * (1. - night)); // fireflies add their light
}`;

class Swarm {
  constructor(view) {
    const { gl } = view;
    this.view = view;
    this.pass = view.program(LIVING, { vertex: FLYING });
    this.data = new Float32Array(8 * (FLOCK + SPECKS));
    const any = (from, to) => from + (to - from) * Math.random();
    // places are shares of the box they live in, so that they stay there on every screen
    this.birds = Array.from({ length: FLOCK }, (_, n) => ({ x: any(-0.5, -0.1), y: any(0.2, 0.7), u: 0.12, v: 0, beat: any(0, 6), pace: any(0.85, 1.15), size: any(0.75, 1.25), here: 0, rank: n / FLOCK }));
    this.specks = Array.from({ length: SPECKS }, () => ({ x: Math.random(), y: Math.random() ** 0.7, u: 0, v: 0, phase: Math.random(), rate: any(0.17, 0.3), size: any(0.6, 1.4), lit: 0, seed: any(0, 99) }));
    const shape = (this.shape = gl.createVertexArray()), buffer = (this.buffer = gl.createBuffer());
    gl.bindVertexArray(shape);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    for (const n of [0, 1]) { gl.enableVertexAttribArray(n); gl.vertexAttribPointer(n, 4, gl.FLOAT, false, 32, 16 * n); }
    view.made.push(() => { gl.deleteVertexArray(shape); gl.deleteBuffer(buffer); });
  }

  /** The flock roams through its box, turns to where a bird calls and bursts apart at lightning. */
  fly({ gone, calls, level, rain, gust, shine: [spot, glow], width }, tall, corner) {
    const { birds, view } = this, { time } = view, wide = width / tall, many = Math.min(1, 2.2 * level("birds")) * (1 - 0.8 * rain) * (1 - view.night) * view.alive;
    const song = calls.findLast((call) => call.layer.group === "birds" && call.age < 4);
    const goal = song && song.age < 2.5 ? { x: song.at, y: 0.35 + 0.3 * song.seed } : { x: 0.5 + 0.46 * Math.sin(time * 0.13 + 1) * Math.cos(time * 0.047), y: 0.45 + 0.30 * Math.sin(time * 0.19) };
    const near = 0.13, reach = near * near;
    for (const b of birds) {
      b.here += ((b.rank < many ? 1 : 0) - b.here) * Math.min(1, gone / 1.5);
      if (b.here < 0.01) continue;
      let n = 0, x = 0, y = 0, u = 0, v = 0, ax = 0, ay = 0;
      for (const o of birds) {
        if (o === b || o.here < 0.3) continue;
        const dx = (o.x - b.x) * wide, dy = o.y - b.y, far = dx * dx + dy * dy;
        if (far > reach) continue;
        n++; x += dx; y += dy; u += o.u; v += o.v;
        const push = Math.max(0, 1 - far / (reach * 0.12));
        ax -= (push * dx) * 90; ay -= (push * dy) * 90;
      }
      if (n) { ax += 2.2 * (x / n) + 2.6 * (u / n - b.u); ay += 2.2 * (y / n) + 2.6 * (v / n - b.v); }
      const gx = (goal.x - b.x) * wide, gy = goal.y - b.y, far = Math.hypot(gx, gy) + 0.05, will = song ? 0.42 : 0.26;
      ax += (will * gx) / far + 0.10 * gust; ay += (will * gy) / far;
      if (glow > 0.05) { const dx = (b.x - spot) * wide, away = Math.hypot(dx, b.y) + 0.1; ax += (2.5 * glow * dx) / away; ay += (1.2 * glow * (b.y - 0.1)) / away; }
      if (b.y < 0.1) ay += 2 * (0.1 - b.y); else if (b.y > 0.85) ay -= 3 * (b.y - 0.85);
      if (b.x < corner.x && b.y < corner.y) { ax += 1.2; ay += 0.8; } // around the title
      b.u += ax * gone; b.v += ay * gone;
      const speed = Math.hypot(b.u, b.v) || 1e-3, want = Math.min(0.34, Math.max(0.15, speed)) * b.pace;
      b.u *= want / speed; b.v *= (0.985 * want) / speed;
      b.x += (b.u / wide) * gone; b.y += b.v * gone;
      b.beat += gone * (b.v > 0.05 ? 5 : 13) * b.pace; // they glide downwards
    }
  }
  /** Seeds sail with the wind. Fireflies hover low, flash in their own rhythm, and a call makes those around it flash together. */
  drift({ gone, calls, rain, gust, wind, width }, tall) {
    const { night, time } = this.view, wide = width / tall, air = (0.012 + 0.10 * wind + 0.22 * gust) * (1 - 0.75 * night);
    for (const s of this.specks) {
      const a = time * 0.35 + s.seed;
      s.u += ((air + 0.018 * Math.sin(a * 1.7)) - s.u) * Math.min(1, gone * 1.2);
      s.v += ((0.016 * Math.sin(a * 2.3 + 1) + 0.010 * Math.cos(a) - 0.03 * gust * (1 - night)) - s.v) * Math.min(1, gone * 1.2);
      s.x = (((s.x + (s.u / wide) * gone + 0.04) % 1.08) + 1.08) % 1.08 - 0.04;
      s.y += s.v * gone;
      if (s.y < 0.02) s.y = 0.02; else if (s.y > 1) s.y = 1;
      s.phase += gone * s.rate;
      for (const { at, age, seconds, loud } of calls) {
        const off = Math.abs(s.x - at) * wide - age * 0.5; // the signal spreads
        if (age < 1.5 + seconds && Math.abs(off) < 0.07) s.phase += (1 - (s.phase % 1)) * Math.min(1, gone * 9 * (0.5 + loud));
      }
      const t = s.phase % 1; // up quickly, down slowly
      s.lit = (t < 0.06 ? t / 0.06 : Math.exp(-(t - 0.06) * 4.5)) * Math.max(0, 1 - 2.5 * rain) * (1 - 0.6 * Math.min(1, 1.6 * wind));
    }
  }
  /**
   * Move them on and draw them. `sky` and `ground`: top and bottom of the room for birds and for seeds or fireflies, in CSS
   * pixels; `mirror`: a waterline and how clearly it mirrors them; `feather`, `seed` and `glow`: colours; `size`: of a bird.
   */
  draw(frame, { sky: [top, low], ground, mirror: [line, clear] = [0, 0], feather = [0.10, 0.16, 0.18], seed = [1, 0.96, 0.84], glow = [0.78, 0.95, 0.30], size = 11 }) {
    const { view, data, pass: { program, uniforms: u } } = this, { gl, night, title } = view, { width, tall, scale, rain } = frame;
    if (title.right > 0.7 * width) top = Math.min(low - 60, Math.max(top, title.bottom + 12)); // no room beside it
    const room = low - top, corner = { x: (title.right + 24) / width, y: (title.bottom + 16 - top) / room };
    if (!view.calm.matches) { this.fly(frame, room, corner); this.drift(frame, ground[1] - ground[0]); }
    let n = 0;
    const put = (...values) => data.set(values, 8 * n++), small = Math.min(1, 0.55 + width / 2400);
    for (const b of this.birds) {
      const far = 0.7 + 0.6 * b.y; // the higher the farther
      const inside = Math.min(corner.x - b.x, (corner.y - b.y) * room / width), shown = b.here * Math.min(1, Math.max(0, 1 - 30 * inside)); // behind the title they vanish
      put(b.x * width, top + b.y * room, size * 1.6 * small * b.size * far, Math.max(-0.5, Math.min(0.5, b.v * 2 * Math.sign(b.u))), 0.25 + 0.75 * Math.sin(b.beat), shown * (0.55 + 0.35 * b.y) * (1 - night), 1, 1 + 0.5 * (1 - b.y));
    }
    for (const s of this.specks) {
      const near = 0.4 + 0.6 * s.y, bright = 0.45 + 0.35 * Math.sin(s.seed * 7 + view.time * 1.3);
      put(s.x * width, ground[0] + s.y * (ground[1] - ground[0]), (night > 0.5 ? 54 : 7) * small * s.size * near, 0, 0, night > 0.5 ? s.lit * (2 * night - 1) : bright * (1 - 2 * night) * (1 - rain) * 0.8, 0, 1);
    }
    gl.useProgram(program);
    gl.uniform3f(u.screen, width, tall, scale);
    gl.uniform1f(u.night, night > 0.5 ? 1 : 0);
    for (const [name, value] of Object.entries({ feather, seed, glow })) gl.uniform3f(u[name], ...value);
    gl.bindVertexArray(this.shape);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const mirrored of clear > 0.01 ? [1, 0] : [0]) {
      gl.uniform3f(u.mirror, line, clear, mirrored);
      gl.drawArrays(gl.POINTS, 0, n);
    }
    gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ZERO);
  }
}
