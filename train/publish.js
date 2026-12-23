// Copies the rated nets and the training log to where the page builder looks. "Publish" here means "to the page on this PC".
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { Board } from '../src/board.js'; import { Net, learnedValues } from '../src/net.js';
const at = (...p) => path.join(path.dirname(fileURLToPath(import.meta.url)), '..', ...p), i = process.argv.indexOf('--run'), run = i < 0 ? 'data' : process.argv[i + 1];
const nets = JSON.parse(fs.readFileSync(at('results/ratings.json'))).table.filter(t => t.name.startsWith('gen')).map(t => `net-${t.name.slice(3).padStart(4, '0')}.bin`);
fs.mkdirSync(at('checkpoints'), { recursive: true });
for (const f of nets) fs.copyFileSync(at(run, f), at('checkpoints', f));
for (const f of fs.readdirSync(at('checkpoints'))) if (/^net-\d+\.bin$/.test(f) && !nets.includes(f)) fs.unlinkSync(at('checkpoints', f));

// Real positions from its latest hidden games, for reading off what each net thinks a piece is worth.
const games = fs.readdirSync(at(run)).filter(f => /^games-\d+\.bin$/.test(f)).sort().at(-1), g = fs.readFileSync(at(run, games)), REC = 40, fens = [];
const toFen = r => {
  const side = r[39], grid = Array(64).fill('');
  for (let i = 0; i < 64; i++) { const p = i & 1 ? r[i >> 1] >> 4 : r[i >> 1] & 15; if (!p) continue; const mine = !(p & 8), white = mine !== !!side, c = '.pnbrqk'[p & 7]; grid[side ? i ^ 56 : i] = white ? c.toUpperCase() : c; }
  return [7, 6, 5, 4, 3, 2, 1, 0].map(y => { let s = '', gap = 0; for (let x = 0; x < 8; x++) { const c = grid[y * 8 + x]; if (!c) gap++; else { s += (gap || '') + c; gap = 0; } } return s + (gap || ''); }).join('/') + (side ? ' b' : ' w') + ' - - 0 1';
};
const held = []; for (let i = 0; i < g.length / REC; i++) if (g[i * REC + 38]) held.push(i);
for (let i = 0; i < 150; i++) fens.push(toFen(g.subarray(held[Math.floor((i + .5) * held.length / 150)] * REC)));
fs.writeFileSync(at('results/positions.json'), JSON.stringify(fens, null, 0));
const boards = fens.map(f => new Board(f));
const log = fs.readFileSync(at(run, 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => { const o = JSON.parse(l), f = at(run, `net-${String(o.gen).padStart(4, '0')}.bin`); if (fs.existsSync(f)) o.values = learnedValues(Net.unpack(new Uint8Array(fs.readFileSync(f))), boards); return JSON.stringify(o); });
fs.writeFileSync(at('results/log.jsonl'), log.join('\n') + '\n');
console.log(`${nets.length} stages ready for the page.`);
