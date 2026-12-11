import { PayError } from './payment-service.js';
import { roleHasPermission } from './merchant-ops/roles.js';
import type { TeamRole } from './merchant-ops/roles.js';
import type { MerchantReadPermission, MerchantTeamRead } from './merchant-team-read.js';

export type MerchantReadAudience = 'owner' | TeamRole;

export async function allowMerchantRead(input: {
  ownerCheck: () => Promise<void>;
  team: MerchantTeamRead | null | undefined;
  userId: string | undefined;
  merchantId: string;
  permission: MerchantReadPermission;
}): Promise<MerchantReadAudience> {
  try {
    await input.ownerCheck();
    return 'owner';
  } catch (err) {
    if (!(err instanceof PayError) || err.code !== 'pay.merchant_not_found') throw err;
    const role = input.team ? await input.team.activeRole(input.userId, input.merchantId) : null;
    if (!role || !roleHasPermission(role, input.permission)) throw err;
    return role;
  }
}
