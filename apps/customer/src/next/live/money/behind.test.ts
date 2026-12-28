import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { dec } from '../../../data/decimal';
import { createBehind, createByBlock } from './behind';

/** `at`: when it moved. Long ago, where the test doesn't say. */
const of = (asset: string, amount: string, at = 0) => ({ asset, amount: dec(amount)!, at });

describe('a wallet whose balance and list say their block', () => {
  const lies = (dollars: string, eth = '0.001') => [
    { ...of('USDC', dollars), each: dec('1')! },
    { ...of('ETH', eth), each: dec('1564')! },
  ];
  const paid = (amount: string, block: number, on = 'Base') => ({ ...of('USDC', amount), id: `${on}:${block}`, on, block });
  const came = [paid('99', 10), paid('24', 20)];
  /** The balance was read in one block, and the list says that it tells everything until another. */
  const at = (block: number | undefined, to: number, on = 'Base') => [{ on, block, to, coins: null, from: 0 }];
  const wallet = () => createByBlock(dec('1')!);

  // Catches: "It began with $9,996.46" for some seconds after $5 was sent, where it was $10,001.54 (the beta, 25 Dec 2026).
  it('waits for the list after a send, and is right again as soon as it says so', () => {
    const behind = wallet();
    expect(behind('ann', lies('123'), came, at(100, 100))).toBe(false);
    expect(behind('ann', lies('118', '0.00094'), came, at(110, 100))).toBe('went');
    expect(behind('ann', lies('118', '0.00094'), came, at(120, 109))).toBe('went');
    expect(behind('ann', lies('118', '0.00094'), [...came, paid('-5', 108)], at(120, 111))).toBe(false);
  });
  it('doesn’t wait when a list explains it at once, nor for the network’s own fee', () => {
    const behind = wallet();
    behind('ann', lies('99'), [came[0]!], at(15, 15));
    expect(behind('ann', lies('123'), came, at(25, 22))).toBe(false);
    expect(behind('ann', lies('123', '0.00094'), came, at(35, 22))).toBe(false);
  });
  // Catches: "It began with $9,998.62" for four seconds after $1 was sent, where it was $9,997.53 (the beta, 25 Dec 2026).
  it('waits for the wallet where the list is the first to tell', () => {
    const behind = wallet();
    behind('ann', lies('123'), came, at(100, 100));
    const sent = [...came, paid('-5', 105)];
    expect(behind('ann', lies('123'), sent, at(100, 110))).toBe('coins');
    expect(behind('ann', lies('118'), sent, at(120, 110))).toBe(false);
    // the list was read longer ago than the wallet, and tells of less for once
    expect(behind('ann', lies('118'), came, at(120, 100))).toBe('went');
    expect(behind('ann', lies('118'), sent, at(120, 110))).toBe(false);
  });
  // Catches: $0 at the start of the week, as known, where it was $5, because a list said that it knew the block of a payment and lacked it (an outside
  // reader, 28 Dec 2026): the head was read from one machine, and the payments from another one that was five blocks behind.
  it('goes on waiting for a payment that the list lacks, whatever block it says it knows', () => {
    const behind = wallet();
    const week = paid('-5', 30);
    expect(behind('ann', lies('496'), [week], at(100, 100))).toBe(false);
    expect(behind('ann', lies('491'), [week], at(110, 112))).toBe('went');
    expect(behind('ann', lies('491'), [week], at(120, 132))).toBe('went');
    expect(behind('ann', lies('491'), [week, paid('-5', 108)], at(140, 152))).toBe(false);
    // the next one of the same amount came in, and is told to have gone nowhere
    expect(behind('ann', lies('496'), [week, paid('-5', 108)], at(160, 172))).toBe('came');
    expect(behind('ann', lies('496'), [week, paid('-5', 108), paid('5', 155)], at(170, 192))).toBe(false);
  });
  it('believes no list that lacks what one told before, unless it begins later', () => {
    const behind = wallet();
    const week = [paid('-5', 30), paid('-7', 95)];
    expect(behind('ann', lies('489'), week, at(100, 100))).toBe(false);
    expect(behind('ann', lies('489'), week.slice(0, 1), at(110, 120))).toBe('went');
    expect(behind('ann', lies('489'), week, at(120, 140))).toBe(false);
    // ten pages are full, and the oldest payment stands on none of them any more
    expect(
      behind(
        'ann',
        lies('489'),
        week.slice(1),
        at(130, 160).map((one) => ({ ...one, from: 1 })),
      ),
    ).toBe(false);
  });
  // Catches: a past that nobody knows any more until the page is opened again, because the list has dropped a payment that came since then: it was still
  // held against the balance of that moment (an outside reader, 28 Dec 2026).
  it('compares with the last balance that agreed, so a list may drop what it told since the first one', () => {
    const behind = wallet();
    const [five, eight] = [
      { ...paid('5', 110), at: 1 },
      { ...paid('8', 130), at: 2 },
    ];
    const since = (block: number, from: number) => at(block, block).map((one) => ({ ...one, from }));
    expect(behind('ann', lies('123'), came, since(100, 0))).toBe(false);
    expect(behind('ann', lies('128'), [...came, five], since(120, 0))).toBe(false);
    expect(behind('ann', lies('136'), [...came, five, eight], since(140, 0))).toBe(false);
    expect(behind('ann', lies('136'), [eight], since(150, 2))).toBe(false);
    // it began later, and lacks what it would have to tell
    expect(behind('ann', lies('136'), [], since(160, 2))).toBe('came');
    expect(behind('ann', lies('131'), [eight], since(170, 2))).toBe('went');
    expect(behind('ann', lies('131'), [eight, { ...paid('-5', 165), at: 3 }], since(180, 2))).toBe(false);
  });
  // Catches: the same after a coin that a contract paid out and that no list ever tells of.
  it('goes on after a minute from what no list tells, and says since when, until one tells it after all', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 });
    onTestFinished(() => void vi.useRealTimers());
    const behind = wallet();
    const later = (seconds: number) => void vi.setSystemTime(1_000_000 + seconds * 1_000);
    expect(behind('ann', lies('123'), came, at(100, 100))).toBe(false);
    expect(behind('ann', lies('133'), came, at(110, 112))).toBe('came');
    later(60);
    expect(behind('ann', lies('133'), came, at(140, 140))).toBe('came');
    // the list doesn't reach this balance yet
    later(75);
    expect(behind('ann', lies('133'), came, at(147, 140))).toBe('came');
    later(80);
    expect(behind('ann', lies('133'), came, at(147, 150))).toBe(1_000_000);
    // the next payment is noticed as before
    expect(behind('ann', lies('128'), came, at(155, 150))).toBe('went');
    const sent = [...came, paid('-5', 152)];
    expect(behind('ann', lies('128'), sent, at(155, 160))).toBe(1_000_000);
    expect(behind('ann', lies('128'), [...sent, paid('10', 105)], at(165, 170))).toBe(false);
  });
  it('compares with no balance that the list hasn’t reached, also not after a minute', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 });
    onTestFinished(() => void vi.useRealTimers());
    const behind = wallet();
    expect(behind('ann', lies('123'), came, at(100, 100))).toBe(false);
    expect(behind('ann', lies('133'), came, at(110, 112))).toBe('came');
    vi.setSystemTime(1_075_000);
    expect(behind('ann', lies('133'), came, at(147, 140))).toBe('came');
    // as much went out again, and the list tells only that
    expect(behind('ann', lies('123'), came, at(149, 140))).toBe(false);
    expect(behind('ann', lies('123'), [...came, paid('-10', 148)], at(150, 152))).toBe('came');
  });
  it('gives up nothing that only the wallet doesn’t show yet, however long that takes', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 });
    onTestFinished(() => void vi.useRealTimers());
    const behind = wallet();
    const sent = [...came, paid('-5', 105)];
    expect(behind('ann', lies('123'), came, at(100, 100))).toBe(false);
    expect(behind('ann', lies('118'), came, at(106, 100))).toBe('went');
    expect(behind('ann', lies('123'), sent, at(104, 110))).toBe('coins');
    vi.setSystemTime(1_200_000);
    expect(behind('ann', lies('123'), sent, at(104, 200))).toBe('coins');
    // and the next one that no list tells of has a minute of its own
    expect(behind('ann', lies('128'), sent, at(205, 210))).toBe('came');
    expect(behind('ann', lies('118'), sent, at(210, 215))).toBe(false);
  });
  it('goes on from a balance of an earlier block, as after a test network began anew', () => {
    const behind = wallet();
    expect(behind('ann', lies('123'), came, at(100, 100))).toBe(false);
    expect(behind('ann', lies('99'), came, at(15, 100))).toBe('coins');
    expect(behind('ann', lies('123'), came, at(110, 110))).toBe(false);
    // $5 went out in between, so that balance is no older than the first one of these
    expect(behind('ann', lies('118'), came, at(120, 130))).toBe('went');
    // no payment from before is on that network any more
    expect(behind('ann', lies('60'), [], at(5, 6))).toBe(false);
    expect(behind('ann', lies('55'), [paid('-5', 7)], at(8, 9))).toBe(false);
  });
  it('believes the first look until a list has reached its balance, and says so when that was wrong', () => {
    const behind = wallet();
    expect(behind('ann', lies('491'), [], at(100, 90))).toBe(false);
    expect(behind('ann', lies('491'), [], at(140, 95))).toBe(false);
    // $5 went out before the first look, and $5 more since then, which the list doesn't tell yet
    expect(behind('ann', lies('486'), [paid('-5', 98)], at(150, 110))).toBe('wrong');
    expect(behind('ann', lies('486'), [paid('-5', 98), paid('-5', 145)], at(150, 150))).toBe(false);
    // what was told since then is right
    expect(behind('ann', lies('481'), [paid('-5', 98), paid('-5', 145)], at(160, 150))).toBe('went');
  });
  // Catches: a wait that never ends for a coin that no list looks for or that counts for nothing, such as one without a price.
  it('waits for no coin without a price, nor for one that the list doesn’t look for', () => {
    const [behind, reads] = [wallet(), (block: number) => at(block, block).map((one) => ({ ...one, coins: ['ETH', 'USDC'] }))];
    const [dai, hat] = [
      { ...of('DAI', '50'), each: dec('1')! },
      { ...of('HAT', '5000'), each: null },
    ];
    expect(behind('ann', lies('123'), came, reads(100))).toBe(false);
    expect(behind('ann', [...lies('123'), dai, hat], came, reads(110))).toBe(false);
    expect(behind('ben', lies('123'), came, at(100, 100))).toBe(false);
    expect(behind('ben', [...lies('123'), hat], came, at(105, 110))).toBe(false);
    expect(behind('ben', [...lies('123'), hat, dai], came, at(110, 110))).toBe('came');
    // its price is there now, and by then its list told of it too
    const told = [...came, { ...paid('5000', 105), asset: 'HAT' }, { ...paid('50', 106), asset: 'DAI' }];
    expect(behind('ben', [...lies('123'), { ...hat, each: dec('2')! }, dai], told, at(120, 120))).toBe(false);
  });
  it('keeps nothing of one person for another', () => {
    const behind = wallet();
    behind('ann', lies('123'), came, at(100, 100));
    expect(behind('ben', lies('7'), [], at(110, 110))).toBe(false);
    expect(behind('ann', lies('118'), came, at(110, 110))).toBe(false);
  });
  // Catches: "loading", or $5 too much, for a minute after the wallet and its list agreed, because the first look was at a list that knew of a payment
  // before the wallet did (an outside reader, 28 Dec 2026).
  it.each([
    ['out', '-5', '118'],
    ['in', '5', '128'],
  ])('goes on at once when the wallet shows a payment %s that the list told first', (way, amount, then) => {
    const behind = wallet();
    const told = [...came, paid(amount, 105)];
    expect(behind('ann', lies('123'), told, at(100, 110))).toBe('coins');
    expect(behind('ann', lies(then), told, at(120, 110))).toBe(false);
    // the next one of the same amount is another one, and the line that is there tells nothing of it
    const more = String(Number(then) + Number(amount));
    expect(behind('ann', lies(more), told, at(130, 110))).toBe(way === 'in' ? 'came' : 'went');
    expect(behind('ann', lies(more), [...told, paid(amount, 125)], at(140, 130))).toBe(false);
  });
  it('goes on only with the second of two payments that the list told first', () => {
    const behind = wallet();
    const told = [...came, paid('-5', 105), paid('-7', 108)];
    expect(behind('ann', lies('123'), told, at(100, 110))).toBe('coins');
    expect(behind('ann', lies('118'), told, at(106, 110))).toBe('coins');
    expect(behind('ann', lies('111'), told, at(108, 110))).toBe(false);
  });
  it('lets no payment of the same amount from before explain one that no list tells of yet', () => {
    const behind = wallet();
    const week = [...came, paid('-5', 30), paid('-5', 90)];
    expect(behind('ann', lies('113'), week, at(100, 95))).toBe(false);
    expect(behind('ann', lies('108'), week, at(120, 95))).toBe('went');
    expect(behind('ann', lies('108'), [...week, paid('-5', 118)], at(130, 125))).toBe(false);
  });
  it('goes on at once when the list tells of what this wallet had from the first look on', () => {
    const behind = wallet();
    expect(behind('ann', lies('118'), came, at(100, 90))).toBe(false);
    // it was paid in the very block that this balance was read at
    expect(behind('ann', lies('118'), [...came, paid('-5', 100)], at(110, 100))).toBe(false);
  });
  // Catches: $2 at the start and a payment missing, for more than a minute after both agreed: three payments of one amount in a minute, on a network whose
  // clock is a second behind (an outside reader, 28 Dec 2026). A block for each second: $3 came in at 53 and at 58, the page opens at 60.
  it('tells three payments of one amount apart', () => {
    const behind = wallet();
    const first = [paid('3', 53), paid('3', 58)];
    // the balance is three seconds behind, so it has only one of them
    expect(behind('ann', lies('499'), first, at(57, 59))).toBe('coins');
    expect(behind('ann', lies('502'), first, at(67, 59))).toBe(false);
    // $3 goes out at 116, and the wallet shows it first
    expect(behind('ann', lies('502'), first, at(107, 99))).toBe(false);
    expect(behind('ann', lies('499'), first, at(117, 99))).toBe('went');
    expect(behind('ann', lies('499'), [...first, paid('-3', 116)], at(117, 119))).toBe(false);
  });
  // Catches: the sums of an open page gone for twenty seconds, though the list had the payment (a walk, 28 Dec 2026): the wallet had never held that coin.
  it('knows a coin that never lay there before, whichever of the two tells of it first', () => {
    const [eth, dollars] = [{ ...of('ETH', '0.1'), each: dec('1600')! }, lies('123', '0')];
    for (const first of ['list', 'coins']) {
      const behind = wallet();
      const told = [...came, { ...paid('0.1', 105), asset: 'ETH' }];
      expect(behind('ann', dollars, came, at(100, 100))).toBe(false);
      if (first === 'list') expect(behind('ann', dollars, told, at(100, 110))).toBe('coins');
      else expect(behind('ann', [...dollars, eth], came, at(110, 100))).toBe('came');
      expect(behind('ann', [...dollars, eth], told, at(110, 110))).toBe(false);
    }
  });
  it('counts what is on its way into it once it is told, and doesn’t take it for what lay there', () => {
    const behind = wallet();
    behind('ann', lies('123'), came, at(100, 100));
    const flies = [...lies('123'), { ...of('USDC', '7'), each: dec('1')!, flies: true }];
    // this browser sent it, and no list tells of it yet, however far the wallet's own reaches
    expect(behind('ann', flies, came, at(110, 110))).toBe('coins');
    const sent = { ...of('USDC', '7'), id: 'withdrawal:1', flies: true };
    expect(behind('ann', flies, [...came, sent], at(110, 110))).toBe(false);
    // it is there by now: told by the place it left, and then by the wallet's list too
    expect(behind('ann', lies('130'), [...came, { ...sent, flies: false }], at(120, 110))).toBe(false);
    expect(behind('ann', lies('130'), [...came, { ...paid('7', 115), id: sent.id }], at(130, 120))).toBe(false);
  });
  it('takes what no list of the wallet tells of, and what was there from the first look on, for a part of that', () => {
    const behind = wallet();
    const old = { ...of('USDC', '7'), id: 'withdrawal:1', flies: false };
    expect(behind('ann', lies('130'), [...came, old], at(100, 100))).toBe(false);
    expect(behind('ann', lies('130'), [...came, { ...paid('7', 90), id: old.id }], at(110, 110))).toBe(false);
    // the same, but the money came after the first look
    expect(behind('ben', lies('123'), [...came, old], at(100, 100))).toBe(false);
    expect(behind('ben', lies('130'), [...came, { ...paid('7', 105), id: old.id }], at(110, 110))).toBe(false);
  });
  it('doesn’t take money that is told now and lies nowhere for some that is there', () => {
    const behind = wallet();
    const old = { ...of('USDC', '7'), id: 'withdrawal:1', flies: false };
    expect(behind('ann', lies('130'), [...came, old], at(100, 100))).toBe(false);
    expect(behind('ann', lies('130'), [...came, old, { ...old, id: 'withdrawal:2' }], at(120, 120))).toBe('went');
  });
  it('waits with two networks until the coins come to the same', () => {
    const behind = wallet();
    const both = (block: number, to: number) => [...at(100, 110), ...at(block, to, 'Test')];
    expect(behind('ann', lies('123'), came, both(5_000, 5_000))).toBe(false);
    expect(behind('ann', lies('128'), came, both(5_009, 5_003))).toBe('came');
    expect(behind('ann', lies('128'), came, both(5_009, 5_020))).toBe('came');
    expect(behind('ann', lies('128'), [...came, paid('5', 5_004, 'Test')], both(5_009, 5_030))).toBe(false);
  });
  // Catches: a balance that is believed because its block isn't known: one coin didn't answer, and stands there as it was read before.
  it('holds a balance of more than one block against the first one too', () => {
    const behind = wallet();
    expect(behind('ann', lies('123'), came, at(100, 100))).toBe(false);
    expect(behind('ann', lies('123', '0.01'), came, at(undefined, 110))).toBe('came');
    expect(behind('ann', lies('123', '0.01'), [...came, { ...paid('0.009', 105), asset: 'ETH' }], at(undefined, 130))).toBe(false);
    // the list has both payments, and the balance only that of the dollars
    const told = [...came, { ...paid('0.009', 105), asset: 'ETH' }, paid('-5', 140), { ...paid('0.01', 141), asset: 'ETH' }];
    expect(behind('ann', lies('118', '0.01'), told, at(undefined, 150))).not.toBe(false);
    expect(behind('ann', lies('118', '0.02'), told, at(160, 150))).toBe(false);
  });
});

describe('coins in trading, whose lists only say when they were read', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 }));
  afterEach(() => void vi.useRealTimers());
  const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1_000);
  type Asks = Parameters<ReturnType<typeof createBehind>>;
  const trading = () => {
    const behind = createBehind(dec('0.01')!);
    return (whose: string, lies: Asks[1], listed: Asks[2], readAt = 0, seenAt = Date.now()) => behind(whose, lies, listed, readAt, seenAt);
  };

  it('with the time of the lists: goes on at once when a coin lies there that the lists told first, and waits for one they don’t tell', () => {
    const behind = trading();
    const hype = (amount: string) => [{ ...of('HYPE', amount), each: dec('40')! }];
    const start = Date.now();
    const told = [of('HYPE', '3'), of('HYPE', '2', start - 1_000)];
    expect(behind('ann', hype('3'), told, start, start - 2_000)).toBe(false);
    later(2);
    expect(behind('ann', hype('5'), told, start)).toBe(false);
    later(2);
    expect(behind('ann', hype('7'), told, start)).toBe(true);
    later(10);
    expect(behind('ann', hype('7'), [...told, of('HYPE', '2', start + 3_000)], start + 13_000)).toBe(false);
  });
  // Catches: $1,080 for yesterday's $1,000 while the exchange's list was from before a reward of $80 (an outside reader, 27 Dec 2026).
  it('with the time of the lists: counts what no list tells only once they were read after it came, also on the first look', () => {
    const behind = trading();
    const reward = [{ ...of('HYPE', '2'), each: dec('40')! }];
    const start = Date.now();
    expect(behind('ann', reward, null)).toBe(true);
    // no minute is long enough while nobody reads the lists again
    for (const seconds of [0, 30, 300]) {
      later(seconds);
      expect(behind('ann', reward, [], start - 10_000)).toBe(true);
    }
    expect(behind('ann', reward, [], start)).toBe(false);
    // somebody whose coins the lists explain waits for nothing, whenever those were read
    expect(behind('ben', reward, [of('HYPE', '2')], start - 10_000)).toBe(false);
  });
  // Catches: a past that was counted too high and stays so for ten seconds more, although the list tells of the coin by now.
  it('with the time of the lists: lets a wrong past go at once when a list tells of what lay there, whatever else no list explains', () => {
    const behind = trading();
    const lay = [
      { ...of('HYPE', '2'), each: dec('40')! },
      { ...of('PURR', '100'), each: dec('0.1')! },
    ];
    const start = Date.now();
    expect(behind('ann', lay, [], start - 4_000)).toBe(false);
    later(26);
    expect(behind('ann', lay, [of('HYPE', '2')], start + 26_000)).toBe(false);
    // a coin that left while no list tells of it yet is another matter
    later(20);
    expect(behind('ann', [lay[0]!], [of('HYPE', '2'), of('PURR', '5'), of('PURR', '-5')], start + 26_000)).toBe(true);
  });
  it('with the time of the lists: goes on at once when they agree again, and believes a list that was read after the change', () => {
    const behind = trading();
    const hype = (amount: string) => [{ ...of('HYPE', amount), each: dec('40')! }];
    const start = Date.now();
    expect(behind('ann', hype('5'), [of('HYPE', '3')], start)).toBe(false);
    later(20);
    expect(behind('ann', hype('7'), [of('HYPE', '3')], start + 15_000)).toBe(true);
    // the list tells of it, and is right by its amount alone
    expect(behind('ann', hype('7'), [of('HYPE', '3'), of('HYPE', '2')], start + 15_000)).toBe(false);
    later(20);
    // nothing tells where this one came from: known only once every list was read after it
    expect(behind('ann', hype('8'), [of('HYPE', '5')], start + 39_000)).toBe(true);
    later(15);
    expect(behind('ann', hype('8'), [of('HYPE', '5')], start + 55_000)).toBe(false);
    // the list is the first to tell that it left: what lies there is read every two seconds
    later(1);
    const left = [of('HYPE', '5'), of('HYPE', '-1', Date.now())];
    expect(behind('ann', hype('8'), left, start + 55_000)).toBe(true);
    later(1);
    expect(behind('ann', hype('7'), left, start + 55_000)).toBe(false);
  });
});
