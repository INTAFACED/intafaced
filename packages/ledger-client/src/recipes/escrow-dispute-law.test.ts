import { describe, expect, it } from 'vitest';
import { parseAmount } from '../money.js';
import { InvalidEntryError } from '../types.js';
import { recipes } from './index.js';

const SELLER = '11111111-1111-1111-1111-111111111111';
const BUYER = '22222222-2222-2222-2222-222222222222';
const MODERATOR = 'abcdef01-2345-6789-abcd-ef0123456789';
const DISPUTE = 'fedcba98-7654-3210-fedc-ba9876543210';

const amt = (s: string) => parseAmount(s);

describe('escrow dispute law (ADR D-S-08) — recipe layer', () => {
  it('release refuses system / timeout / empty rulingBy when dispute disposition is claimed', () => {
    const base = {
      tradeId: 't-refuse-rel',
      sellerId: SELLER,
      buyerId: BUYER,
      assetId: 'USDT',
      amount: amt('100'),
      feeBps: 0,
    };

    for (const rulingBy of ['system:p2p-backstop', 'timeout', 'automation:p2p', '', 'NOT-A-UUID']) {
      expect(() =>
        recipes.escrowRelease({
          ...base,
          ruling: { disputeId: DISPUTE, rulingBy },
        }),
      ).toThrow(InvalidEntryError);
    }

    expect(() =>
      recipes.escrowRelease({
        ...base,
        ruling: { disputeId: '', rulingBy: MODERATOR },
      }),
    ).toThrow(/disputeId is required/);
  });
});
