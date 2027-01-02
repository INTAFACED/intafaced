/**
 * The desk of a public account that somebody only looks at (`plug.mode` is `watching`). Its figures are the shared account's, so they are Home's too.
 *
 * It is written out field by field and takes nothing over by itself: what isn't here, the desk doesn't have. So nothing of the person's own account can
 * stand beside the borrowed one, and no order, stop, close or cancel can leave. The desk hides those buttons. This refuses them, whatever a screen does.
 */
import { behindEach, ratesEach } from '../../base/aside.ts';
import { abs, cmp } from '../../base/dec.ts';
import { lookedWalk } from '../../base/bare-trades.ts';
import { coverOf, unsureSays } from '../../base/cover.ts';
import { leaveReading, lookedAt, lookOnlyWords } from '../../base/borrowed.ts';
import { stopNoun } from '../../base/stop-words.ts';
import type { Danger, Draft, Fill, Known, Live, Plug, Preview, Range, Refused } from '../../plug.ts';
import type { Before, Found } from '../../plug/copy.ts';
import type { Leaving } from '../../plug/waits.ts';
import { cell, type Cell } from '../cell.ts';
import { coinOf } from '../orders/words.ts';
import { worstDaysOf } from '../risk/worst-days.ts';
import { derive } from '../store.ts';
import { beforeOf, type AskBefore } from './before.ts';
import { worthOf } from './line.ts';
import { sharedAccount } from './shared-account.ts';

const PAST = 'The past of this account isn’t read here yet.';

/** How somebody set up their desk is theirs, whoever's account stands on it. All else that a desk keeps is about an account, and stays with this one. */
const SETUP =
  /^desk:(?:boxes|my-layouts|desk|scans|chart-favourites|chart-tools|chart-within|chart-sets|keys|keys-enabled|chart:.+|drawings:.+)$/;

const still = <T>(known: Known<T>): Live<T> => ({ read: () => known, watch: () => () => {} });
const none = <T>(why: string): Live<T> => still<T>({ is: 'unknown', why });

function refusing(draft: Draft, words: string): Preview {
  return {
    problems: [{ field: 'market', words, weight: 'stops' }],
    size: null,
    value: null,
    margin: null,
    price: null,
    slippage: null,
    worst: null,
    fee: null,
    liquidation: { before: null, after: null },
    ifStop: null,
    ifTarget: null,
    before: { equity: null, free: null, marginUsed: null },
    after: { equity: null, free: null, marginUsed: null },
    ...(draft.do === 'ladder' ? { rungs: [] } : {}),
  };
}

/** One line for each trade, the one without a stop first. Only what was read: what a stop would make isn't known without that account's fees. */
function dangersOf(positions: Plug['positions']): Live<readonly Danger[]> {
  return derive((get): Known<readonly Danger[]> => {
    const now = get(positions);
    if (!('value' in now)) return now;
    const all = now.value.map((p): { rank: number; one: Danger } => {
      const coin = coinOf(p.market),
        guard = stopNoun(p.side),
        near = p.room !== null && cmp(abs(p.room), '0.10') <= 0,
        about = { market: p.market, cost: null, fix: null };
      if (near && !p.stop) return { rank: 0, one: { ...about, kind: 'near liquidation', words: `${coin} is close to its liquidation.` } };
      if (p.guardsRead !== 'known')
        return { rank: 2, one: { ...about, kind: 'no stop', words: `${coin}: its ${guard} couldn’t be read.` } };
      const cover = coverOf(p);
      const words = {
        none: `${coin} has no ${guard}.`,
        unread: `${coin}: its ${guard} couldn’t be read.`,
        fired: `The ${guard} on ${coin} fired and isn’t done.`,
        late: `The ${guard} on ${coin} doesn’t clear the liquidation.`,
        part: `A ${guard} covers a part of ${coin}.`,
        unsure: cover.is === 'unsure' ? `On ${coin}, ${unsureSays(cover, guard)}.` : '',
        whole: `${coin} has a ${guard}.`,
      }[cover.is];
      if (cover.is === 'late') return { rank: 1, one: { ...about, kind: 'late stop', words } };
      return cover.is === 'whole' || cover.is === 'part'
        ? { rank: 3, one: { ...about, kind: 'stop', words } }
        : { rank: 1, one: { ...about, kind: 'no stop', words } };
    });
    return { ...now, value: all.sort((a, b) => a.rank - b.rank).map(({ one }) => one) };
  });
}

/** "Can I walk away?" there: one verdict for whoever asks it, in the command line, the window or on the phone. Only what was read. */
function walkAwayOf({ positions, account }: Pick<Plug, 'positions' | 'account'>): Live<Leaving> {
  const worst = worstDaysOf(positions);
  return derive((get): Known<Leaving> => {
    const now = get(positions);
    if (!('value' in now)) return now;
    const [money, days] = [get(account), get(worst)];
    const worstDay = 'value' in days ? days.value : {};
    const coming = now.value.some(({ market }) => !Object.hasOwn(worstDay, market));
    const theirs = 'value' in money ? money.value : null;
    const behind = { backingEquity: behindEach(theirs, now.value), rates: ratesEach(theirs, now.value), apart: !!theirs?.together };
    const walk = lookedWalk(now.value, { ...behind, worstDay }, coming);
    const value = {
      words: walk ? '' : 'No trade is open there.',
      stays: { stops: 0, targets: 0, orders: 0 },
      ends: 0,
      bare: [],
      fix: null,
    };
    return { ...now, value: { ...value, ...(walk ? { bare: walk.bare ?? [], walk } : {}) } };
  });
}

export interface Asks {
  /** Whoever has no account here may read another one from the desk. For a person who has one, a reading can become a copy, and Home asks that. */
  mayRead(): boolean;
  readonly before?: AskBefore;
}
export function lookOnly(plug: Plug, found: Found, { mayRead, before: ask }: Asks): Plug {
  const shared = sharedAccount(plug, found);
  if (shared.desk) return shared.desk;
  const { at } = found,
    { copy } = plug,
    refused: Refused = { refused: 'watching.look_only', words: lookOnlyWords(found.address) };
  const own = new Map<string, Cell<unknown>>();
  const nothing: Live<readonly never[]> = still({ is: 'known', value: [], at });
  const past = none<never>(PAST);
  const before = found.reading && ask ? beforeOf(found.reading, ask) : none<Before>(PAST);
  // Of the account we lend no fill is told, and a list that isn't told is not an empty one.
  const fills = derive((get): Known<readonly Fill[]> => {
    const known = get(before);
    return 'value' in known ? { ...known, value: known.value.fills ?? [] } : known;
  });
  const change = none<never>('What it made in this time isn’t known.');
  const line = worthOf(found);
  const kept: NonNullable<Plug['kept']> = (name, first) => {
    if (SETUP.test(name) && plug.kept) return plug.kept(name, first);
    let one = own.get(name) as Cell<typeof first> | undefined;
    if (!one) own.set(name, (one = cell<typeof first>({ is: 'known', value: first, at })) as Cell<unknown>);
    const { read, watch, set } = one;
    return { read, watch, set: (value) => set({ is: 'known', value, at: Date.now() }) };
  };
  return (shared.desk = {
    mode: 'watching',
    who: plug.who,
    markets: plug.markets,
    quotes: plug.quotes,
    quote: plug.quote,
    book: plug.book,
    prints: plug.prints,
    candles: plug.candles,
    ...(plug.lately ? { lately: plug.lately } : {}),
    ...(plug.hourlyRsi ? { hourlyRsi: plug.hourlyRsi } : {}),
    ...(plug.dates ? { dates: plug.dates } : {}),
    ...(plug.interestSince ? { interestSince: plug.interestSince } : {}),
    ...(plug.glass ? { glass: plug.glass } : {}),
    watchlist: plug.watchlist,
    kept,

    // Asked only for whoever has no account here: for a person who has one it isn't even looked at.
    ownWallets: () => (mayRead() ? (plug.ownWallets?.() ?? []) : []),
    borrowed: { ...shared.borrowed, before, ...(plug.replay && { replays: true as const }) },
    looking: still({ is: 'known', value: { state: 'open', address: shared.key, words: null }, at }),
    async look(address) {
      if (!copy) return refused;
      if (address === null) {
        const back = lookedAt(copy.now)?.looks.back;
        // What a visitor read ends there. A person's own account was never touched by it, so closing it is all there is to do.
        if (back !== undefined || mayRead()) await copy.clear();
        else leaveReading(copy, found);
        return { address: '', ...(back !== undefined && { back }) };
      }
      if (!mayRead()) return { refused: 'watching.at_home', words: 'Leave this account first. Then read another one on Home.' };
      const next = await copy.read({ address });
      if (next?.at === 'read') return { address };
      return { refused: 'watching.unread', words: next?.at === 'failed' ? next.words : 'That account can’t be read right now.' };
    },

    positions: shared.positions,
    orders: shared.orders,
    account: shared.account,
    holdings: shared.holdings,
    whatIf: shared.whatIf,
    dangers: dangersOf(shared.positions),
    walkAway: walkAwayOf(shared),
    worth: (range: Range, of) => line(range, of),
    change: () => change,
    fills: found.address ? fills : past,
    events: past,
    trades: past,
    past,
    /** Nobody's order is on its way: none can be sent from here. */
    holds: nothing,

    preview: (draft) => refusing(draft, refused.words),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    review: async () => refused,
    send: async () => ({ result: 'refused', code: refused.refused, words: refused.words }),
  });
}
