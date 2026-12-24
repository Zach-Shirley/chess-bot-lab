// Packs everything into one file, "Chess Bot Lab.html", that opens with a double-click. No packages needed.
//   node web/build.js
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), at = (...p) => path.join(ROOT, ...p), read = (...p) => fs.readFileSync(at(...p), 'utf8');
const b64 = (...p) => fs.readFileSync(at(...p)).toString('base64');

// Turn each module into a small function that returns its exports, in the order they depend on each other.
function bundle(files) {
  let out = '"use strict";\n';
  for (const f of files) {
    let code = read(f); const names = [];
    code = code.replace(/^import\s*\{([^}]*)\}\s*from\s*'([^']+)';/gm, (_, list, from) => `const {${list.replace(/\s+as\s+/g, ': ')}} = $${path.basename(from, '.js')};`);
    code = code.replace(/^export (const|function|class) (.*)$/gm, (_, kind, rest) => {
      // a const line exports its first name, plus any CAPITAL ones after commas (P = 1, N = 2, ...)
      if (kind === 'const') { names.push(rest.match(/^[$\w]+/)[0]); for (const m of rest.replace(/\/\/.*/, '').matchAll(/, ([A-Z][A-Z_]*) = /g)) names.push(m[1]); } else names.push(rest.match(/^[$\w]+/)[0]);
      return `${kind} ${rest}`;
    });
    out += `const $${path.basename(f, '.js')} = (() => {\n${code}\nreturn { ${names.join(', ')} };\n})();\n`;
  }
  return out;
}
const core = ['src/board.js', 'src/kernels.js', 'src/net.js', 'src/search.js'];
const worker = bundle([...core, 'web/worker.js']), app = bundle([...core, 'src/learn.js', 'src/random.js', 'src/samples.js', 'web/view.js', 'web/app.js']);

const ratings = JSON.parse(read('results/ratings.json')), log = read('results/log.jsonl').split('\n').filter(Boolean).map(l => JSON.parse(l));
const rated = Object.fromEntries(ratings.table.map(t => [t.name, t]));
const stages = ratings.table.filter(t => t.name.startsWith('gen')).map(t => +t.name.slice(3)).sort((a, b) => a - b).map(gen => {
  const l = log.find(x => x.gen === gen) || { seen: 0, games: 0, seconds: 0, nudges: 0 }, r = rated['gen' + gen];
  return { gen, seen: l.seen, games: l.games, minutes: Math.round(l.seconds / 60), nudges: l.nudges, rating: r.rating, low: r.low, high: r.high, net: b64('checkpoints', `net-${String(gen).padStart(4, '0')}.bin`) };
});
const r4 = x => Math.round(x * 1e4) / 1e4;
const data = {
  stages, positions: JSON.parse(read('results/positions.json')), depth: ratings.depth, matches: ratings.matches,
  elo: fs.existsSync(at('results/elo.json')) ? JSON.parse(read('results/elo.json')).page : null,
  yard: ['random', 'material', 'handwritten'].map(n => rated[n]).filter(Boolean),
  log: log.map(l => ({ gen: l.gen, seen: l.seen, train: r4(l.train), held: r4(l.held), base: r4(l.base), values: l.values.map(r4), decisive: r4(l.decisive), plies: Math.round(l.plies) })),
};
const art = Object.fromEntries(fs.readdirSync(at('web/art')).filter(f => f.endsWith('.webp')).map(f => [f.replace('.webp', ''), `data:image/webp;base64,${b64('web/art', f)}`]));
const css = read('web/style.css').replace(/url\(fonts\/([\w.]+)\)/g, (_, f) => `url(data:font/woff2;base64,${b64('web/fonts', f)})`);
const safe = s => s.replace(/<\/script/gi, '<\\/script');
const html = read('web/index.html')
  .replace('/*ICON*/', () => art['knight-white'])
  .replace('/*CSS*/', () => css)
  .replace('/*DATA*/', () => safe(JSON.stringify({ ...data, art })))
  .replace('/*WORKER*/', () => safe(worker)).replace('/*APP*/', () => safe(app));
const out = process.argv[2] || 'Chess Bot Lab.html';
fs.writeFileSync(at(out), html);
console.log(`${out}: ${(html.length / 1e6).toFixed(1)} MB, ${stages.length} stages`);
