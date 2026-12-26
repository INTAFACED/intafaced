import { readFileSync } from 'node:fs';
import type { KnownKey } from './sign.js';

/**
 * The example everybody can look at, and the files for trying the check. They have a place of their own in `example/` and are no record, so
 * nobody can delete them. `scripts/example.ts` writes them.
 */
const read = (name: string): Buffer => readFileSync(new URL(`../../example/${name}`, import.meta.url));
const NAME = '0x9f3e61-2026-08-08-to-2026-12-26';

/** A TEST KEY whose private half is gone. The check knows it, so that the example's own files pass, and it is not among the keys we sign with. */
export const EXAMPLE_KEY: KnownKey = JSON.parse(read('key.json').toString());
export const EXAMPLE_FILES = [
  { path: '/example/record.json', type: 'application/json; charset=utf-8', name: 'example.json', bytes: read('record.json') },
  { path: '/example/signed.csv', type: 'text/csv; charset=utf-8', name: `TEST-traders-record-${NAME}.csv`, bytes: read('signed.csv') },
  { path: '/example/signed.pdf', type: 'application/pdf', name: `TEST-traders-record-${NAME}.pdf`, bytes: read('signed.pdf') },
  {
    path: '/example/overview.csv',
    type: 'text/csv; charset=utf-8',
    name: 'NOT-SIGNED-overview-0x2ad9f0-2026-10-13-to-2026-12-26.csv',
    bytes: read('overview.csv'),
  },
] as const;
