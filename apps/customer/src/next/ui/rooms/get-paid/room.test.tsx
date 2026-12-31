// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import { inOurApp } from '../../../pay-page/use-page.ts';
import type { GetPaidPart, Morning, Page } from '../../../plug/rooms/get-paid.ts';
import { Room } from './room.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const live = <T,>(value: T) => still({ is: 'known' as const, value, at: 1 });
const CODE = 'abcdefghijkl',
  page = {
    code: CODE,
    kind: 'member',
    title: 'Morning calls',
    amount: '50',
    every: 'month',
    freeDays: 0,
    months: 12,
    leader: { handle: 'maya', since: '2026-12-31T05:00:00.000Z' },
    group: null,
    invoice: null,
    shop: null,
    shut: null,
  } as Partial<Page> as Page;
function draw(at: string, user: string | null = 'sam') {
  const host = document.createElement('div'),
    root = createRoot(host),
    buy = vi.fn(async () => ({ done: { id: 'p1' } })),
    to = vi.fn(),
    engine = {
      user: { read: () => user, watch: () => () => undefined },
      morning: live({ buys: [], offers: [], came: [], needs: [], short: [], more: 0 } as Partial<Morning> as Morning),
      page: () => live(page),
      doing: live(null),
      buy,
    } as unknown as GetPaidPart;
  act(() =>
    root.render(
      <Room
        engine={engine}
        at={at}
        to={to}
        door={vi.fn()}
        Box={({ children }) => <section>{children}</section>}
        Hold={({ go, children }) => (
          <button type="button" className="hold" onClick={go}>
            {children}
          </button>
        )}
        trade={vi.fn()}
        has={() => false}
        go={vi.fn()}
      />,
    ),
  );
  return { host, buy, to, close: () => act(() => root.unmount()) };
}

it.each([
  [undefined, undefined],
  ['place_of-sam', 'place_of-sam'],
])('whoever was brought along (%s) keeps their place when they pay with their account', async (invite, asked) => {
  const at = inOurApp(CODE, invite).replace('/my/get-paid/', ''),
    { host, buy, to, close } = draw(at);
  await act(async () => host.querySelector<HTMLButtonElement>('.hold')?.click());
  expect(buy.mock.calls).toEqual([[page, expect.objectContaining(asked === undefined ? { months: 3 } : { months: 3, invite: asked })]]);
  expect((buy.mock.calls as unknown as [Page, { invite?: string }][])[0]?.[1].invite).toBe(asked);
  expect(to).toHaveBeenCalledWith('mine-p1');
  close();
});
it('whoever wants to buy and isn’t signed in is asked to sign in, and not to sell', () => {
  const { host, close } = draw(`buy-${CODE}`, null);
  expect(host.textContent).toContain('Sign in, and pay from your wallet here.');
  close();
});
