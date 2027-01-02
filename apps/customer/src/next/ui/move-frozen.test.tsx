// @vitest-environment happy-dom
import { act, type ComponentProps, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../base/still.ts';
import type { Account, Known, Plug } from '../plug.ts';
import type { Money, MoneyPreview, Way } from '../plug/money.ts';
import type { Standing } from '../plug/person.ts';
import { HouseIs } from './columns/kit.tsx';
import { Form, type Till } from './glass/money-form.tsx';
import { SendForm, ShiftForm } from './phone/forms.tsx';
import { Opens } from './phone/opens.ts';

const partial = <T,>(one: Partial<T>): T => one as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() });
const way = partial<Way>({
  asset: 'USDC',
  from: 'wallet',
  most: '499',
  fee: '0',
  off: null,
  needs: [],
  dangers: [],
  feeWords: 'TEST',
  takes: 60,
});
const plugOf = (is: Standing['is']): Plug =>
  partial<Plug>({
    account: still(known(partial<Account>({}))),
    positions: still(known([])),
    holdings: still(known([])),
    markets: still(known([])),
    person: partial<NonNullable<Plug['person']>>({ standing: still(known(partial<Standing>({ is }))) }),
    money: partial<Money>({
      ways: still(known([partial<Way>({ ...way, id: 'in', to: 'trading' }), partial<Way>({ ...way, id: 'out', to: 'somebody' })])),
      places: still(known([])),
      people: still(known([])),
      gaps: still(known([])),
      moves: still(known([])),
      preview: () => partial<MoneyPreview>({ problems: [], fee: null, risk: null }),
    }),
  });
let root: Root;
const says = async (is: Standing['is'], what: JSX.Element): Promise<string> => {
  await act(async () =>
    root.render(
      <HouseIs value={partial<ComponentProps<typeof HouseIs>['value']>({ plug: plugOf(is) })}>
        <Opens value={vi.fn()}>{what}</Opens>
      </HouseIs>,
    ),
  );
  await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
  return document.body.textContent ?? '';
};
const laptop = <Form t={partial<Till>({ mode: 'move', from: 'wallet', to: 'trading', text: '' })} set={() => {}} />,
  move = <ShiftForm from="wallet" to="trading" at={1} />,
  send = <SendForm to="0x52908400098527886E0F7030069857D2E4169EE7" name={null} at={1} />;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = '<div></div>';
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Catches: "$499.00 can go" on the form beside "Your account is frozen", where the review is then refused.
it('no form offers money as free to go while the account is frozen', async () => {
  const mac = await says('frozen', laptop);
  expect(mac).toContain('$499.00, frozen');
  expect(mac).not.toContain('can go');
  for (const form of [move, send]) {
    const phone = await says('frozen', form);
    expect(phone).toContain('$499.00 USDC frozen in');
    expect(phone).not.toContain('available');
  }
});
it('says what can go as before while it is open', async () => {
  expect(await says('open', laptop)).toContain('$499.00 can go');
  for (const form of [move, send]) expect(await says('open', form)).toContain('$499.00 USDC available in');
});
