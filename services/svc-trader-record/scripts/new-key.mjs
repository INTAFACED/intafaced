#!/usr/bin/env node
/**
 * Makes the key this service signs with, on the computer where it will be used, and shows only the public half:
 *
 *   node services/svc-trader-record/scripts/new-key.mjs .env.d/svc-trader-record/key.json          a test key
 *   node services/svc-trader-record/scripts/new-key.mjs <file> --real                               the real one
 *
 * A test key makes every file say that it proves nothing yet. The file is never overwritten: whatever an older key signed no longer passes
 * the check once another one is in its place. It needs nothing installed but Node.
 */
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { chownSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const args = process.argv.slice(2);
const real = args.includes('--real');
const [path, ...rest] = args.filter((a) => a !== '--real');
const stop = (why) => {
  console.error(`No key was made: ${why}`);
  process.exit(1);
};
if (path === undefined || rest.length > 0) stop('say where: new-key.mjs .env.d/svc-trader-record/key.json [--real]');
const file = resolve(path);
mkdirSync(dirname(file), { recursive: true, mode: 0o755 });
// Inside a repository it may only lie where git looks away. 1: git would take it. 0: ignored. Anything else: no repository.
if (spawnSync('git', ['check-ignore', '-q', file], { cwd: dirname(file) }).status === 1)
  stop(`git would take ${file} along. Put it in .env.d/, or outside the repository`);

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
try {
  writeFileSync(file, `${JSON.stringify({ label: 'INTAFACED', test: !real, privateKeyPem })}\n`, { mode: 0o600, flag: 'wx' });
} catch (err) {
  stop(err.code === 'EEXIST' ? `${file} is there already, and a key is never overwritten` : String(err));
}
// The service runs as user 1000 in its container, and only that user may read the file.
const me = process.getuid?.();
if (me === 0) chownSync(file, 1000, 1000);
else if (me !== undefined && me !== 1000)
  console.log(`Give it to the user the service runs as, or it cannot read it: sudo chown 1000:1000 ${file}`);

const id = createHash('sha256')
  .update(publicKey.export({ type: 'spki', format: 'der' }))
  .digest('hex')
  .slice(0, 16);
console.log(`${real ? 'The REAL key' : 'A TEST key'} is in ${file}. Nobody else has it, and it is shown nowhere.
Its name in every signed file: ${real ? id : `TEST-${id}`}
The public half, which anybody may have:
${publicKey.export({ type: 'spki', format: 'pem' }).toString().trim()}`);
if (real) console.log('Keep a copy in a safe place. If it is lost, nobody can sign with it again.');
