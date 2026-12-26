import { expect, it } from 'vitest';
import { csvOf } from '../../src/files/csv.js';
import { pdfOf } from '../../src/files/pdf.js';
import { signedBy } from '../../src/files/signed-by.js';
import { assess } from '../support/assess.js';
import { madeUpPeople } from '../support/made-up.js';
import { readPdf } from '../support/read-back.js';

/** `pnpm local` promises something about each of its people. */
it.each(madeUpPeople().map((person, i) => [person.who, person, ['complete', 'complete', 'complete_from', 'no_match'][i]!] as const))(
  '%s',
  async (who, { account, rules }, completeness) => {
    const { result } = await assess({ ...account, fills: account.fills.slice(-(rules.keep ?? account.fills.length)) }, null);
    expect(result, result.says).toMatchObject({ completeness, signable: !who.endsWith('not signed') });
  },
);

it('the one with two apps has two apps', async () => {
  const { result } = await assess(madeUpPeople().find((p) => p.who.includes('two apps'))!.account, null);
  expect(result.apps.map((app) => app.trades)).toEqual([1, 1]);
  expect(new Set(result.apps.map((app) => app.address)).size).toBe(2);
});

it('a file about somebody who does not exist never names the real exchange as its source', async () => {
  const { account } = madeUpPeople()[1]!;
  const filesOf = async (isMadeUp: boolean) => {
    const { result, rows } = await assess(account, null, undefined, undefined, undefined, isMadeUp);
    const by = signedBy({ label: 'INTAFACED', test: true, keyId: 'TEST-0' }, 'https://record.example');
    const full = { ...result, events: rows.length };
    return [
      csvOf(account.address, { result: full, rows, by }).toString(),
      readPdf(pdfOf(account.address, { result: full, rows, csvSha256: 'f'.repeat(64), by }))
        .pages!.flat()
        .join(' '),
    ];
  };
  for (const text of await filesOf(true)) {
    expect(text).toMatch(/Exchange:? made up, for trying out/);
    expect(text).toContain('The exchange and the person in this file are made up, for trying out.');
    expect(text).not.toContain('main network');
  }
  for (const text of await filesOf(false)) {
    expect(text).toMatch(/Exchange:? Hyperliquid, main network/);
    expect(text).not.toContain('made up');
  }
});
