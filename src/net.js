// The neural network: 768 switches -> 128 hidden numbers (seen from each side) -> one opinion.
//
// Input.   One switch per "kind of piece on a square": 6 kinds x mine/theirs x 64 squares = 768.
//          Everything is seen from the player's own side of the board, so the net learns
//          "my rook on their second rank" once instead of once per colour.
// Hidden.  Each switch that is on adds its own column of 128 weights. That is done twice, once
//          from the point of view of the player to move and once from the opponent's.
// Output.  A weighted sum of those 256 numbers. Squashed through a sigmoid it reads as
//          "how much of the point does the player to move expect": 0 lose, 0.5 draw, 1 win.

import { mFrom, mTo, mPromo, F_CAPTURE, F_EP, F_CASTLE } from './board.js';
import { kernels } from './kernels.js';

export const INPUTS = 768, HIDDEN = 128;
export const SCALE = 400;                 // search works in whole numbers: 400 = one unit before the sigmoid
export const sigmoid = x => 1 / (1 + Math.exp(-x));
export const chance = score => sigmoid(score / SCALE);

/** Which switch does piece p on 0x88 square s turn on, seen by colour `view`? */
export const inputOf = (p, s, view) => ((p >> 3) === view ? 0 : 384) + ((p & 7) - 1) * 64 + (((s + (s & 7)) >> 1) ^ (view ? 56 : 0));

export class Net {
  constructor(hidden = HIDDEN) {
    this.h = hidden;
    this.w1 = new Float32Array(INPUTS * hidden);   // one row of `hidden` weights per switch
    this.b1 = new Float32Array(hidden);
    this.w2 = new Float32Array(hidden * 2);
    this.b2 = new Float32Array(1);
  }
  get parts() { return [this.w1, this.b1, this.w2, this.b2]; }
  get size() { return this.parts.reduce((n, a) => n + a.length, 0); }

  /** Small random numbers: the net starts out knowing nothing. */
  randomise(rand) {
    const g = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
    for (let i = 0; i < this.w1.length; i++) this.w1[i] = g() * 0.05;
    for (let i = 0; i < this.h; i++) this.b1[i] = 0.3 + g() * 0.05;
    for (let i = 0; i < this.w2.length; i++) this.w2[i] = g() * 0.05;
    this.b2[0] = 0;
    return this;
  }

  // Checkpoints on disk are 16-bit whole numbers with one scale per part: half the size, no visible loss.
  pack() {
    const out = new DataView(new ArrayBuffer(4 + this.parts.length * 4 + this.size * 2));
    out.setUint32(0, this.h, true);
    let at = 4;
    for (const a of this.parts) {
      let m = 1e-9; for (const v of a) m = Math.max(m, Math.abs(v));
      const k = m / 32767; out.setFloat32(at, k, true); at += 4;
      for (const v of a) { out.setInt16(at, Math.round(v / k), true); at += 2; }
    }
    return new Uint8Array(out.buffer);
  }
  static unpack(bytes) {
    const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), net = new Net(d.getUint32(0, true));
    let at = 4;
    for (const a of net.parts) { const k = d.getFloat32(at, true); at += 4; for (let i = 0; i < a.length; i++, at += 2) a[i] = d.getInt16(at, true) * k; }
    return net;
  }
}

/**
 * Asks the net for its opinion quickly. A move only flips two to four switches, so instead of adding
 * up ~32 columns again it adjusts the previous totals. One row of totals is kept per search depth.
 */
export class NetEval {
  constructor(net) { this.name = 'net'; this.use(net); }
  use(net) {
    const h = net.h, rows = 160;
    if (!this.k || this.h !== h) {
      const k = this.k = kernels(net.size + h * 2 * rows + h + 64); this.h = h;
      this.w1 = k.floats(INPUTS * h); this.w2 = k.floats(h * 2); this.none = k.floats(h); this.acc = k.floats(h * 2 * rows);
      this.pW = this.w1.byteOffset; this.pO = this.w2.byteOffset; this.pN = this.none.byteOffset; this.pA = this.acc.byteOffset;
    }
    this.w1.set(net.w1); this.w2.set(net.w2); this.net = net; this.b2 = net.b2[0]; this.row = 0;
    return this;
  }

  reset(board) {
    const h = this.h, n = h * 4;
    this.row = 0;
    for (let v = 0; v < 2; v++) {
      this.acc.set(this.net.b1, v * h);
      for (let c = 0; c < 2; c++) for (let i = 0; i < board.count[c]; i++) {
        const s = board.list[c * 16 + i];
        this.k.add(this.pA + v * n, this.pW + inputOf(board.sq[s], s, v) * n, n);
      }
    }
  }

  /** Call just before board.make(m). */
  push(board, m) {
    const n = this.h * 4, W = this.pW, us = board.side, col = this.k.col;
    const a = mFrom(m), b = mTo(m), p = board.sq[a], q = mPromo(m) ? us * 8 + mPromo(m) : p;
    const from = this.pA + this.row * n * 2, to = this.pA + ++this.row * n * 2;
    let vs = 0, vp = 0;
    if (m & F_CAPTURE) { vs = m & F_EP ? b + (us ? 16 : -16) : b; vp = board.sq[vs]; }
    for (let v = 0; v < 2; v++) {
      col(to + v * n, from + v * n, W + inputOf(p, a, v) * n, W + inputOf(q, b, v) * n, vp ? W + inputOf(vp, vs, v) * n : this.pN, n);
      if (m & F_CASTLE) {
        const r = us * 8 + 4;
        col(to + v * n, to + v * n, W + inputOf(r, b > a ? a + 3 : a - 4, v) * n, W + inputOf(r, b > a ? a + 1 : a - 1, v) * n, this.pN, n);
      }
    }
  }
  pop() { this.row--; }

  /** The raw opinion for the side to move, before the sigmoid. */
  raw(board) {
    const n = this.h * 4, at = this.pA + this.row * n * 2;
    return this.b2 + this.k.dot(at + board.side * n, at + (board.side ^ 1) * n, this.pO, n);
  }
  score(board) { const s = Math.round(this.raw(board) * SCALE); return s > 9000 ? 9000 : s < -9000 ? -9000 : s; }

  /** The 256 hidden numbers (clamped 0..1) for the current position: mover's view, then opponent's. */
  hidden(board) {
    const h = this.h, at = this.row * h * 2, out = new Float32Array(h * 2);
    for (let j = 0; j < h; j++) {
      out[j] = Math.min(1, Math.max(0, this.acc[at + board.side * h + j]));
      out[h + j] = Math.min(1, Math.max(0, this.acc[at + (board.side ^ 1) * h + j]));
    }
    return out;
  }
}

/** What each piece is worth to this net: how much its opinion drops when one of its pieces vanishes. */
export function learnedValues(net, boards) {
  const ev = new NetEval(net), sum = new Float64Array(7), n = new Float64Array(7);
  for (const b of boards) {
    ev.reset(b); const base = ev.raw(b), us = b.side;
    for (let i = us * 16; i < us * 16 + b.count[us]; i++) {
      const s = b.list[i], p = b.sq[s], t = p & 7;
      if (t === 6) continue;
      const h = net.h;
      for (let v = 0; v < 2; v++) { const w = inputOf(p, s, v) * h; for (let j = 0; j < h; j++) ev.acc[v * h + j] -= net.w1[w + j]; }
      sum[t] += base - ev.raw(b); n[t]++;
      for (let v = 0; v < 2; v++) { const w = inputOf(p, s, v) * h; for (let j = 0; j < h; j++) ev.acc[v * h + j] += net.w1[w + j]; }
    }
  }
  return [1, 2, 3, 4, 5].map(t => sum[t] / Math.max(1, n[t]));
}
