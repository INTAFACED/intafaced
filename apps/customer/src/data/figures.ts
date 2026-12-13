import { displayLocale, formatMoney, formatNumber, formatPercent } from '@intafaced/i18n';
import { SCALE } from '@intafaced/money-math';
import { dec, roundScaled, toFixedString, type Scaled } from './decimal';
import { MINUS, PLUS, UNKNOWN } from './format';
import type { Decimal } from './types';

type Maybe = Decimal | null | undefined;

const CENT = SCALE / 100n;
const ALL = 18;
const COIN_PLACES = 6;
const PRICE_PLACES = 2;
const PRICE_DIGITS = 4;
const TOTAL_UNITS = ['', ' k', ' m', ' bn', ' tn'] as const;

const abs = (value: Scaled) => (value < 0n ? -value : value);
const sign = (value: Scaled, plus: boolean) => (value < 0n ? MINUS : plus && value > 0n ? PLUS : '');
const digits = (value: Scaled, min: number, max: number) =>
  formatNumber(toFixedString(value, max), displayLocale(), { minFractionDigits: min, maxFractionDigits: max });
const isUsdQuote = (quote: string) => quote === 'USDT' || quote === 'USDC' || quote === 'USD';
const read = (value: Maybe, show: (parsed: Scaled) => string) => {
  const parsed = dec(value);
  return parsed === null ? UNKNOWN : show(parsed);
};

function dollars(value: Scaled, plus: boolean): string {
  const cents = roundScaled(abs(value), 2);
  const small = cents === 0n && value !== 0n;
  const text = formatMoney(toFixedString(small ? CENT : cents, 2), 'USD', displayLocale(), { minFractionDigits: 2, maxFractionDigits: 2 });
  return `${sign(value, plus)}${small ? '<' : ''}${text}`;
}

function placesOfPrice(value: Scaled): number {
  const size = abs(value);
  if (size === 0n || size >= SCALE) return PRICE_PLACES;
  const leading = ALL - size.toString().length;
  const places = Math.min(ALL, leading + PRICE_DIGITS);
  return roundScaled(size, places) >= SCALE ? PRICE_PLACES : places;
}

const priced = (value: Scaled) => {
  const places = placesOfPrice(value);
  return digits(roundScaled(abs(value), places), places, places);
};

function percentOf(value: Scaled, plus: boolean): string {
  const rounded = roundScaled(abs(value), 4);
  const small = rounded === 0n && value !== 0n;
  const text = formatPercent(toFixedString(small ? CENT / 100n : rounded, 4), displayLocale(), {
    minFractionDigits: 2,
    maxFractionDigits: 2,
  });
  return `${sign(value, plus)}${small ? '<' : ''}${text}`;
}

const SIZE_WORDS = [
  [12, 'tn'],
  [9, 'bn'],
  [6, 'm'],
  [3, 'k'],
] as const;

function sized(value: Scaled): string {
  const size = abs(value);
  for (const [power, word] of SIZE_WORDS) {
    const unit = SCALE * 10n ** BigInt(power);
    if (size < unit) continue;
    return `${sign(value, false)}${digits(roundScaled(size / 10n ** BigInt(power), 2), 2, 2)} ${word}`;
  }
  return `${sign(value, false)}${digits(roundScaled(size, 2), 2, 2)}`;
}

export const pricePlaces = (value: Maybe): number => {
  const parsed = dec(value);
  return parsed === null ? PRICE_PLACES : placesOfPrice(parsed);
};
export const num = {
  money: (value: Maybe) => read(value, (v) => dollars(v, false)),
  cents: (value: Maybe) =>
    read(value, (v) => {
      const cut = roundScaled(abs(v), 2);
      const small = cut === 0n && v !== 0n;
      return `${sign(v, false)}${small ? '<' : ''}${digits(small ? CENT : cut, 2, 2)}`;
    }),
  moneyChange: (value: Maybe, ratio?: Maybe) =>
    read(value, (v) => `${dollars(v, true)}${dec(ratio) === null ? '' : ` (${num.percent(ratio)})`}`),
  moneyExact: (value: Maybe) => read(value, (v) => `${sign(v, false)}$${digits(abs(v), PRICE_PLACES, ALL)}`),
  price: (value: Maybe) => read(value, (v) => `${sign(v, false)}${priced(v)}`),
  sized: (value: Maybe) => read(value, sized),
  priceUsd: (value: Maybe) => read(value, (v) => `${sign(v, false)}$${priced(v)}`),
  tickUsd: (value: Maybe) =>
    read(value, (v) => (v === 0n || abs(v) >= SCALE * 1000n ? `${sign(v, false)}$${digits(abs(v), 0, 0)}` : num.priceUsd(value))),
  priceIn: (value: Maybe, quote: string) =>
    isUsdQuote(quote) || dec(value) === null ? num.priceUsd(value) : `${num.price(value)} ${quote}`,
  priceChange: (value: Maybe, ratio?: Maybe) =>
    read(value, (v) => `${sign(v, true)}$${priced(v)}${dec(ratio) === null ? '' : ` (${num.percent(ratio)})`}`),
  coin: (value: Maybe) =>
    read(value, (v) => {
      const cut = roundScaled(abs(v), COIN_PLACES, 'down');
      const small = cut === 0n && v !== 0n;
      return `${sign(v, false)}${small ? '<' : ''}${digits(small ? 10n ** BigInt(ALL - COIN_PLACES) : cut, 0, COIN_PLACES)}`;
    }),
  exact: (value: Maybe) => read(value, (v) => `${sign(v, false)}${digits(abs(v), 0, ALL)}`),
  exactPrice: (value: Maybe) => read(value, (v) => `${sign(v, false)}${digits(abs(v), PRICE_PLACES, ALL)}`),
  units: (units: string, decimals: number) => {
    const negative = units.startsWith('-');
    const all = (negative ? units.slice(1) : units).padStart(decimals + 1, '0');
    return num.exact(`${negative ? '-' : ''}${all.slice(0, all.length - decimals)}${decimals > 0 ? `.${all.slice(-decimals)}` : ''}`);
  },
  asSent: (value: Maybe) => {
    const sent = value?.trim().split('.')[1]?.length ?? 0;
    return read(value, (v) => `${sign(v, false)}${digits(abs(v), Math.min(ALL, sent), ALL)}`);
  },
  btc: (value: Maybe) => read(value, (v) => `${sign(v, false)}₿${digits(roundScaled(abs(v), 8), 8, 8)}`),
  percent: (ratio: Maybe) => read(ratio, (v) => percentOf(v, true)),
  rate: (ratio: Maybe) =>
    read(ratio, (v) => {
      const rounded = roundScaled(abs(v), 6);
      const text = formatPercent(toFixedString(rounded, 6), displayLocale(), { minFractionDigits: 2, maxFractionDigits: 4 });
      return `${rounded === 0n ? '' : sign(v, true)}${text}`;
    }),
  total: (value: Maybe) =>
    read(value, (v) => {
      const size = abs(v);
      const step = TOTAL_UNITS.findLastIndex((_, i) => size >= SCALE * 1000n ** BigInt(i));
      const at = Math.max(0, step);
      const scaled = (size * 100n + (SCALE * 1000n ** BigInt(at)) / 2n) / (SCALE * 1000n ** BigInt(at));
      return `${sign(v, false)}${digits((scaled * SCALE) / 100n, 2, 2)}${TOTAL_UNITS[at]}`;
    }),
  share: (ratio: Maybe) => read(ratio, (v) => percentOf(v, false)),
  move: (ratio: Maybe) =>
    read(ratio, (v) => {
      const text = percentOf(abs(v), false);
      return roundScaled(abs(v), 4) === 0n ? text : `${v < 0n ? '▼' : '▲'} ${text}`;
    }),
  times: (bps: number) => `${digits((BigInt(Math.round(bps)) * SCALE) / 10_000n, 0, 2)}×`,
  count: (value: number) => digits(BigInt(Math.trunc(value)) * SCALE, 0, 0),
};
export function splitNumber(text: string): { text: string; whole: string; cents: string } {
  const point = digits(SCALE / 2n, 1, 1).charAt(1);
  const at = text.lastIndexOf(point);
  return at < 0 ? { text, whole: text, cents: '' } : { text, whole: text.slice(0, at), cents: text.slice(at) };
}
