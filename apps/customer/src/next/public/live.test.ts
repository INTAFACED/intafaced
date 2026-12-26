import type { AccountReader, PublicAccount, PublicAccountEvents, PublicBook, PublicPosition } from '@intafaced/account-reader';
import { expect, it } from 'vitest';
import type { WorstDayMove } from '../base/worst-day';
import type { Exchange } from './exchange';
import { follow } from './live';

const partial = <T>(one: Partial<T>): T => one as T;

// Catches: on a slow line the page named one stop, and two seconds later another one for the same trade.
it('names no stop before the worst day is here, however late the account came, and doesn’t wait for it for ever', () => {
  let now = 0;
  let heard = partial<PublicAccountEvents>({});
  let day: WorstDayMove | null = null;
  const exchange = partial<Exchange>({
    clock: () => now,
    onNews: () => () => undefined,
    knows: () => true,
    book: () => partial<PublicBook>({}),
    firstPrice: () => ({ coin: 'HYPE', mark: 69n, oracle: 69n, funding: 0n, dayBefore: null, atMs: 0 }),
    worstDay: () => day,
    reader: partial<AccountReader>({
      followPrice: () => () => undefined,
      follow: (_, events) => {
        heard = events;
        return () => undefined;
      },
    }),
  });
  const account = partial<PublicAccount>({
    places: [{ list: '', equity: 0n, positions: [partial<PublicPosition>({ coin: 'HYPE' })] }],
    orders: [],
    terms: partial<PublicAccount['terms']>({}),
  });
  const open = (days: boolean) => {
    now = 0;
    const source = follow(exchange, '0x', { days });
    now = 4_000;
    heard.onAccount(account);
    return source;
  };

  const page = open(true);
  expect(page.read()).toBe('reading');
  now = 8_900;
  expect(page.read()).toBe('reading');
  day = { down: '0.17', up: '0.2' };
  expect(page.read()).toMatchObject({ account: { orders: [] } });

  day = null;
  const never = open(true);
  expect(never.read()).toBe('reading');
  now = 9_000;
  expect(never.read()).toMatchObject({ account: { orders: [] } });
  // Raycast reads the days by itself.
  expect(open(false).read()).toMatchObject({ account: { orders: [] } });
});
