// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import { inviteFor } from '../../../get-paid/invite.ts';
import { inOurApp } from '../../../pay-page/use-page.ts';
import type {
  Came,
  GetPaidPart,
  Group,
  Member,
  Morning,
  MyTrading,
  Offer,
  Page,
  Payment,
  PracticeChat,
  Purchase,
  Sale,
} from '../../../plug/rooms/get-paid.ts';
import { HouseIs } from '../../columns/kit.tsx';
import type { Plug } from '../../../plug.ts';
import { monthOf } from './month.tsx';
import { Room } from './room.tsx';
import { standing, waitsSays } from '../../../get-paid/words.ts';
import { byDay, EXAMPLE, leavesSays, memberSays, stateOf } from './says.ts';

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
    leader: { handle: 'maya', since: '2026-12-31T05:00:00.000Z', wallet: '0x42', trading: null },
    group: null,
    invoice: null,
    shop: null,
    shut: null,
  });
const DAY = 86_400_000,
  begins = new Date(Date.now() + 9 * DAY).toISOString();
beforeEach(() => localStorage.clear());
function draw(
  at: string,
  user: string | null = 'sam',
  more: Partial<Morning> = {},
  members: readonly Member[] = [],
  opens: Page = page,
  spends: boolean | null = true,
  sale: Partial<Sale> = {},
  also: Partial<GetPaidPart> = {},
  pay: Partial<Plug['pay']> = {},
) {
  const host = document.createElement('div'),
    root = createRoot(host),
    buy = vi.fn<GetPaidPart['buy']>(async () => ({ done: partial<Purchase>({ id: 'p1' }) })),
    to = vi.fn(),
    place = vi.fn<GetPaidPart['place']>(async () => ({
      done: partial<Purchase>({ id: 'p1', amount: '50', seat: null, payments: [partial<Payment>({ state: 'to_sign', startsAt: begins })] }),
    })),
    inviteAgain = vi.fn<GetPaidPart['inviteAgain']>(async () => ({ done: [] })),
    bring = vi.fn<GetPaidPart['bring']>(async () => ({ done: [] })),
    make = vi.fn<GetPaidPart['make']>(async () => ({ done: partial<Offer>({ id: 'o9' }) })),
    chat = vi.fn<GetPaidPart['practice']['chat']>(async () => ({ done: partial<PracticeChat>({}) })),
    connect = vi.fn<GetPaidPart['connect']>(async () => ({ done: partial<Group>({ id: 'g1', door: 'https://chat.test/door' }) })),
    change = vi.fn<GetPaidPart['change']>(async () => ({ done: partial<Offer>({ id: 'o1' }) })),
    arrive = vi.fn<GetPaidPart['arrive']>(async () => ({ done: { says: 'Our bot is in.', link: null, code: null, group: 'g1' } })),
    showTrading = vi.fn<GetPaidPart['showTrading']>(async () => ({ done: trading })),
    hideTrading = vi.fn<GetPaidPart['hideTrading']>(async () => ({ done: trading })),
    engine = partial<GetPaidPart>({
      user: { read: () => user, watch: () => () => undefined },
      wallet: { read: () => `0x${'1'.repeat(40)}`, watch: () => () => undefined },
      showTrading,
      hideTrading,
      morning: live(
        partial<Morning>({
          buys: [],
          offers: [],
          groups: [],
          chats: ['telegram', 'discord'],
          came: [],
          needs: [],
          short: [],
          more: 0,
          arrived: '0',
          parts: { got: '0', back: '0', wallet: '0', spending: '0' },
          coming: null,
          ahead: null,
          practice: true,
          members: { now: 0, fresh: 0, left: 0, endsSoon: 0 },
          ...more,
        }),
      ),
      members: () => live(members),
      receipt: vi.fn(),
      urlOf: ({ code }) => `https://here.test/pay/${code}`,
      page: () => live(opens),
      sale: () => live(partial<Sale>(sale)),
      doing: live(null),
      buy,
      place,
      inviteAgain,
      bring,
      make,
      connect,
      change,
      arrive,
      practice: partial<GetPaidPart['practice']>({ chat }),
      ...also,
    });
  act(() =>
    root.render(
      <HouseIs.Provider
        value={partial<ComponentProps<typeof HouseIs.Provider>['value']>({ plug: partial<Plug>({ pay: partial<Plug['pay']>(pay) }) })}
      >
        <Room
          engine={engine}
          spends={spends}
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
        />
      </HouseIs.Provider>,
    ),
  );
  return {
    host,
    buy,
    place,
    inviteAgain,
    bring,
    to,
    make,
    chat,
    connect,
    change,
    arrive,
    showTrading,
    hideTrading,
    close: () => act(() => root.unmount()),
  };
}

// Catches: the place of somebody, passed on with the address, and a payment on a day that nobody read.
it('whoever was brought along reads the day of their first payment before they sign, and the address has nothing of it', async () => {
  history.replaceState(null, '', `/my/get-paid/buy-${CODE}.place_of-sam.1`);
  const { host, buy, place, to, close } = draw(`buy-${CODE}.place_of-sam.1`);
  expect(location.pathname).toBe(`/my/get-paid/buy-${CODE}..1`);
  await act(async () => undefined);
  expect(place).toHaveBeenCalledTimes(1);
  expect(host.textContent).toMatch(/Your membership is paid until .+\. The first \$50 is charged that day, and nothing before it\./);
  await act(async () => host.querySelector<HTMLButtonElement>('.hold')?.click());
  expect(buy.mock.calls).toEqual([[page, expect.objectContaining({ months: 1, invite: 'place_of-sam', begins: Date.parse(begins) })]]);
  expect(to).toHaveBeenCalledWith('mine-p1');
  expect(inviteFor(CODE)).toBeUndefined();
  close();
});
it('somebody without a place pays what everybody pays, and can come here from the page of the link', async () => {
  const { host, buy, place, close } = draw(inOurApp(page).replace('/my/get-paid/', ''));
  await act(async () => host.querySelector<HTMLButtonElement>('.hold')?.click());
  expect(place).not.toHaveBeenCalled();
  expect(buy.mock.calls).toEqual([[page, { months: 3, opened: expect.any(Number) }]]);
  close();
});
// Catches: whoever pays a till's code with their account lands on a page without the shop's receipt and without the word that the money is simulated.
it('what a shop sells at its till is paid on the page that a scan in Pay opens', () => {
  expect(inOurApp({ code: CODE, kind: 'sale' })).toBe(`/my/till/pay/${CODE}`);
  expect(inOurApp({ code: CODE, kind: 'once' })).toBe(`/my/get-paid/buy-${CODE}`);
});
// Catches: a leader who can't get somebody out who came by a link that was meant for another person.
it('a leader makes a new link for a member when somebody else signed with the old one', async () => {
  const offer = partial<Offer>({
    id: 'o1',
    code: CODE,
    kind: 'member',
    title: 'Calls',
    amount: '50',
    every: 'month',
    state: 'open',
    group: null,
    got: '0',
    createdAt: begins,
  });
  const tom = partial<Member>({
    id: 'm1',
    name: '@tom',
    brought: true,
    state: 'on',
    seat: 'in',
    invite: null,
    payments: [],
    paidUntil: begins,
  });
  const paid = { ...tom, id: 'm2', name: '@ana', payments: [partial<Payment>({ state: 'paid' })] };
  const { host, inviteAgain, close } = draw('link-o1', 'maya', { offers: [offer] }, [tom, paid]);
  const button = (words: string) => [...host.querySelectorAll('button')].filter((b) => b.textContent === words);
  expect(button('Not them?')).toHaveLength(1);
  await act(async () => button('Not them?')[0]?.click());
  expect(inviteAgain).not.toHaveBeenCalled();
  await act(async () => button('New link')[0]?.click());
  expect(inviteAgain).toHaveBeenCalledWith('o1', 'm1');
  close();
});
// Catches: money that was given back, still told as theirs, and money from a card told to lie in the wallet.
it('the sum on top is what they kept, and says what was given back and where the rest lies', () => {
  const head = (parts: NonNullable<Morning['parts']>, arrived: string, spends: boolean | null = true) => {
    const came = [partial<Came>({ id: 'c1', code: CODE, from: 'Paid by card', amount: '1', back: '0' })],
      { host, close } = draw('', 'maya', { arrived, parts, came }, [], page, spends);
    const said = host.querySelector('.gr-sum')?.textContent;
    close();
    return said;
  };
  expect(head({ got: '12.35', back: '12.35', wallet: '0', spending: '0' }, '0')).toBe(
    'Net since yesterday$0Received $12.35, refunded $12.35.',
  );
  expect(head({ got: '42.5', back: '22.5', wallet: '15', spending: '5' }, '20')).toBe(
    'Net since yesterday$20Received $42.50, refunded $22.50. $15 in your wallet, $5 in Spending.',
  );
  expect(head({ got: '8', back: '0', wallet: '0', spending: '8' }, '8')).toBe('Received since yesterday$8In Spending.');
  // Without a Spending of their own a card's dollars come into the wallet, and while nobody knows, no place is named.
  expect(head({ got: '8', back: '0', wallet: '2', spending: '6' }, '8', false)).toBe('Received since yesterday$8Into your wallet.');
  expect(head({ got: '8', back: '0', wallet: '0', spending: '8' }, '8', null)).toBe('Received since yesterday$8');
});
// Catches: a day that a leader typed, told back to them and to their member as the day after it.
it('whoever is brought along has paid until the day that was typed', async () => {
  const offer = partial<Offer>({
    id: 'o1',
    code: CODE,
    kind: 'member',
    title: 'Calls',
    amount: '50',
    every: 'month',
    state: 'open',
    group: null,
  });
  const { host, bring, close } = draw('link-o1', 'maya', { offers: [{ ...offer, got: '0', createdAt: begins }] });
  const press = async (words: string) =>
    act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === words)?.click());
  await press('Import members');
  const box = host.querySelector('textarea');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(box, '@tom 2027-01-14');
    box?.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(host.textContent).toContain('Import 1 member');
  await act(async () => host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  const until = new Date(bring.mock.calls[0]?.[1][0]?.paidUntil ?? 0);
  expect([until.getFullYear(), until.getMonth(), until.getDate(), until.getHours()]).toEqual([2027, 0, 14, 23]);
  close();
});
// Catches: a stop that is told as done while a payment can still arrive, and a wallet called empty that is frozen.
it('a purchase says what is still on its way after a stop, and what a pause is', () => {
  const says = (more: Partial<Purchase>) => {
    const mine = partial<Purchase>({
      id: 'p1',
      code: CODE,
      kind: 'member',
      title: 'Calls',
      amount: '50',
      every: 'month',
      leader: page.leader,
      paidUntil: null,
      outAt: null,
      next: null,
      asks: null,
      seat: null,
      can: [],
      payments: [],
      ...more,
    });
    const { host, close } = draw('mine-p1', 'sam', { buys: [mine] });
    const said = host.textContent ?? '';
    close();
    return said;
  };
  const one = (more: Partial<Payment>) => partial<Payment>({ id: 'x', amount: '50', back: '0', startsAt: begins, why: null, ...more });
  const stopped = says({ state: 'over', payments: [one({ state: 'stopping', why: 'sent' })] });
  expect(stopped).toContain('$50 was sent just before you canceled and may still arrive.');
  expect(stopped).not.toContain('Nothing more is charged');
  expect(says({ state: 'over', payments: [one({ state: 'stopped' })] })).toContain('Nothing more is charged.');
  const paused = says({ state: 'paused', payments: [one({ state: 'held', why: 'paused' })] });
  expect(paused).toContain(
    'We can’t check your account right now, so nothing is charged. It may still be charged once we can, unless your account was frozen in the meantime.',
  );
  expect(paused).not.toMatch(/less than|Insufficient|Sending|on its way/);
  // Catches: a payment that is promised for after the time their place ends, or for after a freeze. It goes in neither case.
  const until = says({ state: 'paused', outAt: begins, payments: [one({ state: 'held', why: 'paused' })] });
  expect(until).toMatch(
    /You have access until .+\. The payment is charged only if we can check before then and your account wasn’t frozen in the meantime\./,
  );
  expect(until).not.toContain('It may still be charged once we can');
  // Catches: a month that a freeze kept back, and that reads as if it would still go by itself, or as an empty wallet.
  const kept = one({ state: 'to_sign', why: 'frozen' });
  const skipped = says({ state: 'short', asks: 'skipped', outAt: begins, payments: [kept] });
  expect(skipped).toContain(
    'This month isn’t paid: your account was frozen when it was due. It won’t be charged automatically. You have access until',
  );
  expect(skipped).toContain('Pay $50 now');
  expect(skipped).toContain('Not paid: the account was frozen');
  expect(says({ state: 'over', payments: [{ ...kept, state: 'stopping' }] })).toContain('Not paid: your account was frozen.');
});
// Catches: somebody led here for one month who signs for three.
it('a time that was proposed is the one that is picked', async () => {
  const { host, buy, close } = draw(`buy-${CODE}..1`);
  await act(async () => host.querySelector<HTMLButtonElement>('.hold')?.click());
  expect(buy.mock.calls.map(([, how]) => [how.months, how.invite])).toEqual([[1, undefined]]);
  close();
});
// Catches: somebody who opens a link again and pays a second time, because nothing says that they have paid.
it('whoever has bought it once reads that before they can pay again, and whoever never paid doesn’t', () => {
  const once = partial<Page>({ ...page, kind: 'once', title: 'Chart review', amount: '3', every: null, months: 1 }),
    bought = (more: Partial<Purchase>, paidAt: string | null = '2026-12-31T05:00:00.000Z') =>
      partial<Purchase>({
        id: 'p7',
        code: CODE,
        kind: 'once',
        title: 'Chart review',
        amount: '3',
        leader: page.leader,
        state: 'on',
        payments: [partial<Payment>({ state: 'paid', paidAt })],
        ...more,
      }),
    read = (...buys: Purchase[]) => {
      const { host, to, close } = draw(`buy-${CODE}`, 'sam', { buys }, [], once),
        see = [...host.querySelectorAll('button')].find((b) => b.textContent === 'See purchase');
      act(() => see?.click());
      const said = { all: host.textContent ?? '', hold: host.querySelector('.hold')?.textContent, to: to.mock.calls.flat() };
      close();
      return said;
    };
  const again = read(bought({}));
  expect(again.all).toContain('You already paid for this: $3, 31 Dec');
  expect(again.hold).toBe('Hold to pay $3 again');
  expect(again.to).toEqual(['mine-p7']);
  expect(read(bought({ state: 'going' }, null)).all).toContain('Your payment of $3 for this is still open.');
  for (const none of [[], [bought({ state: 'to_sign' }, null)], [bought({ state: 'over' })], [bought({ code: 'another_link' })]])
    expect(read(...none)).toMatchObject({ hold: 'Hold to pay $3', to: [] });
});
it('whoever wants to buy and isn’t signed in is asked to sign in, and not to sell', () => {
  const { host, close } = draw(`buy-${CODE}`, null);
  expect(host.textContent).toContain('Sign in to pay from your wallet');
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
    came: [partial<Came>({ id: 'c', from: '@ana', amount: '50', left: '50', back: '0', backComing: '0' })],
    ahead,
  });
  expect(host.textContent).toContain('$149.99');
  expect(host.textContent).toContain('Canceled, access until');
  close();
});
// Catches: "Paid until" said about somebody who is in their free days and has paid nothing.
it('free days aren’t called paid, to nobody who reads about them', () => {
  const until = '2027-03-07T09:00:00.000Z',
    signed = partial<Payment>({ state: 'planned', why: null }),
    came = partial<Payment>({ state: 'paid', why: null, final: true }),
    buys = (payments: Payment[]) =>
      partial<Purchase>({
        kind: 'member',
        every: 'month',
        state: 'on',
        paidUntil: until,
        seat: null,
        payments,
        next: { at: until, amount: '50', soon: false },
      }),
    member = (payments: Payment[], brought = false) =>
      partial<Member>({ state: 'on', seat: null, invite: null, brought, paidUntil: until, payments });
  expect(standing(buys([signed]))).toMatch(/^Membership active\. The first payment is on .*7.*, and nothing before it\.$/);
  expect(standing(buys([came, signed]))).toContain('Paid until');
  expect([stateOf(buys([signed])), stateOf(buys([came, signed]))]).toEqual([
    expect.stringContaining('First payment on'),
    expect.stringContaining('Paid until'),
  ]);
  expect([memberSays(member([]), 'month'), memberSays(member([came]), 'month'), memberSays(member([], true), 'month')]).toEqual([
    expect.stringContaining('Free trial until'),
    expect.stringContaining('Paid until'),
    expect.stringContaining('Paid until'),
  ]);
});
// Catches: a purchase called paid in full in the list, while a part of it is back in the wallet.
it('says in the list what came back of a purchase', () => {
  const said = (back: string) =>
    stateOf(
      partial<Purchase>({
        kind: 'once',
        state: 'on',
        paidUntil: null,
        payments: [partial<Payment>({ state: 'paid', why: null, final: true, amount: '4', back })],
      }),
    );
  expect(['0', '1.5', '4'].map(said)).toEqual(['Paid', 'Paid, $1.50 refunded', 'Refunded']);
});
// Catches: a seller who has given money back and spends those dollars before they leave, because nobody told them that they still lie there.
it('says that a refund stays in the wallet until the payment is confirmed, and to keep it there', () => {
  const came = { left: '50', final: false };
  expect(leavesSays(came, '50')).toBe('The refund leaves your wallet once this payment is confirmed. Keep the money there until then.');
  expect(leavesSays(came, '20')).toBe(
    'You keep $30. The refund leaves your wallet once this payment is confirmed. Keep the money there until then.',
  );
  expect(leavesSays({ ...came, final: true }, '20')).toBe('You keep $30. The refund leaves your wallet right away.');
  const waits = (of: Pick<Came, 'final' | 'ownBack'>, short?: true) =>
    waitsSays({ amount: '20', ...(short && { short }) }, { came: of, byItself: false });
  expect(waits({ final: false })).toBe(
    'Your refund of $20.00 leaves by itself in a few minutes, once the payment is confirmed. Keep the money there until then.',
  );
  expect(waits({ final: true })).toBe('Your refund of $20.00 is approved and leaves by itself in a moment.');
  expect(waits({ final: true }, true)).toBe(
    'Your wallet has less than your refund of $20.00. It leaves by itself once the money is there.',
  );
  expect(waits({ final: false, ownBack: true })).toContain('You can send it in a few minutes');
});
// Catches: “about to leave, keep it there” and a second refund offered, for one that is on the network already (#22927).
it('says that a refund our network has is on its way, and asks for nothing more', () => {
  const came = partial<Came>({ id: 'c1', code: CODE, from: 'Sam', for: 'One hour', amount: '20', left: '17.5', back: '0', wallet: '0x42' });
  const sold = {
    ...came,
    ownBack: true as const,
    backComing: '2.5',
    final: true,
    stray: false,
    at: '2026-12-31T05:00:00.000Z',
    toSend: null,
  };
  const { host, close } = draw(`paid-${CODE}.c1`, 'sam', {}, [], page, true, { came: [sold], offer: partial<Offer>({ invoice: null }) });
  expect(host.textContent).toContain('Refund on its way$2.50');
  expect(host.textContent).not.toMatch(/Keep \$|sent yet|all or part/);
  expect(host.querySelector('.hold')).toBeNull();
  close();
});
// Catches: a refund believed to be cancelled while MetaMask still asks for it.
it('Cancel takes the press back, and what MetaMask can still send by itself is said until it was rejected there', async () => {
  const came = partial<Came>({ id: 'c1', code: CODE, from: 'Sam', for: 'One hour', amount: '20', left: '20', back: '0', wallet: '0x42' });
  const sold = { ...came, backComing: '0', final: true, stray: false, at: '2026-12-31T05:00:00.000Z', toSend: null };
  const shows = (one: Came, also: Partial<GetPaidPart>, pay: Partial<Plug['pay']>) =>
    draw(`paid-${CODE}.c1`, 'sam', {}, [], page, true, { came: [one], offer: partial<Offer>({ invoice: null }) }, also, pay);
  const leaveAsked = vi.fn(),
    open = shows(sold, {}, { leaveAsked, asking: live({ name: 'MetaMask', older: false, left: true }) }),
    press = (words: string) => act(() => [...open.host.querySelectorAll('button')].find((one) => one.textContent === words)?.click());
  press('Refund');
  expect(leaveAsked).not.toHaveBeenCalled();
  press('Cancel');
  expect(leaveAsked).toHaveBeenCalledOnce();
  expect(open.host.textContent).toContain('MetaMask still shows a question you went back from. A yes to it now does nothing.');
  open.close();
  const until = new Date(Date.now() + 600_000).toISOString(),
    waiting = { ...sold, left: '0', ownBack: true as const, toSend: { back: 'b', amount: '20', until, over: false } },
    words = 'MetaMask may still ask to send this refund. To stop it, reject it there.';
  for (const [back, says] of [
    ['b', true],
    ['another', false],
  ] as const) {
    const { host, close } = shows(waiting, { inWallet: live({ back, name: 'MetaMask' }) }, {});
    expect(host.textContent?.includes(words)).toBe(says);
    close();
  }
});
// Catches: the one sentence that says when money can go back, written past the edge of its box.
it.each([
  ['a wallet payment that isn’t final yet', { wallet: '0x42', ownBack: true as const }, 'Refund all or part of it.'],
  ['a payment by card', { wallet: null }, 'Paid by card, so the refund goes to the card.'],
])('keeps the words about a refund inside the box: %s', (_, how, words) => {
  const came = partial<Came>({ id: 'c1', code: CODE, from: 'Sam', for: 'One hour', amount: '120', left: '120', back: '0', ...how });
  const sold = { ...came, backComing: '0', final: false, stray: false, at: '2026-12-31T05:00:00.000Z', toSend: null };
  const { host, close } = draw(`paid-${CODE}.c1`, 'sam', {}, [], page, true, { came: [sold], offer: partial<Offer>({ invoice: null }) });
  const said = [...host.querySelectorAll('p')].find((p) => p.textContent?.startsWith(words));
  expect(said?.parentElement?.className).toBe('gr-in');
  close();
});
// Catches: a made-up link offered to be sent out while there is a real one, or a link that takes nobody any more.
it('shows the newest link that takes somebody, ready to be scanned and copied, and never one client’s invoice', () => {
  const one = (code: string, title: string, state: Offer['state']) =>
    partial<Offer>({ id: code, code, title, state, amount: '50', kind: 'member', every: 'month', group: null });
  const offers = [
    { ...one('bill', 'Website for Ana', 'open'), kind: 'invoice' as const },
    one('ended', 'Old calls', 'ended'),
    one('example', EXAMPLE, 'open'),
    one('calls', 'Morning calls', 'open'),
  ];
  const { host, close } = draw('', 'maya', { offers });
  expect(host.querySelector('.gr-share')?.textContent).toContain('Morning calls');
  expect(host.querySelector('.gr-share')?.textContent).toContain('here.test/pay/calls');
  expect(host.querySelector('.gr-share svg[role=img]')).not.toBeNull();
  close();
});
// Catches: a day of the month ahead that has no bar, so that the bars show less than the sum over them, and a day that stands twice.
it.each(['2026-12-31T23:50:00', '2027-03-01T00:10:00', '2027-10-20T12:00:00'])('gives every signed day from %s on its own bar', (from) => {
  const now = new Date(from).getTime(),
    day = (n: number, hour: number) => {
      const d = new Date(now);
      return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, hour).toISOString();
    },
    bars = monthOf(
      {
        days: [
          { at: day(0, 23), amount: '10.01', count: 1 },
          { at: day(11, 0), amount: '5', count: 2 },
          { at: day(31, 1), amount: '20', count: 1 },
        ],
        until: day(31, 12),
      },
      now,
    );
  expect(new Set(bars.map((b) => b.day)).size).toBe(32);
  expect(bars.filter((b) => b.count > 0).map((b) => [bars.indexOf(b), b.amount, b.count])).toEqual([
    [0, '10.01', 1],
    [11, '5', 2],
    [31, '20', 1],
  ]);
});
// Catches: an example of a group in which there is no group, so nobody gets in anywhere.
it('the example has a group of its own, with the bot in it', async () => {
  const { host, make, chat, to, close } = draw('', 'maya');
  await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Try an example'))?.click());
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
    return said.includes('Add made-up people');
  };
  expect([of(EXAMPLE), of('Trading group')]).toEqual([true, false]);
});

const shop = partial<Offer>({
  id: 'o1',
  code: CODE,
  kind: 'member',
  title: 'Calls',
  amount: '50',
  every: 'month',
  state: 'open',
  group: null,
  got: '0',
  createdAt: begins,
});
it('a leader chooses Discord for their group, and is told what the role opens', async () => {
  const first = draw('link-o1', 'maya', { offers: [shop] });
  await act(async () => [...first.host.querySelectorAll('button')].find((b) => b.textContent === 'Connect Discord')?.click());
  expect(first.connect).toHaveBeenCalledWith('discord', expect.any(Number));
  expect(first.change).toHaveBeenCalledWith('o1', { group: 'g1' });
  first.close();
  const group = partial<Group>({ id: 'g1', chat: 'discord', title: 'The floor', state: 'ready', door: null, says: null });
  const { host, close } = draw('link-o1', 'maya', { offers: [{ ...shop, group }] });
  expect(host.textContent).toContain('Paying members get the role Members, which opens the channel #members.');
  close();
});
// Catches: a bot that was put out, and no way for the leader to let it back in.
it('a leader whose bot was put out of the server adds it again from the same place', () => {
  const group = partial<Group>({
    id: 'g1',
    chat: 'discord',
    title: 'The floor',
    state: 'trouble',
    door: 'https://chat.test/again',
    says: 'Our bot isn’t in the server any more.',
  });
  const { host, close } = draw('link-o1', 'maya', { offers: [{ ...shop, group }] });
  expect(host.textContent).toContain('Our bot isn’t in the server any more. Nobody is charged meanwhile.');
  expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toContain('Add bot');
  close();
});
// Catches: a seller with real money who fills in a link or an invoice that is refused at its last press.
it('with real money nothing asks for a product or an invoice before the seller has set their own wallet', async () => {
  const into = { wallet: '0x42', own: false, seller: 'maya', ownOnly: true as const };
  for (const [at, field] of [
    ['', '.gr-sell input'],
    ['invoice', '.gr-bill'],
  ] as const) {
    const { host, to, close } = draw(at, 'maya', { paidInto: into });
    expect(host.textContent).toContain('Set your own wallet first');
    expect(host.querySelector(field)).toBeNull();
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Choose your wallet')?.click());
    expect(to).toHaveBeenCalledWith('into');
    close();
    const set = draw(at, 'maya', { paidInto: { ...into, own: true } });
    expect(set.host.querySelector(field)).not.toBeNull();
    set.close();
  }
});

// Catches: a code that gives a server to whoever has the address.
it('a leader comes back from Discord, and what it gave them is used once and leaves the address', async () => {
  history.replaceState(null, '', '/my/get-paid/discord-on%2Fce.wo-rd');
  const { host, arrive, to, close } = draw('discord-on%2Fce.wo-rd', 'maya');
  await act(async () => undefined);
  expect(arrive.mock.calls).toEqual([['discord', { code: 'on/ce', state: 'wo-rd' }]]);
  expect(location.pathname + location.search).toBe('/my/get-paid/discord');
  expect(host.textContent).toContain('Our bot is in.');
  await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Get paid')?.click());
  expect(to).toHaveBeenCalledWith('');
  close();
});

// Catches: a page that promises whoever pays something else than the line says, or a price that was only guessed.
it('shows what they will see while the line is typed', () => {
  const x = draw('', 'maya', {}),
    box = x.host.querySelector<HTMLInputElement>('.gr-sell input')!,
    say = (words: string): string => {
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, words);
        box.dispatchEvent(new Event('input', { bubbles: true }));
      });
      return x.host.querySelector('.gr-they')?.textContent ?? x.host.querySelector('.gr-page')!.parentElement!.textContent!;
    };
  expect(x.host.querySelector('.gr-page.idea')!.textContent).toContain('Trading group');
  expect(say('One hour with me 120')).toMatch(/One hour with me.*\$120.*Hold to pay \$120/);
  expect(say('Chess club 15 a week')).toMatch(/Chess club.*\$15.*a week.*Hold to join/);
  expect(say('Chess club')).toMatch(/Chess club.*\$–.*Hold to pay$/);
  // Catches: "once" beside a line that says a month, while its price is still a question (#21515).
  for (const [words, often] of [
    ['Trading group fifty a month', 'a month'],
    ['Trading group fifty a week', 'a week'],
  ] as const) {
    const seen = say(words);
    expect(seen).toMatch(new RegExp(`\\$–${often}Hold to joinThey choose`));
    expect(seen).not.toMatch(/once|One payment/);
  }
  // Its readings differ, or there is no price at all: then nothing is said about how often.
  for (const words of ['2 a week coaching 50', 'Trading group monthly']) expect(say(words)).not.toMatch(/once|One payment|They choose/);
  x.close();
});

const trading: MyTrading = {
  state: 'shown',
  leader: 'maya',
  address: `0x${'1'.repeat(40)}`,
  says: null,
  minutesLeft: null,
  shown: {
    address: `0x${'1'.repeat(40)}`,
    from: '2026-08-08T09:14:00.000Z',
    to: '2026-12-30T00:00:00.000Z',
    whole: true,
    made: '-1204.11',
    record: 'one',
    madeUp: false,
  },
};
// Catches: a leader who thinks that only good months are shown, and one press that takes away what their buyers go by.
it('a leader sees what their buyers see, a loss too, and takes it off with two presses', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ rooms: [{ name: 'record', page: 'https://record.example' }] }));
  const { host, hideTrading, close } = draw('trading', 'sam', { trading });
  await vi.waitFor(async () => {
    await act(async () => undefined);
    expect(host.querySelector('a')?.getAttribute('href')).toBe('https://record.example/#one');
  });
  vi.unstubAllGlobals();
  expect(host.textContent).toContain('Lost $1,204.11 trading, after all fees');
  const press = (words: string) => act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === words)?.click());
  await press('Hide from my links');
  expect(hideTrading).not.toHaveBeenCalled();
  await press('Hide record');
  expect(hideTrading).toHaveBeenCalledTimes(1);
  close();
});
it('who shows nothing yet reads that all of it is shown before the wallet is asked', async () => {
  const { host, showTrading, close } = draw('trading', 'sam', { trading: { ...trading, state: 'none', address: null, shown: null } });
  expect(host.textContent).toContain('It counts every trade, losing months too');
  await act(async () => host.querySelector<HTMLButtonElement>('.press:not(.quiet)')?.click());
  expect(showTrading).toHaveBeenCalledTimes(1);
  close();
});

// Catches: on a phone in Spanish, "Guardar el mes pasado" past the edge of its box and of the screen (#22916). Two fixed halves are as wide as
// their longest words, and push the whole box out.
it('two buttons side by side go under each other where their words need more than half', () => {
  const css = readFileSync(path.join(import.meta.dirname, 'room.css'), 'utf8'),
    does = css.split('\n.gr-does {')[1]!.split('\n}')[0]!.replace(/\s+/g, '');
  expect(does).toContain('display:flex;flex-wrap:wrap;');
  expect(does).not.toContain('min-width:0');
});
// Catches: a customer's dollars that came by transfer for a membership, or to a seller who has only tills, and that no page shows.
it('a transfer stands on the page of its membership, and is led to from the first page where there is no link', () => {
  const offer = partial<Offer>({
      id: 'o1',
      code: CODE,
      kind: 'member',
      title: 'Calls',
      amount: '50',
      every: 'month',
      state: 'open',
      group: null,
      got: '0',
      createdAt: begins,
    }),
    loose = [
      {
        tx: `0x${'a'.repeat(64)}`,
        log: 0,
        from: `0x${'b'.repeat(40)}`,
        amount: '50',
        at: '2027-01-02T07:00:00.000Z',
        same: true,
        transaction: null,
      },
    ],
    member = draw('link-o1', 'sam', { offers: [offer] }, [], page, true, { offer, loose });
  expect(member.host.textContent).toContain('It paid for this');
  member.close();
  const hands = [{ code: CODE, title: 'Two mugs', count: 2 }],
    home = draw('', 'sam', { hands });
  const row = [...home.host.querySelectorAll('button')].find((b) => b.textContent?.includes('2 transfers to match or refund.'));
  act(() => row?.click());
  expect(home.to).toHaveBeenCalledWith('transfers');
  home.close();
  const all = draw('transfers', 'sam', { hands }, [], page, true, { offer: { ...offer, kind: 'sale' }, loose });
  expect(all.host.textContent).toMatch(/Two mugs.*Refund it/s);
  all.close();
});
