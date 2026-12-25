// @vitest-environment happy-dom
/** Guards a real fault met on beta preview: mounting Desktop inside Replay must never hit React #185 (infinite update depth). */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { ReplayDecision, ReplayScenarioPublic } from '../../plug/replay';
import Desktop from '../desk';
import { MobileTicket } from './mobile-ticket';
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
  ],
  orders: [],
  gaps: [],
};

let root: Root;

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});

afterEach(() => act(async () => root.unmount()));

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
