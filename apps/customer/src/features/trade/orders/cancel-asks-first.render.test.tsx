// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDefaultPoller, type Poller } from '../../../data/poll';
import { TestPolledProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import { TradePage } from '../screen/venue-trade/TradePage';
import type { VenueOrder, VenuePosition, VenueUp } from '../venue-api';
import type { Conversion } from '../venue-convert-api';
import type { ActionResult, RunAction } from '../venue/VenueKit';
import { tellListed } from '../venue/desk-name';
import { TestVenueProvider } from '../venue/venue.testkit';
import { VenueOrdersPanel } from './VenueOrders';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-22T00:00:00.000Z';
const OWNER = '0x1111111111111111111111111111111111111111';
const STATUS = { venue: { id: 'test', displayName: 'TEST venue' }, cancelsPerAction: 20, test: true } as VenueUp;
const LONG = { symbol: 'ETH-PERP', side: 'long', size: '0.3', markPrice: '2500' } as VenuePosition;
const BUY = {
  symbol: 'ETH-PERP',
  venueOrderId: '1',
  venueClientOrderId: '0x01',
  side: 'buy',
  type: 'limit',
  timeInForce: 'GTC',
  price: '2400',
  amount: '0.1',
  filled: '0',
  remaining: '0.1',
  averagePrice: null,
  locked: '24',
  lockedAsset: 'USDC',
  status: 'open',
  reduceOnly: false,
  trigger: null,
} as VenueOrder;
const STOP: VenueOrder = {
  ...BUY,
  venueClientOrderId: '0x02',
  side: 'sell',
  amount: '0.3',
  remaining: '0.3',
  reduceOnly: true,
  trigger: { price: '2300', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
};

const LOADING = { status: 'loading' as const };
const poller: Poller = {
  source: (() => ({ subscribe: () => () => undefined, getSnapshot: () => LOADING })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
const account = {
  asked: new Set<string>(),
  position: LONG,
  orders: [] as VenueOrder[],
  converts: [] as Partial<Conversion>[],
  unread: false,
};
const answer = (value: unknown) =>
  Promise.resolve(
    account.unread
      ? { ok: false, reason: 'error', code: 'test.unread', message: 'TEST unread' }
      : { ok: true, data: { asOf: ASOF, value } },
  );
const api = {
  openOrders: () => answer(account.orders),
  positions: () => answer([account.position]),
  protections: () => Promise.resolve({ ok: true, data: { protections: [] } }),
};
const DONE = {
  kind: 'outcome',
  reused: false,
  clientOrderId: null,
  nonce: '1',
  outcome: { definite: true, accepted: true, order: null },
} as never;
const run = vi.fn<RunAction>();
const held = (data: unknown) => ({ data, failure: null, reload: () => undefined });

const ROOMS: { room: string; node: () => ReactNode; key: string; stopKey: string }[] = [
  {
    room: 'the orders room',
    node: () => <VenueOrdersPanel path="/trade/orders?product=venue&view=open" owner={OWNER} status={STATUS} />,
    key: 'Cancel',
    stopKey: 'Cancel',
  },
  {
    room: 'the trade page',
    node: () => <TradePage owner={OWNER} status={STATUS} pairs={[]} onOpen={() => undefined} />,
    key: 'Cancel order',
    stopKey: 'Cancel: Stop loss',
  },
];

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setDefaultPoller(poller);
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date(ASOF) });
  sessionStorage.clear();
  account.unread = false;
  account.position = LONG;
  account.asked.clear();
  account.converts = [];
  run.mockReset().mockResolvedValue(DONE);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  setDefaultPoller(null);
});

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = (name: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.trim().toLowerCase() === name.toLowerCase());
async function press(name: string) {
  await act(async () => void button(name)!.click());
  await pass(10);
}
async function confirm() {
  await pass(700);
  await press('Confirm cancel');
}
const review = () => document.querySelector('[data-testid="protect-cancel-review"]');
const show = (node: ReactNode, ...orders: VenueOrder[]) => {
  account.orders = orders;
  return act(async () =>
    root.render(
      <TestSessionProvider value={{ userId: 'u-1', api: { rest: () => new Promise(() => undefined) } }}>
        <TestPolledProvider
          value={(_load, key) => held(key.startsWith('account-mode:') ? null : { conversions: account.converts, orders: [] }) as never}
        >
          <TestVenueProvider
            api={api}
            actions={{ run, resend: vi.fn() }}
            account={{ openOrders: held({ asOf: ASOF, value: orders }) }}
            read={(_load: never, key: never) => (account.asked.add(key), held(null))}
          >
            {node}
          </TestVenueProvider>
        </TestPolledProvider>
      </TestSessionProvider>,
    ),
  );
};

describe.each(ROOMS)('$room cancels as the desk does', ({ node, key, stopKey }) => {
  // Catches: a Confirm put before the one cancel that carries no risk, or leave to take a stop off sent along with it, as every cancel here once did.
  it('an ordinary order goes on the first press, once, with no review and no leave to take a stop off', async () => {
    await show(node(), BUY);
    await press(key);
    expect(review()).toBeNull();
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0]![0]).toEqual({ kind: 'cancel_orders', orders: [{ symbol: 'ETH-PERP', venueClientOrderId: '0x01' }] });
    expect(run.mock.calls[0]![1]).not.toHaveProperty('removesStop');
  });

  // Catches: the only stop on a position taken off by the first press on a screen outside the desk; it is a valid intent, so only the press shows it.
  it('names a stop as one, says the position is left without it, sends nothing when kept, and only Confirm takes it off, once', async () => {
    await show(node(), STOP);
    await press(stopKey);
    expect(review()?.textContent).toContain('Review cancelling your stop loss on ETH-PERP');
    expect(review()?.querySelector('[data-line="position"]')?.textContent).toBe('long 0.3 ETH');
    expect(review()?.querySelector('[data-testid="leaves-less-stop"]')?.textContent).toBe(
      'This leaves your long position of 0.3 ETH with no stop.',
    );
    await press('Keep it');
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
    await press(stopKey);
    await confirm();
    expect(run).toHaveBeenCalledExactlyOnceWith(
      { kind: 'cancel_orders', orders: [{ symbol: 'ETH-PERP', venueClientOrderId: '0x02' }] },
      expect.objectContaining({ removesStop: true }),
    );
  });

  // Catches: a cancel nobody answered sent again as a new action; both calls type-check, and only their keys tell.
  it('after no answer, cancelling again asks about the same cancel', async () => {
    run.mockResolvedValueOnce({ kind: 'unknown', clientOrderId: null, nonce: null } satisfies ActionResult);
    await show(node(), BUY);
    await press(key);
    await press(key);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]).toEqual(run.mock.calls[0]);
  });

  // Catches: an ordinary order nobody can take back because a read failed, or a stop taken off without knowing what it leaves.
  it('while the account cannot be read, an ordinary order can still be cancelled and a stop cannot', async () => {
    account.unread = true;
    await show(node(), BUY);
    await press(key);
    expect(run).toHaveBeenCalledOnce();
    await show(node(), STOP);
    await press(stopKey);
    expect(review()).toBeNull();
    expect(document.querySelector('[data-testid="order-cancel-problem"]')?.textContent).toContain('so nothing was sent');
    expect(run).toHaveBeenCalledOnce();
  });
});

// Catches: a stop on the share STX taken off by somebody who read it as the coin STX; the orders room lists no markets, so it has to ask which names are shared (intafaced#16708).
it('the orders room asks for the listed markets, and keeps the code where a coin and a share read the same', async () => {
  const symbol = 'xyz:STX-PERP';
  tellListed(['STX-PERP', symbol].map((one) => ({ symbol: one, baseAsset: one.replace('-PERP', '') })));
  account.position = { ...LONG, symbol };
  await show(ROOMS[0]!.node(), { ...STOP, symbol });
  expect(account.asked).toContain('venue-markets');
  await press('Cancel');
  expect(review()?.textContent).toContain(`Review cancelling your stop loss on ${symbol}`);
});

// Catches: Cancel in the orders room that reaches the order below, because the one it was aimed at left the list while a finger lay on it.
it('the orders room keeps the place of an order that goes under a finger, and its Cancel sends nothing', async () => {
  const below: VenueOrder = { ...BUY, symbol: 'BTC-PERP', venueClientOrderId: '0x03' };
  await show(ROOMS[0]!.node(), BUY, below);
  const rows = () => [...document.querySelectorAll('[data-testid="venue-open-orders"] tbody tr')];
  const touch = (at: Element, type: string) =>
    act(async () => void at.dispatchEvent(new PointerEvent(type, { bubbles: true, detail: 1, pointerType: 'touch' })));
  await touch(rows()[0]!, 'pointerover');
  await show(ROOMS[0]!.node(), below);
  expect(rows().map((one) => [one.hasAttribute('data-gone'), one.getAttribute('data-client-order-id')])).toEqual([
    [true, null],
    [false, '0x03'],
  ]);
  const cancel = rows()[0]!.querySelector('button')!;
  await touch(cancel, 'pointerdown');
  await touch(cancel, 'click');
  expect(run).not.toHaveBeenCalled();
  expect(document.querySelector('[data-testid="list-press-refused"]')?.textContent).toBe(
    'This is no longer open, so this press did nothing.',
  );
});

// Catches: a waiting limit convert that can no longer be cancelled once its order is missing from the open orders read; no type links the two lists.
