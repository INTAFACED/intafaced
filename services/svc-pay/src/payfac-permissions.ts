import {
  PERMISSION_AREAS,
  SubMerchantError,
  type PermissionArea,
  type PermissionChangeInput,
  type PermissionEventRecord,
  type PermissionGrantRecord,
} from './submerchants.js';
import type { MerchantAreaFence } from './merchant-ownership.js';

const MONEY_PERMISSION_AREAS = [
  'payment',
  'payment.refund',
  'settlement',
  'settlement.payout',
] as const satisfies readonly PermissionArea[];

export type MoneyPermissionArea = (typeof MONEY_PERMISSION_AREAS)[number];

const SHIPPED_PAYFAC_AREA_COUNT = 11;

type _ShippedAreaCount = (typeof PERMISSION_AREAS)['length'];
const _pinShippedCount: _ShippedAreaCount extends typeof SHIPPED_PAYFAC_AREA_COUNT ? typeof SHIPPED_PAYFAC_AREA_COUNT : never =
  SHIPPED_PAYFAC_AREA_COUNT;
const _pinNotInventedFourteenth: _ShippedAreaCount extends 14 ? never : true = true;
const _pinNoUnderwritingArea: 'underwriting' extends PermissionArea ? never : true = true;
void _pinShippedCount;
void _pinNotInventedFourteenth;
void _pinNoUnderwritingArea;

const PAYFAC_SURFACE_AREAS = {
  'rest.payments.read': 'payment',
  'rest.payments.list': 'payment',
  'rest.payments.create': 'payment',
  'rest.payments.authorize': 'payment',
  'rest.payments.capture': 'payment',
  'rest.payments.refund': 'payment.refund',
  'rest.payment-links.create': 'payment.link',
  'rest.payment-links.list': 'payment.link',
  'rest.payment-links.get': 'payment.link',
  'rest.payment-links.deactivate': 'payment.link',
  'rest.balances.read': 'merchant.profile',
  'rest.webhooks.write': 'webhook',
  'rest.webhooks.read': 'webhook',
  'rest.permissions.grant': 'permission',
  'rest.permissions.revoke': 'permission',
  'rest.permissions.list': 'permission',
  'rest.permissions.history': 'permission',
  'trpc.merchant.setPayoutDestination': 'settlement.payout',
  'trpc.merchant.submitKyb': 'kyb',
  'trpc.merchant.decideKybStub': 'kyb',
  'trpc.merchant.profile': 'checkout.profile',
  'trpc.merchant.checkoutSettings.get': 'checkout.profile',
  'trpc.merchant.createLink': 'payment.link',
  'trpc.merchant.listLinks': 'payment.link',
  'trpc.merchant.getLink': 'payment.link',
  'trpc.merchant.deactivateLink': 'payment.link',
  'trpc.merchant.balances': 'merchant.profile',
  'trpc.merchant.payoutDestinations.add': 'settlement.payout',
  'trpc.merchant.payoutDestinations.cancelHold': 'settlement.payout',
  'trpc.merchant.payoutDestinations.list': 'settlement.payout',
  'trpc.merchant.payoutDestinations.setDefault': 'settlement.payout',
  'trpc.merchant.payoutDestinations.remove': 'settlement.payout',
  'trpc.payment.create': 'payment',
  'trpc.fraud.enqueueReview': 'payment',
  'trpc.fraud.getDispute': 'payment',
  'trpc.payment.authorize': 'payment',
  'trpc.payment.capture': 'payment',
  'trpc.payment.refund': 'payment.refund',
  'trpc.payment.get': 'payment',
  'trpc.payment.list': 'payment',
  'trpc.payment.history': 'payment',
  'trpc.payment.refunds.list': 'payment',
  'trpc.payment.refunds.get': 'payment',
  'trpc.settlement.run': 'settlement',
  'trpc.settlement.payout': 'settlement.payout',
  'trpc.settlement.get': 'settlement',
  'trpc.settlement.list': 'settlement',
  'trpc.settlement.lifecycle': 'settlement',
  'trpc.settlement.release': 'settlement',
} as const satisfies Record<string, PermissionArea>;

export type PayfacSurface = keyof typeof PAYFAC_SURFACE_AREAS;

export interface PayfacPermissionPort extends MerchantAreaFence {
  grantPermission(input: PermissionChangeInput): Promise<PermissionEventRecord>;
  revokePermission(input: PermissionChangeInput): Promise<PermissionEventRecord>;
  listPermissions(actorMerchantId: string, subjectMerchantId: string, limit?: number): Promise<PermissionGrantRecord[]>;
  permissionHistory(actorMerchantId: string, subjectMerchantId: string, limit?: number): Promise<PermissionEventRecord[]>;
}

export function isPayfacPermissionPort(value: unknown): value is PayfacPermissionPort {
  if (!value || typeof value !== 'object') return false;
  const v = value as PayfacPermissionPort;
  return (
    typeof v.assertHolds === 'function' &&
    typeof v.grantPermission === 'function' &&
    typeof v.revokePermission === 'function' &&
    typeof v.listPermissions === 'function' &&
    typeof v.permissionHistory === 'function'
  );
}

export function areaForSurface(surface: PayfacSurface): PermissionArea {
  return PAYFAC_SURFACE_AREAS[surface];
}

export async function resolveActorMerchantId(
  pay: { getMerchantByUserId(userId: string): Promise<{ id: string } | null> },
  principalUserId: string | undefined,
): Promise<string> {
  if (!principalUserId) {
    throw new SubMerchantError(
      'This account is not a merchant, so it holds no position in any sub-merchant tree.',
      'pay.submerchant_not_onboarded',
    );
  }
  const actor = await pay.getMerchantByUserId(principalUserId);
  if (!actor) {
    throw new SubMerchantError(
      'This account is not a merchant, so it holds no position in any sub-merchant tree.',
      'pay.submerchant_not_onboarded',
    );
  }
  return actor.id;
}
