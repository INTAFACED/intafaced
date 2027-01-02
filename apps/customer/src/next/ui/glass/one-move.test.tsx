// @vitest-environment happy-dom
/** A line of money opens the move behind it, whichever name the line has for it. TEST figures. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { dayDate } from '../../../shared/time.ts';
import type { Known, Live, Plug } from '../../plug.ts';
import type { Activity, Line, Money, Move } from '../../plug/money.ts';
import { activityOf, rowsOf } from '../../live/money/activity.ts';
import { hash, month, none, NOW, passed, price } from '../../live/money/month.testkit.ts';
import { movedOf, type Left, type Lists } from '../../live/money/moved.ts';
import { movesOf } from '../../live/money/moves.ts';
import { spentOf } from '../../live/money/spent.ts';
import type { Row } from '../../live/moves/sending/rows.ts';
import { Moves } from '../columns/below.tsx';
import { HouseIs, type House } from '../columns/kit.tsx';
import { LineIs as LineOnPhone } from '../columns/lists.tsx';
import { MoveIs } from '../columns/money.tsx';
import type { Page } from '../columns/trail.ts';
import { Story } from './activity-story.tsx';
import { MoveCard } from './money-form.tsx';
import { Lately } from './money-lately.tsx';
import { LineIs as LineOnMac } from './stage-lists.tsx';
import { MoneyIn } from './stage-money.tsx';

// The two lists are joined by the app's own code. Only who is signed in and how an answer is read stand in for the services.
vi.mock('../../live/account', () => ({ whose: () => 'me' }));
vi.mock('../../live/money/then', () => ({
  answer: (one: Known<unknown>) =>
    'value' in one ? { value: one.value, at: one.at } : one.is === 'loading' ? { missing: 'loading' } : { missing: 'unread', why: one.why },
}));
const { withMoves } = await import('../../live/moves/listed.ts');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  now = <T,>(value: Known<T>): Live<T> => ({ read: () => value, watch: () => () => undefined }),
  live = <T,>(value: T): Live<T> => now({ is: 'known', value, at: 1 });

const move = (id: string, step: string, more: Partial<Move> = {}): Move =>
  partial<Move>({
    id,
    kind: 'withdraw',
    words: 'USDC to your wallet',
    asset: 'USDC',
    amount: '25',
    fee: '1',
    arrives: '24',
    from: { where: 'trading' },
    to: { where: 'wallet' },
    startedAt: 5,
    endedAt: 9,
    state: 'arrived',
    now: { where: 'wallet', words: 'In your wallet.' },
    steps: [{ words: step, state: 'done', at: 5 }],
    needs: null,
    problem: null,
    canStop: false,
    proof: null,
    ...more,
  });
const line = (id: string): Line =>
  partial<Line>({
    id,
    move: id,
    what: 'transfer',
    words: 'USDC to your wallet',
    amount: '24',
    state: 'done',
    at: 5,
    asset: 'USDC',
    more: null,
    market: null,
    fee: '1',
    effect: '-1',
  });

let box: HTMLElement, root: Root;
beforeEach(() => {
  box = document.createElement('div');
  root = createRoot(box);
});
afterEach(() => act(() => root.unmount()));

/** What the exchange and the networks list, and what this browser wrote down about the same money. */
function plugOf(
  listed: Known<readonly Move[]>,
  own: readonly Row[],
  lines: readonly Line[] = [],
  reply?: Money['reply'],
  coming?: readonly string[],
): Plug {
  const always = { read: () => ({ value: true, at: 1 }), watch: () => () => undefined },
    base = partial<Money>({
      moves: now(listed),
      move: (id) => now('value' in listed ? { ...listed, value: listed.value.find((x) => x.id === id) ?? null } : listed),
      ways: live([]),
      people: live([]),
      places: live([]),
      activity: () =>
        Object.assign(
          live(
            partial<Activity>({
              lines,
              sums: partial<Activity['sums']>({ in: '0', out: '0', fees: '0', lines: lines.length }),
              ...(coming ? { coming } : {}),
            }),
          ),
          {
            older: async () => false,
          },
        ),
      ...(reply ? { reply } : {}),
    });
  return partial<Plug>({
    money: withMoves(base, { rows: live(own), verified: always, coins: { read: () => ['USDC'], watch: () => () => undefined } }),
    markets: live([]),
    holdings: live([]),
    positions: live([]),
    trades: live([]),
    orders: live([]),
  });
}
const draw = (plug: Plug, page: JSX.Element, open: House['open'] = () => undefined): string => {
  act(() => root.render(<HouseIs.Provider value={partial<House>({ plug, open })}>{page}</HouseIs.Provider>));
  return box.textContent ?? '';
};

function lately(lists: Partial<Lists>) {
  const moved = movedOf({ ...none, ...lists }),
    lines = activityOf(rowsOf(moved, price), { what: 'money' }, 100, [], NOW).lines,
    plug = plugOf({ is: 'known', value: movesOf(moved, NOW), at: NOW }, [], lines);
  draw(plug, <Lately />);
  const item = box.querySelector('.l-list button')!;
  return { plug, name: item.querySelector('.name')!.textContent, amount: item.querySelector('.n')!.textContent };
}

// Catches: a transfer with no progress, a finished one named as money leaving, and a failed one with a debit beside it.
test.each<[Left['status'], string, string, string]>([
  ['pending', 'on its way', '$99.005', 'Should arrive in your wallet'],
  ['done', 'Moved to your wallet', '$99.005', 'Arrived in your wallet'],
  ['failed', '$100.005 didn’t leave trading', '', 'Still in trading'],
])('one withdrawal from the exchange list to both receipts, %s', (status, label, amount, headline) => {
  const left = { ...month.left[0]!, status, amount: '100.005' };
  const { plug, name, amount: listed } = lately({ left: [left] });
  expect(name).toContain(label);
  expect(listed).toBe(amount);
  const id = `withdrawal:${left.nonce}`;
  for (const page of [<MoveCard key="mac" id={id} />, <MoveIs key="phone" id={id} />]) {
    const words = draw(plug, page);
    expect(words).toContain(headline);
    expect(box.querySelector('.m-sum, header .figure b')!.textContent).toBe(amount || '$100.005');
    if (status === 'failed') expect(words).toContain('Nothing arrived in your wallet');
  }
});

// Catches: a coin displayed as dollars and a transfer told twice that it is still travelling.
test('the wallet list keeps coin units and names a pending deposit only once', () => {
  expect(lately({ passed: [passed('in', 'ETH', '0.125', 1, hash('a'))] }).amount).toBe('+0.125 ETH');
  const deposit = passed('out', 'USDC', '25', 1, hash('b'), { with: none.door! });
  expect(lately({ passed: [deposit] }).name?.match(/on its way/gi)).toHaveLength(1);
});

const HERE = 'Sent from this browser',
  row = (id: string, more: Partial<Row>): Row => ({ move: move(id, HERE), listed: null, tx: null, ...more });
// Catches: a line under "Recent transfers" that opens "This move, Reading…" for good, because the page looked for the name the exchange gives a
// move among those this browser gave it (#18345).
test.each<[string, string, Row | null]>([
  ['a withdrawal from trading', 'withdrawal:104', row('withdraw:1', { listed: 'withdrawal:104' })],
  ['a deposit on its way', 'deposit:0xa', row('deposit:1', { listed: 'deposit:0xa', tx: '0xa' })],
  ['a deposit that was credited', '421614:0xA', row('deposit:1', { listed: 'deposit:0xa', tx: '0xa' })],
  ['a payment out of the wallet', 'wallet:0xa:0', row('send:1', { tx: '0xa' })],
  ['money out of Spending', 'spending:7', row('payout:1', { listed: 'spending:7' })],
  ['the first half of a way through the wallet', 'spending:8', row('deposit:2', { tx: '0xb', first: { listed: 'spending:8', tx: '0xc' } })],
  ['a move that was made somewhere else', 'wallet:0xff:0', null],
])('the line of %s opens its move, on the Mac, over any page, on the phone and in Activity', (_, name, own) => {
  const step = own ? HERE : 'Seen on the network',
    plug = plugOf({ is: 'known', value: [move(name, 'Seen on the network')], at: 1 }, own ? [own] : [], [line(name)]);
  let page: Page | null = null;
  draw(plug, <Lately />, (_lane, _at, _id, next) => void (page = next));
  act(() => box.querySelector<HTMLButtonElement>('.l-list button')!.click());
  expect(page).toEqual({ k: 'move', id: name });
  for (const shown of [
    <MoveCard key="card" id={name} />,
    <MoneyIn key="sheet" trail={[page!]} />,
    <MoveIs key="phone" id={name} />,
    <Story key="story" of={[line(name)]} trade={undefined} />,
  ]) {
    const words = draw(plug, shown);
    expect(words).toContain(step);
    expect(words).not.toContain('Reading');
  }
});

// Catches: a line of −$145.00 under "$144.00 went out", with nothing that says where the dollar is.
test('the sum over what moved names the fees that its lines hold', () => {
  const plug = plugOf({ is: 'known', value: [], at: 1 }, [], [{ ...line('withdrawal:9'), what: 'withdrawal', amount: '-145', fee: '-1' }]),
    sums = (out: string, fees: string) => ({
      activity: () =>
        Object.assign(live(partial<Activity>({ lines: [], sums: partial<Activity['sums']>({ in: '0', out, fees, lines: 0 }) })), {
          older: async () => false,
        }),
    });
  const over = (out: string, fees: string) => draw({ ...plug, money: { ...plug.money!, ...sums(out, fees) } }, <Lately />);
  expect(draw(plug, <Lately />)).toContain('−$145.00');
  expect(over('-144', '-1')).toContain('$144.00 went out, $1.00 in fees');
  expect(over('0', '-0.0042')).toContain('$0.0042 in fees');
  expect(over('-144', '0')).not.toContain('fees');
});

// Catches: "Call it back" refused as "This move isn’t waiting for anything", because the answer went out under the exchange's name for it.
test.each([
  ['the Mac', (id: string) => <MoveCard id={id} />],
  ['the phone', (id: string) => <MoveIs id={id} />],
])('what a person answers on %s goes to the move under the name this browser gave it', async (_, page) => {
  const waits = move('deposit:2', HERE, {
      state: 'needs you',
      endedAt: null,
      canStop: true,
      needs: { what: 'signature', words: 'Your wallet has to sign it.', until: null },
    }),
    reply = vi.fn<Money['reply']>(async () => ({ ok: true })),
    first = { listed: 'spending:8', tx: '0xc' },
    plug = plugOf({ is: 'known', value: [move('spending:8', '')], at: 1 }, [{ move: waits, listed: null, tx: null, first }], [], reply);
  draw(plug, page('spending:8'));
  const press = [...box.querySelectorAll('button')].find((x) => /Call it back|Sign it/.test(x.textContent ?? ''))!;
  await act(async () => press.click());
  expect(reply.mock.calls.map(([id]) => id)).toEqual(['deposit:2']);
});

// Catches: a withdrawal that leaves by a late yes in MetaMask, because its own page took nothing back when they left it.
test.each([
  ['the Mac', (id: string) => <MoneyIn trail={[{ k: 'move', id }]} />],
  ['the Mac, where only its card closes', (id: string) => <MoveCard id={id} />],
  ['the phone', (id: string) => <MoveIs id={id} />],
])('on %s whoever leaves a move that waits takes its press back, and not while the wallet still asks', async (_, page) => {
  const waits = move('withdraw:1', HERE, {
      state: 'needs you',
      endedAt: null,
      needs: { what: 'signature', words: 'Sign in your wallet.', until: null },
    }),
    leaveAsked = vi.fn(),
    plug = (one: Move): Plug => ({
      ...plugOf({ is: 'known', value: [one], at: 1 }, []),
      pay,
    }),
    pay = partial<NonNullable<Plug['pay']>>({ leaveAsked, asking: live({ name: 'MetaMask', older: false }) });
  draw(plug(waits), page(waits.id));
  // While a press is at work its row says no more that it waits.
  draw(plug({ ...waits, state: 'moving', needs: null }), page(waits.id));
  expect(box.textContent).toContain('MetaMask');
  expect(leaveAsked).not.toHaveBeenCalled();
  draw(plug(waits), <p>Elsewhere</p>);
  expect(leaveAsked).toHaveBeenCalledOnce();
});

// Catches: another figure sent than the one on the button, and a refusal that nobody sees because the button went away with it.
test.each([
  ['the Mac', () => <MoveCard id="send:1" />],
  ['the phone', () => <MoveIs id="send:1" />],
])('on %s a payment that waits is offered more for with the very figure on the button, and a no is said', async (_, page) => {
  const reply = vi.fn<Money['reply']>(async () => ({ refused: 'x', words: 'The payment is still pending at its old fee.' })),
    waits = move('send:1', HERE, { state: 'moving', endedAt: null, raise: { asset: 'ETH', most: '0.000975' } });
  draw(plugOf({ is: 'known', value: [waits], at: 1 }, [], [], reply), page());
  const press = [...box.querySelectorAll('button')].find((x) => x.textContent?.includes('Raise the fee to at most 0.000975 ETH'))!;
  await act(async () => press.click());
  expect(reply.mock.calls).toEqual([['send:1', { raise: '0.000975' }]]);
  expect(box.textContent).toContain('The payment is still pending at its old fee.');
  draw(plugOf({ is: 'known', value: [{ ...waits, raise: undefined! }], at: 1 }, [], [], reply), page());
  expect(box.textContent).toContain('The payment is still pending at its old fee.');
  draw(plugOf({ is: 'known', value: [{ ...waits, state: 'arrived', endedAt: 2 }], at: 1 }, [], [], reply), page());
  expect(box.textContent).not.toContain('Raise the fee');
});

// Catches: "Reading…" for good over a move that no list has or that can't be read.
test('a move that isn’t there says why, and "Reading" is said only while it is read', () => {
  const said = (listed: Known<readonly Move[]>): string => draw(plugOf(listed, []), <MoveCard id="withdrawal:1" />);
  expect(said({ is: 'loading' })).toContain('Reading this move…');
  expect(said({ is: 'unknown', why: 'The exchange didn’t answer.' })).toContain('The exchange didn’t answer.');
  expect(said({ is: 'known', value: [], at: 1 })).toContain('This transfer isn’t listed here.');
});

// Catches: "+$179.01" on the page of a line that is $179.005 in the list and on its receipt.
test('the page of a line says to the last digit what moved, as the list does', () => {
  const plug = plugOf({ is: 'known', value: [], at: 1 }, [], [{ ...line('withdrawal:9'), amount: '179.005', effect: '-1.125' }]);
  for (const page of [<LineOnPhone key="phone" id="withdrawal:9" />, <LineOnMac key="mac" id="withdrawal:9" />]) {
    const words = draw(plug, page);
    expect(words).toContain('$179.005');
    expect(words).toContain('−$1.125');
  }
});

// Catches: a failed withdrawal still saying “Leaves”, “Fee $1” and “Arrives $99” underneath “Nothing arrived”.
test('both receipts drop an unspent quote and keep a network fee that was paid', async () => {
  const { month, none, passed, cost, hash, NOW } = await import('../../live/money/month.testkit.ts');
  const { movedOf } = await import('../../live/money/moved.ts');
  const { moveOf } = await import('../../live/money/moves.ts');
  const check = (lists: typeof none, fee: string, arrived?: string) => {
    const m = moveOf(movedOf(lists)[0]!, NOW);
    const plug = plugOf({ is: 'known', value: [m], at: NOW }, []);
    for (const page of [<MoveCard key="mac" id={m.id} />, <MoveIs key="phone" id={m.id} />]) {
      const words = draw(plug, page);
      const facts = new Map(
        Array.from(
          box.querySelectorAll('.m-fact, .fact'),
          (row) => [row.firstElementChild!.textContent, row.lastElementChild!.textContent] as const,
        ),
      );
      expect(facts.has('Leaves')).toBe(false);
      expect(facts.has('Arrives')).toBe(false);
      expect(facts.get('Fee')).toBe(fee);
      expect(facts.get('Arrived')).toBe(arrived);
      if (m.also) expect(words).not.toContain('nothing was taken');
    }
  };
  check({ ...none, left: month.left }, '$1.00', '$99.00');
  check({ ...none, left: [{ ...month.left[0]!, status: 'failed' }] }, 'None');
  const sent = passed('out', 'USDC', '25', 1, hash('d'), { failed: true });
  const gas = cost(sent.hash, '0.00005183', 1, { failed: true });
  check({ ...none, passed: [sent] }, 'The network’s own');
  check({ ...none, passed: [sent], costs: [gas] }, '0.00005183 ETH');
});

// Catches: a bill set aside for the 5th whose last step says "now", as if it were leaving this moment (#23440).
test('a bill that waits for its day shows that day on every page, never "now"', () => {
  const due = NOW + 3 * 86_400_000,
    bill = (dueMs: string | null) =>
      spentOf({
        id: 'bill:1',
        kind: 'bill',
        atMs: String(NOW),
        name: 'Rent',
        asset: 'USDC',
        cents: '80000',
        gone: '0',
        waits: '80000',
        stage: 'set_aside',
        reference: null,
        dueMs,
      });
  for (const [dueMs, day] of [
    [String(due), dayDate(due)],
    [null, ''],
  ] as const) {
    const moved = [bill(dueMs)],
      [m] = movesOf(moved, NOW),
      plug = plugOf({ is: 'known', value: [m!], at: NOW }, []),
      story = { ...line(m!.id), at: NOW };
    for (const page of [
      <MoveCard key="mac" id={m!.id} />,
      <MoveIs key="phone" id={m!.id} />,
      <Story key="story" of={[story]} trade={undefined} />,
    ]) {
      draw(plug, page);
      const last = [...box.querySelectorAll('.m-steps li, .fact, .s-fact')].find((one) => one.textContent!.startsWith('It goes to Rent'))!;
      expect(last.textContent).toBe(`It goes to Rent${day}`);
    }
  }
});

// Catches: "No money has moved yet" on a page that couldn't read what moved, or hasn't read all of it yet (the beta with slowed reads, 25 Dec 2026).
test.each<[readonly string[] | undefined, string]>([
  [undefined, 'No transfers yet.'],
  [['Your deposits at the exchange couldn’t be read'], 'Transfers can’t be read right now.'],
  [['Older trades are still being read'], 'Loading transfers…'],
  [
    ['Your wallet transfers on Base Sepolia since 04:23 are still loading'],
    'Your wallet transfers on Base Sepolia since 04:23 are still loading.',
  ],
])('says that nothing moved only once every list was read (%s)', (coming, words) => {
  const plug = plugOf({ is: 'known', value: [], at: 1 }, [], [], undefined, coming);
  for (const page of [<Lately key="mac" />, <Moves key="below" />]) expect(draw(plug, page)).toContain(words);
});

// Catches: a list with older moves in it that looks whole while the newest are missing (the phone, on a walk, 2 Jan 2027).
test('says beside the moves that are there that newer ones are missing', () => {
  const words = (coming?: readonly string[]) =>
    draw(plugOf({ is: 'known', value: [move('one', 'Sent')], at: 1 }, [], [], undefined, coming), <Moves />);
  expect(words(['Your wallet transfers on Base Sepolia since 04:23 are still loading'])).toContain(
    'Your wallet transfers on Base Sepolia since 04:23 are still loading.',
  );
  expect(words()).not.toContain('No transfers yet.');
});

// Catches: "No money has moved yet" under $500.00 that had just gone to an idea of theirs and stood in Activity (#20491).
test('money that went to an account beside theirs is never told as none that moved', () => {
  const line = partial<Line>({ id: 'apart', what: 'transfer', words: 'TEST moved to a sub-account', amount: '-500', at: NOW });
  const words = draw(plugOf({ is: 'known', value: [], at: 1 }, [], [line]), <Moves />);
  expect(words).toContain('See Activity for your transfers.');
  expect(words).not.toContain('No money has moved yet');
});
