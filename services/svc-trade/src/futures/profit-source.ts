import { accountKey, formatAmount, recipes, type AccountKind, type AccountRef, type Amount, type Balance } from '@intafaced/ledger-client';
import { logRefusalSpec } from '../refusal-spec-log.js';

const OWNER_TYPES = ['user', 'subaccount', 'house', 'module', 'treasury'] as const;
type OwnerType = (typeof OWNER_TYPES)[number];

const KINDS = ['available', 'hold', 'escrow', 'stake', 'collateral'] as const;

export class ProfitSourceConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProfitSourceConfigError';
  }
}

export function parseAccountRef(raw: string, assetId: string): AccountRef {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '') {
    throw new ProfitSourceConfigError('empty account reference');
  }
  const parts = trimmed.split(':').map((p) => p.trim());
  if (parts.some((p) => p === '')) {
    throw new ProfitSourceConfigError(`"${raw}" has an empty segment — expected ownerType:ownerId:kind[:purpose]`);
  }
  if (parts.length < 3) {
    throw new ProfitSourceConfigError(`"${raw}" is not ownerType:ownerId:kind[:purpose]`);
  }

  const ownerType = parts[0] as OwnerType;
  if (!OWNER_TYPES.includes(ownerType)) {
    throw new ProfitSourceConfigError(`"${parts[0]}" is not a ledger owner type (${OWNER_TYPES.join(', ')})`);
  }

  let kindIndex = -1;
  for (let i = parts.length - 1; i >= 1; i -= 1) {
    if ((KINDS as readonly string[]).includes(parts[i]!)) {
      kindIndex = i;
      break;
    }
  }
  if (kindIndex < 2) {
    throw new ProfitSourceConfigError(`"${raw}" names no account kind (${KINDS.join(', ')}) after the owner id`);
  }
  if (parts.length - kindIndex > 2) {
    throw new ProfitSourceConfigError(`"${raw}" has more than one segment after the kind — a purpose is a single segment`);
  }

  const ownerId = parts.slice(1, kindIndex).join(':');
  const kind = parts[kindIndex] as AccountKind;
  const purpose = parts[kindIndex + 1];

  return purpose === undefined ? { ownerType, ownerId, assetId, kind } : { ownerType, ownerId, assetId, kind, purpose };
}

export function formatAccountRef(ref: AccountRef): string {
  const base = `${ref.ownerType}:${ref.ownerId}:${ref.kind}`;
  return ref.purpose ? `${base}:${ref.purpose}` : base;
}

export function recipeProfitFundingAccount(assetId: string): AccountRef {
  const probe = recipes.futuresRealizeProfit({
    positionId: '00000000-0000-4000-8000-000000000000',
    userId: '00000000-0000-4000-8000-000000000000',
    assetId,
    amount: 1n,
    profitId: 'probe',
  });
  const credit = probe.entries.find((e) => e.direction === 'credit');
  if (!credit) {
    throw new ProfitSourceConfigError('futuresRealizeProfit has no credit leg — cannot determine what funds a profit payout');
  }
  return credit.account;
}

export interface ProfitSource {
  accountFor(assetId: string): AccountRef;
  readonly configured: string;
}

export const PROFIT_SOURCE_UNCONFIGURED =
  'Futures profit payouts are not available yet: TRADE_FUTURES_PROFIT_SOURCE is not set, so no account has been named to fund realised profit. There is no safe default — a fee pot is not a risk budget. Naming that account is an owner decision.';

export function profitSourceFromConfig(raw: string | undefined): ProfitSource {
  const configured = (raw ?? '').trim();
  if (configured === '') {
    logRefusalSpec('ProfitSourceConfigError');
    throw new ProfitSourceConfigError(PROFIT_SOURCE_UNCONFIGURED);
  }

  const probe = parseAccountRef(configured, '__probe__');
  const recipeAccount = recipeProfitFundingAccount('__probe__');

  if (accountKey(probe) !== accountKey(recipeAccount)) {
    logRefusalSpec('ProfitSourceConfigError');
    throw new ProfitSourceConfigError(
      `TRADE_FUTURES_PROFIT_SOURCE names ${formatAccountRef(probe)}, but recipes.futuresRealizeProfit draws from ` +
        `${formatAccountRef(recipeAccount)}. Bounding one account while debiting another is not a bound. Paying from a ` +
        'different account needs a ledger recipe change, which this service will not do on its own.',
    );
  }

  return {
    configured,
    accountFor: (assetId) => parseAccountRef(configured, assetId),
  };
}

export function optionalProfitSourceFromConfig(raw: string | undefined): ProfitSource | null {
  if ((raw ?? '').trim() === '') return null;
  return profitSourceFromConfig(raw);
}

export interface BoundCheck {
  readonly ok: boolean;
  readonly account: AccountRef;
  readonly available: Amount;
  readonly reason?: string;
}

export async function checkProfitBound(input: {
  source: ProfitSource;
  assetId: string;
  amount: Amount;
  balance: (ref: AccountRef) => Promise<Balance>;
}): Promise<BoundCheck> {
  const account = input.source.accountFor(input.assetId);
  const { amount: available } = await input.balance(account);
  if (input.amount > available) {
    return {
      ok: false,
      account,
      available,
      reason:
        `profit source ${formatAccountRef(account)} holds ${formatAmount(available)} ${input.assetId} and this close would ` +
        `pay ${formatAmount(input.amount)} — refusing rather than overdrawing it`,
    };
  }
  return { ok: true, account, available };
}
