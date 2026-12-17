import { displayLocale, formatMoney, formatNumber, formatPercent } from '@intafaced/i18n';
import { SCALE } from '@intafaced/money-math';
import { dec, fractionDigits, roundScaled, toFixedString, type Scaled } from './decimal';
import { fmtPrice, MINUS, PLUS, UNKNOWN } from './format';
import type { Decimal } from './types';

type Maybe = Decimal | null | undefined;

const CENT = SCALE / 100n;
const ALL = 18;
const COIN_PLACES = 6;
const PRICE_PLACES = 2;
const PRICE_DIGITS = 4;

const abs = (value: Scaled) => (value < 0n ? -value : value);
const sign = (value: Scaled, plus: boolean) => (value < 0n ? MINUS : plus && value > 0n ? PLUS : '');
const digits = (value: Scaled, min: number, max: number) =>
  formatNumber(toFixedString(value, max), displayLocale(), { minFractionDigits: min, maxFractionDigits: max });
const read = (value: Maybe, show: (parsed: Scaled) => string) => {
  const parsed = dec(value);
  return parsed === null ? UNKNOWN : show(parsed);
};

function dollars(value: Scaled, plus: boolean, places: 2 | 4 = 2): string {
  const rounded = roundScaled(abs(value), places);
  const small = rounded === 0n && value !== 0n;
  const amount = small ? SCALE / 10n ** BigInt(places) : rounded;
  const text = formatMoney(toFixedString(amount, places), 'USD', displayLocale(), { minFractionDigits: 2, maxFractionDigits: places });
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

const VOLUME_WORDS = [
  [12, ' tn'],
  [9, ' bn'],
  [6, ' mn'],
  [0, ''],
] as const;

const threePlaces = (size: Scaled): number =>
  size === 0n ? 0 : size < SCALE ? Math.min(ALL, ALL - size.toString().length + 3) : Math.max(0, 3 - (size / SCALE).toString().length);

function threeDigits(size: Scaled): string {
  const cut = roundScaled(size, threePlaces(size));
  const places = threePlaces(cut);
  return digits(roundScaled(cut, places), places, places);
}

function volume(value: Scaled): string {
  const size = abs(value);
  const [power, word] = VOLUME_WORDS.find(([p]) => roundScaled(size / 10n ** BigInt(p), 2) >= SCALE) ?? VOLUME_WORDS[3];
  return `${sign(value, false)}${threeDigits(size / 10n ** BigInt(power))}${word}`;
}

const SIGNS = /^[+−-]|(?<=\()[+−-]/gu;

export const pricePlaces = (value: Maybe): number => {
  const parsed = dec(value);
  return parsed === null ? PRICE_PLACES : placesOfPrice(parsed);
};
function displayTick(tickSize: Maybe, value: Maybe): Maybe {
  const tickPlaces = tickSize?.split('.')[1]?.replace(/0+$/, '').length ?? 0;
  const text = value?.replace(/^-/, '') ?? '';
  if (!/^\d+(\.\d+)?$/.test(text)) return tickSize;
  const [whole = '0', fraction = ''] = text.split('.');
  const wholeDigits = whole.replace(/^0+/, '').length;
  const sig = wholeDigits > 0 ? Math.max(2, 6 - wholeDigits) : (fraction.match(/^0*/)?.[0].length ?? 0) + 4;
  const places = tickSize ? Math.min(tickPlaces, sig) : sig;
  return places === 0 ? '1' : `0.${'0'.repeat(places - 1)}1`;
}

function quoted(price: string, quote?: string): string {
  if (price === UNKNOWN || !quote) return price;
  if (quote !== 'USD') return price + ' ' + quote;
  return price.startsWith(MINUS) ? MINUS + '$' + price.slice(1) : '$' + price;
}

export const num = {
  marketPrice: (market: { tickSize?: Maybe; quote?: string }, value: Maybe): string =>
    quoted(fmtPrice(value, displayTick(market.tickSize, value)), market.quote),
  historyAxisPrice: (value: Maybe, tickSize?: Maybe): string =>
    read(value, (v) => sign(v, false) + digits(abs(v), fractionDigits(tickSize ? displayTick(tickSize, value) : null) ?? 0, ALL)),
  historyPrice: (value: Maybe, tickSize?: Maybe, quote?: string): string =>
    read(value, (v) => quoted(sign(v, false) + digits(abs(v), fractionDigits(tickSize) ?? 0, ALL), quote)),
  historyMoney: (value: Maybe, signed: boolean, axis = false): string =>
    read(value, (v) => {
      const exact = sign(v, signed) + '$' + digits(abs(v), PRICE_PLACES, ALL);
      if (!axis || exact.length <= 14) return exact;
      return abs(v) >= 1_000_000n * SCALE ? sign(v, signed) + '$' + volume(abs(v)) : dollars(v, signed, 4);
    }),
  holdingAmount: (value: Maybe) =>
    read(value, (v) => {
      const cut = roundScaled(abs(v), 8, 'down');
      return `${sign(v, false)}${digits(cut === 0n ? abs(v) : cut, 0, ALL)}`;
    }),
  holdingUsd: (value: Maybe) => read(value, (v) => dollars(v, false, abs(v) < SCALE ? 4 : 2)),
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
  priceUsd: (value: Maybe) => read(value, (v) => `${sign(v, false)}$${priced(v)}`),
  tick: (value: Maybe) =>
    read(value, (v) =>
      v === 0n || abs(v) >= SCALE * 1000n ? `${sign(v, false)}${digits(roundScaled(abs(v), 0), 0, 0)}` : num.price(value),
    ),
  tickUsd: (value: Maybe) =>
    read(value, (v) =>
      v === 0n || abs(v) >= SCALE * 1000n ? `${sign(v, false)}$${digits(roundScaled(abs(v), 0), 0, 0)}` : num.priceUsd(value),
    ),
  priceIn: (value: Maybe, quote: string) => (quote === 'USD' || dec(value) === null ? num.priceUsd(value) : `${num.price(value)} ${quote}`),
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
  volume: (value: Maybe, unit: string) => read(value, (v) => `${volume(v)} ${unit}`),
  share: (ratio: Maybe) => read(ratio, (v) => percentOf(v, false)),
  move: (ratio: Maybe) =>
    read(ratio, (v) => {
      const text = percentOf(abs(v), false);
      return roundScaled(abs(v), 4) === 0n ? text : `${v < 0n ? '▼' : '▲'} ${text}`;
    }),
  change: (value: Maybe, ratio?: Maybe) =>
    read(value, (v) => {
      const amount = dollars(abs(v), false);
      const pct = dec(ratio);
      const tail = pct === null ? '' : ` (${percentOf(abs(pct), false)})`;
      if (v === 0n) return `${amount}${tail}`;
      return `${v < 0n ? '▼' : '▲'} ${amount}${tail}`;
    }),
  trend: (value: Maybe): 'gain' | 'loss' | 'flat' => {
    const parsed = dec(value);
    if (parsed === null || parsed === 0n) return 'flat';
    return parsed > 0n ? 'gain' : 'loss';
  },
  times: (bps: number) => `${digits((BigInt(Math.round(bps)) * SCALE) / 10_000n, 0, 2)}×`,
  count: (value: number) => digits(BigInt(Math.trunc(value)) * SCALE, 0, 0),
};
export const besideArrow = (text: string): string => text.replace(SIGNS, '');
export function splitNumber(text: string): { text: string; whole: string; cents: string } {
  const point = digits(SCALE / 2n, 1, 1).charAt(1);
  const at = text.lastIndexOf(point);
  return at < 0 ? { text, whole: text, cents: '' } : { text, whole: text.slice(0, at), cents: text.slice(at) };
}
