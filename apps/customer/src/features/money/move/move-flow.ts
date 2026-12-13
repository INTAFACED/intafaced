import {
  canonicalAmount,
  venueWithdrawalKey,
  withDomainTypes,
  withdrawalAfter,
  type createVenueAccountApi,
  type TypedDataDocument,
} from '../../protocol';
import type { SignResult } from '../../protocol';
import { formatAmount, parseAmount } from '../../../shared/money';
import type { VenueWithdrawalAsset } from '@intafaced/contracts/trade-venue-door';

type VenueAccountApi = ReturnType<typeof createVenueAccountApi>;
import type { VenueDeposit, VenueWithdrawal } from '@intafaced/contracts/protocol-venue-account';

export type MoveTab = 'deposit' | 'withdraw' | 'send' | 'pay';

export const MOVE_PLACES = 2;

export function floorPlaces(amount: string, places: number = MOVE_PLACES): string {
  const match = /^(\d+)(?:\.(\d*))?$/.exec(amount.trim());
  if (!match) return '0';
  const whole = BigInt(match[1]!).toString();
  const frac = (match[2] ?? '').slice(0, places).replace(/0+$/, '');
  return frac === '' ? whole : `${whole}.${frac}`;
}

function halfOf(amount: string): string {
  const [whole = '0', frac = ''] = floorPlaces(amount).split('.');
  const cents = BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0') || '0');
  const half = cents / 2n;
  return floorPlaces(`${half / 100n}.${String(half % 100n).padStart(2, '0')}`);
}

export function quickTyped(chip: string, available: string | undefined): string {
  if (chip === 'Max') return available === undefined ? '0' : floorPlaces(available);
  if (chip === 'Half') return available === undefined ? '0' : halfOf(available);
  return chip;
}

export function balanceAfter(held: string, moved: string, fee: string): string {
  const arrives = parseAmount(moved) - parseAmount(fee);
  return floorPlaces(formatAmount(parseAmount(held) + (arrives > 0n ? arrives : 0n)));
}

export function feeRow(read: Pick<VenueWithdrawal, 'fee' | 'networkFee'> | null): {
  label: 'network' | 'both';
  amount: string | null;
} {
  const fee = read?.fee.known ? read.fee.value : null;
  const networkFee = read?.networkFee.known ? read.networkFee.value : null;
  if (fee !== null && networkFee !== null && parseAmount(fee) > 0n)
    return { label: 'both', amount: formatAmount(parseAmount(fee) + parseAmount(networkFee)) };
  return { label: 'network', amount: networkFee ?? fee };
}

export function receiptFees(
  record: Pick<VenueWithdrawal, 'fee' | 'networkFee'> | null,
  terms: Pick<VenueWithdrawal, 'fee' | 'networkFee'> | null,
): Pick<VenueWithdrawal, 'fee' | 'networkFee'> | null {
  return record ?? terms;
}

export function belowMinimum(amount: string, minimum: string | null | undefined): boolean {
  if (!minimum) return false;
  const a = canonicalAmount(amount);
  const m = canonicalAmount(minimum);
  if (a === null || m === null) return false;
  const places = Math.max((a.split('.')[1] ?? '').length, (m.split('.')[1] ?? '').length);
  const units = (v: string) => {
    const [w = '0', f = ''] = v.split('.');
    return BigInt(w) * 10n ** BigInt(places) + BigInt(f.padEnd(places, '0') || '0');
  };
  return units(a) < units(m);
}

function depositFor(deposits: readonly VenueDeposit[], hash: string): VenueDeposit | null {
  return deposits.find((d) => d.txHash.toLowerCase() === hash.toLowerCase()) ?? null;
}

type Sign = (request: { kind: 'typedData'; typedData: TypedDataDocument }) => Promise<SignResult>;

export type WithdrawAsk = { owner: string; asset: VenueWithdrawalAsset; amount: string; destination: string; key: string };

export type WithdrawSent =
  | { kind: 'sent'; nonce: string }
  | { kind: 'unknown'; nonce: string; detail: string; code?: string }
  | { kind: 'refused'; at: 'prepare' | 'submit' | 'venue'; detail: string; code?: string; again: boolean }
  | { kind: 'wallet'; status: 'rejected' | 'failed'; detail: string };

export async function sendVenueWithdrawal(
  account: Pick<VenueAccountApi, 'prepareWithdrawal' | 'submit'>,
  sign: Sign,
  ask: WithdrawAsk,
  stepUpApprovalId: string,
): Promise<WithdrawSent> {
  const prepared = await account.prepareWithdrawal({
    owner: ask.owner,
    asset: ask.asset,
    amount: ask.amount,
    destination: ask.destination,
    withdrawalKey: ask.key,
    stepUpApprovalId,
  });
  if (!prepared.ok)
    return {
      kind: 'refused',
      at: 'prepare',
      detail: prepared.message,
      code: prepared.code,
      again: withdrawalAfter({ at: 'prepare', failed: prepared.reason }) === 'retry',
    };
  const typedData = withDomainTypes(prepared.data.prepared.typedData) as TypedDataDocument;
  const signed = await sign({ kind: 'typedData', typedData });
  if (signed.status !== 'signed')
    return {
      kind: 'wallet',
      status: signed.status === 'rejected' ? 'rejected' : 'failed',
      detail: signed.status === 'failed' ? signed.message : signed.status === 'rejected' ? (signed.detail ?? '') : '',
    };
  const submitted = await account.submit(prepared.data.actionKey, {
    digest: prepared.data.prepared.digest,
    signature: signed.signature,
    signedBy: ask.owner,
  });
  const nonce = prepared.data.prepared.nonce;
  if (!submitted.ok) {
    if (withdrawalAfter({ at: 'submit', failed: submitted.reason }) === 'new')
      return { kind: 'refused', at: 'submit', detail: submitted.message, code: submitted.code, again: false };
    return { kind: 'unknown', nonce, detail: submitted.message, code: submitted.code };
  }
  const outcome = submitted.data.outcome;
  if (outcome.definite && !outcome.accepted)
    return { kind: 'refused', at: 'venue', detail: outcome.refusal.detail, code: `trade.venue.${outcome.refusal.code}`, again: false };
  if (!outcome.definite) return { kind: 'unknown', nonce, detail: outcome.reason };
  return { kind: 'sent', nonce };
}

export function withdrawKey(owner: string, askedAt: number): string {
  return venueWithdrawalKey(owner, askedAt);
}

export function retryAsk(sent: WithdrawSent, ask: WithdrawAsk): WithdrawAsk | null {
  if (sent.kind === 'wallet') return ask;
  if (sent.kind === 'refused' && sent.again) return ask;
  return null;
}

export type Pause = (ms: number) => Promise<void>;

export async function followWithdrawal(
  read: (nonce: string) => Promise<VenueWithdrawal | null>,
  nonce: string,
  {
    pause,
    every,
    until,
    alive,
    onRecord,
  }: { pause: Pause; every: number; until: number; alive: () => boolean; onRecord: (r: VenueWithdrawal) => void },
): Promise<VenueWithdrawal | null> {
  let last: VenueWithdrawal | null = null;
  while (alive() && Date.now() < until) {
    const record = await read(nonce).catch(() => null);
    if (!alive()) return last;
    if (record) {
      last = record;
      onRecord(record);
      if (record.status !== 'pending') return record;
    }
    await pause(every);
  }
  return last;
}

export async function followDeposit(
  read: () => Promise<readonly VenueDeposit[] | null>,
  hash: string,
  {
    pause,
    every,
    until,
    alive,
    onRecord,
  }: { pause: Pause; every: number; until: number; alive: () => boolean; onRecord: (d: VenueDeposit) => void },
): Promise<VenueDeposit | null> {
  let last: VenueDeposit | null = null;
  while (alive() && Date.now() < until) {
    await pause(every);
    const listed = await read().catch(() => null);
    if (!alive()) return last;
    const found = listed ? depositFor(listed, hash) : null;
    if (found) {
      last = found;
      onRecord(found);
      if (found.status !== 'confirming') return found;
    }
  }
  return last;
}
