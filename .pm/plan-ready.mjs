// node .pm/plan-ready.mjs <results dir> <ref>: everything the old tests noticed, against the version declared ready.
// The last batch has a run of its own. A service rule runs here only where the cut's own small test, or nothing, replaces the walk.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
const [dir, ref] = process.argv.slice(2);
const list = JSON.parse(readFileSync(new URL('./mistakes.json', import.meta.url), 'utf8'));
const GONE =
  'rev-old spot-moved f16528 f16528b f16118 b-st-pay-unc w-type-key w-dialog-key w-unread-kept w-book-send w-key-market x-keys-off'.split(
    ' ',
  );
const BROWSER = ['y-cv-changed', 'y-buy-changed', 'w-hidden-select', 'b-exit-r'];
const SERVICE = ['s-note-shown', 's-guest-old', 'z-view-other', 'z-ws-expired', 'z-sell-key'];
const caught = new Set();
for (const d of readdirSync(dir)) {
  const f = `${dir}/${d}/results.json`;
  if (/^(new|cut|gap)/.test(d) || !existsSync(f)) continue;
  for (const r of JSON.parse(readFileSync(f, 'utf8'))) if (r.caught) caught.add(r.id);
}
const todo = list.filter((x) => x.origin !== 'own8' && caught.has(x.id) && !GONE.includes(x.id) && !BROWSER.includes(x.id));
const svcOld = todo.filter((x) => x.file.startsWith('services/')).map((x) => x.id);
const admin = todo.filter((x) => x.file.startsWith('apps/admin/')).map((x) => x.id);
const app = todo.filter((x) => !/^(apps\/admin|services)\//.test(x.file)).sort((a, b) => a.file.localeCompare(b.file));
const set = 'ready';
const jobs = Array.from({ length: 6 }, (_, i) => ({
  set,
  name: `app-${i + 1}`,
  ref,
  ids: app.filter((_, j) => j % 6 === i).map((x) => x.id),
}));
jobs.push({ set, name: 'staff', ref, ids: admin }, { set, name: 'svc-1', ref, ids: SERVICE });
const F = 'apps/customer/src/features/trade/screen/';
jobs.push({
  set,
  name: 'pw-1',
  ref,
  ids: BROWSER,
  configs: [
    { config: `${F}buy/trade.playwright.config.mjs`, files: ['buy/buy.pw.mjs', 'convert/convert.pw.mjs'], ids: BROWSER.slice(0, 2) },
    {
      config: `${F}perps/perps-fit.playwright.config.mjs`,
      files: ['panel-magnifier-cancels-only-shown-orders.pw.mjs', 'phone-position-labels-leave-prices-readable.pw.mjs'],
      ids: BROWSER.slice(2),
    },
  ],
});
writeFileSync(new URL('./plan.json', import.meta.url), JSON.stringify(jobs) + '\n');
console.log(
  todo.length,
  'noticed before',
  jobs.map((j) => `${j.name}:${j.ids.length}`).join(' '),
  '| noticed in a service, its tests stay:',
  svcOld.join(' '),
);
