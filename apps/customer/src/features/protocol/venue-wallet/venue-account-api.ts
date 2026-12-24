import {
  venueBalancesSchema,
  venueDepositRoutesSchema,
  venueDepositsSchema,
  venuePreparedSchema,
  venueStatusSchema,
  venueSubmittedSchema,
  venueWithdrawalReadSchema,
  venueWithdrawalsSchema,
  venueWithdrawalTermsSchema,
  type VenueDepositRoute,
  type VenueListedWithdrawal,
  type VenuePrepared,
  type VenueStatus,
} from '@intafaced/contracts/protocol-venue-account';
import type { VenueWithdrawalAsset } from '@intafaced/contracts/trade-venue-door';
import type { ApiClient, ApiResult, RefusalReason } from '../../../shared/api';
import { accountHeard, ofStandingAccount } from '../../../shared/account-stands';
import { notePractice } from '../../../shared/practice';
import type { Resource } from '../../../shared/resource';

export * from '@intafaced/contracts/protocol-venue-account';

/**
 * External: The venue sends the EIP-712 domain without declaring it; the wallet sheet refuses a domain it cannot see declared.
 */
const DOMAIN_FIELDS = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
  { name: 'salt', type: 'bytes32' },
] as const;
export function withDomainTypes(typed: VenuePrepared['prepared']['typedData']) {
  const declared = DOMAIN_FIELDS.filter((field) => typed.domain[field.name] !== undefined).map((field) => ({ ...field }));
  return { ...typed, types: { EIP712Domain: declared, ...typed.types } };
}

const SHARED_WITHDRAWALS_TTL_MS = 2_000;
interface SharedWithdrawalsEntry {
  inFlight: Promise<ApiResult<{ asOf: string; value: readonly VenueListedWithdrawal[] }>> | null;
  data: { venueId?: string; account?: string | undefined; asOf: string; value: readonly VenueListedWithdrawal[] } | null;
  at: number;
}
const sharedWithdrawals = new WeakMap<ApiClient, Map<string, SharedWithdrawalsEntry>>();

function awaitWithSignal<T>(flight: Promise<ApiResult<T>>, signal?: AbortSignal): Promise<ApiResult<T>> {
  if (!signal) return flight;
  if (signal.aborted) return Promise.resolve({ ok: false, reason: 'aborted', message: 'Request cancelled.' });
  return new Promise((resolve) => {
    const onAbort = () => resolve({ ok: false, reason: 'aborted', message: 'Request cancelled.' });
    signal.addEventListener('abort', onAbort, { once: true });
    void flight.then((result) => {
      signal.removeEventListener('abort', onAbort);
      if (!signal.aborted) resolve(result);
    });
  });
}

export function forgetSharedWithdrawals(api: ApiClient): void {
  sharedWithdrawals.delete(api);
}

export function readSharedWithdrawals(
  api: ApiClient,
  owner: string,
  signal?: AbortSignal,
): Promise<ApiResult<{ asOf: string; value: readonly VenueListedWithdrawal[] }>> {
  const key = owner.trim().toLowerCase();
  let byOwner = sharedWithdrawals.get(api);
  if (!byOwner) {
    byOwner = new Map();
    sharedWithdrawals.set(api, byOwner);
  }
  const entry = byOwner.get(key);
  if (entry?.data && Date.now() - entry.at < SHARED_WITHDRAWALS_TTL_MS && accountHeard(owner, entry.data) === 'now') {
    return Promise.resolve({ ok: true, data: entry.data });
  }
  if (entry?.inFlight) return awaitWithSignal(entry.inFlight, signal);
  const next: SharedWithdrawalsEntry = entry ?? { inFlight: null, data: null, at: 0 };
  const ask = () => api.rest('/venue/withdrawals', venueWithdrawalsSchema, { query: { owner } });
  const flight = ofStandingAccount(owner, ask).then((result) => {
    if (next.inFlight === flight) next.inFlight = null;
    if (result.ok && sharedWithdrawals.get(api)?.get(key) === next) {
      next.data = result.data;
      next.at = Date.now();
    }
    return result;
  });
  next.inFlight = flight;
  byOwner.set(key, next);
  return awaitWithSignal(flight, signal);
}

export function createVenueAccountApi(api: ApiClient) {
  return {
    status: (signal?: AbortSignal) => notePractice(api.rest('/venue/status', venueStatusSchema, { signal })),
    balances: (owner: string, signal?: AbortSignal) =>
      ofStandingAccount(owner, () => api.rest('/venue/balances', venueBalancesSchema, { query: { owner }, signal }), signal),
    deposits: (owner: string, signal?: AbortSignal) =>
      ofStandingAccount(owner, () => api.rest('/venue/deposits', venueDepositsSchema, { query: { owner }, signal }), signal),
    withdrawals: (owner: string, signal?: AbortSignal) => readSharedWithdrawals(api, owner, signal),
    withdrawal: (owner: string, nonce: string, signal?: AbortSignal) =>
      ofStandingAccount(
        owner,
        () => api.rest(`/venue/withdrawals/${encodeURIComponent(nonce)}`, venueWithdrawalReadSchema, { query: { owner }, signal }),
        signal,
      ),
    depositRoutes: (owner: string, signal?: AbortSignal) =>
      api.rest('/venue/deposit-routes', venueDepositRoutesSchema, { query: { owner }, signal }),
    withdrawalTerms: (owner: string, asset: string, signal?: AbortSignal) =>
      api.rest('/venue/withdrawal-terms', venueWithdrawalTermsSchema, { query: { owner, asset }, signal }),
    prepareWithdrawal: (input: {
      owner: string;
      asset: VenueWithdrawalAsset;
      amount: string;
      destination: string;
      withdrawalKey: string;
      stepUpApprovalId: string;
      route?: WithdrawalRoute;
    }) =>
      api.rest('/venue/prepare', venuePreparedSchema, {
        method: 'POST',
        body: {
          owner: input.owner,
          signer: { role: 'owner', address: input.owner },
          intent: {
            kind: 'withdraw',
            asset: input.asset,
            amount: input.amount,
            destination: input.destination,
            withdrawalKey: input.withdrawalKey,
            ...(input.route ? { route: input.route } : {}),
          },
          stepUpApprovalId: input.stepUpApprovalId,
        },
      }),
    submit: async (actionKey: string, signature: { digest: string; signature: string; signedBy: string }) => {
      forgetSharedWithdrawals(api);
      const result = await api.rest('/venue/submit', venueSubmittedSchema, { method: 'POST', body: { actionKey, signature } });
      forgetSharedWithdrawals(api);
      return result;
    },
  };
}
export type VenueAccountApi = ReturnType<typeof createVenueAccountApi>;

/** The fast way out the person confirmed, with the fees the review showed. The server refuses it once it is closed or costs more. */
export interface WithdrawalRoute {
  readonly chainId: number;
  readonly networkFee: string;
  readonly openingFee: string;
}

/**
 * External: Hyperliquid credits a deposit of USDC to its perpetual account and names that balance `USDC-PERP`; the coin the
 * trader sends is USDC. A par coin's `-PERP` collateral name reads as the coin itself, any other asset as it is.
 */
const SENT_AS_ITSELF: ReadonlySet<string> = new Set(['USDC', 'USDT', 'USD']);
export function depositCoin(route: Pick<VenueDepositRoute, 'asset'>): string {
  const code = route.asset.toUpperCase();
  const base = code.endsWith('-PERP') ? code.slice(0, -'-PERP'.length) : null;
  return base && SENT_AS_ITSELF.has(base) ? base : route.asset;
}

export function plainDecimal(value: string): string {
  if (!value.includes('.')) return value;
  const trimmed = value.replace(/0+$/, '').replace(/\.$/, '');
  return trimmed === '' || trimmed === '-' ? '0' : trimmed;
}

export function canonicalAmount(amount: string): string | null {
  const match = /^([0-9]+)(?:\.([0-9]+))?$/.exec(amount.trim());
  if (!match) return null;
  const whole = BigInt(match[1]!).toString();
  const frac = (match[2] ?? '').replace(/0+$/, '');
  return frac === '' ? whole : `${whole}.${frac}`;
}

export function scaledDecimal(value: string): bigint | null {
  const match = /^(-?)([0-9]+)(?:\.([0-9]{1,18}))?$/.exec(value.trim());
  if (!match) return null;
  const units = BigInt(match[2]!) * 10n ** 18n + BigInt((match[3] ?? '').padEnd(18, '0') || '0');
  return match[1] === '-' ? -units : units;
}

export function toTokenUnits(amount: string, decimals: number): bigint | null {
  const text = amount.trim();
  const match = /^([0-9]+)(?:\.([0-9]+))?$/.exec(text);
  if (!match) return null;
  const frac = match[2] ?? '';
  if (frac.length > decimals) return null;
  const units = BigInt(match[1]!) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0');
  return units > 0n ? units : null;
}

// External: Hyperliquid lists a withdrawal only once its bridge has paid, four to five minutes after the wallet signed; a read costs 20 of the 1,200 request weight an IP may spend a minute.
export const WITHDRAWAL_FOLLOW_MS = 600_000;
export const WITHDRAWAL_FOLLOW_EVERY_MS = 5_000;
// External: a fast withdrawal is there within seconds, and its arrival is read from the network it goes to, which costs none of that weight.
export const FAST_WITHDRAWAL_FOLLOW_EVERY_MS = 2_000;

export function venueWithdrawalKey(owner: string, askedAt: number): string {
  return `venue-withdraw:${owner.toLowerCase()}:${askedAt}`;
}

export function outcomeUnknown(reason: RefusalReason): boolean {
  return reason === 'unreachable' || reason === 'uncertain' || reason === 'aborted' || reason === 'invalid_response';
}

export type WithdrawalNext = 'retry' | 'new' | 'follow' | 'follow-then-retry';
export function withdrawalAfter(
  step:
    | { at: 'prepare'; failed: RefusalReason }
    | { at: 'sign'; signed: false }
    | { at: 'submit'; failed: RefusalReason }
    | { at: 'submit'; definite: boolean; accepted: boolean },
): WithdrawalNext {
  if (step.at === 'sign') return 'retry';
  if ('failed' in step) {
    if (!outcomeUnknown(step.failed)) return 'new';
    return step.at === 'prepare' ? 'retry' : 'follow-then-retry';
  }
  return step.definite && !step.accepted ? 'new' : 'follow';
}

export async function doorAtPress(
  resource: Resource<VenueStatus>,
  read: () => Promise<ApiResult<VenueStatus>>,
): Promise<VenueStatus | null> {
  if (resource.status === 'ready') return resource.data;
  const now = await read();
  return now.ok ? now.data : null;
}
