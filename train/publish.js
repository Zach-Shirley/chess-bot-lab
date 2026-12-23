// Copies the rated nets and the training log to where the page builder looks. "Publish" here means "to the page on this PC".
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const at = (...p) => path.join(path.dirname(fileURLToPath(import.meta.url)), '..', ...p), i = process.argv.indexOf('--run'), run = i < 0 ? 'data' : process.argv[i + 1];
const nets = JSON.parse(fs.readFileSync(at('results/ratings.json'))).table.filter(t => t.name.startsWith('gen')).map(t => `net-${t.name.slice(3).padStart(4, '0')}.bin`);
fs.mkdirSync(at('checkpoints'), { recursive: true });
for (const f of nets) fs.copyFileSync(at(run, f), at('checkpoints', f));
for (const f of fs.readdirSync(at('checkpoints'))) if (/^net-\d+\.bin$/.test(f) && !nets.includes(f)) fs.unlinkSync(at('checkpoints', f));
fs.copyFileSync(at(run, 'log.jsonl'), at('results/log.jsonl'));
console.log(`${nets.length} stages ready for the page.`);
