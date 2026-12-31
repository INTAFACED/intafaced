/** What somebody sells, read from the one line in which they say it: "Trading group 50 a month". */
import type { Every } from '@intafaced/get-paid-contract';

export interface Said {
  /** Empty: it isn't said yet. */
  readonly title: string;
  /** Null: no price yet. */
  readonly amount: string | null;
  /** Null: it is paid once. */
  readonly every: Every | null;
  /** What stops it, in words for whoever types. */
  readonly no: string | null;
}
const /** Right behind the price: "a month of calls 80" is paid once. */ EVERY =
    /^\s*(?:(?:\b(?:a|an|per|each|every)\s+|\/\s*)(month|week|minute)|(month|week)ly)\b/iu,
  /** Behind the last sum may stand what it is counted in. Another money is never read as dollars. */
  SUM = /(?<![\p{L}\d.,])\$?\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s?(\$|usdc|usd|dollars?|bucks)?(?![\p{L}\d%.,]*[\p{L}\d%])/giu,
  OTHER = /[€£¥]|\d\s?(?:eur|euros?|gbp|pounds?|yen|idr|rupiah|rp|btc|eth|sol|sats)\b|\brp\.?\s?\d/iu,
  /** What only joins the two. */
  JOINS = /(?:(?:^|\s)(?:for|at|costs?|is|only|just)|[-–—:,;])\s*$/iu;
const MOST = 80;
const TIMES: Readonly<Record<string, Every>> = { month: 'month', week: 'week', minute: 'minute' };

export function sellSaid(text: string): Said {
  const line = text.trim().replace(/\s+/g, ' ');
  if (OTHER.test(line)) return { title: '', amount: null, every: null, no: 'You are paid in dollars here. Write the price in dollars.' };
  const price = [...line.matchAll(SUM)].at(-1),
    behind = price ? line.slice(price.index + price[0].length) : '',
    often = EVERY.exec(behind),
    every = TIMES[(often?.[1] ?? often?.[2] ?? '').toLowerCase()] ?? null,
    cents = price?.[2] ?? '',
    whole = price?.[1]?.replaceAll(',', '').replace(/^0+(?=\d)/, '');
  let title = price ? `${line.slice(0, price.index).trim()} ${behind.slice(often?.[0].length ?? 0)}` : line;
  title = title.replace(/\s+/g, ' ').trim();
  for (let was = ''; was !== title;) [was, title] = [title, title.replace(JOINS, '').trim()];
  title = title.replace(/^(?:for|at)\s+/iu, '');
  const said = { title, amount: whole === undefined ? null : `${whole}${cents.replace(/0+$/, '').replace(/^\.$/, '')}`, every };
  if (cents.length > 7) return { ...said, amount: null, no: 'A price has at most six digits behind the point.' };
  if (said.amount !== null && /^0(?:\.0*)?$/.test(said.amount)) return { ...said, amount: null, no: null };
  if ((whole?.length ?? 0) > 9) return { ...said, amount: null, no: 'That is more than one link can take.' };
  if (title.length > MOST) return { ...said, no: 'Say it shorter. Whoever pays reads this first.' };
  return { ...said, no: null };
}
