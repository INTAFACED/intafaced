import { readdirSync, readFileSync } from 'node:fs';
const all = readdirSync('out', { recursive: true })
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(`out/${f}`, 'utf8')));
const total = {};
const stories = new Set();
for (const one of all) {
  for (const [k, n] of Object.entries(one.total)) total[k] = (total[k] ?? 0) + n;
  one.stories.forEach((s) => stories.add(s));
}
console.log(`RESULT ${JSON.stringify({ machines: all.length, distinct: stories.size, ...total })}`);
if (all.length !== 16 || stories.size < 10_000 || stories.size !== total.cases) process.exit(1);
