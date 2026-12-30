/** Asks our server what somebody meant, and keeps the answer for as long as they may go on with it. */
import { SAY_MAX_LETTERS, type SayFacts, type SayRead, type SayReads } from '@intafaced/contracts/trade-say-procedures';
import { sleep } from '@intafaced/contracts/sleep';
import type { ApiResult } from '../../../shared/api';
import type { MarketId } from '../../plug';
import { answered, NO_STOP, type Heard, type HeardSentence } from '../../plug/heard';
import { factsOf, heardOf, unread, unreadOrders, waitingIds, type Seen } from './meant';
import { agreed, secondMeaning } from './twice';

export interface HearDeps {
  /** Null for a visitor: nobody reads for them. */
  readonly userId: () => string | null;
  readonly seen: () => Seen | null;
  /** What was traded in each market, for the prices that go along. */
  readonly volume: () => ReadonlyMap<MarketId, number>;
  readonly open: () => Promise<ApiResult<{ open: boolean }>>;
  readonly read: (input: { text: string; facts: SayFacts }, signal: AbortSignal) => Promise<ApiResult<SayReads>>;
  readonly now?: () => number;
}

/** The orders were worked out with the money and the prices of that moment. After this they are asked for anew. */
const KEEP_MS = 3 * 60_000;
/**
 * Who asks and hears nothing for this long reads what the app makes of the words itself. Counted from when it is asked, and longer than our server waits for
 * the model (`TRADE_SAY_TIMEOUT_MS`): an answer that was still on its way would be read for nobody.
 */
export const PATIENCE_MS = 14_000;
/** After so many failures in a row nobody waits for it for a while. */
const FAILS = 3,
  REST_MS = 2 * 60_000;
/** What a market nobody has looked at yet is set to has to be fetched first: looked for this often, this far apart. */
const LOOKS = 20,
  LOOK_MS = 150;
const READING: HeardSentence = { is: 'reading' },
  OFF: HeardSentence = { is: 'off' };

export function createHeard({ userId, seen, volume, open, read, now = Date.now }: HearDeps): Heard {
  const hear = new Set<() => void>(),
    kept = new Map<string, { is: HeardSentence; at: number }>();
  let whose: string | null = null,
    is: boolean | 'asked' | null = null,
    /** Not before: it failed, or that was the last sentence of today. */
    rests = 0,
    fails = 0,
    under: { readonly key: string; readonly end: AbortController } | null = null;
  const tell = (): void => {
    for (const one of Array.from(hear)) one();
  };
  /** Nothing of one person is left when another one signs in. */
  const own = (): string | null => {
    const id = userId();
    if (id !== whose) {
      under?.end.abort();
      under = null;
      kept.clear();
      [whose, is, rests, fails] = [id, null, 0, 0];
    }
    return id;
  };
  const keyOf = (text: string, here: MarketId | null): string => `${here ?? ''}|${text.trim().replace(/\s+/g, ' ')}`;
  const on = (): boolean => {
    const id = own();
    if (id === null) return false;
    if (is === null && now() >= rests) {
      is = 'asked';
      open().then(
        (answer) => {
          if (whose !== id) return;
          is = answer.ok ? answer.data.open : null;
          if (!answer.ok) rests = now() + REST_MS;
          if (is) tell();
        },
        () => {
          if (whose === id) [is, rests] = [null, now() + REST_MS];
        },
      );
    }
    return is === true && now() >= rests;
  };
  return {
    on,
    of(text, here) {
      own();
      const one = kept.get(keyOf(text, here));
      return one && (one.is === READING || now() - one.at < KEEP_MS) ? one.is : null;
    },
    ask(text, here) {
      if (!on() || text.trim().length > SAY_MAX_LETTERS) return;
      const key = keyOf(text, here),
        before = kept.get(key);
      if (!seen() || (before && (before.is === READING || now() - before.at < KEEP_MS))) return;
      // Only the last words count: what they typed before was on its way to these.
      if (under) {
        under.end.abort();
        kept.delete(under.key);
      }
      const mine = { key, end: new AbortController() };
      under = mine;
      /** Null: somebody typed on, or signed out. */
      const until = async (still: (s: Seen) => boolean): Promise<Seen | null> => {
        for (let i = 0; ; i++) {
          const is = under === mine ? seen() : null;
          if (!is || i === LOOKS || !still(is)) return is;
          await sleep(LOOK_MS);
        }
      };
      const came = (what: HeardSentence): void => {
        if (under !== mine) return;
        under = null;
        kept.set(key, { is: what, at: now() });
        // The answers that need nobody to read the sentence again.
        for (const [answer, is] of what.is === 'ask' ? Object.entries(what.settled ?? {}) : [])
          kept.set(keyOf(answered(text, answer), here), { is, at: now() });
        if (what.is === 'orders' && what.orders.some((o) => o.lacks))
          kept.set(keyOf(answered(text, NO_STOP), here), {
            is: {
              is: 'orders',
              orders: what.orders.map((o) => (o.lacks ? { line: `${o.line} ${NO_STOP}`, ...(o.after ? { after: o.after } : {}) } : o)),
            },
            at: now(),
          });
        tell();
      };
      const failed = (): void => {
        fails += 1;
        if (fails >= FAILS) [fails, rests] = [0, now() + REST_MS];
        came(OFF);
      };
      let late: ReturnType<typeof setTimeout> | undefined;
      kept.set(key, { is: READING, at: now() });
      until(unreadOrders)
        .then(async (then) => {
          if (under !== mine) return;
          if (!then) return failed();
          const facts = factsOf(then, text, here, volume()),
            numbered = waitingIds(then);
          late = setTimeout(() => {
            mine.end.abort();
            if (under === mine) failed();
          }, PATIENCE_MS);
          const answer = await read({ text: text.trim(), facts }, mine.end.signal);
          clearTimeout(late);
          if (under !== mine) return;
          if (!answer.ok) {
            if (answer.code === 'trade.say_unset') is = false;
            // The day is counted in universal time, as on the server.
            if (answer.code === 'trade.say_day_limit') rests = (Math.floor(now() / 86_400_000) + 1) * 86_400_000;
            return failed();
          }
          const after = await until((s) => answer.data.reads.some((one) => unread(s, one)));
          if (under !== mine) return;
          if (!after) return failed();
          fails = 0;
          const heard = (one: SayRead): HeardSentence => heardOf(after, facts, text, here, one, numbered),
            said = answer.data.reads.map(heard).reduce((a, b) => agreed(after, a, b)),
            more = secondMeaning(said, answer.data.meanings);
          came(more ? heard(more) : said);
        })
        // Whatever it said that nobody expected: the app goes on as it does without it.
        .catch((err: unknown) => {
          if (under !== mine) return;
          reportError(err);
          failed();
        })
        .finally(() => clearTimeout(late));
      tell();
    },
    watch(onChange) {
      const one = (): void => onChange();
      hear.add(one);
      return () => void hear.delete(one);
    },
  };
}
