// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeJournalSchema, type JournalTrade, type TradeJournal } from '@intafaced/contracts/trade-journal-procedures';
import { JournalView } from './Journal';
import { JournalTrades } from './JournalTrades';
import { TestSessionProvider } from '../../session';

const call = vi.hoisted(() => vi.fn());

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
    await act(async () =>
      root.render(
        <TestSessionProvider value={{ api: { call } }}>
          <JournalTrades journal={journal} picked="unknown" />
        </TestSessionProvider>,
      ),
    );
    expect(cell('unknown', 'realised')).toBe('50.00 USDC');
    expect(cell('unknown', 'funding')).toBe('Not known: the venue offers no funding history');
    expect(cell('unknown', 'net')).toBe('Not reported by the venue');
    expect(cell('known', 'funding')).toBe('-0.50 USDC');
    expect(part('funding')).toBe('FundingNot known: the venue offers no funding history');
    expect(part('net')).toBe('Net resultNot reported by the venue');

    await act(async () =>
      root.render(
        <TestSessionProvider value={{ api: { call } }}>
          <JournalTrades journal={journal} picked="known" />
        </TestSessionProvider>,
      ),
    );
    expect(part('funding')).toBe('Funding (2 payments)-0.50 USDC');
  });
});

describe('the Equity chart names its two lines (#13557)', () => {
  it('each name sits beside a piece of its own line, and the lines differ by more than colour', async () => {
    call.mockResolvedValue({ ok: true, data: journalOf([trade('a', { funding: '0', fundingPayments: 0 })]) });
    await act(async () =>
      root.render(
        <TestSessionProvider value={{ api: { call } }}>
          <JournalView owner="0x1111111111111111111111111111111111111111" path="/trade/journal?view=equity" />
        </TestSessionProvider>,
      ),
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

describe('a refusal for want of verification (#14346)', () => {
  const refusal = {
    ok: false,
    reason: 'forbidden',
    status: 403,
    code: 'denied.kyc_required',
    message: 'Verify your identity to use this.',
  };

  it('the journal says verification is needed and links to it, never "The journal couldn’t be read"', async () => {
    call.mockResolvedValue(refusal);
    await act(async () =>
      root.render(
        <TestSessionProvider value={{ api: { call } }}>
          <JournalView owner="0x1111111111111111111111111111111111111111" path="/trade/journal" />
        </TestSessionProvider>,
      ),
    );
    const note = host.querySelector('[data-refusal="verify"]');
    expect(note?.getAttribute('data-code')).toBe('denied.kyc_required');
    expect(note?.querySelector('a')?.getAttribute('href')).toBe('/verification');
    expect(host.textContent).not.toContain('The journal couldn’t be read');
    expect(host.querySelector('[data-testid="journal-refused"]')).toBeNull();
  });

  it('a trade’s replay does the same, and keeps its way back to the journal', async () => {
    call.mockResolvedValue(refusal);
    await act(async () =>
      root.render(
        <TestSessionProvider value={{ api: { call } }}>
          <JournalView owner="0x1111111111111111111111111111111111111111" path="/trade/journal?replay=t1" />
        </TestSessionProvider>,
      ),
    );
    const note = host.querySelector('[data-refusal="verify"]');
    expect(note?.querySelector('a')?.getAttribute('href')).toBe('/verification');
    expect(host.querySelector('[data-testid="replay-refused"]')).toBeNull();
    expect(host.querySelector('[data-testid="replay-back"]')).not.toBeNull();
  });

  it('any other refusal still reads as the journal’s own failure', async () => {
    call.mockResolvedValue({
      ok: false,
      reason: 'unavailable',
      status: 503,
      code: 'trade.journal_unavailable',
      message: 'No venue is connected',
    });
    await act(async () =>
      root.render(
        <TestSessionProvider value={{ api: { call } }}>
          <JournalView owner="0x1111111111111111111111111111111111111111" path="/trade/journal" />
        </TestSessionProvider>,
      ),
    );
    expect(host.querySelector('[data-testid="journal-refused"]')?.textContent).toBe('The journal couldn’t be read: No venue is connected');
    expect(host.querySelector('[data-refusal="verify"]')).toBeNull();
  });
});

describe('a trade entry shows money as the rest of the desk does (#15227)', () => {
  // Catches: a journal figure printed as the wire's raw decimal ("9.2 USDC", "46853"); every string type-checks, and only a render shows the text.
  it('grouped prices and two places for USDC, never the raw strings', async () => {
    const base = trade('seen', { funding: '0', fundingPayments: 0 });
    const seen = {
      ...base,
      entryPrice: '46853',
      exitPrice: '46929',
      fills: base.fills.map((f) => ({ ...f, price: f.opening ? '46853' : '46929', venueFee: '1.5' })),
      realisedPnl: '178.31424',
      netPnl: '9.2',
      excursion: {
        interval: '1m',
        complete: true,
        mae: { price: '46790', perUnit: '63', usd: '19.91808', pct: '0.13' },
        mfe: { price: '46930', perUnit: '77', usd: '24.34432', pct: '0.16' },
      },
    } as JournalTrade;
    await act(async () =>
      root.render(
        <TestSessionProvider value={{ api: { call } }}>
          <JournalTrades journal={journalOf([seen])} picked="seen" />
        </TestSessionProvider>,
      ),
    );
    const prices = (name: string) => host.querySelector(`[data-testid="journal-prices"] [data-part="${name}"] dd`)?.textContent;
    const line = (name: string) => host.querySelector(`[data-testid="journal-excursion"] [data-part="${name}"] dd`)?.textContent;
    expect(part('net')).toBe('Net result9.20 USDC');
    expect(cell('seen', 'net')).toBe('9.20 USDC');
    expect(part('venue-fee')).toContain('2.00 USDC');
    expect(prices('entry')).toBe('46,853');
    expect(prices('exit')).toBe('46,929');
    expect(cell('seen', 'entry')).toBe('46,853');
    expect(host.querySelector('[data-testid="journal-fill"] [data-cell="price"]')?.textContent).toBe('46,853');
    expect(host.querySelector('[data-testid="journal-fill"] [data-cell="venue-fee"]')?.textContent).toBe('1.50 USDC');
    expect(line('mae')).toBe('at 46,790: 63 a unit, 19.91808 USDC, 0.13%');
    expect(line('mfe')).toBe('at 46,930: 77 a unit, 24.34432 USDC, 0.16%');
    expect(host.querySelector('[data-testid="journal-summary"]')?.textContent).toContain('net 46.00 USDC');
  });
});
