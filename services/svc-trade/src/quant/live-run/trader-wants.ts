import { z } from 'zod';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import type { TraderWants } from './trader-runs.js';
import { Unreadable } from './whole-day.js';

/** An opening is only good right after the trader's own trade, so an answer that takes longer is asked for again. */
export const ANSWERS_WITHIN_MS = 10_000;

export interface TraderQuestion {
  readonly followId: string;
  /** What the account of the run is worth now. */
  readonly worth: Amount;
  /** What of that is its own to open something with, and the part of everything open that it still carries (`copy-money.ts`). */
  readonly own: Amount;
  readonly stays: Amount;
  /** What new stops may still take before one of its limits, once all that are there are met. Then nothing is asked for that a limit would refuse. Null: nobody can say. */
  readonly left: Amount | null;
  /** Everything it holds, once no order of its own is on its way. Below zero: a short. */
  readonly held: ReadonlyMap<string, { readonly size: Amount; /** The dollars it was opened for. */ readonly dollars: Amount }>;
  /** The newest trade of theirs in each market for which an opening left. What was wanted after it was never there, so nobody can have closed it. */
  readonly opened: ReadonlyMap<string, number>;
}
/** How much to hold of every market. Throws when nobody can say. */
export type AskTrader = (question: TraderQuestion) => Promise<TraderWants>;

const amount = z
  .string()
  .regex(/^-?\d+(\.\d{1,18})?$/)
  .transform((value) => parseAmount(value));
const time = z.iso.datetime().transform((value) => Date.parse(value));
/** Of `wantsSchema` in packages/follow-contract what a run acts on. */
const replySchema = z.object({
  followId: z.string(),
  asOf: time,
  wants: z.array(
    z.object({ market: z.string().min(1), size: amount, id: z.string().min(1), opensUntil: time, why: z.string().nullable() }),
  ),
  over: z.object({ words: z.string().min(1) }).nullable(),
});

/** svc-follow reads the trader and keeps to the rules of its own sum over the past, so a copy and that answer can't differ. Null: there is none here. */
export function traderWants(baseUrl: string, fetchFn: typeof globalThis.fetch = globalThis.fetch): AskTrader | null {
  if (baseUrl.trim() === '') return null;
  const url = `${baseUrl.trim().replace(/\/+$/, '')}/internal/wants`;
  return async ({ followId, worth, own, stays, left, held, opened }) => {
    const answer = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        followId,
        worth: formatAmount(worth),
        own: formatAmount(own),
        stays: formatAmount(stays),
        ...(left !== null && { left: formatAmount(left) }),
        held: [...held].map(([market, { size, dollars }]) => ({ market, size: formatAmount(size), opened: formatAmount(dollars) })),
        opened: [...opened].map(([market, n]) => ({ market, n })),
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(ANSWERS_WITHIN_MS),
    }).catch(() => null);
    if (!answer?.ok) throw new Unreadable('nobody can say right now what the trader holds');
    const said = replySchema.safeParse(await answer.json().catch(() => null));
    if (!said.success) throw new Unreadable('what the trader holds came in a shape nobody understands');
    const { asOf, wants, over } = said.data;
    return {
      followId: said.data.followId,
      asOfMs: asOf,
      wants: wants.map(({ market, size, id, opensUntil, why }) => ({ symbol: market, size, id, opensUntilMs: opensUntil, why })),
      over: over && over.words,
    };
  };
}
