import { questionOf } from './command/question-words.ts';
import { afterEach, expect, it, vi } from 'vitest';
import { createRoomCommand } from '../ui/room-command.ts';
import type { Account, Live, Plug } from '../plug.ts';
import { bringManual, manual, manualAt, pageAsked } from './manual.ts';

const partial = <T>(one: Partial<T>): T => one as T;
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const box = (phone: boolean) => {
  const go = vi.fn(),
    visit = vi.fn(),
    plug = partial<Plug>({
      markets: live([]),
      positions: live([]),
      holdings: live([]),
      orders: live([]),
      dangers: live([]),
      trades: live([]) as never,
      watchlist: { ...live([]), set: () => undefined },
      quotes: live({}),
      account: live(partial<Account>({})),
      who: live({ as: 'person', name: null, blocked: null }) as Plug['who'],
      quote: () => live({}) as never,
      book: () => live({ bids: [], asks: [] }),
      say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    }),
    { c } = createRoomCommand({ plug, here: () => null, go, visit, onColours: () => undefined, phone });
  return { c, go, visit };
};
afterEach(() => manual.close());

// Catches: an answer that stays as it was for whoever typed before the pages had loaded.
it('answers anew when the pages come after the words', async () => {
  const { c } = box(true);
  c.open();
  c.type('what is a trailing stop');
  expect(c.read().rows[0]?.note ?? '').not.toContain('A trailing stop does the same');
  const { c: named } = box(true);
  named.open();
  named.type('What is your money doing?');
  // Catches: the pages closing the actions somebody has just opened, or taking them back to the first row.
  const { c: acting } = box(true);
  acting.open();
  acting.type('settings');
  acting.toggle();
  const acts = acting.read().menu!.acts;
  expect(acts.length).toBeGreaterThan(0);
  const { c: chosen } = box(true);
  chosen.open();
  chosen.type('settings');
  chosen.choose(1);
  const second = chosen.read().rows[1]!.id;
  // A manual keyword can also be the name of a saved scan removed in another tab.
  const { c: search } = box(false);
  const scans = [{ id: 'scan-1', title: 'Morning', kind: 'scan' as const, go: vi.fn() }];
  search.around({ here: () => null, open: vi.fn(), places: () => scans });
  search.open('morning');
  const selected = search.read().rows[0]!;
  expect(selected.id).toBe('place:scan-1');
  scans.pop();
  search.run(selected);
  expect(search.read().hint).toBe('It isn’t there any more.');
  await bringManual();
  expect(search.read().hint).toBe('It isn’t there any more.');
  expect(search.read().rows[0]).toMatchObject({ id: selected.id, gone: true });
  await vi.waitFor(() => expect(c.read().rows[0]!.note).toContain('A trailing stop does the same'));
  await vi.waitFor(() => expect(named.read().rows[0]!.id).toBe('place:manual-money'));
  expect(acting.read().menu?.acts).toEqual(acts);
  expect(chosen.read().at).toBe(1);
  expect(chosen.read().rows[1]!.id).toBe(second);
  // An Enter that was on its way to the row before doesn't open the page that took its place.
  named.run(named.read().rows[0]);
  expect(named.read().hint).toContain('just changed');
  expect(manual.read()).toBeNull();
});

// Catches: a question about a word that Search leaves without an answer, or whose answer doesn't lead on to the page.
it.each([false, true])('answers a question with how the page opens, and leads on to it (phone: %s)', async (phone) => {
  const { c, go, visit } = box(phone);
  c.open();
  await bringManual();
  for (const [asked, id] of [
    ['what is a trailing stop', 'stop-loss'],
    ['how does leverage work?', 'leverage'],
    ['what is liquidation', 'leverage'],
  ] as const) {
    c.type(asked);
    const row = c.read().rows[0]!;
    expect(row.id).toBe('answer');
    expect(row.note.length).toBeGreaterThan(20);
    const more = row.acts!.find((one) => one.id === 'manual')!;
    expect(more.do.to).toBe('go');
    if (more.do.to === 'go') more.do.run();
    expect(manual.read()?.id).toBe(id);
  }
  expect(go).not.toHaveBeenCalled();
  expect(visit).not.toHaveBeenCalled();
});

// Catches: the page standing above what the words do, so that Enter reads about a stop instead of setting one.
it('offers the page for its bare words, under everything else', async () => {
  const { c } = box(false);
  await bringManual();
  c.open();
  c.type('trailing stop');
  const rows = c.read().rows,
    at = rows.findIndex((one) => one.id === 'place:manual-stop-loss');
  expect(at).toBeGreaterThanOrEqual(0);
  expect(
    c
      .read()
      .groups.at(-1)!
      .rows.some((one) => one.id === 'place:manual-stop-loss'),
  ).toBe(true);
  c.run(rows[at]);
  expect(manual.read()?.id).toBe('stop-loss');
});

// Catches: "How do I close a trade" answered with "You have no open trade" and nothing else, for somebody who has none yet.
it('offers the page to whoever asks how to do a thing, under the thing itself', async () => {
  await bringManual();
  for (const phone of [false, true]) {
    const { c } = box(phone);
    c.open();
    for (const [asked, id] of [
      ['how to close a trade', 'close'],
      ['How do I close my trade?', 'close'],
      ['how do i withdraw', 'move-money'],
    ] as const) {
      c.type(asked);
      const last = c.read().groups.at(-1)!.rows;
      expect(
        last.map((one) => one.id),
        asked,
      ).toEqual([`place:manual-${id}`]);
      c.run(last[0]!);
      expect(manual.read()?.id).toBe(id);
      c.open();
    }
  }
});

// Catches: somebody with dollars in MetaMask who asks how to pay from there, or asks for the volume of a session, and is offered no page at all.
it.each([false, true])('offers the page for paying from a wallet of their own, and for volume by session (phone: %s)', async (phone) => {
  const { c } = box(phone);
  await bringManual();
  for (const [asked, id] of [
    ['pay from metamask', 'pay-from-your-own'],
    ['pay from my own wallet', 'pay-from-your-own'],
    ['volume by session', 'volume'],
  ] as const) {
    c.open();
    c.type(asked);
    expect(
      c.read().rows.map((one) => one.id),
      asked,
    ).toContain(`place:manual-${id}`);
  }
});

// Catches: "borrow" that opens the page while the pages are there, and a public account while they still load: two answers to one word.
it('never puts a page above something that the same words can do', async () => {
  await bringManual();
  const wrong: string[] = [];
  for (const phone of [false, true]) {
    const { c } = box(phone);
    for (const asked of manual.heads().flatMap(({ title, asked }) => [title, ...asked])) {
      c.open();
      c.type(asked);
      const pages = c.read().rows.map((one) => one.id.startsWith('place:manual-'));
      if (pages.includes(true) && pages.lastIndexOf(false) > pages.indexOf(true)) wrong.push(asked);
    }
  }
  expect(wrong).toEqual([]);
});

it('knows its own addresses, and no question in a bare word', async () => {
  await bringManual();
  expect([manualAt('/manual'), manualAt('/manual/'), manualAt('/manual/leverage'), manualAt('/manuals'), manualAt('/manual/a/b')]).toEqual([
    '',
    '',
    'leverage',
    null,
    null,
  ]);
  expect(pageAsked('leverage')).toBeNull();
  expect(pageAsked('what is the weather')).toBeNull();
});

// Catches: "phone" that leads to the page about signing in, because that one holds "lost my phone".
it.each([false, true])('puts the page whose own words these are above the other pages (phone: %s)', async (phone) => {
  const { c } = box(phone);
  await bringManual();
  c.open();
  const wrong: string[] = [];
  for (const { id, asked } of manual.heads())
    for (const word of asked) {
      c.type(word);
      const pages = c.read().rows.filter((one) => one.id.startsWith('place:manual-'));
      if (pages.length > 0 && pages[0]!.id !== `place:manual-${id}`) wrong.push(`${word}: ${pages[0]!.id}, not ${id}`);
    }
  expect(wrong).toEqual([]);
});

// Catches: "safe money", the money somebody keeps apart, answered with "Yes" as if they had asked whether they are safe.
it('finds the page about safe money by that name, and still answers whether it is all right', () => {
  expect(questionOf('safe money')).toBeNull();
  expect(questionOf('is my money safe')?.intent).toBe('safety');
  expect(questionOf('is my safe money ok')?.intent).toBe('safety');
});

// Catches: "What is your money doing?" answered with the week's result, and "how do I borrow" without the page that says how.
it.each([false, true])('opens a page by its whole title, and puts it under how to do the same thing (phone: %s)', async (phone) => {
  const { c } = box(phone);
  await bringManual();
  c.open();
  const wrong: string[] = [];
  for (const { id, title, asked } of manual.heads()) {
    c.type(title);
    const rows = c.read().rows.map((one) => one.id);
    if (asked.includes(title.toLowerCase()) ? !rows.includes(`place:manual-${id}`) : rows[0] !== `place:manual-${id}`) wrong.push(title);
  }
  expect(wrong).toEqual([]);
  c.type('how do I borrow');
  expect(c.read().rows.at(-1)?.id).toBe('place:manual-borrow');
});
