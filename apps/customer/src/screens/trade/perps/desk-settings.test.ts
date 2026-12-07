// The perp desk's order defaults: each change round-trips through the account's strict record (`trade.desk.settings`),
// Reset forgets only the order defaults, and the ticket's time in force falls back to the market's own when the chosen
// one is not offered.
import { describe, expect, it } from 'vitest';
import { deskSettingsValueSchema } from '@intafaced/contracts/desk-settings-preferences';
import { limitTimeInForce } from '../futures/desk-view';
import { withOrderDefault, withoutOrderDefaults, type DeskSettingsValue } from './desk-settings';

/** As the account stores it and hands it back: JSON, checked by the record's own schema. */
const roundTrip = (value: DeskSettingsValue) => deskSettingsValueSchema.parse(JSON.parse(JSON.stringify(value)));

describe('perp desk order defaults', () => {
  it('round-trips each market kind’s time in force through the account record, the other kind and the chart kept', () => {
    const start: DeskSettingsValue = { chart: { interval: '1h', gridLines: false }, orders: { spot: { timeInForce: 'ALO' } } };
    const next = withOrderDefault(start, 'perpetual', { timeInForce: 'IOC' });
    expect(roundTrip(next)).toEqual({
      chart: { interval: '1h', gridLines: false },
      orders: { spot: { timeInForce: 'ALO' }, perpetual: { timeInForce: 'IOC' } },
    });
    // The size unit is kept beside it.
    expect(roundTrip(withOrderDefault(roundTrip(next), 'perpetual', { sizeUnit: 'base' })).orders?.perpetual).toEqual({
      timeInForce: 'IOC',
      sizeUnit: 'base',
    });
  });

  it('forgets a field set back to the market’s own, and drops a kind and then the orders left empty', () => {
    const one = withOrderDefault({}, 'perpetual', { timeInForce: 'GTC' });
    const cleared = withOrderDefault(one, 'perpetual', { timeInForce: undefined });
    expect(cleared).toEqual({});
    expect(roundTrip(cleared)).toEqual({});
  });

  it('Reset forgets every order default and keeps the chart settings', () => {
    const value: DeskSettingsValue = { orders: { perpetual: { timeInForce: 'IOC' } }, chart: { mode: 'line' } };
    expect(roundTrip(withoutOrderDefaults(value))).toEqual({ chart: { mode: 'line' } });
  });

  it('the account refuses a time in force outside the venue’s list and an unknown field', () => {
    expect(deskSettingsValueSchema.safeParse({ orders: { perpetual: { timeInForce: 'GTD' } } }).success).toBe(false);
    expect(deskSettingsValueSchema.safeParse({ orders: { perpetual: { timeInForce: 'IOC', session: 'x' } } }).success).toBe(false);
  });
});

describe('the ticket’s time in force for a limit order', () => {
  it('is the chosen one when the market offers it', () => {
    expect(limitTimeInForce({ timeInForce: 'IOC' }, ['GTC', 'IOC'])).toBe('IOC');
  });
  it('is the market’s own first when nothing is chosen or the choice is not offered', () => {
    expect(limitTimeInForce(undefined, ['GTC', 'IOC'])).toBe('GTC');
    expect(limitTimeInForce({}, ['IOC', 'GTC'])).toBe('IOC');
    expect(limitTimeInForce({ timeInForce: 'ALO' }, ['GTC', 'IOC'])).toBe('GTC');
  });
  it('is good til cancelled when the market names none', () => {
    expect(limitTimeInForce({ timeInForce: 'ALO' }, [])).toBe('GTC');
  });
});
