// Drives the built page in a real browser: mouse, drag, keyboard and touch.
//   node test/page.mjs [file.html] [folder that has playwright-core]
import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url'; import path from 'node:path'; import fs from 'node:fs'; import os from 'node:os'; import assert from 'node:assert/strict';
const root = path.join(import.meta.dirname, '..'), file = path.resolve(root, process.argv[2] || 'Chess Bot Lab.html'), host = process.argv[3] || path.join(root, '..', 'Bot Arena FPS');
const { chromium } = createRequire(path.join(host, 'package.json'))('playwright-core');
// On the author's PC a small helper keeps the test browser at the lowest priority. Without it the test runs normally.
const calm = await import(pathToFileURL(path.join(root, '..', 'quiet-chrome.mjs'))).catch(() => null);
if (calm) os.setPriority(19);
const br = await chromium.launch({ channel: 'chrome', headless: true, timeout: 300000, args: calm?.QUIET_ARGS || ['--mute-audio'] }), url = pathToFileURL(file).href;
const errors = []; let n = 0; const ok = (t, v) => { assert.ok(v, t); n++; console.log('ok  ' + t); };
async function open(opts, saved) { const c = await br.newContext(opts), p = await c.newPage(); p.setDefaultTimeout(120000); p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text())); p.on('request', r => { if (!/^(file|blob|data):/.test(r.url())) errors.push('went online: ' + r.url()); }); if (saved) await p.addInitScript(s => localStorage.getItem('chessbotlab.v1') || localStorage.setItem('chessbotlab.v1', s), saved); await p.goto(url); await p.waitForFunction(() => window.lab); return p; }
const fen = p => p.evaluate(() => lab.state().fen), plies = p => p.evaluate(() => lab.b.n), sq = (p, s) => p.locator(`#board [aria-label^="${s},"]`);
const mine = p => p.waitForFunction(() => !lab.state().busy && (lab.state().over || lab.b.side === lab.G.side), null, { timeout: 120000 });

try {
if (calm) await calm.quiet(br);
{ const p = await open({ viewport: { width: 1440, height: 900 } });
  await sq(p, 'e2').click(); ok('two squares offered for a pawn', await p.locator('.sq.go').count() === 2);
  await sq(p, 'e4').click(); await mine(p); ok('click a move, bot answers', await plies(p) === 2);
  const a = await sq(p, 'g1').boundingBox(), z = await sq(p, 'f3').boundingBox(), mid = r => [r.x + r.width / 2, r.y + r.height / 2];
  await p.mouse.move(...mid(a)); await p.mouse.down(); await p.mouse.move(...mid(z), { steps: 6 }); await p.mouse.up(); await mine(p); ok('drag a move, bot answers', await plies(p) === 4);
  await p.waitForTimeout(300); ok('drawn pieces match the board', await p.evaluate(() => { const c = lab.b.count; return document.querySelectorAll('.pc').length === c[0] + c[1]; }));
  await p.click('text=Undo'); await p.waitForTimeout(100); ok('undo takes back both moves', await plies(p) === 2);
  await p.locator('#hintBox').click(); await p.waitForSelector('.arrow', { timeout: 120000 }); ok('ideas for my move, with an arrow', (await p.locator('#ideas li').count()) === 5);
  await p.reload(); await p.waitForFunction(() => window.lab); ok('a reload keeps the game', await plies(p) === 2);
  await p.locator('#hintBox').click();
  await p.click('text=As Black'); await p.waitForFunction(() => lab.b.n === 1); ok('as Black, the bot opens', await p.evaluate(() => lab.b.side === 1));
  // keyboard
  await p.click('text=New game as White'); await sq(p, 'e1').focus(); await p.keyboard.press('ArrowUp'); await p.keyboard.press('Enter'); await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowUp'); await p.keyboard.press('Enter'); await mine(p); ok('play by keyboard alone', (await plies(p)) === 2);
  // stages
  const pts = await p.locator('.pt').count(); await p.locator('.pt').first().click(); ok('pick stage 1 on the chart', await p.evaluate(() => lab.G.stage) === 0 && await p.locator('.pt[aria-checked=true]').count() === 1);
  await p.keyboard.press('ArrowRight'); ok('arrow keys move along the chart', await p.evaluate(() => lab.G.stage) === 1);
  // switch stage while it's thinking
  await p.selectOption('#tools select', 'deep'); await sq(p, 'd2').click(); await sq(p, 'd4').click(); await p.click('text=Stronger'); await mine(p); ok('changing stage mid-thought still gets one answer', await plies(p) === 4); await p.selectOption('#tools select', 'quick');
  // inside the net
  await p.locator('#cells').focus(); await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowDown'); ok('pick a hidden number by keyboard', /Hidden number 17,/.test(await p.textContent('#cellsCap')));
  await p.locator('#cells').click({ position: { x: 20, y: 50 } }); ok('tap a piece to see what it is worth', /on a8: without it, Black would think/.test(await p.textContent('#cellsCap')));
  const c = await p.locator('#cells').boundingBox(); await p.locator('#cells').click({ position: { x: c.width / 2 - 30, y: 80 } }); ok('tap a hidden number', /Hidden number \d+/.test(await p.textContent('#cellsCap'))); await p.click('text=Back to the whole brain');
  await p.click('#pieces >> text=Queen'); ok('map changes piece', /queen/.test(await p.textContent('#mapCap')));
  await p.click('#film'); await p.waitForTimeout(700); ok('training film runs', /Stage [12],/.test(await p.textContent('#mapCap'))); await p.click('#film');
  const before = await p.textContent('#lessonChart .name'); await p.click('text=Black won'); const l1 = await p.textContent('#lesson'); await p.click('text=20 more'); const l2 = await p.textContent('#lesson'), g = s => s.match(/from (\S+) to (\S+?)\./).slice(1).map(x => parseInt(x.replace(/[<>]/, '')));
  ok(`lessons move the guess the right way (${l1.slice(0, 60)}...)`, g(l2)[1] < g(l1)[0]); await p.click('text=White won'); ok('a new answer turns it round at once', g(await p.textContent('#lesson'))[1] >= g(l2)[1] && await p.evaluate(() => { const ys = document.querySelector('#lessonChart path').getAttribute('d').match(/ [\d.]+/g).map(Number); return ys.at(-1) < ys.at(-2); })); await p.click('#teach >> text=Reset'); ok('and leave the real bot alone', await p.textContent('#lessonChart .name') === before);
  // two stages play each other to the end
  await p.locator('.pt').last().click(); await p.selectOption('#rival', '0'); await p.click('text=Watch it play'); await p.waitForFunction(() => lab.b.n >= 4, null, { timeout: 120000 }); await p.click('text=Pause'); const k = await plies(p); await p.waitForTimeout(1200); ok('watch and pause', await plies(p) === k); await p.click('text=Carry on'); await p.waitForFunction(k => lab.b.n > k, k); await p.click('text=Weaker'); ok('changing stage while watching starts a fresh game', await plies(p) === 0 && /You/.test(await p.textContent('#whoBottom')));
  await p.selectOption('#rival', '0'); await p.click('text=Watch it play'); await p.waitForFunction(() => lab.b.n >= 3, null, { timeout: 120000 }); await p.click('text=Undo'); await p.waitForTimeout(300); ok('undo while watching pauses and says so', /Paused/.test(await p.textContent('#mindNote')));
  await p.click('text=Stop watching'); ok('stop watching returns to a game', await plies(p) === 0);
  await sq(p, 'e2').click(); await sq(p, 'e4').click(); await mine(p); await p.waitForTimeout(100); ok('after its reply, the list says which idea it played', /last move/.test(await p.textContent('#mindTitle')) && /Played/.test(await p.textContent('#ideas .top')));
  console.log(`    ${pts} stages`); await p.close(); }

const saveOf = async ucis => { const { Board } = await import('../src/board.js'); const b = new Board(), moves = []; for (const u of ucis.split(' ')) { const m = b.legal().find(x => b.uci(x) === u); moves.push(m); b.make(m); } return JSON.stringify({ moves, gen: 0, side: 0, level: 'quick', hints: false }); };
{ const p = await open({ viewport: { width: 1100, height: 800 } }, await saveOf('a2a4 b7b5 a4b5 a7a6 b5a6 h7h6 a6a7 h6h5'));
  await sq(p, 'a7').click(); await sq(p, 'b8').click(); ok('promotion asks which piece', await p.locator('#promo button').count() === 4); await p.keyboard.press('Escape'); ok('escape backs out', await plies(p) === 8 && await p.locator('#promo').isHidden());
  await sq(p, 'a7').click(); await sq(p, 'b8').click(); await p.click('#promo [aria-label=knight]'); await mine(p); ok('underpromotion works', await p.evaluate(() => lab.G.moves[8] >> 14 & 7) === 2); await p.close(); }
{ const p = await open({ viewport: { width: 1100, height: 800 } }, await saveOf('e2e4 e7e5 f1c4 b8c6 d1h5 g8f6')); await sq(p, 'h5').click(); await sq(p, 'f7').click(); await p.waitForTimeout(200); ok('checkmate is announced', /White wins by checkmate/.test(await p.textContent('#mindNote')) && await p.evaluate(() => lab.state().over.winner === 0)); await p.close(); }
{ const p = await open({ viewport: { width: 700, height: 800 } }, '{"moves":[1,2,3],"gen":"x"}'); ok('a broken save starts a fresh game', await plies(p) === 0); await p.close(); }
for (const [w, h] of [[375, 812], [812, 375], [1024, 600]]) { const p = await open({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true }); await sq(p, 'e2').tap(); await sq(p, 'e4').tap(); await mine(p); ok(`${w}x${h}: tap to move, nothing spills sideways`, await plies(p) === 2 && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const c = await p.context().newCDPSession(p), r = await sq(p, 'd2').boundingBox(), t = await sq(p, 'd4').boundingBox(), P = (q) => [{ x: q.x + q.width / 2, y: q.y + q.height / 2 }]; await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: P(r) }); await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: P(t) }); await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await mine(p); ok(`${w}x${h}: finger drag`, await plies(p) === 4);
  for (const d of await p.locator('details summary').all()) await d.tap(); ok(`${w}x${h}: open tables stay inside the page`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.plain > *')].every(e => e.getBoundingClientRect().right <= innerWidth)));
  await p.close(); }
} finally { await br.close(); }
assert.deepEqual(errors, []); console.log(`${n} checks passed, no page errors, nothing went online.`);
