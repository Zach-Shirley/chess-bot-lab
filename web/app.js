// The page: a game against any stage of the net's training, and live pictures of what is inside it.
import { Board, START_FEN, F_CAPTURE, mFrom, mTo, mPromo, to64, sqName } from '../src/board.js';
import { Net, NetEval, INPUTS, chance, inputOf } from '../src/net.js';
import { MATE } from '../src/search.js';
import { Learner, writeBoard, readInputs, REC } from '../src/learn.js';
import { orderOf } from '../src/samples.js';
import { $, el, pct, big, short, heat, lineChart } from './view.js';

const D = JSON.parse($('#data').textContent), STAGES = D.stages, LAST = STAGES.length - 1, KEY = 'chessbotlab.v1';
const KINDS = ['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'], SIDE = ['White', 'Black'];
const LEVELS = { quick: ['Quick look', { depth: D.depth }], normal: ['Think a moment', { ms: 500 }], deep: ['Think hard', { ms: 2000 }] };
const calmMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------- the nets
const boards = D.positions.filter((_, i) => i % 2 === 0).map(f => new Board(f));
const nets = new Map();
function netOf(stage) {
  if (!nets.has(stage)) { const s = atob(STAGES[stage].net), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); nets.set(stage, { net: Net.unpack(a), bytes: a }); }
  return nets.get(stage);
}
const worker = new Worker(URL.createObjectURL(new Blob([$('#worker').textContent], { type: 'text/javascript' })));
const sent = new Set();
function sendNet(stage) { if (sent.has(stage)) return; sent.add(stage); const { net, bytes } = netOf(stage); worker.postMessage({ type: 'net', stage, bytes, order: orderOf(net, boards) }); }
worker.onerror = e => toast('The bot stopped working: ' + (e.message || 'reload the page') + '.');

// ---------------------------------------------------------------- the game
let G = { moves: [], stage: LAST, side: 0, level: 'normal', hints: false, watch: null, ...load() };
const b = new Board(START_FEN); let legal = [], over = null, flip = false, sel = -1, cursor = 4, askId = 0, busy = false, paused = false, sans = [], botTimer = 0, lastThought = null;
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY)) || {}, t = new Board();
    if (!Array.isArray(s.moves)) return {};
    for (const m of s.moves) { if (!t.legal().includes(m)) return {}; t.make(m); }
    const st = STAGES.findIndex(x => x.gen === s.gen);
    return { moves: s.moves, stage: st < 0 ? LAST : st, side: s.side ? 1 : 0, level: LEVELS[s.level] ? s.level : 'normal', hints: !!s.hints };
  } catch { return {}; }
}
const keep = () => { try { if (!G.watch) localStorage.setItem(KEY, JSON.stringify({ moves: G.moves, gen: STAGES[G.stage].gen, side: G.side, level: G.level, hints: G.hints })); } catch { /* private window: play on without saving */ } };
const brainNow = () => G.watch ? G.watch[b.side] : G.stage;
const botTurn = () => !over && (G.watch ? !paused : b.side !== G.side);
let toastTimer; function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => e.classList.remove('on'), 4000); }

function refresh(animate) {
  legal = b.legal(); over = b.result(legal); if (b.n > 1200) over ||= { winner: -1, why: 'a very long game' };
  drawBoard(animate); drawWho(); drawMoves(); think(); drawMind(); drawInside(); resetLesson(); keep();
}
function rebuild() { b.load(START_FEN); sans = []; for (const m of G.moves) { sans.push(b.san(m)); b.make(m); } sel = -1; $('#promo').hidden = true; lastThought = null; placeAll(); refresh(); }
function play(m, slide = true) {
  clearTimeout(botTimer); sans.push(b.san(m, legal)); movePieces(m, slide); G.moves.push(m); b.make(m); sel = -1; refresh();
}
function newGame(side = G.side) { G.moves = []; G.side = side; G.watch = null; paused = false; flip = side === 1; rebuild(); }
function undo() { if (!G.moves.length) return; G.moves.pop(); if (!G.watch && b.n > 1) while (G.moves.length && G.moves.length % 2 !== G.side) G.moves.pop(); if (G.watch) paused = true; rebuild(); drawTools(); }

function think() {
  const id = ++askId; busy = false; clearTimeout(botTimer);
  if (over || (!botTurn() && !(G.hints && !G.watch))) { if (!over) quietLook(); return; }
  busy = true; const stage = brainNow(); sendNet(stage);
  worker.postMessage({ type: 'think', id, stage, start: START_FEN, moves: G.moves, lines: 5, ...(botTurn() ? LEVELS[G.level][1] : { ms: 500 }) });
  thinkStart = performance.now();
}
let thinkStart = 0;
// No search on your own turn unless you ask for ideas; the bar then shows its first impression.
function quietLook() { const ev = evalOf(brainNow()); ev.reset(b); setBar(b.side ? 1 - chance(ev.score(b)) : chance(ev.score(b))); }
worker.onmessage = ({ data }) => {
  if (data.id !== askId || !data.moves.length) return;
  lastThought = { ...data, side: b.side, stage: brainNow(), names: data.moves.map(x => x.line[0]) };
  setBar(b.side ? 1 - chance(data.score) : chance(data.score)); drawMind();
  if (data.type !== 'done') return;
  busy = false; drawMind();
  if (!botTurn()) { drawArrow(); return; }
  // Early on, pick between moves it likes about equally, so games differ.
  let m = data.move; const top = chance(data.score);
  if (b.n < 8) { const near = data.moves.filter(x => top - chance(x.score) < 0.025); m = near[Math.floor(Math.random() * near.length)].m; }
  const wait = Math.max(0, (G.watch ? 650 : 450) - (performance.now() - thinkStart));
  botTimer = setTimeout(() => { if (data.id === askId) play(m); }, wait);
};

// ---------------------------------------------------------------- the board
const boardEl = $('#board'), squares = [], pieces = new Map();
const view = s => { const f = s & 7, r = s >> 4; return flip ? [7 - f, r] : [f, 7 - r]; };
const src = p => D.art[`${KINDS[p & 7]}-${p >> 3 ? 'black' : 'white'}`];
for (let i = 0; i < 64; i++) { const e = el('button', { class: 'sq', role: 'gridcell', tabindex: -1 }); e.i = i; squares.push(e); boardEl.append(e); }
const sqAt = i => { const x = i & 7, y = i >> 3; return flip ? y * 16 + 7 - x : (7 - y) * 16 + x; };
const cellOf = s => { const [x, y] = view(s); return y * 8 + x; };
const put = (img, s) => { const [x, y] = view(s); img.style.transform = `translate(${x * 100}%, ${y * 100}%)`; };
function addPiece(s, p) { const img = el('img', { class: 'pc', src: src(p), alt: '', draggable: 'false', width: 288, height: 288 }); put(img, s); boardEl.append(img); pieces.set(s, img); return img; }
function placeAll() { for (const p of pieces.values()) p.remove(); pieces.clear(); for (let s = 0; s < 128; s++) if (!(s & 0x88) && b.sq[s]) addPiece(s, b.sq[s]); }
function movePieces(m, slide) {
  const a = mFrom(m), z = mTo(m), us = b.side, go = (x, y) => { const p = pieces.get(x); pieces.delete(x); pieces.set(y, p); p.classList.add('move'); if (!slide) { p.style.transition = 'none'; put(p, y); p.offsetWidth; p.style.transition = ''; } else put(p, y); setTimeout(() => p.classList.remove('move'), 260); return p; };
  if (m & F_CAPTURE) { const v = m & (1 << 18) ? z + (us ? 16 : -16) : z, p = pieces.get(v); pieces.delete(v); setTimeout(() => p.remove(), slide && !calmMotion ? 170 : 0); }
  const p = go(a, z); if (mPromo(m)) p.src = src(us * 8 + mPromo(m));
  if (m & (1 << 19)) z > a ? go(a + 3, a + 1) : go(a - 4, a - 1);
}
function drawBoard() {
  const last = G.moves.at(-1), check = b.inCheck() ? b.king[b.side] : -1, mine = sel >= 0 ? legal.filter(m => mFrom(m) === sel) : [];
  $('.arrow', boardEl)?.remove();
  squares.forEach((e, i) => {
    const s = sqAt(i), p = b.sq[s], go = mine.some(m => mTo(m) === s), x = i & 7, y = i >> 3;
    e.s = s; e.className = 'sq' + ((x + y) % 2 ? ' d' : '') + (last !== undefined && (mFrom(last) === s || mTo(last) === s) ? ' last' : '') + (s === sel ? ' sel' : '') + (s === check ? ' check' : '') + (go ? ' go' + (p ? ' full' : '') : '');
    e.replaceChildren(...[x === 0 && el('s', { class: 'r', 'aria-hidden': 'true' }, String((s >> 4) + 1)), y === 7 && el('s', { class: 'f', 'aria-hidden': 'true' }, 'abcdefgh'[s & 7]), go && el('u')].filter(Boolean));
    e.setAttribute('aria-label', `${sqName(s)}, ${p ? SIDE[p >> 3].toLowerCase() + ' ' + KINDS[p & 7] : 'empty'}${go ? ', can move here' : ''}`);
    e.setAttribute('aria-selected', s === sel); e.tabIndex = s === cursor ? 0 : -1;
  });
}
const canMove = () => !over && !G.watch && b.side === G.side;
function pick(s) {
  if (!canMove()) return;
  const options = legal.filter(m => mFrom(m) === sel && mTo(m) === s);
  if (options.length) return options.length > 1 ? askPromo(options) : play(options[0]);
  sel = sel !== s && b.sq[s] && b.sq[s] >> 3 === b.side ? s : -1; drawBoard();
}
function askPromo(options, slide) {
  const box = $('#promo'), row = el('div', { role: 'dialog', 'aria-label': 'Choose a piece' }, [5, 4, 3, 2].map(k => el('button', { 'aria-label': KINDS[k], onclick: () => { box.hidden = true; play(options.find(m => mPromo(m) === k), slide); } }, el('img', { src: src(b.side * 8 + k), alt: '' }))));
  box.replaceChildren(row); box.hidden = false; setTimeout(() => $('button', row).focus());   // after the click that opened it has finished moving focus
  box.onclick = e => { if (e.target === box) closePromo(); };
}
function closePromo() { $('#promo').hidden = true; sel = -1; placeAll(); drawBoard(); squares[cellOf(cursor)].focus(); }

document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#promo').hidden) closePromo(); });

let drag = null, wasSel = false;
boardEl.addEventListener('pointerdown', e => {
  const q = e.target.closest('.sq'); if (!q || e.button) return;
  const s = q.s; cursor = s;
  if (!canMove()) return;
  if (b.sq[s] && b.sq[s] >> 3 === b.side) { wasSel = sel === s; sel = s; drawBoard(); drag = { s, x: e.clientX, y: e.clientY, img: pieces.get(s), on: false, id: e.pointerId }; try { boardEl.setPointerCapture(e.pointerId); } catch { /* the pointer already left */ } } else pick(s);
});
boardEl.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
  drag.on = true; drag.img.classList.add('drag'); const r = boardEl.getBoundingClientRect(), c = r.width / 8;
  drag.img.style.transform = `translate(${e.clientX - r.left - c / 2}px, ${e.clientY - r.top - c / 2}px)`;
});
const drop = (e, cancel) => {
  if (!drag || e.pointerId !== drag.id) return; const d = drag; drag = null; d.img.classList.remove('drag');
  if (!d.on) { if (wasSel) { sel = -1; drawBoard(); } return; }
  const r = boardEl.getBoundingClientRect(), x = Math.floor((e.clientX - r.left) / r.width * 8), y = Math.floor((e.clientY - r.top) / r.height * 8);
  const to = cancel || x < 0 || y < 0 || x > 7 || y > 7 ? -1 : sqAt(y * 8 + x), o = legal.filter(m => mFrom(m) === d.s && mTo(m) === to);
  if (o.length > 1) { put(d.img, to); askPromo(o, false); } else if (o.length) play(o[0], false); else put(d.img, d.s);
};
boardEl.addEventListener('pointerup', e => drop(e)); boardEl.addEventListener('pointercancel', e => drop(e, true));
boardEl.addEventListener('click', e => { if (e.detail === 0) { const q = e.target.closest('.sq'); if (q) { cursor = q.s; pick(q.s); squares[cellOf(cursor)].focus(); } } });   // Enter or Space
boardEl.addEventListener('keydown', e => {
  const d = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
  if (e.key === 'Escape') { sel = -1; drawBoard(); return; }
  if (!d) return; e.preventDefault(); const i = cellOf(cursor), x = (i & 7) + d[0], y = (i >> 3) + d[1];
  if (x < 0 || y < 0 || x > 7 || y > 7) return; squares[i].tabIndex = -1; cursor = sqAt(y * 8 + x); const q = squares[y * 8 + x]; q.tabIndex = 0; q.focus();
});
function drawArrow() {
  $('.arrow', boardEl)?.remove(); if (!lastThought || !G.hints || over || G.watch || b.side !== G.side) return;
  const c = s => view(s).map(v => v * 100 + 50), [x1, y1] = c(mFrom(lastThought.move)), [x2, y2] = c(mTo(lastThought.move)), L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L, ex = x2 - ux * 34, ey = y2 - uy * 34;
  boardEl.append(el('s:svg', { class: 'arrow', viewBox: '0 0 800 800', 'aria-hidden': 'true' }, el('s:path', { d: `M${x1 + ux * 22} ${y1 + uy * 22}L${ex} ${ey}`, stroke: '#5cb8f0', 'stroke-width': 13, 'stroke-linecap': 'round', opacity: .85 }), el('s:path', { d: `M${x2} ${y2}L${ex - uy * 24} ${ey + ux * 24}L${ex + uy * 24} ${ey - ux * 24}Z`, fill: '#5cb8f0', opacity: .95 })));
}

// ---------------------------------------------------------------- panels
let white = 0.5;
function setBar(w) { if (over) w = over.winner < 0 ? .5 : over.winner ? 0 : 1; white = w; const e = $('#bar'); e.classList.toggle('flip', flip); $('i', e).style.height = Math.max(2, Math.min(98, w * 100)) + '%'; e.setAttribute('aria-label', `The bot gives White ${pct(w)} of the point`); drawWho(); }
const signed = n => n > 0 ? '+' + n : n < 0 ? '−' + -n : '0';
const stageName = i => `Stage ${i + 1}`;
function drawWho() {
  const top = flip ? 0 : 1; for (const [id, c] of [['#whoTop', top], ['#whoBottom', top ^ 1]]) {
    const name = G.watch ? `${stageName(G.watch[c])}, ${SIDE[c].toLowerCase()}` : c === G.side ? 'You' : stageName(G.stage);
    const e = $(id); e.className = 'who' + (!over && b.side === c ? ' on' : ''); e.replaceChildren(el('b', {}, name), el('span', {}, over ? (over.winner === c ? 'Won' : over.winner < 0 ? 'Draw' : 'Lost') : `${pct(c ? 1 - white : white)} by its reckoning`));
  }
}
function drawMoves() {
  const out = []; sans.forEach((s, i) => { if (i % 2 === 0) out.push(el('i', {}, `${i / 2 + 1}. `)); out.push(i === sans.length - 1 ? el('b', {}, s) : s, ' '); });
  const e = $('#moves'); e.replaceChildren(...(out.length ? out : ['No moves yet.'])); e.scrollTop = 1e6; $('#opening').textContent = sans.length ? `${Math.ceil(sans.length / 2)} ${sans.length < 3 ? 'move' : 'moves'}` : '';
}
function scoreText(s) { if (Math.abs(s) > MATE - 200) { const n = Math.ceil((MATE - Math.abs(s)) / 2); return s > 0 ? `mate in ${n}` : `mated in ${n}`; } return pct(chance(s)); }
function drawMind() {
  const note = $('#mindNote'), list = $('#ideas'), t = lastThought, yours = canMove();
  $('#hintBox').hidden = !!G.watch; $('#hints').checked = G.hints;
  const old = t && !busy && (over || t.side !== b.side);   // these ideas belong to the move already on the board
  $('#mindTitle').textContent = yours && G.hints && !old ? 'What it would play for you' : old ? (G.watch ? `What stage ${t.stage + 1} considered` : 'What it considered last move') : G.watch ? `What stage ${brainNow() + 1} is thinking` : "What it's thinking";
  if (over) { note.textContent = over.winner < 0 ? `A draw: ${over.why}.` : `${SIDE[over.winner]} wins by ${over.why}.`; if (!t) list.replaceChildren(); return; }
  if (!t) { note.textContent = G.watch && paused ? 'Paused.' : yours ? 'Your move. Its ideas appear here when it thinks.' : 'Thinking...'; list.replaceChildren(); return; }
  const fresh = busy || t.side === b.side;
  note.textContent = `${busy ? 'Looking' : 'Looked'} ${t.depth} ${t.depth === 1 ? 'move' : 'moves'} ahead, ${t.nodes.toLocaleString('en')} positions${G.watch && paused ? '. Paused.' : yours && !fresh ? '. Your move.' : '.'}`;
  list.replaceChildren(...t.moves.map((x, i) => el('li', { class: (old ? x.m === G.moves.at(-1) : i === 0) ? 'top' : null, title: x.line.join(' ') }, el('b', {}, t.names[i]), el('div', {}, el('div', { class: 'track' }, el('i', { style: `width:${Math.max(1, chance(x.score) * 100)}%` })), el('div', { class: 'pv' }, (old && x.m === G.moves.at(-1) ? 'Played. ' : '') + (x.line.length > 1 ? `Expects ${x.line[1]} in reply` : '') || ' ')), el('em', {}, scoreText(x.score)))));
}
function drawTools() {
  const lv = el('select', { 'aria-label': 'How long it thinks', onchange: e => { G.level = e.target.value; keep(); if (botTurn()) think(); } }, Object.entries(LEVELS).map(([k, [n]]) => el('option', { value: k, selected: k === G.level }, n)));
  $('#tools').replaceChildren(
    ...(G.watch ? [el('button', { class: 'btn main', onclick: () => { paused = !paused; drawTools(); refresh(); } }, paused ? 'Carry on' : 'Pause'), el('button', { class: 'btn', onclick: () => { newGame(); drawTools(); drawStage(); } }, 'Stop watching')]
      : [el('button', { class: 'btn main', onclick: () => newGame(0) }, 'New game as White'), el('button', { class: 'btn', onclick: () => newGame(1) }, 'As Black')]),
    el('button', { class: 'btn', onclick: undo }, 'Undo'), el('button', { class: 'btn', onclick: () => { flip = !flip; for (const [s, p] of pieces) put(p, s); setBar(white); drawBoard(); drawCells(); drawArrow(); } }, 'Flip'), lv);
}
function record(gen, foe) { const m = D.matches.find(m => m.a === 'gen' + gen && m.b === foe); return m && { score: m.wins + m.draws / 2, ...m }; }
function drawStage() {
  const s = STAGES[G.stage], m = record(s.gen, 'material'), r = record(s.gen, 'random');
  let line = s.gen ? `After ${big(s.games)} games against itself and ${s.minutes < 1 ? 'under a minute' : s.minutes === 1 ? 'a minute' : s.minutes + ' minutes'} of training. ` : 'Untrained: its brain is random numbers. ';
  if (r && r.score / r.games < .9) line += `It scored ${pct(r.score / r.games)} against random moves.`; else if (m) line += `It scored ${pct(m.score / m.games)} against a bot that only counts pieces.`;
  const rivals = el('select', { id: 'rival', 'aria-label': 'Which stage it plays' }, STAGES.map((x, i) => i === G.stage ? null : el('option', { value: i, selected: i === Math.max(0, G.stage - 4) || (G.stage === 0 && i === LAST) }, `against stage ${i + 1}`)).filter(Boolean));
  $('#stageInfo').replaceChildren(el('div', { class: 'stage' }, el('h2', {}, `Stage ${G.stage + 1} of ${STAGES.length}`), el('div', { class: 'num' }, signed(s.rating), el('small', {}, `likely ${signed(s.low)} to ${signed(s.high)}`)), el('p', {}, line, ' Strength is on this page\'s own scale, not a human chess rating: 0 is a bot that only counts pieces, and random moves score ' + signed(D.yard.find(y => y.name === 'random').rating) + '.'),
    D.elo?.gen === s.gen ? el('p', { class: 'elo' }, el('b', {}, `About ${D.elo.rating} Elo`), ` (likely ${D.elo.low} to ${D.elo.high}) on Stockfish\'s scale, at half a second a move. It\'s an estimate from ${D.elo.games} games against that chess engine, not a Chess.com or FIDE rating. `, D.elo.longer ? `With ten times the work for Stockfish, ${D.elo.longer.games} more games gave ${D.elo.longer.rating} (likely ${D.elo.longer.low} to ${D.elo.longer.high}).` : '') : null,
    el('div', { class: 'row' }, el('button', { class: 'btn', disabled: G.stage === 0, onclick: () => setStage(G.stage - 1) }, 'Weaker'), el('button', { class: 'btn', disabled: G.stage === LAST, onclick: () => setStage(G.stage + 1) }, 'Stronger'), el('button', { class: 'btn', onclick: () => watch(+$('#rival').value) }, 'Watch it play'), rivals)));
}
function watch(rival) { G.moves = []; G.watch = Math.random() < .5 ? [G.stage, rival] : [rival, G.stage]; paused = false; flip = G.watch[0] === rival; sendNet(rival); rebuild(); drawTools(); toast(`Stage ${G.watch[0] + 1} is White, stage ${G.watch[1] + 1} is Black.`); }
function setStage(i, quiet) {
  if (i === G.stage && !quiet) return; if (G.watch) { G.moves = []; G.watch = null; flip = G.side === 1; } G.stage = i; paused = false; lastThought = null; stopFilm(); resetLesson();
  drawStage(); drawTimeline(); drawTools(); if (!quiet) { drawCharts(); rebuild(); if (G.moves.length) toast(`Stage ${i + 1} takes over this game.`); }
}

// ---------------------------------------------------------------- strength over training
const niceTicks = (max, n) => { const raw = max / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].find(k => k * p >= raw) * p, out = []; for (let v = 0; v <= max; v += step) out.push(v); return out; };
function drawTimeline() {
  const box = $('#timeline'), W = Math.max(300, box.clientWidth), H = W < 560 ? 270 : 310, L = 46, R = W < 560 ? 14 : 170, T = 20, B = 42;
  const all = [...STAGES.flatMap(s => [s.low, s.high]), ...D.yard.map(y => y.rating)], span = Math.max(...all) - Math.min(...all), step = span > 1600 ? 500 : 200, lo = Math.floor(Math.min(...all) / step) * step, hi = Math.ceil((Math.max(...all) + 20) / step) * step;
  const X = s => L + 14 + s / STAGES[LAST].seen * (W - L - R - 28), Y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const svg = el('s:svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'radiogroup', 'aria-label': 'Stage of training to play' });
  for (let v = lo; v <= hi; v += step) svg.append(el('s:line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'grid' }), el('s:text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'tick' }, signed(v)));
  const names = { random: 'Random moves', material: 'Only counts pieces', handwritten: 'My hand-written rules' }, ys = D.yard.map(y => ({ ...y, at: Y(y.rating) })).sort((a, b) => a.at - b.at);
  for (let i = 1; i < ys.length; i++) ys[i].ty = Math.max(ys[i].at, (ys[i - 1].ty ?? ys[i - 1].at) + 16);
  for (const y of ys) svg.append(el('s:line', { x1: L, x2: W - R, y1: y.at, y2: y.at, class: 'yard' }), W < 560 ? el('s:text', y.name === 'random' ? { x: W - R - 2, y: y.at - 5, 'text-anchor': 'end' } : { x: L + 4, y: y.at + (y.name === 'material' ? 15 : -6) }, names[y.name]) : el('s:text', { x: W - R + 8, y: (y.ty ?? y.at) + 4 }, names[y.name]));
  let used = -99; for (const v of niceTicks(STAGES[LAST].seen, 6)) { const x = X(v); if (x > W - R || x - used < 46) continue; used = x; svg.append(el('s:text', { x, y: H - 22, 'text-anchor': 'middle', class: 'tick' }, v ? short(v) : 'none')); }
  svg.append(el('s:text', { x: (L + W - R) / 2, y: H - 4, 'text-anchor': 'middle' }, 'Practice positions so far'));
  svg.append(el('s:path', { d: 'M' + STAGES.map(s => `${X(s.seen).toFixed(1)} ${Y(s.rating).toFixed(1)}`).join('L'), fill: 'none', stroke: '#d3394a', 'stroke-width': 2, opacity: .7 }));
  STAGES.forEach((s, i) => svg.append(el('s:g', { class: 'pt' + (i === G.stage ? ' on' : ''), role: 'radio', 'aria-checked': i === G.stage, tabindex: i === G.stage ? 0 : -1, 'aria-label': `Stage ${i + 1}, strength ${signed(s.rating)}`, onclick: () => { setStage(i); $('.pt.on').focus({ preventScroll: true }); } },
    el('s:title', {}, `Stage ${i + 1}: ${signed(s.rating)} (95% range ${signed(s.low)} to ${signed(s.high)}), ${big(s.seen)} positions`),
    el('s:rect', { class: 'halo', x: X(s.seen) - 13, y: Y(s.rating) - 22, width: 26, height: 44, rx: 13, fill: 'transparent' }), el('s:line', { class: 'err', x1: X(s.seen), x2: X(s.seen), y1: Y(s.low), y2: Y(s.high) }), el('s:circle', { class: 'dot', cx: X(s.seen), cy: Y(s.rating), r: W < 560 ? 6 : 7 }))));
  svg.addEventListener('keydown', e => { const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (!d) return; e.preventDefault(); setStage(Math.max(0, Math.min(LAST, G.stage + d))); $('.pt.on').focus(); });
  box.replaceChildren(svg);
}

// ---------------------------------------------------------------- inside the net
const evals = new Map(); const evalOf = i => { if (!evals.has(i)) { if (evals.size > 3) evals.delete(evals.keys().next().value); evals.set(i, new NetEval(netOf(i).net)); } return evals.get(i); };
let cell = -1, kind = 2, foe = 0, film = 0, filmAt = -1;
const shown = () => filmAt >= 0 ? filmAt : G.stage;
function drawInside() { drawCells(); drawMap(); }
// The network drawn whole: pieces on the left (or top), 256 hidden numbers in the middle, the verdict at the end.
const cv = $('#cells'), sprites = Object.fromEntries(Object.entries(D.art).map(([k, v]) => { const i = new Image(); i.onload = () => { flow.dirty = true; }; i.src = v; return [k, i]; }));
const flow = { piece: -1, links: [], dirty: true, seen: false };
function layout() {
  const W = Math.max(280, cv.parentElement.clientWidth), wide = W > 760, S = wide ? Math.min(330, W * .29) : Math.min(330, W - 40);
  const H = wide ? S + 40 : S * 2 + 190, gap = wide ? (W - S * 2 - 140) / 2 : 0;
  const A = wide ? [0, 34] : [(W - S) / 2, 28], B2 = wide ? [S + gap, 34] : [(W - S) / 2, S + 84], C = wide ? [W - 140, 34] : [(W - S) / 2, S * 2 + 118];
  return { W, H, S, wide, A, B: B2, C, c: S / 16, q: S / 8 };
}
let L = layout();
const cellXY = j => { const r = (j >> 4) + (j >= 128 ? .35 : 0), k = (L.S / 16.35); return [L.B[0] + (j & 15) * L.c, L.B[1] + r * k, k]; };
const gauge = () => L.wide ? { x: L.C[0] + 20, y: L.C[1], w: 34, h: L.S } : { x: L.C[0], y: L.C[1] + 4, w: L.S, h: 30 };
/** How much worse would the side that owns this piece think it's doing without it? */
function worthNow(ev, s) {
  const p = b.sq[s], { w1, h } = netOf(G.stage).net, base = chance(ev.raw(b) * 400), add = k => { for (let v = 0; v < 2; v++) { const w = inputOf(p, s, v) * h; for (let j = 0; j < h; j++) ev.acc[v * h + j] += k * w1[w + j]; } };
  add(-1); const gone = chance(ev.raw(b) * 400); add(1); return (p >> 3) === b.side ? base - gone : gone - base;
}
function drawCells() {
  const st = G.stage, net = netOf(st).net, ev = evalOf(st), h = net.h; ev.reset(b);
  const hid = ev.hidden(b), raw = ev.raw(b), push = hid.map((v, j) => v * net.w2[j]), top = Math.max(1e-6, ...push.map(Math.abs));
  Object.assign(flow, { hid, push, top, raw, dirty: true });
  if (flow.piece >= 0 && !b.sq[flow.piece]) flow.piece = -1;
  // The strongest connections that are really carrying something at this moment
  const links = [];
  for (let s = 0; s < 128; s++) { if (s & 0x88 || !b.sq[s] || (flow.piece >= 0 && s !== flow.piece)) continue;
    const mine = [];
    for (let j = 0; j < h * 2; j++) { if (hid[j] <= 0 || hid[j] >= 1 || (cell >= 0 && j !== cell)) continue; const w = net.w1[inputOf(b.sq[s], s, j < h ? b.side : b.side ^ 1) * h + (j % h)] * net.w2[j]; mine.push({ s, j, w }); }
    mine.sort((x, y) => Math.abs(y.w) - Math.abs(x.w)); links.push(...mine.slice(0, flow.piece >= 0 ? 24 : cell >= 0 ? 1 : 2)); }
  flow.links = links; flow.max = Math.max(1e-6, ...links.map(l => Math.abs(l.w)));
  flow.out = [...push.keys()].filter(j => cell < 0 || j === cell).sort((x, y) => Math.abs(push[y]) - Math.abs(push[x])).slice(0, 26);
  const on = b.count[0] + b.count[1], awake = hid.reduce((n, v) => n + (v > 0), 0); $('#seeCount').textContent = `Right now ${on} are on and ${768 - on} are off.`;
  $('#cellsCap').textContent = flow.piece >= 0 ? (() => { const p = b.sq[flow.piece], w = worthNow(ev, flow.piece), nm = `The ${SIDE[p >> 3].toLowerCase()} ${KINDS[p & 7]} on ${sqName(flow.piece)}`; return (p & 7) === 6 ? `${nm} can't be taken away, but where it stands still counts. These are its strongest pushes.` : `${nm}: without it, ${SIDE[p >> 3]} would think its chances were ${Math.abs(w * 100).toFixed(1)}% ${w >= 0 ? 'lower' : 'higher'}.`; })()
    : cell >= 0 && hid[cell] === 0 ? `Hidden number ${(cell & 127) + 1} is switched off for this position. Try a coloured one, or see its map below.`
    : cell >= 0 ? `Hidden number ${(cell & 127) + 1}, from ${SIDE[cell < 128 ? b.side : b.side ^ 1]}'s side: it's at ${hid[cell].toFixed(2)} and moves the opinion ${push[cell] >= 0 ? 'up' : 'down'} by ${Math.abs(push[cell]).toFixed(2)}. Its map is below.`
      : `${awake} of 256 hidden numbers are awake. Blue argues for ${SIDE[b.side]}, red against. This is its first impression, before looking ahead. Tap a piece or a hidden number to follow it.`;
  paintFlow(0);
}
function paintFlow(t) {
  const d = Math.min(2, devicePixelRatio || 1); if (cv.width !== Math.round(L.W * d) || cv.height !== Math.round(L.H * d)) { cv.width = Math.round(L.W * d); cv.height = Math.round(L.H * d); cv.style.width = L.W + 'px'; }
  const c = cv.getContext('2d'), { A, q, S, wide } = L; c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, L.W, L.H); c.lineCap = 'round';
  
  c.save(); c.beginPath(); c.roundRect(A[0], A[1], S, S, 14); c.clip();
  for (let i = 0; i < 64; i++) { const x = i & 7, y = i >> 3; c.fillStyle = (x + y) % 2 ? '#3d1a20' : '#59303a'; c.fillRect(A[0] + x * q, A[1] + y * q, q, q); } c.restore();
  const mid = s => { const [x, y] = view(s); return [A[0] + (x + .5) * q, A[1] + (y + .5) * q]; }, g = gauge(), p = chance(flow.raw * 400);
  const end = wide ? [g.x, g.y + g.h * (1 - p)] : [g.x + g.w * p, g.y];
  const curve = (a, z, col, w, al, k) => {
    const h1 = wide ? [a[0] + (z[0] - a[0]) * .5, a[1]] : [a[0], a[1] + (z[1] - a[1]) * .5], h2 = wide ? [a[0] + (z[0] - a[0]) * .5, z[1]] : [z[0], a[1] + (z[1] - a[1]) * .5];
    c.globalAlpha = al; c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.moveTo(...a); c.bezierCurveTo(...h1, ...h2, ...z); c.stroke();
    if (t) { const u = (t / 1900 + k * .618) % 1, v = 1 - u, at = i => v * v * v * a[i] + 3 * v * v * u * h1[i] + 3 * v * u * u * h2[i] + u * u * u * z[i]; c.globalAlpha = Math.min(1, al * 2) * Math.sin(u * Math.PI); c.fillStyle = col; c.beginPath(); c.arc(at(0), at(1), 1.4 + w, 0, 7); c.fill(); }
    c.globalAlpha = 1;
  };
  const cc = j => { const [x, y, k] = cellXY(j); return [x + L.c / 2 - 1, y + k / 2 - 1]; }, blue = '#5cb8f0', red = '#ff5562';
  flow.links.forEach((l, i) => { const v = Math.abs(l.w) / flow.max; curve(mid(l.s), cc(l.j), l.w > 0 ? blue : red, .5 + v * 1.6, .12 + v * .5, i); });
  flow.out.forEach((j, i) => { const v = Math.abs(flow.push[j]) / flow.top; if (v > .02) curve(cc(j), end, flow.push[j] > 0 ? blue : red, .5 + v * 2, .1 + v * .5, i + 7); });
  for (let s = 0; s < 128; s++) if (!(s & 0x88) && b.sq[s]) { const [x, y] = mid(s), im = sprites[`${KINDS[b.sq[s] & 7]}-${b.sq[s] >> 3 ? 'black' : 'white'}`]; if (s === flow.piece) { c.fillStyle = '#f6b740aa'; c.fillRect(x - q / 2, y - q / 2, q, q); } c.globalAlpha = flow.piece >= 0 && s !== flow.piece ? .45 : 1; if (im.complete) c.drawImage(im, x - q / 2, y - q / 2, q, q); c.globalAlpha = 1; }
  c.font = '600 14px Inter, sans-serif'; c.fillStyle = '#e2d2cf'; c.strokeStyle = '#1b0d11'; c.lineWidth = 6; c.lineJoin = 'round';
  for (const [t2, x, y] of [['Your board', A[0], A[1] - 12], ['256 hidden numbers', L.B[0], L.B[1] - 12], ['Its opinion', wide ? L.C[0] + 6 : L.C[0], L.C[1] - (wide ? 12 : 8)]]) { c.strokeText(t2, x, y); c.fillText(t2, x, y); }
  flow.push.forEach((v, j) => { const [x, y, k] = cellXY(j); c.fillStyle = '#160b0e'; c.beginPath(); c.roundRect(x - 1, y - 1, L.c, k, 4); c.fill(); c.fillStyle = heat(v / flow.top); c.beginPath(); c.roundRect(x, y, L.c - 2.5, k - 2.5, 3.5); c.fill(); if (j === cell) { c.strokeStyle = '#fff'; c.lineWidth = 2.5; c.stroke(); } });
  c.fillStyle = '#2a171c'; c.beginPath(); c.roundRect(g.x, g.y, g.w, g.h, 15); c.fill(); c.save(); c.clip(); const gr = wide ? c.createLinearGradient(0, g.y, 0, g.y + g.h) : c.createLinearGradient(g.x + g.w, 0, g.x, 0); gr.addColorStop(0, '#ff6f7a'); gr.addColorStop(1, '#8a1426'); c.fillStyle = gr; wide ? c.fillRect(g.x, g.y + g.h * (1 - p), g.w, g.h) : c.fillRect(g.x, g.y, g.w * p, g.h); c.fillStyle = '#ffffff70'; wide ? c.fillRect(g.x, g.y + g.h / 2 - 1, g.w, 2) : c.fillRect(g.x + g.w / 2 - 1, g.y, 2, g.h); c.restore();
  c.fillStyle = '#f8efec'; c.font = '700 20px Unbounded, Inter, sans-serif'; c.fillText(pct(p), wide ? g.x + g.w + 7 : g.x, wide ? Math.max(g.y + 18, Math.min(g.y + g.h - 24, end[1] + 5)) : g.y + g.h + 26); c.font = '500 13px Inter, sans-serif'; c.fillStyle = '#cfbdbb'; c.fillText('for ' + SIDE[b.side], wide ? g.x + g.w + 7 : g.x + 74, wide ? Math.max(g.y + 38, Math.min(g.y + g.h - 5, end[1] + 25)) : g.y + g.h + 25);
}
// The moving dots only run while the picture is on screen, at about 30 frames a second.
let flowTick = 0; new IntersectionObserver(([e]) => { flow.seen = e.isIntersecting; if (flow.seen && !flowTick) flowTick = requestAnimationFrame(runFlow); }).observe(cv);
let flowLast = 0; function runFlow(t) { if (!flow.seen || document.hidden) { flowTick = 0; return; } flowTick = requestAnimationFrame(runFlow); if (t - flowLast < 30 || (calmMotion && !flow.dirty)) return; flowLast = t; flow.dirty = false; paintFlow(calmMotion ? 0 : t); }
document.addEventListener('visibilitychange', () => { if (!document.hidden && flow.seen && !flowTick) flowTick = requestAnimationFrame(runFlow); });
function pickCell(j) { cell = j; flow.piece = -1; drawInside(); $('#whole').hidden = cell < 0; }
cv.addEventListener('click', e => {
  const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, bx = Math.floor((x - L.A[0]) / L.q), by = Math.floor((y - L.A[1]) / L.q);
  if (bx >= 0 && by >= 0 && bx < 8 && by < 8) { const s = sqAt(by * 8 + bx); flow.piece = b.sq[s] && s !== flow.piece ? s : -1; cell = -1; $('#whole').hidden = true; drawInside(); return; }
  for (let j = 0; j < 256; j++) { const [a, z, k] = cellXY(j); if (x >= a - 1 && x < a + L.c - 1 && y >= z - 1 && y < z + k - 1) return pickCell(j === cell ? -1 : j); }
});
cv.addEventListener('keydown', e => { const d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 16, ArrowUp: -16 }[e.key]; if (e.key === 'Escape') return pickCell(-1); if (!d) return; e.preventDefault(); pickCell(cell < 0 ? 0 : (cell + d + 256) % 256); });

const masks = new Map();   // how often each hidden number is awake over the sample positions
function maskOf(st) { if (!masks.has(st)) { const ev = evalOf(st), m = new Float32Array(256); for (const x of boards) { ev.reset(x); ev.hidden(x).forEach((v, j) => { m[j] += (v > 0 && v < 1) / boards.length; }); } masks.set(st, m); } return masks.get(st); }
/** How a piece on each of the 64 squares moves the opinion of the side it's seen from. */
function mapOf(st, k, their, j = -1) {
  const { w1, w2, h } = netOf(st).net, mask = maskOf(st), out = new Float32Array(64);
  for (let q = 0; q < 64; q++) { const i = (their ? 384 : 0) + (k - 1) * 64 + q, o = (their ? 0 : 384) + (k - 1) * 64 + (q ^ 56); let s = 0;
    if (j >= 0) s = j < h ? w1[i * h + j] * w2[j] : w1[o * h + j - h] * w2[j]; else for (let n = 0; n < h; n++) s += mask[n] * w1[i * h + n] * w2[n] + mask[h + n] * w1[o * h + n] * w2[h + n];
    out[q] = s; }
  return out;
}
const usable = (k, q) => k !== 1 || (q > 7 && q < 56), meanOf = (k, m) => { let s = 0, n = 0; m.forEach((v, q) => { if (usable(k, q)) { s += v; n++; } }); return s / n; };
function drawMap() {
  const c = $('#map').getContext('2d'), st = shown(), m = mapOf(st, kind, foe, cell), ref = mapOf(LAST, kind, foe, cell), avg = meanOf(kind, m), ra = meanOf(kind, ref);
  let top = 1e-6; (cell < 0 ? ref : m).forEach((v, q) => { if (usable(kind, q)) top = Math.max(top, Math.abs(v - (cell < 0 ? ra : 0))); });
  c.clearRect(0, 0, 512, 512); let best = -1, worst = -1; const rel = q => m[q] - (cell < 0 ? avg : 0);
  for (let q = 0; q < 64; q++) { const x = (q & 7) * 64, y = (7 - (q >> 3)) * 64, ok = usable(kind, q); c.fillStyle = ok ? heat(rel(q) / top) : '#140b0e'; c.beginPath(); c.roundRect(x + 2, y + 2, 60, 60, 10); c.fill(); if (ok) { if (best < 0 || m[q] > m[best]) best = q; if (worst < 0 || m[q] < m[worst]) worst = q; } }
  const im = sprites[`${KINDS[kind]}-${foe ? 'black' : 'white'}`]; if (cell < 0 && im.complete) c.drawImage(im, (best & 7) * 64 + 4, (7 - (best >> 3)) * 64 + 4, 56, 56);
  c.font = '600 14px Inter'; c.fillStyle = '#ffffffb0'; for (let i = 0; i < 8; i++) { c.fillText('abcdefgh'[i], i * 64 + 48, 504); c.fillText(String(i + 1), 9, (7 - i) * 64 + 22); }
  const nm = q => 'abcdefgh'[q & 7] + ((q >> 3) + 1), what = `${foe ? 'an enemy' : 'its own'} ${KINDS[kind]}`;
  const text = cell < 0 ? `Stage ${st + 1}, whole brain. For ${what}, the best square is ${nm(best)} and the worst is ${nm(worst)}.${kind < 6 ? ` Averaged over every square, it's worth ${foe ? 'taking: about ' : 'about '}${Math.abs(avg / PAWN).toFixed(1)} pawns.` : ''}` : `Stage ${st + 1}, hidden number ${(cell & 127) + 1} alone. How ${what} on each square pushes the opinion through this one number.`;
  $('#mapCap').textContent = text; $('#map').setAttribute('aria-label', text);
}
function radios(box, names, get, set) { box = $(box); const draw = () => box.replaceChildren(...names.map(([v, n]) => el('button', { role: 'radio', 'aria-checked': get() === v, tabindex: get() === v ? 0 : -1, onclick: () => { set(v); draw(); $('[aria-checked=true]', box).focus({ preventScroll: true }); drawMap(); } }, n))); box.addEventListener('keydown', e => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); const i = names.findIndex(x => x[0] === get()); set(names[(i + d + names.length) % names.length][0]); draw(); $('[aria-checked=true]', box).focus(); drawMap(); }); draw(); }
radios('#pieces', [1, 2, 3, 4, 5, 6].map(k => [k, KINDS[k][0].toUpperCase() + KINDS[k].slice(1)]), () => kind, v => { kind = v; }); radios('#whose', [[0, 'Its own'], [1, "The opponent's"]], () => foe, v => { foe = v; });
function stopFilm() { clearInterval(film); film = 0; filmAt = -1; $('#film').textContent = 'Play its training'; }
$('#film').onclick = () => { if (film) { stopFilm(); drawMap(); return; } filmAt = 0; $('#film').textContent = 'Stop'; drawMap(); film = setInterval(() => { if (++filmAt > LAST) { stopFilm(); filmAt = LAST; drawMap(); filmAt = -1; } else drawMap(); }, 550); };
$('#whole').onclick = () => pickCell(-1);

// ---------------------------------------------------------------- one real lesson, on a copy
let pupil = null, guesses = [], goal = -1;
const rec = new Uint8Array(REC);
function resetLesson() { pupil = null; guesses = []; goal = -1; lessonText('Press one to teach it.'); drawLesson(); }
function lessonText(t) { $('#lesson').textContent = t; }
function teach(white, times) {
  const side = b.side, t = white === .5 ? .5 : (white === 1) === (side === 0) ? 1 : 0;
  pupil ||= new Learner(netOf(G.stage).net); if (white !== goal) { pupil.steps = 0; for (const x of pupil.parts) { x.m.fill(0); x.v.fill(0); } }   // a new answer: drop the momentum from the old one
   writeBoard(b, rec, 0); const n = readInputs(rec, 0, pupil.mine, pupil.theirs), before = pupil.guess(n);
  if (!guesses.length) guesses.push(side ? 1 - before : before);
  let touched = 0, after = before;
  for (let i = 0; i < times; i++) { const p = pupil.guess(n); pupil.blame(n, p - t); if (!i) for (const x of pupil.parts) for (const g of x.g) touched += g !== 0; pupil.nudge(0.0001); after = pupil.guess(n); guesses.push(side ? 1 - after : after); }
  if (guesses.length > 200) guesses = guesses.slice(-200); goal = white;
  const f = v => pct(side ? 1 - v : v); lessonText(`Its guess for White went from ${f(before)} to ${f(after)}. It adjusted ${touched.toLocaleString('en')} of its ${netOf(G.stage).net.size.toLocaleString('en')} internal dials, called weights${times > 1 ? ', ' + times + ' times' : ''}.`); drawLesson();
}
function drawLesson() {
  const box = $('#lessonChart'), W = Math.max(280, box.clientWidth), H = 220, L = 50, T = 14, B = 34, X = i => L + 8 + i / Math.max(10, guesses.length - 1) * (W - L - 30), Y = v => T + (1 - v) * (H - T - B);
  const svg = el('s:svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': 'Its guess after each lesson' });
  for (const [v, t] of [[0, 'Black'], [.5, 'draw'], [1, 'White']]) svg.append(el('s:line', { x1: L, x2: W - 14, y1: Y(v), y2: Y(v), class: 'grid' }), el('s:text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end' }, t));
  if (goal >= 0) svg.append(el('s:line', { x1: L, x2: W - 14, y1: Y(goal), y2: Y(goal), stroke: '#5cb8f0', 'stroke-width': 2, 'stroke-dasharray': '6 5' }));
  const now = guesses.length ? guesses : [(() => { const ev = evalOf(G.stage); ev.reset(b); const p = chance(ev.score(b)); return b.side ? 1 - p : p; })()];
  svg.append(el('s:path', { d: 'M' + now.map((g, i) => `${X(i)} ${Y(g)}`).join('L'), fill: 'none', stroke: '#ff6570', 'stroke-width': 2 }), el('s:circle', { cx: X(now.length - 1), cy: Y(now.at(-1)), r: 6, fill: '#ff6570', stroke: '#180d10', 'stroke-width': 2 }), el('s:text', { x: Math.max(L + 6, Math.min(W - 90, X(now.length - 1) - 30)), y: Y(now.at(-1)) + (now.at(-1) > .85 || (now.at(-1) < .5 && now.at(-1) > .15) ? 24 : -13), class: 'name' }, `guess ${pct(now.at(-1))}`), el('s:text', { x: (L + W) / 2, y: H - 6, 'text-anchor': 'middle' }, `${Math.max(0, guesses.length - 1)} lessons so far${goal >= 0 ? '. Dashed line: what you told it' : ''}`));
  box.replaceChildren(svg);
}
$('#teach').replaceChildren(...[[1, 'White won'], [.5, 'Draw'], [0, 'Black won']].map(([v, n]) => el('button', { class: 'btn', onclick: () => teach(v, 1) }, n)), el('button', { class: 'btn', onclick: () => teach(goal < 0 ? 1 : goal, 20) }, '20 more'), el('button', { class: 'btn ghost', onclick: resetLesson }, 'Reset'));

// ---------------------------------------------------------------- charts from the training log
const PAWN = Math.max(0.02, D.log.at(-1).values[0]), final = D.log.at(-1);
function drawCharts() {
  const xs = niceTicks(D.log.at(-1).seen, 5).map(v => [v, short(v)]), colors = ['#f0525c', '#3a93cf', '#c08312', '#9a6ff0', '#1f9e78'], hi = Math.ceil(Math.max(...D.log.flatMap(l => l.values)) / PAWN / 2) * 2, step = hi > 12 ? 4 : 2;
  const common = { x: v => v, xTicks: xs, xLabel: 'Practice positions so far', mark: STAGES[G.stage].seen || undefined, height: 290 };
  const vt = []; for (let v = 0; v < hi + step; v += step) vt.push(v);
  lineChart($('#values'), { ...common, label: 'Value of each piece during training', yTicks: vt, yFmt: (v, full) => full ? v.toFixed(1) : v, lines: [4, 3, 2, 1, 0].map(i => ({ name: KINDS[i + 1][0].toUpperCase() + KINDS[i + 1].slice(1), color: colors[i], pts: D.log.map(l => [l.seen, l.values[i] / PAWN]) })) });
  const all = D.log.flatMap(l => [l.train, l.held, l.base]), a = Math.floor(Math.min(...all) * 20) / 20, z = Math.ceil(Math.max(...all) * 20) / 20, lt = []; for (let v = a; v < z + .001; v += .05) lt.push(+v.toFixed(2));
  lineChart($('#loss'), { ...common, label: 'Error during training', yTicks: lt, yFmt: (v, full) => v.toFixed(full ? 3 : 2), lines: [{ name: 'Guessing', color: '#a08d8e', dash: '4 5', pts: D.log.map(l => [l.seen, l.base]) }, { name: 'Hidden', color: '#5cb8f0', pts: D.log.map(l => [l.seen, l.held]) }, { name: 'Studied', color: '#ff6570', pts: D.log.map(l => [l.seen, l.train]) }] });
}
function words() {
  const v = final.values.map(x => (x / PAWN).toFixed(1)); $('#valueNote').textContent = `It ended up with pawn 1, knight ${v[1]}, bishop ${v[2]}, rook ${v[3]}, queen ${v[4]}.`;
  $('#lossNote').textContent = `Lower is better. "Guessing" is the error from always giving the average answer. At the end: ${final.train.toFixed(3)} on studied games, ${final.held.toFixed(3)} on hidden ones, ${final.base.toFixed(3)} for guessing. The bend near 2 million is a mistake I fixed: it was studying games from before it could play. Forgetting those and learning only from recent ones made it improve much faster.`;
  const first = STAGES[0], last = STAGES[LAST]; $('#tagline').textContent = `A small neural network that taught itself chess in ${last.minutes >= 100 ? (Math.floor(last.minutes / 6) / 10) + ' hours' : last.minutes + ' minutes'} on one laptop. Play it at any age.`;
  $('#honest').textContent = `Strength numbers come from ${(D.matches.reduce((n, m) => n + m.games, 0)).toLocaleString('en')} games at a fixed ${D.depth} moves of looking ahead, from varied openings played once with each colour. They only compare players on this page. They are not Chess.com or FIDE ratings. The Elo estimate for the last stage is separate and comes from playing outside chess engines. Nobody has measured it against people. The bot that only counts pieces is set to 0.`;
  const nm = n => n.startsWith('gen') ? `Stage ${STAGES.findIndex(s => 'gen' + s.gen === n) + 1}` : { random: 'Random moves', material: 'Only counts pieces', handwritten: 'Hand-written rules' }[n];
  const table = (e, head, rows) => $(e).replaceChildren(el('thead', {}, el('tr', {}, head.map(h => el('th', {}, h)))), el('tbody', {}, rows.map(r => el('tr', {}, r.map(c => el('td', {}, String(c)))))));
  table('#results', ['Player', 'Opponent', 'Won', 'Drew', 'Lost', 'Score'], D.matches.map(m => [nm(m.a), nm(m.b), m.wins, m.draws, m.losses, pct((m.wins + m.draws / 2) / m.games)]));
  table('#numbers', ['Round', 'Positions', 'Error, studied', 'Error, hidden', 'Error, guessing', 'Games won outright', 'Moves per game'], D.log.map(l => [l.gen, short(l.seen), l.train.toFixed(3), l.held.toFixed(3), l.base.toFixed(3), pct(l.decisive), Math.round(l.plies / 2)]));
}

$('#hints').onchange = e => { G.hints = e.target.checked; lastThought = null; refresh(); };
let wide = innerWidth; addEventListener('resize', () => { if (innerWidth === wide) return; wide = innerWidth; L = layout(); drawTimeline(); drawCharts(); drawLesson(); drawCells(); });
flip = G.side === 1; words(); setStage(G.stage, true); rebuild(); drawCharts();
document.fonts?.ready.then(drawInside);
window.lab = { G, b, state: () => ({ over, busy, legal, stage: G.stage, fen: b.fen() }) };
