import { z } from 'zod';
import { formatAmount, type Amount } from '@intafaced/ledger-client/money';
import type { Target } from './signal-store.js';
import { Unreadable } from './whole-day.js';

/** An entry is only good right after its candle, so an answer that takes longer is asked for again. */
const ANSWERS_WITHIN_MS = 10_000;

export interface LabQuestion {
  /** The strategy as it was tested. */
  readonly strategy: unknown;
  /** The close it is asked about. */
  readonly until: Date;
  /** The close from which on the run trades. */
  readonly since: Date;
  /** What is really held, and what was paid for it. */
  readonly held: { readonly side: 'long' | 'short'; readonly price: Amount } | null;
  /** What was held at the closes before, the oldest first. Each holds until the next one. */
  readonly before: readonly { readonly at: Date; readonly is: Target }[];
}
/** What the strategy wants to hold from that close on. Throws when nobody can say. */
export type AskLab = (question: LabQuestion) => Promise<Target>;

const replySchema = z.object({ until: z.number(), want: z.enum(['long', 'short', 'flat']) });

/** The lab answers with the rules of its own test, so a run and its test can't differ. Null: there is no lab here. */
export function labWants(baseUrl: string, fetchFn: typeof globalThis.fetch = globalThis.fetch): AskLab | null {
  if (baseUrl.trim() === '') return null;
  const url = `${baseUrl.trim().replace(/\/+$/, '')}/internal/wants`;
  return async ({ strategy, until, since, held, before }) => {
    const answer = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        strategy,
        until: until.getTime(),
        since: since.getTime(),
        held: held && { side: held.side, price: formatAmount(held.price) },
        before: before.map(({ at, is }) => ({ at: at.getTime(), is })),
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(ANSWERS_WITHIN_MS),
    }).catch(() => null);
    if (!answer?.ok) throw new Unreadable('the lab can’t say what the strategy wants');
    const said = replySchema.safeParse(await answer.json().catch(() => null));
    if (!said.success || said.data.until !== until.getTime()) throw new Unreadable('the lab answered about something else');
    return said.data.want;
  };
}
