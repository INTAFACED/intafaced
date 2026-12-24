// @vitest-environment happy-dom
import type { act as Act } from 'react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTIFY_ALERTS, NOTIFY_ANSWER_WAIT } from '@intafaced/contracts/notify-notify-procedures';
import { VENUE_ACTION_SETTLE } from '@intafaced/contracts/trade-venue-action-procedures';
import type { DeskAsk } from '../../../../shared/desk-ask';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import type { VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = '2026-12-24T00:00:00.000Z';
const OWNER = '0x1111111111111111111111111111111111111111';
const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
  closeSlippageBps: 50,
  cancelsPerAction: 20,
};
const SOL: VenueMarket = {
  symbol: 'SOL-PERP',
  kind: 'perpetual',
  baseAsset: 'SOL',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['cross', 'isolated'],
  maxLeverageBps: 100_000,
  tickSize: '0.01',
  lotSize: '0.01',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '58' },
  funding: { known: false },
  triggerSources: ['mark'],
};

let RESTING: VenueOrder;
let HELD: VenuePosition;
beforeAll(async () => {
  const recorded = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  RESTING = recorded.orders.find((order) => order.trigger?.role === 'stop_loss')!;
  HELD = recorded.positions[0]!;
});

type Side = 'long' | 'short';
interface Signed {
  readonly id: string | null;
  readonly takes: () => void;
  sent: boolean;
  withdrawn: boolean;
}

/** An exchange with our service before it. What was taken once under a key is never done twice, and any answer to a sending can get lost. */
function exchange(side: Side) {
  const closes = side === 'long' ? 'sell' : 'buy';
  const stop = (id: string, price: string): VenueOrder => ({
    ...RESTING,
    symbol: 'SOL-PERP',
    venueClientOrderId: id,
    side: closes,
    amount: '0.21',
    filled: '0',
    remaining: '0.21',
    status: 'open',
    reduceOnly: true,
    waitsForEntry: false,
    trigger: { ...RESTING.trigger!, price, source: 'mark', state: 'waiting', role: 'stop_loss' },
  });
  const old = side === 'long' ? '56.5' : '59.5';
  const to = side === 'long' ? '56.2' : '59.8';
  const book = { orders: [stop('0xold', old)] };
  const signed = new Map<string, Signed>();
  const keyOf = new Map([['0xold', 'key-old']]);
  /** What becomes of the next sendings, in turn. `answer`: it was taken and the answer is lost. `request`: it never got here. */
  const loses: ('answer' | 'request' | null)[] = [];
  const steps: string[] = [];
  const ok = <T,>(data: T) => ({ ok: true as const, data });
  const read = <T,>(value: T) => ok({ asOf: new Date().toISOString(), value });
  const prepared = (key: string, id: string | null, takes: () => void) => {
    const reused = signed.has(key);
    if (!reused) signed.set(key, { id, takes, sent: false, withdrawn: false });
    const one = signed.get(key)!;
    return {
      actionKey: key,
      reused,
      signed: one.sent,
      lastOutcome: one.sent ? { definite: true, accepted: true, venueRef: null, order: null, asOf: NOW } : null,
      prepared: {
        venueId: 'hyperliquid',
        digest: `0x${key}`,
        typedData: { domain: {}, types: { Order: [] }, primaryType: 'Order', message: {} },
        signer: { role: 'owner', address: OWNER },
        venueClientOrderId: id,
        nonce: 1,
        expiresAtMs: Date.now() + 2 * 24 * 60 * 60_000,
      },
    };
  };
  const places = (id: string, price: string) => () => {
    steps.push(`place ${price}`);
    book.orders = [...book.orders, stop(id, price)];
  };
  const cancels = (id: string) => () => {
    steps.push(`cancel ${book.orders.find((o) => o.venueClientOrderId === id)?.trigger?.price}`);
    book.orders = book.orders.filter((o) => o.venueClientOrderId !== id);
  };
  const idOf = (key: string) => [...keyOf].find(([, one]) => one === key)![0];
  const api = {
    markets: async () => read([SOL]),
    positions: async () =>
      read([
        {
          ...HELD,
          symbol: 'SOL-PERP',
          side,
          size: '0.21',
          entryPrice: side === 'long' ? '55' : '61',
          markPrice: '58',
          marginMode: 'cross',
          liquidationPrice: { known: true, value: side === 'long' ? '20' : '99' },
        },
      ]),
    openOrders: async () => read(book.orders),
    balances: async () => read([]),
    fills: async () => read([]),
    status: async () => ok(STATUS),
    orderByClientId: async (_owner: string, id: string) => read(book.orders.find((o) => o.venueClientOrderId === id) ?? null),
    protections: async () =>
      ok({
        protections: book.orders.map((o) => ({
          id: `prot-${o.venueClientOrderId}`,
          kind: 'stop_market',
          role: 'stop_loss',
          restsOn: 'venue',
          label: 'TEST',
          symbol: 'SOL-PERP',
          side: closes,
          quantity: o.remaining,
          triggerSource: 'mark',
          triggerPrice: o.trigger!.price,
          limitPrice: null,
          trailingDistance: null,
          currentTrigger: null,
          status: 'armed',
          failure: null,
          cancelReason: null,
          venueOrderId: null,
          venueClientOrderId: o.venueClientOrderId,
          parentClientOrderId: null,
          agentPermission: null,
          clientOrderId: `client-${o.venueClientOrderId}`,
          actionKey: keyOf.get(o.venueClientOrderId!) ?? null,
          placedAt: NOW,
        })),
      }),
    createProtection: async ({ clientOrderId, triggerPrice }: { clientOrderId: string; triggerPrice: string }) => {
      const id = `0x${clientOrderId}`;
      keyOf.set(id, `protection:${clientOrderId}`);
      return ok({ restsOn: 'venue', ...prepared(`protection:${clientOrderId}`, id, places(id, triggerPrice)) });
    },
    /** One stop on the exchange and one press here: the new one first, then the old one goes. */
    moveTrigger: async ({ venueClientOrderId, triggerPrice }: { venueClientOrderId: string; triggerPrice: string }) => {
      const key = `move:${venueClientOrderId}:${triggerPrice}`;
      const from = book.orders.find((o) => o.venueClientOrderId === venueClientOrderId);
      if (!from) return { ok: false, reason: 'refused', message: 'TEST gone', code: 'trade.trigger_not_resting' };
      const moved = {
        symbol: 'SOL-PERP',
        venueClientOrderId,
        role: 'stop_loss',
        from: from.trigger!.price,
        triggerPrice,
        price: triggerPrice,
      };
      if (signed.get(key)?.sent)
        return ok({ ...moved, ...prepared(`${key}:cancel`, null, cancels(venueClientOrderId)), does: 'cancel', next: 'done' });
      keyOf.set(`0x${key}`, key);
      return ok({ ...moved, ...prepared(key, `0x${key}`, places(`0x${key}`, triggerPrice)), does: 'place', next: 'call_again' });
    },
    breakeven: async ({ clientOrderId }: { clientOrderId: string }) => {
      const at = side === 'long' ? '55.1' : '60.9';
      const id = `0x${clientOrderId}`;
      const replaces = book.orders.flatMap((o) => (o.venueClientOrderId === id ? [] : [o.venueClientOrderId!]));
      const stands = book.orders.some((o) => o.venueClientOrderId === id);
      if (!stands) keyOf.set(id, `protection:${clientOrderId}`);
      const steps = stands
        ? replaces.map((one) => ({ does: 'cancel_stop', ...prepared(`${clientOrderId}:cancel:${one}`, null, cancels(one)) }))
        : [{ does: 'place_stop', ...prepared(`protection:${clientOrderId}`, id, places(id, at)) }];
      return ok({
        symbol: 'SOL-PERP',
        side: closes,
        quantity: '0.21',
        entryPrice: side === 'long' ? '55' : '61',
        openingFees: '0.01',
        closeFeeBps: '3',
        exactPrice: at,
        triggerPrice: at,
        steps,
        replaces,
        next: !stands && replaces.length > 0 ? 'call_again' : 'done',
      });
    },
    prepare: async ({ intent }: { intent: { kind: string; clientOrderKey: string } }) =>
      ok(prepared(`cancel:${intent.clientOrderKey}`, null, cancels(idOf(intent.clientOrderKey)))),
    submit: async (key: string) => {
      const loss = loses.shift() ?? null;
      const one = signed.get(key)!;
      if (loss !== 'request' && !one.withdrawn && !one.sent) {
        one.sent = true;
        one.takes();
      }
      if (loss) return { ok: false, reason: 'uncertain', message: 'TEST no answer' };
      const refusal = { venueId: 'hyperliquid', code: 'withdrawn', detail: 'TEST withdrawn' };
      return ok({ outcome: { definite: true, accepted: !one.withdrawn, refusal, order: null, asOf: NOW, venueRef: null } });
    },
  };
  return {
    api,
    loses,
    steps,
    old,
    to,
    prices: () => book.orders.map((o) => o.trigger!.price).sort(),
    order: () => book.orders[0]!,
    settle: (key: string) => {
      const one = signed.get(key);
      if (!one) return { ok: false, reason: 'refused', code: 'trade.venue_action_unknown', message: 'TEST' };
      if (!one.sent) one.withdrawn = true;
      return ok({ state: one.sent ? 'accepted' : 'never_sent', detail: null });
    },
  };
}

let act: typeof Act;
let root: Root | null = null;
let at: ReturnType<typeof exchange>;
const waits = { answer: null as string | null, by: null as string | null };
/** The page that is open. What an earlier one still waits for is never answered. */
let page = 0;

async function show(extra: 'chart' | 'edit' | null = null) {
  vi.resetModules();
  page += 1;
  const mine = page;
  const react = await import('react');
  act = react.act;
  const [dom, { ToastProvider }, { TestSessionProvider }, { TestVenueProvider }, { DeskAsks }, { TriggerEdit }, { useExitSend }] =
    await Promise.all([
      import('react-dom/client'),
      import('@intafaced/ui/lit'),
      import('../../../session'),
      import('../../venue/venue.testkit'),
      import('./DeskAsks'),
      import('../futures/TriggerEdit'),
      import('../futures/use-exit-send'),
      import('../futures/position-asked'),
    ]);
  const whileOpen = <T extends object>(from: T): T =>
    new Proxy(from, {
      get: (target, name) => {
        const does = Reflect.get(target, name) as (...args: unknown[]) => Promise<unknown>;
        if (typeof does !== 'function') return does;
        return async (...args: unknown[]) => {
          const gone = new Promise(() => {});
          if (mine !== page) return gone;
          const answer = await does(...args);
          return mine === page ? answer : gone;
        };
      },
    });
  const service = whileOpen({
    call: async (record: unknown, { answer, by, actionKey }: { answer: string; by: string; actionKey: string }) => {
      if (record === VENUE_ACTION_SETTLE) return at.settle(actionKey);
      if (record === NOTIFY_ALERTS)
        return { ok: true, data: { items: [{ id: 'w1', wait: { sentence: 'if sol is above 57, move my stop', ...waits } }] } };
      if (record !== NOTIFY_ANSWER_WAIT) return { ok: false, message: 'TEST' };
      if (answer === 'not_sent') Object.assign(waits, { answer: null, by: null });
      else Object.assign(waits, { answer, by });
      return { ok: true, data: { alert: { wait: { ...waits } } } };
    },
  });
  function Chart() {
    const { send, note, takeOldOff } = useExitSend(OWNER, at.api ? [at.order()] : null, () => undefined);
    const order = react.useRef(at.order()).current;
    const position = { ...HELD, symbol: 'SOL-PERP', side: 'short', size: '0.21', markPrice: '58' } as VenuePosition;
    return (
      <>
        <button data-testid="drag" onClick={() => void send({ kind: 'stop', to: at.to, size: '0.21', order, position } as never)} />
        <output data-testid="chart-note">{note?.text}</output>
        {note?.old ? <button data-testid="take-old-off" onClick={() => void takeOldOff(note.old!)} /> : null}
      </>
    );
  }
  const parts = { perps: [SOL], owner: OWNER, toTicketOn: () => () => true, status: STATUS, market: SOL } as never;
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  root = dom.createRoot(host);
  act(() =>
    root!.render(
      <TestVenueProvider owner={OWNER} api={whileOpen(at.api)} wallet={{ sign: async () => ({ status: 'signed', signature: '0xsig' }) }}>
        <TestSessionProvider value={{ api: service as never, userId: 'u1' }}>
          <ToastProvider closeLabel="Dismiss">
            <DeskAsks parts={parts} />
            {extra === 'chart' ? <Chart /> : null}
            {extra === 'edit' ? (
              <TriggerEdit order={at.order() as never} market={SOL} owner={OWNER} onDone={() => {}} onClose={() => {}} />
            ) : null}
          </ToastProvider>
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
  await pass(20);
}

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** The same, with everything on the page drawn as it goes, so that one timer can start the next. */
const live = async (ms: number) => {
  for (let left = ms; left > 0; left -= 500) await pass(Math.min(left, 500));
};
const text = () => document.body.textContent ?? '';
const named = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
async function press(name: string) {
  await pass(700);
  expect(named(name), `the key “${name}”`).toBeDefined();
  await act(async () => named(name)!.click());
  await pass(20);
}
async function ask(asked: DeskAsk) {
  const { askDesk } = await import('../../../../shared/desk-ask');
  await act(async () => void askDesk(asked));
  await act(async () => vi.dynamicImportSettled());
  await pass(20);
}
const moveStop = (side: Side): DeskAsk => ({ kind: 'stop', symbol: 'SOL-PERP', side, price: at.to });
const oldKey = () => named(`Take off the one at ${at.old}`);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW) });
  localStorage.clear();
  sessionStorage.clear();
  Object.assign(waits, { answer: null, by: null });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.useRealTimers();
});

const WAYS: [string, (side: Side) => DeskAsk][] = [
  ['typed', moveStop],
  ['that waited', (side) => ({ ...moveStop(side), wait: 'w1' })],
];
const SIDES: Side[] = ['long', 'short'];

describe('a moved stop whose answer gets lost', () => {
  // Catches: the old stop resting beside the new one because the answer to the new one, to the taking off, or to both got lost, while the
  // desk only says that the new one is armed or that the order went out.
  it.each(
    WAYS.flatMap(([way, asked]) =>
      SIDES.flatMap((side) =>
        (
          [
            ['the new one', ['answer']],
            ['the new one, which never got there', ['request']],
            ['the taking off', [null, 'answer']],
            ['the taking off, which never got there', [null, 'request']],
            ['both', ['answer', null, 'answer']],
          ] as const
        ).map(([lost, loses]) => [way, side, lost, asked, loses] as const),
      ),
    ),
  )('%s, %s, without an answer to %s: only the new one is left, and the desk says so', async (_way, side, _lost, asked, loses) => {
    at = exchange(side);
    await show();
    await ask(asked(side));
    at.loses.push(...loses);
    await press('Confirm move');
    await live(20_000);
    expect(at.prices()).toEqual([at.to]);
    expect(at.steps).toEqual([`place ${at.to}`, `cancel ${at.old}`]);
    expect(text()).toContain(`The venue holds your stop at ${at.to} for the whole position, and the one at ${at.old} is cancelled.`);
    expect(text()).not.toContain('Armed on the venue');
    await live(20_000);
    expect(text()).not.toContain('Both rest');
  });

  // Catches: no word of the second stop once asking again is over, or a press that isn't there or doesn't take the old one off.
  it.each(WAYS.flatMap(([way, asked]) => SIDES.map((side) => [way, side, asked] as const)))(
    '%s, %s, with no answer at all for a while: the desk says that both rest, and one press takes the old one off',
    async (_way, side, asked) => {
      at = exchange(side);
      await show();
      await ask(asked(side));
      at.loses.push('answer', 'answer', 'answer');
      await press('Confirm move');
      expect(text()).toContain('We are finding out.');
      expect(text()).not.toContain('Armed on the venue');
      await live(40_000);
      expect(at.prices()).toEqual([at.old, at.to].sort());
      expect(text()).toContain(`Both rest now: the new stop loss at ${at.to} and the old one at ${at.old}`);
      expect(text()).not.toContain('did go out');
      await press(`Take off the one at ${at.old}`);
      expect(at.prices()).toEqual([at.to]);
      expect(text()).toContain(`The venue holds your stop at ${at.to}`);
      await live(30_000);
      expect(oldKey()).toBeUndefined();
    },
  );

  // Catches: the press turned down as "already open in another tab", because the move that lost its answer had asked for the same signature.
  it.each(WAYS)('%s, with the taking off never getting there: one press takes the old one off', async (_way, asked) => {
    at = exchange('long');
    await show();
    await ask(asked('long'));
    at.loses.push(null, 'request', 'request', 'request');
    await press('Confirm move');
    await live(40_000);
    expect(at.prices()).toEqual([at.old, at.to].sort());
    expect(text()).toContain(`whether the old one at ${at.old} is gone. Both may rest until the old one is taken off.`);
    expect(text()).not.toContain('was not cancelled');
    await press(`Take off the one at ${at.old}`);
    expect(text()).not.toContain('another tab');
    expect(at.prices()).toEqual([at.to]);
    await live(30_000);
    expect(oldKey()).toBeUndefined();
  });

  // Catches: a page that is loaded again, and then knows nothing of the old stop that still has to go.
  it.each(
    WAYS.flatMap(([way, asked]) =>
      (
        [
          ['the new one', ['answer', 'answer', 'answer']],
          ['the taking off', [null, 'request', 'request', 'request']],
        ] as const
      ).map(([lost, loses]) => [way, lost, asked, loses] as const),
    ),
  )(
    '%s, loaded again while the answer to %s is missing: the desk says that both rest and offers the press',
    async (_way, _lost, asked, loses) => {
      at = exchange('short');
      await show();
      await ask(asked('short'));
      at.loses.push(...loses);
      await press('Confirm move');
      at.loses.length = 0;
      await show();
      expect(oldKey()).toBeUndefined();
      await live(30_000);
      expect(at.prices()).toEqual([at.old, at.to].sort());
      expect(text()).toContain(`Both rest now: the new stop loss at ${at.to} and the old one at ${at.old}`);
      await press(`Take off the one at ${at.old}`);
      expect(at.prices()).toEqual([at.to]);
      await live(30_000);
      expect(oldKey()).toBeUndefined();
      await show();
      await live(30_000);
      expect(text()).not.toContain('rest');
    },
  );

  // Catches: the next move, after a reload, that leaves the old one because an earlier try had asked for the same signature.
  it.each(WAYS)('%s once more after a reload: that move takes both earlier ones off', async (_way, asked) => {
    at = exchange('short');
    await show();
    await ask(asked('short'));
    at.loses.push(null, 'request', 'request', 'request');
    await press('Confirm move');
    at.loses.length = 0;
    await show();
    await ask({ ...asked('short'), price: '60.1' } as DeskAsk);
    await press('Confirm move');
    await live(30_000);
    expect(at.prices()).toEqual(['60.1']);
    expect(text()).not.toContain('another tab');
    expect(oldKey()).toBeUndefined();
  });

  // Catches: a new stop that never got to the exchange counted as moved after the page was loaded again, or nothing said of it.
  it('loaded again after a new one that never got there: the desk says that the old one still rests', async () => {
    at = exchange('short');
    await show();
    await ask(moveStop('short'));
    at.loses.push('request');
    await press('Confirm move');
    await show();
    await live(30_000);
    expect(at.prices()).toEqual([at.old]);
    expect(text()).toContain(`The new stop loss at ${at.to} never got to the venue. The one at ${at.old} still rests.`);
    expect(oldKey()).toBeUndefined();
  });

  // Catches: the same loss on the other ways to a moved stop: Edit in the list of orders, the Move key of the stop's form, "stop to entry".
  it.each<[string, () => Promise<void>]>([
    [
      'Edit in the list of orders',
      async () => {
        await show('edit');
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        const field = document.querySelector<HTMLInputElement>('input[aria-label="Trigger price"]')!;
        await act(async () => (set.call(field, at.to), void field.dispatchEvent(new Event('input', { bubbles: true }))));
        await press('Move trigger');
      },
    ],
    [
      'the Move key in the form of the stop',
      async () => {
        await show();
        await ask({ kind: 'stop', symbol: 'SOL-PERP', side: 'short' });
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        const field = document.querySelector<HTMLInputElement>('input[aria-label="New trigger price"]')!;
        await act(async () => (set.call(field, at.to), void field.dispatchEvent(new Event('input', { bubbles: true }))));
        await press('Move');
      },
    ],
  ])('%s asks again and finishes it, and after a longer loss the desk offers the press', async (_name, opens) => {
    for (const loses of [['answer'], ['answer', 'request', 'request']] as const) {
      at = exchange('short');
      localStorage.clear();
      await opens();
      at.loses.push(...loses);
      await press('Confirm move');
      await live(40_000);
      if (loses.length === 1) expect(at.prices()).toEqual([at.to]);
      else {
        expect(at.prices()).toEqual([at.old, at.to]);
        await press(`Take off the one at ${at.old}`);
        expect(at.prices()).toEqual([at.to]);
      }
      act(() => root?.unmount());
    }
  });

  it.each(SIDES)('“stop to entry”, %s: asked again, and never called done while the old one rests', async (side) => {
    for (const loses of [['answer'], [null, 'answer'], ['answer', 'request', 'request']] as const) {
      at = exchange(side);
      localStorage.clear();
      await show();
      await ask({ kind: 'breakeven', symbol: 'SOL-PERP', side });
      at.loses.push(...loses);
      await press('Confirm breakeven');
      if (loses.length < 3) {
        await live(20_000);
        expect(at.prices()).toHaveLength(1);
        expect(text()).toContain('Your stop rests at breakeven');
      } else {
        await live(40_000);
        expect(at.prices()).toHaveLength(2);
        expect(text()).not.toContain('Your stop rests at breakeven');
        expect(text()).toContain('Both rest now');
        await press(`Take off the one at ${at.old}`);
        expect(at.prices()).toHaveLength(1);
      }
      act(() => root?.unmount());
    }
  });

  // Catches: the chart forgetting a half-done move with the page.
  it('from the chart, loaded again while the answer to the new one is missing: the desk offers the press', async () => {
    at = exchange('short');
    await show('chart');
    at.loses.push('answer', 'answer', 'answer');
    await act(async () => document.querySelector<HTMLElement>('[data-testid="drag"]')!.click());
    await pass(100);
    expect(document.querySelector('[data-testid="chart-note"]')?.textContent).toContain('has not said whether your stop loss moved');
    await show();
    await live(30_000);
    await press(`Take off the one at ${at.old}`);
    expect(at.prices()).toEqual([at.to]);
  });
});
