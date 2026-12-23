// Plays rating games between two players. Runs inside a worker thread.
import { parentPort } from 'node:worker_threads';
import fs from 'node:fs';
import { Board, START_FEN } from '../src/board.js';
import { Net, NetEval } from '../src/net.js';
import { Search } from '../src/search.js';
import { MaterialEval, HandEval } from '../src/yardsticks.js';
import { random } from '../src/random.js';
import { sampleBoards, orderOf } from '../src/samples.js';

const BOOK = [0, 1, 3, 3, 5, 9, 10], boards = sampleBoards();

/** A player is 'random', 'material', 'handwritten' or the path of a saved net. */
export function player(name, depth) {
  if (name === 'random') return { move: (b, ms, rand) => ms[Math.floor(rand() * ms.length)], fresh() {} };
  let s;
  if (name === 'material') s = new Search(new MaterialEval(), BOOK);
  else if (name === 'handwritten') s = new Search(new HandEval(), BOOK);
  else { const net = Net.unpack(new Uint8Array(fs.readFileSync(name))); s = new Search(new NetEval(net), orderOf(net, boards)); }
  return { move: b => s.think(b, { depth, nodes: 200000 }).move, fresh: () => s.forget() };
}

/** Opening number i: eight random legal moves, thrown away if someone is already up material. */
const judge = new Search(new MaterialEval(), BOOK);
export function opening(i) {
  for (let t = 0; ; t++) {
    const rand = random(900001 + i * 101 + t * 7919), b = new Board(START_FEN); let ok = true;
    for (let k = 0; k < 8 && ok; k++) { const ms = b.legal(); if (!ms.length) ok = false; else b.make(ms[Math.floor(rand() * ms.length)]); }
    if (ok && !b.result() && judge.think(b, { depth: 2 }).score === 0) return b.fen();
  }
}

/** One game. Returns white's score: 1, 0.5 or 0. */
export function playGame(white, black, fen, seed) {
  const b = new Board(fen), rand = random(seed); white.fresh(); black.fresh();
  for (let ply = 0; ply < 300; ply++) {
    const ms = b.legal(), over = b.result(ms);
    if (over) return over.winner < 0 ? 0.5 : over.winner === 0 ? 1 : 0;
    b.make((b.side ? black : white).move(b, ms, rand));
  }
  return 0.5;
}

const cache = new Map();
if (parentPort) parentPort.on('message', ({ a, b, from, to, depth }) => {
  const get = n => { const k = n + '|' + depth; if (!cache.has(k)) { if (cache.size > 6) cache.delete(cache.keys().next().value); cache.set(k, player(n, depth)); } return cache.get(k); };
  const A = get(a), B = get(b), pairs = [];
  for (let i = from; i < to; i++) { const f = opening(i); pairs.push([playGame(A, B, f, i * 2), 1 - playGame(B, A, f, i * 2 + 1)]); }   // each opening twice, colours swapped
  parentPort.postMessage(pairs);
});
