// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { still } from '../../base/still';
import { Exchange, type Held, type Stop } from '../../night/storm.testkit';
import type { Known } from '../../plug';
import type { Move, Place, Way } from '../../plug/money';
import type { PayNow } from '../../plug/pay';
import type { DueBill, PaydayPlan } from '../../plug/payday';
import { goesNow, spendNow } from '../../base/spend-now';
import { usd } from '../../base/cents';
import { written } from '../money/cents';
import type { Have, Network } from '../money/have';
import type { Around } from '../risk/dangers';
import { ownOf } from '../risk/own.testkit';
import type { Own } from '../risk/walk';
import type { Store } from '../store';

vi.stubGlobal('window', new EventTarget());
let own: Own | null = null;
vi.mock('../risk/own', async (load) => ({ ...(await load<object>()), reading: () => own }));
const { billsOf, createSpend, pocketsOf } = await import('./index');

const partial = <T>(some: Partial<T>): T => some as T;
const known = <T>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() });
const place = (where: Place['where'], mayLeave: string, more: Partial<Place> = {}): Place =>
  partial<Place>({ where, mayLeave, value: mayLeave, stuck: [], read: 'known', at: Date.now(), ...more });
const coin = (asset: string, amount: string, more = {}): Have['holdings'][number] =>
  partial<Have['holdings'][number]>({ asset, amount, where: 'wallet', ...more });
const NO_PAY: Known<PayNow> = { is: 'loading' };
const pays = (most: string, chainId = 1): Known<PayNow> => known({ most, chainId, off: null, links: false });
const PAID: PayNow = { most: '20', chainId: 1, off: null, links: true };
const lacking = (dollars: string): Place['stuck'] => [
  partial<Place['stuck'][number]>({
    why: 'coins',
    amount: dollars,
    parts: [
      { id: 'x', words: '', market: null, amount: dollars, free: null, lacks: { coin: 'ETH', network: 'Base', chainId: 1, dollars } },
    ],
  }),
];

describe('what can be paid with now', () => {
  it('is Spending and the dollars of the wallet, and no coin', () => {
    const said = pocketsOf(
      { places: [place('spending', '312.40'), place('wallet', '1504.005')], holdings: [coin('USDC', '1204.005'), coin('ETH', '0.1')] },
      NO_PAY,
    );
    expect(said).toEqual({
      now: '1516.4',
      atShop: '312.4',
      stillComing: '0',
      bills: null,
      parts: [
        { pocket: 'spending', amount: '312.4' },
        { pocket: 'wallet', amount: '1204' },
      ],
    });
  });
  it('leaves out what is on its way, and a dollar beside the account', () => {
    const said = pocketsOf(
      {
        places: [place('wallet', '100'), place('spending', '50', { aside: true })],
        holdings: [coin('USDC', '100'), coin('USDC', '40', { onItsWay: true })],
      },
      NO_PAY,
    );
    expect(said?.now).toBe('100');
    expect(said?.stillComing).toBe('40');
  });
  // Catches: $359 to spend instead of $429 for six seconds: the $70 that savings brought back was in neither, until the wallet was read again.
  it('counts what savings brought back as soon as the service that pays has it, and once', () => {
    const at = (wallet: string, pay: Partial<PayNow>, refill?: string) => {
      const said = pocketsOf(
        {
          places: [place('wallet', wallet), place('savings', '0')],
          holdings: [coin('USDC', wallet), ...(refill ? [coin('USDC', refill, { onItsWay: true })] : [])],
          ...(refill ? { refill } : {}),
        },
        known({ ...PAID, ...pay }),
      );
      return [said?.now, said?.stillComing];
    };
    expect(at('30', { most: '429', saved: '329' }, '70')).toEqual(['429', '0']);
    expect(at('100', { most: '429', saved: '329' })).toEqual(['429', '0']);
    // The service that pays doesn't have it yet, or something is signed away.
    expect(at('30', { most: '359', saved: '329' }, '70')).toEqual(['359', '70']);
    expect(at('30', { most: '409', saved: '329' }, '70')).toEqual(['409', '20']);
    // Nobody says that it came from there, so the lower one counts.
    expect(at('30', { most: '429', saved: '329' })).toEqual(['359', '0']);
  });
  it('counts dollars without the network’s coin only as far as a payment by name goes', () => {
    const at = (pay: Known<PayNow>) => {
      const all = { places: [place('wallet', '0', { value: '200', stuck: lacking('200') })], holdings: [coin('USDC', '200')] };
      const said = pocketsOf(all, pay)!;
      return [said.now, said.noFee];
    };
    expect(at(NO_PAY)).toEqual(['0', '200']);
    expect(at(pays('150'))).toEqual(['150', '50']);
    expect(at(pays('900'))).toEqual(['200', undefined]);
    expect(at(pays('150', 2))).toEqual(['0', '200']);
    // What is promised on their network takes nothing off the dollars that wait on another one.
    expect(at(known({ most: '0', chainId: 2, off: null, links: true, promised: '80' }))).toEqual(['0', '200']);
    expect(at(known({ most: '0', chainId: 1, off: null, links: true, promised: '80' }))).toEqual(['0', '120']);
  });
  it('counts what a payment brings back from the savings, once, and never for a card', () => {
    const holdings = [coin('USDC', '100')];
    const wallet = place('wallet', '100');
    const savings = place('savings', '0', { value: '901.45' });
    const at = (places: Place[], pay: Known<PayNow>) => pocketsOf({ places, holdings }, pay)!;
    const says = (more: Partial<PayNow>) =>
      known<PayNow>({ most: '1001.45', saved: '901.45', chainId: 1, off: null, links: false, ...more });
    expect(at([place('spending', '10'), wallet, savings], says({}))).toMatchObject({
      now: '1011.45',
      atShop: '10',
      parts: [
        { pocket: 'spending', amount: '10' },
        { pocket: 'savings', amount: '901.45' },
        { pocket: 'wallet', amount: '100' },
      ],
    });
    // Without the network's coin only a payment by name goes: 20 of the wallet's 100 are promised already, and the savings don't fill that up.
    const short = place('wallet', '0', { value: '100', stuck: lacking('100') });
    expect(at([short, savings], says({ most: '981.45' })).now).toBe('981.45');
    expect(at([wallet, savings], says({ off: 'Payments are stopped.' })).now).toBe('100');
    expect(at([wallet, savings], NO_PAY).now).toBe('100');
    // Nobody can say it: it is named, and never called zero.
    const unread = { now: '100', parts: [{ pocket: 'savings', amount: null }, { pocket: 'wallet' }] };
    expect(at([wallet, savings], { is: 'unknown', why: '' })).toMatchObject(unread);
    expect(at([wallet, place('savings', '0', { read: 'unknown' })], pays('100'))).toMatchObject(unread);
    // None lies there, as they say themselves: that needs no second answer.
    for (const pay of [{ is: 'unknown', why: '' } as const, says({ most: '100', saved: null })])
      expect(at([wallet, place('savings', '0')], pay).parts).toContainEqual({ pocket: 'savings', amount: '0' });
    expect(at([wallet, savings], says({ most: '100', saved: null }))).toMatchObject(unread);
    // They stand there as they were last read, and no answer of now says how much can come.
    expect(at([wallet, place('savings', '0', { value: '900', read: 'old' })], pays('100'))).toMatchObject(unread);
    expect(at([wallet, place('savings', '0', { read: 'old' })], pays('100')).parts).toContainEqual({ pocket: 'savings', amount: '0' });
    expect(at([wallet], pays('100')).parts).toHaveLength(1);
  });
  // Catches: $80 signed away in a link still counted as money to spend, and $200 of another coin promised at a shop (red team, 31 Dec 2026).
  it('leaves out what is promised already, and a coin in Spending that nothing is paid with', () => {
    const places = [place('spending', '250'), place('wallet', '100')];
    const holdings = [
      coin('USDC', '50', { where: 'spending', value: '50' }),
      coin('USDT', '200', { where: 'spending', value: '200' }),
      coin('USDC', '100'),
    ];
    expect(pocketsOf({ places, holdings }, pays('20'), null, true)).toMatchObject({
      now: '70',
      atShop: '50',
      parts: [
        { pocket: 'spending', amount: '50' },
        { pocket: 'wallet', amount: '20' },
      ],
    });
    expect(pocketsOf({ places, holdings }, known({ ...PAID, promised: '80' }), null, true)).toMatchObject({ now: '70', promised: '80' });
    // another coin that can't leave Spending either takes nothing from the wallet
    expect(pocketsOf({ places: [place('spending', '0'), places[1]!], holdings }, pays('20'), null, true)?.now).toBe('20');
    // the service is a block behind the wallet: never more than what is there
    expect(pocketsOf({ places, holdings }, pays('900'), null, true)?.now).toBe('150');
    // nobody can say what is promised: the wallet is named as unread, and nothing of it counts
    for (const pay of [known(partial<PayNow>({ most: null, chainId: 1, off: null, links: true })), { is: 'unknown', why: '' } as const])
      expect(pocketsOf({ places, holdings }, pay, null, true)).toMatchObject({
        now: '50',
        parts: [{}, { pocket: 'wallet', amount: null }],
      });
  });
  // Catches: $200 in another coin gone from the figure without a word, or counted as if a payment by name could take it.
  it('says what the limit for 24 hours lets go of it, of Spending alone or of everything together', () => {
    const holdings = [coin('USDC', '300')];
    const at = (day?: Place['day'], spending = '1761') =>
      pocketsOf({ places: [{ ...place('spending', spending), ...(day ? { day } : {}) }, place('wallet', '300')], holdings }, NO_PAY)!;
    expect(at()).toMatchObject({ now: '2061', atShop: '1761' });
    expect(at()).not.toHaveProperty('today');
    expect(at({ left: '40', everything: false })).toMatchObject({ now: '2061', today: '340', atShop: '40' });
    expect(at({ left: '40', everything: true })).toMatchObject({ now: '2061', today: '40', atShop: '40' });
    expect(at({ left: '0', everything: true })).toMatchObject({ now: '2061', today: '0', atShop: '0' });
    // Enough room for all of it: nothing is said, also where only the wallet is larger.
    for (const day of [
      { left: '1761', everything: false },
      { left: '2061', everything: true },
    ] as const)
      expect(at(day)).not.toHaveProperty('today');
    // Down to a cent, so what is written goes through.
    expect(at({ left: '40.009', everything: true }).today).toBe('40');
    // Catches: "You can spend $1,900.00" to somebody without Spending, whose limit lets $400 of it go: only the wallet's own service says it to them.
    const says = (left: string) => known(partial<PayNow>({ most: '300', off: null, links: true, today: { left, more: null } })),
      of = (left: string, day?: Place['day'], has = true) =>
        pocketsOf(
          { places: [...(has ? [{ ...place('spending', '1761'), ...(day ? { day } : {}) }] : []), place('wallet', '300')], holdings },
          says(left),
        )!;
    expect(of('100', undefined, false)).toMatchObject({ now: '300', today: '100' });
    expect(of('300', undefined, false)).not.toHaveProperty('today');
    // One limit for both, and whoever says less is right. Two limits hold back each its own part.
    expect(of('30', { left: '40', everything: true }).today).toBe('30');
    expect(of('100', { left: '40', everything: false }).today).toBe('140');
    expect(of('100').today).toBe('1861');
    // Catches: "You can spend $1,500.00" to somebody who stopped payments from their wallet. Spending goes on: a card pays from there.
    const halted = (has: boolean, day?: Place['day']) =>
      pocketsOf(
        { places: [...(has ? [{ ...place('spending', '1761'), ...(day ? { day } : {}) }] : []), place('wallet', '300')], holdings },
        known(partial<PayNow>({ most: '300', off: null, links: true, stopped: true })),
      );
    expect(halted(false)).toMatchObject({ now: '300', today: '0', stopped: true });
    expect(halted(true)).toMatchObject({ now: '2061', today: '1761', stopped: true });
    // Catches: a stop and a limit of Spending's own together, where only the larger of the two was held back.
    expect(halted(true, { left: '40', everything: false })).toMatchObject({ now: '2061', today: '40', stopped: true });
    expect(halted(true, { left: '40', everything: true })).toMatchObject({ now: '2061', today: '40', stopped: true });
    expect(halted(true, { left: '1900', everything: true })).toMatchObject({ now: '2061', today: '1761', stopped: true });
  });
  // Catches: "You can spend $300.00" in Money and Search while 299.999999 was left of the day: Pay said $299.99 and refused the 300 (#23025).
  it('says the cents that can go today wherever they read differently, however little stays', () => {
    const at = (amount: string, left: string, more: Partial<PayNow> = {}, spending?: string) => {
      const pay: PayNow = { ...PAID, most: amount, today: { left, more: null }, ...more },
        said = pocketsOf(
          {
            places: [...(spending === undefined ? [] : [place('spending', spending)]), place('wallet', amount)],
            holdings: [coin('USDC', amount)],
          },
          known(pay),
          null,
          true,
        )!;
      return [said.now, said.today, said.stopped, goesNow(said, pay, false).sum];
    };
    expect(at('300', '299.999999')).toEqual(['300', '299.99', undefined, '299.99']);
    expect(at('300', '299.99')).toEqual(['300', '299.99', undefined, '299.99']);
    expect(at('300', '300')).toEqual(['300', undefined, undefined, '300']);
    // Less than a cent stays, and both read the same.
    expect(at('300.005', '300.004999')).toEqual(['300', undefined, undefined, '300']);
    expect(at('300.005', '300')).toEqual(['300', undefined, undefined, '300']);
    expect(at('300', '0')).toEqual(['300', '0', undefined, '0']);
    expect(at('300', '0.009')).toEqual(['300', '0', undefined, '0']);
    expect(at('300', '299.999999', { stopped: true })).toEqual(['300', '0', true, '0']);
    // What a stop of their own holds is less than a cent too, and it is the stop that says why.
    expect(at('0.005', '100', { stopped: true }, '10.005')).toEqual(['10.01', '10', true, '10']);
    expect(at('0.004', '100', { stopped: true }, '10')).toEqual(['10', undefined, undefined, '10']);
  });
  it('names dollars that a payment by name can’t take, and counts only the others', () => {
    const places = [place('wallet', '300')];
    const holdings = [coin('USDC', '100', { value: '100' }), coin('USDT', '200', { value: '200' })];
    expect(pocketsOf({ places, holdings }, pays('100'), null, true)).toMatchObject({ now: '100', elsewhere: '200' });
    const on = (chainId: number, amount: string, gas = '1'): Network => ({
      chainId,
      name: `${chainId}`,
      unread: [],
      gas: 'ETH',
      coins: {
        at: 1,
        value: [
          { asset: 'USDC', amount, sure: true },
          { asset: 'USDC', amount: '7', sure: false },
          { asset: 'ETH', amount: gas, sure: true },
        ],
      },
    });
    const far = { places, holdings: [coin('USDC', '300', { value: '300' })], networks: [on(1, '100'), on(2, '200'), on(4, '50', '0')] };
    expect(pocketsOf(far, pays('20'), null, true)).toMatchObject({ now: '20', elsewhere: '200' });
    expect(pocketsOf(far, pays('100', 3), null, true)).toMatchObject({ now: '0', elsewhere: '300' });
    // where nobody is paid by name, all of it can still be sent
    expect(pocketsOf(far, NO_PAY)).toEqual(expect.not.objectContaining({ elsewhere: expect.anything() }));
    expect(pocketsOf(far, NO_PAY)?.now).toBe('300');
  });
  // Catches: "You can spend $0.00" over "Your wallet can’t be read right now" for somebody new: their payments service had no answer yet, and their wallet
  // had no dollar. And the other way round: a wallet whose ETH was read and whose dollars weren't, told as an empty one.
  it('knows that a wallet without a dollar pays nobody, and never takes an unread one for that', () => {
    const on = (amount: string, unread: readonly string[] = [], coins?: Network['coins']): Network => ({
      chainId: 1,
      name: 'Base',
      unread,
      gas: 'ETH',
      coins: coins ?? {
        at: 1,
        value: [...(amount === '0' ? [] : [{ asset: 'USDC', amount, sure: true }]), { asset: 'ETH', amount: '0.001', sure: true }],
      },
    });
    const mute = known(partial<PayNow>({ most: null, chainId: 1, off: null, links: true })),
      of = (networks: readonly Network[], dollars = '0', pay: Known<PayNow> = mute) =>
        pocketsOf(
          {
            places: [place('spending', '0'), place('wallet', dollars, { value: '1.61' })],
            holdings: [coin('ETH', '0.001'), ...(dollars === '0' ? [] : [coin('USDC', dollars)])],
            networks,
          },
          pay,
          null,
          true,
        )?.parts.at(-1)?.amount;
    expect(of([on('0')])).toBe('0');
    expect(of([on('25')], '25')).toBeNull();
    for (const pay of [mute, pays('50')]) {
      expect(of([on('0', ['USDC'])], '0', pay)).toBeNull();
      expect(of([on('0'), on('0', [], { missing: 'unread', why: '' })], '0', pay)).toBeNull();
    }
    expect(of([on('0'), on('0', [], { missing: 'loading' })])).toBeNull();
    expect(of([])).toBeNull();
  });
  it('waits for what is promised before it says a first figure, where payments are signed here', () => {
    expect(part().now.read()).toMatchObject({ value: { now: '100' } });
    expect(part({ signs: still(known(true)) }).now.read()).toEqual({ is: 'loading' });
    expect(part({ signs: still(known(true)), pay: still(pays('30')) }).now.read()).toMatchObject({ value: { now: '30' } });
  });
  it('names what the bank laid aside for bills, and only that', () => {
    const bill = (stage: DueBill['stage'], amount: string): DueBill =>
      partial<DueBill>({ stage, amount, name: `TEST ${stage}`, dueAt: '2027-01-01T00:00:00.000Z' });
    const plan = known(partial<PaydayPlan>({ bills: [bill('reserved', '900.5'), bill('waiting', '70'), bill('paid', '30')] }));
    expect(billsOf(plan)).toEqual({ amount: '900.5', many: 1, name: 'TEST reserved', due: Date.UTC(2027, 0, 1) });
    expect(billsOf(known(partial<PaydayPlan>({ bills: [bill('waiting', '70')] })))).toBeNull();
    expect(billsOf({ is: 'loading' })).toBeNull();
    // The bank's own pots know every bill, also one the plan still calls something else (31 Dec 2026: $800 for the rent, and Pay said nothing of it).
    const pots = (many: number) => [
      place('spending', '100', {
        value: '900',
        stuck: [
          {
            why: 'bills',
            words: '',
            amount: '800',
            until: null,
            bill: { name: 'Rent', due: 5 },
            ...(many > 1
              ? { parts: Array.from({ length: many }, (_, i) => ({ id: `${i}`, words: '', market: null, amount: '1', free: null })) }
              : {}),
          },
        ],
      }),
    ];
    expect(billsOf({ is: 'loading' }, pots(1))).toEqual({ amount: '800', many: 1, name: 'Rent', due: 5 });
    expect(billsOf(plan, pots(3))).toMatchObject({ amount: '800', many: 3 });
    expect(billsOf(plan, [place('spending', '100')])).toMatchObject({ amount: '900.5' });
    const places = [place('spending', '100')];
    expect(pocketsOf({ places, holdings: [] }, NO_PAY, billsOf(plan))).toMatchObject({ now: '100', bills: { amount: '900.5' } });
  });
  it('names a place that nobody could read, and never calls it zero', () => {
    const places = [place('spending', '0', { read: 'unknown' }), place('wallet', '100')];
    const said = pocketsOf({ places, holdings: [coin('USDC', '100')] }, NO_PAY);
    expect(said?.now).toBe('100');
    expect(said?.atShop).toBeNull();
    expect(said?.parts[0]).toEqual({ pocket: 'spending', amount: null });
    // Its money is there, and what may leave of it wasn't said.
    const check: Place['stuck'] = [partial<Place['stuck'][number]>({ why: 'check', amount: '80' })];
    const unsaid = pocketsOf(
      { places: [place('spending', '0', { value: '80', stuck: check }), place('wallet', '100')], holdings: [coin('USDC', '100')] },
      NO_PAY,
    );
    expect(unsaid?.parts[0]).toEqual({ pocket: 'spending', amount: null });
    const old = [place('wallet', '100', { read: 'old', at: Date.now() - 3_600_000 })];
    expect(pocketsOf({ places: old, holdings: [coin('USDC', '100')] }, NO_PAY)).toBeNull();
  });
});

const held: Held = {
  id: 'BTC',
  size: 1,
  mark: 100,
  entry: 100,
  leverage: 10,
  shared: true,
  own: 0,
  funding: 0,
  book: Array.from({ length: 20 }, (_, i) => [99.99 - i * 0.01, 1] as const),
};
const stop: Stop = { id: 'BTC', at: 90, size: 0, whole: true, worst: 81, type: 'market', time: 1, target: null };
/** 1 BTC bought at 100, and `cash` it shares with nothing. */
function long(cash: number, stops: Stop[], more: Partial<Held> | null = {}): Own {
  const x = new Exchange('person');
  x.hours = 24;
  x.cash[''] = cash;
  x.held = more ? [{ ...held, ...more }] : [];
  x.stops = stops;
  return ownOf(x);
}
const OUT = partial<Way>({ from: 'trading', to: 'spending', asset: 'USDC', fee: '1', least: '2', most: null, off: null });
const part = (more: Partial<Parameters<typeof createSpend>[0]> = {}) =>
  createSpend({
    mine: { read: () => 'me', watch: () => () => {} },
    pay: still<PayNow>({ is: 'loading' }),
    plan: still<PaydayPlan>({ is: 'loading' }),
    have: still<Have>(known(partial<Have>({ places: [place('wallet', '100')], holdings: [coin('USDC', '100')], copied: false }))),
    ways: still<readonly Way[]>(known([OUT])),
    withdrawable: () => '500',
    around: () => partial<Around>({}),
    worstDay: still<never>({ is: 'loading' }),
    pace: { everyMs: 2_000, but: still(known([])) },
    ...more,
  });
/** A value that changes while somebody watches it. */
function source<T>(first: T): Store<T> & { set(next: T): void } {
  let now = first;
  const watchers = new Set<() => void>();
  return {
    read: () => now,
    watch(onChange) {
      watchers.add(onChange);
      return () => void watchers.delete(onChange);
    },
    set(next) {
      now = next;
      for (const watcher of watchers) watcher();
    },
  };
}
const said = (one: ReturnType<typeof part>) => {
  const now = one.trading.read();
  return 'value' in now ? now.value : null;
};

describe('what trading could add', () => {
  beforeEach(() => {
    own = null;
  });
  // Catches: "From Trading $10,000.00 · You receive $9,999.00" after that money had left: the account was read before it went.
  it('offers nothing out of a reading from before the last money left', () => {
    const now = Date.now(),
      left = (more: Partial<Move>) =>
        part({
          moves: still(
            known([
              partial<Move>({ from: partial<Move['from']>({ where: 'trading' }), state: 'moving', startedAt: now, steps: [], ...more }),
            ]),
          ),
        }).trading.read().is;
    own = { ...long(200, [stop]), at: now - 500 };
    expect(left({})).toBe('loading');
    expect(left({ state: 'asking' })).toBe('loading');
    // Prepared a while ago, and signed just now.
    const signed = partial<Move['steps'][number]>({ at: now });
    expect(left({ startedAt: now - 9_000, steps: [signed, { ...signed, at: null }] })).toBe('loading');
    // It was read since, nothing left, or it came from elsewhere.
    expect(left({ startedAt: now - 3_000 })).toBe('known');
    expect(left({ state: 'stopped' })).toBe('known');
    expect(left({ from: partial<Move['from']>({ where: 'wallet' }) })).toBe('known');
    // A clock that is wrong by a lot keeps the figure away for a minute at most.
    own = { ...own, at: now - 120_000 };
    expect(left({ startedAt: now - 90_000 })).toBe('known');
  });
  // Catches: "From Trading $5,483.32" beside "Can move now $5,483.41" in the same moment, while somebody watches both (#22837).
  it('follows what the exchange lets go in the same moment, and judges the prices at its own pace', () => {
    own = long(200, [stop]);
    const [free, price] = [source('50.32'), source(100)];
    let judged = 0;
    const one = part({
      withdrawable: (get) => get(free),
      around: (get) => {
        get(price);
        judged += 1;
        return partial<Around>({});
      },
    });
    const end = one.trading.watch(() => {});
    expect(said(one)).toMatchObject({ most: '50.32', arrives: '49.32', held: 'free' });
    free.set('50.41');
    expect(said(one)).toMatchObject({ most: '50.41', arrives: '49.41', held: 'free' });
    judged = 0;
    for (let i = 1; i <= 20; i += 1) price.set(100 + i);
    expect(judged).toBe(0);
    end();
  });
  it('is less than the exchange lets go, and one cent more is refused before it is sent', () => {
    own = long(200, [stop]);
    const now = said(part())!;
    expect(Number(now.most)).toBeGreaterThan(100);
    expect(Number(now.most)).toBeLessThan(200);
    expect(Number(now.arrives)).toBeCloseTo(Number(now.most) - 1, 6);
    expect(now).toMatchObject({ to: 'spending', held: 'trades', words: null });
    expect(part().mayLeave(now.most!)).toBe(true);
    expect(part().mayLeave((Number(now.most) + 0.01).toFixed(2))).toBe(false);
  });
  it('leaves out what a trade without a stop may lose, and says so', () => {
    own = long(200, []);
    const now = said(part())!;
    expect(Number(now.most)).toBeGreaterThan(90);
    expect(Number(now.most)).toBeLessThan(100);
    expect(now).toMatchObject({
      held: 'missing',
      words: expect.stringMatching(/^Your BTC trade has no stop loss, so up to \$100\.\d\d stays behind it\.$/) as string,
    });
    expect(part().mayLeave(now.most!)).toBe(true);
    expect(part().mayLeave((Number(now.most) + 0.01).toFixed(2))).toBe(false);
  });
  // Catches: "Your BTC trade has no stop loss" in Money while the trade's own row says that our server holds one (#22910).
  it('names a stop that our server holds, and keeps back to the cent what it kept back without it', () => {
    own = long(200, []);
    const none = said(part())!;
    own = { ...own, covers: new Map([['BTC-PERP', { is: 'unsure', at: '90', why: 'server' }]]) };
    const ours = said(part())!;
    expect(ours.words).toMatch(
      /^Your BTC trade has its stop loss on our server and not at the exchange, so up to \$100\.\d\d stays behind it\.$/,
    );
    expect({ ...ours, words: null }).toEqual({ ...none, words: null });
    expect(part().mayLeave((Number(none.most) + 0.01).toFixed(2))).toBe(false);
  });
  // Catches: "Every trade still reaches its auto-sell" where a trade has none, because nothing had to be held back for it (review, 31 Dec 2026).
  it('says that every trade reaches its stop only where each has one', () => {
    own = long(200, [stop]);
    expect(said(part())).toMatchObject({ reaches: true, words: null });
    const none = { reaches: false, words: expect.stringMatching(/BTC/) as string };
    own = long(200, []);
    expect(said(part({ withdrawable: () => '50' }))).toMatchObject({ most: '50', held: 'free', ...none });
    own = long(200, [], { shared: false, own: 10 });
    expect(said(part())).toMatchObject(none);
    expect(Number(said(part())?.most)).toBeGreaterThan(0);
    own = long(200, [], null);
    expect(said(part())).toMatchObject({ reaches: false, words: null });
  });
  it('is nothing while a trade without a stop may lose all there is, in the words of "Can I walk away?"', () => {
    own = long(90, []);
    const now = said(part())!;
    expect(now).toMatchObject({ most: '0', arrives: '0', held: 'missing' });
    expect(now.words).toContain('BTC');
    expect(part().mayLeave('5')).toBe(false);
  });
  it('is unknown, and no zero, while the way out or the free money can’t be read', () => {
    own = long(200, [stop]);
    expect(said(part({ ways: still<never>({ is: 'loading' }) }))).toMatchObject({ most: null, held: 'unread' });
    expect(said(part({ withdrawable: () => null }))).toMatchObject({ most: null, held: 'unread' });
  });
  it('asks the trades, and not the way out, where the free money is too little for one withdrawal', () => {
    own = long(200, []);
    const short = still<readonly Way[]>(known([{ ...OUT, off: { words: 'Too little is free.', until: null } }]));
    expect(said(part({ ways: short, withdrawable: () => '0' }))).toMatchObject({ most: '0', held: 'missing' });
    own = long(200, [stop]);
    expect(said(part({ ways: short, withdrawable: () => '0' }))).toMatchObject({ most: '0', held: 'small', words: null });
  });
  it('tells the form the same: up to that amount every trade still reaches its stop, and above it by how much and which one doesn’t', () => {
    own = long(200, [stop]);
    const one = part(),
      most = said(one)!.most!;
    expect(one.behind(most)).toEqual({ holds: true, words: 'Est. remaining margin covers each position to its stop loss.' });
    const above = one.behind((Number(most) + 5).toFixed(2))!;
    expect(above.holds).toBe(false);
    expect(above.words).toBe(
      'That’s $5.00 above the estimated transfer limit. The exchange could liquidate your BTC long before its stop loss at 90.',
    );
    own = long(200, []);
    expect(part().behind('5')).toMatchObject({
      holds: true,
      words: expect.stringMatching(/^Remaining funds cover potential losses on positions and open orders\.$/) as string,
    });
    expect(part().behind('150')).toMatchObject({
      holds: false,
      words: expect.stringMatching(/BTC.*A larger transfer increases liquidation risk/) as string,
    });
    own = null;
    expect(part().behind('5')).toBeNull();
  });
  it('says why nothing can leave where the way out is shut for good', () => {
    own = long(200, [stop]);
    const shut = still<readonly Way[]>(known([{ ...OUT, off: { words: 'It isn’t real money.', until: null, closed: true } }]));
    const one = part({ ways: shut });
    expect(said(one)).toMatchObject({ most: '0', held: 'shut', words: 'It isn’t real money.' });
    expect(one.mayLeave('5')).toBe(false);
  });
  it('is loading until the account is read, and sends nothing', () => {
    expect(part().trading.read().is).toBe('loading');
    expect(part().mayLeave('5')).toBe(false);
  });
  it('is nobody’s for a visitor', () => {
    const visitor = part({ mine: { read: () => null, watch: () => () => {} } });
    expect(visitor.now.read()).toMatchObject({ is: 'known', value: null });
    expect(visitor.trading.read()).toMatchObject({ is: 'known', value: null });
  });
});

// Catches: "You can spend $0.00, No spendable balance outside Trading" beside $149.00 in MetaMask, those dollars counted although Pay can't take them, and
// dollars of the wallet we made counted while another one is open that can't sign for them.
it('counts nothing of a wallet they brought that can’t pay, and names what lies in it and in ours', () => {
  const [spending, wallet] = [place('spending', '50'), place('wallet', '149')],
    INTO = partial<Way>({ from: 'wallet', to: 'spending', asset: 'USDC', most: '149', off: null }),
    OUT = partial<Way>({ from: 'wallet', to: 'somebody', asset: 'USDC', most: '148.999', off: null }),
    at = (most: string, places: Place[], dollars: string, ways: readonly Way[] = [], made: string | null = '0xmade') => {
      const now = part({
        pay: still(known<PayNow>({ most: null, chainId: 1, off: null, links: false, brought: 'MetaMask', cant: 'It can’t.', ours: most })),
        signs: still(known(true)),
        have: still(known(partial<Have>({ places, holdings: dollars === '0' ? [] : [coin('USDC', dollars)], copied: false }))),
        ways: still(known(ways)),
        home: { read: () => made, watch: () => () => undefined },
      }).now.read();
      return 'value' in now ? now.value : now;
    };
  expect(at('0', [wallet], '149')).toMatchObject({
    now: '0',
    parts: [{ pocket: 'wallet', amount: '0' }],
    brought: { name: 'MetaMask', amount: '149' },
  });
  // Where Spending takes money in, the move there is offered, and what lies there is counted.
  expect(at('0', [spending, wallet], '149', [INTO])).toMatchObject({
    now: '50',
    brought: { name: 'MetaMask', amount: '149', move: '149' },
  });
  // Else it is sent to the wallet that pays, and never more than the way there takes.
  const sent = at('0', [wallet], '149', [OUT]);
  expect(sent).toMatchObject({ now: '0', brought: { amount: '149', home: { to: '0xmade', amount: '148.99' } } });
  expect(sent).not.toHaveProperty('brought.move');
  expect(at('0', [spending, wallet], '149', [INTO, OUT])).not.toHaveProperty('brought.home');
  expect(at('0', [wallet], '149', [OUT], null)).not.toHaveProperty('brought.home');
  expect(at('70', [wallet], '149')).toMatchObject({ now: '0', brought: { name: 'MetaMask', amount: '149', ours: '70' } });
  expect(at('0', [place('wallet', '0')], '0')).toMatchObject({ now: '0', brought: { name: 'MetaMask', amount: '0' } });
  // One that can't be read is no empty one, whatever else is there.
  const unread = place('wallet', '0', { read: 'unknown' });
  expect(at('0', [spending, unread], '0')).toMatchObject({ now: '50', brought: { name: 'MetaMask', amount: null } });
  expect(at('0', [unread], '0')).toEqual({ is: 'unknown', why: 'MetaMask can’t be read right now.' });
});

// Catches: dollars in MetaMask that Pay takes missing from "You can spend", or what lies in the wallet we made counted beside them while only one of the two can sign.
it('counts what lies in a wallet they brought that pays, and only names what lies in ours', () => {
  const now = part({
    pay: still(known<PayNow>({ most: '149', chainId: 1, off: null, links: false, brought: 'MetaMask', ours: '70' })),
    signs: still(known(true)),
    have: still(
      known(partial<Have>({ places: [place('wallet', '149'), place('savings', '900')], holdings: [coin('USDC', '149')], copied: false })),
    ),
  }).now.read();
  expect(now).toMatchObject({
    value: { now: '149', parts: [{ pocket: 'wallet', amount: '149' }], brought: { name: 'MetaMask', pays: true, ours: '70' } },
  });
});

// Catches: "You could spend at 14:02 $0.00" without a connection, where $100 could go at 14:02: an old sum made again without the places that went silent, under
// the time of the last answer (#22413). And the earlier figure of one person shown to the next one on this device.
it('keeps what an old reading was before its places went silent, for that person alone', () => {
  const heard: (() => void)[] = [],
    store = <T>(value: T) => {
      const one = { value, read: () => one.value, watch: (tell: () => void) => (heard.push(tell), () => undefined) };
      return one;
    },
    tell = () => heard.forEach((one) => one());
  const seen = (at: number, read: Place['read']): Known<Have> => ({
    is: read === 'known' ? 'known' : 'old',
    at,
    value: partial<Have>({
      places: [place('wallet', '800', { read, at }), place('savings', '0')],
      holdings: [coin('USDC', '800')],
      copied: false,
    }),
  });
  const limited = { most: '800', saved: '0', chainId: 1, links: false, today: { left: '100', more: null } };
  const [at, mine] = [Date.now(), store<string | null>('me')];
  const [have, pay] = [store(seen(at, 'known')), store<Known<PayNow>>(known({ ...limited, off: null }))];
  const { now } = part({ mine, have, pay, signs: still(known(true)) });
  const end = now.watch(() => undefined);
  expect(now.read()).toMatchObject({ is: 'known', value: { now: '800', today: '100' } });
  const gone = { pay: known<PayNow>({ ...limited, off: 'Away.' }), have: seen(at - 120_000, 'old') };
  // Payments fall silent first, while every place still counts as of now (#22460).
  pay.value = gone.pay;
  tell();
  expect(now.read()).toMatchObject({ is: 'known', value: { earlier: { at, of: { now: '800' } } } });
  [pay.value, have.value] = [gone.pay, gone.have];
  tell();
  expect(now.read()).toMatchObject({ is: 'old', value: { now: '0', earlier: { at, of: { now: '800', today: '100' } } } });
  mine.value = 'somebody else';
  tell();
  const next = now.read();
  expect('value' in next && next.value?.earlier).toBeUndefined();
  end();
});

// Catches: "You can spend –" on the laptop 30 seconds after the connection dropped, where the phone still told the $1,000 of before (#23276). And that sum
// shown under another wallet of the same person.
it('tells what was there when every place has gone silent, for that wallet alone', () => {
  const heard: (() => void)[] = [],
    at = Date.now(),
    lies = (address: string, read: Place['read']): Known<Have> => ({
      is: read === 'known' ? 'known' : 'old',
      at,
      value: partial<Have>({
        places: [place('wallet', read === 'known' ? '1000' : '0', { read, at, address })],
        holdings: read === 'known' ? [coin('USDC', '1000')] : [],
        copied: false,
      }),
    });
  let have = lies('0xA', 'known');
  const { now } = part({
    have: { read: () => have, watch: (tell) => (heard.push(tell), () => undefined) },
    pay: still(known<PayNow>({ most: '1000', chainId: 1, off: null, links: false })),
    signs: still(known(true)),
  });
  const end = now.watch(() => undefined);
  const after = (next: Known<Have>) => {
    have = next;
    heard.forEach((tell) => tell());
    return now.read();
  };
  expect(now.read()).toMatchObject({ is: 'known', value: { now: '1000' } });
  const gone = after(lies('0xA', 'unknown'));
  expect(gone).toMatchObject({ is: 'old', at, value: { now: '0', parts: [{ pocket: 'wallet', amount: null }] } });
  // At once, and for as long as it is gone.
  for (const later of [0, 30_000, 3_600_000])
    expect(spendNow(gone, undefined, undefined, at + later)).toMatchObject({ is: 'late', at, sum: '1000' });
  expect(after(lies('0xB', 'unknown'))).toMatchObject({ is: 'unknown' });
  expect(after(lies('0xA', 'known'))).toMatchObject({ is: 'known', value: { now: '1000' } });
  end();
});

// Catches: "$3,676.50 is there in all" in Money and Pay beside "Dollars in your wallet $3,676.51" on Home (#22952).
it('says what there is in the cents that Home writes, and never lets a cent more go', () => {
  const at = (wallet: string, trading: string, most = wallet, left = '100') => {
    const lies = (where: 'wallet' | 'trading', amount: string) => coin('USDC', amount, { where, value: amount, price: '1' });
    const have = partial<Have>({
      places: [place('trading', trading), place('wallet', wallet)],
      holdings: [lies('trading', trading), lies('wallet', wallet)],
      copied: false,
    });
    const pay: PayNow = {
      most,
      saved: '0',
      chainId: 1,
      off: null,
      links: false,
      today: { left, more: { from: Date.now(), amount: '5000' } },
    };
    const now = part({ have: still(known(have)), pay: still(known(pay)), signs: still(known(true)) }).now.read();
    const of = 'value' in now ? now.value! : null!;
    return { of, goes: goesNow(of, pay, false), home: written(have).holdings.find(({ where }) => where === 'wallet')!.cents! };
  };
  const { of, goes, home } = at('3676.506294', '1000');
  expect([home, of.now, goes.sum]).toEqual(['3676.51', '3676.5', '100']);
  expect(goes.says(usd)).toMatch(/^\$3,676\.51 is there in all\. Your limit for 24 hours holds back \$3,576\.51 until /);
  expect(goes.parts).toContainEqual({ pocket: 'wallet', amount: home });
  // The cent that the total needs can go to an amount below half a cent, and then it is said here too.
  const shared = at('3676.504', '1000.004');
  expect(shared.home).toBe('3676.51');
  expect(shared.goes.says(usd)).toContain('$3,676.51 is there in all.');
  // Nothing holds it back: then the words name what can go, and no cent that isn't there.
  const free = at('3676.506294', '1000', '3676.506294', '9000').goes;
  expect([free.sum, free.says(usd)]).toEqual(['3676.5', null]);
  expect(free.parts).toContainEqual({ pocket: 'wallet', amount: '3676.5' });
  // A part of it is signed away: that is another amount than the one on Home.
  expect(at('3676.506294', '1000', '3600.006').goes.says(usd)).toContain('$3,600.00 is there in all.');
});

// Catches: a place that pays alone promised a cent it doesn't have, because the words under "You can spend" needed it to come to the sum (#23110).
it('shares a whole cent out in the words alone, and never in what one place can pay', () => {
  const at = (spending: string, wallet: string) =>
      pocketsOf(
        { places: [place('spending', spending), place('wallet', wallet)], holdings: [coin('USDC', wallet, { where: 'wallet' })] },
        pays(wallet),
      )!,
    of = (spending: string, wallet: string) => [
      { pocket: 'spending', amount: spending },
      { pocket: 'wallet', amount: wallet },
    ];
  const one = at('105.509999', '70.254999');
  expect([one.now, one.atShop, one.parts, one.split]).toEqual(['175.76', '105.5', of('105.5', '70.25'), of('105.51', '70.25')]);
  expect(goesNow(one, null, false).parts).toEqual(of('105.51', '70.25'));
  // No whole cent is missing: nothing is shared out.
  expect(at('105.501', '70.254').split).toBeUndefined();
  // What is owed in Spending is no rounding, and the wallet says what lies in it.
  const owes = at('-5.001', '70.254999');
  expect([owes.now, owes.parts, owes.split]).toEqual(['65.25', of('0', '70.25'), undefined]);
});
