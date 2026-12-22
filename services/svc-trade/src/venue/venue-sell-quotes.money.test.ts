import { expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { UserVenueDoor } from './user-venue-door.js';
import { VenueSellQuotes, type VenueSellQuote, type VenueSellQuoteStore } from './venue-sell-quotes.js';

const OWNER = '0x00000000000000000000000000000000000000a1';
const principal = { userId: 'u-1' } as unknown as Principal;
const quoted = {
  quoteId: 'venue-sell:u-1:sell-key-1',
  userId: 'u-1',
  owner: OWNER,
  symbol: 'BTC-USDC',
  amount: parseAmount('0.5'),
} as VenueSellQuote;

// Catches: the price of one sell answering for another coin, amount or wallet; only a browser walk reused a key.
it('a retry gets the price it was given, and the same key never prices a different sell', async () => {
  const store = { get: async (id: string) => (id === quoted.quoteId ? quoted : null) } as unknown as VenueSellQuoteStore;
  const door = { account: async (owner: string) => ({ owner }) } as unknown as UserVenueDoor;
  const quotes = new VenueSellQuotes({ door, store, now: () => new Date(0) });
  const ask = { owner: OWNER, symbol: 'BTC-USDC', amount: parseAmount('0.5'), quoteKey: 'sell-key-1' };

  await expect(quotes.quote(principal, ask)).resolves.toBe(quoted);
  for (const other of [{ symbol: 'ETH-USDC' }, { amount: parseAmount('5') }, { owner: OWNER.replace('a1', 'b2') }]) {
    await expect(quotes.quote(principal, { ...ask, ...other })).rejects.toMatchObject({ code: 'trade.venue_sell_quote_key_reused' });
  }
});
