// @vitest-environment happy-dom
import { act, type ComponentProps, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { canSpend } from '../../base/can-spend.ts';
import { Command } from '../../base/command/command.ts';
import { bringManual } from '../../base/manual.ts';
import { still } from '../../base/still.ts';
import { cell } from '../../live/cell.ts';
import type { Account, Known, Plug, Who } from '../../plug.ts';
import type { PayNow } from '../../plug/pay.ts';
import type { Standing } from '../../plug/person.ts';
import type { SpendNow } from '../../plug/spend.ts';
import { useKept } from '../columns/kept.ts';
import { HouseIs } from '../columns/kit.tsx';
import { cash } from '../columns/figure.ts';
import { asked, useAskedTime } from '../glass/asked.tsx';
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
const old = (value: SpendNow): Known<SpendNow> => ({ is: 'old', value, at: NOON - 600_000 }),
  NOON = new Date(2027, 0, 1, 12).getTime(),
  CHECKED = 'What you can spend is being checked';
const DARK: SpendNow = { ...HAS, now: '0', atShop: null, parts: HAS.parts.map((one) => ({ ...one, amount: null })) };
interface World {
  readonly spend?: Known<SpendNow>;
  readonly pay?: Partial<PayNow>;
  /** Since when payments say nothing new. */
  readonly silentFor?: number;
  readonly standing?: Known<Standing>;
}
const plugOf = ({ spend = known(HAS), pay = {}, silentFor, standing = known(partial<Standing>({ is: 'open' })) }: World): Plug => {
  const value = partial<PayNow>({ most: '564', ...pay }),
    payNow: Known<PayNow> = silentFor ? { is: 'old', value, at: NOON - silentFor } : known(value);
  return partial<Plug>({
    account: still(known(partial<Account>({}))),
    positions: still(known([])),
    markets: still(known([])),
    person: partial<NonNullable<Plug['person']>>({ standing: still(standing) }),
    spend: partial<NonNullable<Plug['spend']>>({ now: still(spend) }),
    pay: partial<NonNullable<Plug['pay']>>({ now: still(payNow) }),
  });
};
function Money(): JSX.Element {
  const said = useSpend();
  return (
    <p>
      {said?.label} {said?.figure}
    </p>
  );
}

// Catches: "You could spend at 21:20 $1,731.66" while payments were stopped and $533.82 could go: an old reading without the stop or the limit in it (#22413).
// Catches: a screen that works "You can spend" out itself. After a stop that was just pressed, Money, Pay and Search said $981.51 while the statement of the
// day said $417.51; Money and the phone said it to somebody whose freeze wasn't read yet; and Pay told a figure of ten minutes ago as what can go now.
it('tells the same of what can be spent in Money, in Pay and in Search, in every state of the account', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.setSystemTime(NOON);
  const worlds: readonly (readonly [World, says: string, search?: string])[] = [
    [{}, 'You can spend $981.51'],
    [{ pay: { stopped: true } }, 'You can spend now $417.51', 'You can spend $417.51 now'],
    [{ pay: { off: 'Payments are down.' } }, 'You can spend now $417.51', 'You can spend $417.51 now'],
    [{ spend: known({ ...HAS, today: '100' }) }, 'You can spend now $100.00', 'You can spend $100.00 now'],
    [{ standing: known(partial<Standing>({ is: 'frozen' })) }, 'You can spend $0.00'],
    [{ standing: { is: 'loading' } }, 'You can spend', 'Reading what you can spend'],
    [{ spend: old(HAS) }, 'You could spend at ~ $981.51', CHECKED],
    [{ spend: old({ ...HAS, today: '100' }) }, 'You could spend at ~ $100.00', CHECKED],
    [{ spend: old({ ...HAS, today: '417.51', stopped: true }) }, 'You could spend at ~ $417.51', CHECKED],
    [
      { spend: old({ ...DARK, earlier: { at: NOON - 600_000, of: { ...HAS, today: '100' } } }), pay: { off: 'Away.' } },
      'You could spend at ~ $100.00',
      CHECKED,
    ],
    [{ spend: old(HAS), pay: { stopped: true } }, 'You could spend at ~ $417.51', CHECKED],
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Catches: an open Search still offering the full balance after a freeze or a stop that moved no money.
it('keeps both open Search answers with Money and Pay without another balance reading', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const text = 'what can i spend',
    open = partial<Standing>({ is: 'open', limits: [], may: [] }),
    paying: PayNow = { most: '564', chainId: 1, links: true, off: null },
    standing = cell(known(open)),
    pay = cell(known(paying)),
    none = still(known([])),
    plug = partial<Plug>({
      ...plugOf({}),
      person: partial<NonNullable<Plug['person']>>({ standing, me: cell(), devices: cell(), security: cell() }),
      pay: partial<NonNullable<Plug['pay']>>({ now: pay }),
      who: still(known({ as: 'person' as const, name: null, blocked: null })),
      orders: none,
      holdings: none,
      dangers: none,
      quotes: still(known({})),
      watchlist: { ...none, set: vi.fn() },
      say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    }),
    command = new Command(plug, { here: () => null, open: vi.fn() }),
    box = document.createElement('div'),
    root = createRoot(box);
  // Keep this answer independent of command rows, as a refresh there can hide a missed change here.
  function Search() {
    const time = useAskedTime(plug, text),
      answer = useKept([time], () => asked(plug, text, false));
    return (
      <output>
        <strong>{answer?.title}</strong>
        {answer?.topic?.text}
      </output>
    );
  }
  function check(amount: string, reason = '') {
    const row = command.read().rows.find((r) => r.id === 'answer');
    expect(box.querySelector('p')?.textContent).toContain(amount);
    expect(box.querySelector('h2')?.nextElementSibling?.textContent).toBe(amount);
    expect(box.querySelector('output strong')?.textContent).toBe(row?.title);
    expect(row?.title).toContain(amount);
    if (reason) {
      expect(box.querySelector('output')?.textContent).toContain(reason);
      expect(row?.note).toContain(reason);
    }
  }
  try {
    command.open(text);
    await act(async () =>
      root.render(
        <HouseIs value={partial<ComponentProps<typeof HouseIs>['value']>({ plug, leave: vi.fn() })}>
          <Money />
          <Can />
          <Search />
        </HouseIs>,
      ),
    );
    check('$981.51');
    await act(async () => standing.set(known<Standing>({ ...open, is: 'frozen' })));
    check('$0.00', 'frozen');
    await act(async () => standing.set(known(open)));
    check('$981.51');
    await act(async () => pay.set(known<PayNow>({ ...paying, stopped: true })));
    check('$417.51', 'stopped');
    await act(async () => pay.set(known<PayNow>({ ...paying, off: 'Payments are paused.' })));
    check('$417.51', 'Payments are paused.');
    await act(async () => pay.set(known<PayNow>({ ...paying, off: 'Payments are down.', away: true })));
    check('$417.51', 'Payments are down.');
    await act(async () => pay.set(known(paying)));
    check('$981.51');
  } finally {
    command.close();
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

// Catches: a smaller sum with its parts under it and no word on what kept the rest, and "can go from 14:05" out of a reading that is over.
it('says what an old reading had in all and what kept the rest of it, in Search too', () => {
  vi.setSystemTime(NOON);
  const says = (world: World): string => canSpend(plugOf(world), cash)!.words.replace(/\d\d:\d\d/, '~');
  expect(says({ spend: old({ ...HAS, today: '100' }) })).toBe(
    'You could spend at ~: $100.00. $981.51 was there in all. Your limit for 24 hours kept the rest.',
  );
  expect(says({ spend: old({ ...HAS, today: '0' }) })).toMatch(/: \$0\.00\. .* was used up\.$/);
  expect(says({ spend: old({ ...HAS, today: '417.51', stopped: true }) })).toBe(
    'You could spend at ~: $417.51. $981.51 was there in all. You stopped payments from your wallet, so only Spending pays.',
  );
  expect(says({ spend: old(HAS) })).toBe('You could spend at ~: $981.51.');
  // Catches: "You could spend at 14:02 $0.00" once the connection was gone, where $100 could go at 14:02.
  const gone = { pay: { off: 'Payments between people aren’t available right now.' } };
  expect(says({ spend: old({ ...DARK, earlier: { at: NOON - 600_000, of: { ...HAS, today: '100' } } }), ...gone })).toBe(
    'You could spend at ~: $100.00. $981.51 was there in all. Your limit for 24 hours kept the rest.',
  );
  // Catches: "You can spend $0.00" for the seconds in which payments were silent for a minute and the balances not yet.
  const first = { ...old({ ...DARK, earlier: { at: NOON - 70_000, of: HAS } }), at: NOON - 30_000 };
  expect(says({ spend: first, ...gone, silentFor: 70_000 })).toBe('You could spend at ~: $981.51.');
  for (const world of [{ spend: old(DARK) }, { spend: old(HAS), ...gone }])
    expect(canSpend(plugOf(world), cash)?.title).toBe('What you can spend isn’t known right now');
  vi.useRealTimers();
});

// Catches: "holds back $0.01 for now" in Money and Search, where Pay knew the hour: 981.509999 was left, and written as $981.51 it was no longer the $981.50 above it.
it('says when the rest can go, also where less than a cent more is left of the day', () => {
  vi.setSystemTime(NOON);
  const today = { left: '981.509999', more: { from: NOON + 3_600_000, amount: '700' } };
  expect(canSpend(plugOf({ spend: known({ ...HAS, today: '981.5' }), pay: { today } }), cash)).toMatchObject({
    title: 'You can spend $981.50 now',
    words: expect.stringContaining('Your limit for 24 hours holds back $0.01 until 13:00.') as string,
  });
  vi.useRealTimers();
});

// Catches: $799 that had just arrived reads "You can spend $0.00, No balance yet" some seconds after the connection drops: those dollars lack the network's
// coin, so only a payment by name takes them, and payments were the first to go silent (#22460).
it('goes on telling what was there when payments can’t be reached, and no zero', () => {
  vi.setSystemTime(NOON);
  const arrived: SpendNow = { ...HAS, now: '799', atShop: null, parts: [{ pocket: 'wallet', amount: '799' }] },
    nothing: SpendNow = { ...arrived, now: '0', noFee: '799', parts: [{ pocket: 'wallet', amount: '0' }] },
    earlier = { at: NOON - 18_000, of: arrived },
    away = { off: 'Payments between people aren’t available right now.' },
    asked = (spend: Known<SpendNow>, pay: Partial<PayNow> = away, more: World = {}) => canSpend(plugOf({ spend, pay, ...more }), cash);
  for (const spend of [known({ ...nothing, earlier }), { ...old({ ...nothing, earlier }), at: NOON - 18_000 }])
    expect(asked(spend)).toMatchObject({
      title: CHECKED,
      words: expect.stringMatching(/^You could spend at \d\d:\d\d: \$799\.00\.$/) as string,
    });
  // Nobody saw them before payments went silent.
  expect(asked(known(nothing))).toEqual({ title: 'What you can spend isn’t known right now', words: away.off });
  // Somebody who has nothing, and a freeze, stay a zero.
  const { noFee: _, ...empty } = nothing;
  expect(asked(known({ ...empty, earlier: { ...earlier, of: empty } }))?.sum).toBe('0');
  expect(asked(known({ ...nothing, earlier }), away, { standing: known(partial<Standing>({ is: 'frozen' })) })?.sum).toBe('0');
  // Payments answer, and the dollars do wait for the network's coin.
  expect(asked(known(nothing), {})?.sum).toBe('0');
  vi.useRealTimers();
});

// Catches: "You can spend now $0.00, $988.69 is there in all" for the seconds in which a new version comes in and payments can't be reached.
it('tells no zero while payments can’t be reached, and one once somebody stopped them', () => {
  vi.setSystemTime(NOON);
  const there: SpendNow = { ...HAS, now: '988.69', atShop: null, parts: [{ pocket: 'wallet', amount: '988.69' }] },
    earlier = { at: NOON - 5_000, of: there },
    away: Partial<PayNow> = { off: 'Payments between people aren’t available right now.', away: true },
    asked = (spend: SpendNow, pay: Partial<PayNow> = away, more: World = {}) =>
      canSpend(plugOf({ spend: known(spend), pay, ...more }), cash);
  expect(asked({ ...there, earlier })).toMatchObject({
    title: CHECKED,
    words: expect.stringMatching(/^You could spend at \d\d:\d\d: \$988\.69\.$/) as string,
  });
  // A page that was opened meanwhile never saw them go.
  expect(asked(there)).toEqual({ title: 'What you can spend isn’t known right now', words: away.off });
  // What can go from Spending goes on being told.
  expect(asked({ ...HAS, earlier })?.sum).toBe('417.51');
  // These are true zeros: payments were stopped for everybody, by the person, or by a freeze, and the limit is used up.
  expect(asked({ ...there, earlier }, { off: 'Payments between people are stopped right now.' })?.sum).toBe('0');
  expect(asked({ ...there, earlier }, { ...away, stopped: true })?.sum).toBe('0');
  expect(asked({ ...there, earlier }, away, { standing: known(partial<Standing>({ is: 'frozen' })) })?.sum).toBe('0');
  expect(asked({ ...there, today: '0', earlier })?.sum).toBe('0');
  vi.useRealTimers();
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

// Catches: "You can use $6,000.00 in trading" with "Buy a coin" under it, or only a page of the manual, to somebody signed in whose account has no "You can
// spend". What lies in Trading is no answer to that, and the two ways to ask are one question.
it('keeps a question about spending about spending where there is no figure, until there is one', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  await bringManual();
  const none = still(known([])),
    spend = cell<SpendNow | null>(known(null)),
    who = cell(known<Who>({ as: 'person', name: null, blocked: null })),
    world = (now: NonNullable<Plug['spend']> | undefined): Plug => {
      const { spend: _, ...rest } = plugOf({});
      return partial<Plug>({
        ...rest,
        ...(now ? { spend: now } : {}),
        account: still(known(partial<Account>({ equity: '6000', free: '6000', everything: '6000' }))),
        person: partial<NonNullable<Plug['person']>>({
          standing: still(known(partial<Standing>({ is: 'open', limits: [], may: [] }))),
          me: cell(),
          devices: cell(),
          security: cell(),
        }),
        who,
        pay: partial<NonNullable<Plug['pay']>>({ now: still(known(partial<PayNow>({ most: '564' }))), here: still(known(false)) }),
        orders: none,
        holdings: none,
        dangers: none,
        quotes: still(known({})),
        watchlist: { ...none, set: vi.fn() },
        say: () => ({ draft: null, parts: [], problems: [], next: [] }),
      });
    },
    plug = world(partial<NonNullable<Plug['spend']>>({ now: spend })),
    UNKNOWN = 'What you can spend isn’t known right now',
    ASKED = ['what can i spend', 'how much can i spend'];
  /** What the list and the answer on Home and the phone say, and where both lead. */
  const says = (on: Plug, text: string) => {
    const command = new Command(on, { here: () => null, open: vi.fn() });
    command.open(text);
    const row = command.read().rows.find((r) => r.id === 'answer'),
      told = asked(on, text, false, row);
    command.close();
    return {
      row: row?.title,
      note: row?.note,
      acts: row?.acts?.map((one) => one.id),
      told: told?.title,
      text: told?.topic?.text,
      page: told?.page?.[0],
    };
  };
  const nothing = {
    row: UNKNOWN,
    note: 'Money in Trading can’t pay a shop or a friend directly.',
    acts: ['money', 'manual', 'save'],
    told: UNKNOWN,
    text: ['Money in Trading can’t pay a shop or a friend directly.'],
    page: 'Open Money',
  };
  // Null, and left out altogether.
  for (const on of [plug, world(undefined)]) for (const text of ASKED) expect(says(on, text)).toEqual(nothing);
  // A question about trading keeps its answer.
  expect(asked(plug, 'how much can i trade with', false)).toMatchObject({
    title: 'You can use $6,000.00 in trading',
    page: ['Buy a coin', { k: 'markets', buy: true }],
  });

  // The answer that stands open follows the figure as it comes and goes.
  function Search({ text }: { text: string }) {
    const time = useAskedTime(plug, text),
      answer = useKept([time], () => asked(plug, text, false));
    return <output>{answer?.title}</output>;
  }
  const box = document.createElement('div'),
    root = createRoot(box),
    shown = () => [...box.querySelectorAll('output')].map((one) => one.textContent);
  try {
    await act(async () =>
      root.render(
        <>
          {ASKED.map((text) => (
            <Search key={text} text={text} />
          ))}
        </>,
      ),
    );
    expect(shown()).toEqual([UNKNOWN, UNKNOWN]);
    await act(async () => spend.set(known<SpendNow | null>(HAS)));
    expect(shown()).toEqual(['You can spend $981.51', 'You can spend $981.51']);
    for (const text of ASKED) expect(says(plug, text)).toMatchObject({ row: 'You can spend $981.51', told: 'You can spend $981.51' });
    await act(async () => spend.set(known<SpendNow | null>(null)));
    expect(shown()).toEqual([UNKNOWN, UNKNOWN]);
    // A visitor has no figure of their own, and hears what they heard before.
    await act(async () => who.set(known<Who>({ as: 'visitor', name: null, blocked: null })));
    expect(shown()[1]).toBe('You can use $6,000.00 in trading');
    for (const text of ASKED) expect(says(plug, text).row).not.toBe(UNKNOWN);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
