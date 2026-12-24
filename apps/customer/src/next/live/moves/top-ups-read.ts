/** The automatic top-up, joined to the services behind it: the trade, what it holds, and what our service has written down for it. */
import { AUTO_TOP_UP_GET, AUTO_TOP_UP_OFF, AUTO_TOP_UP_SET } from '@intafaced/contracts/trade-auto-top-up-procedures';
import { venueApi, type VenueIsolatedMargin, type VenueMarket, type VenuePosition } from '../../../features/trade/plain';
import { reloadAllVenueReads } from '../../../features/trade/venue/venue-reads';
import type { ApiResult } from '../../../shared/api';
import type { Live, MarketId, Problem, Short, TopUp } from '../../plug';
import type { createAccess } from '../access';
import * as account from '../account';
import { endWith } from '../orders/margin';
import { coinOf, refusedAs, type Refusal } from '../orders/words';
import { api } from '../services';
import { derive, has, live, map, perKey, type Answer, type Get, type Store } from '../store';
import { createTopUps, topUpOf, type End, type TopUpView, type TradeNow } from './top-ups';

const READ_MS = 10_000;
const calls = () => {
  const { call } = api.read();
  return {
    get: (owner: string, symbol: string, signal?: AbortSignal): Promise<ApiResult<TopUpView>> =>
      call(AUTO_TOP_UP_GET, { owner, symbol }, signal ? { signal } : {}),
    set: (owner: string, symbol: string, { at, each, most }: { at: string; each: string; most: string }): Promise<ApiResult<TopUpView>> =>
      // One total for all trades is what their own limits add up to, so nobody types a second one.
      call(AUTO_TOP_UP_SET, { owner, symbol, triggerLevel: at, amountEach: each, cap: most, capsAddUp: true }),
    off: (owner: string, symbol: string): Promise<ApiResult<TopUpView>> => call(AUTO_TOP_UP_OFF, { owner, symbol }),
  };
};
const kept = perKey((symbol) =>
  account.own<TopUpView>(
    (one) => `next-top-up:${one}:${symbol}`,
    async (_, one, signal) => {
      const now = await calls().get(one, symbol, signal);
      return now.ok ? { ok: true as const, data: { value: now.data, asOf: new Date().toISOString() } } : now;
    },
    READ_MS,
  ),
);
const behind = perKey((symbol) =>
  account.own<VenueIsolatedMargin>(
    (one) => `next-own-margin:${one}:${symbol}`,
    (from, one, signal) => from.isolatedMargin(one, { symbol }, signal),
    READ_MS,
  ),
);

/** Why nothing can go into this trade by itself. Null: it can. */
const cant = (symbol: MarketId, position: VenuePosition | undefined): Refusal | null =>
  position === undefined
    ? { refused: 'next.nothing_open', words: `You have no open trade in ${coinOf(symbol)}.` }
    : position.marginMode === 'isolated'
      ? null
      : {
          refused: 'next.margin_shared',
          words: `Your ${coinOf(symbol)} ${position.side} shares the margin of your whole account, so all your free money holds it already.`,
        };
/** Only said beside it, so what the lists show is enough. */
const stopOf = (symbol: MarketId): string | null => {
  const now = account.positions.read();
  return 'value' in now ? (now.value.find((one) => one.market === symbol)?.stop?.trigger ?? null) : null;
};
function tradeOf(
  position: VenuePosition,
  market: VenueMarket,
  margin: VenueIsolatedMargin,
  view: Pick<TopUpView, 'setting' | 'topUps'>,
  allowed: boolean | null,
): TradeNow {
  return {
    base: coinOf(position.symbol),
    side: position.side,
    size: position.size,
    mark: position.markPrice,
    margin: position.margin,
    result: position.unrealisedPnl,
    free: margin.free,
    stop: stopOf(position.symbol),
    step: () => market.tickSize,
    endWith(more): End {
      const end = endWith(margin, { market }, 'add', more);
      return typeof end === 'object' ? end.at : end === 'none' ? 'none' : null;
    },
    set: topUpOf(view),
    allowed,
  };
}

export function joinTopUps({
  acting,
  standing,
  whileAsked,
  mayStop,
  allow,
}: {
  readonly acting: ReturnType<typeof createAccess>['acting'];
  readonly standing: () => Short;
  readonly whileAsked: <T>(store: Store<T>) => () => T;
  /** The permission of the stops signs top-ups as well. */
  readonly mayStop: (get: Get) => boolean | null;
  readonly allow: () => { readonly words: string | null; readonly next: NonNullable<Problem['next']> };
}) {
  const seen = (get: Get, symbol: MarketId): Answer<TradeNow> | { readonly why: string } => {
    const [held, rules, margin, view] = [account.heldPositions(get), get(account.ownListing), behind(symbol)(get), kept(symbol)(get)];
    if (!has(held)) return held;
    const position = held.value.find((one) => one.symbol === symbol);
    const no = cant(symbol, position);
    if (no) return { why: no.words };
    if (!has(rules)) return rules;
    if (!has(margin)) return margin;
    if (!has(view)) return view;
    const market = rules.value.find((one) => one.symbol === symbol);
    return position && market
      ? { value: tradeOf(position, market, margin.value, view.value, mayStop(get)), at: margin.at }
      : { why: 'This market can’t be read right now.' };
  };
  const glances = perKey((symbol) => whileAsked(derive((get) => seen(get, symbol))));
  const topUps = createTopUps({
    calls,
    acting,
    standing,
    allow() {
      const { words, next } = allow();
      return {
        words:
          words ??
          'Allow INTAFACED to add margin for you. It is the permission that runs your stops too. Your wallet signs once; it can trade, and never withdraw.',
        next,
      };
    },
    moved: reloadAllVenueReads,
    glance(symbol) {
      const now = glances(symbol)();
      if ('why' in now) return { why: now.why };
      return 'value' in now ? now.value : { why: 'Reading what this trade holds.', reading: true };
    },
    async fresh(owner, symbol): Promise<TradeNow | Refusal> {
      const from = venueApi(api.read());
      const [held, margin, view, agent] = await Promise.all([
        from.positions(owner),
        from.isolatedMargin(owner, { symbol }),
        calls().get(owner, symbol),
        from.protectionAgent(owner),
      ]);
      if (!held.ok) return refusedAs(held);
      const position = held.data.value.find((one) => one.symbol === symbol);
      const no = cant(symbol, position);
      if (no) return no;
      for (const one of [margin, view, agent]) if (!one.ok) return refusedAs(one);
      const rules = account.ownListing.read();
      const market = has(rules) ? rules.value.find((one) => one.symbol === symbol) : undefined;
      if (!position || !market || !margin.ok || !view.ok || !agent.ok)
        return { refused: 'next.unread', words: 'It can’t be read right now.' };
      return tradeOf(position, market, margin.data.value, view.data, agent.data.approved);
    },
  });
  const states = perKey((symbol) => live(account.whose, (get) => map(kept(symbol)(get), topUpOf)));
  return { ...topUps, of: (market: MarketId): Live<TopUp | null> => states(market) };
}
