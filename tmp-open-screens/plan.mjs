// plan.mjs <root of the base checkout> <out.json>: every address of the base's app, open or hidden on the beta.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [root, out] = process.argv.slice(2);
const app = resolve(root, 'apps/customer');
// Read the way the beta's own build reads them (vite.config.ts betaVoltDefine).
const { runnerImport } = await import(pathToFileURL(resolve(app, 'node_modules/vite/dist/node/index.js')).href);
const noStyles = { name: 'no-styles', enforce: 'pre', load: (id) => (/\.css(\?|$)/.test(id) ? 'export default ""' : null) };
const load = async (f) =>
  (await runnerImport(resolve(app, 'src/app', f), { configFile: false, plugins: [noStyles], root: app, logLevel: 'error' })).module;
const { rooms } = await load('navigation.ts');
const { betaRoomList, betaHides } = await load('beta-volt.ts');
const shown = JSON.parse(readFileSync(resolve(app, 'src/app/beta-screens.json'), 'utf8')).rooms;
const list = betaRoomList(shown, rooms);
const all = rooms.map((r) => ({
  path: r.path,
  area: r.area,
  alias: r.alias ?? null,
  screen: r.screen ?? null,
  listed: shown.includes(r.path),
  hidden: betaHides(r.path.split('?')[0], list),
}));
for (const p of shown)
  if (!all.some((r) => r.path === p)) all.push({ path: p, area: '?', alias: null, screen: null, listed: true, hidden: false });
// Every address the app had before the first app cut: the ones whose rooms left still have to lead where they led.
for (const path of JSON.parse(readFileSync(new URL('./old-addresses.json', import.meta.url), 'utf8')))
  if (!all.some((r) => r.path === path)) all.push({ path, area: '?', alias: null, screen: null, listed: false, hidden: true });
// The staff tool's pages, from its own folders: (group) folders are no part of the address.
const staff = readdirSync(resolve(root, 'apps/admin/src/app'), { recursive: true })
  .map(String)
  .filter((f) => /(^|\/)page\.tsx$/.test(f))
  .map(
    (f) =>
      '/' +
      f
        .replace(/\/?page\.tsx$/, '')
        .split('/')
        .filter((s) => s && !/^\(.*\)$/.test(s))
        .join('/'),
  )
  .sort();
writeFileSync(out, JSON.stringify({ rooms: all, staff }, null, 1));
console.log(
  `${all.length} addresses: ${all.filter((r) => !r.hidden).length} open, ${all.filter((r) => r.hidden).length} hidden; ${staff.length} staff pages`,
);
