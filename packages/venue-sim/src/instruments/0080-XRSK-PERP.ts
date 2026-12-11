import { parseAmount } from '@intafaced/ledger-client/money';
import { VENUE_LISTED, type TestInstrument } from './shared.js';

const instrument: TestInstrument = {
  market: {
    symbol: 'XRSK-PERP',
    kind: 'perpetual',
    baseAsset: 'XRSK',
    quoteAsset: 'USDC',
    orderTypes: ['limit', 'market'],
    timeInForce: ['GTC', 'IOC'],
    marginModes: ['isolated'],
    maxLeverageBps: 200_000,
    tickSize: parseAmount('0.01'),
    lotSize: parseAmount('0.1'),
    makerFeeBps: { known: true, value: parseAmount('1.5') },
    takerFeeBps: { known: true, value: parseAmount('4.5') },
    builderFeeCapBps: { known: true, value: parseAmount('10') },
    markPrice: parseAmount('100'),
    contractSize: parseAmount('1'),
    status: 'trading',
    maxOrderQty: parseAmount('1000'),
    maxOrderNotional: parseAmount('1000000'),
    priceBandBps: parseAmount('500'),
    listedBy: VENUE_LISTED,
    oracle: {},
    marginTiers: [
      { fromNotional: parseAmount('0'), maxLeverageBps: 200_000, maintenanceRate: parseAmount('0.025') },
      { fromNotional: parseAmount('5000'), maxLeverageBps: 100_000, maintenanceRate: parseAmount('0.05') },
      { fromNotional: parseAmount('25000'), maxLeverageBps: 50_000, maintenanceRate: parseAmount('0.1') },
    ],
    collateral: [{ asset: 'USDC', haircut: { known: true, value: parseAmount('0') } }],
    openInterestCap: parseAmount('1000'),
  },
};

export default instrument;
