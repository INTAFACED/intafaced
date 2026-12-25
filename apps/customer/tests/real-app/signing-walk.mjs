import { fromUnits, toUnits } from './stack.mjs';
const SCALE = toUnits('1');

/** `units` on the exchange's price rule: a multiple of the tick with at most 5 significant figures, rounded up or down. */
export function onPriceRule(units, tick, up) {
  const digits = (units / SCALE).toString().length;
  const five = digits >= 5 ? SCALE * 10n ** BigInt(digits - 5) : SCALE / 10n ** BigInt(5 - digits);
  const step = five > toUnits(tick) ? five : toUnits(tick);
  const down = (units / step) * step;
  return fromUnits(up && down < units ? down + step : down);
}
export const upToLot = (units, lot) => {
  const step = toUnits(lot);
  return fromUnits(((units + step - 1n) / step) * step);
};
