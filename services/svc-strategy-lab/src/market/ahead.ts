import type { Interval } from '@intafaced/strategy-lab-contract';
import { messageOf } from '../refusal.js';
import type { History } from './history.js';

/** The lengths of candle most ideas are about. */
const LENGTHS: readonly Interval[] = ['1h', '4h', '1d'];

/**
 * A first history takes minutes, because live prices go before it. So the coins most people ask for are read before anybody does, all the days
 * there are, one market after the other. What is there already is not asked for again, so the next round costs next to nothing.
 */
export class Ahead {
  private isBusy = false;
  private isOver = false;

  constructor(
    private readonly history: Pick<History, 'readAll'>,
    private readonly coins: readonly string[],
    private readonly log: (message: string, detail: unknown) => void,
  ) {}

  async round(): Promise<void> {
    if (this.isBusy) return;
    this.isBusy = true;
    for (const interval of LENGTHS)
      for (const coin of this.coins) {
        if (this.isOver) return;
        // One that cannot be read now is read in the next round, or when somebody asks.
        await this.history
          .readAll(coin, interval)
          .catch((error: unknown) => this.log(`${coin} ${interval} was not read ahead`, messageOf(error)));
      }
    this.isBusy = false;
  }

  stop(): void {
    this.isOver = true;
  }
}
