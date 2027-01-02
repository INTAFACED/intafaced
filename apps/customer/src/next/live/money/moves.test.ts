import { describe, expect, it } from 'vitest';
import { dec, str, ZERO } from '../../../data/decimal';
import type { VenueDepositRoute, VenueWithdrawalTerms } from '../../../features/protocol/plain';
import type { Way } from '../../plug/money';
import type { Answer } from '../store';
import { ago, cost, hash, iso, month, moved, none, NOW, passed } from './month.testkit';
import { handedTo, movedOf, namedIn, type Departed, type Landing, type Left, type Lists, type Moved, type Own } from './moved';
import { movesOf, peopleOf } from './moves';
import { partsOf } from './past';
import { waysOf, type WaysIn } from './ways';

const read = <T>(value: T): Answer<T> => ({ value, at: NOW });
const minutes = (many: number) => many / 1440;
const landing = (status: Landing['status'], more: Partial<Landing> = {}): Landing => ({
  txHash: hash('9'),
  asset: 'USDC',
  amount: '50',
  status,
  seenAt: iso(ago(minutes(2))),
  confirmations: 3,
  required: 10,
  ...more,
});
const left = (more: Partial<Left> = {}): Left => ({
  ...month.left[0]!,
  askedAt: iso(ago(minutes(2))),
  status: 'pending',
  arrivalSeconds: 300,
  ...more,
});
const first = (lists: Partial<typeof none>, now = NOW) => movesOf(movedOf({ ...none, ...lists }), now)[0]!;

describe('where money is that moves', () => {
  it('distinguishes practice dollars from a deposit in the receipt as well as the list', () => {
    const credit = { asset: 'USDC', amount: '500', arrivedAt: iso(NOW) };
    const grant = first({ arrivals: [{ ...credit, kind: 'transfer_in', arrivalId: 'granted:3-0' }] });
    expect(grant).toMatchObject({
      from: { where: 'outside', name: 'INTAFACED', address: null },
      to: { where: 'trading' },
      amount: '500',
      fee: '0',
      arrives: '500',
      proof: null,
    });
    expect(grant.steps.map((step) => step.words)).toEqual(['Dollars added by INTAFACED', 'Reached your trading account']);
    const deposit = first({ arrivals: [{ ...credit, kind: 'deposit', arrivalId: 'external' }] });
    expect(deposit.steps[0]?.words).toBe('Seen on the network');
    expect(deposit.from).toEqual({ where: 'outside', address: null });
  });

  // Catches: 0.001 ETH that "0x0000…5170" sent a new person, without a word of what it is for, and a stranger's coins told as ours.
  it('says of the coin for network fees that it came from us, and of no other, and changes no amount', () => {
    const came = passed('in', 'ETH', '0.001', 1, hash('e'));
    const ours = { feesFrom: came.with.toLowerCase(), feesOn: came.network };
    const told = (row: typeof came, gives = {}) => movedOf({ ...none, passed: [row], ...gives })[0]!;
    const plain = told(came);
    expect(told(came, ours)).toEqual({
      ...plain,
      words: 'ETH for network fees',
      more: 'From INTAFACED',
      name: 'INTAFACED',
      fromUs: true,
    });
    expect(first({ passed: [came], ...ours })).toMatchObject({
      from: { where: 'outside', name: 'INTAFACED' },
      amount: '0.001',
      forFees: true,
      steps: [{ words: 'ETH for network fees, from INTAFACED' }, { words: 'Reached your wallet' }],
    });
    for (const other of [
      { ...came, with: '0xstranger' },
      { ...came, token: '0xlookalike' },
      { ...came, network: 'Another network' },
      { ...came, way: 'out' as const },
      { ...came, failed: true },
    ])
      expect(told(other, ours)).toEqual(told(other));
    // what the person calls that address doesn't hide who it is
    expect(namedIn([told(came, ours)], new Map([[ours.feesFrom, 'Mara']]))[0]!.words).toBe('ETH for network fees');
  });

  it('tells what leaves, what it costs and what lands, and those add up', () => {
    for (const one of movesOf(moved, NOW))
      if (one.fee !== null && one.arrives !== null) expect(one.amount).toBe(str(dec(one.fee)! + dec(one.arrives)!));
    expect(movesOf(moved, NOW).map((one) => [one.kind, one.amount, one.fee, one.arrives, one.state])).toEqual([
      ['send', '30', '0', '30', 'arrived'],
      ['withdraw', '100', '1', '99', 'arrived'],
      ['deposit', '700', '0', '700', 'arrived'],
      ['receive', '1000', '0', '1000', 'arrived'],
    ]);
  });

  it('is on its way as long as the place it went to doesn’t show it, whatever its list says', () => {
    const [done] = movesOf(moved, NOW).filter((one) => one.kind === 'withdraw');
    const told = (id: string) => movesOf(moved, NOW, [id]).find((one) => one.id === done!.id);
    expect(told(done!.id.split(':').at(-1)!.toLowerCase())).toMatchObject({ state: 'moving', endedAt: null, now: { where: 'on its way' } });
    expect(told('another')).toEqual(done);
  });

  // Catches: hiding what was credited when only the separate network cost is missing.
  it('keeps what arrived in trading when the network fee is unknown', () => {
    const all = movedOf({ ...month, costs: [cost(hash('b'), '0', 18, { amount: null })] });
    expect(movesOf(all, NOW).find((one) => one.kind === 'deposit')).toMatchObject({
      amount: '700',
      arrives: '700',
      fee: null,
      state: 'arrived',
    });
  });

  // Catches: a fee that was paid in another coin told as no fee at all.
  it('names a fee in another coin beside the amount, and never as none', () => {
    const departed: Departed[] = [
      {
        departureId: 'd',
        kind: 'transfer_out',
        asset: 'ETH',
        amount: '0.5',
        accountFee: '1',
        accountFeeAsset: 'USDC',
        destination: '0xmara',
        leftAt: iso(ago(1)),
      },
    ];
    expect(first({ departed })).toMatchObject({
      asset: 'ETH',
      amount: '0.5',
      fee: '0',
      arrives: '0.5',
      also: { asset: 'USDC', amount: '1' },
    });
  });

  // Catches: $149.00 that somebody sent from MetaMask to their INTAFACED wallet told as gone in the one and as income in the other.
  it('tells a transfer between two of their own wallets as theirs on both sides, and under one name', () => {
    const [META, OURS] = [`0x${'a1'.repeat(20)}`, `0x${'b2'.repeat(20)}`];
    const tx = hash('e');
    const gave = movedOf({
      ...none,
      address: META,
      theirs: new Map([[OURS, 'your INTAFACED wallet']]),
      passed: [
        { ...passed('out', 'USDC', '149', 1, tx), with: OURS },
        { ...passed('out', 'USDC', '5', 2, hash('f')), id: 'mara' },
      ],
    });
    const got = movedOf({
      ...none,
      address: OURS,
      theirs: new Map([[META, 'your wallet 0xa1a1…a1a1']]),
      passed: [{ ...passed('in', 'USDC', '149', 1, tx), with: META }],
    });
    expect(gave[0]).toMatchObject({ what: 'transfer', words: 'USDC moved to your INTAFACED wallet', amount: '149' });
    expect(got[0]).toMatchObject({ what: 'transfer', words: 'USDC moved from your wallet 0xa1a1…a1a1', amount: '149' });
    expect(gave[0]!.crosses).toBe(got[0]!.crosses);
    const sums = (one: Moved) => partsOf(one, () => null)!;
    expect(sums(gave[0]!)).toMatchObject({ deposits: ZERO, withdrawals: ZERO, apart: dec('-149') });
    expect(sums(got[0]!)).toMatchObject({ deposits: ZERO, withdrawals: ZERO, apart: dec('149') });
    // what went to somebody else is still gone
    expect(sums(gave[1]!)).toMatchObject({ withdrawals: dec('-5'), apart: ZERO });
    expect(movesOf(gave, NOW)[0]).toMatchObject({ amount: '149', to: { where: 'somebody', name: 'your INTAFACED wallet' } });
  });

  // Catches: a withdrawal from the other wallet's trading account read as money from a stranger, because this wallet only sees the exchange send it. And
  // a stranger's payment of another amount taken for it.
  it('knows what came straight out of the trading account of another wallet of theirs', () => {
    const [META, OURS] = [`0x${'a1'.repeat(20)}`, `0x${'b2'.repeat(20)}`];
    const out = left({ destination: OURS.toUpperCase().replace('0X', '0x'), askedAt: iso(ago(1)), status: 'done' });
    const lands = str(dec(out.amount)! - (out.networkFee.known ? dec(out.networkFee.value)! : ZERO));
    const handed = handedTo(OURS, META, [out, left({ nonce: '8', status: 'failed', destination: OURS })], []);
    expect(handed).toHaveLength(1);
    const theirs = new Map([[META, 'your wallet 0xa1a1…a1a1']]);
    const got = movedOf({
      ...none,
      address: OURS,
      theirs,
      handed,
      passed: [passed('in', 'USDC', '7', 0.95, hash('1')), { ...passed('in', 'USDC', lands, 0.9, hash('2')), id: 'handed' }],
    });
    const gave = movedOf({ ...none, address: META, theirs: new Map([[OURS, 'your INTAFACED wallet']]), left: [out] });
    expect(got.map((one) => [one.words, one.more])).toEqual([
      ['USDC moved from your wallet 0xa1a1…a1a1', 'From its trading account'],
      ['USDC received', 'From 0xsomebody'],
    ]);
    expect(gave[0]).toMatchObject({ words: 'USDC moved to your INTAFACED wallet', crosses: got[0]!.crosses });
    expect(partsOf(gave[0]!, () => null)!.withdrawals).toBe(ZERO);
  });

  // Catches: "pSAVE sent, it has no price" beside every dollar that goes into savings (test machine, 31 Dec 2026).
  it('shows dollars that go into savings as moved, and says nothing of what the pool writes down for them', () => {
    const [OURS, POOL] = [`0x${'5a'.repeat(20)}`, `0x${'b0'.repeat(20)}`];
    const all = movedOf({
      ...none,
      savings: [OURS, POOL],
      passed: [
        { ...passed('out', 'USDC', '899', 1, hash('d')), with: OURS },
        { ...passed('in', 'pSAVE', '898.99', 1, hash('d')), id: 'share', token: POOL, sure: false },
      ],
    });
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ kind: 'own', to: 'savings', asset: 'USDC', amount: '899' });
  });

  // Catches: 0.50005183 ETH told as sent, or as what arrived, because the network took its fee in the very coin that was sent.
  it('names what the network took beside the amount, whatever coin was sent', () => {
    const costs = [cost(hash('d'), '0.00005183', 1)];
    for (const [asset, amount] of [
      ['USDC', '30'],
      ['ETH', '0.5'],
    ] as const)
      expect(first({ passed: [passed('out', asset, amount, 1, hash('d'))], costs })).toMatchObject({
        asset,
        amount,
        fee: '0',
        arrives: amount,
        also: { asset: 'ETH', amount: '0.00005183' },
      });
    // a transaction that moved nothing is no move of money, and nobody was sent anything in it
    expect(movesOf(movedOf({ ...none, costs }), NOW)).toEqual([]);
  });

  // Catches: a deposit under the smallest amount told as one that is still on its way.
  it('says when a deposit is lost, and how far one is that isn’t', () => {
    const way = [passed('out', 'USDC', '50', minutes(3), hash('9'), { with: '0xdoor' })];
    expect(first({ passed: way, landings: [landing('confirming')] })).toMatchObject({
      state: 'moving',
      endedAt: null,
      now: { where: 'on its way' },
      steps: [{ words: 'Left your wallet', state: 'done' }, { words: '3 of 10 confirmations', state: 'now' }, { state: 'next' }],
    });
    expect(first({ passed: way, landings: [landing('not_credited')] })).toMatchObject({
      kind: 'deposit',
      state: 'not credited',
      arrives: '0',
      now: { where: 'outside' },
    });
  });

  // Catches: "Arrived" on the receipt while the line beside it says "on its way", or "Deposited", as if it had come from outside (25 Dec 2026). The
  // exchange's lists and the wallet's are read apart, some seconds from each other.
  it('tells a deposit as moved to trading as soon as one of the lists shows it there', () => {
    const line = (more: Partial<Lists>) => {
      const [one, ...rest] = movedOf({ ...none, ...more });
      expect(rest).toEqual([]);
      return {
        state: one!.state,
        words: one!.words,
        more: one!.more,
        kind: one!.kind,
        stays: one!.legs.reduce((sum, leg) => sum + leg.amount, 0n),
      };
    };
    const there = { state: 'done', words: 'USDC moved to trading', more: 'From your wallet', kind: 'own', stays: 0n };
    const way = [passed('out', 'USDC', '50', minutes(3), hash('9'), { with: '0xdoor' })];
    const arrival = (arrivalId: string) =>
      ({ arrivalId, kind: 'deposit', asset: 'USDC', amount: '50', arrivedAt: iso(ago(minutes(1))) }) as const;
    expect(line({ passed: way })).toMatchObject({ state: 'on its way', words: 'USDC on its way' });
    expect(line({ passed: way, landings: [landing('credited')] })).toEqual(there);
    expect(line({ passed: way, arrivals: [arrival(hash('9'))] })).toEqual(there);
    const restored = first({ passed: way, arrivals: [arrival(hash('9'))] });
    expect(restored.startedAt).toBe(way[0]!.at);
    expect(restored.endedAt).toBe(ago(minutes(1)));
    expect(restored.steps.at(-1)?.at).toBe(restored.endedAt);
    expect(first({ passed: way, landings: [landing('credited')] }).steps.at(-1)).toMatchObject({ state: 'done', at: null });
    // the wallet's list is older than the arrival, so it can't show it yet
    expect(line({ arrivals: [arrival(hash('9'))], walletTo: ago(minutes(2)) })).toEqual(there);
    const outside = { words: 'USDC deposited', kind: 'in' };
    expect(line({ arrivals: [arrival(hash('9'))], walletTo: ago(0) })).toMatchObject(outside);
    expect(line({ arrivals: [arrival(hash('9'))] })).toMatchObject(outside);
    // an account's first dollars came in no transaction
    expect(line({ arrivals: [arrival('first')], walletTo: ago(minutes(2)) })).toMatchObject(outside);
  });

  // Catches: a payment that takes three days called late from its first quarter of an hour on.
  it('says when a deposit lands, and calls it late only after that', () => {
    const [from, due] = [ago(1), NOW + 2 * 86_400_000];
    const coming = { landings: [{ ...landing('confirming'), seenAt: iso(from), arrivesAt: iso(due) }] };
    expect(first(coming)).toMatchObject({
      late: false,
      expected: due,
      now: { words: expect.stringMatching(/^Lands in trading on .+, \d\d:\d\d\.$/) },
    });
    expect(first(coming, due + 3_600_000)).toMatchObject({ late: true, now: { words: expect.stringContaining('Delayed') } });
  });

  // Catches: a deposit that arrived long ago told as still on its way beside its own arrival, and counted twice.
  it.each([`421614:${hash('b')}`, `421614:${hash('b')}/1`, `84532:${hash('b')}:0`])(
    'tells one deposit once, as the exchange names it: %s',
    (arrivalId) => {
      const arrivals = [{ ...month.arrivals[0]!, arrivalId }];
      const deposits = movesOf(movedOf({ ...month, arrivals }), NOW).filter((one) => one.kind === 'deposit');
      expect(deposits).toMatchObject([{ amount: '700', state: 'arrived' }]);
    },
  );

  // Catches: a withdrawal without an answer told as failed or as done, so that somebody sends it a second time.
  it('never calls a withdrawal without an answer finished', () => {
    expect(first({ left: [left({ unanswered: true })] })).toMatchObject({ state: 'asking', endedAt: null, now: { where: 'not known' } });
    expect(first({ left: [left()] })).toMatchObject({ state: 'moving', late: false, expected: ago(minutes(2)) + 300_000 });
    expect(first({ left: [left()] }, NOW + 3_600_000)).toMatchObject({
      state: 'moving',
      late: true,
      now: { words: expect.stringContaining('Don’t send it again') },
    });
    expect(first({ left: [left({ status: 'failed' })] })).toMatchObject({ state: 'came back', now: { where: 'trading' } });
  });

  // Catches: a withdrawal whose answer got lost, shown as if it cost nothing and all of it would land.
  it('says what a withdrawal costs in every state, or that nobody knows it', () => {
    const states: Partial<Left>[] = [{}, { unanswered: true }, { status: 'failed' }, { status: 'done' }];
    for (const state of states) {
      expect(first({ left: [left(state)] })).toMatchObject({ amount: '100', fee: '1', arrives: '99' });
      const fast = { ...state, fee: { known: true, value: '1.05' }, networkFee: { known: true, value: '0.2' } } as const;
      expect(first({ left: [left(fast)] })).toMatchObject({ amount: '101.05', fee: '1.25', arrives: '99.8' });
      expect(first({ left: [left({ ...state, networkFee: { known: false } })] })).toMatchObject({ fee: null, arrives: null });
    }
  });

  // Catches: a withdrawal the exchange lists by itself told a dollar higher or lower than the same one signed here.
  it('tells a withdrawal the same, whichever list knows it', () => {
    const line = (destination: string, kind: Departed['kind']) => {
      const one: Departed = { departureId: 'x', kind, asset: 'USDC', amount: '99', accountFee: '1', destination, leftAt: iso(ago(5)) };
      const [{ amount, fee, legs }] = movedOf({ ...none, departed: [one] }) as [Moved];
      return {
        amount,
        fee: fee && str(fee.amount),
        left: str(legs.filter((l) => l.where === 'trading').reduce((sum, l) => sum + l.amount, 0n)),
      };
    };
    expect(line(none.address, 'withdrawal')).toEqual({ amount: '99', fee: '1', left: '-100' });
    expect(line('0xmara', 'withdrawal')).toEqual({ amount: '-100', fee: '1', left: '-100' });
    expect(line('0xmara', 'transfer_out')).toEqual({ amount: '-99', fee: '1', left: '-100' });
  });

  // Catches: "You paid $146.00, Lena received $145.00" over a withdrawal of $145.00 with its $1.00 fee inside, of which $144.00 arrived.
  it.each(['withdrawal', 'transfer_out'] as const)('counts the fee of a %s to somebody once', (kind) => {
    for (const destination of ['0xmara', none.address]) {
      const one: Departed = { departureId: 'x', kind, asset: 'USDC', amount: '144', accountFee: '1', destination, leftAt: iso(ago(5)) };
      expect(first({ departed: [one] })).toMatchObject({ amount: '145', fee: '1', arrives: '144' });
    }
  });

  // Catches: "Moved to your wallet, on its way" beside "Received +$99.00" for the same money, until the exchange said that it had paid it out.
  it('tells a withdrawal as arrived as soon as the wallet shows it, and never by the arrival of something else', () => {
    const goes = { status: 'pending', destination: none.address } as const;
    const came = (amount: string, ago: number, more = {}) => passed('in', 'USDC', amount, minutes(ago), hash('a'), more);
    const known = left({ ...goes, networkFee: { known: true, value: '1' } }),
      unsaid = left({ ...goes, networkFee: { known: false } });
    for (const one of [known, unsaid]) {
      const all = movedOf({ ...none, left: [one], passed: [came('99', 1)] });
      expect(all).toMatchObject([{ kind: 'own', state: 'done', amount: '99', words: 'USDC moved to your wallet' }]);
      expect(all[0]).not.toHaveProperty('unsaid');
      expect(str(all[0]!.legs.reduce((sum, l) => sum + l.amount, 0n) + (all[0]!.fee?.amount ?? 0n))).toBe('0');
      // more than was sent, far less, another coin that calls itself the same, and what lay there long before
      for (const other of [came('101', 1), came('90', 1), came('99', 1, { sure: false }), came('99', 60)])
        expect(movedOf({ ...none, left: [one], passed: [other] }).find((x) => x.what === 'transfer')).toMatchObject({
          state: 'on its way',
        });
    }
  });

  // Catches: a withdrawal told in Activity without the dollar the exchange took on top, beside a receipt that counts it.
  it('says in the list what its receipt says left', () => {
    const fee = { fee: { known: true, value: '1.05' }, networkFee: { known: true, value: '0.2' } } as const;
    for (const state of [{}, { status: 'done' }] satisfies Partial<Left>[]) {
      const away = movedOf({ ...none, left: [left({ ...state, ...fee, destination: '0xmara' })] });
      expect(away).toMatchObject([{ what: 'withdrawal', amount: '-101.05' }]);
      expect(movesOf(away, NOW)).toMatchObject([{ amount: '101.05', arrives: '99.8' }]);
    }
  });

  it('knows who money was sent to, and doesn’t count a person’s own wallet', () => {
    expect(peopleOf(moved)).toEqual([{ id: '0xsomebody', name: null, address: '0xsomebody', lastSent: ago(2), times: 1, opens: null }]);
  });

  // Catches: the exchange's own way out offered as somebody to send to again, where money would be lost; and one withdrawal told as money that went
  // out and other money that came in. Hyperliquid lists 1.49 with a fee of 0.0026, and 1.29 reached the wallet (its test network, 24 Dec 2026).
  it('knows the exchange’s own way out, which is nobody, and finds what came of it', () => {
    const out = (days: number, amount: string, destination = `0x2${'0'.repeat(39)}`): Departed => ({
      departureId: `d${days}`,
      kind: 'transfer_out',
      asset: 'USDC-PERP',
      amount,
      accountFee: '0.0026',
      destination,
      leftAt: iso(ago(days)),
    });
    const made = (days: number, amount: string, n: string) => passed('in', 'USDC', amount, days, hash(n), { with: `0x${'0'.repeat(40)}` });
    const departed = [out(1, '1.49'), out(1.2, '1.49'), out(1.4, '200')];
    // the newest first, as the network lists them
    const all = movedOf({ ...none, departed, passed: [made(0.99, '1.29', 'a'), made(1.19, '1.29', 'b'), made(1.39, '199.8', 'c')] });
    expect(all.map((one) => [one.kind, one.to, one.amount, one.fee && str(one.fee.amount), one.proof?.value])).toEqual([
      ['own', 'wallet', '1.29', '0.2026', hash('a')],
      ['own', 'wallet', '1.29', '0.2026', hash('b')],
      ['own', 'wallet', '199.8', '0.2026', hash('c')],
    ]);
    expect(peopleOf(all)).toEqual([]);

    // Catches: "Received $1.29" for the end of a person's own withdrawal, because an earlier one took the arrival of a later one that cost a cent
    // less, or because one that went to somebody else took it. As on Hyperliquid's own test network on 24 Dec 2026.
    const minutes = (n: number) => n / 1440;
    const [first, other, second, third] = [
      out(1, '1.49'),
      out(1 - minutes(20), '1.5'),
      out(1 - minutes(40), '1.49'),
      out(1 - minutes(60), '1.5'),
    ];
    const seen = movedOf({
      ...none,
      departed: [third, second, other, first],
      passed: [made(1 - minutes(60.2), '1.3', 'k'), made(1 - minutes(40.2), '1.29', 'j'), made(1 - minutes(0.2), '1.29', 'i')],
    });
    expect(seen.map((one) => [one.id, one.kind, one.amount, one.proof?.value])).toEqual([
      [third.departureId, 'own', '1.3', hash('k')],
      [second.departureId, 'own', '1.29', hash('j')],
      [other.departureId, 'out', '-1.5', undefined],
      [first.departureId, 'own', '1.29', hash('i')],
    ]);

    // nothing came: it went to another address, and nobody says to which
    const gone = movedOf({ ...none, departed, passed: [made(1.39, '150', 'd'), passed('in', 'USDC', '1.29', 0.99, hash('e'))] });
    expect(gone.filter((one) => one.kind === 'out')).toMatchObject([
      { amount: '-1.49', other: null, more: null },
      { amount: '-1.49', other: null },
      { amount: '-200', other: null },
    ]);
    expect(peopleOf(gone)).toEqual([]);
    // the exchange took its fee in HYPE: the dollars the network kept are never added to those
    const inHype = [{ ...out(1, '1.49'), accountFee: '0.00002', accountFeeAsset: 'HYPE' }];
    const [came, went] = movedOf({ ...none, departed: inHype, passed: [made(0.99, '1.29', 'f')] });
    expect([came, went]).toMatchObject([
      { kind: 'in', amount: '1.29' },
      { kind: 'out', amount: '-1.49', other: null, fee: { asset: 'HYPE', amount: dec('0.00002') } },
    ]);
    // nobody knows what one signed here costs: an arrival of nothing isn't its end
    const unknown = { ...left({ status: 'done', networkFee: { known: false } }), nonce: '9' };
    const both = movedOf({ ...none, left: [unknown], passed: [made(0, '0', 'g')] });
    expect(both.find((one) => one.id === 'withdrawal:9')).not.toHaveProperty('proof');
    // a person whose address only looks like one of those stays a person
    const somebody = `0x20${'0'.repeat(20)}${'1'.repeat(18)}`;
    expect(peopleOf(movedOf({ ...none, departed: [out(1, '5', somebody)] }))).toMatchObject([{ address: somebody, times: 1 }]);
  });
});

const route = {
  chainId: 1,
  token: '0x1',
  tokenDecimals: 6,
  address: '0xdoor',
  asset: 'USDC',
  minimum: '5',
  credits: 'sender',
  arrivalSeconds: 60,
} as VenueDepositRoute;
const terms: VenueWithdrawalTerms = {
  asset: 'USDC',
  fee: { known: false },
  networkFee: { known: true, value: '1' },
  arrivalSeconds: 300,
  fast: [
    {
      chainId: 1,
      network: 'Arbitrum',
      token: '0x1',
      tokenDecimals: 6,
      networkFee: '0.2',
      openingFee: '1',
      sendFee: '0.05',
      arrivalSeconds: 20,
    },
  ],
};
const coin = (asset: string, amount: string, sure = true) => ({ asset, amount, sure });
const ways = (more: Partial<WaysIn> = {}): Way[] =>
  waysOf({
    address: '0xme',
    exchange: 'Hyperliquid',
    route: read(route),
    networks: [{ chainId: 1, name: 'Arbitrum', coins: read([coin('USDC', '120'), coin('ETH', '0.01')]), unread: [], gas: 'ETH' }],
    leaves: '80.5',
    stays: false,
    dollar: 'USDC',
    terms: read(terms),
    spending: null,
    into: null,
    ...more,
  });
const way = (all: readonly Way[], id: string) => all.find((one) => one.id === id);

describe('money that goes to Spending', () => {
  // Catches: a move out of Spending told as free because nobody said yet what the partner keeps.
  it('says what the partner kept only once somebody knows it', () => {
    const own: Own = {
      id: '1',
      direction: 'out',
      status: 'sent',
      assetId: 'USDC',
      amount: '50',
      wallet: none.address,
      partnerFee: null,
      deliveryTx: hash('f'),
      depositTx: null,
      createdAt: iso(ago(1)),
      sentAt: iso(ago(1)),
    };
    // Catches: money that still lies in Spending told as lying in the wallet.
    // Catches: one that goes on from the wallet to trading told as money going into Spending. That second half is a deposit of its own.
    for (const direction of ['out', 'in'] as const)
      for (const [partnerFee, arrives] of [
        [null, null],
        ['0.5', '49.5'],
      ] as const)
        expect(first({ own: [{ ...own, direction, partnerFee, status: 'opening', sentAt: null, deliveryTx: null }] })).toMatchObject({
          from: { where: 'spending' },
          to: { where: 'wallet' },
          now: { where: 'spending' },
          amount: '50',
          fee: partnerFee,
          arrives,
        });
    expect(first({ own: [own] })).toMatchObject({ amount: '50', fee: null, arrives: null, state: 'arrived' });
    const passage = [passed('in', 'USDC', '49.5', 1, hash('f'))];
    expect(first({ own: [own], passed: passage })).toMatchObject({ amount: '50', fee: '0.5', arrives: '49.5', state: 'arrived' });
  });
  // Catches: $99.00 that went from Spending to their other wallet counted into the open one, so no month added up any more (#23213).
  it('counts what went to another wallet of theirs into neither the open one nor what went out', () => {
    const OURS = `0x${'b2'.repeat(20)}`;
    const own: Own = {
      id: '1',
      direction: 'out',
      status: 'sent',
      assetId: 'USDC',
      amount: '100',
      wallet: OURS,
      partnerFee: '1',
      deliveryTx: hash('f'),
      depositTx: null,
      createdAt: iso(ago(1)),
      sentAt: iso(ago(1)),
    };
    const lists = { ...none, own: [own], theirs: new Map([[OURS, 'your INTAFACED wallet']]) };
    const [one, ...rest] = movedOf(lists);
    expect(rest).toEqual([]);
    expect(one).toMatchObject({ what: 'transfer', words: 'USDC moved to your INTAFACED wallet', more: 'From Spending', amount: '99' });
    expect(one!.legs).toEqual([{ where: 'spending', asset: 'USDC', amount: dec('-100') }]);
    expect(partsOf(one!, () => null)).toMatchObject({ deposits: ZERO, withdrawals: ZERO, apart: dec('-99'), fees: dec('-1') });
    expect(partsOf(one!, () => null, ['trading', 'wallet'])).toMatchObject({ deposits: ZERO, withdrawals: ZERO, apart: ZERO, fees: ZERO });
    expect(movesOf([one!], NOW)[0]).toMatchObject({
      from: { where: 'spending' },
      to: { where: 'somebody', name: 'your INTAFACED wallet' },
      amount: '100',
      fee: '1',
      arrives: '99',
      state: 'arrived',
    });
    const waits = { ...own, status: 'opening' as const, sentAt: null, deliveryTx: null };
    expect(first({ ...lists, own: [waits] })).toMatchObject({ now: { where: 'spending' }, amount: '100', fee: '1', arrives: '99' });
    // a wallet they no longer have connected is still named, and the other wallet's own list has it as what came in
    expect(movedOf({ ...lists, theirs: new Map() })[0]!.words).toBe('USDC moved to your wallet 0xb2b2…b2b2');
    expect(movedOf({ ...lists, address: OURS })[0]).toMatchObject({ kind: 'own', to: 'wallet', words: 'USDC moved to your wallet' });
  });
  // Catches: a payment into a person's own Spending told as money sent to a stranger.
  it('stays theirs', () => {
    const lists = { ...none, left: [left({ status: 'done', destination: '0xTILL' })], till: '0xtill' };
    expect(movesOf(movedOf(lists), NOW)).toMatchObject([
      {
        kind: 'withdraw',
        from: { where: 'trading' },
        to: { where: 'spending' },
        amount: '100',
        fee: '1',
        arrives: '99',
        now: { words: 'In Spending.' },
      },
    ]);
    expect(peopleOf(movedOf(lists))).toEqual([]);
  });
});

describe('the ways money can go', () => {
  it('says what each really costs, how long it takes and what loses money on it', () => {
    const all = ways();
    expect(way(all, 'trading-wallet-USDC')).toMatchObject({ most: '80.5', fee: '1.25', takes: 20, off: null, network: 'Arbitrum' });
    expect(way(all, 'trading-wallet-USDC-standing')).toMatchObject({ fee: '1', least: '1.01', takes: 300, off: null });
    expect(way(all, 'wallet-trading-USDC')).toMatchObject({
      most: '120',
      least: '5',
      takes: 60,
      feeWords: 'Network fee paid in ETH',
    });
    expect(way(all, 'wallet-trading-USDC')!.dangers).toEqual(['Less than 5 USDC is never credited and can’t be recovered.']);
    // it credits whoever sent it, so money from outside would be somebody else's there
    expect(way(all, 'in-trading')).toBeUndefined();
  });

  // Catches: a way that is offered and then can't be taken.
  it('says why a way is closed', () => {
    const why = (all: readonly Way[], id: string) => way(all, id)?.off?.words;
    expect(why(ways({ leaves: null }), 'trading-wallet-USDC')).toContain('can’t be read');
    expect(why(ways({ leaves: '0' }), 'trading-wallet-USDC')).toContain('No USDC');
    expect(why(ways({ leaves: '1' }), 'trading-wallet-USDC')).toContain('The minimum is');
    expect(why(ways({ stays: true }), 'trading-wallet-USDC')).toContain('Not real money');
    const net = { chainId: 1, name: 'Arbitrum', unread: [], gas: 'ETH' };
    expect(why(ways({ networks: [{ ...net, coins: read([coin('USDC', '120')]) }] }), 'wallet-trading-USDC')).toContain('You need ETH');
    expect(why(ways({ networks: [{ ...net, coins: read([coin('USDC', '4'), coin('ETH', '1')]) }] }), 'wallet-trading-USDC')).toContain(
      'The minimum is 5',
    );
  });

  // Catches: a fee nobody could read shown as no fee.
  it('gives no figure for a fee that couldn’t be read', () => {
    const all = ways({ terms: { missing: 'unread', why: 'No answer.' } });
    expect(way(all, 'trading-wallet-USDC')).toMatchObject({ fee: null, least: null, feeWords: 'Fee unknown right now' });
  });

  it('knows the way into Spending, with both fees', () => {
    const bank = { label: 'the partner', leaves: [] };
    const id = 'trading-spending-USDC';
    expect(way(ways({ spending: bank, into: { chainId: 1, fee: '0.5', asset: 'USDC', takes: 60, mined: 5 } }), id)).toMatchObject({
      fee: '1.75',
      takes: 80,
      least: '1.76',
      off: null,
    });
    expect(way(ways({ spending: bank, into: { chainId: 1, fee: null, asset: 'USDC', takes: null, mined: null } }), id)).toMatchObject({
      fee: null,
      least: null,
      feeWords: expect.stringContaining('isn’t known'),
    });
    expect(way(ways({ spending: bank }), id)).toBeUndefined();
  });
});
