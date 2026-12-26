import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../../../../..');

/** They are put together from this app's own colours, panes, letters and coins, so a change here can leave the people of a service without a page. */
it.each([
  ["the partner desk's page", join(root, 'services/svc-partner-desk'), []],
  ["the trader's record", join(root, 'services/svc-trader-record'), []],
  ["the payout desk's page", join(root, 'services/svc-payout-desk'), ['practice-wallet.js', 'test-wallet.js']],
])('%s can still be made from the look of this app', (_, service, wallets) => {
  const out = mkdtempSync(join(tmpdir(), 'page-of-a-service-'));
  try {
    const made = spawnSync(process.execPath, ['page/make.mjs', '../../apps/customer', '../../packages/ui', out], { cwd: service });
    expect(String(made.stderr)).toBe('');
    expect(readdirSync(out).sort()).toEqual(['glass.woff2', 'index.html', 'page.css', 'page.js', ...wallets]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
