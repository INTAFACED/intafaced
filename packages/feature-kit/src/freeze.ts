import type { z } from 'zod';
import { accountPauseSchema, selfFreezeStateSchema } from '@intafaced/contracts/identity';
import type { CallerKey } from '@intafaced/contracts/s2s-env';
import type { ServiceName } from '@intafaced/contracts/service-keys';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

/** Nobody could say it. Whoever hears this sends nothing, as if the person had frozen their account. */
export class FreezeUnanswered extends Error {}

export interface FreezeReader {
  /** True: this person froze their account. Fails with `FreezeUnanswered` on anything that isn't a clear answer about this very person. */
  frozen(userId: string): Promise<boolean>;
}
/** Whatever stops an account: their own freeze, the security lock, or us. */
export interface Pause {
  readonly now: boolean;
  /** When it began, or when the last one ended. Whatever let somebody in before that lets nobody in any more. Null: there never was one. */
  readonly changedAt: Date | null;
}
export interface PauseReader {
  /** Fails with `FreezeUnanswered` on anything that isn't a clear answer about this very person. */
  paused(userId: string): Promise<Pause>;
}

/**
 * Whether a person froze their account, asked of svc-identity itself. Ask right before something of theirs goes out, and never keep the answer: what
 * it said a moment ago says nothing about now.
 */
export function freezeReader(at: {
  /** svc-identity. */
  readonly url: string;
  /** Who asks, by the name of the service. */
  readonly service: ServiceName;
  /** What svc-identity knows us by: INTERNAL_SERVICE_SECRET, or the one that opens this door alone (IDENTITY_FREEZE_READ_SECRET there). */
  readonly secret: string;
  /** Named by every caller, so that nobody forgets it: undefined where no keys are handed out. */
  readonly s2s: CallerKey | undefined;
  readonly timeoutMs?: number;
}): FreezeReader & PauseReader {
  const base = at.url.replace(/\/+$/, '');
  const sign = serviceCallSigner({ service: at.service, audience: 'svc-identity', legacySecret: at.secret, s2s: at.s2s });
  async function read<T extends { userId: string }>(path: string, userId: string, schema: z.ZodType<T>): Promise<T> {
    const url = new URL(`${base}/internal/${path}/${encodeURIComponent(userId)}`);
    let said: { status: number; json: unknown };
    try {
      const answer = await fetch(url, {
        headers: sign('', { method: 'GET', url, contentType: '' }),
        redirect: 'error',
        signal: AbortSignal.timeout(at.timeoutMs ?? 3_000),
      });
      said = { status: answer.status, json: answer.status === 200 ? await answer.json() : null };
    } catch {
      throw new FreezeUnanswered('svc-identity did not say whether the account is frozen');
    }
    if (said.status !== 200) throw new FreezeUnanswered(`svc-identity answered ${said.status} instead of whether the account is frozen`);
    const { success, data } = schema.safeParse(said.json);
    if (!success || data.userId.toLowerCase() !== userId.toLowerCase())
      throw new FreezeUnanswered('svc-identity answered something else than whether this account is frozen');
    return data;
  }
  return {
    frozen: async (userId) => (await read('self-freeze', userId, selfFreezeStateSchema)).frozen,
    async paused(userId) {
      const { now, changedAt } = await read('account-pause', userId, accountPauseSchema);
      return { now, changedAt: changedAt === null ? null : new Date(changedAt) };
    },
  };
}

export interface StopReader {
  /** Whether payments are stopped for everybody. Anything but a clear no counts as stopped, so it never fails. */
  stopped(): Promise<boolean>;
}
/**
 * Whether payments are stopped for everybody, asked of svc-ledger, which alone knows. As with a freeze: ask right before something goes out, and never keep
 * the answer. It is asked where the account's own freeze is, and it is no reason to keep somebody from what stays theirs: a stop, money that comes back,
 * and sending to an address of their own.
 */
export function stopReader(at: { readonly url: string; readonly timeoutMs?: number }): StopReader {
  const url = new URL(`${at.url.replace(/\/+$/, '')}/health`);
  return {
    async stopped() {
      try {
        const answer = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(at.timeoutMs ?? 2_000) });
        const said: unknown = answer.status === 200 ? await answer.json() : null;
        return typeof said !== 'object' || said === null || !('postingEnabled' in said) || said.postingEnabled !== true;
      } catch {
        return true;
      }
    },
  };
}

/** Why nothing goes out for somebody: they froze their account, or nobody could say whether they did. */
export type Held = 'frozen' | 'unanswered';

const SLOW_MS = 1_000;
const QUIET_MS = 5_000;
/**
 * When svc-identity hangs, everybody would wait for it one after the other, and a stop that has to sell now behind them. So after one question that
 * hung it isn't asked for a few seconds, and nothing goes out in that time. A quick "no answer" is about one person alone and holds up nobody.
 */
export function patiently(reader: FreezeReader & PauseReader): FreezeReader & PauseReader;
export function patiently(reader: FreezeReader): FreezeReader;
export function patiently(reader: FreezeReader & Partial<PauseReader>): FreezeReader & Partial<PauseReader> {
  let quietUntil = 0;
  async function ask<T>(question: () => Promise<T>): Promise<T> {
    const began = Date.now();
    if (began < quietUntil) throw new FreezeUnanswered('svc-identity hung a moment ago');
    try {
      return await question();
    } catch (err) {
      if (Date.now() - began >= SLOW_MS) quietUntil = Date.now() + QUIET_MS;
      throw err;
    }
  }
  const { paused } = reader;
  return {
    frozen: (userId) => ask(() => reader.frozen(userId)),
    ...(paused === undefined ? {} : { paused: (userId) => ask(() => paused(userId)) }),
  };
}
