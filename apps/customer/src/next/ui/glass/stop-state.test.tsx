// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Guard, Market, Plug, Position, Preview, Quote } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { GuardedNow } from '../columns/record.tsx';
import { Mine } from '../phone/coin.tsx';
import { Track } from './parts.tsx';
import { TradeCard } from './stage-own.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;
const live = <T,>(value: T) => still<T>({ is: 'known', value, at: 0 });
const market = 'SOL-PERP',
  a = partial<Asset>({ id: 'SOL', symbol: 'SOL', markets: [market] });
const stop = { orderId: 's', trigger: '55', result: null, open: null };
const guard = (trigger: string) => partial<Guard>({ kind: 'stop', state: 'armed', trigger, covers: '2' });

// Catches: “no stop” while it is still selling (#17906), or a partial stop without its price or coverage (#18063, #18132).
it('keeps both stop buttons and the receipt in step as the exchange answers', () => {
  const box = document.createElement('div'),
    root = createRoot(box),
    open = vi.fn();
  const show = (change: Partial<Position>, old = false) => {
    const position = partial<Position>({
      market,
      side: 'long',
      size: '10',
      entry: '60',
      mark: '60',
      value: '600',
      leverage: '2',
      stop: null,
      target: null,
      guardsRead: 'known',
      ...change,
    });
    const quote = partial<Quote>({ mark: '60' });
    const plug = partial<Plug>({
      positions: old ? still({ is: 'old', value: [position], at: 0 }) : live([position]),
      markets: live([partial<Market>({ id: market, base: 'SOL', priceStep: () => '0.01' })]),
      quotes: live({ [market]: quote }),
      quote: () => live(quote),
      preview: () => partial<Preview>({}),
    });
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, open })}>
          <TradeCard market={market} a={a} />
          <Mine a={a} market={market} go={open} />
          <section>
            <GuardedNow
              market={market}
              as={({ name, children }) => (
                <div>
                  {name} {children}
                </div>
              )}
            />
          </section>
        </HouseIs.Provider>,
      ),
    );
    const buttons = [...box.querySelectorAll('button')].filter((b) =>
      /(?:stop|auto-sell|auto-close)/i.test(b.getAttribute('aria-label') ?? b.textContent ?? ''),
    );
    expect(buttons).toHaveLength(2);
    return {
      buttons,
      words: buttons.map((b) => b.getAttribute('aria-label') ?? b.textContent),
      receipt: box.lastElementChild!.textContent,
    };
  };
  try {
    for (const state of [{ guardsRead: 'unknown' }, { guardsRead: 'old' }] as const) {
      const s = show(state);
      expect(s.words[0]).toMatch(/not known/i);
      expect(s.words[1]).toMatch(/not read/i);
      expect(s.receipt).toContain('Unknown');
    }
    expect(show({}, true).receipt).toContain('Unknown');
    for (const stale of [show({ stop, guardsRead: 'old' }), show({ stop }, true)]) {
      for (const words of stale.words) expect(words).toMatch(/55.*not checked/i);
      expect(stale.receipt).toContain('Unknown');
    }
    expect(show({ stop }).receipt).toContain('all 10 SOL, at 55');
    const part = {
      stop: { ...stop, covers: '0.4', bare: '6' },
      guards: [guard('55'), guard('55.0'), { ...guard('54'), state: 'waiting' as const }],
    };
    const covered = show(part);
    for (const words of covered.words) {
      expect(words).toContain('55');
      expect(words).toContain('40%');
    }
    expect(covered.receipt).toContain('4 of 10 SOL, at 55');
    const split = show({ ...part, guards: [guard('55'), guard('54.99')] });
    for (const words of split.words) expect(words).toContain('first at 55');
    expect(split.receipt).toContain('first at 55');
    const late = show({ stop: { ...stop, covers: '0' } });
    expect(late.words[0]).toContain('liquidates first');
    expect(late.words[1]).toContain('past liq. price');
    expect(late.receipt).toContain('Liquidation comes first');
    const fired = show({ size: '6', fired: { trigger: '55', done: '4', left: '6' } });
    for (const words of fired.words) {
      expect(words).toContain('fired');
      expect(words).not.toContain('all of it can go');
    }
    expect(fired.receipt).toContain('Still being sold 6 SOL');
    act(() => fired.buttons[0]!.click());
    expect(open).toHaveBeenCalledWith('home', 0, '', { k: 'exit', id: 'SOL', market, what: 'stop' });
    const none = show({});
    expect(none.words[0]).toContain('all of it can go');
    expect(none.receipt).toContain('None · No stop loss');
  } finally {
    act(() => root.unmount());
  }
});

// Catches: "No take profit" and "Set take profit" while one that fired still fills in a thin book (#22598), also where another target waits behind it.
it('says on the laptop and the phone that a take profit fired and how much of it is left', () => {
  const box = document.createElement('div'),
    root = createRoot(box),
    later = { orderId: 't', trigger: '70', covers: '0.5', bare: '3', result: null, open: null };
  try {
    for (const target of [null, later]) {
      const position = partial<Position>({
        market,
        side: 'long',
        size: '6',
        entry: '60',
        mark: '65',
        value: '390',
        leverage: '2',
        stop,
        target,
        targetFired: { trigger: '65', done: '1', left: '2.5' },
        guardsRead: 'known',
      });
      const quote = partial<Quote>({ mark: '65' });
      const plug = partial<Plug>({
        positions: live([position]),
        markets: live([partial<Market>({ id: market, base: 'SOL', priceStep: () => '0.01' })]),
        quotes: live({ [market]: quote }),
        quote: () => live(quote),
        preview: () => partial<Preview>({}),
      });
      const words = (of: ReactNode): string => {
        act(() => root.render(<HouseIs.Provider value={partial<House>({ plug, open: vi.fn() })}>{of}</HouseIs.Provider>));
        return box.textContent;
      };
      const row = words(<Track id={market} />),
        card = words(<TradeCard market={market} a={a} />),
        phone = words(<Mine a={a} market={market} go={vi.fn()} />);
      expect(row).toContain('Take profit fired, 2.5 left');
      expect(card).toContain('fired, 2.5 SOL left');
      // The line above this button says how much is left. A target that waits behind it can still be moved.
      expect(phone).toContain(target ? 'Take profit 70' : 'Take profit fired');
      for (const said of [row, card, phone]) expect(said).not.toMatch(/No take profit|Set take profit|none yet/);
      if (target) expect(card).toContain('next at 70');
    }
  } finally {
    act(() => root.unmount());
  }
});

// Catches: "Checking exits" for good on every trade of an account that is only looked at, though nothing asks for its exits again (#19597).
it('says that exits are being checked only while something asks for them', () => {
  const box = document.createElement('div'),
    root = createRoot(box);
  const said = (mode: Plug['mode'], guardsRead: Position['guardsRead'], is: 'known' | 'old' = 'known') => {
    const position = partial<Position>({ market, side: 'long', size: '10', entry: '60', mark: '60', stop: null, target: null, guardsRead });
    const plug = partial<Plug>({
      mode,
      positions: still({ is, value: [position], at: 0 }),
      markets: live([partial<Market>({ id: market, base: 'SOL', priceStep: () => '0.01' })]),
      quote: () => live(partial<Quote>({ mark: '60' })),
    });
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <Track id={market} />
        </HouseIs.Provider>,
      ),
    );
    return [...box.querySelectorAll('small')].map((one) => one.textContent);
  };
  try {
    expect(said('watching', 'unknown')).toEqual(['Exits not read']);
    // late prices make nothing of what was read once unknown
    expect(said('watching', 'known', 'old')).toEqual(['No stop loss', 'No take profit']);
    expect(said('test', 'unknown')).toEqual(['Checking exits']);
    expect(said('test', 'known', 'old')).toEqual(['Checking exits']);
  } finally {
    act(() => root.unmount());
  }
});
