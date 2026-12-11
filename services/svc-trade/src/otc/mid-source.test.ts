import { describe, expect, it } from 'vitest';
import { createConfigOtcMidSource, parseOtcMids } from './mid-source.js';

describe('otc mid-source', () => {


  it('drops a pair side that is not exactly two segments so it cannot overwrite a real mid', () => {
    expect(parseOtcMids('BTC/USDT/X:1').size).toBe(0);
    expect(parseOtcMids('BTC/USDT:65000,BTC/USDT/X:1').get('BTC/USDT')).toBe('65000');
    expect(parseOtcMids('BTC/USDT:1.50').get('BTC/USDT')).toBe('1.50');
  });



  it('parses mids via parseAmount — never Number() on the money string', async () => {
    for (const loose of ['1e3', '0x10', 'Infinity', '65000abc', '1_000']) {
      expect(parseOtcMids(`BTC/USDT:${loose}`).size, loose).toBe(0);
    }
    const exact = '65000.123456789012345678';
    expect(String(Number(exact))).not.toBe(exact);
    expect(parseOtcMids(`BTC/USDT:${exact}`).get('BTC/USDT')).toBe(exact);
    expect(await createConfigOtcMidSource(`BTC/USDT:${exact}`)('BTC/USDT')).toMatchObject({ mid: exact });
  });



});
