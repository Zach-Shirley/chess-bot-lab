// Learning. Show the net a position, compare its guess with the target, and nudge every weight that was
// involved a tiny amount in the direction that would have made the guess better. Repeat millions of times.

import { INPUTS, inputOf, sigmoid } from './net.js';
import { kernels } from './kernels.js';

// One remembered position is 40 bytes: 32 for the board (half a byte per square, seen by the player to
// move), then the target (what the net should have said), the real result, and the move number.
export const REC = 40;

export function writeBoard(b, bytes, at) {
  for (let i = 0; i < 32; i++) bytes[at + i] = 0;
  const flip = b.side ? 56 : 0;
  for (let c = 0; c < 2; c++) for (let i = c * 16; i < c * 16 + b.count[c]; i++) {
    const s = b.list[i], q = ((s + (s & 7)) >> 1) ^ flip, code = (b.sq[s] & 7) | (c === b.side ? 0 : 8);
    bytes[at + (q >> 1)] |= q & 1 ? code << 4 : code;
  }
}

/** Fill mine[] and theirs[] with the switches this position turns on; returns how many. */
export function readInputs(bytes, at, mine, theirs) {
  let n = 0;
  for (let i = 0; i < 32; i++) {
    const x = bytes[at + i];
    if (!x) continue;
    for (let k = 0; k < 2; k++) {
      const p = k ? x >> 4 : x & 15;
      if (!p) continue;
      const q = i * 2 + k, t = ((p & 7) - 1) * 64;
      mine[n] = (p & 8 ? 384 : 0) + t + q; theirs[n++] = (p & 8 ? 0 : 384) + t + (q ^ 56);
    }
  }
  return n;
}

export class Learner {
  constructor(net) {
    const h = this.h = net.h, k = this.k = kernels(net.size * 4 + 12 * h * 4 + h * 8 + 512);
    const four = n => ({ w: k.floats(n), g: k.floats(n), m: k.floats(n), v: k.floats(n) });
    this.parts = [four(INPUTS * h), four(h), four(h * 2), four(4), four(12 * h)];   // the last holds lessons shared by all 64 squares of a piece
    this.x = k.floats(h * 2); this.e = k.floats(h * 2);
    this.steps = 0; this.mine = new Int32Array(32); this.theirs = new Int32Array(32);
    this.load(net);
  }
  load(net) { net.parts.forEach((a, i) => this.parts[i].w.set(a)); }
  save(net) { net.parts.forEach((a, i) => a.set(this.parts[i].w.subarray(0, a.length))); return net; }

  /** The net's guess (0..1) for the inputs now in mine/theirs. */
  guess(n) {
    const { k, h, x, mine, theirs } = this, [w1, b1, w2, b2] = this.parts, len = h * 4;
    x.set(b1.w, 0); x.set(b1.w, h);
    for (let i = 0; i < n; i++) {
      k.add(x.byteOffset, w1.w.byteOffset + mine[i] * len, len);
      k.add(x.byteOffset + len, w1.w.byteOffset + theirs[i] * len, len);
    }
    return sigmoid(b2.w[0] + k.dot(x.byteOffset, x.byteOffset + len, w2.w.byteOffset, len));
  }

  /** Work backwards: how should each weight have been different? `err` is guess minus target. */
  blame(n, err) {
    const { k, h, x, e, mine, theirs } = this, [w1, b1, w2, b2] = this.parts, len = h * 4;
    b2.g[0] += err;
    k.back(x.byteOffset, w2.w.byteOffset, w2.g.byteOffset, e.byteOffset, len * 2, err);
    k.add(b1.g.byteOffset, e.byteOffset, len); k.add(b1.g.byteOffset, e.byteOffset + len, len);
    for (let i = 0; i < n; i++) {
      k.add(w1.g.byteOffset + mine[i] * len, e.byteOffset, len);
      k.add(w1.g.byteOffset + theirs[i] * len, e.byteOffset + len, len);
    }
  }

  /** Move every weight a little (Adam: step size adapts to how steady each weight's advice has been). */
  nudge(rate) {
    const t = ++this.steps, lr = rate * Math.sqrt(1 - 0.999 ** t) / (1 - 0.9 ** t);
    const [w1, , , , all] = this.parts, h = this.h, len = h * 4, { add } = this.k;
    for (let p = 0; p < 12; p++) for (let q = 0; q < 64; q++) add(all.g.byteOffset + p * len, w1.g.byteOffset + (p * 64 + q) * len, len);
    for (const p of this.parts) this.k.adam(p.w.byteOffset, p.g.byteOffset, p.m.byteOffset, p.v.byteOffset, p.w.length * 4, lr, 0.9, 0.999);
    // What was learned about "a knight" in general goes to the knight on every square.
    for (let p = 0; p < 12; p++) for (let q = 0; q < 64; q++) add(w1.w.byteOffset + (p * 64 + q) * len, all.w.byteOffset + p * len, len);
    all.w.fill(0);
  }

  /** One batch: positions picks[from..to] of data. Returns the summed loss. */
  batch(bytes, view, picks, from, to, rate, rand) {
    let loss = 0; const scale = 1 / (to - from);
    for (let i = from; i < to; i++) {
      const at = picks[i] * REC, n = readInputs(bytes, at, this.mine, this.theirs);
      // Half the time, study the mirror image (a-file swapped with h-file): same lesson, new example.
      if (rand && rand() < 0.5) for (let q = 0; q < n; q++) { this.mine[q] ^= 7; this.theirs[q] ^= 7; }
      const p = this.guess(n), t = view.getFloat32(at + 32, true);
      loss += crossEntropy(p, t);
      this.blame(n, (p - t) * scale);
    }
    this.nudge(rate);
    return loss;
  }

  /** Average loss without learning: against the training target, and against the real result. */
  measure(bytes, view, picks) {
    let target = 0, result = 0;
    for (const i of picks) {
      const at = i * REC, p = this.guess(readInputs(bytes, at, this.mine, this.theirs));
      target += crossEntropy(p, view.getFloat32(at + 32, true)); result += crossEntropy(p, (view.getInt8(at + 36) + 1) / 2);
    }
    return { target: target / picks.length, result: result / picks.length };
  }
}

/** Surprise. 0 when a confident guess is right, large when a confident guess is wrong. */
export function crossEntropy(p, t) {
  const q = Math.min(1 - 1e-7, Math.max(1e-7, p));
  return -(t * Math.log(q) + (1 - t) * Math.log(1 - q));
}
