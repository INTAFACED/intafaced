// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { attachPendingLock, attachWhenLocked, pendingLocks } from './contract-escrow-lock';
import { contractFigure } from './contract-escrow-units';
import { parseReceipt } from '../../protocol';

const lockHash = '0xlock';

describe('attachWhenLocked', () => {
  it('a reverted lock (status 0x0) is not attached and says it reverted', async () => {
    const attach = vi.fn(async () => ({ ok: true as const }));
    const outcome = await attachWhenLocked({
      readReceipt: async () => parseReceipt({ status: '0x0' }),
      lockHash,
      attach,
      timeoutMs: 1_000,
    });
    expect(outcome).toEqual({ kind: 'reverted' });
    expect(attach).not.toHaveBeenCalled();
  });

  it('a lock with no receipt before the timeout is not attached and stays pending', async () => {
    const attach = vi.fn(async () => ({ ok: true as const }));
    const outcome = await attachWhenLocked({ readReceipt: async () => null, lockHash, attach, timeoutMs: 600 });
    expect(outcome).toEqual({ kind: 'pending' });
    expect(attach).not.toHaveBeenCalled();
  });

  it('a mined lock (status 0x1) is attached', async () => {
    const attach = vi.fn(async () => ({ ok: true as const }));
    const outcome = await attachWhenLocked({
      readReceipt: async () => parseReceipt({ status: '0x1', blockNumber: '0x5' }),
      lockHash,
      attach,
      timeoutMs: 1_000,
    });
    expect(outcome).toEqual({ kind: 'attached' });
    expect(attach).toHaveBeenCalledTimes(1);
  });

  it('a mined lock the order refuses carries the order’s own reason', async () => {
    const attach = vi.fn(async () => ({ ok: false as const, code: 'p2p.deal_not_locked', message: 'the deal is not locked' }));
    const outcome = await attachWhenLocked({
      readReceipt: async () => parseReceipt({ status: '0x1' }),
      lockHash,
      attach,
      timeoutMs: 1_000,
    });
    expect(outcome).toEqual({ kind: 'refused', message: 'the deal is not locked' });
  });
});

describe('the lock this browser keeps', () => {
  // Catches: one refusal making the app forget which deal the seller's coins are in, when the order never recorded it.
  it('is kept after a refusal or no receipt, and forgotten only once the order holds the deal', async () => {
    const lock = { dealId: '7', lockHash };
    const after = async (
      status: '0x0' | '0x1' | null,
      attached: { ok: true } | { ok: false; message: string },
      state: 'open' | 'locked' | null = 'open',
    ) => {
      pendingLocks.write('order', lock);
      await attachPendingLock('order', lock, {
        readReceipt: async () => (status === null ? null : parseReceipt({ status })),
        attach: async () => attached,
        readState: async () => state,
        timeoutMs: 600,
      });
      return pendingLocks.read('order');
    };
    expect(await after('0x1', { ok: false, message: 'too late' })).toEqual(lock);
    expect(await after(null, { ok: true })).toEqual(lock);
    expect(await after('0x1', { ok: true })).toBeNull();
    expect(await after('0x0', { ok: true })).toEqual({ dealId: '7', lockHash: null });
    expect(await after('0x0', { ok: false, message: 'too late' }, 'locked')).toEqual(lock);
    expect(await after('0x0', { ok: true }, null)).toEqual(lock);
    expect(await after(null, { ok: true }, 'locked')).toBeNull();
  });

  // Catches: a lock approved after the page closed or timed out leaving the seller asked to fund, and lock, a second deal.
  it('with no lock transaction known, is settled by what the contract holds', async () => {
    const lock = { dealId: '7', lockHash: null };
    const attach = vi.fn(async () => ({ ok: true as const }));
    const settle = (state: 'open' | 'locked' | null) => {
      expect(pendingLocks.write('order', lock)).toBe(true);
      return attachPendingLock('order', lock, { readReceipt: async () => null, readState: async () => state, attach });
    };
    expect(await settle('open')).toEqual({ kind: 'open' });
    expect(await settle(null)).toEqual({ kind: 'pending' });
    expect(attach).not.toHaveBeenCalled();
    expect(pendingLocks.read('order')).toEqual(lock);
    expect(await settle('locked')).toEqual({ kind: 'attached' });
    expect(pendingLocks.read('order')).toBeNull();
  });
});

describe('contract escrow figures', () => {
  // Catches: the deal's base units shown raw as the held amount and in the wallet's approval (10 USDT read as 10000000); types see two strings either way.
  it('shows what the contract holds in the order’s own units, and nothing it cannot prove', () => {
    const order = (amount: string, units: string) => ({ amount, contract: { units } });
    expect(contractFigure('10000000', order('10', '10000000'))).toBe('10');
    expect(contractFigure('0', order('10', '10000000'))).toBe('0');
    expect(contractFigure('20500000', order('20.500000000000000000', '20500000'))).toBe('20.5');
    expect(contractFigure('1', order('20.5', '20500000'))).toBe('0.000001');
    expect(contractFigure('10000000', order('10', '7'))).toBeNull();
    expect(contractFigure('10000000', { amount: '10', contract: null })).toBeNull();
  });
});
