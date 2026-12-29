// Plays a track by composing it live with the Web Audio API.
// The same track always sounds the same, because every choice comes from its seed.
const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
};
const CHORDS = [[0, 5, 3, 4], [0, 3, 5, 4], [0, 4, 5, 3], [5, 3, 0, 4]];
const LOOKAHEAD = 1.6; // long enough to survive slowed-down timers in background tabs

function random(seed, n) {
  let t = (seed + n * 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export class Synth {
  track = null;
  playing = false;
  onend = () => {};
  #ctx; #master; #noise; #bus; #timer;
  #offset = 0; #startedAt = 0; #nextStep = 0; #volume = 0.7;

  get position() {
    if (!this.track) return 0;
    const at = this.#bus ? this.#offset + Math.max(0, this.#ctx.currentTime - this.#startedAt) : this.#offset;
    return Math.min(at, this.track.seconds);
  }
  set volume(v) {
    this.#volume = v;
    if (this.#master) this.#master.gain.value = v * v;
  }
  load(track) {
    this.pause();
    this.track = track;
    this.#offset = 0;
  }
  async play() {
    if (this.playing || !this.track) return;
    this.#setup();
    this.playing = true;
    await this.#ctx.resume();
    if (this.playing && !this.#bus) this.#start();
  }
  pause() {
    this.#offset = this.position;
    this.playing = false;
    this.#stopBus();
  }
  seek(seconds) {
    const resume = this.playing;
    this.#stopBus();
    this.#offset = Math.max(0, Math.min(seconds, this.track?.seconds ?? 0));
    if (resume) this.#start();
  }

  #setup() {
    if (this.#ctx) return;
    this.#ctx = new AudioContext();
    this.#master = this.#ctx.createGain();
    this.volume = this.#volume;
    this.#master.connect(this.#ctx.createDynamicsCompressor()).connect(this.#ctx.destination);
    this.#noise = this.#ctx.createBuffer(1, this.#ctx.sampleRate * 0.2, this.#ctx.sampleRate);
    const data = this.#noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  #start() {
    this.#bus = this.#ctx.createGain();
    this.#bus.connect(this.#master);
    this.#startedAt = this.#ctx.currentTime + 0.05;
    this.#nextStep = Math.ceil(this.#offset / this.#stepLength);
    this.#timer = setInterval(() => this.#tick(), 200);
    this.#tick();
  }
  // Notes already scheduled go silent with their bus.
  #stopBus() {
    clearInterval(this.#timer);
    const bus = this.#bus;
    this.#bus = null;
    if (!bus) return;
    bus.gain.setTargetAtTime(0, this.#ctx.currentTime, 0.015);
    setTimeout(() => bus.disconnect(), 150);
  }
  get #stepLength() { return 30 / this.track.bpm; } // eighth notes
  #tick() {
    if (this.position >= this.track.seconds) {
      this.pause();
      return this.onend();
    }
    const until = Math.min(this.position + LOOKAHEAD, this.track.seconds - 0.5);
    while (this.#nextStep * this.#stepLength < until) {
      const at = this.#startedAt + this.#nextStep * this.#stepLength - this.#offset;
      this.#playStep(this.#nextStep++, Math.max(at, this.#ctx.currentTime));
    }
  }

  #playStep(step, at) {
    const { seed, root, scale, wave, beat } = this.track;
    const length = this.#stepLength;
    const progression = CHORDS[seed % CHORDS.length];
    const degree = progression[Math.floor(step / 8) % 4];
    const pitch = (d) => root + SCALES[scale][d % 7] + 12 * Math.floor(d / 7);
    const soft = wave === "sine" || wave === "triangle" ? 1 : 0.45;

    if (step % 8 === 0)
      for (const d of [0, 2, 4]) this.#note(pitch(degree + d) + 12, at, length * 8, "triangle", 0.07, length * 1.5);
    if (step % 4 === 0 || (beat === 2 && step % 2 === 1))
      this.#note(pitch(degree) - 12, at, length * (beat ? 1.4 : 3.5), wave === "sine" ? "sine" : "triangle", 0.26, 0.01);

    // The melody repeats every four bars and gets a variation in the second half.
    const cell = (step % 32) + (Math.floor(step / 64) % 2 && step % 32 > 23 ? 100 : 0);
    if (step >= 16 && random(seed, cell) < 0.5) {
      const jump = [0, 2, 4, 5, 7][Math.floor(random(seed, cell + 500) * 5)];
      this.#note(pitch(degree + jump) + 24, at, length * 1.8, wave, 0.12 * soft, 0.01);
    }
    if (beat && step >= 32) {
      if (step % 4 === 0) this.#kick(at);
      if (step % 2 === 1) this.#hiss(at, 0.04, 7000, 0.05);
      if (beat === 2 && step % 8 === 4) this.#hiss(at, 0.14, 1800, 0.12);
    }
  }
  #note(midi, at, duration, type, level, attack) {
    const osc = this.#ctx.createOscillator();
    const filter = this.#ctx.createBiquadFilter();
    const gain = this.#ctx.createGain();
    osc.type = type;
    osc.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    filter.frequency.value = 1800;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0008, at + attack + duration);
    osc.connect(filter).connect(gain).connect(this.#bus);
    osc.start(at);
    osc.stop(at + attack + duration + 0.05);
  }
  #kick(at) {
    const osc = this.#ctx.createOscillator();
    const gain = this.#ctx.createGain();
    osc.frequency.setValueAtTime(120, at);
    osc.frequency.exponentialRampToValueAtTime(42, at + 0.12);
    gain.gain.setValueAtTime(0.4, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.25);
    osc.connect(gain).connect(this.#bus);
    osc.start(at);
    osc.stop(at + 0.3);
  }
  #hiss(at, duration, frequency, level) {
    const source = this.#ctx.createBufferSource();
    const filter = this.#ctx.createBiquadFilter();
    const gain = this.#ctx.createGain();
    source.buffer = this.#noise;
    filter.type = "highpass";
    filter.frequency.value = frequency;
    gain.gain.setValueAtTime(level, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    source.connect(filter).connect(gain).connect(this.#bus);
    source.start(at);
    source.stop(at + duration);
  }
}
