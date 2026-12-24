/** What became of a person's coins and lists since they last looked. Every page of this browser writes down when somebody looked, and at what prices. */
import { compare, dec, ratio, roundScaled, str, sub, ZERO, type Scaled } from '../../../data/decimal';
import type { Dec, Known, Live, MarketId, Quote, Time } from '../../plug';
import type { Alert, Alerts, Asset, Away, Message } from '../../plug/markets';
import { cell } from '../cell';
import { asKnown } from '../market';
import { shown } from '../orders/words';
import { all, has, live, type Store } from '../store';

const MINUTE = 60_000;
/** Shorter than this nobody was away. */
const GONE_FOR = 30 * MINUTE;
const LOOK_MS = 20_000;
/** Prices older than this aren't what they saw. */
const FRESH = 2 * MINUTE;

interface Seen {
  at: Time;
  prices: Record<MarketId, Dec>;
}
export interface AwayReads {
  userId: Store<string | null>;
  assets: Store<Known<readonly Asset[]>>;
  quotes: Store<Known<Readonly<Record<MarketId, Quote>>>>;
  alerts: Store<Known<Alerts>>;
  /** What this person has or follows: markets, or coins by their name. */
  theirs(): readonly string[];
  now(): Time;
  page: { hidden(): boolean; watch(onChange: () => void): () => void };
  /** This browser's own shelf, which all its pages share. */
  shelf: Pick<Storage, 'getItem' | 'setItem'>;
}

const keyOf = (user: string | null) => `intafaced.next.${user ?? 'visitor'}.seen`;
/** Anything can lie on the shelf: only a time and prices count. */
function seenOn(shelf: AwayReads['shelf'], user: string | null): Seen | null {
  try {
    const one = JSON.parse(shelf.getItem(keyOf(user)) ?? 'null') as Partial<Seen> | null;
    return typeof one?.at === 'number' && one.prices && typeof one.prices === 'object' ? { at: one.at, prices: one.prices } : null;
  } catch {
    return null;
  }
}

const dollars = (price: Dec): string => `$${shown(price)}`;
const rangSince = (alert: Alert, since: Time, asset: Asset | undefined): Message[] =>
  alert.rang && alert.rang.at > since
    ? [
        {
          id: `alert:${alert.id}:${alert.rang.at}`,
          at: alert.rang.at,
          about: 'alert',
          title: `${asset?.symbol ?? alert.market} ${alert.way === 'up' ? 'rose' : 'fell'} to ${dollars(alert.price)}`,
          words: alert.note ?? 'The price you asked for.',
          market: alert.market,
          weight: 'calm',
          read: false,
        },
      ]
    : [];

const apart = (x: Scaled): Scaled => (x < ZERO ? -x : x);

export function createAway(reads: AwayReads): { away: Live<Away | null>; start(): () => void } {
  /** Whose, and what they saw before they left. It stands until they leave again. */
  const before = cell<{ user: string | null; seen: Seen } | null>({ is: 'known', value: null, at: 0 });
  let looked: { user: string | null; at: Time } | null = null;

  function look() {
    if (reads.page.hidden()) return;
    const [user, now] = [reads.userId.read(), reads.now()];
    const was = seenOn(reads.shelf, user);
    // while the exchange is silent nothing is written, and they are here all the same
    const here = looked?.user === user ? looked.at : 0;
    looked = { user, at: now };
    if (was && now - Math.max(was.at, here) >= GONE_FOR) before.set({ is: 'known', value: { user, seen: was }, at: now });
    const [quotes, list] = [reads.quotes.read(), asKnown(reads.assets.read())];
    // without prices nothing is written, so what they saw last stays
    if (quotes.is !== 'known' || now - quotes.at > FRESH || !has(list)) return;
    const prices: Seen['prices'] = {};
    for (const one of reads.theirs()) {
      const asset = list.value.find((x) => x.id === one || x.markets.includes(one));
      const mark = asset && quotes.value[asset.main]?.mark;
      if (mark) prices[asset.main] = mark;
    }
    try {
      reads.shelf.setItem(keyOf(user), JSON.stringify({ at: now, prices } satisfies Seen));
    } catch {
      // a full or locked shelf: then nobody can say later what changed
    }
  }

  const away = live<Away | null>(
    // what is said about one absence says nothing about the next
    (get) => {
      const last = asKnown(get(before));
      return `${get(reads.userId) ?? ''}:${(has(last) && last.value?.seen.at) || ''}`;
    },
    (get) => {
      const last = asKnown(get(before));
      const from = has(last) && last.value?.user === get(reads.userId) ? last.value.seen : null;
      if (!from) return { value: null, at: reads.now() };
      const alerts = asKnown(get(reads.alerts));
      return all([asKnown(get(reads.assets)), asKnown(get(reads.quotes))], (list, quotes): Away => {
        const rows = Object.entries(from.prices).flatMap(([id, price]) => {
          const asset = list.find((one) => one.markets.includes(id));
          const [was, is] = [dec(price), dec(quotes[id]?.mark)];
          const change = was && is !== null ? ratio(sub(is, was), was) : null;
          return asset && change !== null ? [{ asset, from: price, change }] : [];
        });
        return {
          since: from.at,
          moved: rows
            .sort((a, b) => compare(apart(b.change), apart(a.change)))
            .map((one) => ({ ...one, change: str(roundScaled(one.change, 5)) })),
          told: (has(alerts) ? alerts.value.list : [])
            .flatMap((one) =>
              rangSince(
                one,
                from.at,
                list.find((asset) => asset.markets.includes(one.market)),
              ),
            )
            .sort((a, b) => b.at - a.at),
          ...(has(alerts) ? {} : { unread: ['told'] as const }),
        };
      });
    },
  );

  return {
    away,
    start() {
      look();
      const every = setInterval(look, LOOK_MS);
      const stops = [reads.page.watch(look), reads.userId.watch(look)];
      return () => {
        clearInterval(every);
        for (const stop of stops) stop();
      };
    },
  };
}
