// Neurons that fire by the Hodgkin-Huxley equations (1952): sodium, potassium and leak
// currents through the membrane, with gates that open and close with voltage.
// Signals reach the next neuron after a conduction delay and open synapses there.

const GNA = 120, GK = 36, GL = .3, ENA = 50, EK = -77, EL = -54.387, ESYN = 0;  // mS/cm², mV
const STEP = .025, TAU = 4;                                                     // ms
export const SLOW = 40;                                                         // times slower than life

// Gate rates for every voltage from -100 to 80 mV, worked out once.
const N = 1801, am = new Float64Array(N), bm = am.slice(), ah = am.slice(), bh = am.slice(), an = am.slice(), bn = am.slice();
for (let i = 0; i < N; i++) {
  const v = -100 + i / 10 + 1e-7;
  am[i] = .1 * (v + 40) / (1 - Math.exp(-(v + 40) / 10)); bm[i] = 4 * Math.exp(-(v + 65) / 18);
  ah[i] = .07 * Math.exp(-(v + 65) / 20); bh[i] = 1 / (1 + Math.exp(-(v + 35) / 10));
  an[i] = .01 * (v + 55) / (1 - Math.exp(-(v + 55) / 10)); bn[i] = .125 * Math.exp(-(v + 65) / 80);
}

export class Network {
  // wires: [{ from, to, weight, delay }]; weight is the synapse's peak conductance.
  constructor(count, wires) {
    const arr = x => new Float64Array(count).fill(x);
    this.v = arr(-65); this.m = arr(.0529); this.h = arr(.5961); this.n = arr(.3177);
    this.g = arr(0); this.push = arr(0); this.fired = arr(-1e9);
    this.wires = wires; this.time = 0; this.left = 0; this.queue = [];
    this.out = Array.from({ length: count }, () => []);
    wires.forEach((w, i) => { w.start = -1e9; this.out[w.from].push(i); });
    this.onFire = null; this.onStep = null;
  }
  // A short pulse of current, enough to make one spike.
  stimulate(i) { this.push[i] = 1.2; }
  run(ms) {
    this.left = Math.min(this.left + ms, 3);
    for (; this.left >= STEP; this.left -= STEP) this.step();
  }
  step() {
    const { v, m, h, n, g, push } = this, fade = Math.exp(-STEP / TAU), t = this.time += STEP;
    while (this.queue.length && this.queue[0].at <= t) { const q = this.queue.shift(); g[q.to] += q.weight; }
    for (let i = 0; i < v.length; i++) {
      const V = v[i], k = Math.max(0, Math.min(N - 1, (V + 100) * 10 | 0));
      const cur = push[i] > 0 ? (push[i] -= STEP, 22) : 0;
      const dv = cur - GNA * m[i] ** 3 * h[i] * (V - ENA) - GK * n[i] ** 4 * (V - EK) - GL * (V - EL) - g[i] * (V - ESYN);
      m[i] += STEP * (am[k] * (1 - m[i]) - bm[k] * m[i]);
      h[i] += STEP * (ah[k] * (1 - h[i]) - bh[k] * h[i]);
      n[i] += STEP * (an[k] * (1 - n[i]) - bn[k] * n[i]);
      v[i] = V + STEP * dv; g[i] *= fade;
      if (V < 0 && v[i] >= 0 && t - this.fired[i] > 3) this.fire(i, t);
    }
    this.onStep?.(t);
  }
  fire(i, t) {
    this.fired[i] = t; this.onFire?.(i);
    for (const k of this.out[i]) {
      const w = this.wires[k]; w.start = t;
      const q = { at: t + w.delay, to: w.to, weight: w.weight }; let j = this.queue.length;
      while (j && this.queue[j - 1].at > q.at) j--;
      this.queue.splice(j, 0, q);
    }
  }
}
