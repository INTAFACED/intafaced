// node .pm/plan13.mjs <ref> <set> [ids...]: the last round, or the ids given, against one version.
import { readFileSync, writeFileSync } from 'node:fs';
const [ref, set, ...given] = process.argv.slice(2);
const list = JSON.parse(readFileSync(new URL('./mistakes.json', import.meta.url), 'utf8'));
const ids = given.length > 0 ? given : list.filter((x) => x.origin === 'own12').map((x) => x.id);
const jobs = [0, 1].map((i) => ({ set, name: `app-${i + 1}`, ref, ids: ids.filter((_, j) => j % 2 === i) }));
writeFileSync(new URL('./plan.json', import.meta.url), JSON.stringify(jobs) + '\n');
console.log(jobs.map((j) => `${j.set} ${j.name}: ${j.ids.join(' ')}`).join('\n'));
