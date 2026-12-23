import { displayAmount as written, formatAmount, parseAmount } from '../../../shared/money';

const MILLIONTH = 10n ** 12n;
const HUNDRED_MILLIONTH = 10n ** 10n;
const CENT = 10n ** 16n;

const placesOf = (figure: string): number => figure.split('.')[1]?.length ?? 0;

function nearest(value: string, step: bigint): string {
  if (step <= 0n) return value;
  const negative = value.startsWith('-');
  const units = parseAmount(negative ? value.slice(1) : value);
  const near = ((units + step / 2n) / step) * step;
  if (near === 0n && units !== 0n) return value;
  if (near === units && placesOf(value) <= placesOf(formatAmount(step))) return value;
  return `${negative && near !== 0n ? '-' : ''}${formatAmount(near)}`;
}

export const priceAtTick = (price: string, tick: string | null | undefined): string =>
  written(tick ? nearest(price, parseAmount(tick)) : price);

export function averageAtStep(average: string, prices: readonly string[]): string {
  const places = Math.max(0, ...prices.map(placesOf));
  return written(nearest(average, 10n ** BigInt(18 - Math.min(18, places))));
}

export const amountAtStep = (amount: string, asset: string): string =>
  written(nearest(amount, asset.startsWith('USD') ? MILLIONTH : HUNDRED_MILLIONTH));

/** External: The venue names a coin on its perpetuals side after that side (`USDC-PERP`); the money is the same as the coin without that ending. */
export const moneyUnit = (asset: string): string => asset.replace(/-PERP$/, '');

/** An amount with the coin beside it, as a person knows that coin; `shown` hides or dresses the figure. */
export const amountWithCoin = (amount: string, asset: string, shown: (figure: string) => string = (figure) => figure): string =>
  `${shown(amountAtStep(amount, asset))} ${moneyUnit(asset)}`;

export function moneyAtCent(money: string): string {
  const cents = nearest(money, CENT);
  return written(cents === money ? nearest(money, MILLIONTH) : cents, 2);
}

/** What a person can still use, cut down to the cent: never more than there is. Less than a cent is written whole. */
export function moneyDownToCent(money: string): string {
  if (money.startsWith('-')) return moneyAtCent(money);
  const units = parseAmount(money);
  return units < CENT ? moneyAtStep(money) : written(formatAmount((units / CENT) * CENT), 2);
}

export const moneyAtStep = (money: string): string => written(nearest(money, MILLIONTH), 2);
