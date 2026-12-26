/**
 * The desk of a public account that somebody only looks at (`plug.mode` is `watching`). Its figures are the shared account's, so they are Home's too.
 *
 * It is written out field by field and takes nothing over by itself: what isn't here, the desk doesn't have. So nothing of the person's own account can
 * stand beside the borrowed one, and no order, stop, close or cancel can leave. The desk hides those buttons. This refuses them, whatever a screen does.
 */
import { abs, cmp } from '../../base/dec.ts';
import { leaveReading } from '../../base/borrowed.ts';
import type { Danger, Draft, Known, Live, Plug, Preview, Range, Refused } from '../../plug.ts';
import type { Found } from '../../plug/copy.ts';
import { cell, type Cell } from '../cell.ts';
import { coinOf } from '../orders/words.ts';
import { derive } from '../store.ts';
import { worthOf } from './line.ts';
import { sharedAccount } from './shared-account.ts';

export const LOOK_ONLY = 'This is a public account. You can look at it, not trade it.';
const REFUSED: Refused = { refused: 'watching.look_only', words: LOOK_ONLY };
const PAST = 'The past of this account isn’t read here yet.';

/** How somebody set up their desk is theirs, whoever's account stands on it. All else that a desk keeps is about an account, and stays with this one. */
const SETUP = /^desk:(?:boxes|my-layouts|desk|chart-favourites|chart-within|keys|keys-enabled|chart:.+|drawings:.+)$/;

const still = <T>(known: Known<T>): Live<T> => ({ read: () => known, watch: () => () => {} });
const none = <T>(why: string): Live<T> => still<T>({ is: 'unknown', why });

function refusing(draft: Draft): Preview {
  return {
    problems: [{ field: 'market', words: LOOK_ONLY, weight: 'stops' }],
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
    const all = now.value.map((p): Danger & { rank: number } => {
      const coin = coinOf(p.market),
        near = p.room !== null && cmp(abs(p.room), '0.10') <= 0,
        about = { market: p.market, cost: null, fix: null };
      if (near && !p.stop) return { ...about, rank: 0, kind: 'near liquidation', words: `${coin} is close to its liquidation.` };
      if (p.guardsRead !== 'known') return { ...about, rank: 2, kind: 'no stop', words: `${coin}: its stops couldn’t be read.` };
      if (!p.stop) return { ...about, rank: 1, kind: 'no stop', words: `${coin} has no stop.` };
      return { ...about, rank: 3, kind: 'stop', words: p.stop.covers ? `A stop covers a part of ${coin}.` : `${coin} has a stop.` };
    });
    return { ...now, value: all.sort((a, b) => a.rank - b.rank).map(({ rank: _, ...one }) => one) };
  });
}

/** `mayRead`: whoever has no account here may read another one from the desk. For a person who has one, a reading can become a copy, and Home asks that. */
export function lookOnly(plug: Plug, found: Found, mayRead: () => boolean): Plug {
  const shared = sharedAccount(plug, found);
  if (shared.desk) return shared.desk;
  const { at } = found,
    { copy } = plug;
  const own = new Map<string, Cell<unknown>>();
  const nothing: Live<readonly never[]> = still({ is: 'known', value: [], at });
  const past = none<never>(PAST);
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
    ...(plug.glass ? { glass: plug.glass } : {}),
    watchlist: plug.watchlist,
    kept,

    borrowed: shared.borrowed,
    looking: still({ is: 'known', value: { state: 'open', address: shared.key, words: null }, at }),
    async look(address) {
      if (!copy) return REFUSED;
      if (address === null) {
        // What a visitor read ends there. A person's own account was never touched by it, so closing it is all there is to do.
        if (mayRead()) await copy.clear();
        else leaveReading(copy, found);
        return { address: '' };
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
    worth: (range: Range, of) => line(range, of),
    change: () => change,
    fills: past,
    events: past,
    trades: past,
    past,
    /** Nobody's order is on its way: none can be sent from here. */
    holds: nothing,

    preview: refusing,
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    review: async () => REFUSED,
    send: async () => ({ result: 'refused', code: REFUSED.refused, words: LOOK_ONLY }),
  });
}
