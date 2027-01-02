import { bigDatesAnswer, type BigDateSource } from '@intafaced/contracts/trade-big-dates-procedures';
import { describe, expect, it } from 'vitest';
import { BEA_MOMENTS, ECB_DAYS, EIA_INSTEAD, FED_DAYS, OMB } from './big-dates-known.js';
import { beaMoments, bigDatesReader, compared, ecbDays, eiaInstead, eiaMoments, fedDays, momentIn, publishedDates } from './big-dates.js';

const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const long = (day: string): string => `${MONTH[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}, ${day.slice(0, 4)}`;

/** As the Federal Reserve writes it, shortened. */
const fedRow = (month: string, days: string, note = '') =>
  `<div class="row fomc-meeting" "> <div class="fomc-meeting__month col-xs-5"><strong>${month}</strong></div>
   <div class="fomc-meeting__date col-xs-4">${days}</div><div class="fomc-meeting__minutes">${note}</div></div>`;
const fedPage = (days: readonly string[]) =>
  ['2027', '2028']
    .map((year) => {
      const own = days.filter((day) => day.startsWith(year));
      const rows = own.map((day) => fedRow(MONTH[Number(day.slice(5, 7)) - 1]!, `${Number(day.slice(8)) - 1}-${Number(day.slice(8))}*`));
      return own.length ? `<h4><a id="1">${year} FOMC Meetings</a></h4>${rows.join('')}` : '';
    })
    .join('');
const ecbPage = (days: readonly string[]) =>
  days
    .map(
      (day) =>
        `<dt>\n${day.split('-').reverse().join('/')}\n</dt>\n<dd>\nGoverning Council of the ECB: monetary policy meeting in Frankfurt (Day 2), followed by press conference<br>\n</dd>`,
    )
    .join('');
const eiaPage = (rows: readonly (readonly [string, string, string])[]) =>
  `<p>The standard release time and day of the week will be at 10:30 a.m. eastern time on Wednesday with the following exceptions. All times are eastern.</p>${rows
    .map(
      ([friday, day]) => `<tr><th>${long(friday)}</th> <td>${long(day)}</td> <td>Thursday</td> <td>12:00 p.m.</td> <td>Holiday</td></tr>`,
    )
    .join('')}`;
const beaFile = (moments: readonly string[]) =>
  JSON.stringify({ 'Personal Income and Outlays': { release_dates: moments.map((at) => at.replace('.000Z', '+00:00')) } });

const HOSTS: readonly (readonly [string, BigDateSource])[] = [
  ['federalreserve.gov', 'fed'],
  ['whitehouse.gov', 'omb'],
  ['bea.gov', 'bea'],
  ['ecb.europa.eu', 'ecb'],
  ['eia.gov', 'eia'],
];
function world(now = '2027-01-10T12:00:00Z') {
  let at = Date.parse(now);
  const asked: { url: string; init: RequestInit }[] = [];
  const answers: Record<BigDateSource, () => Response> = {
    fed: () => new Response(fedPage(FED_DAYS)),
    omb: () => new Response('another PDF'),
    bea: () => new Response(beaFile(BEA_MOMENTS)),
    ecb: () => new Response(ecbPage(ECB_DAYS)),
    eia: () => new Response(eiaPage(EIA_INSTEAD)),
  };
  const reader = publishedDates({
    fetch: async (url, init) => {
      asked.push({ url, init });
      return answers[HOSTS.find(([host]) => new URL(url).hostname.endsWith(host))![1]]();
    },
    now: () => at,
  });
  const source = async (id: BigDateSource) => (await reader.all()).sources.find((one) => one.id === id)!;
  return { reader, answers, asked, source, later: (ms: number) => void (at += ms) };
}
const HOUR = 60 * 60_000;

describe('the moment on a clock far away', () => {
  // Catches: a date told an hour off in the weeks in which one of two continents has changed its clocks, and the other hasn't.
  it.each([
    ['America/New_York', '2027-03-10', '08:30', '2027-03-10T13:30:00.000Z'],
    ['America/New_York', '2027-03-17', '14:00', '2027-03-17T18:00:00.000Z'],
    ['Europe/Berlin', '2027-03-18', '14:15', '2027-03-18T13:15:00.000Z'],
    ['Europe/Berlin', '2027-04-29', '14:15', '2027-04-29T12:15:00.000Z'],
    ['Europe/Berlin', '2027-10-28', '14:15', '2027-10-28T12:15:00.000Z'],
    ['America/New_York', '2027-11-05', '08:30', '2027-11-05T12:30:00.000Z'],
    ['America/New_York', '2027-11-10', '08:30', '2027-11-10T13:30:00.000Z'],
    // the very days on which New York's clocks change
    ['America/New_York', '2027-03-14', '08:30', '2027-03-14T12:30:00.000Z'],
    ['America/New_York', '2027-11-07', '08:30', '2027-11-07T13:30:00.000Z'],
  ])('%s %s %s', (zone, day, time, utc) => expect(momentIn(zone, day, time)).toBe(utc));
});

describe('what the publishers write', () => {
  // Catches: a meeting that decides nothing told as a rate decision, and one that ends in the next month told a month early.
  it('takes the day of each rate decision, and no other meeting', () => {
    const page = `<h4>2026 FOMC Meetings</h4>${fedRow('December', '8-9*', 'Statement: PDF')}<h4>2027 FOMC Meetings</h4>
      ${fedRow('January', '26-27', 'Statement on Longer-Run Goals and Monetary Policy Strategy')}
      ${fedRow('March', '3', '(unscheduled)')}
      ${fedRow('Apr/May', '30-1')}
      ${fedRow('October', '26-27', '<p>Monetary Policy Strategy Meeting</p>')}
      <p>Note: A two-day meeting is scheduled for January 25-26, 2028. Each meeting date is tentative.</p>`;
    expect(fedDays(page)).toEqual(['2026-12-09', '2027-01-27', '2027-05-01', '2028-01-26']);
    expect(() => fedDays(`2027 FOMC Meetings${fedRow('March', 'to be set')}`)).toThrow();
  });
  it('takes the day on which the ECB decides, and no other meeting', () => {
    const row = (day: string, what: string) => `<dt>${day}</dt><dd>Governing Council of the ECB: ${what}</dd>`;
    const page = [
      row('03/02/2027', 'monetary policy meeting in Frankfurt (Day 1)'),
      row('04/02/2027', 'monetary policy meeting in Frankfurt (Day 2), followed by press conference'),
      row('24/02/2027', 'non-monetary policy meeting (virtual)'),
    ].join('');
    expect(ecbDays(page)).toEqual(['2027-02-04']);
  });
  it('takes the weeks in which the oil figures come later', () => {
    expect(eiaInstead(eiaPage(EIA_INSTEAD))).toEqual(EIA_INSTEAD);
    expect(eiaMoments(EIA_INSTEAD).slice(0, 3)).toEqual([
      '2027-01-06T15:30:00.000Z',
      '2027-01-13T15:30:00.000Z',
      '2027-01-21T17:00:00.000Z',
    ]);
    expect(() => eiaInstead('<p>at 9:00 a.m. eastern time on Tuesday</p>')).toThrow();
  });
  it('reads a release twice in the list as one, and one without a time as none', () => {
    expect(beaMoments(beaFile(['2027-03-31T12:30:00+00:00', '2027-03-31T12:30:00+00:00']))).toEqual(['2027-03-31T12:30:00.000Z']);
    expect(() => beaMoments(beaFile(['2027-03-31']))).toThrow();
    expect(() => beaMoments('{}')).toThrow();
  });
});

describe('a date that moved', () => {
  const day = (one: string) => `${one}T13:30:00.000Z`;
  const then = ['2027-01-13', '2027-02-11', '2027-03-10'].map(day);
  const reach = 45 * 24 * HOUR;
  // Catches: a moved date that stands there as if it had always been so, and one that fell away without a word.
  it('says where it stood before', () => {
    expect(compared(['2027-01-13', '2027-02-18', '2027-03-10'].map(day), then, reach)).toEqual([
      { at: day('2027-01-13'), was: null, gone: false },
      { at: day('2027-02-18'), was: day('2027-02-11'), gone: false },
      { at: day('2027-03-10'), was: null, gone: false },
    ]);
  });
  it('says that one is off, and not of a past that its page no longer shows', () => {
    expect(compared(['2027-01-13', '2027-03-10'].map(day), then, reach)[1]).toEqual({ at: day('2027-02-11'), was: null, gone: true });
    expect(compared(['2027-02-11', '2027-03-10'].map(day), then, reach)[0]).toEqual({ at: day('2027-01-13'), was: null, gone: false });
  });
});

describe('the dates as a whole', () => {
  it('tells them in order, each with its publisher, and asks nobody with our name', async () => {
    const { reader, asked } = world();
    const all = bigDatesAnswer.parse(await reader.all());
    expect(all.dates.map(({ at }) => at)).toEqual(all.dates.map(({ at }) => at).sort());
    expect(all.dates.filter(({ kind }) => kind === 'fed').map(({ at }) => at.slice(0, 10))).toEqual(FED_DAYS);
    expect(all.dates.some(({ was, gone }) => was !== null || gone)).toBe(false);
    expect(all.sources.map(({ id, state }) => `${id} ${state}`)).toEqual(['fed read', 'omb changed', 'bea read', 'ecb read', 'eia read']);
    expect(asked).toHaveLength(5);
    for (const { url, init } of asked) expect(JSON.stringify([url, init.headers ?? {}])).not.toMatch(/intafaced/i);
  });

  // Catches: everybody's page asking five offices, and a calendar that is never read again.
  it('asks each one four times a day, for everybody together', async () => {
    const { reader, asked, later } = world();
    await Promise.all([reader.all(), reader.all()]);
    later(5 * HOUR);
    await reader.all();
    expect(asked).toHaveLength(5);
    later(2 * HOUR);
    await reader.all();
    expect(asked).toHaveLength(10);
  });

  // Catches: old dates that look current because the page behind them stopped answering, and one failed read that hides them.
  it('keeps what it read while a publisher is away, and says since when', async () => {
    const { reader, answers, source, later } = world();
    const read = (await source('fed')).readAt;
    answers.fed = () => new Response('busy', { status: 503 });
    later(7 * HOUR);
    expect(await source('fed')).toMatchObject({ state: 'read', readAt: read });
    later(20 * HOUR);
    expect(await source('fed')).toMatchObject({ state: 'late', readAt: read });
    expect((await reader.all()).dates.filter(({ kind }) => kind === 'fed')).toHaveLength(FED_DAYS.length);
    expect((await source('ecb')).state).toBe('read');
    answers.fed = () => new Response(fedPage(FED_DAYS));
    later(HOUR);
    expect((await source('fed')).state).toBe('read');
  });

  // Catches: a page built anew that reads as "every meeting was called off".
  it('takes a page that lost most of its dates for none', async () => {
    const { reader, answers } = world();
    answers.fed = () => new Response(fedPage(FED_DAYS.slice(0, 2)));
    const all = await reader.all();
    expect(all.dates.filter(({ gone }) => gone)).toEqual([]);
    expect(all.sources.find(({ id }) => id === 'fed')?.state).toBe('late');
  });

  it('tells a meeting that was put off', async () => {
    const { reader, answers } = world();
    answers.fed = () => new Response(fedPage(FED_DAYS.map((day) => (day === '2027-04-28' ? '2027-05-05' : day))));
    expect((await reader.all()).dates.find(({ was }) => was)).toEqual({
      kind: 'fed',
      source: 'fed',
      at: '2027-05-05T18:00:00.000Z',
      was: '2027-04-28T18:00:00.000Z',
      gone: false,
    });
  });

  // Catches: last year's schedule shown as the one that holds after the budget office has put another in its place.
  it('says that the yearly schedule is another one now', async () => {
    const { reader, source } = world();
    expect(await source('omb')).toMatchObject({ state: 'changed', yearly: true });
    expect((await reader.all()).dates.filter(({ kind }) => kind === 'cpi')).toHaveLength(OMB.cpi.length);
  });

  it('refuses by name while no source is set', async () => {
    await expect(bigDatesReader('').all()).rejects.toMatchObject({ code: 'trade.big_dates_source_unset' });
  });
});
