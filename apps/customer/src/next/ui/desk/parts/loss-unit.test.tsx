// @vitest-environment happy-dom
import '../no-owner-stacks.testkit.ts';
import { act, type ContextType } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { NOT_YET, still } from '../../../base/known';
import { ONE_LINE_STORAGE_KEY } from '../../../base/one-line';
import type { Account, Market, Plug, Past, Preview, Quote } from '../../../plug';
import { Engine, Shell } from '../core';
import { TicketLink } from '../Link';
import { Ticket } from './Ticket';

const live = <T,>(value: T) => still({ is: 'known', value, at: 1 });
const partial = <T,>(some: Partial<T>): T => some as T;
const market: Market = {
  name: null,
  group: 'crypto',
  closed: null,
  id: 'SOL-PERP',
  kind: 'perp',
  base: 'SOL',
  quote: 'USDC',
  open: true,
  sizeStep: '0.01',
  priceStep: () => '0.01',
  minValue: '10',
  maxLeverage: 10,
};

// Catches: guessing a new trader from missing history, changing a size into a loss mid-edit,
// dropping a stop on the way to Review, or overriding the unit the person picked.
it('asks what a first order buys only on a confirmed empty history, and keeps the chosen unit', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  const review = vi.fn(),
    send = vi.fn();
  const quote = live(partial<Quote>({ mark: '100', ask: '100.01', bid: '99.99', low24h: '97', high24h: '103' }));
  const saved = new Map<string, unknown>();
  const plug = partial<Plug>({
    mode: 'test',
    money: partial<NonNullable<Plug['money']>>({ hasTraded: live(false) }),
    who: live({ as: 'person', name: 'TEST', blocked: null }),
    account: live(partial<Account>({ equity: '1000', free: '1000' })),
    markets: live([market]),
    quote: () => quote,
    positions: live([]),
    fills: live([]),
    orders: live([]),
    holds: live([]),
    book: () => NOT_YET,
    candles: () => ({ ...NOT_YET, older: async () => false }),
    send,
    preview: () =>
      partial<Preview>({
        problems: [],
        size: null,
        value: null,
        after: { equity: '1000', marginUsed: '0', free: '1000' },
        before: { equity: '1000', marginUsed: '0', free: '1000' },
        liquidation: { after: null, before: null },
      }),
    kept: <T,>(name: string, first: T) => ({
      ...live((saved.get(name) as T | undefined) ?? first),
      set: (value: T) => saved.set(name, value),
    }),
  });
  const draw = (key: string, past: NonNullable<Plug['past']>, line?: string) =>
    act(async () => {
      root.render(
        <Engine.Provider value={{ ...plug, past }}>
          <Shell.Provider value={partial<NonNullable<ContextType<typeof Shell>>>({ market: market.id, review })}>
            <TicketLink>
              <Ticket key={key} m={market} orderLine={line} />
            </TicketLink>
          </Shell.Provider>
        </Engine.Provider>,
      );
    });
  const unit = () => box.querySelector('.unitNow')!.textContent;
  const press = (selector: string) =>
    act(async () => {
      box.querySelector<HTMLButtonElement>(selector)!.click();
    });
  const type = (raw: string) =>
    act(async () => {
      const input = box.querySelector('.field:has(.unitNow) input')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, raw);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  try {
    await draw('off', live([]));
    expect(unit()).toBe('USDC');
    localStorage.setItem(ONE_LINE_STORAGE_KEY, '1');
    const original = { mode: plug.mode, account: plug.account, money: plug.money };
    const borrowed = partial<Account>({ equity: '1000', free: '1000', hasPlacedOrder: false });
    const inherited = live([{ ended: 'filled' } as Past]);
    Object.assign(plug, { mode: 'practice', account: live(borrowed), money: { ...plug.money, hasTraded: live(true) } });
    await draw('borrowed', inherited);
    const asks = () => box.querySelector('.firstQuestion')?.textContent;
    expect([asks(), unit()]).toEqual(['How much to buy', 'Dollars']);
    // Dollars stand there already, and choosing them by hand is a choice too: then it is the ordinary ticket.
    await press('.unitNow');
    await press('[data-unit="quote"]');
    await draw('chose-size', inherited);
    expect([asks(), unit()]).toEqual([undefined, 'USDC']);
    saved.clear();
    plug.account = still({ is: 'old', value: borrowed, at: 1 });
    await draw('stale', inherited);
    expect(unit()).toBe('USDC');
    plug.account = live({ ...borrowed, hasPlacedOrder: true });
    plug.money = original.money;
    await draw('own-order', live([]));
    expect(unit()).toBe('USDC');
    Object.assign(plug, original);
    await draw('old', still({ is: 'old', value: [], at: 1 }));
    expect(unit()).toBe('USDC');
    await draw('returning', live([{ ended: 'filled' } as Past]));
    expect(unit()).toBe('USDC');
    const history = plug.money!;
    for (const hasTraded of [
      live(true),
      NOT_YET,
      still({ is: 'old', value: false, at: 1 }),
      still<boolean>({ is: 'unknown', why: 'unread' }),
    ]) {
      plug.money = { ...history, hasTraded };
      await draw('older', live([]));
      expect(unit()).toBe('USDC');
      expect(box.querySelector<HTMLInputElement>('[data-label="Size"] input')!.value).not.toBe('');
    }
    await press('.unitNow');
    await press('[data-unit="loss"]');
    await draw('picked', live([{ ended: 'filled' } as Past]));
    expect(unit()).toBe('Loss');
    // Catches: an empty field called Risk and nothing to press.
    expect([...box.querySelectorAll('[data-size-chips] button')].map((one) => one.textContent)).toEqual(['$5.00', '$10.00', '$20.00']);
    saved.clear();
    plug.money = history;
    await draw('editing', NOT_YET);
    await type('50');
    await draw('editing', live([]));
    expect(unit()).toBe('USDC');
    saved.set('desk:order-unit', 'risk');
    await draw('kept', live([{ ended: 'filled' } as Past]));
    expect(unit()).toBe('Loss');
    saved.clear();
    // The first estimate on the desk uses the same entry as the loss field and Review.
    const preview = plug.preview;
    plug.preview = (draft) => ({
      ...preview(draft),
      effect: 'opens',
      price: '100',
      worst: '100.5',
      size: '16',
      ifStop: '-50',
      ifTarget: '23.76',
      filled: { ifStop: '-40.8', ifTarget: '35' },
    });
    // Catches: a first $100 that means what may be lost, more on offer than they can pay, and an order that goes to the review without its stop.
    await draw('first', live([]));
    const offered = () => [...box.querySelectorAll('[data-size-chips] button')].map((one) => one.textContent);
    expect([asks(), offered()]).toEqual(['How much to buy', ['$100', '$500', '$1,000']]);
    await act(async () => [...box.querySelectorAll<HTMLButtonElement>('[data-size-chips] button')][0]!.click());
    expect(box.querySelector('.orderAction small')?.textContent).toBe(
      'Buys 16 SOL. If SOL falls to 98.00, it sells for a loss of about $40.80, fees included.',
    );
    await press('.orderAction .cta');
    expect(review.mock.lastCall![0]).toMatchObject({ do: 'open', side: 'long', size: { in: 'quote', amount: '100' }, stop: '98' });
    review.mockClear();
    // With Loss chosen, as before.
    saved.set('desk:order-unit', 'loss');
    await draw('new', live([]), 'Daily limit reached');
    expect(unit()).toBe('Loss');
    expect(box.querySelector('.orderAction small')?.textContent).toBe('Daily limit reached');
    await draw('new', live([]));
    expect(box.querySelector('[data-label="Risk"]')).toBeTruthy();
    const submit = () => box.querySelector<HTMLButtonElement>('.orderAction button[type="submit"]')!;
    // Without an amount the key puts the cursor where it belongs, says nothing and opens nothing.
    const asksSize = async () => {
      expect(box.querySelector('.orderAction small')?.textContent).toBe('');
      await press('.orderAction .cta');
      expect(document.activeElement).toBe(box.querySelector('.field:has(.unitNow) input'));
      expect((document.activeElement as HTMLInputElement).value).toBe('');
      expect(review).not.toHaveBeenCalled();
    };
    await asksSize();
    await type('50');
    expect(submit().disabled).toBe(false);
    // Catches: somebody asked to allow trading and to agree to a fee over an order that nothing on the screen describes.
    const allowed = plug.who;
    plug.who = live({ as: 'person', name: 'TEST', blocked: 'Permission needed', next: { words: 'Allow trading', start: async () => {} } });
    await draw('new', live([]));
    expect(box.querySelector('.orderAction small')?.textContent).toMatch(
      /^Buys 16 SOL\. If SOL falls to 97\.00, it sells for a loss of about \$50, fees included\.Permission needed$/,
    );
    expect(box.querySelector('.orderAction .cta')?.textContent).toBe('Allow trading');
    // Catches: a promise of what an order does, and a permission asked for it, when this order can't go at all.
    const goes = plug.preview;
    plug.preview = (draft) => ({ ...goes(draft), problems: [{ field: 'market', words: 'You are short SOL.', weight: 'stops' }] });
    await draw('new', live([]));
    expect(box.querySelector('.orderAction small')?.textContent).toBe('You are short SOL.Permission needed');
    plug.preview = goes;
    plug.who = allowed;
    await draw('new', live([]));
    // Catches: the order's own sentence giving way to the warning about another trade, so that nothing says what it buys.
    const quiet = plug.preview;
    plug.preview = (draft) => ({
      ...quiet(draft),
      impact: partial<NonNullable<Preview['impact']>>({
        status: 'danger',
        unknownReasons: [],
        tradesInDanger: [
          {
            market: 'BTC-PERP',
            side: 'short',
            liqBefore: '55000',
            liqAfter: '53159',
            roomBefore: '0.1',
            roomAfter: '0.084',
            reasons: ['near_liquidation'],
          },
        ],
        billsInDanger: [],
        smallestCut: { is: 'unknown', maxSafeSize: null, minCutBase: null, minCutQuote: null, belowMinOrder: false },
      }),
    });
    await draw('new', live([]));
    expect(box.querySelector('.orderAction small')?.textContent).toMatch(
      /^Buys 16 SOL\..*fees included\.Moves the liquidation of your BTC short to /,
    );
    plug.preview = quiet;
    await draw('new', live([]));
    expect(box.querySelector('.profile')?.textContent).toContain('−$50.00');
    expect(box.querySelector('.levels [data-price="97"]')?.textContent).toContain('−$50.00');
    await press('.orderAction .cta');
    expect(review).toHaveBeenCalledWith(expect.objectContaining({ size: { in: 'risk', amount: '50' }, stop: '97' }));
    expect(send).not.toHaveBeenCalled();
    await press('.unitNow');
    await press('[data-unit="base"]');
    await draw('back', live([]));
    expect(unit()).toBe('SOL');
    review.mockClear();
    await asksSize();
    await type('16');
    expect(submit().disabled).toBe(false);
    // A typed risk counts from the worst price it may get. Any other size leads with what it makes from the price that is shown.
    expect(box.querySelector('.profile')?.textContent).toContain('−$40.80');
  } finally {
    await act(async () => root.unmount());
    box.remove();
    localStorage.removeItem(ONE_LINE_STORAGE_KEY);
    vi.unstubAllGlobals();
  }
});
