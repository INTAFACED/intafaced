import { parseAmount } from '@intafaced/ledger-client/money';
import { VENUE_LISTED, type TestInstrument } from './shared.js';

const instrument: TestInstrument = {
  market: {
    symbol: 'ETH-PERP',
    kind: 'perpetual',
    baseAsset: 'ETH',
    quoteAsset: 'USDC',
    orderTypes: ['limit', 'market'],
    timeInForce: ['GTC', 'IOC'],
    marginModes: ['isolated'],
    maxLeverageBps: 200_000,
    tickSize: parseAmount('0.1'),
    lotSize: parseAmount('0.001'),
    makerFeeBps: { known: true, value: parseAmount('1.5') },
    takerFeeBps: { known: true, value: parseAmount('4.5') },
    builderFeeCapBps: { known: true, value: parseAmount('10') },
    maintenanceMarginRate: parseAmount('0.005'),
    markPrice: parseAmount('3000'),
    contractSize: parseAmount('1'),
    status: 'trading',
    maxOrderQty: parseAmount('1000'),
    maxOrderNotional: parseAmount('100000000'),
    listedBy: VENUE_LISTED,
    triggerSources: ['mark', 'last'],
    oracle: {},
  },
  ladder: { mid: parseAmount('3000'), step: parseAmount('1') },
};

export default instrument;
