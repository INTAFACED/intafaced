import { termsSchema, withoutBorrowing } from '@intafaced/follow-contract';
import type { Store } from './store.js';

/** With the stop that a copy always has. */
const TERMS = withoutBorrowing(termsSchema.parse({ stop: '0.1' }));
/** An answer about one of them is read anew after so long. */
const AGAIN_MS = 7 * 86_400_000;
const LOOKS_EVERY_MS = 60_000;

export interface DrawnReaderOptions {
  readonly store: Pick<Store, 'nextDrawn' | 'askDrawn'>;
  readonly looks: { wake(): void };
  readonly drawn: readonly string[];
  readonly warn: (what: string) => void;
  readonly everyMs?: number;
}

/**
 * Keeps an answer ready about each trader that was drawn, one after the other and only while nobody else waits: a person's own look always goes first,
 * and between a few questions to the exchange the line is looked at again.
 */
export class DrawnReader {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;

  constructor(private readonly options: DrawnReaderOptions) {}

  start(): void {
    this.timer ??= setInterval(() => void this.turn(), this.options.everyMs ?? LOOKS_EVERY_MS);
    void this.turn();
  }
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }

  /** Asks for the next one, unless one is being read. */
  turn(): Promise<void> {
    this.running ??= this.next()
      .catch(() => this.options.warn('the traders that were drawn could not be looked through; it is tried again in a minute'))
      .finally(() => (this.running = null));
    return this.running;
  }
  private async next(): Promise<void> {
    const { store, looks, drawn } = this.options;
    const address = await store.nextDrawn(drawn, AGAIN_MS);
    if (address === null) return;
    await store.askDrawn(address, TERMS);
    looks.wake();
  }
}
