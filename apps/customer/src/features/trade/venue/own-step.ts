import { displayAmount, formatAmount, parseAmount } from '../../../shared/money';

const MILLIONTH = 10n ** 12n;
const HUNDRED_MILLIONTH = 10n ** 10n;

function nearest(value: string, step: bigint): string {
  const negative = value.startsWith('-');
  const units = parseAmount(negative ? value.slice(1) : value);
  if (step <= 0n || units % step === 0n) return value;
  const near = ((units + step / 2n) / step) * step;
  return near === 0n ? value : `${negative ? '-' : ''}${formatAmount(near)}`;
}

export const priceAtTick = (price: string, tick: string | null | undefined): string =>
  displayAmount(tick ? nearest(price, parseAmount(tick)) : price);

export function averageAtStep(average: string, prices: readonly string[]): string {
  const places = Math.max(0, ...prices.map((price) => price.split('.')[1]?.length ?? 0));
  return displayAmount(nearest(average, 10n ** BigInt(18 - Math.min(18, places))));
}

export const amountAtStep = (amount: string, asset: string): string =>
  displayAmount(nearest(amount, asset.startsWith('USD') ? MILLIONTH : HUNDRED_MILLIONTH));
