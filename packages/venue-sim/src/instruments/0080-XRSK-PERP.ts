import { parseAmount } from '@intafaced/ledger-client/money';
import { perpInstrument, USDC_COLLATERAL } from './shared.js';

export default perpInstrument('XRSK', {
  maxLeverageBps: 200_000,
  maintenanceMarginRate: undefined,
  priceBandBps: parseAmount('500'),
  marginTiers: [
    { fromNotional: parseAmount('0'), maxLeverageBps: 200_000, maintenanceRate: parseAmount('0.025') },
    { fromNotional: parseAmount('5000'), maxLeverageBps: 100_000, maintenanceRate: parseAmount('0.05') },
    { fromNotional: parseAmount('25000'), maxLeverageBps: 50_000, maintenanceRate: parseAmount('0.1') },
  ],
  collateral: USDC_COLLATERAL,
  openInterestCap: parseAmount('1000'),
});
