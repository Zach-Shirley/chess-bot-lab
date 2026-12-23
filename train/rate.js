// Rates saved nets by making them play each other and three fixed opponents.
//   node train/rate.js [--pairs 50] [--count 16] [--depth 2] [--gens 0,1,2,...] [--until 20:40]
// Results are kept in results/matches.jsonl, so it can be stopped and continued.
import { Worker } from 'node:worker_threads';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { random } from '../src/random.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), at = (...p) => path.join(ROOT, ...p);
const flag = (n, d) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : process.argv[i + 1]; };
os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
const RUN = flag('run', 'data'), depth = +flag('depth', 2), PAIRS = +flag('pairs', 50), OUT = flag('out', 'results');
let stopAt = Infinity; if (flag('until')) { const [h, m] = flag('until').split(':'), d = new Date(); d.setHours(h, m, 0, 0); stopAt = +d; }

// ---- which nets: evenly spread on a log scale, because the early lessons come fastest
const saved = fs.readdirSync(at(RUN)).filter(f => /^net-\d+\.bin$/.test(f)).map(f => +f.slice(4, 8)).sort((a, b) => a - b), last = saved.at(-1);
let gens = flag('gens') ? flag('gens').split(',').map(Number) : null;
if (!gens) {
  const n = +flag('count', 16), set = new Set([0, last]);
  for (let i = 0; set.size < Math.min(n, saved.length) && i < 400; i++) { set.clear(); set.add(0); for (let j = 0; j < n - 1 + i / 4; j++) set.add(Math.round(last ** (j / (n - 2 + i / 4)))); if (set.size >= n) break; }
  gens = [...set].filter(g => g <= last).sort((a, b) => a - b);
}
const file = g => at(RUN, `net-${String(g).padStart(4, '0')}.bin`), id = g => 'gen' + g, where = n => n.startsWith('gen') ? file(+n.slice(3)) : n;

const games = [];
gens.forEach((g, i) => {
  for (const step of [1, 2, 4]) if (gens[i + step] !== undefined) games.push([id(gens[i + step]), id(g), step === 1 ? 2 : 1]);
  games.push([id(g), 'material', 2]); if (i < 7) games.push([id(g), 'random', 1]); if (i > 3) games.push([id(g), 'handwritten', 2]);
});
games.push(['material', 'random', 1], ['handwritten', 'material', 3]);

fs.mkdirSync(at(OUT), { recursive: true });
const LOG = at(OUT, 'matches.jsonl'), done = new Map();
if (fs.existsSync(LOG)) for (const l of fs.readFileSync(LOG, 'utf8').split('\n')) if (l) { const r = JSON.parse(l); if (r.depth === depth) done.set(`${r.a}|${r.b}`, [...(done.get(`${r.a}|${r.b}`) || []), ...r.pairs]); }

// Deal the work out in small slices so every pairing fills up evenly.
const SLICE = 10, jobs = [];
for (let round = 0; round * SLICE < PAIRS * 3; round++) for (const [a, b, weight] of games) {
  const from = round * SLICE; if (from >= PAIRS * weight || (done.get(`${a}|${b}`) || []).length > from) continue;
  jobs.push({ a, b, from, to: from + SLICE });
}
console.log(`${gens.length} nets: generations ${gens.join(', ')}. ${jobs.length * SLICE * 2} games to play at depth ${depth}.`);
let next = 0; const total = jobs.length;
await Promise.all([0, 1].map(async () => {
  const w = new Worker(new URL('./match.js', import.meta.url)); w.on('error', e => { throw e; });
  while (next < total && Date.now() < stopAt && !fs.existsSync(at('STOP'))) {
    const j = jobs[next++];
    const pairs = await new Promise(ok => { w.once('message', ok); w.postMessage({ ...j, a: where(j.a), b: where(j.b), depth }); });
    fs.appendFileSync(LOG, JSON.stringify({ a: j.a, b: j.b, depth, pairs }) + '\n');
    done.set(`${j.a}|${j.b}`, [...(done.get(`${j.a}|${j.b}`) || []), ...pairs]);
    if (next % 20 === 0) console.log(`${new Date().toTimeString().slice(0, 8)} ${next}/${total}`);
  }
  await w.terminate();
}));

// ---- turn results into ratings: find the numbers that make the actual scores least surprising
const matches = [...done].map(([k, pairs]) => ({ a: k.split('|')[0], b: k.split('|')[1], pairs })).filter(m => [m.a, m.b].every(n => !n.startsWith('gen') || gens.includes(+n.slice(3))));
const names = [...new Set(matches.flatMap(m => [m.a, m.b]))], ix = new Map(names.map((n, i) => [n, i]));
function fit(scores) {      // scores: [i, j, points for i, games]
  const r = new Float64Array(names.length), z = ix.get('material');
  for (let it = 0; it < 4000; it++) {
    const g = new Float64Array(names.length), c = new Float64Array(names.length); let move = 0;
    for (const [i, j, s, n] of scores) { const p = 1 / (1 + Math.exp(r[j] - r[i])); g[i] += s - n * p; g[j] -= s - n * p; const v = n * p * (1 - p); c[i] += v; c[j] += v; }
    for (let i = 0; i < r.length; i++) { const d = Math.max(-1, Math.min(1, g[i] / (c[i] + 1e-9))) * 0.6; r[i] += d; move = Math.max(move, Math.abs(d)); }
    if (move < 1e-6) break;
  }
  return [...r].map(x => (x - r[z]) * 400 / Math.LN10 + 1000);     // our own scale: material-only = 1000
}
// One pretend draw per pairing keeps a 100-0 score from meaning "infinitely better".
const total2 = ps => ps.reduce((n, p) => n + p[0] + p[1], 0), row = (m, ps) => [ix.get(m.a), ix.get(m.b), total2(ps) + 0.5, ps.length * 2 + 1];
const best = fit(matches.map(m => row(m, m.pairs))), rand = random(4), boots = [];
for (let k = 0; k < 400; k++) boots.push(fit(matches.map(m => row(m, m.pairs.map(() => m.pairs[Math.floor(rand() * m.pairs.length)])))));
const table = names.map((n, i) => { const v = boots.map(b => b[i]).sort((x, y) => x - y); return { name: n, rating: Math.round(best[i]), low: Math.round(v[10]), high: Math.round(v[389]), games: matches.filter(m => m.a === n || m.b === n).reduce((s, m) => s + m.pairs.length * 2, 0) }; }).sort((x, y) => x.rating - y.rating);
const detail = matches.map(m => { const all = m.pairs.flat(); return { a: m.a, b: m.b, games: all.length, wins: all.filter(x => x === 1).length, draws: all.filter(x => x === 0.5).length, losses: all.filter(x => x === 0).length }; });
fs.writeFileSync(at(OUT, 'ratings.json'), JSON.stringify({ depth, scale: 'material-only = 1000; only comparable inside this project', table, matches: detail }, null, 1));
for (const t of table) console.log(`${t.name.padEnd(12)} ${String(t.rating).padStart(5)}  (${t.low} to ${t.high})  ${t.games} games`);
for (const m of detail) if (!m.b.startsWith('gen') || m.b === 'gen0') console.log(`${m.a} v ${m.b}: +${m.wins} =${m.draws} -${m.losses}`);
process.exit(0);
