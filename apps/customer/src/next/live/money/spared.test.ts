import { describe, expect, it } from 'vitest';
import { dec, str, sumOf } from '../../../data/decimal';
import { canGo } from '../../base/can-go';
import { still } from '../../base/still';
import type { Dec, Known } from '../../plug';
import type { Place, Way } from '../../plug/money';
import type { FromTrading } from '../../plug/spend';
import { leavesOf } from '../../ui/columns/leaves';
import { HELD_BACK } from './have';
import { spared } from './spared';

const partial = <T>(some: Partial<T>): T => some as T;
const known = <T>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() });
const stuck = (why: Place['stuck'][number]['why'], words: string, amount: Dec): Place['stuck'][number] => ({
  why,
  words,
  amount,
  until: null,
});
const TRADING = partial<Place>({
  where: 'trading',
  read: 'known',
  at: Date.now(),
  value: '10000',
  mayLeave: '5483.41',
  stuck: [stuck('positions', 'Behind your open positions', '4500'), stuck('other', HELD_BACK, '16.59')],
});
const WALLET = partial<Place>({ where: 'wallet', read: 'known', at: Date.now(), value: '70', mayLeave: '70', stuck: [] });
const WAYS = [
  partial<Way>({ from: 'trading', to: 'wallet', asset: 'USDC', most: '5483.41' }),
  partial<Way>({ from: 'wallet', to: 'trading', asset: 'USDC', most: '70' }),
];
const line = (most: Dec | null, held: FromTrading['held'] = 'trades'): Known<FromTrading | null> => known({ most, held } as FromTrading);

/** What Money, the total and the forms say, beside what "From Trading" says. */
function told(from: Known<FromTrading | null>, trading: Place = TRADING) {
  const sum = str(sumOf([dec(trading.mayLeave)!, 70n * 10n ** 18n]));
  const one = spared({ places: still(known([trading, WALLET])), mayLeave: still(known(sum)), ways: still(known(WAYS)) }, still(from));
  const [places, all, ways] = [one.places.read(), one.mayLeave.read(), one.ways.read()];
  if (!('value' in places) || !('value' in ways)) throw new Error('not read');
  const card = places.value[0]!;
  return {
    card,
    says: leavesOf(card, []),
    parts: str(sumOf([dec(card.mayLeave)!, ...card.stuck.map((s) => dec(s.amount)!)])),
    wallet: places.value[1],
    all: 'value' in all ? all.value : all.is,
    form: canGo(ways.value[0]),
    typed: ways.value[0]!.most,
    other: canGo(ways.value[1]),
  };
}

// Catches: "From Trading $4,120.00" beside "Can move now $5,483.41", the larger of which leaves a trade with less than it needs on the way to its stop (#22837).
describe('what may leave trading is one amount', () => {
  it('is the smaller one on the card, in the total and in the form, and the parts still come to the sum', () => {
    const now = told(line('4120'));
    expect(now.says).toEqual({ label: 'Can leave now', amount: '4120', now: true });
    expect(now).toMatchObject({ parts: '10000', all: '4190', form: '4120', other: '70', wallet: WALLET });
    expect(now.card.stuck.at(-1)).toMatchObject({ words: 'Held back for positions and orders', amount: '1380' });
    // Whoever wants more can type it, and is warned.
    expect(now.typed).toBe('5483.41');
  });
  it('is never more than the exchange lets go', () => {
    expect(told(line('9000'))).toMatchObject({ says: { amount: '5483.41' }, parts: '10000', all: '5553.41', form: '5483.41' });
  });
  it('is nothing while the trades can spare nothing', () => {
    expect(told(line('0'))).toMatchObject({ says: { amount: '0' }, parts: '10000', all: '70', form: '0' });
  });
  it('says no amount while it is being worked out, unless nothing is held there', () => {
    expect(told({ is: 'loading' })).toMatchObject({ says: { amount: null, now: false }, all: 'loading' });
    const free = { ...TRADING, mayLeave: '10000', stuck: [] };
    expect(told({ is: 'loading' }, free)).toMatchObject({ says: { label: 'Can leave now', amount: '10000' }, all: '10070' });
  });
  it('calls it the exchange’s limit where nobody can tell what the trades can spare', () => {
    expect(told({ is: 'unknown', why: '' } as never).says).toEqual({ label: 'Exchange limit', amount: '5483.41', now: true });
    expect(told(line(null)).says.label).toBe('Exchange limit');
    expect(told(line('0', 'shut')).says).toMatchObject({ label: 'Exchange limit', amount: '5483.41' });
  });
  it('doesn’t blame a trade for a sum under the minimum', () => {
    const few = { ...TRADING, value: '1.5', mayLeave: '1.5', stuck: [] };
    const now = told(line('0', 'small'), few);
    expect(now).toMatchObject({ says: { amount: '0' }, parts: '1.5', all: '70' });
    expect(now.card.stuck).toMatchObject([{ words: 'Under the minimum transfer', amount: '1.5' }]);
  });
  it('leaves somebody else’s account and an unread one as they are', () => {
    expect(told(known(null)).card).toBe(TRADING);
    const unread = { ...TRADING, read: 'unknown' } as Place;
    expect(told(line('5'), unread).card).toBe(unread);
  });
});
