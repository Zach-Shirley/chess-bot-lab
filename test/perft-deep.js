// Move counts published on the Chess Programming Wiki (Perft Results). Any rules bug shows up as a wrong total.
import { Board, perft } from '../src/board.js';
export const PERFT = [
  ['Start position', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', [20, 400, 8902, 197281, 4865609]],
  ['Position 2 (Kiwipete)', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862, 4085603]],
  ['Position 3', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812, 43238, 674624, 11030083]],
  ['Position 4', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467, 422333, 15833292]],
  ['Position 5', 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486, 62379, 2103487]],
  ['Position 6', 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10', [46, 2079, 89890, 3894594]],
];
if (process.argv[1] && process.argv[1].endsWith('perft-deep.js')) {
  let bad = 0;
  for (const [name, fen, want] of PERFT) want.forEach((w, i) => {
    const t = performance.now(), got = perft(new Board(fen), i + 1), ms = performance.now() - t;
    if (got !== w) bad++;
    if (i === want.length - 1 || got !== w) console.log(`${got === w ? 'ok ' : 'BAD'} ${name} depth ${i + 1}: ${got.toLocaleString()} (${(got / ms / 1000).toFixed(1)}M/s)`);
  });
  console.log(bad ? `${bad} WRONG` : 'Every count matches.');
  process.exit(bad ? 1 : 0);
}
