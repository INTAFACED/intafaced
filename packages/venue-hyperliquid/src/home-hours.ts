import type { UserVenueMarket, UserVenueSession } from '@intafaced/venue-contracts';

type Span = readonly [fromMinute: number, toMinute: number];
interface Day {
  readonly open: readonly Span[];
  /** Part of the day whose hours nobody publishes: the session is not known in it, and no reopening is claimed across it. */
  readonly unsure?: Span;
}

interface HomeHours {
  readonly homeMarket: string;
  readonly covers: NonNullable<UserVenueSession['schedule']>['covers'];
  readonly timeZone: string;
  readonly words: string;
  readonly until: string;
  readonly day: (date: string) => Day;
  /** The minute the home exchange closes for the day, where a market's change counts from that close. */
  readonly closes?: (date: string) => number | null;
}

const PUBLISHED_BY = 'trade.xyz';
const CALENDARS_FROM = '2026-12-01';
const CALENDARS_UNTIL = '2027-12-31';
const SCAN_DAYS = 14;
const DAY_MS = 86_400_000;
const MIDNIGHT = 1440;
const at = (hour: number, minute = 0): number => hour * 60 + minute;

const SHUT: Day = { open: [] };
const UNSURE: Day = { open: [], unsure: [0, MIDNIGHT] };

const utcOf = (date: string): number => Date.parse(`${date}T00:00:00Z`);
const addDays = (date: string, days: number): string => new Date(utcOf(date) + days * DAY_MS).toISOString().slice(0, 10);
const weekday = (date: string): number => new Date(utcOf(date)).getUTCDay();
const isWeekend = (date: string): boolean => weekday(date) === 0 || weekday(date) === 6;

/**
 * External: trade.xyz's holiday closures for equities (https://docs.trade.xyz/perpetuals/specifications-and-schedules/holiday-closures)
 * and the exchanges' own 2027 calendar (https://www.nyse.com/trade/hours-calendars), both read 22 Dec 2026.
 */
const US_STOCK_HOLIDAYS: ReadonlySet<string> = new Set([
  '2026-12-25',
  '2027-01-01',
  '2027-01-18',
  '2027-02-15',
  '2027-03-26',
  '2027-05-31',
  '2027-06-18',
  '2027-07-05',
  '2027-09-06',
  '2027-11-25',
  '2027-12-24',
]);
const US_STOCK_EARLY_CLOSES: ReadonlySet<string> = new Set(['2026-12-24', '2027-11-26']);

const opensInNewYork = (date: string) => !isWeekend(date) && !US_STOCK_HOLIDAYS.has(date);
/** External: New York's own trading day ends at 4 PM, and at 1 PM on the early closes above (the exchanges' calendar, same page). */
const newYorkClose = (date: string): number | null => (opensInNewYork(date) ? (US_STOCK_EARLY_CLOSES.has(date) ? at(13) : at(16)) : null);

/** External: an overnight session belongs to the day it ends in, so none starts on the evening before a holiday (both pages above). */
function usStockDay(overnightFrom: number | null): (date: string) => Day {
  return (date) => ({
    open: [
      ...(opensInNewYork(date) ? [[overnightFrom === null ? at(4) : 0, US_STOCK_EARLY_CLOSES.has(date) ? at(13) : at(20)] as const] : []),
      ...(overnightFrom !== null && opensInNewYork(addDays(date, 1)) ? [[overnightFrom, MIDNIGHT] as const] : []),
    ],
  });
}

/** The US holidays of 2027 on which futures keep short hours that trade.xyz has not published yet. */
const UNPUBLISHED_FUTURES_DAYS: readonly string[] = [
  '2027-01-18',
  '2027-02-15',
  '2027-03-25',
  '2027-03-26',
  '2027-05-31',
  '2027-06-18',
  '2027-07-05',
  '2027-09-06',
  '2027-11-25',
  '2027-11-26',
  '2027-12-23',
  '2027-12-24',
  '2027-12-31',
];

/** External: Sunday 6 PM to Friday 5 PM New York time with a daily break from 5 to 6 PM; Christmas Eve's early close differs by market. */
function futuresDay(christmasEve: Day): (date: string) => Day {
  const special = new Map<string, Day>([
    ...UNPUBLISHED_FUTURES_DAYS.map((date) => [date, UNSURE] as const),
    ['2026-12-24', christmasEve],
    ['2026-12-25', SHUT],
    ['2026-12-31', { open: [[0, at(17)]] }],
    ['2027-01-01', SHUT],
  ]);
  return (date) => {
    const day = weekday(date);
    const morning: Span[] = isWeekend(date) ? [] : [[0, at(17)]];
    const evening: Span[] = day === 5 || day === 6 ? [] : [[at(18), MIDNIGHT]];
    return special.get(date) ?? { open: [...morning, ...evening] };
  };
}

/** External: currencies trade "during most US holidays"; which ones is not published. */
const UNPUBLISHED_CURRENCY_DAYS: ReadonlySet<string> = new Set([
  '2026-12-24',
  '2026-12-25',
  '2026-12-31',
  '2027-01-01',
  ...UNPUBLISHED_FUTURES_DAYS,
]);

function currencyDay(date: string): Day {
  if (UNPUBLISHED_CURRENCY_DAYS.has(date)) return UNSURE;
  const day = weekday(date);
  if (day === 6) return SHUT;
  return { open: [day === 0 ? [at(17), MIDNIGHT] : day === 5 ? [0, at(17)] : [0, MIDNIGHT]] };
}

const weekdaysBut =
  (holidays: ReadonlySet<string>, open: readonly Span[]) =>
  (date: string): Day =>
    isWeekend(date) || holidays.has(date) ? SHUT : { open };

const KOREAN_HOLIDAYS: ReadonlySet<string> = new Set(['2026-12-25', '2026-12-31']);

/** External: https://www.jpx.co.jp/english/corporate/about-jpx/calendar/, the calendar trade.xyz's Japan page points to, read 22 Dec 2026. */
const JAPANESE_HOLIDAYS: ReadonlySet<string> = new Set([
  '2026-12-31',
  '2027-01-01',
  '2027-01-11',
  '2027-02-11',
  '2027-02-23',
  '2027-03-22',
  '2027-04-29',
  '2027-05-03',
  '2027-05-04',
  '2027-05-05',
  '2027-07-19',
  '2027-08-11',
  '2027-09-20',
  '2027-09-23',
  '2027-10-11',
  '2027-11-03',
  '2027-11-23',
  '2027-12-31',
]);

const NEW_YORK = { timeZone: 'America/New_York', until: CALENDARS_UNTIL } as const;
const US_STOCKS = { ...NEW_YORK, homeMarket: 'US stock market', covers: 'stocks', closes: newYorkClose } as const;
const FUTURES_WORDS =
  'Sunday 6:00 PM to Friday 5:00 PM New York time, with a break from 5:00 to 6:00 PM Monday to Thursday; shorter on US holidays';

const US_STOCKS_DAY_AND_NIGHT: HomeHours = {
  ...US_STOCKS,
  words:
    'Sunday 8:05 PM to Friday 8:00 PM New York time, with a break from 8:00 to 8:05 PM Monday to Thursday; closed on US market holidays',
  day: usStockDay(at(20, 5)),
};
const US_STOCKS_LATER_NIGHT: HomeHours = {
  ...US_STOCKS,
  words:
    'Sunday 9:15 PM to Friday 8:00 PM New York time, with a break from 8:00 to 9:15 PM Monday to Thursday; closed on US market holidays',
  day: usStockDay(at(21, 15)),
};
const US_STOCKS_DAY_ONLY: HomeHours = {
  ...US_STOCKS,
  words: 'Monday to Friday 4:00 AM to 8:00 PM New York time; closed on US market holidays',
  day: usStockDay(null),
};
const US_INDICES: HomeHours = {
  ...NEW_YORK,
  homeMarket: 'US index market',
  covers: 'indices',
  words: FUTURES_WORDS,
  day: futuresDay({ open: [[0, at(13, 15)]] }),
};
const ENERGY: HomeHours = {
  ...NEW_YORK,
  homeMarket: 'Energy market',
  covers: 'commodities',
  words: FUTURES_WORDS,
  day: futuresDay({ open: [[0, at(13, 45)]] }),
};
const BASE_METALS: HomeHours = { ...ENERGY, homeMarket: 'Base metals market' };
/** External: the holiday page has no list for precious metals; its futures close at 13:15 on Christmas Eve and its other metals at 13:45. */
const PRECIOUS_METALS: HomeHours = {
  ...ENERGY,
  homeMarket: 'Precious metals market',
  day: futuresDay({ open: [[0, at(13, 15)]], unsure: [at(13, 15), at(13, 45)] }),
};
const CURRENCIES: HomeHours = {
  ...NEW_YORK,
  homeMarket: 'Currency market',
  covers: 'currencies',
  words: 'Sunday 5:00 PM to Friday 5:00 PM New York time, through most US holidays',
  day: currencyDay,
};
const KOREAN_STOCKS: HomeHours = {
  homeMarket: 'Korean stock market',
  covers: 'stocks',
  timeZone: 'Asia/Seoul',
  words: 'Monday to Friday 9:01 AM to 3:20 PM and 4:00 to 8:00 PM Seoul time; closed on Korean market holidays',
  until: '2026-12-31',
  day: weekdaysBut(KOREAN_HOLIDAYS, [
    [at(9, 1), at(15, 20)],
    [at(16), at(20)],
  ]),
};
const JAPANESE_STOCKS: HomeHours = {
  homeMarket: 'Japanese stock market',
  covers: 'stocks',
  timeZone: 'Asia/Tokyo',
  words: 'Monday to Friday 8:25 AM to 4:30 PM and 5:05 to 11:59 PM Tokyo time; closed on Japanese market holidays',
  until: CALENDARS_UNTIL,
  day: weekdaysBut(JAPANESE_HOLIDAYS, [
    [at(8, 25), at(16, 30)],
    [at(17, 5), at(23, 59)],
  ]),
};

/**
 * External: each market's hours, its price band off hours in percent, and how often that band may move each way, from
 * https://docs.trade.xyz/perpetuals/specifications-and-schedules/specification-index, read 22 Dec 2026. A market whose
 * hours or holidays are not published there is left out, so it says unknown.
 */
const PUBLISHED: readonly (readonly [hours: HomeHours, bandPercent: string, bandMoves: number, coins: string])[] = [
  [US_STOCKS_DAY_AND_NIGHT, '5', 1, 'AAPL EWY EWJ COST DRAM XLE EWZ SMH TLT'],
  [US_STOCKS_DAY_AND_NIGHT, '5', 2, 'TSLA GOOGL MSFT META AMZN'],
  [US_STOCKS_DAY_AND_NIGHT, '5', 5, 'SPCX'],
  [
    US_STOCKS_DAY_AND_NIGHT,
    '10',
    1,
    'NVDA INTC MU PLTR ORCL AMD COIN HOOD NFLX CRCL SNDK RIVN TSM EWT BABA CRWV HIMS LLY LITE GME RKLB MRVL CBRS ARM ASML IBM DELL AVGO ' +
      'NOW WDC NBIS BE NOK QCOM STRC AMAT SKHY GEV IREN AAOI RDDT NET CRWD MAGS MRNA XBI BMNR KSTR SNXX CVX UMC LRCX GLW MUU TTWO TQQQ ' +
      'APP COHR RBLX SMCI SNOW STX PANW ACN',
  ],
  [US_STOCKS_DAY_AND_NIGHT, '10', 2, 'MSTR'],
  [US_STOCKS_DAY_AND_NIGHT, '20', 3, 'ANT'],
  [US_STOCKS_LATER_NIGHT, '10', 1, 'USAR QNT KORU SOXL SOXS'],
  [US_STOCKS_LATER_NIGHT, '10', 2, 'PURRDAT'],
  [US_STOCKS_DAY_ONLY, '10', 1, 'URNM DKNG BIRD BX ZM EBAY BB BOT SHAZ LYTE NCLD TWST WULF KRE'],
  [US_STOCKS_DAY_ONLY, '10', 2, 'ICE'],
  [US_INDICES, '2', 1, 'SP500'],
  [US_INDICES, '3.5', 1, 'XYZ100'],
  [ENERGY, '5', 2, 'BRENTOIL CL'],
  [ENERGY, '10', 1, 'NATGAS'],
  [ENERGY, '10', 2, 'HO'],
  [BASE_METALS, '5', 1, 'COPPER'],
  [PRECIOUS_METALS, '4', 2, 'GOLD SILVER'],
  [PRECIOUS_METALS, '5', 1, 'PLATINUM PALLADIUM'],
  [CURRENCIES, '2', 1, 'JPY EUR GBP'],
  [KOREAN_STOCKS, '10', 1, 'SKHX SMSN HYUNDAI'],
  [JAPANESE_STOCKS, '10', 2, 'KIOXIA SOFTBANK'],
];

const timesEachWay = (moves: number): string => (moves === 1 ? 'once' : moves === 2 ? 'twice' : `${moves} times`);

const BY_COIN: ReadonlyMap<
  string,
  { readonly hours: HomeHours; readonly band: string; readonly bandBps: number; readonly bandMoves: number }
> = new Map(
  PUBLISHED.flatMap(([hours, percent, moves, coins]) => {
    const band = `Within ${percent}% of the last outside price. When the price nears the edge the band moves with it, at most ${timesEachWay(moves)} each way.`;
    const terms = { hours, band, bandBps: Math.round(Number(percent) * 100), bandMoves: moves };
    return coins.split(' ').map((coin) => [`xyz:${coin}`, terms] as const);
  }),
);

const clocks = new Map<string, Intl.DateTimeFormat>();
function wallClock(ms: number, timeZone: string): number {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    });
    clocks.set(timeZone, clock);
  }
  const parts = clock.formatToParts(ms);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'));
}

function instantOf(date: string, minute: number, timeZone: string): number {
  const wall = utcOf(date) + minute * 60_000;
  const guess = wall - (wallClock(wall, timeZone) - wall);
  return wall - (wallClock(guess, timeZone) - guess);
}

function homeStateAt(hours: HomeHours, nowMs: number): { readonly open: boolean; readonly reopensAt: Date | null } | null {
  const today = new Date(wallClock(nowMs, hours.timeZone)).toISOString().slice(0, 10);
  if (today < CALENDARS_FROM || today > hours.until) return null;
  for (let i = 0; i < SCAN_DAYS; i += 1) {
    const date = addDays(today, i);
    if (date > hours.until) break;
    const { open, unsure } = hours.day(date);
    const next = [...open.map((span) => ({ span, sure: true })), ...(unsure ? [{ span: unsure, sure: false }] : [])]
      .map(({ span: [from, to], sure }) => ({
        sure,
        from: instantOf(date, from, hours.timeZone),
        to: instantOf(date, to, hours.timeZone),
      }))
      .filter((span) => span.to > nowMs)
      .sort((x, y) => x.from - y.from)[0];
    if (!next) continue;
    if (next.from > nowMs) return { open: false, reopensAt: next.sure ? new Date(next.from) : null };
    return next.sure ? { open: true, reopensAt: null } : null;
  }
  return { open: false, reopensAt: null };
}

const LONG_CLOSE_MS = DAY_MS;
const DAYS_BEFORE = 5;

/** The stretch of a day or longer without an outside price that runs now, or the next one: a weekend or a holiday, never a nightly break. */
function longCloseAt(hours: HomeHours, nowMs: number): { readonly from: Date; readonly until: Date | null } | null {
  const today = new Date(wallClock(nowMs, hours.timeZone)).toISOString().slice(0, 10);
  if (today < CALENDARS_FROM || today > hours.until) return null;
  let last: { to: number; sure: boolean } | null = null;
  for (let i = -DAYS_BEFORE; i < SCAN_DAYS; i += 1) {
    const date = addDays(today, i);
    if (date > hours.until) break;
    const { open, unsure } = hours.day(date);
    const spans = [...open.map((span) => ({ span, sure: true })), ...(unsure ? [{ span: unsure, sure: false }] : [])]
      .map(({ span: [from, to], sure }) => ({
        sure,
        from: instantOf(date, from, hours.timeZone),
        to: instantOf(date, to, hours.timeZone),
      }))
      .sort((x, y) => x.from - y.from);
    for (const span of spans) {
      if (last && span.from > nowMs && span.from - last.to >= LONG_CLOSE_MS)
        return last.sure && span.sure ? { from: new Date(last.to), until: new Date(span.from) } : null;
      last = { to: span.to, sure: span.sure };
    }
  }
  return null;
}

function lastCloseAt({ closes, timeZone, until }: HomeHours, nowMs: number): Date | null {
  const today = new Date(wallClock(nowMs, timeZone)).toISOString().slice(0, 10);
  if (!closes || today > until) return null;
  for (let i = 0; i < SCAN_DAYS; i += 1) {
    const date = addDays(today, -i);
    if (date < CALENDARS_FROM) return null;
    const minute = closes(date);
    const closedAt = minute === null ? null : instantOf(date, minute, timeZone);
    if (closedAt !== null && closedAt <= nowMs) return new Date(closedAt);
  }
  return null;
}

export type HomeTerms = Pick<UserVenueMarket, 'session' | 'tradingHours'>;

/** What is published about each market's home market at one moment; a market with no published schedule is not known. */
export function homeTermsAt(now: Date): (coin: string) => HomeTerms {
  const states = new Map<HomeHours, ReturnType<typeof homeStateAt>>();
  const longCloses = new Map<HomeHours, ReturnType<typeof longCloseAt>>();
  const closedAts = new Map<HomeHours, Date | null>();
  return (coin) => {
    const published = BY_COIN.get(coin);
    if (!published) return { session: { known: false }, tradingHours: { known: false } };
    const { hours, band, bandBps, bandMoves } = published;
    if (!states.has(hours)) states.set(hours, homeStateAt(hours, now.getTime()));
    const state = states.get(hours) ?? null;
    if (!longCloses.has(hours)) longCloses.set(hours, longCloseAt(hours, now.getTime()));
    const longClose = longCloses.get(hours) ?? null;
    if (!closedAts.has(hours)) closedAts.set(hours, lastCloseAt(hours, now.getTime()));
    const closedAt = closedAts.get(hours) ?? null;
    return {
      tradingHours: { known: true, value: `24/7 on the venue. Outside price: ${hours.words}.` },
      session:
        state === null
          ? { known: false }
          : {
              known: true,
              value: {
                state: state.open ? 'open' : 'off_hours',
                homeMarket: hours.homeMarket,
                offHoursMode: { known: true, value: 'The price follows the orders on this market until the outside price is back.' },
                offHoursBand: { known: true, value: band },
                offHoursMaxLeverageBps: null,
                reopensAt: state.reopensAt,
                offHoursRule: { known: false },
                schedule: { publishedBy: PUBLISHED_BY, covers: hours.covers, ...(closedAt ? { lastCloseAt: closedAt } : {}) },
                longClose: longClose && { closesAt: longClose.from, reopensAt: longClose.until, bandBps, bandMoves },
              },
            },
    };
  };
}
