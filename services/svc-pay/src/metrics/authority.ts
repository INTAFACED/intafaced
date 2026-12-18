import { PayError } from '../payment-service.js';
import { assertMerchantAreaAccess, type MerchantAreaFence } from '../merchant-ownership.js';
import type { PayService } from '../payment-service.js';
import type { PermissionArea } from '../submerchants.js';
import { roleHasPermission, type MerchantRole } from '../merchant-ops/roles.js';
import { merchantNotFound } from './errors.js';

export type TeamRoleLookup = (userId: string, merchantId: string) => Promise<MerchantRole | null>;

const METRICS_AREAS: readonly PermissionArea[] = ['payment', 'settlement'];

export interface MerchantMetricsAuthority {
  assertCanRead(principalUserId: string | undefined, merchantId: string): Promise<void>;
}

export function createMerchantMetricsAuthority(
  pay: Pick<PayService, 'getMerchant' | 'getMerchantByUserId'>,
  trees: MerchantAreaFence | null,
  teamRole?: TeamRoleLookup,
): MerchantMetricsAuthority {
  return {
    async assertCanRead(principalUserId, merchantId) {
      try {
        for (const area of METRICS_AREAS) await assertMerchantAreaAccess(pay, principalUserId, merchantId, area, trees);
      } catch (err) {
        if (err instanceof PayError && (err.code === 'pay.merchant_not_found' || err.code === 'pay.merchant_forbidden')) {
          const role = principalUserId && teamRole ? await teamRole(principalUserId, merchantId) : null;
          if (role && role !== 'owner' && roleHasPermission(role, 'payments.read') && roleHasPermission(role, 'settlements.read')) return;
          throw merchantNotFound();
        }
        throw err;
      }
    },
  };
}
