/**
 * One sentence, read twice. Where a reader has to choose, it doesn't choose the same each time: so what both readings say is what was said, and what only
 * one of them says is asked. Nothing here prefers an order to a question.
 */
import type { SayRead, SayReads } from '@intafaced/contracts/trade-say-procedures';
import type { HeardOrder, HeardSentence } from '../../plug/heard';
import type { Seen } from './meant';
import { div, mul, ONE, parse, ZERO } from './seen';

const HUNDRED = 100n * ONE,
  /** A tenth of a percent: a third of something is 33.333% of it to one, and 213.33 pieces to another. */
  NEAR = ONE / 10n;
/** What an order does, however it was put: a part of what they have as a share of it, and no leverage that it goes in at anyway. */
function doing({ line, said, lacks, after }: HeardOrder, { mine }: Seen): string {
  const part = /^(close|sell) (?:exactly (\S+) |([\d.]+)% )?([^\s$%]+)(.*)$/.exec(line),
    has =
      part &&
      [...mine.pos, ...mine.coins].filter((x) => x.market === part[4]).reduce((sum, x) => sum + ('amount' in x ? x.amount : x.size), ZERO);
  if (part && has) {
    const share = part[2] ? mul(div(parse(part[2]), has), HUNDRED) : part[3] ? parse(part[3]) : HUNDRED;
    return JSON.stringify([part[1], String((share + NEAR / 2n) / NEAR), part[4], part[5], lacks, after]);
  }
  const opens = /^(?:long|short) (?:exactly \S+ )?(\S+) /.exec(line)?.[1],
    lev = opens && (mine.pos.find((p) => p.market === opens)?.lev ?? mine.setting(opens)?.lev);
  // Stops for several trades at once are one order or several, by how they were said.
  if (said?.draft?.do === 'protect all') return JSON.stringify(said.draft.stops.map((s) => `${s.market} ${s.stop}`).toSorted());
  return JSON.stringify([
    lev ? line.replace(/ ([\d.]+)x(?= |$)/, (x, n: string) => (parse(n) === lev ? '' : x)) : line,
    said?.draft,
    lacks,
    after,
  ]);
}
const inWords = ({ line, title, said }: HeardOrder): string => line || title || said?.draft?.do || '';

export function agreed(seen: Seen, a: HeardSentence, b: HeardSentence): HeardSentence {
  if (a.is === 'orders' && b.is === 'orders') {
    const [ours, theirs] = [a, b].map((x) => JSON.stringify(x.orders.map((o) => doing(o, seen)).toSorted()));
    if (ours === theirs) return a;
    // Only one of them took it that no stop is wanted: then nobody said so, and the app asks for it as always.
    const open = [a, b].find((x) => x.orders.some((o) => o.lacks)),
      bare = [a, b].map((x) => x.orders.map((o) => o.line.replace(' no stop', '') + JSON.stringify(o.said?.draft ?? null)).toSorted());
    if (open && JSON.stringify(bare[0]) === JSON.stringify(bare[1])) return open;
    const [one, other] = [a, b].map((x) => x.orders.map(inWords).join(' and ')) as [string, string];
    return one === other
      ? { is: 'ask', say: 'This can mean two things. Can you say it in other words?', replies: [] }
      : { is: 'ask', say: 'This can mean two things. Which one?', replies: [one, other], settled: { [one]: a, [other]: b }, either: true };
  }
  const [question] = [a, b].filter((x) => x.is === 'ask');
  if (question) return question;
  const [order] = [a, b].filter((x) => x.is === 'orders');
  if (order) {
    const words = order.orders.map(inWords).join(' and ');
    return { is: 'ask', say: 'Is that an order for now?', replies: [words], settled: { [words]: order }, either: true };
  }
  return [a, b].find((x) => x.is === 'answer') ?? a;
}

/** Meant by at least so many of a hundred, it is a meaning that has to be asked about. */
const SOME = 5;
/** What else the words of an order that stands ready can mean, as the question about it. Null: nothing. */
export function secondMeaning(said: HeardSentence, meanings: SayReads['meanings']): SayRead | null {
  const can = meanings.filter((m) => m.of100 >= SOME).map((m) => m.is.slice(0, 120));
  return said.is === 'orders' && can.length > 1
    ? { kind: 'ask', orders: [], say: 'This can mean more than one thing. Which one?', replies: can, aside: [] }
    : null;
}
