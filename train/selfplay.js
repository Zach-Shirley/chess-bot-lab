// The net plays itself and writes down what happened. Runs inside a worker thread.
import { parentPort } from 'node:worker_threads';
import { Board, START_FEN, F_CAPTURE, mPromo } from '../src/board.js';
import { Net, NetEval, chance, learnedValues } from '../src/net.js';
import { Search, MATE } from '../src/search.js';
import { REC, writeBoard } from '../src/learn.js';
import { random } from '../src/random.js';

/** Calm sample positions, reached by random legal moves, used to read off what pieces are worth to a net. */
export function sampleBoards(count = 120, seed = 7) {
  const rand = random(seed), out = [];
  while (out.length < count) {
    const b = new Board(); let ok = true;
    for (let i = 0, n = 8 + Math.floor(rand() * 40); i < n && ok; i++) { const ms = b.legal(); if (!ms.length) ok = false; else b.make(ms[Math.floor(rand() * ms.length)]); }
    if (ok && !b.inCheck()) out.push(new Board(b.fen()));
  }
  return out;
}

/** Order in which to try captures, taken from the net's own piece values rather than from a chess book. */
export function orderOf(net, boards) {
  const v = learnedValues(net, boards), rank = v.map((x, i) => [x, i + 1]).sort((a, b) => a[0] - b[0]);
  const o = [0, 0, 0, 0, 0, 0, 6]; rank.forEach(([, t], i) => { o[t] = i + 1; });
  return o;
}

export function playGames({ net, seed, positions, depth, explore, lambda, maxPlies, calm = 8 }) {
  const rand = random(seed), boards = sampleBoards(), search = new Search(new NetEval(net), orderOf(net, boards));
  search.calmMax = calm;
  const bytes = new Uint8Array((positions + 400) * REC), view = new DataView(bytes.buffer);
  const stats = { games: 0, positions: 0, moves: 0, nodes: 0, white: 0, black: 0, draws: 0, mates: 0, tooLong: 0 };
  let n = 0;
  while (n < positions) {
    const b = new Board(START_FEN), open = 2 + Math.floor(rand() * 9);
    let over = null;
    for (let i = 0; i < open && !over; i++) { const ms = b.legal(); b.make(ms[Math.floor(rand() * ms.length)]); over = b.result(); }
    if (over) continue;
    search.forget();
    const held = rand() < 0.05 ? 1 : 0, values = [], strayed = [], slots = [];
    for (;;) {
      const ms = b.legal(); over = b.result(ms);
      if (over) break;
      if (values.length >= maxPlies) { over = { winner: -1, why: 'too long' }; break; }
      const r = search.think(b, { depth }); stats.nodes += r.nodes; stats.moves++;
      const mine = chance(r.score);
      values.push(b.side ? 1 - mine : mine);
      // Only calm positions are worth remembering: mid-exchange, the board says little about who is better.
      if (n < positions + 390 && !(r.move & F_CAPTURE) && !mPromo(r.move) && Math.abs(r.score) < MATE - 200 && !b.inCheck()) {
        writeBoard(b, bytes, n * REC); bytes[n * REC + 37] = Math.min(255, b.n); bytes[n * REC + 38] = held; bytes[n * REC + 39] = b.side;
        slots.push(n++);
      } else slots.push(-1);
      const wander = rand() < explore;
      strayed.push(wander);
      b.make(wander ? ms[Math.floor(rand() * ms.length)] : r.move);
    }
    stats.games++;
    if (over.winner === 0) stats.white++; else if (over.winner === 1) stats.black++; else stats.draws++;
    if (over.why === 'checkmate') stats.mates++; if (over.why === 'too long') stats.tooLong++;
    // Walk back from the end. Each position's target is mostly "how the game turned out", with a little of
    // "what the next position looked like" mixed in, so nearby mistakes are blamed more than distant ones.
    const outcome = over.winner === -1 ? 0.5 : over.winner === 0 ? 1 : 0;
    let g = outcome;
    for (let i = values.length - 1; i >= 0; i--) {
      if (i < values.length - 1) g = (1 - lambda) * values[i + 1] + lambda * g;
      if (strayed[i]) g = values[i];               // a random detour: don't blame the position for it
      if (slots[i] >= 0) {
        const at = slots[i] * REC, side = bytes[at + 39];
        view.setFloat32(at + 32, side ? 1 - g : g, true);
        view.setInt8(at + 36, (outcome * 2 - 1) * (side ? -1 : 1));
      }
    }
  }
  stats.positions = n;
  return { bytes: bytes.slice(0, n * REC), stats };
}

if (parentPort) parentPort.on('message', job => {
  const net = Net.unpack(job.net), t = performance.now();
  const out = playGames({ ...job, net });
  out.stats.ms = performance.now() - t;
  parentPort.postMessage(out, [out.bytes.buffer]);
});
