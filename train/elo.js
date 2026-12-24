// Estimates an Elo by playing a stage, exactly as the page plays it, against outside engines of known strength.
//   node train/elo.js play --engines <folder> --who sf1320,sf1500,maia1100 --pairs 50 [--gen 56] [--think 145000]
//     --who sf1700@600000 gives Stockfish more positions a move, --log other.jsonl keeps those games apart, --until 2026-12-24T12:15 stops then,
//     --hold <file> plays one game at a time instead of two while that file exists
//   node train/elo.js report      (prints the scores and writes results/elo.json, which the page and README use)
// The engines are not part of this project. Get them from their own release pages:
//   <folder>/stockfish.exe (or --stockfish path), <folder>/lc0.exe (or --lc0 path), <folder>/maia-1100.pb.gz and so on.
// Every game is kept in results/elo-games.jsonl, so it can be stopped (Ctrl+C or a STOP file) and continued.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import rl from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Board } from '../src/board.js';
import { Net, NetEval, chance } from '../src/net.js';
import { Search } from '../src/search.js';
import { orderOf } from '../src/samples.js';
import { random } from '../src/random.js';

const HERE = fileURLToPath(import.meta.url), ROOT = path.join(path.dirname(HERE), '..'), at = (...p) => path.join(ROOT, ...p);
const flag = (n, d) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : process.argv[i + 1]; };
const MAIN = 'elo-games.jsonl', LOG = at('results', flag('log', MAIN));

// Fifty everyday openings, two moves each. Each is played twice, once with each colour.
const OPENINGS = `e4 e5 Nf3 Nc6|e4 e5 Nf3 Nf6|e4 e5 Nf3 d6|e4 e5 Nc3 Nf6|e4 e5 Bc4 Nf6|e4 e5 f4 exf4|e4 e5 f4 d5|e4 e5 d4 exd4|e4 c5 Nf3 d6|e4 c5 Nf3 Nc6
e4 c5 Nf3 e6|e4 c5 Nc3 Nc6|e4 c5 c3 d5|e4 c5 d4 cxd4|e4 e6 d4 d5|e4 e6 d3 d5|e4 c6 d4 d5|e4 c6 Nc3 d5|e4 d5 exd5 Qxd5|e4 d5 exd5 Nf6
e4 d6 d4 Nf6|e4 g6 d4 Bg7|e4 Nf6 e5 Nd5|e4 Nc6 d4 d5|d4 d5 c4 e6|d4 d5 c4 c6|d4 d5 c4 dxc4|d4 d5 Nf3 Nf6|d4 d5 Bf4 Nf6|d4 d5 Nc3 Nf6
d4 Nf6 c4 e6|d4 Nf6 c4 g6|d4 Nf6 c4 c5|d4 Nf6 c4 e5|d4 Nf6 Bg5 e6|d4 Nf6 Nf3 g6|d4 f5 g3 Nf6|d4 f5 c4 Nf6|d4 e6 c4 b6|d4 d6 e4 g6
c4 e5 Nc3 Nf6|c4 e5 g3 Nf6|c4 c5 Nf3 Nf6|c4 Nf6 Nc3 e6|Nf3 d5 g3 Nf6|Nf3 d5 c4 e6|Nf3 Nf6 c4 g6|b3 e5 Bb2 Nc6|f4 d5 Nf3 Nf6|g3 d5 Bg2 e5`.split(/[|\n]/);
function openingMoves(i) {
  const b = new Board(), out = [];
  for (const t of OPENINGS[i % OPENINGS.length].split(' ')) { const ms = b.legal(), m = ms.find(x => b.san(x, ms).replace(/[+#]/, '') === t); if (m === undefined) throw new Error(`opening ${i}: ${t}`); out.push(m); b.make(m); }
  return out;
}

/**
 * What an opponent's name means. `limit` is what it is told for every move.
 * Stockfish gets a fixed amount of work (about a tenth of a second alone), so a busy PC can't weaken it. Its low levels pick their
 * move after looking only 1 to 6 deep (Skill in its search.h). This always gets past that,
 * yet more work still makes it stronger: ten times as much scored 67 of 100 against this. The bot's own estimate hardly moved, though: 2027 here, 2022 with ten times as much. Maia is meant to be used with 1 node.
 */
export function rival(name) {
  const [, kind, n, nodes] = name.match(/^(sf|maia)(\d+)(?:@(\d+))?$/) || [];
  if (kind === 'sf') return { exe: 'stockfish', limit: `nodes ${nodes || 60000}`, options: { Threads: 1, Hash: 16, UCI_LimitStrength: 'true', UCI_Elo: n } };
  if (kind === 'maia') return { exe: 'lc0', limit: 'nodes 1', net: `maia-${n}.pb.gz`, options: { Threads: 1 } };
  throw new Error('Unknown opponent ' + name);
}

export class Engine {
  constructor(name, cfg) {
    const r = rival(name); this.limit = r.limit; this.waiting = null; this.dead = null;
    this.p = spawn(cfg[r.exe], r.net ? [`--weights=${path.join(cfg.engines, r.net)}`] : [], { windowsHide: true, cwd: path.dirname(cfg[r.exe]) });
    this.p.on('exit', c => { this.dead = new Error(`${name} closed (${c})`); this.waiting?.no(this.dead); }); this.p.on('error', e => { this.dead = e; this.waiting?.no(e); }); this.p.stderr.resume(); this.p.stdin.on('error', () => {});
    rl.createInterface({ input: this.p.stdout }).on('line', l => { if (this.waiting && l.startsWith(this.waiting.word)) { const w = this.waiting; this.waiting = null; clearTimeout(w.t); w.ok(l); } });
    this.ready = (async () => { await this.ask('uci', 'uciok'); for (const [k, v] of Object.entries(r.options)) this.say(`setoption name ${k} value ${v}`); await this.ask('isready', 'readyok'); })();
  }
  say(s) { this.p.stdin.write(s + '\n'); }
  ask(s, word) { if (this.dead) throw this.dead; return new Promise((ok, no) => { this.waiting = { word, ok, no, t: setTimeout(() => no(new Error('no answer to ' + s)), 300000) }; this.say(s); }); }
  async fresh() { this.say('ucinewgame'); await this.ask('isready', 'readyok'); }
  async move(b, played) {
    this.say('position startpos' + (played.length ? ' moves ' + played.join(' ') : ''));
    const u = (await this.ask('go ' + this.limit, 'bestmove')).split(' ')[1], m = b.legal().find(x => b.uci(x) === u);
    if (m === undefined) throw new Error(`illegal move ${u} after ${played.join(' ')}`);
    return m;
  }
  close() { this.p.kill(); }
}

/** The bot as web/app.js runs it: five lines, and a random pick between near-equal moves early on.
 * It thinks for a fixed number of positions, not a time, so a busy PC can't change its strength. 145,000 is what the page's
 * normal half second allowed when measured in Chrome (median 290 a millisecond, i7-10750H). */
class PageBot {
  constructor(gen, think) {
    const net = Net.unpack(new Uint8Array(fs.readFileSync(at('checkpoints', `net-${String(gen).padStart(4, '0')}.bin`)))), boards = JSON.parse(fs.readFileSync(at('results', 'positions.json'), 'utf8')).filter((_, i) => i % 2 === 0).map(f => new Board(f));
    this.s = new Search(new NetEval(net), orderOf(net, boards)); this.think = think;
  }
  fresh() { this.s.forget(); this.nodes = this.depth = this.count = 0; }
  move(b) {
    const r = this.s.think(b, { nodes: this.think, lines: 5 }); this.nodes += r.nodes; this.depth += r.depth; this.count++;
    if (b.n >= 8) return r.move;
    const near = r.moves.filter(x => chance(r.score) - chance(x.score) < 0.025); return near[Math.floor(Math.random() * near.length)].m;
  }
}

export async function playGame(bot, foe, opening, botSide, pause) {
  const b = new Board(), played = []; bot.fresh(); await foe.fresh();
  for (const m of openingMoves(opening)) { played.push(b.uci(m)); b.make(m); }
  let over; while (!(over = b.result()) && b.n < 600) { await pause?.(); const m = b.side === botSide ? await bot.move(b, played) : await foe.move(b, played); played.push(b.uci(m)); b.make(m); }
  return { opening, side: botSide ? 'black' : 'white', score: !over || over.winner < 0 ? 0.5 : over.winner === botSide ? 1 : 0, why: over ? over.why : 'too long', nodes: Math.round(bot.nodes / bot.count), depth: +(bot.depth / bot.count).toFixed(1), moves: played.join(' ') };
}

if (!isMainThread && workerData?.elo) {
  // While the --hold file exists, the second game waits where it is, unless the first player has run out of games.
  const pause = async () => { while (workerData.second && workerData.alone[0] === 0 && cfg.hold && fs.existsSync(cfg.hold)) { if (Date.now() > cfg.until || fs.existsSync(at('STOP'))) throw new Error('stopped while waiting'); await new Promise(ok => setTimeout(ok, 1000)); } };
  const { cfg } = workerData, bot = new PageBot(cfg.gen, cfg.think); let foe, name;
  parentPort.on('message', async j => {
    try { if (j.who !== name) { foe?.close(); foe = new Engine(name = j.who, cfg); await foe.ready; } parentPort.postMessage({ who: j.who, ...(await playGame(bot, foe, j.opening, j.side, pause)) }); }
    catch (e) { foe?.close(); name = null; parentPort.postMessage({ error: e.message }); }
  });
}

const games = (f = LOG) => fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : [];

async function play() {
  os.setPriority(os.constants.priority.PRIORITY_LOW);        // "Idle" on Windows; the engines inherit it
  const engines = path.resolve(flag('engines', 'engines')), cfg = { engines, stockfish: path.resolve(flag('stockfish', path.join(engines, 'stockfish.exe'))), lc0: path.resolve(flag('lc0', path.join(engines, 'lc0.exe'))), gen: +flag('gen', 56), think: +flag('think', 145000) };
  const until = flag('until') ? Date.parse(flag('until')) : Infinity; if (Number.isNaN(until)) throw new Error('--until needs a date and time, such as 2026-12-24T12:15');
  cfg.until = until; cfg.hold = flag('hold') && path.resolve(flag('hold')); const alone = new Int32Array(new SharedArrayBuffer(4));
  const pairs = +flag('pairs', 50), have = new Set(games().map(g => [g.gen, g.think, g.who, g.n].join())), jobs = [];
  for (let i = 0; i < pairs * 2; i++) for (const who of flag('who', 'sf1320').split(',')) if (!have.has([cfg.gen, cfg.think, who, i].join())) jobs.push({ who, n: i, opening: i >> 1, side: i & 1 });
  console.log(`${jobs.length} games to play`);
  // Each worker sticks to one opponent at a time, so engines aren't restarted for every game.
  const take = who => { const i = Math.max(0, jobs.findIndex(j => j.who === who)); return jobs.splice(i, 1)[0]; }; let n = 0;
  await Promise.all([0, 1].map(async k => {
    const w = new Worker(HERE, { workerData: { elo: true, cfg, second: k === 1, alone } }); w.on('error', e => { throw e; }); let who, left = 0, j;
    while (!fs.existsSync(at('STOP')) && Date.now() < until && jobs.length) {
      if (!left--) { who = jobs[Math.min(k, jobs.length - 1)].who; left = 9; } j = take(who);
      const r = await new Promise(ok => { w.once('message', ok); w.postMessage(j); });
      if (r.error) { console.log('ERROR', j.who, r.error); jobs.push(j); if (++n > 20) throw new Error('too many errors'); continue; }
      const { moves, ...rest } = r; fs.appendFileSync(LOG, JSON.stringify({ gen: cfg.gen, think: cfg.think, who: r.who, n: j.n, ...rest, moves }) + '\n');
      if (jobs.length % 20 === 0) console.log(new Date().toTimeString().slice(0, 8), jobs.length, 'left');
    }
    if (k === 0) alone[0] = 1;
    await w.terminate();
  }));
  report(); process.exit(0);
}

const expected = d => 1 / (1 + 10 ** (d / 400));
/** The rating at which the expected score equals the actual one. rows: [opponent's rating, points, games] */
export function solve(rows) { let lo = -1000, hi = 5000; const pts = rows.reduce((s, r) => s + r[1], 0); while (hi - lo > 0.01) { const m = (lo + hi) / 2; if (rows.reduce((s, r) => s + r[2] * expected(r[0] - m), 0) < pts) lo = m; else hi = m; } return (lo + hi) / 2; }
/** Estimate with a 95% range, redrawing whole openings (both colours together) 2,000 times. */
export function estimate(list, anchor) {
  const by = new Map(); for (const g of list) { const k = g.who + g.opening; if (!by.has(k)) by.set(k, []); by.get(k).push(g); }
  const byWho = new Map(); for (const p of by.values()) { if (!byWho.has(p[0].who)) byWho.set(p[0].who, []); byWho.get(p[0].who).push(p); }
  const rows = pick => [...byWho].map(([w, ps]) => { let s = 0, n = 0; for (let i = 0; i < ps.length; i++) for (const g of pick(ps, i)) { s += g.score; n++; } return [anchor(w), s, n]; });
  const rand = random(11), boots = []; for (let k = 0; k < 2000; k++) boots.push(solve(rows(ps => ps[Math.floor(rand() * ps.length)]))); boots.sort((a, b) => a - b);
  return { rating: Math.round(solve(rows((ps, i) => ps[i]))), low: Math.round(boots[50]), high: Math.round(boots[1949]), games: list.length };
}
export function report() {
  const all = games(), sets = new Map(); for (const g of all) { const k = `stage gen ${g.gen}, ${g.think} positions a move`; if (!sets.has(k)) sets.set(k, []); sets.get(k).push(g); }
  for (const [k, list] of sets) {
    console.log(`\n${k}: ${list.length} games, average depth ${(list.reduce((s, g) => s + g.depth, 0) / list.length).toFixed(1)}`);
    for (const w of [...new Set(list.map(g => g.who))].sort()) {
      const l = list.filter(g => g.who === w), c = x => l.filter(g => g.score === x).length, s = l.reduce((a, g) => a + g.score, 0), side = c => { const q = l.filter(g => g.side === c); return (100 * q.reduce((a, g) => a + g.score, 0) / q.length).toFixed(0); };
      const e = w.startsWith('sf') ? estimate(l, x => +x.match(/\d+/)[0]) : null;
      console.log(`  ${w.padEnd(9)} +${c(1)} =${c(0.5)} -${c(0)}  ${(100 * s / l.length).toFixed(1)}%  (white ${side('white')}%, black ${side('black')}%)${e ? `  alone: ${e.rating} (${e.low} to ${e.high})` : ''}`);
    }
    const sf = list.filter(g => g.who.startsWith('sf')); if (sf.length) { const e = estimate(sf, x => +x.match(/\d+/)[0]); console.log(`  All Stockfish levels together: ${e.rating} (95% ${e.low} to ${e.high})`);
      const { gen, think } = list[0], again = games(at('results', 'elo-games-long.jsonl')).filter(g => g.gen === gen && g.think === think), opponents = [...new Set(list.map(g => g.who))].sort().map(who => { const l = list.filter(g => g.who === who), c = x => l.filter(g => g.score === x).length; return { who, won: c(1), drawn: c(0.5), lost: c(0) }; });
      if (think === 145000 && LOG === at('results', MAIN)) fs.writeFileSync(at('results', 'elo.json'), JSON.stringify({ page: { gen, ...e, longer: again.length ? estimate(again, x => +x.match(/\d+/)[0]) : null }, think, opponents }, null, 1) + '\n'); }
  }
}
if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === HERE) process.argv[2] === 'play' ? await play() : report();
