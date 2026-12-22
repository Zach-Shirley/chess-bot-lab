// Looking ahead. The search is ordinary hand-written code (alpha-beta); the opinions at the end of each
// line come from whatever evaluator it is given. It asks: "if I play this, and they answer with their
// best reply, and so on, how good is the position I end up with?"

import { mFrom, mTo, mPromo, F_CAPTURE, F_EP } from './board.js';

export const MATE = 30000, INF = 32000;
const TT_BITS = 17, TT = 1 << TT_BITS;
const EXACT = 1, LOWER = 2, UPPER = 3;

export class Search {
  constructor(ev, order = [0, 1, 2, 3, 4, 5, 6]) {
    this.ev = ev; this.order = order;
    this.moves = new Int32Array(64 * 1024); this.keys = new Int32Array(64 * 1024);
    this.killers = new Int32Array(256); this.history = new Int32Array(16 * 128);
    this.pv = new Int32Array(130 * 130); this.pvLen = new Int32Array(130);
    this.ttA = new Int32Array(TT); this.ttB = new Int32Array(TT); this.ttMove = new Int32Array(TT);
    this.ttScore = new Int16Array(TT); this.ttDepth = new Int8Array(TT); this.ttKind = new Uint8Array(TT);
    this.calmMax = 8; this.nodes = 0; this.limit = Infinity; this.deadline = Infinity; this.stop = false;
  }
  /** order[1..5]: how much this player values pawn..queen. Only used to decide what to look at first. */
  use(ev, order) { this.ev = ev; if (order) this.order = order; this.forget(); }
  forget() { this.ttKind.fill(0); this.history.fill(0); this.killers.fill(0); }

  _over() {
    if (this.nodes >= this.limit) this.stop = true;
    else if ((this.nodes & 1023) === 0 && performance.now() > this.deadline) this.stop = true;
    return this.stop;
  }

  _sort(b, from, to, best, ply) {
    const { moves, keys, order, history } = this, k1 = this.killers[ply * 2], k2 = this.killers[ply * 2 + 1];
    for (let i = from; i < to; i++) {
      const m = moves[i];
      if (m === best) keys[i] = 2e9;
      else if (m & F_CAPTURE) keys[i] = 1e9 + (order[m & F_EP ? 1 : b.sq[mTo(m)] & 7] * 16 - order[b.sq[mFrom(m)] & 7]) * 1000 + mPromo(m);
      else if (mPromo(m)) keys[i] = 9e8 + mPromo(m);
      else keys[i] = m === k1 ? 8e8 : m === k2 ? 7e8 : history[b.sq[mFrom(m)] * 128 + mTo(m)];
    }
  }
  _next(i, to) {
    const { moves, keys } = this;
    let t = i;
    for (let j = i + 1; j < to; j++) if (keys[j] > keys[t]) t = j;
    if (t !== i) { const m = moves[i], k = keys[i]; moves[i] = moves[t]; keys[i] = keys[t]; moves[t] = m; keys[t] = k; }
    return moves[i];
  }

  /** Captures only, until the position is calm (or calmMax captures deep), so the evaluator is not asked mid-exchange. */
  calm(b, alpha, beta, ply, at, left = this.calmMax) {
    this.nodes++; this.pvLen[ply] = 0;
    if (this._over()) return 0;
    const check = b.inCheck();
    let best = -INF;
    if (!check || !left || ply > 100) {
      best = this.ev.score(b);
      if (best >= beta || !left || ply > 100) return best;
      if (best > alpha) alpha = best;
    }
    const end = b.gen(this.moves, at, !check);
    this._sort(b, at, end, 0, ply);
    let any = false;
    for (let i = at; i < end; i++) {
      const m = this._next(i, end), safe = !check && b.safe(m);
      this.ev.push(b, m); b.make(m);
      if (!safe && b.leftInCheck()) { b.unmake(); this.ev.pop(); continue; }
      any = true;
      const s = -this.calm(b, -beta, -alpha, ply + 1, end, left - 1);
      b.unmake(); this.ev.pop();
      if (this.stop) return 0;
      if (s > best) { best = s; if (s > alpha) { alpha = s; if (s >= beta) break; this._line(ply, m); } }
    }
    return check && !any ? ply - MATE : best;
  }

  _line(ply, m) {
    const { pv, pvLen } = this, n = pvLen[ply + 1], a = ply * 130, c = a + 130;
    pv[a] = m; for (let i = 0; i < n; i++) pv[a + 1 + i] = pv[c + i];
    pvLen[ply] = n + 1;
  }

  look(b, depth, alpha, beta, ply, at) {
    this.pvLen[ply] = 0;
    if (b.half >= 4 && b.repeats()) return 0;
    if (b.bare()) return 0;
    const check = b.inCheck();
    if (b.half >= 100 && !check) return 0;
    if (check && ply < 60) depth++;
    if (depth <= 0) return this.calm(b, alpha, beta, ply, at);
    this.nodes++;
    if (this._over()) return 0;

    const slot = b.ka & (TT - 1); let first = 0;
    if (this.ttKind[slot] && this.ttA[slot] === b.ka && this.ttB[slot] === b.kb) {
      first = this.ttMove[slot];
      if (this.ttDepth[slot] >= depth && beta - alpha === 1 && b.half < 90) {
        let s = this.ttScore[slot]; const k = this.ttKind[slot];
        if (s > MATE - 200) s -= ply; else if (s < 200 - MATE) s += ply;
        if (k === EXACT || (k === LOWER && s >= beta) || (k === UPPER && s <= alpha)) return s;
      }
    }

    const end = b.gen(this.moves, at), a0 = alpha;
    this._sort(b, at, end, first, ply);
    let best = -INF, bestMove = 0, n = 0;
    for (let i = at; i < end; i++) {
      const m = this._next(i, end), piece = b.sq[mFrom(m)], safe = !check && b.safe(m);
      this.ev.push(b, m); b.make(m);
      if (!safe && b.leftInCheck()) { b.unmake(); this.ev.pop(); continue; }
      n++;
      let s;
      if (n === 1) s = -this.look(b, depth - 1, -beta, -alpha, ply + 1, end);
      else {
        // Later moves are usually worse: check that cheaply first, and look properly only if surprised.
        const less = depth >= 3 && n > 4 && !check && !(m & F_CAPTURE) && !mPromo(m) ? (n > 12 ? 2 : 1) : 0;
        s = -this.look(b, depth - 1 - less, -alpha - 1, -alpha, ply + 1, end);
        if (s > alpha && less) s = -this.look(b, depth - 1, -alpha - 1, -alpha, ply + 1, end);
        if (s > alpha && s < beta) s = -this.look(b, depth - 1, -beta, -alpha, ply + 1, end);
      }
      b.unmake(); this.ev.pop();
      if (this.stop) return 0;
      if (s > best) {
        best = s; bestMove = m;
        if (s > alpha) {
          alpha = s;
          if (s >= beta) {
            if (!(m & F_CAPTURE)) {
              if (this.killers[ply * 2] !== m) { this.killers[ply * 2 + 1] = this.killers[ply * 2]; this.killers[ply * 2] = m; }
              const h = piece * 128 + mTo(m); this.history[h] += depth * depth;
              if (this.history[h] > 5e8) for (let j = 0; j < this.history.length; j++) this.history[j] >>= 1;
            }
            break;
          }
          this._line(ply, m);
        }
      }
    }
    if (!n) return check ? ply - MATE : 0;
    if (b.half >= 100) return 0;
    let s = best; if (s > MATE - 200) s += ply; else if (s < 200 - MATE) s -= ply;
    this.ttA[slot] = b.ka; this.ttB[slot] = b.kb; this.ttMove[slot] = bestMove; this.ttScore[slot] = s; this.ttDepth[slot] = depth;
    this.ttKind[slot] = best >= beta ? LOWER : best > a0 ? EXACT : UPPER;
    return best;
  }

  /**
   * Choose a move. Looks 1 deep, then 2, and so on until a limit is hit.
   * lines > 1 gives an exact score to that many of the best moves, for showing.
   */
  think(b, { depth = 64, nodes = Infinity, ms = Infinity, lines = 1, onDepth } = {}) {
    this.nodes = 0; this.limit = nodes; this.stop = false; this.deadline = performance.now() + ms;
    this.killers.fill(0);
    this.ev.reset(b);
    let root = b.legal().map(m => ({ m, score: -INF, pv: [m] }));
    if (!root.length) return null;
    this.moves.set(root.map(r => r.m), 0); this._sort(b, 0, root.length, 0, 0);
    const key = new Map(root.map((r, i) => [r.m, this.keys[i]])); root.sort((x, y) => key.get(y.m) - key.get(x.m));
    let done = 0;
    for (let d = 1; d <= depth; d++) {
      const next = [];
      for (let i = 0; i < root.length; i++) {
        const r = root[i];
        const floor = next.length < lines ? -INF : next[lines - 1].score;
        this.ev.push(b, r.m); b.make(r.m);
        let s;
        if (floor === -INF) s = -this.look(b, d - 1, -INF, INF, 1, 0);
        else { s = -this.look(b, d - 1, -floor - 1, -floor, 1, 0); if (s > floor && !this.stop) s = -this.look(b, d - 1, -INF, -floor, 1, 0); }
        b.unmake(); this.ev.pop();
        if (this.stop) break;
        const known = s > floor;
        const pv = known ? [r.m, ...this.pv.subarray(130, 130 + this.pvLen[1])] : r.pv;
        const e = { m: r.m, score: known ? s : -INF, pv, order: i };
        let at = next.length; if (known) while (at > 0 && next[at - 1].score < s) at--;
        next.splice(at, 0, e);
      }
      if (this.stop) {
        // Unfinished depth: keep it only if a move already searched this deep is at least the old favourite.
        if (next.length && next.some(e => e.m === root[0].m)) {
          const seen = new Set(next.map(e => e.m)), good = next.filter(e => e.score > -INF);
          root = [...good, ...root.filter(r => !good.some(g => g.m === r.m) || !seen.has(r.m))];
        }
        break;
      }
      root = next; done = d;
      if (onDepth) onDepth(this._report(root, d, lines));
      if (Math.abs(root[0].score) > MATE - 200 && MATE - Math.abs(root[0].score) <= d) break;
      if (root.length === 1 && lines === 1 && d >= 4) break;
    }
    return this._report(root, done, lines);
  }
  _report(root, depth, lines) {
    return { move: root[0].m, score: root[0].score, depth, nodes: this.nodes, moves: root.slice(0, lines).filter(r => r.score > -INF).map(r => ({ m: r.m, score: r.score, pv: r.pv })) };
  }
}
