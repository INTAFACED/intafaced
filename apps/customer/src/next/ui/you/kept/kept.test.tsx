// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import type { Account, Asked, Offer, Protected, Request } from '../../../plug/protected.ts';
import type { Plug } from '../../../plug.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import { KeptSheet, KeptTrouble } from './index.tsx';
import { visitAt } from '../../../places.ts';
import { pageAt } from '../../columns/trail.ts';
import { endsOf, linkTo, proposed, requestOf } from './ends.ts';

const partial = <T,>(one: Partial<T>): T => one as T,
  is = <T,>(value: T) => still<T>({ is: 'known', value, at: 0 }),
  DAY = 86_400,
  waits = { slow: 3 * DAY, recovery: 5 * DAY, appeal: 7 * DAY, overrule: 14 * DAY, silence: 180 * DAY, notice: 30 * DAY },
  friends = ['1', '2', '3', '4', '5'].map((n) => ({ address: `0x${n.repeat(40)}`, name: `Friend ${n}` })),
  request: Request = { chainId: 1, account: '0xacc', newKey: '0xnew', overrules: false, until: 9_999 };
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = '<div></div>';
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
const account = (more: Partial<Account> = {}): Account =>
  partial<Account>({
    now: 0,
    key: null,
    inside: '1000',
    canTake: '500',
    coins: [],
    guardians: friends,
    need: 3,
    overrule: 4,
    next: null,
    waiting: [],
    ...more,
  });
const show = async (part: Partial<Protected>, what: 'key lost' | 'key taken' | 'trouble'): Promise<string> => {
  const plug = partial<Plug>({
    protected: partial<Protected>({ here: is(true), offer: is(partial<Offer>({ waits })), key: is(null), mine: is(null), ...part }),
  });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        {what === 'trouble' ? <KeptTrouble go={vi.fn()} /> : <KeptSheet act={{ do: what }} go={vi.fn()} />}
      </HouseIs.Provider>,
    ),
  );
  return document.body.textContent ?? '';
};

// Catches: a screen that lets somebody believe a stolen main key is only worth a day's limit.
it('says at once what a stolen main key can take, and by when', async () => {
  const said = await show({ account: is(account()) }, 'key taken');
  expect(said).toContain('$500');
  expect(said).toContain('3 days');
  expect(said).toContain('everything can leave');
  expect(endsOf({ dollarsADay: '500', friends: 5, ...proposed(5) }, waits).find((one) => one.id === 'taken')?.all).toBe(waits.slow);
});
it('hands nothing in before enough friends have signed, and shows the letters until then', async () => {
  const asked = (many: number) => () => is(partial<Asked>({ letters: 'ABCDEFGHJKLM', signed: friends.slice(0, many) }));
  expect(await show({ account: is(account()), mine: is(request), asked: asked(2) }, 'key lost')).toContain('ABCDEFGHJKLM');
  expect(document.body.textContent).not.toContain('Hand it in');
  expect(await show({ account: is(account()), mine: is(request), asked: asked(3) }, 'key lost')).toContain('Hand it in now.');
});
it('shows nothing of it where it is switched off', async () => {
  expect(await show({ here: is(false), account: is(account()) }, 'trouble')).toBe('');
});
// The contract refuses any other: as many as overrule the key, and the rest too few to come first.
it('proposes only numbers the contract takes', () => {
  for (const many of [3, 4, 5, 7]) {
    const { need, overrule } = proposed(many);
    expect(overrule).toBeGreaterThan(need);
    expect(overrule).toBeLessThanOrEqual(many);
    expect(need + overrule).toBeGreaterThan(many);
  }
});
// Catches: a link that lost its end in a message and still opens a page that asks a friend to sign.
it('opens a friend’s page only from a link that is whole', () => {
  const whole: Request = {
      chainId: 8453,
      account: `0x${'a'.repeat(40)}`,
      newKey: `0x${'b'.repeat(40)}`,
      overrules: true,
      until: 1_800_000_000,
    },
    of = new URL(linkTo(whole)).searchParams.get('of')!;
  expect(requestOf(of)).toEqual(whole);
  expect(requestOf(of.slice(0, -11))).toBeNull();
  expect(pageAt(visitAt(new URL(linkTo(whole))))).toEqual({ k: 'account', act: { do: 'help friend', id: of } });
});
