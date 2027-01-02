import { STOP_MOST } from '@intafaced/follow-sum';
import { z } from 'zod';
import { formatAmount, mul, parseAmount } from '@intafaced/ledger-client/money';
import { EVERY_MARKET, type RunLimits } from './run-limits.js';

const ASK_MS = 5_000;
const HUNDRED = parseAmount('100');
/** As often as any run may open something. A trader who trades more often than a copy can follow is turned away by svc-follow. */
const ORDERS_PER_MINUTE = 60;
const part = z.string().regex(/^\d+(\.\d+)?$/);

/** Of the terms of a follow what a run keeps to. All of them are shown, agreed to and kept as they came. */
const termsSchema = z.looseObject({
  money: part,
  mostLeverage: part,
  /** Against the smaller of the money and what the copy is worth, for one market. */
  mostPerMarket: part,
  /** Which part of its money it may lose. */
  mostLoss: part,
  /** How far from the price every opening has its stop: a tenth is "0.1". */
  stop: part,
});
const shownSchema = z.object({
  /** Whom it is about: their whole address. */
  trader: z
    .string()
    .toLowerCase()
    .regex(/^0x[0-9a-f]{40}$/),
  verdict: z.string(),
  few: z.boolean(),
  says: z.string(),
  terms: z.record(z.string(), z.union([z.string(), z.number()])),
});
const standsSchema = z.object({ is: z.enum(['may_run', 'not_theirs']), shown: shownSchema.nullable() });

const ONE = parseAmount('1');
/** Nothing borrowed, and no stop farther away than the exchange surely lets it be (`copy-money.ts`). */
const keepsToItsOwn = ({ mostLeverage, mostPerMarket, stop }: z.output<typeof termsSchema>): boolean =>
  parseAmount(mostLeverage) <= ONE && parseAmount(mostPerMarket) <= ONE && parseAmount(stop) <= STOP_MOST;

/** What its person was shown about the trader: the answer about the past, and every term it rests on. */
export type Shown = z.infer<typeof shownSchema>;
/** `borrows`: those terms are from before a copy traded with its own money only, so nobody would trade as they say. */
export type FollowStands = { readonly is: 'may_run'; readonly shown: Shown } | { readonly is: 'not_theirs' | 'unread' | 'borrows' };
export type AskStands = (question: { readonly followId: string; readonly userId: string }) => Promise<FollowStands>;

/** Null: nobody can be followed here. */
export function followStands(baseUrl: string, fetchFn: typeof globalThis.fetch = globalThis.fetch): AskStands | null {
  if (baseUrl.trim() === '') return null;
  const url = `${baseUrl.trim().replace(/\/+$/, '')}/internal/follow-stands`;
  return async ({ followId, userId }) => {
    try {
      const answer = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ followId, userId }),
        redirect: 'error',
        signal: AbortSignal.timeout(ASK_MS),
      });
      if (!answer.ok) return { is: 'unread' };
      const { is, shown } = standsSchema.parse(await answer.json());
      if (is === 'not_theirs') return { is };
      const terms = termsSchema.safeParse(shown?.terms);
      if (!shown || !terms.success) return { is: 'unread' };
      return keepsToItsOwn(terms.data) ? { is, shown } : { is: 'borrows' };
    } catch {
      return { is: 'unread' };
    }
  };
}

const inOrder = (terms: Shown['terms']): string => JSON.stringify(Object.entries(terms).toSorted(([a], [b]) => (a < b ? -1 : 1)));
/** Whether a yes names just this: the same verdict and the same terms, whatever order they came in. */
export const saysYesTo = (yes: { readonly verdict: string; readonly terms: Shown['terms'] }, { verdict, terms }: Shown): boolean =>
  yes.verdict === verdict && inOrder(yes.terms) === inOrder(terms);

/** The terms as the money, the stop and the limits of a run. What it may lose in all it may also lose in one day: the terms know only one. */
export function runOfTerms(shown: Shown, { maxOrder }: Pick<RunLimits, 'maxOrder'>) {
  const terms = termsSchema.parse(shown.terms);
  if (!keepsToItsOwn(terms))
    throw new Error('these terms trade with borrowed money, or with a stop farther away than the exchange lets it be');
  const money = parseAmount(terms.money);
  const mostLoss = formatAmount(mul(money, parseAmount(terms.mostLoss), 'floor'));
  return {
    trader: shown.trader,
    money: terms.money,
    stopPercent: formatAmount(mul(parseAmount(terms.stop), HUNDRED)),
    perMarket: terms.mostPerMarket,
    agreed: shown,
    limits: {
      maxOrder: formatAmount(maxOrder),
      // In dollars, as it was said: what it makes gives it no more room.
      maxOpen: formatAmount(mul(money, parseAmount(terms.mostLeverage), 'floor')),
      maxLeverage: terms.mostLeverage,
      dailyLoss: mostLoss,
      totalLoss: mostLoss,
      ordersPerMinute: ORDERS_PER_MINUTE,
      markets: [EVERY_MARKET],
    },
  };
}
export const shownOf = (kept: unknown): Shown => shownSchema.parse(kept);
