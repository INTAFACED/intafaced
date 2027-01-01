/** What a euro was worth on each day, as the European Central Bank published it. Free to use, with its source named (ecb.europa.eu, "Copyright"). */
import {
  DAY_RATES_SOURCE_UNSET,
  DAY_RATES_UNAVAILABLE,
  type DayRateCurrency,
  type DayRates,
} from '@intafaced/contracts/trade-day-rates-procedures';
import { FactsError, OUTSIDE_FETCH_MS, outsideFetch, type OutsideFetch } from './outside-json.js';

export interface DayRatesReader {
  year(currency: DayRateCurrency, year: number): Promise<DayRates>;
}
export const DAY_RATES_SOURCES = ['', 'ecb'] as const;
export type DayRatesSourceName = (typeof DAY_RATES_SOURCES)[number];

const ECB = 'https://data-api.ecb.europa.eu/service/data/EXR';
const SOURCE = {
  name: 'European Central Bank, euro foreign exchange reference rates',
  url: 'https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/',
} as const;
/** A year that runs gets a new rate each afternoon. One that is over doesn't change any more. */
const RUNS_MS = 60 * 60_000;
const OVER_MS = 24 * 60 * 60_000;
/** No row of holidays is longer: over Easter and over New Year it is four days. */
const BEFORE_DAYS = 10;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const RATE = /^\d+(\.\d+)?$/;

export const unsetDayRates: DayRatesReader = {
  year: () =>
    Promise.reject(
      new FactsError('No source for daily rates is set (TRADE_DAY_RATES_SOURCE)', DAY_RATES_SOURCE_UNSET, 'PRECONDITION_FAILED'),
    ),
};
export const dayRatesReader = (source: DayRatesSourceName, deps: { fetch?: OutsideFetch; now?: () => number } = {}): DayRatesReader =>
  source === 'ecb' ? ecbRates(deps) : unsetDayRates;

const unavailable = (words: string): FactsError => new FactsError(words, DAY_RATES_UNAVAILABLE, 'SERVICE_UNAVAILABLE');

/** Each published rate by its day and currency. A table that isn't the one we know is refused as a whole: half a year of rates would look like a whole one. */
function tableOf(text: string): Map<string, Map<string, string>> {
  const [head = '', ...lines] = text.trim().split(/\r?\n/);
  const names = head.split(',');
  const [currency, day, value] = ['CURRENCY', 'TIME_PERIOD', 'OBS_VALUE'].map((name) => names.indexOf(name)) as [number, number, number];
  if (currency < 0 || day < 0 || value < 0) throw unavailable('The European Central Bank answered no table of rates');
  const out = new Map<string, Map<string, string>>();
  for (const line of lines) {
    const cells = line.split(',');
    const [at, rate] = [cells[day] ?? '', cells[value] ?? ''];
    if (!DAY.test(at) || cells.length !== names.length) throw unavailable('The European Central Bank answered a row that can’t be read');
    // A day on which one currency wasn't quoted has an empty or "NaN" cell.
    if (!RATE.test(rate) || /^0+(\.0+)?$/.test(rate)) continue;
    const own = out.get(at) ?? new Map<string, string>();
    own.set(cells[currency] ?? '', rate);
    out.set(at, own);
  }
  return out;
}

export function ecbRates({ fetch = outsideFetch, now = Date.now }: { fetch?: OutsideFetch; now?: () => number } = {}): DayRatesReader {
  const kept = new Map<string, { at: number; value: DayRates }>();
  const coming = new Map<string, Promise<DayRates>>();

  const read = async (currency: DayRateCurrency, year: number): Promise<DayRates> => {
    const from = new Date(Date.UTC(year, 0, 1 - BEFORE_DAYS)).toISOString().slice(0, 10);
    const wanted = currency === 'EUR' || currency === 'USD' ? 'USD' : `USD+${currency}`;
    let response: Response;
    try {
      response = await fetch(`${ECB}/D.${wanted}.EUR.SP00.A?startPeriod=${from}&endPeriod=${year}-12-31&detail=dataonly&format=csvdata`, {
        method: 'GET',
        signal: AbortSignal.timeout(OUTSIDE_FETCH_MS),
        headers: { accept: 'text/csv' },
      });
    } catch (err) {
      throw unavailable(`The European Central Bank could not be reached: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!response.ok) throw unavailable(`The European Central Bank answered ${response.status}`);
    const table = tableOf(await response.text());
    const days = [...table]
      .flatMap(([day, rates]) => {
        const usd = rates.get('USD');
        const own = currency === 'EUR' ? '1' : rates.get(currency);
        return usd === undefined || own === undefined ? [] : [{ day, usd, own }];
      })
      .sort((a, b) => (a.day < b.day ? -1 : 1));
    if (days.length === 0) throw unavailable('The European Central Bank answered no rates');
    return { currency, year, source: SOURCE, days };
  };

  return {
    async year(currency, year) {
      const key = `${currency} ${year}`;
      const had = kept.get(key);
      const over = now() > Date.UTC(year + 1, 0, 1 + BEFORE_DAYS);
      if (had && now() - had.at < (over ? OVER_MS : RUNS_MS)) return had.value;
      if (now() < Date.UTC(year, 0, 1) - 24 * 60 * 60_000) throw unavailable('That year has not begun');
      const one =
        coming.get(key) ??
        read(currency, year).finally(() => {
          coming.delete(key);
        });
      coming.set(key, one);
      try {
        const value = await one;
        kept.set(key, { at: now(), value });
        return value;
      } catch (err) {
        // A rate that was published stays true. Only the newest days may be missing from it.
        if (had) return had.value;
        throw err;
      }
    },
  };
}
