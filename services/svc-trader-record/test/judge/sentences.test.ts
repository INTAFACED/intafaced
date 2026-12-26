import { describe, expect, it } from 'vitest';
import { csvOf } from '../../src/files/csv.js';
import { pdfOf } from '../../src/files/pdf.js';
import { signedBy } from '../../src/files/signed-by.js';
import { assess } from '../support/assess.js';
import { fits } from '../support/fits.js';
import { madeUpPeople } from '../support/made-up.js';
import { readPdf } from '../support/read-back.js';
import { DAY } from '../support/trader.js';

/** What a customer found on their walk through the made-up people, 25 December 2026. */
const now = Date.UTC(2026, 11, 25, 5);
const today = Math.floor(now / DAY) * DAY;
const people = madeUpPeople(now);
/** As the stand-in for the exchange answers about them: person 3 has lost the oldest trades. */
const person = (n: number) => {
  const { account, rules } = people[n - 1]!;
  return { ...account, fills: rules.keep === undefined ? account.fills : account.fills.slice(-rules.keep) };
};

describe('a sentence only says what is so for this file', () => {
  it.each([
    [1, null],
    [1, 10],
    [2, null],
    [2, 6],
    [2, 2],
    [3, null],
    [3, 45],
    [3, 5],
  ])('person %i, from %s days ago', async (n, daysAgo) => {
    const r = await assess(person(n), daysAgo === null ? null : today - daysAgo * DAY);
    expect(r.result.signable, r.result.says).toBe(true);
    expect(fits(r)).toEqual([]);
  });

  it('person 4: one trade is missing, and nobody says that the oldest ones are gone', async () => {
    const { result } = await assess(person(4), null);
    expect(result.signable).toBe(false);
    const all = [result.says, ...result.statement, ...result.checks.map((c) => c.says), ...result.notes].join(' ');
    // The first trade is there, nine minutes after the first deposit.
    expect(all).not.toMatch(/no longer (has|lists)|the oldest/);
    // There are later moments at which only USDC was held. We do not start there because of the hole, and not for lack of one.
    expect(all).not.toContain('There is none');
    expect(all).toContain('With such a hole we sign nothing, also not from a later day.');
    // The balance of a day before the hole is counted back from today, and does not fit for that reason.
    expect(all).toContain('Counted back from today, what it lists leads to');
  });
});

describe('where a file starts, and why it is not the day that was asked for', () => {
  /** Page one of the finished files, and not only of the screen. */
  const said = async (n: number, daysAgo: number | null): Promise<string> => {
    const { address } = person(n);
    const { result, rows } = await assess(person(n), daysAgo === null ? null : today - daysAgo * DAY);
    const full = { ...result, events: rows.length };
    const by = result.signable ? signedBy({ label: 'INTAFACED', test: true, keyId: 'TEST-0' }, 'https://record.example') : null;
    const sentence = result.statement.find((s) => /asked for|not at the first deposit/.test(s)) ?? '';
    if (sentence !== '') {
      // In the first lines, right under what the file is and its period.
      expect(result.statement.indexOf(sentence)).toBe(1);
      expect(csvOf(address, { result: full, rows, by }).toString()).toContain(sentence);
      expect(readPdf(pdfOf(address, { result: full, rows, csvSha256: 'f'.repeat(64), by })).pages![0]!.join(' ')).toContain(sentence);
    }
    return sentence;
  };
  it.each([
    [
      3,
      null,
      'This file starts on 11 December 2026 and not at the first deposit, because Hyperliquid does not list everything from before that.',
    ],
    [
      3,
      45,
      'A start on 10 November 2026 was asked for. This file starts on 11 December 2026, because Hyperliquid does not list everything from before that.',
    ],
    [1, 10, 'This file starts on 15 December 2026, as it was asked for.'],
    [1, 54, 'A start on 1 November 2026 was asked for. The first entry is from 5 December 2026, so nothing is left out.'],
    [
      4,
      5,
      'A start on 20 December 2026 was asked for. That does not help here: what was there on that day is not confirmed. So this overview shows everything from the first entry on.',
    ],
    [1, null, ''],
    [4, null, ''],
  ])('person %i, asked from %s days ago', async (n, daysAgo, says) => {
    expect(await said(n, daysAgo)).toBe(says);
  });
});

it('the promise INTAFACED decided stands first in every signed file, letter for letter, and one sentence of ours behind it', async () => {
  const promise =
    "This is what Hyperliquid's public records said about this address, complete for this period. We looked for gaps and contradictions in them and found none.";
  for (const [n, from] of [
    [1, null],
    [2, 6],
    [3, null],
  ] as const) {
    const { result } = await assess(person(n), from === null ? null : today - from * DAY);
    expect(result.says).toBe(`${promise} One kind of gap we cannot see: see below.`);
  }
});
