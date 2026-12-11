import { describe, expect, it } from 'vitest';
import { groupActivity, groupActivityPages, type ActivityGroup } from './activity-view';
import { dec, type ActivityItem } from './deps';

const item = (over: Partial<ActivityItem>): ActivityItem => ({
  id: 'x',
  kind: 'deposit',
  direction: 'in',
  asset: 'USDT',
  amount: '1',
  postedAt: '2026-10-14T00:00:00.000Z',
  txId: 't',
  counterparty: null,
  spaceName: null,
  ...over,
});
const T0 = Date.parse('2026-10-14T10:00:00.000Z');


let n = 0;
const L = (ms: number, kind: ActivityItem['kind'], direction: 'in' | 'out', asset: string, amount: string, orderId?: string) =>
  item({ id: `i${++n}`, txId: `t${n}`, kind, direction, asset, amount, postedAt: new Date(T0 + ms).toISOString(), orderId });

const signed = (direction: 'in' | 'out', amount: string): bigint => (direction === 'in' ? 1n : -1n) * (dec(amount) ?? 0n);

function expectConserved(lines: ActivityItem[], groups: ActivityGroup[]) {
  const seen = groups.flatMap((group) => group.lines);
  expect(new Set(seen).size, 'a line is in two groups').toBe(seen.length);
  expect([...seen].sort((a, b) => a.id.localeCompare(b.id))).toEqual([...lines].sort((a, b) => a.id.localeCompare(b.id)));
  const assets = new Set(lines.map((line) => line.asset));
  const total = (list: Array<{ direction: 'in' | 'out'; asset: string; amount: string }>, asset: string) =>
    list.filter((m) => m.asset === asset).reduce((sum, m) => sum + signed(m.direction, m.amount), 0n);
  for (const asset of assets) {
    const fromLines = total(lines, asset);
    const shown = groups.reduce((sum, group) => {
      if (group.kind === 'cancelled') return sum;
      const parts = [group.main, ...(group.counter ? [group.counter] : []), ...group.notes, ...group.fees];
      return sum + total(parts, asset);
    }, 0n);
    expect(shown, `${asset} shown on rows`).toBe(fromLines);
  }
}






describe('groupActivityPages: loading the next page never rewrites a row already shown (J-portfolio-03 #8)', () => {
  it("an order split by the page edge shows its real lines on each page, and the first page's rows stay as they were", () => {
    const page1 = [L(30, 'deposit', 'in', 'USDT', '1'), L(20, 'order_release', 'in', 'USDT', '5', 'o-edge')];
    const page2 = [L(10, 'order_hold', 'out', 'USDT', '5', 'o-edge'), L(0, 'deposit', 'in', 'USDT', '2')];
    const first = groupActivityPages(page1, [0]).groups;
    const both = groupActivityPages([...page1, ...page2], [0, page1.length]).groups;
    expect(both.slice(0, first.length)).toEqual(first);
    expect(both.map((group) => group.main.kind)).toEqual(['deposit', 'order_release', 'order_hold', 'deposit']);
    expectConserved([...page1, ...page2], both);
    expect(groupActivity([...page1, ...page2]).groups.map((group) => group.kind)).toContain('cancelled');
  });

  it('with one page, or no page starts, it is groupActivity', () => {
    const lines = [L(10, 'order_release', 'in', 'USDT', '5', 'o-one'), L(0, 'order_hold', 'out', 'USDT', '5', 'o-one')];
    expect(groupActivityPages(lines, undefined)).toEqual(groupActivity(lines));
    expect(groupActivityPages(lines, [0])).toEqual(groupActivity(lines));
  });
});
