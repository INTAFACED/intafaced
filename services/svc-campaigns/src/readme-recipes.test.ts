import { readFileSync } from 'node:fs';
import { LEDGER_POST_ALLOWLIST } from '@intafaced/ledger-client/gate';
import { describe, expect, it } from 'vitest';

/**
 * The README names every ledger recipe this service may post, so it never calls a posted reward form "not
 * built". The list is the ledger's own grant for svc-campaigns, which the recipe gate holds to the service's call sites.
 */
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const granted = Object.keys(LEDGER_POST_ALLOWLIST['svc-campaigns']).sort();

describe('svc-campaigns README', () => {
  it('reads the recipes granted to the service', () => {
    expect(granted).toEqual(
      expect.arrayContaining(['campaignRewardForfeit', 'campaignRewardLock', 'campaignRewardUnlock', 'rewardPay', 'rewardReclaim']),
    );
  });

  it.each(granted)('names `%s`, a recipe the service posts', (recipe) => {
    expect(readme).toContain(`\`${recipe}\``);
  });
});
