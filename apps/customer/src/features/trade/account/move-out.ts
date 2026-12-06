import { parseAmount, formatAmount } from '../../../shared/money';
import { exactUnits, type VenueWithdrawal } from '../../protocol';

/**
 * Why a move out of the trading account can't start, or null when it can (J-derivatives-25 #10): `amount` when the typed
 * amount is not a positive decimal (`asked` is its canonical form, null when it is not one), `unreported` when the venue
 * reports no withdrawable figure, `above` when the amount is more than that figure. The figure is the venue's own: what a
 * withdrawal of exactly it is accepted at, its fee already counted, so nothing is added to it here.
 */
export function moveOutRefusal(asked: string | null, withdrawable: string | null): 'amount' | 'unreported' | 'above' | null {
  if (asked === null) return 'amount';
  const units = parseAmount(asked);
  if (units <= 0n) return 'amount';
  if (withdrawable === null) return 'unreported';
  return units > parseAmount(withdrawable) ? 'above' : null;
}

/**
 * The venue withdrawal a move out asks for, and the fields its second factor is bound to. Both name the asset the
 * venue's own account summary names for its `withdrawable` figure (`USDC-PERP` on a venue whose perpetual account holds
 * it), never a name of ours: the door binds the step-up to the intent's asset, so the two are always the same value.
 */
export function moveOutWithdrawal(asset: string, amount: string, owner: string, withdrawalKey: string) {
  return {
    intent: { kind: 'withdraw' as const, asset, amount, destination: owner, withdrawalKey },
    stepUpFields: { withdrawalKey, owner, subAccount: '', asset, amount, destination: owner },
  };
}

/**
 * A withdrawal the room asked for, kept by the venue's nonce from the moment the venue takes it, so a reload, a lost
 * answer or the end of the room's wait never drops it: it is followed again by its nonce. `before` is the
 * wallet's balance of the partner's pay-in token, in token units, read before the withdrawal was signed (`null`: not read).
 */
export interface KeptWithdrawal {
  readonly nonce: string;
  readonly amount: string;
  readonly before: string | null;
  /** What arrived and was sent on to the pay-in, once the wallet's send is out: the move is then followed by that send. */
  readonly arrived?: string;
}

/** Where the room keeps the withdrawal it is following for this wallet. */
export const keptWithdrawalKey = (owner: string) => `intafaced:trading-move-out:w:${owner.toLowerCase()}`;

export function parseKeptWithdrawal(text: string | null): KeptWithdrawal | null {
  if (!text) return null;
  try {
    const raw = JSON.parse(text) as Partial<KeptWithdrawal>;
    if (typeof raw.nonce !== 'string' || !raw.nonce || typeof raw.amount !== 'string') return null;
    const before = typeof raw.before === 'string' && /^\d+$/.test(raw.before) ? raw.before : null;
    const arrived = typeof raw.arrived === 'string' && /^\d+(\.\d+)?$/.test(raw.arrived) ? raw.arrived : undefined;
    return { nonce: raw.nonce, amount: raw.amount, before, ...(arrived ? { arrived } : {}) };
  } catch {
    return null;
  }
}

/**
 * Where a withdrawal stands for the move's second leg:
 * - `arrived`: what reached the wallet, to send on. From the venue when it reports the withdrawal paid with its network
 *   fee (the amount less that fee); otherwise from the chain: the rise in the wallet's own balance of the pay-in token
 *   since before the withdrawal was signed, never more than the withdrawal. A venue whose record only shows the debit
 *   (`pending`, no fee, no transaction) is followed this way.
 * - `failed`: the venue reports it failed and returned it.
 * - `unknown`: the venue reports it paid with a network fee that leaves nothing, so nothing is sent on.
 * - `waiting`: nothing has arrived yet.
 */
export type Arrival = { at: 'arrived'; amount: string } | { at: 'failed' } | { at: 'unknown' } | { at: 'waiting' };

function arrivalOf(w: VenueWithdrawal | null, rise: bigint | null, tokenDecimals: number): Arrival {
  if (!w) return { at: 'waiting' };
  if (w.status === 'failed') return { at: 'failed' };
  if (w.status === 'done' && w.networkFee.known) {
    const left = parseAmount(w.amount) - parseAmount(w.networkFee.value);
    return left > 0n ? { at: 'arrived', amount: formatAmount(left) } : { at: 'unknown' };
  }
  if (rise === null || rise <= 0n) return { at: 'waiting' };
  const seen = parseAmount(exactUnits(rise.toString(), tokenDecimals));
  const asked = parseAmount(w.amount);
  return { at: 'arrived', amount: formatAmount(seen < asked ? seen : asked) };
}

/** The wallet's rise in the pay-in token since `before`, in token units; null when either balance is not known. */
function riseSince(before: string | null, now: bigint | null): bigint | null {
  return before === null || now === null ? null : now - BigInt(before);
}

/**
 * Follows a withdrawal by its nonce until it has arrived, failed or the room's wait ends (`waiting`, with the withdrawal
 * still kept, to be followed again). `read` is the venue's own record of the withdrawal; `balance` the wallet's balance
 * of the pay-in token now, read from its chain, asked only while the venue's record alone does not say what arrived.
 */
export async function followWithdrawal(io: {
  read: () => Promise<VenueWithdrawal | null>;
  balance: () => Promise<bigint | null>;
  before: string | null;
  tokenDecimals: number;
  pause: (ms: number) => Promise<void>;
  waitMs: number;
  everyMs: number;
  now?: () => number;
}): Promise<{ arrival: Arrival; w: VenueWithdrawal | null }> {
  const now = io.now ?? Date.now;
  const until = now() + io.waitMs;
  let w: VenueWithdrawal | null = null;
  for (;;) {
    w = await io.read();
    const fromVenue = w !== null && (w.status === 'failed' || (w.status === 'done' && w.networkFee.known));
    const rise = w === null || fromVenue ? null : riseSince(io.before, await io.balance());
    const arrival = arrivalOf(w, rise, io.tokenDecimals);
    if (arrival.at !== 'waiting' || now() >= until) return { arrival, w };
    await io.pause(io.everyMs);
  }
}

/**
 * Why the money a venue pays out can't be forwarded to the partner's pay-in, or null when it can (INTAFACED/intafaced#13178):
 * the wallet forwards what arrived on the pay-in's chain, so a withdrawal paid on another chain would wait in the person's
 * wallet there, never reaching the partner. `undeclared` when the venue names no chain it pays on, `other` when it names
 * one that is not the pay-in's. Read before the second factor, so nothing is signed or sent.
 */
export function payoutChainRefusal(withdrawalChainId: number | null, payInChainId: number): 'undeclared' | 'other' | null {
  if (withdrawalChainId === null) return 'undeclared';
  return withdrawalChainId === payInChainId ? null : 'other';
}
