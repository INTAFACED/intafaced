import {
  AccountReader,
  type PublicAccount,
  type PublicAccountEvents,
  type PublicBook,
  type PublicPosition,
} from '@intafaced/account-reader';
import { expect, it, vi } from 'vitest';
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

// Catches: "You can go" from dollars that a waiting order has just spent on a coin. The positions stay the same then, and only the trade itself says so.
it('reads the account again once a coin was bought with the dollars behind the positions', async () => {
  const user = `0x${'ab'.repeat(20)}`;
  const answers: Record<string, unknown> = {
    userRole: { role: 'user' },
    userAbstraction: 'unifiedAccount',
    extraAgents: [],
    spotClearinghouseState: { balances: [{ coin: 'USDC', total: '2000.0' }] },
    borrowLendUserState: { tokenToState: [] },
    subAccounts: null,
    perpsAtOpenInterestCap: [],
  };
  let say = (_channel: string, _data: unknown): void => undefined;
  const reader = new AccountReader({
    connect: () => {
      const socket: ReturnType<NonNullable<NonNullable<ConstructorParameters<typeof AccountReader>[0]>['connect']>> = {
        onopen: null,
        onmessage: null,
        onclose: null,
        send(text) {
          const { method, id, request } = JSON.parse(text);
          if (method === 'subscribe') queueMicrotask(() => say('subscriptionResponse', JSON.parse(text)));
          if (request === undefined) return;
          const { type } = request.payload;
          queueMicrotask(() => say('post', { id, response: { type: 'info', payload: { type, data: answers[type] } } }));
        },
        close: () => undefined,
      };
      say = (channel, data) => socket.onmessage?.({ data: JSON.stringify({ channel, data }) });
      queueMicrotask(() => socket.onopen?.());
      return socket;
    },
  });
  const source = follow(partial<Exchange>({ clock: Date.now, onNews: () => () => undefined, reader }), user);
  await vi.waitFor(() => {
    const state = { time: Date.now(), crossMarginSummary: { accountValue: '1050' }, assetPositions: [] };
    say('allDexsClearinghouseState', { user, clearinghouseStates: [['', state]] });
    say('openOrders', { dex: 'ALL_DEXS', user, orders: [] });
    say('twapStates', { dex: 'ALL_DEXS', user, states: [] });
    expect(source.read()).toMatchObject({ account: { terms: { marginMode: 'one for all' } } });
  });

  const fill = { tid: 1, oid: 2, coin: '@107', side: 'B', px: '20', sz: '50', startPosition: '0', closedPnl: '0', fee: '0.1', time: 1 };
  say('userFills', { user, isSnapshot: true, fills: [fill] });
  expect(source.read()).toMatchObject({ account: { orders: [] } });
  say('userFills', { user, fills: [{ ...fill, tid: 2 }] });
  expect(source.read()).toBe('reading again');
  source.close();
});
