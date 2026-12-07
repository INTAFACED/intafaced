import { describe, expect, it } from 'vitest';
import { parseAddressWatches, parseTokenWatchlist } from './protocol-watches.js';

const A = `0x${'a'.repeat(40)}`;

describe('protocol.token-watchlist and protocol.address-watches values (D-portfolio-wallet-07, D-explorer-04)', () => {
  it('keeps a token list and a watch list as they are', () => {
    expect(parseTokenWatchlist([A])).toEqual([A]);
    expect(parseAddressWatches([{ address: A, tag: 'TEST cold wallet', note: 'TEST note' }])).toEqual([
      { address: A, tag: 'TEST cold wallet', note: 'TEST note' },
    ]);
  });

  it('refuses a repeated or mixed-case address, a blank tag, an extra field and a non-list', () => {
    for (const bad of [[A, A], [A.replace('a', 'A')], '0x', null])
      expect(() => parseTokenWatchlist(bad)).toThrow('identity.preferences_value_invalid');
    for (const bad of [
      [{ address: A, tag: ' ', note: '' }],
      [{ address: A, tag: 't', note: '', balance: '1.00' }],
      [
        { address: A, tag: 'a', note: '' },
        { address: A, tag: 'b', note: '' },
      ],
      {},
    ])
      expect(() => parseAddressWatches(bad)).toThrow('identity.preferences_value_invalid');
  });
});
