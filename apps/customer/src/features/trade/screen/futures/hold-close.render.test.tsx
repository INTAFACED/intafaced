// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import type { SessionSigning } from '../../venue/session-signer';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { DeskSigningContext, type ActionResult, type RunAction } from '../../venue/VenueKit';
import { DeskViewProvider, type DeskView } from './desk-view';
import { HeldClosesSaid } from './HoldKey';
import { CloseControl } from './VenueBlotter';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-01T00:00:00Z';
const BTC: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['cross'],
  maxLeverageBps: 400_000,
  tickSize: '1',
  lotSize: '0.001',
  minOrderNotional: '10',
  makerFeeBps: { known: true, value: '1.5' },
  takerFeeBps: { known: true, value: '4.5' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '40000' },
  funding: { known: false },
};
const LONG: VenuePosition = {
  symbol: 'BTC-PERP',
  side: 'long',
  size: '0.025',
  entryPrice: '39000',
  markPrice: '40000',
  unrealisedPnl: '25',
  marginMode: 'cross',
  margin: '100',
  leverageBps: 100_000,
  liquidationPrice: { known: false },
};
const LIVE: SessionSigning = {
  tradesSignedBy: 'session_key',
  live: { address: '0x2222222222222222222222222222222222222222' } as SessionSigning['live'],
};
const NOT_LIVE: SessionSigning = { tradesSignedBy: 'session_key', live: null };

const filled = (amount: string, done = amount): VenueOrder => ({
  venueOrderId: '7',
  venueClientOrderId: '0xabc',
  symbol: 'BTC-PERP',
  side: 'sell',
  type: 'market',
  timeInForce: 'IOC',
  price: '36000',
  amount,
  filled: done,
  remaining: '0',
  averagePrice: '40000',
  status: done === amount ? 'filled' : 'canceled',
  locked: '0',
  lockedAsset: 'USDC',
  reduceOnly: true,
  trigger: null,
});
const answered = (order: VenueOrder): ActionResult => ({
  kind: 'outcome',
  outcome: { definite: true, accepted: true, order, asOf: ASOF } as Extract<ActionResult, { kind: 'outcome' }>['outcome'],
  reused: false,
  clientOrderId: '0xabc',
  nonce: '1',
});
const UNKNOWN: ActionResult = { kind: 'unknown', clientOrderId: '0xabc', nonce: '1' };

const run = vi.fn<RunAction>();
const venueHas = { position: LONG as VenuePosition | null | 'silent', order: null as VenueOrder | null };
const api = {
  positions: async () =>
    venueHas.position === 'silent'
      ? { ok: false, reason: 'unreachable', message: 'TEST down' }
      : { ok: true, data: { asOf: ASOF, value: venueHas.position ? [venueHas.position] : [] } },
  bestPrices: async () => ({ ok: true, data: { asOf: ASOF, value: { symbol: 'BTC-PERP', bid: '39990', ask: '40010' } } }),
  orderByClientId: async () => ({ ok: true, data: { asOf: ASOF, value: venueHas.order } }),
};

interface Desk {
  position?: VenuePosition;
  signing?: SessionSigning;
  view?: DeskView;
  old?: boolean;
  quiet?: boolean;
}

let host: HTMLDivElement;
let root: Root;
let trader = 0;
let owner = '';

function draw({ position = LONG, signing = LIVE, view = { hideBalances: false }, old = false, quiet = false }: Desk = {}) {
  act(() =>
    root.render(
      <TestVenueProvider owner={owner} api={api}>
        <DeskSigningContext.Provider value={signing}>
          <DeskViewProvider value={view}>
            <CloseControl
              position={position}
              old={old}
              quiet={quiet}
              figuresAsOf={ASOF}
              market={BTC}
              owner={owner}
              run={run}
              closeSlippageBps={1_000}
              onDone={() => undefined}
            />
            <HeldClosesSaid owner={owner} symbols={['BTC-PERP']} />
          </DeskViewProvider>
        </DeskSigningContext.Provider>
      </TestVenueProvider>,
    ),
  );
}
const key = (words: 'Close 100%' | 'Half') =>
  [...host.querySelectorAll<HTMLButtonElement>('[data-testid="venue-close"] button')].find((one) => one.textContent === words)!;
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const timed = <E extends Event>(event: E) => Object.defineProperty(event, 'timeStamp', { value: Date.now() });
const pointer = (type: string, more: PointerEventInit = {}) =>
  timed(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, button: 0, pointerType: 'mouse', ...more }));
const down = (el: Element) => act(async () => void el.dispatchEvent(pointer('pointerdown')));
const up = (el: Element) =>
  act(async () => {
    el.dispatchEvent(pointer('pointerup'));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  });
const press = (type: 'keydown' | 'keyup', name: string, repeat = false) =>
  act(async () => void key('Half').dispatchEvent(timed(new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true, repeat }))));
const review = () => document.querySelector('[data-testid="venue-close-review"], [data-testid="venue-close-reading"]');
const said = () => host.querySelector('[data-testid="held-close-said"]')!.textContent;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(ASOF) });
  owner = `0x${String((trader += 1)).padStart(40, '0')}`;
  venueHas.position = LONG;
  venueHas.order = null;
  run.mockReset();
  run.mockImplementation(async (intent) => answered(filled(intent.kind === 'place_order' ? intent.amount : '0')));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('holding Close or Half closes without the review', () => {
  // Catches: a hold that sends more than is held, can open or flip, forgets the price limit or sends twice; types allow every one of those orders.
  it.each([
    ['Close 100%', '0.025', 'Closed 0.025 BTC. Nothing left.'],
    ['Half', '0.012', 'Closed 0.012 BTC. 0.013 BTC left.'],
  ] as const)('%s held for 0.65 s sends one reduce-only order for %s BTC and says what filled', async (words, amount, told) => {
    draw();
    await down(key(words));
    await pass(649);
    expect(run).not.toHaveBeenCalled();
    await pass(1);
    await up(key(words));
    await pass(5_000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({
      kind: 'place_order',
      symbol: 'BTC-PERP',
      side: 'sell',
      amount,
      reduceOnly: true,
      timeInForce: 'IOC',
      price: '35991',
      builderFee: null,
    });
    expect(review()).toBeNull();
    expect(said()).toBe('');
    await down(key(words));
    await pass(650);
    expect(said()).toBe(`BTC-PERP: ${told}`);
  });

  const elsewhere = (event: Event, on: EventTarget = document) => act(async () => void on.dispatchEvent(event));
  // Catches: a finger or key that lets go early, or a page that moves under it, still selling; each way out is its own browser event.
  it.each([
    ['letting go early', null],
    ['leaving the key', () => act(async () => void key('Half').dispatchEvent(pointer('pointerout', { relatedTarget: document.body })))],
    ['Escape', () => elsewhere(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
    ['a scroll', () => elsewhere(new Event('scroll'))],
    ['a second finger', () => elsewhere(pointer('pointerdown', { pointerId: 2, isPrimary: false }))],
    ['the window losing focus', () => elsewhere(new Event('blur'), window)],
    ['a changed position', async () => draw({ position: { ...LONG, size: '0.030' } })],
    ['a session that ends', async () => draw({ signing: NOT_LIVE })],
  ] as const)('%s after 0.4 s sends nothing, and the release that follows opens no review', async (_way, end) => {
    draw();
    await down(key('Half'));
    await pass(400);
    if (end) {
      await end();
      await pass(5_000);
    }
    await up(key('Half'));
    await pass(5_000);
    expect(run).not.toHaveBeenCalled();
    expect(review()).toBeNull();
  });

  // Catches: the auto-repeat of a held Enter or Space counted as new presses, so one hold sells twice or opens the review on top.
  it.each(['Enter', ' '])(
    'the key "%s" held down sends one order however long it repeats, and its repeats alone do nothing',
    async (name) => {
      draw();
      for (let n = 0; n < 40; n += 1) {
        await press('keydown', name, true);
        await pass(30);
      }
      expect(run).not.toHaveBeenCalled();
      await press('keyup', name);
      await press('keydown', name);
      for (let n = 0; n < 60; n += 1) {
        await press('keydown', name, true);
        await pass(30);
      }
      await press('keyup', name);
      await pass(5_000);
      expect(run).toHaveBeenCalledTimes(1);
      expect(review()).toBeNull();
    },
  );

  // Catches: the hold selling with the switch off, without a session that signs by itself, or on a position the venue has stopped confirming.
  it.each([
    ['the switch is off', { view: { hideBalances: false, holdToClose: false } }, 'Holding is off in order settings.'],
    ['the settings were not read', { view: { hideBalances: false, holdToClose: 'unread' } }, 'Your order settings have not been read.'],
    ['no session signs', { signing: NOT_LIVE }, 'Trading session required.'],
    ['the position read is old', { old: true }, 'The venue’s figures are old.'],
    ['the venue is quiet', { quiet: true }, 'The venue’s figures are old.'],
  ] as const)('when %s the key says so first, and holding it opens the review and sends nothing', async (_why, desk, reason) => {
    draw(desk);
    const note = document.getElementById(key('Half').getAttribute('aria-describedby')!)!;
    expect(note.textContent).toBe(`BTC-PERP long. Review only. ${reason}`);
    await down(key('Half'));
    await pass(2_000);
    expect(review()).toBeNull();
    await up(key('Half'));
    expect(review()).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: an order sized from the figures on screen when the venue holds something else by the time the hold completes.
  it.each([
    ['holds less', { ...LONG, size: '0.010' }, 'Nothing sent. Your position had just changed.'],
    ['holds the other side', { ...LONG, side: 'short' }, 'Nothing sent. This position is no longer open.'],
    ['holds nothing', null, 'Nothing sent. This position is no longer open.'],
    ['does not answer', 'silent', 'Nothing sent. The venue did not answer with your position.'],
  ] as const)('when the venue %s at the end of the hold, nothing is sent and the row says why', async (_what, position, told) => {
    draw();
    venueHas.position = position;
    await down(key('Close 100%'));
    await pass(5_000);
    expect(run).not.toHaveBeenCalled();
    expect(said()).toBe(`BTC-PERP: ${told}`);
  });

  // Catches: a second close sent while the first has no answer, under a new id, so a half closes twice; no type ties the two presses together.
  it('while a held close has no answer both keys wait, and asking again sends that same order, never a second one', async () => {
    run.mockResolvedValueOnce(UNKNOWN);
    draw();
    await down(key('Half'));
    await pass(700);
    await up(key('Half'));
    await pass(20_000);
    expect(said()).toContain('No answer about closing 0.012 BTC.');
    for (const words of ['Half', 'Close 100%'] as const) {
      await down(key(words));
      await pass(1_000);
      await up(key(words));
      act(() => key(words).click());
    }
    await pass(1_000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(review()).toBeNull();
    const again = [...host.querySelectorAll('button')].find((one) => one.textContent === 'Check again')!;
    await act(async () => again.click());
    await pass(20_000);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]![0]).toEqual(run.mock.calls[0]![0]);
    expect(run.mock.calls[1]![1]).toEqual({ resendLostWithSameSignature: true });
    expect(key('Half').getAttribute('aria-disabled')).toBeNull();
  });
});
