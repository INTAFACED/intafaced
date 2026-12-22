import { div, mul, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { TradeError } from '../spot/types.js';
import { venueBoundPrice } from './venue-price.js';

export function requireCloseSlippageBps(bps: number | null | undefined): bigint {
  if (bps == null || !Number.isInteger(bps) || bps < 1 || bps > 5000) {
    throw new TradeError(
      'TRADE_CLOSE_SLIPPAGE_BPS is unset or not an integer 1–5000 — no stop or reduce-only close is priced rather than invent a tolerance',
      'trade.close_slippage_unset',
    );
  }
  return BigInt(bps);
}

export function closeTolerancePrice(side: 'buy' | 'sell', from: Amount, bps: number | null | undefined): Amount {
  const tolerance = requireCloseSlippageBps(bps);
  const tenThousand = parseAmount('10000');
  return side === 'sell'
    ? div(mul(from, parseAmount(String(10_000n - tolerance))), tenThousand, 'floor')
    : div(mul(from, parseAmount(String(10_000n + tolerance))), tenThousand, 'ceil');
}

export function stopWorstPrice(
  side: 'buy' | 'sell',
  stop: { readonly from: Amount; readonly tick: Amount; readonly closeSlippageBps: number | null | undefined },
): Amount {
  return venueBoundPrice(side, {
    moved: closeTolerancePrice(side, stop.from, stop.closeSlippageBps),
    reference: stop.from,
    tick: stop.tick,
  });
}
