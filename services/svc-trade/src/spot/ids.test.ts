import { describe, expect, it } from 'vitest';
import { fillIdFor, fillLegIdFor } from './ids.js';

describe('fill ids', () => {
  // Catches: a leg id and the match's fill id made equal (one id for the ledger's single settlement and the fills table's two rows), so settled fills and fill rows read as a discrepancy; types see two strings and no other test compares them.
  it("a match's two leg ids differ from each other and from the match's fill id", () => {
    const fill = fillIdFor('BTC-USDT', 7);
    const maker = fillLegIdFor('BTC-USDT', 7, 'maker');
    const taker = fillLegIdFor('BTC-USDT', 7, 'taker');
    expect(new Set([fill, maker, taker]).size).toBe(3);
  });
});
