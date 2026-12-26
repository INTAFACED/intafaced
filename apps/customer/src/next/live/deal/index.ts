/** `plug.deal`: one trade of the person who is signed in, by its address. It reads the lists that are there and keeps none of its own. */
import { VENUE_OWN_ACTIONS_LIST, type VenueOwnActions } from '@intafaced/contracts/trade-venue-own-actions-procedures';
import type { VenueFill, VenueFundingPayment } from '../../../features/trade/venue-api';
import type { Hold, Known as KnownNow, Live, Time, Told } from '../../plug';
import type { Deal } from '../../plug/deal';
import * as account from '../account';
import { listed as everything } from '../money/lists';
import { isHere, settled } from '../money/settled';
import { endOf, openOf, type Listed } from '../orders/record';
import { api } from '../services';
import { all, has, kept, live, LOADING, perKey, type Answer, type Get } from '../store';
import { walked } from '../trades-of';
import { dealOf, runAt, type Known, type Run } from './tell';

const DAY_MS = 86_400_000;
const NOBODYS = 'There is no trade of yours at this address.';

const signedIn = perKey((key) => {
  const [market = '', since = '', until = ''] = key.split(' ');
  return account.own<VenueOwnActions>(
    (one) => `next-own-actions:${one}:${key}`,
    async (_venue, owner, signal) => {
      const now = await api.read().call(VENUE_OWN_ACTIONS_LIST, { owner, symbol: market, since, ...(until ? { until } : {}) }, { signal });
      return now.ok ? { ok: true, data: { value: now.data, asOf: now.data.asOf } } : now;
    },
    // What is over doesn't change any more.
    until ? 600_000 : 5_000,
    15_000,
  );
});

/** Every trade of one market, the oldest first. What began before the first of these fills is left out. */
const runsIn = perKey((market) =>
  kept(({ fills, funding }: { fills: readonly VenueFill[]; funding: readonly VenueFundingPayment[] }) => {
    const here = <T extends { symbol: string }>(rows: readonly T[]) => rows.filter((one) => one.symbol === market);
    const { ended, running, unshared } = walked(here(fills), here(funding));
    return [
      ...[...ended, ...unshared].map((it): Run => ({ it, end: it.trade.closedAt })).sort((a, b) => a.end! - b.end!),
      ...running.map((it): Run => ({ it, end: null })),
    ];
  }),
);

function lists(get: Get): { rows: Listed[]; gaps: string[]; at: Time } | null {
  const [open, over] = [get(account.orders), get(account.past)];
  if (open.is === 'loading' || over.is === 'loading') return null;
  return {
    // One that is on both lists has just ended.
    rows: [...('value' in open ? open.value.map(openOf) : []), ...('value' in over ? over.value.map(endOf) : [])],
    gaps: 'value' in open && 'value' in over ? [] : ['The list of your orders can’t be read right now.'],
    at: Math.max('at' in open ? open.at : 0, 'at' in over ? over.at : 0),
  };
}

/** What the engine knows of what was just sent. */
export interface Lately {
  readonly holds: Live<readonly Hold[]>;
  readonly became: Live<readonly Told[]>;
}
const same = (market: string) => (one: { market: string }) => one.market === market;
const valueOf = <T>(one: KnownNow<readonly T[]>): readonly T[] => ('value' in one ? one.value : []);

const opened = (get: Get, market: string): boolean => {
  const held = get(account.positions);
  return 'value' in held && held.value.some(same(market));
};

/** Whether all history needed for a trade opened at `openedAt` has settled. Without `openedAt`, wait for the full history. */
export const historyReady = (get: Get, openedAt: Time | null): boolean => (openedAt === null ? get(settled) : isHere(get, openedAt));

export function createDeal({ holds, became }: Lately): (market: string, id: string | null) => Live<Deal> {
  /** What was signed in the time this trade needs. The week's list is one read for every trade in it. */
  const signedFor = (get: Get, market: string, run: Run | null, rows: readonly Listed[]): Answer<VenueOwnActions> => {
    const week = signedIn(`${market} ${account.since}`);
    const start = run?.it.steps[0]!.at ?? null;
    const sent = run && rows.find((one) => one.order.id === run.it.steps[0]!.fill.venueClientOrderId && !one.order.undated)?.order.at;
    // An order can wait long before it fills. Where nobody lists when it was sent, a day before it is read.
    const from = start === null ? null : sent ? Math.min(sent, start) - 120_000 : start - DAY_MS;
    const narrow = (): Answer<VenueOwnActions> =>
      signedIn(`${market} ${new Date(from!).toISOString()} ${run!.end === null ? '' : new Date(run!.end + 1_000).toISOString()}`.trim())(
        get,
      );
    if (from !== null && from < Date.parse(account.since)) return narrow();
    const now = week(get);
    const cut = has(now) && now.value.more && from !== null && from < Date.parse(now.value.actions[0]?.at ?? '');
    return cut ? narrow() : now;
  };

  /** Undefined: these lists don't say. */
  const look = (
    get: Get,
    market: string,
    id: string | null,
    fills: readonly VenueFill[],
    funding: readonly VenueFundingPayment[],
    at: Time,
  ): Deal | typeof LOADING | undefined => {
    const listed = lists(get);
    const held = get(account.positions);
    if (!listed || held.is === 'loading') return LOADING;
    const position = ('value' in held ? held.value.find(same(market)) : null) ?? null;
    const runs = runsIn(market)({ fills, funding });
    const open = runs.at(-1)?.end === null;
    // What is open and has no beginning here is told by the longer list.
    if (id === null && position && !open) return undefined;
    const heldHolds = get(holds);
    const heldTold = get(became);
    const base: Known = {
      market,
      runs,
      signed: [],
      listed: listed.rows.filter((one) => one.order.market === market),
      holds: valueOf(heldHolds).filter(same(market)),
      told: valueOf(heldTold).filter(same(market)),
      position: open ? position : null,
      now: Math.max(at, listed.at, 'at' in held ? held.at : 0, 'at' in heldHolds ? heldHolds.at : 0, 'at' in heldTold ? heldTold.at : 0),
    };
    const run = id === null ? (runs.at(-1) ?? null) : runAt(base, id);
    const signed = signedFor(get, market, run, base.listed);
    if (!has(signed) && signed.missing === 'loading') return LOADING;
    const deal = dealOf(
      { ...base, signed: has(signed) ? signed.value.actions : [], now: has(signed) ? Math.max(base.now, signed.at) : base.now },
      id,
    );
    if (!deal) return undefined;
    const gaps = [
      ...deal.gaps,
      ...listed.gaps,
      ...(has(signed) ? [] : ['What you changed on it can’t be read right now.']),
      ...(has(signed) && signed.value.more && (deal.openedAt ?? 0) < Date.parse(signed.value.actions[0]?.at ?? '')
        ? ['Its oldest changes aren’t listed.']
        : []),
      ...(deal.fills.length > 0 && !deal.asked ? ['What its first order asked for isn’t listed any more.'] : []),
    ];
    return { ...deal, gaps };
  };

  const deals = perKey((key) => {
    const at = key.indexOf(' ');
    const [market, id] = [key.slice(0, at), key.slice(at + 1) || null];
    // An answer about this trade stays while the lists are read again. "The trade here now" resets when the open position changes.
    const whose = (get: Get): string => {
      const base = account.whose(get);
      if (id !== null) return base;
      const held = get(account.positions);
      const pos = 'value' in held ? (held.value.find(same(market)) ?? null) : undefined;
      return `${base} ${pos ? `${pos.side}:${pos.openedAt ?? ''}` : pos === null ? 'flat' : held.is}`;
    };
    return live<Deal>(whose, (get): Answer<Deal> => {
      const week = all([account.readFills(get), account.funding(get)], (fills, funding) => ({ fills, funding }));
      if (!has(week)) return week;
      const now = look(get, market, id, week.value.fills, week.value.funding, week.at);
      if (now) return 'missing' in now ? now : { ...week, value: now };
      // It began before those seven days, so the list from the first day on is asked, and only then.
      const every = get(everything);
      if (!has(every)) return every;
      const silent = every.value.gaps.find((one) => one.of === 'trading' && !one.came);
      if (silent) return { missing: 'unread', why: `${silent.words}.` };
      const long = look(get, market, id, every.value.fills, every.value.funding, every.at);
      // What it paid before then isn't here yet, so nobody knows what it came to. Without an openedAt, wait until all history is settled.
      if (long && !('missing' in long) && !historyReady(get, long.openedAt)) return LOADING;
      if (long) return 'missing' in long ? long : { ...every, value: long };
      return {
        missing: 'unread',
        why:
          id !== null ? NOBODYS : opened(get, market) ? 'The exchange doesn’t list how this trade began.' : 'You have no trade here yet.',
      };
    });
  });
  return (market, id) => deals(`${market} ${id ?? ''}`);
}
