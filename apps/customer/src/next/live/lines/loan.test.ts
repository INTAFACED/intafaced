import { describe, expect, it } from 'vitest';
import { urgencyOf } from '../../base/one-line.ts';
import type { Dec } from '../../plug.ts';
import { cell } from '../cell.ts';
import type { Answer } from '../store.ts';
import { createLoanLine, loanLine } from './loan.ts';
import { EMPTY_NOTICE_MEMORY, planUrgentNotice } from './urgent-notice.ts';

const NOW = Date.UTC(2027, 0, 2, 3);
type Loan = Parameters<typeof loanLine>[0];
const coin = (asset: string, pledged: Dec): Loan['coins'][number] => ({
  asset,
  free: '0',
  pledged,
  price: '16000',
  room: '0',
  soldBelow: '0.17',
  sellsAt: '0.75',
});
const loanAt = (fall: Dec | null, owed: Dec = '596.571', coins = [coin('BTC', '0.05'), coin('HYPE', '0')]): Loan => ({
  owed,
  coins,
  sells: sign(owed) ? { fall, price: coins.filter((one) => one.pledged !== '0').length === 1 ? '15908.2666' : null } : null,
});
const sign = (owed: Dec): boolean => owed !== '0';

describe('a loan that comes near its liquidation', () => {
  it('says how near and at which price, and never makes the way longer than it is', () => {
    expect(loanLine(loanAt('0.0999'), false)).toMatchObject({
      words: 'BTC is 9.9% from $15,909. Below that, the exchange can sell it to repay your loan.',
      button: 'Repay',
      press: { open: 'borrow' },
    });
    expect(loanLine(loanAt('0.0002'), false)?.words).toContain('BTC is 0.1% from');
    expect(loanLine(loanAt('0'), false)?.words).toBe(
      'Your collateral is at its liquidation price. The exchange can sell it now to repay your loan.',
    );
    expect(loanLine(loanAt('0.04', '596.571', [coin('BTC', '0.05'), coin('HYPE', '3')]), false)?.words).toBe(
      'Your collateral is 4% from liquidation. Below that, the exchange can sell it to repay your loan.',
    );
    expect(loanLine(loanAt(null, '0'), false)).toBeNull();
  });

  // Catches: a debt in dollars on a locked screen, which "Hide amounts" can't cover there.
  it('never says the debt in a notice outside the app', () => {
    for (const fall of ['0.09', '0.04', '0.01', '0']) {
      const plan = planUrgentNotice(loanLine(loanAt(fall), false), EMPTY_NOTICE_MEMORY, { now: NOW, allowed: true, hidden: true });
      expect(plan.send && plan.notice.tag).toBe('one-line:loan:near');
      expect(JSON.stringify(plan.send && plan.notice)).not.toContain('596');
    }
  });

  // Catches: a loan near its end that nobody hears of, because the balances couldn't be read.
  it('asks for the loan itself where the balances can’t be read, and claims none that was never seen', () => {
    const now = cell<number>({ is: 'known', value: 0, at: 0 });
    let owes: boolean | null = null,
      answer: Answer<Loan> = { missing: 'unread', why: '' };
    const line = createLoanLine({
      owes: () => owes,
      whose: () => 'a',
      loan: (get) => {
        get(now);
        return answer;
      },
      now: () => NOW,
    });
    const at = (owed: boolean | null, next: Answer<Loan>): unknown => {
      [owes, answer] = [owed, next];
      now.set({ is: 'known', value: Math.random(), at: NOW });
      const said = line.read();
      return 'value' in said ? (said.value?.id ?? null) : said.is;
    };
    const unread: Answer<Loan> = { missing: 'unread', why: '' };
    expect(at(null, unread)).toBeNull();
    expect(at(null, { value: loanAt('0.05'), at: NOW })).toBe('loan:near');
    expect(at(null, unread)).toBe('loan:unread');
    expect(at(null, { value: loanAt(null, '0'), at: NOW })).toBeNull();
  });

  // Catches: a sentence that comes and goes at every tick, and a phone that rings each time it is back.
  it('stays while the price hovers on a step, and a page nobody looks at rings once', () => {
    const now = cell<number>({ is: 'known', value: 0, at: 0 });
    let fall: Dec | null = '0.2';
    const line = createLoanLine({
      owes: () => true,
      whose: () => 'a',
      loan: (get) => {
        get(now);
        return { value: loanAt(fall), at: NOW };
      },
      now: () => NOW,
    });
    let memory = EMPTY_NOTICE_MEMORY;
    const rings: string[] = [];
    const at = (next: Dec | null): string | null => {
      fall = next;
      now.set({ is: 'known', value: Math.random(), at: NOW });
      const said = line.read();
      const value = 'value' in said ? said.value : null;
      const plan = planUrgentNotice(value, memory, { now: NOW, allowed: true, hidden: true });
      memory = plan.memory;
      if (plan.send) rings.push(plan.notice.tag);
      return value?.id ?? null;
    };
    expect(['0.11', '0.1', '0.0999', '0.101', '0.0999', '0.149', '0.011'].map(at)).toEqual([null, null, ...Array(5).fill('loan:near')]);
    // Without a price nobody knows that it is over.
    expect([at(null), at('0.12')]).toEqual(['loan:unread', 'loan:near']);
    // The name of the first push of our server (`tagOf`), so that it takes this one's place without a sound.
    expect(rings).toEqual(['one-line:loan:near']);
    expect([at('0.15'), at('0.12'), at('0.09')]).toEqual([null, null, 'loan:near']);
    expect(rings).toHaveLength(2);
  });

  // Catches: an old figure that stands there as if it were of now, and silence that reads as "all is well".
  it('says that it can’t be read, and asks for no loan where nothing is owed', () => {
    const asked: string[] = [];
    const of = (answer: Answer<Loan>, owes = true) =>
      createLoanLine({
        owes: () => owes,
        whose: () => 'a',
        loan: () => {
          asked.push('loan');
          return answer;
        },
        now: () => NOW,
      }).read();
    const unread = { is: 'known', value: { id: 'loan:unread', unread: true } };
    expect(of({ missing: 'unread', why: '' })).toMatchObject(unread);
    expect(of({ value: loanAt('0.5'), at: NOW - 121_000, late: true })).toMatchObject(unread);
    expect(of({ value: loanAt('0.05'), at: NOW - 60_000, late: true })).toMatchObject({ value: { id: 'loan:near' } });
    expect(of({ missing: 'loading' } as Answer<Loan>)).toEqual({ is: 'loading' });
    asked.length = 0;
    expect(of({ value: loanAt('0.01'), at: NOW }, false)).toMatchObject({ value: null });
    expect(asked).toEqual([]);
  });

  it('comes before everything else, and can’t be put off', () => {
    expect(urgencyOf(loanLine(loanAt('0.05'), false)!)).toBe('forced');
  });

  // Catches: the loan of whoever used this page before.
  it('starts anew for another person', () => {
    const who = cell<string>({ is: 'known', value: 'a', at: 0 });
    const reads = { a: loanAt('0.09'), b: loanAt('0.12') } as const;
    const name = (): 'a' | 'b' => {
      const now = who.read();
      return 'value' in now && now.value === 'b' ? 'b' : 'a';
    };
    const line = createLoanLine({
      owes: () => true,
      whose: (get) => {
        get(who);
        return name();
      },
      loan: () => ({ value: reads[name()], at: NOW }),
      now: () => NOW,
    });
    expect(line.read()).toMatchObject({ value: { id: 'loan:near' } });
    who.set({ is: 'known', value: 'b', at: 1 });
    expect(line.read()).toMatchObject({ value: null });
  });
});
