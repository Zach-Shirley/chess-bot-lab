// The rules of chess. No opinions about who is winning live here.
//
// Squares use the "0x88" layout: a 16-wide board where only the left 8 columns are real.
// (square & 0x88) is non-zero exactly when you have walked off the edge, so sliding pieces
// need just one test per step.

export const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6;   // white; black is the same + 8
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// A move is one number: from | to<<7 | promotion piece<<14 | flag<<17
export const F_CAPTURE = 1 << 17, F_EP = 1 << 18, F_CASTLE = 1 << 19, F_DOUBLE = 1 << 20;
export const mFrom = m => m & 127;
export const mTo = m => (m >> 7) & 127;
export const mPromo = m => (m >> 14) & 7;

export const to64 = s => (s + (s & 7)) >> 1;          // a1 = 0 ... h8 = 63
export const to88 = s => s + (s & 56);
const LETTERS = '.PNBRQK..pnbrqk';
export const sqName = s => 'abcdefgh'[s & 7] + ((s >> 4) + 1);
export const nameSq = t => t.charCodeAt(0) - 97 + (t.charCodeAt(1) - 49) * 16;

const KNIGHT = [31, 33, 14, 18, -14, -18, -31, -33];
const KING = [1, -1, 16, -16, 15, 17, -15, -17];
const DIRS = { [B]: [15, 17, -15, -17], [R]: [1, -1, 16, -16], [Q]: KING };

// LINE[a - b + 119]: the step that walks from b to a in a straight line (0 = not in line)
const LINE = new Int8Array(240), KIND = new Uint8Array(240);   // KIND: 1 rook line, 2 bishop line, 4 knight, 8 king
for (const d of KING) for (let i = 1; i < 8; i++) {
  const x = 119 + d * i;
  if (x >= 0 && x < 240 && !KIND[x]) { LINE[x] = d; KIND[x] = (d === 1 || d === -1 || d === 16 || d === -16) ? 1 : 2; if (i === 1) KIND[x] |= 8; }
}
for (const d of KNIGHT) KIND[119 + d] |= 4;

// Which castling rights survive when something leaves or lands on a square
const RIGHTS = new Uint8Array(128).fill(15);
RIGHTS[0x00] = 13; RIGHTS[0x07] = 14; RIGHTS[0x04] = 12; RIGHTS[0x70] = 7; RIGHTS[0x77] = 11; RIGHTS[0x74] = 3;

// Zobrist keys: a random number per (piece, square), combined by XOR to fingerprint a position
let zs = 0x9e3779b9;
const zr = () => { zs ^= zs << 13; zs ^= zs >>> 17; zs ^= zs << 5; return zs | 0; };
const ZA = new Int32Array(16 * 128), ZB = new Int32Array(16 * 128);
for (let i = 0; i < ZA.length; i++) { ZA[i] = zr(); ZB[i] = zr(); }
const ZCA = new Int32Array(16), ZCB = new Int32Array(16), ZEA = new Int32Array(128), ZEB = new Int32Array(128);
for (let i = 0; i < 16; i++) { ZCA[i] = zr(); ZCB[i] = zr(); }
for (let i = 0; i < 128; i++) { ZEA[i] = zr(); ZEB[i] = zr(); }
const ZSA = zr(), ZSB = zr();

const MAXPLY = 2048;

export class Board {
  constructor(fen = START_FEN) {
    this.sq = new Uint8Array(128);
    this.list = new Uint8Array(32);      // squares of white (0-15) and black (16-31) pieces
    this.count = new Int32Array(2);
    this.at = new Uint8Array(128);       // where each square sits in the list
    this.king = new Int32Array(2);
    this.side = 0; this.castle = 0; this.ep = 0; this.half = 0; this.full = 1; this.n = 0;
    this.ka = 0; this.kb = 0;
    this.uMove = new Int32Array(MAXPLY); this.uCap = new Uint8Array(MAXPLY); this.uCastle = new Uint8Array(MAXPLY);
    this.uEp = new Uint8Array(MAXPLY); this.uHalf = new Uint16Array(MAXPLY);
    this.uA = new Int32Array(MAXPLY); this.uB = new Int32Array(MAXPLY);
    this.load(fen);
  }

  load(fen) {
    const [rows, side, castle, ep, half, full] = fen.trim().split(/\s+/);
    this.sq.fill(0); this.count.fill(0); this.n = 0; this.ka = this.kb = 0;
    rows.split('/').forEach((row, i) => {
      let s = (7 - i) * 16;
      for (const c of row) { if (c > '0' && c < '9') s += +c; else { this._put(s, LETTERS.indexOf(c)); s++; } }
    });
    this.side = side === 'b' ? 1 : 0;
    this.castle = 0;
    for (const c of castle || '-') this.castle |= { K: 1, Q: 2, k: 4, q: 8 }[c] || 0;
    // ignore castling rights the pieces cannot back up
    const s = this.sq;
    if (s[4] !== K) this.castle &= 12; if (s[7] !== R) this.castle &= 14; if (s[0] !== R) this.castle &= 13;
    if (s[0x74] !== K + 8) this.castle &= 3; if (s[0x77] !== R + 8) this.castle &= 11; if (s[0x70] !== R + 8) this.castle &= 7;
    this.half = +(half || 0); this.full = +(full || 1); this.ep = 0;
    if (ep && ep !== '-') { const e = nameSq(ep); if (this._epReal(e)) this.ep = e; }
    this.ka ^= ZCA[this.castle]; this.kb ^= ZCB[this.castle];
    if (this.ep) { this.ka ^= ZEA[this.ep]; this.kb ^= ZEB[this.ep]; }
    if (this.side) { this.ka ^= ZSA; this.kb ^= ZSB; }
    return this;
  }

  fen() {
    let out = '';
    for (let r = 7; r >= 0; r--) {
      let gap = 0;
      for (let f = 0; f < 8; f++) { const p = this.sq[r * 16 + f]; if (!p) gap++; else { if (gap) out += gap; gap = 0; out += LETTERS[p]; } }
      if (gap) out += gap; if (r) out += '/';
    }
    const c = (this.castle & 1 ? 'K' : '') + (this.castle & 2 ? 'Q' : '') + (this.castle & 4 ? 'k' : '') + (this.castle & 8 ? 'q' : '');
    return `${out} ${this.side ? 'b' : 'w'} ${c || '-'} ${this.ep ? sqName(this.ep) : '-'} ${this.half} ${this.full}`;
  }

  _put(s, p) {
    const c = p >> 3, i = c * 16 + this.count[c]++;
    this.sq[s] = p; this.list[i] = s; this.at[s] = i;
    if ((p & 7) === K) this.king[c] = s;
    const z = p * 128 + s; this.ka ^= ZA[z]; this.kb ^= ZB[z];
  }
  _take(s) {
    const p = this.sq[s], c = p >> 3, i = this.at[s], last = this.list[c * 16 + --this.count[c]];
    this.list[i] = last; this.at[last] = i; this.sq[s] = 0;
    const z = p * 128 + s; this.ka ^= ZA[z]; this.kb ^= ZB[z];
    return p;
  }
  _shift(a, b) {
    const p = this.sq[a], i = this.at[a];
    this.sq[a] = 0; this.sq[b] = p; this.list[i] = b; this.at[b] = i;
    if ((p & 7) === K) this.king[p >> 3] = b;
    const z = p * 128; this.ka ^= ZA[z + a] ^ ZA[z + b]; this.kb ^= ZB[z + a] ^ ZB[z + b];
  }

  /** Is square s attacked by colour c? */
  attacked(s, c) {
    const sq = this.sq, list = this.list, end = c * 16 + this.count[c];
    for (let i = c * 16; i < end; i++) {
      const a = list[i], x = s - a + 119, kind = KIND[x];
      if (!kind) continue;
      const t = sq[a] & 7;
      if (t === N) { if (kind & 4) return true; continue; }
      if (t === K) { if (kind & 8) return true; continue; }
      if (t === P) { if ((kind & 10) === 10 && (c ? s < a : s > a)) return true; continue; }
      if ((t === R && kind & 1) || (t === B && kind & 2) || (t === Q && kind & 3)) {
        const d = LINE[x]; let w = a + d;
        while (w !== s && !sq[w]) w += d;
        if (w === s) return true;
      }
    }
    return false;
  }
  inCheck() { return this.attacked(this.king[this.side], this.side ^ 1); }

  // Can the side to move really capture en passant on e? (It might be pinned.)
  _epReal(e) {
    const us = this.side, me = us * 8 + P, back = us ? 16 : -16, victim = e + back;
    let ok = false;
    if (this.sq[e] || this.sq[victim] !== ((us ^ 1) * 8 + P)) return false;
    for (const d of [-1, 1]) {
      const f = victim + d;
      if ((f & 0x88) || this.sq[f] !== me) continue;
      const cap = this._take(victim); this._shift(f, e);
      if (!this.attacked(this.king[us], us ^ 1)) ok = true;
      this._shift(e, f); this._put(victim, cap);
      if (ok) break;
    }
    return ok;
  }

  /** Write every pseudo-legal move into out from index at; returns the new end. */
  gen(out, at = 0, capturesOnly = false) {
    const sq = this.sq, us = this.side, base = us * 16, end = base + this.count[us], foe = us ^ 1;
    const fwd = us ? -16 : 16, startRank = us ? 6 : 1, lastRank = us ? 0 : 7;
    for (let i = base; i < end; i++) {
      const a = this.list[i], t = sq[a] & 7;
      if (t === P) {
        const o = a + fwd;
        for (let d = -1; d <= 1; d += 2) {
          const x = o + d;
          if (x & 0x88) continue;
          const v = sq[x];
          if (v && v >> 3 === foe) {
            const m = a | x << 7 | F_CAPTURE;
            if (x >> 4 === lastRank) { out[at++] = m | Q << 14; out[at++] = m | N << 14; out[at++] = m | R << 14; out[at++] = m | B << 14; } else out[at++] = m;
          } else if (x === this.ep && this.ep) out[at++] = a | x << 7 | F_CAPTURE | F_EP;
        }
        if (!sq[o]) {
          const m = a | o << 7;
          if (o >> 4 === lastRank) { out[at++] = m | Q << 14; if (!capturesOnly) { out[at++] = m | N << 14; out[at++] = m | R << 14; out[at++] = m | B << 14; } }
          else if (!capturesOnly) {
            out[at++] = m;
            if (a >> 4 === startRank && !sq[o + fwd]) out[at++] = a | (o + fwd) << 7 | F_DOUBLE;
          }
        }
      } else if (t === N || t === K) {
        const ds = t === N ? KNIGHT : KING;
        for (let j = 0; j < 8; j++) {
          const x = a + ds[j];
          if (x & 0x88) continue;
          const v = sq[x];
          if (!v) { if (!capturesOnly) out[at++] = a | x << 7; }
          else if (v >> 3 === foe) out[at++] = a | x << 7 | F_CAPTURE;
        }
        if (t === K && !capturesOnly && this.castle & (us ? 12 : 3)) {
          const r = this.castle >> (us * 2);
          if (r & 1 && !sq[a + 1] && !sq[a + 2] && !this.attacked(a, foe) && !this.attacked(a + 1, foe)) out[at++] = a | (a + 2) << 7 | F_CASTLE;
          if (r & 2 && !sq[a - 1] && !sq[a - 2] && !sq[a - 3] && !this.attacked(a, foe) && !this.attacked(a - 1, foe)) out[at++] = a | (a - 2) << 7 | F_CASTLE;
        }
      } else {
        const ds = DIRS[t];
        for (let j = 0; j < ds.length; j++) {
          const d = ds[j];
          for (let x = a + d; !(x & 0x88); x += d) {
            const v = sq[x];
            if (!v) { if (!capturesOnly) out[at++] = a | x << 7; continue; }
            if (v >> 3 === foe) out[at++] = a | x << 7 | F_CAPTURE;
            break;
          }
        }
      }
    }
    return at;
  }

  make(m) {
    const n = this.n++, a = m & 127, b = (m >> 7) & 127, us = this.side;
    this.uMove[n] = m; this.uCastle[n] = this.castle; this.uEp[n] = this.ep; this.uHalf[n] = this.half; this.uA[n] = this.ka; this.uB[n] = this.kb;
    if (this.ep) { this.ka ^= ZEA[this.ep]; this.kb ^= ZEB[this.ep]; this.ep = 0; }
    const pawn = (this.sq[a] & 7) === P;
    this.half = pawn || m & F_CAPTURE ? 0 : this.half + 1;
    if (m & F_CAPTURE) this.uCap[n] = this._take(m & F_EP ? b + (us ? 16 : -16) : b); else this.uCap[n] = 0;
    if ((m >> 14) & 7) { this._take(a); this._put(b, us * 8 + ((m >> 14) & 7)); } else this._shift(a, b);
    if (m & F_CASTLE) { if (b > a) this._shift(a + 3, a + 1); else this._shift(a - 4, a - 1); }
    const c = this.castle & RIGHTS[a] & RIGHTS[b];
    if (c !== this.castle) { this.ka ^= ZCA[this.castle] ^ ZCA[c]; this.kb ^= ZCB[this.castle] ^ ZCB[c]; this.castle = c; }
    this.side = us ^ 1; this.ka ^= ZSA; this.kb ^= ZSB;
    if (us) this.full++;
    if (m & F_DOUBLE) {
      const foe = (us ^ 1) * 8 + P;
      if ((!((b - 1) & 0x88) && this.sq[b - 1] === foe) || (!((b + 1) & 0x88) && this.sq[b + 1] === foe)) {
        const e = (a + b) >> 1;
        if (this._epReal(e)) { this.ep = e; this.ka ^= ZEA[e]; this.kb ^= ZEB[e]; }
      }
    }
  }

  unmake() {
    const n = --this.n, m = this.uMove[n], a = m & 127, b = (m >> 7) & 127, us = this.side ^= 1;
    if (us) this.full--;
    if (m & F_CASTLE) { if (b > a) this._shift(a + 1, a + 3); else this._shift(a - 1, a - 4); }
    if ((m >> 14) & 7) { this._take(b); this._put(a, us * 8 + P); } else this._shift(b, a);
    if (this.uCap[n]) this._put(m & F_EP ? b + (us ? 16 : -16) : b, this.uCap[n]);
    this.castle = this.uCastle[n]; this.ep = this.uEp[n]; this.half = this.uHalf[n]; this.ka = this.uA[n]; this.kb = this.uB[n];
  }

  /** After make(): did the side that just moved leave its own king attacked? */
  leftInCheck() { return this.attacked(this.king[this.side ^ 1], this.side); }

  /** Cheap "yes, certainly legal" so most moves can skip leftInCheck(). Ask before make(), and only when not in check. */
  safe(m) {
    const a = m & 127, k = this.king[this.side];
    return a !== k && !(m & F_EP) && !(KIND[a - k + 119] & 3);
  }

  legal() {
    const buf = new Int32Array(256), n = this.gen(buf), out = [];
    for (let i = 0; i < n; i++) { this.make(buf[i]); if (!this.leftInCheck()) out.push(buf[i]); this.unmake(); }
    return out;
  }

  /** How many times has this exact position been on the board before? */
  repeats() {
    let c = 0;
    for (let i = this.n - 2, stop = Math.max(0, this.n - this.half); i >= stop; i -= 2) if (this.uA[i] === this.ka && this.uB[i] === this.kb) c++;
    return c;
  }

  /** Neither side has enough pieces left to give checkmate. */
  bare() {
    const n = this.count[0] + this.count[1];
    if (n === 2) return true;
    let light = 0, bishops = 0, shades = 0;
    for (let c = 0; c < 2; c++) for (let i = c * 16; i < c * 16 + this.count[c]; i++) {
      const s = this.list[i], t = this.sq[s] & 7;
      if (t === K) continue;
      if (t === N) light++; else if (t === B) { bishops++; shades |= 1 << (((s >> 4) + s) & 1); } else return false;
    }
    if (light + bishops === 1) return true;
    return light === 0 && shades !== 3;       // only bishops, all on one colour
  }

  /** null while the game goes on, else {winner: 0 | 1 | -1, why} */
  result(moves = this.legal()) {
    if (!moves.length) return this.inCheck() ? { winner: this.side ^ 1, why: 'checkmate' } : { winner: -1, why: 'stalemate' };
    if (this.half >= 100) return { winner: -1, why: 'fifty-move rule' };
    if (this.repeats() >= 2) return { winner: -1, why: 'threefold repetition' };
    if (this.bare()) return { winner: -1, why: 'not enough pieces to mate' };
    return null;
  }

  uci(m) { return sqName(mFrom(m)) + sqName(mTo(m)) + (mPromo(m) ? '.pnbrqk'[mPromo(m)] : ''); }

  /** Standard notation, such as Nbd7 or exd8=Q+ */
  san(m, moves = this.legal()) {
    const a = mFrom(m), b = mTo(m), t = this.sq[a] & 7;
    let s;
    if (m & F_CASTLE) s = b > a ? 'O-O' : 'O-O-O';
    else if (t === P) s = (m & F_CAPTURE ? sqName(a)[0] + 'x' : '') + sqName(b) + (mPromo(m) ? '=' + LETTERS[mPromo(m)] : '');
    else {
      const twins = moves.filter(x => mTo(x) === b && mFrom(x) !== a && (this.sq[mFrom(x)] & 7) === t).map(mFrom);
      let who = '';
      if (twins.length) who = twins.every(x => (x & 7) !== (a & 7)) ? sqName(a)[0] : twins.every(x => x >> 4 !== a >> 4) ? sqName(a)[1] : sqName(a);
      s = LETTERS[t] + who + (m & F_CAPTURE ? 'x' : '') + sqName(b);
    }
    this.make(m);
    if (this.inCheck()) s += this.legal().length ? '+' : '#';
    this.unmake();
    return s;
  }
}

export function perft(b, depth, buf = Array.from({ length: depth + 1 }, () => new Int32Array(256))) {
  if (!depth) return 1;
  const out = buf[depth], n = b.gen(out);
  let total = 0;
  for (let i = 0; i < n; i++) { b.make(out[i]); if (!b.leftInCheck()) total += perft(b, depth - 1, buf); b.unmake(); }
  return total;
}
