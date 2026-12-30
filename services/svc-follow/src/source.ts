import { z } from 'zod';

const amount = z.string().regex(/^-?\d+(\.\d+)?$/);
const side = z.enum(['buy', 'sell']);
export const readingSchema = z.object({
  knownFromMs: z.number().nullable(),
  role: z.enum(['account', 'never used', 'trading key']),
  fills: z.array(
    z.object({
      id: z.string(),
      coin: z.string(),
      side,
      price: amount,
      size: amount,
      before: amount,
      fee: amount.nullable(),
      atMs: z.number(),
    }),
  ),
  open: z.array(z.object({ coin: z.string(), size: amount })),
  funding: z.array(z.object({ coin: z.string(), size: amount, amount, atMs: z.number(), hours: z.number().int().positive() })).nullable(),
  worth: z.array(z.object({ atMs: z.number(), worth: amount, made: amount })),
  /** Money that came or left without a trade, as far back as the exchange tells of it. */
  moves: z.array(z.object({ atMs: z.number(), worth: amount })),
});
const marketsSchema = z.array(
  z.object({
    coin: z.string(),
    lotDecimals: z.number().int().min(0).max(18),
    exchangeFeeBps: amount.nullable(),
    gapBps: amount.nullable(),
  }),
);
const barsSchema = z.array(z.tuple([z.number(), amount, amount, amount, amount]));

export type AccountReading = z.infer<typeof readingSchema>;
export type MarketReading = z.infer<typeof marketsSchema>[number];
/** When it opened, and then the open, the highest, the lowest and the close. */
export type BarReading = z.infer<typeof barsSchema>[number];

/** What it says never holds an address: these words may stand in a log. */
export class SourceError extends Error {
  constructor(
    readonly code: 'down' | 'wrong',
    what: string,
  ) {
    super(`the exchange that reads for this service: ${what}`);
    this.name = 'SourceError';
  }
}

/** A trader's months wait for their share of each minute, so an answer may take many of them. */
const LONGEST_MS = 20 * 60_000;

/** The one place that asks for past trades and prices. It asks a program of ours on this machine and nobody else. */
export class Source {
  constructor(private readonly url: string) {}

  account(q: { readonly address: string; readonly startMs: number; readonly endMs: number }, signal: AbortSignal): Promise<AccountReading> {
    return this.ask({ name: 'account', body: q, how: readingSchema }, signal);
  }
  markets(coins: readonly string[], signal: AbortSignal): Promise<readonly MarketReading[]> {
    return this.ask({ name: 'markets', body: { coins }, how: marketsSchema }, signal);
  }
  bars(
    q: { readonly coin: string; readonly interval: string; readonly startMs: number; readonly endMs: number },
    signal: AbortSignal,
  ): Promise<readonly BarReading[]> {
    return this.ask({ name: 'bars', body: q, how: barsSchema }, signal);
  }

  private async ask<S extends z.ZodType>(
    { name, body, how }: { readonly name: string; readonly body: unknown; readonly how: S },
    signal: AbortSignal,
  ): Promise<z.output<S>> {
    const res = await fetch(`${this.url}/trader-past/${name}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(LONGEST_MS)]),
    }).catch(() => {
      throw new SourceError('down', `${name} got no answer`);
    });
    const text = await res.text().catch(() => {
      throw new SourceError('down', `${name} broke off`);
    });
    if (!res.ok) throw new SourceError(res.status === 503 ? 'down' : 'wrong', `${name} answered HTTP ${res.status}`);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new SourceError('wrong', `${name} is no JSON`);
    }
    const read = how.safeParse(raw);
    if (!read.success) throw new SourceError('wrong', `${name} has another shape at ${read.error.issues[0]?.path.join('.') ?? ''}`);
    return read.data;
  }
}
