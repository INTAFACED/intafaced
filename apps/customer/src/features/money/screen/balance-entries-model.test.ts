import { expect, it } from 'vitest';
import { assetFromPath, balanceEntriesHref } from './balance-entries-model';

// Catches: "What makes this number" on the futures account's row opening a page that looks for records of USDC-PERP, while they are filed under USDC.
it("opens and reads the futures account's dollars by the name their records have, also from an older link", () => {
  expect(balanceEntriesHref('USDC-PERP')).toBe('/money/balance/USDC');
  expect(assetFromPath('USDC-PERP')).toBe('USDC');
  expect([balanceEntriesHref('HYPE', 'main'), assetFromPath('hype')]).toEqual(['/money/balance/HYPE?account=main', 'HYPE']);
});
