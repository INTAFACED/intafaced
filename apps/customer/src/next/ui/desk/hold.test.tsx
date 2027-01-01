// @vitest-environment happy-dom
/** Holding Close or Half on a position's row, at an exchange that takes its time. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Draft, Known, Live, Outcome, Plug, Position, Reviewed, Underway } from '../../plug';
import { openVeil } from '../../base/veil';
import { Engine, Shell } from './core';
import { RowExit, type RowHold } from './parts/RowExit';
import { Review } from './Review';

vi.mock('./parts/Exposure', () => ({ Exposure: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T, is: 'known' | 'old' = 'known'): Live<T> => {
  const known: Known<T> = { is, value, at: 0 };
  return { read: () => known, watch: () => () => {} };
};
const position = partial<Position>({ market: 'ETH-PERP', side: 'long', size: '0.5', entry: '3000', openedAt: 1, guards: [] });
const sent: Draft[] = [];
const tell = vi.fn(),
  refused = vi.fn();
let answers: (reviewed: Reviewed, underway?: Underway) => Promise<Outcome>;
/** The exchange says nothing about an order until this is called. */
let speaks = () => {};
let silent = false;
/** What the person hasn't allowed yet. */
let missing: { words: string; start(): Promise<void> } | null = null;
let quote: Known<never> = { is: 'loading' };
/** Read again, and with less known: that is what a slow exchange does to the page. */
let now: Live<readonly Position[]>;
const plug = partial<Plug>({
  mode: 'test',
  account: live({}) as never,
  orders: live([]),
  markets: live([]),
  holds: live([]),
  who: live({ as: 'person', name: null, blocked: null }) as never,
  quote: () => ({ read: () => quote, watch: () => () => {} }),
  async review(draft) {
    if (silent) await new Promise<void>((go) => (speaks = go));
    if (missing) return { refused: 'next.fee_not_allowed', words: 'Agree to the INTAFACED fee first.', next: missing };
    const all = draft.do === 'close' && draft.share === '1';
    const free = { equity: '1000', free: '900', marginUsed: '100' };
    return {
      id: 'one',
      draft,
      words: 'TEST',
      until: Date.now() + 30_000,
      preview: {
        size: all ? '0.5' : '0.25',
        effect: all ? 'closes' : 'shrinks',
        problems: [],
        price: '3000',
        worst: '2985',
        fee: '0.3',
        liquidation: { before: null, after: null },
        before: free,
        after: free,
      },
    } as never;
  },
  send(reviewed, underway) {
    sent.push(reviewed.draft);
    return answers(reviewed, underway);
  },
});
Object.defineProperty(plug, 'positions', { get: () => now });

function Desk() {
  const [open, show] = useState<{ draft: Draft; hold?: RowHold | undefined } | null>(null);
  const shell = { review: (draft: Draft, hold?: RowHold) => show({ draft, hold }), tell, market: 'ETH-PERP' };
  return (
    <Engine.Provider value={plug}>
      <Shell.Provider value={shell as never}>
        <RowExit position={position} share="0.5" />
        <RowExit position={position} share="1" />
        {open && <Review draft={open.draft} hold={open.hold} close={() => show(null)} accepted={() => {}} refused={refused} />}
      </Shell.Provider>
    </Engine.Provider>
  );
}
let root: Root;
beforeEach(async () => {
  vi.useFakeTimers({
    now: 1_000_000,
    toFake: [
      'Date',
      'performance',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'requestAnimationFrame',
      'cancelAnimationFrame',
    ],
  });
  localStorage.clear();
  sent.length = 0;
  silent = false;
  quote = { is: 'loading' };
  missing = null;
  tell.mockClear();
  refused.mockClear();
  now = live([{ ...position, openedAt: null }], 'old');
  answers = async () => ({ result: 'accepted', filled: '0.25', price: '3000', orders: ['a'], protected: false });
  Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 40, 20);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(<Desk />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});
/** In small steps, because the page only draws between them. */
const pass = async (ms: number) => {
  for (let gone = 0; gone < ms; gone += 50) await act(async () => vi.advanceTimersByTimeAsync(50));
};
const button = (words: string) => [...document.querySelectorAll('button')].find((b) => b.textContent!.startsWith(words))!;
const hand = (type: string, over: PointerEventInit = {}, on: EventTarget = window) =>
  act(
    async () =>
      void on.dispatchEvent(
        new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1, buttons: 1, clientX: 5, clientY: 5, ...over }),
      ),
  );
const said = () => document.querySelector('dialog')?.textContent ?? '';

test.each(['Half', 'Close'])('%s goes out once while the hand stays, however long the exchange takes', async (words) => {
  silent = true;
  await hand('pointerdown', {}, button(words));
  await pass(9_000);
  expect(said()).toContain('This takes longer than usual. Keep holding');
  await pass(5_000);
  expect(sent).toEqual([]);
  speaks();
  await pass(2_000);
  await hand('pointerup');
  await pass(8_000);
  expect(sent).toEqual([{ do: 'close', kind: 'market', market: 'ETH-PERP', share: words === 'Half' ? '0.5' : '1' }]);
});

test.each([
  ['letting go', 'pointerup', {}],
  ['sliding off the button', 'pointermove', { clientX: 60 }],
])('%s while the exchange is still silent sends nothing', async (_, type, over) => {
  silent = true;
  await hand('pointerdown', {}, button('Close'));
  await pass(7_000);
  await hand(type, over);
  await pass(2_000);
  speaks();
  await pass(10_000);
  expect(said()).toContain('Confirm close position');
  expect(sent).toEqual([]);
});

test('a send says where it is, and Escape is always answered', async () => {
  answers = (_, underway) =>
    new Promise((resolve) =>
      underway!.stop.addEventListener('abort', () =>
        resolve({ result: 'refused', code: 'next.stopped', words: 'Stopped. Nothing was sent.' }),
      ),
    );
  const press = async () => {
    await act(async () => button('Close').click());
    await pass(1_000);
    await act(async () => button('Confirm').click());
    await pass(8_300);
  };
  const escape = () => act(async () => void document.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })));
  await press();
  expect(said()).toContain('Nothing is sent yet, Esc stops it · 8s');
  await escape();
  await pass(100);
  expect(document.querySelector('dialog')).toBeNull();
  expect(tell).toHaveBeenCalledWith('Stopped. Nothing was sent.', true);
  // What was typed for it is still unsent, so the desk hears of it.
  expect(refused.mock.calls).toEqual([[sent[0], 'one']]);

  answers = (_, underway) => {
    underway!.left();
    return new Promise(() => {});
  };
  await press();
  expect(said()).toContain('Sent. Waiting for the exchange · 8s');
  await escape();
  expect(said()).toContain('Already on its way, so it can’t be stopped');
  expect(sent).toHaveLength(2);
  expect(refused).toHaveBeenCalledTimes(1);
});

// Catches: an unsent order that stays out of reach after the exchange said no to it.
test('a no of the exchange is told to the desk, and a yes isn’t told as a no', async () => {
  const press = async () => {
    await act(async () => button('Close').click());
    await pass(1_000);
    await act(async () => button('Confirm').click());
    await pass(1_000);
  };
  await press();
  expect(sent).toHaveLength(1);
  expect(refused).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(<Desk />));
  answers = async () => ({ result: 'refused', code: 'TEST.no', words: 'TEST no' });
  await press();
  expect(refused.mock.calls).toEqual([[sent[1], 'one']]);
});

// Catches: what became of an earlier order used up by a press that was let go early, before anybody could read it.
test('Half asks nothing ahead while there is news of an earlier order, and a click then shows it', async () => {
  const words = 'TEST Your order did reach the exchange.',
    asks = vi.spyOn(plug, 'review');
  try {
    await hand('pointerdown', {}, button('Half'));
    await hand('pointermove', { clientX: 60 });
    expect(asks).toHaveBeenCalledTimes(1);
    Object.assign(plug, { told: live([{ market: 'ETH-PERP', at: 0, words, reached: true }]) });
    await hand('pointerdown', {}, button('Half'));
    await hand('pointermove', { clientX: 60 });
    await pass(1_000);
    expect(asks).toHaveBeenCalledTimes(1);
    asks.mockResolvedValueOnce({ refused: 'next.arrived', words });
    await hand('pointerdown', {}, button('Half'));
    await hand('pointerup');
    await act(async () => button('Half').click());
    await pass(10_000);
    expect(said()).toContain(words);
    expect(asks).toHaveBeenCalledTimes(2);
  } finally {
    asks.mockRestore();
    Object.assign(plug, { told: undefined });
  }
});

/** A press on whatever lies under the window: the browser gives it to the window itself. */
const pressBeside = async () => {
  const dialog = document.querySelector('dialog')!;
  await hand('pointerdown', { clientX: 500 }, dialog);
  await act(async () => void dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 500, clientY: 5 })));
  await pass(100);
};
// Catches: a review thrown away by a press beside it, a refusal nobody has read, and a finished receipt that keeps the whole desk shut.
test('a press beside the window puts only a finished receipt away', async () => {
  const review = async () => {
    await act(async () => button('Half').click());
    await pass(1_000);
  };
  const confirm = async () => {
    await act(async () => button('Confirm').click());
    await pass(500);
  };
  let answer: (out: Outcome) => void = () => {};
  answers = () => new Promise((go) => (answer = go));
  await review();
  // How long it is good is one piece, so that it stays on one line.
  expect(document.querySelector('.counts span')?.textContent).toMatch(/^Valid for \d+s$/);
  await pressBeside();
  expect(said()).toContain('Confirm close half');
  await confirm();
  await pressBeside();
  expect(said()).toContain('Sending…');
  // It began while the answer was still out, so it is no answer to the receipt.
  const dialog = document.querySelector('dialog')!;
  await hand('pointerdown', { clientX: 500 }, dialog);
  await act(async () => answer({ result: 'accepted', filled: '0.25', price: '3000', orders: ['a'], protected: false }));
  await act(async () => void dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 500, clientY: 5 })));
  expect(said()).toContain('Receipt');
  await pressBeside();
  expect(document.querySelector('dialog')).toBeNull();
  expect(sent).toHaveLength(1);

  for (const out of [
    { result: 'refused', code: 'next.no_price', words: 'TEST declined' },
    { result: 'unanswered', words: 'TEST no answer' },
    {
      result: 'accepted',
      filled: '0.25',
      price: '3000',
      orders: ['a'],
      protected: false,
      parts: [{ market: 'ETH-PERP', words: 'TEST the stop', state: 'unanswered' }],
    },
  ] as const) {
    answers = async () => out;
    await review();
    await confirm();
    await pressBeside();
    expect(document.querySelector('dialog'), out.result).not.toBeNull();
    await act(async () => root.render(<Desk key={out.result} />));
  }
});

// Catches: a receipt that says the order, its stop and the leverage once more as three answers, or that folds away the one that failed.
test.each(['done', 'unanswered'] as const)(
  'a filled order says once what it came to, and a part that failed stays open (%s)',
  async (state) => {
    quote = { is: 'known', value: {} as never, at: Date.now() };
    const buy = {
      do: 'open',
      kind: 'market',
      market: 'ETH-PERP',
      side: 'long',
      size: { in: 'base', amount: '0.25' },
      stop: 'none',
    } as never;
    answers = async () => ({
      result: 'accepted',
      filled: '0.25',
      price: '3000',
      orders: ['a'],
      protected: state === 'done',
      parts: [
        { market: 'ETH-PERP', words: 'TEST the order', state: 'done' },
        { market: 'ETH-PERP', words: 'TEST the stop', state },
      ],
    });
    await act(async () =>
      root.render(
        <Engine.Provider value={plug}>
          <Shell.Provider value={{ review: () => {}, popup: () => {}, tell, market: 'ETH-PERP' } as never}>
            <Review draft={buy} close={() => {}} accepted={() => {}} />
          </Shell.Provider>
        </Engine.Provider>,
      ),
    );
    await pass(1_000);
    await act(async () => button('Confirm').click());
    await pass(500);
    const receipt = document.querySelector('.receipt')!,
      folded = receipt.querySelector('details');
    if (state === 'done') expect(folded!.outerHTML).toMatch(/^<details><summary>Order details<.*TEST the order.*TEST the stop/);
    else expect(folded).toBeNull();
    expect(receipt.textContent).toContain('TEST the stop');
  },
);

// Catches: a first trade that ends at a sentence, with nothing to press but the way back.
test('what is still to be allowed is one press in the review, and then the same order stands there', async () => {
  let signs = () => {};
  const start = vi.fn(() => new Promise<void>((go) => (signs = go)));
  missing = { words: 'Agree to the fee', start };
  await act(async () => button('Half').click());
  await pass(1_000);
  expect(said()).toContain('Agree to the INTAFACED fee first.');
  await act(async () => button('Agree to the fee').click());
  await act(async () => button('Waiting for your wallet').click());
  expect(start).toHaveBeenCalledTimes(1);
  missing = null;
  await act(async () => signs());
  await pass(1_000);
  expect(said()).toContain('Confirm close half');
  expect(sent).toEqual([]);
});

// Catches: a press on Confirm that sent nothing and showed a new review as if it were the first.
test('a press that sends nothing, because the price stood still, says so once', async () => {
  const fresh = () => (quote = { is: 'known', value: {} as never, at: Date.now() });
  fresh();
  const buy: Draft = {
    do: 'open',
    kind: 'market',
    market: 'ETH-PERP',
    side: 'long',
    size: { in: 'base', amount: '0.25' },
    stop: 'none',
  } as never;
  const shell = { review: () => {}, popup: () => {}, tell, market: 'ETH-PERP' };
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={shell as never}>
          <Review draft={buy} close={() => {}} accepted={() => {}} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  await pass(1_000);
  quote = { is: 'known', value: {} as never, at: Date.now() - 60_000 };
  await act(async () => button('Confirm').click());
  fresh();
  await pass(1_000);
  expect(sent).toEqual([]);
  expect(document.querySelector('dialog [role="alert"]')?.textContent).toBe('Not sent: the price had stopped updating. Check it again.');
  // This one goes out: while it is on its way, nothing may still say that it wasn't sent.
  answers = () => new Promise(() => {});
  await act(async () => button('Confirm').click());
  await pass(1_000);
  expect(sent).toHaveLength(1);
  expect(said()).toContain('Sending…');
  expect(said()).not.toContain('Not sent');
});

// Catches: a receipt after closing a part that says the same size twice and nothing of the target, or that counts exits from before the order.
test('a part that was closed says what it made, what is still open and what each exit still ends of it', async () => {
  const guard = (kind: 'stop' | 'target', trigger: string, covers: string) =>
      ({ orderId: kind, kind, trigger, covers, state: 'armed', rests: 'exchange' }) as const,
    exits = [guard('stop', '2900', '0.5'), guard('target', '3300', '0.1')],
    record = { id: 'A', did: 'made smaller', size: '0.25', price: '3000', at: 1, brings: '-1.5', fills: [] } as never,
    at = (size: string): Live<readonly Position[]> => {
      const known = { is: 'known', value: [{ ...position, size, guards: exits, guardsRead: 'known' }], at: Date.now() + 60_000 } as const;
      return { read: () => known, watch: () => () => {} };
    },
    none = plug.orders;
  answers = async () => ({
    result: 'accepted',
    filled: '0.25',
    price: '3000',
    orders: ['a'],
    protected: false,
    left: { side: 'long', size: '0.25' },
  });
  const facts = () => [...document.querySelectorAll('.receipt .facts > *')].map((x) => x.textContent);
  try {
    Object.assign(plug, { orders: at('0.5') as never, records: live([record]) });
    // The list of positions is still the one from before the order.
    now = at('0.5');
    await act(async () => button('Half').click());
    await pass(1_000);
    await act(async () => button('Confirm close half').click());
    await pass(1_000);
    expect(said()).toContain('Sold 0.25 ETH at 3,000');
    expect(facts()).toEqual(['Realized PnL · net of closing fee−$1.50', 'Still long0.25 ETH', 'Stop lossChecking', 'Take profitChecking']);
    now = at('0.25');
    await act(async () => root.render(<Desk />));
    await pass(1_000);
    expect(facts().slice(2)).toEqual(['Stop loss2,900.0, all of it', 'Take profit3,300.0, 0.1 of 0.25']);
  } finally {
    Object.assign(plug, { orders: none, records: undefined });
  }
});

// Catches: "Still long 0.25 ETH" with both exits "Checking" over a trade that its stop has closed since (TEST desk, controlled prices).
test('what was left after a part was closed is told as open only while it is, and as closed only once the exchange lists the order that ended it', async () => {
  const half = { id: 'A', market: 'ETH-PERP', side: 'sell', did: 'made smaller', size: '0.25', price: '3000', brings: '-1.5', fills: [] },
    order = (more: object) => ({ ...half, from: 1_000, at: 1_000, ...more }) as never,
    stop = order({ id: 's', did: 'closed', from: 2_000, at: 2_000, price: '2900', brings: '-25', whole: '-26.5' }),
    at = (list: readonly object[]): Live<readonly Position[]> => {
      const known = {
        is: 'known',
        value: list.map((x) => ({ ...position, size: '0.25', ...x })) as never,
        at: Date.now() + 60_000,
      } as const;
      return { read: () => known, watch: () => () => {} };
    },
    none = plug.orders;
  answers = async () => ({
    result: 'accepted',
    filled: '0.25',
    price: '3000',
    orders: ['a'],
    protected: false,
    left: { side: 'long', size: '0.25' },
  });
  const facts = () => [...document.querySelectorAll('.receipt .facts > *')].map((x) => x.textContent),
    reads = async (list: readonly object[], records: readonly never[]) => {
      now = at(list);
      Object.assign(plug, { records: live(records) });
      await act(async () => root.render(<Desk />));
      await pass(100);
    },
    made = 'Realized PnL · net of closing fee−$1.50',
    unread = ['Stop lossChecking', 'Take profitChecking'],
    past = [made, 'Open after fill0.25 ETH', ...unread],
    over = [made, 'Open after fill0.25 ETH', 'PositionClosed since this order'];
  try {
    Object.assign(plug, { orders: at([]) as never, records: live([order({})]), noticeScope: live('one') });
    // The first list is from before the trade was there.
    now = at([]);
    await act(async () => button('Half').click());
    await pass(1_000);
    await act(async () => button('Confirm close half').click());
    await pass(1_000);
    expect(facts()).toEqual([made, 'Still long0.25 ETH', ...unread]);
    await reads([{}], [order({})]);
    expect(facts()[1]).toBe('Still long0.25 ETH');
    // One list without it is no proof, and it can come back.
    await reads([], [order({})]);
    expect(facts()).toEqual(past);
    await reads([{}], [order({})]);
    expect(facts()[1]).toBe('Still long0.25 ETH');
    // A new trade of the same size, an earlier end, one that began before this fill, and another market: none of them is this one's end.
    await reads([{ openedAt: 3_000 }], [order({})]);
    expect(facts()).toEqual(past);
    for (const other of [
      { from: 500, at: 500 },
      { from: 500, at: 2_000 },
      { market: 'BTC-PERP', from: 2_000, at: 2_000 },
    ]) {
      await reads([], [order({ id: 'o', did: 'closed', ...other }), order({})]);
      expect(facts()).toEqual(past);
    }
    await reads([], [stop, order({})]);
    expect(facts()).toEqual(over);
    expect(said()).toContain('Sold 0.25 ETH at 3,000');
    expect(said()).not.toMatch(/Still|Checking|[Ss]topped/);
    // Somebody opens the same again.
    await reads([{ openedAt: 3_000 }], [order({ id: 'n', side: 'buy', did: 'opened', from: 3_000, at: 3_000 }), stop, order({})]);
    expect(facts()).toEqual(over);
    // On another account its trades and its orders say nothing about this one, not even with the same size.
    Object.assign(plug, { noticeScope: live('other') });
    await reads([{}], [stop, order({})]);
    expect(said()).toContain('Sold 0.25 ETH at 3,000');
    expect(facts().slice(1)).toEqual(past.slice(1));
    Object.assign(plug, { noticeScope: live('one') });
    await reads([], [stop, order({})]);
    expect(facts()).toEqual(over);
  } finally {
    Object.assign(plug, { orders: none, records: undefined, noticeScope: undefined });
  }
});

// Catches: an order confirmed on the desk without its amounts in sight, because the person hides what they have.
test('with amounts hidden a review still says every amount', async () => {
  const lift = openVeil({ read: () => true, watch: () => () => {} });
  try {
    await act(async () => button('Half').click());
    await pass(1_000);
    expect(said()).toContain('Confirm close half');
    for (const amount of ['$0.30', '$100.00', '$1,000.00']) expect(said()).toContain(amount);
    expect(said()).not.toContain('•');
  } finally {
    lift();
  }
});
