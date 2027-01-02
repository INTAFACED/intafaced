import { expect, it, vi } from 'vitest';
import type { Market, Plug } from '../plug.ts';
import { still } from './known.ts';
import { atTradingView, tradingViewSaid } from './tradingview.ts';

const partial = <T>(some: Partial<T>): T => some as T;
const symbolOf = (market: string): string | null => {
  const at = atTradingView(market);
  return at && new URL(at).searchParams.get('symbol');
};
// Catches: the chart of another market. Each name was read on TradingView's own page for it, 2 Jan 2027.
it('knows the same market there, or none', () => {
  expect(
    Object.fromEntries(
      [
        ...['BTC-PERP', 'kPEPE-PERP', 'kBONK-PERP', 'RENDER-PERP', 'POL-PERP', 'S-PERP', 'PAXG-PERP'],
        ...['xyz:GOLD-PERP', 'xyz:CL-PERP', 'xyz:BRENTOIL-PERP', 'xyz:TSLA-PERP', 'STX-PERP', 'xyz:STX-PERP'],
        ...['UBTC-USDC', 'HYPE-USDC'],
        // Not one of ours to know: another list, an old name, a coin counted one by one, a second pair of the same name.
        ...['io:NVDA-PERP', 'GOLD-PERP', 'RNDR-PERP', 'MATIC-PERP', 'PEPE-PERP', 'HYPE-USDC@999', 'xyz:BTC-PERP', ''],
      ].map((id) => [id, symbolOf(id)]),
    ),
  ).toEqual({
    'BTC-PERP': 'HYPERLIQUID:BTCUSDC.P',
    'kPEPE-PERP': 'HYPERLIQUID:KPEPEUSDC.P',
    'kBONK-PERP': 'HYPERLIQUID:KBONKUSDC.P',
    'RENDER-PERP': 'HYPERLIQUID:RENDERUSDC.P',
    'POL-PERP': 'HYPERLIQUID:POLUSDC.P',
    'S-PERP': 'HYPERLIQUID:SUSDC.P',
    'PAXG-PERP': 'HYPERLIQUID:PAXGUSDC.P',
    'xyz:GOLD-PERP': 'HIP3XYZ:GOLDUSDC.P',
    'xyz:CL-PERP': 'HIP3XYZ:CLUSDC.P',
    'xyz:BRENTOIL-PERP': 'HIP3XYZ:BRENTOILUSDC.P',
    'xyz:TSLA-PERP': 'HIP3XYZ:TSLAUSDC.P',
    'STX-PERP': 'HYPERLIQUID:STXUSDC.P',
    'xyz:STX-PERP': 'HIP3XYZ:STXUSDC.P',
    'UBTC-USDC': 'HYPERLIQUID:BTCUSDC',
    'HYPE-USDC': 'HYPERLIQUID:HYPEUSDC',
    'io:NVDA-PERP': null,
    'GOLD-PERP': null,
    'RNDR-PERP': null,
    'MATIC-PERP': null,
    'PEPE-PERP': null,
    'HYPE-USDC@999': null,
    'xyz:BTC-PERP': null,
    '': null,
  });
});
it('takes the candle size along', () => {
  const of = (candle: string) => new URL(atTradingView('BTC-PERP', candle)!).searchParams.get('interval');
  expect(['1m', '45m', '1h', '4h', '12h', '1d', '3d', '1w', '1M'].map(of)).toEqual(['1', '45', '60', '240', '720', 'D', '3D', 'W', 'M']);
});
it('is found in Search for the market in front or the one that is named, and carries nothing of the person', () => {
  const market = (id: string, base: string, name: string) => ({ id, base, name, quote: 'USDC', kind: 'perp', group: 'crypto' }) as Market,
    plug = partial<Plug>({
      markets: still({
        is: 'known',
        value: [market('BTC-PERP', 'BTC', 'Bitcoin'), market('xyz:GOLD-PERP', 'GOLD', 'Gold'), market('NEW-PERP', 'NEW', 'New')],
        at: 0,
      }),
    }),
    open = vi.fn();
  vi.stubGlobal('window', { open });
  expect(tradingViewSaid(plug, 'NEW-PERP', 'tradingview')).toBeNull();
  expect(tradingViewSaid(plug, 'BTC-PERP', 'open new in tradingview')).toBeNull();
  for (const said of ['tradingview', 'Trading V', 'open this chart in tradingview'])
    expect(tradingViewSaid(plug, 'BTC-PERP', said)!.now!()).toBe('Bitcoin');
  // Enter on any of these would have left the app (#23205).
  for (const said of ['chain', 'open', 'that', 'into', 'trading', 'chart']) expect(tradingViewSaid(plug, 'BTC-PERP', said)).toBeNull();
  tradingViewSaid(plug, 'BTC-PERP', 'Open gold in Trading View', () => '4h')!.go();
  expect(open.mock.calls).toEqual([
    ['https://www.tradingview.com/chart/?symbol=HIP3XYZ%3AGOLDUSDC.P&interval=240', '_blank', 'noopener,noreferrer'],
  ]);
  vi.unstubAllGlobals();
});
