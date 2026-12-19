// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { perpDraft } from './actions';
import { installDemoHooks, type DemoHooks } from './demo-hooks';
import { apply, getWorld } from './store';
import { closeBox, getUi, KEEP_SEARCH_MS, openBox, openForm, push, setQuery, setUi } from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function seed() {
  const w = getWorld();
  w.ready = true;
  w.readAt = Number.MAX_SAFE_INTEGER;
  w.coins = [{ coin: 'BTC', name: 'Bitcoin', perp: 'BTC-PERP', spot: 'BTC-USDC', last: '60000', change: '0.025', volume: '5000000' }];
  w.positions = [
    {
      symbol: 'BTC-PERP',
      coin: 'BTC',
      side: 'long',
      size: '0.5',
      entryPrice: '58000',
      markPrice: '60000',
      unrealisedPnl: '1000',
      margin: '3000',
      leverageBps: 100000,
    },
  ];
  w.orders = [];
  w.cash = { spot: '2500', futures: '1500' };
  w.held = { BTC: '0.2' };
  w.feeBps = { spot: '10', perp: '5' };
  w.readAt = 1e12;
}

describe('a selected market, position or order row that vanishes', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    seed();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<Box />));
  });
  afterEach(() => {
    act(() => closeBox(false));
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  // Catches: a neighbour inheriting the selection of a position row that closed, so Enter acts on something never chosen
  it('is lost, not passed to a neighbour: Enter opens no form or review', () => {
    act(() => openBox());
    act(() => setQuery('btc'));
    const options = () => [...host.ownerDocument.querySelectorAll<HTMLElement>('.bx [role="option"]')];
    const position = options().findIndex((o) => /long/i.test(o.textContent ?? ''));
    expect(position).toBeGreaterThan(-1);
    act(() => setUi({ at: position }));
    expect(options()[position]?.getAttribute('aria-selected')).toBe('true');

    act(() => apply.close('BTC-PERP', 'all', 0n, 0n));
    expect(getWorld().positions).toEqual([]);
    expect(options().some((o) => o.getAttribute('aria-selected') === 'true')).toBe(false);

    const input = host.ownerDocument.querySelector<HTMLInputElement>('.bx input')!;
    for (const key of [{ key: 'Enter' }, { key: 'Enter', ctrlKey: true }, { key: 'k', ctrlKey: true }])
      act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true })));
    expect(getUi().stack).toEqual([{ v: 'list' }]);
    expect(getUi().menu).toBeNull();

    act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })));
    expect(options().some((o) => o.getAttribute('aria-selected') === 'true')).toBe(true);
  });

  // Catches: a review whose position closed drawing nothing, or still offering to send
  it('draws a plain refusal when the review is drawn after its position is gone', () => {
    act(() => openBox());
    act(() => push({ v: 'review', spec: { form: 'close', symbol: 'BTC-PERP', part: 'all' } }, false));
    expect(host.ownerDocument.querySelector('.bx-review')?.textContent).toMatch(/Close/);
    act(() => apply.close('BTC-PERP', 'all', 0n, 0n));
    const review = host.ownerDocument.querySelector('.bx-review');
    expect(review?.querySelector('[role="alert"]')?.textContent).toBe('This position is no longer open. Nothing was sent.');
    expect(review?.querySelector('button')).toBeNull();
  });

  const options = () => [...host.ownerDocument.querySelectorAll<HTMLElement>('.bx [role="option"]')];
  const selected = () => options().find((o) => o.getAttribute('aria-selected') === 'true')?.textContent ?? null;
  const press = (key: KeyboardEventInit) =>
    act(() => {
      host.ownerDocument
        .querySelector<HTMLInputElement>('.bx input')!
        .dispatchEvent(new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true }));
    });

  // Catches: the kept selection coming back as a position, so the row that took a closed position's place is selected on reopen
  it('loses a position closed while the box was shut, on reopen within the keep time', () => {
    act(() => openBox());
    act(() => setQuery('btc'));
    const position = options().findIndex((o) => /long/i.test(o.textContent ?? ''));
    act(() => setUi({ at: position }));
    expect(selected()).toMatch(/long/i);
    act(() => closeBox(false));
    act(() => apply.close('BTC-PERP', 'all', 0n, 0n));
    act(() => openBox());
    expect(getUi().query).toBe('btc');
    expect(selected()).toBeNull();
    for (const key of [{ key: 'Enter' }, { key: 'Enter', ctrlKey: true }, { key: 'k', ctrlKey: true }]) press(key);
    expect(getUi().stack).toEqual([{ v: 'list' }]);
    expect(getUi().menu).toBeNull();
  });

  // Catches: a kept selection landing on a new row that took its place, instead of staying on its own item
  it('keeps the selected item itself across close and reopen, not its place in the list', () => {
    getWorld().orders = [{ id: 'ord-1', symbol: 'BTC-PERP', coin: 'BTC', side: 'sell', price: '65000', amount: '0.1' }];
    act(() => openBox());
    act(() => setQuery('btc'));
    const order = options().findIndex((o) => /waiting at/i.test(o.textContent ?? ''));
    expect(order).toBeGreaterThan(-1);
    act(() => setUi({ at: order }));
    const was = selected();
    act(() => closeBox(false));
    act(() => apply.trade('buy', 'BTC', 1n, 1n, 0n));
    getWorld().orders = [
      { id: 'ord-0', symbol: 'BTC-PERP', coin: 'BTC', side: 'buy', price: '55000', amount: '0.2' },
      ...getWorld().orders,
    ];
    act(() => openBox());
    expect(selected()).toBe(was);
  });

  // Catches: a kept selection outliving the keep time
  it('forgets the kept selection after the keep time', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    act(() => openBox());
    act(() => setQuery('btc'));
    act(() => setUi({ at: 1 }));
    act(() => closeBox(false));
    vi.advanceTimersByTime(KEEP_SEARCH_MS + 1_000);
    act(() => openBox());
    expect(getUi().query).toBe('');
    expect(getUi().at).toBeNull();
    vi.useRealTimers();
  });
});

describe('the demo-only hooks for changes made elsewhere', () => {
  // Catches: the hooks appearing outside the demo, or not changing the demo world
  it('exist only when the demo page asks for them, and close a position or cancel an order', () => {
    seed();
    getWorld().orders = [{ id: 'ord-1', symbol: 'BTC-PERP', coin: 'BTC', side: 'sell', price: '65000', amount: '0.1' }];
    const plain: { __demo?: DemoHooks } = {};
    expect(installDemoHooks(plain)).toBe(false);
    expect(plain.__demo).toBeUndefined();
    const demo: { __demoWorld?: boolean; __demo?: DemoHooks } = { __demoWorld: true };
    expect(installDemoHooks(demo)).toBe(true);
    expect(demo.__demo!.closePosition('ETH-PERP')).toBeNull();
    expect(demo.__demo!.closePosition()).toBe('BTC-PERP');
    expect(getWorld().positions).toEqual([]);
    expect(demo.__demo!.cancelOrder()).toBe('ord-1');
    expect(getWorld().orders).toEqual([]);
  });
});

describe('the flatten review on screen', () => {
  // Catches: a flatten review that, after a partial send, hides each position's outcome or still offers to send
  it('lists every position, then each one’s outcome, and offers no second send', () => {
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    seed();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      act(() => root.render(<Box />));
      act(() => openForm({ form: 'flatten' }));
      const review = () => host.ownerDocument.querySelector('.bx-review')!;
      expect(review().textContent).toMatch(/Close all 1 position/);
      expect(review().textContent).toMatch(/Bitcoin long 0\.5 BTC/);
      expect(review().textContent).toMatch(/can only shrink/);
      act(() =>
        setUi({
          host: {
            phase: 'done',
            submissionKey: 'k',
            error: 'Bitcoin long: refused. Nothing is sent again from this review.',
            enterHeld: false,
            outcomes: [{ symbol: 'BTC-PERP', label: 'Bitcoin long', key: 'k:BTC-PERP', status: 'refused', note: 'The venue refused it' }],
          },
        }),
      );
      expect(review().querySelector('[data-outcome="refused"]')?.textContent).toBe('Bitcoin longrefused, The venue refused it');
      expect(review().querySelector('[role="alert"]')?.textContent).toMatch(/Nothing is sent again/);
      expect(review().textContent).toMatch(/Sent once/);
    } finally {
      act(() => closeBox(false));
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe('a review whose position changes after it opened', () => {
  let host: HTMLDivElement;
  let root: Root;
  const demo: { __demoWorld?: boolean; __demo?: DemoHooks } = { __demoWorld: true };
  installDemoHooks(demo);
  beforeEach(() => {
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    seed();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<Box />));
  });
  afterEach(() => {
    act(() => closeBox(false));
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const review = () => host.ownerDocument.querySelector('.bx-review')!;
  const confirm = () => host.ownerDocument.querySelector<HTMLButtonElement>('.bx-foot [data-bx="next"]')!;
  const changed = /A position changed after this review opened, so nothing will be sent/;

  // Catches: a futures close review drawn for one position quietly following its replacement, so ⌘↵ closes a position never shown
  it('stops a futures close when its position is replaced, and sends nothing', () => {
    act(() => openBox());
    act(() => push({ v: 'review', spec: perpDraft('sell', 'BTC', '0.25') }, false));
    expect(review().textContent).not.toMatch(changed);
    expect(confirm().disabled).toBe(false);
    act(() => void demo.__demo!.replacePosition('BTC-PERP'));
    expect(review().querySelector('[role="alert"]')?.textContent).toMatch(changed);
    expect(confirm().disabled).toBe(true);
    act(() => confirm().click());
    expect(getWorld().positions.map((p) => p.size)).toEqual(['0.5']);
  });

  // Catches: a close, protect or reverse review acting on a resized or replaced position it never showed
  it('stops a close review when its position is resized after it opened', () => {
    act(() => openBox());
    act(() => push({ v: 'review', spec: { form: 'close', symbol: 'BTC-PERP', part: 'all' } }, false));
    expect(confirm().disabled).toBe(false);
    act(() => void demo.__demo!.resizePosition('BTC-PERP', '0.1'));
    expect(review().querySelector('[role="alert"]')?.textContent).toMatch(changed);
    expect(confirm().disabled).toBe(true);
    expect(getWorld().positions.map((p) => p.size)).toEqual(['0.1']);
  });
});
