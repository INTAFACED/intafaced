import { throughout, until } from '@intafaced/feature-test-kit';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RECORDS_CREATE, VERIFY_FILE } from '@intafaced/trader-record-contract';
import { csvOf } from '../../src/files/csv.js';
import { pdfOf } from '../../src/files/pdf.js';
import { checkFile } from '../../src/files/sign.js';
import { assess } from '../support/assess.js';
import { madeUpPeople } from '../support/made-up.js';
import { Page, type Answer } from '../support/page.js';

/** What a customer meets on the page. The script is the real one; the service behind it is played. */
const KEYS = { keys: [], how: '' };
const PACE = { pointsPerMinute: 400, small: 2, middle: 6 };
const service =
  (more: Answer): Answer =>
  (path, body) =>
    path === '/v1/pace' ? PACE : path === '/v1/verify' && body === undefined ? KEYS : more(path, body);

describe('is a file genuine', () => {
  /** Genuine is what says so. */
  const verify: Answer = (_, { fileBase64 }) => {
    const text = Buffer.from(fileBase64, 'base64').toString();
    return text === 'ours' ? { genuine: true, test: false, says: 'It is ours.' } : { genuine: false, test: false, says: 'It was changed.' };
  };
  it.each(['choose', 'drop'] as const)('a changed file of the same name is checked again: %s', async (how) => {
    const page = new Page(service(verify));
    await page[how]('record.csv', Buffer.from('ours'));
    expect(page.$('verdict').textContent).toContain('It is ours.');
    await page[how]('record.csv', Buffer.from('ours, but changed'));
    expect(page.$('verdict').textContent).toContain('It was changed.');
    expect(page.$('verdict').textContent).not.toContain('It is ours.');
    expect(page.$('verdict').className).toContain('bad');
  });

  it('the old answer is gone as soon as somebody opens the box, and each answer names its file', async () => {
    const page = new Page(service(verify));
    await page.choose('record.csv', Buffer.from('ours'));
    expect(page.$('verdict').textContent).toContain('record.csv');
    await page.$('file').fire('click');
    expect(page.$('verdict').textContent).toBe('');
    expect(page.$('verdict').className).toBe('');
  });

  it('a late answer about an earlier file is not shown for the later one', async () => {
    let let_go = (): void => undefined;
    const slow = new Promise<void>((resolve) => (let_go = resolve));
    const page = new Page(
      service(async (path, body) => {
        const answer = verify(path, body);
        if (Buffer.from(body.fileBase64, 'base64').toString() === 'ours') await slow;
        return answer;
      }),
    );
    const first = page.choose('old.csv', Buffer.from('ours'));
    await page.choose('new.csv', Buffer.from('changed'));
    let_go();
    await first;
    expect(page.$('verdict').textContent).toContain('It was changed.');
    expect(page.$('verdict').textContent).toContain('new.csv');
  });
});

const ADDRESS = `0x${'12345678'.repeat(5)}`;
const RECORD = { id: 'a'.repeat(8) + '-1111-4111-8111-111111111111', address: ADDRESS, failure: null, result: null, followedSince: null };
const progress = (more: object = {}) => ({
  step: 'reading trades',
  trades: 0,
  funding: 0,
  transfers: 0,
  minutesLeft: 15,
  isBesideOthers: false,
  ...more,
});
/** As much of a finished record as the page shows. */
const result = (says: string, apps: object[] = []) => ({
  completeness: 'complete',
  says,
  statement: [],
  signedBy: 'Signed by INTAFACED.',
  events: 1,
  problem: null,
  tables: [],
  apps,
  comparison: { state: 'refused', says: 'no fee' },
  noFile: null,
  files: [{ format: 'csv', keyId: 'f'.repeat(16) }],
  overviews: [],
  checks: [],
  notes: [],
});
const ready = (more: object = {}) => ({
  ...RECORD,
  state: 'ready',
  progress: progress({ minutesLeft: null }),
  result: result('It is there.'),
  ...more,
});
const NO_PATTERN = /[\^\\]|\/[a-z]*$|pattern|regex|expected|undefined|fileBase64|\bfrom:|\baddress:/i;

describe('somebody who is stuck', () => {
  it('7: the address of an app is short enough to leave room for the amount, and the result comes into view', async () => {
    const app = { address: `0x${'8'.repeat(40)}`, name: null, source: null, trades: 2, fees: '2.3' };
    const page = new Page(service(() => ready({ result: result('It is there.', [app]) })));
    await page.ask(ADDRESS);
    const labels = page
      .$('record')
      .all('th')
      .map((th) => th.textContent);
    expect(labels).toContain('0x8888…8888');
    // The whole one is there for whoever needs it.
    expect(
      page
        .$('record')
        .all('th')
        .map((th) => th.title),
    ).toContain(app.address);
    expect(page.$('record').shown).toBe(1);
  });

  it.each(['122026-02-05', '25.12.2026', '0026-12-25'])('8: a date like %s is not sent, and the person hears what to do', async (date) => {
    const asked: string[] = [];
    const page = new Page(service((path) => (asked.push(path), ready())));
    await page.ask(ADDRESS, date);
    expect(asked).toEqual([]);
    expect(page.$('status').textContent).toBe('This is not a date we can use. Choose it from the calendar.');
  });
  it('8: a date that is only half typed is not taken for none', async () => {
    const asked: string[] = [];
    const page = new Page(service((path) => (asked.push(path), ready())));
    page.$('from').validity = { badInput: true };
    await page.ask(ADDRESS);
    expect(asked).toEqual([]);
    expect(page.$('status').textContent).toContain('not a date we can use');
  });

  it('9: an empty file', async () => {
    const page = new Page(service(() => ({ error: { message: 'should not be asked' } })));
    await page.choose('empty.csv', Buffer.alloc(0));
    expect(page.$('verdict').textContent).toBe('empty.csv: This file is empty.');
  });

  it.each([
    ['', 'Paste an address first.'],
    [`0x${'a1'.repeat(32)}`, 'This is a transaction, not an address. An address is shorter: 0x and 40 characters.'],
    ['a1'.repeat(32), 'This is a transaction, not an address. An address is shorter: 0x and 40 characters.'],
    ['12345678'.repeat(5), 'The 0x at the beginning is missing.'],
    [`https://explorer.example/address/${ADDRESS}`, `This is a link. Paste only the address in it: ${ADDRESS}`],
    [
      `https://explorer.example/tx/0x${'a1'.repeat(32)}`,
      'This is a link to a transaction. We need the address itself, which is 0x and 40 characters.',
    ],
    ['https://explorer.example/trade', 'This is a link, and there is no address in it.'],
    ['somebody.eth', 'This is a name. Paste the address behind it, which begins with 0x.'],
    ['bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', 'This is an address of another network. One on Hyperliquid begins with 0x.'],
    ['1BoatSLRHtKNngkdXEeobR76b53LETtpyT', 'This is an address of another network. One on Hyperliquid begins with 0x.'],
    [ADDRESS.slice(0, 41), 'After the 0x there are 39 characters. A whole address has 40.'],
    [`${ADDRESS}0`, 'After the 0x there are 41 characters. A whole address has 40.'],
    [`${ADDRESS.slice(0, 41)}g`, 'There is a character in it that no address has. After the 0x come digits and the letters a to f.'],
    ['hello', 'This is not an address on Hyperliquid. One begins with 0x, and 40 digits and letters come after it.'],
  ])('10: %s', (typed, says) => {
    const { error } = RECORDS_CREATE.input.safeParse({ address: typed });
    expect(error!.issues.map((issue) => issue.message)).toEqual([says]);
    expect(says).not.toMatch(NO_PATTERN);
  });
  it('whatever else is wrong in a request, no message shows a pattern or the name of a field', () => {
    for (const input of [
      undefined,
      null,
      5,
      {},
      { address: 5 },
      { address: ADDRESS, from: 'x' },
      { address: ADDRESS, from: 5 },
      { address: ADDRESS, follow: 'yes' },
    ])
      for (const { message } of RECORDS_CREATE.input.safeParse(input).error!.issues) expect(message).not.toMatch(NO_PATTERN);
    for (const input of [undefined, {}, { fileBase64: '' }, { fileBase64: '!' }, { fileBase64: 5 }])
      for (const { message } of VERIFY_FILE.input.safeParse(input).error!.issues) expect(message).not.toMatch(NO_PATTERN);
  });

  it('11: our own overview is known for what it is', async () => {
    const { result: r, rows } = await assess(madeUpPeople()[3]!.account, null);
    const full = { ...r, events: rows.length };
    for (const file of [
      csvOf(ADDRESS, { result: full, rows, by: null }),
      pdfOf(ADDRESS, { result: full, rows, csvSha256: null, by: null }),
    ])
      expect(checkFile(file, [])).toMatchObject({
        genuine: false,
        code: 'no_signature',
        says: 'This looks like our overview. An overview is never signed, so nothing shows who made it or whether it was changed.',
      });
    expect(checkFile(Buffer.from('a,b\n1,2\n'), []).says).toContain('does not end with our signature');
  });

  it('13: whoever wants the address followed hears that it is, and since when', async () => {
    const page = new Page(service(() => ready({ followed: true, followedSince: '2026-12-25T06:12:30.000Z' })));
    await page.ask(ADDRESS, '', true);
    expect(page.$('record').textContent).toContain('We have been following this address since 25 December 2026, 06:12 (UTC)');
    const other = new Page(service(() => ready()));
    await other.ask(ADDRESS);
    expect(other.$('record').textContent).not.toContain('following');
  });

  it('14: the wait gets longer because of others, and the page says so', async () => {
    const seen: string[] = [];
    let n = 0;
    const page: Page = new Page(
      service((_, body) => {
        if (body === undefined) seen.push(page.$('status').textContent);
        return ++n > 2 ? ready() : { ...RECORD, state: 'reading', progress: progress({ isBesideOthers: n === 2 }) };
      }),
    );
    await page.ask(ADDRESS);
    expect(seen[0]).not.toContain('Another record');
    expect(seen[1]).toContain('Another record is being made as well, so this takes longer.');
  });

  it('15: back leads to the record before, and from the first one to the empty page', async () => {
    const [one, two] = ['1', '2'].map((d) =>
      ready({ id: `${d.repeat(8)}-1111-4111-8111-111111111111`, address: `0x${d.repeat(40)}`, result: result(`Record ${d}.`) }),
    );
    const page = new Page(
      service((path, body) =>
        (body === undefined ? [one, two] : body.address === one!.address ? [one] : [two]).find(
          (r) => body !== undefined || path.endsWith(r!.id),
        ),
      ),
    );
    await page.ask(one!.address);
    await page.ask(two!.address);
    expect(page.$('record').textContent).toContain('Record 2.');
    expect(await page.back()).toBe(true);
    expect(page.$('record').textContent).toContain('Record 1.');
    expect(page.$('address').value).toBe(one!.address);
    expect(await page.back()).toBe(true);
    expect(page.$('record').hidden).toBe(true);
    expect(await page.back()).toBe(false);
  });
});

describe('while INTAFACED has no app fee', () => {
  const NO_FEE = 'INTAFACED has not set an app fee yet, so this record makes no comparison with it.';
  it('the page and both files say so in one sentence, and nothing says what it would have been', async () => {
    const { account } = madeUpPeople()[1]!;
    const r = await assess(account, null, [account], undefined, [], true, null);
    const result = { ...r.result, events: r.rows.length };
    const page = new Page(service(() => ({})));
    page.show({ id: '1', address: account.address, result: { ...result, signedBy: null, files: [], overviews: [], noFile: null } });
    const shown = page.$('record').children;
    const at = shown.findIndex((node) => node.textContent === 'With INTAFACED');
    expect(shown[at + 1]!.textContent).toBe(NO_FEE);
    expect(shown[at + 2]!.tag).toBe('h2');
    // What was paid, and to whom, is there all the same.
    expect(r.result.apps.length).toBeGreaterThan(1);
    const csv = csvOf(account.address, { result, rows: r.rows, by: null }).toString();
    expect(csv).toContain(NO_FEE);
    for (const text of [csv, page.$('record').textContent]) expect(text).not.toMatch(/have paid|with us/);
  });
  it('the page promises no comparison before there is a record', () => {
    expect(readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8')).not.toMatch(/with us|have been/);
  });
});

describe('deleting a record', () => {
  const says = 'Deleted. We keep nothing about this address.';
  const deleting =
    (asked: string[], answer: () => unknown = () => ({ left: 'nothing', says }), record = ready()): Answer =>
    (path) => {
      asked.push(path);
      return path.endsWith('/delete') ? answer() : record;
    };
  it('asks once more, says what goes, and afterwards nothing of it is on the page or in its address', async () => {
    const asked: string[] = [];
    const page = new Page(service(deleting(asked)));
    expect(page.$('delete').hidden).toBe(true);
    await page.ask(ADDRESS);
    expect([page.$('delete').hidden, page.$('delete-sure').hidden]).toEqual([false, true]);
    await page.$('delete-ask').fire('click');
    expect([page.$('delete-ask').hidden, page.$('delete-sure').hidden]).toEqual([true, false]);
    await page.$('delete-no').fire('click');
    expect([page.$('delete-ask').hidden, page.$('delete-sure').hidden]).toEqual([false, true]);
    expect(asked.filter((path) => path.endsWith('/delete'))).toEqual([]);
    await page.$('delete-ask').fire('click');
    await page.$('delete-yes').fire('click');
    expect(asked.at(-1)).toBe(`/v1/records/${RECORD.id}/delete`);
    expect(page.$('status').textContent).toBe(says);
    expect([page.$('record').hidden, page.$('record').textContent, page.$('delete').hidden]).toEqual([true, '', true]);
    expect([page.$('address').value, page.hash]).toEqual(['', '/']);
  });
  it('works while it is being read, and what was waited for no longer comes', async () => {
    const asked: string[] = [];
    const page = new Page(service(deleting(asked, undefined, { ...ready(), state: 'reading', result: null } as never)));
    void page.ask(ADDRESS);
    await until('the button', () => page.$('delete').hidden, { good: (hidden) => !hidden, everyMs: 1 });
    await page.$('delete-yes').fire('click');
    const count = asked.length;
    const more = await throughout(30, () => asked.length - count, 5);
    expect(Math.max(...more)).toBeLessThanOrEqual(1);
    expect(page.$('status').textContent).toBe(says);
  });
  it('when it could not be deleted it says why, and the button is there again', async () => {
    const page = new Page(service(deleting([], () => ({ error: { message: 'Something went wrong on our side.' } }))));
    await page.ask(ADDRESS);
    await page.$('delete-yes').fire('click');
    expect(page.$('status').textContent).toBe('Something went wrong on our side.');
    expect(page.$('delete').hidden).toBe(false);
  });
  it('the page says for how long a record is kept: the number that is set, or until somebody deletes it', async () => {
    const kept = async (keepDays: number | null): Promise<string> => {
      const page = new Page((path) => (path === '/v1/pace' ? { ...PACE, keepDays } : KEYS));
      await new Promise((resolve) => setImmediate(resolve));
      return page.$('kept').textContent;
    };
    expect(await kept(90)).toContain('until nobody has opened it for 90 days');
    // Then the words of the page itself stand.
    expect(await kept(null)).toBe('');
    const html = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
    expect(html).toContain('>We keep this until somebody deletes the record.<');
    expect(html).not.toMatch(/without a\s+time limit|no button/);
  });
});
