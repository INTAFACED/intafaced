// Temporary: turns the old tests into the kept ones, on the same product code.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
export function overlay(PM, ROOT) {
  for (const f of readFileSync(join(PM, 'kept-delete.txt'), 'utf8').split('\n').filter(Boolean)) rmSync(join(ROOT, f), { force: true });
  for (const [f, text] of Object.entries(JSON.parse(gunzipSync(readFileSync(join(PM, 'kept.json.gz'))).toString()))) {
    mkdirSync(dirname(join(ROOT, f)), { recursive: true });
    writeFileSync(join(ROOT, f), text);
  }
}
