import { describe, expect, it, vi } from 'vitest';
import { createEdgeContext } from '@intafaced/contracts';
import { createMarketRouter } from './router.js';
import { VendorService } from './vendor-service.js';

// This file proves the blank-list refusal. Since OWNER 258 (1) a dev or test process with no env list screens with
// the owner's unsigned rows (packages/config screening.ts), so the file keeps them out to stay on the blank list.
process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

/**
 * REACHABILITY, NOT SHAPE.
 *
 * These tests never construct a `Context` literal. They sign a real principal
 * header the way svc-edge does and go in through `createEdgeContext`, because a
 * hand-built context proves the resolver's types and nothing about whether an
 * unsigned or absent header would have been accepted.
 *
 * Every refusal asserts TWO things: the code the caller receives, and that the
 * service was never called. A guard that throws after the work has happened is
 * not a guard.
 */

const SECRET = 'a-market-mount-test-edge-secret-long';
const USER = '11111111-1111-4111-8111-111111111111';
const VENDOR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-market' });

const anonymous = () => edgeContext({ headers: { 'x-intafaced-region': 'DE' }, id: 'req-anon' });

const vendorRow = {
  id: VENDOR,
  userId: USER,
  displayName: 'Acme',
  description: 'I sell things',
  status: 'applied' as const,
  createdAt: '2026-08-08T10:00:00.000Z',
  updatedAt: '2026-08-08T10:00:00.000Z',
};

const slotRow = {
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  vendorId: VENDOR,
  ref: 'listing-1',
  claimedAt: '2026-08-08T10:00:00.000Z',
  releasedAt: null,
};

/** No `userId`, no `status`, no tier — see `PublicVendorProfile` for each omission. */
const publicRow = {
  id: VENDOR,
  displayName: 'Acme',
  description: 'I sell things',
  createdAt: '2026-08-08T10:00:00.000Z',
};

function stubVendors(overrides: Partial<VendorService> = {}): VendorService {
  return {
    applyAsVendor: vi.fn(async () => vendorRow),
    myVendor: vi.fn(async () => null),
    listApplications: vi.fn(async () => []),
    vet: vi.fn(async () => ({ changed: true, vendor: { ...vendorRow, status: 'approved' as const }, event: null })),
    history: vi.fn(async () => []),
    claimSlot: vi.fn(async () => ({ claimed: true, slot: slotRow })),
    releaseSlot: vi.fn(async () => ({ released: true })),
    slotStatus: vi.fn(async () => ({
      vendorId: VENDOR,
      status: 'approved' as const,
      tier: 'Operator',
      capacity: 3,
      held: 1,
      usable: 1,
      slots: [slotRow],
    })),
    publicProfile: vi.fn(async () => publicRow),
    listedVendors: vi.fn(async () => [publicRow]),
    listingEligibility: vi.fn(async () => ({ vendorId: VENDOR, listed: true })),
    ...overrides,
  } as VendorService;
}

/**
 * STAGE 3 — THE PUBLIC HALF.
 *
 * Every other suite in this file asserts that something is REFUSED. These assert
 * the opposite and it is just as load-bearing: a marketplace nobody can look at
 * without an account is not a marketplace, and `publicProcedure` is only public
 * if an anonymous context genuinely reaches the resolver.
 */
describe('svc-market mount — the public marketplace', () => {
  it('serves the paged directory with its resume cursor to a caller with no token at all', async () => {
    const vendors = stubVendors({
      listedVendorsPage: vi.fn(async () => ({ vendors: [{ ...publicRow, userId: USER }], nextCursor: VENDOR })),
    } as Partial<VendorService>);
    const caller = createMarketRouter(vendors).createCaller(anonymous());
    await expect(caller.listedPage({ limit: 2, cursor: VENDOR })).resolves.toEqual({ vendors: [publicRow], nextCursor: VENDOR });
    expect(vendors.listedVendorsPage).toHaveBeenCalledWith({ limit: 2, cursor: VENDOR, signal: undefined });
    await expect(caller.listedPage({ limit: 2, cursor: 'not-a-cursor' })).rejects.toThrow();
  });
});
