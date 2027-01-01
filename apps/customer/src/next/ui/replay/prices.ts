import { priceStepOf } from '../../../features/trade/screen/perps/price-step';
import { behindEnd } from '../../base/cover';
import { add, cmp, div, max, min, mul, sub, toStep } from '../../base/dec';
import type { ReplayMarketInfo, ReplayPosition } from '../../plug/replay';

export function replayStep(m: ReplayMarketInfo, price: string) {
  return priceStepOf({ tickSize: m.tickSize, priceSignificantFigures: 5 }, price);
}

export function suggestedStop(pos: ReplayPosition, m: ReplayMarketInfo): string {
  const long = pos.side === 'long';
  const offset = mul(pos.markPrice, '0.005', 'half-up');
  const tight = long ? sub(pos.markPrice, offset) : add(pos.markPrice, offset);
  const mid = pos.liquidationPrice ? div(add(pos.markPrice, pos.liquidationPrice), '2', 'half-up') : tight;
  const chosen = long ? max(mid, tight) : min(mid, tight);
  return toStep(chosen, replayStep(m, chosen), long ? 'ceil' : 'floor');
}

export function liquidationFirst(pos: ReplayPosition, stop: string) {
  const liq = pos.liquidationPrice;
  return liq !== null && behindEnd(pos.side, stop, liq);
}
