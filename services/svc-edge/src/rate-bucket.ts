import type { AccountUsageOutput, KeyRateLimit, KeyUsageOutput, RateLimitReason, RouteCost } from '@intafaced/contracts/api-rate-limits';
import { routeCostSchema } from '@intafaced/contracts/api-rate-limits';
import { z } from 'zod';

export function parseRouteCosts(raw: string | undefined): readonly RouteCost[] {
  const text = raw?.trim() ?? '';
  if (!text) return [];
  try {
    return z.array(routeCostSchema).min(1).parse(JSON.parse(text));
  } catch (cause) {
    throw new Error('EDGE_RATE_ROUTE_COSTS must be a JSON list of {"route":"METHOD /path","cost":n} (n a whole number above 0)', { cause });
  }
}

function segmentsMatch(pattern: readonly string[], path: readonly string[]): boolean {
  for (let i = 0; i < pattern.length; i += 1) {
    const part = pattern[i]!;
    if (part === '**' && i === pattern.length - 1) return path.length >= i;
    if (i >= path.length) return false;
    if (part !== '*' && part !== path[i]) return false;
  }
  return pattern.length === path.length;
}

const split = (path: string) => path.split('/').filter(Boolean);

export function routeCost(costs: readonly RouteCost[], method: string, pathname: string): number | null {
  const verb = method.toUpperCase();
  const path = split(pathname);
  for (const row of costs) {
    const [rowMethod, rowPath] = row.route.split(' ') as [string, string];
    if (rowMethod !== '*' && rowMethod !== verb) continue;
    if (segmentsMatch(split(rowPath), path)) return row.cost;
  }
  return null;
}

interface Bucket {
  tokens: number;
  at: number;
  burst: number;
  refillPerMinute: number;
  userId: string;
  since: number;
  used: number;
  refused: number;
}

export type Take =
  | {
      readonly ok: true;
      readonly remaining: number;
      readonly cost: number;
      readonly burst: number;
      readonly fullInSeconds: number;
    }
  | {
      readonly ok: false;
      readonly reason: RateLimitReason;
      readonly retryAfterSeconds: number | null;
      readonly cost: number;
      readonly burst: number;
    };

interface UserBucket {
  tokens: number;
  at: number;
  burst: number;
  refillPerMinute: number;
  day: string;
  calls: number;
}

const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);

type Later<T> = T | Promise<T>;
/** Whoever counts the calls of API keys: this process, or the one that several doors ask (shared-counts.ts). */
export interface KeyCounts {
  take(...given: Parameters<KeyBuckets['take']>): Later<Take>;
  usage(...given: Parameters<KeyBuckets['usage']>): Later<KeyUsageOutput>;
  accountUsage(...given: Parameters<KeyBuckets['accountUsage']>): Later<AccountUsageOutput>;
}

export class KeyBuckets implements KeyCounts {
  private readonly buckets = new Map<string, Bucket>();
  private readonly users = new Map<string, UserBucket>();
  private takes = 0;

  take(kid: string, userId: string, limit: KeyRateLimit, cost: number, now: number): Take {
    if ((this.takes += 1) % 1000 === 0) this.prune(now);
    let bucket = this.buckets.get(kid);
    if (!bucket) {
      bucket = {
        tokens: limit.burst,
        at: now,
        burst: limit.burst,
        refillPerMinute: limit.refillPerMinute,
        userId,
        since: now,
        used: 0,
        refused: 0,
      };
      this.buckets.set(kid, bucket);
    }
    const perMs = limit.refillPerMinute / 60_000;
    const elapsed = Math.max(0, now - bucket.at);
    bucket.tokens = Math.min(limit.burst, bucket.tokens + elapsed * perMs);
    bucket.at = Math.max(bucket.at, now);
    bucket.burst = limit.burst;
    bucket.refillPerMinute = limit.refillPerMinute;
    const userKey = `${userId}:${limit.tier === 'sandbox' ? 'sandbox' : 'live'}`;
    let user = this.users.get(userKey);
    if (!user) {
      user = {
        tokens: limit.user.burst,
        at: now,
        burst: limit.user.burst,
        refillPerMinute: limit.user.refillPerMinute,
        day: dayOf(now),
        calls: 0,
      };
      this.users.set(userKey, user);
    }
    if (user.day !== dayOf(now)) {
      user.day = dayOf(now);
      user.calls = 0;
    }
    user.calls += 1;
    const userPerMs = limit.user.refillPerMinute / 60_000;
    user.tokens = Math.min(limit.user.burst, user.tokens + Math.max(0, now - user.at) * userPerMs);
    user.at = Math.max(user.at, now);
    user.burst = limit.user.burst;
    user.refillPerMinute = limit.user.refillPerMinute;
    if (cost > limit.burst) {
      bucket.refused += 1;
      return {
        ok: false,
        reason: 'endpoint',
        retryAfterSeconds: null,
        cost,
        burst: limit.burst,
      };
    }
    if (bucket.tokens + 1e-9 < cost) {
      bucket.refused += 1;
      const missing = cost - bucket.tokens;
      return { ok: false, reason: 'global', retryAfterSeconds: Math.max(1, Math.ceil(missing / perMs / 1000)), cost, burst: limit.burst };
    }
    if (user.tokens + 1e-9 < cost) {
      bucket.refused += 1;
      const missing = cost - user.tokens;
      return { ok: false, reason: 'user', retryAfterSeconds: Math.max(1, Math.ceil(missing / userPerMs / 1000)), cost, burst: limit.burst };
    }
    bucket.tokens -= cost;
    bucket.used += cost;
    user.tokens -= cost;
    return {
      ok: true,
      remaining: Math.floor(Math.min(bucket.tokens, user.tokens) + 1e-9),
      cost,
      burst: limit.burst,
      fullInSeconds: Math.max(
        Math.ceil((limit.burst - bucket.tokens) / perMs / 1000),
        Math.ceil((limit.user.burst - user.tokens) / userPerMs / 1000),
      ),
    };
  }

  usage(kid: string, userId: string, now: number): KeyUsageOutput {
    const asOf = new Date(now).toISOString();
    const bucket = this.buckets.get(kid);
    if (!bucket || bucket.userId !== userId) return { state: 'none', asOf, keyId: kid };
    const tokens = Math.min(bucket.burst, bucket.tokens + Math.max(0, now - bucket.at) * (bucket.refillPerMinute / 60_000));
    return {
      state: 'counted',
      asOf,
      keyId: kid,
      since: new Date(bucket.since).toISOString(),
      used: bucket.used,
      refused: bucket.refused,
      remaining: Math.floor(tokens + 1e-9),
      burst: bucket.burst,
      refillPerMinute: bucket.refillPerMinute,
    };
  }

  accountUsage(userId: string, now: number): AccountUsageOutput {
    const asOf = new Date(now).toISOString();
    const user = this.users.get(`${userId}:live`);
    if (!user) return { state: 'none', asOf };
    const tokens = Math.min(user.burst, user.tokens + Math.max(0, now - user.at) * (user.refillPerMinute / 60_000));
    const day = dayOf(now);
    return {
      state: 'counted',
      asOf,
      day,
      callsToday: user.day === day ? user.calls : 0,
      remaining: Math.floor(tokens + 1e-9),
      burst: user.burst,
      refillPerMinute: user.refillPerMinute,
    };
  }

  prune(now: number): void {
    for (const [kid, bucket] of this.buckets) {
      const full = bucket.tokens + Math.max(0, now - bucket.at) * (bucket.refillPerMinute / 60_000) >= bucket.burst;
      if (now - bucket.at > 3_600_000 && full) this.buckets.delete(kid);
    }
    for (const [key, user] of this.users) {
      const full = user.tokens + Math.max(0, now - user.at) * (user.refillPerMinute / 60_000) >= user.burst;
      if (now - user.at > 3_600_000 && full && user.day !== dayOf(now)) this.users.delete(key);
    }
  }
}
