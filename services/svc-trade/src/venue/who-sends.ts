import { randomUUID } from 'node:crypto';
import type { Options, Sql, TransactionSql } from 'postgres';

const BEAT_MS = 1_000;
/** A claim carries a name only while its process can prove that it lives. Without one it ends by its time alone. */
const PROVEN_MS = 2_000;
/** Names of processes that ended long ago. */
const FORGET_AFTER = '1 day';

export interface SenderTimes {
  /** So long without a word, and its lock gone too: that process is dead. */
  readonly silentMs: number;
  /**
   * So long after a dead process sent something it can still reach the exchange, as the connector goes on by itself.
   * External: The Hyperliquid connector gives a signed action 10 s. Two to spare.
   */
  readonly landsMs: number;
}
export const SENDER_TIMES: SenderTimes = { silentMs: 3_000, landsMs: 12_000 };

/** The connection that holds the lock of a process: one, for as long as it lives. */
export const SENDER_LINE = { max: 1, idle_timeout: 0, max_lifetime: null } satisfies Options<Record<string, never>>;

const lockOf = (id: string): string => `trade.order_sender:${id}`;

/**
 * This process, as the one that sends orders. Two proofs on two connections say that it lives, and either one is enough: its word each second through
 * the pool, and a lock that Postgres keeps for as long as `line` stands. A frozen process gives no word and keeps its lock.
 * There is no goodbye: while it ends, its last order may still be on its way.
 */
export class OrderSender {
  readonly id = randomUUID();
  private wordAt = Number.NEGATIVE_INFINITY;
  private lockAt = Number.NEGATIVE_INFINITY;
  private lockedBy: number | null = null;

  constructor(
    private readonly pool: Sql,
    private readonly line: Sql,
  ) {}

  /** Comes back after the first try of both, whether they worked or not. Orders go out either way. */
  async start(): Promise<void> {
    await Promise.all([this.again(() => this.word()), this.again(() => this.lock())]);
    const { pool } = this;
    void pool`DELETE FROM trade.order_senders WHERE seen_at < clock_timestamp() - ${FORGET_AFTER}::interval`.catch(() => undefined);
  }

  /** What to write on a claim. */
  name(): string | null {
    const now = performance.now();
    return now - this.wordAt < PROVEN_MS && now - this.lockAt < PROVEN_MS ? this.id : null;
  }

  private async again(once: () => Promise<void>): Promise<void> {
    await once().catch(() => undefined);
    setTimeout(() => void this.again(once), BEAT_MS).unref();
  }

  private async word(): Promise<void> {
    const { pool } = this;
    const at = performance.now();
    await pool`
      INSERT INTO trade.order_senders AS s (id, seen_at) VALUES (${this.id}, clock_timestamp())
      ON CONFLICT (id) DO UPDATE SET seen_at = excluded.seen_at`;
    this.wordAt = at;
  }

  /** A connection that broke took the lock with it, so a new one takes it again. */
  private async lock(): Promise<void> {
    const { line } = this;
    const at = performance.now();
    const [now] = await line<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
    if (!now) return;
    if (now.pid !== this.lockedBy) {
      const [took] = await line<{ pid: number }[]>`
        SELECT pg_advisory_lock(hashtextextended(${lockOf(this.id)}, 0)), pg_backend_pid() AS pid`;
      this.lockedBy = took?.pid ?? null;
    }
    this.lockAt = at;
  }
}

/** Whether that process is dead. Asked with the row locked that it holds. A yes stands: a name is never used again. */
export async function isGone(tx: TransactionSql, id: string, { silentMs }: SenderTimes): Promise<boolean> {
  const spoke = await tx`
    SELECT 1 FROM trade.order_senders WHERE id = ${id} AND seen_at > clock_timestamp() - ${silentMs} * interval '1 millisecond'`;
  if (spoke.length > 0) return false;
  const [lock] = await tx<{ free: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended(${lockOf(id)}, 0)) AS free`;
  return lock?.free === true;
}
