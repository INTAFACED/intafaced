// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@intafaced/ui/lit';
import { authoredRefusal } from '../../../../shared/api';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { clockTime } from '../../../../shared/time';
import type { VenueApi, VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import { createVenueActions, type Acting } from '../../venue/send-action';
import { deskMemory } from '../../venue/send-memory';
import { holdBook } from '../../venue/unanswered';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { CloseControl } from './VenueBlotter';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-23T00:00:00.000Z';
/** The real one, taken before a case puts the clock by hand. */
const nextTurn = setImmediate;
let owners = 0;
let OWNER = '';
let market: VenueMarket;
let long: VenuePosition;
const now = { positions: [] as VenuePosition[], bid: '59990', ask: '60000', order: null as object | null };
const partial = <T,>(some: Partial<T>): T => some as T;
const run = vi.fn<RunAction>();
const FILLED: ActionResult = {
  kind: 'outcome',
  reused: false,
  clientOrderId: '0xc',
  nonce: '1',
  outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: ASOF },
};
/** The desk's own sender asks once more in the step in which an order leaves. */
const answers =
  (answer: ActionResult | Promise<ActionResult>): RunAction =>
  async (_intent, opts) =>
    opts?.leaves?.() === false ? { kind: 'rejected' } : answer;
const preview = vi.fn();
const bestPrices = vi.fn();
const listed = <T,>(value: T) => ({ ok: true, data: { asOf: ASOF, value } });
const api = {
  preview,
  bestPrices,
  positions: async () => ({ ok: true, data: { asOf: new Date().toISOString(), value: now.positions } }),
  orderByClientId: async () => listed(now.order),
};

let host: HTMLDivElement;
let root: Root;
/** What the page draws at a point. This DOM has no layout: the button ends at 100, until a case says otherwise. */
let drawnAt: (x: number) => Element;
beforeAll(async () => {
  const recorded = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  const position = recorded.positions.find((one) => one.side === 'long');
  const listing = recorded.markets.find((one) => one.kind === 'perpetual');
  if (!position || !listing) throw new Error('the recording holds no long or no perpetual after its fifth action');
  market = { ...listing, symbol: 'BTC-PERP', baseAsset: 'BTC', orderTypes: ['market', 'limit'], tickSize: '1', lotSize: '0.001' };
  long = { ...position, symbol: 'BTC-PERP', size: '0.25', entryPrice: '55000', markPrice: '60000' };
});
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(ASOF) });
  OWNER = `0x${String((owners += 1)).padStart(40, '0')}`;
  Object.assign(now, { positions: [long], bid: '59990', ask: '60000', order: null });
  run.mockReset().mockImplementation(answers(FILLED));
  bestPrices.mockReset().mockImplementation(async () => ({
    ok: true,
    data: { asOf: ASOF, value: { symbol: 'BTC-PERP', bid: now.bid, ask: now.ask }, slippageCapBps: { known: true, value: '50' } },
  }));
  preview.mockReset().mockResolvedValue(
    listed({
      venueFee: { known: true, value: { amount: '1.35', asset: 'USDC' } },
      builderFee: { known: true, value: { amount: '0.3', asset: 'USDC' } },
    }),
  );
  drawnAt = (x) => (x < 100 ? button() : document.body);
  document.elementFromPoint = (x) => drawnAt(x);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  row();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const row = () =>
  act(() =>
    root.render(
      <TestVenueProvider owner={OWNER} api={api}>
        <ToastProvider closeLabel="Close message">
          <CloseControl
            position={long}
            old={false}
            figuresAsOf={ASOF}
            market={market}
            owner={OWNER}
            run={run}
            closeSlippageBps={50}
            onDone={() => undefined}
          />
        </ToastProvider>
      </TestVenueProvider>,
    ),
  );
const button = () => [...host.querySelectorAll('button')].find((one) => one.textContent?.startsWith('Close '))!;
const seen = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
/** In short steps, because the page is only drawn again between two of them. */
const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= 100) await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(left, 100))));
};
const pointer = (type: string, over: PointerEventInit = {}) =>
  act(
    async () =>
      void button().dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, buttons: 1, isPrimary: true, pointerId: 1, ...over })),
  );
const click = (detail = 1) => act(async () => void button().dispatchEvent(new MouseEvent('click', { bubbles: true, detail })));
const happens = (at: EventTarget, event: Event) => act(async () => void at.dispatchEvent(event));
const release = async () => {
  await pointer('pointerup');
  await click();
};
async function percent(value: string) {
  const field = host.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const LONG_ENOUGH = 2_000;

describe('holding Close on a position’s row sends it (#16794)', () => {
  // Catches: a hold that sends another amount than the row says, sends twice, or opens a review on top of what it sent; and a whole
  // position that disappears without a word that it was closed.
  it.each([
    ['100', '0.25'],
    ['50', '0.125'],
  ])('a hold on Close %s%% sends one order that can only reduce, for %s', async (part, amount) => {
    if (part !== '100') await percent(part);
    const order = partial<VenueOrder>({ status: 'filled', amount, filled: amount });
    run.mockImplementation(answers({ ...FILLED, outcome: { definite: true, accepted: true, venueRef: null, order, asOf: ASOF } }));
    await pointer('pointerdown');
    await pass(400);
    expect(seen('venue-close-holding')?.dataset.worst).toBe('59691');
    expect(seen('venue-close-holding')?.textContent).toContain('59,691');
    expect(run).not.toHaveBeenCalled();
    // A phone asks for its menu during any long touch; that is no second act of the person.
    await happens(button(), new MouseEvent('contextmenu', { bubbles: true }));
    await pass(LONG_ENOUGH);
    await release();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({
      kind: 'place_order',
      symbol: 'BTC-PERP',
      side: 'sell',
      amount,
      price: '59691',
      timeInForce: 'IOC',
      reduceOnly: true,
    });
    expect(seen('venue-close-review')).toBeNull();
    expect(seen('venue-close-outcome')).not.toBeNull();
    // The whole takes its row along, so it is said outside the row too.
    const outside = document.querySelector('[data-slot="toast"]')?.textContent;
    expect(outside).toBe(part === '100' ? 'Close of 0.25 BTC: Filled on the venue.' : undefined);
    await pass(LONG_ENOUGH);
    expect(run).toHaveBeenCalledTimes(1);
  });

  // Catches: a whole position that disappears without a word because the venue took the close before it could say that it was filled.
  it('a whole close that the venue only took is asked for once more, and then said to be filled', async () => {
    now.order = partial<VenueOrder>({ status: 'filled', amount: '0.25', filled: '0.25' });
    await pointer('pointerdown');
    await pass(LONG_ENOUGH);
    await release();
    expect(run).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-slot="toast"]')?.textContent).toBe('Close of 0.25 BTC: Filled on the venue.');
  });

  // Catches: a hold that sends any other part without the review that part keeps.
  it.each(['1', '40', '49', '51', '93'])('a hold on Close at %s percent opens the review and sends nothing', async (part) => {
    await percent(part);
    await pointer('pointerdown');
    await pass(LONG_ENOUGH);
    await release();
    await pass(LONG_ENOUGH);
    expect(seen('venue-close-review')).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: a tap that sends, or that no longer opens the review.
  it('a tap opens the review and sends nothing', async () => {
    await pointer('pointerdown');
    await pass(100);
    await release();
    await pass(LONG_ENOUGH);
    expect(seen('venue-close-review')).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: a hold that goes on by itself after the finger left, or that turns into a review when it is let go.
  it.each([
    ['let go', async () => pointer('pointerup')],
    ['slid off', async () => pointer('pointermove', { clientX: 500, clientY: 500 })],
    ['taken over by scrolling', async () => pointer('pointercancel')],
    ['interrupted by another window', async () => happens(window, new Event('blur'))],
    ['ended with Escape', async () => happens(document.body, new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
    ['ended by the mouse wheel', async () => happens(button(), new WheelEvent('wheel', { bubbles: true, deltaY: 40 }))],
    ['ended by a table that scrolls', async () => happens(host, new Event('scroll'))],
    [
      'ended by the right mouse button',
      async () => happens(button(), new MouseEvent('mousedown', { bubbles: true, button: 2, buttons: 3 })),
    ],
    [
      'ended by a second finger',
      async () => happens(document.body, new PointerEvent('pointerdown', { bubbles: true, buttons: 1, isPrimary: false, pointerId: 2 })),
    ],
    ['left behind by a row that is no longer drawn there', async () => void (drawnAt = () => document.body)],
    [
      'left behind by a list that moves',
      async () => {
        drawnAt = () => document.body;
        button().getBoundingClientRect = () => new DOMRect(0, 40, 100, 32);
      },
      'The list moved while you held, so nothing was sent. Hold again.',
    ],
  ])(
    'a hold that is %s sends nothing until a new press, and opens nothing',
    async (_name, end, says = 'Not held to the end, so nothing was sent.') => {
      await pointer('pointerdown');
      await pass(600);
      expect(seen('venue-close-holding')).not.toBeNull();
      await end();
      await pass(LONG_ENOUGH);
      expect(seen('venue-close-let-go')?.textContent).toBe(says);
      drawnAt = () => button();
      await pointer('pointermove');
      await pass(LONG_ENOUGH);
      await release();
      await pass(LONG_ENOUGH);
      expect(run).not.toHaveBeenCalled();
      expect(seen('venue-close-review')).toBeNull();
      await pointer('pointerdown');
      await pass(LONG_ENOUGH);
      expect(run).toHaveBeenCalledTimes(1);
    },
  );

  // Catches: a hold that sends at the exchange's request limit, where its row says that nothing is sent until you confirm.
  it('a hold that meets the request limit opens the review the row promises, and sends nothing', async () => {
    const answer = await preview();
    let over = () => {};
    preview.mockImplementation((_owner, _intent, { onWait }) => {
      onWait(2);
      return new Promise((resolve) => (over = () => (onWait(null), resolve(answer))));
    });
    await pointer('pointerdown');
    await pass(400);
    expect(seen('venue-close-waiting')?.textContent).toContain('The review opens by itself; nothing is sent until you confirm.');
    over();
    await pass(5_000);
    expect(run).not.toHaveBeenCalled();
    expect(seen('venue-close-review')).not.toBeNull();
  });

  // Catches: a hold that closes the whole while the row still says that the venue hasn't answered for the half.
  it('a hold beside a close the venue never answered opens the review and sends nothing', async () => {
    run.mockImplementation(answers({ kind: 'unknown', clientOrderId: null, nonce: null }));
    await percent('50');
    await pointer('pointerdown');
    await pass(LONG_ENOUGH);
    await release();
    expect(run).toHaveBeenCalledTimes(1);
    await percent('100');
    await pointer('pointerdown');
    await pass(LONG_ENOUGH);
    expect(run).toHaveBeenCalledTimes(1);
    expect(seen('venue-close-review')).not.toBeNull();
  });

  // Catches: a row that says "nothing was sent" beside a close that was, after a press while it is sent or a later hold let go.
  it('says one thing at a time, and it is true', async () => {
    const says = () => ['venue-close-let-go', 'venue-close-outcome'].filter(seen);
    let arrives = () => {};
    run.mockImplementation(answers(new Promise((resolve) => (arrives = () => resolve(FILLED)))));
    await percent('50');
    await pointer('pointerdown');
    await pass(LONG_ENOUGH);
    await release();
    await pointer('pointerdown');
    await pass(600);
    await release();
    arrives();
    await pass(100);
    expect(run).toHaveBeenCalledTimes(1);
    expect(says()).toEqual(['venue-close-outcome']);
    await pointer('pointerdown');
    await pass(600);
    await release();
    expect(run).toHaveBeenCalledTimes(1);
    expect(says()).toEqual(['venue-close-let-go']);
  });

  // Catches: a press on the button while it is still busy, which the browser turns into a tap once the button is ready again.
  it('a press while a close is still being sent says so, and opens nothing when it is let go after the answer', async () => {
    let arrives = () => {};
    run.mockImplementation(answers(new Promise((resolve) => (arrives = () => resolve(FILLED)))));
    await pointer('pointerdown');
    await pass(LONG_ENOUGH);
    await release();
    await pointer('pointerdown');
    await pass(600);
    expect(seen('venue-close-sending')?.textContent).toBe('The close is still being sent. This press did nothing.');
    arrives();
    await pass(100);
    await release();
    await pass(LONG_ENOUGH);
    expect(seen('venue-close-review')).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });

  // Catches: a button that looks full while letting go still takes the close back, or that is not full when the close is sent.
  it('the button is full only once the close is sent', async () => {
    const answer = await bestPrices();
    let reads = 0;
    let arrives = () => {};
    bestPrices.mockImplementation(() =>
      ++reads === 1 ? Promise.resolve(answer) : new Promise((resolve) => (arrives = () => resolve(answer))),
    );
    run.mockImplementation(answers(new Promise(() => {})));
    await pointer('pointerdown');
    for (let step = 0; step < 40; step++) {
      await pass(100);
      expect(button().dataset.hold).not.toBe('sent');
    }
    expect(reads).toBe(2);
    expect(run).not.toHaveBeenCalled();
    arrives();
    await pass(100);
    expect(run).toHaveBeenCalledTimes(1);
    expect(button().dataset.hold).toBe('sent');
  });

  // Catches: Enter or Space held down, or a quick double tap, taken for a hold.
  it('a key held down and a double tap open the review at most, and never send', async () => {
    for (const key of ['Enter', ' ']) {
      for (let repeat = 0; repeat < 30; repeat++)
        await act(async () => void button().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, repeat: repeat > 0 })));
      await click(0);
      await pass(LONG_ENOUGH);
    }
    expect(seen('venue-close-review')).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
    act(() => root.unmount());
    root = createRoot(host);
    row();
    for (let tap = 0; tap < 2; tap++) {
      await pointer('pointerdown');
      await pass(60);
      await release();
      await pass(60);
    }
    await pass(LONG_ENOUGH);
    expect(run).not.toHaveBeenCalled();
  });

  it.each([{ button: 2 }, { isPrimary: false }])('a press that is not the main one (%o) holds nothing', async (over) => {
    await pointer('pointerdown', over);
    await pass(LONG_ENOUGH);
    expect(seen('venue-close-holding')).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: a slow answer that ends the hold with words about a Confirm nobody sees.
  it('a slow last look at the price keeps the hold going', async () => {
    await pointer('pointerdown');
    await pass(400);
    const answer = await bestPrices();
    let arrives = () => {};
    bestPrices.mockImplementation(() => new Promise((resolve) => (arrives = () => resolve(answer))));
    await pass(5_000);
    expect(run).not.toHaveBeenCalled();
    expect(seen('venue-close-refused')).toBeNull();
    expect(seen('venue-close-holding')).not.toBeNull();
    arrives();
    await pass(100);
    expect(run).toHaveBeenCalledTimes(1);
  });

  // Catches: an order sent at a price worse than the one that was on the screen while it was held.
  it('opens the review at the new worst price when the price moves past the one shown, and says why', async () => {
    await pointer('pointerdown');
    await pass(400);
    expect(seen('venue-close-holding')?.dataset.worst).toBe('59691');
    now.bid = '59690';
    await pass(LONG_ENOUGH);
    expect(run).not.toHaveBeenCalled();
    expect(seen('send-review-changed')?.textContent).toBe('The price moved past 59,691 while you held, so nothing was sent.');
    expect(seen('venue-close-review')?.querySelector('[data-line="worst-price"]')?.getAttribute('data-value')).toBe('59392');
    await release();
    await pass(LONG_ENOUGH);
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: a hold sent on a size that is no longer held; only a person can say whether the new one is meant.
  it('a position that changed meanwhile opens the review instead', async () => {
    await pointer('pointerdown');
    await pass(400);
    now.positions = [{ ...long, size: '0.1' }];
    await pass(LONG_ENOUGH);
    expect(run).not.toHaveBeenCalled();
    expect(seen('venue-close-review')?.querySelector('[data-line="close-size"]')?.getAttribute('data-value')).toBe('0.1');
    await release();
    await pass(LONG_ENOUGH);
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: a hold that goes on when what it would cost, or where the price is now, could not be read.
  it('fees that could not be read send nothing, and the row sends nobody after a request that never was', async () => {
    preview.mockResolvedValue(authoredRefusal('uncertain', { key: 'connectionUncertain' }));
    await pointer('pointerdown');
    await pass(LONG_ENOUGH);
    await release();
    expect(run).not.toHaveBeenCalled();
    expect(seen('venue-close-refused')?.textContent).toBe(
      'The venue’s prices could not be read, so nothing was sent. Try again in a moment.',
    );
  });

  it('a price that could not be read again just before it is sent sends nothing', async () => {
    await pointer('pointerdown');
    await pass(400);
    expect(seen('venue-close-holding')).not.toBeNull();
    bestPrices.mockResolvedValue({ ok: false, reason: 'unreachable', message: 'TEST no answer' });
    await pass(LONG_ENOUGH);
    await release();
    expect(run).not.toHaveBeenCalled();
    expect(seen('venue-close-refused')?.textContent).toBe('The price could not be read while you held, so nothing was sent.');
  });

  const DONE = { status: 'filled', amount: '0.125', filled: '0.125' };

  // Catches: "Not known" said of a close the exchange has already filled, so that somebody closes half a second time.
  it.each([
    ['the row', DONE],
    ['the next press', null],
  ])('a close that was filled after all, as %s found out, is never unknown again', async (by, atFirst) => {
    run.mockImplementation(answers({ kind: 'unknown', clientOrderId: '0xc', nonce: '1' }));
    const says = () => seen('venue-close-outcome')?.textContent;
    now.order = atFirst;
    await percent('50');
    await pointer('pointerdown');
    await pass(LONG_ENOUGH);
    await release();
    expect(says()).toContain(by === 'the row' ? 'Filled on the venue.' : 'Not known');
    now.order = DONE;
    await pointer('pointerdown');
    await pass(600);
    await release();
    expect(host.textContent).not.toContain('Not known');
    const cancel = [...document.querySelectorAll('button')].find((one) => one.textContent === 'Cancel');
    await act(async () => cancel?.click());
    await pass(5_000);
    expect(says()).toBe('Close of 0.125 BTC: Filled on the venue.');
  });

  // Catches: a first half that the venue has filled, called "Not known" again in the moment the second one is answered, so that somebody halves
  // a third time. React draws in several steps there, so every step is looked at.
  it('the answer to a second half never makes the first one unknown again', async () => {
    run.mockImplementation(answers({ kind: 'unknown', clientOrderId: '0xc', nonce: '1' }));
    now.order = DONE;
    await percent('50');
    await pointer('pointerdown');
    await pass(LONG_ENOUGH);
    await release();
    expect(seen('venue-close-outcome')?.textContent).toContain('Filled on the venue.');
    let arrives = () => {};
    run.mockImplementation(answers(new Promise((resolve) => (arrives = () => resolve(FILLED)))));
    await pointer('pointerdown');
    await pass(LONG_ENOUGH);
    await release();
    expect(run).toHaveBeenCalledTimes(2);
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const said = new Set<string>();
    env.IS_REACT_ACT_ENVIRONMENT = false;
    arrives();
    for (let step = 0; step < 200; step++) {
      await (step % 20 === 19 ? new Promise((resolve) => nextTurn(resolve)) : Promise.resolve());
      said.add(seen('venue-close-outcome')?.textContent ?? '');
    }
    env.IS_REACT_ACT_ENVIRONMENT = true;
    expect([...said].filter((words) => words.includes('Not known'))).toEqual([]);
    expect(run).toHaveBeenCalledTimes(2);
  });

  /** The desk's own way to send, on a service whose answers can be kept back: what became of an order, and what is to be signed. */
  function ownSender() {
    const box = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (name: string) => box.get(name) ?? null,
      setItem: (name: string, value: string) => void box.set(name, value),
      removeItem: (name: string) => void box.delete(name),
      key: (at: number) => [...box.keys()][at] ?? null,
      get length() {
        return box.size;
      },
    });
    const TYPED = { domain: { name: 'TEST' }, types: {}, primaryType: 'Order', message: {} };
    const road = { read: Promise.resolve(), prepare: Promise.resolve(), answerLost: false };
    /** Our service holds the market for an order from the moment it is ready, and refuses every other one meanwhile. */
    let holder: string | null = null;
    const submit = vi.fn(async (actionKey: string) => {
      holder = null;
      if (road.answerLost) return { ok: false, reason: 'uncertain', message: 'the connection was cut' };
      const outcome = { definite: true, accepted: true, venueRef: null, order: DONE, asOf: ASOF };
      return { ok: true, data: { actionKey, outcome, readBack: null } };
    });
    const release = async (actionKey: string) => {
      if (holder === actionKey) holder = null;
      return { ok: true, data: { state: 'free' } };
    };
    const prepare = async ({ intent, signer }: { intent: { clientOrderKey: string }; signer: unknown }) => {
      await road.prepare;
      if (holder !== null) return { ok: false, reason: 'error', code: 'trade.venue_market_busy', message: 'still waiting for its answer' };
      holder = intent.clientOrderKey;
      const prepared = { venueId: 'hl', signer, nonce: '7', venueClientOrderId: '0xnew', typedData: TYPED, digest: '0xcd' };
      return { ok: true, data: { actionKey: intent.clientOrderKey, prepared, reused: false, signed: false, lastOutcome: null } };
    };
    const orderByClientId = () => road.read.then(() => listed(now.order));
    const venue = partial<VenueApi>({ ...api, prepare, submit, release, orderByClientId } as never);
    const say = (words: string, about?: { market: string; time: string }) => [words, about?.market, about?.time].join('|');
    const acting = partial<Acting>({
      owner: OWNER,
      venue,
      say,
      sign: async () => ({ status: 'signed', signature: '0xsig' }),
      connect: async () => ({ ok: true }),
      session: () => null,
    } as never);
    const memory = deskMemory(() => ({ owner: OWNER, api: { call: vi.fn() }, venue, say }));
    run.mockImplementation(createVenueActions(() => acting, memory).run);
    return { road, submit };
  }

  // Catches: a button that is full, over "Sending the close.", while the desk refuses the close and nothing goes out.
  it('a close refused for one that was lost before a reload is refused before the button is full, with its day', async () => {
    const { road, submit } = ownSender();
    let answered = () => {};
    road.read = new Promise((resolve) => (answered = resolve));
    now.order = DONE;
    const since = Date.parse(ASOF) - 30 * 60 * 60_000;
    const sent = [{ by: 'order' as const, id: '0xbefore', key: 'before' }];
    holdBook(OWNER).put({ review: 'before', market: 'BTC-PERP', does: 'close', since, words: '', sent, asked: [], lost: true });
    await percent('50');
    await pointer('pointerdown');
    for (let step = 0; step < 30; step++) {
      await pass(100);
      if (step === 20) answered();
      expect(button().dataset.hold).not.toBe('sent');
      expect(seen('venue-close-sending')).toBeNull();
    }
    expect(seen('venue-close-outcome')?.textContent).toMatch(/Order arrived\|BTC-PERP\|2[12] Dec, \d\d:\d\d$/);
    await release();
    expect(submit).not.toHaveBeenCalled();
    await pointer('pointerdown');
    await pass(LONG_ENOUGH);
    await release();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  // Catches: an order that goes out after the button was let go, because the hold no longer listened while it was being prepared; and a next
  // hold that is refused because the one taken back still holds the market.
  it('let go while the close is still being prepared, it never goes out, and the next hold sends one', async () => {
    const { road, submit } = ownSender();
    let opens = () => {};
    road.prepare = new Promise((resolve) => (opens = resolve));
    await percent('50');
    await pointer('pointerdown');
    await pass(LONG_ENOUGH);
    expect(run).toHaveBeenCalledTimes(1);
    expect(seen('venue-close-holding')?.textContent).toContain('Let go to cancel.');
    await release();
    expect(seen('venue-close-let-go')).not.toBeNull();
    expect(button().disabled).toBe(false);
    await pointer('pointerdown');
    await pass(100);
    opens();
    await pass(LONG_ENOUGH);
    await release();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]![0]).toBe((run.mock.calls[1]![0] as { clientOrderKey: string }).clientOrderKey);
  });

  // Catches: a new position that can't be halved at the first try, because of a close that went out for the one before it; and one that is
  // halved while that close may still arrive, so that both go out of it.
  it.each([
    ['is known by now, so the next one in that market is halved at once', DONE, 'Close of 0.125 BTC: Filled on the venue.', 2],
    [
      'may still arrive, so the next one in that market waits for it',
      null,
      `Close of 0.125 BTC: Order unanswered|BTC-PERP|${clockTime(Date.parse(ASOF))}`,
      1,
    ],
  ])('a lost close of a position that is gone %s', async (_name, order, says, sent) => {
    const { road, submit } = ownSender();
    road.answerLost = true;
    await percent('50');
    await pointer('pointerdown');
    await pass(LONG_ENOUGH);
    await release();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(seen('venue-close-unanswered') ?? seen('venue-close-outcome')).not.toBeNull();

    // It is closed elsewhere, and this window hears of that when somebody asks for its review.
    now.positions = [];
    await click(0);
    await pass(LONG_ENOUGH);
    const confirm = [...document.querySelectorAll('button')].find((one) => one.textContent === 'Confirm close');
    await act(async () => confirm?.click());
    await pass(600);
    expect(document.body.textContent).toContain('This position is no longer open on this side, so nothing was sent.');
    act(() => root.unmount());

    // There is a new position.
    now.order = order;
    now.positions = [long];
    road.answerLost = false;
    root = createRoot(host);
    row();
    await percent('50');
    await pointer('pointerdown');
    await pass(LONG_ENOUGH);
    await release();
    expect(seen('venue-close-outcome')?.textContent).toBe(says);
    expect(submit).toHaveBeenCalledTimes(sent);
  });
});
