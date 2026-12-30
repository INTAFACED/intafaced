import { sleep } from '@intafaced/contracts/sleep';
import { parseUnboundedAmount } from '@intafaced/money-math';
import { ONE } from '../../src/money.js';
import type { LiveMarket } from '../support/fake-cow.js';
import { USDC, WETH } from '../support/local-chain.js';

/** One price of the book, in dollars for one ETH with 18 decimals, and how much stands there, in ETH with 18 decimals. */
type Level = readonly [price: bigint, amount: bigint];
interface Book {
  readonly bids: readonly Level[];
  readonly asks: readonly Level[];
  readonly at: number;
}
/** A book older than this says nothing about now. */
const OLDEST_MS = 60_000;
const DEPTH = 50;
/** Until the exchange is asked again after it hung up. */
const AGAIN_MS = 2_000;
/** USDC counts in millionths, the book in 18 decimals. */
const MICRO = 10n ** 12n;

function decimal(text: unknown): bigint {
  if (typeof text !== 'string') throw new Error('a price or an amount of the book is not text');
  return parseUnboundedAmount(text);
}
const levels = (side: unknown): Level[] =>
  (side as { price: unknown; amount: unknown }[])
    .map((l): Level => [decimal(l.price), decimal(l.amount)])
    .filter(([p, n]) => p > 0n && n > 0n);

/**
 * What an amount brings in a book, level by level, as a market order would take it: the more it is, the worse its price. Null when the book does
 * not hold that much, because then nobody could say.
 */
export function brings(book: Pick<Book, 'bids' | 'asks'>, sellsEth: boolean, units: bigint): bigint | null {
  let left = sellsEth ? units : units * MICRO;
  let out = 0n;
  for (const [price, amount] of sellsEth ? book.bids : book.asks) {
    // What this level takes of what is sold: ETH, or the dollars that all of it costs.
    const here = sellsEth ? amount : (amount * price) / ONE;
    const take = left < here ? left : here;
    out += sellsEth ? (take * price) / ONE : (take * ONE) / price;
    left -= take;
    if (left === 0n) return sellsEth ? out / MICRO : out;
  }
  return null;
}

/** The live book of ETH, as the app's own practice exchange gives it. This program asks nobody outside this machine. */
export class LivePrices {
  private book: Book | null = null;
  private stopped = false;
  private readonly leave = new AbortController();

  /** `fixed`: one price that never moves, for a try without the app. */
  constructor(private readonly source: { readonly url: string } | { readonly fixed: string }) {
    if ('url' in source) void this.follow(source.url);
  }

  private now(): Book | null {
    if ('fixed' in this.source) {
      const price = decimal(this.source.fixed);
      return { bids: [[price, 10n ** 24n]], asks: [[price, 10n ** 24n]], at: Date.now() };
    }
    return this.book !== null && Date.now() - this.book.at < OLDEST_MS ? this.book : null;
  }

  /** Between the best two prices, with the 8 decimals of a Chainlink feed. */
  middle(): bigint | null {
    const book = this.now();
    const [bid, ask] = [book?.bids[0]?.[0], book?.asks[0]?.[0]];
    return bid === undefined || ask === undefined ? null : (bid + ask) / 2n / 10n ** 10n;
  }
  out: LiveMarket = (sell, buy, units) => {
    const book = this.now();
    const sellsEth = sell.toLowerCase() === WETH.address.toLowerCase();
    const other = (sellsEth ? buy : sell).toLowerCase();
    if (book === null || other !== USDC.address.toLowerCase() || sell === buy) return null;
    return brings(book, sellsEth, units);
  };

  private async follow(url: string): Promise<void> {
    while (!this.stopped) {
      try {
        const answer = await fetch(`${url}/book-stream?symbol=ETH-PERP&depth=${DEPTH}`, { signal: this.leave.signal });
        if (!answer.ok || answer.body === null) throw new Error(`the exchange answered ${answer.status}`);
        let text = '';
        for await (const chunk of answer.body.pipeThrough(new TextDecoderStream())) {
          text += chunk;
          const events = text.split('\n\n');
          text = events.pop() ?? '';
          for (const event of events) this.read(event);
        }
      } catch (err) {
        if (!this.stopped) process.stderr.write(`no live prices now, asking again: ${String(err).slice(0, 200)}\n`);
      }
      await sleep(AGAIN_MS);
    }
  }
  private read(event: string): void {
    // A refusal is an event of its own: then the last book ages until it counts for nothing.
    if (event.includes('event: refusal')) return;
    const data = /^data: (.*)$/m.exec(event)?.[1];
    // The exchange also sends a sign of life between two changes of the book. A quiet book is still the book.
    if (data === undefined) return void (this.book &&= { ...this.book, at: Date.now() });
    const { value } = JSON.parse(data) as { value?: { bids?: unknown; asks?: unknown } };
    if (value?.bids === undefined || value.asks === undefined) return;
    this.book = { bids: levels(value.bids), asks: levels(value.asks), at: Date.now() };
  }
  stop(): void {
    this.stopped = true;
    this.leave.abort();
  }
}
