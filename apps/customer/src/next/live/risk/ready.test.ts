// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { alsoNow, walkBeside } from '../../base/also';
import { Exchange, type Held, type Stop } from '../../night/storm.testkit';
import { ownOf } from './own.testkit';

// our reading of the account waits for the browser's own sign-in and wallet
vi.stubGlobal('window', new EventTarget());
const { walkOf } = await import('./walk');
const { readyOf } = await import('./ready');

const book = Array.from({ length: 20 }, (_, i) => [99.99 - i * 0.01, 5] as const);
const held = (id: string, size = 1): Held => ({ id, size, mark: 100, entry: 100, leverage: 10, shared: true, own: 0, funding: 0, book });
const stop = (id: string, at: number, more: Partial<Stop> = {}): Stop => ({
  id,
  at,
  size: 0,
  whole: true,
  worst: at * 0.9,
  type: 'market',
  time: 1,
  target: null,
  ...more,
});
function account(cash: number, trades: Held[], stops: Stop[] = []): Exchange {
  const x = new Exchange('person');
  x.hours = 24;
  x.cash[''] = cash;
  x.held = trades;
  x.stops = stops;
  return x;
}
const waits = (id: string) => ({ id, kind: 'limit', at: 90, size: 1, worst: 90, opens: true }) as const;
/** The account as the engine leaves it. */
function pressed(x: Exchange, ready: NonNullable<ReturnType<typeof readyOf>>): Exchange {
  const y = x.copy();
  y.closes = y.closes.filter((_, i) => !ready.orders.includes(String(5000 + i)));
  for (const { market, stop: at } of ready.stops) {
    const id = market.replace(/-PERP$/, '');
    y.stops = [...y.stops.filter((one) => one.id !== id), stop(id, Number(at))];
  }
  return y;
}

// Catches: a review that promises "You can go", and a check afterwards that says no.
it('says what the check says once it is done, for a bare trade with an order that waits', () => {
  const x = account(20, [held('BTC')]);
  x.closes = [waits('BTC'), waits('BTC')];
  const ready = readyOf(ownOf(x))!;
  expect(ready).toMatchObject({ orders: ['5000', '5001'], stops: [{ market: 'BTC-PERP' }], after: { is: 'go' } });
  expect(walkOf(ownOf(pressed(x, ready)))).toMatchObject({ is: 'go', line: ready.after.line });
});

it('never moves a stop further away, and covers all of the trade where the nearest stands', () => {
  const x = account(40, [held('BTC', 2)], [stop('BTC', 97, { size: 1, whole: false })]);
  const ready = readyOf(ownOf(x))!;
  expect(ready.stops).toEqual([{ market: 'BTC-PERP', stop: '97' }]);
  expect(walkOf(ownOf(pressed(x, ready))).is).toBe(ready.after.is);
});

it('offers nothing where a last order has no answer yet, and then it promises nothing', () => {
  const x = account(20, [held('BTC')]);
  x.closes = [waits('BTC')];
  expect(readyOf(ownOf(x, { silent: () => true }))).toBeNull();
  // What is worked off in pieces stays, so it still isn't a yes.
  const sliced = [{ id: '7', market: 'BTC-PERP', side: 'buy', size: '1', filled: '0', closesOnly: false }] as const;
  expect(readyOf(ownOf(x, { sliced }))).toMatchObject({ after: { is: 'not yet' } });
  expect(readyOf(ownOf(x, { sliced: null }))!.after.is).toBe('cant tell');
});

// Catches: "You can go" in the review while an idea of theirs holds a coin that nothing protects.
it('counts what trades beside the account in what it promises', () => {
  const x = account(20, [held('BTC')]);
  const own = ownOf(x);
  const walk = { ...walkOf(own), ready: readyOf(own)! };
  expect(walk.ready.after.is).toBe('go');
  const unread = walkBeside(walk, alsoNow({ is: 'unknown', why: '' }));
  expect(unread?.ready?.after.is).toBe('cant tell');
});
