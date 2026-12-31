import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSigner } from '../src/files/sign.js';
import { exampleFiles } from '../test/support/example.js';
import { writeTestKey } from '../test/support/test-key.js';

/**
 * Writes `example/` anew: `node --import tsx scripts/example.ts`, whenever `test/judge/example.test.ts` says that the service would write it
 * differently now. It is signed with a TEST KEY that lives as long as this run. Only its public half is kept, so nobody can sign anything else with it.
 */
const dir = await mkdtemp(join(tmpdir(), 'trader-record-example-'));
try {
  const signer = readSigner(await writeTestKey(join(dir, 'key.json')));
  const out = fileURLToPath(new URL('../example/', import.meta.url));
  await mkdir(out, { recursive: true });
  for (const [name, bytes] of Object.entries(await exampleFiles(signer))) await writeFile(join(out, name), bytes);
} finally {
  await rm(dir, { recursive: true, force: true });
}
