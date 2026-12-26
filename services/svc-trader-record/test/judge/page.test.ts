import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { RECORDS_CREATE, VERIFY_FILE } from '@intafaced/trader-record-contract';
import { csvOf } from '../../src/files/csv.js';
import { pdfOf } from '../../src/files/pdf.js';
import { checkFile } from '../../src/files/sign.js';
import { assess } from '../support/assess.js';
import { madeUpPeople } from '../support/made-up.js';
import { finished, Page, PACE, serving, type Answer, type Asked, type Finished } from '../support/page.js';

/** What a person meets on the page. The script is the real one; the service behind it is played. */
const ADDRESS = `0x${'12345678'.repeat(5)}`;
const KEY = 'a1'.repeat(32);
const NO_PATTERN = /[\^\\]|\/[a-z]*$|pattern|regex|expected|undefined|fileBase64|\bfrom:|\baddress:/i;

let done: Finished;
let other: Finished;
beforeAll(async () => {
  const [one, two] = await Promise.all(
    [madeUpPeople()[0]!, madeUpPeople()[1]!].map(async ({ account }) => ({ address: account.address, ...(await assess(account, null)) })),
  );
  done = finished(one!.address, one!);
  other = finished(two!.address, two!, { id: '22222222-2222-4222-8222-222222222222' });
});
const at = ({ record }: Finished): string => `#${record.id}`;
/** Making a record answers with the key, once. */
const making =
  (whole: Finished): Answer =>
  ({ path }) =>
    path === '/v1/records' ? { ...whole.record, deleteKey: KEY } : { error: { code: 'x', message: `nobody should ask for ${path}` } };
const posts = (page: Page): Asked[] => page.asked.filter((a) => a.body !== undefined);

describe('is a file genuine', () => {
  const verify: Answer = ({ body }) => {
    const text = Buffer.from(String(body?.fileBase64), 'base64').toString();
    return text === 'ours'
      ? { genuine: true, code: 'genuine', keyId: 'f'.repeat(16), test: false, says: 'It is ours.' }
      : { genuine: false, code: 'changed', keyId: null, test: false, says: 'It was changed.' };
  };
  it('a changed file of the same name is checked again, dropped or chosen, and every answer names its file', async () => {
    const page = await Page.open(serving([], verify), { hash: '#check' });
    await page.drop('record.csv', 'ours');
    expect(page.$('.verdict').textContent).toMatch(/It is ours\.record\.csv/);
    await page.drop('record.csv', 'ours, but changed');
    expect(page.$('.verdict').textContent).toMatch(/It was changed\.record\.csv/);
    expect(page.$('.verdict').textContent).not.toContain('It is ours.');
    expect(page.$('.verdict').className).toContain('bad');
    // While the next one is chosen, nothing says anything about the last.
    await page.press('Check another file');
    expect(page.all('.verdict')).toEqual([]);
    await page.choose('record.csv', 'ours');
    await page.press('Check another file');
    await page.choose('record.csv', 'changed');
    expect(page.$('.verdict').textContent).toContain('It was changed.');
  });

  it('a late answer about an earlier file is not shown for the later one', async () => {
    let release = (): void => undefined;
    const slow = new Promise<void>((resolve) => (release = resolve));
    const page = await Page.open(
      serving([], async (asked) => {
        const answer = verify(asked);
        if (Buffer.from(String(asked.body?.fileBase64), 'base64').toString() === 'ours') await slow;
        return answer;
      }),
      { hash: '#check' },
    );
    await page.drop('old.csv', 'ours');
    expect(page.$('.verdict').textContent).toContain('Checking…');
    await page.drop('new.csv', 'changed');
    release();
    await page.rest();
    expect(page.$('.verdict').textContent).toMatch(/It was changed\.new\.csv/);
  });

  it('an empty file is not sent, and a service that is away is not taken for an answer', async () => {
    const page = await Page.open(
      serving([], () => {
        throw new TypeError('away');
      }),
      { hash: '#check' },
    );
    await page.drop('empty.csv', '');
    expect(page.$('.verdict').textContent).toContain('This file is empty.');
    expect(posts(page)).toEqual([]);
    await page.drop('record.csv', 'ours');
    expect(page.$('.verdict h2').textContent).toBe('Not checked');
    expect(page.$('.verdict').textContent).toContain('We can’t be reached right now.');
  });

  it('our own overview is known for what it is', async () => {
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
});

describe('asking for a record', () => {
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
  ])('"%s": the page and the service say what is wrong with it, and nothing is sent', async (typed, says) => {
    const { error } = RECORDS_CREATE.input.safeParse({ address: typed });
    expect(error!.issues.map((issue) => issue.message)).toEqual([says]);
    expect(says).not.toMatch(NO_PATTERN);
    const page = await Page.open(serving([]));
    await page.ask(typed);
    expect(page.$('.ask-in [role=alert]').textContent).toBe(says);
    // It is still there when the cursor has left the field for the press and come back.
    const field = page.$('.field input');
    field.dispatchEvent(new page.window.Event('blur'));
    field.focus();
    await page.later();
    expect(page.$('.ask-in .no').textContent).toBe(says);
    expect(posts(page)).toEqual([]);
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

  it.each(['', '122026-02-05', '0026-12-25'])('a day like "%s" is not sent, and not taken for none', async (date) => {
    const page = await Page.open(serving([done], making(done)));
    await page.press('From another day');
    const field = page.$('input[type=date]');
    Object.defineProperty(field, 'value', { value: date });
    field.dispatchEvent(new page.window.Event('change'));
    await page.ask(ADDRESS);
    expect(posts(page)).toEqual([]);
    expect(page.$('.ask-in [role=alert]').textContent).toBe('This is not a date we can use. Choose it from the calendar.');
  });

  it('after a lost answer the same wish is the same request, also once the page was loaded again; another wish is another', async () => {
    let isAway = true;
    const answer = serving([done], (asked) => {
      if (isAway) throw new TypeError('away');
      return making(done)(asked);
    });
    const first = await Page.open(answer);
    await first.ask(ADDRESS);
    expect(first.$('.ask-in [role=alert]').textContent).toBe('We can’t be reached right now. Nothing is lost: try again.');
    await first.ask(ADDRESS);
    await first.ask(ADDRESS.replace('0x1', '0x2'));
    await first.ask(ADDRESS);
    const [one, two, elsewhere] = posts(first).map((a) => a.key);
    expect(one).toMatch(/^[0-9a-f]{32}$/);
    expect(two).toBe(one);
    expect(elsewhere).not.toBe(one);
    isAway = false;
    const again = await Page.open(answer, { reloaded: first });
    await again.ask(ADDRESS);
    expect(posts(again)[0]!.key).toBe(posts(first).at(-1)!.key);
    expect(again.hash).toBe(at(done));
  });

  it('once a record is over, also while nobody watched it, the same wish makes a new one; another record’s end changes nothing', async () => {
    let state = 'reading';
    const reading = { ...done.record, state, result: null, progress: { ...done.record.progress, step: 'reading trades' } };
    const other = '22222222-2222-4222-8222-222222222222';
    const answer = serving([], (asked) => {
      if (asked.path === `/v1/records/${other}`) return { ...reading, id: other, state: 'failed', failure: { code: 'x', says: 'No.' } };
      if (asked.path === `/v1/records/${reading.id}` || asked.path === '/v1/records')
        return { ...reading, state, failure: state === 'failed' ? { code: 'x', says: 'Ask again in ten minutes.' } : null };
      throw new Error('away');
    });
    const first = await Page.open(answer);
    await first.ask(ADDRESS);
    const elsewhere = await Page.open(answer, { reloaded: first, hash: `#${other}` });
    const still = await Page.open(answer, { reloaded: elsewhere });
    await still.ask(ADDRESS);
    expect(posts(still)[0]!.key).toBe(posts(first)[0]!.key);
    state = 'failed';
    const back = await Page.open(answer, { reloaded: still, hash: `#${reading.id}` });
    expect(back.text).toContain('Ask again in ten minutes.');
    const later = await Page.open(answer, { reloaded: back });
    await later.ask(ADDRESS);
    expect(posts(later)[0]!.key).not.toBe(posts(first)[0]!.key);
  });

  it('while it is read the page says how far back it has come, and how long it still takes only when that is known', async () => {
    const steps = [
      { step: 'reading trades', readTo: '2026-11-03', minutesLeft: null, isBesideOthers: true },
      { step: 'looking up apps', readTo: null, minutesLeft: 71, isBesideOthers: false },
    ];
    const seen: string[] = [];
    let n = 0;
    const page: Page = await Page.open(
      serving([], ({ path }) => {
        if (path.includes('/events')) return { events: done.events, next: null };
        if (n > 0) seen.push(page.$('.h-head').textContent);
        const step = steps[n++];
        return step ? { ...done.record, state: 'reading', result: null, progress: { ...done.record.progress, ...step } } : done.record;
      }),
    );
    page.window.location.hash = at(done);
    page.window.dispatchEvent(new page.window.Event('popstate'));
    for (let i = 0; i < 3; i++) await page.later();
    expect(page.all('.is-ready').length).toBe(1);
    expect(seen[0]).toContain('Read up to3 November 2026');
    expect(seen[0]).toContain('Another record is being made as well, so this takes longer.');
    expect(seen[1]).toContain('About so long to go1 hour and 11 minutes');
    expect(seen[1]).not.toContain('Another record');
  });

  it('whoever wants the address followed hears that it is, and since when', async () => {
    const followed = { ...done, record: { ...done.record, followed: true, followedSince: '2026-12-25T06:12:30.000Z' as never } };
    const page = await Page.open(serving([followed]), { hash: at(done) });
    expect(page.$('.file').textContent).toContain('We have been following this address since 25 December 2026, 06:12 (UTC)');
    const not = await Page.open(serving([done]), { hash: at(done) });
    expect(not.$('.file').textContent).not.toContain('following');
  });

  it('back leads to the record before, and from the first one to the empty page', async () => {
    const page = await Page.open(serving([done, other]));
    const back = async (hash: string): Promise<void> => {
      page.window.location.hash = hash;
      page.window.dispatchEvent(new page.window.Event('popstate'));
      await page.rest();
    };
    await back(at(done));
    expect(page.$('.linkline .addr').textContent).toBe(done.record.address);
    await back(at(other));
    expect(page.$('.linkline .addr').textContent).toBe(other.record.address);
    await back(at(done));
    expect(page.$('.linkline .addr').textContent).toBe(done.record.address);
    await back('');
    expect([page.all('.is-ready').length, page.all('.is-start').length]).toEqual([0, 1]);
  });
});

describe('while INTAFACED has no app fee', () => {
  const NO_FEE = 'INTAFACED has not set an app fee yet, so this record makes no comparison with it.';
  it('the page and the file say so in one sentence, and nothing says what it would have been', async () => {
    const { account } = madeUpPeople()[1]!;
    const { result, rows } = await assess(account, null, [account], undefined, [], true, null);
    const page = await Page.open(serving([finished(account.address, { result, rows })]), { hash: at(done) });
    expect(page.$('.with-us').textContent).toBe(NO_FEE);
    // What was paid, and to whom, is there all the same: an app without a name stands there by its address, and the whole one for whoever needs it.
    expect(result.apps.length).toBeGreaterThan(1);
    expect(page.all('.payees .kv').map((line) => line.title)).toEqual(expect.arrayContaining(result.apps.map((app) => app.address)));
    expect(page.$('.payees').textContent).toContain('0x9999…9999');
    const csv = csvOf(account.address, { result: { ...result, events: rows.length }, rows, by: null }).toString();
    expect(csv).toContain(NO_FEE);
    for (const text of [csv, page.text]) expect(text).not.toMatch(/have paid|with us/);
  });
});

describe('deleting a record', () => {
  const says = 'Deleted. We keep nothing about this address.';
  const deleting: Answer = (asked) => (asked.path.endsWith('/delete') ? { left: 'nothing', says } : making(done)(asked));
  const sent = (page: Page): unknown[] => page.asked.filter((a) => a.path.endsWith('/delete')).map((a) => a.body);

  it('the browser that made it asks once more, says what goes, and afterwards nothing of it is left in it', async () => {
    const page = await Page.open(serving([done], deleting));
    await page.ask(done.record.address);
    expect(page.hash).toBe(at(done));
    expect(JSON.parse(page.records)).toMatchObject([{ id: done.record.id, key: KEY }]);
    await page.press('Delete this');
    expect(page.$('[role=dialog]').textContent).toContain('This can’t be undone');
    await page.press('Keep it');
    expect([page.all('[role=dialog]').length, sent(page)]).toEqual([0, []]);
    await page.press('Delete this');
    await page.press('Yes, delete it');
    expect(sent(page)).toEqual([{ deleteKey: KEY }]);
    expect(page.$('.toast').textContent).toBe(says);
    expect([page.hash, page.records, page.all('.is-ready').length]).toEqual(['', '[]', 0]);
  });

  it('whoever has only the link reads it and finds no button; one from before there were keys goes by its link', async () => {
    const page = await Page.open(serving([done], deleting), { hash: at(done) });
    expect(page.$('.file').textContent).toContain('Whoever has only its link can read it, but not delete it.');
    expect(page.buttons('Delete this')).toEqual([]);
    const older = { ...done, record: { ...done.record, deletedBy: 'link' } };
    const byLink = await Page.open(serving([older], deleting), { hash: at(done) });
    expect(byLink.$('.file').textContent).toContain('whoever has the link can open this record and delete it');
    await byLink.press('Delete this');
    await byLink.press('Yes, delete it');
    expect(sent(byLink)).toEqual([{}]);
  });

  it('the maker’s own link brings the key to another device and leaves the address line, and never replaces a key that is there', async () => {
    const page = await Page.open(serving([done], deleting), { hash: `${at(done)}.${KEY}` });
    expect(page.hash).toBe(at(done));
    expect(JSON.parse(page.records)[0].key).toBe(KEY);
    const again = await Page.open(serving([done], deleting), { hash: `${at(done)}.${'b2'.repeat(32)}`, kept: page });
    expect(JSON.parse(again.records)[0].key).toBe(KEY);
  });

  it('works while it is being read, and what was waited for no longer comes', async () => {
    const reading = { ...done, record: { ...done.record, state: 'reading', result: null as never } };
    const page = await Page.open(
      serving([reading], (asked) => (asked.path.endsWith('/delete') ? deleting(asked) : making(reading)(asked))),
    );
    await page.ask(done.record.address);
    await page.press('Stop, and delete this');
    await page.press('Yes, delete it');
    const count = page.asked.length;
    for (let i = 0; i < 3; i++) await page.later();
    expect(page.asked.length).toBe(count);
    expect(page.all('.is-start').length).toBe(1);
  });

  it('when it could not be deleted it says why, and the key stays', async () => {
    const page = await Page.open(
      serving([done], (asked) =>
        asked.path.endsWith('/delete') ? { error: { code: 'x', message: 'Something went wrong on our side.' } } : making(done)(asked),
      ),
    );
    await page.ask(done.record.address);
    await page.press('Delete this');
    await page.press('Yes, delete it');
    expect(page.$('[role=dialog] [role=alert]').textContent).toBe('Something went wrong on our side.');
    expect(JSON.parse(page.records)[0].key).toBe(KEY);
  });

  it('one that is gone leaves the list, and the list asks the service nothing', async () => {
    const page = await Page.open(serving([done]), { hash: at(done) });
    const later = await Page.open(serving([]), { kept: page });
    expect(later.$('.mine').textContent).toContain('0x1111…1111');
    expect(later.asked.filter((a) => a.path.startsWith('/v1/records'))).toEqual([]);
    const gone = await Page.open(
      serving([], () => ({ error: { code: 'trader_record.record_not_found', message: 'There is no such record.' } })),
      { hash: at(done), kept: page },
    );
    expect([gone.$('.ask-in .no').textContent, gone.records]).toEqual(['There is no such record.', '[]']);
  });

  it('the page says for how long a record is kept: the number that is set, or until somebody deletes it', async () => {
    const kept = async (keepDays: number | null): Promise<string> => {
      const page = await Page.open((asked) => (asked.path === '/v1/pace' ? { ...PACE, keepDays } : serving([])(asked)));
      return page.$('.happens').textContent;
    };
    expect(await kept(90)).toContain('until nobody has opened it for 90 days');
    expect(await kept(null)).toContain('We keep this until you delete the record.');
  });
});

it('the page takes nothing from another place, and names no host of ours', () => {
  const read = (name: string): string => readFileSync(new URL(`../../page/${name}`, import.meta.url), 'utf8');
  for (const name of ['page.js', 'service.js', 'shared.js', 'start.js', 'reading.js', 'record.js', 'check.js', 'remove.js'])
    expect(read(name)).not.toMatch(/https?:\/\/|intafaced\.com/);
});
