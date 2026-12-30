import type { EventBus } from '@intafaced/events';
import type { Store } from './store.js';

/** Until a notice that didn't get away is tried again. */
const AGAIN_MS = 30_000;

/**
 * Tells whoever asked and isn't looking that their look is over: svc-notify makes a line among their notices of it, and a push where they allowed
 * one. What didn't get away stays in the table. One that goes out twice has the same key, so nobody is told twice.
 */
export class Teller {
  private running: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    private readonly options: {
      readonly store: Store;
      /** Rejects while the events can't be reached. */
      readonly bus: () => Promise<Pick<EventBus, 'publish'>>;
      readonly warn: (what: string) => void;
      readonly againMs?: number;
    },
  ) {}

  /** Something is over, or the service has just started. */
  wake(): void {
    if (this.stopped || this.running) return;
    this.running = this.work()
      .catch(() => {
        this.options.warn('a notice did not get away; it is tried again');
        this.later();
      })
      .finally(() => (this.running = null));
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  private later(): void {
    if (this.stopped || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.wake();
    }, this.options.againMs ?? AGAIN_MS);
    this.timer.unref();
  }

  private async work(): Promise<void> {
    const { store, bus } = this.options;
    for (let one = await store.toTell(); one && !this.stopped; one = await store.toTell()) {
      const { id, person, state, askedAt } = one;
      await (
        await bus()
      ).publish(
        'followLookCompleted',
        { lookId: id, userId: person, outcome: state === 'ready' ? 'answered' : 'failed', askedAt: askedAt.toISOString() },
        { idempotencyKey: id },
      );
      await store.told(id);
    }
  }
}
