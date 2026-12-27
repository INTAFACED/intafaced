/** One trade has one stop: the same made-up account asked in the app's search (⌘K), on the public page and in Raycast. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { priceStepOf } from '../../../customer/src/features/trade/screen/perps/price-step';
import type { WorstDayMove } from '../../../customer/src/next/base/worst-day';
import { Command } from '../../../customer/src/next/base/command/command';
import { dangersOf } from '../../../customer/src/next/live/risk/dangers';
import { ownOf, symbolOf } from '../../../customer/src/next/live/risk/own.testkit';
import { openNight } from '../../../customer/src/next/night';
import { factsOf } from '../../../customer/src/next/night/facts';
import { Exchange, KINDS, NOW, random } from '../../../customer/src/next/night/storm.testkit';
import { DAY, text } from '../../../customer/src/next/night/sums';
import type { Account, Live, Market, MarketId, Plug, Position } from '../../../customer/src/next/plug';
import type { Leaving } from '../../../customer/src/next/plug/waits';
import { aroundOf } from './account';
import { tell } from './tell';

vi.stubGlobal('window', new EventTarget());
const { walkOf } = await import('../../../customer/src/next/live/risk/walk');
afterEach(() => void vi.useRealTimers());

type Walk = ReturnType<typeof walkOf>;
type Days = Readonly<Record<MarketId, WorstDayMove>>;
const partial = <T>(one: Partial<T>): T => one as T;
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: NOW }), watch: () => () => undefined });
const RUN = ['run by another account'];

/** What ⌘K fills in when somebody asks "Am I safe?" and presses its button. Null: it offers no stop. */
function inSearch(x: Exchange, days: Days, walk: Walk): { market: MarketId; stop: string } | null {
  const reading = x.reading();
  const facts = factsOf({ ...reading, until: NOW + DAY, known: new Set(RUN) });
  const held = reading.account.places.flatMap(({ positions }) => positions);
  const positions = held.map((one): Position => {
    const mark = reading.look.mark(one.coin)!;
    const stop = reading.account.orders.find(({ coin, kind }) => coin === one.coin && kind === 'stop');
    return partial<Position>({
      market: symbolOf(one.coin),
      side: one.side,
      size: text(one.size),
      mark: text(mark),
      entry: text(mark),
      value: text(one.value),
      profit: text(one.profit),
      margin: text(one.margin),
      leverage: String(one.leverage),
      marginMode: one.marginOwn ? 'isolated' : 'cross',
      liquidation: one.forcedClose === null ? null : text(one.forcedClose),
      room: null,
      stop: stop ? { orderId: stop.id, trigger: text(stop.trigger!), result: null, open: null } : null,
      target: null,
      guardsRead: 'known',
    });
  });
  const markets = held.map(({ coin }) => {
    const decimals = 6 - reading.look.market(coin)!.sizeDecimals;
    const rule = { tickSize: `0.${'1'.padStart(decimals, '0')}`, priceSignificantFigures: 5 };
    return partial<Market>({ id: symbolOf(coin), base: coin, quote: 'USDC', name: coin, kind: 'perp', group: 'crypto', open: true, sizeStep: '1', priceStep: (near) => priceStepOf(rule, near) }); // prettier-ignore
  });
  const prepareStop = vi.fn();
  const plug = partial<Plug>({
    mode: 'test',
    markets: live(markets),
    positions: live(positions),
    holdings: live([]),
    orders: live([]),
    dangers: live(dangersOf(aroundOf(reading, facts))),
    watchlist: { ...live([]), set: () => undefined },
    quotes: live({}),
    account: live(partial<Account>({})),
    who: live({ as: 'person', name: null, blocked: null } as const),
    quote: () => live(partial({})),
    book: () => live({ bids: [], asks: [] }),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    walkAway: live(partial<Leaving>({ walk })),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null), worstDay: live(days) }),
  });
  const box = new Command(plug, { here: () => markets[0]!.id, open: () => undefined, prepareStop }, { now: () => NOW });
  box.open('Am I safe?');
  const row = box.read().rows[0]!;
  if (row.acts?.[0]?.id === 'stop') box.run(row);
  box.close();
  const press = prepareStop.mock.calls[0]?.[0]?.press;
  return press ? { market: press.market, stop: press.stop } : null;
}
/** The price in "set an auto-sell (stop loss) for the whole position at 1,234.5". */
const priceIn = (todo: string | null): string | null =>
  /set (?:a stop loss|an auto-(?:sell|close) \(stop loss\)) for .+? at ([\d,.]*\d)/.exec(todo ?? '')?.[1]?.replace(/,/g, '') ?? null;
/** Each stop the public page names, until 07:00, by market. */
function onPage(x: Exchange, days: Days): ReadonlyMap<MarketId, string | null> {
  const night = openNight(
    {
      read: () => x.reading(),
      hours: () => null,
      worstDay: (id) => days[symbolOf(id)] ?? null,
      onNews: () => () => undefined,
    },
    () => NOW,
  );
  night.know();
  const { answer } = night.read();
  night.close();
  return new Map(answer!.why.flatMap(({ market, todo }) => (market === null ? [] : [[symbolOf(market), priceIn(todo)] as const])));
}
const inRaycast = (x: Exchange, days: Days) => {
  const { safe } = tell(x.reading(), RUN, days);
  return { market: safe.market === null ? null : symbolOf(safe.market.replace(/-PERP$/, '')), stop: priceIn(safe.todo) };
};

/** The app leaves out an order book that doesn't hold the whole trade, and then names no price for what shares its money. */
const bookIsShort = (x: Exchange) => x.held.some(({ book, size }) => book.reduce((all, [, one]) => all + one, 0) < Math.abs(size));

// Catches: another stop for the same trade, depending on where somebody asks: 5% on the public page, half the worst day in the search.
describe('one trade has one stop', () => {
  for (const kind of KINDS)
    it(`in the search, on the public page and in Raycast: ${kind}`, () => {
      vi.useFakeTimers({ now: NOW });
      const wrong: unknown[] = [];
      const seen = { alone: 0, several: 0, raycast: 0 };
      for (let i = 0; i < 200; i += 1) {
        const x = random(kind);
        // The rule is about trades without any stop. Beside them others have one.
        x.stops = i % 3 === 0 ? [] : x.stops.filter(({ whole }) => whole);
        x.closes = [];
        const days = Object.fromEntries(x.held.map(({ id }, n) => [symbolOf(id), { down: ['0.08', '0.17', '0.31'][(i + n) % 3]!, up: ['0.42', '0.09', '0.2'][(i + n) % 3]! }])); // prettier-ignore
        // One check of the account: the search shows it, and its line says below what the app couldn't read.
        const walk = walkOf(ownOf(x), days);
        const search = inSearch(x, days, walk);
        if (search === null || x.stops.some(({ id }) => symbolOf(id) === search.market)) continue;
        // The app doesn't read the money behind another list, and then its check says so. Everybody else can.
        if (bookIsShort(x) || walk.line.startsWith('I couldn’t read the money')) continue;
        const page = onPage(x, days).get(search.market) ?? null;
        // Nothing can close it by force, or the market takes no stop for all of it: then the page names no price that could differ.
        if (page === null) continue;
        const raycast = inRaycast(x, days);
        const named = raycast.market === search.market;
        if (page !== search.stop || (named && raycast.stop !== page)) wrong.push({ i, search, page, raycast });
        seen[x.held.length === 1 ? 'alone' : 'several'] += 1;
        if (named) seen.raycast += 1;
      }
      expect(wrong).toEqual([]);
      expect(Math.min(seen.alone, seen.several, seen.raycast)).toBeGreaterThan(5);
    });
});
