/**
 * What happened while the person was away: our notices, newest first. The service writes one for every order that filled, every deposit and every
 * change to the account, whether or not a page was open. The first page is read again and again; older ones are fetched when they are asked for.
 */
import { compare, dec, str, sub } from '../../../data/decimal';
import { fmtAmount, fmtPrice } from '../../../data/format';
import {
  listNotifications,
  markAllRead,
  markRead,
  unreadCount,
  type Notification,
} from '../../../features/notifications/screen/notify-api';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Live } from '../../plug';
import type { Inbox, MarketsPart, Message } from '../../plug/markets';
import { cell } from '../cell';
import { refusedAs } from '../orders/words';
import { has, live, map, derive, type Store } from '../store';
import type { MakeOwn } from './reads';

const PAGE = 20;
const EVERY_MS = 12_000;
/** A page that was hidden for a while hears of everything at once: only what is this new is announced, the rest stands in the list. */
const NEW_MS = 120_000;

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const figure = (value: unknown): string | null => {
  const one = text(value);
  return one !== null && dec(one) !== null ? one : null;
};
/** Titles of before still begin with "Practice · ". Your account says once, for all of it, that the money isn’t real. */
const bare = (title: string): string => title.replace(/^(Practice|Test) · /, '').trim();
const cap = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);
const coin = (market: string): string => market.replace(/^.*:/, '').replace(/-PERP$|[-/].*$/, '');
const EXIT = { stop_loss: 'stop', take_profit: 'target', liquidation: 'liquidation' } as const;
const HIT = { stop: 'Stop hit', target: 'Target hit', liquidation: 'Closed by the exchange' } as const;

function about(kind: string): Message['about'] {
  if (kind.startsWith('identity.')) return 'security';
  if (/^(wallet|pay|p2p)\.|deposit|profit_lock/.test(kind)) return 'money';
  if (/alert/.test(kind)) return 'alert';
  if (/^(trade|quant)\./.test(kind)) return 'order';
  return 'news';
}
function weight({ kind, severity }: Notification): Message['weight'] {
  if (severity === 'critical' || kind === 'trade.position.liquidated' || kind.startsWith('trade.exit_failed.')) return 'urgent';
  return severity === 'action' ? 'act' : 'calm';
}
/** The service's advice names pages of today's front. Here it names what stands beside the notice. */
const advice = (words: string): string =>
  words.replace(/If (?:this|that|it) was not you, .*$/s, 'If that wasn’t you, press “Somebody got in”.');
/** One fill in our own words, from its own figures. Null: it doesn't carry them, and then the service's words stand. */
function fill({ params }: Notification): Pick<Message, 'title' | 'words' | 'closes'> | null {
  const market = text(params.symbol) ?? text(params.marketId),
    qty = figure(params.qty),
    price = figure(params.price);
  if (!market || !qty || !price) return null;
  const exit = EXIT[text(params.exit) as keyof typeof EXIT],
    [result, fee, open, asset] = [figure(params.result), figure(params.fee), figure(params.stillOpen), text(params.asset)],
    sold = params.side === 'sell',
    what = `${sold ? 'Sold' : 'Bought'} ${fmtAmount(qty)} ${coin(market)}`,
    at = `at ${fmtPrice(price, null)}`;
  const title = exit ? `${coin(market)}: ${HIT[exit].toLowerCase()}` : what,
    said = exit ? `${what} ${at}.` : `Your order filled ${at}.`;
  if (!result || !fee || !open || !asset) return { title, words: said };
  // What the price alone made would read as the result, so the fee goes off first. In another coin it can't, and then it stands beside it.
  const net = asset === 'USDC' ? str(sub(dec(result)!, dec(fee)!)) : null,
    made = net ?? result,
    plus = compare(dec(made)!, 0n) > 0 ? '+' : '',
    left = compare(dec(open)!, 0n) === 0 ? 'The trade is closed.' : `${fmtAmount(open)} is still open.`;
  return {
    title,
    words: `${said} This fill alone made ${plus}${fmtAmount(made)}${net ? ' USDC after its fee' : `, before its fee of ${fmtAmount(fee)} ${asset}`}. ${left}`,
    ...(net ? { closes: { side: sold ? ('sell' as const) : ('buy' as const), size: qty, net, open, said } } : {}),
  };
}
export function messageOf(one: Notification): Message {
  const own = one.kind === 'trade.fill' ? fill(one) : null,
    market = text(one.params.symbol) ?? text(one.params.marketId);
  return {
    id: one.id,
    at: Date.parse(one.createdAt),
    about: about(one.kind),
    title: own?.title ?? cap(bare(one.title)),
    words: own?.words ?? advice(cap(one.body.trim())),
    ...(own?.closes ? { closes: own.closes } : {}),
    market,
    weight: weight(one),
    read: one.readAt !== null,
  };
}

interface First {
  items: readonly Notification[];
  cursor: string | null;
  unread: number;
}
async function readFirst(api: ApiClient, signal: AbortSignal): Promise<ApiResult<First>> {
  const [page, unread] = await Promise.all([listNotifications(api, { limit: PAGE }, signal), unreadCount(api, signal)]);
  if (!page.ok) return page;
  if (!unread.ok) return unread;
  return { ok: true, data: { items: page.data.items, cursor: page.data.nextCursor ?? null, unread: unread.data } };
}

/** Calls once for each new message of this person, and never for what stood there already. */
export const arrivalsOf =
  (now: Live<Inbox>, userId: Store<string | null>): MarketsPart['inbox']['arrives'] =>
  (hear) => {
    let known: { of: string | null; ids: Set<string> } | null = null;
    const look = (): void => {
      const at = now.read(),
        of = userId.read();
      if (!('value' in at)) return;
      const { list } = at.value;
      if (known?.of !== of) {
        known = { of, ids: new Set(list.map(({ id }) => id)) };
        return;
      }
      for (const one of [...list].reverse())
        if (!known.ids.has(one.id)) {
          known.ids.add(one.id);
          if (!one.read && Date.now() - one.at < NEW_MS) hear(one);
        }
    };
    look();
    return now.watch(look);
  };

export function createInbox(deps: { api: () => ApiClient; userId: Store<string | null>; own: MakeOwn }): MarketsPart['inbox'] {
  const { api, userId } = deps;
  const first = deps.own<First>('inbox', (signal) => readFirst(api(), signal), EVERY_MS, 'What happened can’t be read right now.');
  /** What was fetched beyond the first page, and what was read here before the service has said so. Both belong to one person. */
  const more = cell<{
    of: string | null;
    items: readonly Notification[];
    cursor: string | null | undefined;
    read: readonly string[];
    allBefore: number;
  }>();
  const EMPTY = { items: [], cursor: undefined, read: [] as readonly string[], allBefore: 0 };
  const extra = () => {
    const now = more.read(),
      of = userId.read();
    return 'value' in now && now.value.of === of ? now.value : { ...EMPTY, of };
  };
  const put = (what: Partial<Omit<ReturnType<typeof extra>, 'of'>>): void =>
    more.set({ is: 'known', value: { ...extra(), ...what }, at: Date.now() });

  const whole = derive((get) => {
    get(more);
    return map(get(first.now), ({ items, unread }): Inbox => {
      const { items: older, read, allBefore } = extra(),
        seen = new Set(items.map(({ id }) => id)),
        mine = new Set(read);
      const list = [...items, ...older.filter(({ id }) => !seen.has(id))].map((one) => {
        const message = messageOf(one);
        return mine.has(message.id) || message.at <= allBefore ? { ...message, read: true } : message;
      });
      // What was marked here and the count of before belong together: neither is ahead of the other.
      const here = items.filter((one) => one.readAt === null && mine.has(one.id)).length;
      return { list, unread: allBefore ? Math.min(unread, list.filter((one) => !one.read).length) : Math.max(0, unread - here) };
    });
  });
  const now = live<Inbox>(
    (get) => get(userId) ?? '',
    (get) => get(whole),
  );

  return {
    ...now,
    async mark(which) {
      const before = extra(),
        shown = now.read();
      // the newest one that stands here, and not the clock of this machine: what comes a moment later is still new
      const newest = 'value' in shown ? Math.max(0, ...shown.value.list.map(({ at }) => at)) : 0;
      put(which === 'all' ? { allBefore: newest } : { read: [...new Set([...before.read, ...which])] });
      const answer = which === 'all' ? await markAllRead(api()) : await markRead(api(), which);
      first.again();
      if (answer.ok) return { done: true };
      // Only this step goes back: another one may have been taken while this one was on its way.
      put(
        which === 'all'
          ? { allBefore: before.allBefore }
          : { read: extra().read.filter((id) => before.read.includes(id) || !which.includes(id)) },
      );
      return refusedAs(answer);
    },
    async older() {
      const page = first.now.read(),
        { cursor, items } = extra(),
        from = cursor === undefined ? (has(page) ? page.value.cursor : null) : cursor;
      if (!from) return false;
      const answer = await listNotifications(api(), { limit: PAGE, cursor: from });
      if (!answer.ok) return true;
      const have = new Set(items.map(({ id }) => id));
      put({ items: [...items, ...answer.data.items.filter(({ id }) => !have.has(id))], cursor: answer.data.nextCursor ?? null });
      return answer.data.nextCursor !== null;
    },
    arrives: arrivalsOf(now, userId),
  };
}
