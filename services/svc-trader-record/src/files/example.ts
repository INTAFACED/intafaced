import { readFileSync } from 'node:fs';
import type { RecordEvent, RecordResult } from '@intafaced/trader-record-contract';
import { pdfOf } from './pdf.js';
import { signedBy } from './signed-by.js';
import { sha256, type KnownKey } from './sign.js';

/**
 * The example everybody can look at, and the files for trying the check. They have a place of their own in `example/` and are no record, so
 * nobody can delete them. `scripts/example.ts` writes them. The PDF is made again at every start, from the record beside it, so that everything
 * in the repository can be read; only the line that signs it is kept.
 */
const read = (name: string): Buffer => readFileSync(new URL(`../../example/${name}`, import.meta.url));
const NAME = '0x9f3e61-2026-08-08-to-2026-12-26';

/** A TEST KEY whose private half is gone. The check knows it, so that the example's own files pass, and it is not among the keys we sign with. */
export const EXAMPLE_KEY: KnownKey = JSON.parse(read('key.json').toString());
export const EXAMPLE_URL = 'https://record.intafaced.com';
function signedPdf(): Buffer {
  const { record, events }: { record: { address: string; result: RecordResult }; events: RecordEvent[] } = JSON.parse(
    read('record.json').toString(),
  );
  const by = signedBy(EXAMPLE_KEY, EXAMPLE_URL);
  const body = pdfOf(record.address, { result: record.result, rows: events, csvSha256: sha256(read('signed.csv')), by, isPacked: false });
  return Buffer.concat([body, read('signed.pdf.signature')]);
}
export const EXAMPLE_FILES = [
  { path: '/example/record.json', type: 'application/json; charset=utf-8', name: 'example.json', bytes: read('record.json') },
  { path: '/example/signed.csv', type: 'text/csv; charset=utf-8', name: `TEST-traders-record-${NAME}.csv`, bytes: read('signed.csv') },
  { path: '/example/signed.pdf', type: 'application/pdf', name: `TEST-traders-record-${NAME}.pdf`, bytes: signedPdf() },
  {
    path: '/example/overview.csv',
    type: 'text/csv; charset=utf-8',
    name: 'NOT-SIGNED-overview-0x2ad9f0-2026-10-13-to-2026-12-26.csv',
    bytes: read('overview.csv'),
  },
] as const;
