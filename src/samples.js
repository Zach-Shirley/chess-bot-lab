// Sample positions for reading off what a net has learned about pieces.
import { Board } from './board.js';
import { learnedValues } from './net.js';
import { random } from './random.js';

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

