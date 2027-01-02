import { callHttpRecord } from '@intafaced/contracts/procedure-http';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import type { ServiceName } from '@intafaced/contracts/service-keys';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { ShortAway } from '@intafaced/contracts/short-away';
import type { z } from 'zod';
import { MoneyUnanswered, TAKE_NOS, type DayDoor, type LeavesDoor, type MoneyDoor, type TakeNo } from './door.js';
import {
  MONEY_CAME_BACK,
  MONEY_CARD_ASKS,
  MONEY_CARRY,
  MONEY_DAY_BACK,
  MONEY_DAY_READ,
  MONEY_DAY_TAKE,
  MONEY_GIVES_BACK,
  MONEY_LEAVES,
  MONEY_LET_GO,
  MONEY_PROMISE_READ,
  MONEY_PURSE,
  MONEY_TAKE,
  type ROOM_OF,
} from './procedures.js';

export interface MoneyAddress {
  readonly url: string;
  /** Who asks. That decides whose promises these are. */
  readonly service: keyof typeof ROOM_OF;
  readonly secret: string;
  readonly s2s?: { readonly signer: ServiceSigner; readonly mode: ServiceAuthMode } | undefined;
  readonly timeoutMs?: number;
}
/** The service said no by name. */
class Said extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'Said';
  }
}
type HttpRecord = Parameters<typeof callHttpRecord>[0];

const codeOf = (body: string): string | null => {
  try {
    const said: unknown = JSON.parse(body);
    return typeof said === 'object' && said !== null && 'code' in said && typeof said.code === 'string' ? said.code : null;
  } catch {
    return null;
  }
};
const isNo = (code: string): code is TakeNo => TAKE_NOS.some((one) => one === code);

function asker({ url, service, secret, s2s, timeoutMs = 5_000 }: Omit<MoneyAddress, 'service'> & { readonly service: ServiceName }) {
  const sign = serviceCallSigner({ service, audience: 'svc-money', legacySecret: secret, s2s });
  // It is away for seconds at a new version of its own, while whoever asks goes on. What waits for it hasn't left yet.
  const shortAway = new ShortAway({ heldMs: 6_000 });
  return async function ask<R extends HttpRecord>(record: R, input: z.input<R['input']>): Promise<z.output<R['output']>> {
    // Ours to repair, and nothing was sent: it isn't the service that didn't answer.
    record.input.parse(input);
    try {
      return await callHttpRecord(record, {
        baseUrl: url,
        input,
        sign,
        errorOf: (path, status, body) => {
          const code = codeOf(body);
          const named = code !== null && code !== 'money.unseen' && record.refusals[code] !== undefined;
          return named ? new Said(code) : new MoneyUnanswered(`${path} answered ${status} ${code ?? ''}`);
        },
        fetcher: (to, init) => shortAway.ask(url, () => fetch(to, { ...init, signal: AbortSignal.timeout(timeoutMs) })),
      });
    } catch (err) {
      if (err instanceof Said || err instanceof MoneyUnanswered) throw err;
      throw new MoneyUnanswered('it could not be asked', { cause: err });
    }
  };
}
/** `DayDoor` over the network. */
export function dayDoor(at: Omit<MoneyAddress, 'service'>): DayDoor {
  const ask = asker({ ...at, service: 'svc-bank' });
  return {
    take: (what) => ask(MONEY_DAY_TAKE, what),
    back: async (what) => void (await ask(MONEY_DAY_BACK, what)),
    read: (what) => ask(MONEY_DAY_READ, what),
  };
}

/** `LeavesDoor` over the network. */
export function leavesDoor(at: Omit<MoneyAddress, 'service'>): LeavesDoor {
  const ask = asker({ ...at, service: 'svc-protocol' });
  return { ask: (what) => ask(MONEY_LEAVES, what) };
}

/** `MoneyDoor` over the network. Only a no that the service said by name is a no: whatever else happens, nobody knows, and the same call asks again. */
export function moneyDoor(at: MoneyAddress): MoneyDoor {
  const ask = asker(at);
  const orNull = async <T>(answer: Promise<T>): Promise<T | null> => {
    try {
      return await answer;
    } catch (err) {
      if (err instanceof Said && err.code === 'money.not_found') return null;
      throw err;
    }
  };
  return {
    take: async (what) => {
      try {
        const { promises } = await ask(MONEY_TAKE, what);
        return { ok: true, promises };
      } catch (err) {
        if (err instanceof Said && isNo(err.code)) return { ok: false, code: err.code };
        throw err;
      }
    },
    carry: async (what) => (await ask(MONEY_CARRY, what)).held,
    read: (whose) => orNull(ask(MONEY_PROMISE_READ, whose)),
    letGo: (whose) => orNull(ask(MONEY_LET_GO, whose)),
    purse: ({ numbers, ...whose }) => ask(MONEY_PURSE, { ...whose, ...(numbers === undefined ? {} : { numbers: [...numbers] }) }),
    cameBack: (what) => ask(MONEY_CAME_BACK, what),
    cardAsks: async (what) => void (await ask(MONEY_CARD_ASKS, what)),
    givesBack: async (what) => {
      try {
        return await ask(MONEY_GIVES_BACK, what);
      } catch (err) {
        if (err instanceof Said && (err.code === 'money.refund_unknown' || err.code === 'money.refund_too_much'))
          return { ok: false, code: err.code };
        throw err;
      }
    },
  };
}
