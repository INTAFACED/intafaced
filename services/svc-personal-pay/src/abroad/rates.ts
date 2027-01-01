import { isFresh, judgeRate, type Abroad, type Rate, type RateQuote } from '@intafaced/rail-kit';
import { messageOf, Refusal } from '@intafaced/feature-kit';
import { z } from 'zod';
import type { App } from '../app.js';
import type { RateSource } from './partner.js';

/** One look serves everybody who asks within this time. */
const AGAIN_MS = 5_000;
const KEEP_MS = 3_600_000;
const closed = (): Refusal =>
  new Refusal(
    'personal_pay.rate_closed',
    'The exchange rate can’t be read for certain right now. Nothing was paid. Try again in a moment.',
  );
interface Row {
  readonly at: bigint;
  readonly per_dollar: string;
  readonly sources: string;
}
const quotesSchema = z.array(
  z.object({ source: z.string(), origin: z.string(), perDollar: z.string().regex(/^\d+$/).transform(BigInt), at: z.number() }),
);
const textOf = (from: readonly RateQuote[]): string => JSON.stringify(from.map((q) => ({ ...q, perDollar: String(q.perDollar) })));
const rateOf = ({ at, per_dollar, sources }: Row): Rate => ({
  ...{ perDollar: BigInt(per_dollar), at: Number(at) },
  from: quotesSchema.parse(JSON.parse(sources)),
});

/** The rates that people pay by. What is taken is written down, so that somebody pays by exactly the one they saw, and so that a jump is one after a restart too. */
export class Rates {
  private readonly last = new Map<Abroad, { readonly at: number; readonly its: Promise<Rate> }>();
  constructor(
    private readonly app: Pick<App, 'sql' | 'log'>,
    private readonly sources: readonly RateSource[],
    private readonly now: () => number = Date.now,
  ) {}

  /** The one of this moment. */
  async take(currency: Abroad): Promise<Rate> {
    const known = this.last.get(currency);
    if (known && this.now() - known.at < AGAIN_MS) return known.its;
    const its = this.look(currency);
    this.last.set(currency, { at: this.now(), its });
    its.catch(() => this.last.delete(currency));
    return its;
  }
  /** The one that somebody was shown, while it may still be used. */
  async shown(currency: Abroad, at: number): Promise<Rate | null> {
    const { sql } = this.app;
    if (!isFresh(at, this.now())) return null;
    const [row] = await sql<Row[]>`
      SELECT at, per_dollar::text, sources FROM abroad_rates WHERE currency = ${currency} AND at = ${BigInt(at)}
        AND NOT EXISTS (SELECT 1 FROM abroad_jumps WHERE currency = ${currency})`;
    return row ? rateOf(row) : null;
  }

  private async look(currency: Abroad): Promise<Rate> {
    const { sql, log } = this.app;
    const answers = await Promise.allSettled(this.sources.map((s) => s.read(currency)));
    const quotes = answers.flatMap((a, i) => {
      if (a.status === 'fulfilled') return a.value ?? [];
      log.warn({ source: this.sources[i]?.id, err: messageOf(a.reason) }, 'a source of rates said nothing');
      return [];
    });
    const [jumped] = await sql`SELECT 1 FROM abroad_jumps WHERE currency = ${currency}`;
    if (jumped) throw closed();
    const [before] = await sql<Row[]>`
      SELECT at, per_dollar::text, sources FROM abroad_rates WHERE currency = ${currency} ORDER BY at DESC LIMIT 1`;
    const rate = judgeRate(quotes, before ? BigInt(before.per_dollar) : null, this.now());
    if ('closed' in rate) {
      if (rate.closed === 'jump') {
        await sql`INSERT INTO abroad_jumps (currency, seen) VALUES (${currency}, ${textOf(quotes)}) ON CONFLICT DO NOTHING`;
        log.error({ currency, from: before?.per_dollar }, 'ALARM: an exchange rate has jumped, and its currency is closed');
      }
      throw closed();
    }
    const at = BigInt(rate.at);
    const [row] = await sql<Row[]>`
      INSERT INTO abroad_rates (currency, at, per_dollar, sources) VALUES (${currency}, ${at}, ${String(rate.perDollar)}, ${textOf(rate.from)})
      ON CONFLICT (currency, at) DO UPDATE SET at = excluded.at RETURNING at, per_dollar::text, sources`;
    await sql`DELETE FROM abroad_rates WHERE currency = ${currency} AND at < ${at - BigInt(KEEP_MS)}`;
    // Another of our services can have written one down for the same moment. Then it is that one.
    return row ? rateOf(row) : rate;
  }
}
