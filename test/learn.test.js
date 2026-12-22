import test from 'node:test'; import assert from 'node:assert/strict';
import { Board } from '../src/board.js'; import { Net, NetEval, INPUTS, inputOf, sigmoid } from '../src/net.js';
import { Learner, writeBoard, readInputs, crossEntropy, REC } from '../src/learn.js'; import { random } from '../src/random.js';

const FENS = ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 b kq - 0 1', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1'];
// The slow, obvious version of the net in 64-bit numbers. The fast code has to agree with it.
function plain(parts, b) {
  const h = parts[1].length, [w1, b1, w2, b2] = parts; let o = b2[0];
  for (let side = 0; side < 2; side++) for (let j = 0; j < h; j++) {
    let x = b1[j];
    for (let s = 0; s < 128; s++) if (!(s & 0x88) && b.sq[s]) x += w1[inputOf(b.sq[s], s, side ? b.side ^ 1 : b.side) * h + j];
    o += Math.min(1, Math.max(0, x)) * w2[side * h + j];
  }
  return o;
}

test('fast evaluation equals the plain sum, through captures, castling, en passant and promotion', () => {
  const net = new Net().randomise(random(3)), ev = new NetEval(net), rand = random(9);
  for (const f of FENS) for (let game = 0; game < 6; game++) {
    const b = new Board(f); ev.reset(b);
    for (let i = 0; i < 60; i++) {
      const ms = b.legal(); if (!ms.length) break;
      const m = ms[Math.floor(rand() * ms.length)];
      ev.push(b, m); b.make(m);
      assert.ok(Math.abs(ev.raw(b) - plain(net.parts, b)) < 1e-4, `${ev.raw(b)} vs ${plain(net.parts, b)}`);
    }
  }
});

test('gradient check: the slopes we compute match slopes measured by wiggling each weight', () => {
  const net = new Net(16).randomise(random(5)), learner = new Learner(net), h = 16;
  const bytes = new Uint8Array(REC); let worst = 0, checked = 0, live = 0;
  FENS.forEach((f, fi) => {
    const b = new Board(f), t = [1, 0.5, 0.1][fi]; writeBoard(b, bytes, 0);
    const n = readInputs(bytes, 0, learner.mine, learner.theirs), p = learner.guess(n);
    for (const x of learner.parts) x.g.fill(0);
    learner.blame(n, p - t);
    const wide = net.parts.map(a => Float64Array.from(a)), loss = () => crossEntropy(sigmoid(plain(wide, b)), t);
    const mine = [...learner.mine.subarray(0, n)], theirs = [...learner.theirs.subarray(0, n)];
    const spots = [[3, 0]];
    for (let j = 0; j < h; j++) spots.push([1, j], [2, j], [2, h + j]);
    for (const q of [...mine, ...theirs, 700]) for (let j = 0; j < h; j++) spots.push([0, q * h + j]);
    for (const [part, i] of spots) {
      const w = wide[part], keep = w[i], e = 1e-5;
      w[i] = keep + e; const up = loss(); w[i] = keep - e; const down = loss(); w[i] = keep;
      const real = (up - down) / (2 * e), ours = learner.parts[part].g[i];
      worst = Math.max(worst, Math.abs(real - ours)); checked++; if (Math.abs(real) > 1e-5) live++;
      assert.ok(Math.abs(real - ours) < 2e-5 + 1e-3 * Math.abs(real), `part ${part} weight ${i}: ${ours} vs measured ${real}`);
    }
  });
  assert.ok(live > 500);
  console.log(`# gradient check: ${checked} slopes (${live} non-zero), worst difference ${worst.toExponential(1)}`);
});

test('it can learn: 300 nudges on three positions drives the error down', () => {
  const learner = new Learner(new Net().randomise(random(6))), bytes = new Uint8Array(REC * 3), view = new DataView(bytes.buffer);
  FENS.forEach((f, i) => { writeBoard(new Board(f), bytes, i * REC); view.setFloat32(i * REC + 32, [0.95, 0.05, 0.6][i], true); });
  let last; for (let i = 0; i < 300; i++) last = learner.batch(bytes, view, [0, 1, 2], 0, 3, 0.001);
  const guesses = [0, 1, 2].map(i => learner.guess(readInputs(bytes, i * REC, learner.mine, learner.theirs)));
  [0.95, 0.05, 0.6].forEach((t, i) => assert.ok(Math.abs(guesses[i] - t) < 0.02, `${guesses[i]} vs ${t}`));
});

test('saving a net and loading it back changes nothing that matters', () => {
  const net = new Net().randomise(random(8)), back = Net.unpack(net.pack()), b = new Board(FENS[0]);
  assert.ok(Math.abs(plain(net.parts, b) - plain(back.parts, b)) < 1e-3);
});
