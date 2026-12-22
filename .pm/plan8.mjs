// node .pm/plan8.mjs <main ref> <cut ref>: the last batch, against main's tests and against the cut's at the same time.
import { readFileSync, writeFileSync } from 'node:fs';
const [main, cut] = process.argv.slice(2);
const list = JSON.parse(readFileSync(new URL('./mistakes.json', import.meta.url), 'utf8')).filter((x) => x.origin === 'own8');
const app = list.filter((x) => !x.file.startsWith('apps/admin/')).sort((a, b) => a.file.localeCompare(b.file));
const admin = list.filter((x) => x.file.startsWith('apps/admin/')).map((x) => x.id);
const jobs = [
  ['old8', main],
  ['cut8', cut],
].flatMap(([set, ref]) =>
  [0, 1, 2, 3].map((i) => ({
    set,
    name: `app-${i + 1}`,
    ref,
    ids: [...app.filter((_, j) => j % 4 === i).map((x) => x.id), ...(i === 0 ? admin : [])],
  })),
);
writeFileSync(new URL('./plan.json', import.meta.url), JSON.stringify(jobs) + '\n');
console.log(jobs.map((j) => `${j.set} ${j.name}:${j.ids.length}`).join(' '));
