/**
 * "Why did I take this trade", "my note on eth", "how does my breakout setup do": somebody's own words on one trade, and what one kind of trade they gave a
 * name has made. Which setup did best is said in `my-results.ts`. The notes are read as the screens read them, and the sums are the ones of Results.
 */
import type { MarketId, Time } from '../../plug.ts';
import type { Noted } from '../../plug/notes.ts';
import { percent } from '../format.ts';
import { setupKey, withSetups } from '../trade-notes.ts';
import { closedIn, FEW, tradeResults, type TradeResults } from '../trade-results.ts';
import { noteOf } from '../use-note.ts';
import { room } from './deeds.ts';
import { besideTheirs } from './looked-at.ts';
import type { Shelf } from './markets.ts';
import { val, type Seen } from './rows.ts';
import { cash } from './words.ts';

const WHY =
    /^(?:why (?:did|have) i (?:take|taken|open|opened|enter|entered|buy|bought|sell|sold|short|shorted|long|do|make)(?: (.+))?|(?:(?:add|write|leave|make|edit|change|show|read) )?(?:an? |my |the )?(?:trade )?notes? (?:on|for|about|of|to) (.+)|(.+) notes?)$/,
  ONE =
    /^(?:how (?:is|does|did|do|good is|well does) (?:my )?(.+?) setups?(?: (?:do|doing|perform|performing|work|working|going))?|(?:win rate|results?|pnl|profit) (?:on|for|of|with)(?: my| the)? (.+?)(?: setups?)?|(.+?) setups?(?: (?:results?|pnl|win rate|performance))?)$/;

/** Whoever wants to write one is told where. */
const WRITES = /^(?:add|write|make|take|leave|new)(?: (?:an?|my|the|new|trade|trading))* notes?$/,
  /** They ask about a setup by its name, and about nothing else that is called one. */
  BY_NAME = /^how .* setups?\b/;

const few = (r: TradeResults): string | null => (r.count < FEW ? 'too few trades to say much' : null),
  tally = (r: TradeResults): string => `${r.won} of ${r.count} won`,
  said = (parts: readonly (string | null | false)[]): string => parts.filter(Boolean).join(' · ');

const begins = (words: string): string => (words.length > 140 ? `${words.slice(0, 139).trimEnd()}…` : words);

/** Null: something else was asked. Without notes of their own here there is no answer, and never an empty one. */
export function myNotes(s: Seen, names: Shelf, t: string) {
  const { plug } = s;
  if (!plug.notes || val(plug.who.read())?.as !== 'person') return null;
  // The desk has a place of its own for it, and opens that.
  if (WRITES.test(t) && !s.host.says?.(t))
    return {
      title: 'A note stands beside its trade',
      note: 'Open the trade and write why you took it',
      more: [{ id: 'past', title: 'See your trades and notes', do: room(s, 'activity') }],
    };
  const one = ONE.exec(t),
    why = WHY.exec(t);
  if (!one && !why) return null;
  const now = plug.notes.read.read(),
    noted = val(now),
    from = plug.notes.read,
    more = [{ id: 'past', title: 'See your trades and notes', do: room(s, 'activity') }],
    whose = besideTheirs(plug) ? 'Your own account' : null,
    feed = plug.money?.trades ?? plug.trades,
    all = feed && val(feed.read());
  const called = noted && one ? noted.setups.find((x) => setupKey(x) === setupKey(one[1] ?? one[2] ?? one[3] ?? '')) : undefined;
  // "Win rate on sol" and "volume setup" are about other things unless a setup of theirs is called that.
  if (one && !called && !why) {
    if (!BY_NAME.test(t)) return null;
    if (!noted) return { title: now.is === 'loading' ? 'Loading' : 'Not known right now', note: 'Your setups', from, more };
    const name = (one[1] ?? '').trim();
    return {
      title: noted.setups.length ? `No setup called “${name}”` : 'No note yet',
      note: said([
        whose,
        noted.setups.length
          ? `Yours: ${noted.setups.slice(0, 4).join(', ')}`
          : `Write why you take a trade beside it, with a name such as ${name.charAt(0).toUpperCase()}${name.slice(1)}`,
      ]),
      from,
      more,
    };
  }
  if (called) {
    if (!noted || !all) return { title: now.is === 'loading' ? 'Loading' : 'Not known right now', note: 'Your setups', from, more };
    const trades = withSetups(all, noted);
    const r = tradeResults(closedIn(trades, { setup: called }));
    if (!r.count) return { title: 'No closed trade', note: said([whose, `${called}, your setup`]), from, more };
    return {
      title:
        /\bwin ?rate\b/.test(t) && r.winRate !== null
          ? percent(r.winRate, { places: 0 }).replace(/^\+/, '')
          : `${cash(r.total, true)} USDC`,
      note: said([whose, `${called}, your setup`, tally(r), few(r)]),
      from,
      more,
      copy: r.total,
    };
  }
  return because(s, names, (why![1] ?? why![2] ?? why![3] ?? '').trim(), noted, { from, more, loading: now.is === 'loading', whose });
}

/** The words on one trade: the one that was named, else the one that is open, else the last one they closed. */
function because(
  s: Seen,
  names: Shelf,
  about: string,
  noted: Noted | null,
  {
    loading,
    whose,
    ...ends
  }: {
    from: NonNullable<Seen['plug']['notes']>['read'];
    more: readonly { id: string; title: string; do: ReturnType<typeof room> }[];
    loading: boolean;
    whose: string | null;
  },
) {
  const words = about
      .replace(/\b(?:this|that|my|the|last|latest|current|open|trades?|positions?|longs?|shorts?|it)\b/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean),
    market = words[0] ? (names.calls.get(words[0]) ?? names.said.get(words[0]))?.find((m) => m.kind !== 'spot') : null;
  if (words.length > 1 || (words.length && !market)) return null;
  const open = val(s.plug.positions.read()) ?? [],
    feed = s.plug.money?.trades ?? s.plug.trades,
    closed = (feed && val(feed.read())) ?? [],
    last = /\b(?:last|latest)\b/.test(about),
    held = last
      ? undefined
      : (open.find((p) => p.market === (market?.id ?? s.here)) ?? (!market && open.length === 1 ? open[0] : undefined)),
    ended = [...closed].filter((x) => !market || x.market === market.id).sort((a, b) => b.closedAt - a.closedAt)[0],
    of: { market: MarketId; openedAt: Time | null } | null = held
      ? { market: held.market, openedAt: held.openedAt ?? null }
      : ended
        ? ended
        : null,
    base = (id: MarketId): string => names.by.get(id)?.base ?? id;
  if (!noted) return { title: loading ? 'Loading' : 'Not known right now', note: 'Your notes', ...ends };
  const waits = market ? noteOf(noted, { market: market.id, openedAt: null }) : null;
  // An open trade whose beginning isn't known has no note that could be told from another's.
  const note = of && of.openedAt !== null ? noteOf(noted, of) : null,
    is = note ?? waits;
  if (!is)
    return {
      title: 'No note on it yet',
      note: said([whose, of ? `${base(of.market)}, ${held ? 'your open trade' : 'the last one you closed'}` : 'You have no trade yet']),
      ...ends,
    };
  return {
    title: begins(is.words) || is.setup || 'No note on it yet',
    note: said([
      whose,
      is.words ? is.setup : null,
      note ? `${base(is.market)}, ${held ? 'your open trade' : 'the last one you closed'}` : `for your next trade in ${base(is.market)}`,
    ]),
    ...ends,
    ...(is.words ? { copy: is.words } : {}),
  };
}
