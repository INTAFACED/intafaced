import { z } from 'zod';
import type { VenueWithdrawalAsset } from '@intafaced/contracts/trade-venue-door';
import type { WalletNetwork } from '../../money/plain';
import { formatAmount, parseAmount } from '../../../shared/money';

const SPENDABLE_ASSETS: readonly string[] = ['USDC', 'USDC-PERP', 'USDT', 'USD'];
export const PAY_ASSET = 'USDC';

export interface SourceFigure {
  readonly id: 'partner' | 'venue' | 'wallet';
  readonly state: 'read' | 'reading' | 'unread' | 'none';
  readonly amount: string | null;
  readonly asOf: string | null;
  /** Networks whose dollars could not all be read, beside what was read. */
  readonly unreadNetworks?: readonly string[];
}

export interface Spendable {
  readonly parts: readonly SourceFigure[];
  readonly total: string | null;
  readonly notCounted: readonly SourceFigure['id'][];
  readonly unreadNetworks: readonly string[];
}

const isSpendable = (asset: string): boolean => SPENDABLE_ASSETS.includes(asset);

const sumOf = (rows: readonly { asset: string; amount: string }[]): string =>
  formatAmount(rows.filter((r) => isSpendable(r.asset)).reduce((sum, r) => sum + parseAmount(r.amount), 0n));

export function sourceFigure(
  id: SourceFigure['id'],
  read: { state: 'read'; asOf: string; rows: readonly { asset: string; amount: string }[] } | { state: 'reading' | 'unread' | 'none' },
): SourceFigure {
  if (read.state !== 'read') return { id, state: read.state, amount: null, asOf: null };
  return { id, state: 'read', amount: sumOf(read.rows), asOf: read.asOf };
}

export function spendableNow(parts: readonly SourceFigure[]): Spendable {
  const shown = parts.filter((p) => p.state !== 'none');
  const read = shown.filter((p) => p.state === 'read');
  const notCounted = shown.filter((p) => p.state === 'unread' && !p.unreadNetworks?.length).map((p) => p.id);
  const unreadNetworks = shown.flatMap((p) => p.unreadNetworks ?? []);
  const sum = read.reduce((all, p) => all + parseAmount(p.amount ?? '0'), 0n);
  const known =
    read.length > 0 && !shown.some((p) => p.state === 'reading') && (sum > 0n || notCounted.length + unreadNetworks.length === 0);
  return { parts: shown, total: known ? formatAmount(sum) : null, notCounted, unreadNetworks };
}

function walletFigure(networks: readonly WalletNetwork[]): SourceFigure {
  if (networks.some(({ data, asked }) => asked && data === null)) return sourceFigure('wallet', { state: 'reading' });
  const read = networks.flatMap(({ name, data, unlisted }) =>
    data?.ok && !data.unread.some(isSpendable) ? [{ name, data, unlisted }] : [],
  );
  const asOf = read.map(({ data }) => data.asOf).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  if (asOf === undefined) return sourceFigure('wallet', { state: 'unread' });
  const whole = new Set(read.filter(({ unlisted }) => !unlisted).map(({ name }) => name));
  const unreadNetworks = networks.map(({ name }) => name).filter((name) => !whole.has(name));
  const rows = read.flatMap(({ data }) => data.rows.map((r) => ({ asset: r.symbol, amount: r.amount })));
  const figure = sourceFigure('wallet', { state: 'read', asOf, rows });
  // Nothing found on the networks that answered is not a zero while another one is unread.
  const known = unreadNetworks.length === 0 || parseAmount(figure.amount ?? '0') > 0n;
  return { ...(known ? figure : sourceFigure('wallet', { state: 'unread' })), unreadNetworks };
}

type AssetRows = readonly { asset: string; amount: string }[];

export function spendableFrom(reads: {
  partner: { state: 'read'; asOf: string; rows: AssetRows } | { state: 'reading' | 'unread' | 'none' };
  venue: { data: { asOf: string; rows: readonly { asset: string; withdrawable: string }[] } | null; failure: unknown };
  networks: readonly WalletNetwork[];
}): Spendable {
  const { partner, venue, networks } = reads;
  return spendableNow([
    sourceFigure('partner', partner),
    sourceFigure(
      'venue',
      venue.data && !venue.failure
        ? { state: 'read', asOf: venue.data.asOf, rows: venue.data.rows.map((r) => ({ asset: r.asset, amount: r.withdrawable })) }
        : { state: venue.failure ? 'unread' : 'reading' },
    ),
    walletFigure(networks),
  ]);
}

export interface VenueFigures {
  readonly asset: VenueWithdrawalAsset;
  readonly withdrawable: string;
  readonly locked: string;
  readonly feeTaken?: true;
}

export function venueFigures(
  rows: readonly { asset: string; free: string; locked: string }[],
  asset: VenueWithdrawalAsset,
  reported?: string,
): VenueFigures {
  const row = rows.find((r) => r.asset === asset);
  const locked = row?.locked ?? '0';
  return reported !== undefined
    ? { asset, withdrawable: reported, locked, feeTaken: true }
    : { asset, withdrawable: row?.free ?? '0', locked };
}

export function askable(figures: Pick<VenueFigures, 'withdrawable' | 'feeTaken'>, fee: string | null): string {
  if (figures.feeTaken || !fee) return figures.withdrawable;
  const left = parseAmount(figures.withdrawable) - parseAmount(fee);
  return formatAmount(left > 0n ? left : 0n);
}

export interface TrackedTimes {
  readonly nonce: string;
  readonly pending: string;
  readonly done?: string;
}

export function trackedTimes(
  before: TrackedTimes | null,
  nonce: string,
  read: { asOf: string; status: string; requestedAt?: string | null },
): TrackedTimes {
  const same = before?.nonce === nonce ? before : null;
  const done = read.status === 'done' ? (same?.done ?? read.asOf) : same?.done;
  return { nonce, pending: same?.pending ?? read.requestedAt ?? read.asOf, ...(done ? { done } : {}) };
}

export function lockedInTrades(rows: readonly { asset: string; locked: string }[]): string {
  return formatAmount(rows.filter((r) => isSpendable(r.asset)).reduce((sum, r) => sum + parseAmount(r.locked), 0n));
}

export function payRefusal(
  amount: string,
  withdrawable: string,
  fee: string | null,
  feeTaken = false,
): 'amount' | 'above_withdrawable' | null {
  let asked: bigint;
  try {
    asked = parseAmount(amount.trim());
  } catch {
    return 'amount';
  }
  if (asked <= 0n) return 'amount';
  const needed = asked + (fee && !feeTaken ? parseAmount(fee) : 0n);
  return needed > parseAmount(withdrawable) ? 'above_withdrawable' : null;
}

export function manualMoveKey(owner: string, askedAt: number): string {
  return `pay-yourself:manual:${owner.toLowerCase()}:${askedAt}`;
}

const decimal = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/);
const payYourselfSummarySchema = z.object({
  payIn: z.union([
    z.object({
      label: z.literal('TEST'),
      chainId: z.number().int(),
      token: z.string(),
      tokenDecimals: z.number().int(),
      address: z.string(),
      asset: z.string(),
      confirmations: z.number().int(),
    }),
    z.object({ unset: z.string() }),
  ]),
  partnerFee: decimal.nullable(),
  realised: z.union([
    z.object({ since: z.string(), asOf: z.string(), amount: decimal, owner: z.string().nullable() }),
    z.object({ unread: z.string() }),
  ]),
  moves: z.array(
    z.object({
      id: z.string(),
      moveKey: z.string(),
      source: z.enum(['manual', 'rule']),
      assetId: z.string(),
      amount: decimal,
      status: z.enum(['prepared', 'sent']),
      owner: z.string().nullable(),
      venueNonce: z.string().nullable(),
      windowFrom: z.string().nullable(),
      windowTo: z.string().nullable(),
      preparedAt: z.string(),
      sentAt: z.string().nullable(),
    }),
  ),
  credits: z.array(
    z.object({
      key: z.string(),
      txHash: z.string(),
      amount: decimal,
      from: z.string(),
      status: z.enum(['pending', 'available']),
      held: z.boolean(),
      confirmations: z.number().int(),
      required: z.number().int(),
      seenAt: z.string(),
      availableAt: z.string().nullable(),
    }),
  ),
  rule: z
    .object({
      id: z.string(),
      weekday: z.enum(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']),
      assetId: z.string(),
      cap: decimal,
      lastRunAt: z.string().nullable(),
      nextRunAt: z.string(),
    })
    .nullable(),
});
export type PayYourselfSummary = z.infer<typeof payYourselfSummarySchema>;
export type PayInCredit = PayYourselfSummary['credits'][number];
export type PayMove = PayYourselfSummary['moves'][number];

export function onItsWay(credits: readonly PayInCredit[]): PayInCredit[] {
  return credits.filter((c) => c.status === 'pending');
}

export function creditFor(credits: readonly PayInCredit[], txHash: string | undefined): PayInCredit | null {
  if (!txHash) return null;
  return credits.find((c) => c.txHash === txHash.toLowerCase()) ?? null;
}
