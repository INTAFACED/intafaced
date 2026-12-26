import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { csvOf } from '../../src/files/csv.js';
import { pdfOf } from '../../src/files/pdf.js';
import { checkFile, readSigner, seal, type Signer } from '../../src/files/sign.js';
import { signedBy } from '../../src/files/signed-by.js';
import { assess } from '../support/assess.js';
import { pdfText, readPdf } from '../support/read-back.js';
import { writeTestKey } from '../support/test-key.js';
import { DAY, Trader } from '../support/trader.js';

/** INTAFACED signs, with a test key until launch. Whoever reads only the first lines of a file has to know both. */
const FIRST =
  'Signed by INTAFACED, but only with a TEST KEY. That proves nothing yet: anybody could have made this file. INTAFACED is not an auditor or an authority.';
const today = Math.floor(Date.now() / DAY) * DAY;
const trader = new Trader('51f0').deposit(today - 9 * DAY, '1000');
let dir: string;
let test: Signer;
let real: Signer;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'trader-record-signer-'));
  // The key file that `npm run local`, `npm run demo` and the server tests make.
  const path = await writeTestKey(join(dir, 'test.json'));
  test = readSigner(path);
  writeFileSync(join(dir, 'real.json'), JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), test: false }));
  real = readSigner(join(dir, 'real.json'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The line at the foot of each page. */
const readFeet = (pdf: Buffer): string[] => pdfText(pdf).flatMap((page) => /\((0x .* Page \d+ of \d+)\) Tj/.exec(page)?.[1] ?? []);
const filesOf = async (signer: Signer) => {
  const { result, rows } = await assess(trader.account(), null);
  const by = signedBy(signer, 'https://record.example');
  const full = { ...result, events: rows.length };
  return {
    csv: seal(csvOf('0x', { result: full, rows, by }), 'csv', signer),
    pdf: seal(pdfOf('0x', { result: full, rows, csvSha256: 'f'.repeat(64), by }), 'pdf', signer),
  };
};

describe('with a test key', () => {
  it('the first line under the title names INTAFACED, the test key, and that it proves nothing yet', async () => {
    expect(test).toMatchObject({ label: 'INTAFACED', test: true, keyId: expect.stringMatching(/^TEST-/) });
    const { csv, pdf } = await filesOf(test);
    expect(csv.toString().split('\n').slice(0, 2)).toEqual(["# Trader's record", `"# ${FIRST}"`]);
    const pages = readPdf(pdf).pages!;
    expect(pages[0]![0]).toBe("Trader's record");
    // It takes two lines on paper.
    expect(pages[0]!.slice(1, 3).join(' ')).toBe(FIRST);
  });
  it('and every other place that names INTAFACED says so in the same breath', async () => {
    const { csv, pdf } = await filesOf(test);
    const by = signedBy(test, 'https://record.example');
    for (const text of [by.says, by.foot, by.how, checkFile(csv, [test]).says, checkFile(pdf, [test]).says])
      expect(text).toMatch(/INTAFACED.*TEST KEY.*proves nothing yet/);
    const pages = pdf.toString('latin1').match(/\/Type \/Page /g)!.length;
    const feet = readFeet(pdf);
    expect(feet).toHaveLength(pages);
    for (const foot of feet) expect(foot).toContain('Signed by INTAFACED with a TEST KEY, which proves nothing yet');
  });
});

it('with the real key it says who signs, and nothing about a test', async () => {
  expect(real).toMatchObject({ label: 'INTAFACED', test: false });
  const { csv, pdf } = await filesOf(real);
  expect(csv.toString().split('\n').slice(0, 2)).toEqual([
    "# Trader's record",
    '# Signed by INTAFACED. INTAFACED is not an auditor or an authority.',
  ]);
  expect(readPdf(pdf).pages![0]!.slice(0, 2)).toEqual([
    "Trader's record",
    'Signed by INTAFACED. INTAFACED is not an auditor or an authority.',
  ]);
  for (const file of [csv, pdf]) {
    expect(checkFile(file, [real])).toMatchObject({
      genuine: true,
      test: false,
      says: expect.stringMatching(/^This file is from INTAFACED/),
    });
    expect(readPdf(pdf).pages!.flat().join(' ')).not.toMatch(/test key/i);
    expect(csv.toString()).not.toMatch(/test key/i);
  }
});

/**
 * Made by commit fa53c692, before the files said what a balance lacks on a day whose funding is one sum. A signature covers the bytes of
 * its file and nothing else, so a new sentence in new files must not touch it. The private key of these two is gone.
 */
describe('files from before a change of the wording', () => {
  const older = JSON.parse(readFileSync(new URL('../support/older-files.json', import.meta.url), 'utf8')) as Record<string, string>;
  const signer = (): Signer => ({ ...test, keyId: older.keyId!, publicKeyPem: older.publicKeyPem! });
  it.each(['csv', 'pdf'])('the %s is still genuine, and with one bit changed it is not', (format) => {
    const file = Buffer.from(older[format]!, 'base64');
    const text = format === 'csv' ? file.toString() : readPdf(file).pages!.flat().join(' ');
    expect(text).toContain('Hyperliquid gives older funding as one sum per day and market.');
    expect(text).not.toContain('does not have it in yet');
    expect(checkFile(file, [test, signer()])).toMatchObject({ genuine: true, code: 'genuine', keyId: older.keyId });
    file[Math.floor(file.length / 2)]! ^= 1;
    expect(checkFile(file, [test, signer()])).toMatchObject({ genuine: false, code: 'changed' });
  });
});

it.each([
  ['nothing', ''],
  ['only spaces', '   '],
  ['a new line', 'INTAFACED\nSigned by a bank'],
  ['too much', 'I'.repeat(61)],
  ['no text', 5],
])('a key file whose label is %s is refused', (_, label) => {
  const path = join(dir, 'bad.json');
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(join(dir, 'test.json'), 'utf8')), label }));
  expect(() => readSigner(path)).toThrow('trader_record.signing_key_incomplete');
});
