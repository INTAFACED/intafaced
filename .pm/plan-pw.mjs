// node .pm/plan-pw.mjs <set> <ref> <id,id,...>: the app's old browser checks over eight machines, all the mistakes on each.
import { writeFileSync } from 'node:fs';
const [set, ref, ids] = process.argv.slice(2);
const S = 'apps/customer/src/';
const one = (p) => ({ config: `${S}${p}.playwright.config.mjs` });
const desk = (n) => ({ ...one('features/trade/screen/perps/perps-fit'), shard: `${n}/7` });
const jobs = [
  [one('features/money/screen/money'), one('app/failed-reads')],
  [one('features/trade/screen/buy/trade'), one('features/public/way-in'), one('features/account/screen/account')],
  [one('features/coin/screen/coin'), one('features/notifications/screen/notifications'), one('app/one-figure')],
  [desk(1), desk(2)],
  [desk(3), desk(4)],
  [desk(5), desk(6)],
  [desk(7), one('app/phone-dock-fit')],
].map((configs, i) => ({ set, name: `pw-${i + 1}`, ref, configs, ids: ids.split(',') }));
writeFileSync(new URL('./plan.json', import.meta.url), JSON.stringify(jobs) + '\n');
console.log(jobs.map((j) => `${j.name}:${j.configs.length}`).join(' '), ids.split(',').length, 'mistakes');
