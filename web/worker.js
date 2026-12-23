// The player's brain, in its own thread so the page never freezes while it thinks.
import { Board } from '../src/board.js';
import { Net, NetEval } from '../src/net.js';
import { Search } from '../src/search.js';

const nets = new Map(), brains = new Map();
function brain(stage) {
  if (!brains.has(stage)) {
    if (brains.size > 2) brains.delete(brains.keys().next().value);
    const { net, order } = nets.get(stage); brains.set(stage, new Search(new NetEval(net), order));
  }
  return brains.get(stage);
}

self.onmessage = ({ data }) => {
  if (data.type === 'net') { nets.set(data.stage, { net: Net.unpack(data.bytes), order: data.order }); return; }
  const { id, stage, start, moves, depth, ms, lines } = data;
  const b = new Board(start); for (const m of moves) b.make(m);
  const s = brain(stage), t = performance.now(), name = r => ({ ...r, id, ms: performance.now() - t, moves: r.moves.map(x => ({ m: x.m, score: x.score, line: spell(b, x.pv) })) });
  const r = s.think(b, { depth, ms, lines, onDepth: r => self.postMessage({ type: 'depth', ...name(r) }) });
  self.postMessage(r ? { type: 'done', ...name(r) } : { type: 'done', id, moves: [] });
};

function spell(b, pv) {
  const out = []; let n = 0;
  for (const m of pv.slice(0, 6)) { const ms = b.legal(); if (!ms.includes(m)) break; out.push(b.san(m, ms)); b.make(m); n++; }
  while (n--) b.unmake();
  return out;
}
