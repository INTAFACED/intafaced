/** What stands between a tested idea and money that moves by itself: who may start, with which limits, and how it is said to do. */
import { describe, expect, it } from 'vitest';
import type { LabResult, LabRow, LabTest } from '../../../plug/lab.ts';
import type { AloneNow } from '../../../plug/alone.ts';
import { askOf, besideWords, headOf, lossOf, whyNot, wrongIn, type Form, type Room } from './words.ts';

const partial = <T>(one: Partial<T>): T => one as T;
const TEST = partial<LabTest>({
  id: 't',
  coin: 'BTC',
  name: 'Buy the dip',
  step: '1h',
  madeUp: false,
  asRun: { stop: '4', open: [] },
  rates: { fee: '4.5', app: '2.5', spread: '1', slips: '1', lateMs: 1000 },
});
const GOOD = partial<LabResult>({
  net: '12.5',
  trades: 40,
  trust: { verdict: 'nothing_against_it', says: '', checks: [], luckIn100: 3, realCosts: true },
});
const ROOM: Room = { largest: '5000', least: '10', leaves: '900', times: 40 };
const form = (money: string, each: string, day: string, total: string, candle = false): Form => ({
  id: 'r',
  typed: { money, each, day, total },
  candle,
});

describe('who may start', () => {
  // Catches: a test that lost, broke on the days kept back, or left a cost out, offered as something to trade with.
  it('only a test that made money after every real cost', () => {
    expect(whyNot(TEST, GOOD, [])).toBeNull();
    const unreal = { ...GOOD, trust: { ...GOOD.trust!, realCosts: false } },
      final = partial<LabRow>({ kind: 'final', state: 'done', netPercent: '-1.2' });
    for (const no of [
      whyNot(TEST, { ...GOOD, net: '-0.01' }, []),
      whyNot(TEST, { ...GOOD, net: '0' }, []),
      whyNot(TEST, { ...GOOD, trust: null }, []),
      whyNot(TEST, unreal, []),
      whyNot(TEST, GOOD, [final]),
      whyNot({ ...TEST, madeUp: true }, GOOD, []),
      whyNot({ ...TEST, asRun: null }, GOOD, []),
    ])
      expect(no).not.toBeNull();
  });
});
describe('its limits', () => {
  // Catches: a start with an amount nobody typed, or with a day's limit under which the service would let no trade through.
  it('asks for every amount and takes none that can’t work', () => {
    expect(lossOf('200', TEST)).toBe('8.88');
    expect(askOf(form('500', '200', '20', '100'), TEST, ROOM)).toMatchObject({
      money: '500',
      each: '200',
      limits: { open: '200', times: '0.5', day: '20', total: '100' },
      named: [],
    });
    for (const one of [
      form('', '200', '20', '100'),
      form('500', '', '20', '100'),
      form('500', '200', '', '100'),
      form('500', '200', '20', ''),
    ])
      expect(askOf(one, TEST, ROOM)).toBeNull();
    expect(wrongIn(form('500', '200', '8.87', '100'), TEST, ROOM)).toHaveProperty('day');
    expect(wrongIn(form('901', '200', '20', '100'), TEST, ROOM)).toHaveProperty('money');
    expect(wrongIn(form('500', '5001', '900', '400'), TEST, ROOM)).toHaveProperty('each');
    expect(wrongIn(form('500', '200', '20', '500'), TEST, ROOM)).toHaveProperty('total');
  });
  // Catches: a candle or a size that the test filled in going on as if the person had chosen it.
  it('asks for what the test filled in', () => {
    const open: LabTest = { ...TEST, asRun: { stop: '4', open: ['candle', 'size'] } };
    expect(askOf(form('500', '200', '20', '100'), open, ROOM)).toBeNull();
    expect(askOf(form('500', '200', '20', '100', true), open, ROOM)?.named).toEqual(['candle', 'size']);
  });
});
// Catches: a run that does worse than its test ever did, hidden behind "too early to say".
it('says behind as plainly as ahead', () => {
  const test = ['2', '-1', '2', '-1', '2', '-1', '2', '-1'];
  expect(besideWords([], test).tone).toBe('');
  expect(besideWords(['-1', '-1'], test)).toMatchObject({
    tone: 'down',
    words: expect.stringContaining('Worse than any 2 trades in a row') as string,
  });
  expect(besideWords(['0.1', '0.1', '0.1', '0.1', '0.1', '0.1'], test).words).toMatch(/^Worse than any|^Behind its test/);
  expect(besideWords(['2', '2', '2', '2', '2'], test).words).toMatch(/^Ahead of its test/);
});
// Catches: "Everything is off" on the page while a wallet still buys by itself, or while a service didn't answer.
it('says off only when nothing acts and everything was read', () => {
  const now: AloneNow = { off: false, acts: [], unread: ['Repeated buys'], wallets: [], stays: [] };
  expect(headOf(now)).not.toMatch(/off/);
  expect(headOf({ ...now, unread: [], acts: [{ id: 'a', kind: 'wallet', name: null, state: 'on', wallet: '0x1' }] })).toMatch(
    /still trades/,
  );
  expect(headOf({ ...now, off: true, unread: [] })).toBe('Everything is off.');
});
