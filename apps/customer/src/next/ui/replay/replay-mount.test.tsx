// @vitest-environment happy-dom
/** Guards real faults met on beta preview and layout/accessibility invariants for Both futures. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { still } from '../../base/known';
import { openVeil } from '../../base/veil';
import type { Plug } from '../../plug';
import type { ReplayDecision, ReplayPart, ReplayRunResult, ReplayScenarioPublic, ReplayScenarioSummary } from '../../plug/replay';
import Desktop from '../desk';
import { ReplayRoom } from './index';
import { MobileTicket } from './mobile-ticket';
import { OutcomeView } from './outcome';
import { createReplayPlug } from './replay-plug';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SCENARIO: ReplayScenarioPublic = {
  id: 'btc-dec24-1815',
  title: '2.5 BTC long · 40× isolated',
  subtitle: '24 Dec 2026, 18:15 UTC',
  source: 'recorded',
  address: null,
  startMs: 1_766_599_200_000,
  endMs: 1_766_599_800_000,
  primaryMarket: 'BTC-PERP',
  markets: [
    {
      symbol: 'BTC-PERP',
      coin: 'BTC',
      szDecimals: 4,
      maxLeverage: 50,
      onlyIsolated: false,
      tickSize: '0.1',
      lotSize: '0.001',
      markPrice: '49199',
      bid: '49199',
      ask: '49200',
    },
    {
      symbol: 'ETH-PERP',
      coin: 'ETH',
      szDecimals: 3,
      maxLeverage: 50,
      onlyIsolated: false,
      tickSize: '0.1',
      lotSize: '0.01',
      markPrice: '3100',
      bid: '3099.9',
      ask: '3100.1',
    },
  ],
  leadCandles: [
    {
      symbol: 'BTC-PERP',
      candles: [
        {
          openMs: 1_766_599_140_000,
          openPrice: '49250',
          highPrice: '49260',
          lowPrice: '49190',
          closePrice: '49199',
          baseVolume: '12',
        },
      ],
    },
    {
      symbol: 'ETH-PERP',
      candles: [
        {
          openMs: 1_766_599_140_000,
          openPrice: '3110',
          highPrice: '3115',
          lowPrice: '3095',
          closePrice: '3100',
          baseVolume: '40',
        },
      ],
    },
  ],
  startEquity: '4297.5',
  startCash: '4750',
  free: '1800',
  marginUsed: '2950',
  openProfit: '-452.5',
  makerFeeBps: '1.5',
  takerFeeBps: '4.5',
  positions: [
    {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '2.5',
      entryPrice: '49380',
      markPrice: '49199',
      margin: '2950',
      leverage: 40,
      marginMode: 'isolated',
      unrealisedPnl: '-452.5',
      liquidationPrice: '48810.2',
    },
    {
      symbol: 'ETH-PERP',
      side: 'long',
      size: '10',
      entryPrice: '3120',
      markPrice: '3100',
      margin: '620',
      leverage: 50,
      marginMode: 'isolated',
      unrealisedPnl: '-200',
      liquidationPrice: '3040',
    },
  ],
  orders: [],
  gaps: [],
};

function makeResult(difference: string, endEqA: string, endEqB: string, btcDiff: string, ethDiff: string): ReplayRunResult {
  const start = SCENARIO.startMs;
  const end = SCENARIO.endMs;
  const priceDelta = String(Number(btcDiff) + Number(ethDiff));
  const changeA = String(Number(endEqA) - 4297.5);
  const changeB = String(Number(endEqB) - 4297.5);
  return {
    scenarioId: SCENARIO.id,
    startMs: start,
    endMs: end,
    startEquity: '4297.5',
    identical: false,
    baseline: {
      label: 'Do nothing',
      refused: null,
      startEquity: '4297.5',
      endEquity: endEqA,
      change: changeA,
      breakdown: {
        pricePnl: changeA,
        liquidationPnl: '0',
        feesTotal: '0',
        fundingTotal: '0',
      },
      endPositions: SCENARIO.positions,
      events: [],
      frames: [
        { atMs: start, equity: '4297.5', openProfit: '-452.5', cash: '4750', positions: SCENARIO.positions, events: [] },
        { atMs: end, equity: endEqA, openProfit: '-1200', cash: '4750', positions: SCENARIO.positions, events: [] },
      ],
    },
    changed: {
      label: 'Close everything',
      refused: null,
      startEquity: '4297.5',
      endEquity: endEqB,
      change: changeB,
      breakdown: {
        pricePnl: '0',
        liquidationPnl: '0',
        feesTotal: '-55.35',
        fundingTotal: '0',
      },
      endPositions: [],
      events: [],
      frames: [
        { atMs: start, equity: '4297.5', openProfit: '-452.5', cash: '4750', positions: SCENARIO.positions, events: [] },
        { atMs: end, equity: endEqB, openProfit: '0', cash: endEqB, positions: [], events: [] },
      ],
    },
    difference,
    differenceCents: difference,
    receipt: [
      { key: 'price', label: 'Price movement', detail: 'Market move', amount: priceDelta, cents: priceDelta },
      { key: 'fees', label: 'Fees', detail: 'Taker fees', amount: '-55.35', cents: '-55.35' },
    ],
    priceByMarket: [
      { symbol: 'BTC-PERP', pricePnlA: String(-Number(btcDiff)), pricePnlB: '0' },
      { symbol: 'ETH-PERP', pricePnlA: String(-Number(ethDiff)), pricePnlB: '0' },
    ],
    revealedCandles: [
      {
        symbol: 'BTC-PERP',
        candles: [
          {
            openMs: start,
            openPrice: '49199',
            highPrice: '49220',
            lowPrice: '48800',
            closePrice: '48900',
            baseVolume: '55',
          },
        ],
      },
      {
        symbol: 'ETH-PERP',
        candles: [
          {
            openMs: start,
            openPrice: '3100',
            highPrice: '3105',
            lowPrice: '3080',
            closePrice: '3090',
            baseVolume: '90',
          },
        ],
      },
    ],
    stepMarks: [
      {
        atMs: start,
        marks: [
          { symbol: 'BTC-PERP', markPrice: '49199' },
          { symbol: 'ETH-PERP', markPrice: '3100' },
        ],
      },
      {
        atMs: end,
        marks: [
          { symbol: 'BTC-PERP', markPrice: '48900' },
          { symbol: 'ETH-PERP', markPrice: '3090' },
        ],
      },
    ],
    actualEvents: [],
    gaps: [],
  };
}

let root: Root;
let origMatchMedia: typeof window.matchMedia | undefined;

function mockReducedMotion(reduced: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? reduced : false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

beforeEach(() => {
  origMatchMedia = window.matchMedia;
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});

afterEach(() => {
  window.matchMedia = origMatchMedia as typeof window.matchMedia;
  return act(async () => root.unmount());
});

// Catches: a fractional BTC stop shown in review, then silently rounded by the engine.
test('the phone accepts the same venue-valid BTC stop in the input, review and replay', async () => {
  const sent: ReplayDecision[] = [];
  await act(async () => {
    root.render(<MobileTicket scenario={SCENARIO} selectedSymbol="BTC-PERP" running={false} onRun={(d) => sent.push(d)} />);
  });
  const input = document.querySelector<HTMLInputElement>('input[placeholder="Stop price"]');
  expect(input?.value).toBe('49005');
  const click = async (label: string) => {
    const button = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label));
    if (!button) throw new Error(`Missing ${label}`);
    await act(async () => button.click());
  };
  await click('Review decision');
  expect(document.querySelector('.rp-m-rev-title')?.textContent).toBe('Set BTC stop at $49,005');
  expect(sent).toHaveLength(0);
  await click('Run both futures');
  expect(sent).toEqual([
    { kind: 'protect', symbol: 'BTC-PERP', stopAction: 'set', stopPrice: '49005', targetAction: 'keep', targetPrice: null },
  ]);
});

test('Desktop renders cleanly on createReplayPlug without infinite re-renders', async () => {
  const plug = createReplayPlug({
    scenario: SCENARIO,
    onDecision: async () => ({ ok: true }),
  });
  await act(async () => {
    root.render(<Desktop plug={plug} version={1} bolder={false} at={{ room: 'desk', market: 'BTC-PERP' }} />);
  });
  expect(document.querySelector('.summit')).not.toBeNull();
  expect(document.body.textContent ?? '').not.toMatch(/damaged|Saved layout unavailable/i);
});

test('reduced motion opens the receipt immediately and honors own-vs-borrowed wording without "Adds up to the cent"', async () => {
  mockReducedMotion(true);
  const winning = makeResult('692.15', '3550', '4242.15', '647.5', '100');
  // Give consistent fractional sub-cent components so the Rounding row appears and reconciles every column
  const winningWithRounding: ReplayRunResult = {
    ...winning,
    baseline: {
      ...winning.baseline,
      endEquity: '3549.992',
      change: '-747.508',
      breakdown: { pricePnl: '-747.504', liquidationPnl: '0', feesTotal: '-0.004', fundingTotal: '0' },
    },
    changed: {
      ...winning.changed,
      endEquity: '4242.15',
      change: '-55.35',
      breakdown: { pricePnl: '0', liquidationPnl: '0', feesTotal: '-55.35', fundingTotal: '0' },
    },
    difference: '692.158',
    differenceCents: '692.16',
    receipt: [
      { key: 'price', label: 'Price movement', detail: 'Market move', amount: '747.504', cents: '747.50' },
      { key: 'fees', label: 'Fees', detail: 'Taker fees', amount: '-55.346', cents: '-55.35' },
      { key: 'rounding', label: 'Rounding', detail: 'Sub-cent rounding', amount: '0.01', cents: '0.01' },
    ],
  };

  // Read/copied account says "this account", never "you"
  await act(async () => {
    root.render(
      <OutcomeView
        phone={false}
        ownAccount={false}
        scenario={SCENARIO}
        result={winningWithRounding}
        lastDecision={{ kind: 'close_all' }}
        running={false}
        onTryAgain={() => {}}
      />,
    );
  });
  const textRead = document.body.textContent ?? '';
  expect(textRead).toContain('Closing everything would have saved this account $692.16');
  expect(textRead).toContain('$3,500');
  expect(textRead).toContain('Try another decision');
  expect(textRead).toContain('Rounding');
  expect(textRead).not.toContain('Adds up to the cent');
  expect(textRead).not.toContain('Pause');

  // Person's own account says "you"
  await act(async () => {
    root.render(
      <OutcomeView
        phone={false}
        ownAccount={true}
        scenario={SCENARIO}
        result={winning}
        lastDecision={{ kind: 'close_all' }}
        running={false}
        onTryAgain={() => {}}
      />,
    );
  });
  expect(document.body.textContent ?? '').toContain('Closing everything would have saved you $692.15');

  // Worse outcome states plainly in red (.down): "would have cost ... more"
  const losing = makeResult('-33.17', '4300', '4266.83', '12.18', '10');
  await act(async () => {
    root.render(
      <OutcomeView
        phone={false}
        ownAccount={false}
        scenario={SCENARIO}
        result={losing}
        lastDecision={{ kind: 'close_all' }}
        running={false}
        onTryAgain={() => {}}
      />,
    );
  });
  const verdict = document.querySelector('h1');
  expect(verdict?.textContent).toContain('Closing everything would have cost this account $33.17 more');
  expect(verdict?.querySelector('.down')?.textContent).toContain('$33.17 more');
});

test('hidden amounts veil hides every dollar figure and chart axis label in OutcomeView', async () => {
  mockReducedMotion(true);
  const winning = makeResult('692.15', '3550', '4242.15', '647.5', '100');
  let veiled = true;
  const listeners = new Set<() => void>();
  const stopVeil = openVeil({
    read: () => veiled,
    watch: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  });
  try {
    await act(async () => {
      root.render(
        <OutcomeView
          phone={false}
          ownAccount={false}
          scenario={SCENARIO}
          result={winning}
          lastDecision={{ kind: 'close_all' }}
          running={false}
          onTryAgain={() => {}}
        />,
      );
    });
    const text = document.body.textContent ?? '';
    expect(text).toContain('••••');
    expect(text).not.toContain('692.15');
    expect(text).not.toContain('4,242.15');
    expect(text).not.toContain('3,550');
    expect(text).not.toContain('48,900');
    expect(text).not.toContain('49,199');
  } finally {
    veiled = false;
    stopVeil();
  }
});

test('phone market strip switches selected market cleanly without losing the receipt', async () => {
  mockReducedMotion(true);
  const winning = makeResult('692.15', '3550', '4242.15', '647.5', '100');
  await act(async () => {
    root.render(
      <OutcomeView
        phone={true}
        ownAccount={false}
        scenario={SCENARIO}
        result={winning}
        lastDecision={{ kind: 'close_all' }}
        running={false}
        onTryAgain={() => {}}
      />,
    );
  });
  const chips = [...document.querySelectorAll<HTMLButtonElement>('.rp-ph-chip')];
  expect(chips.length).toBe(2);
  expect(chips[0]?.getAttribute('aria-selected')).toBe('true');
  await act(async () => {
    chips[1]?.click();
  });
  expect(chips[1]?.getAttribute('aria-selected')).toBe('true');
  expect(document.querySelector('.rp-ph-selected-mkt')?.textContent).toContain('ETH');
});

test('signed-in play account uses ownAccount, shows one-sentence guidance when too short, and opens a recorded session in one press', async () => {
  const summary: ReplayScenarioSummary = {
    id: SCENARIO.id,
    title: SCENARIO.title,
    subtitle: SCENARIO.subtitle,
    source: 'recorded',
    startMs: SCENARIO.startMs,
    endMs: SCENARIO.endMs,
    markets: ['BTC-PERP', 'ETH-PERP'],
    startEquity: SCENARIO.startEquity,
  };
  const fromAddress = vi.fn(async () => ({ ok: false as const, words: 'should not be called' }));
  const ownAccount = vi.fn(async () => ({
    ok: true as const,
    value: {
      ok: false as const,
      failure: 'no_window' as const,
      words: 'Your play account needs ten complete minutes with an open position and will work from 08:13 UTC.',
    },
  }));
  const scenario = vi.fn(async () => ({ ok: true as const, value: SCENARIO }));
  const replay: ReplayPart = {
    ownOwner: still({ is: 'known', value: { address: '0x1111111111111111111111111111111111111111', unknown: false }, at: 0 }),
    scenarios: async () => ({ ok: true, value: [summary] }),
    scenario,
    fromAddress,
    ownAccount,
    run: async () => ({ ok: false, words: 'unused' }),
  };
  const plug: Plug = {
    ...createReplayPlug({ scenario: SCENARIO, onDecision: async () => ({ ok: true }) }),
    replay,
  };

  await act(async () => {
    root.render(<ReplayRoom plug={plug} back={() => {}} phone={true} />);
  });
  await act(async () => {
    await Promise.resolve();
  });

  expect(ownAccount).toHaveBeenCalledTimes(1);
  expect(fromAddress).not.toHaveBeenCalled();
  expect(document.body.textContent ?? '').toContain('will work from 08:13 UTC.');

  const recordedBtn = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Try a recorded session'));
  expect(recordedBtn).toBeDefined();
  await act(async () => {
    recordedBtn?.click();
  });
  expect(scenario).toHaveBeenCalledWith(SCENARIO.id);
  expect(document.body.textContent ?? '').toContain(SCENARIO.title);
});
