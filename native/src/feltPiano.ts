// feltPiano: offline-render port of the PWA's Web Audio felt-piano
// synth (pwa/src/lib/feltPiano.ts). A score is data:
//   { voice: 'felt', room: 0.58, notes: [{n, t, d, v}, ...] }
// n = MIDI note, t = start seconds, d = duration seconds, v = velocity.
//
// Native has no Web Audio, so the same signal chain is rendered to a
// stereo WAV in JS and played by the StarlogNative audio module:
// - partials (felt: sine 1 / sine 0.18 / triangle 0.06, detune
//   -2/+1.4/+2.8 cents; non-felt: triangle 0.76 / sine 0.24 / sine 0.1)
// - per-note lowpass sweeping exponentially (felt 1650→620Hz,
//   non-felt 3000→1100Hz) via RBJ biquad, coefficients updated per
//   sample block
// - gain envelope: exponential attack (felt 28ms, else 12ms) to
//   velocity, exponential decay to 0.0001 at note end
// - felt hammer noise: 45ms decaying noise through an 850Hz lowpass
//   at velocity*0.11, straight to master (bypasses note filter)
// - master 0.52 → dry (0.96 - room*0.22) + convolver wet
//   (0.08 + room*0.25); impulse is stereo decaying noise, 2.45s,
//   decay 2.9 — convolved via FFT (exact convolution, not Schroeder)
// Noise uses a seeded PRNG so renders are deterministic and cacheable.
import {AstryxFiles} from '@astryxdesign/react-native/storage';

export interface ScoreNote {
  n: number;
  t: number;
  d: number;
  v: number;
}

export interface ScoreData {
  voice?: string;
  room?: number;
  notes: ScoreNote[];
}

const SAMPLE_RATE = 44100;

/** Total sounding time of a score in ms (for display). */
export function scoreDurationMs(score: ScoreData): number {
  if (!score.notes || score.notes.length === 0) return 0;
  return Math.round(Math.max(...score.notes.map(n => n.t + n.d)) * 1000);
}

function midiFreq(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

/** Deterministic PRNG (mulberry32) for noise + impulse. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** RBJ lowpass biquad, Q=1 (Web Audio BiquadFilter default). */
class Lowpass {
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;

  setFreq(freq: number) {
    const w = (2 * Math.PI * freq) / SAMPLE_RATE;
    const alpha = Math.sin(w) / (2 * 1); // Q = 1
    const cos = Math.cos(w);
    const a0 = 1 + alpha;
    this.b0 = ((1 - cos) / 2) / a0;
    this.b1 = (1 - cos) / a0;
    this.b2 = this.b0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  process(x: number): number {
    const y =
      this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 -
      this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

function triangle(phase: number): number {
  // phase in cycles; Web Audio triangle starts at 0 rising.
  const p = phase - Math.floor(phase);
  return p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
}

/** Render one note into the mono master bus. */
function renderNote(
  bus: Float32Array,
  note: ScoreNote,
  voice: string,
  rand: () => number,
) {
  const felt = voice === 'felt';
  const start = Math.floor(note.t * SAMPLE_RATE);
  const durSamples = Math.floor(note.d * SAMPLE_RATE);
  const tailSamples = Math.floor(0.08 * SAMPLE_RATE); // osc stop +0.08
  const total = Math.min(durSamples + tailSamples, bus.length - start);
  if (total <= 0) return;
  const velocity = Math.min(1, note.v);
  const attack = felt ? 0.028 : 0.012;
  const peak = Math.max(0.008, velocity);
  const f0 = felt ? 1650 : 3000;
  const f1 = felt ? 620 : 1100;
  const partials: Array<[number, 'sine' | 'triangle', number]> = felt
    ? [
        [1, 'sine', 1],
        [2, 'sine', 0.18],
        [3, 'triangle', 0.06],
      ]
    : [
        [1, 'triangle', 0.76],
        [2, 'sine', 0.24],
        [3, 'sine', 0.1],
      ];
  const freqs = partials.map(([mult], idx) => {
    const detuneCents = idx === 0 ? -2 : idx * 1.4;
    return midiFreq(note.n) * mult * Math.pow(2, detuneCents / 1200);
  });
  const filter = new Lowpass();
  const block = 32;
  for (let i = 0; i < total; i++) {
    if (i % block === 0) {
      const t = i / SAMPLE_RATE;
      const frac = Math.min(1, t / note.d);
      filter.setFreq(f0 * Math.pow(f1 / f0, frac));
    }
    const t = i / SAMPLE_RATE;
    // Exponential envelope: attack to peak, decay to 0.0001 at duration.
    let env: number;
    if (t < attack) {
      env = 0.0001 * Math.pow(peak / 0.0001, t / attack);
    } else if (t < note.d) {
      env = peak * Math.pow(0.0001 / peak, (t - attack) / (note.d - attack));
    } else {
      env = 0.0001;
    }
    let s = 0;
    for (let p = 0; p < partials.length; p++) {
      const phase = freqs[p] * t;
      const wave =
        partials[p][1] === 'sine'
          ? Math.sin(2 * Math.PI * phase)
          : triangle(phase);
      s += wave * partials[p][2];
    }
    bus[start + i] += filter.process(s * env);
  }
  if (felt) {
    const noiseLen = Math.floor(SAMPLE_RATE * 0.045);
    const nf = new Lowpass();
    nf.setFreq(850);
    const ng = velocity * 0.11;
    const n = Math.min(noiseLen, bus.length - start);
    for (let i = 0; i < n; i++) {
      const noise = (rand() * 2 - 1) * (1 - i / noiseLen);
      bus[start + i] += nf.process(noise) * ng;
    }
  }
}

/** Iterative radix-2 FFT (in-place, complex arrays). */
function fft(re: Float64Array, im: Float64Array, invert: boolean) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((invert ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1;
      let cwi = 0;
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j];
        const ui = im[i + j];
        const vr = re[i + j + len / 2] * cwr - im[i + j + len / 2] * cwi;
        const vi = re[i + j + len / 2] * cwi + im[i + j + len / 2] * cwr;
        re[i + j] = ur + vr;
        im[i + j] = ui + vi;
        re[i + j + len / 2] = ur - vr;
        im[i + j + len / 2] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nwr;
      }
    }
  }
  if (invert) {
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
  }
}

function convolve(signal: Float32Array, impulse: Float32Array): Float32Array {
  let size = 1;
  while (size < signal.length + impulse.length) size <<= 1;
  const sr = new Float64Array(size);
  const si = new Float64Array(size);
  const ir = new Float64Array(size);
  const ii = new Float64Array(size);
  sr.set(signal);
  ir.set(impulse);
  fft(sr, si, false);
  fft(ir, ii, false);
  for (let i = 0; i < size; i++) {
    const r = sr[i] * ir[i] - si[i] * ii[i];
    const im = sr[i] * ii[i] + si[i] * ir[i];
    sr[i] = r;
    si[i] = im;
  }
  fft(sr, si, true);
  return Float32Array.from(sr.subarray(0, signal.length));
}

function makeImpulse(rand: () => number): Float32Array {
  const len = Math.floor(SAMPLE_RATE * 2.45);
  const out = new Float32Array(len);
  let power = 0;
  for (let i = 0; i < len; i++) {
    out[i] = (rand() * 2 - 1) * Math.pow(1 - i / len, 2.9);
    power += out[i] * out[i];
  }
  // Web Audio ConvolverNode.normalize defaults to true: equal-power
  // normalization scales the impulse by 1/sqrt(sum of squares).
  const scale = power > 0 ? 1 / Math.sqrt(power) : 1;
  for (let i = 0; i < len; i++) out[i] *= scale;
  return out;
}

/** Render a score to interleaved stereo samples. */
export function renderScore(score: ScoreData): {
  left: Float32Array;
  right: Float32Array;
} | null {
  if (!score.notes || score.notes.length === 0) return null;
  const room = score.room ?? 0.58;
  const voice = score.voice ?? 'felt';
  const endTime = Math.max(...score.notes.map(n => n.t + n.d)) + 1.2;
  const length = Math.ceil((endTime + 0.2) * SAMPLE_RATE);
  const bus = new Float32Array(length);
  const rand = rng(0x57a2109);
  for (const n of score.notes) {
    if (n.d <= 0 || n.v <= 0) continue;
    renderNote(bus, n, voice, rand);
  }
  // Master gain, then dry/wet split like the Web Audio graph.
  const master = 0.52;
  const dryGain = 0.96 - room * 0.22;
  const wetGain = 0.08 + room * 0.25;
  for (let i = 0; i < length; i++) bus[i] *= master;
  const wetL = convolve(bus, makeImpulse(rand));
  const wetR = convolve(bus, makeImpulse(rand));
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    left[i] = bus[i] * dryGain + wetL[i] * wetGain;
    right[i] = bus[i] * dryGain + wetR[i] * wetGain;
  }
  return {left, right};
}

function encodeWav(left: Float32Array, right: Float32Array): Uint8Array {
  const frames = left.length;
  const bytes = new Uint8Array(44 + frames * 4);
  const view = new DataView(bytes.buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + frames * 4, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // stereo
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, frames * 4, true);
  for (let i = 0; i < frames; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(44 + i * 4, Math.round(l * 32767), true);
    view.setInt16(44 + i * 4 + 2, Math.round(r * 32767), true);
  }
  return bytes;
}

function scoreHash(score: ScoreData): string {
  const s = JSON.stringify(score);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    h1 = Math.imul(h1 ^ s.charCodeAt(i), 0x01000193);
    h2 = Math.imul(h2 + s.charCodeAt(i), 31);
  }
  return `${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`;
}

/**
 * Render (or reuse the cached render of) a score as a WAV in the cache
 * directory. Returns the file URI, or null for an empty score.
 */
declare const btoa: (data: string) => string;

function base64(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

export async function scoreWavUri(score: ScoreData): Promise<string | null> {
  const name = `starlog-score-${scoreHash(score)}.wav`;
  const existing = await AstryxFiles.read(name, {encoding: 'base64'});
  if (existing.ok && existing.data && existing.uri) return existing.uri;
  const rendered = renderScore(score);
  if (!rendered) return null;
  const written = await AstryxFiles.write(
    name,
    base64(encodeWav(rendered.left, rendered.right)),
    {encoding: 'base64'},
  );
  return written.ok ? written.uri : null;
}
