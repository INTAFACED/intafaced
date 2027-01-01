// @vitest-environment happy-dom
import { act, type ComponentProps, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { canSpend } from '../../base/can-spend.ts';
import { still } from '../../base/still.ts';
import type { Account, Known, Plug } from '../../plug.ts';
import type { PayNow } from '../../plug/pay.ts';
import type { Standing } from '../../plug/person.ts';
import type { SpendNow } from '../../plug/spend.ts';
import { HouseIs, cash } from '../columns/kit.tsx';
import { Can } from '../rooms/pay/parts.tsx';
import { useSpend } from './said.ts';

const partial = <T,>(one: Partial<T>): T => one as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() }),
  HAS = partial<SpendNow>({
    now: '981.51',
    atShop: '417.51',
    stillComing: '0',
    parts: [
      { pocket: 'spending', amount: '417.51' },
      { pocket: 'wallet', amount: '564' },
    ],
  });
interface World {
  readonly spend?: Known<SpendNow>;
  readonly pay?: Partial<PayNow>;
  readonly standing?: Known<Standing>;
}
const plugOf = ({ spend = known(HAS), pay = {}, standing = known(partial<Standing>({ is: 'open' })) }: World): Plug =>
  partial<Plug>({
    account: still(known(partial<Account>({}))),
    positions: still(known([])),
    markets: still(known([])),
    person: partial<NonNullable<Plug['person']>>({ standing: still(standing) }),
    spend: partial<NonNullable<Plug['spend']>>({ now: still(spend) }),
    pay: partial<NonNullable<Plug['pay']>>({ now: still(known(partial<PayNow>({ most: '564', ...pay }))) }),
  });
function Money(): JSX.Element {
  const said = useSpend();
  return (
    <p>
      {said?.label} {said?.figure}
    </p>
  );
}

// Catches: a screen that works "You can spend" out itself. After a stop that was just pressed, Money, Pay and Search said $981.51 while the statement of the
// day said $417.51; Money and the phone said it to somebody whose freeze wasn't read yet; and Pay told a figure of ten minutes ago as what can go now.
it('tells the same of what can be spent in Money, in Pay and in Search, in every state of the account', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const worlds: readonly (readonly [World, says: string, search?: string])[] = [
    [{}, 'You can spend $981.51'],
    [{ pay: { stopped: true } }, 'You can spend now $417.51', 'You can spend $417.51 now'],
    [{ pay: { off: 'Payments are down.' } }, 'You can spend now $417.51', 'You can spend $417.51 now'],
    [{ spend: known({ ...HAS, today: '100' }) }, 'You can spend now $100.00', 'You can spend $100.00 now'],
    [{ standing: known(partial<Standing>({ is: 'frozen' })) }, 'You can spend $0.00'],
    [{ standing: { is: 'loading' } }, 'You can spend', 'Reading what you can spend'],
    [{ spend: { is: 'old', value: HAS, at: Date.now() - 600_000 } }, 'You could spend at ~ $981.51', 'What you can spend is being checked'],
  ];
  const told: string[][] = [];
  for (const [world] of worlds) {
    const plug = plugOf(world),
      box = document.createElement('div'),
      root = createRoot(box);
    await act(async () =>
      root.render(
        <HouseIs value={partial<ComponentProps<typeof HouseIs>['value']>({ plug, leave: vi.fn() })}>
          <Money />
          <Can />
        </HouseIs>,
      ),
    );
    const plain = (text = ''): string =>
        text
          .replace('…', '')
          .replace(/\d\d:\d\d/, '~')
          .trim(),
      pay = box.querySelector('h2');
    told.push([
      plain(box.querySelector('p')!.textContent!),
      plain(`${pay?.textContent} ${pay?.nextElementSibling?.textContent}`),
      plain(canSpend(plug, cash)?.title),
    ]);
    await act(async () => root.unmount());
  }
  expect(told).toEqual(worlds.map(([, says, search = says]) => [says, says, search]));
  vi.unstubAllGlobals();
});

// Catches: "You can spend $0.00" over "Your wallet can’t be read right now", beside $10,000 in Trading: 3 of 20 new people stopped there.
it('says no zero while a place that could hold something is silent', () => {
  const asked = (parts: SpendNow['parts'], now = '0', frozen = false) =>
    canSpend(
      plugOf({ spend: known({ ...HAS, now, parts }), ...(frozen ? { standing: known(partial<Standing>({ is: 'frozen' })) } : {}) }),
      cash,
    );
  const [wallet, savings] = [
    { pocket: 'wallet', amount: null },
    { pocket: 'savings', amount: null },
  ] as const;
  expect(asked([{ pocket: 'spending', amount: '0' }, wallet])).toEqual({
    title: 'What you can spend isn’t known right now',
    words: 'Your wallet can’t be read right now',
  });
  expect(asked([savings, wallet])?.words).toBe('Your savings and your wallet can’t be read right now');
  // What was found stands, and a freeze makes it nothing whatever lies there.
  expect(asked([{ pocket: 'spending', amount: '20' }, wallet], '20')?.sum).toBe('20');
  expect(asked([wallet], '0', true)?.sum).toBe('0');
});
