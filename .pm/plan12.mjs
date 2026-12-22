// node .pm/plan12.mjs <results dir> <main ref> <cut ref>: everything that got through before, against the new version; the third round against both.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
const [dir, main, cut] = process.argv.slice(2);
const list = JSON.parse(readFileSync(new URL('./mistakes.json', import.meta.url), 'utf8'));
const seen = (sets) => {
  const ids = new Set();
  for (const d of readdirSync(dir)) {
    const f = `${dir}/${d}/results.json`;
    if (!sets.includes(d.split('-')[0]) || !existsSync(f)) continue;
    for (const r of JSON.parse(readFileSync(f, 'utf8'))) if (r.id && r.caught) ids.add(r.id);
  }
  return ids;
};
const on = seen(['old', 'old2', 'old5', 'old6', 'old7', 'old8', 'old9', 'old10', 'oldpw']);
const off = seen(['ready', 'cut8', 'cut9', 'cut10']);
const again = [...['ready', 'cut8', 'cut9', 'cut10']].flatMap((s) =>
  readdirSync(dir)
    .filter((d) => d.startsWith(`${s}-`) && existsSync(`${dir}/${d}/results.json`))
    .flatMap((d) => JSON.parse(readFileSync(`${dir}/${d}/results.json`, 'utf8')).flatMap((r) => (r.id ? [r.id] : []))),
);
const of = (x) => list.find((m) => m.id === x);
const open = [...new Set(again)].filter((id) => on.has(id) && !off.has(id) && !['api-prime', 'tr-units'].includes(id) && of(id));
const app = open.filter((id) => !of(id).file.startsWith('services/'));
const fresh = list.filter((x) => x.origin === 'own11');
const pkg = fresh.filter((x) => x.file.startsWith('packages/')).map((x) => x.id);
const next = fresh.filter((x) => !x.file.startsWith('packages/')).map((x) => x.id);
const part = (ids, n, i) => ids.filter((_, j) => j % n === i);
const all = [...app, ...next].sort((a, b) => of(a).file.localeCompare(of(b).file));
const F = 'apps/customer/src/features/';
const jobs = [
  ...[0, 1, 2, 3, 4].map((i) => ({ set: 'again', name: `app-${i + 1}`, ref: cut, ids: part(all, 5, i) })),
  { set: 'again', name: 'pkg-1', ref: cut, ids: pkg },
  { set: 'old12', name: 'app-1', ref: main, ids: part(next, 2, 0) },
  { set: 'old12', name: 'app-2', ref: main, ids: part(next, 2, 1) },
  { set: 'old12', name: 'pkg-1', ref: main, ids: pkg },
  // Browser suites that nothing on main runs: do they pass at all?
  {
    set: 'old12',
    name: 'pw-1',
    ref: main,
    ids: [],
    configs: ['trade/screen/desk/desk', 'home/screen/home', 'trade/screen/markets/markets'].map((c) => ({
      config: `${F}${c}.playwright.config.mjs`,
    })),
  },
];
writeFileSync(new URL('./plan.json', import.meta.url), JSON.stringify(jobs) + '\n');
console.log('open before:', app.length, app.join(' '), '\nin a service:', open.filter((x) => !app.includes(x)).join(' '));
console.log(jobs.map((j) => `${j.set} ${j.name}:${j.ids.length}`).join(' '));
