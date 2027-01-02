// @vitest-environment happy-dom
import { act, type ComponentProps, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../../base/still.ts';
import type { Account, Known, Plug } from '../../../plug.ts';
import type { Place } from '../../../plug/money.ts';
import type { SpendNow } from '../../../plug/spend.ts';
import type { Payee, PayItem, PayNow } from '../../../plug/pay.ts';
import type { Standing } from '../../../plug/person.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { useAllLeaves, useLeaves } from '../../columns/leaves.ts';
import { Flowing } from './flowing.tsx';
import { GoesOut, useDue } from './next.tsx';
import { OpenOnes } from './open.tsx';
import { Can, CanSend } from './parts.tsx';

const partial = <T,>(one: Partial<T>): T => one as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() });
const wallet = partial<Place>({ where: 'wallet', read: 'known', at: 0, stuck: [], value: '564', mayLeave: '564' });
const standingOf = (is: Parameters<typeof plugOf>[0]): Known<Standing> =>
  is === 'not read yet' ? { is: 'loading' } : is === 'not told' ? { is: 'unknown', why: '' } : known(partial<Standing>({ is }));
const plugOf = (is: Standing['is'] | 'not read yet' | 'not told', stopped = false): Plug =>
  partial<Plug>({
    account: still(known(partial<Account>({}))),
    positions: still(known([])),
    person: partial<NonNullable<Plug['person']>>({ standing: still(standingOf(is)) }),
    spend: partial<NonNullable<Plug['spend']>>({
      now: still(
        known(
          partial<SpendNow>({
            now: '981.51',
            today: stopped ? '417.51' : '100',
            ...(stopped ? { stopped } : {}),
            parts: [
              { pocket: 'spending', amount: '417.51' },
              { pocket: 'wallet', amount: '564' },
            ],
          }),
        ),
      ),
    }),
    pay: partial<NonNullable<Plug['pay']>>({
      now: still(
        known(
          partial<PayNow>({
            most: '564',
            today: { left: '100', more: { from: Date.now() + 3_600_000, amount: '900' } },
            keeps: { left: '100', words: 'Your limit' },
            ...(stopped ? { stopped } : {}),
          }),
        ),
      ),
    }),
    money: partial<NonNullable<Plug['money']>>({ mayLeave: still(known('7008.69')), gaps: still(known([])) }),
  });
function Leaves(): JSX.Element {
  const [all, one] = [useAllLeaves(), useLeaves(wallet)];
  return (
    <p>
      {all?.label}: {all?.amount}. {one?.label}: {one?.amount}. {String(all?.now || one?.now)}
    </p>
  );
}
let root: Root;
const says = async (is: Parameters<typeof plugOf>[0], what: JSX.Element, stopped = false): Promise<string> => {
  await act(async () =>
    root.render(
      <HouseIs value={partial<ComponentProps<typeof HouseIs>['value']>({ plug: plugOf(is, stopped), leave: vi.fn() })}>{what}</HouseIs>,
    ),
  );
  await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
  return document.body.textContent ?? '';
};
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

// Catches: "You can spend $981.51" and "$7,008.69 of it can leave now" beside "Your account is frozen", where every press is then refused.
it('promises nothing to spend, to send or to move while the account is frozen, and still says where the money is', async () => {
  const spend = await says('frozen', <Can />);
  expect(spend).toContain('$0.00');
  expect(spend).toContain('Your account is frozen, so nothing goes out.');
  expect(spend).toContain('$417.51 in Spending · $564.00 in your wallet.');
  expect(spend).not.toContain('981.51');
  // Catches: "nothing goes out" and what the limit would let go, in one breath.
  expect(spend).not.toContain('limit');
  const send = await says('frozen', <CanSend />);
  expect(send).toContain('$0.00');
  expect(send).toContain('Your account is frozen');
  expect(await says('frozen', <Leaves />)).toBe('Can leave once your account is open: 7008.69. Could leave: 564. false');
});
// Catches: "You can send now $564" to somebody who stopped payments.
it('says that nothing can be sent once they stopped payments, and where they let them go again', async () => {
  const send = await says('open', <CanSend />, true);
  expect(send).toContain('$0.00');
  expect(send).toContain('You stopped payments, so nothing goes out.');
  expect(send).toContain('Let them go again');
  expect(send).not.toContain('564');
  // A card still pays from Spending, so "nothing goes out" would be wrong over its figure.
  expect(await says('open', <Can />, true)).toMatch(
    /^You can spend now\$417\.51\$981\.51 is there in all\. You stopped payments from your wallet, so only Spending pays\./,
  );
});
// Catches: "You can spend $981.51" for the second before the page knows that the account is frozen.
it('names no sum before it knows whether the account is frozen, and names it when nobody can say', async () => {
  for (const [what, title] of [
    [<Can />, 'You can spend'],
    [<CanSend />, 'You can send now'],
  ] as const) {
    expect((await says('not read yet', what)).trim()).toBe(title);
    expect(await says('not told', what)).toMatch(/\$(100|564\.00)/);
  }
});
// Catches: "You can spend $981.51" to somebody in a queue whose limit then lets no more than $100 go, all in one figure and its small print.
it('leads with what can go now while it is open, and names under it what there is and until when the limit keeps it', async () => {
  const open = await says('open', <Can />);
  expect(open).toMatch(/^You can spend now\$100\.00\$981\.51 is there in all\. Your limit for 24 hours holds back \$881\.51 until /);
  expect(open).toContain('$417.51 in Spending · $564.00 in your wallet.');
  expect(await says('open', <CanSend />)).toContain('$100.00');
  expect(await says('open', <Leaves />)).toBe('Can move between your own places: 7008.69. Can move now: 564. true');
});
// Catches: "You can send now $100.00" over "$534.00 left after this.", which counted from the whole wallet.
it('counts what is left after a payment from the figure above it', async () => {
  const flow = { n: 0, asked: {} as ComponentProps<typeof Flowing>['flow']['asked'], over: null };
  const paying = (leaves: string) => <Flowing flow={flow} set={vi.fn()} end={vi.fn()} take={vi.fn()} leaves={leaves} />;
  expect(await says('open', paying('30'))).toMatch(/^You can send now\$100\.00\$70\.00 left after this\./);
  expect(await says('open', paying('101'))).not.toContain('left after this');
});
// Catches: that payments are paused stands over the form in this room and again under its button.
it('says once over the form that payments are paused', async () => {
  const why = 'Payments are paused for everybody right now. You can still ask for money, and send to an address.',
    plug = plugOf('open'),
    pay = partial<NonNullable<Plug['pay']>>({
      now: still(known(partial<PayNow>({ most: '564', off: why, halted: true }))),
      people: still(known([])),
      items: still(known([])),
      look: () => [{ field: 'account', words: why, weight: 'stops' }],
    }),
    asked = { way: 'pay', amount: '10', who: [partial<Payee>({ handle: 'ann' })] } as const;
  await act(async () =>
    root.render(
      <HouseIs value={partial<ComponentProps<typeof HouseIs>['value']>({ plug: { ...plug, pay }, leave: vi.fn() })}>
        <Flowing flow={{ n: 0, asked, over: null }} set={vi.fn()} end={vi.fn()} take={vi.fn()} leaves={null} />
      </HouseIs>,
    ),
  );
  await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
  const shown = document.body.cloneNode(true) as HTMLElement;
  // `.py-flow .has` isn't drawn (pay.css).
  for (const one of shown.querySelectorAll('.py-flow .has')) one.remove();
  expect(shown.textContent?.match(/Payments are paused/g)).toHaveLength(1);
  expect(shown.textContent).toContain('They get');
});

const weekly = partial<PayItem>({
  id: 'r',
  kind: 'repeat',
  way: 'out',
  state: 'runs',
  amount: '25',
  note: 'Cleaning',
  who: { handle: 'wayan', was: null, lastPaid: null },
});
function Soon(): JSX.Element | null {
  const due = useDue([{ ...weekly, each: [1, 8].map((d) => ({ id: `${d}`, at: Date.now() + d * 86_400_000, state: 'planned' })) }]);
  return due ? (
    <section>
      {due.title}. {due.sum ?? 'No sum'}. <GoesOut due={due} opens={() => {}} />
    </section>
  ) : null;
}
// Catches: the account just froze, the payments were read a moment before, and the list still counts them as going out.
it('lists what repeats as paused and without a sum while the account is frozen, and as going out while it is open', async () => {
  const frozen = await says('frozen', <Soon />);
  expect(frozen).toContain('Paused · Account frozen. No sum.');
  expect(frozen).toContain('Payments due while your account is frozen aren’t sent automatically later.');
  expect(frozen).toContain('Cleaning · 2 payments of $25');
  expect(frozen).not.toContain('Scheduled');
  const open = await says('open', <Soon />);
  expect(open).toContain('Scheduled · Next 30 days. 50.');
  expect(open).not.toMatch(/paused|frozen/i);
});
// Catches: "Next Thu 7 Jan" over the list that says the same payment is paused. The phone's line said it right.
it('names no next day for what repeats while it is paused', async () => {
  const each = [{ id: '1', at: Date.now() + 86_400_000, state: 'planned' as const }],
    line = (some: Partial<PayItem>): JSX.Element => <OpenOnes of={[{ ...weekly, may: [], each, ...some }]} answer={() => {}} />;
  const frozen = await says('frozen', line({ waits: 'frozen' }));
  expect(frozen).toContain('Paused · Cleaning');
  expect(frozen).not.toContain('Next');
  expect(await says('open', line({ waits: null }))).toMatch(/Next .+ · Cleaning/);
});
