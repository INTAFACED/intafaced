import { request } from 'node:http';
import { z } from 'zod';

const amount = z.string().regex(/^-?\d+(\.\d+)?$/);
const side = z.enum(['buy', 'sell']);
const fillsSchema = z.array(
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
);
const partMovesSchema = z.array(z.object({ atMs: z.number(), futures: amount.nullable(), dollars: amount.nullable() })).nullable();
/** What a trader holds this moment, and the money behind it. */
const standingSchema = z.object({
  atMs: z.number(),
  kept: z.enum(['apart', 'together']).nullable(),
  dollars: amount,
  futures: amount,
  open: z.array(z.object({ coin: z.string(), size: amount, price: amount })),
});
/** Null: more than one answer tells. */
const tradesSchema = z.object({ fills: fillsSchema.nullable(), moves: partMovesSchema });
export type StandingReading = z.infer<typeof standingSchema>;
export type TradesReading = z.infer<typeof tradesSchema>;
export const readingSchema = z.object({
  knownFromMs: z.number().nullable(),
  role: z.enum(['account', 'sub-account', 'vault', 'never used', 'trading key']),
  /** How many other accounts the same person has beside it. */
  others: z.number().int().nonnegative(),
  /** Those of them they traded from in this time, where they made no trade from this one. */
  elsewhere: z.array(z.object({ address: z.string(), lastTradeAtMs: z.number() })).default([]),
  fills: fillsSchema,
  open: z.array(z.object({ coin: z.string(), size: amount })),
  /** When that was. The trades reach up to it. */
  openAtMs: z.number(),
  funding: z.array(z.object({ coin: z.string(), size: amount, amount, atMs: z.number(), hours: z.number().int().positive() })).nullable(),
  /** What a long paid to a short in an hour, for everybody. It is asked for afterwards, for the hours that `funding` doesn't tell. */
  rates: z.array(z.object({ coin: z.string(), atMs: z.number(), rate: amount })).default([]),
  worth: z.array(z.object({ atMs: z.number(), worth: amount, made: amount })),
  /** Money that came or left without a trade, as far back as the exchange tells of it. */
  moves: z.array(z.object({ atMs: z.number(), worth: amount })),
  /** Which of it stands behind their futures (`Purse` in packages/follow-sum). A reading from before it was told knows nothing of it. */
  purse: z
    .object({
      kept: z.enum(['apart', 'together']).nullable(),
      dollars: amount.nullable(),
      futures: z.array(z.object({ atMs: z.number(), worth: amount, made: amount })),
      moves: partMovesSchema,
    })
    .default({ kept: null, dollars: null, futures: [], moves: null }),
});
const marketsSchema = z.array(
  z.object({
    coin: z.string(),
    lotDecimals: z.number().int().min(0).max(18),
    /** Null: it can't be followed here. */
    exchangeFeeBps: amount.nullable(),
    gapBps: amount.nullable(),
    /** The exchange has closed it since. */
    gone: z.boolean(),
    /** Whether all of somebody's money stands behind a position there. Not told: nobody may count on it. */
    margin: z.enum(['shared', 'own']).default('own'),
    steps: z.array(z.object({ from: amount, mostLeverage: amount, keep: amount, less: amount })),
  }),
);
const barsSchema = z.array(z.tuple([z.number(), amount, amount, amount, amount]));

interface Asked {
  readonly address: string;
  readonly startMs: number;
  readonly endMs: number;
}
export type AccountReading = z.infer<typeof readingSchema>;
type RateReading = AccountReading['rates'];
export type MarketReading = z.infer<typeof marketsSchema>[number];
/** When it opened, and then the open, the highest, the lowest and the close. */
export type BarReading = z.infer<typeof barsSchema>[number];

/** What it says never holds an address: these words may stand in a log. */
export class SourceError extends Error {
  constructor(
    /** `away`: the program that reads is starting again. */
    readonly code: 'down' | 'away' | 'wrong',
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
  constructor(
    private readonly url: string,
    private readonly longestMs = LONGEST_MS,
  ) {}

  /** Everything but what holding cost them, which takes minutes and is asked for piece by piece. */
  account(q: Asked, signal: AbortSignal): Promise<AccountReading> {
    return this.ask({ name: 'account', body: { ...q, funding: 'later' }, how: readingSchema }, signal);
  }
  /** Both moments are in it. Null: more than anybody reads here. */
  funding(q: Asked, signal: AbortSignal): Promise<AccountReading['funding']> {
    return this.ask({ name: 'funding', body: q, how: readingSchema.shape.funding }, signal);
  }
  rates(q: { readonly coin: string; readonly startMs: number; readonly endMs: number }, signal: AbortSignal): Promise<RateReading> {
    return this.ask({ name: 'rates', body: q, how: readingSchema.shape.rates }, signal);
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

  /** What a trader holds now. */
  standing(q: { readonly address: string }, signal: AbortSignal): Promise<StandingReading> {
    return this.ask({ name: 'standing', body: q, how: standingSchema }, signal);
  }
  trades(
    q: { readonly address: string; readonly fromMs: number; readonly movesFromMs: number },
    signal: AbortSignal,
  ): Promise<TradesReading> {
    return this.ask({ name: 'trades', body: q, how: tradesSchema }, signal);
  }

  private async ask<S extends z.ZodType>(
    { name, body, how }: { readonly name: string; readonly body: unknown; readonly how: S },
    signal: AbortSignal,
  ): Promise<z.output<S>> {
    const late = AbortSignal.timeout(this.longestMs);
    const { status, text } = await post(`${this.url}/trader-past/${name}`, {
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, late]),
    }).catch(() => {
      throw new SourceError(late.aborted ? 'down' : 'away', `${name} got no answer`);
    });
    // Its last word before it stops.
    if (status === 503 && text.includes('"closed"')) throw new SourceError('away', `${name} was cut off`);
    if (status !== 200) throw new SourceError(status === 503 ? 'down' : 'wrong', `${name} answered HTTP ${status}`);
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

/** Not `fetch`: that one gives up by itself when no answer has begun after five minutes, and a trader's months take longer in a busy one. */
function post(
  url: string,
  { body, signal }: { readonly body: string; readonly signal: AbortSignal },
): Promise<{ readonly status: number; readonly text: string }> {
  return new Promise((done, fail) => {
    const req = request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, signal }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('error', fail);
      res.on('end', () => done({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', fail);
    req.end(body);
  });
}
