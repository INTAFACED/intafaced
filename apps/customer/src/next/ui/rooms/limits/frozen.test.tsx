// @vitest-environment happy-dom
import { act, type ComponentProps, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../../base/still.ts';
import type { Known, Plug } from '../../../plug.ts';
import type { Standing } from '../../../plug/person.ts';
import type { LimitsPart, Paid, Ward } from '../../../plug/rooms/limits.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { Daily, Off, Open } from './parts.tsx';

const DAY = 86_400_000;
const partial = <T,>(one: Partial<T>): T => one as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() });
const paid = (id: string, more: Partial<Paid>): Paid => ({
  id,
  title: id,
  payee: 'maya',
  kind: 'person',
  amount: '7',
  state: 'on its way',
  from: null,
  at: Date.now(),
  refunded: '0',
  ...more,
});
const ward: Ward = {
  offSince: null,
  day: '1000',
  most: '1000',
  wentOut: '97',
  left: '903',
  frees: [{ from: Date.now() + DAY, amount: '97' }],
  next: null,
};
const head = (words: string): JSX.Element => <h2>{words}</h2>;
let root: Root;
async function says(is: Standing['is'] | null, open: readonly Paid[], more: Partial<Ward> = {}): Promise<string> {
  const engine = partial<LimitsPart>({ ward: still(known({ ...ward, ...more })), open: still(known(open)) }),
    standing = still<Standing>(is === null ? { is: 'loading' } : known(partial<Standing>({ is }))),
    plug = partial<Plug>({ person: partial<NonNullable<Plug['person']>>({ standing }) });
  await act(async () =>
    root.render(
      <HouseIs value={partial<ComponentProps<typeof HouseIs>['value']>({ plug, leave: vi.fn() })}>
        <Daily engine={engine} head={head} />
        <Open engine={engine} head={head} />
        <Off engine={engine} head={head} />
      </HouseIs>,
    ),
  );
  return document.body.textContent ?? '';
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = '<div></div>';
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const weekly = paid('Rent share', { state: 'later', from: Date.now() + 3 * DAY });
// Catches: "$903.00 can still go now" and a weekly payment under "Can still go" for somebody whose account is frozen.
it('says that nothing goes while the account is frozen, and lists what waits for a later day as paused', async () => {
  for (const more of [{}, { day: null, left: null, frees: [] }]) {
    const frozen = await says('frozen', [weekly], more);
    expect(frozen).toContain('$0.00Your account is frozen, so nothing goes out.');
    expect(frozen).toContain('PausedYour account is frozen, so none of these goes out.');
    expect(frozen).toMatch(/Rent share.*set for/);
    expect(frozen).not.toMatch(/903|can still go|can’t go before|No limit\$|more can go|still goes/i);
  }
  const open = await says('open', [weekly]);
  expect(open).toContain('$903.00can still go now');
  expect(open).toMatch(/Can still go.*Rent share.*can’t go before/);
  expect(open).not.toMatch(/frozen, so|Paused/);
});
// Catches: "nothing can go" over what left before the freeze, or what somebody else has a signature for.
it('still lists under "Can still go" what a freeze can’t hold', async () => {
  const signed = { kind: 'signed', title: '', payee: '0x1234…abcd' } as const,
    frozen = await says('frozen', [
      paid('Dinner', {}),
      paid('a', { ...signed, until: Date.now() + DAY }),
      paid('b', { ...signed, state: 'later', from: Date.now() + DAY, until: Date.now() + 2 * DAY }),
      weekly,
    ]),
    [goes, paused] = frozen.split('Paused');
  expect(goes).toMatch(/Can still go.*Dinner.*may have left before you froze your account.*can go until.*can’t go before/);
  expect(goes).not.toContain('Rent share');
  expect(paused).toContain('Rent share');
});
it('names no figure before it knows whether the account is frozen', async () => {
  expect(await says(null, [weekly])).not.toMatch(/903|\$0\.00|Rent share/);
});
// Catches: "Your card goes on […] and so does trading itself: freezing your account stops them too" on an account that is frozen already.
it('says that the card and new trades are stopped while the account is frozen, and offers the freeze only before it', async () => {
  const goesOn = /card goes on|so does trading|freezing your account/i;
  for (const offSince of [null, Date.now()]) {
    const frozen = await says('frozen', [], { offSince });
    expect(frozen).toContain('Your card and new trades are stopped too.');
    expect(frozen).not.toMatch(goesOn);
    expect(await says(null, [], { offSince })).not.toMatch(goesOn);
    expect(await says('open', [], { offSince })).toMatch(goesOn);
  }
});
