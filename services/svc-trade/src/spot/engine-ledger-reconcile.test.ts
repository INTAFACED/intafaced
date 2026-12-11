import { describe, expect, it, vi } from 'vitest';
import { POST_IN_FLIGHT_BOUND_SECONDS } from '@intafaced/ledger-client';
import { mapOrderStatusToCounterpartState, runEngineLedgerReconcileTick } from './engine-ledger-reconcile.js';

const MARKET = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER = '11111111-1111-4111-8111-111111111111';


describe('mapOrderStatusToCounterpartState', () => {
  it('maps trade six-status enum to matching three-state wire', () => {
    expect(mapOrderStatusToCounterpartState('pending')).toBe('pending');
    expect(mapOrderStatusToCounterpartState('open')).toBe('open');
    expect(mapOrderStatusToCounterpartState('recovery_required')).toBe('open');
    expect(mapOrderStatusToCounterpartState('hold_unknown')).toBe('open');
    expect(mapOrderStatusToCounterpartState('filled')).toBe('terminal');
    expect(mapOrderStatusToCounterpartState('cancelled')).toBe('terminal');
    expect(mapOrderStatusToCounterpartState('rejected')).toBe('terminal');
    expect(mapOrderStatusToCounterpartState('expired')).toBe('terminal');
  });
});




describe('runEngineLedgerReconcileTick — no silent release of funded missing', () => {

  it('unfunded pending → DELETE only when engine marks auto; still no ledger post', async () => {
    const orderId = 'orphan-1';
    const ledgerReadAt = '2026-12-02 08:00:00.000000+00';
    let deleted = false;

    const sql = Object.assign(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      if (text.includes('FROM trade.markets')) {
        return [{ id: MARKET }];
      }
      if (text.includes('FROM trade.orders') && text.includes('SELECT')) {
        return [
          {
            id: orderId,
            user_id: USER,
            market_id: MARKET,
            status: 'pending' as const,
            qty: '1',
            filled_qty: '0',
            hold_asset: 'USDT',
            ledger_read_at: ledgerReadAt,
          },
        ];
      }
      if (text.includes('DELETE')) {
        expect(values[0]).toBe(orderId);
        expect(text).toContain('make_interval');
        expect(text).not.toContain('now()');
        expect(values).toContain(ledgerReadAt);
        expect(values).toContain(POST_IN_FLIGHT_BOUND_SECONDS);
        deleted = true;
        return [{ id: orderId }];
      }
      return [];
    }, {}) as import('postgres').Sql;

    const ledgerPost = vi.fn();
    const ledger = {
      balance: vi.fn(async () => ({
        account: { ownerType: 'user' as const, ownerId: USER, assetId: 'USDT', kind: 'hold' as const },
        accountId: 'acc',
        amount: 0n,
      })),
      post: ledgerPost,
    };

    const result = await runEngineLedgerReconcileTick({
      sql,
      ledger,
      matching: {
        listMarkets: async () => ({ markets: [MARKET] }),
        reconcile: async () => ({
          checked: 1,
          agreed: 0,
          refusals: 0,
          ok: true,
          findings: [
            {
              orderId,
              case: 'counterpart_unfunded_engine_missing',
              verdict: 'auto',
              engine: 'engine: NOT LIVE',
              counterpart: 'counterpart: PENDING funded=false',
              reason: 'intent',
            },
          ],
        }),
      },
    });

    expect(deleted).toBe(true);
    expect(result.deleted).toEqual([orderId]);
    expect(ledgerPost).not.toHaveBeenCalled();
    expect(result.ledgerPosts).toEqual([]);
  });

  it('unfunded pending inside the age floor: DELETE matches nothing, row stays', async () => {
    const orderId = 'orphan-young';
    const ledgerReadAt = '2026-12-02 08:00:00.000000+00';
    let deleteSql = '';

    const sql = Object.assign(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      if (text.includes('FROM trade.markets')) return [{ id: MARKET }];
      if (text.includes('FROM trade.orders') && text.includes('SELECT')) {
        return [
          {
            id: orderId,
            user_id: USER,
            market_id: MARKET,
            status: 'pending' as const,
            qty: '1',
            filled_qty: '0',
            hold_asset: 'USDT',
            ledger_read_at: ledgerReadAt,
          },
        ];
      }
      if (text.includes('DELETE')) {
        deleteSql = text;
        expect(text).not.toContain('now()');
        expect(values).toContain(ledgerReadAt);
        expect(values).toContain(POST_IN_FLIGHT_BOUND_SECONDS);
        return [];
      }
      return [];
    }, {}) as import('postgres').Sql;

    const result = await runEngineLedgerReconcileTick({
      sql,
      ledger: {
        balance: vi.fn(async () => ({
          account: { ownerType: 'user' as const, ownerId: USER, assetId: 'USDT', kind: 'hold' as const },
          accountId: 'acc',
          amount: 0n,
        })),
      },
      matching: {
        listMarkets: async () => ({ markets: [MARKET] }),
        reconcile: async () => ({
          checked: 1,
          agreed: 0,
          refusals: 0,
          ok: true,
          findings: [
            {
              orderId,
              case: 'counterpart_unfunded_engine_missing',
              verdict: 'auto',
              engine: 'engine: NOT LIVE',
              counterpart: 'counterpart: PENDING funded=false',
              reason: 'intent',
            },
          ],
        }),
      },
    });

    expect(deleteSql).toContain('make_interval');
    expect(result.deleted).toEqual([]);
    expect(result.ledgerPosts).toEqual([]);
  });

});
