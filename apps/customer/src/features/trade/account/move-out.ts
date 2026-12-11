import { parseAmount, formatAmount } from '../../../shared/money';
import { exactUnits, type VenueWithdrawal } from '../../protocol';

export function moveOutRefusal(asked: string | null, withdrawable: string | null): 'amount' | 'unreported' | 'above' | null {
  if (asked === null) return 'amount';
  const units = parseAmount(asked);
  if (units <= 0n) return 'amount';
  if (withdrawable === null) return 'unreported';
  return units > parseAmount(withdrawable) ? 'above' : null;
}

export function moveOutWithdrawal(asset: string, amount: string, owner: string, withdrawalKey: string) {
  return {
    intent: { kind: 'withdraw' as const, asset, amount, destination: owner, withdrawalKey },
    stepUpFields: { withdrawalKey, owner, subAccount: '', asset, amount, destination: owner },
  };
}

export interface KeptWithdrawal {
  readonly nonce: string;
  readonly amount: string;
  readonly arrived?: string;
}

export const keptWithdrawalKey = (owner: string) => `intafaced:trading-move-out:w:${owner.toLowerCase()}`;

function parseOne(raw: unknown): KeptWithdrawal | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Partial<KeptWithdrawal>;
  if (typeof r.nonce !== 'string' || !r.nonce || typeof r.amount !== 'string') return null;
  const arrived = typeof r.arrived === 'string' && /^\d+(\.\d+)?$/.test(r.arrived) ? r.arrived : undefined;
  return { nonce: r.nonce, amount: r.amount, ...(arrived ? { arrived } : {}) };
}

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

export function keepWithdrawal(list: readonly KeptWithdrawal[], kept: KeptWithdrawal): KeptWithdrawal[] {
  return [...list.filter((k) => k.nonce !== kept.nonce), kept];
}

export const dropWithdrawal = (list: readonly KeptWithdrawal[], nonce: string): KeptWithdrawal[] => list.filter((k) => k.nonce !== nonce);

const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const topicAddress = (topic: unknown) =>
  typeof topic === 'string' && /^0x0{24}[0-9a-fA-F]{40}$/.test(topic) ? `0x${topic.slice(26).toLowerCase()}` : null;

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

export function payoutChainRefusal(withdrawalChainId: number | null, payInChainId: number): 'undeclared' | 'other' | null {
  if (withdrawalChainId === null) return 'undeclared';
  return withdrawalChainId === payInChainId ? null : 'other';
}
