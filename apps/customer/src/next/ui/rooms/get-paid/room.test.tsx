// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import { inOurApp } from '../../../pay-page/use-page.ts';
import type { Came, GetPaidPart, Group, Morning, Offer, Page, PracticeChat, Purchase } from '../../../plug/rooms/get-paid.ts';
import { Room } from './room.tsx';
import { byDay, EXAMPLE } from './says.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;
const live = <T,>(value: T) => still({ is: 'known' as const, value, at: 1 });
const CODE = 'abcdefghijkl',
  page = partial<Page>({
    code: CODE,
    kind: 'member',
    title: 'Morning calls',
    amount: '50',
    every: 'month',
    freeDays: 0,
    months: 12,
    leader: { handle: 'maya', since: '2026-12-31T05:00:00.000Z', wallet: '0x42', record: null },
    group: null,
    invoice: null,
    shop: null,
    shut: null,
  });
function draw(at: string, user: string | null = 'sam', more: Partial<Morning> = {}) {
  const host = document.createElement('div'),
    root = createRoot(host),
    buy = vi.fn<GetPaidPart['buy']>(async () => ({ done: partial<Purchase>({ id: 'p1' }) })),
    to = vi.fn(),
    make = vi.fn<GetPaidPart['make']>(async () => ({ done: partial<Offer>({ id: 'o9' }) })),
    chat = vi.fn<GetPaidPart['practice']['chat']>(async () => ({ done: partial<PracticeChat>({}) })),
    engine = partial<GetPaidPart>({
      user: { read: () => user, watch: () => () => undefined },
      morning: live(
        partial<Morning>({
          buys: [],
          offers: [],
          groups: [],
          came: [],
          needs: [],
          short: [],
          more: 0,
          arrived: '0',
          coming: null,
          ahead: null,
          practice: true,
          members: { now: 0, fresh: 0, left: 0, endsSoon: 0 },
          ...more,
        }),
      ),
      members: () => live([]),
      urlOf: (code) => `https://here.test/pay/${code}`,
      page: () => live(page),
      doing: live(null),
      buy,
      make,
      connect: async () => ({ done: partial<Group>({ id: 'g1', door: 'https://chat.test/door' }) }),
      practice: partial<GetPaidPart['practice']>({ chat }),
    });
  act(() =>
    root.render(
      <Room
        engine={engine}
        at={at}
        to={to}
        door={vi.fn()}
        Box={({ title, more: beside, children }) => (
          <section>
            {title} {beside}
            {children}
          </section>
        )}
        Hold={({ go, children }) => (
          <button type="button" className="hold" onClick={go}>
            {children}
          </button>
        )}
        trade={vi.fn()}
        money={vi.fn()}
        has={() => false}
        go={vi.fn()}
      />,
    ),
  );
  return { host, buy, to, make, chat, close: () => act(() => root.unmount()) };
}

it.each([
  [undefined, undefined],
  ['place_of-sam', 'place_of-sam'],
])('whoever was brought along (%s) keeps their place when they pay with their account', async (invite, asked) => {
  const at = inOurApp(CODE, invite).replace('/my/get-paid/', ''),
    { host, buy, to, close } = draw(at);
  await act(async () => host.querySelector<HTMLButtonElement>('.hold')?.click());
  expect(buy.mock.calls).toEqual([[page, expect.objectContaining(asked === undefined ? { months: 3 } : { months: 3, invite: asked })]]);
  expect(buy.mock.calls[0]?.[1].invite).toBe(asked);
  expect(to).toHaveBeenCalledWith('mine-p1');
  close();
});
// Catches: somebody led here for one month who signs for three.
it('a time that was proposed is the one that is picked', async () => {
  const { host, buy, close } = draw(`buy-${CODE}..1`);
  await act(async () => host.querySelector<HTMLButtonElement>('.hold')?.click());
  expect(buy.mock.calls.map(([, how]) => [how.months, how.invite])).toEqual([[1, undefined]]);
  close();
});
it('whoever wants to buy and isn’t signed in is asked to sign in, and not to sell', () => {
  const { host, close } = draw(`buy-${CODE}`, null);
  expect(host.textContent).toContain('Sign in, and pay from your wallet here.');
  close();
});
// Catches: a sum by day that isn't the sum on top, and somebody who left told as still paying.
it('the days ahead are put together by day, and whoever goes stands under them', () => {
  const at = (day: number, hour: number) => new Date(2027, 0, day, hour).toISOString();
  const days = [
    { at: at(7, 9), amount: '50', count: 1 },
    { at: at(7, 21), amount: '49.99', count: 1 },
    { at: at(8, 1), amount: '50', count: 1 },
  ];
  expect(byDay({ days }).map((d) => [d.amount, d.count])).toEqual([
    ['99.99', 2],
    ['50', 1],
  ]);
  const goes = [{ member: 'm1', offer: 'o1', name: '@ana', at: at(9, 9), why: 'stopped' as const }];
  const ahead = { until: at(30, 9), amount: '149.99', count: 3, days, goes, more: 0 };
  const { host, close } = draw('', 'maya', {
    came: [partial<Came>({ id: 'c', from: '@ana', amount: '50', left: '50', backComing: '0' })],
    ahead,
  });
  expect(host.textContent).toContain('$149.99');
  expect(host.textContent).toContain('Leaves on');
  close();
});
// Catches: an example of a group in which there is no group, so nobody gets in anywhere.
it('the example has a group of its own, with the bot in it', async () => {
  const { host, make, chat, to, close } = draw('', 'maya');
  await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('See it with an example'))?.click());
  expect(chat).toHaveBeenCalledWith('https://chat.test/door', 'open');
  expect(make).toHaveBeenCalledWith(expect.objectContaining({ title: EXAMPLE, group: 'g1' }));
  expect(to).toHaveBeenCalledWith('link-o9');
  close();
});
// Catches: people who don't exist among the members of a link that somebody sends out.
it('made-up people are offered in the example alone', () => {
  const of = (title: string) => {
    const offer = partial<Offer>({
      id: 'o1',
      code: CODE,
      kind: 'member',
      title,
      amount: '50',
      every: 'month',
      state: 'open',
      group: null,
      createdAt: page.leader.since,
    });
    const { host, close } = draw('link-o1', 'maya', { offers: [offer] });
    const said = host.textContent ?? '';
    close();
    return said.includes('Let them in');
  };
  expect([of(EXAMPLE), of('Trading group')]).toEqual([true, false]);
});
