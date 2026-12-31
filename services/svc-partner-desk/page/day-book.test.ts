import type { StatementView } from '@intafaced/partner-desk-contract';
import { expect, it, vi } from 'vitest';
import { dayBook } from './day-book.js';

const DAY = 86_400_000;
const midnight = Date.parse('2026-12-27T00:00:00Z');
const YESTERDAY = '2026-12-26';

/** A service with one group, whose days close when the test says so. */
function world() {
  const state = { now: midnight + 60_000, total: '0', days: new Map<string, Partial<StatementView>>() };
  const asked: string[] = [];
  let between: (() => void) | null = null;
  const api = async (_method: string, path: string): Promise<unknown> => {
    asked.push(path);
    if (!path.includes('/statement')) {
      const answer = { openedAt: `${YESTERDAY}T09:00:00.000Z`, earned: { total: state.total, closedDays: state.days.size } };
      between?.();
      between = null;
      return answer;
    }
    return state.days.get(/from=([\d-]+)/.exec(path)![1]!) ?? { state: 'open' };
  };
  const close = (date: string, earned: string, to: number) => {
    const others = [...state.days].filter(([k]) => k !== date).map(([, d]) => d.earned!);
    state.days.set(date, { state: 'closed', result: 'matched', versions: [], earned, to: new Date(to).toISOString() });
    state.total = [...others, earned].reduce((a, x) => (Number(a) + Number(x)).toFixed(7), '0');
  };
  const read = dayBook({ api, now: () => state.now });
  const seen = async () => {
    const found = await read('a', () => ({ first: midnight / DAY - 1, last: midnight / DAY }));
    return { total: found!.desk.earned.total, days: found!.days.map((d) => d.view.earned) };
  };
  return { state, asked, close, seen, meanwhile: (what: () => void) => (between = what) };
}

// Catches: a new total beside yesterday's old number, because the page still remembered the part that was closed by hand the day before.
it('a day that is closed again a second later stands beside the total it belongs to, at once', async () => {
  const w = world();
  w.close(YESTERDAY, '0.0748380', midnight - 3_600_000);
  expect(await w.seen()).toEqual({ total: '0.0748380', days: ['0.0748380'] });
  w.state.now += 1_000;
  w.close(YESTERDAY, '0.0972798', midnight);
  expect(await w.seen()).toEqual({ total: '0.0972798', days: ['0.0972798'] });
});

// Catches: the same two numbers side by side when the night closes the day just between the two questions.
it('a day that closes between the two questions is asked about again, and both are from the same moment', async () => {
  const w = world();
  w.close(YESTERDAY, '0.0748380', midnight - 3_600_000);
  w.meanwhile(() => w.close(YESTERDAY, '0.0972798', midnight));
  expect(await w.seen()).toEqual({ total: '0.0972798', days: ['0.0972798'] });
});

it('what can’t change any more is asked once, and a page that was left asks no further', async () => {
  const w = world();
  w.close(YESTERDAY, '0.0972798', midnight);
  await w.seen();
  w.asked.length = 0;
  await w.seen();
  expect(w.asked.filter((x) => x.includes(`from=${YESTERDAY}`))).toEqual([]);
  const api = vi.fn(async () => ({ openedAt: '', earned: { total: '0', closedDays: 0 } }));
  expect(
    await dayBook({ api, now: () => 0 })(
      'a',
      () => ({ first: 0, last: 5 }),
      () => false,
    ),
  ).toBeNull();
  expect(api).toHaveBeenCalledTimes(1);
});
