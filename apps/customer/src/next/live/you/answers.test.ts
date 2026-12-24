import { describe, expect, it } from 'vitest';
import type { Known, Live } from '../../plug';
import type { Letter } from '../../plug/letters';
import type { Inbox, MarketsPart } from '../../plug/markets';
import { withAnswers } from './answers';

const stored = <T>(first: T): Live<T> & { set(next: T): void } => {
  let now: Known<T> = { is: 'known', value: first, at: 0 };
  return { read: () => now, watch: () => () => undefined, set: (value) => void (now = { is: 'known', value, at: 1 }) };
};
const letter = (id: string, is: Letter['is'], changed: number): Letter => ({
  id,
  number: '#0000000A',
  title: 'My stop is gone',
  words: 'My stop is gone',
  at: 1,
  changed,
  is,
});
function box(changed: number, read = stored<Readonly<Record<string, number>>>({}), is: Letter['is'] = 'answered') {
  const marked: unknown[] = [];
  const inbox: MarketsPart['inbox'] = {
    ...stored<Inbox>({ list: [], unread: 2 }),
    mark: async (which) => (marked.push(which), { done: true }),
    older: async () => false,
    arrives: () => () => undefined,
  };
  const all = withAnswers(inbox, stored<readonly Letter[]>([letter('a', is, changed), letter('b', 'with us', 9)]), read, {
    read: () => 'me',
    watch: () => () => undefined,
  });
  const now = (): Inbox => {
    const said = all.read();
    if (!('value' in said)) throw new Error('nothing was read');
    return said.value;
  };
  return { ...all, kept: read, marked, now };
}

// Catches: an answer nobody hears of, one that stays new for ever, and a second one that counts as read because the first was.
describe('our answer among the notices', () => {
  it('is new until it was read, and new again when we write again', async () => {
    const first = box(5);
    expect([first.now().unread, first.now().list.map((one) => one.letter)]).toEqual([3, ['a']]);
    await first.mark(first.now().list.map((one) => one.id));
    expect(first.marked).toEqual([]);
    expect([first.now().unread, first.now().list[0]?.read]).toEqual([2, true]);
    expect(box(6, first.kept).now().unread).toBe(3);
  });
  it('is read with all the others, and theirs go to the service', async () => {
    const one = box(5);
    await one.mark('all');
    expect(one.marked).toEqual(['all']);
    expect(one.now().unread).toBe(2);
  });
  it('says nothing while the letter only waits for us, or is over', () => {
    for (const is of ['with us', 'over'] as const) expect(box(5, undefined, is).now()).toEqual({ list: [], unread: 2 });
  });
});
