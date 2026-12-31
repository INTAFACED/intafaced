import { describe, expect, it } from 'vitest';
import { AFTER_ALL, ROUNDING, showCents, toCents } from '../../src/domain/tables.js';
import { EXAMPLE_FILES, EXAMPLE_KEY } from '../../src/files/example.js';
import { checkFile, sha256 } from '../../src/files/sign.js';
import { assess, type Assessed } from '../support/assess.js';
import { bodiesOf, signedExample, unsignedExample } from '../support/example.js';
import { finished, Page, serving } from '../support/page.js';
import { readCsv, readPdf, type Printed } from '../support/read-back.js';
import { DAY, HOUR, Trader } from '../support/trader.js';

/** As everybody gets it. */
const file = (name: string): Buffer => Buffer.from(EXAMPLE_FILES.find(({ path }) => path === `/example/${name}`)!.bytes);
/** Without the line that signs it. */
const body = (signed: Buffer): Buffer => signed.subarray(0, signed.lastIndexOf(0x0a, signed.length - 2) + 1);
const HOW = 'the example is an older one: node --import tsx scripts/example.ts';

describe('the example that everybody sees', () => {
  it('is what the service makes of it today, in the record and in all three files', async () => {
    const example = await signedExample();
    const { record, events } = JSON.parse(file('record.json').toString());
    const now = JSON.parse(JSON.stringify({ result: example.result, events: example.rows }));
    expect({ result: record.result, events }, HOW).toMatchObject(now);
    expect(body(file('signed.csv')).equals(bodiesOf(example, EXAMPLE_KEY, null).csv), HOW).toBe(true);
    expect(body(file('signed.pdf')).equals(bodiesOf(example, EXAMPLE_KEY, sha256(file('signed.csv'))).pdf()), HOW).toBe(true);
    expect(file('overview.csv').equals(bodiesOf(await unsignedExample(), null, null).csv), HOW).toBe(true);
  });

  it('is unchanged for the check, as something that proves nothing, and one other digit is found', () => {
    for (const name of ['signed.csv', 'signed.pdf']) {
      expect(checkFile(file(name), [EXAMPLE_KEY])).toMatchObject({ genuine: true, test: true, says: expect.stringContaining('TEST KEY') });
      const other = file(name);
      const at = other.indexOf(name === 'signed.csv' ? '828.97' : 'stream') + 1;
      other[at] = other[at]! ^ 1;
      expect(checkFile(other, [EXAMPLE_KEY])).toMatchObject({ genuine: false, code: 'changed' });
    }
    expect(checkFile(file('overview.csv'), [EXAMPLE_KEY])).toMatchObject({ genuine: false, code: 'no_signature' });
    // Nobody can sign anything else with it: its private half was never kept.
    expect(Object.keys(EXAMPLE_KEY).sort()).toEqual(['keyId', 'label', 'publicKeyPem', 'test']);
    expect(EXAMPLE_KEY.keyId).toMatch(/^TEST-/);
    for (const { bytes } of EXAMPLE_FILES) expect(bytes.includes('PRIVATE')).toBe(false);
  });
});

/** Whole cents as a line would have them if it were rounded by itself. */
const roundedAlone = (text: string): bigint => {
  const [, minus, whole, part = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text)!;
  const cents = (BigInt(whole + part.padEnd(18, '0')) + 5n * 10n ** 15n) / 10n ** 16n;
  return minus ? -cents : cents;
};
const amountOf = ({ lines }: Printed, label: string): string => lines.find(([says]) => says.trim() === label)![1];

describe('what somebody made is one amount, wherever it stands', () => {
  // A fixed day: the made-up exchange draws its funding from the date, and only on some days does rounding first make another cent.
  const today = Date.parse('2026-12-26');
  const loser = new Trader('c'.repeat(40), today + 12 * HOUR)
    .deposit(today - 9 * DAY, '1000')
    .trade(today - 8 * DAY, 'ETH', 'B', '3000.7', '0.0118')
    .trade(today - 7 * DAY, 'ETH', 'A', '2790.7', '0.0118')
    .account();
  type Made = Pick<Assessed, 'result' | 'rows'> & { address: string };
  it.each<[string, () => Promise<Made>]>([
    ['a gain, in the example', signedExample],
    ['a loss, which is cut towards nothing as well', async () => ({ ...(await assess(loser, null)), address: loser.address })],
  ])('%s', async (what, make) => {
    const { address, result, rows } = await make();
    const { totals } = result;
    const exact = totals.perps.together;
    const isLoss = exact.startsWith('-');
    expect(isLoss).toBe(what.startsWith('a loss'));
    const cut = showCents(toCents(exact));
    expect(exact.startsWith(cut)).toBe(true);
    // Rounded line by line and then added, it would be another cent here.
    const parts = [
      ...totals.accounts[0]!.lines.filter(({ line }) => /^(perps_|funding)/.test(line)).map((l) => l.amount),
      ...totals.positions.flatMap((p) => (p.result === null ? [] : [p.result])),
    ];
    expect(showCents(parts.reduce((all, part) => all + roundedAlone(part), 0n))).not.toBe(cut);

    const whole = { ...result, events: rows.length };
    const { csv, pdf } = bodiesOf({ address, result: whole, rows }, EXAMPLE_KEY, 'f'.repeat(64));
    expect([readCsv(csv.toString()), readPdf(pdf())].map((printed) => amountOf(printed, AFTER_ALL))).toEqual([cut, cut]);
    // The lines of the sum come to it, together with the cents that cutting them took.
    const { rows: lines } = result.tables[0]!;
    expect(lines[0]).toMatchObject({ says: AFTER_ALL, amount: cut });
    expect(lines.at(-1)!.says).toBe(ROUNDING);
    expect(showCents(lines.slice(1).reduce((all, l) => all + toCents(l.amount!), 0n))).toBe(cut);

    const shown = finished(address, { result, rows });
    const page = await Page.open(serving([shown]), { hash: `#${shown.record.id}` });
    expect(page.$('.hero h1').textContent).toBe(isLoss ? 'This address lost' : 'This address made');
    expect(page.$('strong.fig').textContent).toBe(`$${exact.replace('-', '')}`);
    const sum = page.$('.figures .item.whole');
    expect([sum.querySelector('.n').textContent, sum.querySelector('.name small').textContent]).toEqual(
      [cut, `exactly ${exact}`].map((text) => text.replace('-', '−')),
    );
    await page.close();
  });

  it('a gain and a loss of 1.239 lose the same part of a cent', () => {
    const shown = ['1.239', '-1.239', '0.009', '-0.009', '-1'].map((text) => showCents(toCents(text)));
    expect(shown).toEqual(['1.23', '-1.23', '0.00', '0.00', '-1.00']);
  });
});
