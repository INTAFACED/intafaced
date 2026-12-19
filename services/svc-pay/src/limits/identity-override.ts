import { accountLimitOverrideReadSchema } from '@intafaced/contracts/account-controls';
import { parseAmount, type Amount } from '@intafaced/ledger-client';
import { createIdentityGet, type IdentityReadOptions } from './identity-get.js';

export interface LimitOverride {
  readonly perTx: Amount | null;
  readonly rolling24h: Amount | null;
  readonly expiresAt: Date;
}

export type LimitOverrideOf = (userId: string, assetId: string) => Promise<LimitOverride | null>;

const OVERRIDE_ASSET_ID = /^[A-Z0-9]{1,16}$/;

export function createIdentityLimitOverrideClient(options: IdentityReadOptions & { now?: () => Date }): LimitOverrideOf {
  const get = createIdentityGet(options, 'identity limit override client');
  const now = options.now ?? (() => new Date());

  return async (userId, assetId) => {
    if (!OVERRIDE_ASSET_ID.test(assetId)) return null;
    const id = userId.toLowerCase();
    const body = await get(
      `/internal/limit-override/${encodeURIComponent(id)}?rail=withdrawal&assetId=${encodeURIComponent(assetId)}`,
      'limit override',
    );
    const parsed = accountLimitOverrideReadSchema.safeParse(body);
    if (!parsed.success) throw new Error('identity answered off the published limit override contract: limit override not read');
    const read = parsed.data;
    if (read.userId !== id || read.rail !== 'withdrawal' || read.assetId !== assetId) {
      throw new Error('identity answered for a different customer, rail or asset: limit override not read');
    }
    if (!read.override) return null;
    const expiresAt = new Date(read.override.expiresAt);
    if (expiresAt.getTime() <= now().getTime()) return null;
    return {
      perTx: read.override.perTx === null ? null : parseAmount(read.override.perTx),
      rolling24h: read.override.rolling24h === null ? null : parseAmount(read.override.rolling24h),
      expiresAt,
    };
  };
}
