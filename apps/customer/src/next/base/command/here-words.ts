/**
 * What somebody types who trades with the account of this browser and has never used an exchange: "buy bitcoin", "sell my bitcoin", "close", "help". Each does the
 * obvious, as a draft for the one review, or names what works. Nothing here is sent, and an amount that nobody said stands in the row before Enter.
 */
import type { MarketId, Plug, Position, Said } from '../../plug.ts';
import { plain } from './match.ts';

/** What the order box of the desk begins with, too. */
const AMOUNT = '$500',
  STOP = 'stop 2%';
/** They want one direction of a trade: "buy", "I want to buy some bitcoin", "short eth 200". */
const OPENS =
  /^(?:(?:please|bitte|i want to|i d like to|let me|can i|can you|ich will|ich mochte) )?(?:buy|long|short|sell|get|purchase|kauf\w*|verkauf\w*)\b/;
const SELLS =
  /^(?:(?:please|bitte|i want to|i d like to|let me|can i|can you|ich will|ich mochte) )?(?:sell|verkauf\w*|close|exit|get out|schliess\w*|end)\b/;
const HELP =
  /^(?:help|help me|hilfe|\?|what can i do|what can i do here|what now|how does this work|how do i start|start|was kann ich (?:hier )?(?:machen|tun)|commands?)$/;

/** Words of a sentence that some coin carries as its name. */
const PLAIN = new Set(
  'please bitte i want to d like let me can you ich will mochte sell close exit get out end my mein meine meinen meinem the it all of now some a an trade trades position positions'.split(
    ' ',
  ),
);

export type HereWords = { line: string } | { shows: 'help' | 'nothing open'; coin?: string } | null;

const known = <T>(read: { is: string; value?: T }): T | null => (read.is === 'known' || read.is === 'old' ? (read.value ?? null) : null);

/** The same words with what is missing for an order filled in: the future of that coin, $500, and a stop 2% away. Null: something else is missing. */
export function wholeOrder(line: string, say: (line: string) => Said, future: (id: string) => boolean): string | null {
  let now = line.trim();
  for (let i = 0; i < 4; i++) {
    const said = say(now),
      wrong = said.problems.find((x) => x.weight === 'stops');
    if (said.draft) return now;
    if (!wrong) return null;
    let next: string | undefined;
    if (wrong.field === 'market') next = said.next.find((one) => one.split(/\s+/).some(future));
    else if (wrong.field === 'size' && wrong.words.startsWith('How much')) next = `${now} ${AMOUNT}`;
    else if (wrong.field === 'stop' && wrong.words.startsWith('Where is the stop')) next = `${now} ${STOP}`;
    if (!next || next === now) return null;
    now = next;
  }
  return null;
}

/** Null: the words mean what they mean for everybody. */
export function hereWords(
  text: string,
  plug: Pick<Plug, 'positions' | 'say' | 'markets'>,
  at: MarketId | null,
  /** The coin a word names, "BTC" for "bitcoin". */ coinOf: (word: string) => string | null,
): HereWords {
  const said = plain(text).replace(/[.!]+$/, '');
  if (HELP.test(said) || text.trim() === '?') return { shows: 'help' };
  const held = known(plug.positions.read());
  if (SELLS.test(said) && held) {
    const coins = said.split(' ').flatMap((word) => (PLAIN.has(word) ? [] : (coinOf(word) ?? []))),
      markets = known(plug.markets.read()) ?? [],
      base = (one: Position) => markets.find((m) => m.id === one.market)?.base ?? one.market.split('-')[0]!,
      named = coins.length ? held.filter((one) => coins.includes(base(one))) : held;
    // An amount of its own, half of it, a price or a stop: the reader knows those words.
    const bare = !/\d|half|halb|all|alle|every|if|wenn|order|short\b/.test(said);
    // "Sell bitcoin" with a trade that is long ends that trade. Without one it stays an order, and a stop comes with it like with every other.
    if (bare && named.length === 1 && (!/^(?:.* )?(?:sell|verkauf)/.test(said) || named[0]!.side === 'long'))
      return { line: `close ${base(named[0]!).toLowerCase()}` };
    if (bare && !named.length && (/^(?:.* )?(?:close|exit|get out|schliess|end)/.test(said) || /\b(?:my|mein\w*)\b/.test(said)))
      return { shows: 'nothing open', ...(coins[0] ? { coin: coins[0] } : {}) };
  }
  if (!OPENS.test(said)) return null;
  const say = (line: string) => plug.say(line, at),
    futures = new Set((known(plug.markets.read()) ?? []).flatMap((m) => (m.kind === 'perp' ? [m.id] : []))),
    line = wholeOrder(text, say, (id) => futures.has(id));
  return line && line !== text.trim() ? { line } : null;
}
