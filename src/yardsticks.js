// Fixed opponents to measure against. The net never learns from these; they only play it in rating matches.

import { P, N, B, R, Q, K } from './board.js';

const VALUE = [0, 100, 300, 300, 500, 900, 0];

/** Counts pieces and nothing else: pawn 1, knight 3, bishop 3, rook 5, queen 9. */
export class MaterialEval {
  constructor() { this.name = 'material'; }
  reset() {} push() {} pop() {}
  score(b) {
    let s = 0;
    for (let c = 0; c < 2; c++) { let t = 0; for (let i = c * 16; i < c * 16 + b.count[c]; i++) t += VALUE[b.sq[b.list[i]] & 7]; s += c === b.side ? t : -t; }
    return s;
  }
}

/** A few rules of thumb I wrote by hand: material, the centre, pawn advances, king safety, bishop pair. */
export class HandEval {
  constructor() { this.name = 'handwritten'; }
  reset() {} push() {} pop() {}
  score(b) {
    let heavy = 0; const side = [0, 0];
    for (let c = 0; c < 2; c++) for (let i = c * 16; i < c * 16 + b.count[c]; i++) { const t = b.sq[b.list[i]] & 7; if (t > P && t < K) heavy += VALUE[t]; }
    const late = 1 - Math.min(1, heavy / 5000);
    for (let c = 0; c < 2; c++) {
      let t = 0, bishops = 0;
      for (let i = c * 16; i < c * 16 + b.count[c]; i++) {
        const s = b.list[i], k = b.sq[s] & 7, f = s & 7, r = c ? 7 - (s >> 4) : s >> 4;
        const mid = 7 - (Math.abs(f * 2 - 7) + Math.abs(r * 2 - 7)) / 2;     // 0 in the corner, 6 in the centre
        t += VALUE[k];
        if (k === P) t += (r - 1) * (4 + 12 * late) + (f > 1 && f < 6 && r > 2 && r < 5 ? 12 : 0);
        else if (k === N) t += mid * 7 - 20;
        else if (k === B) { t += mid * 4 - 8; bishops++; }
        else if (k === R) t += r === 6 ? 20 : 0;
        else if (k === Q) t += mid * 2 * late;
        else if (k === K) t += late * mid * 8 - (1 - late) * (r * 18 + (f > 2 && f < 6 ? 18 : 0));
      }
      if (bishops > 1) t += 30;
      side[c] = t;
    }
    return Math.round(side[b.side] - side[b.side ^ 1]) + 8;
  }
}
