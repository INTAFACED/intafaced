import { describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { parseAmount } from '@intafaced/ledger-client';
import { SqlCopyFollowStore, type StoredSettledFeeShare } from './follow-store.js';

const FOLLOWER = '00000000-0000-4000-8000-000000000001';
const LEADER = '00000000-0000-4000-8000-000000000002';
const LEADER_B = '00000000-0000-4000-8000-000000000003';
const FOLLOW_A = 'aaaa1111-1111-4111-8111-111111111111';
const FOLLOW_B = 'bbbb2222-2222-4222-8222-222222222222';
const FILL = 'fill-claim-before-post';

function share(followId: string, fillId: string, leaderId: string): StoredSettledFeeShare {
  return {
    fillId,
    followId,
    leaderId,
    followerId: FOLLOWER,
    assetId: 'USDT',
    protocolFee: parseAmount('1'),
    appliedShareBps: 5000,
    grossLeaderShare: parseAmount('0.5'),
    cappedLeaderShare: parseAmount('0.5'),
    skippedReason: null,
    settled: true,
  };
}

type SettledRow = {
  follow_id: string;
  fill_id: string;
  leader_id: string;
  follower_id: string;
  asset_id: string;
  protocol_fee: string;
  applied_share_bps: number;
  gross_leader_share: string;
  capped_leader_share: string;
  skipped_reason: string | null;
  settled: boolean;
};

function mockSettleSql(opts?: {
  uniqueOther?: { followId: string; fillId: string };
  uniqueMissingRow?: boolean;
  persistZeroRow?: boolean;
}) {
  const events: string[] = [];
  const byFill = new Map<string, SettledRow>();
  const uniqueOther = opts?.uniqueOther;
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim().toLowerCase();
    if (text.includes('pg_advisory_lock')) {
      events.push('lock');
      return Promise.resolve([]);
    }
    if (text.includes('pg_advisory_unlock')) {
      events.push('unlock');
      return Promise.resolve([]);
    }
    if (text.includes('insert into copy_settled_fee_shares')) {
      events.push('insert');
      const fillId = String(values[1]);
      if (uniqueOther && fillId === uniqueOther.fillId) {
        return Promise.reject(Object.assign(new Error('duplicate key value'), { code: '23505' }));
      }
      if (byFill.has(fillId)) {
        return Promise.reject(Object.assign(new Error('duplicate key value'), { code: '23505' }));
      }
      const row: SettledRow = {
        follow_id: String(values[0]),
        fill_id: fillId,
        leader_id: String(values[2]),
        follower_id: String(values[3]),
        asset_id: String(values[4]),
        protocol_fee: String(values[5]),
        applied_share_bps: Number(values[6]),
        gross_leader_share: String(values[7]),
        capped_leader_share: String(values[8]),
        skipped_reason: (values[9] as string | null) ?? null,
        settled: values[10] === true,
      };
      byFill.set(fillId, row);
      return Promise.resolve([]);
    }
    if (text.includes('update copy_settled_fee_shares')) {
      if (text.includes('skipped_reason is null')) {
        events.push('persist-reserve');
        const fillId = String(values[2]);
        const prev = byFill.get(fillId);
        if (prev && prev.follow_id === String(values[1]) && prev.settled === false && prev.skipped_reason == null) {
          byFill.set(fillId, { ...prev, capped_leader_share: String(values[0]) });
          return Promise.resolve([{ fill_id: fillId }]);
        }
        return Promise.resolve([]);
      }
      events.push('update');
      const fillId = String(values[10]);
      const prev = byFill.get(fillId);
      if (opts?.persistZeroRow) {
        return Promise.resolve([]);
      }
      if (prev && prev.follow_id === String(values[9])) {
        byFill.set(fillId, {
          ...prev,
          leader_id: String(values[0]),
          follower_id: String(values[1]),
          asset_id: String(values[2]),
          protocol_fee: String(values[3]),
          applied_share_bps: Number(values[4]),
          gross_leader_share: String(values[5]),
          capped_leader_share: String(values[6]),
          skipped_reason: (values[7] as string | null) ?? null,
          settled: values[8] === true,
        });
        return Promise.resolve([{ fill_id: fillId }]);
      }
      return Promise.resolve([]);
    }
    if (text.includes('delete from copy_settled_fee_shares')) {
      events.push('delete');
      const fillId = String(values[1]);
      const prev = byFill.get(fillId);
      if (prev && prev.follow_id === String(values[0])) byFill.delete(fillId);
      return Promise.resolve([]);
    }
    if (text.includes('from copy_follows')) {
      events.push('select-follow');
      return Promise.resolve([]);
    }
    if (text.includes('from copy_settled_fee_shares')) {
      if (text.includes('where follow_id')) {
        events.push('select-by-follow-fill');
        const row = byFill.get(String(values[1]));
        return Promise.resolve(row && row.follow_id === String(values[0]) ? [row] : []);
      }
      events.push('select-by-fill');
      const fillId = String(values[0]);
      if (opts?.uniqueMissingRow && uniqueOther && fillId === uniqueOther.fillId) {
        return Promise.resolve([]);
      }
      if (uniqueOther && fillId === uniqueOther.fillId && events.includes('insert')) {
        return Promise.resolve([
          {
            follow_id: uniqueOther.followId,
            fill_id: uniqueOther.fillId,
            leader_id: LEADER,
            follower_id: FOLLOWER,
            asset_id: 'USDT',
            protocol_fee: '1',
            applied_share_bps: 5000,
            gross_leader_share: '0.5',
            capped_leader_share: '0.5',
            skipped_reason: null,
            settled: true,
          } satisfies SettledRow,
        ]);
      }
      const row = byFill.get(fillId);
      return Promise.resolve(row ? [row] : []);
    }
    events.push(`unknown:${text.slice(0, 80)}`);
    return Promise.resolve([]);
  };
  return { sql: sql as Sql, events, byFill };
}

describe('SqlCopyFollowStore runFeeShareSettleOnce (order, no Postgres)', () => {
  it('INSERT unique fill_id happens before run() — crash after post still has the row', async () => {
    const mock = mockSettleSql();
    const store = new SqlCopyFollowStore(mock.sql, FOLLOW_A);
    let ranAfterInsert = false;
    const once = await store.runFeeShareSettleOnce(FOLLOW_A, FILL, async () => {
      expect(mock.events).toContain('insert');
      expect(mock.byFill.get(FILL)?.follow_id).toBe(FOLLOW_A);
      ranAfterInsert = true;
      return share(FOLLOW_A, FILL, LEADER);
    });
    expect(ranAfterInsert).toBe(true);
    expect(once.status).toBe('claimed');
    expect(once.record.settled).toBe(true);
    expect(mock.events.indexOf('insert')).toBeLessThan(mock.events.indexOf('update'));
    expect(mock.byFill.get(FILL)?.settled).toBe(true);
    expect(mock.byFill.get(FILL)?.leader_id).toBe(LEADER);
  });

  it('unique-violation on claim refuses the second leader without run()', async () => {
    const mock = mockSettleSql({ uniqueOther: { followId: FOLLOW_A, fillId: FILL } });
    const store = new SqlCopyFollowStore(mock.sql, FOLLOW_B);
    let ran = false;
    await expect(
      store.runFeeShareSettleOnce(FOLLOW_B, FILL, async () => {
        ran = true;
        return share(FOLLOW_B, FILL, LEADER_B);
      }),
    ).rejects.toMatchObject({ name: 'CopyError', code: 'trade.copy_settle_refused' });
    expect(ran).toBe(false);
    expect(mock.events).toContain('insert');
    expect(mock.events).not.toContain('update');
  });

  it('post-then-throw does not DELETE unique fill_id — second leader does not run', async () => {
    const mock = mockSettleSql();
    const store = new SqlCopyFollowStore(mock.sql, FOLLOW_A);
    await expect(
      store.runFeeShareSettleOnce(FOLLOW_A, FILL, async () => {
        throw new Error('payout threw after sweep');
      }),
    ).rejects.toThrow(/payout threw after sweep/);
    expect(mock.events).toContain('insert');
    expect(mock.events).not.toContain('delete');
    expect(mock.byFill.get(FILL)?.follow_id).toBe(FOLLOW_A);

    const storeB = new SqlCopyFollowStore(mock.sql, FOLLOW_B);
    let ran = false;
    await expect(
      storeB.runFeeShareSettleOnce(FOLLOW_B, FILL, async () => {
        ran = true;
        return share(FOLLOW_B, FILL, LEADER_B);
      }),
    ).rejects.toMatchObject({ name: 'CopyError', code: 'trade.copy_settle_refused' });
    expect(ran).toBe(false);
  });
});

type PeriodRow = { earningsPaid: string; roundTrips: number };

function mockReservedSql() {
  const period = new Map<string, PeriodRow>();
  const byFill = new Map<string, SettledRow>();
  const events: string[] = [];
  let snapPeriod: Map<string, PeriodRow> | null = null;
  let snapFill: Map<string, SettledRow> | null = null;

  function snapshot() {
    snapPeriod = new Map(period);
    snapFill = new Map(byFill);
  }
  function restore() {
    if (!snapPeriod || !snapFill) return;
    period.clear();
    for (const [k, v] of snapPeriod) period.set(k, v);
    byFill.clear();
    for (const [k, v] of snapFill) byFill.set(k, v);
  }

  function run(text: string, values: unknown[]): unknown[] {
    const q = text.replace(/\s+/g, ' ').trim().toLowerCase();
    if (q === 'begin' || q.startsWith('begin ')) {
      events.push('begin-sql');
      snapshot();
      return [];
    }
    if (q === 'commit') {
      events.push('commit-sql');
      snapPeriod = null;
      snapFill = null;
      return [];
    }
    if (q === 'rollback') {
      events.push('rollback-sql');
      restore();
      snapPeriod = null;
      snapFill = null;
      return [];
    }
    if (q.includes('pg_advisory_lock')) {
      events.push('lock');
      return [];
    }
    if (q.includes('pg_advisory_unlock')) {
      events.push('unlock');
      return [];
    }
    if (q.includes('insert into copy_period_stats')) {
      const pairKey = String(values[0]);
      if (!period.has(pairKey)) period.set(pairKey, { earningsPaid: '0', roundTrips: 0 });
      return [];
    }
    if (q.includes('from copy_period_stats')) {
      const pairKey = String(values[0]);
      const row = period.get(pairKey) ?? { earningsPaid: '0', roundTrips: 0 };
      return [{ earnings_paid: row.earningsPaid, round_trips: row.roundTrips }];
    }
    if (q.includes('update copy_period_stats')) {
      const pairKey = String(values[values.length - 1]);
      period.set(pairKey, { earningsPaid: String(values[0]), roundTrips: Number(values[1]) });
      return [];
    }
    if (q.includes('update copy_settled_fee_shares') && q.includes('skipped_reason is null')) {
      const reserved = String(values[0]);
      const followId = String(values[1]);
      const fillId = String(values[2]);
      const prev = byFill.get(fillId);
      if (prev && prev.follow_id === followId && prev.settled === false && prev.skipped_reason == null) {
        byFill.set(fillId, { ...prev, capped_leader_share: reserved });
        return [{ fill_id: fillId }];
      }
      return [];
    }
    if (q.includes('from copy_settled_fee_shares') && q.includes('where follow_id')) {
      const followId = String(values[0]);
      const fillId = String(values[1]);
      const row = byFill.get(fillId);
      return row && row.follow_id === followId ? [row] : [];
    }
    if (q.includes('from copy_settled_fee_shares')) {
      const fillId = String(values[0]);
      const row = byFill.get(fillId);
      return row ? [row] : [];
    }
    events.push(`unknown:${q.slice(0, 80)}`);
    return [];
  }

  function attach(kind: 'pool' | 'reserved'): Sql {
    type MockSql = {
      (strings: TemplateStringsArray, ...values: unknown[]): Promise<unknown[]>;
      unsafe: (s: string, args?: unknown[]) => Promise<unknown[]>;
      release?: () => void;
      reserve?: () => Promise<Sql>;
      begin?: (fn: (tx: Sql) => Promise<unknown>) => Promise<unknown>;
    };
    const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => Promise.resolve(run(strings.join('?'), values))) as MockSql;
    sql.unsafe = (s: string, args: unknown[] = []) => Promise.resolve(run(s, args));
    if (kind === 'reserved') {
      sql.release = () => {
        events.push('release');
      };
    } else {
      sql.reserve = async () => {
        events.push('reserve');
        return attach('reserved');
      };
      sql.begin = async (fn: (tx: Sql) => Promise<unknown>) => {
        events.push('pool-begin');
        snapshot();
        try {
          return await fn(sql as unknown as Sql);
        } catch (err) {
          restore();
          throw err;
        } finally {
          snapPeriod = null;
          snapFill = null;
        }
      };
    }
    return sql as unknown as Sql;
  }

  return { sql: attach('pool'), events, period, byFill };
}

describe('SqlCopyFollowStore reserved client (no .begin)', () => {
  it('runFollowExclusive + reserveAndStampPendingFeeShare stamps pending and bumps earningsPaid', async () => {
    const mock = mockReservedSql();
    mock.byFill.set(FILL, {
      follow_id: FOLLOW_A,
      fill_id: FILL,
      leader_id: LEADER,
      follower_id: FOLLOWER,
      asset_id: '',
      protocol_fee: '0',
      applied_share_bps: 0,
      gross_leader_share: '0',
      capped_leader_share: '0',
      skipped_reason: null,
      settled: false,
    });
    const store = new SqlCopyFollowStore(mock.sql);
    const key = `${LEADER}:${FOLLOWER}`;

    expect(typeof (await mock.sql.reserve()).begin).not.toBe('function');

    await store.runFollowExclusive(FOLLOW_A, async (locked) => {
      const reserved = await locked.reserveAndStampPendingFeeShare(key, parseAmount('0.5'), parseAmount('100'), FOLLOW_A, FILL);
      expect(reserved.reserved).toBe(parseAmount('0.5'));
    });

    expect(mock.events).toContain('reserve');
    expect(mock.events).not.toContain('pool-begin');
    expect(mock.byFill.get(FILL)?.capped_leader_share).toBe('0.5');
    expect(mock.period.get(key)?.earningsPaid).toBe('0.5');
    expect(mock.period.get(key)?.roundTrips).toBe(1);
  });

  it('exclusive leftover after committed reserve does not bump earningsPaid again', async () => {
    const mock = mockReservedSql();
    mock.byFill.set(FILL, {
      follow_id: FOLLOW_A,
      fill_id: FILL,
      leader_id: LEADER,
      follower_id: FOLLOWER,
      asset_id: '',
      protocol_fee: '0',
      applied_share_bps: 0,
      gross_leader_share: '0',
      capped_leader_share: '0',
      skipped_reason: null,
      settled: false,
    });
    const store = new SqlCopyFollowStore(mock.sql);
    const key = `${LEADER}:${FOLLOWER}`;

    await store.runFollowExclusive(FOLLOW_A, async (locked) => {
      await locked.reserveAndStampPendingFeeShare(key, parseAmount('0.5'), parseAmount('100'), FOLLOW_A, FILL);
    });
    await store.runFollowExclusive(FOLLOW_A, async (locked) => {
      const again = await locked.reserveAndStampPendingFeeShare(key, parseAmount('0.5'), parseAmount('100'), FOLLOW_A, FILL);
      expect(again.reserved).toBe(parseAmount('0.5'));
    });

    expect(mock.period.get(key)?.earningsPaid).toBe('0.5');
    expect(mock.period.get(key)?.roundTrips).toBe(1);
    expect(mock.byFill.get(FILL)?.capped_leader_share).toBe('0.5');
  });
});
