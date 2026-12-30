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
  /** Something was over while the last ones were being told. */
  private isMore = false;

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
    if (this.stopped) return;
    if (this.running) {
      this.isMore = true;
      return;
    }
    this.isMore = false;
    this.running = this.work()
      .catch(() => {
        this.options.warn('a notice did not get away; it is tried again');
        this.later();
      })
      .finally(() => {
        this.running = null;
        // It may have come after the table was found empty, and nobody else would tell it.
        if (this.isMore) this.wake();
      });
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
    // The events are reached only when there is something to tell.
    if (!(await store.toTell())) return;
    const events = await bus();
    // Reaching them can take a while, and somebody may open theirs or delete it meanwhile. So who is told is read only now.
    for (let one = await store.toTell(); one && !this.stopped; one = await store.toTell()) {
      const { id, person, state, askedAt } = one;
      await events.publish(
        'followLookCompleted',
        { lookId: id, userId: person, outcome: state === 'ready' ? 'answered' : 'failed', askedAt: askedAt.toISOString() },
        { idempotencyKey: id },
      );
      await store.told(id);
    }
  }
}
