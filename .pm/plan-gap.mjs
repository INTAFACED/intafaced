// node .pm/plan-gap.mjs <set> <ref>: the batch of refusals, one job for each pair of services.
import { readFileSync, writeFileSync } from 'node:fs';
const [set, ref] = process.argv.slice(2);
const list = JSON.parse(readFileSync(new URL('./mistakes.json', import.meta.url), 'utf8')).filter((x) => x.id.startsWith('z-'));
const by = (...s) => list.filter((x) => s.some((k) => x.file.startsWith(`services/${k}/`))).map((x) => x.id);
const jobs = [by('svc-identity'), by('svc-p2p'), by('svc-pay', 'svc-support'), by('svc-ws', 'svc-trade')].map((ids, i) => ({
  set,
  name: `svc-${i + 1}`,
  ref,
  ids,
}));
writeFileSync(new URL('./plan.json', import.meta.url), JSON.stringify(jobs) + '\n');
console.log(list.length, jobs.map((j) => `${j.name}:${j.ids.length}`).join(' '));
