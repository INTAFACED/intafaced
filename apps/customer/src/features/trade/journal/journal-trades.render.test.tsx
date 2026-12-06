// @vitest-environment happy-dom
// The journal's Trades tab when the venue offers no funding history: the trade is still listed with what the
// venue did report, and its funding and net result say they are not known, never 0.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeJournalSchema, type JournalTrade, type TradeJournal } from '@intafaced/contracts/trade-journal-procedures';
import { JournalView } from './Journal';
import { JournalTrades } from './JournalTrades';

const call = vi.hoisted(() => vi.fn());
vi.mock('../../session', async (original) => ({ ...(await original<object>()), useApi: () => ({ call }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AT = '2026-12-01T12:00:00.000Z';

function trade(tradeId: string, funding: { funding: string; fundingPayments: number } | null): JournalTrade {
  const fill = {
    filledAt: AT,
    side: 'buy',
    price: '60000',
    amount: '0.5',
    venueFee: '1',
    builderFee: '0',
    feeAsset: 'USDC',
    opening: true,
    split: false,
  };
  const net = funding === null ? null : '46';
  return {
    tradeId,
    symbol: 'BTC-PERP',
    side: 'long',
    openedAt: AT,
    closedAt: AT,
    entryPrice: '60000',
    exitPrice: '60100',
    size: '0.5',
    fills: [
      { ...fill, fillId: `${tradeId}-a` },
      { ...fill, fillId: `${tradeId}-b`, side: 'sell', opening: false },
    ],
    feeAsset: 'USDC',
    realisedPnl: '50',
    venueFees: '2',
    builderFees: '0',
    funding: funding?.funding ?? null,
    fundingPayments: funding?.fundingPayments ?? null,
    netPnl: net,
    plannedStop: null,
    plannedTarget: null,
    risk: null,
    rMultiple: null,
    rMissing: 'no_stop_when_opened',
    excursion: { interval: '1m', complete: false, mae: null, mfe: null },
    disciplined: { exit: 'no_plan', exitPrice: null, netPnl: null },
    rules: { verdict: 'no_stop', netPnl: net, oneR: null, widenedStop: null, dailyLoss: null },
    fillIds: [`${tradeId}-a`, `${tradeId}-b`],
    storedAt: AT,
    source: 'venue',
  } as JournalTrade;
}

function journalOf(trades: JournalTrade[]): TradeJournal {
  const parsed = tradeJournalSchema.safeParse({
    venue: { id: 'test-venue', name: 'TEST Venue', test: true },
    owner: '0x1111111111111111111111111111111111111111',
    subAccount: null,
    since: AT,
    asOf: AT,
    trades,
    totals: {
      count: trades.length,
      netPnl: '46',
      netUnknown: 1,
      disciplinedCount: 0,
      actualNetPnlOfDisciplined: '0',
      disciplinedNetPnl: '0',
      rulesNetPnl: '46',
    },
  });
  // The fields the journal's record refuses fail the test's own check, never pass it.
  expect(parsed.error?.issues.map((issue) => issue.path.join('.')) ?? []).toEqual([]);
  if (!parsed.success) throw parsed.error;
  return parsed.data;
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const cell = (tradeId: string, name: string) => host.querySelector(`[data-trade="${tradeId}"] [data-cell="${name}"]`)?.textContent ?? null;
const part = (name: string) => host.querySelector(`[data-testid="journal-result"] [data-part="${name}"]`)?.textContent ?? null;

describe('closed trades whose funding the venue does not report (#12905)', () => {
  it('lists the trade with its realised result; its funding and net say not known, while a known one shows its figure', async () => {
    const journal = journalOf([trade('unknown', null), trade('known', { funding: '-0.5', fundingPayments: 2 })]);
    await act(async () => root.render(<JournalTrades journal={journal} picked="unknown" />));
    expect(cell('unknown', 'realised')).toBe('50 USDC');
    expect(cell('unknown', 'funding')).toBe('Not known: the venue offers no funding history');
    expect(cell('unknown', 'net')).toBe('Not reported by the venue');
    expect(cell('known', 'funding')).toBe('-0.5 USDC');
    expect(part('funding')).toBe('FundingNot known: the venue offers no funding history');
    expect(part('net')).toBe('Net resultNot reported by the venue');

    await act(async () => root.render(<JournalTrades journal={journal} picked="known" />));
    expect(part('funding')).toBe('Funding (2 payments)-0.5 USDC');
  });
});

describe('the Equity chart names its two lines (#13557)', () => {
  it('each name sits beside a piece of its own line, and the lines differ by more than colour', async () => {
    call.mockResolvedValue({ ok: true, data: journalOf([trade('a', { funding: '0', fundingPayments: 0 })]) });
    await act(async () =>
      root.render(<JournalView owner="0x1111111111111111111111111111111111111111" path="/trade/journal?view=equity" />),
    );
    const drawn = (inside: string) => {
      const stroke = host.querySelector(`${inside} .lt-chart-line`);
      return { tone: stroke?.closest('[data-tone]')?.getAttribute('data-tone'), dash: stroke?.getAttribute('stroke-dasharray') };
    };
    for (const [line, name] of [
      ['made', 'What I made'],
      ['rules', 'Keeping my rules'],
    ]) {
      expect(host.querySelector(`[data-line="${line}"] polyline`), `the ${line} line is drawn`).not.toBeNull();
      expect(host.querySelector(`[data-key="${line}"]`)?.textContent, `the ${line} line's key`).toBe(name);
      expect(drawn(`[data-key="${line}"]`)).toEqual(drawn(`[data-line="${line}"]`));
    }
    expect(drawn('[data-line="made"]').dash).not.toBe(drawn('[data-line="rules"]').dash);
  });
});
