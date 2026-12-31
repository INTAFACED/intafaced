/**
 * "Why did I take this trade", "my note on eth", "how does my breakout setup do": somebody's own words on one trade, and what one kind of trade they gave a
 * name has made. Which setup did best is said in `my-results.ts`. The notes are read as the screens read them, and the sums are the ones of Results.
 * "Add a note" leads to the page of one trade, where it is written: nothing is written from here.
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
import { both } from './my-results.ts';
import { val, type Act, type Seen } from './rows.ts';
import { cash } from './words.ts';

const WHY =
    /^(?:why (?:did|have) i (?:take|taken|open|opened|enter|entered|buy|bought|sell|sold|short|shorted|long|do|make)(?: (.+))?|(?:(?:add|write|leave|make|edit|change|show|read) )?(?:an? |my |the )?(?:trade )?notes? (?:on|for|about|of|to) (.+)|(.+) notes?)$/,
  ONE =
    /^(?:how (?:is|does|did|do|good is|well does) (?:my )?(.+?) setups?(?: (?:do|doing|perform|performing|work|working|going))?|(?:win rate|results?|pnl|profit) (?:on|for|of|with)(?: my| the)? (.+?)(?: setups?)?|(.+?) setups?(?: (?:results?|pnl|win rate|performance))?)$/;

const ASKING = String.raw`(?:(?:how|where) (?:do i|can i|to) |can i |i (?:want|need) to |let me |please )?`,
  WRITE = new RegExp(
    `^${ASKING}(?:(?:(?:add|write|make|take|leave|put|create|edit|change|jot)(?: down)? (?:an? |my |the |some )?(?:new )?|new )(?:trad(?:e|ing) )?notes?|add (?:an? |my )?setup)(?: (?:on|to|for|about|of|beside) (.+))?$`,
  ),
  WRITE_WHY = new RegExp(
    `^${ASKING}(?:(?:note|tag|journal) ((?:this|that|my|the) (?:.+ )?(?:trade|position))|write(?: down)? why i (?:take|took|opened|entered|bought|sold|shorted|longed|am in) (.+))$`,
  );
/** Somebody wants to write one: on which trade, empty where they named none. Null: these are other words. */
export function writesNote(t: string): string | null {
  const said = t.replace(/[.!]+$/, ''),
    a = WRITE.exec(said) ?? WRITE_WHY.exec(said);
  return a && (a[1] ?? a[2] ?? '').trim();
}

const few = (r: TradeResults): string | null => (r.count < FEW ? 'too few trades to say much' : null),
  tally = (r: TradeResults): string => `${r.won} of ${r.count} won`,
  said = (parts: readonly (string | null | false)[]): string => parts.filter(Boolean).join(' · ');

const begins = (words: string): string => (words.length > 140 ? `${words.slice(0, 139).trimEnd()}…` : words);

/** Null: something else was asked. Without notes of their own here there is no answer, and never an empty one. */
export function myNotes(s: Seen, names: Shelf, t: string) {
  const { plug } = s,
    writes = writesNote(t);
  // The desk has its own place for them, beside the chart.
  if (!plug.notes || (writes === '' && s.host.says?.(t))) return null;
  const who = val(plug.who.read());
  if (writes !== null && who?.as === 'visitor')
    return {
      title: 'Sign in to write a note.',
      note: 'It is kept with your account',
      more: [{ id: 'in', title: 'Sign in', do: room(s, 'door') }],
    };
  if (who?.as !== 'person') return null;
  const one = writes === null ? ONE.exec(t) : null,
    why = WHY.exec(t);
  if (!one && !why && writes === null) return null;
  const now = plug.notes.read.read(),
    noted = val(now),
    from = plug.notes.read,
    more = [{ id: 'past', title: 'See your trades and notes', do: room(s, 'activity') }],
    whose = besideTheirs(plug) ? 'Your own account' : null,
    feed = plug.money?.trades ?? plug.trades,
    all = feed && val(feed.read());
  const called = noted && one ? noted.setups.find((x) => setupKey(x) === setupKey(one[1] ?? one[2] ?? one[3] ?? '')) : undefined;
  // "Win rate on sol" and "volume setup" are about other things unless a setup of theirs is called that.
  if (one && !called && !why) return null;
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
  const about = writes ?? (why![1] ?? why![2] ?? why![3] ?? '').trim();
  return because(s, names, about, noted, { from, more, loading: now.is === 'loading', whose, writes: writes !== null });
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
    writes,
    from,
    more,
  }: {
    from: NonNullable<Seen['plug']['notes']>['read'];
    more: readonly Act[];
    loading: boolean;
    whose: string | null;
    /** They want to write it, and don't only ask what it says. */ writes: boolean;
  },
) {
  const words = about
      .replace(/\b(?:this|that|my|the|last|latest|current|open|trades?|positions?|longs?|shorts?|it)\b/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean),
    market = words[0] ? (names.calls.get(words[0]) ?? names.said.get(words[0]))?.find((m) => m.kind !== 'spot') : null;
  if (words.length > 1 || (words.length && !market)) return null;
  const now = s.plug.positions.read(),
    open = val(now) ?? [],
    feed = s.plug.money?.trades ?? s.plug.trades,
    past = feed?.read(),
    closed = (past && val(past)) ?? [],
    last = /\b(?:last|latest)\b/.test(about),
    held = last
      ? undefined
      : (open.find((p) => p.market === (market?.id ?? s.here)) ??
        (!market && open.length === 1 ? open[0] : undefined) ??
        // A new note is about what they just did. Which one that is stands beside it.
        (!market && writes ? [...open].sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0))[0] : undefined)),
    ended = [...closed].filter((x) => !market || x.market === market.id).sort((a, b) => b.closedAt - a.closedAt)[0],
    of: { market: MarketId; openedAt: Time | null } | null = held
      ? { market: held.market, openedAt: held.openedAt ?? null }
      : ended
        ? ended
        : null,
    which = !held
      ? 'the last one you closed'
      : writes && !market && s.here !== held.market && open.length > 1
        ? 'your newest open trade'
        : 'your open trade',
    base = (id: MarketId): string => names.by.get(id)?.base ?? id;
  const ends = { from: feed ? both(feed, both(s.plug.positions, from)) : both(s.plug.positions, from), more };
  // "You have no trade" and "the last one you closed" are only true once both lists are here.
  const unread = [...(last || val(now) ? [] : [now]), ...(held || !past || val(past) ? [] : [past])];
  if (!noted || unread.length)
    return {
      title: loading || unread.some((one) => one.is === 'loading') ? 'Loading' : 'Not known right now',
      note: noted ? 'Your trades' : 'Your notes',
      ...ends,
    };
  // Whoever writes on a trade that is open means that one, whatever waits for the one after it.
  const waits = market && !(writes && held) ? noteOf(noted, { market: market.id, openedAt: null }) : null;
  // An open trade whose beginning isn't known has no note that could be told from another's.
  const note = of && of.openedAt !== null ? noteOf(noted, of) : null,
    is = note ?? waits;
  // The page of that trade is where its note is written. Beside somebody else's account it would be theirs.
  if (of && of.openedAt !== null && !whose && s.plug.deal && s.host.visit && (note || !waits))
    ends.more = [
      {
        id: 'note',
        title: note ? 'Change this note' : writes ? 'Write it' : 'Write it on this trade',
        do: room(s, 'deal', held ? undefined : ended!.id, of.market),
      },
      ...more,
    ];
  else if (writes && (!of || waits))
    ends.more = [
      market
        ? { id: 'note', title: `Open ${market.base}`, do: { to: 'go', run: () => s.host.open(market.id) } }
        : { id: 'note', title: 'See the markets', do: room(s, 'markets') },
      ...more,
    ];
  // Its own page can't hold one either: the note couldn't be told from the one of another trade there.
  if (!is && writes && of?.openedAt === null)
    return { title: 'No note can go with it yet', note: `When your ${base(of.market)} trade began isn’t known`, ...ends };
  if (!is && writes && !of)
    return {
      title: `No ${market ? `${market.base} ` : ''}trade to write it on yet`,
      note: said([whose, 'You can write it while you fill in an order']),
      ...ends,
    };
  // A row on the phone shows no button, so the row itself says what a press does.
  if (writes && ends.more !== more)
    return {
      title:
        waits && !note
          ? `Change your note for the next ${base(waits.market)} trade`
          : `${note ? 'Change your' : 'Write a'} note on ${base(of!.market)}`,
      note: said([is ? begins(is.words) || is.setup : 'No note on it yet', waits && !note ? null : which]),
      ...ends,
    };
  if (!is)
    return {
      title: 'No note on it yet',
      note: said([whose, of ? `${base(of.market)}, ${which}` : 'You have no trade yet']),
      ...ends,
    };
  return {
    title: begins(is.words) || is.setup || 'No note on it yet',
    note: said([whose, is.words ? is.setup : null, note ? `${base(is.market)}, ${which}` : `for your next trade in ${base(is.market)}`]),
    ...ends,
    // The first thing a press does is what they came for: to copy it, or to write.
    ...(is.words && !writes ? { copy: is.words } : {}),
  };
}
