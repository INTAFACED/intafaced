import { dayRatesAnswer } from '@intafaced/contracts/trade-day-rates-procedures';
import { describe, expect, it } from 'vitest';
import { dayRatesReader, ecbRates } from './day-rates.js';

const HEAD = 'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE';
const row = (currency: string, day: string, rate: string) => `EXR.D.${currency}.EUR.SP00.A,D,${currency},EUR,SP00,A,${day},${rate}`;
/** As the bank answers: one currency after the other, and a day on which only one of them was quoted. */
const TABLE = [
  HEAD,
  row('GBP', '2025-12-31', '0.8726'),
  row('GBP', '2026-01-02', '0.87165'),
  row('GBP', '2026-01-05', ''),
  row('USD', '2025-12-31', '1.175'),
  row('USD', '2026-01-02', '1.1721'),
  row('USD', '2026-01-05', '1.1664'),
].join('\r\n');
const at = (day: string) => Date.parse(`${day}T12:00:00Z`);
function bank(answer: () => Response, day = '2026-06-01') {
  const asked: string[] = [];
  let now = at(day);
  const reader = ecbRates({
    fetch: async (url) => {
      asked.push(url);
      return answer();
    },
    now: () => now,
  });
  return { reader, asked, later: (ms: number) => (now += ms) };
}
const text = (body: string) => () => new Response(body);

describe('daily rates', () => {
  // Catches: a day with one of two rates told as if both were there, and a year that begins without the last rate before it.
  it('gives each day on which both were published, from before the year on', async () => {
    const { reader, asked } = bank(text(TABLE));
    const answer = await reader.year('GBP', 2026);
    expect(dayRatesAnswer.parse(answer).days).toEqual([
      { day: '2025-12-31', usd: '1.175', own: '0.8726' },
      { day: '2026-01-02', usd: '1.1721', own: '0.87165' },
    ]);
    expect(asked[0]).toContain('/D.USD+GBP.EUR.SP00.A?startPeriod=2025-12-22&endPeriod=2026-12-31');
    expect((await bank(text(TABLE)).reader.year('EUR', 2026)).days.at(-1)).toEqual({ day: '2026-01-05', usd: '1.1664', own: '1' });
  });

  // Catches: an error page or a changed table read as a year without rates, or with half of them.
  it.each([
    ['an error page', text('<html>busy</html>')],
    ['no answer', () => new Response('', { status: 503 })],
    ['a row that broke off', text(`${TABLE}\r\nEXR.D.USD.EUR.SP00.A,D,USD`)],
    ['a table without a rate', text(HEAD)],
  ])('refuses %s', async (_, answer) => {
    await expect(bank(answer).reader.year('GBP', 2026)).rejects.toMatchObject({ code: 'trade.day_rates_unavailable' });
  });

  // Catches: the bank asked once for every person, and a year that was read gone when it doesn't answer for a moment.
  it('asks once an hour for the year that runs, and keeps what it read', async () => {
    let up = true;
    const { reader, asked, later } = bank(() => (up ? new Response(TABLE) : new Response('', { status: 500 })));
    await Promise.all([reader.year('GBP', 2026), reader.year('GBP', 2026)]);
    await reader.year('GBP', 2026);
    expect(asked).toHaveLength(1);
    up = false;
    later(61 * 60_000);
    expect((await reader.year('GBP', 2026)).days).toHaveLength(2);
    expect(asked).toHaveLength(2);
  });

  it('refuses by name while no source is set', async () => {
    await expect(dayRatesReader('').year('EUR', 2026)).rejects.toMatchObject({ code: 'trade.day_rates_source_unset' });
  });
});
