import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { savePreferences } from '../../../shared/preferences';
import { CoinActivity } from './CoinActivity';
import type { CoinAccount } from './coin-account';
import { YourPosition } from './YourCoin';
import type { Holding } from './deps';

import { TestSessionProvider } from '../../session';

const position: CoinAccount['positions'][number] = {
  symbol: 'BTC-PERP',
  side: 'long',
  size: '0.15',
  entryPrice: '57638.20',
  markPrice: '59000',
  unrealisedPnl: '176.38',
  marginMode: 'cross',
  margin: '864.57',
  leverageBps: 100000,
  liquidationPrice: { known: false },
};
const fill: CoinAccount['fills'][number] = {
  fillId: 'private-fill',
  venueClientOrderId: null,
  symbol: 'BTC-PERP',
  side: 'buy',
  role: 'taker',
  amount: '0.15',
  price: '57638.20',
  realisedPnl: '-23.01',
  venueFee: '0.11',
  builderFee: '0',
  feeAsset: 'USDC',
  filledAt: '2026-12-01T00:00:00Z',
};
const spot: Holding = {
  asset: 'BTC',
  class: 'crypto',
  total: '0.876',
  available: '0.776',
  inOrders: '0.1',
  usdValue: '51684',
  usdChange24h: null,
  share: null,
  priceSymbol: 'BTC/USD',
  priceUsd: '59000',
};

function panels(positions: CoinAccount['positions'], fills: CoinAccount['fills'], holding: Holding | null) {
  const account = { status: 'ready' as const, data: { wallets: 1, positions, orders: [], fills, held: null } };
  return renderToStaticMarkup(
    <TestSessionProvider value={{ userId: 'coin-user', api: {} }}>
      <YourPosition asset="BTC" account={account} holding={holding} />
      <CoinActivity name="Bitcoin" asset="BTC" account={account} own={false} />
    </TestSessionProvider>,
  );
}

afterEach(() => {
  vi.useRealTimers();
  savePreferences({ hideBalances: false });
});

// Catches: masking a figure but keeping side, leverage, percentage, entry, fill IDs or desktop-only trade text in Coin.
it('keeps masked Coin panels identical for perp, spot and no position and restores the full readings', () => {
  savePreferences({ hideBalances: false });
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-01T01:00:00Z'));
  const visible = panels([position], [fill], null);
  const held = panels([], [], spot);
  for (const value of ['Long', '57,638.20', 'private-fill', '0.15 BTC', 'app-gain', 'app-down']) expect(visible).toContain(value);
  expect(held).toContain('0.876 BTC');
  savePreferences({ hideBalances: true });
  const masked = panels([position], [fill], null);
  expect(masked).toBe(panels([], [], spot));
  expect(masked).toBe(panels([], [], null));
  expect(masked.match(/aria-label="Hidden"/g)).toHaveLength(2);
  expect(masked).not.toMatch(/private-fill|data-figure|app-gain|app-down|Long|57,638|0\.15|%|\$/);
  savePreferences({ hideBalances: false });
  expect(panels([position], [fill], null)).toBe(visible);
  expect(panels([], [], spot)).toBe(held);
});

// Catches: zero and missing results on Coin being replaced by the fee before opening the same close in Activity.
it('distinguishes a missing result, a flat close and a small loss from an opening fee', () => {
  savePreferences({ hideBalances: false });
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-01T01:00:00Z'));
  const recent = (realisedPnl: string | null, positionBefore = '-0.15') => panels([], [{ ...fill, realisedPnl, positionBefore }], null);
  expect(recent(null)).toContain('Not reported');
  expect(recent('0')).toContain('0.00 USDC');
  expect(recent('0')).not.toContain('Fee paid');
  expect(recent('-0.001')).toContain('−0.001 USDC');
  expect(recent('0', '0')).toContain('Fee paid');
});
