import { it, expect } from 'vitest';
import { testCounter } from './counter.js';
import { tryTaps, tryPhone } from './taps.js';
it('quotes only the open test bill and never turns a national code into acceptance', () => {
  expect(() => testCounter('live')).toThrow();
  const counter = testCounter('stand-in');
  const bill = { id: 'A', minor: '1299', state: 'open' };
  expect(counter.bill(bill, 123)).toMatchObject([
    { way: 'card', totalMinor: '1299' },
    { way: 'bank', totalMinor: null },
  ]);
  for (const state of ['checking', 'expired', 'paid', 'review', 'declined'])
    expect(counter.bill({ ...bill, state }, 123)[0]?.totalMinor).toBeNull();
  const upi = counter.inspect('upi://pay?pa=test@bank&am=4.20');
  expect(upi?.accepted).toBeNull();
  expect(upi?.ways.map((w) => w.totalMinor)).toEqual([null, null]);
});
it('two offline tills sharing a copied voucher can collect at most the reserved amount in either order', () => {
  for (const first of ['market', 'cafe'] as const) {
    const purse = tryTaps();
    expect(() => purse.tap('market')).toThrow();
    expect(() => purse.reserve('2001')).toThrow();
    expect(purse.reserve('1299')).toMatchObject({ available: '701', held: '1299' });
    purse.tap('market');
    expect(purse.tap('cafe')).toMatchObject({ cafe: 'pending', market: 'pending', paid: '0' });
    expect(purse.reconnect(first)[first]).toBe('paid');
    const second = first === 'market' ? 'cafe' : 'market';
    const end = purse.reconnect(second);
    expect(end[second]).toBe('refused');
    expect(end).toMatchObject({ paid: '1299', held: '0', available: '701' });
    expect(purse.reconnect(first)).toEqual(end);
    expect(() => purse.reserve('1')).toThrow();
  }
});
it('the test phone can present only a reviewed amount and retrying a tap cannot take it twice', () => {
  const phone = tryPhone();
  expect(() => phone.present('a', '450')).toThrow();
  expect(phone.request('a', '450').state).toBe('waiting');
  expect(() => phone.present('a', '451')).toThrow();
  expect(phone.present('a', '450')).toMatchObject({ left: '1550', state: 'accepted', simulated: true });
  expect(phone.present('a', '450')).toEqual(phone.view('a'));
  phone.request('b', '450');
  phone.freeze(true);
  expect(phone.present('b', '450')).toMatchObject({ left: '1550', state: 'declined' });
  phone.freeze(false);
  expect(phone.present('b', '450').state).toBe('declined');
  phone.request('c', '1551');
  expect(phone.present('c', '1551').state).toBe('declined');
});
