// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import type { Account, Allowance, Asked, Offer, Protected, ProtectedOrder, ProtectedReviewed, Request } from '../../../plug/protected.ts';
import type { Live, Plug } from '../../../plug.ts';
import type { Devices } from '../../../plug/person.ts';
import type { Money, MoneyDraft, MoneyReviewed, Move, Way } from '../../../plug/money.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import { KeptRoom, KeptSheet, KeptTrouble, State } from './index.tsx';
import { Order } from './order.tsx';
import { SendIn } from './send-in.tsx';
import { AccountRoom } from '../room.tsx';
import { AccountSheet } from '../sheet.tsx';
import { visitAt } from '../../../places.ts';
import { pageAt } from '../../columns/trail.ts';
import { orderWords } from './said.ts';
import { endsOf, linkHelp, linkTo, proposed, requestOf } from './ends.ts';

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
    address: '0xacc',
    owner: '0xold',
    name: null,
    now: 0,
    key: null,
    inside: '1000',
    canTake: '500',
    byMainKey: { today: '500', aDay: '500' },
    coins: [],
    happened: [],
    guardians: friends,
    need: 3,
    overrule: 4,
    next: null,
    restsUntil: null,
    waiting: [],
    allowances: [],
    heir: null,
    whole: true,
    ...more,
  });
const some = (...all: Account[]) => is<readonly Account[]>(all);
const show = async (
  part: Partial<Protected>,
  what: 'protect' | 'key lost' | 'key taken' | 'kept money' | 'helped' | 'help friend' | 'hand over' | 'trouble',
  go = vi.fn(),
  id?: string,
): Promise<string> => {
  const plug = partial<Plug>({
    protected: partial<Protected>({
      here: is(true),
      offer: is(partial<Offer>({ waits })),
      accounts: is([]),
      key: is(null),
      mine: is([]),
      ...part,
    }),
  });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        {what === 'trouble' ? <KeptTrouble go={go} /> : <KeptSheet act={{ do: what, ...(id ? { id } : {}) }} go={go} />}
      </HouseIs.Provider>,
    ),
  );
  return document.body.textContent ?? '';
};

// Catches: a screen that lets somebody believe a stolen main key is only worth a day's limit.
it('says at once what a stolen main key can take, and by when', async () => {
  const said = await show({ accounts: some(account()) }, 'key taken');
  expect(said).toContain('$500');
  expect(said).toContain('3 days');
  expect(said).toContain('everything can be withdrawn');
  expect(endsOf({ dollarsADay: '500', friends: 5, ...proposed(5) }, waits).find((one) => one.id === 'taken')?.all).toBe(waits.slow);
});
// Catches: somebody who learns here that a stolen key is stopped in minutes, or a real network that says its days are shorter than for real.
it('says that the waits are shorter than for real, and only where they are', async () => {
  const money = { accounts: some(account()) },
    short = { ...waits, slow: 60 };
  expect(await show(money, 'kept money')).not.toContain('Shorter waiting periods');
  expect(await show({ ...money, offer: is(partial<Offer>({ waits: short })) }, 'kept money')).toContain(
    'minutes here, days with real money',
  );
});
// Catches: "Your money is protected" as the headline over an account with nothing in it (30 Dec 2026), and over one that nobody could read.
it('says "protected" only about an amount that is in there', async () => {
  const lines = async (inside: string | null, more: Partial<Account> = {}) => {
    const plug = partial<Plug>({
      protected: partial<Protected>({
        here: is(true),
        offer: is(partial<Offer>({ waits })),
        helps: is([]),
        accounts: some(account({ inside, everyday: '0xday', heir: null, caps: [], ...more } as Partial<Account>)),
      }),
    });
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <State go={vi.fn()} />
          <KeptRoom act={{ do: 'kept money' }} shut={vi.fn()} go={vi.fn()} />
        </HouseIs.Provider>,
      ),
    );
    return [document.querySelector('.k-door span')!.textContent, document.querySelector('.k-try h1')!.textContent];
  };
  const empty = await lines('0');
  expect(empty[0]).toBe('Nothing is protected yetOnly what you deposit is protected');
  expect(empty[1]).toBe('Nothing is protected yet');
  expect(document.body.textContent).toContain('no outside expert has reviewed the contract yet');
  const some_ = await lines('3000');
  expect(some_[0]).toContain('$3,000 is protected');
  expect(some_[1]).toBe('$3,000 is protected');
  for (const line of await lines('3000', { guardians: [] })) expect(line).toContain('$3,000 inside, no friends for recovery');
  // Not everything about it was read, so that is the least of it.
  expect((await lines('3000', { whole: false }))[1]).toBe('At least $3,000 is protected');
  expect(document.body.textContent).toContain('may be missing here');
  for (const line of await lines(null)) expect(line).toMatch(/^Protected balance can’t be read right now/);
});
// Catches: "Protect your money" and the form for a new account, or "no protected account here", told to somebody who has one while nobody has read it yet.
it.each([
  [{ is: 'loading' }, 'Reading your protected money…'],
  [{ is: 'unknown', why: 'timeout' }, 'Your protected money can’t be read right now.'],
] as const)('says of accounts that are %o only that', async (read, words) => {
  const accounts: Live<readonly Account[]> = { read: () => read, watch: () => () => {} },
    door = partial<Plug>({ protected: partial<Protected>({ here: is(true), offer: is(partial<Offer>({ waits })), accounts }) });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug: door })}>
        <State go={vi.fn()} />
      </HouseIs.Provider>,
    ),
  );
  expect(document.body.textContent).toBe(words);
  for (const what of ['protect', 'kept money', 'hand over', 'key lost'] as const) {
    const said = await show({ accounts }, what, vi.fn(), `0x${'a'.repeat(40)}`);
    expect(said).toContain(words);
    expect(said).not.toMatch(/no protected account|a day without|isn’t among/i);
  }
});
// Catches: somebody who believes that we watch their account, because its page took the place of the words that said we don't yet (#20759).
it('says at the account that nobody watches it yet, and only while that is so', async () => {
  const mine = account({ key: 'main' });
  expect(await show({ accounts: some(mine) }, 'kept money')).not.toContain('warnings');
  const warn = vi.fn(async () => ({ refused: 'x', words: 'Our service is away.' })),
    off = await show({ accounts: some({ ...mine, unwarned: true }), warn }, 'kept money');
  expect(off).toContain('Our warnings for it aren’t on yet');
  await act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === 'Turn on warnings')!.click());
  expect(warn).toHaveBeenCalledWith('0xacc');
  expect(document.body.textContent).toContain('Our service is away.');
});
// Catches: an account that somebody else put onto their list, and no way to be rid of it, or one press that ends the warnings about their own.
it('takes an account off their list that nothing here shows to be theirs, and only when they say it twice', async () => {
  const drop = vi.fn(async () => true as const),
    press = (says: string) => act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === says)!.click());
  expect(await show({ accounts: some(account({ key: 'main' })), drop }, 'kept money')).not.toContain('from my list');
  expect(await show({ accounts: some(account({ key: null })), drop }, 'kept money')).toContain('Not your account?');
  await press('Remove from my list');
  expect(drop).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('money you send there counts toward your limit');
  await press('Confirm removal');
  expect(drop).toHaveBeenCalledExactlyOnceWith('0xacc');
});
// Catches: somebody else's account that names this person's key as its next one. It passed for theirs, and with that the way off their list was gone (1 Jan 2027).
it('believes nobody who names their key as the next one, and still offers the way off their list', async () => {
  const by = async (who: 'guardians' | 'main key', now: number): Promise<string> => {
    await act(async () => root.render(<i />));
    const next = { key: '0xNEW', by: who, from: 5, until: 99, overrules: false, yours: true },
      own = await show(
        { accounts: some(account({ key: 'next', next, now })), key: is({ address: '0xNEW', copied: false, made: 0 }) },
        'kept money',
      );
    expect(own).toContain('Remove from my list');
    expect(own).not.toMatch(/Your (friends|account|new main key)/);
    return own;
  };
  expect(await by('main key', 6)).toContain('Take it over only if you requested that');
  expect(await by('guardians', 1)).toContain('If you asked them to, keep this device');
  expect(await by('guardians', 6)).toContain('The main key on this device can take over the account now');
});
// Catches: somebody who froze everything and believes that nobody can reach this money any more, or that they can't stop a thief themselves.
it('says what a freeze does here and what it can’t, and only while everything is frozen', async () => {
  const page = async (standing: string): Promise<string> => {
    const plug = partial<Plug>({
      person: partial<Plug['person'] & object>({ standing: is({ is: standing }) as never }),
      protected: partial<Protected>({
        here: is(true),
        offer: is(partial<Offer>({ waits })),
        key: is(null),
        mine: is([]),
        accounts: some(account()),
      }),
    });
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <KeptSheet act={{ do: 'kept money' }} go={vi.fn()} />
        </HouseIs.Provider>,
      ),
    );
    return document.body.textContent ?? '';
  };
  expect(await page('open')).not.toContain('froze');
  const said = await page('frozen');
  expect(said).toContain('our app withdraws nothing from your protected money and loosens none of its limits');
  expect(said).toContain('You can still use “Stop everything”, which also works on the network');
  expect(said).toContain('A freeze only covers our app');
  // Catches: "send money in" while the wallet it would come from gives nothing away.
  expect(said).not.toContain('send money in');
});
// Catches: a stop that leaves the everyday wallet paying, and "stop" where nothing here can do it.
it('offers to stop everything only where this device can and something is to stop', async () => {
  const offers = async (more: Partial<Account>, offer: Partial<Offer> = {}): Promise<boolean> =>
    (await show({ accounts: some(account(more)), offer: is(partial<Offer>({ waits, ...offer })) }, 'kept money')).includes(
      'Stop everything',
    );
  expect(await offers({ key: 'main', everyday: '0xday' })).toBe(true);
  expect(await offers({ key: null, everydayHere: true, everyday: '0xday' })).toBe(true);
  expect(await offers({ key: null, everydayHere: true, everyday: '0xday' }, { onlySigns: true })).toBe(false);
  expect(await offers({ key: null, everyday: '0xday' })).toBe(false);
  expect(await offers({ key: 'main', everyday: null })).toBe(false);
});
// Catches: somebody whose friends are bringing the account back, who ends that themselves without a word about it.
it('says that stopping everything ends the friends’ claim, where it does', async () => {
  const claim = partial<NonNullable<Account['next']>>({ by: 'guardians', key: '0xnew', overrules: false }),
    said = async (more: Partial<Account>): Promise<boolean[]> => {
      const one = account({ everyday: '0xday', ...more });
      return [
        (await show({ accounts: some(one), offer: is(partial<Offer>({ waits })) }, 'kept money')).includes(
          'It also ends your friends’ claim',
        ),
        orderWords({ do: 'stop all', account: one.address }, one, '0xmain').includes('This also ends your friends’ claim'),
      ];
    };
  expect(await said({ key: 'main', next: claim })).toEqual([true, true]);
  expect(await said({ key: 'main', next: null })).toEqual([false, false]);
  expect(await said({ key: 'main', next: { ...claim, overrules: true } })).toEqual([false, false]);
  expect(await said({ key: null, everydayHere: true, next: claim })).toEqual([false, false]);
});
const telling = (state: 'on' | 'not set up' | 'off', here: boolean, others = 0) =>
  partial<NonNullable<Plug['person']>>({
    can: () => true,
    telling: is({ ways: [{ way: 'push' as const, state, to: null, words: '', here, others }], about: [] }),
  });
// Catches: somebody who protects their money and counts on a warning that never reaches a closed app, or is told that none does while it would.
it.each([
  ['on here', telling('on', true), true, 'Warnings reach this device, also with the app closed'],
  ['on at their other device', telling('on', false, 1), true, 'warnings reach your other device, not this one'],
  ['off here', telling('not set up', false), true, 'Notifications are off on this device'],
  ['not offered by our service', telling('off', false), true, 'This device can’t show warnings with the app closed'],
  ['on, and the account isn’t known to be theirs', telling('on', true), false, 'until you connect the main key here once'],
  ['not read', undefined, true, 'can’t be read right now'],
] as const)('says how far a warning reaches with notifications %s', async (_, person, proven, words) => {
  vi.stubGlobal(
    'Notification',
    Object.assign(function Notification() {}, { permission: 'default' }),
  );
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('navigator', { userAgent: 'Chrome/143.0.0.0', maxTouchPoints: 0, serviceWorker: { addEventListener() {} } });
  const offer = is(partial<Offer>({ waits, assets: ['USDC'], dollar: 'USDC', everyday: '0xday', everydayHere: true, byName: false })),
    at = async (part: Partial<Protected>, what: 'protect' | 'kept money'): Promise<string> => {
      const base = { here: is(true), key: is(null), mine: is([]), draft: is(null), offer },
        plug = partial<Plug>({ ...(person ? { person } : {}), protected: partial<Protected>({ ...base, ...part }) });
      await act(async () =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug })}>
            <KeptSheet act={{ do: what }} go={vi.fn()} />
          </HouseIs.Provider>,
        ),
      );
      return document.body.textContent ?? '';
    };
  const own = account({ key: 'main', ...(proven ? { proven: true as const } : {}) }),
    there = await at({ accounts: some(own) }, 'kept money');
  expect(there).toContain(words);
  // Nobody is promised that a friend's or an heir's phone rings.
  expect(there).toContain('Friends and your heir are warned only while their app is open');
  // Before the press that protects it, where nothing is known to be theirs yet.
  const before = await at({ accounts: some(), key: is({ address: '0xkey', copied: false, made: 0 }) }, 'protect');
  expect(before.indexOf('Warnings:')).toBeGreaterThan(0);
  expect(before.indexOf('Warnings:')).toBeLessThan(before.indexOf('Review'));
  if (proven) expect(before).toContain(words);
});
// Catches: a friend or an heir who counts on a message that only the owner gets with the app closed.
it('says to whoever helps that it reaches them only while the app is open', async () => {
  const closed = 'With it closed nothing reaches you',
    address = `0x${'a'.repeat(40)}`,
    offer = is(partial<Offer>({ waits })),
    heir = { who: friends[0]!, from: 0, silence: 60, opens: null },
    helps = is([{ guardian: true, heir: true, may: [], who: { address, name: 'Nora' }, account: account({ address, heir, now: 1 }) }]);
  // Before they say yes and after, and for the heir.
  expect(await show({ helps: is([]), offer }, 'helped', vi.fn(), address)).toContain(closed);
  const helped = await show({ helps, offer }, 'helped');
  expect(helped).toContain(closed);
  expect(helped).toContain('with their app closed only if their notifications are on');
});
// Catches: a door that leads in for a wallet that can't get anything out again: an address to pay into, a new key, the last step of a way back (31 Dec 2026).
it('opens no door while nothing can begin, and says why at each of them', async () => {
  const LATER = { refused: 'x', words: 'It begins later, TEST.' },
    [kept, new_] = [`0x${'a'.repeat(40)}`, `0x${'c'.repeat(40)}`],
    key = is({ address: '0xNEW', copied: false, made: 0 }),
    offer = (notYet: boolean) =>
      is(
        partial<Offer>({
          waits,
          assets: ['USDC'],
          dollar: 'USDC',
          everyday: '0xday',
          everydayHere: true,
          byName: false,
          ...(notYet ? { notYet: LATER } : {}),
        }),
      ),
    next = { key: '0xNEW', by: 'guardians' as const, from: 1, until: 99, overrules: false, yours: true },
    mine: Request = { ...request, account: kept, newKey: '0xNEW' },
    asked = (signed: number) =>
      is(
        partial<Asked>({
          request: mine,
          letters: 'ABCD',
          signed: friends.slice(0, signed),
          need: 3,
          claim: '1',
          over: null,
          for: 'bring back',
          owner: '0xold',
        }),
      ),
    helps = (opens: number | null) => {
      const heir = { who: friends[0]!, from: 0, silence: 60, opens };
      return is([
        { guardian: false, heir: true, may: [], who: { address: kept, name: 'Nora' }, account: account({ address: kept, heir, now: 9 }) },
      ]);
    },
    one = (more: Partial<Account> = {}) => some(account({ address: kept, network: 'Base', ...more })),
    open = (name: string) =>
      act(async () =>
        [...document.querySelectorAll<HTMLButtonElement>('.k-list .y-row')].find((x) => x.textContent!.startsWith(name))!.click(),
      ),
    text = () => document.body.textContent ?? '';
  const row = async (name: string, more: Partial<Account>, notYet: boolean, part: Partial<Protected> = {}) => {
    await act(async () => root.render(<i />));
    await show({ accounts: one(more), offer: offer(notYet), ...part }, 'kept money');
    await open(name);
    return text();
  };
  /** Each door: what stands behind it, and the way there. */
  const doors: readonly (readonly [string, RegExp, (notYet: boolean) => Promise<string>])[] = [
    ['protect', /Create main key/, (no) => show({ accounts: some(), offer: offer(no), draft: is(null) }, 'protect')],
    ['send in', /Copy the address/, (no) => row('Deposit', { key: 'main' }, no)],
    ['a new wallet', /Use 0xday/, (no) => row('Everyday wallet', { key: 'main', everyday: null }, no)],
    ['the heir asks', /Claim account/, (no) => show({ helps: helps(null), offer: offer(no) }, 'helped')],
    ['the heir takes it', /Hold to take over|Review/, (no) => show({ helps: helps(5), offer: offer(no) }, 'helped')],
  ];
  for (const [name, behind, way] of doors) {
    const [free, shut] = [await way(false), await way(true)];
    expect([name, behind.test(free), free.includes(LATER.words)]).toEqual([name, true, false]);
    expect([name, behind.test(shut), shut.includes(LATER.words)]).toEqual([name, false, true]);
    if (name === 'send in') expect([free, shut].map((said) => said.includes(kept))).toEqual([true, false]);
  }
  // The way back into an account that stands stays open: it goes on without that wallet, and every step says so.
  const ALONE = 'You can continue without it. If your main key can’t cover the network fee, the next step says so.',
    steps: readonly (readonly [string, RegExp, (notYet: boolean) => Promise<string>])[] = [
      [
        'the old phone',
        /This is my new phone/,
        (no) => show({ accounts: one({ key: 'main' }), offer: offer(no) }, 'hand over', vi.fn(), new_),
      ],
      [
        'the new phone',
        /Take it over here/,
        (no) => show({ accounts: one({ next: { ...next, by: 'main key' }, key: 'next' }), offer: offer(no), key }, 'kept money'),
      ],
      ...([1, 3] as const).map(
        (signed) =>
          [
            `${signed} friends signed`,
            signed === 1 ? /Call each friend/ : /Submit claim/,
            (no: boolean) =>
              show({ accounts: one(), offer: offer(no), key, mine: is([mine]), asked: () => asked(signed) }, 'key lost', vi.fn(), kept),
          ] as const,
      ),
      [
        'the way back ends',
        /Review/,
        (no) => show({ accounts: one({ next, key: 'next', now: 5, restsUntil: 99 }), offer: offer(no), key }, 'key lost', vi.fn(), kept),
      ],
    ];
  for (const [name, behind, way] of steps) {
    const [free, alone] = [await way(false), await way(true)];
    expect([name, behind.test(free), free.includes(ALONE)]).toEqual([name, true, false]);
    expect([name, behind.test(alone), alone.includes(ALONE)]).toEqual([name, true, true]);
  }
});
// Catches: somebody who holds the key and can't get to the account, so not to the stop either, because of the wallet that is open here or none (31 Dec 2026).
describe('whoever holds a main key finds its account', () => {
  const [mine, other, KEY] = [`0x${'a'.repeat(40)}`, `0x${'b'.repeat(40)}`, `0x${'c'.repeat(40)}`],
    NOT_YET = { refused: 'x', words: 'It begins later, TEST.' },
    wallets: readonly (readonly [string, Partial<Offer>])[] = [
      ['no wallet', { everyday: null, everydayHere: false, notYet: NOT_YET }],
      ['one that only signs', { everyday: '0xday', everydayHere: true, onlySigns: true, notYet: NOT_YET }],
      ['one that sends', { everyday: '0xday', everydayHere: true }],
    ],
    claim = { key: '0xthief', by: 'guardians' as const, from: 1, until: 99, overrules: false, yours: false },
    known: readonly (readonly [string, readonly Partial<Account>[]])[] = [
      ['no account is known', []],
      ...(['main', 'other', 'wallet', 'wallet, closed', 'next', null] as const).map(
        (key) => [`another one is known, by ${key ?? 'nothing'}`, [{ key }]] as const,
      ),
      ['somebody claims the other one', [{ next: claim, restsUntil: 99 }]],
      ['the other one is theirs and is being claimed', [{ key: 'main', next: claim, restsUntil: 99 }]],
    ],
    pages = ['protect', 'kept money', 'key lost', 'key taken'] as const,
    doors = [undefined, mine, other],
    FIND = 'Connect main key',
    button = (words: string) =>
      [...document.querySelectorAll('button')].find(
        (one) => one.textContent === words || (words === FIND && one.textContent === 'Connect another main key'),
      ),
    draw = async (
      Page: typeof KeptRoom | typeof KeptSheet,
      act_: { do: (typeof pages)[number] | 'hand over'; id?: string },
      part: Partial<Protected>,
    ) => {
      const plug = partial<Plug>({
        protected: partial<Protected>({ here: is(true), key: is(null), mine: is([]), draft: is(null), ...part }),
      });
      await act(async () =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug })}>
            <Page act={act_} shut={vi.fn()} go={vi.fn()} />
          </HouseIs.Provider>,
        ),
      );
    };
  it.each(wallets)('from every state of these pages, with %s', async (_, wallet) => {
    const offer = is(partial<Offer>({ waits, assets: ['USDC'], dollar: 'USDC', byName: false, ...wallet })),
      misses: string[] = [];
    for (const [which, accounts] of known)
      for (const [size, Page] of [
        ['phone', KeptSheet],
        ['laptop', KeptRoom],
      ] as const)
        for (const key of [null, { address: '0xSECOND', copied: false, made: 0 }])
          for (const page of pages)
            for (const id of doors) {
              const findKey = vi.fn(async () => ({ address: KEY, copied: false, made: 0 }));
              await act(async () => root.render(<i />));
              await draw(
                Page,
                { do: page, ...(id ? { id } : {}) },
                {
                  offer,
                  key: is(key),
                  findKey,
                  accounts: some(...accounts.map((one) => account({ address: other, everyday: '0xday', ...one }))),
                },
              );
              const where = [size, which, page, id ?? 'no address', key ? 'a second key' : 'no key'].join(', ');
              // What stands there is about the other account, and one press says so.
              if (!button(FIND)) await act(async () => button('Choose another account')?.click());
              if (!button(FIND)) misses.push(where);
              await act(async () => button(FIND)?.click());
              if (findKey.mock.calls.length !== 1) misses.push(`${where}: nobody asked the device`);
              // Nothing new begins by it.
              if ('notYet' in wallet && !accounts.length && /Create main key|Hold to protect/.test(document.body.textContent!))
                misses.push(`${where}: something new begins`);
            }
    expect(misses).toEqual([]);
  });
  it.each([
    ['no account', []],
    ['another account', [account({ address: other, key: null })]],
  ])('from the link of the new phone too, with %s here', async (_, accounts) => {
    const findKey = vi.fn(async () => ({ address: KEY, copied: false, made: 0 }));
    await draw(
      KeptSheet,
      { do: 'hand over', id: `0x${'d'.repeat(40)}` },
      { offer: is(partial<Offer>({ waits })), accounts: some(...accounts), findKey },
    );
    await act(async () => button(FIND)!.click());
    expect(findKey).toHaveBeenCalledTimes(1);
  });
  // Catches: somebody halfway to their friends whose old key turns up, and who can't stop it all with that one from there.
  it('while the friends sign and while it waits', async () => {
    const offer = is(partial<Offer>({ waits, notYet: NOT_YET })),
      asked = () => is(partial<Asked>({ letters: 'ABCDEFGHJKLM', signed: [], need: 3 })),
      halfway: readonly (readonly [string, Partial<Account>])[] = [
        ['Send my link|Copy my link', {}],
        ['Nothing to do until', { next: { ...claim, key: '0xnew', from: 50, yours: true }, now: 5, restsUntil: 99 }],
      ];
    for (const [step, more] of halfway) {
      const findKey = vi.fn(async () => ({ address: '0xold', copied: false, made: 0 }));
      await act(async () => root.render(<i />));
      await draw(
        KeptSheet,
        { do: 'key lost', id: mine },
        {
          offer,
          findKey,
          asked,
          accounts: some(account({ address: mine, ...more })),
          key: is({ address: '0xnew', copied: false, made: 0 }),
          mine: is([{ ...request, account: mine }]),
        },
      );
      expect(document.body.textContent).toMatch(new RegExp(step));
      await act(async () => button(FIND)!.click());
      expect(findKey).toHaveBeenCalledTimes(1);
    }
  });
  // Catches: a press that worked and says nothing, or one that found another key than the one they need.
  it('says whose key it found, or that no account listens to it', async () => {
    const offer = is(partial<Offer>({ waits, notYet: NOT_YET, everyday: null })),
      press = async (more: Partial<Protected>) => {
        const findKey = vi.fn(async () => ({ address: KEY, copied: false, made: 0 }));
        await act(async () => root.render(<i />));
        await draw(KeptSheet, { do: 'key lost' }, { offer, findKey, accounts: some(), ...more });
        await act(async () => button(FIND)!.click());
        return document.querySelector('.y-say[role=status]')?.textContent;
      };
    expect(await press({ mine: is([]) })).toContain('no protected account uses it');
    // Catches: a person who puts away the key that brings them back, because a list that couldn't be read said that nothing belongs to it.
    const old = <T,>(value: T) => still<T>({ is: 'old', value, at: 0 });
    for (const unread of [{ mine: old([]) }, { mine: is([]), accounts: old([]) }, { mine: still<never>({ is: 'loading' }) }]) {
      expect(await press(unread)).toContain('can’t be read yet. Keep it');
      expect(document.body.textContent).not.toContain('account uses it');
    }
    expect(await press({ mine: is([{ ...request, account: mine, newKey: KEY }]) })).toContain(
      'You asked your friends to sign for main key',
    );
    expect(await press({ accounts: still({ is: 'loading' }) })).toContain('can’t be read yet');
    const findKey = async () => ({ refused: 'x', words: 'Your device has none, TEST.' });
    await act(async () => root.render(<i />));
    await draw(KeptSheet, { do: 'protect' }, { offer, findKey, accounts: some() });
    await act(async () => button(FIND)!.click());
    expect(document.body.textContent).toContain('Your device has none, TEST.');
    expect(document.body.textContent).not.toContain('account uses it');
  });
  // Catches: somebody at the last step who is sent to the key they lost, and a press on that old key that says nothing (31 Dec 2026).
  it('names the new key where the new one takes the account over', async () => {
    const [OLD, NEW, THIRD] = ['1', '2', '3'].map((one) => `0x${one.repeat(40)}`) as [string, string, string],
      say = async (what: 'key lost' | 'kept money', found: string, more: Partial<Account>): Promise<string> => {
        await act(async () => root.render(<i />));
        const findKey = vi.fn(async () => ({ address: found, copied: false, made: 0 }));
        await show({ findKey, accounts: some(account({ owner: OLD, ...more })) }, what, vi.fn(), '0xacc');
        await act(async () => button(FIND)!.click());
        expect(findKey).toHaveBeenCalledTimes(1);
        return (
          /That is (your old|another) main key.*?(choose that one|one of these|choose the other)\./.exec(document.body.textContent!)?.[0] ??
          ''
        );
      },
      open = { now: 100, next: { ...claim, key: NEW, from: 50, yours: true } };
    expect(await say('key lost', THIRD, open)).toMatch(/another main key, 0x3333.*your new one, 0x2222.*choose that one/);
    expect(await say('key lost', OLD, open)).toMatch(/your old main key, 0x1111.*your new one, 0x2222/);
    expect(await say('key lost', NEW, open)).toBe('');
    // Nobody here knows whose claim that is: both keys are named, and either is right.
    const theirs = { now: 100, next: { ...claim, key: NEW, from: 50, yours: false } };
    expect(await say('kept money', THIRD, theirs)).toMatch(/uses 0x1111.*0x2222.* has a claim on it.*one of these/);
    expect(await say('kept money', OLD, theirs)).toBe('');
    expect(await say('kept money', THIRD, {})).toMatch(/uses 0x1111…1111\. .*choose the other/);
  });
});
// Catches: an address to pay into on a network of ours, where nothing that somebody sends from outside ever arrives (31 Dec 2026).
it('gives no address to send to where one press fills the wallet', async () => {
  const open = async (more: Partial<Offer>): Promise<string> => {
    await act(async () => root.render(<i />));
    const offer = is(partial<Offer>({ waits, assets: ['USDC'], dollar: 'USDC', everyday: '0xday', everydayHere: true, ...more }));
    await show({ accounts: some(account({ key: 'main' })), offer, fuel: is({ asset: 'ETH', has: '0', low: true }) }, 'kept money');
    await act(async () =>
      [...document.querySelectorAll<HTMLButtonElement>('.k-list .y-row')].find((one) => one.textContent!.startsWith('Deposit'))!.click(),
    );
    return document.body.textContent!;
  };
  expect(await open({})).toContain('from any wallet');
  expect(await open({ onlySigns: true })).toContain('Send some ETH to');
  const ours = await open({ walletFill: '3000', onlySigns: true });
  expect(ours).not.toMatch(/from any wallet|Copy the address|Send some ETH/);
  expect(ours).toContain('Add dollars');
});
// Catches: a person who sends the fee to a wallet of theirs that doesn't pay it, and one who shows their face twice before they hear no (31 Dec 2026).
it('asks for the fee only where the main key pays it, and for a face only where a key can come of it', async () => {
  const offer = is(partial<Offer>({ waits, assets: ['USDC'], dollar: 'USDC', everyday: '0xday', everydayHere: true, onlySigns: true })),
    fuel = is({ asset: 'ETH', has: '0', low: true }),
    makeKey = vi.fn(async () => ({ address: '0xNEW', copied: false, made: 0 })),
    open = async (key: Account['key']) => {
      await act(async () => root.render(<i />));
      const said = await show({ accounts: some(account({ key, owner: '0xOWNER' })), offer, fuel, makeKey }, 'kept money');
      return said;
    };
  expect(await open('main')).toContain('Send some ETH to 0xOWNER');
  expect(await open('wallet')).not.toContain('0xOWNER');
  await act(async () =>
    [...document.querySelectorAll<HTMLButtonElement>('.k-list .y-row')].find((one) => one.textContent!.startsWith('Main key'))!.click(),
  );
  expect(document.querySelector('.k-in')!.textContent).toBe('Your wallet can’t send this yet.');
  expect(document.querySelector('.k-in button')).toBeNull();
});
// Catches: a wallet that can't send, named for every day by the last step of the way back.
it('names no everyday wallet at the end of the way back while that can’t send', async () => {
  const review = vi.fn<(order: ProtectedOrder) => Promise<{ refused: string; words: string }>>(async () => ({
      refused: 'x',
      words: 'TEST',
    })),
    accounts = some(
      account({ next: { key: '0xNEW', by: 'guardians', from: 1, until: 99, overrules: false, yours: true }, key: 'next', now: 5 }),
    ),
    key = is({ address: '0xNEW', copied: false, made: 0 }),
    take = async (more: Partial<Offer>, ticks = false) => {
      const offer = is(partial<Offer>({ waits, assets: ['USDC'], dollar: 'USDC', everyday: '0xday', everydayHere: true, ...more }));
      await act(async () => root.render(<i />));
      await show({ accounts, offer, key, review }, 'key lost');
      if (ticks) await act(async () => document.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
      await act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === 'Review')!.click());
      return (review.mock.lastCall![0] as { everyday: string | null }).everyday;
    };
  expect(await take({}, true)).toBe('0xday');
  // Catches: a lost phone that goes on paying itself after the friends brought the owner back, because its wallet was named again without a word.
  expect(await take({})).toBeNull();
  expect(document.body.textContent).toContain('Anyone who unlocks your lost phone could then withdraw up to $500 a day.');
  expect(await take({ notYet: { refused: 'x', words: 'TEST' } })).toBeNull();
  expect(document.body.textContent).toContain('No everyday wallet yet');
});
// Catches: a stolen everyday wallet that somebody switched off, named again without a word by the way back (31 Dec 2026).
it('names no everyday wallet at the end of the way back where none was left', async () => {
  const review = vi.fn<(order: ProtectedOrder) => Promise<{ refused: string; words: string }>>(async () => ({
      refused: 'x',
      words: 'TEST',
    })),
    offer = is(partial<Offer>({ waits, assets: ['USDC'], dollar: 'USDC', everyday: '0xday', everydayHere: true })),
    next = { key: '0xNEW', by: 'guardians' as const, from: 1, until: 99, overrules: false, yours: true },
    accounts = some(account({ next, key: 'next', now: 5, everyday: null, everydayHere: false }));
  await show({ accounts, offer, key: is({ address: '0xNEW', copied: false, made: 0 }), review }, 'key lost');
  expect(document.body.textContent).toContain('No everyday wallet is named.');
  await act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === 'Review')!.click());
  expect(review.mock.lastCall![0]).toMatchObject({ do: 'take', everyday: null });
  // Before the friends signed nobody reads that such a wallet still pays.
  await act(async () => root.render(<i />));
  const lost = await show({ accounts: some(account({ key: null, everyday: null })), offer }, 'key lost');
  expect(lost).not.toContain('Your everyday wallet still works');
});
// Catches: a wallet that is asked for what it can't do at an account that stands (31 Dec 2026).
it('says at the account that the wallet which only signs can’t send', async () => {
  const offer = is(partial<Offer>({ waits, assets: ['USDC'], dollar: 'USDC', everyday: '0xday', everydayHere: true, onlySigns: true }));
  await show({ accounts: some(account({ key: null, everyday: '0xday', everydayHere: true })), offer }, 'kept money');
  await act(async () =>
    [...document.querySelectorAll<HTMLButtonElement>('.k-list .y-row')].find((one) => one.textContent!.startsWith('Withdraw'))!.click(),
  );
  expect(document.querySelector('.k-in')!.textContent).toBe('Your wallet can’t send this yet.');
});
// Catches: a friend who counts on our warnings after they signed, because the page dropped the words that said they didn't start.
it('leaves the outcome with the friend who signed', async () => {
  const link = { chainId: 8453, account: `0x${'a'.repeat(40)}`, newKey: `0x${'b'.repeat(40)}`, overrules: false, until: 1_800_000_000 },
    [id, other] = [link, { ...link, until: link.until + 86_400 }].map((one) => new URL(linkTo(one)).searchParams.get('of')!),
    page = (me: Asked['me']): Partial<Protected> => ({
      helps: is([]),
      asked: () => is(partial<Asked>({ request: link, for: 'bring back', letters: 'ABCDEFGHJKLM', signed: [], need: 3, me, over: null })),
      vouch: async () => ({ result: 'done', words: 'Signed. Our own warnings didn’t start for you.' }),
    }),
    button = (words: string) => [...document.querySelectorAll('button')].find((one) => one.textContent?.includes(words))!;
  await show(page('can sign'), 'help friend', vi.fn(), id);
  await act(async () => button('I called').click());
  await act(async () => button('Hold to sign').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  await vi.waitFor(() => expect(document.body.textContent).toContain('didn’t start for you'), 5_000);
  expect(await show(page('signed'), 'help friend', vi.fn(), id)).toContain('didn’t start for you');
  // Another friend's link, in the same open page.
  expect(await show(page('signed'), 'help friend', vi.fn(), other)).not.toContain('didn’t start for you');
});
// Catches: somebody who comes back from a lost phone and leaves it signed in, because that is on another page.
it('signs every other device out where the account is taken back, and says what came of it', async () => {
  const done = vi.fn(async () => ({ result: 'done' as const, words: 'The other device is signed out.' })),
    one = partial<Devices['list'][number]>({ id: 'a', name: 'iPhone', signedIn: true, here: false }),
    plug = partial<Plug>({
      person: partial<NonNullable<Plug['person']>>({
        devices: is(partial<Devices>({ list: [one, { ...one, id: 'b', name: 'This one', here: true }] })),
        do: done,
      }),
      protected: partial<Protected>({
        here: is(true),
        offer: is(partial<Offer>({ waits, assets: ['USDC'], dollar: 'USDC', everyday: '0xday', everydayHere: true })),
        accounts: some(
          account({ next: { key: '0xNEW', by: 'guardians', from: 1, until: 99, overrules: false, yours: true }, key: 'next', now: 5 }),
        ),
        key: is({ address: '0xNEW', copied: false, made: 0 }),
        mine: is([]),
      }),
    });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <KeptSheet act={{ do: 'key lost' }} go={vi.fn()} />
      </HouseIs.Provider>,
    ),
  );
  await act(async () => [...document.querySelectorAll('button')].find((x) => x.textContent === 'Sign out iPhone')!.click());
  expect(done).toHaveBeenCalledExactlyOnceWith({ do: 'sign out the others' });
  expect(document.body.textContent).toContain('The other device is signed out.');
});
// Catches: a friend who signed, and reads "0 of 2" and then "stand with the key they have", which nobody asked of them (1 Jan 2027).
it('tells a friend who signed what became of it, and asks for nothing more', async () => {
  const link = { chainId: 8453, account: `0x${'a'.repeat(40)}`, newKey: `0x${'b'.repeat(40)}`, overrules: false, until: 1_800_000_000 },
    id = new URL(linkTo(link)).searchParams.get('of')!,
    page = (more: Partial<Asked>): Partial<Protected> => ({
      helps: is([]),
      asked: () =>
        is(
          partial<Asked>({
            request: link,
            for: 'bring back',
            letters: 'ABCDEFGHJKLM',
            signed: [],
            need: 2,
            me: 'can sign',
            over: null,
            claim: '1',
            owner: '0xold',
            ...more,
          }),
        ),
      vouch: async () => ({ result: 'done', words: 'Signed. Your friend can see it now.' }),
    }),
    button = (words: string) => [...document.querySelectorAll('button')].find((one) => one.textContent?.includes(words));
  await show(page({}), 'help friend', vi.fn(), id);
  await act(async () => button('I called')!.click());
  await act(async () => button('Hold to sign')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  await vi.waitFor(() => expect(document.body.textContent).toContain('Your friend can see it'), 5_000);
  for (const more of [
    { claim: '2', over: 'settled' as const },
    { claim: '3', owner: link.newKey, for: 'stand with' as const, over: 'settled' as const },
  ]) {
    const said = await show(page(more), 'help friend', vi.fn(), id);
    expect(said).toContain('Signed.');
    expect(said).toContain('Nothing left to do.');
    expect(said).not.toMatch(/ of 2|ABCD|asks you to sign/);
    expect(button('I called')).toBeUndefined();
  }
  // Stopped in between: their word is gone, and only a call is a reason to give it again.
  const stopped = await show(page({ claim: '2' }), 'help friend', vi.fn(), id);
  expect(stopped).toContain('it no longer counts. Sign again only if your friend calls you.');
  expect(stopped).not.toContain('Your friend can see it');
});
// Catches: "$317.42 yours" and "Your link went out" on a sheet that stayed open while the heir took the account over (1 Jan 2027).
it.each([
  ['phone', KeptSheet],
  ['laptop', KeptRoom],
])('calls nothing theirs once the key their friends signed for has lost the account (%s)', async (_, Page) => {
  const day = 86_400_000,
    asked = { ...request, newKey: '0xnew', until: (100 * day) / 1000 },
    took = (who: string, at: number) => ({ what: 'taken' as const, who, at, tx: '0x1' }),
    draw = async (happened: Account['happened'], owner = '0xheir'): Promise<string> => {
      const plug = partial<Plug>({
        protected: partial<Protected>({
          here: is(true),
          offer: is(partial<Offer>({ waits })),
          accounts: is([]),
          looked: some(account({ key: 'other', owner, happened, inside: '317.42' })),
          key: is(null),
          mine: is([asked]),
          asked: () => is(partial<Asked>({ letters: 'ABCDEFGHJKLM', signed: [] })),
        }),
      });
      await act(async () =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug })}>
            <Page act={{ do: 'key lost', id: '0xacc' }} shut={vi.fn()} go={vi.fn()} />
          </HouseIs.Provider>,
        ),
      );
      return document.body.textContent ?? '';
    };
  expect(await draw([])).toContain('317.42');
  const over = await draw([took('0xheir', 96 * day), took('0xnew', 95 * day)]);
  expect(over).toContain('This account now has another main key');
  expect(over).not.toMatch(/317|must sign|ABCD/);
  // One that they ask on a later day is a new one.
  expect(await draw([took('0xheir', 93 * day), took('0xnew', 92 * day)])).toContain('ABCD');
});
// Catches: "13 Jan 2027 at the latest" beside waits of one to three minutes.
it('says of a claim when it counts, and apart from that when a forgotten one lapses', async () => {
  const until = Date.UTC(2027, 0, 13, 12),
    from = Date.UTC(2026, 11, 30, 12),
    next = { key: '0xnew', by: 'guardians' as const, from, until, overrules: false, yours: false },
    said = await show({ accounts: some(account({ now: from - 60_000, next, restsUntil: until })) }, 'kept money');
  expect(said).toMatch(/can take over the account from Wednesday,? 30 December/);
  expect(said).toMatch(/expires on Wednesday,? 13 January/);
  expect(said).not.toContain('at the latest');
  const stopped = await show({ accounts: some(account({ now: from - 60_000, restsUntil: from })) }, 'kept money');
  expect(stopped).toMatch(/The claim was stopped\. No withdrawals until Wednesday,? 30 December/);
});
// Catches: "$0 a day can leave" on the day the limit was used up, or when no everyday wallet is named, although the main key pays the next day.
it('says what leaves every day, also when nothing more can today', async () => {
  const said = await show({ accounts: some(account({ canTake: '0', byMainKey: { today: '0', aDay: '500' } })) }, 'key taken');
  expect(said).toContain('$0can be withdrawn today, and $500 each day after');
});
it('hands nothing in before enough friends have signed, and shows the letters until then', async () => {
  const asked = (many: number) => () => is(partial<Asked>({ letters: 'ABCDEFGHJKLM', signed: friends.slice(0, many) }));
  expect(await show({ accounts: some(account()), mine: is([request]), asked: asked(2) }, 'key lost')).toContain('ABCDEFGHJKLM');
  expect(document.body.textContent).not.toContain('Submit claim');
  expect(await show({ accounts: some(account()), mine: is([request]), asked: asked(3) }, 'key lost')).toContain('Submit it now.');
});
// Catches: somebody who has just got their account back reading "none of your friends has signed", as at the start of the bad day.
it.each(['key lost', 'key taken'] as const)('goes on to the money once the new key has the account (%s)', async (what) => {
  const go = vi.fn(),
    next = { key: '0xnew', by: 'guardians' as const, from: 5, until: 99, overrules: false, yours: true },
    held = { mine: is([request]), asked: () => is(partial<Asked>({ letters: '', signed: [] })) };
  await show({ ...held, accounts: some(account({ key: 'next', now: 6, next })) }, what, go);
  expect(go).not.toHaveBeenCalled();
  await show({ ...held, accounts: some(account({ key: 'main' })) }, what, go);
  expect(go).toHaveBeenCalledWith({ do: 'kept money', id: '0xacc' });
});
// Catches: a payment above the limit that nobody can ever make, because after its wait there is nothing to press.
it('offers what waited once its time has come, and only on the main key', async () => {
  const one = { id: '0x1', deed: { what: 'unknown' as const }, from: 100, until: 900 },
    say = (now: number, key: 'main' | null) => show({ accounts: some(account({ now, key, waiting: [one] })) }, 'kept money');
  expect(await say(50, 'main')).not.toContain('Confirm change');
  expect(await say(100, null)).not.toContain('Confirm change');
  expect(await say(100, 'main')).toContain('Confirm change');
});
// Catches: fetching the second friend's address out of another app, and finding the first one gone because the phone started the page anew.
it('still has the friends somebody typed when the page starts anew', async () => {
  const keep = vi.fn(),
    key = is({ address: '0xkey', copied: false, made: 0 }),
    draft = is({ aDay: '200', guardians: friends.slice(0, 2), heir: null });
  const said = await show({ accounts: is([]), key, draft, keep }, 'protect');
  expect(said).toContain('Friend 1');
  expect(said).toContain('2 named, at least 3');
  expect(keep).not.toHaveBeenCalled();
  await act(async () => document.querySelector<HTMLButtonElement>('.k-off')!.click());
  expect(keep).toHaveBeenLastCalledWith({ aDay: '200', guardians: [friends[1]], heir: null });
});
// Catches: an inherited account that says a thief gets $0 today, while the wallet that is open here is itself the key to all of it.
it('says what the wallet can take that owns an account itself', async () => {
  const said = await show({ accounts: some(account({ key: 'wallet', everyday: null, canTake: '0' })) }, 'kept money');
  expect(said).not.toContain('could take $0');
  expect(said).toContain('everything after 3 days');
});
// Catches: "only your main key can take something out" beside somebody who takes up to a limit by themselves, and a thief of an everyday wallet that is over.
it('names whoever has an allowance among those who can take something out', async () => {
  const one = partial<Allowance>({ who: friends[0]!, asset: 'USDC', aDay: '20', total: '600', left: '20', until: 900, only: [] }),
    says = (more: Partial<Account>) => show({ accounts: some(account({ now: 100, everyday: null, ...more })) }, 'kept money'),
    alone = 'Only your main key can take something out of it',
    both = 'Your main key can take something out of it, and so can whoever has an allowance';
  expect(await says({})).toContain(alone);
  expect(await says({ allowances: [{ ...one, until: 99 }] })).toContain(alone);
  for (const more of [{ allowances: [one] }, { allowances: null }, { allowances: [one], everyday: '0xday', everydayUntil: 99 }]) {
    const said = await says(more);
    expect(said).toContain(both);
    expect(said).not.toContain(alone);
  }
  const over = await says({ everyday: '0xday', everydayUntil: 99, canTake: '0' });
  expect(over).toContain(alone);
  expect(over).not.toContain('stolen everyday wallet');
  expect(await says({ key: 'main', everyday: '0xday', everydayUntil: 900 })).toContain('A stolen everyday wallet could take $500 today');
  const row = [...document.querySelectorAll<HTMLButtonElement>('.y-row')].find((one) => one.textContent?.startsWith('Everyday wallet'));
  await act(async () => row!.click());
  expect(document.body.textContent).toContain('It can’t withdraw again until your main key names it');
});
// Catches: "500 left today. To your everyday wallet" and then a refusal, where the end of that wallet has passed or its terms are for another coin.
it('asks the main key where the everyday wallet pays nothing any more, and says why', async () => {
  const coin = (asset: string) => partial<Account['coins'][number]>({ asset, holds: '900', aDay: '500', left: '500', caps: [] }),
    day = `0x${'d'.repeat(40)}`,
    review = vi.fn(async () => ({ refused: 'x', words: 'x' })),
    withdraw = async (more: Partial<Account>) => {
      const of = account({
        key: 'main',
        everyday: day,
        everydayHere: true,
        everydayUntil: 99,
        everydayFor: [],
        now: 100,
        coins: [coin('USDC')],
        ...more,
      });
      await show(
        { accounts: some(of), review, offer: is(partial<Offer>({ waits, dollar: 'USDC', everyday: day, everydayHere: true })) },
        'kept money',
      );
      if (!document.querySelector('.k-in')) {
        const row = [...document.querySelectorAll<HTMLButtonElement>('.y-row')].find((one) => one.textContent?.startsWith('Withdraw'));
        await act(async () => row!.click());
      }
      return `${document.querySelector('.k-in')!.textContent} ${document.querySelector<HTMLInputElement>('.k-in input')!.placeholder}`;
    };
  const over = await withdraw({});
  expect(over).toMatch(/access ended on .* Your main key requests it/);
  expect(over).not.toMatch(/left today|To your everyday wallet/);
  expect(await withdraw({ key: null })).toContain('Your main key must request it');
  expect(await withdraw({ everydayUntil: 900, everydayFor: ['ETH'] })).toContain('Your everyday wallet can’t withdraw USDC');
  expect(await withdraw({ everydayUntil: 900, everydayFor: ['USDC'] })).toMatch(/To your everyday wallet.*500 left today/);
  expect(await withdraw({ everydayUntil: undefined, everydayFor: undefined })).toMatch(/To your everyday wallet.*500 left today/);
});
// Catches: "everyday key" in the offer and the account's row, beside lines that call the same thing the everyday wallet (#20507).
it('calls the everyday wallet that in the offer, in the account and on its row', async () => {
  const drawn = async (...accounts: Account[]) => {
    const plug = partial<Plug>({
      protected: partial<Protected>({ here: is(true), offer: is(partial<Offer>({ waits })), helps: is([]), accounts: some(...accounts) }),
    });
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <State go={vi.fn()} />
          <KeptRoom act={{ do: accounts.length ? 'kept money' : 'protect' }} shut={vi.fn()} go={vi.fn()} />
        </HouseIs.Provider>,
      ),
    );
    expect(document.body.textContent).not.toMatch(/everyday (key|one)/i);
  };
  await drawn();
  expect(document.querySelector('.k-try h1')!.textContent).toMatch(/^A stolen everyday wallet can withdraw \$\d+ a day at most$/);
  await drawn(account({ everyday: '0xday', heir: null, caps: [] } as Partial<Account>));
  expect(document.querySelector('.k-door small')!.textContent).toBe('A stolen everyday wallet could take $500 today');
  expect(document.querySelector('.y-act')!.textContent).toContain('A stolen everyday wallet could take $500 today.');
});
it('shows nothing of it where it is switched off', async () => {
  expect(await show({ here: is(false), accounts: some(account()) }, 'trouble')).toBe('');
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

// Catches: a link from a stranger that hands the whole account to their key as if it were one's own new phone.
it('warns before the account goes to another key, and hands over only where the main key is', async () => {
  const to = `0x${'d'.repeat(40)}`,
    say = (key: 'main' | null, more: Partial<Account> = {}) =>
      show({ accounts: some(account({ key, everyday: null, heir: null, ...more })) }, 'hand over', vi.fn(), to);
  expect(await say(null)).not.toContain('This is my new phone');
  const said = await say('main');
  expect(said).toContain('get everything in the account');
  expect(said).toContain('This is my new phone');
  expect(await say('main', { waiting: [{ id: '0x1', deed: { what: 'main key', to }, from: 9, until: 99 }] })).not.toContain(
    'This is my new phone',
  );
});
it('lets the new phone take over what the old one handed to it, and no other', async () => {
  const next = { key: '0xNEW', by: 'main key' as const, from: 0, until: 99, overrules: false, yours: true },
    say = (address: string) =>
      show(
        { accounts: some(account({ key: 'next', next, everyday: null, heir: null })), key: is({ address, copied: false, made: 0 }) },
        'kept money',
      );
  expect(await say('0xnew')).toContain('Take it over here');
  expect(await say('0xother')).not.toContain('Take it over here');
});
// ---- whose account, and whose claim
const other = `0x${'9'.repeat(40)}`,
  foreign = { key: other, by: 'guardians' as const, from: 5 * DAY * 1000, until: 12 * DAY * 1000, overrules: false, yours: false };
// Catches: "It is yours again" while the key that friends were fooled into naming takes the account over.
describe.each(['key lost', 'key taken'] as const)('a claim that isn’t theirs (%s)', (what) => {
  const say = (more: Partial<Account> = {}, part: Partial<Protected> = {}) =>
    show({ accounts: some(account({ next: foreign, restsUntil: foreign.until, ...more })), ...part }, what);
  it.each([
    ['still waits', 0],
    ['can take it now', 6 * DAY * 1000],
  ])('is named as somebody else’s when it %s, with the way that overrules it', async (_, now) => {
    const said = await say({ now });
    expect(said).not.toContain('It is yours again');
    expect(said).not.toContain('Your new key can take over');
    expect(said).toContain('This claim isn’t yours');
    expect(said).toContain('0x9999…9999');
    expect(said).toContain('unless 4 friends sign');
    expect(said).toContain('Create new main key');
  });
  it('is overruled by enough friends, also where the page began with a lost key', async () => {
    const ask = vi.fn(async () => request);
    await say({}, { key: is({ address: '0xnew', copied: false, made: 0 }), ask });
    await act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === 'Ask my friends')!.click());
    expect(ask).toHaveBeenCalledWith('0xacc', 'taken');
  });
  it('is stopped by the main key where that is here, and by nothing else where friends can’t overrule', async () => {
    expect(await say({ key: 'main' })).toContain('Stop it with my main key');
    const last = await say({ overrule: 0 });
    expect(last).toContain('only that key can stop it');
    expect(last).not.toContain('Create new main key');
    expect(last).toContain('Connect main key');
  });
  it('is theirs when it is their key', async () => {
    const said = await say(
      { now: foreign.from, key: 'next', next: { ...foreign, yours: true } },
      { key: is({ address: other, copied: false, made: 0 }) },
    );
    expect(said).toContain('It is yours again');
    expect(said).not.toContain('isn’t yours');
  });
  // Catches: an heir who is gone after a rescue, and nobody said so. Filling them in could keep the thief's.
  it('says whom they had named as heir, and names nobody by itself', async () => {
    const said = await say(
      { now: foreign.from, key: 'next', next: { ...foreign, yours: true }, heir: { who: friends[4]!, from: 0, silence: 60, opens: null } },
      { key: is({ address: other, copied: false, made: 0 }) },
    );
    expect(said).toContain('Name them again if that hasn’t changed.');
    expect(said).not.toContain('can claim the account once');
  });
});
// Catches: "2 of 2 signed, 2 minutes" after three friends overruled a thief's claim and it takes three (walk of 31 Dec 2026).
it('goes by the numbers of a stolen key once their own claim overruled another', async () => {
  const mine = { ...foreign, yours: true },
    say = (overrules: boolean) => show({ accounts: some(account({ now: 0, next: { ...mine, overrules } })) }, 'key lost');
  expect(await say(true)).toContain('4 of 4 signed14 days blocked');
  expect(await say(false)).toContain('3 of 3 signed5 days blocked');
});
// Catches: a device without the main key that says the main key stops what it can't stop alone, or that somebody should stop their own friends.
it('says what stops a claim, as it is, where the main key isn’t', async () => {
  const say = (more: Partial<NonNullable<Account['next']>>, stand = 1) =>
    show({ accounts: some(account({ stand, next: { ...foreign, ...more }, everyday: null, heir: null })) }, 'kept money');
  expect(await say({})).toContain(
    'Your main key can stop it. Connect it below if it is on this device. If not, open this page on the device',
  );
  const over = await say({ overrules: true });
  expect(over).not.toContain('Your main key can stop it');
  expect(over).toContain('alone can’t stop it. One friend must also sign for you. Connect it below if it is on this device.');
  expect(await say({ overrules: true }, 2)).toContain('2 friends must also sign');
  for (const overrules of [true, false]) {
    const own = await say({ overrules, yours: true });
    expect(own).toContain('don’t stop it');
    expect(own).not.toContain('stops it');
  }
});
// Catches: an owner in a hurry who doesn't know that a friend could help, one without friends who is told so, and a yes that nobody tells them of.
it('says from when something large goes, and how a friend makes it sooner', async () => {
  const waiting = (more: object = {}): Account['waiting'] => [
      { id: '1', deed: { what: 'main key', to: '0xnew' }, since: 0, from: 7 * DAY * 1000, until: 21 * DAY * 1000, ...more },
    ],
    offer = is(partial<Offer>({ waits: { ...waits, slow: 7 * DAY, agreed: DAY } })),
    say = (more: Partial<Account>) => show({ accounts: some(account({ key: 'main', ...more })), offer }, 'kept money'),
    link = () => [...document.querySelectorAll('button')].some((one) => one.textContent === 'Copy link for a friend');
  expect(await say({ waiting: waiting() })).toContain('If they agree, you can confirm it from');
  expect(link()).toBe(true);
  expect(await say({ waiting: waiting({ agreed: friends[2]!, from: DAY * 1000 }) })).toContain('Friend 3 agreed to it');
  expect(link()).toBe(false);
  for (const nobody of [{ guardians: [] }, { guardians: [friends[0]!], heir: { who: friends[0]!, from: 0, silence: 60, opens: null } }]) {
    expect(await say({ waiting: waiting(), ...nobody })).not.toContain('If they agree');
    expect(link()).toBe(false);
  }
});
// Catches: an heir's claim that the everyday wallet on this device could end, and the page sends them to look for the main key instead.
it('ends the heir’s claim with the everyday wallet where the main key isn’t', async () => {
  const heir = { who: friends[0]!, from: 0, silence: 60, opens: 99 },
    waiting: Account['waiting'] = [{ id: '1', deed: { what: 'main key', to: '0xthief' }, from: 0, until: 99 }],
    offer = is(partial<Offer>({ waits })),
    say = (more: Partial<Account>, of = offer) =>
      show({ accounts: some(account({ key: null, heir, next: null, waiting: [], everydayHere: true, ...more })), offer: of }, 'kept money'),
    ends = () => [...document.querySelectorAll('.k-warn button')].filter((one) => one.textContent?.includes('End the heir’s claim')).length;
  expect(await say({})).not.toContain('Your main key can stop it');
  expect(ends()).toBe(1);
  // What only the main key stops is still said.
  expect(await say({ waiting })).toContain('Your main key can stop it');
  expect(ends()).toBe(1);
  await say({ everydayHere: false });
  expect(ends()).toBe(0);
  await say({}, is(partial<Offer>({ waits, onlySigns: true })));
  expect(ends()).toBe(0);
});
// Catches: somebody who only pays and never uses the main key, and learns from the heir's claim that this no longer counts.
it('says until when the everyday wallet keeps the heir out, and what does after that', async () => {
  const heir = (everydayShows: number | undefined, opens: number | null = null): Account['heir'] => ({
      who: friends[0]!,
      from: 5 * DAY * 1000,
      silence: 60,
      opens,
      ...(everydayShows === undefined ? {} : { everydayShows }),
    }),
    offer = is(partial<Offer>({ waits: { ...waits, key: 365 * DAY } })),
    say = (more: Partial<Account>) =>
      show({ accounts: some(account({ key: 'main', everyday: '0xday', now: 100, ...more })), offer }, 'kept money'),
    ended = 'Your everyday wallet no longer shows that you are active.',
    press = () => [...document.querySelectorAll('button')].some((one) => one.textContent?.includes('I’m active'));
  expect(await say({ heir: heir(100) })).toContain(ended);
  expect(await say({ heir: heir(100) })).toContain('your heir can claim the account from ');
  // A time that is over reads like one that still comes.
  expect(await say({ heir: { ...heir(100)!, from: 99 } })).toContain('your heir can claim the account now.');
  expect(press()).toBe(true);
  expect(await say({ heir: heir(100), key: null })).toContain(ended);
  expect(press()).toBe(false);
  for (const more of [{ heir: heir(101) }, { heir: heir(undefined) }, { heir: heir(100), everyday: null }, { heir: null }])
    expect(await say(more)).not.toContain(ended);
  // Once the heir has asked, the warning above says it, and only what still counts is offered there.
  const ends = () =>
    [...document.querySelectorAll('.k-warn button')].filter((one) => one.textContent?.includes('End the heir’s claim')).length;
  await say({ heir: heir(100, 99_999), key: null, everydayHere: true });
  expect(ends()).toBe(0);
  await say({ heir: heir(101, 99_999), key: null, everydayHere: true });
  expect(ends()).toBe(1);
});
// Catches: a freeze that signs out, so this browser forgets the key; then a warning that sends them to another device, and the button far below it (walk of
// 31 Dec 2026). A stop is never held up by that.
it('offers the key of this device in the warning itself, once', async () => {
  const waiting: Account['waiting'] = [{ id: '1', deed: { what: 'main key', to: '0xthief' }, from: 0, until: 99 }],
    finds = (where: string) =>
      [...document.querySelectorAll(`${where} button`)].filter((one) => one.textContent === 'Connect main key').length;
  for (const key of [null, 'other'] as const) {
    const said = await show({ accounts: some(account({ key, waiting })) }, 'kept money');
    expect([key, finds('.k-warn'), finds('.k-set')]).toEqual([key, 1, 1]);
    expect(said).not.toContain('on another device');
  }
  await show({ accounts: some(account({ key: 'main', waiting })) }, 'kept money');
  expect(finds('.k-warn')).toBe(0);
  // Nothing waits: it stands on the page itself.
  await show({ accounts: some(account()) }, 'kept money');
  expect([finds('.k-warn'), finds('.k-set')]).toEqual([0, 1]);
});
// Catches: "the new key can take the account over, it can now" on the very phone that holds it, which said the key is on another device and led nowhere.
it('goes on from the overview with the new key that their friends named', async () => {
  const go = vi.fn(),
    button = (words: string) => [...document.querySelectorAll('button')].find((one) => one.textContent === words),
    say = (more: Partial<Account>, overrules = false) =>
      show(
        { accounts: some(account({ key: 'next', next: { ...foreign, yours: true, overrules }, restsUntil: foreign.until, ...more })) },
        'kept money',
        go,
      );
  const early = await say({ now: 0 });
  expect(early).toContain('keep this device.');
  expect(early).toContain('new key, on this device');
  expect(button('Recover the account')).toBeUndefined();
  expect(await say({ now: foreign.from })).toContain('can take over the account now');
  await act(async () => button('Recover the account')!.click());
  expect(go).toHaveBeenLastCalledWith({ do: 'key lost', id: '0xacc' });
  await say({ now: foreign.from }, true);
  await act(async () => button('Recover the account')!.click());
  expect(go).toHaveBeenLastCalledWith({ do: 'key taken', id: '0xacc' });
  // The device that doesn't hold it, or holds the old one, is offered nothing of it.
  for (const key of [null, 'main'] as const) {
    await say({ now: foreign.from, key });
    expect(button('Recover the account')).toBeUndefined();
  }
});
// Catches: "$500 a day" by a stolen everyday wallet over an account that has none.
it('shows the bad day of an everyday wallet only where there is one', async () => {
  const names = async (everyday: string | null) => {
    const plug = partial<Plug>({
      protected: partial<Protected>({
        here: is(true),
        offer: is(partial<Offer>({ waits })),
        helps: is([]),
        accounts: some(account({ everyday, heir: null, caps: [] } as Partial<Account>)),
      }),
    });
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <KeptRoom act={{ do: 'kept money' }} shut={vi.fn()} go={vi.fn()} />
        </HouseIs.Provider>,
      ),
    );
    return document.querySelector('.k-ends')!.textContent;
  };
  expect(await names('0xday')).toContain('Your everyday wallet is stolen');
  const none = await names(null);
  expect(none).not.toContain('everyday wallet');
  expect(none).toContain('Your main key is stolen');
});
it('leads from the account to the friends who stop somebody else’s claim', async () => {
  const go = vi.fn();
  await show({ accounts: some(account({ next: foreign, restsUntil: foreign.until, everyday: null, heir: null })) }, 'kept money', go);
  expect(document.body.textContent).toContain('a key we don’t know as yours');
  await act(async () =>
    [...document.querySelectorAll('button')].find((one) => one.textContent?.includes('Ask my friends to stop it'))!.click(),
  );
  expect(go).toHaveBeenCalledWith({ do: 'key taken', id: '0xacc' });
});
// Catches: a request that ran out, and a page that says "after that you ask them again" without anything to press.
it.each(['too late', 'answered'] as const)('asks the friends again once a request is over (%s)', async (over) => {
  const ask = vi.fn(async () => request),
    asked = () => is(partial<Asked>({ letters: 'ABC', signed: friends.slice(0, 3), over })),
    said = await show(
      { accounts: some(account()), mine: is([request]), asked, ask, key: is({ address: '0xnew', copied: false, made: 0 }) },
      'key lost',
    );
  expect(said).toContain('expired');
  expect(said).not.toContain('Submit claim');
  await act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === 'Ask them again')!.click());
  expect(ask).toHaveBeenCalledWith('0xacc', 'lost');
});
// Catches: "Your new key can take over now" while nobody has read yet who signed.
it('says that it is still reading who has signed', async () => {
  const said = await show({ accounts: some(account()), mine: is([request]), asked: () => still({ is: 'loading' as const }) }, 'key lost');
  expect(said).toContain('Reading who has signed');
  expect(said).not.toContain('Your new key can take over');
});
describe('whom one helps', () => {
  const address = `0x${'e'.repeat(40)}`,
    friend = (more: Partial<Account>, as: { guardian: boolean; heir: boolean; may?: readonly Allowance[] }) =>
      is([{ may: [], ...as, who: { address, name: 'Nora' }, account: account({ address, ...more }) }]),
    heir = { who: friends[0]!, from: 100, silence: 60, opens: null };
  it('opens from the link of a friend and first asks whose it is', async () => {
    const at = pageAt(visitAt(new URL(linkHelp(address))));
    expect(at).toEqual({ k: 'account', act: { do: 'helped', id: address } });
    expect(await show({ helps: is([]) }, 'helped', vi.fn(), address)).toContain('Someone named you');
    const said = await show({ helps: friend({}, { guardian: true, heir: false }) }, 'helped', vi.fn(), address);
    expect(said).toContain('Nora');
    expect(said).toContain(address);
  });
  // Catches: an account that somebody else put onto their list, that names nobody of theirs, and no way to be rid of it.
  it('says of one that is only on their list that nobody knows it as theirs, and takes it off when they say it twice', async () => {
    const drop = vi.fn(async () => true as const),
      only = { guardian: false, heir: false },
      press = (says: string) => act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === says)!.click());
    // Whatever goes on there is none of their business.
    const said = await show({ helps: friend({ now: 9, heir: { ...heir, opens: 1 } }, only), drop }, 'helped');
    expect(said).toContain('Any allowance or role as friend or heir has ended');
    expect(said).not.toMatch(/one press|you help|you are the heir|Claim account/);
    await press('Remove from my list');
    expect(drop).not.toHaveBeenCalled();
    await press('Confirm removal');
    expect(drop).toHaveBeenCalledExactlyOnceWith(address);
    // A friend can stop helping too.
    expect(await show({ helps: friend({}, { guardian: true, heir: false }) }, 'helped')).toMatch(/Remove from my list|Confirm removal/);
  });
  // Catches: an heir who is told that they bring somebody back and sign for a new key. They never can.
  it('tells an heir what an heir does', async () => {
    expect(await show({ helps: is([]) }, 'helped', vi.fn(), address)).toContain('as their heir');
    const quiet = { now: 1, heir: { ...heir, from: 100 } };
    expect(await show({ helps: friend(quiet, { guardian: false, heir: true }) }, 'helped')).not.toContain('you sign for the new one');
    expect(await show({ helps: friend(quiet, { guardian: true, heir: true }) }, 'helped')).toContain('you sign for the new one');
  });
  // Catches: a friend who agrees to a payment without reading where it goes, sooner than it is true, or as the heir who gains by it.
  it('shows a friend what waits, and asks for one yes to exactly that', async () => {
    const to = `0x${'f'.repeat(40)}`,
      one = (more: Partial<Account['waiting'][number]> = {}): Account['waiting'] => [
        {
          id: '0x1',
          deed: { what: 'pay', asset: 'USDC', amount: '12000.5', to: { address: to, name: null } },
          since: 0,
          from: 7 * DAY * 1000,
          until: 21 * DAY * 1000,
          ...more,
        },
      ],
      sent: ProtectedOrder[] = [],
      review = vi.fn(async (order: ProtectedOrder) => {
        sent.push(order);
        return partial<ProtectedReviewed>({ order, signs: 'everyday wallet', waits: null, fee: { asset: 'ETH', amount: '0.01' } });
      }),
      offer = is(partial<Offer>({ waits: { ...waits, slow: 7 * DAY, agreed: DAY } })),
      say = (account_: Partial<Account>, as = { guardian: true, heir: false }) =>
        show({ helps: friend(account_, as), offer, review }, 'helped'),
      asks = () => [...document.querySelectorAll('button')].find((x) => x.textContent === 'I called, and they want this');
    const said = await say({ waiting: one() });
    expect(said).toContain(`Withdraw 12,000.5 USDC to ${to}`);
    expect(said).toContain('That isn’t their everyday wallet');
    expect(said).toContain('If you agree, from');
    await act(async () => asks()!.click());
    expect(sent).toEqual([{ do: 'agree', account: address, id: '0x1' }]);
    const sheet = document.querySelector('.k-what')!.textContent;
    expect(sheet).toContain(to);
    expect(sheet).toContain('They can confirm it from');
    expect(document.body.textContent).toContain('Hold to agree');

    // Theirs by name, so nobody has to compare letters.
    expect(await say({ waiting: one(), everyday: to.toUpperCase().replace('0X', '0x') })).toContain('That is their everyday wallet');
    for (const [more, as] of [
      [{ waiting: one({ agreed: friends[0]!, from: DAY * 1000 }) }, undefined],
      [{ waiting: one(), now: 7 * DAY * 1000 }, undefined],
      [{ waiting: one(), restsUntil: 5 }, undefined],
      [
        { waiting: one(), heir: { ...heir, who: friends[1]! } },
        { guardian: true, heir: true },
      ],
      [{ waiting: one() }, { guardian: false, heir: true }],
    ] as const) {
      const now = await say(more as Partial<Account>, as);
      expect(asks()).toBeUndefined();
      expect(now).not.toContain('If you agree');
      if (as?.guardian) expect(now).toContain('only another friend can agree');
    }
    expect(await say({ waiting: one({ agreed: friends[0]!, from: DAY * 1000 }) })).toContain('Friend 1 agreed to it');
  });
  // Catches: a friend who signed nothing and never hears that others claimed the account.
  it('says when a new key was named', async () => {
    const next = { key: '0xnew', by: 'guardians' as const, from: 5, until: 99, overrules: false, yours: false };
    expect(await show({ helps: friend({ next }, { guardian: true, heir: false }) }, 'helped')).toContain('A new key was named for Nora');
  });
  it('lets only the heir ask, and only after the silence', async () => {
    const say = (now: number, is_: boolean, opens: number | null = null) =>
      show({ helps: friend({ now, heir: { ...heir, opens } }, { guardian: true, heir: is_ }) }, 'helped');
    expect(await say(50, true)).not.toContain('Claim account');
    expect(await say(100, false)).not.toContain('Claim account');
    expect(await say(100, true)).toContain('Claim account');
    expect(await say(150, true, 200)).not.toContain('Hold to take over');
    expect(await say(200, true, 200)).toContain('will own this account');
    // Another friend, who may know that they are only on a long journey.
    expect(await say(150, false, 200)).toContain('The heir of Nora claimed the account');
  });
  // Catches: a friend who opens the link that is meant for somebody else, says it is theirs, and hears nothing.
  it('says to a friend that the page of the bad day isn’t for them', async () => {
    const said = await show({ accounts: is([]), helps: friend({}, { guardian: true, heir: false }) }, 'key lost', vi.fn(), address);
    expect(said).toContain('This is the account of Nora, whom you help');
    // One that is only on their list, because nobody knows it as theirs, can be the very one that they lost the key of.
    const own = await show({ accounts: is([]), helps: friend({}, { guardian: false, heir: false }) }, 'key lost', vi.fn(), address);
    expect(own).toContain('This is the account from your link');
    expect(own).not.toContain('whom you help');
    expect([...document.querySelectorAll('button')].find((one) => one.textContent === 'Continue')?.disabled).toBe(false);
  });
  // Catches: an heir who presses through to a wait that leads nowhere, and an owner who believes that theirs can ask today (31 Dec 2026).
  it('says to the heir and to whoever names one that asking comes later, and offers no button for it', async () => {
    const LATER = { refused: 'x', words: 'It comes later, TEST.' },
      offer = is(partial<Offer>({ waits, heirLater: LATER, dollar: 'USDC', everyday: '0xday', everydayHere: true })),
      as = { guardian: true, heir: true };
    for (const [now, opens] of [
      [50, null],
      [100, null],
      [150, 200],
      [200, 200],
    ] as const) {
      const said = await show({ helps: friend({ now, heir: { ...heir, opens } }, as), offer }, 'helped');
      expect(said).toContain(LATER.words);
      expect(said).not.toMatch(/Claim account|You can claim the account from|You can take it from|will own this account/);
    }
    const draft = is({ aDay: '200', guardians: friends, heir: friends[0]! }),
      key = is({ address: '0xkey', copied: false, made: 0 }),
      names = await show({ accounts: is([]), key, draft, offer }, 'protect');
    expect(names).toContain('Heirs can’t request an account yet');
    expect(names).not.toContain('can claim the account once');
    expect(await show({ accounts: is([]), key, draft }, 'protect')).toContain('can claim the account once');
  });
  it('goes on to the money once the heir has it', async () => {
    const go = vi.fn();
    await show({ accounts: is([]), helps: friend({ heir: { ...heir, opens: 1 }, now: 2 }, { guardian: false, heir: true }) }, 'helped', go);
    expect(go).not.toHaveBeenCalled();
    await show({ accounts: some(account({ address, key: 'wallet' })), helps: is([]) }, 'helped', go);
    expect(go).toHaveBeenCalledWith({ do: 'kept money', id: address });
  });
});

describe('several accounts', () => {
  const [mine, hers] = [`0x${'a'.repeat(40)}`, `0x${'b'.repeat(40)}`],
    all = (more: Partial<Account> = {}) =>
      some(account({ address: mine, inside: '1000' }), account({ address: hers, name: 'Nora', inside: '4500', ...more }));
  // Catches: a page that shows one account and gives its orders to another, or a link that opens the wrong one.
  it('opens the one that is named and shows which it is', async () => {
    const said = await show({ accounts: all() }, 'kept money', vi.fn(), hers);
    expect(document.querySelector('.k-now h1')?.textContent).toBe('$4,500');
    expect(document.querySelector('.k-which .on')?.textContent).toContain('Nora');
    expect(said).toContain('$1,000');
    await act(async () => document.querySelector<HTMLButtonElement>('.k-which button')!.click());
    expect(document.querySelector('.k-now h1')?.textContent).toBe('$1,000');
  });
  // Catches: an heir who goes from their own account to the inherited one, and sets the limit of their own.
  it.each([
    ['laptop', KeptRoom],
    ['phone', KeptSheet],
  ])('is about the account its address names, on every page anew (%s)', async (_, Page) => {
    const plug = partial<Plug>({
        protected: partial<Protected>({
          here: is(true),
          offer: is(partial<Offer>({ waits })),
          accounts: all({ key: 'wallet' }),
          key: is(null),
          mine: is([]),
        }),
      }),
      open = (id?: string) =>
        act(async () =>
          root.render(
            <HouseIs.Provider value={partial<House>({ plug })}>
              <Page act={{ do: 'kept money', ...(id ? { id } : {}) }} shut={vi.fn()} go={vi.fn()} />
            </HouseIs.Provider>,
          ),
        ),
      on = () => document.querySelector('.k-now h1')?.textContent;
    await open(mine);
    expect(on()).toBe('$1,000');
    await open(hers);
    expect(on()).toBe('$4,500');
    await act(async () => document.querySelector<HTMLButtonElement>('.k-which button')!.click());
    expect(on()).toBe('$1,000');
    await open(mine);
    await open(hers);
    expect(on()).toBe('$4,500');
  });
  // Catches: a list that sorts itself anew while somebody types, so that the other account slips under what they typed.
  it('stays with the one that stands there when the list changes its order', async () => {
    const [a, b] = [account({ address: mine, inside: '1000' }), account({ address: hers, name: 'Nora', inside: '4500' })];
    await show({ accounts: some(a, b) }, 'kept money');
    expect(document.querySelector('.k-now h1')?.textContent).toBe('$1,000');
    await show({ accounts: some(b, a) }, 'kept money');
    expect(document.querySelector('.k-now h1')?.textContent).toBe('$1,000');
  });
  // Catches: a review that says "it counts at once" and neither for which account nor what.
  it('says at every order which account it is for and what happens to it', async () => {
    const review = vi.fn(async (order: ProtectedOrder) =>
      partial<ProtectedReviewed>({
        order,
        signs: 'everyday wallet',
        fee: { asset: 'ETH', amount: '0.1' },
        gift: null,
        means: null,
        waits: null,
      }),
    );
    await show({ accounts: all({ key: 'wallet', everyday: `0x${'d'.repeat(40)}` }), review }, 'kept money', vi.fn(), hers);
    const button = (words: string) => [...document.querySelectorAll('button')].find((one) => one.textContent?.includes(words))!;
    await act(async () => button('Everyday wallet').click());
    await act(async () => button('Switch it off').click());
    expect(review).toHaveBeenCalledWith({ do: 'everyday', account: hers, wallet: null });
    const said = document.querySelector('.k-order .k-what')?.textContent;
    expect(said).toContain('Nora, 0xbbbb…bbbb');
    expect(said).toContain('Everyday wallet: none');
  });
  // Catches: an allowance that somebody confirms without its end or its shops, and one that nobody can find again to end it.
  it('gives an allowance with every term said before it is signed, and lists it with a way to end it', async () => {
    const review = vi.fn(async (order: ProtectedOrder) =>
        partial<ProtectedReviewed>({
          order,
          signs: 'main key',
          fee: { asset: 'ETH', amount: '0.1' },
          gift: null,
          means: null,
          waits: null,
        }),
      ),
      shop = { address: `0x${'5'.repeat(40)}`, name: 'Bakery' },
      until = new Date(2027, 1, 3, 23, 59, 59).getTime(),
      one: Allowance = { who: shop, asset: 'USDC', aDay: '20', total: '600', left: '20', until, only: [shop] },
      coins = [partial<Account['coins'][number]>({ asset: 'USDC', aDay: '200', left: '200', caps: [] })],
      button = (words: string) => [...document.querySelectorAll('button')].find((x) => x.textContent?.includes(words))!,
      offer = is(partial<Offer>({ waits, dollar: 'USDC' })),
      open = async (allowances: Account['allowances'], more: Partial<Account> = {}) => {
        await show({ accounts: all({ key: 'main', allowances, coins, ...more }), review, offer }, 'kept money', vi.fn(), hers);
        if (!document.querySelector('.k-in')) await act(async () => button('Allowances').click());
        return document.querySelector('.k-in')!.textContent!;
      };
    const listed = await open([one]);
    expect(listed).toContain('20 USDC a day, 600 USDC left in total, until 3 February 2027. Only to Bakery.');
    expect(listed).toContain('withdraw at most $200 a day');
    await act(async () => button('End it').click());
    expect(review).toHaveBeenCalledWith({ do: 'end allowance', account: hers, who: shop, asset: 'USDC' });
    // What ran out takes nothing, and the row says none.
    await open([one], { now: until + 1 });
    expect(button('Allowances').textContent).toContain('none');
    expect(await open(null)).toContain('can’t be read right now');
    const order: ProtectedOrder = {
      do: 'allow',
      account: hers,
      who: shop,
      asset: 'USDC',
      aDay: '20',
      total: '600',
      until,
      only: [friends[0]!],
    };
    const words = orderWords(order, null, null);
    // Somebody gets a right of their own here, so all of their address is read before it is signed.
    for (const part of [
      `Bakery ${shop.address}`,
      '20 USDC a day',
      '600 USDC in total',
      '3 February 2027',
      `${friends[0]!.name!} ${friends[0]!.address}`,
    ])
      expect(words).toContain(part);
    expect(orderWords({ ...order, only: [] }, null, null)).toContain('To any address');
  });
  // Catches: a thief's change that reads shorter when it is finished than it was when it was asked for: one friend is enough, all of it to one address.
  it.each([
    [{ what: 'limit' as const, asset: 'USDC', aDay: '900', perPayee: '800' }, ['Daily limit: 900 USDC', 'To one address: 800 USDC']],
    [
      { what: 'guardians' as const, guardians: friends.slice(0, 2), need: 1, overrule: 2 },
      ['0x1111…1111', '1 recover the account', '2 overrule a stolen key'],
    ],
    [{ what: 'heir' as const, heir: friends[0]!, silence: 180 * DAY }, ['0x1111…1111', '180 days']],
    [{ what: 'pay' as const, asset: 'USDC', amount: '7', to: friends[0]! }, [friends[0]!.address]],
    [{ what: 'cap' as const, asset: 'USDC', aDay: '7', payee: friends[0]! }, ['Daily limit to Friend 1', ': 7 USDC', '0x1111…1111']],
  ])('says all that is signed when what waited is finished: %o', async (deed, words) => {
    const review = vi.fn(async (order: ProtectedOrder) =>
      partial<ProtectedReviewed>({ order, signs: 'main key', fee: { asset: 'ETH', amount: '0.1' }, gift: null, means: null, waits: null }),
    );
    await show(
      { accounts: all({ key: 'main', now: 50, waiting: [{ id: '0x1', deed, from: 9, until: 99 }] }), review },
      'kept money',
      vi.fn(),
      hers,
    );
    await act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent?.startsWith('Confirm '))!.click());
    const said = document.querySelector('.k-order .k-what')?.textContent;
    for (const word of words) expect(said).toContain(word);
    expect(said).not.toContain('comes later');
    // As long as no heir can ask, the same with that beside it, and nothing left out.
    const offer = is(partial<Offer>({ waits, heirLater: { refused: 'x', words: 'TEST' } }));
    await show(
      { accounts: all({ key: 'main', now: 50, waiting: [{ id: '0x1', deed, from: 9, until: 99 }] }), review, offer },
      'kept money',
      vi.fn(),
      hers,
    );
    const later = document.querySelector('.k-order .k-what')?.textContent;
    for (const word of words) expect(later).toContain(word);
    expect(later?.includes('Heirs can’t request an account yet')).toBe(deed.what === 'heir');
  });
  // Catches: "your main key asked for it", told to somebody who inherited the account with a wallet and has no main key.
  it.each([
    ['wallet', 'Requested by your wallet'],
    ['main', 'Requested by your main key'],
  ] as const)('says who asked for what waits, with a %s that owns it', async (key, words) => {
    const deed = { what: 'cap' as const, asset: 'USDC', aDay: '9', payee: friends[0]! };
    for (const now of [5, 50]) {
      const said = await show(
        { accounts: all({ key, now, waiting: [{ id: '0x1', deed, from: 9, until: 99 }] }) },
        'kept money',
        vi.fn(),
        hers,
      );
      expect(said).toContain(words);
    }
  });
  // Catches: somebody whose payment gives way to their stop, and who never hears of it.
  it.each([true, undefined])('says before a stop whether it takes the place of something they confirmed: %s', async (instead) => {
    const review = vi.fn(async (order: ProtectedOrder) =>
        partial<ProtectedReviewed>({
          order,
          signs: 'main key',
          fee: { asset: 'ETH', amount: '0.1' },
          gift: null,
          means: null,
          waits: null,
          ...(instead ? { instead } : {}),
        }),
      ),
      deed = { what: 'pay' as const, asset: 'USDC', amount: '7', to: friends[0]! };
    await show(
      { accounts: all({ key: 'main', now: 5, waiting: [{ id: '0x1', deed, from: 9, until: 99 }] }), review },
      'kept money',
      vi.fn(),
      hers,
    );
    await act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === 'Stop it')!.click());
    expect(document.querySelector('.k-order .k-what')).not.toBeNull();
    expect(document.body.textContent.includes('This replaces it.')).toBe(instead === true);
  });
  // Catches: somebody who confirms an old request in their wallet beside the new one, and pays twice.
  it.each([true, undefined])('says that an earlier request can still be open in the wallet they brought: %s', async (open) => {
    const review = vi.fn(async (order: ProtectedOrder) =>
        partial<ProtectedReviewed>({
          order,
          signs: 'everyday wallet',
          fee: { asset: 'ETH', amount: '0.1' },
          gift: null,
          means: null,
          waits: null,
          ...(open ? { open } : {}),
        }),
      ),
      deed = { what: 'pay' as const, asset: 'USDC', amount: '7', to: friends[0]! };
    await show(
      { accounts: all({ key: 'main', now: 5, waiting: [{ id: '0x1', deed, from: 9, until: 99 }] }), review },
      'kept money',
      vi.fn(),
      hers,
    );
    await act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === 'Stop it')!.click());
    expect(document.querySelector('.k-order .k-what')).not.toBeNull();
    expect(document.body.textContent.includes('Reject it there first, or both can go through.')).toBe(open === true);
  });
  // Catches: "it counts after the wait" beside a limit that counts by now.
  it('says that something was asked for only while it waits', async () => {
    const id = { id: '0x1', deed: { what: 'unknown' as const }, from: 90, until: 99 },
      now = { waits: 60 as number | null },
      review = vi.fn(async (order: ProtectedOrder) =>
        partial<ProtectedReviewed>({
          order,
          signs: 'main key',
          fee: { asset: 'ETH', amount: '0.1' },
          gift: null,
          means: null,
          waits: now.waits,
        }),
      ),
      send = vi.fn(async () => ({ result: 'done' as const, words: 'Asked for.', tx: '0x1' })),
      order = { do: 'heir' as const, account: hers, heir: null, silence: 0 },
      draw = async (waiting: Account['waiting']) => {
        const plug = partial<Plug>({
          protected: partial<Protected>({ accounts: all({ waiting }), review, send }),
        });
        await act(async () =>
          root.render(
            <HouseIs.Provider value={partial<House>({ plug })}>
              <Order order={order} hold="Hold" phone={false} />
            </HouseIs.Provider>,
          ),
        );
        return document.body.textContent;
      },
      press = () => act(async () => document.querySelector<HTMLButtonElement>('button')!.click()),
      hold = async (): Promise<void> => {
        await act(async () =>
          document.querySelector('button')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
        );
        await vi.waitFor(() => expect(document.body.textContent).toContain('Asked for.'), 5_000);
      };
    await draw([]);
    await press();
    await hold();
    expect(await draw([id])).toContain('Asked for.');
    expect(await draw([])).not.toContain('Asked for.');
    // One that counts at once keeps its word, whatever else ends.
    now.waits = null;
    await draw([id]);
    await press();
    await hold();
    expect(await draw([])).toContain('Asked for.');
  });
  // Catches: money that has no way out once the stolen wallet is switched off, and a switch for a wallet that isn't there.
  it('asks where it goes while no everyday wallet is named, and never offers one by itself', async () => {
    const review = vi.fn(async (order: ProtectedOrder) =>
        partial<ProtectedReviewed>({
          order,
          signs: 'main key',
          fee: { asset: 'ETH', amount: '0.1' },
          gift: null,
          means: null,
          waits: null,
        }),
      ),
      to = `0x${'e'.repeat(40)}`,
      button = (words: string) => [...document.querySelectorAll('button')].find((one) => one.textContent?.includes(words))!,
      type = (label: string, text: string) =>
        act(async () => {
          const field = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
          field.dispatchEvent(new Event('input', { bubbles: true }));
        });
    await show({ accounts: all({ key: 'main', everyday: null }), review }, 'kept money', vi.fn(), hers);
    await act(async () => button('Everyday wallet').click());
    expect(document.querySelector('.k-in')!.textContent).toContain('No everyday wallet');
    expect(document.querySelector('.k-in')!.textContent).not.toMatch(/stolen\?|Switch it off/);
    await act(async () => button('Withdraw').click());
    expect(document.querySelector('.k-in')!.textContent).toContain('Enter the receiving wallet');
    expect(document.querySelector('.k-in')!.textContent).not.toContain('To your');
    await type('Amount', '1');
    const send = () => document.querySelector<HTMLButtonElement>('.k-in .k-order button, .k-in button')!;
    await act(async () => send().click());
    expect(review).not.toHaveBeenCalled();
    await type('Address of the receiving wallet', to);
    await act(async () => send().click());
    expect(review).toHaveBeenCalledWith(expect.objectContaining({ do: 'pay', account: hers, amount: '1', to }));
  });
  // Catches: a payment the page offers at once and the main key then refuses, and one that would go out by two keys.
  it('lets the main key ask for a payment while the everyday wallet can’t send it, and says so first', async () => {
    const review = vi.fn(async (order: ProtectedOrder) =>
        partial<ProtectedReviewed>({
          order,
          signs: 'main key',
          fee: { asset: 'ETH', amount: '0.1' },
          gift: null,
          means: null,
          waits: null,
        }),
      ),
      coins = [{ asset: 'USDC', holds: '1000', worth: '1000', left: '500', aDay: '500', perPayee: '500', caps: [] }],
      own = { key: 'main', everyday: '0xday', coins } as const,
      button = (words: string) => [...document.querySelectorAll('button')].find((one) => one.textContent?.includes(words))!,
      press = async (more: Partial<Account>, onlySigns: true | null, much: string) => {
        const offer = is(
          partial<Offer>({
            waits,
            assets: ['USDC'],
            dollar: 'USDC',
            everyday: '0xday',
            everydayHere: true,
            ...(onlySigns ? { onlySigns } : {}),
          }),
        );
        await act(async () => root.render(<i />));
        await show({ accounts: all({ ...own, ...more }), offer, review }, 'kept money', vi.fn(), hers);
        await act(async () => button('Withdraw').click());
        await act(async () => {
          const field = document.querySelector<HTMLInputElement>('input[aria-label="Amount"]')!;
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, much);
          field.dispatchEvent(new Event('input', { bubbles: true }));
        });
        const said = document.querySelector('.k-in')!.textContent;
        await act(async () => document.querySelector<HTMLButtonElement>('.k-in .k-order button, .k-in button')!.click());
        return { said, slowly: (review.mock.lastCall?.[0] as { slowly?: true } | undefined)?.slowly };
      };
    const closed = await press({ everydayHere: false }, null, '1');
    expect(closed).toMatchObject({ slowly: true });
    expect(closed.said).toContain('isn’t open here. Your main key requests it');
    const signsOnly = await press({ everydayHere: true }, true, '2');
    expect(signsOnly).toMatchObject({ slowly: true });
    expect(signsOnly.said).toContain('can’t send this yet. Your main key requests it');
    expect((await press({ everydayHere: true }, null, '3')).slowly).toBeUndefined();
    expect(await press({ everydayHere: true }, null, '600')).toMatchObject({ slowly: true });
  });
  // Catches: "Hold to send it back" for a cent more than may leave today, with the reason under the button (the beta, 1 Jan 2027).
  it('says above the press that it is more than today’s limit, and names the press for what it does', async () => {
    const review = vi.fn(async (order: ProtectedOrder) =>
        partial<ProtectedReviewed>({
          order,
          signs: 'slowly' in order ? 'main key' : 'everyday wallet',
          fee: { asset: 'ETH', amount: '0.1' },
          gift: null,
          means: null,
          waits: 'slowly' in order ? 60 : null,
        }),
      ),
      coins = [{ asset: 'USDC', holds: '280', worth: '280', left: '180', aDay: '200', perPayee: '200', caps: [] }],
      offer = is(partial<Offer>({ waits: { ...waits, slow: 60 }, dollar: 'USDC', everyday: '0xday', everydayHere: true })),
      page = async (key: Account['key'], much: string, more: Partial<Account> = {}) => {
        await act(async () => root.render(<i />));
        const one = all({ key, everyday: '0xday', everydayHere: true, coins, ...more });
        await show({ accounts: one, offer, review }, 'kept money', vi.fn(), hers);
        await act(async () =>
          [...document.querySelectorAll<HTMLButtonElement>('.k-list .y-row')].find((x) => x.textContent!.startsWith('Withdraw'))!.click(),
        );
        await act(async () => {
          const field = document.querySelector<HTMLInputElement>('input[aria-label="Amount"]')!;
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, much);
          field.dispatchEvent(new Event('input', { bubbles: true }));
        });
        const press = document.querySelector<HTMLButtonElement>('.k-in .k-order button')!,
          before = document.querySelector('.k-in')!.textContent!,
          off = press.disabled || press.getAttribute('aria-disabled') === 'true';
        if (!off) await act(async () => press.click());
        return { before, off, reviewed: document.querySelector('.k-in')!.textContent! };
      };
    const over = await page('main', '180.01');
    expect(over.before).toMatch(
      /^Above today’s limit\. Your main key requests it\. Available in 1 minute, then you confirm it here\.Review$/,
    );
    expect(over.reviewed).toContain('AvailableIn 1 minute');
    expect(over.reviewed).toMatch(/Hold to request withdrawal$/);
    const within = await page('main', '180');
    expect(within.before).not.toContain('Above today’s limit.');
    expect(within.reviewed).toContain('AvailableImmediately');
    expect(within.reviewed).toMatch(/Hold to withdraw$/);
    // Without the main key nobody here can ask for it, and that is said before the press instead of after it.
    const without = await page(null, '180.01');
    expect(without).toMatchObject({ off: true });
    expect(without.before).toContain('Above today’s limit. Your main key must request it. Connect it above');
    expect((await page(null, '180')).off).toBe(false);
    // While nothing leaves at all the limit isn't the reason.
    expect((await page(null, '180.01', { restsUntil: 99 })).before).not.toContain('Above today’s limit.');
  });
  // Catches: a second coin offered for a daily limit, or an older account with two of them that says nothing.
  it('offers the daily limit for the coin that has it, and says where an older account has two', async () => {
    const coin = (asset: string, aDay: string) => ({ asset, holds: '9', worth: '9', left: aDay, aDay, perPayee: aDay, caps: [] }),
      offer = is(partial<Offer>({ waits, dollar: 'USDC', everyday: '0xday', everydayHere: true })),
      page = async (row: string, ...coins: ReturnType<typeof coin>[]) => {
        await act(async () => root.render(<i />));
        const said = await show(
          { accounts: all({ key: 'main', everyday: '0xday', everydayHere: true, coins }), offer },
          'kept money',
          vi.fn(),
          hers,
        );
        await act(async () =>
          [...document.querySelectorAll<HTMLButtonElement>('.k-list .y-row')].find((x) => x.textContent!.startsWith(row))!.click(),
        );
        const choice = [...document.querySelectorAll('.k-in select option')].map((one) => one.textContent);
        return { said, choice, field: document.querySelector<HTMLInputElement>('.k-in input')!.placeholder };
      },
      two = 'coins have a daily limit';
    expect(await page('Daily limit', coin('USDC', '200'), coin('ETH', '0'))).toMatchObject({
      choice: [],
      field: 'New daily limit, now 200',
    });
    // Where only another coin has one, that one is shown.
    expect(await page('Daily limit', coin('USDC', '0'), coin('ETH', '2'))).toMatchObject({ choice: [], field: 'New daily limit, now 2' });
    expect((await page('Daily limit', coin('USDC', '0'), coin('ETH', '0'))).field).toBe('New daily limit, now 0');
    const older = await page('Daily limit', coin('USDC', '200'), coin('ETH', '2'));
    expect(older.choice).toEqual(['USDC', 'ETH']);
    expect(older.said).toContain(`2 ${two}: USDC, ETH.`);
    // Whatever is in there can be withdrawn, with a limit or not.
    const all_ = await page('Withdraw', coin('USDC', '200'), coin('ETH', '0'));
    expect(all_.choice).toEqual(['USDC', 'ETH']);
    expect(all_.said).not.toContain(two);
  });
  it('never answers for one it doesn’t know with another one', async () => {
    const said = await show({ accounts: all() }, 'key lost', vi.fn(), `0x${'c'.repeat(40)}`);
    expect(said).toContain('the account from your link');
    expect(said).not.toContain('friends must sign');
  });
  // Catches: a second account that waits to be taken over, or that somebody is taking, behind the first one's quiet page.
  it('says beside the first one that something waits at the other', async () => {
    const waiting = [{ id: '0x1', deed: { what: 'unknown' as const }, from: 9, until: 99 }];
    await show({ accounts: all({ waiting }) }, 'kept money');
    expect(document.querySelector('.k-which')?.textContent).toContain('pending request');
  });
  // Catches: a warning pressed on a phone, which names no account, that opens the quiet one while a thief waits at the other.
  it('opens the one that something was asked of when nothing is named', async () => {
    const waiting = [{ id: '0x1', deed: { what: 'unknown' as const }, from: 9, until: 99 }];
    await show({ accounts: all({ waiting, key: 'main' }) }, 'protect');
    expect(document.querySelector('.k-which .on')?.textContent).toContain('Nora');
    expect(document.querySelector('.k-warn')?.textContent).toContain('Stop it');
  });
  // Catches: somebody who brings back one account and leaves the other one to whoever has the same key.
  it('says on the bad day which other accounts that key holds', async () => {
    expect(await show({ accounts: all() }, 'key taken', vi.fn(), mine)).toContain('That key also controls Nora');
    expect(await show({ accounts: all({ owner: '0xher' }) }, 'key taken', vi.fn(), mine)).not.toContain('That key also controls');
    expect(await show({ accounts: all() }, 'key taken', vi.fn(), hers)).toContain('That key also controls your account');
  });
  it('hands over every account the old phone holds', async () => {
    await show({ accounts: all({ key: 'main', heir: null }) }, 'hand over', vi.fn(), `0x${'d'.repeat(40)}`);
    expect(document.querySelectorAll('.k-part')).toHaveLength(1);
    await show(
      {
        accounts: some(
          account({ address: mine, key: 'main', heir: null }),
          account({ address: hers, name: 'Nora', key: 'main', heir: null }),
        ),
      },
      'hand over',
      vi.fn(),
      `0x${'d'.repeat(40)}`,
    );
    expect(document.querySelectorAll('.k-part')).toHaveLength(2);
  });
});

// Catches: "Main key: not in this browser" beside "My main key is on this device" (the beta, 1 Jan 2027).
it('says one thing about a main key that this browser doesn’t know, and offers to connect it', async () => {
  for (const key of [null, 'other'] as const) {
    await show({ accounts: some(account({ key })) }, 'kept money');
    const row = [...document.querySelectorAll('.k-list .y-row')].find((one) => one.textContent!.startsWith('Main key'))!;
    expect(row.textContent).toBe('Main keynot connected');
    expect([...document.querySelectorAll('button')].filter((one) => one.textContent === 'Connect main key')).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/main key is on this device/i);
  }
  // Where it is, the same press is about the key of another account, and says so.
  const here = await show({ accounts: some(account({ key: 'main' })) }, 'kept money');
  expect(here).toContain('Main keyon this device');
  expect(here).toContain('Connect another main key');
  expect(here).not.toContain('Connect main key');
});
// Catches: somebody with two friends who made a key first and then stands before a form that never goes on (the beta, 1 Jan 2027).
// And three friends, all told that one of them can be away: with a stolen key all three are needed (1 Jan 2027).
it('asks for five friends at the start, and says what they do for a lost key and for a stolen one', async () => {
  const three = 'At least three, five recommended. Key lost: 3 of 5 must sign. Key stolen: 4 of 5, so one can be unavailable.',
    offer = is(partial<Offer>({ waits, dollar: 'USDC', everyday: '0xday', everydayHere: true, byName: true }));
  const start = await show({ accounts: some(), offer, draft: is(null) }, 'protect');
  expect(start.indexOf(three)).toBeGreaterThan(0);
  expect(start.indexOf(three)).toBeLessThan(start.indexOf('Create main key'));
  const plug = partial<Plug>({ protected: partial<Protected>({ here: is(true), offer, key: is(null), mine: is([]), accounts: some() }) });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <KeptRoom act={{ do: 'protect' }} shut={vi.fn()} go={vi.fn()} />
      </HouseIs.Provider>,
    ),
  );
  expect(document.querySelector('.k-try .k-say')!.textContent).toContain(
    'Key lost: 3 of 5 must sign. Key stolen: 4 of 5, so one can be unavailable.',
  );
  const key = is({ address: '0xkey', copied: false, made: 0 }),
    form = async (many: number): Promise<string> => {
      await act(async () => root.render(<i />));
      return show({ accounts: some(), offer, key, draft: is({ aDay: '200', guardians: friends.slice(0, many), heir: null }) }, 'protect');
    };
  expect(await form(2)).toContain(`2 named, at least 3${three}`);
  const enough = await form(3);
  expect(enough).toContain('2 of 3 must sign');
  expect(enough).not.toContain(three);
  // Catches: three or four friends, and nobody says that two of them are enough against somebody who doesn't look.
  const two = 'Any two of them can take over the account unless you stop them within';
  for (const many of [3, 4]) expect(await form(many)).toContain(two);
  expect(await form(5)).not.toContain(two);
  const kept = (many: number, need: number) =>
    show({ accounts: some(account({ key: 'main', guardians: friends.slice(0, many), need })), offer }, 'kept money');
  expect(await kept(3, 2)).toContain(`3 friends on this account. ${two}`);
  expect(await kept(5, 3)).not.toContain(two);
});

describe('friends by name', () => {
  const key = is({ address: '0xkey', copied: false, made: 0 }),
    offer = is(partial<Offer>({ waits, byName: true, assets: [], dollar: 'USDC' })),
    ana = { address: `0x${'a'.repeat(40)}`, name: '@ana' },
    typeName = async (text: string): Promise<string> => {
      const field = document.querySelector<HTMLInputElement>('.k-add input')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => document.querySelector<HTMLButtonElement>('.k-add button')!.click());
      return document.querySelector('.k-friends')?.textContent ?? '';
    };
  it('adds the one a name leads to, with the address beside it, and each once', async () => {
    const find = vi.fn(async () => ({ who: ana, odd: null }));
    await show({ accounts: is([]), key, offer, find, draft: is(null), keep: vi.fn() }, 'protect');
    const said = await typeName('@ana');
    expect(find).toHaveBeenCalledWith('@ana');
    expect(said).toContain('@ana0xaaaa…aaaa');
    expect(await typeName('ana')).toContain('is already listed');
    expect(document.querySelectorAll('.k-friends .k-off')).toHaveLength(1);
  });
  // Catches: a name that somebody else has now, taken for the friend it was.
  it('adds nobody under a name that is odd before the person said yes', async () => {
    const find = async () => ({ who: ana, odd: 'It belongs to somebody else.' });
    await show({ accounts: is([]), key, offer, find, draft: is(null), keep: vi.fn() }, 'protect');
    expect(await typeName('ana')).toContain('It belongs to somebody else.');
    expect(document.querySelectorAll('.k-off')).toHaveLength(0);
    await act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === 'Add @ana')!.click());
    expect(document.querySelectorAll('.k-off')).toHaveLength(1);
  });

  // Catches: a stranger's wallet that stands in the list as "Mom", because the field with that word was out of sight when they were looked up.
  it('keeps one’s own word for somebody with the address it was typed beside', async () => {
    const find = vi.fn(async (typed: string) => ({
      who: typed.startsWith('0x') ? { address: typed, name: null } : { address: `0x${'e'.repeat(40)}`, name: '@mallory' },
      odd: null,
    }));
    await show({ accounts: is([]), key, offer, find, draft: is(null), keep: vi.fn() }, 'protect');
    const fill = async (at: number, text: string) =>
      act(async () => {
        const field = document.querySelectorAll<HTMLInputElement>('.k-add input:not([hidden])')[at]!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
    await fill(0, `0x${'b'.repeat(40)}`);
    await fill(1, 'Mom');
    const said = await typeName('@mallory');
    expect(said).toContain('@mallory0xeeee…eeee');
    expect(said).not.toContain('Mom');
    // Beside her own address it stays, and it isn't there any more for the next one.
    await fill(0, `0x${'b'.repeat(40)}`);
    await fill(1, 'Mom');
    expect(await typeName(`0x${'b'.repeat(40)}`)).toContain('Mom0xbbbb…bbbb');
    expect(await typeName(`0x${'c'.repeat(40)}`)).toContain('No name0xcccc…cccc');
  });
});

describe('dollars from the wallet into the account', () => {
  const way = partial<Way>({ id: 'out', from: 'wallet', to: 'somebody', asset: 'USDC', most: '900', network: 'Base Sepolia', off: null }),
    offer = partial<Offer>({ waits, dollar: 'USDC' }),
    mine = (more: Partial<Account> = {}) => account({ address: `0x${'9'.repeat(36)}acc1`, network: 'Base Sepolia', key: 'main', ...more }),
    reviewed = (network: string) =>
      Object.assign({} as MoneyReviewed, {
        preview: partial<MoneyReviewed['preview']>({ arrives: '250', way: { ...way, network } }),
        must: [
          { must: 'last four', words: 'Type its last four characters.' },
          { must: 'accept', id: 'contract', words: 'This address is a contract.' },
          { must: 'accept', id: 'terms', words: 'I am not in a region without this service.' },
        ],
      });
  let takesIn: Protected['takesIn'];
  beforeEach(() => void (takesIn = async () => true));
  const open = async (of: Account, network = 'Base Sepolia') => {
    let accept!: () => void;
    const answer = new Promise<void>((resolve) => {
      accept = resolve;
    });
    const review = vi.fn<(draft: MoneyDraft) => Promise<MoneyReviewed>>(async () => reviewed(network)),
      send = vi.fn<Money['send']>(async () => {
        await answer;
        return { result: 'accepted', move: 'm1' };
      }),
      money = partial<Money>({ ways: is([way]), review, send, move: () => is(partial<Move>({ state: 'arrived' })) }),
      plug = partial<Plug>({
        money,
        protected: partial<Protected>({
          takesIn: (at) => takesIn(at),
          here: is(true),
          offer: is(offer),
          key: is(null),
          mine: is([]),
          accounts: some(of),
        }),
      });
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <SendIn account={of} offer={offer} phone={false} />
        </HouseIs.Provider>,
      ),
    );
    return { review, send, accept };
  };
  const type = async (text: string) => {
    const field = document.querySelector<HTMLInputElement>('input.k-field')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const press = () => act(async () => document.querySelector<HTMLButtonElement>('button')!.click());
  const hold = () => document.querySelector<HTMLButtonElement>('button')!;

  // Catches: dollars that go to another address than this account, and a rule somebody has to agree to that they never see.
  it('goes to this account and no other, and still asks for what everybody is asked for', async () => {
    const { review, send, accept } = await open(mine());
    await type('250');
    await press();
    expect(review).toHaveBeenCalledWith({
      do: 'send',
      asset: 'USDC',
      amount: '250',
      from: 'wallet',
      to: mine().address,
      network: 'Base Sepolia',
    });
    expect(document.body.textContent).toContain('I am not in a region');
    expect(document.body.textContent).not.toContain('is a contract');
    expect(hold().disabled || hold().getAttribute('aria-disabled') === 'true').toBe(true);
    await act(async () => document.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    await act(async () => hold().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    await act(async () => {
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1), 5_000);
    });
    expect(send.mock.calls[0]![1]).toEqual({ lastFour: 'acc1', accept: ['contract', 'terms'] });
    // Starting a send is not a receipt. Let React commit the answer before checking the arrival.
    expect(document.body.textContent).not.toContain('Deposited and protected.');
    await act(async () => accept());
    expect(document.body.textContent).toContain('Deposited and protected.');
    expect(send).toHaveBeenCalledTimes(1);
  });
  // Catches: a wallet nobody can fill where the money isn't real, so that somebody can protect nothing, and dollars offered where there are none to give.
  it('fills an empty wallet where somebody gives dollars, says that they aren’t real, and nowhere else', async () => {
    const button = () => [...document.querySelectorAll('button')].find((one) => one.textContent === 'Add dollars'),
      fill = vi.fn(async () => true as const),
      wallet = async (most: string | null, more: Partial<Offer>) => {
        await act(async () => root.render(<i />));
        const ways = most === null ? [] : [{ ...way, most }],
          plug = partial<Plug>({ money: partial<Money>({ ways: is(ways) }), protected: partial<Protected>({ fill }) });
        await act(async () =>
          root.render(
            <HouseIs.Provider value={partial<House>({ plug })}>
              <SendIn account={mine()} offer={{ ...offer, ...more }} phone={false} />
            </HouseIs.Provider>,
          ),
        );
      };
    for (const most of [null, '0', '2999.99']) {
      await wallet(most, { walletFill: '3000' });
      expect([most, !!button()]).toEqual([most, true]);
      expect(document.body.textContent).toContain('This money isn’t real');
    }
    await act(async () => button()!.click());
    expect(fill).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('Received in your wallet');
    for (const [most, more] of [
      ['3000', { walletFill: '3000' }],
      [null, {}],
      ['5', { walletFill: '3000', notYet: { refused: 'x', words: 'TEST' } }],
    ] as const) {
      await wallet(most, more);
      expect(button()).toBeUndefined();
    }
  });
  // Catches: dollars sent on a network where this account doesn’t stand, where they are lost.
  it('sends nothing on another network', async () => {
    const { send } = await open(mine(), 'Arbitrum');
    await type('250');
    await press();
    expect(document.body.textContent).toContain('only on Base Sepolia');
    expect(hold().textContent).toBe('Review');
    expect(send).not.toHaveBeenCalled();
  });
  // Catches: somebody filling an account up for whoever is taking it, or sending more than they have.
  it('offers nothing while somebody is to take the account, and no more than there is', async () => {
    await open(mine());
    await type('901');
    expect(hold().disabled || hold().getAttribute('aria-disabled') === 'true').toBe(true);
    await open(mine({ next: partial<NonNullable<Account['next']>>({ by: 'guardians' }) }));
    expect(document.querySelector('input.k-field')).toBeNull();
    expect(document.body.textContent).toContain('Don’t deposit');
  });
  const waits_ = (deed: Account['waiting'][number]['deed']) => ({ waiting: [{ id: '0x1', deed, from: 9, until: 99 }] }),
    heir = { who: friends[0]!, from: 0, silence: 1 };
  // Catches: dollars sent to an account that an heir is about to get, that is being emptied, or whose owner nobody knows yet.
  it.each<[string, Partial<Account>]>([
    ['an heir has asked for it', { heir: { ...heir, opens: 99 } }],
    ['it rests', { restsUntil: 99 }],
    ['it is to be left', waits_({ what: 'leave', to: '0xthief' })],
    ['its key is to move', waits_({ what: 'main key', to: '0xthief' })],
    ['a payment to somebody waits', waits_({ what: 'pay', asset: 'USDC', amount: '9000', to: { address: '0xthief', name: null } })],
  ])('has no field and no address while %s', async (_, more) => {
    await open(mine(more));
    expect(document.querySelector('input.k-field')).toBeNull();
    expect(document.body.textContent).toMatch(/Don’t deposit|before you deposit/);
    await show({ accounts: some(mine({ ...more, everyday: '0xday' })), takesIn }, 'kept money');
    await act(async () =>
      [...document.querySelectorAll<HTMLButtonElement>('.y-row')].find((x) => x.textContent?.includes('Deposit'))!.click(),
    );
    expect(document.querySelector('.k-address')).toBeNull();
  });
  it.each<[string, Partial<Account>]>([
    ['an heir who hasn’t asked', { heir: { ...heir, opens: null } }],
    ['another limit', waits_({ what: 'limit', asset: 'USDC', aDay: '9', perPayee: '9' })],
    [
      'a payment to their own wallet',
      { everyday: '0xDay', ...waits_({ what: 'pay', asset: 'USDC', amount: '9', to: { address: '0xday', name: null } }) },
    ],
  ])('still takes dollars beside %s', async (_, more) => {
    await open(mine(more));
    expect(document.querySelector('input.k-field')).not.toBeNull();
  });
  const sendsIn = async (of: Account) => {
    const { send, accept } = await open(of);
    await type('250');
    await press();
    await act(async () => document.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    await act(async () => hold().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    return { send, accept };
  };
  // Catches: a claim that comes in while somebody reads the review.
  it('looks once more right before anything leaves', async () => {
    takesIn = vi.fn(async () => ({ refused: 'protected.closed', words: 'Somebody is to take this account over. Nothing was sent.' }));
    const { send } = await sendsIn(mine());
    await act(async () => void (await vi.waitFor(() => expect(takesIn).toHaveBeenCalledWith(mine().address), 5_000)));
    expect(document.body.textContent).toContain('Nothing was sent');
    expect(send).not.toHaveBeenCalled();
    expect(hold().textContent).toBe('Review');
  });
  // Catches: "protected" said of money that no friend can bring back, or whose amount nobody could read.
  it.each<[string, Partial<Account>, string]>([
    ['without friends', { guardians: [], need: 0 }, 'nobody can recover the account'],
    ['when the amount can’t be read', { inside: null }, 'Deposited.'],
    [
      'while another change waits',
      waits_({ what: 'guardians', guardians: [], need: 0, overrule: 0 }),
      'a request is pending on this account',
    ],
  ])('doesn’t say that it is protected %s', async (_, more, words) => {
    const { send, accept } = await sendsIn(mine(more));
    await act(async () => void (await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1), 5_000)));
    await act(async () => accept());
    expect(document.body.textContent).toContain(words);
    expect(document.body.textContent).not.toContain('protected');
  });
});

// Catches: "The network can’t be read right now" on the phone and "This can’t be done here" on the laptop, where protected money is switched off
// (31 Dec 2026), and a word about the network while it is only still being read.
it.each(['phone', 'laptop'])('says the reason it was given in place of the page, on the %s', async (on) => {
  const draw = async (part: Partial<Protected>, what: 'protect' | 'key lost' | 'help friend'): Promise<string> => {
    const act_ = { do: what } as const,
      plug = partial<Plug>({
        protected: partial<Protected>({ offer: still({ is: 'loading' }), accounts: still({ is: 'loading' }), ...part }),
      });
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          {on === 'phone' ? (
            <AccountSheet act={act_} at={0} />
          ) : (
            <AccountRoom trail={[{ k: 'account', act: act_ }]} back={vi.fn()} shut={vi.fn()} />
          )}
        </HouseIs.Provider>,
      ),
    );
    return (on === 'phone' ? document.body : document.querySelector('.y-hand')!).textContent ?? '';
  };
  for (const what of ['protect', 'key lost', 'help friend'] as const) {
    const off = await draw({ here: is(false), shut: is('It isn’t switched on here yet.') }, what);
    expect(off, what).toContain('It isn’t switched on here yet.');
    expect(off, what).not.toMatch(/network|can’t be done here/);
    const reading = await draw({ here: still({ is: 'loading' }), shut: still({ is: 'loading' }) }, what);
    expect(reading, what).toContain('Reading protected money…');
  }
  expect(await draw({ here: still({ is: 'unknown', why: 'It can’t be read right now.' }) }, 'protect')).toContain(
    'It can’t be read right now.',
  );
});
// Catches: what stops a thief with the main key, cut off under the picture's own figures at 1440 × 900 (#23439).
it('lets the sentence of each bad day take as many lines as it needs', () => {
  const rules = readFileSync('src/next/ui/you/kept/kept.css', 'utf8').replace(/\s+/g, ' '),
    row = / \.k-end \{([^{]*)& \.name \{([^}&]*)/.exec(rules)!;
  expect(row[2]).toContain('white-space: normal;');
  // A row of a fixed height would let those lines run into the next one.
  expect(row[1]).not.toMatch(/[^-]height:/);
});
