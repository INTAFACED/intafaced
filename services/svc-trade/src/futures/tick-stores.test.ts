import { describe, expect, it } from 'vitest';
import { sqlFundingPeriodStore } from './tick-stores.js';

describe('sqlFundingPeriodStore', () => {
  it('freezeMembership inserts then reads frozen snapshots (no open-now size fallback)', async () => {
    const calls: unknown[][] = [];
    let frozenIds: string[] | null = null;
    let frozenSnaps: unknown[] | null = null;
    const livePositions = [
      {
        id: 'pos-a',
        user_id: 'u1',
        side: 'long',
        size: '1',
        entry_price: '50000',
        margin_current: '100',
        margin_asset: 'USDT',
        status: 'open',
        adjusting: false,
      },
      {
        id: 'pos-b',
        user_id: 'u1',
        side: 'short',
        size: '1',
        entry_price: '50000',
        margin_current: '100',
        margin_asset: 'USDT',
        status: 'open',
        adjusting: false,
      },
      {
        id: 'pos-c',
        user_id: 'u1',
        side: 'short',
        size: '2',
        entry_price: '50000',
        margin_current: '200',
        margin_asset: 'USDT',
        status: 'open',
        adjusting: false,
      },
    ];
    const query = (strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push([...values]);
      const text = strings.join('?').toLowerCase();
      if (text.includes('from trade.positions') && text.includes('for update')) {
        const ids = values[0] as string[];
        return Promise.resolve(livePositions.filter((p) => ids.includes(p.id)));
      }
      if (text.includes('insert into trade.funding_period_membership')) {
        if (frozenIds == null) {
          frozenIds = values[2] as string[];
          frozenSnaps = values[3] as unknown[];
        }
        return Promise.resolve([]);
      }
      if (text.includes('select member_position_ids')) {
        return Promise.resolve(frozenIds ? [{ member_position_ids: frozenIds, member_snapshots: frozenSnaps }] : []);
      }
      return Promise.resolve([]);
    };
    const sql = Object.assign(query, {
      calls,
      // postgres.js helper — pass-through so INSERT values[3] is the snap array.
      json: (v: unknown) => v,
      begin: (_iso: string, fn: (tx: unknown) => Promise<unknown>) => fn(sql),
    });
    const store = sqlFundingPeriodStore(sql as never);
    const a = {
      positionId: 'pos-a',
      userId: 'u1',
      side: 'long' as const,
      size: 1n * 10n ** 18n,
      entryPrice: 50_000n * 10n ** 18n,
      marginAsset: 'USDT',
    };
    const b = { ...a, positionId: 'pos-b', side: 'short' as const };
    const c = { ...a, positionId: 'pos-c', side: 'short' as const, size: 2n * 10n ** 18n };
    const first = await store.freezeMembership('m1:p', [a, b]);
    expect(first.map((p) => p.positionId)).toEqual(['pos-a', 'pos-b']);
    expect(first[0]!.size).toBe(a.size);
    // Second call must not widen — insert is ON CONFLICT DO NOTHING; select returns first set.
    const second = await store.freezeMembership('m1:p', [a, b, c]);
    expect(second.map((p) => p.positionId)).toEqual(['pos-a', 'pos-b']);
    expect(second.find((p) => p.positionId === 'pos-c')).toBeUndefined();
  });

  it('freezeRate inserts once then always returns the first stored rate', async () => {
    const rates = new Map<string, string>();
    const sql = Object.assign((strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?').toLowerCase();
      if (text.includes('insert into trade.funding_period_rates')) {
        if (text.includes('on conflict (period_id) do nothing') && !rates.has(values[0] as string)) {
          rates.set(values[0] as string, values[1] as string);
        }
        return Promise.resolve([]);
      }
      if (text.includes('select rate') && text.includes('funding_period_rates')) {
        const rate = rates.get(values[0] as string);
        return Promise.resolve(rate === undefined ? [] : [{ rate }]);
      }
      return Promise.resolve([]);
    }, {});
    const store = sqlFundingPeriodStore(sql as never);
    expect(await store.freezeRate('m1:p', '0.0001')).toBe('0.0001');
    expect(await store.freezeRate('m1:p', '0.0003')).toBe('0.0001');
    expect(await store.freezeRate('m1:q', '0.0003')).toBe('0.0003');
  });

  it('freezeRate refuses to fall back to the caller rate when no row comes back', async () => {
    const sql = Object.assign(() => Promise.resolve([]), {});
    const store = sqlFundingPeriodStore(sql as never);
    await expect(store.freezeRate('m1:p', '0.0001')).rejects.toThrow(/refusing oracle-rate fallback/);
  });
});
