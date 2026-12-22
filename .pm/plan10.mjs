// node .pm/plan10.mjs <main ref> <cut ref>: the second round against main's tests and the cut's; two first-round doubts again on main.
import { readFileSync, writeFileSync } from 'node:fs';
const [main, cut] = process.argv.slice(2);
const list = JSON.parse(readFileSync(new URL('./mistakes.json', import.meta.url), 'utf8')).filter((x) => x.origin === 'own10');
const svc = list.filter((x) => x.file.startsWith('services/')).map((x) => x.id);
const rest = list.filter((x) => !x.file.startsWith('services/')).map((x) => x.id);
const half = (i) => rest.filter((_, j) => j % 2 === i);
const jobs = [
  { set: 'old10', name: 'app-1', ref: main, ids: half(0) },
  { set: 'old10', name: 'app-2', ref: main, ids: [...half(1), 'api-prime', 'tr-units'] },
  { set: 'cut10', name: 'app-1', ref: cut, ids: half(0) },
  { set: 'cut10', name: 'app-2', ref: cut, ids: half(1) },
  { set: 'cut10', name: 'svc-1', ref: cut, ids: svc },
];
writeFileSync(new URL('./plan.json', import.meta.url), JSON.stringify(jobs) + '\n');
console.log(jobs.map((j) => `${j.set} ${j.name}:${j.ids.join(',')}`).join('\n'));
