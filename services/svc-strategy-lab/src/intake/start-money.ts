import type { CoinNames } from './coins.js';
import { Unclear } from './talk/phrases.js';
import type { Said } from './talk/said.js';
import { readTalk } from './talk/talk.js';

/** A part of their words that says what the test begins with and nothing else, and all the other words. */
export interface Start {
  readonly money: string;
  readonly said: string;
  readonly rest: string;
}

const LONGEST = 90;
const SPEAKS_OF_IT =
  /\d.*(?:start|begin|initial|account|capital|balance|portfolio|bankroll)|(?:start|begin|initial|have|got|account|budget|savings|cash|capital|balance|portfolio|bankroll|equity|funds|wallet|deposit|stack|test|try).*\d/i;
/** Where a part can begin, and where it can end: at the end of a sentence, else at a comma, else at an "and". */
const BEGINS = /(?:^|[.;:!?,](?=\s)|\n)\s*/g;
const ENDS = [/\s*(?:[.;:!?](?=\s|$)|\n|$)/g, /\s*,(?=\s)/g, /\s+and\b/gi];

/** A whole idea to read a part beside. What it means has to stay the same with the part in it. */
const IDEA = 'Buy when the 14 RSI is below 30, stop at 5%.';
const BESIDE = { coin: 'BTC', interval: '1h' } as const;
const meaning = ({ rules, settings, notes }: Said): string => JSON.stringify([rules, settings, notes]);

function moneyIn(part: string, names: CoinNames): string | null {
  try {
    const said = readTalk(`${part}. ${IDEA}`, BESIDE, names);
    return said.startMoney !== undefined && meaning(said) === meaning(readTalk(IDEA, BESIDE, names)) ? said.startMoney : null;
  } catch (error) {
    if (error instanceof Unclear) return null;
    throw error;
  }
}

/**
 * "Start with $10,000." beside an idea is understood whatever becomes of the rest, so nobody hears that the lab cannot read it because of other words.
 * Null: no part says only that, or it is all they said.
 */
export function startIn(text: string, names: CoinNames): Start | null {
  if (!SPEAKS_OF_IT.test(text)) return null;
  for (const begin of text.matchAll(BEGINS)) {
    const from = begin.index + begin[0].length;
    let sentence = text.length;
    for (const ends of ENDS) {
      ends.lastIndex = from;
      const end = ends.exec(text);
      if (end === null || end.index > sentence) continue;
      sentence = Math.min(sentence, end.index);
      if (end.index === from || end.index - from > LONGEST) continue;
      const said = text.slice(from, end.index);
      if (!SPEAKS_OF_IT.test(said)) continue;
      const money = moneyIn(said, names);
      if (money === null) continue;
      // Every line stays where it was, because a "no" can name its number.
      const rest = `${text.slice(0, from)}${end[0].includes('\n') ? '\n' : ''}${text.slice(end.index + end[0].length).replace(/^[^\S\n]+/, '')}`;
      return /\w/.test(rest) ? { money, said, rest } : null;
    }
  }
  return null;
}
