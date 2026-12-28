// Runs in a worker: renders a mix faster than real time into an Ogg Opus file, or WAV where the browser can't encode Opus.
if (typeof WorkerGlobalScope !== "undefined") {
  const RATE = 48000, FADE = 3; // Opus always runs at 48 kHz; seconds of fade at both ends

  self.onmessage = ({ data }) => data.port ? live(data) : record(data).catch((error) => self.postMessage({ error: String(error) }));

  async function record({ mix, minutes }) {
    const config = { codec: "opus", sampleRate: RATE, numberOfChannels: 2, bitrate: 128000 };
    const opus = typeof AudioEncoder !== "undefined" && (await AudioEncoder.isConfigSupported(config)).supported;
    const total = minutes * 60 * RATE, sink = opus ? new OpusFile(config) : new WavFile(total);
    const mixer = new Mixer(new Engine(MODEL, RATE));
    mixer.update(mix);
    let percent = 0;
    for (let at = 0; at < total;) {
      // one second at a time, as left samples followed by right samples
      const size = Math.min(RATE, total - at), planes = new Float32Array(2 * size);
      for (let i = 0; i < size; i += HOP) {
        const block = mixer.next(), count = Math.min(HOP, size - i);
        for (let ch = 0; ch < 2; ch++) planes.set(block[ch].subarray(0, count), ch * size + i);
      }
      if (at < FADE * RATE || at + size > total - FADE * RATE) {
        for (let i = 0; i < size; i++) {
          const gain = smoothstep(clamp(Math.min(at + i, total - at - i) / (FADE * RATE), 0, 1));
          planes[i] *= gain;
          planes[size + i] *= gain;
        }
      }
      await sink.add(planes, at);
      at += size;
      if (Math.floor((100 * at) / total) > percent) self.postMessage({ percent: (percent = Math.floor((100 * at) / total)) });
    }
    self.postMessage({ blob: await sink.finish() });
  }

  class WavFile {
    constructor(frames) {
      const bytes = frames * 4, head = new DataView(new ArrayBuffer(44));
      const text = (at, s) => [...s].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)));
      text(0, "RIFF"); head.setUint32(4, 36 + bytes, true); text(8, "WAVEfmt "); head.setUint32(16, 16, true);
      head.setUint16(20, 1, true); head.setUint16(22, 2, true); head.setUint32(24, RATE, true); head.setUint32(28, 4 * RATE, true);
      head.setUint16(32, 4, true); head.setUint16(34, 16, true); text(36, "data"); head.setUint32(40, bytes, true);
      this.parts = [new Blob([head])];
    }
    add(planes) {
      const size = planes.length / 2, pcm = new Int16Array(2 * size);
      for (let i = 0; i < size; i++) { pcm[2 * i] = 32767 * planes[i]; pcm[2 * i + 1] = 32767 * planes[size + i]; }
      this.parts.push(new Blob([pcm])); // a Blob can live on disk, an array can't
    }
    finish() { return new Blob(this.parts, { type: "audio/wav" }); }
  }

  /** Ogg container (RFC 3533) around the browser's own Opus encoder (RFC 7845). */
  class OpusFile {
    constructor(config) {
      Object.assign(this, { pages: [], packets: [], lacing: 0, samples: 0, number: 0, serial: (Math.random() * 2 ** 32) >>> 0 });
      this.encoder = new AudioEncoder({ output: (chunk, meta) => this.packet(chunk, meta), error: (e) => { this.failure = e; } });
      this.encoder.configure(config);
    }
    async add(planes, at) {
      const numberOfFrames = planes.length / 2;
      const data = new AudioData({ format: "f32-planar", sampleRate: RATE, numberOfChannels: 2, numberOfFrames, timestamp: Math.round((1e6 * at) / RATE), data: planes });
      this.encoder.encode(data);
      data.close();
      while (this.encoder.encodeQueueSize > 4 && !this.failure) await new Promise((done) => setTimeout(done, 2));
      if (this.failure) throw this.failure;
    }
    packet(chunk, meta) {
      if (!this.pages.length) this.header(meta?.decoderConfig?.description);
      const bytes = new Uint8Array(chunk.byteLength), lacing = Math.floor(bytes.length / 255) + 1;
      chunk.copyTo(bytes);
      if (this.packets.length === 50 || this.lacing + lacing > 255) this.page(0, this.samples);
      this.packets.push(bytes);
      this.lacing += lacing;
      this.samples += Math.round(((chunk.duration ?? 20000) * RATE) / 1e6);
    }
    header(description) {
      const text = (s) => [...s].map((c) => c.charCodeAt(0));
      // version 1, 2 channels, 312 samples of encoder delay, 48 kHz
      const fallback = Uint8Array.from([...text("OpusHead"), 1, 2, 56, 1, 128, 187, 0, 0, 0, 0, 0]);
      this.packets = [description ? new Uint8Array(description.buffer ?? description, description.byteOffset ?? 0, description.byteLength) : fallback];
      this.page(2, 0);
      this.packets = [Uint8Array.from([...text("OpusTags"), 6, 0, 0, 0, ...text("nature"), 0, 0, 0, 0])];
      this.page(0, 0);
    }
    /** Write the waiting packets as one page; flags: 2 starts the stream, 4 ends it. */
    page(flags, samples) {
      const lacing = this.packets.flatMap((p) => [...Array(Math.floor(p.length / 255)).fill(255), p.length % 255]);
      const page = new Uint8Array(27 + lacing.length + this.packets.reduce((sum, p) => sum + p.length, 0)), view = new DataView(page.buffer);
      page.set([79, 103, 103, 83, 0, flags]); // "OggS"
      view.setBigUint64(6, BigInt(samples), true);
      view.setUint32(14, this.serial, true);
      view.setUint32(18, this.number++, true);
      page[26] = lacing.length;
      page.set(lacing, 27);
      let at = 27 + lacing.length;
      for (const p of this.packets) { page.set(p, at); at += p.length; }
      let crc = 0;
      for (const byte of page) crc = (crc << 8) ^ CRC[(crc >>> 24) ^ byte];
      view.setUint32(22, crc >>> 0, true);
      this.pages.push(page);
      this.packets = [];
      this.lacing = 0;
    }
    async finish() {
      await this.encoder.flush();
      if (this.failure) throw this.failure;
      this.page(4, this.samples);
      return new Blob(this.pages, { type: "audio/ogg; codecs=opus" });
    }
  }

  const CRC = Int32Array.from({ length: 256 }, (_, n) => {
    let c = n << 24;
    for (let bit = 0; bit < 8; bit++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
    return c;
  });
}
