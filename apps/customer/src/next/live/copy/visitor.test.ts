import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CopyNow } from '../../plug/copy';
import { cell } from '../cell';
import { derive } from '../store';
import { createCopy } from './index';
import { forVisitors } from './visitor';
import type { Reading, View } from './words';

/** Made up, like every account here. */
const ME = `0x${'a1'.repeat(20)}`;
const THERE = `0x${'c0'.repeat(20)}`;
const source = {
  address: THERE,
  at: '2026-12-24T12:00:00.000Z',
  steady: true,
  there: '7050',
  here: '7050',
  elsewhere: null,
  left: [],
  leftInAll: 0,
  turned: [],
} satisfies Partial<NonNullable<View['copy']>>;
const past = [
  { at: '2026-01-01T00:00:00.000Z', worth: '0' },
  { at: '2026-12-24T12:00:00.000Z', worth: '7050' },
];
const found: NonNullable<Reading['found']> = { ...source, history: null, dollars: '7000', positions: [], orders: [], coins: [] };
const going: Reading = { id: '1-1', state: 'reading', ahead: 0, failure: null, byKey: false, others: [], found: null };
const done: Reading = { ...going, state: 'done', found };
const whole: Reading = { ...done, found: { ...found, history: past } };
const empty: View = { reading: null, stands: '1', traded: false, copy: null, refused: null };
const copy = { ...source, reading: '1-1', copiedAt: '2026-12-24T12:00:01.000Z', positions: 0, orders: 0, coins: 0, past: null };
const copied: View = { ...empty, reading: whole, stands: '2', copy };

/** What the browser keeps for this tab. */
const tab = new Map<string, string>();
beforeEach(() => {
  vi.useFakeTimers();
  tab.clear();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => tab.get(key) ?? null,
    setItem: (key: string, text: string) => void tab.set(key, text),
    removeItem: (key: string) => void tab.delete(key),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const pass = (ms = 4_000) => vi.advanceTimersByTimeAsync(ms);

const book = { worth: '7050', trades: 1, markets: ['BTC-PERP'] };
const BOOKS = [
  { ...book, id: '1', noStop: 0 },
  { ...book, id: '2', noStop: 1 },
];
const PAST = { lent: false, from: null, closed: [], fills: [] };
/** `books`: what the list of the lent accounts answers, and when. `knows`: the reading whose past our service can tell. `looks`: what it answers a visitor, `account`: what it answers for the account they come into. The last one again and again. */
function page(
  looks: (Reading | null)[],
  account: (View | null)[] = [empty],
  as: 'visitor' | 'person' = 'visitor',
  knows = '',
  books: { come?: Promise<void>; all: typeof BOOKS } = { all: BOOKS },
) {
  const sent: { path: string; input: Record<string, unknown> }[] = [];
  const call = async ({ path }: { path: string }, input: Record<string, unknown>) => {
    sent.push({ path, input });
    const next = <T>(all: T[]) => (all.length > 1 ? all.shift()! : all[0]!);
    if (path === 'accountLook.read') return { ok: true, data: { reading: next(looks) } };
    if (path.endsWith('.before')) return { ok: true, data: { before: input.reading === knows ? { ...PAST, state: 'here' } : null } };
    if (path === 'accountLook.books') {
      await books.come;
      return { ok: true, data: { books: books.all } };
    }
    const data = next(account);
    return data ? { ok: true, data } : { ok: false, reason: 'unreachable', message: '' };
  };
  const api = () => ({ call }) as never;
  const is = cell<'visitor' | 'person'>({ is: 'known', value: as, at: 0 });
  const wallet = cell<string>(as === 'person' ? { is: 'known', value: ME, at: 0 } : { is: 'unknown', why: '' });
  const who = derive((get) => {
    const now = get(is);
    return 'value' in now ? now.value : null;
  });
  const owner = derive((get) => {
    const now = get(wallet);
    return { address: 'value' in now ? now.value : null, unknown: false };
  });
  const theirs = createCopy({ api, owner, changed: () => undefined, coming: () => undefined, grew: () => undefined, whole: () => 0 });
  const part = forVisitors({ api, who, theirs, owner });
  const seen: CopyNow[] = [];
  const close = part.now.watch(() => {
    const one = part.now.read();
    if ('value' in one) seen.push(one.value);
  });
  return {
    part,
    sent,
    seen,
    close,
    at: () => seen.map((one) => (one.at === 'read' && one.visiting ? 'read, visiting' : one.at)),
    last: () => seen.at(-1),
    async comesIn() {
      is.set({ is: 'known', value: 'person', at: 1 });
      // Their wallet here is made a moment after the account.
      await pass(1_000);
      wallet.set({ is: 'known', value: ME, at: 1 });
      await pass(10_000);
    },
    async leaves() {
      wallet.set({ is: 'unknown', why: '' });
      is.set({ is: 'known', value: 'visitor', at: 2 });
      await pass();
    },
  };
}
const asked = (sent: { path: string; input: Record<string, unknown> }[], path: string) =>
  sent.filter((one) => one.path === path).map(({ input }) => input);

// Catches: a visitor who pasted their address, made an account, and stands in an empty one with the address to paste again.
it('what a visitor read stays while they come through the door, and is copied by itself, once', async () => {
  const one = page([going, done, whole], [empty, { ...empty, reading: going }, { ...empty, reading: done }, copied]);
  const answer = one.part.read({ address: THERE });
  await pass();
  expect(await answer).toMatchObject({ at: 'read', visiting: true, asks: null, found: { address: THERE } });
  expect(one.last()).toMatchObject({ at: 'read', found: { history: { points: [{ v: 0 }, { v: 7050 }] } } });
  expect(asked(one.sent, 'accountCopy.read')).toEqual([]);
  // It says that they want it, and copies nothing.
  expect(await one.part.copy()).toMatchObject({ at: 'read', visiting: true });
  await one.comesIn();
  expect(asked(one.sent, 'accountCopy.read')).toEqual([{ owner: ME, address: THERE }]);
  // No empty moment, and nothing twice: what they saw, and then their own.
  expect(one.at()).toEqual(['reading', 'read, visiting', 'read, visiting', 'copied']);
  expect(tab.size).toBe(0);
});

// Catches: a busy minute, in which a visitor's account comes without its past and stays without it, although our service has it two seconds later.
it('the past joins the account they are looking at, however late it comes', async () => {
  const one = page([...Array.from({ length: 14 }, () => done), whole]);
  const answer = one.part.read({ address: THERE });
  await pass(4_000);
  expect(await answer).toMatchObject({ at: 'read', found: { history: null } });
  await pass(8_000);
  expect(one.last()).toMatchObject({ at: 'read', visiting: true, found: { history: { points: [{ v: 0 }, { v: 7050 }] } } });
  const many = one.sent.length;
  await pass(30_000);
  expect(one.sent.length).toBe(many);
});

it('a visitor sees the borrowed positions first and the public balance line as soon as it arrives', async () => {
  const one = page([
    { ...done, found: { ...found, address: null } },
    { ...whole, found: { ...found, address: null, history: past } },
  ]);
  void one.part.read({ book: '1' });
  await pass(100);
  expect(one.last()).toMatchObject({ at: 'read', found: { address: null, history: null } });
  await pass();
  expect(one.last()).toMatchObject({ at: 'read', found: { address: null, history: { points: [{ v: 0 }, { v: 7050 }] } } });
  expect(asked(one.sent, 'accountLook.read')).toHaveLength(2);
});

it('a borrowed history queued behind a busy minute can still arrive without asking for the account again', async () => {
  const reading = { ...done, found: { ...found, address: null } };
  const one = page([...Array.from({ length: 27 }, () => reading), { ...whole, found: { ...found, address: null, history: past } }]);
  void one.part.read({ book: '1' });
  await pass(30_000);
  expect(one.last()).toMatchObject({ at: 'read', found: { history: null } });
  await pass(60_000);
  expect(one.last()).toMatchObject({ at: 'read', found: { address: null, history: { points: [{ v: 0 }, { v: 7050 }] } } });
  const requests = asked(one.sent, 'accountLook.read');
  expect(requests).toHaveLength(28);
  expect(requests.filter((input) => 'book' in input)).toHaveLength(1);
});

// Catches: "That is not an address. One begins with 0x and has 42 characters." for somebody who typed none: they had borrowed a public account, and
// after an update it was no longer among those offered (seen on the beta).
it('a borrowed account that is no longer offered leads back to the start, and never speaks of an address', async () => {
  const lent = { ...whole, found: { ...found, address: null, history: past } };
  const first = page([lent]);
  void first.part.read({ book: '7' });
  await pass();
  first.close();
  const gone: Reading = { ...going, state: 'failed', failure: 'not_an_address' };
  const again = page([null, gone]);
  await pass();
  expect(asked(again.sent, 'accountLook.read').at(-1)).toMatchObject({ book: '7' });
  expect(again.last()).toEqual({ at: 'none' });
  expect(tab.size).toBe(0);
  const pressed = page([gone]);
  const answer = pressed.part.read({ book: '7' });
  await pass();
  expect(await answer).toMatchObject({ at: 'failed', words: expect.stringContaining('Borrow another one') });
});

// Catches: a phone that loads the page anew on the way back from the mail with the code, and has forgotten the account they were about to keep.
it('a page that begins anew shows it again, and reads it again when our service has forgotten it', async () => {
  const first = page([whole]);
  void first.part.read({ address: THERE });
  await pass();
  first.close();
  const again = page([whole]);
  // Said at once, so that nobody sees the empty field first.
  expect(again.part.now.read()).toMatchObject({ value: { at: 'reading' } });
  await pass();
  expect(again.at()).toEqual(['read, visiting']);
  const [{ visitor }] = asked(first.sent, 'accountLook.read') as [{ visitor: string }];
  expect(asked(again.sent, 'accountLook.read')).toEqual([{ visitor }]);
  again.close();
  const later = page([null, whole], [empty, copied]);
  await pass();
  expect(asked(later.sent, 'accountLook.read')).toEqual([{ visitor }, { visitor, address: THERE }]);
  await later.comesIn();
  expect(later.last()).toMatchObject({ at: 'copied' });
});

const traded: View = { ...copied, traded: true, reading: { ...whole, id: '1-2' }, refused: 'has_traded' };
const own = (sent: { path: string }[]) =>
  sent.map(({ path }) => path).filter((path) => /^accountCopy\.(read|take|clear|forget)$/.test(path));

// Catches: an account pasted before signing in, gone without a word because an older copy stood in their account, or that older copy replaced without
// a press (#19770). "null": our service doesn't answer, which is no "there is none".
it.each([
  ['a copy', [copied]],
  ['nobody knows what', [null]],
] as const)('what they pasted stays and asks when %s stands in the account they sign in to', async (_, account) => {
  const one = page([whole], [...account]);
  void one.part.read({ address: THERE });
  await pass();
  await one.comesIn();
  const question = { at: 'read', visiting: true, asks: expect.stringContaining('“Clear” brings it back'), found: { address: THERE } };
  expect(one.last()).toMatchObject(question);
  expect(own(one.sent)).toEqual([]);
  one.close();
  // On the way back from their mail the page begins anew, and they are signed in by then.
  const again = page([whole], [...account], 'person');
  await pass(10_000);
  expect(again.last()).toMatchObject(question);
  // No is no: nothing of their own account is touched.
  await again.part.clear();
  await pass();
  expect(again.part.now.read()).toMatchObject(account[0] ? { value: { at: 'copied' } } : { is: 'unknown' });
  expect(own(again.sent)).toEqual([]);
  expect(tab.size).toBe(0);
});

// Catches: the yes to that question copying what our service read last for their own account, asking the same a second time, or sending it twice.
it('their yes copies the account on the page, once, also over one they have traded on', async () => {
  const fresh: View = { ...copied, stands: '3', reading: { ...whole, id: '1-3' }, copy: { ...copy, reading: '1-3' } };
  for (const [then, sends] of [
    [[fresh], ['accountCopy.read']],
    [
      [traded, fresh],
      ['accountCopy.read', 'accountCopy.take'],
    ],
  ] as const) {
    const account: View[] = [copied];
    const one = page([whole], account);
    void one.part.read({ address: THERE });
    await pass();
    await one.comesIn();
    account.splice(0, 1, ...then);
    const [first, second] = [one.part.copy(), one.part.copy()];
    await pass();
    expect(await first).toMatchObject({ at: 'copied' });
    expect(await second).toMatchObject({ at: 'copied' });
    expect(own(one.sent)).toEqual(sends);
    expect(asked(one.sent, 'accountCopy.read')).toEqual([{ owner: ME, address: THERE }]);
    expect(one.last()).toMatchObject({ at: 'copied' });
    one.close();
  }
});

// Catches: an account that traded, set aside because somebody pressed for a copy before they signed in.
it('whoever pressed for this one gets it, and an account that traded is asked first', async () => {
  const wanted = page([whole], [copied, traded]);
  void wanted.part.read({ address: THERE });
  await pass();
  await wanted.part.copy();
  await wanted.comesIn();
  expect(asked(wanted.sent, 'accountCopy.take')).toEqual([]);
  expect(wanted.last()).toMatchObject({ at: 'read', asks: expect.stringContaining('already traded here') });
});

// Catches: the address somebody read left for whoever comes next, or a reading that comes back after it was closed.
it('closing it ends it, and signing out leaves nothing behind', async () => {
  const one = page([whole]);
  void one.part.read({ address: THERE });
  await pass();
  await one.part.clear();
  expect(one.last()).toEqual({ at: 'none' });
  expect(tab.size).toBe(0);
  await one.comesIn();
  expect(asked(one.sent, 'accountCopy.read')).toEqual([]);
  await one.leaves();
  expect(one.last()).toEqual({ at: 'none' });
});

// Catches: a visitor who may not read more just now and sees nothing happen.
it('says why nothing was read', async () => {
  const one = page([{ ...going, state: 'failed', failure: 'too_often' }]);
  void one.part.read({ address: THERE });
  await pass();
  expect(one.last()).toMatchObject({ at: 'failed', why: 'too often', words: expect.stringContaining('Wait a minute') });
});

// Catches: a visitor's past asked for as if it were somebody's own, or a person's under the name a tab made up for a visitor.
it('asks what the account did before in the name of whoever read it', async () => {
  const plug = { copy: null } as never;
  const visitor = page([whole]);
  void visitor.part.read({ address: THERE });
  await pass(1_000);
  const read = visitor.last();
  if (read?.at !== 'read') throw new Error('not read');
  visitor.part.desk!(plug, read.found).borrowed!.before!.watch(() => undefined);
  await pass(100);
  const [{ visitor: name }] = asked(visitor.sent, 'accountLook.read') as [{ visitor: string }];
  expect(asked(visitor.sent, 'accountLook.before')).toEqual([{ visitor: name, reading: '1-1' }]);

  const person = page([], [{ ...empty, reading: whole }], 'person');
  await pass(1_000);
  person.part.desk!({ copy: null, own: true } as never, read.found).borrowed!.before!.watch(() => undefined);
  await pass(100);
  expect(asked(person.sent, 'accountCopy.before')).toEqual([{ owner: ME, reading: '1-1' }]);
  expect(asked(person.sent, 'accountLook.before')).toEqual([]);
});

// Catches: "read too long ago" a minute after somebody borrowed an account, because our service took a new version in between (the beta, 26 Dec 2026).
it('the past of an account that our service forgot comes from a new reading of the same one, and what they look at stays', async () => {
  const one = page([whole, null, { ...going, id: '2-1' }, { ...whole, id: '2-1' }], [empty], 'visitor', '2-1');
  void one.part.read({ address: THERE });
  await pass(1_000);
  const read = one.last();
  if (read?.at !== 'read') throw new Error('not read');
  const past = one.part.desk!({ copy: null } as never, read.found).borrowed!.before!;
  past.watch(() => undefined);
  await pass(5_000);
  expect(past.read()).toMatchObject({ is: 'known', value: { closed: [] } });
  expect(asked(one.sent, 'accountLook.before').map(({ reading }) => reading)).toEqual(['1-1', '2-1']);
  expect(asked(one.sent, 'accountLook.read').slice(1)).toEqual([
    { visitor: expect.any(String) },
    { visitor: expect.any(String), address: THERE },
  ]);
  expect(one.last()).toBe(read);
});

const lentOne: Reading = { ...whole, book: '2', found: { ...found, address: null, history: past } };
async function borrows(one: ReturnType<typeof page>, back = '/trade') {
  const answer = one.part.borrow!(back);
  await pass();
  const end = await answer;
  if ('words' in end) throw new Error(end.words);
  return end;
}

// Catches: somebody signed in who only wants to look, and whose copy here is replaced by itself because they haven't traded on it yet.
it('borrowed by somebody signed in, it reaches nothing of their own account, and leaving it brings that back', async () => {
  const one = page([going, lentOne], [copied], 'person');
  await pass();
  const own = one.last();
  expect(own).toMatchObject({ at: 'copied' });
  const end = await borrows(one);
  // Until its page is there, everything stays as it was.
  expect(one.last()).toBe(own);
  end.show();
  await pass();
  expect(one.last()).toMatchObject({
    at: 'read',
    visiting: true,
    looks: { back: '/trade' },
    asks: null,
    made: null,
    found: { address: null },
  });
  expect(asked(one.sent, 'accountLook.read')[0]).toMatchObject({ book: '2' });
  // No press of theirs makes it a copy: what our service would copy is another reading.
  expect(await one.part.copy()).toMatchObject({ at: 'read' });
  expect(await one.part.clear()).toEqual({ at: 'none' });
  expect(one.last()).toMatchObject({ at: 'copied' });
  expect(one.sent.filter(({ path }) => /^accountCopy\.(read|take|clear|forget)$/.test(path))).toEqual([]);
  expect(tab.size).toBe(0);
});

// Catches: the page loaded anew, and the account they only looked at carried into their own as if they had come through the door with it.
it('after a reload they still only look, and signing out ends it', async () => {
  const first = page([lentOne], [copied], 'person');
  await pass();
  (await borrows(first)).show();
  await pass();
  first.close();
  const again = page([lentOne], [{ ...empty, traded: false }], 'person');
  await pass(10_000);
  expect(again.last()).toMatchObject({ at: 'read', looks: { back: '/trade' } });
  expect(asked(again.sent, 'accountCopy.read')).toEqual([]);
  await again.leaves();
  expect(again.last()).toEqual({ at: 'none' });
  expect(tab.size).toBe(0);
});

it('says why nothing could be borrowed, and shows nothing', async () => {
  const one = page([{ ...going, state: 'failed', failure: 'too_often' }], [copied], 'person');
  await pass();
  const answer = one.part.borrow!('/home');
  await pass();
  expect(await answer).toEqual({ words: 'You had many accounts read just now. Wait a minute, then try again.' });
  expect(one.last()).toMatchObject({ at: 'copied' });
});

// Catches: "Leave it and open it again" after our service took a new version, and a second reading for their own account, which could become a copy.
it('reads the account again for somebody signed in too, once, and not in the name of their own account', async () => {
  const theirs: View = { ...empty, traded: true, refused: 'has_traded', reading: whole };
  const start = async (looks: (Reading | null)[], knows = '') => {
    const one = page(looks, [theirs], 'person', knows);
    await pass();
    const read = one.last();
    if (read?.at !== 'read') throw new Error('not read');
    const before = one.part.desk!({ copy: null } as never, read.found).borrowed!.before!;
    before.watch(() => undefined);
    await pass(10_000);
    return { one, before };
  };
  const good = await start([null, { ...going, id: '2-1' }, { ...whole, id: '2-1' }], '2-1');
  expect(good.before.read()).toMatchObject({ is: 'known', value: { closed: [] } });
  expect(asked(good.one.sent, 'accountCopy.before')).toEqual([{ owner: ME, reading: '1-1' }]);
  expect(asked(good.one.sent, 'accountCopy.read')).toEqual([]);
  expect(asked(good.one.sent, 'accountLook.read').filter((input) => 'address' in input)).toEqual([
    { visitor: expect.any(String), address: THERE },
  ]);
  const bad = await start([null, { ...going, id: '2-1', state: 'failed', failure: 'no_answer' }]);
  expect(bad.before.read()).toMatchObject({ is: 'unknown', why: expect.stringContaining('Leave it and open it again') });
  expect(asked(bad.one.sent, 'accountLook.read')).toHaveLength(2);
});

// Catches: the first address somebody pasted ended in "Hyperliquid didn't answer", and only a second press read it (the beta, 26 Dec 2026).
it('asks once more by itself when the exchange was silent, says so meanwhile, and only then gives up', async () => {
  const silent: Reading = { ...going, state: 'failed', failure: 'no_answer' };
  const one = page([silent, { ...going, id: '1-2' }, { ...whole, id: '1-2' }]);
  await pass();
  void one.part.read({ address: THERE });
  await pass(0);
  expect(one.last()).toMatchObject({ at: 'reading', again: true });
  await pass(2_600);
  expect(one.last()).toMatchObject({ at: 'reading', again: true });
  await pass(1_000);
  expect(one.last()).toMatchObject({ at: 'read' });
  expect(asked(one.sent, 'accountLook.read').filter((input) => 'address' in input)).toHaveLength(2);

  one.close();
  tab.clear();
  const never = page([silent]);
  await pass();
  void never.part.read({ address: THERE });
  await pass(30_000);
  expect(never.last()).toMatchObject({ at: 'failed', why: 'no answer' });
  expect(asked(never.sent, 'accountLook.read')).toHaveLength(2);
});

it('borrows a public account on the second try when the exchange was silent', async () => {
  const silent: Reading = { ...lentOne, state: 'failed', failure: 'no_answer', found: null };
  const one = page([silent, lentOne], [copied], 'person');
  await pass();
  const answer = one.part.borrow!('/home');
  await pass();
  expect(await answer).toHaveProperty('show');
  expect(asked(one.sent, 'accountLook.read').filter((input) => 'book' in input)).toHaveLength(2);
});

// Catches: "No public account is offered right now" while three were: the answer came after nine seconds on a slow machine (the beta, 26 Dec 2026).
it('waits for a list that comes late, and says that none is offered only when the list said so', async () => {
  let comes = (): void => undefined;
  const come = new Promise<void>((go) => (comes = go));
  const late = page([lentOne], [copied], 'person', '', { come, all: BOOKS });
  await pass();
  const answer = late.part.borrow!('/home');
  await pass(12_000);
  comes();
  await pass(4_000);
  expect(await answer).toHaveProperty('show');

  const none = page([lentOne], [copied], 'person', '', { all: [] });
  await pass();
  const nothing = none.part.borrow!('/home');
  await pass(9_000);
  expect(await nothing).toEqual({ words: 'No public account is offered right now. Try again in a minute.' });

  const silent = page([lentOne], [copied], 'person', '', { come: new Promise(() => undefined), all: BOOKS });
  await pass();
  const unheard = silent.part.borrow!('/home');
  await pass(26_000);
  expect(await unheard).toEqual({ words: 'Reading it takes longer than usual. Try again in a minute.' });
});
