// node .pm/plan-new.mjs <results dir> <ref> [id,id,...]: everything the old tests caught, plus the ids named, against the cut.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const [dir, ref, more = ''] = process.argv.slice(2);
const list = JSON.parse(readFileSync(new URL('./mistakes.json', import.meta.url), 'utf8'));
const caught = new Set(more.split(',').filter(Boolean));
for (const d of readdirSync(dir)) {
  const f = `${dir}/${d}/results.json`;
  if (d.startsWith('new') || !existsSync(f)) continue;
  for (const r of JSON.parse(readFileSync(f, 'utf8'))) if (r.caught) caught.add(r.id);
}
const named = new Set(more.split(',').filter(Boolean));
// The cut takes no service test away, so a service mistake is run only when it is named.
const todo = list.filter((x) => (x.file.startsWith('services/') ? named.has(x.id) : caught.has(x.id)));
// Only a file the cut changes can have lost the place; the trees say which those are without reading every file.
const changed = new Set(
  execFileSync('git', ['diff', '--name-only', '--no-renames', 'HEAD', ref, '--', ...new Set(todo.map((x) => x.file))], {
    encoding: 'utf8',
  }).split('\n'),
);
const gone = todo.filter((x) => {
  if (!changed.has(x.file)) return false;
  try {
    return execFileSync('git', ['show', `${ref}:${x.file}`], { encoding: 'utf8', maxBuffer: 1 << 28 }).split(x.find).length !== 2;
  } catch {
    return true;
  }
});
if (gone.length) console.log('NOT ONE PLACE at', ref, gone.map((x) => x.id).join(' '));
const ok = todo.filter((x) => !gone.includes(x));
const admin = ok.filter((x) => x.file.startsWith('apps/admin/'));
const svc = ok.filter((x) => x.file.startsWith('services/')).sort((a, b) => a.file.localeCompare(b.file));
const app = ok.filter((x) => !/^(apps\/admin|services)\//.test(x.file)).sort((a, b) => a.file.localeCompare(b.file));
const set = 'new';
const k = svc.length ? 4 : 7;
const jobs = Array.from({ length: k }, (_, i) => ({
  set,
  name: `app-${i + 1}`,
  ref,
  ids: app.filter((_, j) => j % k === i).map((x) => x.id),
}));
jobs.push({ set, name: 'staff', ref, ids: admin.map((x) => x.id) });
// A service mistake takes minutes, so four machines share them, each keeping its services together.
const per = Math.ceil(svc.length / 4);
for (const i of svc.length ? [0, 1, 2, 3] : [])
  jobs.push({ set, name: `svc-${i + 1}`, ref, ids: svc.slice(i * per, (i + 1) * per).map((x) => x.id) });
const S = 'apps/customer/src/app/one-figure.playwright.config.mjs';
jobs.push({ set, name: 'pw-1', ref, configs: [{ config: S }], ids: app.map((x) => x.id) });
writeFileSync(new URL('./plan.json', import.meta.url), JSON.stringify(jobs) + '\n');
console.log(ok.length, 'mistakes', jobs.map((j) => `${j.name}:${j.ids.length}`).join(' '));
