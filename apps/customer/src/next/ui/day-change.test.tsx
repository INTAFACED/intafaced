// @vitest-environment happy-dom
/** One share says one figure for its day, with the time it counts, wherever somebody meets it. TEST figures. */
import './desk/no-owner-stacks.testkit.ts';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shelf } from '../base/command/markets.ts';
import type { Row, Seen } from '../base/command/rows.ts';
import { answer } from '../base/command/typed.ts';
import { cell } from '../live/cell.ts';
import { movedOf } from '../live/markets/moved.ts';
import type { Account, Hold, Market, Plug, Preview, Quote, Said, Told } from '../plug.ts';
import type { Asset, Facts, Figures, Found, MarketsPart } from '../plug/markets.ts';
import { HouseIs, type House } from './columns/kit.tsx';
import { RowView } from './desk/CommandRow.tsx';
import { Engine, Shell } from './desk/core.tsx';
import { Strip, Watch } from './desk/parts/Markets.tsx';
import { asked } from './glass/asked.tsx';
import { MarketsRoom } from './glass/markets.tsx';
import { Own, Usual } from './glass/stage-own.tsx';
import { CoinIs } from './glass/stage.tsx';
import { PhoneCoin } from './phone/coin.tsx';
import { Opens } from './phone/opens.ts';
import { MarketsList } from './phone/room-markets.tsx';

vi.mock('./glass/pool.tsx', async (real) => ({
  ...(await real<object>()),
  Pane: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('./phone/pool.tsx', async (real) => ({
  ...(await real<object>()),
  Pane: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('./phone/lens.tsx', () => ({ Lens: () => null }));
vi.mock('./glass/stage-forms.tsx', () => ({}));
vi.mock('./glass/candles.tsx', () => ({ Candles: () => null, FITS: {}, LENGTHS: [] }));
vi.mock('./phone/candles.tsx', () => ({ PhoneCandles: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T) => cell<T>({ is: 'known', value, at: 1 });
const SUNDAY = Date.parse('2026-12-27T12:00:00Z'),
  CLOSED = Date.parse('2026-12-24T18:00:00Z'),
  SINCE = 'since New York closed, Thu 13:00';
const HOURS = [0, 1, 2].map((h) => ({ t: SUNDAY - (3 - h) * 3_600_000, o: 200, h: 201, l: 199, c: 200, v: 1 }));
type Kind = readonly [symbol: string, name: string, group: Market['group'], since: string | null];
const NVDA: Kind = ['NVDA', 'NVIDIA', 'stock', '0.0123'],
  DARK: Kind = ['AAPL', 'Apple', 'stock', null],
  OTHERS: readonly Kind[] = [
    ['BTC', 'Bitcoin', 'crypto', null],
    ['GOLD', 'Gold', 'metal', null],
    ['SP500', 'S&P 500', 'index', null],
    ['SMSN', 'Samsung', 'stock', null],
  ];

function world(kinds: readonly Kind[]) {
  // Somebody who holds a chart asks for nothing yet; whoever watches it does.
  const asks = vi.fn(() => () => undefined),
    candles = () => ({ read: () => ({ is: 'loading' }) as const, watch: asks, older: async () => false });
  const markets = kinds.map(([base, name, group]) =>
      partial<Market>({ id: `${base}-PERP`, base, name, group, kind: 'perp', open: true, quote: 'USDC', priceStep: () => '0.1' }),
    ),
    assets = kinds.map(([symbol, name, group]) =>
      partial<Asset>({
        id: symbol,
        symbol,
        name,
        group,
        main: `${symbol}-PERP`,
        future: `${symbol}-PERP`,
        own: null,
        markets: [`${symbol}-PERP`],
        about: null,
      }),
    ),
    // 0.65% down in 24 hours for all: whoever still reads that for NVIDIA shows it.
    quotes = Object.fromEntries(
      kinds.map(([symbol, , , move]) => [
        `${symbol}-PERP`,
        partial<Quote>({
          mark: '200',
          index: '200',
          change24h: '-0.0065',
          volume24h: '5000000',
          ...(move ? { sinceClose: { at: CLOSED, move } } : {}),
        }),
      ]),
    ),
    rows = Object.fromEntries(
      kinds.map(([symbol, , , move]) => [
        symbol,
        partial<Figures>({
          day: '-0.0065',
          ...(move ? { sinceClose: { at: CLOSED, move } } : {}),
          times: '1',
          volume: '5000000',
          counts: true,
        }),
      ]),
    ),
    assetOf = (id: string) => assets.find((a) => a.id === id || a.markets.includes(id))!;
  const plug = partial<Plug>({
    mode: 'test',
    who: known({ as: 'person' as const, name: 'TEST', blocked: null }),
    markets: known(markets),
    quotes: known(quotes),
    quote: (id) => known(quotes[id]!),
    candles,
    // The day by the hour of every market, which our service reads once for all: a list takes its small lines from it.
    lately: known(Object.fromEntries(markets.map((m) => [m.id, HOURS]))),
    preview: () => partial<Preview>({ problems: [] }),
    say: () => partial<Said>({ draft: null, problems: [] }),
    account: known(partial<Account>({ equity: '100', free: '100' })),
    positions: known([]),
    orders: known([]),
    trades: known([]),
    holdings: known([]),
    dangers: known([]),
    watchlist: { ...known(markets.map((m) => m.id)), set: () => undefined },
    daily: partial<MarketsPart>({
      assets: known(assets),
      asset: (id) => known(assetOf(id)),
      board: known({ rows, groups: [] }),
      moved: () => known(movedOf(assets, quotes, 'test')),
      lists: cell() as never,
      find: (w) => assets.filter((a) => a.name!.toLowerCase() === w.toLowerCase()).map((asset) => partial<Found>({ asset, why: null })),
    }),
  });
  return { plug, markets, asks };
}
type World = ReturnType<typeof world>;

const go = vi.fn();
const onDesk = ({ plug, markets }: World, what: ReactNode) => (
  <Engine.Provider value={plug}>
    <Shell.Provider value={{ market: markets[0]!.id, go, popup: go } as never}>{what}</Shell.Provider>
  </Engine.Provider>
);
const outside = ({ plug }: World, what: ReactNode) => (
  <HouseIs.Provider value={partial<House>({ plug, open: go, desk: go })}>
    <Opens.Provider value={go}>{what}</Opens.Provider>
  </HouseIs.Provider>
);
const found = (m: Market): Row =>
  partial<Row>({ id: `market:${m.id}`, title: m.name!, note: '', word: null, off: null, thing: { is: 'market', market: m } });
/** Every room in which somebody meets the first market, and the part of it that is about that market's day. */
const ROOMS: readonly (readonly [string, (w: World) => ReactNode, string])[] = [
  ['the desk’s list', (w) => onDesk(w, <Watch />), '.watchrow:not(.labels)'],
  ['the desk’s top line', (w) => onDesk(w, <Strip m={w.markets[0]!} />), '.stat0'],
  ['the desk’s search', (w) => onDesk(w, <RowView row={found(w.markets[0]!)} plug={w.plug} props={{}} />), '.k-end'],
  ['Markets', (w) => outside(w, <MarketsRoom trail={[]} back={go} shut={go} />), '.m-day'],
  ['its page', (w) => outside(w, <CoinIs id={w.markets[0]!.base} shown={null} free readOnly />), '.c-price p'],
  ['the phone’s list', (w) => outside(w, <MarketsList at={-1} />), '.have'],
  ['its page on the phone', (w) => outside(w, <PhoneCoin id={w.markets[0]!.base} at={0} />), '.c-now small'],
];

let box: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: SUNDAY });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(900);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(readonly tell: (seen: unknown[]) => void) {}
      observe = (target: Element) => this.tell([{ target, contentRect: { width: 900, height: 900 } }]);
      unobserve = () => undefined;
      disconnect = () => undefined;
    },
  );
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
async function part(w: World, [, draw, where]: (typeof ROOMS)[number]): Promise<HTMLElement> {
  await act(async () => root.render(draw(w)));
  const one = box.querySelector<HTMLElement>(where);
  if (!one) throw new Error(`nothing at ${where} in ${box.innerHTML.slice(0, 600)}`);
  return one;
}

describe('a day’s change', () => {
  // Catches: NVIDIA with one figure in Markets and another on the desk (#18561), or a figure since the close that is called 24h.
  it.each(ROOMS)('of a US share counts from the close in %s, and says which', async (...room) => {
    const it_ = await part(world([NVDA]), room);
    expect(it_.textContent).toContain('+1.23%');
    expect(it_.textContent).not.toMatch(/0\.65|24h/);
    const label = it_.querySelector(`[aria-label="${SINCE}"]`);
    expect(label?.getAttribute('title')).toBe(SINCE);
    expect(label?.textContent).toMatch(/^(NY|since NY close)$/);
  });

  // Catches: a coin, a metal, an index or a share from elsewhere said to count from New York, and an unknown close shown as zero.
  it.each(ROOMS.flatMap((room) => [DARK, ...OTHERS].map((kind) => [room[0], kind[1], room, kind] as const)))(
    'in %s stays the 24 hours for %s',
    async (_, __, room, kind) => {
      const it_ = await part(world([kind]), room);
      expect(it_.textContent).toContain('−0.65%');
      expect(it_.textContent).not.toMatch(/NY|New York/);
      expect(it_.innerHTML).not.toContain('New York');
      if (/page|top line/.test(room[0])) expect(it_.textContent).toContain('24h');
    },
  );

  // Catches: "Last 24h" over a × that was measured since the close, or the other way round (#19892).
  it.each([
    [NVDA, 'Since NY close1.0× usual', 'since NY close like any day', '+1.2%'],
    [DARK, 'Last 24h1.0× usual', 'the last 24h like any day', '−0.7%'],
  ])('of %s stands under the name of its time where it is compared with a usual day', async (kind, onPhone, beside, day) => {
    const w = world([kind]),
      asset = w.plug.daily!.asset(kind[0]).read();
    w.plug.daily!.facts = () =>
      known(partial<Facts>({ usual: [{ days: 1, count: 90, low: '-0.02', high: '0.02' }], alike: [], against: [] }));
    await act(async () => root.render(outside(w, <PhoneCoin id={kind[0]} at={0} />)));
    expect([...box.querySelectorAll('.cells div')].map((x) => x.textContent)).toContain(onPhone);
    if (asset.is !== 'known') throw new Error('not known');
    await act(async () => root.render(outside(w, <Usual a={asset.value} />)));
    expect(box.textContent).toContain(beside);
    expect(box.textContent).toContain(day);
  });

  // Catches: the sentence in the search and the answer in "Ask" saying another figure than the lists.
  it('is the same in words', () => {
    const line = (kind: Kind, text: string) => {
        const { plug, markets } = world([kind]),
          seen = partial<Seen>({ plug, host: { here: () => null, open: () => undefined }, now: () => SUNDAY, volume: new Map() });
        const said = answer(seen, shelf(markets), text);
        return `${said?.title} ${said?.note}`;
      },
      title = (kind: Kind, text: string) => asked(world([kind]).plug, text, false)?.title;
    expect(line(NVDA, 'nvda change')).toContain(`+1.23% NVDA ${SINCE}`);
    expect(line(NVDA, 'nvda price')).toContain(`+1.23% ${SINCE}`);
    expect(line(DARK, 'aapl change')).toContain('−0.65% AAPL in 24 hours');
    expect(title(NVDA, 'is nvidia up today')).toBe(`NVIDIA is up 1.23% ${SINCE}`);
    expect(title(DARK, 'is apple up today')).toBe('Apple is down 0.65% in 24 hours');
    expect(title(NVDA, 'which stock rose most today')).toBe(`NVIDIA rose most ${SINCE}`);
  });

  // Catches: one that is up 4.55% in the answer to "coins up more than 5%".
  it('names only what moved as far as they asked', () => {
    const { plug } = world([
        ['SEI', 'Sei', 'crypto', '0.1165'],
        ['ADA', 'Cardano', 'crypto', '0.05'],
        ['LDO', 'Lido', 'crypto', '0.0455'],
        ['BTC', 'Bitcoin', 'crypto', '-0.1674'],
      ]),
      found = (text: string) => asked(plug, text, false)?.lines.map((one) => one.words);
    expect(found('coins up more than 5%')).toEqual(['Sei']);
    expect(found('up at least 5% today')).toEqual(['Sei', 'Cardano']);
    expect(found('show me coins down more than 3%')).toEqual(['Bitcoin']);
    expect(asked(plug, 'coins up more than 20%', false)?.title).toMatch(/^Nothing rose more than 20% /);
  });

  // Catches: a share that fell since the close standing among those that rose, because the order went by another figure than the one beside it.
  it('orders what moved by the figure that is shown, and counts all of them over the same 24 hours', () => {
    const now = world([NVDA, DARK]).plug.daily!.moved().read();
    if (now.is !== 'known') throw new Error('not known');
    expect(now.value.up.map((a) => a.id)).toEqual(['NVDA']);
    expect(now.value.down.map((a) => a.id)).toEqual(['AAPL']);
    expect([now.value.rose, now.value.fell]).toEqual([0, 2]);
  });

  // Catches: a chart of its own asked for each share, only to know what it cost at the close.
  it.each(ROOMS.filter(([name]) => /list|Markets/.test(name)))('asks for nothing more in %s', async (...room) => {
    const w = world(['NVDA', 'TSLA', 'MSFT', 'META', 'AMZN', 'GOOGL', 'AMD', 'INTC'].map((s): Kind => [s, s, 'stock', '0.0123']));
    await part(w, room);
    expect(box.querySelectorAll(`[aria-label="${SINCE}"]`).length).toBeGreaterThanOrEqual(8);
    expect(w.asks).not.toHaveBeenCalled();
  });
});

describe('a coin’s own page', () => {
  // Catches: "−2.04% in 24h" beside $0.48 of a coin that fell 1.21%, worked out from −$0.01, and "0.00%" where its day is less than half a cent (#19893).
  it.each([
    ['-0.01', '-0.005887', '−$0.01−1.21%in 24h'],
    ['0', '-0.003145', '$0.00−0.65%in 24h'],
  ])('says how far a holding under a dollar moved, not how far its cents did (%s)', async (day, dayExact, says) => {
    const w = world([OTHERS[0]!]);
    const hype = {
      asset: 'BTC',
      name: 'Bitcoin',
      amount: '0.006976',
      price: '68.9',
      value: '0.4806464',
      cents: '0.48',
      change24h: '-0.0121',
    };
    Object.assign(w.plug, { holdings: known([{ ...hype, where: 'trading', day, dayExact }]) });
    await part(w, ['the column', (x: World) => outside(x, <Own id="BTC" />), '.own']);
    expect(box.querySelector('.has .g-lead span')!.textContent).toBe(says);
  });

  // Catches: "−$49.98 since you bought" over "bought at 150.01, −$49.99": one gain, once in the cents of the day's sum and once rounded by itself.
  it.each([
    ['144', '1177.095456', '-49.98', '-49.986344', '−$49.98'],
    ['150', '1226.1411', '-0.94', '-0.9407', '−$0.94'],
    ['156.4', '1278.4564536', '51.38', '51.3746536', '+$51.38'],
    // Its day isn't that gain: the exchange's record of a new account began after they bought. Both lines say what was gained since then.
    ['144', '1177.095456', '-12.3', '-49.986344', '−$49.99'],
  ])('says one gain of a coin bought today, at a price of %s', async (price, value, day, gain, says) => {
    const w = world([OTHERS[0]!]),
      own = { asset: 'BTC', name: 'Bitcoin', amount: '8.174274', price, value, cents: value, change24h: '0.01', where: 'trading' },
      bought = { at: Date.now() - 600_000, price: '150.01', cost: '1227.0818', gain };
    Object.assign(w.plug, { holdings: known([{ ...own, day, dayExact: gain, bought }]) });
    await part(w, ['the column', (x: World) => outside(x, <Own id="BTC" />), '.own']);
    expect(box.querySelector('.has .g-lead span b')!.textContent).toBe(says);
    expect(box.querySelector('.has .g-lead span')!.textContent).toContain('since you bought');
    expect(box.querySelector('.has-where b:last-child')!.textContent).toBe(says);
  });
  // Catches: the gain since three days ago written as what the coin did today, where the two happen to lie near each other.
  it('leaves the gain of a coin bought earlier as it is', async () => {
    const w = world([OTHERS[0]!]),
      own = { asset: 'BTC', name: 'Bitcoin', amount: '1', price: '100', value: '100', cents: '100', change24h: '0.01', where: 'trading' },
      bought = { at: Date.now() - 3 * 86_400_000, price: '99', cost: '99.006', gain: '0.994' };
    Object.assign(w.plug, { holdings: known([{ ...own, day: '1', dayExact: '0.9901', bought }]) });
    await part(w, ['the column', (x: World) => outside(x, <Own id="BTC" />), '.own']);
    expect(box.querySelector('.has .g-lead span')!.textContent).toBe('+$1.00+1.00%in 24h');
    expect(box.querySelector('.has-where b:last-child')!.textContent).toBe('+$0.99');
  });

  // Catches: "You have nothing of Bitcoin yet" on the Mac, and the whole of it in Search and on the phone, while it goes from the wallet to trading.
  it('says the same of a coin that is between two of their places as Search and the phone', async () => {
    const w = world([OTHERS[0]!]),
      coin = { asset: 'BTC', name: 'Bitcoin', price: '68', change24h: '0.01', day: '0.1', dayExact: '0.1' },
      lies = { ...coin, amount: '0.5', value: '34', cents: '34', where: 'trading' },
      goes = { ...coin, amount: '0.25', value: '17', cents: '17', where: 'trading', onItsWay: true };
    for (const [all, amount, worth] of [
      [[goes], '0.25', '$17.00'],
      [[lies, goes], '0.75', '$51.00'],
    ] as const) {
      Object.assign(w.plug, { holdings: known(all) });
      expect(asked(w.plug, 'how much btc do i have', false)?.title).toContain(amount);
      await part(w, ['the column', (x: World) => outside(x, <Own id="BTC" />), '.own']);
      expect(box.querySelector('.has .g-lead strong')!.textContent).toBe(worth);
      expect(box.querySelector('.has-where')!.textContent).toContain('0.25 BTC on its way');
      await act(async () => root.render(outside(w, <PhoneCoin id="BTC" at={0} />)));
      expect(box.textContent).toContain('On its way');
    }
  });

  // Catches: "Long" there to press again beside an order in the same coin that nobody has an answer to, or that was lost, and not a word of it.
  it.each([
    ['the column with its buttons', (w: World) => outside(w, <Own id="NVDA" />), '.own', 1],
    ['its page on the phone', (w: World) => outside(w, <PhoneCoin id="NVDA" at={0} />), '.c-now', 2],
  ] as const)('says in %s what became of an order in this coin, until somebody has read it', async (name, draw, where, later) => {
    const w = world([NVDA, OTHERS[0]!]),
      holds = cell<readonly Hold[]>({ is: 'known', value: [], at: 1 }),
      became = cell<readonly Told[]>({ is: 'known', value: [], at: 1 }),
      // Read on one page is read on the other: so each of them has an answer of its own.
      lost = (market: string, words: string): Told => ({ market, at: Date.now() + later, words, reached: false }),
      sent = (ago: number): Hold[] => [{ market: 'NVDA-PERP', since: Date.now() - ago, words: 'TEST no answer yet' }],
      says = () => [...box.querySelectorAll('.risk')].map((one) => one.textContent);
    const noticeScope = known('coin');
    Object.assign(w.plug, { holds, became, noticeScope });
    await part(w, [name, draw, where]);
    await act(async () => holds.set({ is: 'known', value: sent(1_000), at: 2 }));
    expect(says()).toEqual([]);
    await act(async () => holds.set({ is: 'known', value: sent(6_000), at: 3 }));
    expect(says()).toEqual(['TEST no answer yet']);
    await act(async () => {
      holds.set({ is: 'known', value: [], at: 4 });
      became.set({ is: 'known', value: [lost('BTC-PERP', 'TEST another coin'), lost('NVDA-PERP', 'TEST never arrived')], at: 4 });
    });
    expect(says()).toEqual(['TEST never arrivedGot it']);
    await act(async () => box.querySelector<HTMLButtonElement>('.risk button')!.click());
    expect(says()).toEqual([]);
    await act(async () => noticeScope.set({ is: 'known', value: 'another', at: 5 }));
    expect(says()).toEqual(['TEST never arrivedGot it']);
    await act(async () => noticeScope.set({ is: 'known', value: 'coin', at: 6 }));
    expect(says()).toEqual([]);
  });
});
