// Live playback: a worker computes the sound ahead of time and the audio thread only copies it. Slow phones need
// the reserve, because a single block can take longer than the audio thread is allowed to wait.
const CHUNK = 4 * HOP;

if (typeof registerProcessor !== "undefined") {
  registerProcessor("nature", class extends AudioWorkletProcessor {
    constructor() {
      super();
      Object.assign(this, { queue: [], at: 0, coming: 0, filling: true, reserve: 0.4, sum: [0, 0], count: 0 });
      this.port.onmessage = ({ data }) => {
        if (data.worker) {
          this.worker = data.worker;
          this.worker.onmessage = ({ data: chunk }) => { this.coming--; this.queue.push(chunk); };
        }
        if (data.reserve) this.keep(data.reserve);
        if (data.flush) { this.queue = []; this.at = 0; this.filling = true; }
      };
    }
    /** Hold `seconds` of sound; what is too much gets cut out with a crossfade, so that sliders act quickly again. */
    keep(seconds) {
      this.reserve = seconds;
      const { queue } = this, last = Math.ceil((seconds * sampleRate) / CHUNK) - 1;
      if (queue.length <= last + 1) return;
      const next = queue.at(-1);
      queue[last] = queue[last].map((v, i) => {
        const share = ((i % CHUNK) / CHUNK) * (Math.PI / 2);
        return v * Math.cos(share) + next[i] * Math.sin(share);
      });
      queue.length = last + 1;
    }
    process(_, [output]) {
      const { queue } = this, wanted = Math.ceil((this.reserve * sampleRate) / CHUNK);
      for (; this.worker && queue.length + this.coming < wanted; this.coming++) this.worker.postMessage(0);
      if (this.filling && queue.length < Math.min(wanted, 12)) return true;
      this.filling = false;
      const size = output[0].length, chunk = queue[0];
      for (let ch = 0; ch < 2; ch++) {
        const from = ch * CHUNK + this.at;
        output[ch].set(chunk.subarray(from, from + size));
        for (let i = from; i < from + size; i++) this.sum[ch] += chunk[i] * chunk[i];
      }
      if ((this.count += size) >= 8192) { // about five times a second
        this.port.postMessage({ levels: this.sum.map((s) => Math.min(1, 3 * Math.sqrt(s / this.count))) });
        this.sum = [0, 0];
        this.count = 0;
      }
      if ((this.at += size) < CHUNK) return true;
      this.at = 0;
      queue.shift();
      if (!queue.length) { // ran dry: collect a bigger reserve
        this.filling = true;
        this.reserve = Math.min(6, 2 * this.reserve);
        this.port.postMessage({ dry: this.reserve });
      }
      return true;
    }
  });
}

/** Runs in the worker: a chunk of sound for every message on `port`; settings arrive as normal messages. */
function live({ port, rate }) {
  const mixer = new Mixer(new Engine(MODEL, rate));
  self.onmessage = ({ data }) => mixer.update(data);
  port.onmessage = () => {
    const chunk = new Float32Array(2 * CHUNK); // left samples followed by right samples
    for (let i = 0; i < CHUNK; i += HOP) {
      const block = mixer.next();
      chunk.set(block[0], i);
      chunk.set(block[1], CHUNK + i);
      if (mixer.moved) self.postMessage({ values: mixer.values, path: mixer.path });
    }
    port.postMessage(chunk, [chunk.buffer]);
  };
}
