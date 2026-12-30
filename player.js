// Live playback: a worker computes the sound ahead of time and the audio thread only copies it. Slow phones need
// the reserve, because a single block can take longer than the audio thread is allowed to wait.
const CHUNK = 4 * HOP;
const START = 8; // chunks to wait for before playing; phones take four of them at once
const AT_ONCE = 18; // chunks requested right away; a bigger reserve only builds up while playing

if (typeof registerProcessor !== "undefined") {
  registerProcessor("nature", class extends AudioWorkletProcessor {
    constructor() {
      super();
      Object.assign(this, { queue: [], at: 0, coming: 0, filling: true, reserve: 0.4, ahead: AT_ONCE });
      this.port.onmessage = ({ data }) => {
        if (data.worker) {
          this.worker = data.worker;
          this.worker.onmessage = ({ data: chunk }) => { this.coming--; this.queue.push(chunk); };
        }
        if (data.reserve) this.keep(data.reserve);
        if ("watch" in data) this.watch = data.watch;
        if (data.flush) { this.queue = []; this.at = 0; this.filling = true; this.started = false; }
      };
    }
    /** Hold `seconds` of sound; what is too much gets cut out with a crossfade, so that sliders act quickly again. */
    keep(seconds) {
      this.reserve = seconds;
      this.ahead = AT_ONCE;
      const { queue } = this, last = Math.ceil((seconds * sampleRate) / CHUNK) - 1;
      if (queue.length <= last + 1) return;
      const { sound } = queue[last], next = queue.at(-1).sound;
      for (let i = 0; i < 2 * CHUNK; i++) {
        const share = ((i % CHUNK) / CHUNK) * (Math.PI / 2);
        sound[i] = sound[i] * Math.cos(share) + next[i] * Math.sin(share);
      }
      queue.length = last + 1;
    }
    process(_, [output]) {
      const { queue } = this, wanted = Math.min(Math.ceil((this.reserve * sampleRate) / CHUNK), Math.floor(this.ahead));
      for (; this.worker && queue.length + this.coming < wanted; this.coming++) this.worker.postMessage(0);
      if (this.filling && queue.length < Math.min(wanted, this.started ? 12 : START)) return true; // a click on play should be heard soon
      this.filling = false;
      this.started = true;
      const size = output[0].length, { sound, flashes, calls, places, weather } = queue[0];
      if (this.at === 0 && this.watch) { // picture and sound leave together
        for (const flash of flashes) this.port.postMessage({ flash });
        if (calls.length || places) this.port.postMessage({ calls, places });
      }
      for (let ch = 0; ch < 2; ch++) output[ch].set(sound.subarray(ch * CHUNK + this.at, ch * CHUNK + this.at + size));
      if ((this.at += size) < CHUNK) return true;
      this.at = 0;
      this.ahead += 0.5;
      queue.shift();
      if (this.watch && sound.length > 2 * CHUNK) this.port.postMessage({ played: sound, from: 2 * CHUNK, weather }, [sound.buffer]);
      if (!queue.length) { // ran dry: collect a bigger reserve
        this.filling = true;
        this.reserve = Math.min(6, 2 * this.reserve);
        this.port.postMessage({ dry: this.reserve });
      }
      return true;
    }
  });
}

/**
 * Runs in the worker: a chunk of sound for every message on `port`; settings arrive as normal messages. While someone
 * watches, the profiles of all layers follow the samples, so that they are shown when the sound is played.
 */
function live({ port, rate }) {
  const mixer = new Mixer(new Engine(MODEL, rate));
  const { engine } = mixer, layers = Object.keys(engine.profile).length;
  let age = 0; // seconds since the places were last sent
  self.onmessage = ({ data }) => {
    if ("watch" in data) engine.watched = data.watch;
    else mixer.update(data);
    age = 1;
  };
  port.onmessage = () => {
    const { watched } = engine, chunk = new Float32Array(2 * CHUNK + (watched ? layers * POINTS : 0)); // left samples followed by right samples
    for (let i = 0; i < CHUNK; i += HOP) {
      const block = mixer.next();
      chunk.set(block[0], i);
      chunk.set(block[1], CHUNK + i);
      if (mixer.moved) self.postMessage({ values: mixer.values, path: mixer.path });
    }
    if (watched) chunk.set(engine.look(CHUNK / HOP), 2 * CHUNK);
    const moved = watched && (age += CHUNK / rate) >= (engine.volume.bees > AUDIBLE ? 0.15 : 1); // everything rests, only the bumblebee flies about
    if (moved) age = 0;
    port.postMessage({ sound: chunk, flashes: engine.flashes.splice(0), calls: engine.calls.splice(0), places: moved ? engine.places() : undefined, weather: engine.weather }, [chunk.buffer]);
  };
}
