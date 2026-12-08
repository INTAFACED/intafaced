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
 * answer or the end of the room's wait never drops it: it is followed again by its nonce.
 */
export interface KeptWithdrawal {
  readonly nonce: string;
  readonly amount: string;
  /** What arrived and was sent on to the pay-in, once the wallet's send is out: the move is then followed by that send. */
  readonly arrived?: string;
}

/** Where the room keeps the withdrawals it is following for this wallet, oldest first. */
export const keptWithdrawalKey = (owner: string) => `intafaced:trading-move-out:w:${owner.toLowerCase()}`;

function parseOne(raw: unknown): KeptWithdrawal | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Partial<KeptWithdrawal>;
  if (typeof r.nonce !== 'string' || !r.nonce || typeof r.amount !== 'string') return null;
  const arrived = typeof r.arrived === 'string' && /^\d+(\.\d+)?$/.test(r.arrived) ? r.arrived : undefined;
  return { nonce: r.nonce, amount: r.amount, ...(arrived ? { arrived } : {}) };
}

/** The kept withdrawals, oldest first; a single one kept before the room kept a list reads as a list of one. */
export function parseKeptWithdrawals(text: string | null): KeptWithdrawal[] {
  if (!text) return [];
  try {
    const raw: unknown = JSON.parse(text);
    const list = (Array.isArray(raw) ? raw : [raw]).map(parseOne).filter((k): k is KeptWithdrawal => k !== null);
    return list.filter((k, i) => list.findIndex((o) => o.nonce === k.nonce) === i);
  } catch {
    return [];
  }
}

/** The list with a new withdrawal kept at its end (one by its nonce). */
export function keepWithdrawal(list: readonly KeptWithdrawal[], kept: KeptWithdrawal): KeptWithdrawal[] {
  return [...list.filter((k) => k.nonce !== kept.nonce), kept];
}

export const dropWithdrawal = (list: readonly KeptWithdrawal[], nonce: string): KeptWithdrawal[] => list.filter((k) => k.nonce !== nonce);

/** The ERC-20 `Transfer(address,address,uint256)` event's topic. */
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const topicAddress = (topic: unknown) =>
  typeof topic === 'string' && /^0x0{24}[0-9a-fA-F]{40}$/.test(topic) ? `0x${topic.slice(26).toLowerCase()}` : null;

/**
 * What one transaction paid `owner` in `token`, in token units, read from its receipt: the sum of the token's own
 * `Transfer` events to the owner. Null while the receipt is not there or not a success, or when it pays the owner none of
 * the token: the payout is then not seen yet. Nothing else counts: any other money reaching the wallet is not this payout
 *.
 */
export function paidToWallet(receipt: unknown, token: string, owner: string): bigint | null {
  if (typeof receipt !== 'object' || receipt === null) return null;
  const r = receipt as { status?: unknown; logs?: unknown };
  if (r.status !== '0x1' || !Array.isArray(r.logs)) return null;
  let paid = 0n;
  for (const log of r.logs as { address?: unknown; topics?: unknown; data?: unknown }[]) {
    if (typeof log?.address !== 'string' || log.address.toLowerCase() !== token.toLowerCase()) continue;
    const topics = Array.isArray(log.topics) ? log.topics : [];
    if (topics.length !== 3 || String(topics[0]).toLowerCase() !== TRANSFER_TOPIC) continue;
    if (topicAddress(topics[2]) !== owner.toLowerCase()) continue;
    if (typeof log.data !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(log.data)) continue;
    paid += BigInt(log.data);
  }
  return paid > 0n ? paid : null;
}

/**
 * Where a withdrawal stands for the move's second leg:
 * - `arrived`: what reached the wallet, to send on. Only from the venue's own payout: its report of the withdrawal paid
 *   with its network fee (the amount less that fee), else the payout transaction it names, what that transaction paid
 *   the wallet in the pay-in token, never more than the withdrawal. A rise in the wallet's balance alone is never taken
 *   as this payout: an unrelated transfer, or another withdrawal landing, would be sent on as this one.
 * - `failed`: the venue reports it failed and returned it.
 * - `unknown`: the venue reports it paid with a network fee that leaves nothing, so nothing is sent on.
 * - `waiting`: the venue's payout is not seen yet (a venue whose record only shows the debit stays here).
 */
export type Arrival = { at: 'arrived'; amount: string } | { at: 'failed' } | { at: 'unknown' } | { at: 'waiting' };

function arrivalOf(w: VenueWithdrawal | null, paid: bigint | null, tokenDecimals: number): Arrival {
  if (!w) return { at: 'waiting' };
  if (w.status === 'failed') return { at: 'failed' };
  if (w.status === 'done' && w.networkFee.known) {
    const left = parseAmount(w.amount) - parseAmount(w.networkFee.value);
    return left > 0n ? { at: 'arrived', amount: formatAmount(left) } : { at: 'unknown' };
  }
  if (paid === null || paid <= 0n) return { at: 'waiting' };
  const seen = parseAmount(exactUnits(paid.toString(), tokenDecimals));
  const asked = parseAmount(w.amount);
  return { at: 'arrived', amount: formatAmount(seen < asked ? seen : asked) };
}

/**
 * Follows a withdrawal by its nonce until it has arrived, failed or the room's wait ends (`waiting`, with the withdrawal
 * still kept, to be followed again). `read` is the venue's own record of the withdrawal; `paid` what the transaction the
 * venue names as its payout paid the wallet in the pay-in token (`paidToWallet` on its receipt), asked only while the
 * venue's record alone does not say what arrived.
 */
export async function followWithdrawal(io: {
  read: () => Promise<VenueWithdrawal | null>;
  paid: (txHash: string) => Promise<bigint | null>;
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
    const paid = w === null || fromVenue || !w.txHash ? null : await io.paid(w.txHash);
    const arrival = arrivalOf(w, paid, io.tokenDecimals);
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
