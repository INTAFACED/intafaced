import { describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import type { Context } from '@intafaced/contracts';
import {
  PERP_ONE_CLICK_AGREEMENT,
  TRADE_INSTANT_AGREEMENT,
  perpOneClickRequestId,
  tradeInstantRequestId,
} from '@intafaced/contracts/trade-instant-preferences';
import { setPreferences } from './preferences.js';
import { TRADE_INSTANT_NAMESPACE, parsePerpOneClick, parseTradeInstant } from './trade-instant.js';

const context = { principal: { userId: 'U-1' }, service: null } as Context;
const noDatabase = new Proxy(() => undefined, {
  apply() {
    throw new Error('the database was reached');
  },
}) as unknown as Sql;
const AT = '2026-11-09T01:02:03.456Z';

describe('trade.instant value (J-charts-desk-14 #6)', () => {
  it('checks a trade.instant write before it touches the database', async () => {
    const input = { namespace: TRADE_INSTANT_NAMESPACE, ifVersion: 0, clientRequestId: 'trade-instant:u-1:0:off' };
    await expect(
      setPreferences(noDatabase, context, { ...input, value: { on: true, agreement: null, agreedAt: null } }),
    ).rejects.toMatchObject({ code: 'identity.preferences_value_invalid' });
  });

  // Catches: spot's switch, which was agreed to in other words, turning one-click trading on for perpetuals too, or the reverse.
  it('one desk’s agreement never switches the other desk on, and their writes never share a name', () => {
    const spot = { on: true as const, agreement: TRADE_INSTANT_AGREEMENT, agreedAt: AT };
    const perpetual = { on: true as const, agreement: PERP_ONE_CLICK_AGREEMENT, agreedAt: AT };
    expect(parsePerpOneClick(perpetual)).toEqual(perpetual);
    expect(() => parsePerpOneClick(spot)).toThrow('identity.preferences_value_invalid');
    expect(() => parseTradeInstant(perpetual)).toThrow('identity.preferences_value_invalid');
    const off = { on: false as const, agreement: null, agreedAt: null };
    expect(perpOneClickRequestId('U-1', 0, off)).not.toBe(tradeInstantRequestId('U-1', 0, off));
  });
});
