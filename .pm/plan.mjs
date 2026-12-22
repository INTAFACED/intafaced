// node .pm/plan.mjs <set> <ref> [jobs] [id,id,...]: writes plan.json, the slow and the quick mistakes spread over the jobs.
import { readFileSync, writeFileSync } from 'node:fs';
const [set, ref, n = '9', only] = process.argv.slice(2);
const list = JSON.parse(readFileSync(new URL('./mistakes.json', import.meta.url), 'utf8')).filter(
  (m) => !only || only.split(',').includes(m.id),
);
const admin = list.filter((m) => m.file.startsWith('apps/admin/'));
const svc = list.filter((m) => m.file.startsWith('services/'));
const rest = list.filter((m) => !/^(apps\/admin|services)\//.test(m.file)).sort((a, b) => a.file.localeCompare(b.file));
const k = Math.max(1, Math.min(Number(n) - (admin.length ? 1 : 0) - (svc.length ? 2 : 0), rest.length));
const jobs = Array.from({ length: rest.length ? k : 0 }, (_, i) => ({
  set,
  name: `app-${i + 1}`,
  ref,
  ids: rest.filter((_, j) => j % k === i).map((m) => m.id),
}));
if (admin.length) jobs.push({ set, name: 'staff', ref, ids: admin.map((m) => m.id) });
for (const i of svc.length ? [0, 1] : [])
  jobs.push({ set, name: `svc-${i + 1}`, ref, ids: svc.filter((_, j) => j % 2 === i).map((m) => m.id) });
writeFileSync(new URL('./plan.json', import.meta.url), JSON.stringify(jobs) + '\n');
console.log(jobs.map((j) => `${j.name}:${j.ids.length}`).join(' '));
