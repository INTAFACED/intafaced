/** Two to four markets named in one sentence, on Home, on the phone and in the box of the desk. TEST figures. */
import { expect, it, vi } from 'vitest';
import type { Account, Live, Market, Plug, Position, Quote } from '../../plug.ts';
import { asked } from '../../ui/glass/asked.tsx';
import { createRoomCommand } from '../../ui/room-command.ts';
import { Command } from './command.ts';
import type { Host } from './rows.ts';

const partial = <T>(one: Partial<T>): T => one as T;
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const market = (id: string, name: string | null, group: Market['group'] = 'crypto'): Market =>
  partial<Market>({
    id,
    base: id.replace(/^.*:/, '').replace(/-.*$/, ''),
    quote: 'USDC',
    name,
    kind: id.endsWith('-PERP') ? 'perp' : 'spot',
    group,
    open: true,
    sizeStep: '0.01',
    priceStep: () => '0.1',
  });
const all = [
  market('PAXG-PERP', 'PAX Gold'),
  market('XAUT-USDC', 'Tether Gold'),
  market('km:GOLD-PERP', 'Gold', 'metal'),
  market('xyz:GOLD-PERP', 'Gold', 'metal'),
  market('BTC-USDC', 'Bitcoin'),
  market('BTC-PERP', 'Bitcoin'),
  market('ETH-PERP', 'Ethereum'),
  market('SOL-PERP', 'Solana'),
  market('XRP-PERP', 'XRP'),
  market('xyz:NVDA-PERP', 'NVIDIA', 'stock'),
];
const volumes: Record<string, string> = { 'PAXG-PERP': '900', 'km:GOLD-PERP': '10', 'xyz:GOLD-PERP': '500', 'BTC-USDC': '9000' };
const plugOf = (): Plug =>
  partial<Plug>({
    mode: 'test',
    markets: live(all),
    positions: live<Position[]>([]),
    holdings: live([]),
    orders: live([]),
    dangers: live([]),
    trades: live([]) as never,
    watchlist: { ...live([]), set: () => undefined },
    quotes: live(Object.fromEntries(Object.entries(volumes).map(([id, volume24h]) => [id, partial<Quote>({ volume24h })]))),
    account: live(partial<Account>({})),
    who: live({ as: 'person', name: null, blocked: null }) as Plug['who'],
    quote: () => live({}) as never,
    book: () => live({ bids: [], asks: [] }),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
  });
const LINES = [
  ['show me nvidia and gold', ['xyz:NVDA-PERP', 'xyz:GOLD-PERP']],
  ['Show me Nvidia and gold.', ['xyz:NVDA-PERP', 'xyz:GOLD-PERP']],
  ['nvidia and gold', ['xyz:NVDA-PERP', 'xyz:GOLD-PERP']],
  ['open btc, eth and sol', ['BTC-PERP', 'ETH-PERP', 'SOL-PERP']],
  ['zeig mir nvidia und gold', ['xyz:NVDA-PERP', 'xyz:GOLD-PERP']],
  ['compare btc, eth and sol', ['BTC-PERP', 'ETH-PERP', 'SOL-PERP']],
  ['Compare btc eth sol', ['BTC-PERP', 'ETH-PERP', 'SOL-PERP']],
  ['btc vs eth vs sol', ['BTC-PERP', 'ETH-PERP', 'SOL-PERP']],
  ['gold, xrp, sol, and btc please', ['xyz:GOLD-PERP', 'XRP-PERP', 'SOL-PERP', 'BTC-PERP']],
] as const;

// Catches: "Nothing fits this" for two markets, the gold coin in place of the gold future, and which of the two did better in place of the list.
it.each([false, true])('the search lists the named markets in their order, and Enter opens the first (phone: %s)', (phone) => {
  for (const [line, ids] of LINES) {
    const go = vi.fn(),
      plug = plugOf(),
      { c, lead } = createRoomCommand({ plug, here: () => null, go, visit: vi.fn(), onColours: () => undefined, phone });
    c.open();
    c.type(line);
    const { rows, at } = c.read();
    expect(
      rows.map((r) => r.id),
      line,
    ).toEqual(ids.map((id) => `market:${id}`));
    expect(at).toBe(0);
    expect(asked(plug, line, false, rows[0])).toBeNull();
    expect(lead(rows[0])).toEqual({ k: 'coin', id: ids[0].replace(/^.*:/, '').replace('-PERP', '') });
    c.run(rows[0]);
    expect(go).toHaveBeenCalledExactlyOnceWith(lead(rows[0]));
  }
});

const desk = (beside: Host['beside'], more: Partial<Plug> = {}) => {
  const open = vi.fn(),
    c = new Command({ ...plugOf(), ...more }, { here: () => 'ETH-PERP', open, ...(beside ? { beside } : {}) });
  c.open();
  return { c, open };
};
it('on the desk Enter hands the named markets to the charts, and says before it when it can’t', () => {
  const go = vi.fn();
  for (const [line, ids] of LINES) {
    const { c, open } = desk((markets) => ({ id: 'beside', title: 'TEST', kind: 'setting', go: () => go(markets.map((m) => m.id)) }));
    c.type(line);
    c.run(c.read().rows[0]);
    expect(go, line).toHaveBeenLastCalledWith(ids);
    expect(open).not.toHaveBeenCalled();
  }
  go.mockClear();
  const { c } = desk(() => ({ id: 'beside', title: 'TEST', kind: 'setting', off: 'No chart there.', go }));
  c.type('nvidia and gold');
  c.run(c.read().rows[0]);
  expect(go).not.toHaveBeenCalled();
  expect(c.read()).toMatchObject({ open: true, hint: 'No chart there.' });
});

it('a name nobody knows is said, and nothing is done', () => {
  const beside = vi.fn(),
    { c, open } = desk(beside);
  c.type('show me nvidia and blorf');
  expect(c.read().rows).toHaveLength(1);
  expect(c.read().rows[0]).toMatchObject({ id: 'step:none', off: 'No market here is called “blorf”.' });
  c.run(c.read().rows[0]);
  expect(beside).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

// Catches: a sentence about something else that is taken for a list of markets.
it('one market, the same one twice, a trade and a question keep their own answers', () => {
  const beside = vi.fn(),
    say = vi.fn(() => ({ draft: null, parts: [], problems: [], next: [] })),
    { c } = desk(beside, { say });
  for (const line of [
    'gold',
    'show me btc',
    'btc and bitcoin',
    'blorf',
    'show my trades',
    'how is btc and eth',
    'btc funding and gold',
    'compare btc eth',
    'btc vs eth',
  ]) {
    c.type(line);
    expect(
      c.read().rows.filter((r) => r.named),
      line,
    ).toEqual([]);
  }
  c.type('gold');
  expect(c.read().rows.map((r) => r.id)).toContain('market:PAXG-PERP');
  for (const line of ['buy btc and eth', 'close btc and eth', 'long btc, eth and sol']) {
    say.mockClear();
    c.type(line);
    expect(say, line).toHaveBeenCalled();
    expect(
      c.read().rows.filter((r) => r.named),
      line,
    ).toEqual([]);
  }
  expect(beside).not.toHaveBeenCalled();
});
