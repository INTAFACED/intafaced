#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';

export const FILE = fileURLToPath(new URL('./oxlint-plugin-garden/deep-entries.json', import.meta.url));
const app = (f) => tsImport(`../../apps/customer/src/${f}`, import.meta.url);

export async function deepEntries() {
  const { rooms } = await app('app/navigation.ts');
  const { tabSpecs } = await app('app/menus.ts');
  const { allServices } = await app('features/more/screen/tiles.ts');
  const out = new Set(['/']);
  const path = (href) => href.split(/[?#]/)[0];
  for (const mode of ['simple', 'pro'])
    for (const signedIn of [true, false])
      for (const tab of tabSpecs(mode, signedIn)) for (const href of [tab.href, ...tab.items.map((i) => i.href)]) out.add(path(href));
  for (const group of allServices()) for (const room of group.rooms) out.add(room.path);
  for (const room of rooms) if ((room.publicFrame || room.area === 'team') && !/[:*]/.test(room.path)) out.add(room.path);
  return [...out].sort();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const now = await deepEntries();
  if (process.argv.includes('--check')) {
    if (JSON.stringify(JSON.parse(readFileSync(FILE, 'utf8')).entries) !== JSON.stringify(now)) {
      console.error(`${FILE} differs from the route table and menus: run node tooling/lint/deep-entries.mjs`);
      process.exit(1);
    }
  } else writeFileSync(FILE, `${JSON.stringify({ entries: now }, null, 2)}\n`);
}
