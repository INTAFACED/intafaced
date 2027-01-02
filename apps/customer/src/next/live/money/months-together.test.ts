import { beforeAll, expect, it, vi } from 'vitest';
import { dec, ZERO } from '../../../data/decimal';
import type { Statement } from '../../plug/money';
import type { monthsTogether as Together } from './statements';

vi.mock('../services', () => {
  const none = { read: () => null, watch: () => () => undefined };
  return new Proxy({ madeWallet: () => none, polled: () => none, read: () => none } as object, {
    get: (own, name) => (name === 'then' ? undefined : (Reflect.get(own, name) ?? none)),
    has: () => true,
  });
});
let monthsTogether: typeof Together;
beforeAll(async () => void ({ monthsTogether } = await import('./statements')));

const none = { in: '0', out: '0', trading: '0', coins: '0', funding: '0', fees: '0' };
const month = (id: string, start: string, end: string, did: Partial<Statement> = {}): Statement => ({
  id,
  name: id,
  from: 0,
  to: 9,
  running: id === '2027-01',
  start,
  end,
  ...none,
  ...did,
});
const ours = { name: 'your INTAFACED wallet' };
const brought = { name: 'your wallet 0x12…34' };
const d = (amount: string) => dec(amount)!;

// Catches: "Went out −$149.00" in the month with MetaMask open and "Came in +$149.00" with the other, for one and the same move between the two (2 Jan
// 2027), and a month that ends on something else than "Everything you have".
it('adds the months of their wallets up, and a move between two of them is in no line', () => {
  const told = [
    { ...ours, months: [month('2027-01', '300', '460', { apart: '149', trading: '11' }), month('2026-12', '100', '300', { in: '200' })] },
    {
      ...brought,
      months: [month('2027-01', '1000', '846', { apart: '-149', fees: '-5' }), month('2026-12', '900', '1000', { trading: '100' })],
    },
  ];
  const [now, before] = monthsTogether(told, d('1306'), ZERO);
  expect(now).toMatchObject({ start: '1300', in: '0', out: '0', trading: '11', fees: '-5', end: '1306' });
  expect(now!.apart).toBeUndefined();
  expect(before).toMatchObject({ start: '1000', in: '200', trading: '100', end: '1300' });
  expect(now!.start).toBe(before!.end);
  // while it is under way it stands in one of the two only
  const coming = { ...ours, months: [month('2027-01', '300', '311', { trading: '11' }), told[0]!.months[1]!] };
  const [way] = monthsTogether([coming, told[1]!], d('1306'), d('149'));
  expect(way).toMatchObject({ start: '1300', in: '0', out: '0', end: '1306' });
  expect(way!.apart).toBeUndefined();
});

// Catches: money that lay in a wallet before its first month told as made by trading, or a past month that changes because they use another wallet now.
it('takes in a wallet with its first month, says so, and leaves the months before it as they are', () => {
  const before = month('2026-12', '100', '300', { in: '200' });
  const [now, last] = monthsTogether(
    [
      { ...ours, months: [month('2027-01', '300', '300'), before] },
      { ...brought, months: [month('2027-01', '50', '60', { trading: '10' })] },
    ],
    d('360'),
    ZERO,
  );
  expect(last).toMatchObject({ start: '100', in: '200', end: '300' });
  expect(now).toMatchObject({ start: '300', in: '50', trading: '10', end: '360' });
  expect(now!.note).toBe('“Came in” has the $50.00 that lay in your wallet 0x12…34 when its first month began.');
});
