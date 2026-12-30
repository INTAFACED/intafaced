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
/**
 * Is this line about paying, asking or splitting with somebody? Also half typed ("pay @alice"), and with a sum that the form can't read ("pay ana 30 euros"):
 * it is one as soon as it would be one with a plain sum and a name in it.
 */
export function aboutPaying(text: string): boolean {
  const line = text.trim().replace(/\s+/g, ' ').replace(POLITE, ''),
    sums = [
      line,
      line.replace(new RegExp(NUMBER, 'u'), '1'),
      line.replace(new RegExp(String.raw`${NUMBER}\s?(?:\p{L}+|[€£¥%])`, 'u'), '1'),
    ];
  return sums.some((one) =>
    ENDS.some((end) => {
      const said = readPay(one + end);
      return said !== null && !said.names.some((n) => /^(?:me|my|us)\b/i.test(n));
    }),
  );
}
