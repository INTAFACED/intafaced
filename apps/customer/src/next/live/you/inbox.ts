/**
 * What happened while the person was away: our notices, newest first. The service writes one for every order that filled, every deposit and every
 * change to the account, whether or not a page was open. The first page is read again and again; older ones are fetched when they are asked for.
 */
import { compare, dec, fractionDigits, minOf, ratio, roundScaled, str, sub, sumOf, times } from '../../../data/decimal';
import { fmtAmount, fmtPrice, fmtUsd } from '../../../data/format';
import {
  listNotifications,
  markAllRead,
  markRead,
  unreadCount,
  type Notification,
} from '../../../features/notifications/screen/notify-api';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { sizeAfterFill } from '../../base/fill-words';
import { day, hour } from '../../base/locale';
import { stopNoun } from '../../base/stop-words';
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
const HIT = { stop: 'Stop loss hit', target: 'Take profit hit', liquidation: 'Liquidated or closed by the exchange' } as const;

/** The notice that asks how a letter to Support went. It opens that letter, where the question stands. */
const ASKS_HOW = 'support.rate_request';
function about(kind: string): Message['about'] {
  if (kind === ASKS_HOW) return 'support';
  if (/^(identity|protocol\.protected_account|money\.guard)\./.test(kind)) return 'security';
  if (/^(money|wallet|pay|p2p|bank)\.|deposit|profit_lock/.test(kind)) return 'money';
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
/** What we say in our own words. */
type Own = Pick<Message, 'title' | 'words' | 'closes' | 'fills'>;
type Part = NonNullable<Message['fills']>[number] & { result: string | null; fee: string | null };
/** Every fill of the order. Null: one of them can't be read, and a sum without it would be wrong. */
function partsOf(told: unknown): readonly [Part, ...Part[]] | null {
  if (!Array.isArray(told)) return null;
  const parts = told.flatMap((one: unknown): Part[] => {
    if (typeof one !== 'object' || one === null) return [];
    const { id, at, qty, price, result, fee, stillOpen } = one as Record<string, unknown>,
      [size, paid] = [figure(qty), figure(price)];
    if (typeof id !== 'string' || typeof at !== 'number' || !size || !paid) return [];
    return [{ id, at, size, price: paid, left: figure(stillOpen), result: figure(result), fee: figure(fee) }];
  });
  const [first, ...more] = parts;
  return first && parts.length === told.length ? [first, ...more] : null;
}
const sumUp = (all: readonly (string | null)[]): string => str(sumOf(all.map((one) => dec(one) ?? 0n)));
interface Whole {
  qty: string;
  price: string;
  result: string | null;
  fee: string | null;
  open: string | null;
}
/** The whole order out of its fills. What closed something counts for the result, and what it left is the least that was left after any of them. */
function wholeOf(parts: readonly [Part, ...Part[]]): Whole {
  const closing = parts.filter(({ result, fee }) => result && fee),
    qty = sumUp(parts.map(({ size }) => size)),
    worth = sumOf(parts.map(({ size, price }) => times(dec(size)!, dec(price)!))),
    even = parts.every(({ price }) => compare(dec(price)!, dec(parts[0].price)!) === 0),
    // One place finer than the prices it is made of.
    fine = 1 + Math.max(...parts.map(({ price }) => fractionDigits(price) ?? 0));
  return {
    qty,
    price: even ? parts[0].price : str(roundScaled(ratio(worth, dec(qty)!) ?? 0n, fine)),
    result: closing.length ? sumUp(closing.map(({ result }) => result)) : null,
    fee: closing.length ? sumUp(closing.map(({ fee }) => fee)) : null,
    // One that went on and opened the other side left nothing of the kind.
    open: parts.every(({ left }) => left) ? str(minOf(parts.map(({ left }) => dec(left)!))!) : null,
  };
}
/**
 * One order in our own words, from its own figures: once, however many fills it took. Whatever it says of the trade is what was so then, because it is
 * read days later too. Null: it doesn't carry its figures, and then the service's words stand.
 */
function fill({ params }: Notification): Own | null {
  const market = text(params.symbol) ?? text(params.marketId),
    parts = partsOf(params.fills);
  const { qty, price, result, fee, open } = parts
      ? wholeOf(parts)
      : {
          qty: figure(params.qty),
          price: figure(params.price),
          result: figure(params.result),
          fee: figure(params.fee),
          open: figure(params.stillOpen),
        },
    asset = text(params.asset);
  if (!market || !qty || !price) return null;
  const exit = EXIT[text(params.exit) as keyof typeof EXIT],
    sold = params.side === 'sell',
    // An order over time: these are its pieces so far.
    whole = figure(params.ofTotal),
    what = `${sold ? 'Sold' : 'Bought'} ${fmtAmount(qty)} ${whole ? `of ${fmtAmount(whole)} ` : ''}${coin(market)}`,
    average = parts?.some((one) => one.price !== parts[0].price) ? ' on average' : '',
    at = `at ${fmtPrice(price, null)}${average}`;
  const fills = parts
    ? { fills: parts.map(({ id, at: when, size, price: paid, left }) => ({ id, at: when, size, price: paid, left })) }
    : {};
  const hitLabel = exit ? HIT[exit].toLowerCase() : null;
  const title = hitLabel ? `${coin(market)}: ${hitLabel}` : what,
    said = exit ? `${what} ${at}.` : `${whole ? 'Spread order fill' : 'Filled'} ${at}.`;
  if (!result || !fee || !asset) return { title, words: said, ...fills };
  // What the price alone made would read as the result, so the fee goes off first. In another coin it can't, and then it stands beside it.
  const net = asset === 'USDC' ? str(sub(dec(result)!, dec(fee)!)) : null,
    made = net ?? result,
    plus = compare(dec(made)!, 0n) > 0 ? '+' : '',
    sum = `${plus}${fmtAmount(made)}${net ? ' USDC after closing fees' : ` before fees. Fee ${fmtAmount(fee)} ${asset}`}`;
  if (!open) return { title, words: `${said} Realized PnL ${sum}.`, ...fills };
  const left = sizeAfterFill(compare(dec(open)!, 0n) === 0 ? null : `${fmtAmount(open)} ${coin(market)}`);
  return {
    title,
    ...fills,
    words: `${said} Realized PnL ${sum}. ${left}`,
    ...(net ? { closes: { side: sold ? ('sell' as const) : ('buy' as const), size: qty, net, open, said } } : {}),
  };
}
/** A warning in the words of when it was given: what it warned of may be over by the time somebody reads it. Null: the service's words stand. */
function warning({ kind, params }: Notification): Own | null {
  const of = (name: string): string | null => figure(params[name]),
    dollars = (one: string): string =>
      text(params.asset)?.startsWith('USDC') === false ? `${fmtAmount(one)} ${text(params.asset)}` : fmtUsd(one);
  if (kind === 'trade.margin_use') {
    const [use, used, value] = [of('use'), of('used'), of('value')];
    if (!use || !used || !value) return null;
    return {
      title: `Margin use reached ${fmtAmount(use)}%`,
      words: `Margin used then: ${dollars(used)} of ${dollars(value)}. Higher margin use increases liquidation risk. Adding funds or reducing positions lowers margin use.`,
    };
  }
  const market = text(params.symbol),
    name = market && coin(market);
  if (!name) return null;
  if (kind === 'trade.exit_failed.stop_loss' || kind === 'trade.exit_failed.take_profit') {
    const [price, amount, exit] = [of('price'), of('amount'), kind.endsWith('stop_loss') ? stopNoun() : 'take profit'];
    if (!price || !amount) return null;
    if (params.trying === 'to_close')
      return {
        title: `${name}: ${exit} still closing`,
        words: `${fmtAmount(amount)} ${name} is not closed yet after the ${exit} at ${fmtPrice(price, null)}. We keep trying. Don’t place a second order.`,
      };
    if (params.trying === 'to_set')
      return {
        title: `${name}: ${exit} not set yet`,
        words: `${fmtAmount(amount)} ${name} has no ${exit} at ${fmtPrice(price, null)} yet. We keep trying to set it.`,
      };
    return {
      title: `${name}: ${exit} failed`,
      words: `${fmtAmount(amount)} ${name} is no longer covered by the ${exit} at ${fmtPrice(price, null)}. Check your exit orders.`,
    };
  }
  const [level, reached, asked] = [of('level'), of('ratio'), of('asked')];
  if (!level || !reached || !asked) return null;
  if (kind === 'trade.risk.margin_call')
    return {
      title: `${name}: margin call`,
      words: `Margin ratio reached ${fmtAmount(reached)}%. Your alert level: ${fmtAmount(level)}%. Margin needed then to return to it: ${dollars(asked)}.`,
    };
  if (kind === 'trade.risk.liquidation')
    return {
      title: `${name}: liquidation risk`,
      words: `Margin ratio reached ${fmtAmount(reached)}%. Liquidation at ${fmtAmount(level)}%. Margin needed then to return to that level: ${dollars(asked)}.`,
    };
  return null;
}
/** Several can be read one after the other, so each says when it was asked for. */
function traderRead({ title, body, params }: Notification): Own | null {
  const at = Date.parse(text(params.askedAt) ?? '');
  return Number.isNaN(at) ? null : { title, words: `You asked at ${new Date(at).toTimeString().slice(0, 5)}. ${body.trim()}` };
}
/** From when a seller's money goes to another wallet, in the time of this device. */
function sellsTo({ kind, title, body, params }: Notification): Own | null {
  const from = text(params.holdsFrom),
    at = Date.parse(`${from?.replace(' ', 'T')}Z`);
  return kind !== 'money.guard.paid_into_asked' || !from || Number.isNaN(at)
    ? null
    : { title: title.replace(`${from} (UTC)`, `${day(at)}, ${hour(at)}`), words: body.trim() };
}
/** Protected money, a limit that goes up or a bill to somebody new: the time from which something can happen, in the time of this device and no longer in UTC. */
function ownTime({ kind, title, body, params }: Notification): Own | null {
  const [from, at] = [text(params.from), Date.parse(text(params.fromAt) ?? '')];
  if (!/^(protocol\.protected_account|money\.guard|bank\.bill)\./.test(kind) || !from || Number.isNaN(at)) return null;
  const isToday = new Date(at).toDateString() === new Date().toDateString();
  return { title, words: body.trim().replaceAll(from, isToday ? hour(at) : `${day(at)}, ${hour(at)}`) };
}
export function messageOf(one: Notification): Message {
  const own =
      one.kind === 'trade.fill'
        ? fill(one)
        : one.kind.startsWith('follow.look.')
          ? traderRead(one)
          : (sellsTo(one) ?? ownTime(one) ?? warning(one)),
    run = one.kind.startsWith('trade.strategy_run.') ? text(one.params.runId) : null,
    // It trades in every market, so it is about none of them.
    isCopy = run !== null && one.params.symbol === '*',
    market = isCopy ? null : (text(one.params.symbol) ?? text(one.params.marketId));
  return {
    id: one.id,
    at: Date.parse(one.createdAt),
    about: about(one.kind),
    title: own?.title ?? cap(bare(one.title)),
    words: own?.words ?? advice(cap(one.body.trim())),
    ...(own?.closes ? { closes: own.closes } : {}),
    ...(own?.fills ? { fills: own.fills } : {}),
    ...(one.kind.startsWith('follow.look.') && text(one.params.lookId) ? { look: text(one.params.lookId)! } : {}),
    ...(one.kind === ASKS_HOW && text(one.params.ticketId) ? { letter: text(one.params.ticketId)! } : {}),
    ...(one.kind === 'money.card_asks' ? { place: 'card' } : {}),
    ...(one.kind === 'money.guard.higher_limit' ? { place: 'limits' } : {}),
    ...(one.kind === 'bank.bill.new_payee' && text(one.params.billId) ? { place: `pay/stop/${text(one.params.billId)!}` } : {}),
    ...(/^money\.guard\.(paid_into_|links_paused)/.test(one.kind) ? { place: 'get-paid/into' } : {}),
    ...(one.kind === 'bank.shop.refund_asked' && text(one.params.saleId)
      ? { place: `${one.params.dollars === 'yes' ? 'till' : 'shop'}/${text(one.params.saleId)!}` }
      : {}),
    ...(run ? { [isCopy ? 'copy' : 'idea']: run } : {}),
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

/** Until our notice service has heard that another account stands. */
const HEARD_MS = 1_000;
/** `anew`: another account stands there. What was told of a copy leaves the list with it, so the list is read again and the older pages are let go. */
export function createInbox(deps: {
  api: () => ApiClient;
  userId: Store<string | null>;
  own: MakeOwn;
}): MarketsPart['inbox'] & { anew(): void } {
  const { api, userId } = deps;
  const first = deps.own<First>('inbox', (signal) => readFirst(api(), signal), EVERY_MS, 'Activity can’t be read right now.');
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
    anew() {
      put({ items: [], cursor: undefined });
      first.again();
      setTimeout(() => first.again(), HEARD_MS);
    },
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
