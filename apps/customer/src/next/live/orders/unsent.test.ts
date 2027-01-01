// @vitest-environment happy-dom
/** An order somebody began to write is theirs alone, and one that went out is never offered again. TEST figures. */
import { beforeEach, expect, it } from 'vitest';
import type { Draft, Outcome } from '../../plug';
import type { Unsent } from '../../plug/unsent';
import { cell } from '../cell';
import { keeper, type Scope } from '../kept';
import { wayOf } from '../setup/parts';
import { createUnsent, UNSENT_MS } from './unsent';

const partial = <T>(some: Partial<T>): T => some as T;
/** The point sets the size apart from a time in milliseconds, which may hold any three digits. */
const ONE = { market: 'BTC-PERP', typed: { size: '77.7' } };
const OPEN = partial<Draft>({ do: 'open', market: 'BTC-PERP' });
/** One page on this browser, for the account `of`. */
function page(of: string | null = 'sam:0x12:exchange:own') {
  const who = cell<string | null>({ is: 'known', value: of, at: 0 }),
    account: Scope = { read: () => (who.read() as { value: string | null }).value, watch: who.watch };
  return {
    ...createUnsent(account, keeper(account, { visitor: false })<Readonly<Record<string, Unsent>>>('unsent-orders', {})),
    turnsTo: (next: string | null) => who.set({ is: 'known', value: next, at: 0 }),
  };
}
const places = ({ all }: ReturnType<typeof page>) => {
  const is = all.read();
  return 'value' in is && is.value ? Object.keys(is.value.orders) : null;
};
const inBrowser = () => JSON.stringify({ ...localStorage });
beforeEach(() => localStorage.clear());

it('is there after the page was loaded again, for the same account alone, and never on another device', () => {
  const first = page();
  first.keep('phone/long/BTC-PERP', ONE);
  expect(places(page())).toEqual(['phone/long/BTC-PERP']);
  for (const other of ['kim:0x12:exchange:own', 'sam:0x99:exchange:own', 'sam:0x12:exchange:copy 2'])
    expect(places(page(other))).toEqual([]);
  first.turnsTo('kim:0x12:exchange:own');
  expect(places(first)).toEqual([]);
  // Nobody knows whose account this is: nothing is shown, and nothing is written down.
  const nobody = page(null);
  nobody.keep('phone/long/ETH-PERP', { ...ONE, market: 'ETH-PERP' });
  expect([places(nobody), inBrowser().includes('ETH-PERP')]).toEqual([null, false]);
  expect(wayOf('unsent-orders')).toBeNull();
});

// The one that would hurt: a page that is loaded again while an order is on its way offers the same order a second time.
it('is out of the browser before its order leaves, and back only when nothing went out', async () => {
  const answers: Outcome[] = [
    { result: 'accepted', filled: '1', price: null, orders: [], protected: true },
    { result: 'unanswered', words: 'TEST' },
    { result: 'refused', code: 'TEST', words: 'TEST' },
  ];
  for (const answer of answers) {
    const here = page();
    here.keep('desk/ticket/BTC-PERP', ONE);
    here.keep('phone/long/ETH-PERP', { ...ONE, market: 'ETH-PERP' });
    let atLeaving: string[] | null = null;
    await here.sends(OPEN, async () => {
      atLeaving = places(page());
      return answer;
    });
    expect(atLeaving).toEqual(['phone/long/ETH-PERP']);
    expect(places(page())?.sort()).toEqual(
      answer.result === 'refused' ? ['desk/ticket/BTC-PERP', 'phone/long/ETH-PERP'] : ['phone/long/ETH-PERP'],
    );
    localStorage.clear();
  }
});
it('a refusal brings nothing back over what was typed since, nor to another account', async () => {
  const here = page(),
    no: Outcome = { result: 'refused', code: 'TEST', words: 'TEST' };
  here.keep('phone/long/BTC-PERP', ONE);
  await here.sends(OPEN, async () => {
    here.keep('phone/long/BTC-PERP', { ...ONE, typed: { size: '5' } });
    return no;
  });
  expect(inBrowser()).not.toContain('77.7');
  here.keep('phone/long/BTC-PERP', ONE);
  await here.sends(OPEN, async () => {
    here.turnsTo('kim:0x12:exchange:own');
    return no;
  });
  expect(inBrowser()).not.toContain('77.7');
});
it('keeps one of another market that another tab wrote meanwhile, and nothing from long ago', () => {
  const [one, two] = [page(), page()];
  expect([places(one), places(two)]).toEqual([[], []]);
  one.keep('phone/long/BTC-PERP', ONE);
  two.keep('phone/long/ETH-PERP', { ...ONE, market: 'ETH-PERP' });
  expect(places(one)).toEqual(['phone/long/BTC-PERP', 'phone/long/ETH-PERP']);
  const key = Object.keys(localStorage).find((name) => name.endsWith('unsent-orders'))!;
  localStorage.setItem(
    key,
    localStorage.getItem(key)!.replace(/"at":(\d+)/, (_, at) => `"at":${Number(at) - UNSENT_MS}`),
  );
  expect(places(page())).toEqual(['phone/long/ETH-PERP']);
});
