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
import { changedList, listOf, oneForm, withHeading } from './list.ts';
import { PayoutsPhone } from './phone.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const [ADA, SAM, EVE] = [`0x${'1'.repeat(40)}`, `0x${'2'.repeat(40)}`, `0x${'e'.repeat(40)}`],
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
  counted: false,
  problems: [],
  paysAgainFor: null,
  approval: null,
  lines: [{ line: 1, name: 'Ada', reference: null, address: ADA, amount: '1250', newAddress: true, lately: null, state: 'waiting' }],
  toSign: null,
  terms: null,
  stoppedBy: null,
  held: [],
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
  more: Partial<Plug> = {},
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
            pays
              ? { ...more, pay: partial<NonNullable<Plug['pay']>>({ now: still({ is: 'known', value: partial<PayNow>(pays), at: 1 }) }) }
              : more,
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

/** What a wallet of theirs says while `open` is the one in this browser. Their desk pays from Sam's, which we made. */
const wallets = (open: string | null, made: string | null = SAM): Partial<PayoutsPart> => {
  const told = (one: string | null) => ({ read: () => one, watch: () => () => undefined });
  return { wallets: { open: told(open), made: told(made) } };
};
// Catches: "You can pay now $8" under the wallet that holds $870, because MetaMask was open and its dollars were counted, and a button it can't answer.
it.each(BOTH)('names, counts and asks the one wallet that pays, whichever is open, on the %s', async (_, Room) => {
  const metamask: Partial<PayNow> = {
      most: '8',
      brought: 'MetaMask',
      ours: '870.555',
      off: null,
      today: { left: '1000', limit: '1000', more: null },
    },
    openOurs = vi.fn(async () => undefined),
    spend = { spend: partial<NonNullable<Plug['spend']>>({ openOurs }) },
    at = (path: string, of: RoomPayout, open: string | null, pays: Partial<PayNow> = metamask, made?: string) =>
      shown(Room, path, { look: async () => of, ...wallets(open, made) }, room({ desk: desk(true) }), 'me', pays, spend),
    mine = payout({ role: 'owner', total: '100' }),
    home = (await at('', mine, ADA)).text();
  expect(home).toContain('Your INTAFACED wallet, 0x2222…2222');
  expect(home).toContain('You can pay now$870.55');
  expect(home).toContain('MetaMask is open. This desk pays from your INTAFACED wallet.');
  expect(home).not.toMatch(/\$8(?!\d)/);
  // Nobody can say what the right one has: no figure of another wallet, and no zero.
  const { ours: _ours, ...unread } = metamask;
  expect((await at('', mine, ADA, unread)).text()).toContain('You can pay now–');
  expect((await at('', mine, ADA, metamask, EVE)).text()).toContain('You can pay now–');
  // Cut off, it is no wallet that pays either.
  const cut = (await at('', mine, null, { ...metamask, most: null, shut: true })).text();
  expect(cut).toContain('You can pay now$870.55');
  expect(cut).toContain('MetaMask isn’t connected. This desk pays');

  const asks = await at(ID, mine, ADA);
  expect(asks.text()).toContain('MetaMask is open. This is paid from your INTAFACED wallet.');
  expect(asks.button('Hold to approve')).toBeUndefined();
  await act(async () => asks.button('Open your INTAFACED wallet')!.click());
  expect(openOurs).toHaveBeenCalledOnce();
  // The second person signs with the one they joined with, and dollars on hold are given free by the one that holds them.
  const second = payout({ terms: { payout: `0x${'3'.repeat(64)}`, firm: ADA, second: SAM } });
  expect((await at(ID, second, ADA)).text()).toContain('You approve this with your INTAFACED wallet.');
  const theirs = payout({ terms: { payout: `0x${'3'.repeat(64)}`, firm: SAM, second: ADA } });
  expect((await at(ID, theirs, ADA)).button('Hold to approve')).toBeDefined();
  const kept = { version: 1, amount: '100', until: '2027-01-03T10:00:00.000Z', stopping: false, toStop: {}, terms: {} } as never,
    back = await at(ID, payout({ role: 'owner', state: 'withdrawn', waitsForMe: false, held: [kept] }), ADA);
  expect(back.button('Release now')).toBeUndefined();
  expect(back.text()).toContain('The dollars on hold are in your INTAFACED wallet.');

  // The right one is open: nothing is said about it, and the dollars that lie in savings join no payout.
  const own: Partial<PayNow> = { most: '870.5', saved: '500', off: null, today: { left: '1000', limit: '1000', more: null } },
    right = (await at('', mine, SAM, own)).text();
  expect(right).toContain('Your wallet, 0x2222…2222');
  expect(right).toContain('You can pay now$370.50');
  expect(right).not.toContain('is open');
  expect((await at(ID, mine, SAM, own)).button('Hold to approve')).toBeDefined();
  // The service writes an address in both kinds of letters, and the browser in small ones.
  const mixed = room({ desk: { ...desk(true)!, wallet: `0x${'eE'.repeat(20)}` } });
  expect((await shown(Room, '', wallets(EVE, EVE), mixed, 'me', own)).text()).not.toContain('is open');
  // The same key kept in MetaMask too: that one can sign.
  expect((await at(ID, mine, SAM, { ...own, brought: 'MetaMask' })).button('Hold to approve')).toBeDefined();
});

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
  // Beside what they wrote, word for word, so that the lines they hear about are the ones they see.
  const list = `\n${ADA}, 1250, Ada\n${SAM}, 9.5, Sam`;
  expect(withHeading(list)).toEqual({ csv: list, heading: 'address,amount,name' });
  expect(withHeading(`Ada\t${ADA}\t1250`)).toEqual({ csv: `Ada\t${ADA}\t1250`, heading: 'name\taddress\tamount' });
  // Two numbers: either could be the amount. So nothing is added, and the service says what is missing.
  for (const list of [`${ADA},1,250`, `${ADA},1250,7`, `name,address,amount\nAda,${ADA},5`, ADA])
    expect(withHeading(list)).toEqual({ csv: list });
  expect(listOf([{ name: 'Lee, Ada', address: ADA, reference: null, amount: '5' }])).toBe(`name,address,amount\n"Lee, Ada",${ADA},5`);
  expect(listOf([{ name: null, address: ADA, reference: 'A7', amount: '5' }])).toBe(`name,address,reference,amount\n,${ADA},A7,5`);
  // What we wrote out for them to change has our heading, and one they wrote themselves is a line of theirs.
  const mine = [{ name: 'Ada', address: ADA, reference: null, amount: '5' }];
  expect(changedList(listOf(mine))).toEqual({ csv: `Ada,${ADA},5`, heading: 'name,address,amount' });
  expect(changedList(listOf([{ ...mine[0]!, reference: 'A7' }]))).toEqual({
    csv: `Ada,${ADA},A7,5`,
    heading: 'name,address,reference,amount',
  });
  expect(changedList(`amount,address\n5,${ADA}`)).toEqual({ csv: `amount,address\n5,${ADA}` });
});

// Catches: "$0.00" for somebody on the list, and "$2.10" over a button that lets $2.101 go.
it.each(BOTH)('a payout that was stored with parts of a cent shows every digit that leaves, on the %s', async (_, Room) => {
  const [line] = payout().lines,
    fine = payout({
      role: 'owner',
      people: 3,
      total: '2.101',
      lines: ['1.11', '0.99', '0.001'].map((amount, i) => ({ ...line!, line: i + 1, name: `P${i}`, amount })),
    }),
    one = await shown(Room, ID, { look: async () => fine }, room({ desk: desk(true), payouts: [fine] }));
  expect([...one.host.querySelectorAll('.po-people > li > b')].map((b) => b.textContent)).toEqual(['$1.11', '$0.99', '$0.001']);
  expect(one.host.querySelector('.rk-sum')?.textContent).toBe('$2.101');
  expect(one.button('Hold to approve $2.101 to 3 people')).toBeDefined();
  const list = await shown(Room, '', {}, room({ desk: desk(true), payouts: [fine] }));
  expect(list.host.querySelector('.po-sum')?.textContent).toBe('$2.101');
});

// Catches: "Waits for you" and a button over a payout that their limit has refused, as if holding it again helped.
it.each(BOTH)('after their limit refused it, it says how much goes now and when more can, on the %s', async (_, Room) => {
  const says = 'Your limit lets $60.10 go now, and $900.00 more from 14:05.',
    pays = (left: string): Partial<PayNow> => ({
      most: '9000',
      off: null,
      today: { left, limit: '5000', more: { from: Date.now() + 3_600_000, amount: '900' } },
      keeps: { left, words: says },
    }),
    refused = payout({ role: 'owner' }),
    at = async (left: string, of = refused) =>
      shown(Room, ID, { look: async () => of }, room({ desk: desk(true), payouts: [of] }), 'me', pays(left)),
    over = await at('60.1');
  expect(over.text()).toContain('Over your daily limit');
  expect(over.text()).toContain(says);
  expect(over.text()).not.toContain('Waits for you');
  expect(over.button('Hold to approve')?.getAttribute('aria-disabled')).toBe('true');
  // Enough fits again: then it does wait for them.
  const fits = await at('1250');
  expect(fits.text()).toContain('Waits for you');
  expect(fits.button('Hold to approve')?.getAttribute('aria-disabled')).toBeNull();
  // An answer that got lost is counted in what is left already, so pressing again stays possible.
  expect((await at('60.1', payout({ role: 'owner', counted: true }))).button('Hold to approve')?.getAttribute('aria-disabled')).toBeNull();
  const home = await shown(Room, '', {}, room({ desk: desk(true), payouts: [refused] }), 'me', pays('60.1'));
  expect(home.text()).toContain('You can pay now$60.10');
  expect(home.text()).toMatch(/More\$900 from (tomorrow )?\d\d:\d\d/);
  expect(home.text()).toContain('Over your daily limit');
  expect(home.text()).not.toContain('Waits for you');
});

// Catches: a second person who is asked for a new approval of what was cancelled, or who can tell a freeze from it.
it.each(BOTH)('a payout that was taken back is cancelled for the second person, on the %s', async (_, Room) => {
  const at = async (more: Partial<RoomPayout>) =>
      (
        await shown(Room, ID, { look: async () => payout({ state: 'withdrawn', waitsForMe: false, stoppedBy: 'stopped', ...more }) })
      ).text(),
    second = await at({});
  expect(second).toContain('This payout was cancelled. Nobody was paid.');
  expect(second).not.toMatch(/approval again|stopped/);
  // Its owner can ask for it again, so they hear that.
  expect(await at({ role: 'owner' })).toContain('It needs approval again.');
});

// Catches: 1.000 of a whole list paid as one dollar each, or as a thousand where the list says otherwise.
it('reads a list in the one form that it has, and asks where no line shows it', () => {
  const read = (amounts: readonly string[], isThousand?: boolean) => {
    const { lines, asks } = oneForm(
      amounts.map((amount) => ({ name: null, address: ADA, reference: null, amount })),
      isThousand,
    );
    return [lines.map((one) => one.amount), asks];
  };
  expect(read(['1.000', '1.250,50', '12,5'])).toEqual([['1000', '1250.50', '12.5'], null]);
  expect(read(['58.068', '1.250.000'])).toEqual([['58068', '1250000'], null]);
  expect(read(['1,000', '1,250.50', '$7', '0.5'])).toEqual([['1000', '1250.50', '7', '0.5'], null]);
  expect(read(['1,000', '250'])).toEqual([['1000', '250'], null]);
  // Nothing shows it, or the form would make it one dollar: nobody writes that with three decimals.
  for (const list of [
    ['1.000', '250'],
    ['1.000', '12.50'],
    ['1.000', '12.50', '12,50'],
  ])
    expect(read(list)[1]).toBe('1.000');
  expect(read(['1,000', '12,50'])).toEqual([['1,000', '12.50'], '1,000']);
  // Asked where both answers can be paid, if there is such a line.
  expect(read(['58.068', '1.000'])[1]).toBe('1.000');
  // One answer for all of them.
  expect(read(['1.000', '58.068', '250'], true)).toEqual([['1000', '58068', '250'], null]);
  // Parts of a cent can't be paid, and the service says so: it is not asked again, and never rounded.
  expect(read(['1.000', '2.500', '58.068'], false)).toEqual([['1', '2.5', '58.0680'], null]);
  // What isn't dollars, or isn't a number, stays for the service to refuse.
  expect(read(['€1.000', '1 or 2', '-5', ''])).toEqual([['€1.000', '1 or 2', '-5', ''], null]);
});
it.each(BOTH)(
  'asks once for the whole list, shows no sum before that, and changes every amount with one press, on the %s',
  async (_, Room) => {
    const [line] = payout().lines,
      lines = ['1.000', '2.500', '250'].map((amount, i) => ({ ...line!, line: i + 1, name: `P${i}`, amount })),
      says = { level: 'error' as const, says: 'This can be 1000 or 1. Write 1000, or 1.', paidBefore: false },
      open = payout({
        role: 'owner',
        state: 'draft',
        people: 3,
        total: null,
        errors: 2,
        lines,
        problems: [
          { ...says, line: 1 },
          { ...says, line: 2 },
        ],
      }),
      change = vi.fn<PayoutsPart['change']>(async (of) => ({ is: of })),
      one = await shown(Room, ID, { look: async () => open, change }, room({ desk: desk(true), payouts: [open] }));
    expect(one.text()).toContain('every amount on this list that is written like 1.000');
    expect(one.text()).not.toMatch(/\$1\.00|\$2\.50|This can be/);
    expect([...one.host.querySelectorAll('.po-people > li > b')].map((b) => b.textContent)).toEqual(['1.000', '2.500', '$250.00']);
    expect(one.button('Hold to approve')).toBeUndefined();
    expect(one.button('$1,000')).toBeDefined();
    await act(async () => one.button('$1,000')!.click());
    expect(change).toHaveBeenCalledExactlyOnceWith(open, {
      csv: `P0,${ADA},1000\nP1,${ADA},2500\nP2,${ADA},250`,
      heading: 'name,address,amount',
    });
  },
);
// Catches: "$58.068" that brings the same question back for ever, so that only a thousand times as much goes on.
it.each(BOTH)('asks about parts of a cent once, and then says why they can’t be paid, on the %s', async (_, Room) => {
  const [line] = payout().lines,
    lines = ['58.068', '250'].map((amount, i) => ({ ...line!, line: i + 1, name: `P${i}`, amount })),
    list = (problem: Partial<RoomPayout['problems'][number]> & { says: string }) =>
      payout({
        role: 'owner',
        state: 'draft',
        people: 2,
        total: null,
        errors: 1,
        lines,
        problems: [{ line: 1, level: 'error', paidBefore: false, ...problem }],
      }),
    open = list({ says: 'This can be 58068 or 58.068.' }),
    // The service reads "58.0680", and hands it back without its last digit.
    read = list({ says: 'Write this amount with at most two decimals.', isTooFine: true }),
    change = vi.fn<PayoutsPart['change']>(async () => ({ is: read })),
    first = await shown(Room, ID, { look: async () => open, change }, room({ desk: desk(true), payouts: [open] }));
  await act(async () => first.button('$58.068')!.click());
  expect(change).toHaveBeenCalledExactlyOnceWith(open, {
    csv: `P0,${ADA},58.0680\nP1,${ADA},250`,
    heading: 'name,address,amount',
  });
  const then = await shown(Room, ID, { look: async () => read, change }, room({ desk: desk(true), payouts: [read] }));
  expect(then.button('$58,068')).toBeUndefined();
  expect(then.text()).toContain('at most two decimals');
  expect(then.text()).not.toContain('Your answer counts');
  // And no other line makes it a thousand times as much afterwards.
  expect(
    oneForm([
      { ...lines[0]!, isRead: true },
      { ...lines[1]!, amount: '1.250,50' },
    ]).lines.map((one) => one.amount),
  ).toEqual(['58.0680', '1250.50']);
});
// Catches: a list with "1.250,50" refused line by line, and one whose form is known asked all the same.
it('a file that shows its form is taken in with one press', async () => {
  const [line] = payout().lines,
    made = payout({
      role: 'owner',
      state: 'draft',
      total: null,
      errors: 2,
      lines: ['1.000', '1.250,50'].map((amount, i) => ({ ...line!, line: i + 1, name: `P${i}`, amount })),
    }),
    change = vi.fn<PayoutsPart['change']>(async () => ({ is: payout() })),
    one = await shown(Payouts, 'new', { make: async () => ({ is: made }), change }, room({ desk: desk(true) })),
    type = (field: HTMLInputElement | HTMLTextAreaElement, text: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, text);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
  await type(one.host.querySelector<HTMLInputElement>('input[placeholder="January"]')!, 'January');
  await type(one.host.querySelector('textarea')!, `${ADA};1.000;P0\n${ADA};1.250,50;P1`);
  await act(async () => void one.host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(change).toHaveBeenCalledExactlyOnceWith(made, {
    csv: `P0,${ADA},1000\nP1,${ADA},1250.50`,
    heading: 'name,address,amount',
  });
  expect(one.props.to).toHaveBeenCalledWith(ID);
});

// Catches: dollars that a cancelled payout keeps and that the page doesn't name, or that it offers to release while they are on their way back.
it.each(BOTH)('a cancelled payout says what it still keeps, until when, and gives it back on the %s', async (_, Room) => {
  const until = new Date(Date.now() + 3 * 86_400_000).toISOString(),
    terms = { payout: ADA, second: SAM, ends: '1', list: ADA },
    kept = { version: 1, amount: '7.1', until, stopping: false, toStop: {} as never, terms },
    off = (held: RoomPayout['held']) => payout({ role: 'owner', state: 'withdrawn', waitsForMe: false, held });
  const release = vi.fn(async () => ({ is: off([]) })),
    one = await shown(Room, ID, { look: async () => off([kept]), release }, room({ desk: desk(true) }));
  expect(one.text()).toMatch(/On hold\$7\.10 until \d/);
  await act(async () => one.button('Release now')!.click());
  expect(release).toHaveBeenCalledOnce();
  const going = await shown(Room, ID, { look: async () => off([{ ...kept, stopping: true, toStop: null }]) }, room({ desk: desk(true) }));
  expect(going.text()).toContain('On hold$7.10, being released');
  expect(going.button('Release now')).toBeUndefined();
  const free = await shown(Room, ID, { look: async () => off([]) }, room({ desk: desk(true) }));
  expect(free.text()).not.toContain('On hold');
});
