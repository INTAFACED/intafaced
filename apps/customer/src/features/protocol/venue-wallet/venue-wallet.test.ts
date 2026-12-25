import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { mayWait } from '../../../shared/together';
import {
  canonicalAmount,
  createVenueAccountApi,
  forgetSharedWithdrawals,
  outcomeUnknown,
  plainDecimal,
  scaledDecimal,
  venueDepositsSchema,
  type VenueDeposit,
  toTokenUnits,
  venueWithdrawalKey,
  withDomainTypes,
  withdrawalAfter,
} from './venue-account-api';

describe('the venue account (J-wallet-09 #3, #5)', () => {
  // Leaving one screen must not cancel the other screen's shared history or leave a pending withdrawal out.
  it('keeps a shared withdrawal poll with deposits even if its first reader leaves', async () => {
    vi.useFakeTimers();
    try {
      const requests: string[][] = [];
      const asOf = '2026-01-01T00:00:00.000Z';
      const row = {
        askedAt: asOf,
        nonce: '1',
        asset: 'USDC',
        amount: '25.000001',
        destination: null,
        status: 'pending',
        fee: { known: false },
        networkFee: { known: false },
      };
      const body = (path: string) => ({ venueId: 'test', asOf, value: path.includes('/withdrawals') ? [row] : [] });
      const api = createApiClient({
        token: () => 'TEST',
        fetch: async (url) => {
          const parts = new URL(String(url), 'https://example.test').searchParams.getAll('ask');
          requests.push(parts.length ? parts : [String(url)]);
          return Response.json(parts.length ? { answers: parts.map((path) => ({ status: 200, body: body(path) })) } : body(String(url)));
        },
      });
      const venue = createVenueAccountApi(api);
      const first = new AbortController();
      mayWait(first.signal);
      const leaving = venue.withdrawals('owner', first.signal);
      const staying = venue.withdrawals('owner');
      const other = new AbortController();
      mayWait(other.signal);
      const deposits = venue.deposits('owner', other.signal);
      first.abort();
      await vi.advanceTimersByTimeAsync(30);
      expect(await leaving).toMatchObject({ ok: false, reason: 'aborted' });
      expect(await staying).toEqual({ ok: true, data: body('/withdrawals') });
      expect(await deposits).toEqual({ ok: true, data: body('/deposits') });
      expect(requests).toEqual([['/api/v1/venue/withdrawals?owner=owner', '/api/v1/venue/deposits?owner=owner']]);

      forgetSharedWithdrawals(api);
      const pressed = venue.withdrawals('owner', new AbortController().signal);
      await vi.advanceTimersByTimeAsync(0);
      expect(requests[1]).toEqual(['/api/v1/venue/withdrawals?owner=owner']);
      expect(await pressed).toEqual({ ok: true, data: body('/withdrawals') });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a withdrawal's key until the venue answers definitely, so a retry is never a second withdrawal", () => {
    expect(withdrawalAfter({ at: 'prepare', failed: 'unreachable' })).toBe('retry');
    expect(withdrawalAfter({ at: 'prepare', failed: 'uncertain' })).toBe('retry');
    expect(withdrawalAfter({ at: 'sign', signed: false })).toBe('retry');
    expect(withdrawalAfter({ at: 'submit', failed: 'unreachable' })).toBe('follow-then-retry');
    expect(withdrawalAfter({ at: 'submit', failed: 'aborted' })).toBe('follow-then-retry');
    expect(withdrawalAfter({ at: 'submit', definite: false, accepted: false })).toBe('follow');
    expect(withdrawalAfter({ at: 'submit', definite: true, accepted: true })).toBe('follow');
    expect(withdrawalAfter({ at: 'prepare', failed: 'error' })).toBe('new');
    expect(withdrawalAfter({ at: 'submit', failed: 'forbidden' })).toBe('new');
    expect(withdrawalAfter({ at: 'submit', definite: true, accepted: false })).toBe('new');
    expect(['unreachable', 'uncertain', 'aborted', 'invalid_response'].every((r) => outcomeUnknown(r as 'unreachable'))).toBe(true);
    expect(['error', 'unauthorized', 'forbidden', 'not_mounted', 'not_supported'].some((r) => outcomeUnknown(r as 'error'))).toBe(false);
  });

  it('amounts stay decimal strings: token units exactly, the canonical form svc-trade hashes, no trailing zeros shown', () => {
    expect(toTokenUnits('25', 6)).toBe(25_000_000n);
    expect(toTokenUnits('0.000001', 6)).toBe(1n);
    expect(toTokenUnits('0.0000001', 6)).toBeNull();
    expect(toTokenUnits('0', 6)).toBeNull();
    expect(toTokenUnits('-1', 6)).toBeNull();
    expect(toTokenUnits('1e3', 6)).toBeNull();
    expect(canonicalAmount('010.500')).toBe('10.5');
    expect(canonicalAmount('7.')).toBeNull();
    expect(plainDecimal('25.000000')).toBe('25');
    expect(plainDecimal('14.75')).toBe('14.75');
    expect(plainDecimal('0')).toBe('0');
    expect(scaledDecimal('25.000000000000000001')! - scaledDecimal('25')!).toBe(1n);
    expect(scaledDecimal('-1.5')).toBe(-1_500_000_000_000_000_000n);
    expect(scaledDecimal('1e3')).toBeNull();
  });

  it('one withdrawal is one business key: the owner and the moment it was asked, never a random id', () => {
    expect(venueWithdrawalKey('0xABCDEF0000000000000000000000000000000001', 1_762_678_800_000)).toBe(
      'venue-withdraw:0xabcdef0000000000000000000000000000000001:1762678800000',
    );
  });

  it('the venue payload gets its domain declared for the wallet, and nothing else changes', () => {
    const typed = {
      domain: { name: 'INTAFACED TEST venue simulator', version: '1', chainId: 84532 },
      types: { Action: [{ name: 'kind', type: 'string' }] },
      primaryType: 'Action',
      message: { kind: 'withdraw' },
    };
    expect(withDomainTypes(typed)).toEqual({
      ...typed,
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'version', type: 'string' },
          { name: 'chainId', type: 'uint256' },
        ],
        Action: typed.types.Action,
      },
    });
  });
});

describe('the venue deposit terms and list (J-dex-protocol-05 #1, #2)', () => {
  const row = (over: Partial<VenueDeposit>): VenueDeposit => ({
    depositRef: '84532:0x1:0',
    txHash: `0x${'a'.repeat(64)}`,
    asset: 'USDC',
    amount: '25',
    status: 'confirming',
    confirmations: 1,
    required: 3,
    reason: null,
    seenAt: '2026-11-11T12:00:00.000Z',
    explorerUrl: null,
    ...over,
  });

  it('a deposit read with an amount that is not a decimal string is refused, never read as money', () => {
    const answer = { venueId: 'v', asOf: '2026-11-11T12:00:00.000Z', value: [row({})] };
    expect(venueDepositsSchema.safeParse(answer).success).toBe(true);
    expect(venueDepositsSchema.safeParse({ ...answer, value: [{ ...row({}), amount: 25 }] }).success).toBe(false);
    for (const explorerUrl of ['javascript:alert(1)', 'http://x.test/tx/1', '//x.test/tx/1'])
      expect(venueDepositsSchema.safeParse({ ...answer, value: [row({ explorerUrl })] }).success, explorerUrl).toBe(false);
    expect(venueDepositsSchema.safeParse({ ...answer, value: [row({ explorerUrl: 'https://x.test/tx/1' })] }).success).toBe(true);
  });
});
