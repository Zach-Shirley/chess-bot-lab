import test from 'node:test'; import assert from 'node:assert/strict';
import { Board, perft, F_CASTLE, F_EP } from '../src/board.js'; import { PERFT } from './perft-deep.js';
import { Search, MATE } from '../src/search.js'; import { MaterialEval, HandEval } from '../src/yardsticks.js'; import { random } from '../src/random.js';

const play = (b, ...us) => { for (const u of us) { const m = b.legal().find(x => b.uci(x) === u); assert.ok(m !== undefined, `${u} should be legal in ${b.fen()}`); b.make(m); } return b; };
const can = (b, u) => b.legal().some(x => b.uci(x) === u);

for (const [name, fen, want] of PERFT) test(`move counts: ${name}`, () => want.forEach((n, i) => { if (n < 500000) assert.equal(perft(new Board(fen), i + 1), n); }));

test('making and unmaking moves leaves no trace, and fingerprints match a fresh load', () => {
  const rand = random(2);
  for (let g = 0; g < 40; g++) {
    const b = new Board(PERFT[g % PERFT.length][1]), trail = [];
    for (let i = 0; i < 120; i++) { const ms = b.legal(); if (!ms.length) break; trail.push([b.fen(), b.ka, b.kb]); b.make(ms[Math.floor(rand() * ms.length)]); const c = new Board(b.fen()); assert.equal(c.ka, b.ka); assert.equal(c.kb, b.kb); }
    while (trail.length) { b.unmake(); const [f, x, y] = trail.pop(); assert.equal(b.fen(), f); assert.equal(b.ka, x); assert.equal(b.kb, y); }
  }
});
test('castling: not out of, through or into check; lost when the king or rook moves or the rook is taken', () => {
  assert.ok(can(new Board('4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1'), 'e1g1')); assert.ok(can(new Board('4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1'), 'e1c1'));
  for (const f of ['4k3/8/8/8/4r3/8/8/R3K2R w KQ - 0 1', '4k3/8/8/8/5r2/8/8/R3K2R w KQ - 0 1', '4k3/8/8/8/6r1/8/8/R3K2R w KQ - 0 1']) assert.ok(!can(new Board(f), 'e1g1'));
  assert.ok(can(new Board('1r2k3/8/8/8/8/8/8/R3K2R w KQ - 0 1'), 'e1c1'), 'the rook may pass an attacked square');
  assert.equal(play(new Board('4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1'), 'h1h2').fen().split(' ')[2], 'Q');
  assert.equal(play(new Board('4k3/8/8/8/3b4/8/8/R3K2R b KQ - 0 1'), 'd4a1').fen().split(' ')[2], 'K');
});
test('en passant: only at once, and not when it uncovers the king', () => {
  const b = play(new Board(), 'e2e4', 'a7a6', 'e4e5', 'd7d5'); assert.ok(can(b, 'e5d6'));
  play(b, 'h2h3', 'h7h6'); assert.ok(!can(b, 'e5d6'));
  assert.ok(!can(play(new Board('8/8/8/8/k2p3R/8/4P3/4K3 w - - 0 1'), 'e2e4'), 'd4e3'));
});
test('promotion offers four pieces', () => assert.equal(new Board('8/P6k/8/8/8/8/8/K7 w - - 0 1').legal().filter(m => new Board('8/P6k/8/8/8/8/8/K7 w - - 0 1').uci(m).startsWith('a7a8')).length, 4));
test('endings: mate, stalemate, repetition, fifty moves, too few pieces', () => {
  assert.deepEqual(play(new Board(), 'f2f3', 'e7e5', 'g2g4', 'd8h4').result(), { winner: 1, why: 'checkmate' });
  assert.equal(new Board('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').result().why, 'stalemate');
  const b = new Board(); for (let i = 0; i < 2; i++) { assert.equal(b.result(), null); play(b, 'g1f3', 'g8f6', 'f3g1', 'f6g8'); } assert.equal(b.result().why, 'threefold repetition');
  assert.equal(play(new Board('4k3/8/8/8/8/8/8/R3K3 w - - 99 80'), 'a1a2').result().why, 'fifty-move rule');
  assert.equal(play(new Board('k7/8/1K6/8/8/8/8/7R w - - 99 80'), 'h1h8').result().why, 'checkmate', 'mate on the hundredth move still wins');
  for (const f of ['4k3/8/8/8/8/8/8/4K3', '4k3/8/8/8/8/8/8/4KN2', '4kb2/8/8/8/8/8/8/2B1K3']) assert.equal(new Board(f + ' w - - 0 1').result().why, 'not enough pieces to mate');
  for (const f of ['4k3/8/8/8/8/8/8/4KNN1', '4kb2/8/8/8/8/8/8/4KB2', '4k3/8/8/8/8/8/P7/4K3', '4k1n1/8/8/8/8/8/8/4KN2']) assert.equal(new Board(f + ' w - - 0 1').result(), null, f);
});
test('notation', () => {
  const b = new Board('4k3/8/8/8/8/8/4K3/R6R w - - 0 1'), s = u => b.san(b.legal().find(m => b.uci(m) === u));
  assert.equal(s('a1d1'), 'Rad1'); assert.equal(s('h1h8'), 'Rh8+');
  const c = new Board('3r3k/2P5/8/8/8/8/8/K7 w - - 0 1'); assert.equal(c.san(c.legal().find(m => c.uci(m) === 'c7d8q')), 'cxd8=Q+');
});
test('search finds forced mates and gives the same answer as plain full-width search', () => {
  const s = new Search(new HandEval(), [0, 1, 3, 3, 5, 9, 10]);
  for (const [f, n] of [['6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', 1], ['kbK5/pp6/1P6/8/8/8/8/R7 w - - 0 1', 3]]) assert.equal(s.think(new Board(f), { depth: n + 1 }).score, MATE - n);
  // depth 2 has no shortcuts in it, so it must equal minimax over the capture search
  const ev = new MaterialEval(), t = new Search(ev, [0, 1, 3, 3, 5, 9, 10]);
  for (const [, f] of PERFT) {
    const b = new Board(f), slow = d => { const ms = b.legal(); if (!ms.length) return b.inCheck() ? -MATE : 0; let x = -32000; for (const m of ms) { b.make(m); const y = d > 1 || b.inCheck() ? slow(b.inCheck() ? d : d - 1) : t.calm(b, -32000, 32000, 1, 0); x = Math.max(x, -y); b.unmake(); } return x; };
    const quick = t.think(b, { depth: 1 }).score; assert.equal(quick, slow(1), f);
  }
});
