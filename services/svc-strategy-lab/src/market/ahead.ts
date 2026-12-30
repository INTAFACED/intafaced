import type { Interval } from '@intafaced/strategy-lab-contract';
import { messageOf } from '../refusal.js';
import type { Coins } from './coins.js';
import type { History } from './history.js';

/** The lengths of candle most ideas are about. */
const LENGTHS: readonly Interval[] = ['1h', '4h', '1d'];

export interface AheadParts {
  readonly history: Pick<History, 'readAll' | 'readBeginning'>;
  readonly listed: Pick<Coins, 'listed'>;
  /** The coins most people ask for. None: nothing at all is read ahead. */
  readonly coins: readonly string[];
  readonly log: (message: string, detail: unknown) => void;
}

/**
 * A first history takes minutes, because live prices go before it. So the coins most people ask for are read before anybody does, all the days
 * there are, one market after the other. Of every other coin it asks when it began. What is there already is not asked for again, so the next
 * round costs next to nothing.
 */
export class Ahead {
  private isBusy = false;
  private isOver = false;

  constructor(private readonly parts: AheadParts) {}

  async round(): Promise<void> {
    const { history, listed, coins } = this.parts;
    if (this.isBusy || coins.length === 0) return;
    this.isBusy = true;
    for (const interval of LENGTHS)
      for (const coin of coins) await this.quietly(`${coin} ${interval}`, () => history.readAll(coin, interval));
    if (!this.isOver) for (const coin of await listed.listed()) await this.quietly(coin, () => history.readBeginning(coin));
    this.isBusy = false;
  }
  /** One that cannot be read now is read in the next round, or when somebody asks. */
  private async quietly(what: string, read: () => Promise<void>): Promise<void> {
    if (this.isOver) return;
    await read().catch((error: unknown) => this.parts.log(`${what} was not read ahead`, messageOf(error)));
  }

  stop(): void {
    this.isOver = true;
  }
}
