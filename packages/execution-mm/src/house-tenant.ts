import { type VenueKind } from '@intafaced/venue-adapter';
import { isExternalVenueKind } from './market-making.js';

export type HouseTenantRefuseReason = 'internal_matching_book' | 'invalid_venue';

export interface HouseTenantTarget {
  readonly venueId: string;
  readonly kind: VenueKind;
}

export interface HouseTenantRefusal {
  readonly ok: false;
  readonly reason: HouseTenantRefuseReason;
  readonly venueId: string;
  readonly kind: VenueKind;
  readonly detail: string;
}

export interface HouseTenantExternalOk {
  readonly ok: true;
  readonly venueId: string;
  readonly kind: VenueKind;
}

export type HouseTenantPinResult = HouseTenantExternalOk | HouseTenantRefusal;

const INTERNAL_BOOK_DETAIL =
  'D26-P0-01 Q1 EXTERNAL-ONLY — house tenant may not point at our matching book; internal-venue half stays blocked until a later owner ruling';

const INVALID_VENUE_DETAIL = 'external venue id must be a non-empty opaque string — no venue list is invented';

export function pinHouseTenantTarget(target: HouseTenantTarget): HouseTenantPinResult {
  if (!isExternalVenueKind(target.kind)) {
    return {
      ok: false,
      reason: 'internal_matching_book',
      venueId: target.venueId,
      kind: target.kind,
      detail: INTERNAL_BOOK_DETAIL,
    };
  }
  const venueId = target.venueId.trim();
  if (venueId.length === 0) {
    return {
      ok: false,
      reason: 'invalid_venue',
      venueId: target.venueId,
      kind: target.kind,
      detail: INVALID_VENUE_DETAIL,
    };
  }
  return { ok: true, venueId, kind: target.kind };
}

export function refuseHouseTenantInternalBook(detail?: string): HouseTenantRefusal {
  return {
    ok: false,
    reason: 'internal_matching_book',
    venueId: 'matching',
    kind: 'internal',
    detail: detail ?? INTERNAL_BOOK_DETAIL,
  };
}
