import { PayError, type PayService } from './payment-service.js';
import { logIsolationDenial } from './isolation-log.js';
import { SubMerchantError, type PermissionArea } from './submerchants.js';

export interface MerchantOwnerLookup {
  getMerchant(merchantId: string): Promise<{ userId: string }>;
}

export async function assertMerchantOwnership(
  pay: MerchantOwnerLookup,
  principalUserId: string | undefined,
  merchantId: string,
): Promise<void> {
  const merchant = await lookupMerchant(pay, merchantId);

  if (merchant === null) {
    logIsolationDenial({ reason: 'absent', merchantId, ...(principalUserId === undefined ? {} : { principalUserId }) });
    throw merchantNotFound(merchantId);
  }
  if (principalUserId === undefined || merchant.userId !== principalUserId) {
    logIsolationDenial({
      reason: principalUserId === undefined ? 'anonymous' : 'not_owner',
      merchantId,
      ...(principalUserId === undefined ? {} : { principalUserId }),
    });
    throw merchantNotFound(merchantId);
  }
}

export function merchantNotFound(merchantId: string): PayError {
  return new PayError(`Merchant ${merchantId} not found`, 'pay.merchant_not_found');
}

export async function refuseAsMissing<T>(check: Promise<T>, missing: () => PayError): Promise<T> {
  try {
    return await check;
  } catch (err) {
    if (err instanceof PayError && err.code === 'pay.merchant_not_found') throw missing();
    throw err;
  }
}

async function lookupMerchant<T>(pay: { getMerchant(merchantId: string): Promise<T> }, merchantId: string): Promise<T | null> {
  try {
    return await pay.getMerchant(merchantId);
  } catch (err) {
    if (err instanceof PayError && err.code === 'pay.merchant_not_found') return null;
    throw err;
  }
}

export interface MerchantAreaFence {
  assertHolds(actorMerchantId: string, subjectMerchantId: string, area: PermissionArea): Promise<void>;
}

export async function assertMerchantAreaAccess(
  pay: Pick<PayService, 'getMerchant' | 'getMerchantByUserId'>,
  principalUserId: string | undefined,
  merchantId: string,
  area: PermissionArea,
  trees: MerchantAreaFence | null | undefined,
): Promise<void> {
  const merchant = await lookupMerchant(pay, merchantId);

  const deny = (reason: 'absent' | 'anonymous' | 'not_owner' | 'no_actor_merchant' | 'out_of_scope', actorMerchantId?: string): never => {
    logIsolationDenial({
      reason,
      merchantId,
      area,
      ...(principalUserId === undefined ? {} : { principalUserId }),
      ...(actorMerchantId === undefined ? {} : { actorMerchantId }),
    });
    throw merchantNotFound(merchantId);
  };

  if (principalUserId === undefined) return deny(merchant === null ? 'absent' : 'anonymous');

  if (merchant !== null && merchant.userId === principalUserId) return;

  if (!trees) return deny(merchant === null ? 'absent' : 'not_owner');

  const actor = await pay.getMerchantByUserId(principalUserId);
  if (!actor) return deny(merchant === null ? 'absent' : 'no_actor_merchant');

  try {
    await trees.assertHolds(actor.id, merchantId, area);
  } catch (err) {
    if (err instanceof SubMerchantError) {
      if (merchant !== null && err.code === 'pay.submerchant_permission_denied') {
        throw new PayError(`Merchant holds no "${area}" permission over this merchant`, 'pay.submerchant_permission_denied', { area });
      }
      return deny(merchant === null ? 'absent' : 'out_of_scope', actor.id);
    }
    throw err;
  }
  if (merchant === null) return deny('absent', actor.id);
}
