// @vitest-environment happy-dom
import { act, type ComponentProps, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../base/still.ts';
import type { Account, Known, Plug } from '../../plug.ts';
import type { Place } from '../../plug/money.ts';
import type { PayNow } from '../../plug/pay.ts';
import type { Standing } from '../../plug/person.ts';
import { HouseIs } from './kit.tsx';
import { useAllLeaves, useLeaves } from './leaves.ts';

const partial = <T,>(one: Partial<T>): T => one as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() }),
  wallet = partial<Place>({ where: 'wallet', read: 'known', at: 0, stuck: [], value: '564', mayLeave: '564' });
function Says(): JSX.Element {
  const [all, one] = [useAllLeaves(), useLeaves(wallet)];
  return (
    <p>
      {all?.label}: {all?.amount}. {all?.kept?.words ?? '-'} {one?.label}: {one?.amount}.
    </p>
  );
}
// Catches: "$9,014.90 of it can leave now" beside "Your limit lets nothing more go now" (31 December 2026).
it('says of money that a limit or a stop holds back from others that it can move, and by whose words', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = '<div></div>';
  const root = createRoot(document.body.firstElementChild!),
    says = async (keeps: PayNow['keeps'], is: Standing['is'] = 'open'): Promise<string> => {
      const plug = partial<Plug>({
        account: still(known(partial<Account>({}))),
        positions: still(known([])),
        person: partial<NonNullable<Plug['person']>>({ standing: still(known(partial<Standing>({ is }))) }),
        pay: partial<NonNullable<Plug['pay']>>({ here: still(known(true)), now: still(known(partial<PayNow>({ most: '564', keeps }))) }),
        money: partial<NonNullable<Plug['money']>>({
          mayLeave: still(known('7008.69')),
          gaps: still(known([])),
          places: still(known([wallet])),
        }),
      });
      await act(async () =>
        root.render(
          <HouseIs value={partial<ComponentProps<typeof HouseIs>['value']>({ plug })}>
            <Says />
          </HouseIs>,
        ),
      );
      await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
      return document.body.textContent ?? '';
    };
  const words = 'Your limit lets nothing more go now.',
    free = 'Can leave now: 7008.69. - Can leave now: 564.';
  expect(await says(undefined)).toBe(free);
  expect(await says({ left: '7008.69', words })).toBe(free);
  expect(await says({ left: '0', words })).toBe(`Can move between your own places: 7008.69. ${words} Can move now: 564.`);
  // The wallet's part alone still fits.
  expect(await says({ left: '600', words })).toBe(`Can move between your own places: 7008.69. ${words} Can leave now: 564.`);
  // A freeze holds all of it, and comes first.
  expect(await says({ left: '0', words }, 'frozen')).toMatch(/^Can leave once your account is open: 7008\.69\. - Could leave: 564\.$/);
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
