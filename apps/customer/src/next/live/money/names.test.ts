import { describe, expect, it } from 'vitest';
import { ADDRESS_WATCHES_NAMESPACE, type AddressWatchesValue } from '@intafaced/contracts/protocol-watch-preferences';
import type { Answer, Store } from '../store';
import { ago, hash, iso, month, none, NOW, passed } from './month.testkit';
import { bankAmount } from '../../base/bank-amount';
import { YOUR_LINK } from '../../base/pay-link-names';
import { moveAmounts, outcomeOf } from '../../ui/columns/outcome';
import { spentIn } from '../pay/spends-moved';
import { soldIn } from '../rooms/get-paid/moved';
import { betweenIn, movedOf, namedIn, type Left } from './moved';
import { movesOf, peopleOf } from './moves';
import { createNames, type NamesRecord } from './names';

const ANNA = `0x${'a1'.repeat(20)}`;
const BEN = `0x${'b2'.repeat(20)}`;
const SAID = { state: 'paid' as const, agreed: '{}' };

/** What our service keeps for each person, and a page for whoever is signed in. It takes a write only on the version that stands. */
function world() {
  const kept = new Map<string, NamesRecord>();
  const state = { user: 'one' as string | null };
  const now = () => kept.get(state.user!) ?? { version: 0, value: null };
  let meanwhile: (() => void) | null = null;
  const api = {
    call: async (record: { path: string }, input: { ifVersion: number; value: AddressWatchesValue }) => {
      if (record.path === 'preferences.get') return { ok: true, data: { namespace: ADDRESS_WATCHES_NAMESPACE, ...now() } };
      meanwhile?.();
      meanwhile = null;
      if (input.ifVersion !== now().version) return { ok: false, reason: 'error', status: 409, message: 'preferences.version_conflict' };
      kept.set(state.user!, { version: input.ifVersion + 1, value: input.value });
      return { ok: true, data: { namespace: ADDRESS_WATCHES_NAMESPACE, ...now(), outcome: 'stored' } };
    },
  };
  const page = () => {
    const seen = new Map<string, Answer<NamesRecord>>();
    const made = createNames({
      api: () => api as never,
      userId: { read: () => state.user, watch: () => () => undefined },
      read: (user): Store<Answer<NamesRecord>> => {
        if (!seen.has(user)) seen.set(user, { value: now(), at: 1 });
        return { read: () => seen.get(user)!, watch: () => () => undefined };
      },
      again: () => undefined,
    });
    return { ...made, all: () => [...made.names((one) => one.read())] };
  };
  return { state, page, meanwhile: (what: () => void) => (meanwhile = what) };
}

describe('what a person calls somebody', () => {
  // Catches: a name another machine gave a moment ago lost, or the names of one person shown to the next one at the same screen.
  it('keeps every name with the account that gave it', async () => {
    const w = world();
    const [here, there] = [w.page(), w.page()];
    let other: Promise<unknown> = Promise.resolve();
    w.meanwhile(() => (other = there.call(BEN, 'Ben')));
    expect(await here.call(ANNA.toUpperCase().replace('0X', '0x'), '  Anna   K. ')).toEqual({ ok: true });
    await other;
    expect(new Map(w.page().all())).toEqual(
      new Map([
        [ANNA, 'Anna K.'],
        [BEN, 'Ben'],
      ]),
    );
    await here.call(ANNA, '');
    expect(w.page().all()).toEqual([[BEN, 'Ben']]);
    w.state.user = 'two';
    expect(here.all()).toEqual([]);
    w.state.user = null;
    expect(here.all()).toEqual([]);
    expect(await here.call(ANNA, 'Anna')).toMatchObject({ refused: 'next.name_sign_in' });
  });

  // Catches: a name that could be read as another place the money goes to.
  it('takes no name that hides where money goes', async () => {
    const w = world().page();
    await w.call(ANNA, 'Anna');
    for (const [address, name, why] of [
      [BEN, 'anna', 'twice'],
      [BEN, 'Anna.', 'twice'],
      [BEN, '❤️', 'odd'],
      [BEN, 'Spending', 'place'],
      [BEN, `0x${'c3'.repeat(20)}`, 'odd'],
      [BEN, 'x'.repeat(41), 'long'],
      ['somebody', 'Ben', 'address'],
    ] as const)
      expect(await w.call(address, name)).toMatchObject({ refused: `next.name_${why}` });
    expect(w.all()).toEqual([[ANNA, 'Anna']]);
  });

  it('stands on every line about them, and the address stays with it', () => {
    const left: Left = { ...month.left[0]!, askedAt: iso(ago(1)), status: 'done', destination: ANNA };
    const names = new Map([
      [ANNA, 'Anna'],
      [BEN, 'Ben'],
    ]);
    const moved = namedIn(movedOf({ ...none, left: [left] }), names);
    expect(moved).toMatchObject([{ words: 'USDC sent to Anna', more: `To ${ANNA.slice(0, 6)}…${ANNA.slice(-4)}`, other: ANNA }]);
    expect(movesOf(moved, NOW)).toMatchObject([
      { to: { address: ANNA, name: 'Anna' }, now: { words: 'Arrived at Anna’s address.' }, steps: [{}, { words: 'Reached Anna' }] },
    ]);
    expect(peopleOf(moved, names)).toMatchObject([
      { name: 'Anna', address: ANNA, times: 1 },
      { name: 'Ben', address: BEN, times: 0, lastSent: null },
    ]);
  });

  // Catches: a payment by name told as "To 0x79c7…", and the address that holds every link's money offered as somebody to send to: what goes there is lost.
  it('says who a payment by name was with, and offers nobody the address behind a link', () => {
    const LINKS = `0x${'cc'.repeat(20)}`,
      moved = betweenIn(
        movedOf({
          ...none,
          passed: [
            passed('out', 'USDC', '30', 4, hash('a'), { with: BEN }),
            passed('out', 'USDC', '20', 3, hash('b'), { with: LINKS }),
            passed('in', 'USDC', '20', 2, hash('c'), { with: LINKS }),
            passed('out', 'USDC', '5', 1, hash('d'), { with: ANNA }),
          ],
        }),
        { [hash('a')]: '@bee', [hash('c')]: YOUR_LINK },
      );
    expect(moved.map((one) => `${one.words}|${one.more}`).sort()).toEqual([
      // Catches: "Sent to @bee" with "To @bee" beside it once more.
      'USDC received from your link|null',
      'USDC sent to @bee|null',
      'USDC sent to your link|null',
      `USDC sent|To ${ANNA.slice(0, 6)}…${ANNA.slice(-4)}`,
    ]);
    expect(movesOf(moved, NOW).find((one) => one.kind === 'receive')).toMatchObject({ from: { where: 'outside', name: YOUR_LINK } });
    expect(peopleOf(moved).map((one) => one.address)).toEqual([ANNA]);
    // After a reload the transaction that filled a link is known no more, only the address that holds the money of all of them.
    const later = betweenIn(
      movedOf({
        ...none,
        passed: [passed('out', 'USDC', '20', 3, hash('b'), { with: LINKS }), passed('in', 'USDC', '20', 2, hash('c'), { with: LINKS })],
      }),
      { [LINKS]: YOUR_LINK },
    );
    expect(later.map((one) => one.words).sort()).toEqual(['USDC received from a link', 'USDC sent to your link']);
    expect(peopleOf(later)).toEqual([]);
  });

  // Catches: buyer and seller who read an address where the other reads what was bought, and a name nobody said that hides the address.
  it('says what was sold and bought by a link, and with whom', () => {
    const moved = betweenIn(
      movedOf({
        ...none,
        passed: [
          passed('in', 'USDC', '5', 4, hash('a'), { with: BEN }),
          passed('out', 'USDC', '2', 3, hash('b'), { with: BEN }),
          passed('out', 'USDC', '9', 2, hash('c'), { with: ANNA }),
          passed('in', 'USDC', '1', 1, hash('d'), { with: ANNA }),
        ],
      }),
      soldIn([
        { hash: hash('a').toUpperCase().replace('0X', '0x'), did: 'sold', who: '@sam', for: 'Field guide' },
        { hash: hash('b'), did: 'gave_back', who: '@sam', for: 'Field guide' },
        { hash: hash('c'), did: 'bought', who: null, for: 'Trading group' },
        { hash: hash('d'), did: 'got_back', who: '@maya', for: 'Trading group' },
        { hash: hash('d'), did: 'sold', who: '@maya', for: 'One hour' },
      ]),
    );
    const of = `${ANNA.slice(0, 6)}…${ANNA.slice(-4)}`;
    expect(moved.map((one) => `${one.words}|${one.more}`).sort()).toEqual([
      'Gave back for Field guide|To @sam',
      'Got paid for Field guide|From @sam',
      `Paid for Trading group|To ${of}`,
      `USDC received|From ${of}`,
    ]);
    expect(movesOf(moved, NOW).filter((one) => one.kind === 'receive')).toHaveLength(2);
  });

  // Catches: "USDC sent to 0x…" for a shop they paid, and money that came back from it counted as somebody paying them.
  it('names a shop that a partner paid, and what came back from it', () => {
    const moved = betweenIn(
      movedOf({
        ...none,
        passed: [passed('out', 'USDC', '14.95', 4, hash('a'), { with: ANNA }), passed('in', 'USDC', '14.95', 3, hash('b'), { with: ANNA })],
      }),
      spentIn([
        {
          ...{ id: 'one', way: 'shop-th' as const, ...SAID },
          payee: 'Ran Song',
          title: 'THB 462.00',
          moved: [
            { hash: hash('a'), way: 'out' },
            { hash: hash('b'), way: 'back' },
          ],
        },
        { id: 'two', way: 'shop-th', ...SAID, payee: 'Not gone yet', title: 'THB 1.00' },
      ]),
    );
    expect(moved.map((one) => `${one.words}|${one.more}`).sort()).toEqual([
      'Came back from Ran Song|THB 462.00',
      'Paid Ran Song|THB 462.00',
    ]);
  });
  // Catches: "USDC sent to 0x…" in the list of whoever shared a card, for dollars that another person spent with it.
  it('names what somebody else paid with their card, and who did', () => {
    const moved = betweenIn(
      movedOf({ ...none, passed: [passed('out', 'USDC', '7.25', 4, hash('a'), { with: ANNA })] }),
      spentIn([], [{ hash: hash('a'), payee: '@warung', title: 'Vegetables', by: 'rio' }]),
    );
    expect(moved.map(({ words, more }) => [words, more])).toEqual([['Paid @warung', 'Vegetables · @rio']]);
  });
  // Catches: "Paid @warung +$7.25" for whoever paid with somebody else's card, because those dollars come through their wallet on the way.
  it('says of dollars that only came through for a shared card where they came from', () => {
    const through = { with: ANNA },
      moved = betweenIn(
        movedOf({
          ...none,
          passed: [passed('out', 'USDC', '7.25', 4, hash('a'), through), passed('in', 'USDC', '7.25', 4, hash('a'), through)],
        }),
        spentIn([
          {
            id: 'one',
            way: 'card',
            ...SAID,
            payee: '@warung',
            title: 'Vegetables',
            sharedBy: 'ada',
            moved: [{ hash: hash('a'), way: 'out' }],
          },
        ]),
      );
    expect(moved.map(({ kind, words, more }) => [kind, words, more]).sort()).toEqual([
      ['in', 'Came from @ada’s card', 'For @warung'],
      ['out', 'Paid @warung', 'Vegetables · @ada’s card'],
    ]);
  });
  // Catches: "Test Cottage received $2.50" for a bill of £2.00 that the wallet paid, and the £2.00 nowhere (#23438).
  it('says what a bank or a shop paid from the wallet got in its own money, or that nobody knows it', () => {
    const paid = (way: 'bill' | 'shop' | 'shop-th' | 'card', agreed: string, state: 'paid' | 'held' | 'returned' = 'paid') => {
        const [move] = movesOf(
          betweenIn(
            movedOf({ ...none, passed: [passed('out', 'USDC', '2.5', 4, hash('a'), { with: ANNA })] }),
            spentIn([{ id: 'one', way, state, agreed, payee: 'Test Cottage', title: '', moved: [{ hash: hash('a'), way: 'out' }] }]),
          ),
          NOW,
        );
        const { line, figure } = outcomeOf(move!),
          facts = moveAmounts(move!);
        return [line, figure, facts.find(([name]) => name === 'Left')?.[1], facts.find(([, , arrival]) => arrival)?.[1]];
      },
      terms = (currency: string, minor: string) => JSON.stringify({ to: 'Test Cottage', currency, minor, debit: '250' }),
      got = (figure: string) => [`Test Cottage received ${figure}`, figure, '$2.50', figure],
      unknown = ['$2.50 to Test Cottage, arrived', '$2.50', '$2.50', null];
    expect(paid('bill', terms('GBP', '200'))).toEqual(got('£2.00'));
    expect(paid('bill', terms('EUR', '5'))).toEqual(got('€0.05'));
    expect(paid('bill', terms('USD', '250'))).toEqual(got('$2.50'));
    expect(paid('shop', terms('IDR', '45000'))).toEqual(got(bankAmount('IDR', '45000')));
    const abroad = { currency: 'THB', places: 2, bill: '8000', charge: '800', tip: '50' };
    expect(paid('shop-th', JSON.stringify(abroad))).toEqual(got('THB 88.50'));
    expect(paid('card', 'Coffee')).toEqual(got('$2.50'));
    for (const agreed of [
      '',
      'null',
      '{}',
      terms('', '200'),
      terms('GBP', '2.00'),
      terms('GBP', '0'),
      JSON.stringify({ ...abroad, tip: null }),
    ])
      expect(paid('bill', agreed), agreed).toEqual(unknown);
  });
  // Catches: "Reached Test Cottage" while the bank is still sending it, and after it came back (#23462).
  it('says that a payment through a partner is there only once it is, and never that it is there after it came back', () => {
    type Spent = Parameters<typeof spentIn>[0][number];
    const terms = JSON.stringify({ to: 'Test Cottage', currency: 'GBP', minor: '200', debit: '250' }),
      told = (state: Spent['state'], more: Partial<Spent> = {}) => {
        const [one] = betweenIn(
            movedOf({ ...none, passed: [passed('out', 'USDC', '2.5', 4, hash('a'), { with: ANNA })] }),
            spentIn([
              {
                id: 'one',
                way: 'bill',
                state,
                agreed: terms,
                payee: 'Test Cottage',
                title: '',
                moved: [{ hash: hash('a'), way: 'out' }],
                ...more,
              },
            ]),
          ),
          move = movesOf([one!], NOW)[0]!,
          { lead, figure, line } = outcomeOf(move);
        // The sums go by what left the wallet, whatever became of it after that.
        expect([one!.state, one!.amount, move.amount, move.partner]).toEqual(['done', '-2.5', '2.5', state === 'paid' ? undefined : true]);
        return {
          ...{ words: one!.words, state: move.state, is: move.now, over: move.endedAt !== null, last: move.steps.at(-1)!.words },
          ...{ lead, figure, line, steps: move.steps.map((x) => x.state) },
        };
      };
    expect(told('paid')).toMatchObject({ words: 'Paid Test Cottage', state: 'arrived', line: 'Test Cottage received £2.00' });
    for (const state of ['held', 'sending'] as const)
      expect(told(state)).toEqual({
        words: 'Payment to Test Cottage',
        state: 'moving',
        is: { where: 'on its way', words: 'Set aside for Test Cottage. We’re waiting to hear that it arrived.' },
        over: false,
        last: 'Reaches Test Cottage',
        lead: 'Test Cottage should receive',
        figure: '£2.00',
        line: '£2.00 to Test Cottage',
        steps: ['done', 'now'],
      });
    expect(told('unclear')).toMatchObject({ state: 'asking', over: false, lead: 'Unconfirmed', is: { where: 'not known' } });
    expect(told('returned')).toEqual({
      words: 'Payment to Test Cottage came back',
      state: 'came back',
      is: { where: 'wallet', words: 'Not paid. The money is back in your wallet.' },
      over: true,
      last: 'Came back',
      lead: 'Back in your wallet',
      figure: '$2.50',
      line: '$2.50 for Test Cottage came back',
      steps: ['done', 'done'],
    });
    // It isn't paid, and it isn't back either.
    for (const dollars of ['returning', 'kept'] as const)
      expect(told('held', { way: 'shop', straight: { dollars, backBy: null } })).toMatchObject({
        words: 'Payment to Test Cottage wasn’t made',
        state: 'came back',
        is: { where: 'not known' },
        last: 'Test Cottage wasn’t paid',
        line: 'Not sent: $2.50 to Test Cottage',
      });
  });
  // Catches: a pass whose code is found only by whoever remembers the room it lies in.
  it('leads from what a pass cost to the pass', () => {
    const moved = betweenIn(
      movedOf({ ...none, passed: [passed('out', 'USDC', '25', 4, hash('a'), { with: ANNA })] }),
      spentIn([
        { id: 'one', way: 'pass', ...SAID, payee: 'Grocer One', title: 'Shop pass $25.00', moved: [{ hash: hash('a'), way: 'out' }] },
      ]),
    );
    expect(moved.map(({ words, more, opens }) => [words, more, opens])).toEqual([['Paid Grocer One', 'Shop pass $25.00', 'passes/one']]);
  });
});
