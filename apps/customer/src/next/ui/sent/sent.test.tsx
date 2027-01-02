// @vitest-environment happy-dom
/** What became of the orders that were just sent: the good ones leave, what went wrong stays, on the desk and on the phone. TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isHeld } from '../../base/renews.ts';
import { cell } from '../../live/cell.ts';
import type { Draft, Exit, Known, Market, Order, OrderRecord, Outcome, Plug, Position, Preview, Reviewed, Told, Who } from '../../plug.ts';
import { Engine, Shell } from '../desk/core.tsx';
import { SentReceipt } from '../desk/Review.tsx';
import { SentLine } from '../desk/SentLine.tsx';
import { Opens, type Any } from '../phone/opens.ts';
import { PhoneSent } from '../phone/sent.tsx';
import { countHand, goesSmall, ON_ITS_WAY } from './by-hand.ts';
import { sentOf, type Sent } from './sent.ts';

vi.mock('../desk/boxes/Boxes', () => ({
  useBench: () => ({ store: { read: () => ({ desk: { boxes: {} } }), show: () => {}, add: () => {} } }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() });
const LONG: Draft = {
  do: 'open',
  market: 'SOL-PERP',
  side: 'long',
  kind: 'market',
  size: { in: 'base', amount: '5' },
  leverage: '5',
  stop: '140',
  target: 'none',
};
const SOL: Partial<Position> = {
  market: 'SOL-PERP',
  side: 'long',
  size: '5',
  mark: '150',
  value: '750',
  entry: '150',
  leverage: '5',
  openedAt: 1,
  marginMode: 'cross',
  stop: null,
  target: null,
  guards: [],
  guardsRead: 'known',
};
const BTC: Partial<Position> = {
  ...SOL,
  market: 'BTC-PERP',
  stop: partial<Exit>({ trigger: '140', rest: '-50' }),
  guards: [{ orderId: 'TEST', kind: 'stop', trigger: '140', covers: '5', state: 'armed', rests: 'exchange' }],
};
const filled = (size: string, isProtected = true): Outcome =>
  partial<Extract<Outcome, { result: 'accepted' }>>({
    result: 'accepted',
    filled: size,
    price: '150',
    orders: [`TEST ${size}`],
    protected: isProtected,
  });
const NO: Outcome = { result: 'refused', code: 'TEST.no', words: 'TEST margin is short.' };

let plug: Plug, root: Root, box: HTMLElement, scope: ReturnType<typeof cell<string | null>>, opened: Any[];
const review = vi.fn(),
  popup = vi.fn();
let orders: ReturnType<typeof cell<readonly Order[]>>,
  became: ReturnType<typeof cell<readonly Told[]>>,
  positions: ReturnType<typeof cell<readonly Position[]>>,
  records: ReturnType<typeof cell<readonly OrderRecord[]>>;
const render = (phone = false) =>
  act(async () =>
    root.render(
      phone ? (
        <Opens.Provider value={(next) => void (next && opened.push(next))}>
          <PhoneSent part="judges" plug={plug} />
          <PhoneSent part="line" plug={plug} at={-1} />
        </Opens.Provider>
      ) : (
        <Engine.Provider value={plug}>
          <Shell.Provider value={{ review, popup, tell: () => {}, market: 'SOL-PERP' } as never}>
            <SentLine />
          </Shell.Provider>
        </Engine.Provider>
      ),
    ),
  );
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2027-01-02T00:00:00Z'), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  window.innerWidth = 5120;
  localStorage.clear();
  opened = [];
  review.mockClear();
  popup.mockClear();
  scope = cell<string | null>(known('TEST one'));
  became = cell<readonly Told[]>(known([]));
  orders = cell<readonly Order[]>(known([]));
  records = cell<readonly OrderRecord[]>();
  positions = cell<readonly Position[]>(known([partial<Position>(SOL)]));
  const shelves = new Map<string, unknown>();
  plug = partial<Plug>({
    mode: 'test',
    noticeScope: scope,
    who: cell<Who>(known(partial<Who>({ as: 'person', name: 'TEST', blocked: null }))),
    markets: cell<readonly Market[]>(
      known([
        ...['SOL', 'BTC'].map((base) => partial<Market>({ id: `${base}-PERP`, base, quote: 'USDC', kind: 'perp', sizeStep: '0.01' })),
      ]),
    ),
    positions,
    orders,
    records,
    holds: cell(known([])),
    became,
    quote: () => cell(),
    send: vi.fn(),
    kept: (<T,>(name: string, first: T) => {
      if (!shelves.has(name)) {
        const one = cell<T>(known(first));
        shelves.set(name, { read: one.read, watch: one.watch, set: (to: T) => one.set(known(to)) });
      }
      return shelves.get(name);
    }) as Plug['kept'],
  });
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.useRealTimers();
});
const pass = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
let nth = 0;
/** One went out, and its answer came. */
const goes = (out: Outcome, draft: Draft = LONG, preview = partial<Preview>({ size: '5', effect: 'opens', problems: [] })) =>
  act(async () => {
    positions.set(known([partial<Position>(SOL), partial<Position>(BTC)]));
    sentOf(plug).add({
      id: `press ${++nth}`,
      scope: 'TEST one',
      sealed: partial<Reviewed>({
        id: `press ${nth}`,
        draft,
        words: 'TEST',
        until: 0,
        preview,
      }),
      out,
      since: Date.now() - 50,
      heard: Date.now(),
    });
  });
const IN_BTC = { ...LONG, market: 'BTC-PERP' } as Draft;
const all = () => [...box.querySelectorAll<HTMLElement>('.sentOne, .p-sent')].map((one) => one.textContent!);
const wrong = () => [...box.querySelectorAll<HTMLElement>('[role=alert]')].map((one) => one.textContent!);
const press = (words: string | RegExp) =>
  act(async () =>
    [...box.querySelectorAll('button')]
      .find((one) => (typeof words === 'string' ? one.textContent === words : words.test(one.getAttribute('aria-label') ?? '')))!
      .click(),
  );

/** A refusal, a part fill, an answer that got lost and a trade whose stop isn't there. */
async function fourWrong() {
  await goes(NO);
  await goes(filled('2'), IN_BTC);
  await goes({ result: 'unanswered', words: 'TEST', presses: ['TEST'] });
  await goes(filled('5', false));
  await pass(6_000);
}

// Catches: what went wrong gone because something else was sent after it, or because nobody looked for a while.
it.each([
  ['the desk', false],
  ['the phone', true],
] as const)('keeps on %s what went wrong, each with what to do, whatever is sent after it', async (_, phone) => {
  await render(phone);
  await fourWrong();
  const has = async () => {
    const words = wrong().join('\n');
    expect(words).toContain('SOL has no stop loss');
    expect(words).toContain('Set 140.00 again');
    expect(words).toContain('no answer from the exchange yet');
    expect(words).toContain('Don’t send it again.');
  };
  await has();
  // Another order into the same trade misses the same stop, which is said once.
  await goes(filled('5', false));
  await pass(6_000);
  expect(wrong().filter((one) => one.includes('SOL has no stop loss'))).toHaveLength(1);
  // On the phone the fourth is counted, and comes when one of these is gone.
  if (phone) expect(box.textContent).toContain('+1 more');
  else {
    expect(wrong().join('\n')).toContain('Bought 2 of 5 BTC at 150.00');
    expect(wrong().join('\n')).toContain('Buy 5 SOL: declined');
    expect(wrong().join('\n')).toContain('TEST margin is short.');
  }
  for (let i = 0; i < 10; i++) {
    await goes(filled('5'), IN_BTC);
    await pass(400);
  }
  await pass(3_600_000);
  await has();
  expect(wrong()).toHaveLength(phone ? 3 : 4);
  // Only somebody who has seen one takes it away, and only that one.
  for (let left = 4; left > 0; left--) {
    expect(wrong()).toHaveLength(Math.min(left, phone ? 3 : 4));
    await press(/^Dismiss: /);
  }
  expect(wrong()).toEqual([]);
});

// Catches: ten lines over each other after ten orders, or one of them that stays.
it.each([false, true])('says only the newest of ten good orders, and then nothing (phone: %s)', async (phone) => {
  await render(phone);
  for (let i = 0; i < 10; i++) {
    await goes(filled('5'), IN_BTC);
    expect(all()).toHaveLength(1);
    expect(all()[0]).toMatch(/^Bought 5 BTC at 150.00SL 140.00−\$50.00/);
  }
  await pass(5_000);
  expect(all()).toHaveLength(1);
  await pass(2_000);
  expect(all()).toEqual([]);
});

// Catches: the order of one account read by whoever is signed in after it.
it('shows nobody what another account sent', async () => {
  await render();
  await fourWrong();
  await act(async () => scope.set(known('TEST two')));
  expect(all()).toEqual([]);
  await act(async () => scope.set(known(null)));
  expect(all()).toEqual([]);
  await act(async () => scope.set(known('TEST one')));
  expect(wrong()).toHaveLength(4);
});

// Catches: a refusal or a part fill that a reload, or a phone that let go of the page, took away before anybody saw it.
it('still says after a reload what nobody has seen, without a stop that may be old', async () => {
  await render();
  await goes(NO);
  await goes(filled('2'), IN_BTC);
  await pass(6_000);
  // The same account on a page that was loaded anew: nothing but what the browser kept.
  plug = { ...plug };
  await render();
  expect(wrong().sort()).toEqual(['Bought 2 of 5 BTC at 150.003 not filled×', 'Buy 5 SOL: declinedTEST margin is short.×']);
  await press(/^Dismiss: Buy/);
  expect(wrong()).toHaveLength(1);
  plug = { ...plug };
  await render();
  expect(wrong()).toEqual(['Bought 2 of 5 BTC at 150.003 not filled×']);
});

// Catches: a part fill whose missing stop hides that it was one, or that is gone after a reload.
it('says of a part fill without its stop both, and after a reload what didn’t fill', async () => {
  await render();
  await goes(filled('2', false));
  await pass(6_000);
  expect(wrong()).toEqual(['Bought 2 of 5 SOL at 150.00SOL has no stop loss3 not filledSet 140.00 again×']);
  plug = { ...plug };
  await render();
  expect(wrong()).toEqual(['Bought 2 of 5 SOL at 150.003 not filled×']);
});

// Catches: the open receipt of an order that filled turning back into "Unconfirmed" when its line leaves, so that somebody sends it again.
it('keeps the answer in a receipt that was opened while it was still waiting for one', async () => {
  await render();
  await goes(filled('5'), IN_BTC);
  const answeredOne = sentOf(plug).read().all.at(-1) as Sent,
    slow: Sent = { ...answeredOne, out: ON_ITS_WAY, waits: true };
  await act(async () => sentOf(plug).add(slow));
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ review, popup, tell: () => {}, market: 'SOL-PERP' } as never}>
          <SentLine />
          <SentReceipt sent={slow} close={() => {}} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  const receipt = () => document.querySelector('dialog')!.textContent!;
  expect(receipt()).toContain('Unconfirmed');
  await act(async () => sentOf(plug).add({ ...answeredOne, heard: Date.now() }));
  for (const left of [1, 0]) {
    expect(all()).toHaveLength(left);
    expect(receipt()).toContain('Order filled');
    expect(receipt()).not.toContain('Unconfirmed');
    await pass(7_000);
  }
});

// Catches: the trade of another account, or its missing stop, read as what became of this order because somebody switched while its receipt was open.
it('shows an opened receipt only in the account that sent the order', async () => {
  await render();
  await goes(filled('5'), IN_BTC);
  const one = sentOf(plug).read().all.at(-1) as Sent;
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ review, popup, tell: () => {}, market: 'SOL-PERP' } as never}>
          <SentLine />
          <SentReceipt sent={one} close={() => {}} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  const receipt = () => document.querySelector('dialog')!.textContent!;
  expect(receipt()).toContain('Order filled');
  // The other one has such a trade too, without a stop.
  await act(async () => {
    scope.set(known('TEST two'));
    positions.set(known([partial<Position>({ ...BTC, stop: null, guards: [] })]));
  });
  expect(receipt()).toContain('Switch back to the account that placed this order to see its receipt.');
  expect(receipt()).not.toMatch(/Order filled|no stop loss|140/);
  await act(async () => scope.set(known(null)));
  expect(receipt()).not.toMatch(/no stop loss|Closed since/);
  await act(async () => {
    scope.set(known('TEST one'));
    positions.set(known([partial<Position>(BTC)]));
  });
  expect(receipt()).toContain('Order filled');
});

// Catches: a page over the phone that goes on saying "no answer yet" after the order filled.
it('opens no page on the phone of an order that still waits for its answer', async () => {
  await render(true);
  await goes(filled('5'), IN_BTC);
  const one = sentOf(plug).read().all.at(-1)!;
  await act(async () => sentOf(plug).add({ ...one, id: 'slow', out: ON_ITS_WAY, waits: true } as typeof one));
  expect(all().join()).toContain('sent, waiting for the exchange…');
  const words = () => box.querySelector('[role=status] .p-words')!;
  expect(words().tagName).toBe('SPAN');
  await act(async () => sentOf(plug).add({ ...one, id: 'slow', out: filled('5'), heard: Date.now() } as typeof one));
  expect(words().tagName).toBe('BUTTON');
  expect(opened).toEqual([]);
});

// Catches: a waiting order said to be protected by the stop of the trade that is already open. That stop is gone once it fired, and the order fills bare.
it('names a stop beside a waiting order only when that order brings it', async () => {
  await render();
  const waits = partial<Order>({ id: 'TEST 0', market: 'BTC-PERP', role: 'entry', side: 'buy', size: '5', filled: '0', price: '130' }),
    adds = { ...IN_BTC, kind: 'limit', price: '130' } as Draft,
    preview = partial<Preview>({ size: '5', effect: 'adds', problems: [], exits: { stop: '140', target: null } });
  await act(async () => orders.set(known([waits])));
  await goes(filled('0', false), { ...adds, stop: 'none' } as Draft, preview);
  expect(all().join()).toContain('at 130');
  expect(all().join()).not.toContain('SL 140');
  expect(all().join()).toContain('No SL on this order');
  await goes(filled('0', false), { ...adds, stop: 'none' } as Draft, {
    ...preview,
    cover: { stop: '140', adds: '5', was: 'all', taken: false },
  });
  expect(all().join()).not.toContain('SL 140');
  await goes(filled('0', false), { ...adds, stop: 'none' } as Draft, {
    ...preview,
    cover: { stop: '141', adds: '5', was: 'all', taken: true },
  });
  expect(all().join()).toContain('SL 141');
  await goes(filled('0', false), { ...adds, stop: '125' } as Draft, preview);
  expect(all().join()).toContain('SL 125');
});

// Catches: an order that still waits at the exchange called gone, because one look at the list failed, so that somebody sends it twice.
it('calls an order gone only when the list of open orders was read without it', async () => {
  await render();
  const waits = partial<Order>({ id: 'TEST 0', market: 'SOL-PERP', role: 'entry', side: 'buy', size: '5', filled: '0', price: '140' });
  await act(async () => orders.set(known([waits])));
  await goes(filled('0', false), { ...LONG, kind: 'limit', price: '140', stop: '130' } as Draft);
  await act(async () => orders.set({ is: 'old', value: [waits], at: Date.now(), why: 'TEST' } as Known<readonly Order[]>));
  await pass(5_500);
  expect(wrong().join()).toContain('Open orders can’t be read right now.');
  expect(wrong().join()).not.toContain('any more');
  await act(async () => orders.set(known([])));
  await pass(5_500);
  expect(wrong().join()).toContain('It isn’t in Open orders any more.');
});

/** TEST: an order that waited, and their own cancel of it. */
const WAITED = { ...LONG, kind: 'limit', price: '140', stop: 'none' } as Draft;
const cancels = () =>
  goes(partial<Extract<Outcome, { result: 'accepted' }>>({ result: 'accepted', filled: '0', orders: [] }), {
    do: 'cancel',
    orders: ['TEST 0'],
  });
const listed = (some: Partial<OrderRecord>) =>
  records.set(known([partial<OrderRecord>({ id: 'TEST 0', market: 'SOL-PERP', side: 'buy', did: null, size: '0', price: null, ...some })]));

// Catches: a red "fill unconfirmed" for an order that its owner has just cancelled (#23510).
it.each([false, true])('an order that they cancelled themselves is no alarm (phone: %s)', async (phone) => {
  await render(phone);
  const waits = partial<Order>({ id: 'TEST 0', market: 'SOL-PERP', role: 'entry', side: 'buy', size: '5', filled: '0', price: '140' });
  await act(async () => orders.set(known([waits])));
  await goes(filled('0', false), WAITED);
  await act(async () => orders.set(known([waits])));
  await pass(1_000);
  await cancels();
  await act(async () => orders.set(known([])));
  expect(wrong()).toEqual([]);
  // The line of the cancel has gone by then, and the exchange still hasn't said what became of the order.
  await pass(20_000);
  expect(wrong()).toEqual([]);
  expect(all().join()).toContain('Cancelled: Buy 5 SOL at 140.00');
  await act(async () => listed({ state: 'cancelled' }));
  await pass(7_000);
  expect(all()).toEqual([]);
});
// Catches: a red line in the moment between the order leaving the list and the answer to its cancel, and a question that is never asked again.
it('an order that has just left the list is looked up first, and is an alarm when nobody says what became of it', async () => {
  await render();
  const waits = partial<Order>({ id: 'TEST 0', market: 'SOL-PERP', role: 'entry', side: 'buy', size: '5', filled: '0', price: '140' });
  await goes(filled('0', false), WAITED);
  await act(async () => orders.set(known([waits])));
  await pass(5_500);
  await act(async () => orders.set(known([])));
  expect(wrong()).toEqual([]);
  expect(all().join()).toContain('checking the fill…');
  await pass(5_500);
  expect(wrong().join()).toContain('fill unconfirmed');
});
// Catches: a new order called cancelled while it waits at the exchange, because all the ones before it were cancelled a moment ago, so that it is sent twice.
it('"Cancel all" says nothing about an order that was placed after it', async () => {
  await render();
  await goes(partial<Extract<Outcome, { result: 'accepted' }>>({ result: 'accepted', filled: '0', orders: [] }), {
    do: 'cancel',
    orders: 'all',
  });
  await pass(1_000);
  const waits = partial<Order>({ id: 'TEST 0', market: 'SOL-PERP', role: 'entry', side: 'buy', size: '5', filled: '0', price: '140' });
  await goes(filled('0', false), WAITED);
  expect(all().join()).toContain('Placed: Buy 5 SOL at 140.00');
  await act(async () => orders.set(known([waits])));
  expect(all().join()).toContain('Placed: Buy 5 SOL at 140.00');
  await pass(5_500);
  await act(async () => orders.set(known([])));
  // Nobody here cancelled this one, so what became of it is still a question.
  await pass(5_500);
  expect(all().join()).not.toContain('Cancelled: Buy');
  expect(wrong().join()).toContain('fill unconfirmed');
});
it('"Cancel all" takes the order that was there before it, and not while the exchange still lists it', async () => {
  await render();
  const waits = partial<Order>({ id: 'TEST 0', market: 'SOL-PERP', role: 'entry', side: 'buy', size: '5', filled: '0', price: '140' });
  await goes(filled('0', false), WAITED);
  await act(async () => orders.set(known([waits])));
  await pass(1_000);
  await goes(partial<Extract<Outcome, { result: 'accepted' }>>({ result: 'accepted', filled: '0', orders: [] }), {
    do: 'cancel',
    orders: 'all',
  });
  expect(all().join()).not.toContain('Cancelled: Buy');
  await act(async () => orders.set(known([])));
  await pass(20_000);
  expect(wrong()).toEqual([]);
});
// Catches: a part that filled just before the cancel, gone from the screen together with the order.
it('what filled before their cancel is still said', async () => {
  await render();
  await goes(filled('0', false), WAITED);
  await cancels();
  await act(async () => orders.set(known([])));
  await act(async () => listed({ did: 'opened', size: '2', price: '140', state: 'cancelled' }));
  await pass(20_000);
  expect(wrong().join()).toContain('Bought 2 of 5 SOL at 140.00');
});
// Catches: an order that the exchange took away by itself, called theirs and gone after seconds.
it('an order that the exchange cancelled stays until they have seen it, with the reason', async () => {
  await render();
  await goes(filled('0', false), WAITED);
  await act(async () => orders.set(known([])));
  await act(async () => listed({ state: 'cancelled', why: 'there wasn’t enough free money for it' }));
  await pass(60_000);
  expect(wrong().join()).toContain('Cancelled: Buy 5 SOL at 140.00');
  expect(wrong().join()).toContain('there wasn’t enough free money for it.');
  expect(wrong().join()).not.toContain('unconfirmed');
});

// Catches: "3 still waits" read after a reload, when that rest has filled or is cancelled, so that somebody buys it again.
it('keeps nothing over a reload that can still change', async () => {
  await render();
  const rest = partial<Order>({ id: 'TEST 2', market: 'SOL-PERP', role: 'entry', side: 'buy', size: '5', filled: '2', price: '150' });
  await act(async () => orders.set(known([rest])));
  await goes(filled('2'), { ...LONG, kind: 'limit', price: '150' } as Draft);
  await act(async () => orders.set(known([rest])));
  await pass(6_000);
  expect(wrong().join()).toContain('3 still waits at 150.00');
  await act(async () => orders.set(known([])));
  plug = { ...plug };
  await render();
  expect(wrong()).toEqual([]);
});

// Catches: the refusal of one wallet shown, and taken away, at another one of the same person after a reload.
it('keeps what nobody has seen for the account that sent it alone', async () => {
  await render();
  await goes(filled('2'), IN_BTC);
  await pass(6_000);
  scope.set(known('TEST two'));
  plug = { ...plug };
  await render();
  expect(wrong()).toEqual([]);
  await act(async () => scope.set(known('TEST one')));
  expect(wrong()).toEqual(['Bought 2 of 5 BTC at 150.003 not filled×']);
});

// Catches: several orders in one, filled and open without a stop, told as a good answer that leaves by itself.
it('says that a ladder which filled has no stop, and keeps saying it', async () => {
  await render();
  const LADDER: Draft = {
    do: 'ladder',
    market: 'SOL-PERP',
    side: 'long',
    count: 3,
    from: '150',
    to: '140',
    size: LONG.size,
    leverage: '5',
    stop: '130',
    target: 'none',
  };
  const parts = [1, 2, 3].map((n) => ({ press: `TEST ${n}`, market: 'SOL-PERP', state: 'done' as const, words: 'TEST', placed: true }));
  await goes({ ...filled('2', false), parts } as Outcome, LADDER);
  await pass(60_000);
  expect(wrong()).toHaveLength(1);
  expect(wrong()[0]).toContain('SOL has no stop loss');
  expect(wrong()[0]).toContain('All 3 orders are in');
  await press('Set 130.00 again');
  expect(review).toHaveBeenCalledExactlyOnceWith({ do: 'protect', market: 'SOL-PERP', stop: '130', target: 'keep' });
});

// Catches: "no answer yet" that stands on after the answer came.
it('turns a lost answer into what really became of it', async () => {
  await render();
  await goes({ result: 'unanswered', words: 'TEST', presses: ['mine'] });
  await act(async () =>
    became.set(known([{ market: 'SOL-PERP', at: Date.now(), review: 'mine', words: 'It never reached the exchange.', reached: false }])),
  );
  expect(wrong()).toHaveLength(1);
  expect(wrong()[0]).toContain('It never reached the exchange.');
  await press('Review again');
  expect(review).toHaveBeenCalledExactlyOnceWith(LONG);
  expect(wrong()).toEqual([]);
});

// Catches: a stop asked for again whose line goes before it stands.
it('asks for the missing stop again at the same price, and says so until it stands', async () => {
  await render();
  await goes(filled('5', false));
  await pass(6_000);
  await press('Set 140.00 again');
  expect(review).toHaveBeenCalledExactlyOnceWith({ do: 'protect', market: 'SOL-PERP', stop: '140', target: 'keep' });
  expect(wrong()).toHaveLength(1);
});

// Catches: a newcomer who never sees a receipt, or one that nobody hears of because no line stands.
it('opens the first receipt whole, and after that only what is still being asked about', async () => {
  expect(goesSmall(plug, LONG, NO)).toBe(false);
  await render();
  const done = filled('5');
  expect(goesSmall(plug, LONG, done)).toBe(false);
  expect(goesSmall(plug, LONG, NO)).toBe(true);
  countHand(plug, LONG, done);
  expect(goesSmall(plug, LONG, done)).toBe(true);
  expect(goesSmall(plug, LONG, { result: 'refused', code: 'next.price_moved', words: 'TEST' })).toBe(false);
  expect(goesSmall(plug, { do: 'close all' } as Draft, done)).toBe(false);
  // Catches: "Walk away" that ends without "You can go", because its window closes like that of any order.
  expect(goesSmall(plug, { do: 'leave', orders: ['a'], stops: [] } as Draft, done)).toBe(false);
});

// Catches: an offer that comes back after a no, comes too early, or switches it on by itself.
it('offers one-click trading once, after ten orders by hand', async () => {
  await render();
  const offer = () => box.textContent!.includes('One press sends a limit order up to $10,000, without its review.');
  for (let i = 0; i < 9; i++) await act(async () => countHand(plug, LONG, filled('5')));
  await act(async () => countHand(plug, LONG, NO));
  expect(offer()).toBe(false);
  await act(async () => countHand(plug, LONG, filled('5')));
  expect(offer()).toBe(true);
  await press('No');
  expect(offer()).toBe(false);
  expect(box.textContent).toContain('It is in Desk settings and in Search.');
  expect(popup).not.toHaveBeenCalled();
  for (let i = 0; i < 20; i++) await act(async () => countHand(plug, LONG, filled('5')));
  await pass(60_000);
  expect(box.textContent).toBe('');
});

// Catches: a page that loads itself anew in the night, and takes the lost answer or the missing stop that nobody has read with it.
it('keeps the page from loading itself anew while a line stands that nobody has read', async () => {
  await render();
  expect(isHeld()).toBe(false);
  await goes(NO, IN_BTC);
  expect(isHeld()).toBe(true);
});
