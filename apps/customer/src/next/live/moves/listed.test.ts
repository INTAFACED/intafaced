import { describe, expect, it, vi } from 'vitest';
import type { Known, Live } from '../../plug';
import type { Money, Move, Way } from '../../plug/money';
import type { Row } from './sending/rows';

vi.mock('../account', () => ({ whose: () => 'me' }));
vi.mock('../money/then', () => ({
  answer: (one: Known<unknown>) =>
    'value' in one
      ? { value: one.value, at: one.at }
      : one.is === 'loading'
        ? { missing: 'loading' }
        : { missing: 'unread', why: (one as { why: string }).why },
}));
const { alsoToSomebody, onlyTaken, withMoves } = await import('./listed');

const move = (id: string, startedAt: number, endedAt: number | null = null): Move => ({ id, startedAt, endedAt }) as Move;
const row = (listed: string | null, one: Move, tx: string | null = null): Row => ({ listed, move: one, tx });
const now = <T>(value: Known<T>): Live<T> => ({ read: () => value, watch: () => () => undefined });
const known = <T>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const LEVEL = { read: () => ({ value: true, at: 1 }), watch: () => () => undefined };
const COINS = { read: () => ['USDC', 'ETH'], watch: () => () => undefined };
const UNREAD = { is: 'unknown', why: 'The exchange didn’t answer.' } as const;
const joined = (listed: Known<readonly Move[]>, own: Known<readonly Row[]>, otherDeposit?: () => { tx: string | null }) => {
  const move = (id: string): Live<Move | null> =>
    now('value' in listed ? known(listed.value.find((one) => one.id === id) ?? null) : listed);
  return withMoves({ moves: now(listed), move } as Money, {
    rows: now(own),
    verified: LEVEL,
    coins: COINS,
    ...(otherDeposit && { otherDeposit }),
  });
};
const ids = (money: Money) => {
  const all = money.moves.read();
  return 'value' in all ? all.value.map((one) => one.id) : all;
};

describe('one list of moves', () => {
  it('tells a move once, as it was written down here, and finds it under both names', () => {
    const mine = move('withdraw:1', 5, 9);
    const money = joined(
      known([move('deposit:0xa', 7, 8), move('withdrawal:104', 5)]),
      known([row('withdrawal:104', mine), row(null, move('withdraw:2', 3))]),
    );
    expect(ids(money)).toEqual(['withdraw:2', 'deposit:0xa', 'withdraw:1']);
    for (const name of ['withdraw:1', 'withdrawal:104']) expect(money.move(name).read()).toMatchObject({ value: mine });
    expect(money.move('deposit:0xa').read()).toMatchObject({ value: { id: 'deposit:0xa' } });
    expect(money.move('nothing').read()).toMatchObject({ value: null });
  });

  it('follows a saved deposit by transaction without adding a second row or claiming an unconfirmed arrival', () => {
    const received: Move = {
      ...move('wallet:0xaa:0', 4, 5),
      state: 'arrived',
      elsewhere: true,
      proof: { words: 'On the network', value: '0xAA', link: null },
    };
    const old = () => ({ tx: '0xaa' });
    const money = joined(known([received]), known([]), old);
    expect(money.move('original').read()).toMatchObject({ is: 'known', value: received });
    expect(ids(money)).toEqual([received.id]);
    expect(
      joined(known([received]), known([]))
        .move('original')
        .read(),
    ).toEqual(known(null));
    for (const rows of [
      [],
      [received, received],
      [{ ...received, elsewhere: undefined }],
      [{ ...received, state: 'moving' }],
      [{ ...received, proof: { ...received.proof!, value: '0xbb' } }],
    ]) {
      expect(
        joined(known(rows as Move[]), known([]), old)
          .move('original')
          .read(),
      ).toMatchObject({ is: 'unknown', why: expect.stringContaining('Check Activity') });
    }
    expect(
      joined(known([received]), known([]), () => ({ tx: null }))
        .move('original')
        .read(),
    ).toMatchObject({ is: 'unknown' });
    expect(
      joined(known([received]), known([row(null, move('original', 5))]), old)
        .move('original')
        .read(),
    ).toMatchObject({ value: { id: 'original' } });
  });

  it('keeps the network fee of a reverted wallet payment under both names, only for that transaction', () => {
    const mine: Move = { ...move('send:1', 2, 3), asset: 'USDC', state: 'came back', now: { where: 'wallet', words: 'In your wallet' } };
    const own = known([{ ...row(null, mine, '0xaa'), first: { listed: 'spending:1', tx: '0xab' } }]);
    const also = { asset: 'ETH', amount: '0.00005183' };
    const paid: Move = {
      ...mine,
      id: 'wallet:0xaa:0',
      from: { where: 'wallet' },
      also,
      proof: { words: 'On the network', value: '0xAA', link: null },
    };
    const money = joined(known([paid]), own);
    expect(money.moves.read()).toMatchObject({ value: [{ ...mine, also }] });
    for (const name of [mine.id, paid.id]) expect(money.move(name).read()).toMatchObject({ value: { ...mine, also } });
    for (const listed of [
      UNREAD,
      known([{ ...paid, asset: 'ETH' }]),
      known([{ ...paid, proof: { ...paid.proof!, value: '0xab' } }]),
      known([paid, paid]),
    ]) {
      expect(joined(listed, own).move(mine.id).read()).toEqual(known(mine));
    }
  });

  it('tells a payment once, also while only the network has seen it', () => {
    const listed = known([move('wallet:0xa:0', 7), move('wallet:0xa:native:0', 7), move('wallet:0xab:0', 2)]);
    const money = joined(listed, known([row('deposit:0xa', move('deposit:1', 6), '0xa')]));
    expect(ids(money)).toEqual(['deposit:1', 'wallet:0xab:0']);
    expect(money.move('wallet:0xa:0').read()).toMatchObject({ value: { id: 'deposit:1' } });
  });

  // Catches: a deposit that stood there once while it was on its way, and twice from the moment it had arrived.
  it.each(['wallet:0xa:0', 'deposit:0xa', '421614:0xa', '84532:0xa:0', '421614:0xA'])(
    'tells a payment once under every name it gets: %s',
    (name) => {
      const money = joined(
        known([move(name, 7, 8), move('421614:0xab', 2, 3)]),
        known([row('deposit:0xa', move('deposit:1', 6, 8), '0xa')]),
      );
      expect(ids(money)).toEqual(['deposit:1', '421614:0xab']);
      expect(money.move(name).read()).toMatchObject({ value: { id: 'deposit:1' } });
    },
  );

  it('keeps showing what waits for the person while the exchange’s list isn’t read, and never calls that list empty', () => {
    const waits = known([row(null, move('withdraw:2', 3))]);
    expect(ids(joined(UNREAD, waits))).toEqual(['withdraw:2']);
    expect(ids(joined({ is: 'loading' }, waits))).toEqual(['withdraw:2']);
    expect(ids(joined(UNREAD, known([row(null, move('withdraw:1', 3, 4))])))).toEqual(UNREAD);
    expect(ids(joined(UNREAD, known([])))).toEqual(UNREAD);
  });

  it('says that what was sent from here can’t be read, and shows no list without it', () => {
    const money = joined(known([move('withdrawal:104', 5)]), UNREAD);
    expect(ids(money)).toEqual(UNREAD);
    expect(money.move('withdrawal:104').read()).toEqual(UNREAD);
  });
});

describe('the ways money can go', () => {
  const way = (id: string, from: string, to: string, off: Way['off'] = null) =>
    ({ id, from, to, asset: 'USDC', network: 'Main Net', off }) as Way;
  const all = [
    way('wallet-trading-USDC', 'wallet', 'trading'),
    way('trading-wallet-USDC', 'trading', 'wallet'),
    way('trading-wallet-USDC-standing', 'trading', 'wallet', { words: 'It isn’t real money.', until: null }),
  ];
  it('offers each way out of trading to somebody too, and says why it is closed', () => {
    const open = alsoToSomebody(all, true);
    expect(open.map((one) => one.id)).toEqual([
      'wallet-trading-USDC',
      'trading-wallet-USDC',
      'trading-somebody-USDC',
      'trading-wallet-USDC-standing',
      'trading-somebody-USDC-standing',
    ]);
    expect(open[2]).toMatchObject({ to: 'somebody', off: null, dangers: ['You can’t undo it.', expect.stringContaining('Main Net')] });
    expect(open[4]!.off!.words).toBe('It isn’t real money.');
    const closed = alsoToSomebody(all, false);
    expect(closed.map((one) => one.off?.words ?? null)).toEqual([
      null,
      null,
      expect.stringContaining('Until your identity is verified'),
      'It isn’t real money.',
      'It isn’t real money.',
    ]);
  });

  // Catches: a form that offers to pay somebody out of Spending or to send any coin, and a review that then refuses it every time.
  it('leaves out what every review here refuses', () => {
    const coin = (asset: string) => ({ ...way(`wallet-somebody-${asset}`, 'wallet', 'somebody'), asset });
    const refused = [way('spending-somebody-USDC', 'spending', 'somebody'), coin('PEPE')];
    const taken = [
      way('in', 'outside', 'wallet'),
      ...all,
      coin('USDC'),
      coin('ETH'),
      way('trading-spending-USDC', 'trading', 'spending'),
      way('wallet-spending-USDC', 'wallet', 'spending'),
      way('spending-wallet-USDC', 'spending', 'wallet'),
    ];
    expect(onlyTaken([...taken, ...refused], ['USDC', 'ETH'])).toEqual(taken);
  });
});
