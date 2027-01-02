import type { Sql } from 'postgres';
import type { ChannelId } from './channels/channel.js';

/** `early`: a new device address was asked before its push service knew it. Such a try gives its `register` back, up to this many. */
export type TargetRateOp = 'register' | 'verify' | 'early';

export interface TargetRateLimitConfig {
  readonly max: number;
  readonly windowMs: number;
}

const DEFAULT_REGISTER_LIMIT: TargetRateLimitConfig = {
  max: 3,
  windowMs: 15 * 60_000,
};

const DEFAULT_VERIFY_LIMIT: TargetRateLimitConfig = {
  max: 10,
  windowMs: 15 * 60_000,
};

const DEFAULT_EARLY_LIMIT: TargetRateLimitConfig = {
  max: 30,
  windowMs: 15 * 60_000,
};

export interface TargetRateLimiterOptions {
  readonly register?: TargetRateLimitConfig;
  readonly verify?: TargetRateLimitConfig;
  readonly early?: TargetRateLimitConfig;
  readonly now?: () => number;
}

export interface TargetRateLimiterPort {
  tryTake(userId: string, channel: ChannelId, op: TargetRateOp): Promise<boolean>;
  giveBack(userId: string, channel: ChannelId, op: TargetRateOp): Promise<void>;
  reset?(): void | Promise<void>;
}

function resolveCfg(opts: TargetRateLimiterOptions, op: TargetRateOp): TargetRateLimitConfig {
  if (op === 'register') return opts.register ?? DEFAULT_REGISTER_LIMIT;
  return op === 'early' ? (opts.early ?? DEFAULT_EARLY_LIMIT) : (opts.verify ?? DEFAULT_VERIFY_LIMIT);
}

class MemoryTargetRateLimiter implements TargetRateLimiterPort {
  private readonly hits = new Map<string, number[]>();
  private readonly opts: TargetRateLimiterOptions;
  private readonly now: () => number;

  constructor(opts: TargetRateLimiterOptions = {}) {
    this.opts = opts;
    this.now = opts.now ?? Date.now;
  }

  async tryTake(userId: string, channel: ChannelId, op: TargetRateOp): Promise<boolean> {
    const cfg = resolveCfg(this.opts, op);
    const key = `${userId}\0${channel}\0${op}`;
    const now = this.now();
    const windowStart = now - cfg.windowMs;
    const prior = this.hits.get(key) ?? [];
    const recent = prior.filter((t) => t > windowStart);
    if (recent.length >= cfg.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  async giveBack(userId: string, channel: ChannelId, op: TargetRateOp): Promise<void> {
    this.hits.get(`${userId}\0${channel}\0${op}`)?.pop();
  }

  reset(): void {
    this.hits.clear();
  }
}

export class TargetRateLimiter extends MemoryTargetRateLimiter {}

export class PostgresTargetRateLimiter implements TargetRateLimiterPort {
  private readonly opts: TargetRateLimiterOptions;

  constructor(
    private readonly sql: Sql,
    opts: TargetRateLimiterOptions = {},
  ) {
    this.opts = opts;
  }

  async tryTake(userId: string, channel: ChannelId, op: TargetRateOp): Promise<boolean> {
    const cfg = resolveCfg(this.opts, op);
    return this.sql.begin(async (tx) => {
      await tx`
        INSERT INTO notify.target_rate_windows (user_id, channel, op, window_start, hit_count)
        VALUES (${userId}, ${channel}, ${op}, now(), 0)
        ON CONFLICT (user_id, channel, op) DO NOTHING
      `;

      const rows = await tx<{ window_start: Date; hit_count: number }[]>`
        SELECT window_start, hit_count
          FROM notify.target_rate_windows
         WHERE user_id = ${userId}
           AND channel = ${channel}
           AND op = ${op}
         FOR UPDATE
      `;
      const row = rows[0];
      if (!row) {
        return false;
      }

      const windowAgeMs = Date.now() - row.window_start.getTime();
      if (windowAgeMs >= cfg.windowMs) {
        await tx`
          UPDATE notify.target_rate_windows
             SET window_start = now(),
                 hit_count = 1
           WHERE user_id = ${userId}
             AND channel = ${channel}
             AND op = ${op}
        `;
        return true;
      }

      if (row.hit_count >= cfg.max) {
        return false;
      }

      await tx`
        UPDATE notify.target_rate_windows
           SET hit_count = hit_count + 1
         WHERE user_id = ${userId}
           AND channel = ${channel}
           AND op = ${op}
      `;
      return true;
    });
  }

  async giveBack(userId: string, channel: ChannelId, op: TargetRateOp): Promise<void> {
    await this.sql`
      UPDATE notify.target_rate_windows
         SET hit_count = hit_count - 1
       WHERE user_id = ${userId}
         AND channel = ${channel}
         AND op = ${op}
         AND hit_count > 0
    `;
  }

  async reset(): Promise<void> {
    await this.sql`DELETE FROM notify.target_rate_windows`;
  }
}
