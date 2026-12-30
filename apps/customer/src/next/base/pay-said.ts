/**
 * "Split 120 with ana, ben and leo", "ask ana for 24 for the taxi", "pay leo 50 every month": what a sentence says about paying people, for the form
 * that it opens. It fills in and never sends. What it can't read whole it doesn't read at all: a coin, another currency, an address.
 */
import { isZero, plain } from './dec.ts';
import type { Dec } from '../plug.ts';
import type { Every } from '../plug/pay.ts';

/** What the list of moves calls the other end where money went into a link, or came out of one. Nobody's name: a handle begins with an @. */
export const YOUR_LINK = 'Your link';
export const A_LINK = 'A link';

export type PayWay = 'pay' | 'ask' | 'split';
export interface PaySaid {
  way: PayWay;
  /** Null: the sentence names none, and the form asks. */
  amount: Dec | null;
  /** As they were typed, without the @. */
  names: readonly string[];
  note: string | null;
  every: Every | null;
  link: boolean;
  /** For a bill: whoever asks pays a share too. */
  me: boolean;
}
const SUM = String.raw`(?<sum>\$?\s?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?:\s?(?:dollars?|usdc?|bucks?))?(?![\d.,%$€£¥]|\s?(?:k|m|euros?|eur|pounds?|gbp|yen|francs?|chf|percent)\b)`,
  NAME = String.raw`@?(?!(?:for|to|from|with)\b)[\p{L}\p{N}_][\p{L}\p{N}_.'’-]*`,
  WHO = String.raw`(?<who>${NAME}(?:(?:\s?[,&+]\s?|\s)${NAME}){0,40})`,
  FOR = String.raw`(?:\s+for\s+(?<note>.{1,60}))?`,
  THING = String.raw`(?:(?:the|a|my|our)\s+)?`;
const FORMS: readonly (readonly [PayWay, RegExp])[] = [
  [
    'split',
    new RegExp(
      `^(?:split|share)\\s+${SUM}(?:\\s+(?:for\\s+)?${THING}(?<what>\\p{L}[\\p{L} -]{0,40}?))?\\s+(?<with>with|between|among)\\s+${WHO}${FOR}$`,
      'iu',
    ),
  ],
  [
    'split',
    new RegExp(
      `^(?:split|share)\\s+${THING}(?<what>\\p{L}[\\p{L} -]{0,40}?)\\s+(?:of|for)?\\s*${SUM}\\s+(?<with>with|between|among)\\s+${WHO}$`,
      'iu',
    ),
  ],
  [
    'split',
    new RegExp(
      `^(?:split|share)\\s+(?:${SUM}|${THING}(?<what>bill|dinner|lunch|taxi|rent|check|cheque|tab)(?:\\s+(?<with>with|between|among)\\s+${WHO})?)$`,
      'iu',
    ),
  ],
  ['ask', new RegExp(`^(?:ask|request)\\s+(?:for\\s+)?${SUM}\\s+from\\s+${WHO}${FOR}$`, 'iu')],
  ['ask', new RegExp(`^(?:ask|request|charge)\\s+${WHO}\\s+(?:for\\s+)?${SUM}${FOR}$`, 'iu')],
  ['pay', new RegExp(`^(?:pay|send|give)\\s+${SUM}\\s+to\\s+${WHO}${FOR}$`, 'iu')],
  ['pay', new RegExp(`^(?:pay|send|give)\\s+${WHO}\\s+${SUM}${FOR}$`, 'iu')],
];
const LINK = new RegExp(
    `^(?:send|make|create|pay)\\s+(?:me\\s+)?(?:a\\s+|by\\s+)?(?:payment\\s+|money\\s+)?link(?:\\s+(?:for|with|of|over)\\s+${SUM})?${FOR}$`,
    'iu',
  ),
  LINKED = new RegExp(`^(?:send|pay)\\s+${SUM}\\s+(?:by|as|with|in)\\s+(?:a\\s+)?link${FOR}$`, 'iu'),
  AGAIN = /\s+(?:every|each|per|a)\s+(day|week|month)$|\s+(daily|weekly|monthly)$/i,
  ME = /^(?:me|myself|us|i)$/i;

/** One sum, exact: "1,200.50" is 1200.50. Zero is no amount. */
function sumOf(t: string | undefined): Dec | null {
  const n = t?.replace(/[$,\s]/g, '');
  return !n || isZero(n) ? null : plain(n);
}
const namesIn = (t: string): string[] =>
  t
    .split(/\s*(?:,|&|\+|\band\b)\s*/i)
    .map((x) => x.trim().replace(/^@/, ''))
    .filter(Boolean);

export function readPay(text: string): PaySaid | null {
  let said = text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[.!]+$/, '');
  if (!/^(?:split|share|ask|request|charge|pay|send|give|make|create)\b/i.test(said) || /\b0x/i.test(said)) return null;
  const none = { names: [], every: null, link: false, me: false } as const;
  const link = (LINKED.exec(said) ?? LINK.exec(said))?.groups;
  if (link) return { ...none, way: 'pay', link: true, amount: sumOf(link['sum']), note: link['note']?.trim() || null };
  const again = AGAIN.exec(said);
  if (again) said = said.slice(0, again.index);
  for (const [way, form] of FORMS) {
    const g = form.exec(said)?.groups;
    if (!g) continue;
    const all = namesIn(g['who'] ?? ''),
      names = all.filter((n) => !ME.test(n)),
      what = (g['note'] ?? g['what'])?.trim();
    // A share for whoever asks goes without saying in "with ana". "Between ana and ben" leaves them out until they name themselves.
    const me = way === 'split' && (!/between|among/i.test(g['with'] ?? '') || names.length < all.length);
    if (again && way !== 'pay') return null;
    if (way !== 'split' && !names.length) return null;
    return {
      way: way === 'ask' && names.length > 1 ? 'split' : way,
      amount: sumOf(g['sum']),
      names: [...new Set(names)],
      note: what && !/^(?:bill|it|check|cheque|tab)$/i.test(what) ? what : null,
      every: again ? (/week/i.test(again[0]) ? 'week' : /month/i.test(again[0]) ? 'month' : 'day') : null,
      link: false,
      me,
    };
  }
  return null;
}

export const POLITE =
  /^(?:(?:please|pls|hey|ok|can you|could you|can i|let'?s|help me(?: to)?|i(?: want| wanna| need|'?d like| would like|'?m going)(?: to)?|i)\s+)+/i;
const NUMBER = String.raw`(?:[$€£¥]\s?)?\d[\d.,]*`,
  /** What may still be missing at its end: the sum, or the person. */
  ENDS = ['', ' 1', ' a', ' to a', ' from a'];
/** A line that begins like this is a trade, whatever else is in it. */
const TRADES =
    /^(?:long|short|buy|sell|bid|close|exit|reduce|trim|take|flip|reverse|cancel|stop|sl|tp|protect|risk|set|leverage|raise|lower)\b/,
  SHARES = new Set('split splits splitting share sharing divide dividing halve go going settle'.split(' ')),
  PAYS = new Set(
    'pay pays paying paid repay repaid prepay send sends sending sent give gives giving gave transfer transferred wire wired lend lends lent borrow borrowed owe owes owed refund refunded reimburse tip tipped invoice charge charged bill request requested requesting ask asks asking asked remind venmo'.split(
      ' ',
    ),
  ),
  /** What is split or shared at an exchange. */
  TRADED = new Set(
    'order orders position positions trade trades chart charts price prices market markets stop stops target targets entry entries margin leverage long short size sizes watchlist layout screen half two'.split(
      ' ',
    ),
  ),
  /** Before a name: "pay back ana", "pay the landlord", "send money to ana". */
  FILLS = new Set(
    'a an the my our some back off out up money cash dollar dollars usd usdc buck bucks euro euros eur pound pounds gbp k m again now just also still each only more it this that all'.split(
      ' ',
    ),
  ),
  /** Nobody is called that in a line about markets, fees or their own money. */
  NOBODY = new Set(
    `${[...TRADED].join(' ')} me my myself i you we us it its is are was were be been do does did done have has had would can could should what when where which who why how if whether then than so and or but not no yes
    to from with for of in on at by per as about into over under after before until since between any every much many most least less more
    fee fees funding interest rate rates cost costs commission spread gas tax taxes network maker taker perp perps spot trading wallet account balance exchange broker card bank app desk help support person walle assistant public funds unlock unfreeze freeze open order collateral dividend dividends
    today tomorrow yesterday last next daily weekly monthly hour hours day days week weeks month months year years minute minutes usually always never
    btc bitcoin eth ether ethereum solana xrp ripple bnb doge hype usdc usdt gold silver oil nasdaq coin coins token tokens crypto stock stocks share shares profit profits loss losses list idea ideas example examples everything anything nothing something attention alert alerts signal signals`.split(
      /\s+/,
    ),
  ),
  WITH = new Set('with w between among amongst'.split(' '));
/** Could this word be somebody? */
const isSomebody = (w: string | undefined): boolean => w !== undefined && /^@?\p{L}/u.test(w) && !NOBODY.has(w) && !FILLS.has(w);
/** The first word of a name that says something: "my landlord" is a landlord. */
const firstOf = (name: string): string =>
  name
    .toLowerCase()
    .split(' ')
    .find((w) => !FILLS.has(w)) ?? '';
/** A line that names somebody beside money, however it is put, and also while it is still being typed. A search that is forgotten too often costs nobody anything. */
function namesPayer(line: string): boolean {
  const words = line.toLowerCase().match(/@?[\p{L}\d][\p{L}\p{N}_.'’-]*/gu) ?? [],
    after = (at: number): string | undefined => words.slice(at).find((w) => !FILLS.has(w) && !/^\d/.test(w));
  const deed = PAYS.has(words[0] ?? '') || SHARES.has(words[0] ?? '');
  if (words.some((w) => /^@\p{L}/u.test(w) && (deed || isSomebody(w.slice(1))))) return true;
  if (TRADES.test(words[0] ?? '')) return false;
  return words.some((word, at) => {
    if (SHARES.has(word)) {
      const goes = /^(?:go|going|settle)$/.test(word);
      if (goes && !/\b(?:halves|half|dutch|splits?|up)\b/.test(line.toLowerCase())) return false;
      const beside = words.findIndex((w, i) => i > at && WITH.has(w));
      if (beside > 0 && isSomebody(after(beside + 1))) return true;
      return (
        !goes &&
        at === 0 &&
        !words.slice(1).some((w) => TRADED.has(w) || (NOBODY.has(w) && /^(?:btc|eth|sol|xrp|coins?|crypto|into)$/.test(w)))
      );
    }
    if (!PAYS.has(word)) return false;
    // "Pay ana", "send ana money", and "send money to ana", "borrowed 20 from ana".
    if (isSomebody(after(at + 1))) return true;
    if (words.some((w, i) => i > at && /^(?:to|from)$/.test(w) && isSomebody(after(i + 1)))) return true;
    // "Ana owes me 20", "did ana pay me".
    return at > 0 && isSomebody(words[at - 1]) && words.slice(at + 1).some((w) => /^(?:me|us|back)$/.test(w));
  });
}
/**
 * Is this line about paying, asking or splitting with somebody? Also half typed ("pay @alice"), and with a sum that the form can't read ("pay ana 30 euros"):
 * it is one as soon as it would be one with a plain sum and a name in it, or as soon as it names somebody beside such a word.
 */
export function aboutPaying(text: string): boolean {
  const line = text.trim().replace(/\s+/g, ' ').replace(POLITE, ''),
    sums = [
      line,
      line.replace(new RegExp(NUMBER, 'u'), '1'),
      line.replace(new RegExp(String.raw`${NUMBER}\s?(?:\p{L}+|[€£¥%])`, 'u'), '1'),
    ];
  if (namesPayer(line)) return true;
  // A finished line pays whoever it names, also somebody called Will or Sol, but no place of their own and no price.
  const whole = readPay(line);
  if (whole?.names.length) return !whole.names.some((n) => /^(?:\d|(?:me|my|us|spot|perps?|trading|wallet)\b)/i.test(n));
  return sums.some((one) =>
    ENDS.some((end) => {
      const said = readPay(one + end);
      return said !== null && !said.names.some((n) => /^\d/.test(n) || NOBODY.has(firstOf(n)));
    }),
  );
}
