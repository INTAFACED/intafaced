// @vitest-environment happy-dom
/** Guards real faults met on beta preview and layout/accessibility invariants for Both futures. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cmp } from '../../base/dec';
import { still } from '../../base/known';
import type { AskedSource } from '../../base/replay-of';
import { openVeil } from '../../base/veil';
import { createReplay } from '../../live/replay';
import type { Store } from '../../live/store';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Plug } from '../../plug';
import type { Book, Copied, CopyNow, CopyPart, Found } from '../../plug/copy';
import type {
  ReplayDecision,
  ReplayOwnLookupOptions,
  ReplayOwnOwner,
  ReplayPart,
  ReplayRunResult,
  ReplayScenarioPublic,
  ReplayScenarioSummary,
  ReplayTrade,
} from '../../plug/replay';
import Desktop from '../desk';
import { ReplayRoom } from './index';
import { MobileTicket } from './mobile-ticket';
import { AskOf } from '../phone/ten/ask';
import { OutcomeView } from './outcome';
import { createReplayPlug } from './replay-plug';
import { eightHoursAhead } from './ahead.testkit';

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
  eightHoursAhead();
  origMatchMedia = window.matchMedia;
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});

afterEach(() => {
  vi.restoreAllMocks();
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

// Catches: a short whose exchange-side end is far away or unknown offered a stop on the wrong side of the price, or a press that sends another decision than it names.
test('an account’s ten minutes on the phone: each of the four choices sends exactly what it names, and a short’s stop stands above the price', async () => {
  const sent: ReplayDecision[] = [];
  const [btc] = SCENARIO.positions;
  for (const liquidationPrice of [null, '99999']) {
    const short: ReplayScenarioPublic = { ...SCENARIO, positions: [{ ...btc!, side: 'short', liquidationPrice }] };
    await act(async () =>
      root.render(<AskOf key={liquidationPrice} hour={short} market="BTC-PERP" own={false} running={false} onRun={(d) => sent.push(d)} />),
    );
    const press = async (label: string) => {
      const button = [...document.querySelectorAll('button')].find((b) => b.textContent?.startsWith(label));
      if (!button) throw new Error(`Missing ${label}`);
      await act(async () => button.click());
    };
    expect(document.querySelector('h1')?.textContent).toBe('This account was short 2.5 BTC.');
    expect(document.body.textContent).not.toMatch(/no stop/i);
    await press('Close');
    await press('Reverse');
    await press('Do nothing');
    expect(sent.splice(0)).toEqual([
      { kind: 'close', symbol: 'BTC-PERP', share: '1', orderType: 'market', price: null },
      { kind: 'flip', symbol: 'BTC-PERP' },
      null,
    ]);
    await press('Set a stop');
    expect(sent).toHaveLength(0);
    const said = document.querySelector('.tn-pick output')?.textContent?.replace(',', '');
    await press('Set this stop');
    const [stop] = sent.splice(0);
    if (stop?.kind !== 'protect' || !stop.stopPrice) throw new Error('No stop was sent');
    expect(stop.stopPrice).toBe(said);
    expect(cmp(stop.stopPrice, btc!.markPrice)).toBe(1);
  }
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

// Catches: the second position disappears from the charts while both markets are changing.
test('the desktop race shows both markets at the current step, then the leading market on the receipt', async () => {
  mockReducedMotion(false);
  // Hold the first frame. An async act can otherwise run the whole ten seconds before the first assertion.
  vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1);
  const result = makeResult('692.15', '3550', '4242.15', '647.5', '100');
  await act(async () => {
    root.render(
      <OutcomeView
        phone={false}
        ownAccount={false}
        scenario={SCENARIO}
        result={result}
        lastDecision={{ kind: 'close_all' }}
        running={false}
        onTryAgain={() => {}}
      />,
    );
  });
  const titles = () => [...document.querySelectorAll('.rp-mini-pane .title')].map((title) => title.textContent);
  expect(titles()).toEqual([expect.stringContaining('BTC · 1m$49,199'), expect.stringContaining('ETH · 1m$3,100')]);
  expect(document.querySelectorAll('.rp-race-side .rp-chart-box')).toHaveLength(2);
  const choose = [...document.querySelectorAll<HTMLButtonElement>('.rp-m-row')].find((row) => row.textContent?.includes('ETH'))!;
  await act(async () => choose.click());
  expect(titles()[0]).toContain('ETH · 1m$3,100');
  const skip = [...document.querySelectorAll('button')].find((button) => button.textContent === 'Skip to receipt')!;
  await act(async () => skip.click());
  expect(document.querySelectorAll('.rp-done-right .rp-chart-box')).toHaveLength(1);
  expect(document.querySelector('.rp-done-right')?.textContent).toContain('BTC · 1m$48,900');
});

// Catches: the minutes end by themselves under the thumb that wanted "Skip to receipt", and the press leads away from the result nobody has read yet.
test.each([true, false])('a press meant for "Skip to receipt" never leads away from the result (phone: %s)', async (phone) => {
  mockReducedMotion(false);
  vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1);
  let now = 1_000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const away = vi.fn();
  await act(async () => {
    root.render(
      <OutcomeView
        phone={phone}
        ownAccount={false}
        scenario={SCENARIO}
        result={makeResult('692.15', '3550', '4242.15', '647.5', '100')}
        lastDecision={{ kind: 'close_all' }}
        running={false}
        onOwn={away}
        onTryAgain={away}
      />,
    );
  });
  const press = (name: string) =>
    act(async () => [...document.querySelectorAll('button')].find((button) => button.textContent === name)!.click());
  await press('Skip to receipt');
  now += 200;
  await press('Now with my own trades');
  await press('Try another decision');
  expect(away).not.toHaveBeenCalled();
  now += 600;
  await press('Now with my own trades');
  await press('Try another decision');
  expect(away).toHaveBeenCalledTimes(2);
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

// Catches: "$0.00, $0.00, $0.00" for the only market right under a difference of $1,085.51, and praise for closing told to somebody who did nothing (26 Dec 2026).
test('an outcome decided on the desk speaks to who decided it, and leads on to their own trades', async () => {
  mockReducedMotion(true);
  const both = makeResult('692.15', '3550', '4242.15', '647.5', '100'),
    result = { ...both, priceByMarket: both.priceByMarket?.slice(0, 1) },
    own = vi.fn();
  const draw = (lastDecision: ReplayDecision, onOwn?: () => void) =>
    act(async () =>
      root.render(
        <OutcomeView
          phone={false}
          ownAccount={false}
          recorded
          onOwn={onOwn}
          scenario={{ ...SCENARIO, positions: SCENARIO.positions.slice(0, 1) }}
          result={result}
          lastDecision={lastDecision}
          running={false}
          onTryAgain={() => {}}
        />,
      ),
    );
  await draw({ kind: 'close', symbol: 'BTC-PERP', share: '1', orderType: 'market', price: null }, own);
  expect(document.querySelector('h1')?.textContent).toBe('Closing saved you $692.15');
  expect(document.body.textContent).toContain('Not your money.');
  expect(document.body.textContent).toContain('What happened');
  expect(document.body.textContent).not.toContain('By market');
  const on = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Now with my own trades');
  await act(async () => on?.click());
  expect(own).toHaveBeenCalledOnce();

  await draw(null);
  expect(document.querySelector('h1')?.textContent).toBe('Doing nothing cost you $692.15');
  expect(document.body.textContent).not.toContain('Now with my own trades');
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
  expect(document.body.textContent ?? '').toContain('will work from 16:13.');

  const recordedBtn = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Try a recorded session'));
  expect(recordedBtn).toBeDefined();
  await act(async () => {
    recordedBtn?.click();
  });
  expect(scenario).toHaveBeenCalledWith(SCENARIO.id);
  expect(document.body.textContent ?? '').toContain(SCENARIO.title);
});

// Catches: ReplayRoom with `trade` prop failing to name that trade, silently falling back to another trade on failure, or omitting the button to costliest ten minutes.
test('ReplayRoom with trade prop names that trade, refuses silent fallback on error, and offers costliest ten minutes on press', async () => {
  const ethOpenedAt = Date.parse('2026-12-26T08:50:15Z');
  const ethClosedAt = Date.parse('2026-12-26T08:55:40Z');
  const ethStartMs = Date.parse('2026-12-26T08:51:00Z');
  const ethTrade: ReplayTrade = { market: 'ETH-PERP', openedAt: ethOpenedAt, closedAt: ethClosedAt };
  const ethScenario: ReplayScenarioPublic = {
    ...SCENARIO,
    id: 'own-eth-trade',
    title: 'Your ETH trade',
    source: 'practice',
    tradeScoped: true,
    startMs: ethStartMs,
    endMs: ethStartMs + 10 * 60_000,
    primaryMarket: 'ETH-PERP',
  };
  const wholeScenario: ReplayScenarioPublic = {
    ...SCENARIO,
    id: 'own-whole',
    title: 'Your play account · BTC ten minutes',
    source: 'practice',
    startMs: Date.parse('2026-12-26T07:10:00Z'),
    endMs: Date.parse('2026-12-26T07:20:00Z'),
    primaryMarket: 'BTC-PERP',
  };

  // 1. Success path: names the trade ("Your ETH trade · 26 Dec, 16:51") instead of "Your costliest ten minutes"
  const callsOk: (ReplayOwnLookupOptions | undefined)[] = [];
  const toTrades = vi.fn();
  const replayOk: ReplayPart = {
    ownOwner: still({ is: 'known', value: { address: '0x1111111111111111111111111111111111111111', unknown: false }, at: 0 }),
    scenarios: async () => ({ ok: true, value: [] }),
    scenario: async () => ({ ok: false, words: 'unused' }),
    fromAddress: async () => ({ ok: false, words: 'unused' }),
    ownAccount: async (opts) => {
      callsOk.push(opts);
      return { ok: true, value: { ok: true, scenario: ethScenario } };
    },
    run: async () => ({ ok: false, words: 'unused' }),
  };
  const plugOk: Plug = { ...createReplayPlug({ scenario: SCENARIO, onDecision: async () => ({ ok: true }) }), replay: replayOk };

  await act(async () => {
    root.render(<ReplayRoom key="trade-ok" plug={plugOk} back={() => {}} toTrades={toTrades} phone={false} trade={ethTrade} />);
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(callsOk).toHaveLength(1);
  expect(callsOk[0]?.trade).toEqual(ethTrade);
  const headText = document.body.textContent ?? '';
  expect(headText).toContain('Your ETH trade');
  expect(headText).toContain('26 Dec, 16:51');
  // Catches: a desk that looks like the real one with nothing that says what to do there or that it isn't (seen on the beta on 26 Dec 2026).
  expect(headText).toContain('Change one decision. The next ten minutes are hidden.');
  expect(headText).toContain('Simulation · Account untouched');
  await act(async () => document.querySelector<HTMLButtonElement>('.back-to')!.click());
  expect(toTrades).toHaveBeenCalledOnce();
  expect(headText).not.toContain('Your costliest ten minutes');

  // 2. Failure path: shows one plain sentence why (zero silent fallback) + button to open costliest ten minutes
  const callsFail: (ReplayOwnLookupOptions | undefined)[] = [];
  const replayFail: ReplayPart = {
    ownOwner: still({ is: 'known', value: { address: '0x1111111111111111111111111111111111111111', unknown: false }, at: 0 }),
    scenarios: async () => ({ ok: true, value: [] }),
    scenario: async () => ({ ok: false, words: 'unused' }),
    fromAddress: async () => ({ ok: false, words: 'unused' }),
    ownAccount: async (opts) => {
      callsFail.push(opts);
      if (opts?.trade) {
        return {
          ok: true,
          value: {
            ok: false,
            failure: 'no_window',
            words: 'Your ETH trade opened and closed within the same minute, so there is no full minute while it was open to replay.',
          },
        };
      }
      return { ok: true, value: { ok: true, scenario: wholeScenario } };
    },
    run: async () => ({ ok: false, words: 'unused' }),
  };
  const plugFail: Plug = { ...createReplayPlug({ scenario: SCENARIO, onDecision: async () => ({ ok: true }) }), replay: replayFail };

  await act(async () => {
    root.render(<ReplayRoom key="trade-fail" plug={plugFail} back={() => {}} phone={true} trade={ethTrade} />);
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(callsFail).toHaveLength(1);
  expect(callsFail[0]?.trade).toEqual(ethTrade);
  expect(document.body.textContent ?? '').toContain('within the same minute');
  const openCostliestBtn = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Open your costliest ten minutes'));
  expect(openCostliestBtn).toBeDefined();

  // Pressing the button explicitly opens the whole account's costliest ten minutes (no `trade`)
  await act(async () => {
    openCostliestBtn?.click();
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(callsFail).toHaveLength(2);
  expect(callsFail[1]?.trade).toBeUndefined();
  expect(document.body.textContent ?? '').toContain('Your costliest ten minutes');
});

// Catches: older svc-trade or older test-venue ignoring `trade` and returning another window instead of refusing.
test('createReplay refuses older services that reject or silently ignore `trade` on ownAccount', async () => {
  const ownerStore: Store<ReplayOwnOwner> = {
    read: () => ({ address: '0x1111111111111111111111111111111111111111', unknown: false }),
    watch: () => () => {},
  };
  const ethTrade: ReplayTrade = {
    market: 'ETH-PERP',
    openedAt: Date.parse('2026-12-26T08:50:15Z'),
    closedAt: Date.parse('2026-12-26T08:55:40Z'),
  };
  const ethStartMs = Date.parse('2026-12-26T08:51:00Z');
  const validScoped: ReplayScenarioPublic = {
    ...SCENARIO,
    id: 'own-eth-ok',
    source: 'practice',
    tradeScoped: true,
    startMs: ethStartMs,
    endMs: ethStartMs + 10 * 60_000,
    primaryMarket: 'ETH-PERP',
  };

  let ownHandler: (input: unknown) => Promise<ApiResult<unknown>> = async () => ({
    ok: false,
    reason: 'error',
    status: 400,
    message: 'Unrecognized key: "trade"',
  });
  const call = async (proc: { readonly path: string }, input: unknown): Promise<ApiResult<unknown>> => {
    if (proc.path === 'replay.scenarios') return { ok: true, data: { scenarios: [] } };
    if (proc.path === 'replay.own') return ownHandler(input);
    return { ok: false, reason: 'error', message: 'unexpected' };
  };
  const fakeApi: Pick<ApiClient, 'call'> = { call: call as ApiClient['call'] };

  const client = createReplay(() => fakeApi, ownerStore);
  expect((await client.scenarios()).ok).toBe(true);

  // 1. Older svc-trade rejects unknown `trade` key with 400 -> plain refusal
  const olderGateway = await client.ownAccount?.({ trade: ethTrade });
  expect(olderGateway?.ok).toBe(false);
  if (olderGateway && !olderGateway.ok) {
    expect(olderGateway.words).toContain('updated service');
  }

  // 2. Older test-venue ignores `trade` and answers with an unscoped whole-account scenario -> refused!
  ownHandler = async () => ({
    ok: true,
    data: { lookup: { id: 'l1', state: 'done', ahead: 0, phase: 'Ready', outcome: { ok: true, scenario: SCENARIO } } },
  });
  const olderVenue = await client.ownAccount?.({ trade: ethTrade });
  expect(olderVenue?.ok).toBe(false);
  if (olderVenue && !olderVenue.ok) {
    expect(olderVenue.words).toContain('updated service');
  }

  // 3. Updated service returns tradeScoped: true inside [firstFullMin, closedAt] holding ETH-PERP -> accepted!
  ownHandler = async () => ({
    ok: true,
    data: { lookup: { id: 'l2', state: 'done', ahead: 0, phase: 'Ready', outcome: { ok: true, scenario: validScoped } } },
  });
  const okRes = await client.ownAccount?.({ trade: ethTrade });
  expect(okRes?.ok).toBe(true);
  if (okRes?.ok && okRes.value.ok) {
    expect(okRes.value.scenario.id).toBe('own-eth-ok');
    expect(okRes.value.scenario.tradeScoped).toBe(true);
  }
});

// Catches: partial search falsely claiming "Costliest ten minutes" in the room headline on desktop or phone.
test('ReplayRoom titles partial searches "A costly ten minutes" and exhaustive ones "Costliest ten minutes"', async () => {
  const partialPublic: ReplayScenarioPublic = {
    ...SCENARIO,
    id: 'addr-partial',
    title: '0x92cb…859c · BTC ten minutes',
    source: 'address',
    address: '0x92cbb22a9b9fc01da9914c9b39ed904dd61b859c',
    partialSearch: true,
  };
  const exhaustivePublic: ReplayScenarioPublic = {
    ...SCENARIO,
    id: 'addr-full',
    title: '0xeb2c…0118 · BTC ten minutes',
    source: 'address',
    address: '0xeb2c29a8917422b3ff466f74539b206318c40118',
  };
  const partialOwn: ReplayScenarioPublic = {
    ...SCENARIO,
    id: 'own-partial',
    title: 'Your play account · BTC ten minutes',
    source: 'practice',
    address: null,
    partialSearch: true,
  };

  const makePickerPlug = (sc: ReplayScenarioPublic): Plug => ({
    ...createReplayPlug({ scenario: sc, onDecision: async () => ({ ok: true }) }),
    replay: {
      scenarios: async () => ({ ok: true, value: [] }),
      scenario: async () => ({ ok: false, words: 'unused' }),
      fromAddress: async () => ({ ok: true, value: { ok: true, scenario: sc } }),
      run: async () => ({ ok: false, words: 'unused' }),
    },
  });

  const submitAddress = async (addr: string) => {
    const input = document.querySelector<HTMLInputElement>('input[placeholder*="0x"]');
    const btn = document.querySelector<HTMLButtonElement>('form.rp-picker-form button[type="submit"]');
    if (!input || !btn) throw new Error('Missing address picker');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, addr);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      btn.click();
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  await act(async () => {
    root.render(<ReplayRoom key="partial-phone" plug={makePickerPlug(partialPublic)} back={() => {}} phone={true} />);
  });
  await act(async () => {
    await Promise.resolve();
  });
  await submitAddress('0x92cbb22a9b9fc01da9914c9b39ed904dd61b859c');
  const partialText = document.body.textContent ?? '';
  expect(partialText).toContain('A costly ten minutes');
  expect(partialText).not.toContain('Costliest ten minutes');

  await act(async () => {
    root.render(<ReplayRoom key="full-phone" plug={makePickerPlug(exhaustivePublic)} back={() => {}} phone={true} />);
  });
  await act(async () => {
    await Promise.resolve();
  });
  await submitAddress('0xeb2c29a8917422b3ff466f74539b206318c40118');
  const fullText = document.body.textContent ?? '';
  expect(fullText).toContain('Costliest ten minutes');
  expect(fullText).not.toContain('A costly ten minutes');

  const ownPlug: Plug = {
    ...createReplayPlug({ scenario: partialOwn, onDecision: async () => ({ ok: true }) }),
    replay: {
      ownOwner: still({ is: 'known', value: { address: '0x1111111111111111111111111111111111111111', unknown: false }, at: 0 }),
      scenarios: async () => ({ ok: true, value: [] }),
      scenario: async () => ({ ok: false, words: 'unused' }),
      fromAddress: async () => ({ ok: false, words: 'unused' }),
      ownAccount: async () => ({ ok: true, value: { ok: true, scenario: partialOwn } }),
      run: async () => ({ ok: false, words: 'unused' }),
    },
  };
  await act(async () => {
    root.render(<ReplayRoom key="own-partial-phone" plug={ownPlug} back={() => {}} phone={true} />);
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  const ownPartialText = document.body.textContent ?? '';
  expect(ownPartialText).toContain('A costly ten minutes of yours');
  expect(ownPartialText).not.toContain('Your costliest ten minutes');
});

// Catches: standing play-account stops omitted from replay-plug/MobileTicket, or public addresses showing fake "no stop" warnings.
test('replay-plug and MobileTicket surface standing stops honestly and suppress fake no-stop warnings on public addresses', async () => {
  const withStop: ReplayScenarioPublic = {
    ...SCENARIO,
    id: 'own-with-stop',
    source: 'practice',
    orders: [
      {
        id: 'stop-1',
        symbol: 'BTC-PERP',
        side: 'sell',
        kind: 'stop',
        price: '44000',
        triggerPrice: '48800',
        size: '2.5',
        reduceOnly: true,
      },
    ],
  };
  const publicAddr: ReplayScenarioPublic = {
    ...SCENARIO,
    id: 'addr-no-orders',
    source: 'address',
    address: '0xeb2c29a8917422b3ff466f74539b206318c40118',
    orders: [],
  };

  // 1. Practice scenario with a standing stop exposes stop + armed guard on Desk plug and only warns on truly unprotected ETH.
  const plugWithStop = createReplayPlug({ scenario: withStop, onDecision: async () => ({ ok: true }) });
  const posKnown = plugWithStop.positions.read();
  expect(posKnown.is).toBe('known');
  if (posKnown.is === 'known') {
    const btc = posKnown.value.find((p) => p.market === 'BTC-PERP');
    expect(btc?.stop?.trigger).toBe('48800');
    expect(btc?.guards?.length).toBe(1);
    expect(btc?.guards?.[0]?.state).toBe('armed');
    expect(btc?.guardsRead).toBe('known');
  }
  const dangersKnown = plugWithStop.dangers.read();
  expect(dangersKnown.is).toBe('known');
  if (dangersKnown.is === 'known') {
    expect(dangersKnown.value.some((d) => d.market === 'BTC-PERP')).toBe(false);
    expect(dangersKnown.value.some((d) => d.market === 'ETH-PERP')).toBe(true);
  }

  // 2. Public Hyperliquid scenario suppresses fake "no stop" dangers while keeping guardsRead: 'known' so Desk protect stays editable.
  const plugAddr = createReplayPlug({ scenario: publicAddr, onDecision: async () => ({ ok: true }) });
  const addrDangers = plugAddr.dangers.read();
  expect(addrDangers.is).toBe('known');
  if (addrDangers.is === 'known') {
    expect(addrDangers.value).toHaveLength(0);
  }
  const addrPos = plugAddr.positions.read();
  expect(addrPos.is).toBe('known');
  if (addrPos.is === 'known') {
    expect(addrPos.value.every((p) => p.guardsRead === 'known')).toBe(true);
  }

  // 3. MobileTicket displays standing stop + Remove stop action (sending stopAction: 'none') on practice, and plain note on public addresses.
  const sent: ReplayDecision[] = [];
  await act(async () => {
    root.render(<MobileTicket scenario={withStop} selectedSymbol="BTC-PERP" running={false} onRun={(d) => sent.push(d)} />);
  });
  expect(document.body.textContent ?? '').toContain('Standing stop at this minute:');
  expect(document.body.textContent ?? '').toContain('$48,800');
  const removeBtn = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Remove stop'));
  expect(removeBtn).toBeDefined();
  await act(async () => removeBtn?.click());
  const runBtn = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Run both futures'));
  await act(async () => runBtn?.click());
  expect(sent).toEqual([
    { kind: 'protect', symbol: 'BTC-PERP', stopAction: 'none', stopPrice: null, targetAction: 'keep', targetPrice: null },
  ]);

  await act(async () => {
    root.render(<MobileTicket key="addr-ticket" scenario={publicAddr} selectedSymbol="BTC-PERP" running={false} onRun={() => {}} />);
  });
  expect(document.body.textContent ?? '').toContain('A stop that stood then may be missing: Hyperliquid doesn’t show them all.');

  // A public address whose orders of that minute are all told: no stop there is a fact, on the desk and on the phone.
  const allTold: ReplayScenarioPublic = { ...publicAddr, id: 'addr-all-told', ordersWhole: true };
  const dangersTold = createReplayPlug({ scenario: allTold, onDecision: async () => ({ ok: true }) }).dangers.read();
  expect(dangersTold.is === 'known' && dangersTold.value.some((d) => d.market === 'BTC-PERP')).toBe(true);
  await act(async () => {
    root.render(<MobileTicket key="told-ticket" scenario={allTold} selectedSymbol="BTC-PERP" running={false} onRun={() => {}} />);
  });
  expect(document.body.textContent ?? '').not.toContain('may be missing');

  // 4. Waiting entry trigger (reduceOnly: false, buy-stop above a long) must NOT look like a protective stop or silence "no stop".
  const withEntryTrigger: ReplayScenarioPublic = {
    ...SCENARIO,
    id: 'own-entry-trigger',
    source: 'practice',
    orders: [
      {
        id: 'entry-stop-1',
        symbol: 'BTC-PERP',
        side: 'buy',
        kind: 'stop',
        price: '51000',
        triggerPrice: '50500',
        size: '1',
        reduceOnly: false,
      },
    ],
  };
  const plugEntry = createReplayPlug({ scenario: withEntryTrigger, onDecision: async () => ({ ok: true }) });
  const entryPos = plugEntry.positions.read();
  expect(entryPos.is).toBe('known');
  if (entryPos.is === 'known') {
    const btc = entryPos.value.find((p) => p.market === 'BTC-PERP');
    expect(btc?.stop).toBeNull();
    expect(btc?.guards).toEqual([]);
  }
  const entryDangers = plugEntry.dangers.read();
  expect(entryDangers.is).toBe('known');
  if (entryDangers.is === 'known') {
    expect(entryDangers.value.some((d) => d.market === 'BTC-PERP')).toBe(true);
  }
  const entryOrders = plugEntry.orders.read();
  expect(entryOrders.is).toBe('known');
  if (entryOrders.is === 'known') {
    expect(entryOrders.value).toHaveLength(1);
  }
  await act(async () => {
    root.render(<MobileTicket key="entry-ticket" scenario={withEntryTrigger} selectedSymbol="BTC-PERP" running={false} onRun={() => {}} />);
  });
  const entryTicketText = document.body.textContent ?? '';
  expect(entryTicketText).toContain('Set stop');
  expect(entryTicketText).not.toContain('Standing stop');
  expect(entryTicketText).not.toContain('Remove stop');

  // 5. Practice scenario with omitted legacy orders does not falsely raise "no stop" dangers.
  const incompleteLegacy: ReplayScenarioPublic = {
    ...SCENARIO,
    id: 'own-incomplete-orders',
    source: 'practice',
    orders: [],
    gaps: ['1 older order has incomplete lifecycle history and was left out of the starting book.'],
  };
  const plugIncomplete = createReplayPlug({ scenario: incompleteLegacy, onDecision: async () => ({ ok: true }) });
  const incompleteDangers = plugIncomplete.dangers.read();
  expect(incompleteDangers.is).toBe('known');
  if (incompleteDangers.is === 'known') {
    expect(incompleteDangers.value).toHaveLength(0);
  }
});

// Catches: the ten minutes of somebody else's account under "this account had ten costly minutes" (up to three others were tried, 26 Dec 2026).
test('a borrowed account is replayed itself or not at all, whichever others are on offer', async () => {
  const words = 'No complete ten minutes were found in this account.';
  const fromAddress = vi.fn(async () => ({ ok: true as const, value: { ok: false as const, failure: 'no_window' as const, words } }));
  const plugOf = (book: string | null) => {
    const found = { address: null, book } as Found;
    const plug: Plug = {
      ...createReplayPlug({ scenario: SCENARIO, onDecision: async () => ({ ok: true }) }),
      copy: {
        now: still<CopyNow>({ is: 'known', value: { at: 'read', found, asks: null, refused: null, made: null }, at: 0 }),
        books: still({ is: 'known', value: ['1', '2', '3'].map((id) => ({ id }) as Book), at: 0 }),
      } as Partial<CopyPart> as CopyPart,
      replay: {
        scenarios: async () => ({ ok: true, value: [] }),
        scenario: async () => ({ ok: false, words: 'unused' }),
        fromAddress,
        run: async () => ({ ok: false, words: 'unused' }),
      },
    };
    return plug;
  };
  const open = async (book: string | null) => {
    await act(async () => root.render(<ReplayRoom key={book} plug={plugOf(book)} back={() => {}} phone={false} />));
    await act(async () => {
      await Promise.resolve();
    });
    return document.body.textContent ?? '';
  };
  expect(await open('7')).toContain(words);
  expect(fromAddress.mock.calls.map(([from]: unknown[]) => from)).toEqual([{ book: '7' }]);

  expect(await open(null)).toContain('This account was borrowed too long ago to find its ten minutes.');
  expect(fromAddress).toHaveBeenCalledTimes(1);
});

// Catches: "Your play account needs ten complete minutes" for somebody who asked for the ten minutes of the account they had copied (#19944).
test('a copy opens the account it was made of when that was asked for, and otherwise its own ten minutes', async () => {
  const words = 'TEST: the copied account was searched.',
    ownWords = 'TEST: the play account was searched.';
  const fromAddress = vi.fn<ReplayPart['fromAddress']>(async () => ({ ok: true, value: { ok: false, failure: 'no_window', words } }));
  const ownAccount = vi.fn(async () => ({
    ok: true as const,
    value: { ok: false as const, failure: 'no_window' as const, words: ownWords },
  }));
  const plug: Plug = {
    ...createReplayPlug({ scenario: SCENARIO, onDecision: async () => ({ ok: true }) }),
    copy: {
      now: still<CopyNow>({
        is: 'known',
        value: { at: 'copied', made: { address: null, copied: 5 } as Copied, found: null, asks: null, refused: null },
        at: 0,
      }),
    } as Partial<CopyPart> as CopyPart,
    replay: {
      ownOwner: still<ReplayOwnOwner>({ is: 'known', value: { address: `0x${'1'.repeat(40)}`, unknown: false }, at: 0 }),
      scenarios: async () => ({ ok: true, value: [] }),
      scenario: async () => ({ ok: false, words: 'unused' }),
      fromAddress,
      ownAccount,
      run: async () => ({ ok: false, words: 'unused' }),
    },
  };
  const open = async (key: string, source: AskedSource | null) => {
    await act(async () => root.render(<ReplayRoom key={key} plug={plug} back={() => {}} phone={false} source={source} />));
    await act(async () => {
      await Promise.resolve();
    });
    return document.body.textContent ?? '';
  };
  expect(await open('asked', { from: { book: '7' }, copied: 5 })).toContain(words);
  expect(fromAddress.mock.calls.map(([from]) => from)).toEqual([{ book: '7' }]);
  expect(ownAccount).not.toHaveBeenCalled();

  // From the search, or left over from another copy: what they did on this one.
  expect(await open('search', null)).toContain(ownWords);
  expect(await open('another copy', { from: { book: '7' }, copied: 4 })).toContain(ownWords);
  expect(fromAddress).toHaveBeenCalledTimes(1);
});
