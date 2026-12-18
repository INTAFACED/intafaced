import { parseAmount } from '@intafaced/ledger-client/money';
import { HIP3_FEES, perpInstrument } from './shared.js';

export default perpInstrument(
  'XSTK',
  {
    ...HIP3_FEES,
    markPrice: parseAmount('200'),
    listedBy: { kind: 'hip3', name: 'TEST stock deployer' },
    oracleRule:
      "TEST price feed: one XSTK/USD price for a TEST stock, set by the simulator's TEST control; it reads no outside share price.",
    markRule: 'The mark price is the feed price; fills do not move it.',
    tradingHours:
      "24/7 on the venue. The TEST home market's hours are set by the simulator's TEST control; while it is closed the venue's off-hours mode applies.",
    oracle: {
      staleRule: 'While the feed is stale the mark holds at the last feed price and only reduce-only orders are taken.',
    },
    session: {
      homeMarket: 'TEST home exchange',
      offHoursMode: 'The mark holds at the last open-hours price; only limit orders inside the band are taken, at reduced leverage.',
      offHoursBand: 'Limit prices within 5% of the mark when the home market closed.',
      offHoursBandBps: 500,
      offHoursMaxLeverageBps: 20_000,
      offHoursRule:
        'Off hours XSTK-PERP takes no market orders, and only limit orders within 5% of the closing mark at up to 2x; market orders wait for the home market to reopen.',
      reopensAfterMs: 3_600_000,
    },
  },
  { mid: parseAmount('200'), step: parseAmount('0.1') },
);
