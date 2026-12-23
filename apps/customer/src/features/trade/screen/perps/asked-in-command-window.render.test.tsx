// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { movedOn } from '../../../../shared/asked-now';
import { askDesk, type DeskAsk } from '../../../../shared/desk-ask';
import { ToastProvider } from '@intafaced/ui/lit';
import { forgetDeviceSessionKeys } from '../../../../shared/device-session-key';
import { savePreferences } from '../../../../shared/preferences';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { TestSessionProvider } from '../../../session';
import { NOTIFY_ALERTS, NOTIFY_ANSWER_WAIT } from '@intafaced/contracts/notify-notify-procedures';
import { VENUE_ACTION_SETTLE } from '@intafaced/contracts/trade-venue-action-procedures';
import type { DeskKeys as DeskKeyBindings } from '@intafaced/contracts/desk-settings-preferences';
import type { BreakevenAnswer, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import type { SharedRead } from '../../venue/shared-read';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { ticketField } from '../futures/ticket.test-util';
import { VenueFuturesDesk, type DeskParts } from '../futures/VenueFuturesDesk';
import { useAlertFormAsked, type AlertDialogState } from './alerts-open';
import { DeskAsks } from './DeskAsks';
import { useTradingKeys } from './trading-keys';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-22T00:00:00.000Z';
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
const BTC: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['cross', 'isolated'],
  maxLeverageBps: 100_000,
  tickSize: '1',
  lotSize: '0.001',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '60000' },
  funding: { known: false },
  triggerSources: ['mark'],
};
let LONG: VenuePosition;
let ORDERS: VenueOrder[];
beforeAll(async () => {
  const recorded = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  const long = recorded.positions.find((one) => one.side === 'long');
  const [resting] = recorded.orders;
  if (!long || !resting) throw new Error('the recording holds no long or no resting order after its fifth action');
  LONG = { ...long, symbol: 'BTC-PERP', size: '0.25', markPrice: '60000' };
  const buy = { ...resting, symbol: 'BTC-PERP', side: 'buy' as const, status: 'open' as const, remaining: '0.1', reduceOnly: false };
  ORDERS = ['58000', '57000'].map((price, at) => ({ ...buy, trigger: null, price, venueClientOrderId: `0x0${at + 1}` }));
  await Promise.all([import('../futures/position-asked'), import('../futures/typed-exits')]);
});

const venue = {
  market: BTC,
  others: [] as VenueMarket[],
  status: STATUS,
  positions: [] as VenuePosition[],
  orders: [] as VenueOrder[],
  busy: false,
  free: null as string | null,
  leverageBps: null as number | null,
  fees: true,
  ordersRead: true,
  /** The trading session's own door, for a venue whose orders it signs. */
  session: null as { rest: (path: string, schema: unknown, options?: { body?: unknown }) => Promise<unknown> } | null,
};
const OWN_FEES = { makerFeeBps: { known: true, value: '1' }, takerFeeBps: { known: true, value: '3' } };
const BUSY: SharedRead<unknown>['failure'] = {
  ok: false,
  reason: 'error' as const,
  status: 503,
  message: 'info clearinghouseState not sent',
  code: 'trade.venue.venue_down',
  retryAfterSeconds: 9,
};
const answered = vi.fn(async (..._call: unknown[]) => ({ ok: false, message: 'TEST' }));
const listed = <T,>(value: T) => ({ asOf: ASOF, value });
const preview = vi.fn();
const routePreview = vi.fn();
const createProtection = vi.fn();
const breakeven = vi.fn();
const submit = vi.fn();
const sign = vi.fn();
const run = vi.fn<RunAction>();
const alertForm = vi.fn<(state: AlertDialogState) => void>();
const quote = { symbol: 'BTC-PERP', bid: '59990', ask: '60000' };
const api = {
  preview,
  routePreview,
  createProtection,
  breakeven,
  submit,
  bestPrices: async () => ({
    ok: true,
    data: { asOf: ASOF, value: quote, slippageCapBps: { known: true, value: '50' } },
  }),
  markets: async () => ({ ok: true, data: listed([venue.market, ...venue.others]) }),
  positions: async () => ({ ok: true, data: listed(venue.positions) }),
  openOrders: async () => ({ ok: true, data: listed(venue.orders) }),
  orderByClientId: async () => ({ ok: true, data: listed(null) }),
  protections: async () => ({ ok: true, data: { protections: [] } }),
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(ASOF) });
  sessionStorage.clear();
  Object.assign(venue, {
    market: BTC,
    others: [],
    status: STATUS,
    positions: [LONG],
    orders: ORDERS,
    busy: false,
    free: null,
    leverageBps: null,
    fees: true,
    ordersRead: true,
    session: null,
  });
  answered.mockClear();
  for (const sent of [run, submit, createProtection, sign, alertForm, breakeven]) sent.mockReset();
  preview.mockReset().mockResolvedValue({
    ok: true,
    data: listed({
      symbol: 'BTC-PERP',
      kind: 'perpetual',
      lock: { asset: 'USDC', amount: '600' },
      role: 'taker',
      venueFee: { known: true, value: { asset: 'USDC', amount: '1.8' } },
      builderFee: { known: true, value: { asset: 'USDC', amount: '0' } },
      perpetual: {
        leverageBps: 100_000,
        marginMode: 'cross',
        initialMargin: { known: true, value: '600' },
        liquidationPrice: { known: false },
      },
    }),
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  desk();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const held = <T,>(value: T) => ({ data: value, failure: null, reload: () => undefined });
function AlertForm() {
  useAlertFormAsked(alertForm);
  return null;
}
const NO_ALERTS = held({ items: [] });
const plain = (code: string) => ({ code, shift: false, alt: false });
const BOUND: DeskKeyBindings = { bound: { closePosition: plain('KeyX'), cancelOrders: plain('KeyC') } };
function Keys({ parts, bound }: { parts: DeskParts; bound: DeskKeyBindings | undefined }) {
  useTradingKeys(parts.keys, bound);
  return null;
}
function desk(bound?: DeskKeyBindings, owner: string | null = OWNER) {
  act(() =>
    root.render(
      <TestVenueProvider
        owner={owner}
        wallet={{ sign }}
        risk
        resource
        api={api}
        actions={{ run, resend: vi.fn() }}
        account={{
          balances: held(listed(venue.free === null ? [] : [{ asset: 'USDC', total: venue.free, free: venue.free, locked: '0' }])),
          positions: venue.busy ? { data: null, failure: BUSY, reload: () => undefined } : held(listed(venue.positions)),
          openOrders: venue.ordersRead ? held(listed(venue.orders)) : held(null),
          fills: held(listed([])),
        }}
        read={(_load: unknown, key: string) => {
          if (key === 'venue-markets') return held(listed([venue.market, ...venue.others]));
          if (key === 'venue-gated-list')
            return held(listed([{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }]));
          if (key.startsWith('best:')) return held({ ...listed(quote), slippageCapBps: { known: true, value: '50' } });
          if (key.startsWith('lev:') && venue.leverageBps !== null)
            return held(listed({ symbol: 'BTC-PERP', leverageBps: venue.leverageBps, marginMode: 'isolated' }));
          if (key.startsWith('acct-tier:')) return held(venue.fees ? listed({ account: { perpetual: OWN_FEES } }) : null);
          if (key.startsWith('protection-agent:')) return held({ owner: OWNER, agentAddress: null, approved: true, validUntil: null });
          if (key.startsWith('protections:')) return held({ protections: [] });
          if (key.startsWith('desk-alerts:')) return NO_ALERTS;
          return held(null);
        }}
      >
        <TestSessionProvider value={{ api: { call: answered, ...venue.session }, userId: owner === null || venue.session ? 'u1' : null }}>
          <ToastProvider closeLabel="Dismiss">
            <AlertForm />
            <VenueFuturesDesk
              mode={{ mode: 'on', status: venue.status, reload: vi.fn() }}
              symbol="BTC-PERP"
              frame={(parts) => (
                <>
                  <output data-testid="market-here">{parts.market.symbol}</output>
                  <button data-testid="choose-eth" onClick={() => parts.choose('ETH-PERP')} />
                  <DeskAsks parts={parts} />
                  <Keys parts={parts} bound={bound} />
                  {parts.ticket}
                </>
              )}
            />
          </ToastProvider>
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
}

// Catches: a price or size typed after ⌘K filled the ticket put back to what was asked once the wallet connects, or its review opened twice.
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** The same, with everything on the page drawn as it goes, so that one timer can start the next. */
const live = async (ms: number) => {
  for (let left = ms; left > 0; left -= 250) await pass(Math.min(left, 250));
};
async function ask(asked: DeskAsk) {
  await act(async () => void askDesk(asked));
  await act(async () => vi.dynamicImportSettled());
  await pass(10);
}
const open = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const line = (testId: string, name: string) =>
  open(testId)?.querySelector<HTMLElement>(`[data-line="${name}"]`)?.getAttribute('data-value') ?? null;
const changed = () => open('send-review-changed') !== null;
const key = (testId: string, name: string) =>
  [...open(testId)!.closest('dialog')!.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
async function press(testId: string, name: string) {
  await pass(700);
  await act(async () => key(testId, name).click());
  await pass(10);
}
/** What a browser does with Enter: it presses the button that has the keyboard, unless something stopped the key. */
async function enter({ repeat = false } = {}) {
  await act(async () => {
    const at = document.activeElement as HTMLElement;
    const goesOn = at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', repeat, bubbles: true, cancelable: true }));
    if (goesOn && at instanceof HTMLButtonElement && !at.disabled) at.click();
  });
  await pass(10);
}
const sent = () => [run, submit, createProtection, sign].map((one) => one.mock.calls.length);
const NOTHING = [0, 0, 0, 0];

const CLOSE: DeskAsk = { kind: 'close', symbol: 'BTC-PERP', side: 'long', percent: 100 };
const HALF: DeskAsk = { ...CLOSE, percent: 50 };
const STOP: DeskAsk = { kind: 'stop', symbol: 'BTC-PERP', side: 'long', price: '55000' };
const CANCEL: DeskAsk = { kind: 'cancel', name: 'BTC', ids: ['0x01', '0x02'] };

describe('what ⌘K hands to the desk opens the desk’s own review, filled in', () => {
  // Catches: a sentence that reaches the venue, or signs anything, before the person confirms the review it opened.
  // Catches: the second Enter closing the review of an exit, or the key still held from the line confirming it unread.
  it.each<[string, DeskAsk, string, string]>([
    ['a close', CLOSE, 'venue-close-review', 'Confirm close'],
    ['a stop', STOP, 'protect-arm-review', 'Confirm exit order'],
    ['a cancel', CANCEL, 'venue-cancel-ask', 'Cancel 2 orders'],
  ])('Enter on %s, and Enter once more in its review, confirms it; a held one does nothing', async (_name, asked, review, confirm) => {
    run.mockResolvedValue({ kind: 'refused', code: 'venue.refused', message: 'TEST no' } as never);
    createProtection.mockResolvedValue({ ok: false, message: 'TEST no' });
    await ask({ ...asked, byKey: true });
    await enter();
    for (let held = 0; held < 30; held++) {
      await enter({ repeat: true });
      await pass(33);
    }
    expect(open(review)).not.toBeNull();
    expect(sent()).toEqual(NOTHING);
    expect(document.activeElement?.textContent).toBe(confirm);
    await enter();
    expect(sent().reduce((all, one) => all + one)).toBe(1);
    expect(open(review)?.textContent ?? '').not.toContain('Review changed');
  });

  // Catches: the refusal of a typed stop closed unread by one more Enter, because the keyboard went to the close button.
  it('a typed stop that is refused says so, and one more Enter leaves the answer there', async () => {
    createProtection.mockResolvedValue({ ok: false, message: 'TEST no' });
    await ask({ ...STOP, byKey: true });
    await pass(700);
    await enter();
    expect(createProtection).toHaveBeenCalledTimes(1);
    expect(open('protection-refusal')?.textContent).toContain('TEST no');
    expect(document.activeElement).toBe(open('protect-dialog'));
    await enter();
    expect(open('protection-refusal')?.textContent).toContain('TEST no');
    expect(createProtection).toHaveBeenCalledTimes(1);
  });

  // Catches: a field left from an earlier order, such as reduce-only or a stop, riding along with the one that was typed in ⌘K.
  it('fills the whole ticket from the sentence and keeps nothing typed before it', async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      set.call(ticketField('Stop loss (optional)'), '50000');
      ticketField('Stop loss (optional)').dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => open('venue-ticket')!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await ask({ kind: 'order', symbol: 'BTC-PERP', side: 'buy', size: '0.1', price: '58000' });
    expect(preview.mock.calls.at(-1)![1]).toMatchObject({ side: 'buy', type: 'limit', amount: '0.1', price: '58000', reduceOnly: false });
    expect(open('venue-review')!.querySelector('[data-line="stop_loss"]')).toBeNull();
    expect(ticketField('Stop loss (optional)').value).toBe('');
  });

  // Catches: a refusal that the same or a doubled Enter closes, or sends again, before anybody could read it.
  it.each<[string, DeskAsk]>([
    ['a close', CLOSE],
    ['a stop', STOP],
    ['a stop to the entry', { kind: 'breakeven', symbol: 'BTC-PERP', side: 'long' }],
    ['a cancel', CANCEL],
    ['closing all but one', { kind: 'close-many', legs: [{ symbol: 'BTC-PERP', side: 'long' }], keeps: 'ETH', spares: [] }],
  ])('what the venue refused of %s stays on the screen under a doubled Enter, and goes out once', async (_name, asked) => {
    const no = { ok: false, reason: 'error', message: 'TEST the venue said no', code: 'TEST' };
    run.mockResolvedValue({ kind: 'refused', code: 'TEST', message: 'TEST the venue said no' } as never);
    for (const door of [createProtection, breakeven]) door.mockResolvedValue(no);
    const gone = () => [run, createProtection, breakeven].reduce((all, one) => all + one.mock.calls.length, 0);
    await ask({ ...asked, byKey: true });
    await pass(700);
    await enter();
    expect(gone()).toBe(1);
    // On the words of the answer, and not on a button that closes them.
    expect(document.activeElement?.matches('dialog [data-autofocus]')).toBe(true);
    const said = () => document.querySelector('dialog')?.textContent ?? '';
    expect(said()).toContain('TEST the venue said no');
    for (const later of [30, 120, 700, 1_000]) {
      await enter({ repeat: true });
      await pass(later);
      await enter();
      expect([said().includes('TEST the venue said no'), gone()]).toEqual([true, 1]);
    }
  });

  // Catches: a close confirmed while its review renews its figures, which sends nothing and doesn't say so.
  it.each([29_500, 30_100, 30_600, 40_000])(
    'a close confirmed %i ms after its review opened goes out, or the review says that nothing was sent',
    async (after) => {
      run.mockResolvedValue({ kind: 'refused', code: 'TEST', message: 'TEST no' } as never);
      await ask({ ...CLOSE, byKey: true });
      await live(after);
      await enter();
      const words = open('venue-close-review')?.textContent ?? '';
      expect([run.mock.calls.length, /nothing was sent/i.test(words)]).toEqual(run.mock.calls.length ? [1, false] : [0, true]);
      // Whatever it said, the next Enter goes on: the figures are the same.
      await live(1_500);
      if (!run.mock.calls.length) await enter();
      expect(run).toHaveBeenCalledTimes(1);
    },
  );

  // Catches: a close whose fees could not be read any more, where Enter does nothing and says nothing.
  it('says that nothing was sent when there is something to read first', async () => {
    await ask({ ...CLOSE, byKey: true });
    preview.mockResolvedValue({ ok: false, reason: 'error', message: 'TEST busy', code: '', status: 503 });
    await live(31_500);
    expect(open('venue-close-last-figures')).not.toBeNull();
    await enter();
    expect(run).not.toHaveBeenCalled();
    expect(open('review-unsent')?.textContent).toBe(
      `Nothing was sent. Read what is written here first, then press “${key('venue-close-review', 'Confirm close').textContent}”.`,
    );
  });

  // Catches: an Enter that comes before a review may be confirmed and is dropped without a word, so that the person believes it was sent.
  it.each<[string, DeskAsk, string, string]>([
    ['a close', CLOSE, 'venue-close-review', 'Confirm close'],
    ['a stop', STOP, 'protect-arm-review', 'Confirm exit order'],
    ['a cancel', CANCEL, 'venue-cancel-ask', 'Cancel 2 orders'],
  ])(
    'an Enter that comes too early in the review of %s says that nothing was sent, and the next one goes',
    async (_name, asked, review, confirm) => {
      run.mockResolvedValue({ kind: 'refused', code: 'venue.refused', message: 'TEST no' } as never);
      createProtection.mockResolvedValue({ ok: false, message: 'TEST no' });
      await ask({ ...asked, byKey: true });
      expect(open(review)).not.toBeNull();
      await pass(300);
      await enter();
      expect(sent()).toEqual(NOTHING);
      expect(open('review-unsent')?.textContent).toBe(
        `Nothing was sent, because Enter came before this could be read. Check it, then press “${confirm}”.`,
      );
      await live(1_000);
      await enter();
      expect(sent().reduce((all, one) => all + one)).toBe(1);
    },
  );

  // Catches: Enter on a part the exchange would refuse for its size, which does nothing and doesn't say what is missing.
  it('Enter on a part under the smallest order says that nothing was sent, and what can be pressed instead', async () => {
    venue.market = { ...venue.market, minOrderNotional: '500' };
    venue.positions = [{ ...LONG, size: '0.01' }];
    desk();
    await ask({ ...HALF, byKey: true });
    await live(1_000);
    expect(open('venue-close-too-small')?.textContent).toContain('under this venue’s smallest order');
    await enter();
    expect(sent()).toEqual(NOTHING);
    expect(open('review-unsent')?.textContent).toBe('Nothing was sent. Read what is written here first, then press “Close all of it”.');
  });

  // Catches: an order asked for before the wallet connects that never opens its review, or opens it without the price typed since; the hand-over runs through three parts that each pass alone.
  it.each<[string, DeskAsk, object]>([
    ['coins', { kind: 'order', symbol: 'BTC-PERP', side: 'buy', size: '0.1', price: '58000' }, { amount: '0.1' }],
    ['dollars', { kind: 'order', symbol: 'BTC-PERP', side: 'buy', value: '5900', price: '58000' }, { amount: '0.1' }],
  ])('an order in %s asked for before the wallet connects opens one review, with the price typed since', async (_name, asked, size) => {
    desk(undefined, null);
    await ask(asked);
    expect(open('venue-review')).toBeNull();
    const price = document.querySelector<HTMLInputElement>('[data-testid="venue-ticket-preview"] input[aria-label="Price"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(price, '59000');
      price.dispatchEvent(new Event('input', { bubbles: true }));
    });
    desk();
    await pass(10);
    expect(open('venue-review')).not.toBeNull();
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'buy', type: 'limit', price: '59000', ...size });
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: half of a position worked out by the search box from an old reading instead of by the close review.
  it('closes the share asked for, and can only shrink the position', async () => {
    await ask(HALF);
    expect(line('venue-close-review', 'close-size')).toBe('0.125');
    expect(preview.mock.calls.at(-1)![1]).toMatchObject({ side: 'sell', amount: '0.125', reduceOnly: true });
  });

  // Catches: a close that waited closing its percent of a position that grew since, or all of it: more than was agreed when it was written.
  // Each of those is a valid reduce-only order with a figure of its own, so only the sum shows it.
  it.each<[string, number, string, string, string | null]>([
    ['60% of one that grew', 60, '0.15', '0.09', 'It closes 0.09 BTC: 60% of the 0.15 you held then.'],
    ['a part that is no whole step of the market', 33, '0.15', '0.049', 'It closes 0.049 BTC: 33% of the 0.15 you held then.'],
    ['all of one that grew', 100, '0.15', '0.15', 'It closes the 0.15 BTC you held then, and the rest stays open.'],
    ['60% of one that is the same', 60, '0.25', '0.15', null],
    ['60% of one that is smaller', 60, '0.4', '0.15', null],
    ['all of one that is smaller', 100, '0.4', '0.25', null],
  ])('a close that waited takes no more than was agreed: %s', async (_name, percent, held, closes, words) => {
    run.mockResolvedValue({ kind: 'refused', code: 'TEST', message: 'TEST no' } as never);
    await ask({ ...CLOSE, percent, held });
    expect(line('venue-close-review', 'close-size')).toBe(closes);
    expect(open('venue-close-grew')?.textContent ?? null).toEqual(words === null ? null : expect.stringContaining(words));
    // It grows once more while the review is open: the size stays, and what is said of the position doesn't.
    if (words !== null) {
      venue.positions = [{ ...LONG, size: '0.4' }];
      desk();
      await press('venue-close-review', 'Confirm close');
      expect(run).not.toHaveBeenCalled();
      expect(open('venue-close-grew')?.textContent).toContain(`grew from ${held} to 0.4 BTC`);
      expect(line('venue-close-review', 'close-size')).toBe(closes);
    }
    await press('venue-close-review', 'Confirm close');
    expect(run.mock.calls.map(([intent]) => intent)).toEqual([expect.objectContaining({ amount: closes, reduceOnly: true })]);
    const all = words === null && percent === 100;
    expect(run.mock.calls[0]![1]?.whole).toBe(all ? true : undefined);
  });

  // Catches: an amount in coins taken as all of the position, or as the percent it was when it was typed.
  it('closes an amount in coins, whatever the position does meanwhile, and no more than is held', async () => {
    run.mockResolvedValue({ kind: 'refused', code: 'TEST', message: 'TEST no' } as never);
    const COINS: DeskAsk = { kind: 'close', symbol: 'BTC-PERP', side: 'long', size: '0.1009' };
    await ask(COINS);
    expect(line('venue-close-review', 'close-size')).toBe('0.1');
    venue.positions = [{ ...LONG, size: '0.4' }];
    desk();
    await press('venue-close-review', 'Confirm close');
    expect(run).not.toHaveBeenCalled();
    expect(line('venue-close-review', 'close-size')).toBe('0.1');
    await press('venue-close-review', 'Confirm close');
    expect(run.mock.calls.map(([intent]) => intent)).toEqual([expect.objectContaining({ side: 'sell', amount: '0.1', reduceOnly: true })]);
    venue.positions = [{ ...LONG, size: '0.04' }];
    desk();
    await ask({ ...COINS });
    expect(line('venue-close-review', 'close-size')).toBe('0.04');
  });

  // Catches: an earlier close without an answer sent again for an amount that is smaller than it was.
  it('never repeats a larger close for a smaller amount in coins', async () => {
    run.mockResolvedValue({ kind: 'unknown', clientOrderId: '0xlost', nonce: '1' } as never);
    await ask(HALF);
    await press('venue-close-review', 'Confirm close');
    await ask({ kind: 'close', symbol: 'BTC-PERP', side: 'long', size: '0.1' });
    expect(open('venue-close-asked')?.textContent).toContain('has not answered an earlier close of this position, so nothing was sent');
    expect(run).toHaveBeenCalledTimes(1);
    venue.positions = [];
    desk();
    await ask(HALF);
  });

  // Catches: “close all of it” offered for a close that was agreed for less, and an earlier close sent again in its place, which was larger.
  it('one that waited offers nothing larger, and never repeats a larger close in its place', async () => {
    venue.market = { ...BTC, lotSize: '0.00001', minOrderNotional: '10' };
    desk();
    await ask({ ...CLOSE, percent: 50, held: '0.0003' });
    expect(open('venue-close-too-small')?.textContent).toContain('0.00015 BTC is worth about');
    expect([...open('venue-close-review')!.querySelectorAll('button')].map((one) => one.textContent)).toEqual(['Cancel']);
    await act(async () => key('venue-close-review', 'Cancel').click());
    run.mockResolvedValue({ kind: 'unknown', clientOrderId: '0xlost', nonce: '1' } as never);
    await ask({ ...CLOSE });
    await press('venue-close-review', 'Confirm close');
    expect(run).toHaveBeenCalledTimes(1);
    await ask({ ...CLOSE, percent: 50, held: '0.1' });
    expect(open('venue-close-asked')?.textContent).toContain('has not answered an earlier close of this position, so nothing was sent');
    expect(run).toHaveBeenCalledTimes(1);
    venue.positions = [];
    desk();
    await ask(HALF);
  });

  // Catches: a stop from ⌘K ending in “not offered here” on a venue that holds no stops itself, though our engine can keep it.
  it.each<[string, 'venue' | 'engine', ('mark' | 'last')[]]>([
    ['the venue', 'venue', ['mark']],
    ['our engine', 'engine', []],
  ])('a stop that %s keeps opens its review for the whole position', async (_name, rests, triggerSources) => {
    venue.market = { ...BTC, triggerSources };
    desk();
    await ask(STOP);
    expect(line('protect-arm-review', 'trigger')).toBe('55000');
    expect(line('protect-arm-review', 'order')).toBe('0.25');
    expect(line('protect-arm-review', 'rests')).toBe(rests);
    expect(sent()).toEqual(NOTHING);
  });
});

describe('a whole trade typed in ⌘K reaches the review whole (#16794)', () => {
  const LONG_TRADE: DeskAsk = {
    kind: 'order',
    symbol: 'BTC-PERP',
    side: 'buy',
    risk: '200',
    stop: { unit: 'price', text: '59000' },
    target: { unit: 'r', text: '2' },
  };
  const shown = (name: string, data: string) => open('venue-review')?.querySelector(`[data-line="${name}"]`)?.getAttribute(data) ?? null;
  beforeEach(() => {
    venue.status = { ...STATUS, builder: { address: '0x7e57000000000000000000000000000000000b1d', feeBps: '0.5' } };
    venue.positions = [];
    venue.orders = [];
    desk();
  });

  // Catches: a sentence that fills the size but drops the stop or the target between the search box and the review.
  it('shows the size, the stop, the target and the most it loses, and sends nothing', async () => {
    await ask(LONG_TRADE);
    // At worst it fills at 60,300: 200 / (1,300 to the stop + 3.5 bps of 60,300 and of 59,000) is 0.149 at a step of 0.001.
    expect(shown('order-size', 'data-size')).toBe('0.149');
    expect(shown('stop_loss', 'data-price')).toBe('59000');
    expect(shown('stop_loss', 'data-sent')).toBe('yes');
    // From the 60,000 it fills near, the stop loses 1,041.65 a coin with its fees. Twice that, after the fees both ways, is 62,126.04, and the next step up.
    expect(shown('take_profit', 'data-price')).toBe('62127');
    expect(shown('take_profit', 'data-sent')).toBe('yes');
    expect(Number(shown('risk-loss', 'data-loss'))).toBeGreaterThan(199);
    expect(Number(shown('risk-loss', 'data-loss'))).toBeLessThanOrEqual(200);
    expect([shown('stop-loses', 'data-value'), Number(shown('target-makes', 'data-value')) > 300]).toEqual([null, true]);
    expect(preview.mock.calls.at(-1)![1]).toMatchObject({ side: 'buy', type: 'market', amount: '0.149', reduceOnly: false });
    await pass(5_000);
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: a size typed in coins or dollars whose review leaves out what the stop costs and the target brings, although ⌘K says it.
  it.each([
    ['the desk’s own review', false, 'venue-review'],
    ['the review with the exchange that was chosen', true, 'venue-route-review'],
  ])('a size of its own: %s says the loss at the stop and the gain at the target', async (_name, routes, review) => {
    const { data } = await preview();
    const cost = { venueId: 'hyperliquid', fillsNow: '0.1', averagePrice: '60000', fillsWhole: true, notional: '6000' };
    const chosen = {
      venueId: 'hyperliquid',
      displayName: 'TEST Venue',
      test: true,
      shownBest: null,
      preview: { venueId: 'hyperliquid', ...data },
      cost: { ...cost, knownFees: '1.8', total: '6001.8', unknownFees: [] },
    };
    const route = { symbol: 'BTC-PERP', side: 'buy', amount: '0.1', quoteAsset: 'USDC', chosen, others: [], excluded: [] };
    routePreview.mockResolvedValue({ ok: true, data: { ...route, reason: 'only_venue', at: ASOF } });
    venue.status = { ...venue.status, routes };
    desk();
    const row = (name: string) => open(review)?.querySelector(`[data-line="${name}"]`)?.textContent ?? null;
    const typed = { ...LONG_TRADE, risk: undefined, size: '0.1', target: { unit: 'price', text: '62000' } } as DeskAsk;
    await ask(typed);
    // At worst it fills at 60,300: 0.1 × (1,300 to the stop + 3.5 bps of 60,300 and of 59,000) = 134.1755, rounded up.
    expect(row('stop-loses')).toBe('134.18 USDC at 59,000 USDC');
    // From the 60,000 it fills near: 0.1 × (2,000 to the target − 3.5 bps of 60,000 and of 62,000) = 195.73.
    expect(row('target-makes')).toBe('195.73 USDC at 62,000 USDC');
    act(() => root.unmount());
    root = createRoot(host);
    const perpetual = { ...data.value.perpetual, liquidationPrice: { known: true, value: '59500' } };
    const late = { ...data, value: { ...data.value, perpetual } };
    preview.mockResolvedValue({ ok: true, data: late });
    const lateChosen = { ...chosen, preview: { venueId: 'hyperliquid', ...late } };
    routePreview.mockResolvedValue({ ok: true, data: { ...route, chosen: lateChosen, reason: 'only_venue', at: ASOF } });
    desk();
    await ask(typed);
    expect([row('stop-loses'), row('target-makes')]).toEqual([null, '195.73 USDC at 62,000 USDC']);
  });

  // Catches: a trade asked for with no wallet that fills the size at once and forgets its stop when the wallet connects.
  it('asked for before the wallet connects, fills nothing until then and opens the same review after', async () => {
    desk(undefined, null);
    await ask(LONG_TRADE);
    expect(open('venue-review')).toBeNull();
    desk();
    await pass(10);
    expect(shown('order-size', 'data-size')).toBe('0.149');
    expect(shown('stop_loss', 'data-price')).toBe('59000');
    expect(shown('take_profit', 'data-price')).toBe('62127');
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: a stop that the price passed, or came within reach of its fees, between the typed line and the review.
  it.each([
    ['too close', '60290'],
    ['past the price', '60400'],
  ])('a stop that is %s by then opens no review', async (_name, text) => {
    await ask({ ...LONG_TRADE, stop: { unit: 'price', text } } as DeskAsk);
    expect(open('venue-review')).toBeNull();
    expect(open('venue-ticket')!.textContent).toMatch(/stop/i);
    expect(ticketField('Stop loss (optional)').value).toBe(text);
    expect(sent()).toEqual(NOTHING);
  });
});

describe('Enter on a typed trade, and Enter once more in its review', () => {
  const TYPED: DeskAsk = {
    kind: 'order',
    symbol: 'BTC-PERP',
    side: 'buy',
    risk: '200',
    stop: { unit: 'price', text: '59000' },
    target: { unit: 'r', text: '2' },
    byKey: true,
  };
  const sheet = () => open('venue-review');
  const said = (testId: string) => sheet()?.querySelector(`[data-testid="${testId}"]`) ?? null;
  const sends = () => key('venue-review', 'Open long');
  beforeEach(() => {
    venue.status = { ...STATUS, builder: { address: '0x7e57000000000000000000000000000000000b1d', feeBps: '0' } };
    venue.market = { ...BTC, marginBalance: 'USDC', maintenanceMarginRate: { known: true, value: '0.005' } };
    Object.assign(venue, { positions: [], orders: [], free: '5000', leverageBps: 100_000 });
    run.mockResolvedValue({
      kind: 'outcome',
      outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: ASOF },
    } as never);
    createProtection.mockResolvedValue({ ok: false, message: 'TEST the stop has no answer here' });
    desk();
  });

  // Catches: the second Enter closing the review, so an order believed to be sent isn't there.
  it('sends the order once, and a third Enter does nothing more', async () => {
    await ask(TYPED);
    await pass(700);
    expect(document.activeElement?.textContent).toBe('Open long');
    await enter();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ kind: 'place_order', side: 'buy', amount: '0.149' });
    await enter();
    await pass(1_000);
    await enter();
    expect(run).toHaveBeenCalledTimes(1);
    expect(sheet()).not.toBeNull();
  });

  // Catches: a wallet’s no or a refusal that the same or a doubled Enter sends again or closes, before anybody could read it.
  it.each<[string, object, string]>([
    ['declined in the wallet', { kind: 'rejected' }, 'You cancelled in your wallet'],
    ['refused by the venue', { kind: 'refused', code: 'TEST', message: 'TEST the venue said no' }, 'TEST the venue said no'],
  ])('an order %s stays in its review under a doubled Enter, and goes out once', async (_name, answer, words) => {
    run.mockResolvedValue(answer as never);
    await ask(TYPED);
    await pass(700);
    await enter();
    for (const later of [30, 120, 700, 1_000]) {
      expect(sheet()?.textContent).toContain(words);
      await enter({ repeat: true });
      await pass(later);
      await enter();
      expect(run).toHaveBeenCalledTimes(1);
    }
    expect(sheet()?.textContent).toContain(words);
  });

  // Catches: an order nobody read, sent by the key still held from the line, or by a second press before the review was there.
  it('sends nothing while Enter is held, or pressed before the review has stood for a moment', async () => {
    await ask(TYPED);
    await enter();
    for (let held = 0; held < 60; held++) {
      await enter({ repeat: true });
      await pass(33);
    }
    expect(sheet()).not.toBeNull();
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: an order that the account can't pay for, sent past the ticket's own warning.
  it.each([
    ['sent on with Enter', true],
    ['chosen with the mouse', false],
  ])('an order the account can’t pay for, %s, says so in its review and can’t be sent', async (_name, byKey) => {
    venue.free = '18.33';
    desk();
    await ask({ ...TYPED, byKey: byKey || undefined } as DeskAsk);
    expect(said('venue-margin-short')?.textContent).toContain('Not enough margin');
    expect(sends().disabled).toBe(true);
    await pass(1_000);
    expect(document.activeElement?.textContent).not.toBe('Open long');
    if (byKey) await enter();
    expect(sheet()).not.toBeNull();
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: a stop that never fires shown as the most the trade loses, or sent by the second Enter before that was read.
  it.each([
    ['the exchange', { known: true, value: '54000' }],
    ['only the ticket', { known: false }],
  ])(
    'a stop behind the liquidation that %s names is said, promises no loss, and Enter doesn’t send it',
    async (_name, liquidationPrice) => {
      const said_ = await preview();
      const value = { ...said_.data.value, perpetual: { ...said_.data.value.perpetual, liquidationPrice } };
      preview.mockResolvedValue({ ok: true, data: { ...said_.data, value } });
      await ask({ ...TYPED, stop: { unit: 'price', text: '50000' } } as DeskAsk);
      expect(said('late-stop')?.textContent).toContain('50,000 is at or below the estimated liquidation');
      for (const line of ['risk-loss', 'risk-loss-now']) expect(sheet()!.querySelector(`[data-line="${line}"]`)).toBeNull();
      await pass(1_000);
      await enter();
      expect(sheet()).not.toBeNull();
      expect(sent()).toEqual(NOTHING);
    },
  );

  // Catches: an order that adds to a position past what its stop covers, sent by the second Enter before that was read.
  it.each([
    ['only what was held', '0.25', 'The stops cover 0.25 of 0.35. The rest has no stop.', 0],
    ['all of it', '0.35', null, 1],
  ])('an order that adds while the stop covers %s', async (_name, remaining, says, times) => {
    const trigger = { role: 'stop_loss', price: '54000', source: 'mark', state: 'waiting', triggeredAt: null, failure: null };
    const stop = {
      symbol: 'BTC-PERP',
      side: 'sell',
      type: 'market',
      status: 'open',
      reduceOnly: true,
      amount: remaining,
      remaining,
      trigger,
    };
    Object.assign(venue, { positions: [LONG], orders: [{ ...stop, venueClientOrderId: '0xstop', price: null }] });
    desk();
    await ask({ kind: 'order', symbol: 'BTC-PERP', side: 'buy', size: '0.1', byKey: true } as DeskAsk);
    expect(said('stops-cover-after')?.textContent ?? null).toBe(says);
    await pass(1_000);
    await enter();
    expect(run).toHaveBeenCalledTimes(times);
  });

  // Catches: “long btc entry 60300” meant as an order that waits, that buys at the market with one Enter and no word about it.
  it.each<[string, Partial<DeskAsk>, string, string]>([
    ['a long above it', { price: '60300' }, 'below 60,300 USDC. This buys now, at about 60,000', 'Open long'],
    [
      'a short below it',
      { side: 'sell', price: '59500', stop: { unit: 'price', text: '61000' } },
      'above 59,500 USDC. This sells now, at about 59,990',
      'Open short',
    ],
  ])(
    'an entry the price has passed, %s, says that it goes through now, and Enter doesn’t send it unread',
    async (_name, over, says, button) => {
      await ask({ ...TYPED, ...over } as DeskAsk);
      expect(said('entry-passed')?.textContent).toContain(`The price is already ${says}, and doesn’t wait`);
      await pass(1_000);
      await enter();
      expect(run).not.toHaveBeenCalled();
      expect(said('review-unsent')?.textContent).toContain(`Nothing was sent. Read what is written here first, then press “${button}”.`);
      await press('venue-review', button);
      expect(run).toHaveBeenCalledTimes(1);
    },
  );

  it('an order that may only wait says that the venue will turn it down there', async () => {
    venue.market = { ...venue.market, timeInForce: ['ALO'] };
    desk();
    await ask({ ...TYPED, price: '60300' } as DeskAsk);
    expect(said('entry-passed')?.textContent).toContain('below 60,300 USDC, at 60,000. This order may only wait');
  });

  it.each(['60000', '59900'])('an entry at %s, which the price has not passed, goes with the next Enter', async (price) => {
    await ask({ ...TYPED, price } as DeskAsk);
    expect(said('entry-passed')).toBeNull();
    await pass(700);
    await enter();
    expect(run).toHaveBeenCalledTimes(1);
  });

  // Catches: Enter sending at a price that ran out, or at the one that took its place before it could be read.
});

describe('a typed line that needs a trading session first, as after a reload', () => {
  const TYPED: DeskAsk = { kind: 'order', symbol: 'BTC-PERP', side: 'buy', size: '0.1', byKey: true };
  const EVEN: DeskAsk = { kind: 'breakeven', symbol: 'BTC-PERP', side: 'long', byKey: true };
  const started = vi.fn();
  const box = () => open('venue-session-start')?.closest('dialog') ?? null;
  beforeEach(() => {
    forgetDeviceSessionKeys();
    started.mockReset();
    let current: unknown = null;
    let asked = '';
    const prepared = {
      venueId: 'hyperliquid',
      signer: { role: 'owner', address: OWNER },
      nonce: '1',
      venueClientOrderId: null,
      typedData: { domain: {}, types: {}, primaryType: 'Approve', message: {} },
      digest: `0x${'cd'.repeat(32)}`,
    };
    const signed = { reused: false, signed: false, lastOutcome: null };
    venue.session = {
      rest: async (path, _schema, options) => {
        if (path === '/venue/session') return { ok: true, data: { venueId: 'hyperliquid', owner: OWNER, current, asOf: ASOF } };
        if (path !== '/venue/session/start') return { ok: false, reason: 'error', message: 'TEST not answered here' };
        started(options?.body);
        asked = String(Object(options?.body).agentAddress);
        return { ok: true, data: { actionKey: 'session-key:1', sessionId: 's.1', prepared, ...signed } };
      },
    };
    sign.mockResolvedValue({ status: 'signed', signature: '0xTEST' });
    submit.mockImplementation(async () => {
      current = { state: 'live', agentAddress: asked, actionKey: 'session-key:1', expiresAt: '2099-01-01T00:00:00.000Z' };
      return { ok: true, data: { outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: ASOF } } };
    });
    venue.status = {
      ...STATUS,
      tradesSignedBy: 'session_key',
      builder: { address: '0x7e57000000000000000000000000000000000b1d', feeBps: '0' },
    };
    Object.assign(venue, { positions: [], orders: [], free: '5000', leverageBps: 100_000 });
    desk();
  });
  const starts = async () => {
    await pass(700);
    expect(document.activeElement?.textContent).toBe('Start trading session');
    await enter();
    await act(async () => vi.dynamicImportSettled());
    await pass(50);
  };

  // Catches: the second Enter closing the box that asks for the session, so that the line has to be typed again.
  it('Enter in its box starts the session, and the order goes on to its review once', async () => {
    await ask(TYPED);
    for (let held = 0; held < 30; held++) {
      await enter({ repeat: true });
      await pass(33);
    }
    expect(started).not.toHaveBeenCalled();
    await starts();
    expect(started).toHaveBeenCalledTimes(1);
    expect(box()).toBeNull();
    expect(open('venue-review')).not.toBeNull();
    await enter();
    expect(run).not.toHaveBeenCalled();
    await pass(700);
    expect(document.activeElement?.textContent).toBe('Open long');
    await act(async () => key('venue-review', 'Back').click());
    await pass(90_000);
    expect(open('venue-review')).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: the Enter of somebody who is quick, lost without a word because the box had not stood for its 0.7 seconds yet.
  it.each([0, 200, 500])('an Enter that comes %i ms after the box starts the session once it has stood, once', async (after) => {
    await ask(TYPED);
    await pass(after);
    await enter();
    expect(started).not.toHaveBeenCalled();
    await enter({ repeat: true });
    await pass(700);
    await act(async () => vi.dynamicImportSettled());
    await pass(50);
    expect(started).toHaveBeenCalledTimes(1);
    expect(box()).toBeNull();
    expect(open('venue-review')).not.toBeNull();
  });

  it('typing after that Enter takes it back', async () => {
    await ask(TYPED);
    await enter();
    await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true })));
    await pass(2_000);
    expect(started).not.toHaveBeenCalled();
    expect(box()).not.toBeNull();
  });

  it('“stop to entry” goes on in the same way', async () => {
    venue.positions = [{ ...LONG, entryPrice: '55000' }];
    breakeven.mockResolvedValue({ ok: false, message: 'TEST the desk asked for it' });
    desk();
    await ask(EVEN);
    await starts();
    expect(started).toHaveBeenCalledTimes(1);
    expect(breakeven).toHaveBeenCalledTimes(1);
    expect(open('breakeven-typed')?.textContent).toContain('TEST the desk asked for it');
  });

  // Catches: a typed close whose review waits for a session, where every Enter does nothing and says nothing.
  it('a close starts its session with Enter, and goes on to its confirm', async () => {
    run.mockResolvedValue({ kind: 'refused', code: 'TEST', message: 'TEST no' } as never);
    venue.positions = [LONG];
    desk();
    await ask({ ...CLOSE, byKey: true });
    await enter();
    expect(open('review-unsent')).not.toBeNull();
    await starts();
    expect(started).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    await live(1_000);
    expect(open('review-unsent')).toBeNull();
    expect(document.activeElement?.textContent).toBe('Confirm close');
    await enter();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('chosen with the mouse, the keyboard isn’t on the start of a session', async () => {
    await ask({ ...TYPED, byKey: undefined } as DeskAsk);
    expect(box()).not.toBeNull();
    await pass(2_000);
    expect(document.activeElement?.textContent).not.toBe('Start trading session');
  });
});

describe('an exit typed in ⌘K opens the desk’s own review of it', () => {
  const ANSWER: BreakevenAnswer = {
    symbol: 'BTC-PERP',
    steps: [
      {
        does: 'place_stop',
        actionKey: 'be:place',
        prepared: {
          venueId: 'hyperliquid',
          digest: '0xTEST',
          nonce: '1',
          venueClientOrderId: '0xbe',
          signer: { role: 'owner', address: OWNER },
          typedData: { domain: {}, types: {}, primaryType: 'Order', message: {} },
        },
        reused: false,
      },
    ],
    next: 'done',
    side: 'sell',
    quantity: '0.25',
    openingFees: '1',
    closeFeeBps: '3',
    entryPrice: '55000',
    exactPrice: '55039.5',
    triggerPrice: '55040',
    replaces: [],
  };
  const order: string[] = [];
  const HALF_OFF: DeskAsk = { kind: 'breakeven', symbol: 'BTC-PERP', side: 'long', closes: 50 };
  const exchangeSaid = (accepted: boolean) => ({
    ok: true,
    data: {
      outcome: accepted
        ? { definite: true, accepted: true, venueRef: null, order: null, asOf: ASOF }
        : {
            definite: true,
            accepted: false,
            refusal: { venueId: 'hyperliquid', code: 'venue_rejected', detail: 'TEST the exchange said no' },
            asOf: ASOF,
          },
    },
  });
  beforeEach(() => {
    order.length = 0;
    venue.positions = [{ ...LONG, entryPrice: '55000' }];
    breakeven.mockResolvedValue({ ok: true, data: ANSWER });
    sign.mockResolvedValue({ status: 'signed', signature: '0xTEST' });
    submit.mockImplementation(async () => (order.push('stop'), exchangeSaid(true)));
    run.mockImplementation(async () => {
      order.push('close');
      return {
        kind: 'outcome',
        outcome: { definite: true, accepted: true, venueRef: null, order: { filled: '0.125' }, asOf: ASOF },
      } as never;
    });
    desk();
  });

  // Catches: a part closed before the stop on the rest stands, or a review that names only one of the two.
  it('half off and stop to entry: one review shows both, and the close goes only after the new stop', async () => {
    await ask(HALF_OFF);
    expect(line('breakeven-review', 'to')).toBe('55040');
    expect(line('breakeven-review', 'closes')).toBe('0.125');
    expect(line('breakeven-review', 'left')).toBe('0.125');
    await pass(5_000);
    expect(sent()).toEqual(NOTHING);
    await press('breakeven-review', 'Confirm both');
    expect(order).toEqual(['stop', 'close']);
    expect(run.mock.calls[0]![0]).toMatchObject({ symbol: 'BTC-PERP', side: 'sell', amount: '0.125', reduceOnly: true });
  });

  // Catches: half of a position closed, or a word that all is well, although the exchange refused the new stop.
  it('a refused stop closes nothing, and the desk says what is protected', async () => {
    submit.mockImplementation(async () => (order.push('stop'), exchangeSaid(false)));
    venue.orders = [
      {
        ...ORDERS[0]!,
        side: 'sell',
        reduceOnly: true,
        remaining: '0.1',
        trigger: { role: 'stop_loss', price: '50000', source: 'mark', state: 'waiting' },
      } as VenueOrder,
    ];
    await ask(HALF_OFF);
    await press('breakeven-review', 'Confirm both');
    expect(run).not.toHaveBeenCalled();
    const said = open('breakeven-typed')?.textContent;
    expect(said).toContain('Nothing was closed, because the new stop has to stand first.');
    expect(said).toContain('Right now a stop at 50,000 covers 0.1 of your 0.25 BTC. The rest has no stop.');
  });

  // Catches: a close that the exchange refused after the stop moved, shown as if both had happened.
  it('a refused close after the new stop says so, and that the stop covers the whole position', async () => {
    run.mockImplementation(async () => {
      order.push('close');
      venue.orders = [
        {
          ...ORDERS[0]!,
          side: 'sell',
          reduceOnly: true,
          remaining: '0.25',
          trigger: { role: 'stop_loss', price: '55040', source: 'mark', state: 'waiting' },
        } as VenueOrder,
      ];
      return { kind: 'refused', code: 'venue.refused', message: 'TEST the exchange said no' } as never;
    });
    await ask(HALF_OFF);
    await press('breakeven-review', 'Confirm both');
    expect(order).toEqual(['stop', 'close']);
    const said = open('breakeven-typed')?.textContent;
    expect(said).toContain('TEST the exchange said no');
    expect(said).toContain('Right now a stop at 55,040 covers your whole 0.25 BTC.');
  });

  // Catches: “everything except btc” closing btc, or a position opened after the line was typed.
  it('close everything except one names exactly the others, and sends nothing before the confirm', async () => {
    const other = (symbol: string): VenueMarket => ({ ...BTC, symbol, baseAsset: symbol.replace('-PERP', '') });
    venue.others = [other('ETH-PERP'), other('SOL-PERP')];
    venue.positions = [LONG, { ...LONG, symbol: 'ETH-PERP', size: '2' }, { ...LONG, symbol: 'SOL-PERP', size: '3' }];
    desk();
    await ask({ kind: 'close-many', legs: [{ symbol: 'ETH-PERP', side: 'long' }], keeps: 'BTC', spares: ['BTC-PERP'] });
    const sizes = [...document.querySelectorAll('[data-line="close-size"]')].map((one) => one.getAttribute('data-value'));
    expect(sizes).toEqual(['2']);
    await pass(5_000);
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: a position closed that an order still waiting opens again, without a word; or an order of the coin that had to stay cancelled along.
  it('closing them says which waiting orders stay and can open one again, and cancels only those once confirmed', async () => {
    const other = (symbol: string): VenueMarket => ({ ...BTC, symbol, baseAsset: symbol.replace('-PERP', '') });
    const [wait] = ORDERS;
    venue.others = [other('ETH-PERP'), other('SOL-PERP')];
    venue.positions = [LONG, { ...LONG, symbol: 'ETH-PERP', size: '2' }];
    venue.orders = [
      ...ORDERS,
      { ...wait!, symbol: 'ETH-PERP', price: '1500', venueClientOrderId: '0x0e' },
      { ...wait!, symbol: 'SOL-PERP', price: '85', venueClientOrderId: '0x0f' },
      { ...wait!, symbol: 'ETH-PERP', side: 'sell', reduceOnly: true, venueClientOrderId: '0x10' },
    ];
    desk();
    await ask({ kind: 'close-many', legs: [{ symbol: 'ETH-PERP', side: 'long' }], keeps: 'BTC', spares: ['BTC-PERP'] });
    const row = () => document.querySelector<HTMLElement>('[data-line="waiting-orders"]');
    expect(row()?.textContent).toContain('2 orders on ETH, SOL stay, and can open a position again');
    await act(async () => row()!.querySelector('button')!.click());
    await pass(10);
    const named = [...open('venue-cancel-asked')!.querySelectorAll('li')].map((one) => one.textContent);
    expect(named).toEqual([expect.stringContaining('1,500'), expect.stringContaining('85')]);
    expect(sent()).toEqual(NOTHING);
  });
});

describe('a review opens once, for what the person did last', () => {
  const TYPED: DeskAsk = {
    kind: 'order',
    symbol: 'BTC-PERP',
    side: 'buy',
    risk: '200',
    stop: { unit: 'price', text: '59000' },
    byKey: true,
  };
  const FLIP: DeskAsk = { kind: 'flip', symbol: 'BTC-PERP', side: 'long' };
  const EVEN: DeskAsk = { kind: 'breakeven', symbol: 'BTC-PERP', side: 'long' };
  const ALL: DeskAsk = { kind: 'close-many', legs: [{ symbol: 'BTC-PERP', side: 'long' }], keeps: null, spares: [] };
  const show = async (change: Partial<typeof venue>, owner: string | null = OWNER) => {
    Object.assign(venue, change);
    desk(undefined, owner);
    await pass(300);
  };
  const feesAreReadAgain = async () => {
    await show({ fees: false });
    await show({ fees: true });
    await pass(2_000);
  };
  const connectsAgain = async () => {
    await show({}, null);
    await show({});
    await pass(2_000);
  };
  const windows = () => document.querySelectorAll('dialog[open]').length;
  const typeElsewhere = () => act(async () => void document.body.dispatchEvent(new Event('input', { bubbles: true })));
  const keys = async (text: string, everyMs: number) => {
    for (const key of text) {
      await act(async () => {
        const at = document.activeElement as HTMLElement;
        const goesOn = at.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        if (goesOn && key === ' ' && at === document.activeElement && at instanceof HTMLButtonElement && !at.disabled) at.click();
      });
      await pass(everyMs);
    }
  };
  beforeEach(async () => {
    const unknown = { known: false } as const;
    const feeTerms = { known: true, value: { feeTimes: '1', rebateTimes: '1' } } as const;
    venue.market = { ...BTC, makerFeeBps: unknown, takerFeeBps: unknown, feeTerms, marginBalance: 'USDC' };
    venue.status = { ...STATUS, builder: { address: '0x7e57000000000000000000000000000000000b1d', feeBps: '0' } };
    breakeven.mockResolvedValue({ ok: false, message: 'TEST no answer' });
    await show({ positions: [], orders: [], free: '5000', leverageBps: 100_000 });
  });

  // Catches: a review that was closed opening again by itself, because something was read again. The next key then answers it.
  it.each([
    ['Enter', true],
    ['the mouse', undefined],
  ])(
    'an order’s review, opened with %s and closed, stays closed when the fees are read again or the wallet comes back',
    async (_n, byKey) => {
      await ask({ ...TYPED, byKey } as DeskAsk);
      await press('venue-review', 'Back');
      expect(open('venue-review')).toBeNull();
      await feesAreReadAgain();
      expect(open('venue-review')).toBeNull();
      await connectsAgain();
      expect(open('venue-review')).toBeNull();
      await ask(TYPED);
      expect(open('venue-review')).not.toBeNull();
    },
  );

  it('a typed stop’s review that was closed stays closed when the position is read again', async () => {
    await show({ positions: [LONG] });
    await ask({ ...STOP, byKey: true });
    await press('protect-arm-review', 'Cancel');
    await show({ positions: [] });
    await show({ positions: [LONG] });
    expect(open('protect-arm-review')).toBeNull();
  });

  it.each<[string, DeskAsk]>([
    ['a close', CLOSE],
    ['a stop', STOP],
    ['stop to entry', EVEN],
    ['a flip', FLIP],
    ['close all', ALL],
    ['a cancel', CANCEL],
  ])('%s that was open when the wallet left doesn’t come back with it', async (_name, asked) => {
    await show({ positions: [LONG], orders: ORDERS });
    await ask({ ...asked, byKey: true });
    expect(windows()).toBeGreaterThan(0);
    await connectsAgain();
    expect(windows()).toBe(0);
    await ask({ ...asked, byKey: true });
    expect(windows()).toBeGreaterThan(0);
  });

  // Catches: an order that waits for its fees and opens its review after the person has dropped it, or on top of what they type now.
  it.each<[string, () => Promise<unknown>, boolean]>([
    ['nothing', async () => undefined, true],
    [
      'Escape',
      () => act(async () => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))),
      false,
    ],
    ['typing somewhere else', typeElsewhere, false],
    ['opening ⌘K', async () => act(movedOn), false],
    ['another line', () => ask({ kind: 'cancel', name: 'BTC', ids: ['0x01'] }), false],
    ['another order in the ticket', () => act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()), false],
  ])('an order that waits for its fees, and then %s', async (_name, next, opens) => {
    await show({ fees: false, orders: ORDERS });
    await ask(TYPED);
    expect(open('venue-review')).toBeNull();
    await next();
    await show({ fees: true });
    await pass(1_000);
    expect(open('venue-review') !== null).toBe(opens);
    await feesAreReadAgain();
    expect(open('venue-review') !== null).toBe(opens);
    expect(sent()).toEqual(NOTHING);
  });

  it('an order that waits for the wallet is dropped by going to another coin, and doesn’t bring the person back', async () => {
    await show({ others: [{ ...BTC, symbol: 'ETH-PERP', baseAsset: 'ETH' }] }, null);
    await ask(TYPED);
    await act(async () => open('choose-eth')!.click());
    await show({});
    expect(open('market-here')?.textContent).toBe('ETH-PERP');
    expect(windows()).toBe(0);
  });

  it.each<[string, DeskAsk, string]>([
    ['an order whose costs are still read', TYPED, 'venue-review'],
    ['a cancel whose orders are still read', CANCEL, 'venue-cancel-ask'],
  ])('%s opens nothing once the person types somewhere else', async (_name, asked, review) => {
    let answer: (value: unknown) => void = () => undefined;
    const costs = await preview();
    preview.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await show({ orders: ORDERS, ordersRead: false });
    await ask(asked);
    await typeElsewhere();
    await act(async () => answer(costs));
    await show({ ordersRead: true });
    expect(open(review)).toBeNull();
    expect(windows()).toBe(0);
  });

  // Catches: a cancel that is being signed taken off the page by a key meant for something else, so that nobody reads it was refused.
  it('a cancel that was confirmed stays until its answer is read, whatever is typed or pressed meanwhile', async () => {
    let answer: (value: unknown) => void = () => undefined;
    run.mockReturnValue(new Promise((resolve) => (answer = resolve)) as never);
    await show({ orders: ORDERS });
    await ask(CANCEL);
    await press('venue-cancel-ask', 'Cancel 2 orders');
    expect(run).toHaveBeenCalledTimes(1);
    await typeElsewhere();
    await act(async () => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await act(async () => movedOn());
    await act(async () => answer({ kind: 'refused', code: 'venue.refused', message: 'TEST the exchange said no' }));
    await pass(300);
    expect(document.querySelector('.pd-asked')?.textContent).toContain('TEST the exchange said no');
  });

  // Catches: the space bar of a sentence that was meant for another window pressing the button that sends.
  it('keys typed while the review comes up never reach its send button; the keyboard goes there once they stop', async () => {
    await ask(TYPED);
    await keys('what is the price of bitcoin today', 120);
    expect(open('venue-review')).not.toBeNull();
    expect(document.activeElement?.textContent).not.toBe('Open long');
    expect(sent()).toEqual(NOTHING);
    await pass(800);
    expect(document.activeElement?.textContent).toBe('Open long');
    await keys('and eth now', 120);
    expect(sent()).toEqual(NOTHING);
  });
});

describe('an order that waited is sent once, and closing its review is no answer', () => {
  const BUY: DeskAsk = { kind: 'order', symbol: 'BTC-PERP', side: 'buy', size: '0.1', wait: 'w1' };
  const WAITED: DeskAsk = { ...HALF, wait: 'w1' };
  const WAITED_STOP: DeskAsk = { ...STOP, wait: 'w1' };
  const BUSY_VENUE = { ok: false, reason: 'error', status: 503, message: 'the venue gave no answer', code: 'trade.venue.venue_down' };
  const FILLED = {
    kind: 'outcome',
    outcome: { definite: true, accepted: true, order: null },
    reused: false,
    clientOrderId: null,
    nonce: '1',
  } as ActionResult;
  const REFUSED: ActionResult = { kind: 'refused', code: 'trade.venue.venue_down', message: 'TEST', beforeWallet: true };
  const leave = async (testId: string) => {
    await act(async () => open(testId)!.closest('dialog')!.querySelector<HTMLElement>('button[aria-label="Close dialog"]')!.click());
    await pass(10);
  };
  const STILL_ASKS = 'Nothing was sent. This order still asks';
  /** Goes back from whatever is open, without a yes. */
  const leaveAll = async () => {
    for (const no of document.querySelectorAll<HTMLElement>('dialog[open] button'))
      if (['Close dialog', 'Back'].includes(no.getAttribute('aria-label') ?? no.textContent!)) await act(async () => no.click());
    await pass(100);
  };
  /** Our service's own rule: one try takes an order, and only that try can give it back. */
  const service = { answer: null as string | null, by: null as string | null, unread: false };
  /** What reaches the exchange. */
  const goes = vi.fn<() => Promise<ActionResult>>();
  beforeEach(() => {
    Object.assign(service, { answer: null, by: null, unread: false });
    goes.mockReset().mockResolvedValue(FILLED);
    run.mockImplementation((_intent, opts) => (opts?.around ? opts.around(goes, { by: 'answer', key: 'TEST' }) : goes()));
    answered.mockImplementation((async (record: unknown, { answer, by }: { answer: string; by: string }) => {
      if (record === NOTIFY_ALERTS && !service.unread) return { ok: true, data: { items: [{ id: 'w1', wait: { ...service } }] } };
      if (record === VENUE_ACTION_SETTLE) return { ok: true, data: { state: 'never_sent', detail: null } };
      if (record !== NOTIFY_ANSWER_WAIT || service.unread) return { ok: false, message: 'TEST' };
      if (answer === 'not_sent' && service.by === by) Object.assign(service, { answer: null, by: null });
      else if (answer !== 'not_sent' && service.answer === null) Object.assign(service, { answer, by });
      else if (answer === 'opened' && service.by !== by) return { ok: false, reason: 'error', status: 409, code: 'alert.wait_answered' };
      return { ok: true, data: { alert: { wait: { ...service } } } };
    }) as never);
  });
  afterEach(() => void answered.mockImplementation(async () => ({ ok: false, message: 'TEST' })));

  // Catches: an order lost for good because its review was opened while the exchange was too busy to be read, or because the person looked
  // at it and went back.
  it.each<[string, DeskAsk, string, string]>([
    ['a close', WAITED, 'venue-close-review', 'Cancel'],
    ['a stop', WAITED_STOP, 'protect-arm-review', 'Cancel'],
    ['an order', BUY, 'venue-review', 'Back'],
  ])('%s keeps asking while the position cannot be read, and after its review was closed', async (_name, asked, review, no) => {
    if (asked.kind !== 'order') {
      venue.busy = true;
      desk();
      await ask(asked);
      expect(open(review)).toBeNull();
      expect(open('venue-position-asked')!.closest('dialog')!.textContent).toContain('Reading the venue again in a moment');
      venue.busy = false;
      desk();
      await pass(10);
    } else await ask(asked);
    expect(open(review)).not.toBeNull();
    await press(review, no);
    expect(open(review)).toBeNull();
    await leaveAll();
    expect(document.body.textContent).toContain(STILL_ASKS);
    expect(service.answer).toBeNull();
    expect(answered.mock.calls.filter(([record]) => record === NOTIFY_ANSWER_WAIT)).toEqual([]);
    expect(goes).not.toHaveBeenCalled();
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: an order that leaves the list while its review still reads the exchange's prices, and is gone after a reload.
  it('a close whose price is still being read stays when it is left, and when the page goes', async () => {
    preview.mockReturnValue(new Promise(() => {}));
    await ask(WAITED);
    expect(open('venue-close-reading')).not.toBeNull();
    await leave('venue-close-reading');
    expect(open('venue-close-reading')).toBeNull();
    expect(service.answer).toBeNull();
  });

  // Catches: one refusal of the exchange that costs the person the order, with no way to ask again; and an order that went out and keeps
  // asking, because it was only marked afterwards and that message was lost.
  it('a close whose review failed can be tried again, and is used up in the step in which it goes out', async () => {
    preview.mockResolvedValueOnce(BUSY_VENUE);
    await ask(WAITED);
    expect(open('venue-close-refused')?.textContent).toContain('the venue gave no answer');
    await press('venue-close-refused', 'Try again');
    expect(line('venue-close-review', 'close-size')).toBe('0.125');
    expect(service.answer).toBeNull();
    let asItLeft: string | null = null;
    goes.mockImplementation(async () => {
      asItLeft = service.answer;
      return FILLED;
    });
    await press('venue-close-review', 'Confirm close');
    expect(goes).toHaveBeenCalledTimes(1);
    expect(asItLeft).toBe('opened');
    expect(service.answer).toBe('opened');
  });

  it.each<[string, DeskAsk, string, string]>([
    ['a close', WAITED, 'venue-close-review', 'Confirm close'],
    ['an order', BUY, 'venue-review', 'Add to long'],
  ])('%s that was refused after the yes asks again', async (_name, asked, review, yes) => {
    goes.mockResolvedValue(REFUSED);
    await ask(asked);
    await press(review, yes);
    expect(goes).toHaveBeenCalledTimes(1);
    expect(service.answer).toBeNull();
  });

  // Catches: the same waiting order going out from a second tab, or another device, that still shows its review; or that page saying
  // afterwards that the order still asks.
  it.each<[string, DeskAsk, string, string, ('mark' | 'last')[]?]>([
    ['a close', WAITED, 'venue-close-review', 'Confirm close'],
    ['a stop the venue keeps', WAITED_STOP, 'protect-arm-review', 'Confirm exit order'],
    ['a stop our engine keeps', WAITED_STOP, 'protect-arm-review', 'Confirm exit order', []],
    ['an order', BUY, 'venue-review', 'Add to long'],
  ])('%s that another tab sent sends nothing here, and says so', async (_name, asked, review, yes, triggerSources = ['mark']) => {
    venue.market = { ...BTC, triggerSources };
    desk();
    const typedData = { domain: {}, types: {}, primaryType: 'Agent', message: {} };
    const prepared = { venueId: 'hl', signer: { role: 'owner', address: OWNER }, nonce: '7', venueClientOrderId: '0x9', typedData };
    const step = { restsOn: 'venue', actionKey: 'stop', prepared, signed: false, lastOutcome: null };
    createProtection.mockResolvedValue({ ok: true, data: triggerSources.length > 0 ? step : { restsOn: 'engine' } });
    sign.mockResolvedValue({ status: 'signed', signature: '0xsig' });
    await ask(asked);
    Object.assign(service, { answer: 'opened', by: 'another tab' });
    await press(review, yes);
    await pass(100);
    expect(document.body.textContent).toContain('This order was answered before');
    expect(goes).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    if (triggerSources.length === 0) expect(createProtection).not.toHaveBeenCalled();
    expect(service).toMatchObject({ answer: 'opened', by: 'another tab' });
    await leaveAll();
    expect(document.querySelector('dialog[open]')).toBeNull();
    expect(document.body.textContent).not.toContain(STILL_ASKS);
  });

  // Catches: two windows that say yes at once, and the one that came second saying that the order still asks, while the other one sent it.
  // Its own order never got as far as our service: the exchange’s market was taken by the other.
  it.each<[string, DeskAsk, string, string]>([
    ['a close', WAITED, 'venue-close-review', 'Confirm close'],
    ['an order', BUY, 'venue-review', 'Add to long'],
  ])('%s refused because another window sends it says, once it is closed, what became of it', async (_name, asked, review, yes) => {
    const elsewhere: ActionResult = { kind: 'refused', code: 'trade.venue_order_sent_elsewhere', message: 'TEST', beforeWallet: true };
    run.mockResolvedValue(elsewhere);
    await ask(asked);
    Object.assign(service, { answer: 'opened', by: 'another tab' });
    await press(review, yes);
    await leaveAll();
    await pass(100);
    expect(document.body.textContent).toContain('This order was answered before');
    expect(document.body.textContent).not.toContain(STILL_ASKS);
  });

  // Catches: an order that asks again after its first try reached nobody, and whose review then repeats that dead try, or is refused
  // because an earlier close has no answer.
  it.each<[string, DeskAsk, string, string]>([
    ['a close', WAITED, 'venue-close-review', 'Confirm close'],
    ['an order', BUY, 'venue-review', 'Add to long'],
  ])('%s that never arrived asks again, and its new review sends an order of its own', async (_name, asked, review, yes) => {
    venue.session = { rest: async () => ({ ok: false, message: 'TEST' }) };
    desk();
    goes.mockResolvedValueOnce({ kind: 'unknown', clientOrderId: '0xabc', nonce: '1' });
    await ask(asked);
    await press(review, yes);
    expect(service.answer).toBe('opened');
    await leaveAll();
    await live(5_000);
    expect(document.body.textContent).toContain('never went out, so nothing was sent');
    expect(service.answer).toBeNull();
    await ask(asked);
    expect(open(review)?.textContent).not.toContain('has not answered');
    await press(review, yes);
    expect(goes).toHaveBeenCalledTimes(2);
    const keys = run.mock.calls.map(([intent]) => (intent as { clientOrderKey: string }).clientOrderKey);
    expect(new Set(keys).size).toBe(2);
    expect(service.answer).toBe('opened');
  });

  // Catches: "Not known" still on the screen beside the message that says that it never went out.
  it.each<[string, DeskAsk, string, string]>([
    ['a close', WAITED, 'venue-close-review', 'Confirm close'],
    ['an order', BUY, 'venue-review', 'Add to long'],
  ])('%s says that nobody knows only until it is found out', async (_name, asked, review, yes) => {
    venue.session = { rest: async () => ({ ok: false, message: 'TEST' }) };
    desk();
    goes.mockResolvedValueOnce({ kind: 'unknown', clientOrderId: '0xabc', nonce: '1' });
    run.mockImplementation((_intent, opts) => opts!.around!(goes, { by: 'order', id: '0xabc', key: 'TEST' }));
    await ask(asked);
    await press(review, yes);
    expect(document.body.textContent).toContain('the venue gave no definite answer');
    await live(5_000);
    expect(document.body.textContent).toContain('never went out, so nothing was sent');
    expect(document.body.textContent).not.toContain('the venue gave no definite answer');
  });

  // Catches: a promise that the order still asks, made without a connection.
  it('says that it can’t know whether it still asks while our service can’t be read', async () => {
    await ask(WAITED);
    service.unread = true;
    await press('venue-close-review', 'Cancel');
    await leaveAll();
    expect(document.body.textContent).toContain('Whether this order still asks can’t be read now');
    expect(document.body.textContent).not.toContain(STILL_ASKS);
  });

  it('a close with nothing left to close keeps asking until the person says no', async () => {
    venue.positions = [];
    desk();
    await ask(WAITED);
    await leave('venue-position-asked');
    expect(service.answer).toBeNull();
  });

  it('an order stays while its review reads or fails, and when its market is not listed', async () => {
    await ask({ ...BUY, symbol: 'GONE-PERP' });
    preview.mockResolvedValueOnce(BUSY_VENUE);
    await ask(BUY);
    expect(open('venue-review')).toBeNull();
    expect(service.answer).toBeNull();
  });

  // Catches: an order that was closed, stands in the ticket still, and goes out from there while it keeps asking; or one used up by another.
  it('an order is used up by the yes from its ticket, and not by a yes to another order', async () => {
    await ask(BUY);
    await ask({ ...BUY, wait: undefined });
    await press('venue-review', 'Add to long');
    expect(goes).toHaveBeenCalledTimes(1);
    expect(service.answer).toBeNull();
    await ask(BUY);
    await press('venue-review', 'Back');
    await act(
      async () => void ticketField('Stop loss (optional)').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
    );
    await pass(10);
    await press('venue-review', 'Add to long');
    expect(goes).toHaveBeenCalledTimes(2);
    expect(service.answer).toBe('opened');
  });

  // Catches: a ticket that can't send anything any more, because the order it was filled with was answered elsewhere.
  it('another order typed over it is the person’s own', async () => {
    const reviews = async (amount: string) => {
      const field = ticketField('Size (BTC)');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      act(() => {
        set.call(field, amount);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => void field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      await pass(10);
      await press('venue-review', 'Add to long');
    };
    await ask(BUY);
    Object.assign(service, { answer: 'opened', by: 'another tab' });
    await press('venue-review', 'Add to long');
    await reviews('0.1');
    expect(goes).not.toHaveBeenCalled();
    await reviews('0.2');
    expect(goes).toHaveBeenCalledTimes(1);
    expect(service).toMatchObject({ answer: 'opened', by: 'another tab' });
  });
});

describe('what changed while a review from ⌘K was open is caught before anything is sent', () => {
  // Catches: a market order confirmed on a price that was read long ago.
  it('a market order whose price is too old sends nothing', async () => {
    await ask({ kind: 'order', symbol: 'BTC-PERP', side: 'buy', size: '0.1' });
    await pass(14_000);
    expect(key('venue-review', 'Add to long').disabled).toBe(false);
    await pass(2_000);
    expect(open('venue-review')!.closest('dialog')!.textContent).toContain('The price is out of date');
    expect(key('venue-review', 'Add to long').disabled).toBe(true);
    await press('venue-review', 'Add to long');
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: a close confirmed for more than is still held, after part of the position was sold elsewhere.
  it.each([
    ['a close', CLOSE, '0.1'],
    ['a close of half', HALF, '0.05'],
  ])('%s is shown again with the new size when the position shrank', async (_name, asked, size) => {
    await ask(asked);
    venue.positions = [{ ...LONG, size: '0.1' }];
    await press('venue-close-review', 'Confirm close');
    expect(sent()).toEqual(NOTHING);
    expect(changed()).toBe(true);
    expect(line('venue-close-review', 'close-size')).toBe(size);
  });

  // Catches: a close sent for a position that a stop or another device already closed.
  it('a close of a position that is gone says so', async () => {
    await ask(CLOSE);
    venue.positions = [];
    await press('venue-close-review', 'Confirm close');
    expect(sent()).toEqual(NOTHING);
    expect(open('send-review-problem')?.textContent).toBeTruthy();
  });

  // Catches: a stop placed for the size held when the sentence was typed, larger than what is held now.
  // Catches: an order cancelled at a price or size other than the one the review named.
  it.each([
    ['price', { price: '58500' }, 'at 58,500'],
    ['size', { remaining: '0.04' }, '0.04 BTC'],
  ])('a cancel is shown again when the %s of an order changed', async (_name, moved, shown) => {
    await ask(CANCEL);
    venue.orders = [{ ...venue.orders[0]!, ...moved }, venue.orders[1]!];
    await press('venue-cancel-ask', 'Cancel 2 orders');
    expect(sent()).toEqual(NOTHING);
    expect(changed()).toBe(true);
    expect(open('venue-cancel-asked')?.textContent).toContain(shown);
  });
});

describe('a key set to close the position or cancel the market’s orders opens the one review, and sends nothing', () => {
  const pressed = async (code: string) => {
    await act(async () => void document.body.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true })));
    await act(async () => vi.dynamicImportSettled());
    await pass(10);
  };
  afterEach(() => savePreferences({ deskKeys: true }));

  // Catches: a close key that sends, or closes less than all; the key's action is a plain callback, so types accept either.
  it('closes the whole position held, in its close review', async () => {
    desk(BOUND);
    await pressed('KeyX');
    expect(line('venue-close-review', 'close-size')).toBe('0.25');
    expect(preview.mock.calls.at(-1)![1]).toMatchObject({ symbol: 'BTC-PERP', side: 'sell', amount: '0.25', reduceOnly: true });
    await pass(5_000);
    expect(open('venue-close-review')).not.toBeNull();
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: the cancel key taking another market's order along, or hiding which orders go; an order's market is only a string.
  it('names every order on that market and no other', async () => {
    venue.orders = [...ORDERS, { ...ORDERS[0]!, symbol: 'ETH-PERP', price: '2500', venueClientOrderId: '0x09' }];
    desk(BOUND);
    await pressed('KeyC');
    expect(open('venue-cancel-ask')).not.toBeNull();
    const named = [...open('venue-cancel-asked')!.querySelectorAll('li')].map((one) => one.textContent);
    expect(named).toHaveLength(2);
    expect(named.join()).toContain('58,000');
    expect(named.join()).toContain('57,000');
    expect(key('venue-cancel-ask', 'Cancel 2 orders').disabled).toBe(true);
    await pass(5_000);
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: the two new keys answering before anyone set them, or while the desk keys are switched off.
  it.each<[string, DeskKeyBindings | undefined, boolean]>([
    ['unset', undefined, true],
    ['set, with the desk keys off', BOUND, false],
  ])('does nothing while %s', async (_name, bound, deskKeys) => {
    savePreferences({ deskKeys });
    desk(bound);
    for (const code of ['KeyX', 'KeyC']) await pressed(code);
    expect(document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"]')).toBeNull();
    expect(sent()).toEqual(NOTHING);
  });
});
