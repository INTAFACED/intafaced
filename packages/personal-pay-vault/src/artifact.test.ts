import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { vaultAddress } from './index.js';

it('the bytecode we use is what the contract compiles to', () => {
  const check = spawnSync(process.execPath, ['scripts/compile.mjs', '--check'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding: 'utf8',
  });
  expect(check.stderr).toBe('');
  expect(check.status).toBe(0);
}, 60_000);

it('the address of a vault depends on its token and its lifetime', () => {
  const token = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
  const day = 86_400n;
  expect(vaultAddress(token, 30n * day)).toBe(vaultAddress('0x036cbd53842c5426634e7929541ec2318f3dcf7e', 30n * day));
  expect(vaultAddress(token, 31n * day)).not.toBe(vaultAddress(token, 30n * day));
  expect(vaultAddress('0x000000000000000000000000000000000000dEaD', 30n * day)).not.toBe(vaultAddress(token, 30n * day));
});
