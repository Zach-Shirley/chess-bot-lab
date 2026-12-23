// The training loop: play yourself -> remember -> nudge the weights -> repeat.
//   node train/train.js [--until 20:45] [--hours 8] [--generations 50] [--fresh]
// Stop it any time with Ctrl+C or by creating a file called STOP. Run it again to carry on.
import { Worker } from 'node:worker_threads';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Net, learnedValues } from '../src/net.js';
import { Learner, REC } from '../src/learn.js';
import { random } from '../src/random.js';
import { sampleBoards } from '../src/samples.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), at = (...p) => path.join(ROOT, ...p);
const flag = (n, d) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : process.argv[i + 1]; };
const RUN = flag('run', 'data'), dir = (...p) => at(RUN, ...p);
os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
fs.mkdirSync(dir(), { recursive: true });

const WORKERS = 2, BATCH = 1024;
/**
 * The recipe. Rounds 1-13 used big rounds and remembered the last 12 of them. That held it back: most of
 * its memory was of games it played before it knew what a queen was. From round 14 rounds are smaller and
 * only the last few are remembered (see "What went wrong first" in the README).
 */
const recipe = gen => gen < 14
  ? { positions: 160000, window: 12, replay: 7, depth: gen < 12 ? 1 : 2, explore: gen < 12 ? 0.05 : 0.03, lambda: gen < 6 ? 1 : 0.985, calm: gen < 5 ? 2 : 4, maxPlies: gen < 6 ? 200 : 300, rate: 0.0012 / (1 + gen / 40) }
  : { positions: +flag('positions', 60000), window: gen < 18 ? 2 + gen - 14 : gen < 60 ? 6 : 10, replay: 6, depth: gen < 150 ? 2 : 3, explore: 0.03, lambda: 0.97, calm: 6, maxPlies: 300, rate: 0.001 / (1 + gen / 80) };

let stopAt = Infinity;
if (flag('hours')) stopAt = Date.now() + flag('hours') * 3.6e6;
if (flag('until')) { const [h, m] = flag('until').split(':'), d = new Date(); d.setHours(h, m, 0, 0); if (d < new Date()) d.setDate(d.getDate() + 1); stopAt = Math.min(stopAt, +d); }
let left = +flag('generations', Infinity), stopping = false;
process.on('SIGINT', () => { console.log('Stopping after this generation...'); stopping = true; });

// ---- pick up where we left off
const net = new Net().randomise(random(1)), learner = new Learner(net);
let state = { gen: 0, seen: 0, games: 0, nudges: 0, seconds: 0 };
const STATE = dir('state.bin'), META = dir('state.json'), LOG = dir('log.jsonl');
function write(file, bytes) { fs.writeFileSync(file + '.tmp', bytes); fs.renameSync(file + '.tmp', file); }
function save() {
  const all = learner.parts.flatMap(p => [p.w, p.m, p.v]), head = Buffer.from(JSON.stringify({ ...state, steps: learner.steps }).padEnd(512));
  write(STATE, Buffer.concat([head, ...all.map(a => Buffer.from(a.buffer, a.byteOffset, a.byteLength))]));
  write(META, JSON.stringify(state, null, 1));
}
if (fs.existsSync(STATE) && !process.argv.includes('--fresh')) {
  const f = fs.readFileSync(STATE), head = JSON.parse(f.subarray(0, 512).toString());
  learner.steps = head.steps; delete head.steps; state = head;
  let o = 512; for (const p of learner.parts) for (const a of [p.w, p.m, p.v]) { if (o >= f.length) break; new Uint8Array(a.buffer, a.byteOffset, a.byteLength).set(f.subarray(o, o + a.byteLength)); o += a.byteLength; }
  learner.save(net);
  console.log(`Carrying on from generation ${state.gen} (${state.seen.toLocaleString()} positions seen).`);
} else { fs.writeFileSync(LOG, ''); write(dir('net-0000.bin'), net.pack()); save(); }

const genFile = g => dir(`games-${String(g).padStart(4, '0')}.bin`);
let memory = [];
for (let g = Math.max(1, state.gen + 2 - recipe(state.gen + 1).window); g <= state.gen; g++) if (fs.existsSync(genFile(g))) memory.push(new Uint8Array(fs.readFileSync(genFile(g))));
// If the program died mid-generation the log can be one line ahead; keep only finished generations.
fs.writeFileSync(LOG, fs.readFileSync(LOG, 'utf8').split('\n').filter(l => l && JSON.parse(l).gen <= state.gen).map(l => l + '\n').join(''));

const workers = Array.from({ length: WORKERS }, () => new Worker(new URL('./selfplay.js', import.meta.url)));
for (const w of workers) w.on('error', e => { throw e; });
const ask = (w, job) => new Promise(ok => { w.once('message', ok); w.postMessage(job); });
const boards = sampleBoards();
const time = () => new Date().toTimeString().slice(0, 8);

while (left-- > 0 && !stopping && Date.now() < stopAt && !fs.existsSync(at('STOP'))) {
  const gen = state.gen + 1, r = recipe(gen), t0 = Date.now(), packed = net.pack();
  // 1. Play. Two copies of the current net's games run side by side; the trainer sleeps meanwhile.
  const parts = await Promise.all(workers.map((w, i) => ask(w, { net: packed, seed: gen * 1000 + i, ...r, positions: Math.ceil(r.positions / WORKERS) })));
  const t1 = Date.now(), fresh = Buffer.concat(parts.map(p => Buffer.from(p.bytes.buffer)));
  write(genFile(gen), fresh); memory.push(new Uint8Array(fresh)); while (memory.length > r.window) memory.shift();
  if (fs.existsSync(genFile(gen - 12))) fs.unlinkSync(genFile(gen - 12));     // old games age out

  // 2. Learn from the last few generations. Games marked "held out" are never trained on.
  const bytes = new Uint8Array(memory.reduce((n, m) => n + m.length, 0)); let o = 0; for (const m of memory) { bytes.set(m, o); o += m.length; }
  const view = new DataView(bytes.buffer), total = bytes.length / REC, train = [], held = [];
  for (let i = 0; i < total; i++) (bytes[i * REC + 38] ? held : train).push(i);
  const rand = random(gen * 77 + 5), want = Math.floor(fresh.length / REC * r.replay / BATCH);
  const picks = new Uint32Array(BATCH);
  for (let s = 0; s < want; s++) { for (let i = 0; i < BATCH; i++) picks[i] = train[Math.floor(rand() * train.length)]; learner.batch(bytes, view, picks, 0, BATCH, r.rate, rand); }

  // 3. Measure, on positions it trained on and on games it has never seen.
  const some = (from, n) => Array.from({ length: Math.min(n, from.length) }, () => from[Math.floor(rand() * from.length)]);
  const seen = learner.measure(bytes, view, some(train, 12000)), unseen = learner.measure(bytes, view, some(held, 12000));
  const newest = held.filter(i => i >= total - fresh.length / REC), now = learner.measure(bytes, view, newest);
  // "Knows nothing" baseline: always guess the average.
  let mean = 0, base = 0; for (const i of held) mean += view.getFloat32(i * REC + 32, true); mean /= held.length;
  for (const i of held) { const t = view.getFloat32(i * REC + 32, true); base -= t * Math.log(mean) + (1 - t) * Math.log(1 - mean); } base /= held.length;

  learner.save(net);
  const sum = k => parts.reduce((n, p) => n + p.stats[k], 0);
  state = { gen, seen: state.seen + fresh.length / REC, games: state.games + sum('games'), nudges: learner.steps, seconds: state.seconds + (Date.now() - t0) / 1000 };
  const line = { ...state, depth: r.depth, rate: r.rate, train: seen.target, held: unseen.target, newest: now.target, heldResult: unseen.result, base, decisive: 1 - sum('draws') / sum('games'), mates: sum('mates') / sum('games'), tooLong: sum('tooLong') / sum('games'), plies: sum('moves') / sum('games'), values: learnedValues(net, boards), playSec: (t1 - t0) / 1000, learnSec: (Date.now() - t1) / 1000, clock: new Date().toISOString() };
  write(dir(`net-${String(gen).padStart(4, '0')}.bin`), net.pack());
  fs.appendFileSync(LOG, JSON.stringify(line) + '\n'); save();
  const v = line.values, pawn = Math.abs(v[0]) > 0.02 ? v[0] : 1;
  console.log(`${time()} gen ${gen} | depth ${r.depth} | ${sum('games')} games, ${(line.decisive * 100).toFixed(0)}% decisive, ${line.plies.toFixed(0)} plies | loss ${seen.target.toFixed(4)} seen, ${unseen.target.toFixed(4)} unseen, ${base.toFixed(4)} guessing | P${v[0].toFixed(2)} N${(v[1]).toFixed(2)} B${(v[2]).toFixed(2)} R${(v[3]).toFixed(2)} Q${(v[4]).toFixed(2)} | play ${line.playSec.toFixed(0)}s learn ${line.learnSec.toFixed(0)}s`);
}
console.log(`${time()} Stopped at generation ${state.gen}. Run again to carry on.`);
for (const w of workers) await w.terminate();
process.exit(0);
