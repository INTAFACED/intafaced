import { formatAmount } from '@intafaced/ledger-client';
import type { FinalizedInbound } from './evm-chain.js';
import { signPayload } from './webhook-signature.js';

export const CRYPTO_NATIVE_WATCHER_ID = 'crypto-native';

export interface ChainWatcherCursor {
  readonly blockNumber: string;
  readonly txHash: string;
  readonly logIndex: number;
}

export interface ChainWatcherCursorStore {
  load(watcherId: string): Promise<ChainWatcherCursor | null>;
  save(watcherId: string, cursor: ChainWatcherCursor): Promise<void>;
}

export function parseWatcherBlockNumber(raw: string): bigint {
  if (!/^\d+$/.test(raw)) {
    throw new Error(`chain watcher cursor blockNumber must be a decimal string (got ${JSON.stringify(raw)})`);
  }
  return BigInt(raw);
}

export function compareChainWatcherCursor(a: ChainWatcherCursor, b: ChainWatcherCursor): number {
  const ab = parseWatcherBlockNumber(a.blockNumber);
  const bb = parseWatcherBlockNumber(b.blockNumber);
  if (ab < bb) return -1;
  if (ab > bb) return 1;
  if (a.logIndex !== b.logIndex) return a.logIndex < b.logIndex ? -1 : 1;
  if (a.txHash === b.txHash) return 0;
  return a.txHash < b.txHash ? -1 : 1;
}

export function cursorOf(item: FinalizedInbound): ChainWatcherCursor {
  return {
    blockNumber: item.blockNumber.toString(),
    txHash: item.transfer.txHash,
    logIndex: item.logIndex,
  };
}

export class MemoryChainWatcherCursorStore implements ChainWatcherCursorStore {
  private readonly map = new Map<string, ChainWatcherCursor>();

  async load(watcherId: string): Promise<ChainWatcherCursor | null> {
    return this.map.get(watcherId) ?? null;
  }

  async save(watcherId: string, cursor: ChainWatcherCursor): Promise<void> {
    assertCursor(cursor);
    const existing = this.map.get(watcherId);
    if (existing && compareChainWatcherCursor(cursor, existing) <= 0) return;
    this.map.set(watcherId, cursor);
  }
}

/**
 * Minimal postgres.js surface used by the durable cursor (keeps tests mockable).
 * Call signature is intentionally loose so real `postgres.Sql` is assignable.
 */
export type WatcherSql = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (strings: TemplateStringsArray, ...values: any[]): Promise<readonly any[]>;
};

type CursorRow = {
  last_block: string;
  last_tx_hash: string;
  last_log_index: number;
};

export class PostgresChainWatcherCursorStore implements ChainWatcherCursorStore {
  constructor(private readonly sql: WatcherSql) {}

  async load(watcherId: string): Promise<ChainWatcherCursor | null> {
    const rows = (await this.sql`
      SELECT last_block, last_tx_hash, last_log_index
        FROM pay.chain_watcher_cursors
       WHERE watcher_id = ${watcherId}
    `) as ReadonlyArray<CursorRow>;
    const row = rows[0];
    if (!row) return null;
    return {
      blockNumber: row.last_block,
      txHash: row.last_tx_hash,
      logIndex: row.last_log_index,
    };
  }

  async save(watcherId: string, cursor: ChainWatcherCursor): Promise<void> {
    assertCursor(cursor);
    await this.sql`
      INSERT INTO pay.chain_watcher_cursors (watcher_id, last_block, last_tx_hash, last_log_index)
      VALUES (${watcherId}, ${cursor.blockNumber}, ${cursor.txHash}, ${cursor.logIndex})
      ON CONFLICT (watcher_id) DO UPDATE SET
        last_block = EXCLUDED.last_block,
        last_tx_hash = EXCLUDED.last_tx_hash,
        last_log_index = EXCLUDED.last_log_index,
        updated_at = now()
      WHERE (EXCLUDED.last_block::numeric > pay.chain_watcher_cursors.last_block::numeric)
         OR (
           EXCLUDED.last_block = pay.chain_watcher_cursors.last_block
           AND EXCLUDED.last_log_index > pay.chain_watcher_cursors.last_log_index
         )
         OR (
           EXCLUDED.last_block = pay.chain_watcher_cursors.last_block
           AND EXCLUDED.last_log_index = pay.chain_watcher_cursors.last_log_index
           AND EXCLUDED.last_tx_hash > pay.chain_watcher_cursors.last_tx_hash
         )
    `;
  }
}

function assertCursor(cursor: ChainWatcherCursor): void {
  parseWatcherBlockNumber(cursor.blockNumber);
  if (!Number.isInteger(cursor.logIndex) || cursor.logIndex < 0) {
    throw new Error(`chain watcher cursor logIndex must be a non-negative integer (got ${cursor.logIndex})`);
  }
  if (!cursor.txHash) {
    throw new Error('chain watcher cursor txHash must be non-empty');
  }
}

export interface ChainWatcherDeadLetter {
  readonly deliveryId: string;
  readonly watcherId: string;
  readonly address: string;
  readonly txHash: string;
  readonly logIndex: number;
  readonly blockNumber: string;
  readonly attempts: number;
  readonly lastStatus: number | null;
  readonly lastError: string | null;
}

export interface ChainWatcherDeadLetterStore {
  record(entry: ChainWatcherDeadLetter): Promise<void>;
  list(): Promise<ChainWatcherDeadLetter[]>;
}

export class MemoryChainWatcherDeadLetterStore implements ChainWatcherDeadLetterStore {
  private readonly rows = new Map<string, ChainWatcherDeadLetter>();

  async record(entry: ChainWatcherDeadLetter): Promise<void> {
    if (!this.rows.has(entry.deliveryId)) this.rows.set(entry.deliveryId, entry);
  }

  async list(): Promise<ChainWatcherDeadLetter[]> {
    return [...this.rows.values()];
  }
}

type DeadLetterRow = {
  delivery_id: string;
  watcher_id: string;
  address: string;
  tx_hash: string;
  log_index: number;
  block_number: string;
  attempts: number;
  last_status: number | null;
  last_error: string | null;
};

export class PostgresChainWatcherDeadLetterStore implements ChainWatcherDeadLetterStore {
  constructor(private readonly sql: WatcherSql) {}

  async record(entry: ChainWatcherDeadLetter): Promise<void> {
    await this.sql`
      INSERT INTO pay.chain_watcher_dead_letters
        (delivery_id, watcher_id, address, tx_hash, log_index, block_number, attempts, last_status, last_error)
      VALUES (${entry.deliveryId}, ${entry.watcherId}, ${entry.address}, ${entry.txHash}, ${entry.logIndex},
              ${entry.blockNumber}, ${entry.attempts}, ${entry.lastStatus}, ${entry.lastError})
      ON CONFLICT (delivery_id) DO NOTHING
    `;
  }

  async list(): Promise<ChainWatcherDeadLetter[]> {
    const rows = (await this.sql`
      SELECT delivery_id, watcher_id, address, tx_hash, log_index, block_number, attempts, last_status, last_error
        FROM pay.chain_watcher_dead_letters
       ORDER BY dead_lettered_at, delivery_id
    `) as ReadonlyArray<DeadLetterRow>;
    return rows.map((r) => ({
      deliveryId: r.delivery_id,
      watcherId: r.watcher_id,
      address: r.address,
      txHash: r.tx_hash,
      logIndex: r.log_index,
      blockNumber: r.block_number,
      attempts: r.attempts,
      lastStatus: r.last_status,
      lastError: r.last_error,
    }));
  }
}

export function chainDeliveryId(item: FinalizedInbound): string {
  return `chain:${item.transfer.txHash}:${item.address}:${item.logIndex}`;
}

export interface ChainWatcherChain {
  refresh(): Promise<void>;
  drainFinalized(): readonly FinalizedInbound[];
  markFinalizedEmitted(address: string): void;
  undeliveredInbound(): readonly ChainWatcherCursor[];
  observedInbound?(): readonly FinalizedInbound[];
}

export interface ChainWatcherOptions {
  readonly chain: ChainWatcherChain;
  readonly secret: string;
  /** Where to POST — typically `http://127.0.0.1:${HTTP_PORT}/webhooks/crypto-native`. */
  readonly webhookUrl: string;
  readonly pollIntervalMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => Date;
  readonly log?: (msg: string, extra?: Record<string, unknown>) => void;
  readonly onAlive?: () => void;
  readonly cursorStore?: ChainWatcherCursorStore;
  readonly watcherId?: string;
  readonly maxDeliveryAttempts?: number;
  readonly deadLetters?: ChainWatcherDeadLetterStore;
  readonly onObserved?: (items: readonly FinalizedInbound[]) => Promise<void>;
}

interface DeliveryResult {
  readonly ok: boolean;
  readonly status: number | null;
  readonly error: string | null;
}

export class CryptoChainWatcher {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly log: (msg: string, extra?: Record<string, unknown>) => void;
  private readonly cursors: ChainWatcherCursorStore;
  private readonly watcherId: string;
  private readonly attempts = new Map<string, number>();

  constructor(private readonly options: ChainWatcherOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => new Date());
    this.log = options.log ?? (() => undefined);
    this.cursors = options.cursorStore ?? new MemoryChainWatcherCursorStore();
    this.watcherId = options.watcherId ?? CRYPTO_NATIVE_WATCHER_ID;
  }

  start(): void {
    if (this.timer) return;
    const interval = this.options.pollIntervalMs ?? 2_000;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), interval);
    if (typeof this.timer === 'object' && this.timer && 'unref' in this.timer) {
      this.timer.unref();
    }
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      await this.options.chain.refresh();
      this.options.onAlive?.();
      await this.reportObserved();
      const cursor = await this.cursors.load(this.watcherId);
      const finalized = [...this.options.chain.drainFinalized()].sort((a, b) => compareChainWatcherCursor(cursorOf(a), cursorOf(b)));
      const blocked = new Set<string>();
      for (const item of finalized) {
        const addressKey = item.address.toLowerCase();
        if (blocked.has(addressKey)) continue;
        const position = cursorOf(item);
        if (cursor && compareChainWatcherCursor(position, cursor) <= 0) {
          this.options.chain.markFinalizedEmitted(item.address);
          continue;
        }
        const id = chainDeliveryId(item);
        const result = await this.deliver(item.address, item.transfer, item.logIndex, id);
        let handled = result.ok;
        if (!result.ok) {
          const attempts = (this.attempts.get(id) ?? 0) + 1;
          this.attempts.set(id, attempts);
          handled = await this.deadLetterIfDue(item, id, attempts, result);
        }
        if (!handled) {
          blocked.add(addressKey);
          continue;
        }
        this.attempts.delete(id);
        const earlierPending = this.options.chain.undeliveredInbound().some((p) => compareChainWatcherCursor(p, position) < 0);
        if (!earlierPending) await this.cursors.save(this.watcherId, position);
      }
      return finalized.length;
    } catch (err) {
      this.log('chain watcher tick failed', {
        err: err instanceof Error ? err.message : String(err),
      });
      return 0;
    } finally {
      this.running = false;
    }
  }

  private async reportObserved(): Promise<void> {
    const observe = this.options.onObserved;
    const items = this.options.chain.observedInbound?.();
    if (!observe || !items || items.length === 0) return;
    try {
      await observe(items);
    } catch (err) {
      this.log('chain watcher could not report observed inbounds', { err: err instanceof Error ? err.message : String(err) });
    }
  }

  private async deadLetterIfDue(item: FinalizedInbound, id: string, attempts: number, result: DeliveryResult): Promise<boolean> {
    const max = this.options.maxDeliveryAttempts;
    const store = this.options.deadLetters;
    if (max === undefined || store === undefined || attempts < max) return false;
    try {
      await store.record({
        deliveryId: id,
        watcherId: this.watcherId,
        address: item.address,
        txHash: item.transfer.txHash,
        logIndex: item.logIndex,
        blockNumber: item.blockNumber.toString(),
        attempts,
        lastStatus: result.status,
        lastError: result.error,
      });
    } catch (err) {
      this.log('chain watcher dead letter not recorded; inbound stays pending', {
        deliveryId: id,
        err: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
    this.options.chain.markFinalizedEmitted(item.address);
    this.log('chain watcher dead-lettered an inbound', { deliveryId: id, address: item.address, attempts });
    return true;
  }

  private async deliver(
    address: string,
    transfer: { txHash: string; assetId: string; amount: bigint; from: string; confirmations: number },
    logIndex: number,
    id: string,
  ): Promise<DeliveryResult> {
    const at = this.now();
    const payload = {
      id,
      type: 'captured',
      ref: address,
      amount: formatAmount(transfer.amount),
      assetId: transfer.assetId,
      occurredAt: at.toISOString(),
      txHash: transfer.txHash,
      logIndex,
      from: transfer.from,
      confirmations: transfer.confirmations,
    };
    const body = JSON.stringify(payload);
    const timestamp = Math.floor(at.getTime() / 1000).toString();
    const signature = signPayload(this.options.secret, timestamp, body);

    let res: Response;
    try {
      res = await this.fetchImpl(this.options.webhookUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-chain-signature': signature,
          'x-chain-timestamp': timestamp,
        },
        body,
      });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.log('chain watcher delivery failed', { error, address, txHash: transfer.txHash });
      return { ok: false, status: null, error };
    }

    if (!res.ok && res.status !== 202) {
      this.log('chain watcher delivery rejected', { status: res.status, address, txHash: transfer.txHash });
      return { ok: false, status: res.status, error: null };
    }
    this.options.chain.markFinalizedEmitted(address);
    this.log('chain watcher delivered', { address, txHash: transfer.txHash, status: res.status });
    return { ok: true, status: res.status, error: null };
  }
}
