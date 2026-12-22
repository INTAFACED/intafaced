// node .pm/next.mjs <results dir>: the old browser checks for what no unit test noticed, and the sixth batch.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
const here = new URL('./', import.meta.url).pathname;
const ref = 'fafc5237eed7cac9538a44628bca6ad78fd9e71d';
const list = JSON.parse(readFileSync(here + 'mistakes.json', 'utf8'));
const caught = new Set();
for (const d of readdirSync(process.argv[2])) {
  const f = `${process.argv[2]}/${d}/results.json`;
  if (existsSync(f)) for (const r of JSON.parse(readFileSync(f, 'utf8'))) if (r.caught) caught.add(r.id);
}
const open = list.filter((x) => !caught.has(x.id) && !x.file.startsWith('services/'));
const browser = open.filter((x) => !x.file.startsWith('apps/admin/')).map((x) => x.id);
execFileSync('node', [here + 'plan-pw.mjs', 'oldpw', ref, browser.join(',')], { stdio: 'inherit' });
const plan = JSON.parse(readFileSync(here + 'plan.json', 'utf8'));
plan.unshift({ set: 'old6', name: 'app-1', ref, ids: list.filter((x) => x.origin === 'own6' || x.id === 'f15444b').map((x) => x.id) });
plan.push({
  set: 'recheck',
  name: 'app-1',
  ref,
  group: true,
  ids: open.filter((x) => x.file.startsWith('apps/')).map((x) => x.id),
  files: {
    'apps/customer': [
      'src/features/developers/developers-reference.test.ts',
      'src/features/trade/screen/copybots/refusals.test.ts',
      'src/features/pay/portal/settings/notifications-contract.test.ts',
    ],
    'apps/admin': ['src/lib/trade-ops/order-read.test.ts'],
  },
});
writeFileSync(here + 'plan.json', JSON.stringify(plan) + '\n');
console.log(plan.map((j) => `${j.set} ${j.name} ${j.ids.length}`).join(' | '));
