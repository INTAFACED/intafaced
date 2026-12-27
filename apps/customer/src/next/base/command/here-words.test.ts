/** What somebody types who trades with the account of this browser, with the engine's own reader behind the line. TEST figures. */
import { expect, it } from 'vitest';
import type { Account, Live, Market, Plug, Position, Preview, Quote, Who } from '../../plug.ts';
import { createSay, type SayDeps } from '../../live/say/index.ts';
import { Command } from './command.ts';

const partial = <T>(one: Partial<T>): T => one as T;
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const market = (id: string, base: string, name: string, kind: 'perp' | 'spot'): Market =>
  partial<Market>({
    id,
    base,
    name,
    kind,
    quote: 'USDC',
    group: 'crypto',
    open: true,
    closed: null,
    maxLeverage: kind === 'perp' ? 20 : null,
    sizeStep: '0.00001',
    priceStep: () => '0.01',
    minValue: '10',
  });
const all = [
  market('BTC-PERP', 'BTC', 'Bitcoin', 'perp'),
  market('BTC-USDC', 'BTC', 'Bitcoin', 'spot'),
  market('ETH-PERP', 'ETH', 'Ethereum', 'perp'),
  market('ETH-USDC', 'ETH', 'Ethereum', 'spot'),
];
const VISITOR: Who = { as: 'visitor', name: null, blocked: null };
function typed(line: string, open: Position[] = [], who: Who = VISITOR) {
  const markets = live(all),
    quotes = live(Object.fromEntries(all.map(({ id }) => [id, partial<Quote>({ mark: '50000', bid: '50000', ask: '50000' })]))),
    positions = live(open);
  const box = new Command(
    partial<Plug>({
      mode: 'practice',
      markets,
      quotes,
      positions,
      orders: live([]),
      dangers: live([]),
      watchlist: { ...live([]), set: () => undefined },
      account: live(partial<Account>({})),
      who: live(who),
      quote: () => live(partial<Quote>({})),
      book: () => live({ bids: [], asks: [] }),
      preview: () => partial<Preview>({ price: '50000', problems: [] }),
      say: createSay({
        markets,
        quotes,
        account: live({ equity: '10000', free: '10000' }),
        positions,
        orders: live([]),
        holdings: live([]),
        watchlist: live([]),
        setting: () => ({ leverageBps: 10_000, marginMode: 'cross' }),
        lastRisk: () => null,
      } as SayDeps),
    }),
    { here: () => 'BTC-PERP', open: () => undefined, own: () => undefined },
  );
  box.open();
  box.type(line);
  const { rows } = box.read(),
    first = rows[0]?.thing;
  return { titles: rows.map((r) => r.title), draft: first?.is === 'line' && !rows[0]!.off ? first.said.draft : null };
}
const held = partial<Position>({ market: 'BTC-PERP', side: 'long', size: '0.01', entry: '50000', mark: '50000' });

// Catches: "buy bitcoin" that ends in a question, an order without the stop that the order box has, or the coin's own market, which this account doesn't trade.
it.each([
  ['buy bitcoin', 'BTC-PERP', 'long', '500'],
  ['Buy $500 of Bitcoin', 'BTC-PERP', 'long', '500'],
  ['i want to buy ethereum', 'ETH-PERP', 'long', '500'],
  ['short eth $200', 'ETH-PERP', 'short', '200'],
])('makes one whole order of "%s"', (line, id, side, amount) => {
  expect(typed(line).draft).toMatchObject({
    do: 'open',
    market: id,
    side,
    size: { in: 'quote', amount },
    stop: side === 'long' ? '49000' : '51000',
  });
});

it('closes the one trade there is, and says what works where there is none', () => {
  const whole = { do: 'close', market: 'BTC-PERP', share: '1' };
  for (const line of ['close', 'sell my bitcoin', 'sell bitcoin', 'close bitcoin'])
    expect([line, typed(line, [held]).draft]).toMatchObject([line, whole]);
  for (const line of ['close', 'sell my bitcoin', 'help']) {
    const { titles, draft } = typed(line);
    expect(draft).toBeNull();
    expect(titles).toContain('Show my trades');
    expect(titles.length).toBeGreaterThan(1);
  }
  // Half of it, a price and an amount are the reader's own words.
  expect(typed('close half', [held]).draft).toMatchObject({ share: '0.5' });
});

// Catches: an amount nobody said for somebody who trades with an account of ours.
it('never fills in an amount or a stop for whoever is signed in', () => {
  for (const line of ['buy bitcoin', 'buy $500 of bitcoin'])
    expect(typed(line, [], { as: 'person', name: null, blocked: null }).draft).toBeNull();
});
