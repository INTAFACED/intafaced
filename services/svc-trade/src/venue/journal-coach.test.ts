import { describe, expect, it, vi } from 'vitest';
import type { JournalTrade } from '@intafaced/contracts/trade-journal-procedures';
import type { Principal } from '@intafaced/auth';
import { partial } from '@intafaced/service-kit/testing';

vi.mock('./trade-journal.js', () => ({ readTradeJournal: async () => ({ trades: [] }) }));
const { afterLossPattern, coachChecklist, JournalCoach, JournalCoachError } = await import('./journal-coach.js');

const trade = (id: string, openedAt: string, closedAt: string, net: string | null, r: string | null): JournalTrade =>
  ({
    tradeId: id,
    symbol: 'XJRN-PERP',
    side: 'long',
    size: '1',
    openedAt,
    closedAt,
    netPnl: net,
    rMultiple: r,
    plannedStop: '95',
    risk: '5',
    feeAsset: 'USDC',
  }) as JournalTrade;

const at = (m: number) => new Date(Date.UTC(2026, 11, 11, 10, m)).toISOString();

describe('the after-a-loss pattern the Coach is given', () => {
  const trades = [
    trade('loss1', at(0), at(5), '-5', '-1'),
    trade('in', at(10), at(12), '-3', '-0.6'),
    trade('edge', at(32), at(40), '2', '0.4'),
    trade('late', at(61), at(70), '1', null),
    trade('nor', at(41), at(45), '1', null),
  ];

  it('lists each trade opened within the window of the latest losing close before it, and sums only the R it has', () => {
    const p = afterLossPattern(trades, 20);
    expect(p.trades.map((t) => [t.tradeId, t.lossTradeId])).toEqual([
      ['in', 'loss1'],
      ['edge', 'in'],
    ]);
    expect([p.totalR, p.rCounted, p.feeAsset]).toEqual(['-0.2', 2, 'USDC']);
  });

  it('finds none and no R when no trade follows a loss', () => {
    expect(afterLossPattern([trade('a', at(0), at(5), '1', '0.2')], 20)).toMatchObject({ trades: [], totalR: null, rCounted: 0 });
  });
});

describe('the checklist in place of a trade call', () => {
  it('is the latest trade’s own stop and size, and the daily loss limit and its loss today', () => {
    const list = coachChecklist(
      [trade('a', at(0), at(5), '1', '0.2'), trade('b', at(6), at(9), '-1', '-0.2')],
      {
        active: { mode: 'advisory', limit: '3' },
        asset: 'USDC',
        today: { loss: '1', since: at(0), asOf: at(9), resetsAt: at(0), reached: false },
      },
      { minutes: 30, mode: 'advisory' },
    );
    expect(list).toEqual({
      lastTrade: { tradeId: 'b', symbol: 'XJRN-PERP', side: 'long', size: '1', plannedStop: '95', oneR: '5', closedAt: at(9) },
      feeAsset: 'USDC',
      dailyLoss: { mode: 'advisory', limit: '3', asset: 'USDC', loss: '1', reached: false },
      coolDown: { minutes: 30, mode: 'advisory' },
    });
  });
});

describe('the Journal Coach', () => {
  const principal = partial<Principal>({ userId: 'u1', scopes: [] });
  const input = { owner: '0xabc', since: at(0), question: 'Why do I keep losing after a loss?', requestId: 'journal-coach:0001' };
  const deps = (agents: ConstructorParameters<typeof JournalCoach>[0]['agents']) =>
    new JournalCoach({
      journal: {} as never,
      coolDown: async () => ({ active: null }),
      dailyLoss: async () => ({ active: null, asset: null, today: null }),
      agents,
    });

  it('refuses when the Coach is not connected, and when it does not answer', async () => {
    await expect(deps(null).ask(principal, input)).rejects.toBeInstanceOf(JournalCoachError);
    await expect(deps({ ask: async () => null }).ask(principal, input)).rejects.toBeInstanceOf(JournalCoachError);
  });

  it('gives the checklist only on a trade-call refusal', async () => {
    const advice = await deps({ ask: async () => ({ status: 'refused', code: 'agents.advice_forbidden' }) }).ask(principal, input);
    expect(advice).toMatchObject({ status: 'refused', checklist: { lastTrade: null, dailyLoss: null } });
    const other = await deps({ ask: async () => ({ status: 'refused', code: 'agents.spend_limit' }) }).ask(principal, input);
    expect(other).toEqual({ status: 'refused', code: 'agents.spend_limit', checklist: null });
  });
});
