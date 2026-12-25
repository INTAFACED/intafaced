// @vitest-environment happy-dom
/** Holding Close all, Close or Half, at an exchange that takes its time. TEST figures. */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Draft, Hold, Known, Live, Order, Outcome, Plug, Position, Reviewed, Underway } from '../../plug';
import { openVeil } from '../../base/veil';
import { Engine, Shell } from './core';
import { CloseAllExit, RowExit, type RowHold } from './parts/RowExit';
import { Review } from './Review';

vi.mock('./parts/Exposure', () => ({ Exposure: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T, is: 'known' | 'old' = 'known'): Live<T> => {
  const known: Known<T> = { is, value, at: 0 };
  return { read: () => known, watch: () => () => {} };
};
const position = partial<Position>({ market: 'ETH-PERP', side: 'long', size: '0.5', entry: '3000', openedAt: 1, guards: [] });
const second = { ...position, market: 'BTC-PERP', size: '0.1' };
const portfolio = [position, second];
const sent: Draft[] = [];
const tell = vi.fn();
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
    const all = draft.do === 'close all' || (draft.do === 'close' && draft.share === '1');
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
        closes: draft.do === 'close all' ? portfolio.map(({ market, side, size }) => ({ market, side, size, brings: null })) : undefined,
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
        <CloseAllExit positions={portfolio} />
        {open && <Review draft={open.draft} hold={open.hold} close={() => show(null)} accepted={() => {}} />}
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

function feed<T>(value: T) {
  const listeners = new Set<() => void>();
  let current = live(value).read();
  return {
    read: () => current,
    watch: (fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    update(next: T, freshness: 'old' | 'known' = 'known') {
      current = live(next, freshness).read();
      for (const fn of listeners) fn();
    },
  };
}

describe('Close all', () => {
  const down = () => hand('pointerdown', {}, button('Close all'));
  const pending = { market: 'SOL-PERP', since: 1, words: 'TEST waiting' };
  const ordinary = () => {
    expect(sent).toEqual([]);
    expect(button('Confirm close all positions').disabled).toBe(false);
    expect(said()).not.toContain('Hold to confirm');
  };
  let positions: ReturnType<typeof feed<readonly Position[]>>, holds: ReturnType<typeof feed<readonly Hold[]>>;
  let orders: ReturnType<typeof feed<readonly Order[]>>;
  const entry = partial<Order>({ market: second.market, id: 'a', closesOnly: false, role: 'entry' });
  const original = plug.holds,
    originalOrders = plug.orders;
  beforeEach(() => {
    now = positions = feed<readonly Position[]>(portfolio);
    plug.holds = holds = feed<readonly Hold[]>([]);
    plug.orders = orders = feed<readonly Order[]>([]);
  });
  afterEach(() => {
    plug.holds = original;
    plug.orders = originalOrders;
  });

  test('asks on press, then sends once only after the slow review has been visible for 700 ms', async () => {
    silent = true;
    const asks = vi.spyOn(plug, 'review');
    try {
      await down();
      expect(asks).toHaveBeenCalledWith({ do: 'close all' }, 'lasts');
      await pass(9_000);
      expect(said()).toContain('Keep holding');
      expect(asks).toHaveBeenCalledTimes(1);
      speaks();
      await pass(650);
      expect(said()).toContain('Hold to confirm');
      expect(sent).toEqual([]);
      await pass(1_000);
      expect(sent).toEqual([{ do: 'close all' }]);
      await hand('pointerup');
      await pass(2_000);
      expect(sent).toHaveLength(1);
    } finally {
      asks.mockRestore();
    }
  });

  test('a short click opens the ordinary review and waits for a separate confirmation', async () => {
    await down();
    await pass(200);
    await hand('pointerup');
    await act(async () => button('Close all').click());
    await pass(2_000);
    ordinary();
    await act(async () => button('Confirm close all').click());
    expect(sent).toEqual([{ do: 'close all' }]);
  });

  test.each(['pointerup', 'pointermove'])('%s while waiting for the exchange leaves the review open', async (type) => {
    silent = true;
    await down();
    await pass(1_000);
    await hand(type, { clientX: 60 });
    speaks();
    await pass(2_000);
    ordinary();
  });

  test.each(['pointerup', 'pointermove', 'blur', 'scroll', 'keydown', 'offline', 'visibilitychange'])(
    '%s during the visible review leaves confirmation to a click',
    async (type) => {
      await down();
      await pass(850);
      expect(said()).toContain('Hold to confirm');
      await hand(type, type === 'pointermove' ? { clientX: 60 } : {}, type === 'visibilitychange' ? document : window);
      await pass(1_000);
      ordinary();
    },
  );

  test.each([
    ['a new market', [...portfolio, { ...second, market: 'SOL-PERP' }]],
    ['a closed position', [position]],
    ['a changed size', [position, { ...second, size: '0.2' }]],
    ['a flip', [position, { ...second, side: 'short' }]],
    ['a reopened position', [position, { ...second, openedAt: 2 }]],
  ] as const)('disarms on %s even if the original rows return before the exchange answers', async (_, updated) => {
    silent = true;
    await down();
    await pass(500);
    await act(async () => {
      positions.update(updated);
      positions.update(portfolio);
    });
    speaks();
    await pass(2_000);
    ordinary();
  });

  test.each(['known', 'old'] as const)('disarms when holds show another market or become stale (%s)', async (state) => {
    await down();
    await pass(650);
    expect(said()).toContain('Hold to confirm');
    await act(async () => holds.update(state === 'known' ? [pending] : [], state));
    await pass(1_000);
    ordinary();
  });

  test('a pending order at press opens a manual review at 300 ms even if it clears', async () => {
    holds.update([pending]);
    await down();
    holds.update([]);
    await pass(300);
    expect(said()).toContain('Confirm close all positions');
    expect(said()).not.toContain('Hold to confirm');
    await pass(1_000);
    ordinary();
  });

  test.each(['positions', 'orders'])('old %s at press require a click even when refreshed during the hold', async (which) => {
    if (which === 'positions') positions.update(portfolio, 'old');
    else orders.update([], 'old');
    await down();
    positions.update(portfolio);
    orders.update([]);
    await pass(1_500);
    ordinary();
    await act(async () => button('Confirm close all').click());
    expect(sent).toEqual([{ do: 'close all' }]);
  });

  test.each(['positions', 'orders'])('old %s after the review opens leave manual confirmation available', async (which) => {
    await down();
    await pass(650);
    expect(said()).toContain('Hold to confirm');
    await act(async () => {
      if (which === 'positions') positions.update(portfolio, 'old');
      else orders.update([], 'old');
    });
    await pass(1_000);
    ordinary();
    await act(async () => button('Confirm close all').click());
    expect(sent).toEqual([{ do: 'close all' }]);
  });

  test('a resting entry replaced in the same market disarms the hold even if it changes back', async () => {
    orders.update([entry]);
    await down();
    await pass(650);
    expect(said()).toContain('Hold to confirm');
    await act(async () => {
      orders.update([{ ...entry, id: 'b' }]);
      orders.update([entry]);
    });
    await pass(1_000);
    ordinary();
  });

  test('a new resting entry while the review is pending prevents automatic cancellation', async () => {
    silent = true;
    await down();
    await pass(500);
    orders.update([entry]);
    speaks();
    await pass(1_500);
    ordinary();
  });

  test('unrelated orders and reduce-only stops leave an unchanged entry eligible', async () => {
    orders.update([entry]);
    await down();
    await pass(650);
    await act(async () =>
      orders.update([entry, { ...entry, market: 'SOL-PERP' }, { ...entry, id: 'stop', role: 'stop', closesOnly: true }]),
    );
    await pass(1_000);
    expect(sent).toEqual([{ do: 'close all' }]);
  });

  test.each(['moving', 'stationary'])('a layout shift moves the button away from a %s pointer', async (motion) => {
    const close = button('Close all');
    await down();
    await pass(650);
    expect(said()).toContain('Hold to confirm');
    close.getBoundingClientRect = () => new DOMRect(60, 0, 40, 20);
    if (motion === 'moving') {
      await hand('pointermove', { clientX: 6 });
      close.getBoundingClientRect = () => new DOMRect(0, 0, 40, 20);
    }
    await pass(1_000);
    ordinary();
  });

  test.each(['positions', 'holds', 'orders', 'old positions', 'old orders'])(
    'checks %s again even without a feed notification',
    async (which) => {
      await down();
      await pass(950);
      expect(said()).toContain('Hold to confirm');
      if (which === 'positions') now = live([position]);
      else if (which === 'old positions') now = live(portfolio, 'old');
      else if (which === 'orders') plug.orders = live([entry]);
      else if (which === 'old orders') plug.orders = live([], 'old');
      else plug.holds = live([pending]);
      await pass(1_000);
      ordinary();
    },
  );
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

  answers = (_, underway) => {
    underway!.left();
    return new Promise(() => {});
  };
  await press();
  expect(said()).toContain('Sent. Waiting for the exchange · 8s');
  await escape();
  expect(said()).toContain('Already on its way, so it can’t be stopped');
  expect(sent).toHaveLength(2);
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
    expect(facts()).toEqual(['It made, this part, after its fee−$1.50', 'Still long0.25 ETH', 'StopChecking', 'TargetChecking']);
    now = at('0.25');
    await act(async () => root.render(<Desk />));
    await pass(1_000);
    expect(facts().slice(2)).toEqual(['Stop2,900.0, all of it', 'Target3,300.0, 0.1 of 0.25']);
  } finally {
    Object.assign(plug, { orders: none, records: undefined });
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
