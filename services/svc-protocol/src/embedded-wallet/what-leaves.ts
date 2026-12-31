import { createHash } from 'node:crypto';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { lowerHex } from '@intafaced/feature-kit';
import { leavesDoor, toAmount, type LeavesDoor } from '@intafaced/money-contract';
import { decodeFunctionData, erc20Abi } from 'viem';
import { z } from 'zod';
import type { Act, Transaction } from './while-paused.js';

/** `off`: they stopped payments. `over day`: more than their limit for a day lets go now. `limit unanswered`: nobody could say either. */
export type Stopped = 'off' | 'over day' | 'limit unanswered';

export interface Dollars {
  readonly chainId: number;
  readonly token: string;
}
/** Where money goes and stays its person's own. No limit counts it, and whoever has to put money behind a trade now never waits for one. */
export interface OwnPlaces {
  /** Where trading takes money in, on each network that it does: in that coin and at that address, and nowhere else. */
  readonly trading: readonly (Dollars & { readonly to: string })[];
  /** Where Spending takes theirs in. Null: nobody can say, so that counts as a payment. */
  readonly spending: ((userId: string) => string) | null;
}
/** Where the TEST partner of svc-bank takes in this person's dollars, as `partner/pay_in.rs` there makes it. */
export const testSpending = (userId: string): string =>
  `0x${createHash('sha256').update(`INTAFACED TEST partner pay-in:${userId}`).digest('hex').slice(24)}`;

/** By a signature others can hand in. Taking one back is another type. */
const PAYS: ReadonlySet<string> = new Set(['TransferWithAuthorization', 'ReceiveWithAuthorization']);

/** Whom it pays, and in which coin. The same bytes can be written in small and in capital letters. Null: it pays nobody by itself. */
function paid({ to, value, data }: Transaction): { readonly to: string; readonly token: string | null; readonly units: bigint } | null {
  const own = value === '0x' ? 0n : BigInt(value);
  if (own > 0n) return { to: to.toLowerCase(), token: null, units: own };
  try {
    const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data: lowerHex(data) });
    const [who, units] = functionName === 'transfer' ? args : functionName === 'transferFrom' ? [args[1], args[2]] : [null, 0n];
    return who === null || units === 0n ? null : { to: who.toLowerCase(), token: to.toLowerCase(), units };
  } catch {
    return null;
  }
}

/**
 * Asked of svc-money right before a wallet that we made signs a payment. Decided by what is signed: a plain transfer to an address, dollars or not, and a
 * signature that lets somebody fetch dollars. Trading, rights and swaps from one coin into another are no payments, and a freeze holds those too. Whatever
 * sends the network's own coin is one, also a swap out of it: anybody can write a few bytes beside a payment. `door` null: nobody counts anything here.
 */
export function whatLeaves(deps: { readonly door: LeavesDoor | null; readonly dollars: Dollars | null; readonly own: OwnPlaces }) {
  const { door, dollars, own } = deps;
  const isDollars = (chainId: number, token: string | null) => dollars?.chainId === chainId && dollars.token === token;
  return async (userId: string, act: Act): Promise<Stopped | null> => {
    if (door === null) return null;
    const payment = act.is === 'transaction' ? paid(act) : null;
    if (payment === null && !(act.is === 'typed' && PAYS.has(act.primaryType))) return null;
    if (payment !== null && act.is === 'transaction') {
      const { chainId } = act;
      if (own.trading.some((one) => one.chainId === chainId && one.token === payment.token && one.to === payment.to)) return null;
      if (isDollars(chainId, payment.token) && own.spending?.(userId) === payment.to) return null;
    }
    try {
      const send =
        payment === null || act.is !== 'transaction'
          ? null
          : {
              wallet: act.from.toLowerCase(),
              nonce: act.nonce,
              to: payment.to,
              amount: isDollars(act.chainId, payment.token) ? toAmount(payment.units) : null,
            };
      const { no } = await door.ask({ userId: userId.toLowerCase(), send });
      return no === 'over_day' ? 'over day' : no;
    } catch {
      return 'limit unanswered';
    }
  };
}

const addressSchema = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/)
  .transform((one) => one.toLowerCase());
const coinSchema = z.object({ chainId: z.number().int().positive(), token: addressSchema });
const placesSchema = z.object({
  ...coinSchema.shape,
  /** Where trading takes money in, and in which coin. */
  trading: z.array(coinSchema.extend({ to: addressSchema })).max(20),
  /** `TEST`: at svc-bank's own partner for tests. */
  spending: z.enum(['TEST']).nullable(),
});
/** A wallet can't tell what it counts without all three, so with one of them missing the service doesn't start. */
export function leavesFromSetting(at: {
  readonly url: string | undefined;
  readonly secret: string | undefined;
  /** PROTOCOL_DOLLARS: which coin counts, and where it stays its person's own. */
  readonly dollars: string | undefined;
  readonly s2s?: { readonly signer: ServiceSigner; readonly mode: ServiceAuthMode } | undefined;
}): Parameters<typeof whatLeaves>[0] {
  const { url, secret, s2s } = at;
  if (url === undefined) return { door: null, dollars: null, own: { trading: [], spending: null } };
  if (secret === undefined || at.dollars === undefined)
    throw new Error('protocol.money_unset: with PROTOCOL_MONEY_URL set PROTOCOL_MONEY_SECRET and PROTOCOL_DOLLARS too');
  let json: unknown;
  try {
    json = JSON.parse(at.dollars);
  } catch {
    json = null;
  }
  const said = placesSchema.safeParse(json);
  if (!said.success)
    throw new Error(
      'protocol.dollars_invalid: PROTOCOL_DOLLARS is {"chainId", "token", "trading": [{"chainId", "token", "to"}], "spending": "TEST" or null}',
    );
  const { chainId, token, trading, spending } = said.data;
  return {
    door: leavesDoor({ url, secret, s2s, timeoutMs: 2_000 }),
    dollars: { chainId, token },
    own: { trading, spending: spending === null ? null : testSpending },
  };
}
