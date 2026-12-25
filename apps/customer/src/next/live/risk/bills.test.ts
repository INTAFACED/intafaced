import { describe, expect, it } from 'vitest';
import type { Bill } from '../../plug';
import type { Scope } from '../kept';
import { billIdOf, createBills, normalizeBills, parseBillAmount, resolveBillDueDays, toImpactBills } from './bills';

function fakeScope(initial: string | null): Scope & { set(next: string | null): void } {
  let cur = initial;
  const listeners = new Set<() => void>();
  return {
    read: () => cur,
    watch(onChange) {
      listeners.add(onChange);
      return () => void listeners.delete(onChange);
    },
    set(next) {
      cur = next;
      for (const fn of listeners) fn();
    },
  };
}

describe('upcoming bills (Due Line)', () => {
  it('starts empty for every account and isolates bills per account scope', () => {
    const scope = fakeScope('user-a:wallet-a:hl:own');
    const store = createBills(scope);

    // Empty by default (never invent fake bills for real customers)
    expect(store.read()).toMatchObject({ is: 'known', value: [] });

    store.set([{ id: '', name: 'Rent on the 1st', amount: '2,500.00', dueDays: 4 }]);
    const first = store.read();
    expect(first.is === 'known' && first.value).toHaveLength(1);
    expect(first.is === 'known' && first.value[0]).toMatchObject({ name: 'Rent on the 1st', amount: '2500', dueDays: 4 });
    expect(first.is === 'known' && typeof first.value[0]?.dueAt).toBe('number');

    // Switching account must NEVER leak the first account's bills
    scope.set('user-b:wallet-b:hl:own');
    expect(store.read()).toMatchObject({ is: 'known', value: [] });

    // Signed-out scope stays empty and ignores writes
    scope.set(null);
    store.set([{ id: 'x', name: 'Tax', amount: '1000', dueDays: 10 }]);
    expect(store.read()).toMatchObject({ is: 'known', value: [] });
  });

  it('parses grouped amounts, stamps dueAt so days count down, rejects out-of-range/invalid dates, and preserves overdue & malformed bills', () => {
    const now = Date.UTC(2026, 11, 25, 12, 0, 0);
    const dueAt = Date.UTC(2027, 0, 1, 0, 0, 0); // 6.5 days later -> ceil = 7 days
    expect(parseBillAmount('9,000.50')).not.toBeNull();
    expect(parseBillAmount('1$2')).toBeNull();
    expect(parseBillAmount('1,23')).toBeNull();

    const cleaned = normalizeBills(
      [
        { id: '', name: '  Rent  ', amount: '2,500.500', dueAt, dueDays: 1 },
        { id: 'bad1', name: 'Zero', amount: '0', dueDays: 5 },
        { id: 'bad2', name: 'Negative', amount: '-100', dueDays: 5 },
        { id: 'bad3', name: '   ', amount: '500', dueDays: 5 },
        { id: 'bad4', name: 'Too far', amount: '500', dueDays: 60 },
        { id: 'bad5', name: 'Bad date', amount: '500', dueDays: Number.NaN },
        { id: 'locked-1', name: 'Insurance', amount: '300', dueDays: 12, locked: true },
      ],
      now,
    );
    expect(cleaned).toHaveLength(2);
    expect(cleaned[0]?.id).toBe(billIdOf('Rent', '2500.5', dueAt, 0));
    expect(resolveBillDueDays(cleaned[0]!, now)).toBe(7);
    // Relative dueDays gets stamped with dueAt so it counts down as days pass
    expect(resolveBillDueDays(cleaned[1]!, now + 5 * 86_400_000)).toBe(7);

    // Past dueAt preserves negative overdue days instead of clamping to 0 ("due today") forever
    const pastDue: Bill = { id: 'late', name: 'Overdue rent', amount: '1200', dueAt: now - 3 * 86_400_000, dueDays: 0 };
    expect(resolveBillDueDays(pastDue, now)).toBe(-3);

    const impact = toImpactBills([...cleaned, pastDue], now);
    expect(impact).toEqual([
      { id: cleaned[0]!.id, name: 'Rent', amount: '2500.5', dueDays: 7 },
      { id: 'locked-1', name: 'Insurance', amount: '300', dueDays: 12, locked: true },
      { id: 'late', name: 'Overdue rent', amount: '1200', dueDays: -3 },
    ]);

    // Bills beyond 45 days are excluded from the 45-day Due Line window
    const far: Bill = { id: 'far', name: 'Annual', amount: '5000', dueAt: now + 60 * 86_400_000, dueDays: 45 };
    expect(toImpactBills([far], now)).toEqual([]);

    // Malformed stored bills are forwarded (never dropped to silent safe) so the engine marks unknown
    const corrupt: Bill = { id: 'corrupt', name: 'Corrupt', amount: '9,bad', dueDays: 4 };
    expect(toImpactBills([corrupt], now)).toEqual([{ id: 'corrupt', name: 'Corrupt', amount: '9,bad', dueDays: 4 }]);
  });
});
