import type { CowOrderWire } from '@intafaced/onchain-desk-contract';
import type { Address, Hex } from 'viem';
import { z } from 'zod';
import { orderUid } from './order.js';

/**
 * CoW's order book: https://docs.cow.fi/cow-protocol/reference/apis/orderbook. It is not trusted with anything. An order is worth what
 * its signature says, and whether it was filled is read from the chain.
 */
const quoteAnswer = z.object({
  quote: z.object({
    sellAmount: z.string().regex(/^\d+$/),
    buyAmount: z.string().regex(/^\d+$/),
    feeAmount: z.string().regex(/^\d+$/),
  }),
  expiration: z.string(),
});
const refusal = z.object({ errorType: z.string(), description: z.string().optional() });
const orderAnswer = z.object({ status: z.enum(['presignaturePending', 'open', 'fulfilled', 'cancelled', 'expired']) });

/** `no`: it understood and said no. `unknown`: anything else, a timeout included. It may or may not have happened. */
export type Outcome<T> =
  | { readonly at: 'yes'; readonly value: T }
  | { readonly at: 'no'; readonly reason: string; readonly text: string }
  | { readonly at: 'unknown' };
const unknown = { at: 'unknown' } as const;

export interface PlacedOrder {
  readonly order: CowOrderWire;
  readonly from: Address;
  readonly signature: Hex;
  readonly scheme: 'eip712' | 'eip1271';
  /** The text behind the hash. Without it the order book must know the hash already. */
  readonly appData: string | null;
}

export class OrderBook {
  constructor(private readonly url: string) {}

  private async ask(method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown } | null> {
    try {
      const response = await fetch(`${this.url}/api/v1${path}`, {
        method,
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
        ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      });
      const text = await response.text();
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        // A proxy's error page. The status says enough.
      }
      return { status: response.status, body: parsed };
    } catch {
      return null;
    }
  }

  private static no(answer: { status: number; body: unknown }): Outcome<never> {
    const said = refusal.safeParse(answer.body);
    // 429 and 5xx say nothing about the order itself.
    if (answer.status < 400 || answer.status >= 500 || answer.status === 429 || !said.success) return unknown;
    return { at: 'no', reason: said.data.errorType, text: said.data.description ?? said.data.errorType };
  }

  async quote(input: { wallet: Address; sellToken: Address; buyToken: Address; sellUnits: bigint; appData: string; validFor: number }) {
    const answer = await this.ask('POST', '/quote', {
      sellToken: input.sellToken,
      buyToken: input.buyToken,
      receiver: input.wallet,
      from: input.wallet,
      kind: 'sell',
      sellAmountBeforeFee: input.sellUnits.toString(),
      appData: input.appData,
      validFor: input.validFor,
      signingScheme: 'eip712',
    });
    if (answer === null) return unknown;
    if (answer.status !== 200) return OrderBook.no(answer);
    const quote = quoteAnswer.safeParse(answer.body);
    if (!quote.success) return unknown;
    const { sellAmount, buyAmount, feeAmount } = quote.data.quote;
    const value = {
      sellUnits: BigInt(sellAmount),
      buyUnits: BigInt(buyAmount),
      costUnits: BigInt(feeAmount),
      expiresAt: quote.data.expiration,
    };
    return { at: 'yes', value } as const;
  }

  /** Placing the same order again changes nothing: its number is a hash of what is in it. */
  async place(placed: PlacedOrder): Promise<Outcome<null>> {
    const { appData: hash, ...order } = placed.order;
    const answer = await this.ask('POST', '/orders', {
      ...order,
      ...(placed.appData === null ? { appData: hash } : { appData: placed.appData, appDataHash: hash }),
      from: placed.from,
      signingScheme: placed.scheme,
      signature: placed.signature,
    });
    if (answer === null) return unknown;
    // It answers with the order's number. Anything else on a good status is some page in between, and says nothing.
    if (answer.status === 201 || answer.status === 200)
      return typeof answer.body === 'string' && answer.body.toLowerCase() === orderUid(placed.order, placed.from)
        ? { at: 'yes', value: null }
        : unknown;
    const no = OrderBook.no(answer);
    return no.at === 'no' && no.reason === 'DuplicatedOrder' ? { at: 'yes', value: null } : no;
  }

  async status(uid: Hex): Promise<Outcome<z.output<typeof orderAnswer>['status']>> {
    const answer = await this.ask('GET', `/orders/${uid}`);
    if (answer === null) return unknown;
    if (answer.status === 404) return { at: 'no', reason: 'NotFound', text: 'The order book does not know this order.' };
    const order = orderAnswer.safeParse(answer.body);
    return answer.status === 200 && order.success ? { at: 'yes', value: order.data.status } : unknown;
  }

  async cancel(uid: Hex, signature: Hex): Promise<Outcome<null>> {
    const answer = await this.ask('DELETE', '/orders', { orderUids: [uid], signature, signingScheme: 'eip712' });
    if (answer === null) return unknown;
    if (answer.status === 200) return { at: 'yes', value: null };
    if (answer.status === 404) return { at: 'no', reason: 'NotFound', text: 'The order book does not know this order.' };
    return OrderBook.no(answer);
  }

  async registerAppData(hash: Hex, document: string): Promise<Outcome<null>> {
    const answer = await this.ask('PUT', `/app_data/${hash}`, { fullAppData: document });
    if (answer === null) return unknown;
    if (answer.status !== 200 && answer.status !== 201) return OrderBook.no(answer);
    // It answers with the hash it filed the text under. Another one would mean the order can never be matched to it.
    return typeof answer.body === 'string' && answer.body.toLowerCase() === hash ? { at: 'yes', value: null } : unknown;
  }
}
