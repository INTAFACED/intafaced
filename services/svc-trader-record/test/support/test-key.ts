import { generateKeyPairSync } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

/** A TEST KEY made on the spot, in a file outside the repository. It names who will sign, and `test` makes every file say that it proves nothing. */
export async function writeTestKey(path: string): Promise<string> {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  await writeFile(path, JSON.stringify({ label: 'INTAFACED', test: true, privateKeyPem: pem }), { mode: 0o600 });
  return path;
}
