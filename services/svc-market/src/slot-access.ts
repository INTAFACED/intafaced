import type { VendorStatus } from './vendor-service.js';

export interface SlotEntitlement {
  status: VendorStatus;
  capacity: number;
}

export interface SlotRequest {
  open: number;
}

export type SlotDecision =
  | { allowed: true }
  | {
      allowed: false;
      code: 'market.vendor_not_approved' | 'market.stake_required' | 'market.slots_exhausted' | 'market.stake_unavailable';
      reason: string;
    };

function ownerSlotCapacitySet(capacity: unknown): capacity is number {
  return typeof capacity === 'number' && Number.isInteger(capacity) && capacity >= 0;
}

export function decideVendorSlot(entitlement: SlotEntitlement, request: SlotRequest): SlotDecision {
  if (entitlement.status !== 'approved') {
    return {
      allowed: false,
      code: 'market.vendor_not_approved',
      reason: 'Only an approved vendor may hold a listing slot.',
    };
  }

  if (!ownerSlotCapacitySet(entitlement.capacity)) {
    return {
      allowed: false,
      code: 'market.stake_unavailable',
      reason: 'Owner stake/slot magnitudes are unset — refuse rather than invent a slot count.',
    };
  }

  if (entitlement.capacity <= 0) {
    return {
      allowed: false,
      code: 'market.stake_required',
      reason: 'Listing slots are open to stakers. Stake IFC to earn a slot.',
    };
  }

  if (request.open >= entitlement.capacity) {
    return {
      allowed: false,
      code: 'market.slots_exhausted',
      reason: 'Every slot your stake tier entitles you to is already in use. Release one, or stake for a higher tier.',
    };
  }

  return { allowed: true };
}

export function usableSlots(entitlement: SlotEntitlement, request: SlotRequest): number {
  if (entitlement.status !== 'approved') return 0;
  if (!ownerSlotCapacitySet(entitlement.capacity)) return 0;
  return Math.max(0, Math.min(request.open, entitlement.capacity));
}
