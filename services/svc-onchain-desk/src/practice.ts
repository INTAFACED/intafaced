import type { DeskView, TradesView } from '@intafaced/onchain-desk-contract';
import type { Address } from 'viem';
import { z } from 'zod';
import { Unsure } from './errors.js';

/** The front door waits 15 seconds for a whole answer. */
const FILLED_WITHIN_MS = 12_000;
const TOLD_WITHIN_MS = 5_000;

const givesSchema = z.object({ gives: z.array(z.object({ symbol: z.string(), amount: z.string() })) });
const givenSchema = z.object({ given: z.boolean() });
const pastSchema = z.object({ past: z.array(z.object({ at: z.number(), gives: givesSchema.shape.gives })) });

/** A network of ours for practice, with test coins for whoever asks. It has them itself: this service still holds no money and has no key. */
export interface Practice {
  readonly gives: NonNullable<DeskView['practice']>['gives'];
  /** Whether the wallet got them now. False: it did already today. */
  fill(wallet: Address): Promise<boolean>;
  /** Every coin it ever gave this wallet. Null: it doesn't say right now. */
  past(wallet: Address): Promise<NonNullable<TradesView['given']> | null>;
}

/** `book`: the stand-in for CoW's order book, on this machine. The coins are asked for at a door beside it. */
export async function practiceAt(book: string): Promise<Practice> {
  const door = new URL('/practice/money', book).href;
  const told = await fetch(door, { signal: AbortSignal.timeout(TOLD_WITHIN_MS) });
  const { gives } = givesSchema.parse(await told.json());
  return {
    gives,
    fill: async (wallet) => {
      try {
        const answer = await fetch(door, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ wallet }),
          signal: AbortSignal.timeout(FILLED_WITHIN_MS),
        });
        return givenSchema.parse(await answer.json()).given;
      } catch (err) {
        // They may still come. Asked again it gives nothing twice.
        throw new Unsure(err);
      }
    },
    past: async (wallet) => {
      try {
        const answer = await fetch(`${door}?wallet=${wallet}`, { signal: AbortSignal.timeout(TOLD_WITHIN_MS) });
        return pastSchema
          .parse(await answer.json())
          .past.flatMap(({ at, gives: coins }) => coins.map((one) => ({ ...one, at: Math.floor(at / 1000) })));
      } catch {
        return null;
      }
    },
  };
}
