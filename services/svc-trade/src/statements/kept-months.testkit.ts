import type { KeptMonth } from '@intafaced/contracts/trade-kept-months-procedures';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';

export const OPENING = { at: '2026-10-03T09:12:00.000Z', value: '100', made: '0', prices: [] };

/** A month that comes to its end: `gain` from trading and nothing else. */
export function month([id, start, gain]: readonly [id: string, start: string, gain: string], over: Partial<KeptMonth> = {}): KeptMonth {
  const begins = new Date(`${id}-01T00:00:00.000Z`);
  return {
    id,
    from: begins.toISOString(),
    to: new Date(Date.UTC(begins.getUTCFullYear(), begins.getUTCMonth() + 1)).toISOString(),
    start,
    in: '0',
    out: '0',
    apart: '0',
    trading: gain,
    coins: '0',
    funding: '0',
    fees: '0',
    corrected: '0',
    end: formatAmount(parseAmount(start) + parseAmount(gain)),
    made: gain,
    prices: [{ asset: 'HYPE', price: '41.2' }],
    note: null,
    ...over,
  };
}
export const OCTOBER = month(['2026-10', '100', '5.25'], { from: OPENING.at });
