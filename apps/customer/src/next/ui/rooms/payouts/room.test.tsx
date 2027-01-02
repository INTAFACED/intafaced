// @vitest-environment happy-dom
import { partial } from '../../desk/hundred-person.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import type { DeskRoom, PayoutsPart, RoomPayout } from '../../../plug/rooms/payouts.ts';
import type { Plug } from '../../../plug.ts';
import type { PayNow } from '../../../plug/pay.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import type { ScreenProps } from '../screen.ts';
import { Payouts } from './laptop.tsx';
import { listOf, withHeading } from './list.ts';
import { PayoutsPhone } from './phone.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const [ADA, SAM] = [`0x${'1'.repeat(40)}`, `0x${'2'.repeat(40)}`],
  ID = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11';
const payout = (more: Partial<RoomPayout> = {}): RoomPayout => ({
  id: ID,
  title: 'January',
  state: 'awaiting_approval',
  final: false,
  version: 1,
  createdAt: '2027-01-02T10:00:00.000Z',
  people: 1,
  total: '1250',
  errors: 0,
  warnings: 0,
  noteCode: 'waiting_for_approval',
  result: null,
  firm: 'North Studio',
  role: 'approver',
  waitsForMe: true,
  problems: [],
  paysAgainFor: null,
  approval: null,
  lines: [{ line: 1, name: 'Ada', reference: null, address: ADA, amount: '1250', newAddress: true, lately: null, state: 'waiting' }],
  toSign: null,
  terms: null,
  stoppedBy: null,
  transaction: null,
  ...more,
});
const room = (more: Partial<DeskRoom> = {}): DeskRoom => ({
  limits: { people: 400, perPerson: '10000', perPayout: '250000', twoApproversFrom: '1000' },
  desk: null,
  approvesFor: [],
  payouts: [],
  ...more,
});
const desk = (joined: boolean): DeskRoom['desk'] => ({
  name: 'North Studio',
  wallet: SAM,
  approver: { handle: 'sam', joined, code: 'abcdefgh' },
});
async function shown(
  Room: typeof Payouts,
  at: string,
  engine: Partial<PayoutsPart>,
  now = room(),
  user: string | null = 'me',
  pays?: Partial<PayNow>,
) {
  const host = document.createElement('div'),
    props = partial<ScreenProps<PayoutsPart>>({
      at,
      to: vi.fn(),
      door: vi.fn(),
      engine: partial<PayoutsPart>({
        owner: { read: () => user, watch: () => () => undefined },
        now: still({ is: 'known', value: now, at: 1 }),
        ...engine,
      }),
    });
  await act(async () =>
    createRoot(host).render(
      <HouseIs.Provider
        value={partial<House>({
          plug: partial<Plug>(
            pays ? { pay: partial<NonNullable<Plug['pay']>>({ now: still({ is: 'known', value: partial<PayNow>(pays), at: 1 }) }) } : {},
          ),
          leave,
        })}
      >
        <Room {...props} />
      </HouseIs.Provider>,
    ),
  );
  const button = (words: string) => [...host.querySelectorAll('button')].find((one) => one.textContent?.includes(words));
  return { host, props, button, text: () => host.textContent ?? '' };
}
const leave = vi.fn();
const BOTH = [
  ['laptop', Payouts],
  ['phone', PayoutsPhone],
] as const;

it.each(BOTH)('a visitor with a link is asked to sign in, and hears of no firm, on the %s', async (_, Room) => {
  const invitation = vi.fn(),
    one = await shown(Room, 'join/abcdefgh', { invitation }, room(), null);
  expect(one.button('Sign in')).toBeDefined();
  expect(invitation).not.toHaveBeenCalled();
});

// Catches: a second person who approves without seeing who is paid and what it comes to.
it.each(BOTH)('the second person sees the list, how many it is and the total before they can approve, on the %s', async (_, Room) => {
  const one = await shown(Room, ID, { look: async () => payout() }, room({ payouts: [payout()] }));
  for (const words of ['North Studio', 'Ada', 'People1', '$1,250.00']) expect(one.text()).toContain(words);
  expect(one.button('Hold to approve $1,250.00 to 1 person')?.getAttribute('aria-disabled')).toBeNull();
  for (const words of ['Cancel payout', 'Change the list']) expect(one.button(words)).toBeUndefined();
});

// Catches: an owner who can press approve while nobody could sign second, and a page that offers it again after they have.
it.each(BOTH)('the owner approves only once the second person is there, on the %s', async (_, Room) => {
  const draft = payout({ role: 'owner', state: 'draft', waitsForMe: false });
  const waiting = await shown(Room, ID, { look: async () => draft }, room({ desk: desk(false) }));
  expect(waiting.button('Hold to approve')).toBeUndefined();
  expect(waiting.text()).toContain('@sam has to open your link');
  const ready = await shown(Room, ID, { look: async () => draft }, room({ desk: desk(true) }));
  expect(ready.button('Hold to approve $1,250.00 to 1 person')).toBeDefined();
  const done = await shown(Room, ID, { look: async () => payout({ role: 'owner', waitsForMe: false }) }, room({ desk: desk(true) }));
  expect(done.button('Hold to approve')).toBeUndefined();
  expect(done.text()).toContain('Waiting for @sam to approve.');
  // What is wrong with a line has to go first, and a note has to be read.
  const wrong = await shown(Room, ID, { look: async () => ({ ...draft, errors: 1, total: null }) }, room({ desk: desk(true) }));
  expect(wrong.button('Hold to approve')).toBeUndefined();
  const noted = await shown(Room, ID, { look: async () => ({ ...draft, warnings: 1 }) }, room({ desk: desk(true) }));
  expect(noted.button('Hold to approve')?.getAttribute('aria-disabled')).toBe('true');
});

// Catches: "Most in one payout $250,000" to somebody whose wallet lets $1,000 go in a day, and a list of $1,250 that is refused only once they have approved it.
it.each(BOTH)(
  'says what their daily limit lets one payout be, and offers the higher one before anybody approves, on the %s',
  async (_, Room) => {
    const pays = (raise?: NonNullable<PayNow['today']>['raise'], left = '1000'): Partial<PayNow> => ({
        most: '9000',
        off: null,
        today: { left, limit: '1000', more: null, ...(raise ? { raise } : {}) },
        keeps: { left, words: 'Your limit lets $1,000.00 go now.' },
      }),
      raise = { to: '5000', waits: null },
      home = await shown(Room, '', {}, room({ desk: desk(true) }), 'me', pays(raise));
    expect(home.text()).toContain('$1,000, 400 people');
    expect(home.text()).not.toMatch(/250,000|You can pay now/);
    expect(home.text()).toContain('You can raise it to $5,000. That counts 24 hours after you ask.');
    await act(async () => home.button('Raise your daily limit')!.click());
    expect(leave).toHaveBeenCalledWith({ room: 'more', part: 'limits' });
    expect((await shown(Room, '', {}, room({ desk: desk(true) }), 'me', pays(raise, '250'))).text()).toContain('You can pay now$250');

    const draft = (total: string) => ({ look: async () => payout({ role: 'owner', state: 'draft', waitsForMe: false, total }) }),
      over = await shown(Room, ID, draft('1250'), room({ desk: desk(true) }), 'me', pays(raise));
    expect(over.text()).toContain('Your limit lets $1,000.00 go now. You can raise it to $5,000.');
    expect(over.button('Raise your daily limit')).toBeDefined();
    expect(over.button('Hold to approve')?.getAttribute('aria-disabled')).toBe('true');
    // More than anybody can have: nothing is offered that wouldn't help.
    const far = await shown(Room, ID, draft('5001'), room({ desk: desk(true) }), 'me', pays(raise));
    expect(far.button('Raise your daily limit')).toBeUndefined();
    const fits = await shown(Room, ID, draft('1000'), room({ desk: desk(true) }), 'me', pays(raise));
    expect(fits.button('Hold to approve')?.getAttribute('aria-disabled')).toBeNull();
    // The second person's own limit says nothing about this payout: it isn't their wallet.
    const second = await shown(Room, ID, { look: async () => payout() }, room(), 'me', pays(raise, '0'));
    expect(second.button('Hold to approve')?.getAttribute('aria-disabled')).toBeNull();
  },
);

// Catches: a button that the service always refuses, and words that promise one.
it.each(BOTH)('a list can be used again where the service takes it, and only there, on the %s', async (_, Room) => {
  for (const [state, again] of [
    ['withdrawn', true],
    ['expired', true],
    ['closed', false],
  ] as const) {
    const one = await shown(
      Room,
      ID,
      { look: async () => payout({ role: 'owner', waitsForMe: false, state }) },
      room({ desk: desk(true) }),
    );
    expect(!!one.button('Use this list again'), state).toBe(again);
    if (!again) expect(one.text()).not.toMatch(/use the list again/i);
  }
});

// Catches: the first person of a list without a heading taken for its heading, so that nobody pays them.
it('puts a heading over a list that has none, and guesses no column', () => {
  expect(withHeading(`${ADA}, 1250, Ada\n${SAM}, 9.5, Sam`)).toBe(`address,amount,name\n${ADA}, 1250, Ada\n${SAM}, 9.5, Sam`);
  expect(withHeading(`Ada\t${ADA}\t1250`)).toBe(`name\taddress\tamount\nAda\t${ADA}\t1250`);
  // Two numbers: either could be the amount. So nothing is added, and the service says what is missing.
  for (const list of [`${ADA},1,250`, `${ADA},1250,7`, `name,address,amount\nAda,${ADA},5`, ADA]) expect(withHeading(list)).toBe(list);
  expect(listOf([{ name: 'Lee, Ada', address: ADA, reference: null, amount: '5' }])).toBe(`name,address,amount\n"Lee, Ada",${ADA},5`);
  expect(listOf([{ name: null, address: ADA, reference: 'A7', amount: '5' }])).toBe(`name,address,reference,amount\n,${ADA},A7,5`);
});
