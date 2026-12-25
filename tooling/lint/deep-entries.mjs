#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';
import { isEntry } from '../scripts/is-entry.mjs';

export const FILE = fileURLToPath(new URL('./oxlint-plugin-garden/deep-entries.json', import.meta.url));
const app = (f) => tsImport(`../../apps/customer/src/next/${f}`, import.meta.url);

/** The rooms somebody walks to by the app's own bar or ⌘K, and the two doors. */
export async function deepEntries() {
  const { PLACES } = await app('base/house.ts');
  const { hrefOf } = await app('places.ts');
  const visits = [...PLACES.map((room) => ({ room })), { room: 'door', part: 'new' }];
  return [...new Set(['/', ...visits.map((to) => hrefOf(to).split('?')[0])])].sort();
}

if (isEntry(import.meta.url)) {
  const now = await deepEntries();
  if (process.argv.includes('--check')) {
    if (JSON.stringify(JSON.parse(readFileSync(FILE, 'utf8')).entries) !== JSON.stringify(now)) {
      console.error(`${FILE} differs from the app's rooms: run node tooling/lint/deep-entries.mjs`);
      process.exit(1);
    }
  } else writeFileSync(FILE, `${JSON.stringify({ entries: now }, null, 2)}\n`);
}
