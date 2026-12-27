import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../../../../..'),
  run = promisify(execFile);

/** They are put together from this app's own colours, panes, letters and coins, so a change here can leave the people of a service without a page. */
// Each is a program of its own with a folder of its own, so all three are made side by side.
it.concurrent.each([
  ["the partner desk's page", join(root, 'services/svc-partner-desk'), []],
  ["the trader's record", join(root, 'services/svc-trader-record'), []],
  ["the payout desk's page", join(root, 'services/svc-payout-desk'), ['practice-wallet.js', 'test-wallet.js']],
])('%s can still be made from the look of this app', async (_, service, wallets) => {
  const out = mkdtempSync(join(tmpdir(), 'page-of-a-service-'));
  try {
    const args = ['page/make.mjs', '../../apps/customer', '../../packages/ui', out],
      made = await run(process.execPath, args, { cwd: service }).catch((failed: { stderr: string }) => failed);
    expect(made.stderr).toBe('');
    expect(readdirSync(out).sort()).toEqual(['glass.woff2', 'index.html', 'page.css', 'page.js', ...wallets]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
