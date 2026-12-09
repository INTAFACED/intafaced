import { describe, expect, it } from 'vitest';
import { parseOtcMids } from './mid-source.js';

describe('otc mid-source', () => {
  it('drops a pair side that is not exactly two segments so it cannot overwrite a real mid', () => {
    // BTC/USDT/X must not land on BTC/USDT. An absent pair stays absent.
    expect(parseOtcMids('BTC/USDT/X:1').size).toBe(0);
    expect(parseOtcMids('BTC/USDT:65000,BTC/USDT/X:1').get('BTC/USDT')).toBe('65000');
    expect(parseOtcMids('BTC/USDT:1.50').get('BTC/USDT')).toBe('1.50');
  });
});
