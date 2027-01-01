import { expect, it } from 'vitest';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import type { UserVenueOrder, UserVenuePosition, VenueIntent } from '@intafaced/venue-contracts';
import { inPlaceOf, takesStopOff } from './stops-by-key.js';

interface Resting extends Partial<Omit<UserVenueOrder, 'price' | 'remaining' | 'trigger'>> {
  readonly at?: string;
  readonly price?: string;
  readonly size?: string;
  readonly source?: 'mark' | 'last';
  readonly trails?: boolean;
}
const rest = (id: string, { at, price, size = '1', source = 'mark', trails = false, ...more }: Resting): UserVenueOrder =>
  partial<UserVenueOrder>({
    venueClientOrderId: id,
    venueOrderId: null,
    symbol: 'ETH-PERP',
    side: 'sell',
    type: 'market',
    reduceOnly: true,
    price: a(price ?? '1'),
    remaining: a(size),
    trigger:
      at === undefined
        ? null
        : partial<NonNullable<UserVenueOrder['trigger']>>({
            price: a(at),
            source,
            role: 'stop_loss',
            state: 'waiting',
            ...(trails ? { trail: partial<NonNullable<NonNullable<UserVenueOrder['trigger']>['trail']>>({}) } : {}),
          }),
    ...more,
  });
const held = (side: 'long' | 'short', size = '1') => partial<UserVenuePosition>({ symbol: 'ETH-PERP', side, size: a(size) });
const cancel = (...ids: string[]): VenueIntent => ({
  kind: 'cancel_orders',
  orders: ids.map((venueClientOrderId) => ({ symbol: 'ETH-PERP', venueClientOrderId })),
});
/** `new-for-old` was put there in the place of `old`. */
const looser = (intent: VenueIntent, resting: UserVenueOrder[], positions = [held('long')], runs: string | null = null) =>
  takesStopOff(intent, {
    owner: '0xa',
    resting,
    positions,
    idOf: (key) => `id-of-${key}`,
    keyOf: async (id) => (id.includes('-for-') ? `${inPlaceOf('0xa', id.split('-for-')[1] ?? '')}95` : `protection:${id}`),
    isSpot: async (symbol) => symbol.includes('/'),
    timer: async () => (runs === null ? null : new Date(runs)),
  });

// Catches: a stop that goes because another one only looks like it does the same.
it('a stop goes only when those before it close the whole position as surely', async () => {
  const old = rest('old', { at: '90', price: '80' });
  const beside = (one: Resting) => looser(cancel('old'), [old, rest('new', { at: '95', price: '85', ...one })]);
  expect(await beside({})).toBe(false);
  expect(await beside({ size: '0.9' })).toBe(true);
  expect(await beside({ at: '89', price: '1' })).toBe(true);
  expect(await beside({ price: '94.9' })).toBe(true);
  expect(await beside({ source: 'last' })).toBe(true);
  expect(await beside({ type: 'limit' })).toBe(true);
  expect(await beside({ side: 'buy' })).toBe(true);
  expect(await beside({ symbol: 'BTC-PERP' })).toBe(true);
  expect(await beside({ waitsForEntry: true })).toBe(true);
  expect(await looser(cancel('old', 'new'), [old, rest('new', { at: '95' })])).toBe(true);
  expect(await looser(cancel('old'), [rest('old', { at: '90', trails: true }), rest('new', { at: '95' })])).toBe(true);
  // Two halves close as much as one whole.
  const halves = ['a', 'b'].map((id) => rest(id, { at: '95', size: '0.5' }));
  expect(await looser(cancel('old'), [old, ...halves])).toBe(false);
});

// Catches: a program that puts the stop of a part closer where the exchange can't move it, and then can never take the old one back. And one that counts
// the new one for another stop as well.
it('a stop of a part goes when one was put in its very place, and that one counts once', async () => {
  const of = (id: string, at: string, size = '1') => rest(id, { at, price: '1', size });
  const two = [held('long', '2')];
  expect(await looser(cancel('old'), [of('old', '90'), of('new-for-old', '95')], two)).toBe(false);
  expect(await looser(cancel('old'), [of('old', '90'), of('new', '95')], two)).toBe(true);
  expect(await looser(cancel('old'), [of('old', '90'), of('new-for-old', '95', '0.9')], two)).toBe(true);
  expect(await looser(cancel('old'), [of('old', '90'), of('new-for-old', '85')], two)).toBe(true);
  expect(await looser(cancel('new-for-old'), [of('old', '90'), of('new-for-old', '95')], two)).toBe(true);
  // A position may be smaller by now than what was set for it.
  expect(await looser(cancel('old'), [of('old', '90', '5'), of('new-for-old', '95', '2')], two)).toBe(false);
  const other = of('other', '80');
  expect(await looser(cancel('other'), [of('old', '90'), of('new-for-old', '95'), other], two)).toBe(true);
  expect(await looser(cancel('other'), [of('new-for-old', '95'), of('second', '90'), other], two)).toBe(false);
});

it('counts the other way round for a short', async () => {
  const stop = (id: string, at: string) => rest(id, { at, side: 'buy', price: '200' });
  const both = [stop('near', '110'), stop('far', '120')];
  expect(await looser(cancel('far'), both, [held('short')])).toBe(false);
  expect(await looser(cancel('near'), both, [held('short')])).toBe(true);
  expect(await looser(cancel('near', 'far'), both, [held('long')])).toBe(false);
});

// Catches: an entry that fills later and stands there without the stop that was set with it.
it('a stop that waits for its entry goes only together with that entry', async () => {
  const entry = rest('entry', { side: 'buy', reduceOnly: false });
  const waits = rest('stop', { at: '90', waitsForEntry: true, parentClientOrderId: 'ENTRY' });
  expect(await looser(cancel('stop'), [entry, waits], [])).toBe(true);
  expect(await looser(cancel('entry', 'stop'), [entry, waits], [])).toBe(false);
  expect(await looser(cancel('entry'), [entry, waits], [])).toBe(false);
  expect(await looser(cancel('stop'), [waits], [])).toBe(false);
  expect(await looser(cancel('stop'), [rest('stop', { at: '90', waitsForEntry: true, parentClientOrderId: null })], [])).toBe(true);
});

it('coins held keep their stop, and an entry that waits for its price is no stop', async () => {
  const sale = (symbol: string) => rest('sale', { at: '90', symbol, reduceOnly: false });
  expect(await looser(cancel('sale'), [sale('ETH/USDC')], [])).toBe(true);
  expect(await looser(cancel('sale'), [sale('ETH-PERP')])).toBe(false);
});

it('the timer of the exchange takes them all, and switched off it takes none', async () => {
  const timer = (time: string | null): VenueIntent => ({ kind: 'schedule_cancel', timeoutSec: time === null ? 0 : 60, time });
  const stop = rest('stop', { at: '90' });
  expect(await looser(timer('2027-01-01T00:01:00Z'), [stop])).toBe(true);
  expect(await looser(timer('2027-01-01T00:01:00Z'), [stop], [])).toBe(false);
  expect(await looser(timer(null), [stop])).toBe(false);
  // Put off, one that already runs takes the stop later or never. Put forward, sooner.
  const when = (time: string) => looser(timer(time), [stop], [held('long')], '2027-01-01T00:01:00Z');
  expect(await Promise.all([when('2027-01-01T00:02:00Z'), when('2027-01-01T00:01:00Z'), when('2027-01-01T00:00:59Z')])).toEqual([
    false,
    false,
    true,
  ]);
});

it('a move goes towards the price only, with as much room to trade as before', async () => {
  const to = (at: string, price: string, one: Resting = {}) =>
    looser({ kind: 'move_trigger', symbol: 'ETH-PERP', venueClientOrderId: 'STOP', triggerPrice: a(at), price: a(price) }, [
      rest('stop', { at: '100', price: '90', ...one }),
    ]);
  expect(await to('110', '99')).toBe(false);
  expect(await to('99.99', '80')).toBe(true);
  expect(await to('110', '109')).toBe(true);
  expect(await to('110', '99', { trails: true })).toBe(true);
  // For a short the price falls, and the same part of it is less.
  expect(await to('80', '88', { side: 'buy', price: '110' })).toBe(false);
  expect(await to('101', '120', { side: 'buy', price: '110' })).toBe(true);
});
