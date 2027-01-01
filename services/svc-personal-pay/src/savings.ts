import { fieldOf, lowerHex, messageOf, Refusal } from '@intafaced/feature-kit';
import { SAVINGS_BESIDE, type FromSavings } from '@intafaced/savings-contract';
import type { Address } from 'viem';
import type { App } from './app.js';
import type { Who } from './people.js';
import { unseen } from './promises.js';

/** What they read before they said yes isn't how it is any more. */
export const partsChanged = () =>
  new Refusal('personal_pay.parts_changed', 'What can come out of your savings has changed. Nothing was sent. Look at it again.');

/** Where a part of a payment lies, as the pool has to be told. */
export interface Part extends Omit<FromSavings, 'pool' | 'mostShares'> {
  readonly pool: Address;
  readonly mostShares: bigint;
}
interface Asked {
  readonly amount: string;
  /** Kept for the payment with this number, which the dollars take until then. */
  readonly keep?: { readonly pays: string; readonly diesAt: string };
  /** Nothing of the payment with this number can go any more. */
  readonly over?: string;
}
/** The savings of whoever is signed in, asked in their name: only svc-savings knows what of them can leave, and it keeps a part for nobody but their owner. */
export class Savings {
  constructor(
    private readonly url: string,
    private readonly app: Pick<App, 'log'>,
  ) {}
  async beside(who: Who, asked: Asked): Promise<Part> {
    let answer: { status: number; body: unknown };
    try {
      const said = await fetch(`${this.url.replace(/\/$/, '')}${SAVINGS_BESIDE.path}`, {
        method: 'POST',
        headers: { ...who.said, 'content-type': 'application/json' },
        body: JSON.stringify(asked),
        signal: AbortSignal.timeout(10_000),
      });
      answer = { status: said.status, body: await said.json() };
    } catch (err) {
      this.app.log.warn({ err: messageOf(err) }, 'svc-savings could not be asked');
      throw unseen();
    }
    const { status, body } = answer;
    if (status === 200) {
      const { pool, mostShares, ...named } = SAVINGS_BESIDE.output.parse(body);
      return { ...named, pool: lowerHex(pool), mostShares: BigInt(mostShares) };
    }
    const code = String(fieldOf(body, 'code'));
    if (status >= 500) throw unseen();
    this.app.log.info({ code }, 'savings can’t pay a part');
    throw partsChanged();
  }
  /** What was kept for it is free again. If nobody hears this, it is with the payment's last second. */
  async over(who: Who, asked: { readonly amount: string; readonly over: string }): Promise<void> {
    await this.beside(who, asked).catch(() => undefined);
  }
}
