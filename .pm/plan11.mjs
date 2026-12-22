// node .pm/plan11.mjs <main ref> <cut ref>: the third round against main's tests and the cut's.
import { readFileSync, writeFileSync } from 'node:fs';
const [main, cut] = process.argv.slice(2);
const list = JSON.parse(readFileSync(new URL('./mistakes.json', import.meta.url), 'utf8')).filter((x) => x.origin === 'own11');
const pkg = list.filter((x) => x.file.startsWith('packages/')).map((x) => x.id);
const rest = list.filter((x) => !x.file.startsWith('packages/')).map((x) => x.id);
const half = (i) => rest.filter((_, j) => j % 2 === i);
const jobs = [
  { set: 'old11', name: 'app-1', ref: main, ids: half(0) },
  { set: 'old11', name: 'app-2', ref: main, ids: [...half(1)] },
  { set: 'cut11', name: 'app-1', ref: cut, ids: half(0) },
  { set: 'cut11', name: 'app-2', ref: cut, ids: half(1) },
  { set: 'old11', name: 'pkg-1', ref: main, ids: pkg },
  { set: 'cut11', name: 'pkg-1', ref: cut, ids: pkg },
];
writeFileSync(new URL('./plan.json', import.meta.url), JSON.stringify(jobs) + '\n');
console.log(jobs.map((j) => `${j.set} ${j.name}:${j.ids.join(',')}`).join('\n'));
